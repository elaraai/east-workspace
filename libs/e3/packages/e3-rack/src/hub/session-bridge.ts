/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { Hono } from 'hono';
import type { HttpBindings } from '@hono/node-server';
import { ArrayType, BooleanType, StringType, variant, type EastType, type ValueTypeOf } from '@elaraai/east';
import type { ExecutionOwner } from '@elaraai/e3-types';
import { InMemoryLeaseCoordinator, type LeaseCoordinator } from '../lease/coordinator.js';
import type { RackLeaseRecord, RackLeaseStore } from '../lease/lease-store.js';
import { refuse } from '../server/beast2.js';
import type { RackAttemptStore } from '../server/rack-routes.js';
import { takeInline, type RackInlineRoom, type RackPutTarget, type RackStorageBridge } from '../server/storage-bridge.js';
import { envLayerDigest, envManifestName } from '../server/env-publication.js';
import { RackHubError, socketRequest, socketStream } from '../client/local-http.js';
import { LeaseDataType, LeaseOutcomeType, LeaseRunningType, LeaseStoppedType, SessionLogsType,
  SessionUploadType, TouchObjectsType, VerifyOutputType, type SessionUpload } from '../protocol/session-data.js';
import type { RackLogChunk } from '../protocol/rack-wire.js';
import { RACK_INLINE_OBJECT_DEFAULT, RACK_TRANSFERS_AT_ONCE } from '../protocol/rack-json.js';
import type { RackLinkMeter } from './link-meter.js';

/** Identifies the session that currently owns repository I/O for a lease. */
export interface SessionEndpoint {
  /** Private socket; never sent to a rack. */
  dataSocket: string;
  /** Private session credential; never sent to a rack. */
  dataToken: string;
}
interface LeaseContext { repo: string; leaseId: string }

/**
 * Shares one lease fence and its context across the routes and dispatcher.
 * Storage bridge signatures remain compatible with cloud backends; only the
 * local proxy needs the calling lease to scope a URL to its current attempt.
 */
export class SessionLeaseCoordinator implements LeaseCoordinator {
  private readonly serial = new InMemoryLeaseCoordinator();
  private readonly context = new AsyncLocalStorage<LeaseContext>();
  run<T>(repo: string, leaseId: string, operation: () => Promise<T>): Promise<T> {
    return this.serial.run(repo, leaseId, () => this.context.run({ repo, leaseId }, operation));
  }
  /** Returns the calling transition's identity, refusing unfenced access. */
  current(repo: string): LeaseContext {
    const context = this.context.getStore();
    if (context === undefined || context.repo !== repo) throw new Error('Rack storage requires a lease context');
    return context;
  }
  /** Returns the calling transition's identity, whichever repository's: what
   *  a bridge method that is not given the repository asks. */
  lease(): LeaseContext {
    const context = this.context.getStore();
    if (context === undefined) throw new Error('Rack storage requires a lease context');
    return context;
  }
}

interface Capability extends LeaseContext {
  id: string;
  hash: string;
  executionId: string | undefined;
  /** The rack that held the lease when it was minted: the one its URLs are for. */
  rackId: string | undefined;
  expires: number;
  revoked: boolean;
  abort: AbortController;
  upload?: SessionUpload;
  /** An environment layer's read: the manifest that names it, by its name. */
  layer?: { manifest: string };
}
interface LogBuffer extends LeaseContext {
  taskHash: string;
  inputsHash: string;
  executionId: string;
  chunks: RackLogChunk[];
  bytes: number;
  timer?: NodeJS.Timeout;
  pending?: Promise<void>;
}

