/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A hub grants a rack that keeps what it fetched only sealed
 * (`sealed-objects`) its repository's object key with every lease: one key
 * for every session of a repository, another for another repository, kept in
 * the hub's home and in no log or status.
 */

import { afterEach, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { printFor, some } from '@elaraai/east';
import { repoInit, uuidv7 } from '@elaraai/e3-core';
import { RackHub } from './hub.js';
import { REPO_KEYS_FILE } from '../paths.js';
import { HubStatusType } from '../protocol/control.js';
import { RACK_SEALED_OBJECTS, readRackHello } from '../protocol/rack-json.js';
import { readRackLeaseObjectKey, type RackLeaseEvent } from '../protocol/task-envelope.js';
import type { RackLeaseRecord } from '../lease/lease-store.js';
import type { FileRackRegistry } from '../registry/file-rack-registry.js';
import { call, cleanup, closeAll, event, fixture } from './hub.test-utils.js';

afterEach(closeAll);

const printStatus = printFor(HubStatusType);

it('grants a rack that keeps sealed objects one key for every session of a repository and another for another, keeps them across a restart, and prints them nowhere', async () => {
  const lines: string[] = [];
  // What the hub logs, and what anything in the process writes to the console meanwhile
  const console_ = { log: console.log, warn: console.warn, error: console.error };
  for (const name of ['log', 'warn', 'error'] as const) console[name] = (...said: unknown[]) => { lines.push(said.map(String).join(' ')); };
  cleanup.push(() => { Object.assign(console, console_); return Promise.resolve(); });
  const f = await fixture({ log: (line) => { lines.push(line); } });
  const elsewhere = await mkdtemp(join(tmpdir(), 'e3h-other-'));
  cleanup.push(() => rm(elsewhere, { recursive: true, force: true }));
  assert(repoInit(elsewhere).success);
  const first = await f.session();
  const second = await f.session();
  const other = await f.session(elsewhere);
  const keeps = await f.agent({ label: 'keeps', report: { features: [RACK_SEALED_OBJECTS] } });
  const older = await f.agent({ label: 'older' });
  const program = 'b'.repeat(64);

  /** The key the next lease a rack claims is granted with, of the session that leased it. */
  const keyOf = async (agent: typeof keeps, session: typeof first, argument: bigint): Promise<string | undefined> => {
    const created = await session.create(call(program, argument));
    const grant = await agent.claim(); assert(grant);
    assert.equal(grant.leaseId, created.leaseId);
    return (JSON.parse(grant.eventJson) as RackLeaseEvent).objectKey;
  };
  const one = await keyOf(keeps, first, 1n);
  assert(one !== undefined, 'a rack that keeps sealed objects is granted its repository\'s key');
  assert.equal(readRackLeaseObjectKey(one)?.byteLength, 32);
  assert.equal(await keyOf(keeps, second, 2n), one, 'another session of the same repository: the same key');
  const another = await keyOf(keeps, other, 3n);
  assert(another !== undefined);
  assert.notEqual(another, one, 'another repository: another key');
  assert.equal(await keyOf(older, first, 4n), undefined, 'a rack that does not name the feature is granted none');

  const file = join(f.home, REPO_KEYS_FILE);
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600);
  const printed = [...lines, printStatus(await f.status())].join('\n');
  for (const key of [one, another]) {
    const bytes = Buffer.from(key, 'base64url');
    for (const text of [key, bytes.toString('base64'), bytes.toString('base64').replace(/=+$/, ''), bytes.toString('hex')]) {
      assert.equal(printed.includes(text), false, 'no key in the hub\'s log, the console or the status');
    }
  }

  // A key a session names in the work it submits is dropped: a rack is granted the hub's, or none
  const planted = Buffer.from(new Uint8Array(32).fill(1)).toString('base64url');
  const named = async (agent: typeof keeps, argument: bigint): Promise<string | undefined> => {
    const created = await first.create({ ...call(program, argument), objectKey: planted });
    const grant = await agent.claim(); assert(grant);
    assert.equal(grant.leaseId, created.leaseId);
    return (JSON.parse(grant.eventJson) as RackLeaseEvent).objectKey;
  };
  assert.equal(await named(keeps, 6n), one, 'the hub\'s key, not the session\'s');
  assert.equal(await named(older, 7n), undefined);

  // A hub that starts again keeps its repositories' keys
  await f.hub.stop();
  const again = new RackHub({ foreground: true, home: f.home });
  assert(await again.start()); cleanup.push(() => again.stop());
  const after = await f.session();
  const rejoined = await f.agent({ label: 'rejoined', report: { features: [RACK_SEALED_OBJECTS] } });
  assert.equal(await keyOf(rejoined, after, 5n), one, 'the same key after a restart');
});

