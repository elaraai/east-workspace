/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { BooleanType, StringType, decodeBeast2For, encodeBeast2For, isTypeValueEqual, none, readBeast2Type, some, toEastTypeValue, variant, type EastType, type ValueTypeOf } from '@elaraai/east';
import { BEAST2_CONTENT_TYPE } from '@elaraai/e3-types';
import { uuidv7 } from '@elaraai/e3-core';
import type { RackDispatch } from '../lease/rack-dispatch.js';
import { E3_RACK_VERSION } from '../version.js';
import { ROTATION_AGE_MS, ROTATION_GRACE_MS } from '../identity/machine-identity.js';
import { RackEnrollRequestType, RackEnrollResponseType, RackLeaseRequestType, RackLeaseGrantType,
  RackHeartbeatRequestType, RackHeartbeatResponseType, RackExtendRequestType,
  RackWatchRequestType, RackWatchResponseType, RACK_WATCH_MAX_LEASES,
  RackCompleteRequestType, RackCompleteResponseType, RackStorageRequestType, RackStorageResponseType,
  RackLogsRequestType, RACK_CALL_VALUE_OBJECTS, RACK_OBJECT_KEY_BYTES, RACK_PROTOCOL, RACK_PROTOCOL_HEADER, RACK_SEALED_OBJECTS, RACK_TRANSFERS_AT_ONCE, readRackHello,
  readRackLeaseObjectKey, readRackRefusal, writeRackLeaseObjectKey, type RackLeaseEvent, type RackLeaseRef, type RackLeaseResult } from '../protocol/index.js';
import { detachedSpecToWire } from '../runner-event.js';
import { leasedTask } from './leased-task.js';

/** Supplies a fresh real-listener control plane for each protocol case. */
export interface RackProtocolFixture {
  /** Origin serving /api/rack. */
  baseUrl: string;
  /** Repository identifier; defaults to 'repo'. */
  repo?: string;
  /** A second repository of the host's, apart from {@link repo}: defaults to
   *  'repo-b'. The object key case seeds objects into it ({@link seedObject})
   *  and creates and completes call leases in it, so a host whose
   *  repositories must exist makes one it can do both in. */
  otherRepo?: string;
  /** Optional transport for non-HTTP object URLs in a test bridge. */
  fetch?: typeof fetch;
  /** What the host's hello says it takes beyond the protocol: none unless
   *  given. A host that takes a call's value as an object names
   *  `call-value-objects`, and its case here commits one; any other's case
   *  holds it to staging none, as a call writes nothing to its store. Every
   *  host names `sealed-objects`, whose case holds it to giving keys. */
  features?: readonly string[];
  /** Mints one unconsumed enrollment credential. */
  mintEnrollmentToken(): Promise<string>;
  /** Creates, cancels and inspects leases through the host's real dispatch. */
  dispatch: RackDispatch;
  /** Writes a committed input object. */
  seedObject(repo: string, bytes: Uint8Array): Promise<string>;
  /** Reads a committed output, or null when absent. */
  readObject(repo: string, hash: string): Promise<Uint8Array | null>;
  /** Reads the attempt's persisted stream. */
  readLog(repo: string, taskHash: string, inputsHash: string, executionId: string, stream: 'stdout' | 'stderr'): Promise<string>;
  /** Advances the host's identity clock when supported. */
  advanceClock?(ms: number): void;
  /** Closes the listener and removes temporary state. */
  teardown(): Promise<void>;
}

/**
 * Registers shared v2 wire, auth, transfer and attempt-log contracts.
 * Each case uses a fresh fixture and always tears it down, even on failure.
 * @param label - Host implementation under test
 * @param setup - Starts an isolated control plane; use a short empty poll window
 * @example
 * rackProtocolSuite('local', () => startProtocolFixture());
 */