/** Configures the hub's opaque pass-through to repository-owning sessions. */
export interface SessionBridgeOptions {
  /** Conditional lease state. */
  leases: RackLeaseStore;
  /** Shared route/dispatch fence. */
  coordinator: SessionLeaseCoordinator;
  /** Selects a live session of the lease's exact repository and e3 version. */
  session: (repo: string, leaseId: string) => SessionEndpoint;
  /** Returns every live subscriber for log tees; only session() persists. */
  subscribers?: (repo: string, leaseId: string) => SessionEndpoint[];
  /** Resolves the hub's process identity for execution liveness. */
  owner: ExecutionOwner;
  /**
   * The origin racks reach the hub at, when configured: a relay's, a tunnel's
   * or a TLS terminator's. Every data URL is built on it; without it, on the
   * origin the rack's own request named.
   */
  advertiseOrigin: () => string | undefined;
  /**
   * The origins beside that one which a rack may be given data URLs on: each
   * reaches the same listener, as its own connection (`dataOrigins`, of a rack
   * whose report names `data-origins`). Each new data URL for such a rack is
   * built on the next of them in turn, that one among them; a rack given none,
   * as one that does not name the feature is, has every URL on that one.
   * Absent, none.
   */
  dataOrigins?: (rackId: string) => readonly string[];
  /**
   * The keys of the manifests of a lease's environment a rack may be served,
   * of those the lease's sessions keep, by what the rack last reported, the
   * first the one it is: the layers built over the tier it boots the lease's
   * work over, then the whole environment's, each for its platform. None for
   * a rack that reports no platform. Absent, no layer is served.
   */
  envManifestKeys?: (rackId: string, lease: RackLeaseRecord) => readonly string[];
  /** Controls capability expiration in tests. */
  now?: () => number;
  /**
   * The object transfers served one rack at once, as the hello tells it; the
   * next is refused `429 busy`. By default {@link RACK_TRANSFERS_AT_ONCE}.
   */
  transfersAtOnce?: number;
  /**
   * Measures each rack's link from the reads it is served, and keeps which
   * objects each was served whole ({@link RackLinkMeter}); nothing is
   * measured unless given.
   */
  meter?: RackLinkMeter;
}

/** How long a rack that was refused a transfer waits before it asks again. */
const BUSY_RETRY_MS = 500;

/** How many committed upload receipts are kept per active lease for idempotent commit retries after freeing their capability. */
const COMMITTED_RECEIPTS_PER_LEASE = 4096;

/** How many characters of manifests the hub keeps in memory, read once. */
const MANIFESTS_KEPT_BYTES = 16 * 1024 * 1024;

/**
 * Proxies objects and attempt records without opening a repository in the hub.
 * Capability URLs bind to one lease attempt, expire in fifteen minutes and
 * are aborted on reclaim or termination. PUT acknowledgments are repeatable
 * until cleanup so a lost HTTP response cannot force another body write.
 *
 * Every transfer streams through the launching process, so the hub bounds
 * how many it serves one rack at once, and a rack that asks for one more is
 * told to ask again. A read honours `Range: bytes=N-`, so a transfer that a
 * slow or broken link cut short goes on from the byte it reached. Given a
 * {@link RackLinkMeter}, the bridge counts each read towards its rack's link
 * rate as its bytes are written to the rack's connection, a transfer in
 * flight until its answer has finished, and notes each object a rack was sent
 * whole, through its data URL once its answer finished, or inline: what that
 * rack holds.
 *
 * A data URL is built on the origin racks reach the hub at, or, for a rack
 * given data origins ({@link SessionBridgeOptions.dataOrigins}), on each of
 * them and that one in turn: so a link whose one connection's window bounds
 * every transfer inside it carries a lease's transfers over several.
 *
 * The layers of a lease's environment are served the same way, from where
 * its session keeps them: a lease reads the manifest of its own environment,
 * built for the platform of the rack that asks, over the tier that rack
 * boots it over when its sessions keep that build, and the layers it names.
 * @example
 * const bridge = new SessionProxyStorageBridge(options);
 * app.route('/', bridge.dataRoutes());
 */
export class SessionProxyStorageBridge implements RackStorageBridge {
  /** Carries the rack request's own origin, for data URLs when no origin is advertised. */
  readonly origin = new AsyncLocalStorage<string>();
  /** Forwards execution records and buffered logs to the repository session. */
  readonly attempts: RackAttemptStore;
  private readonly capabilities = new Map<string, Capability>();
  /** Per-lease LRU of recent committed upload receipts for idempotent commit retries (O(1) cleanup on discard). */
  private readonly committedReceipts = new Map<string, Set<string>>();
  private readonly logs = new Map<string, LogBuffer>();
  /** The transfers in flight, by the rack they serve. */
  private readonly transfers = new Map<string, number>();
  /** The manifests sessions keep, read once: by the session and the name. */
  private readonly manifests = new Map<string, string>();
  private manifestBytes = 0;
  /** The key a rack is served a lease's environment by, for as long as it
   *  holds the lease: by the lease and the rack. */
  private readonly envKeys = new Map<string, string>();
  private readonly transfersAtOnce: number;
  private readonly now: () => number;
  /** How many data URLs have been built on several origins: the next one's turn. */
  private turn = 0;