/** What a test reads of a hub's own: its registry and its stored leases. */
interface HubInternals {
  readonly registry: FileRackRegistry;
  booted(rackId: string): Promise<string | undefined>;
  readonly leases: { get(repo: string, leaseId: string): Promise<RackLeaseRecord | null> };
}

it('grants no key to a poll from a boot whose heartbeat is in the registration but whose report the hub has not kept yet, and one once it has', async () => {
  const f = await fixture();
  const session = await f.session();
  const keeps = await f.agent({ label: 'keeps', report: { features: [RACK_SEALED_OBJECTS] } });
  const hub = f.hub as unknown as HubInternals;
  // The window of a restarted agent's first heartbeat: the route has written
  // its new boot to the registration, and the hub has not yet kept its report
  keeps.reboot();
  const rack = (await hub.registry.getRack(keeps.rackId))!;
  await hub.registry.putRack({ ...rack, lastBootId: some(keeps.bootId) });
  const before = await session.create(call('b'.repeat(64), 1n));
  const grant = await keeps.claim(); assert(grant);
  assert.equal(grant.leaseId, before.leaseId);
  assert.equal((JSON.parse(grant.eventJson) as RackLeaseEvent).objectKey, undefined, 'no key on the report of the process before it');
  // Its report kept, from the boot it polls from
  await keeps.heartbeat();
  const after = await session.create(call('b'.repeat(64), 2n));
  const granted = await keeps.claim(); assert(granted);
  assert.equal(granted.leaseId, after.leaseId);
  assert.equal(readRackLeaseObjectKey((JSON.parse(granted.eventJson) as RackLeaseEvent).objectKey)?.byteLength, 32);
});

it('drops a key a session names in the work it submits before the lease is stored: a task\'s, a call\'s and a run\'s', async () => {
  const f = await fixture();
  const session = await f.session();
  const hub = f.hub as unknown as HubInternals;
  const planted = Buffer.from(new Uint8Array(32).fill(1)).toString('base64url');
  const run: RackLeaseEvent = { version: 2, taskName: 'run', workspace: 'dev', closure: { object: 'd'.repeat(64), count: 1 },
    runnerEvent: { mode: 'run', repo: 'replaced-by-hub', launchId: uuidv7(), timeoutMs: 30000, description: 'e'.repeat(64), force: false, tiers: ['node'], verdicts: {} } };
  for (const [kind, work] of [['task', event(['f'.repeat(64)])], ['call', call('b'.repeat(64), 1n)], ['run', run]] as const) {
    const created = await session.create({ ...work, objectKey: planted });
    const stored = await hub.leases.get(session.repoAlias, created.leaseId);
    assert(stored !== null, kind);
    assert.equal('objectKey' in stored.event, false, `a ${kind}'s stored lease holds no key the session named`);
  }
});

it('names sealed-objects in its hello, and keeps a report with the boot its own heartbeat came from: a restarted agent whose report does not name the feature is granted no key, though the process before it is still heartbeating', async () => {
  const f = await fixture();
  const listener = (await f.status()).rackListener; assert(listener.type === 'up');
  assert.ok(readRackHello(await (await f.fetch(`${listener.value.origin}/api/rack/hello`)).text()).features.includes(RACK_SEALED_OBJECTS),
    'a rack honours a key only from a source whose hello names the feature');
  const session = await f.session();
  const keeps = await f.agent({ label: 'keeps', report: { features: [RACK_SEALED_OBJECTS] } });
  const hub = f.hub as unknown as HubInternals;
  // The old process's heartbeat is held on the hub, its report naming the feature
  const booted = hub.booted.bind(hub);
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let armed = true;
  hub.booted = async (rackId) => { if (armed) { armed = false; await held; } return booted(rackId); };
  const old = keeps.heartbeat();
  await new Promise((resolve) => setTimeout(resolve, 100));
  // The agent restarts, its new boot's report naming no feature, and heartbeats; the old heartbeat ends last
  keeps.reboot();
  (keeps as unknown as { options: { report: { features: string[] } } }).options.report = { features: [] };
  await keeps.heartbeat();
  release();
  await old;
  const created = await session.create(call('b'.repeat(64), 1n));
  const grant = await keeps.claim(); assert(grant);
  assert.equal(grant.leaseId, created.leaseId);
  assert.equal((JSON.parse(grant.eventJson) as RackLeaseEvent).objectKey, undefined, 'no key to a boot whose own report does not ask for one');
});