export function rackProtocolSuite(label: string, setup: () => Promise<RackProtocolFixture>): void {
  const fixture = async (t: TestContext) => {
    const f = await setup(); t.after(() => f.teardown());
    const request = f.fetch ?? fetch; const repo = f.repo ?? 'repo'; const otherRepo = f.otherRepo ?? 'repo-b';
    // Every request names the protocol, unless a case says which, or none.
    const raw = <T extends EastType>(path: string, type: T, value: ValueTypeOf<T>, token = '', protocol: string | null = String(RACK_PROTOCOL)) => request(`${f.baseUrl}/api/rack/${path}`, {
      method: 'POST', headers: { 'content-type': BEAST2_CONTENT_TYPE, authorization: `Bearer ${token}`, ...(protocol === null ? {} : { [RACK_PROTOCOL_HEADER]: protocol }) },
      body: encodeBeast2For(type)(value), signal: AbortSignal.timeout(30000),
    });
    // A success is the route's own type and nothing around it: its header
    // names that type exactly, so an agent of any e3 release reads it.
    const success = async <T extends EastType>(response: Response, type: T): Promise<ValueTypeOf<T>> => {
      assert.equal(response.status, 200);
      const bytes = new Uint8Array(await response.arrayBuffer());
      assert(isTypeValueEqual(readBeast2Type(bytes), toEastTypeValue(type)), 'the reply is the route\'s type, bare');
      return decodeBeast2For(type)(bytes);
    };
    // A refusal is a status and JSON: why, in a word and in words.
    const refusal = async (response: Response, status: number, code: string): Promise<string> => {
      assert.equal(response.status, status);
      assert.match(response.headers.get('content-type') ?? '', /^application\/json/);
      const body = readRackRefusal(await response.text());
      assert(body !== null, 'the refusal\'s body is one');
      assert.equal(body.code, code);
      assert.notEqual(body.message, '');
      return body.message;
    };
    // A rack's report names the features given: none unless a case says which
    const enroll = async (enrollmentToken?: string, ready = true, features: readonly string[] = []) => {
      const enrolled = await success(await raw('enroll', RackEnrollRequestType, {
        enrollmentToken: enrollmentToken ?? await f.mintEnrollmentToken(), hostInfo: { label: 'contract', tiers: ['node'], capacity: 1n, agentVersion: `0.5.0+e3.${E3_RACK_VERSION}` },
      }), RackEnrollResponseType);
      if (ready) await success(await heartbeat(enrolled.rackToken, [], features), RackHeartbeatResponseType);
      return enrolled;
    };
    const offer = JSON.stringify({ cores: 1, memoryBytes: 2 ** 40, gpus: 0 });
    const claim = (token: string) => raw('lease', RackLeaseRequestType, { tiers: ['node'], bootId: 'contract-boot', offer }, token);
    const heartbeat = (token: string, runningLeases: RackLeaseRef[] = [], features: readonly string[] = []) => raw('heartbeat', RackHeartbeatRequestType, {
      healthy: true, freeCapacity: 1n, runningLeases, bootId: 'contract-boot', cacheBytes: 0n, agentVersion: `0.5.0+e3.${E3_RACK_VERSION}`,
      report: JSON.stringify({ features }),
    }, token);
    /** A call's lease of a repository, of a program by its hash, which a claim reads nothing of: it records no attempt. An `objectKey`
     *  given is planted in the event the host stores, as a session's or a store's fault might, which no grant may carry. */
    const call = (of: string, program: string, objectKey?: string) => f.dispatch.createLease({ version: 2, workspace: 'dev', taskName: 'fn:contract',
      e3Version: E3_RACK_VERSION, program, closure: { hashes: [program] }, ...(objectKey !== undefined && { objectKey }),
      runnerEvent: { mode: 'run-detached', repo: of, launchId: uuidv7(), timeoutMs: 60000, spec: detachedSpecToWire({ bodyIr: new Uint8Array(),
        args: [], runner: variant('east_node', { platforms: [], decode: variant('lazy', null) }), limits: { timeoutMs: 60000, maxResultBytes: 1024, maxLogBytes: 1024 } }) } }, 'node');
    const create = async () => {
      const hash = await f.seedObject(repo, leasedTask());
      return f.dispatch.createLease({ version: 2, workspace: 'dev', taskName: 'contract', e3Version: E3_RACK_VERSION,
        closure: { hashes: [hash] }, runnerEvent: { mode: 'task', repo, taskHash: hash, inputHashes: [], launchId: uuidv7(), timeoutMs: 60000 } }, 'node');
    };
    const complete = (token: string, leaseId: string, result: RackLeaseResult = { taskName: 'contract', status: 'failed', state: 'failed', exitCode: 1 }, of = repo) =>
      raw('complete', RackCompleteRequestType, { repo: of, leaseId, resultJson: JSON.stringify(result), outputUploadId: none, inlineOutput: none }, token);
    return { ...f, repo, otherRepo, request, raw, success, refusal, enroll, claim, heartbeat, create, call, complete };
  };
  void describe(`rack protocol (${label})`, () => {
    void it('says what it speaks to anyone who asks, in JSON, before any credential', async (t) => {
      const f = await fixture(t);
      const response = await f.request(`${f.baseUrl}/api/rack/hello`);
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type') ?? '', /^application\/json/);
      assert.deepEqual(readRackHello(await response.text()), { protocol: RACK_PROTOCOL, e3: E3_RACK_VERSION, limits: { transfersAtOnce: RACK_TRANSFERS_AT_ONCE },
        features: [...(f.features ?? [])] });
    });
    void it('refuses a request that names another protocol, or none, before its body is read, and spends no enrolment token on it', async (t) => {
      const f = await fixture(t); const token = await f.mintEnrollmentToken();
      const host = { label: 'contract', tiers: ['node'], capacity: 1n, agentVersion: `0.5.0+e3.${E3_RACK_VERSION}` };
      for (const protocol of [null, '2', '4', 'three']) {
        const message = await f.refusal(await f.raw('enroll', RackEnrollRequestType, { enrollmentToken: token, hostInfo: host }, '', protocol), 426, 'upgrade-required');
        assert.match(message, new RegExp(`speaks rack protocol ${RACK_PROTOCOL}`));
      }
      const a = await f.enroll(token);
      // A credential that is good does not excuse the protocol: the body, here
      // one no route could read, is not looked at.
      await f.refusal(await f.raw('heartbeat', StringType, 'not a heartbeat', a.rackToken, null), 426, 'upgrade-required');
      await f.refusal(await f.raw('lease', StringType, 'not a poll', a.rackToken, '2'), 426, 'upgrade-required');
      // The credential comes first: a stranger is not told what is spoken here.
      await f.refusal(await f.raw('heartbeat', StringType, 'not a heartbeat', 'e3rk_bad', null), 401, 'unauthorized');
    });
    void it('refuses with a status and a reason in JSON: a body it cannot read, a lease that is not the caller\'s, a report or an offer that is not one', async (t) => {
      const f = await fixture(t); const a = await f.enroll(); const b = await f.enroll(); const lease = await f.create();
      await f.refusal(await f.raw('heartbeat', StringType, 'not a heartbeat', a.rackToken), 400, 'invalid-request');
      await f.refusal(await f.raw('heartbeat', RackHeartbeatRequestType, { healthy: true, freeCapacity: 1n, runningLeases: [], bootId: 'contract-boot',
        cacheBytes: 0n, agentVersion: `0.5.0+e3.${E3_RACK_VERSION}`, report: '{"features":"resources"}' }, a.rackToken), 400, 'invalid-request');
      await f.refusal(await f.raw('lease', RackLeaseRequestType, { tiers: ['node'], bootId: 'contract-boot', offer: 'everything' }, a.rackToken), 400, 'invalid-request');
      await f.success(await f.claim(a.rackToken), RackLeaseGrantType);
      const storage = { repo: f.repo, leaseId: lease.leaseId, need: [], output: none, envManifest: none, outputs: [], commits: [] };
      await f.refusal(await f.raw('storage', RackStorageRequestType, storage, b.rackToken), 403, 'forbidden');
      await f.refusal(await f.raw('storage', RackStorageRequestType, { ...storage, envManifest: some('e'.repeat(64)) }, a.rackToken), 403, 'forbidden');
    });
    void it('consumes enrollment once and refuses missing or bad machine credentials', async (t) => {
      const f = await fixture(t); const token = await f.mintEnrollmentToken(); await f.enroll(token);
      await assert.rejects(f.enroll(token));
      for (const bearer of ['', 'e3rk_bad']) assert.equal((await f.heartbeat(bearer)).status, 401);
    });
    void it('returns 204 from an empty poll and grants one claimant exclusive extension rights', async (t) => {
      const f = await fixture(t); const a = await f.enroll(); const b = await f.enroll();
      assert.equal((await f.claim(a.rackToken)).status, 204);
      const lease = await f.create();
      const grants = await Promise.all([f.claim(a.rackToken), f.claim(b.rackToken)]);
      assert.deepEqual(grants.map((response) => response.status).sort(), [200, 204]);
      const winner = grants[0]!.status === 200 ? a : b; const loser = Object.is(winner, a) ? b : a;
      for (const [peer, allowed] of [[winner, true], [loser, false]] as const) {
        assert.equal(await f.success(await f.raw('lease/extend', RackExtendRequestType, { repo: f.repo, leaseId: lease.leaseId }, peer.rackToken), BooleanType), allowed);
      }
    });
    void it('grants a rack whose report names sealed-objects its repository\'s object key with every lease, another for another repository, a rack that does not none, and never a key a stored lease holds', async (t) => {
      const f = await fixture(t);
      // The source says it gives keys: a rack honours a key from no source whose hello does not
      assert.ok(readRackHello(await (await f.request(`${f.baseUrl}/api/rack/hello`)).text()).features.includes(RACK_SEALED_OBJECTS), 'the hello names sealed-objects');
      const seals = await f.enroll(undefined, true, [RACK_SEALED_OBJECTS]);
      const plain = await f.enroll();
      // A key planted in what the host stores, of bytes anyone can read: no grant carries it
      const planted = writeRackLeaseObjectKey(new Uint8Array(RACK_OBJECT_KEY_BYTES).fill(1));
      const called: RackLeaseResult = { taskName: 'fn:contract', status: 'failed',
        detached: { kind: 'failed', exitCode: 1, stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false } };
      /** The key a rack is granted the lease with; the lease is then completed, so the rack holds one lease at a time. */
      const keyOf = async (token: string, lease: { leaseId: string }, of: string, result: RackLeaseResult = called): Promise<string | undefined> => {
        const grant = await f.success(await f.claim(token), RackLeaseGrantType);
        assert.equal(grant.leaseId, lease.leaseId);
        await f.success(await f.complete(token, lease.leaseId, result, of), RackCompleteResponseType);
        return (JSON.parse(grant.eventJson) as RackLeaseEvent).objectKey;
      };
      const program = (of: string, name: string) => f.seedObject(of, encodeBeast2For(StringType)(`program ${name}`));
      const one = await keyOf(seals.rackToken, await f.create(), f.repo, { taskName: 'contract', status: 'failed', state: 'failed', exitCode: 1 });
      assert.equal(readRackLeaseObjectKey(one)?.byteLength, RACK_OBJECT_KEY_BYTES, 'a task\'s lease carries its repository\'s key');
      assert.equal(await keyOf(seals.rackToken, await f.call(f.repo, await program(f.repo, 'a'), planted), f.repo), one,
        'every lease of the repository the same key: the host\'s own, never the one its stored lease held');
      const another = await keyOf(seals.rackToken, await f.call(f.otherRepo, await program(f.otherRepo, 'b'), planted), f.otherRepo);
      assert.equal(readRackLeaseObjectKey(another)?.byteLength, RACK_OBJECT_KEY_BYTES);
      assert.notEqual(another, one, 'another repository, another key');
      assert.notEqual(another, planted);
      assert.equal(await keyOf(plain.rackToken, await f.call(f.repo, await program(f.repo, 'c'), planted), f.repo), undefined,
        'a rack that does not name the feature is granted none, the stored one neither');
    });
    void it('requires a ready heartbeat even when enrollment declares capacity', async (t) => {
      const f = await fixture(t); const a = await f.enroll(undefined, false); await f.create();
      assert.equal((await f.claim(a.rackToken)).status, 204);
      await f.success(await f.heartbeat(a.rackToken), RackHeartbeatResponseType);
      await f.success(await f.claim(a.rackToken), RackLeaseGrantType);
    });
    void it('computes inline output hashes and makes completion idempotent', async (t) => {
      const f = await fixture(t); const a = await f.enroll(); const lease = await f.create(); await f.success(await f.claim(a.rackToken), RackLeaseGrantType);
      const bytes = encodeBeast2For(StringType)('result'); const hash = createHash('sha256').update(bytes).digest('hex');
      const response = await f.raw('complete', RackCompleteRequestType, { repo: f.repo, leaseId: lease.leaseId,
        resultJson: JSON.stringify({ taskName: 'contract', status: 'success', outputHash: 'untrusted-inline-hash' }), outputUploadId: none, inlineOutput: some(bytes) }, a.rackToken);
      assert.equal((await f.success(response, RackCompleteResponseType)).disposition.type, 'recorded');
      assert.deepEqual(new Uint8Array((await f.readObject(f.repo, hash))!), bytes);
      assert.equal((await f.success(await f.complete(a.rackToken, lease.leaseId), RackCompleteResponseType)).disposition.type, 'idempotent');
    });
    void it('checks large PUT checksums and commit receipts before exposing output', async (t) => {
      const f = await fixture(t); const a = await f.enroll(); const lease = await f.create(); await f.success(await f.claim(a.rackToken), RackLeaseGrantType);
      const bytes = encodeBeast2For(StringType)('large'.repeat(2000)); const hash = createHash('sha256').update(bytes).digest('hex'); const size = BigInt(bytes.length);
      const storage = { repo: f.repo, leaseId: lease.leaseId, need: [], output: none, envManifest: none, outputs: [], commits: [] };
      const declared = await f.success(await f.raw('storage', RackStorageRequestType, { ...storage, outputs: [{ hash, size }] }, a.rackToken), RackStorageResponseType);
      const target = declared.targets[0]!.target; assert(target.type === 'put');
      const headers = Object.fromEntries(target.value.headers);
      const bad = await f.request(target.value.url, { method: 'PUT', headers, body: new Uint8Array(bytes.length) }); assert(!bad.ok); await bad.arrayBuffer();
      const put = await f.request(target.value.url, { method: 'PUT', headers, body: bytes }); assert(put.ok); await put.arrayBuffer();
      const version = put.headers.get('x-amz-version-id'); assert(version);
      assert.equal(await f.readObject(f.repo, hash), null);
      for (const receipt of ['wrong', version, version]) {
        const result = await f.success(await f.raw('storage', RackStorageRequestType, { ...storage, commits: [{ hash, size, version: receipt }] }, a.rackToken), RackStorageResponseType);
        assert.equal(result.committed[0]!.committed, receipt === version);
      }
      assert.equal((await f.success(await f.complete(a.rackToken, lease.leaseId, { taskName: 'contract', status: 'success', state: 'success', outputHash: hash }), RackCompleteResponseType)).disposition.type, 'recorded');
      assert.deepEqual(new Uint8Array((await f.readObject(f.repo, hash))!), bytes);
    });
    void it('takes a call\'s value named by hash only as the output its completion commits, from a host whose hello says it takes one, and stages none on any other', async (t) => {
      const f = await fixture(t); const a = await f.enroll();
      const takes = (f.features ?? []).includes(RACK_CALL_VALUE_OBJECTS);
      const program = await f.seedObject(f.repo, encodeBeast2For(StringType)('a program'));
      const lease = await f.dispatch.createLease({ version: 2, workspace: 'dev', taskName: 'fn:contract', e3Version: E3_RACK_VERSION, program, closure: { hashes: [program] },
        runnerEvent: { mode: 'run-detached', repo: f.repo, launchId: uuidv7(), timeoutMs: 60000, spec: detachedSpecToWire({ bodyIr: new Uint8Array(), args: [],
          runner: variant('east_node', { platforms: [], decode: variant('lazy', null) }), limits: { timeoutMs: 60000, maxResultBytes: 1024 ** 2, maxLogBytes: 1024 } }) } }, 'node');
      await f.success(await f.claim(a.rackToken), RackLeaseGrantType);
      const bytes = encodeBeast2For(StringType)('a value too large to carry inline '.repeat(2000));
      const hash = createHash('sha256').update(bytes).digest('hex');
      const named: RackLeaseResult = { taskName: 'fn:contract', status: 'success', outputHash: hash,
        detached: { kind: 'success', valueHash: hash, stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false } };
      const completion = (uploadId: string | undefined) => f.raw('complete', RackCompleteRequestType, { repo: f.repo, leaseId: lease.leaseId,
        resultJson: JSON.stringify(named), outputUploadId: uploadId === undefined ? none : some(uploadId), inlineOutput: none }, a.rackToken);
      // Named by hash, and never staged: no object the completion commits
      await f.refusal(await completion(undefined), 400, 'invalid-request');
      const storage = { repo: f.repo, leaseId: lease.leaseId, need: [], envManifest: none, outputs: [], commits: [] };
      const staging = await f.raw('storage', RackStorageRequestType, { ...storage, output: some({ hash, size: BigInt(bytes.length) }) }, a.rackToken);
      if (!takes) {
        // A host that takes no value as an object stages none: a call writes
        // nothing to its store, its staging included. A completion naming one
        // is refused whatever upload it names, and the lease is still held
        await f.refusal(staging, 403, 'forbidden');
        await f.refusal(await completion('an upload this host never issued'), 400, 'invalid-request');
        assert.equal((await f.dispatch.getLease(f.repo, lease.leaseId))?.status, 'claimed', 'a refused completion ends no lease');
        assert.equal(await f.readObject(f.repo, hash), null, 'nothing of the value is in the store');
        return;
      }
      const staged = (await f.success(staging, RackStorageResponseType)).output;
      assert(staged.type === 'some', 'a call\'s lease stages its whole output');
      const put = await f.request(staged.value.url, { method: 'PUT', body: bytes }); assert(put.ok); await put.arrayBuffer();
      assert.equal((await f.success(await completion(staged.value.uploadId), RackCompleteResponseType)).disposition.type, 'recorded');
      assert.deepEqual(new Uint8Array((await f.readObject(f.repo, hash))!), bytes, 'the value is the object its completion committed');
    });
    for (const how of ['cancel', 'supersede'] as const) void it(`stops a ${how} lease and discards its late completion`, async (t) => {
      const f = await fixture(t); const a = await f.enroll(); const lease = await f.create(); await f.success(await f.claim(a.rackToken), RackLeaseGrantType);
      await f.dispatch[how](f.repo, lease.leaseId);
      assert.equal((await f.success(await f.complete(a.rackToken, lease.leaseId), RackCompleteResponseType)).disposition.type, 'discarded');
      const ref = { repo: f.repo, leaseId: lease.leaseId };
      assert.deepEqual((await f.success(await f.heartbeat(a.rackToken, [ref]), RackHeartbeatResponseType)).stop, [ref]);
      assert.deepEqual((await f.success(await f.raw('lease/watch', RackWatchRequestType, { runningLeases: [ref] }, a.rackToken), RackWatchResponseType)).stop, [ref]);
    });
    void it('delivers cancellation through an open watch without a heartbeat or visibility extension', { timeout: 5000 }, async (t) => {
      const f = await fixture(t); const a = await f.enroll(); const lease = await f.create();
      await f.success(await f.claim(a.rackToken), RackLeaseGrantType);
      const ref = { repo: f.repo, leaseId: lease.leaseId };
      const response = f.raw('lease/watch', RackWatchRequestType, { runningLeases: [ref] }, a.rackToken);
      await new Promise(resolve => setTimeout(resolve, 50));
      const started = performance.now();
      await f.dispatch.cancel(f.repo, lease.leaseId);
      assert.deepEqual((await f.success(await response, RackWatchResponseType)).stop, [ref]);
      assert(performance.now() - started < 1500, 'cancellation should not wait for the health heartbeat');
    });
    void it('bounds and authenticates cancellation watches and reveals only caller-supplied references', async (t) => {
      const f = await fixture(t); const a = await f.enroll(); const b = await f.enroll(); const lease = await f.create();
      await f.success(await f.claim(a.rackToken), RackLeaseGrantType);
      const ref = { repo: f.repo, leaseId: lease.leaseId };
      for (const bearer of ['', 'human-jwt', 'e3rk_bad']) {
        assert.equal((await f.raw('lease/watch', RackWatchRequestType, { runningLeases: [ref] }, bearer)).status, 401);
      }
      for (const refs of [[], [ref, ref], [{ ...ref, repo: 'x'.repeat(1025) }],
        Array.from({ length: RACK_WATCH_MAX_LEASES + 1 }, (_, i) => ({ repo: f.repo, leaseId: `lease-${i}` }))]) {
        assert.equal((await f.raw('lease/watch', RackWatchRequestType, { runningLeases: refs }, a.rackToken)).status, 400);
      }
      // A foreign lease is indistinguishable from an unknown lease: stop your
      // claimed work, with no status, identity, task or result returned.
      const unknown = { ...ref, leaseId: 'unknown' };
      assert.deepEqual((await f.success(await f.raw('lease/watch', RackWatchRequestType, { runningLeases: [ref, unknown] }, b.rackToken), RackWatchResponseType)).stop, [ref, unknown]);
    });
    void it('scopes objects and logs to held leases, and addresses logs by the claim-time attempt', async (t) => {
      const f = await fixture(t); const a = await f.enroll(); const b = await f.enroll(); const lease = await f.create(); await f.success(await f.claim(a.rackToken), RackLeaseGrantType);
      const ref = { repo: f.repo, leaseId: lease.leaseId };
      assert.equal((await f.raw('storage', RackStorageRequestType, { ...ref, need: ['f'.repeat(64)], output: none, envManifest: none, outputs: [], commits: [] }, a.rackToken)).status, 403);
      const logs = { ...ref, chunks: [{ stream: variant('stdout', null), data: 'contract log\n' }] };
      assert.equal((await f.raw('logs', RackLogsRequestType, logs, b.rackToken)).status, 403);
      assert.equal(await f.success(await f.raw('logs', RackLogsRequestType, logs, a.rackToken), BooleanType), true);
      const current = await f.dispatch.getLease(f.repo, lease.leaseId); assert(current?.attempt);
      assert.equal(await f.readLog(f.repo, lease.taskHash, lease.inputsHash, current.attempt.executionId, 'stdout'), 'contract log\n');
    });
    void it('offers rotation, promotes a successor and expires the old credential grace', async (t) => {
      const f = await fixture(t); if (!f.advanceClock) { t.skip('host has no injectable clock'); return; }
      const a = await f.enroll(); f.advanceClock(ROTATION_AGE_MS + 1);
      const beat = await f.success(await f.heartbeat(a.rackToken), RackHeartbeatResponseType); assert(beat.rotatedToken.type === 'some');
      await f.success(await f.heartbeat(beat.rotatedToken.value), RackHeartbeatResponseType);
      await f.success(await f.heartbeat(a.rackToken), RackHeartbeatResponseType);
      f.advanceClock(ROTATION_GRACE_MS + 1); assert.equal((await f.heartbeat(a.rackToken)).status, 401);
    });
  });
}