  /** @param options - Stores, session selection, ownership and URL origin */
  constructor(private readonly options: SessionBridgeOptions) {
    this.now = options.now ?? Date.now;
    this.transfersAtOnce = options.transfersAtOnce ?? RACK_TRANSFERS_AT_ONCE;
    if (!Number.isSafeInteger(this.transfersAtOnce) || this.transfersAtOnce < 1) throw new RangeError('A rack is served at least one transfer at once');
    this.attempts = {
      closure: (lease) => this.post(lease, '/v1/attempts/closure', LeaseDataType, { leaseJson: JSON.stringify(lease) }, ArrayType(StringType)),
      running: async (lease) => { await this.post(lease, '/v1/attempts/running', LeaseRunningType, { leaseJson: JSON.stringify(lease), owner: options.owner }, BooleanType); },
      stopped: async (lease, how, cause) => {
        await this.flush(lease.repo, lease.attempt?.executionId);
        await this.post(lease, '/v1/attempts/stopped', LeaseStoppedType, { leaseJson: JSON.stringify(lease), cancelled: how === 'cancelled', cause }, BooleanType);
      },
      outcome: async (lease, result) => {
        await this.flush(lease.repo, lease.attempt?.executionId);
        await this.post(lease, '/v1/attempts/outcome', LeaseOutcomeType, { leaseJson: JSON.stringify(lease), resultJson: JSON.stringify(result) }, BooleanType);
      },
      verifyOutput: (lease, hash) => this.post(lease, '/v1/verify', VerifyOutputType, { hash }, BooleanType),
      logs: {
        append: async (repo, taskHash, inputsHash, executionId, stream, data) => {
          const key = JSON.stringify([repo, executionId]);
          let buffer = this.logs.get(key);
          if (buffer === undefined) {
            buffer = { ...options.coordinator.current(repo), taskHash, inputsHash, executionId, chunks: [], bytes: 0 };
            this.logs.set(key, buffer);
          }
          buffer.chunks.push({ stream: variant(stream, null), data });
          buffer.bytes += Buffer.byteLength(data);
          if (buffer.bytes >= 32768) await this.flush(repo, executionId);
          else if (buffer.timer === undefined) {
            buffer.timer = setTimeout(() => {
              buffer!.timer = undefined;
              void this.flush(repo, executionId).catch((err: unknown) => console.warn('rack log flush:', err));
            }, 250);
            buffer.timer.unref();
          }
        },
        flush: (repo, _task, _inputs, id) => this.flush(repo, id),
      },
    };
  }

  private post<Req extends EastType, Res extends EastType>(context: LeaseContext, path: string, requestType: Req, body: ValueTypeOf<Req>, responseType: Res): Promise<ValueTypeOf<Res>> {
    const session = this.options.session(context.repo, context.leaseId);
    return socketRequest(session.dataSocket, 'POST', path, { bearer: session.dataToken, requestType, body, responseType });
  }

  private async flush(repo: string, executionId: string | undefined): Promise<void> {
    if (executionId === undefined) return;
    const key = JSON.stringify([repo, executionId]);
    const buffer = this.logs.get(key);
    if (buffer === undefined) return;
    if (buffer.timer !== undefined) { clearTimeout(buffer.timer); buffer.timer = undefined; }
    if (buffer.pending !== undefined) await buffer.pending;
    if (buffer.chunks.length === 0) return;
    const chunks = buffer.chunks.splice(0);
    buffer.bytes = 0;
    const body = {
      taskHash: buffer.taskHash, inputsHash: buffer.inputsHash, executionId, chunks,
    };
    const owner = this.options.session(buffer.repo, buffer.leaseId);
    const pending = socketRequest(owner.dataSocket, 'POST', '/v1/logs', {
      bearer: owner.dataToken, requestType: SessionLogsType, body, responseType: BooleanType,
    }).then(async () => {
      // A subscriber's display is best effort; it cannot cause persisted logs
      // to be retried, or prevent the owner from recording the outcome.
      await Promise.allSettled((this.options.subscribers?.(buffer.repo, buffer.leaseId) ?? [])
        .filter((session) => session.dataSocket !== owner.dataSocket)
        .map((session) => socketRequest(session.dataSocket, 'POST', '/v1/logs/tee', {
          bearer: session.dataToken, requestType: SessionLogsType, body, responseType: BooleanType, timeoutMs: 1000,
        })));
    });
    // A batch whose flush fails is not kept: the rack is told its lines were
    // not stored and posts them again, so keeping them too would write them
    // twice once the session answers.
    buffer.pending = pending;
    try { await pending; } finally {
      if (buffer.pending === pending) buffer.pending = undefined;
      if (buffer.chunks.length === 0 && buffer.pending === undefined) this.logs.delete(key);
    }
  }

  private async mint(context: LeaseContext, hash: string, upload?: SessionUpload, layer?: Capability['layer']): Promise<Capability> {
    this.prune();
    const lease = await this.options.leases.get(context.repo, context.leaseId);
    if (lease?.status !== 'claimed') throw new RackHubError('lease_ended', 'Rack lease is no longer claimed');
    for (const cap of this.capabilities.values()) {
      if (cap.repo === context.repo && cap.leaseId === context.leaseId && cap.hash === hash &&
        !cap.revoked && cap.executionId === lease.attempt?.executionId && (cap.upload === undefined) === (upload === undefined) &&
        cap.layer?.manifest === layer?.manifest) {
        if (upload !== undefined && Number(cap.upload!.size) !== Number(upload.size)) throw new Error('Upload size changed');
        if (cap.expires <= this.now()) { cap.expires = this.now() + 15 * 60_000; cap.abort = new AbortController(); }
        return cap;
      }
    }
    if (this.capabilities.size >= 65536) throw new RackHubError('capacity', 'Rack data capability limit reached');
    const cap: Capability = { ...context, id: randomUUID(), hash, executionId: lease.attempt?.executionId, rackId: lease.claimedBy,
      expires: this.now() + 15 * 60_000, revoked: false, abort: new AbortController(), ...(upload === undefined ? {} : { upload }),
      ...(layer === undefined ? {} : { layer }) };
    this.capabilities.set(cap.id, cap);
    return cap;
  }

  private url(cap: Capability): string {
    // Behind a relay or a TLS terminator the request's origin is the hub's
    // own side of it, which the rack cannot reach (or reaches in clear).
    const origin = this.options.advertiseOrigin() ?? this.origin.getStore();
    if (origin === undefined) throw new Error('Rack listener has no reachable origin');
    // Spread over the rack's data origins, that one among them, each its own
    // connection: a URL each, in turn
    const extra = cap.rackId === undefined ? [] : this.options.dataOrigins?.(cap.rackId) ?? [];
    const origins = [origin, ...extra.filter((other) => new URL(other).origin !== new URL(origin).origin)];
    const chosen = origins.length === 1 ? origin : origins[this.turn++ % origins.length]!;
    return `${chosen}/api/rack/data/${cap.id}`;
  }

  /**
   * An object's bytes inline, when they fit the reply's room, else a data URL
   * for it: its size asked of its session first.
   *
   * @param room - What the reply has room for inline (absent: objects of at
   *   most {@link RACK_INLINE_OBJECT_DEFAULT} bytes, as before a request could
   *   name more)
   */
  async readDescriptor(repo: string, hash: string, room: RackInlineRoom = { objectBytes: RACK_INLINE_OBJECT_DEFAULT, left: Number.MAX_SAFE_INTEGER }) {
    const context = this.options.coordinator.current(repo);
    const session = this.options.session(repo, context.leaseId);
    const head = await socketStream(session.dataSocket, 'HEAD', `/v1/objects/${hash}`, { bearer: session.dataToken });
    head.resume();
    if (head.statusCode !== 200) throw new Error(`Rack input ${hash} is unavailable`);
    const size = Number(head.headers['content-length']);
    if (!Number.isSafeInteger(size) || size < 0) throw new Error('Invalid input object length');
    if (!takeInline(room, size)) return { kind: 'url' as const, url: this.url(await this.mint(context, hash)) };
    const response = await socketStream(session.dataSocket, 'GET', `/v1/objects/${hash}`, { bearer: session.dataToken });
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of response) {
      length += (chunk as Buffer).length;
      if (length > size) { response.destroy(); throw new Error(`Inline input exceeds its ${size} bytes`); }
      chunks.push(chunk as Buffer);
    }
    if (response.statusCode !== 200 || length !== size) throw new Error('Input object read failed');
    // Sent whole in the answer: the rack holds it once it has the answer
    if (this.options.meter !== undefined) {
      const lease = await this.options.leases.get(repo, context.leaseId);
      if (lease?.claimedBy !== undefined) this.options.meter.held(lease.claimedBy, repo, hash);
    }
    return { kind: 'inline' as const, data: Buffer.concat(chunks) };
  }

  async writeTarget(repo: string, leaseId: string, hash: string, size: number): Promise<RackPutTarget | null> {
    const context = { repo, leaseId };
    if ((await this.post(context, '/v1/touch', TouchObjectsType, [hash], ArrayType(BooleanType)))[0]) return null;
    const cap = await this.mint(context, hash, { leaseId, hash, size: BigInt(size), receipt: randomUUID() });
    return { url: this.url(cap), headers: {} };
  }

  async commitWrite(repo: string, leaseId: string, rackId: string, hash: string, size: number, version: string): Promise<boolean> {
    const lease = await this.options.leases.get(repo, leaseId);
    if (lease?.status !== 'claimed' || lease.claimedBy !== rackId) return false;
    const leaseKey = JSON.stringify([repo, leaseId]);
    const receiptKey = JSON.stringify([lease.attempt?.executionId ?? '', hash, size, version]);
    const cap = [...this.capabilities.values()].find((c) => c.repo === repo && c.leaseId === leaseId &&
      c.hash === hash && c.executionId === lease.attempt?.executionId && c.upload?.receipt === version && Number(c.upload.size) === size);
    if (cap?.upload === undefined || cap.revoked) {
      const receipts = this.committedReceipts.get(leaseKey);
      if (receipts === undefined || !receipts.has(receiptKey)) return false;
      // Refresh LRU recency on retry hit
      receipts.delete(receiptKey);
      receipts.add(receiptKey);
      return (await this.post({ repo, leaseId }, '/v1/touch', TouchObjectsType, [hash], ArrayType(BooleanType)))[0] === true;
    }
    const committed = await this.post(cap, `/v1/uploads/${cap.id}/commit?discardMeta=1`, SessionUploadType, cap.upload, BooleanType);
    // An upload taken in leaves `capabilities` (and its `.meta` file is removed
    // by `discardMeta=1`) so a lease writing many objects bounds its live
    // capabilities to what is in flight, while its receipt stays per-lease in
    // `committedReceipts` for idempotent commit retries. Re-check `!cap.revoked`
    // and live membership so a concurrent discard/close cannot resurrect state.
    if (committed && !cap.revoked && this.capabilities.delete(cap.id)) {
      let receipts = this.committedReceipts.get(leaseKey);
      if (receipts === undefined) {
        receipts = new Set();
        this.committedReceipts.set(leaseKey, receipts);
      }
      receipts.delete(receiptKey);
      receipts.add(receiptKey);
      while (receipts.size > COMMITTED_RECEIPTS_PER_LEASE) {
        const oldest = receipts.values().next().value;
        if (oldest === undefined) break;
        receipts.delete(oldest);
      }
    }
    return committed;
  }

  async stagedTarget(repo: string, _workspace: string, hash: string, size: bigint) {
    const context = this.options.coordinator.current(repo);
    const cap = await this.mint(context, hash, { leaseId: context.leaseId, hash, size, receipt: randomUUID() });
    return { url: this.url(cap), uploadId: cap.id };
  }

  async commitStaged(repo: string, hash: string, uploadId: string): Promise<boolean> {
    const context = this.options.coordinator.current(repo);
    const cap = this.capabilities.get(uploadId);
    if (cap?.upload === undefined || cap.repo !== repo || cap.hash !== hash || cap.leaseId !== context.leaseId || await this.held(cap) === null) return false;
    return this.post(cap, `/v1/uploads/${cap.id}/commit`, SessionUploadType, cap.upload, BooleanType);
  }

  async writeInline(repo: string, data: Uint8Array): Promise<string> {
    if (data.length > 4096) throw new Error('Inline rack output exceeds 4096 bytes');
    const context = this.options.coordinator.current(repo);
    const session = this.options.session(repo, context.leaseId);
    return socketRequest(session.dataSocket, 'POST', '/v1/objects', { bearer: session.dataToken, rawBody: data, responseType: StringType });
  }

  /**
   * The manifest the calling lease's session keeps by a key, or null when it
   * keeps none: a lease reads its own environment's, and no other.
   */
  readEnvManifest(manifestKey: string): Promise<string | null> {
    const { repo, leaseId } = this.options.coordinator.lease();
    return this.readEnvManifestOf(repo, leaseId, manifestKey);
  }

  /**
   * The manifest a lease's session keeps by a key, or null when it keeps none:
   * a lease reads its own environment's, and no other.
   *
   * @remarks
   * What a session keeps by a manifest's name it never changes, so a manifest
   * read once is answered again from memory ({@link MANIFESTS_KEPT_BYTES}):
   * each of a lease's reads of its environment asks its session nothing more.
   * One a session does not keep is asked again each time: it may be built.
   */
  private async readEnvManifestOf(repo: string, leaseId: string, manifestKey: string): Promise<string | null> {
    const lease = await this.options.leases.get(repo, leaseId);
    const environment = lease?.event.environment;
    const name = envManifestName(manifestKey);
    if (environment === undefined || name === null || !name.startsWith(`${environment}-`)) return null;
    const session = this.options.session(repo, leaseId);
    const kept = JSON.stringify([session.dataSocket, name]);
    const known = this.manifests.get(kept);
    if (known !== undefined) return known;
    const response = await socketStream(session.dataSocket, 'GET', `/v1/env/manifests/${encodeURIComponent(name)}`, { bearer: session.dataToken });
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of response) {
      length += (chunk as Buffer).length;
      if (length > 4 * 1024 * 1024) { response.destroy(); throw new Error('Environment manifest exceeds 4 MiB'); }
      chunks.push(chunk as Buffer);
    }
    if (response.statusCode === 404) return null;
    if (response.statusCode !== 200) throw new Error(`Environment manifest read failed: HTTP ${response.statusCode}`);
    const manifest = Buffer.concat(chunks).toString('utf8');
    this.manifests.set(kept, manifest);
    this.manifestBytes += manifest.length;
    // The oldest go first, once the kept ones pass their bound
    for (const [key, text] of this.manifests) {
      if (this.manifestBytes <= MANIFESTS_KEPT_BYTES) break;
      this.manifests.delete(key);
      this.manifestBytes -= text.length;
    }
    return manifest;
  }

  /**
   * The key of the manifest a rack is served of a lease's environment: the
   * first of the keys the rack may be served
   * ({@link SessionBridgeOptions.envManifestKeys}), which name the builds the
   * lease's sessions keep, so no session is asked anything to choose it.
   *
   * @remarks
   * A rack that holds the lease is served the one manifest for as long as it
   * holds it, though a session that joins the lease meanwhile keeps another:
   * the layers it asks for are that manifest's.
   *
   * @param repo - The lease's repository
   * @param leaseId - The lease
   * @param rackId - The rack that asks, or would claim it
   * @returns The key, or null when the lease's sessions keep none the rack
   *   may be served
   */
  async envManifestKeyOf(repo: string, leaseId: string, rackId: string): Promise<string | null> {
    const held = `${repo} ${leaseId} ${rackId}`;
    const known = this.envKeys.get(held);
    if (known !== undefined) return known;
    const lease = await this.options.leases.get(repo, leaseId);
    if (lease === null) return null;
    const key = this.options.envManifestKeys?.(rackId, lease)[0] ?? null;
    if (key !== null && lease.status === 'claimed' && lease.claimedBy === rackId) this.envKeys.set(held, key);
    return key;
  }

  /**
   * A data URL for one layer of the calling lease's environment, bound to the
   * lease and its attempt as an object's is. The session serves the layer
   * only if the manifest the claiming rack is served names it.
   */
  async presignEnvLayer(blobKey: string): Promise<string> {
    const context = this.options.coordinator.lease();
    const lease = await this.options.leases.get(context.repo, context.leaseId);
    const digest = envLayerDigest(blobKey);
    const environment = lease?.event.environment;
    if (lease?.status !== 'claimed' || lease.claimedBy === undefined) throw new RackHubError('lease_ended', 'Rack lease is no longer claimed');
    if (digest === null || environment === undefined) throw new Error('The lease names no environment whose layer this is');
    const key = await this.envManifestKeyOf(context.repo, context.leaseId, lease.claimedBy);
    const name = key === null ? null : envManifestName(key);
    if (name === null) throw new Error('The rack is served no manifest of the lease\'s environment');
    return this.url(await this.mint(context, digest, undefined, { manifest: name }));
  }

  /** Aborts old-attempt streams immediately, before another session takes ownership. */
  revoke(repo: string, leaseId: string): void {
    for (const cap of this.capabilities.values()) if (cap.repo === repo && cap.leaseId === leaseId) { cap.revoked = true; cap.abort.abort(); }
  }

  /** Stops streams to a departing session while retaining acknowledged receipts. */
  interrupt(repo: string, leaseId: string): void {
    for (const cap of this.capabilities.values()) if (cap.repo === repo && cap.leaseId === leaseId) {
      cap.abort.abort();
      cap.abort = new AbortController();
    }
  }

  async discardWrites(repo: string, leaseId: string, _hashes: readonly string[]): Promise<number> {
    this.revoke(repo, leaseId);
    // Its next claim, by this rack or another, is served its manifest anew
    const leaseTag = `${repo} ${leaseId}`;
    for (const held of this.envKeys.keys()) if (held.startsWith(`${leaseTag} `)) this.envKeys.delete(held);
    this.committedReceipts.delete(JSON.stringify([repo, leaseId]));
    const caps = [...this.capabilities.values()].filter((cap) => cap.repo === repo && cap.leaseId === leaseId);
    for (const cap of caps) this.capabilities.delete(cap.id);
    const results = await Promise.allSettled(caps.map(async (cap) => {
      if (cap.upload !== undefined) {
        const session = this.options.session(repo, leaseId);
        await socketRequest(session.dataSocket, 'DELETE', `/v1/uploads/${cap.id}`, { bearer: session.dataToken, responseType: BooleanType });
      }
    }));
    const failure = results.find((result) => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
    return caps.filter((cap) => cap.upload !== undefined).length;
  }

  private prune(): void {
    for (const cap of this.capabilities.values()) if (cap.expires <= this.now()) {
      cap.abort.abort();
      // Keep upload receipts until lease cleanup so acknowledged uploads can
      // still be committed after their URL expires; deny any further PUT.
      if (cap.upload === undefined) this.capabilities.delete(cap.id);
    }
  }

  /** The lease a capability still serves: claimed, in the attempt that minted it; else null. */
  private async held(cap: Capability): Promise<RackLeaseRecord | null> {
    if (cap.revoked || cap.abort.signal.aborted || cap.expires <= this.now()) return null;
    const lease = await this.options.leases.get(cap.repo, cap.leaseId);
    return lease?.status === 'claimed' && lease.attempt?.executionId === cap.executionId ? lease : null;
  }

  /**
   * Takes one of a rack's transfers, when it has one free.
   * @returns What gives it back, once; or null when the rack has
   *   {@link SessionBridgeOptions.transfersAtOnce} in flight
   */
  private admit(rackId: string): (() => void) | null {
    const inFlight = this.transfers.get(rackId) ?? 0;
    if (inFlight >= this.transfersAtOnce) return null;
    this.transfers.set(rackId, inFlight + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const left = (this.transfers.get(rackId) ?? 1) - 1;
      if (left <= 0) this.transfers.delete(rackId); else this.transfers.set(rackId, left);
    };
  }

  /**
   * Streams data URLs with backpressure and no rack bearer header. A transfer
   * may take the rest of its capability's fifteen minutes, so a large object
   * over a slow link is not cut short of the time its URL grants.
   *
   * A rack is served {@link SessionBridgeOptions.transfersAtOnce} transfers at
   * once; one more is refused `429 busy`, before any byte of it is read, with
   * how long to wait. A read's `Range` goes to the session, which answers from
   * that byte with `206`, so a transfer cut short is taken up where it stopped.
   * The body is taken from the session only as it is written to the rack's
   * connection, and the transfer holds its slot, and its link stays busy,
   * until that answer has finished or its connection closed.
   */
  dataRoutes(): Hono {
    const app = new Hono();
    app.on(['GET', 'PUT'], '/api/rack/data/:cap', async (c) => {
      if (c.req.header('authorization') !== undefined) return c.text('Capability URLs do not accept Authorization', 400);
      const cap = this.capabilities.get(c.req.param('cap'));
      const lease = cap === undefined ? null : await this.held(cap);
      if (cap === undefined || lease === null || (cap.upload === undefined ? 'GET' : 'PUT') !== c.req.method) return c.notFound();
      let session: SessionEndpoint;
      try { session = this.options.session(cap.repo, cap.leaseId); } catch { return c.text('No live repository session', 410); }
      const release = this.admit(lease.claimedBy ?? '');
      if (release === null) return refuse(429, 'busy', `${this.transfersAtOnce} transfers are in flight for this rack`, BUSY_RETRY_MS);
      const remaining = Math.max(1, cap.expires - this.now());
      const signal = AbortSignal.any([cap.abort.signal, c.req.raw.signal, AbortSignal.timeout(remaining)]);
      // A read is counted towards the link's rate; an object read to its last
      // byte is one the rack now holds. A write goes the other way, and is not.
      const transfer = cap.upload === undefined ? this.options.meter?.begin(lease.claimedBy ?? '') : undefined;
      // The transfer is in flight until the answer to the rack has finished
      // or its connection closed, and ends once: its rack's slot given back,
      // and the object held only when every byte of it was written to the
      // rack's connection.
      let ended = false;
      const finish = (sent: { readonly repo: string; readonly hash: string } | undefined) => {
        if (ended) return;
        ended = true;
        release();
        transfer?.end(sent);
      };
      try {
        const upload = cap.upload;
        const path = cap.layer !== undefined ? `/v1/env/layers/${cap.hash.slice('sha256:'.length)}?${new URLSearchParams({ manifest: cap.layer.manifest })}`
          : upload === undefined ? `/v1/objects/${cap.hash}` : `/v1/uploads/${cap.id}?${new URLSearchParams({
            lease: cap.leaseId, hash: cap.hash, size: `${upload.size}`, receipt: upload.receipt,
          })}`;
        const range = upload === undefined ? c.req.header('range') : undefined;
        const response = await socketStream(session.dataSocket, c.req.method, path, {
          bearer: session.dataToken, signal, timeoutMs: remaining,
          ...(range === undefined ? {} : { headers: { range } }),
          ...(upload === undefined ? {} : { rawBody: c.req.raw.body === null ? new Uint8Array() : Readable.fromWeb(c.req.raw.body) }),
        });
        const read = response.statusCode === 200 || response.statusCode === 206;
        const held = read && cap.layer === undefined ? { repo: cap.repo, hash: cap.hash } : undefined;
        const headers = new Headers({ 'content-type': 'application/octet-stream' });
        for (const name of ['content-length', 'content-range', 'accept-ranges', 'x-amz-version-id']) {
          const value = response.headers[name];
          if (typeof value === 'string') headers.set(name, value);
        }
        // Each chunk is taken from the session only as the answer is written
        // to the rack's connection, which takes it at the link's pace, and is
        // counted then: not as the session's stream gives it, which a small
        // object does at once, into the buffers between the hub and the rack.
        const outgoing = (c.env as Partial<HttpBindings> | undefined)?.outgoing;
        const chunks = response[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
        let drained = false;
        const body = new ReadableStream<Uint8Array>({
          pull: async (controller) => {
            let next: IteratorResult<Buffer>;
            try { next = await chunks.next(); } catch (error) { finish(undefined); throw error; }
            if (next.done === true) {
              drained = true;
              controller.close();
              // Answered with no connection to watch, as a test's request is:
              // its last byte is taken, and so sent
              if (outgoing === undefined) finish(held);
              return;
            }
            if (read) transfer?.add(next.value.length);
            controller.enqueue(new Uint8Array(next.value.buffer, next.value.byteOffset, next.value.length));
          },
          cancel: () => { response.destroy(); finish(undefined); },
        }, { highWaterMark: 0 });
        // Its last byte has left once the answer has finished: a connection
        // that closed before is a transfer cut short, of an object the rack
        // does not hold
        outgoing?.once('finish', () => finish(drained ? held : undefined));
        outgoing?.once('close', () => finish(drained && outgoing.writableFinished ? held : undefined));
        return new Response(body, { status: response.statusCode ?? 502, headers });
      } catch (err) {
        finish(undefined);
        // A rack that went away is owed no answer, and a data URL that ended
        // under its transfer (its lease was reclaimed or ended, or its time
        // ran out) says so: the rack asks for the object's URL again. Neither
        // is a failure of the hub's.
        if (c.req.raw.signal.aborted) return new Response(null, { status: 499 });
        if (signal.aborted) return c.text('The data URL ended', 410);
        throw err;
      }
    });
    return app;
  }

  /** Aborts outstanding transfers and clears unreferenced log timers on shutdown. */
  close(): void {
    for (const cap of this.capabilities.values()) cap.abort.abort();
    for (const buffer of this.logs.values()) if (buffer.timer !== undefined) clearTimeout(buffer.timer);
    this.capabilities.clear();
    this.committedReceipts.clear();
    this.logs.clear();
    this.transfers.clear();
    this.manifests.clear();
    this.manifestBytes = 0;
    this.envKeys.clear();
  }
}
