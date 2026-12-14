/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Machine-authenticated /api/rack routes (epic #67 design §9).
 *
 * #72 ships the identity half: the enrollment exchange (`POST /rack/enroll`,
 * authenticated by the single-use enrollment token itself) and the
 * **machine-auth middleware** every other /rack/* route sits behind.
 * #73 adds the dispatch protocol behind that middleware:
 * - `POST /rack/lease` — long-poll claim of the next matching task
 * - `POST /rack/heartbeat` — liveness + stop signals for dead leases
 * - `POST /rack/lease/extend` — visibility refresh while running
 * - `POST /rack/complete` — terminal result (accepted-and-discarded)
 * #74 adds the data plane:
 * - `POST /rack/storage` — inline bytes / presigned URLs for a claimed
 *   lease's objects (scope-validated, review F5) + the output PUT targets
 * - `POST /rack/logs` — batched stdout/stderr → LogStore
 *
 * #214 moves the guest onto e3-core's own execution:
 * - a lease is refused to an agent older than `LEASE_MIN_AGENT`;
 * - the claim of a task or unit lease mints its attempt and records it
 *   `running`, stamped with the rack launch; the completion records its
 *   outcome, discards what it wrote and never committed, and wakes a run
 *   parked on it (#208);
 * - `/rack/storage` admits exactly the lease's closure, and takes the objects
 *   its guest wrote in by checksum-bound PUTs and their commits.
 *
 * Rack protocol 3 makes the wire one a rack and its sources of several e3
 * releases all read:
 * - `GET /rack/hello` answers, to anyone who can reach it, the protocol the
 *   source speaks and its e3 release, in JSON;
 * - every other request names the protocol in a header, and one that names
 *   another, or none, is refused `426` before its body is read;
 * - a success is the BEAST2 of the route's own type, with no envelope, and a
 *   refusal is a status and JSON (`protocol/rack-json.ts`): the status says
 *   whether to send the request again, the code why;
 * - a heartbeat carries what the rack is and has (its report), and a poll
 *   what it may be answered with (its offer);
 * - a lease is granted with its scope (a split task's execution, or a whole
 *   session's) only to a rack whose report names the feature, and the
 *   heartbeat's answer names the scopes of the rack's that ended;
 * - a lease is granted with its repository's object key only to a rack whose
 *   report names `sealed-objects`, the key kept by the source and in no
 *   stored lease.
 *
 * A rack token authenticates ONLY these routes — it is invisible to the
 * human `jwtAuthorizer`, so it can never reach the human/admin API.
 */

import { Hono } from 'hono';
import { setTimeout as delay } from 'node:timers/promises';
import type { Context, Next } from 'hono';
import { rackBodyLimit } from './body-limit.js';
import { mapBounded } from './bounded.js';
import { BooleanType, IntegerType, StringType, compareFor, equalFor, none, some, variant } from '@elaraai/east';
import { isObjectHash, uuidv7, type LogStore } from '@elaraai/e3-core';
import {
  RackEnrollRequestType,
  RackEnrollResponseType,
  RackLeaseRequestType,
  RackLeaseGrantType,
  RackHeartbeatRequestType,
  RackHeartbeatResponseType,
  RackExtendRequestType,
  RackWatchRequestType,
  RackWatchResponseType,
  RACK_WATCH_MAX_LEASES,
  RackCompleteRequestType,
  RackCompleteResponseType,
  RackStorageRequestType,
  RackStorageResponseType,
  RackLogsRequestType,
  RACK_CALL_VALUE_OBJECTS,
  RACK_DATA_ORIGINS,
  RACK_SEALED_OBJECTS,
  RACK_INLINE_MAX_HEADER,
  RACK_INLINE_OBJECTS,
  RACK_TIER_MANIFESTS,
  RACK_PASS_OVER_MS,
  RACK_PROTOCOL,
  RACK_PROTOCOL_HEADER,
  RACK_TRANSFERS_AT_ONCE,
  RACK_WAITING_HEADER,
  RACK_MANIFESTS_WANTED_HEADER,
  readRackInlineMax,
  RACK_SCOPES_ENDED_HEADER,
  rackScopesEndedFitting,
  readRackOffer,
  readRackReport,
  type RackCompleteRequest,
  type RackWaiting,
  type RackEnrollRequest,
  type RackHeartbeatRequest,
  type RackHeartbeatResponse,
  type RackLeaseRef,
  type RackLogsRequest,
  type RackHello,
  type RackObjectDescriptor,
  type RackOffer,
  type RackRegistration,
  type RackReport,
  type RackStorageRequest,
  type RackStorageResponse,
  type RackWriteTarget,
} from '../protocol/index.js';
import { answer, refuse, decodeBody } from './beast2.js';
import { E3_RACK_VERSION } from '../version.js';
import { updateRack, type RackRegistry } from '../registry/rack-registry.js';
import type { RunnerRun } from '../runner-event.js';
import { MAX_LEASE_TARGETS, type RackLeaseStore, type RackLeaseRecord } from '../lease/lease-store.js';
import type { RackInlineRoom, RackStorageBridge } from './storage-bridge.js';
import { envLayerBlobKey, type EnvIndexStore, type EnvLayerManifest } from './env-publication.js';
import { isFunctionLease, isLeaseEventV2, isRunLease, leaseFits, leaseReserve, leaseRun, readRackLeaseResources, readRackLeaseScope, readRackReason, readRackRetries,
  writeRackLeaseObjectKey, type RackLeaseEvent, type RackLeaseResources, type RackLeaseResult, type RackLeaseScope } from '../protocol/task-envelope.js';
import { DEFAULT_HEALTHY_WINDOW_MS, DEFAULT_VISIBILITY_MS, heartbeatCapacity, leaseRefusal } from './dispatch.js';
import { backendLeaseCoordinator, type LeaseCoordinator } from '../lease/coordinator.js';
import {
  hashToken,
  generateRackToken,
  RACK_TOKEN_PREFIX,
  ROTATION_AGE_MS,
  ROTATION_REOFFER_MS,
  ROTATION_GRACE_MS,
  type MachineIdentityStore,
} from '../identity/machine-identity.js';

/**
 * Hono env for rack routes: the middleware resolves the caller's identity
 * and stashes what the routes need — the registration (quarantine checks)
 * and the presented token's pre-activation state (rotation decisions).
 */
export type RackEnv = {
  Variables: {
    rackId: string;
    registration: RackRegistration;
    tokenIssuedAt: Date;
    /** The presented token's status BEFORE any activation this request. */
    tokenStatus: 'current' | 'pending' | 'grace';
  };
};

/** Dispatch tuning — injectable so route tests run in milliseconds. */
export interface RackRouteOptions {
  /** Shares the dispatcher's fence for record, transfer and lease transitions. */
  coordinator?: LeaseCoordinator;
  /** Clock for identity, health and visibility (not the long-poll deadline). */
  now?: () => number;
  /** Stops outstanding lease polls when their host shuts down. */
  signal?: AbortSignal;
  /**
   * Optional per-candidate gate: whether the rack may take the lease, given
   * what its poll offers. Asked under the lease's fence when the offer holds
   * the lease, and before a lease the offer does not hold is waited for,
   * outside the fence: a lease the rack may not take holds no line at it.
   */
  canClaim?: (rack: RackRegistration, lease: RackLeaseRecord, offer: RackOffer) => boolean | Promise<boolean>;
  /**
   * Whether a rack could hold a lease's work with nothing else on it: its
   * whole resources hold the lease's cores, GPU and cap, and it gives its GPU
   * to the lease's tier when the lease asks for one (`rackEverHolds`). A rack
   * that never could is never granted the lease, though its offer holds what
   * the lease reserves (the work may grow to its cap there), and the lease
   * holds no line at it; one that has waited {@link RACK_PASS_OVER_MS} holds
   * the line at a rack that could. Given the lease too, whose tier it may
   * judge by. By default every rack could.
   */
  canEverHold?: (rack: RackRegistration, needs: RackLeaseResources, lease: RackLeaseRecord) => boolean;
  /** How many leases of the queue a poll looks through for one its rack's
   *  offer holds (default 10). */
  claimLookahead?: number;
  /**
   * Told what a rack is and has, with each of its heartbeats. Answers the
   * digests of the tier manifests the report names whose text the source
   * holds none of, which the heartbeat's answer names
   * ({@link RACK_MANIFESTS_WANTED_HEADER}): the rack sends their text with its
   * next heartbeat, and the digest alone of every other. `bootId` is the
   * boot the heartbeat came from, by which a host keeps the report: read
   * back from the registration it could be a later heartbeat's, so it is
   * always given.
   */
  onReport?: (rackId: string, report: RackReport, bootId: string) => readonly string[] | void | Promise<readonly string[] | void>;
  /** Told a rack asked in another protocol, or named none, and was refused:
   *  what its request named. */
  onIncompatible?: (rackId: string, protocol: string | undefined) => void | Promise<void>;
  /** The object and layer transfers the hello says the source serves one rack
   *  at once (default {@link RACK_TRANSFERS_AT_ONCE}). */
  transfersAtOnce?: number;
  /** Notifies session waiters after a transition and its record writes. */
  onLeaseSignal?: (signal: RackLeaseSignal) => void | Promise<void>;
  /** Told object hashes committed or found already held on a storage write for a held lease. */
  onWritesCommitted?: (lease: RackLeaseRecord, hashes: readonly string[]) => void;
  /**
   * Long-poll window for /rack/lease. Must sit comfortably inside API
   * Gateway's hard 29 s response cap (design picks ≤ ~25 s; each idle agent
   * holds ~1 API-Lambda invocation continuously — the documented standing
   * cost of the pull model).
   */
  leaseWindowMs?: number;
  /** Claim re-check interval while long-polling. */
  pollIntervalMs?: number;
  /** Maximum idle claim interval; defaults to pollIntervalMs (no backoff). */
  pollMaxMs?: number;
  /** Idle policy refresh interval; defaults to every check. Claims always read it afresh. */
  policyRecheckMs?: number;
  /** Read-only cancellation watch window (default 20 s, capped at 20 s). */
  watchWindowMs?: number;
  /** Re-check cancellation while a watch is held (default 250 ms). */
  watchPollIntervalMs?: number;
  /** Visibility window granted on claim and per extension. */
  visibilityMs?: number;
  /** #94 Slice B: published-env index — absent means env resolution is
   *  unavailable (requests for it error; racks fall back to cloud). */
  envIndex?: EnvIndexStore;
  /** The deployment's e3 version: what the hello names (default this
   *  build's), and which published env build is read for a lease that names
   *  no release of its own. */
  e3Version?: string;
  /**
   * Whether the source takes a call's value as an object of its store: its
   * hello names {@link RACK_CALL_VALUE_OBJECTS}, and a function lease's
   * completion may name its value by hash, as the output it commits. Set it
   * only where what reads a call's result reads such a value. Absent, no
   * agent sends one, a value too large to carry inline runs elsewhere, and a
   * call writes nothing to the store, its staging included: a function lease
   * that stages an output is refused (`403 forbidden`).
   */
  callValueObjects?: boolean;
  /**
   * Whether the source reads the manifests of the tiers a rack boots
   * environments over, from the rack's report: its hello names
   * {@link RACK_TIER_MANIFESTS}, and a rack sends it each manifest's text.
   * Set it where {@link onReport} keeps them. Absent, no rack sends one.
   */
  tierManifests?: boolean;
  /**
   * Whether the source serves a storage request's objects inline up to the
   * size the request names ({@link RACK_INLINE_MAX_HEADER}): its hello names
   * {@link RACK_INLINE_OBJECTS}, and a rack names the size, and asks for the
   * small objects of a lease's closure as the lease starts. Set it where the
   * bridge holds objects' bytes at hand. Absent, the hello names none and no
   * rack names a size; one that does is served as it asks all the same.
   */
  inlineObjects?: boolean;
  /**
   * The origins beside its own that the source builds data URLs on, asked as
   * each hello is answered, so a change to them is said at once: the hello
   * names {@link RACK_DATA_ORIGINS} and lists them while there are any. The
   * bridge builds a URL on them only for a rack whose report names the
   * feature. Absent or empty, the hello names neither.
   */
  dataOrigins?: () => readonly string[];
  /**
   * Wakes a dataflow's parked run once a rack attempt's outcome is recorded
   * (#208): `wakeRun` over the run's pointer, which asks the deployment's
   * waker. Absent, only the park's backstop wakes it.
   */
  wake?: (repo: string, run: RunnerRun) => Promise<boolean>;
  /**
   * The scopes of the source's leases (`RackLeaseEvent.scope`): which
   * rack is granted a lease with its scope, and the scopes that ended of
   * those a rack holds. Absent, every lease is granted without its scope, and
   * no answer names one.
   */
  splitScopes?: RackSplitScopes;
  /**
   * The source's repositories' object keys (`RackLeaseEvent.objectKey`):
   * which rack is granted a lease with its repository's key. Given, the
   * hello names {@link RACK_SEALED_OBJECTS}: a rack honours a key only from a
   * source whose hello names it. Absent, every lease is granted without one.
   */
  objectKeys?: RackObjectKeys;
  /**
   * The asks of the source's run leases (`RACK_RUNS`), which their racks
   * poll, answer and send logs for (`/api/rack/run/*`). Absent, the source
   * leases no rack run, and those routes refuse.
   */
  runs?: RackRunRelay;
}

/**
 * Where a source keeps a key for each of its repositories, for the racks that
 * keep what they fetched only sealed (`RACK_SEALED_OBJECTS`): every lease
 * such a rack is granted carries its repository's key, which no stored lease
 * holds.
 */
export interface RackObjectKeys {
  /**
   * The key a rack's lease of a repository is granted with, made the first
   * time it is asked for and kept by the source before it is answered; none
   * for a rack whose report does not name `sealed-objects`. Asked under the
   * lease's fence before the lease is claimed, so a key that cannot be kept,
   * or is not `RACK_OBJECT_KEY_BYTES` long, claims nothing; and asked only of
   * a poll from the boot the rack's registration last heard from, so a
   * restarted agent that has not yet reported is granted none.
   *
   * @param rackId - The rack that claims the lease
   * @param repo - The lease's repository
   * @param bootId - The boot the poll came from: a host that decides by the
   *   rack's report gives a key only when that report came from this boot
   * @returns The key's `RACK_OBJECT_KEY_BYTES` bytes, or undefined to grant
   *   the lease without one
   */
  keyFor(rackId: string, repo: string, bootId: string): Promise<Uint8Array | undefined>;
}

/** An ask of a run lease, as its rack is given it. */
export interface RackRunAsk {
  /** Its number in the lease, from 1 */
  readonly seq: number;
  /** The task's name */
  readonly taskName: string;
  /** Its task object's hash */
  readonly taskHash: string;
  /** The hash of the inputs its asker found it with */
  readonly inputsHash: string;
}

/**
 * Where a source keeps its run leases' asks (`RACK_RUNS`): what its sessions
 * asked of each, what the lease's rack answered, and where a task's log goes.
 */
export interface RackRunRelay {
  /**
   * The asks after `after` the lease's rack has not answered, waiting up to
   * `waitMs` for one; and whether the lease has ended.
   */
  asks(repo: string, leaseId: string, after: number, waitMs: number, signal: AbortSignal): Promise<{ asks: RackRunAsk[]; ended: boolean }>;
  /** Takes the rack's answers, each a `ReplicaRunAnswer`: one already answered is dropped. */
  answer(repo: string, leaseId: string, answers: readonly { readonly seq: number; readonly answer: unknown }[]): Promise<void>;
  /** Hands an ask's task's log to its asker: false when the ask is not the lease's. */
  logs(repo: string, leaseId: string, seq: number, chunks: readonly { readonly stream: 'stdout' | 'stderr'; readonly text: string }[]): Promise<boolean>;
}

/** The most asks a rack is given at once. */
const RUN_ASKS_AT_ONCE = 1024;

/** A request of the run routes: its JSON, checked. */
function runRequest(value: unknown): { repo: string; leaseId: string } & Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('not an object');
  const { repo, leaseId } = value as Record<string, unknown>;
  if (typeof repo !== 'string' || typeof leaseId !== 'string' || repo.length === 0 || leaseId.length === 0
    || Buffer.byteLength(repo) > 1024 || Buffer.byteLength(leaseId) > 1024) throw new Error('no lease');
  return value as { repo: string; leaseId: string } & Record<string, unknown>;
}

/**
 * Where the rack routes keep a source's scopes — a split task's execution, or
 * a whole session's: which rack holds a scope, and which of a rack's scopes
 * have ended.
 */
export interface RackSplitScopes {
  /**
   * Whether the rack is granted a lease with its scope: its report names
   * `split-scopes`, and the scope has not ended. Told as the rack claims the
   * lease, so a scope it answers true of is the rack's to be told the end of.
   *
   * @param rackId - The rack that claimed the lease
   * @param scope - The lease's scope
   * @returns Whether the grant carries the scope
   */
  granted(rackId: string, scope: RackLeaseScope): boolean;
  /**
   * The scopes the rack was granted a lease of that have ended since its last
   * heartbeat, as many as one answer's header holds
   * (`rackScopesEndedFitting`): each is answered once, and those past them
   * with the next heartbeat, so they are let go only once taken here.
   *
   * @param rackId - The rack whose heartbeat it is
   * @returns The scopes' ids
   */
  ended(rackId: string): readonly string[];
}

/** A committed route transition that waiters may observe. */
export type RackLeaseSignal =
  | { kind: 'claimed'; repo: string; leaseId: string; rackId: string }
  | { kind: 'extended'; repo: string; leaseId: string }
  | { kind: 'completed'; repo: string; leaseId: string; disposition: 'recorded' | 'idempotent' | 'discarded' };

/**
 * Where the rack routes keep a lease's attempt (#214): its records, its log
 * lines, and the store its output is checked whole in.
 */
export interface RackAttemptStore {
  /** Computes/reads the admitted closure in the repository-owning session. */
  closure(lease: RackLeaseRecord): Promise<readonly string[]>;
  /** Records an owner, then the newly claimed attempt as running. */
  running(lease: RackLeaseRecord, bootId: string): Promise<void>;
  /** Ends a prior attempt when reclaimed, superseded or cancelled. */
  stopped(lease: RackLeaseRecord, how: 'interrupted' | 'cancelled', cause: string): Promise<void>;
  /** Records the outcome after flushing the attempt's logs. */
  outcome(lease: RackLeaseRecord, result: RackLeaseResult): Promise<void>;
  /** Verifies and re-references the complete output graph before success. */
  verifyOutput(lease: RackLeaseRecord, outputHash: string): Promise<boolean>;
  /** Repository-session log sink. A flush is per attempt. */
  readonly logs: Pick<LogStore, 'append'> & Partial<Pick<LogStore, 'flush'>>;
}

/** The most objects one `/rack/storage` request declares or commits. */
export const MAX_STORAGE_OBJECTS = 256;

/**
 * The most bytes of objects one `/rack/storage` reply carries inline: the
 * rest of its objects are URLs. A reply is held whole in memory as it is
 * built and read; 2 MiB is some hundreds of segments, and some 140 ms of a
 * link of 15 MB/s, against a round trip of tens of milliseconds.
 */
export const RACK_INLINE_REPLY_BYTES = 2 * 1024 * 1024;

/** The largest object a write target is issued for: one checksum-bound PUT. */
export const MAX_RACK_OBJECT_BYTES = 5 * 1024 ** 3;

/** The leases whose closures a route keeps read, the least recently used forgotten first. */
const CLOSURE_CACHE_LIMIT = 64;
/** Bound backend reads and signing work without serializing each object. */
const STORAGE_READS_AT_ONCE = 8;

const DEFAULT_LEASE_WINDOW_MS = 20_000;
/** Claim re-check cadence inside a held window. 250 ms keeps interactive
 *  function calls (#83) snappy — pickup is bounded by this, not the window —
 *  at the cost of ~4 small listClaimable queries/s per idle agent (cents/day
 *  on DynamoDB on-demand; the held API-Lambda invocation dominates cost
 *  either way). */
const DEFAULT_POLL_INTERVAL_MS = 250;

const equalString = equalFor(StringType);
const compareInteger = compareFor(IntegerType);

function unauthorized(message: string): Response {
  return refuse(401, 'unauthorized', message);
}

/** A request this build cannot read: not sent again as it is. */
function invalid(message: string): Response {
  return refuse(400, 'invalid-request', message);
}

/** What the source could not do now, and may once asked again. */
function unavailable(message: string): Response {
  return refuse(503, 'source-unavailable', message);
}

/**
 * Machine-auth middleware for /rack/* routes: validates the bearer rack
 * token (by at-rest hash) and re-resolves the rack's registration so a
 * deregistered rack is rejected immediately — revocation needs no token
 * bookkeeping.
 *
 * Rotation activation (D12, #90) lives here: the FIRST authenticated use
 * of a `pending` successor promotes it to `current` and puts the token it
 * replaces on the ROTATION_GRACE fuse — on any rack route, so activation
 * is observed wherever the agent switches.
 *
 * @param identityStore - Machine-credential persistence
 * @param settingsStore - Rack registry (registration existence = not revoked)
 * @param now - Clock for token rotation and grace expiry
 * @returns Machine authentication middleware
 * @example
 * app.use('/api/rack/*', createRackAuth(identities, registry));
 */
export function createRackAuth(
  identityStore: MachineIdentityStore,
  settingsStore: RackRegistry,
  now: () => number = Date.now,
) {
  return async (c: Context<RackEnv>, next: Next): Promise<Response | void> => {
    const header = c.req.header('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
    if (!token.startsWith(RACK_TOKEN_PREFIX)) {
      return unauthorized('Rack token required');
    }
    const tokenHash = hashToken(token);
    const record = await identityStore.getRackToken(tokenHash);
    if (record === null) {
      return unauthorized('Unknown rack token');
    }
    if (record.graceUntil !== undefined && record.graceUntil.getTime() <= now()) {
      return unauthorized('Superseded rack token (rotation grace elapsed)');
    }
    const registration = await settingsStore.getRack(record.rackId);
    if (registration === null) {
      return unauthorized('Rack is deregistered');
    }
    if (record.status === 'pending') {
      await identityStore.promoteRackToken(
        record.rackId,
        tokenHash,
        new Date(now() + ROTATION_GRACE_MS),
      );
    }
    c.set('rackId', record.rackId);
    c.set('registration', registration);
    c.set('tokenIssuedAt', record.issuedAt);
    c.set('tokenStatus', record.status);
    await next();
  };
}

/**
 * Create the /api/rack routes: the enrollment exchange (#72), the dispatch
 * protocol (#73), the data plane (#74), and a lease's attempt (#214).
 *
 * @param identityStore - Machine-credential persistence
 * @param settingsStore - Rack registry
 * @param leaseStore - Lease persistence (the pull queue)
 * @param bridge - Object data-plane (presign/inline/commit)
 * @param attempts - Where a lease's attempt is kept: its records, its log
 *   lines, and the store its output is checked whole in
 * @param options - Long-poll/visibility tuning, and the waker
 * @returns The rack machine API
 * @example
 * const app = createRackRoutes(identities, registry, leases, bridge, attempts);
 */
export function createRackRoutes(
  identityStore: MachineIdentityStore,
  settingsStore: RackRegistry,
  leaseStore: RackLeaseStore,
  bridge: RackStorageBridge,
  attempts: RackAttemptStore,
  options?: RackRouteOptions,
) {
  const now = options?.now ?? Date.now;
  const coordinator = options?.coordinator ?? backendLeaseCoordinator;
  const leaseWindowMs = options?.leaseWindowMs ?? DEFAULT_LEASE_WINDOW_MS;
  const pollIntervalMs = options?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const pollMaxMs = Math.max(pollIntervalMs, options?.pollMaxMs ?? pollIntervalMs);
  const policyRecheckMs = Math.max(0, options?.policyRecheckMs ?? 0);
  const visibilityMs = options?.visibilityMs ?? DEFAULT_VISIBILITY_MS;
  const claimLookahead = Math.max(1, options?.claimLookahead ?? 10);
  /** What a queued lease asks of a rack; undefined for one that names
   *  nothing, or whose resources do not read, which a rack admits as before. */
  const leaseNeeds = (lease: RackLeaseRecord): RackLeaseResources | undefined => {
    try { return readRackLeaseResources(lease.event.resources); } catch { return undefined; }
  };
  const watchWindowMs = Math.max(1, Math.min(20_000, options?.watchWindowMs ?? 20_000));
  const watchPollIntervalMs = Math.max(1, options?.watchPollIntervalMs ?? 250);
  const envIndex = options?.envIndex;
  const e3Version = options?.e3Version;
  const { logs } = attempts;
  const app = new Hono<RackEnv>();
  /** A lease's event as the rack that claimed it is granted it: with its
   *  split scope only where the source keeps the rack's scopes and the rack
   *  takes them, so an agent that does not is never told one; and with its
   *  repository's object key only where the source gave one for the rack,
   *  never a key a stored event holds. */
  const grantedEvent = (event: RackLeaseEvent, rackId: string, objectKey: string | undefined): RackLeaseEvent => {
    const { scope: named, objectKey: _stored, ...work } = event;
    const scope = named === undefined ? undefined : readRackLeaseScope(named);
    const scoped = scope !== undefined && options?.splitScopes?.granted(rackId, scope) === true;
    return { ...work, ...(scoped && { scope }), ...(objectKey !== undefined && { objectKey }) };
  };

  const auth = createRackAuth(identityStore, settingsStore, now);
  app.use('/api/rack/lease', auth);
  app.use('/api/rack/heartbeat', auth);
  app.use('/api/rack/lease/extend', auth);
  app.use('/api/rack/lease/watch', auth);
  app.use('/api/rack/complete', auth);
  app.use('/api/rack/storage', auth);
  app.use('/api/rack/logs', auth);
  app.use('/api/rack/run/*', auth);
  // After the credential, so the rack that asked is known, and before the
  // body: an agent of another protocol is told so, never read. An enrolment
  // shows no credential, and its token is not consumed by a refusal.
  const speaks = async (c: Context<RackEnv>, next: Next): Promise<Response | void> => {
    const named = c.req.header(RACK_PROTOCOL_HEADER);
    if (named === String(RACK_PROTOCOL)) { await next(); return; }
    const asking = c.get('rackId') as string | undefined;
    if (asking !== undefined) await options?.onIncompatible?.(asking, named);
    return refuse(426, 'upgrade-required',
      `this source speaks rack protocol ${RACK_PROTOCOL}, and the request ${named === undefined ? 'names none' : `names ${named}`}: update the rack's agent`);
  };
  for (const route of ['enroll', 'lease', 'heartbeat', 'lease/extend', 'lease/watch', 'complete', 'storage', 'logs', 'run/*']) {
    app.use(`/api/rack/${route}`, speaks);
  }
  app.use('/api/rack/run/*', rackBodyLimit(2 * 1024 * 1024));
  app.use('/api/rack/lease/watch', rackBodyLimit(256 * 1024));
  for (const route of ['enroll', 'lease', 'heartbeat', 'lease/extend', 'complete', 'storage', 'logs']) {
    app.use(`/api/rack/${route}`, rackBodyLimit(route === 'enroll' ? 64 * 1024 : 2 * 1024 * 1024));
  }

  // GET /api/rack/hello — what an agent asks before it shows any credential:
  // the protocol this source speaks, its e3 release, its limits, and what it
  // takes beyond the protocol. JSON, so an agent of any protocol reads it.
  const callValueObjects = options?.callValueObjects === true;
  const features = [...(callValueObjects ? [RACK_CALL_VALUE_OBJECTS] : []), ...(options?.tierManifests === true ? [RACK_TIER_MANIFESTS] : []),
    ...(options?.inlineObjects === true ? [RACK_INLINE_OBJECTS] : []), ...(options?.objectKeys !== undefined ? [RACK_SEALED_OBJECTS] : [])];
  app.get('/api/rack/hello', () => {
    // As configured when asked: a hub's data origins change as it runs
    const dataOrigins = [...(options?.dataOrigins?.() ?? [])];
    // A source with none says the hello it said before them
    const hello: RackHello = {
      protocol: RACK_PROTOCOL,
      e3: e3Version ?? E3_RACK_VERSION,
      limits: { transfersAtOnce: options?.transfersAtOnce ?? RACK_TRANSFERS_AT_ONCE },
      features: dataOrigins.length > 0 ? [...features, RACK_DATA_ORIGINS] : features,
      ...(dataOrigins.length > 0 && { dataOrigins }),
    };
    return new Response(JSON.stringify(hello), { headers: { 'Content-Type': 'application/json' } });
  });

  /**
   * Resolve a lease the caller actively holds — the scope gate for the
   * data-plane routes (review F5): storage/logs are per-lease capabilities,
   * not rack-wide ones.
   */
  const heldLease = async (repo: string, leaseId: string, rackId: string): Promise<RackLeaseRecord | null> => {
    const lease = await leaseStore.get(repo, leaseId);
    if (lease === null || lease.status !== 'claimed' || lease.claimedBy !== rackId) return null;
    return lease;
  };

  const forbidden = (message: string): Response => refuse(403, 'forbidden', message);

  /**
   * Every object a held lease may read: its closure (#214), and, for one
   * recorded as an object, that object. A closure never changes, so the
   * hashes of the leases asked after most recently are kept.
   */
  const closures = new Map<string, Promise<Set<string>>>();
  const admitted = (lease: RackLeaseRecord): Promise<Set<string>> => {
    const key = `${lease.repo} ${lease.leaseId}`;
    let hashes = closures.get(key);
    if (hashes === undefined) {
      hashes = attempts.closure(lease).then((list) => new Set(list));
      hashes.catch(() => closures.delete(key));
    } else {
      closures.delete(key);
    }
    closures.set(key, hashes);
    if (closures.size > CLOSURE_CACHE_LIMIT) closures.delete(closures.keys().next().value!);
    return hashes;
  };

  /** Serialize registration patches with revocation. Only heartbeats refresh health. */
  const touchRack = (rackId: string, patch: (registration: RackRegistration) => Partial<RackRegistration> = () => ({})): Promise<RackRegistration | null> =>
    coordinator.run('@rack', rackId, () => updateRack(settingsStore, rackId, patch));

  // POST /api/rack/enroll — exchange a single-use enrollment token for a
  // long-lived rack token. The enrollment token is the sole authentication.
  app.post('/api/rack/enroll', async (c) => {
    let request: RackEnrollRequest;
    try {
      request = (await decodeBody(c, RackEnrollRequestType)) as RackEnrollRequest;
    } catch {
      return unauthorized('Invalid enrollment request body');
    }
    const consumed = await identityStore.consumeEnrollmentToken(
      hashToken(request.enrollmentToken),
      new Date(now()),
    );
    if (!consumed) {
      return unauthorized('Invalid, expired, or already-used enrollment token');
    }

    const rackId = uuidv7();
    const { token: rackToken, tokenHash } = generateRackToken();
    const enrolledAt = new Date(now());
    await identityStore.putRackToken(tokenHash, rackId, enrolledAt, 'current');

    // Boot identity starts empty: the first heartbeat's bootId is ADOPTED
    // as approved (the admin authorized this start by minting the token
    // moments ago); only later restarts can differ and quarantine.
    const registration: RackRegistration = {
      rackId,
      label: request.hostInfo.label,
      enrolledAt,
      tiers: request.hostInfo.tiers,
      capacity: request.hostInfo.capacity,
      lastSeenAt: enrolledAt,
      agentVersion: request.hostInfo.agentVersion,
      healthy: false,
      lastBootId: none,
      approvedBootId: none,
    };
    await settingsStore.putRack(registration);

    return answer(RackEnrollResponseType, { rackId, rackToken });
  });

  // POST /api/rack/lease — long-poll claim of the next task matching the
  // agent's tiers. 204 when the window closes with nothing claimable.
  app.post('/api/rack/lease', async (c) => {
    const rackId = c.get('rackId');
    let tiers: string[];
    let bootId: string;
    let offer: RackOffer;
    try {
      const request = await decodeBody(c, RackLeaseRequestType);
      tiers = request.tiers;
      bootId = request.bootId;
      offer = readRackOffer(request.offer);
    } catch {
      return invalid('Invalid lease request body');
    }
    // Converge the ADVERTISED tiers into the registration (found live: a
    // re-install with widened --tiers left the registry on the enrollment-
    // time tier set forever — heartbeats never carry tiers, so routing and
    // the fleet UI kept refusing c/full work the agent could run). The
    // tier list the agent POLLS with is exactly what it can execute.
    if (await touchRack(rackId, () => ({ tiers })) === null) return unauthorized('Rack is deregistered');
    // #214: an agent older than LEASE_MIN_AGENT cannot run a v2 lease: it is
    // refused, and told to upgrade. The registration's version is refreshed
    // by every heartbeat; the dispatch routes no work at such a rack either
    const refusal = leaseRefusal(c.get('registration').agentVersion);
    if (refusal !== null) {
      return refuse(426, 'upgrade-required', refusal);
    }

    const deadline = Date.now() + leaseWindowMs;
    let waiting: RackWaiting | undefined;
    let lineWaiting: RackWaiting | undefined;
    let waitMs = pollIntervalMs;
    let policyCheckedAt = Number.NEGATIVE_INFINITY;
    let requireStartApproval = false;
    const signal = options?.signal ? AbortSignal.any([c.req.raw.signal, options.signal]) : c.req.raw.signal;
    for (;;) {
      if (signal.aborted) return c.body(null, 204);
      waiting = undefined;
      lineWaiting = undefined;
      const currentRack = await settingsStore.getRack(rackId);
      if (currentRack === null) return unauthorized('Rack is deregistered');
      // Start-approval quarantine (D12): only the APPROVED boot receives
      // work, judged against the request's own bootId — no heartbeat
      // ordering can leak a grant to an unapproved restart. The check
      // lives INSIDE the poll loop: a quarantined agent holds its window
      // open like any idle agent (same pacing, no hot 204 loop) and an
      // approval landing mid-window grants within the current poll interval.
      // Only idle checks may reuse a policy; every actual claim revalidates it.
      if (Date.now() - policyCheckedAt >= policyRecheckMs) {
        requireStartApproval = (await settingsStore.getRackSecurityPolicy())?.requireStartApproval === true;
        policyCheckedAt = Date.now();
      }
      const quarantined = requireStartApproval
        && !(currentRack.approvedBootId.type === 'some' && equalString(currentRack.approvedBootId.value, bootId));

      if (!quarantined && currentRack.healthy && compareInteger(currentRack.capacity, 0n) > 0
        && currentRack.lastSeenAt.getTime() >= now() - DEFAULT_HEALTHY_WINDOW_MS) {
        const candidates = await leaseStore.listClaimable(tiers, now(), claimLookahead);
        let available = offer;
        let lineHeld = false;
        let gpuLineHeld = false;
        for (const candidate of candidates) {
          // A lease written before #214 is no work this build runs
          if (!isLeaseEventV2(candidate.event)) continue;
          // A lease is granted to a rack whose offer holds what it asks. One
          // the offer does not hold is passed over for a while, by smaller
          // work behind it, and then holds the line: what it reserves is set
          // aside from the remaining offer so work that would steal its room
          // waits, while unrelated CPU work on spare cores/memory is not
          // head-of-line blocked behind a lease waiting on a busy GPU.
          const needs = leaseNeeds(candidate);
          // A lease whose cap the rack's whole memory never holds is not its:
          // granted by what it reserves, its work could grow past the host.
          if (needs !== undefined && options?.canEverHold !== undefined && !options.canEverHold(currentRack, needs, candidate)) continue;
          // An unsized non-run lease has an unknown VM footprint and must not
          // pass a lease holding the line; a run lease books no VM of its own.
          if (needs === undefined && lineHeld && !isRunLease(candidate.event)) continue;
          if (needs !== undefined && !leaseFits(needs, available)) {
            // Nor does one this rack may not take: no line is held for work
            // it would never be granted.
            if (options?.canClaim !== undefined && !(await options.canClaim(currentRack, candidate, offer))) continue;
            const ms = Math.max(0, now() - candidate.createdAtMs);
            const entry: RackWaiting = { cores: needs.cores, memoryBytes: leaseReserve(needs), gpus: needs.gpu ? 1 : 0, ms };
            if (waiting === undefined || ms > waiting.ms) waiting = entry;
            if (ms >= RACK_PASS_OVER_MS) {
              lineHeld = true;
              if (lineWaiting === undefined || ms > lineWaiting.ms) lineWaiting = entry;
              // Additional GPU leases queued behind one already holding the
              // GPU line do not carve extra CPU/RAM out of the remaining offer.
              if (!(needs.gpu && available.gpus === 0 && gpuLineHeld)) {
                available = {
                  cores: Math.max(0, available.cores - needs.cores),
                  memoryBytes: Math.max(0, available.memoryBytes - leaseReserve(needs)),
                  gpus: Math.max(0, available.gpus - (needs.gpu ? 1 : 0)),
                };
                if (needs.gpu) gpuLineHeld = true;
                if (available.cores < 1 || available.memoryBytes <= 0) break;
              }
            }
            continue;
          }
          const grant = await coordinator.run(candidate.repo, candidate.leaseId, async () => {
          const current = await leaseStore.get(candidate.repo, candidate.leaseId);
          if (current === null) return null;
          // A lease written before #214 is no work this build runs
          if (!isLeaseEventV2(current.event)) return null;
          // A drain, revocation or policy change can land during the queue read
          // or while waiting for this lease's fence. Never grant from cached permission.
          const [claimRack, security] = await Promise.all([
            settingsStore.getRack(rackId), settingsStore.getRackSecurityPolicy(),
          ]);
          if (claimRack === null) return unauthorized('Rack is deregistered');
          if (signal.aborted || !claimRack.healthy || compareInteger(claimRack.capacity, 0n) <= 0
            || claimRack.lastSeenAt.getTime() < now() - DEFAULT_HEALTHY_WINDOW_MS
            || leaseRefusal(claimRack.agentVersion) !== null
            || (security?.requireStartApproval === true
              && !(claimRack.approvedBootId.type === 'some' && equalString(claimRack.approvedBootId.value, bootId)))) return null;
          if (options?.canClaim !== undefined && !(await options.canClaim(claimRack, current, offer))) return null;
          // The repository's key, for a rack that keeps what it fetched only
          // sealed, and only from the boot its last report came from: kept by
          // the source and written as the grant carries it before the lease is
          // claimed, so a key that cannot be kept, or is none a grant can carry,
          // claims nothing, and the lease waits. A poll of another boot than
          // its registration's last (a restarted agent that has not yet
          // reported) is granted none
          let objectKey: string | undefined;
          try {
            const reported = claimRack.lastBootId.type === 'some' && equalString(claimRack.lastBootId.value, bootId);
            const key = reported ? await options?.objectKeys?.keyFor(rackId, current.repo, bootId) : undefined;
            objectKey = key === undefined ? undefined : writeRackLeaseObjectKey(key);
          } catch (err) {
            console.warn(`rack lease ${candidate.leaseId}: its repository's object key could not be kept: ${messageOf(err)}`);
            return unavailable('The repository\'s object key could not be kept');
          }
          // A task or unit lease's claim runs an attempt, which the cloud
          // records: the rack cannot (#214). A call's and a run's run none
          const attempt = isFunctionLease(candidate.event) || isRunLease(candidate.event) ? undefined : { executionId: uuidv7(), startedAtMs: now() };
          const claimKind = current.status === 'pending' ? 'initial' : 'reclaimed';
          const claimed = await leaseStore.claim(
            candidate.repo,
            candidate.leaseId,
            rackId,
            now() + visibilityMs,
            attempt,
          );
          if (claimed !== null) {
            if (attempt !== undefined) {
              // A rack that went quiet past the lease's visibility runs its
              // attempt no more: this claim's takes over
              if (current.attempt !== undefined) {
                await attempts.stopped(current, 'interrupted',
                  `its rack ${current.claimedBy ?? ''} went quiet past its lease's visibility, and rack ${rackId} took the lease up`)
                  .catch((err: unknown) => console.warn(`rack lease ${candidate.leaseId}: its earlier attempt was not recorded interrupted: ${messageOf(err)}`));
              }
              await attempts.running(claimed, bootId);
            }
            await options?.onLeaseSignal?.({ kind: 'claimed', repo: claimed.repo, leaseId: claimed.leaseId, rackId });
            const response = answer(RackLeaseGrantType, {
              repo: claimed.repo,
              workspace: claimed.workspace,
              leaseId: claimed.leaseId,
              tier: claimed.tier,
              computeSize: claimed.computeSize ?? 'serverless',
              eventJson: JSON.stringify(grantedEvent(claimed.event, rackId, objectKey)),
              visibilityDeadline: new Date(claimed.visibilityDeadlineMs!),
            });
            // Source wall-clock queue time only; never mix clocks across the network.
            response.headers.set('x-e3-rack-claim-kind', claimKind);
            const queueMs = (claimed.claimedAtMs ?? NaN) - claimed.createdAtMs;
            if (claimKind === 'initial' && Number.isSafeInteger(queueMs) && queueMs >= 0) {
              response.headers.set('x-e3-rack-queue-ms', String(queueMs));
            }
            // If an older lease is holding the line ahead of this grant (e.g. a
            // waiting GPU lease while CPU work runs on spare cores), carry it on
            // the 200 grant too so the worker preserves its cross-source line.
            if (lineWaiting !== undefined) response.headers.set(RACK_WAITING_HEADER, JSON.stringify(lineWaiting));
            return response;
          }
          return null;
          });
          if (grant !== null) return grant;
        }
      }
      if (Date.now() + waitMs >= deadline) {
        const idle = c.body(null, 204);
        // What the oldest lease the offer did not hold asks, so the rack
        // holds that much back, across its sources, until it can offer it.
        const reportWaiting = lineWaiting ?? waiting;
        if (reportWaiting !== undefined) idle.headers.set(RACK_WAITING_HEADER, JSON.stringify(reportWaiting));
        return idle;
      }
      await delay(waitMs, undefined, { signal }).catch(() => {});
      waitMs = Math.min(pollMaxMs, Math.round(waitMs * 1.5));
    }
  });

  // POST /api/rack/heartbeat — liveness + which running leases to abandon,
  // plus the D12 lifecycle: boot-identity reporting (first heartbeat after
  // enrollment ADOPTS its bootId as approved — the mint authorized that
  // start), start-approval status, and token-rotation offers.
  app.post('/api/rack/heartbeat', async (c) => {
    const rackId = c.get('rackId');
    let heartbeat: RackHeartbeatRequest;
    let capacity: bigint;
    let report: RackReport;
    try {
      heartbeat = (await decodeBody(c, RackHeartbeatRequestType)) as RackHeartbeatRequest;
      capacity = heartbeatCapacity(heartbeat);
      report = readRackReport(heartbeat.report);
    } catch {
      return invalid('Invalid heartbeat body');
    }

    const registration = await touchRack(rackId, (current) => ({
      healthy: heartbeat.healthy,
      capacity,
      lastSeenAt: new Date(now()),
      agentVersion: heartbeat.agentVersion,
      lastBootId: some(heartbeat.bootId),
      approvedBootId: current.approvedBootId.type === 'none' && current.lastBootId.type === 'none'
        ? some(heartbeat.bootId) : current.approvedBootId,
    }));
    if (registration === null) return unauthorized('Rack is deregistered');
    const wanted = await options?.onReport?.(rackId, report, heartbeat.bootId);
    const { approvedBootId } = registration;

    // A lease is dead to this agent when it is terminal-for-someone-else:
    // cancelled, superseded, gone, or reclaimed by another rack after expiry.
    const running = await mapBounded(heartbeat.runningLeases, STORAGE_READS_AT_ONCE, ref => leaseStore.get(ref.repo, ref.leaseId));
    const stop = heartbeat.runningLeases.filter((_ref, i) => {
      const lease = running[i]!;
      return lease === null || lease.status === 'cancelled' || lease.status === 'superseded'
        || (lease.status === 'claimed' && lease.claimedBy !== rackId);
    });

    const security = await settingsStore.getRackSecurityPolicy();
    const pendingApproval =
      security?.requireStartApproval === true &&
      (approvedBootId.type !== 'some' || !equalString(approvedBootId.value, heartbeat.bootId));

    // Rotation offer (D12): only the rack's CURRENT token ages into an
    // offer — a pending successor was just activated by the middleware
    // (fresh clock), and a grace token proves the agent already holds a
    // newer one. Offers repeat with a FRESH successor at most every
    // ROTATION_REOFFER until first use activates one.
    let rotatedToken: RackHeartbeatResponse['rotatedToken'] = none;
    if (
      c.get('tokenStatus') === 'current' &&
      now() - c.get('tokenIssuedAt').getTime() > ROTATION_AGE_MS
    ) {
      const tokens = await identityStore.listRackTokens(rackId);
      const pending = tokens.find((t) => t.status === 'pending');
      const staleOffer =
        pending !== undefined && now() - pending.issuedAt.getTime() > ROTATION_REOFFER_MS;
      if (pending === undefined || staleOffer) {
        if (pending !== undefined) await identityStore.deleteRackToken(pending.tokenHash);
        const successor = generateRackToken();
        await identityStore.putRackToken(successor.tokenHash, rackId, new Date(now()), 'pending');
        rotatedToken = some(successor.token);
      }
    }

    const response = answer(RackHeartbeatResponseType, { stop, rotatedToken, pendingApproval });
    // The tier manifests whose text the rack sends with its next heartbeat
    if (wanted !== undefined && wanted.length > 0) response.headers.set(RACK_MANIFESTS_WANTED_HEADER, JSON.stringify(wanted));
    // The split scopes of the rack's that ended: what it kept of them goes
    // A source's `ended` answers what fits one answer; one that answers more
    // has the rest cut here, which it does not tell again
    const ended = rackScopesEndedFitting(options?.splitScopes?.ended(rackId) ?? []);
    if (ended.length > 0) response.headers.set(RACK_SCOPES_ENDED_HEADER, JSON.stringify(ended));
    return response;
  });

  // Separate cancellation from health/rotation writes. This request stays
  // open while work is held, and returns promptly after a terminal transition.
  // It never claims work, extends visibility, or exposes another lease's data.
  app.post('/api/rack/lease/watch', async (c) => {
    const rackId = c.get('rackId');
    let refs: RackLeaseRef[];
    try {
      refs = (await decodeBody(c, RackWatchRequestType)).runningLeases;
      if (refs.length === 0 || refs.length > RACK_WATCH_MAX_LEASES
        || refs.some(ref => [ref.repo, ref.leaseId].some(value => !value || Buffer.byteLength(value) > 1024 || /[\x00-\x1f\x7f]/.test(value)))
        || new Set(refs.map(ref => JSON.stringify([ref.repo, ref.leaseId]))).size !== refs.length) throw new Error();
    } catch { return invalid('Invalid cancellation watch'); }
    const signal = options?.signal ? AbortSignal.any([c.req.raw.signal, options.signal]) : c.req.raw.signal;
    const deadline = Date.now() + watchWindowMs;
    for (;;) {
      if (signal.aborted) return c.body(null, 204);
      if (await settingsStore.getRack(rackId) === null) return unauthorized('Rack is deregistered');
      const states = await mapBounded(refs, STORAGE_READS_AT_ONCE, ref => leaseStore.get(ref.repo, ref.leaseId));
      const stop = refs.filter((_ref, i) => {
        const lease = states[i];
        return lease == null || lease.claimedBy !== rackId || lease.status !== 'claimed';
      });
      if (stop.length) return answer(RackWatchResponseType, { stop });
      const remaining = deadline - Date.now();
      if (remaining <= 0) return c.body(null, 204);
      await delay(Math.min(watchPollIntervalMs, remaining), undefined, { signal }).catch(() => {});
    }
  });

  // POST /api/rack/lease/extend — visibility refresh (the running lease's
  // own heartbeat). False when the lease is no longer this rack's.
  app.post('/api/rack/lease/extend', async (c) => {
    const rackId = c.get('rackId');
    let request: { repo: string; leaseId: string };
    try {
      request = await decodeBody(c, RackExtendRequestType);
    } catch {
      return invalid('Invalid extend body');
    }
    const extended = await coordinator.run(request.repo, request.leaseId,
      () => leaseStore.extend(request.repo, request.leaseId, rackId, now() + visibilityMs));
    if (extended) await options?.onLeaseSignal?.({ kind: 'extended', repo: request.repo, leaseId: request.leaseId });
    return answer(BooleanType, extended);
  });

  // POST /api/rack/complete — terminal result. Accepted-and-discarded: a
  // late completion after supersede/cancel/reclaim is a 200 telling the
  // agent to drop local state, never a retryable error. A success's output
  // is in the store FIRST, every object it names (#214), so a completion only
  // ever records an output hash that resolves. The attempt's outcome is
  // recorded before the lease ends, so no reader finds the lease ended and
  // the attempt still running; then what the lease wrote and never committed
  // is discarded, and a run parked on it is woken (#208).
  app.post('/api/rack/complete', async (c) => {
    const rackId = c.get('rackId');
    let request: RackCompleteRequest;
    let result: RackLeaseResult;
    try {
      request = (await decodeBody(c, RackCompleteRequestType)) as RackCompleteRequest;
      result = JSON.parse(request.resultJson) as RackLeaseResult;
      if (typeof result.taskName !== 'string' || (result.status !== 'success' && result.status !== 'failed')) {
        throw new Error('malformed result');
      }
      if (result.state !== undefined && !['success', 'failed', 'error'].includes(result.state)) throw new Error('invalid state');
      if (result.state !== undefined && (result.state === 'success') !== (result.status === 'success')) throw new Error('inconsistent outcome');
      if (result.exitCode !== undefined && !Number.isSafeInteger(result.exitCode)) throw new Error('invalid exit code');
      if (result.peakBytes !== undefined && (!Number.isSafeInteger(result.peakBytes) || result.peakBytes < 0)) throw new Error('invalid peak');
      if (result.duration !== undefined && (!Number.isFinite(result.duration) || result.duration < 0)) throw new Error('invalid duration');
      // Inline bytes determine their own hash below; an agent's claimed hash
      // has no authority, even when it is malformed.
      const inlineSuccess = result.status === 'success' && request.inlineOutput.type === 'some';
      if (!inlineSuccess && result.outputHash !== undefined && (typeof result.outputHash !== 'string' || !isObjectHash(result.outputHash))) throw new Error('invalid output hash');
      if (result.cancelled !== undefined && typeof result.cancelled !== 'boolean') throw new Error('invalid cancellation');
      if (result.error !== undefined && typeof result.error !== 'string') throw new Error('invalid error');
      // A call's value named by hash is the output its completion commits:
      // the object it uploaded, to a source that takes one
      const valueHash = (result.detached as { valueHash?: unknown } | undefined)?.valueHash;
      if (valueHash !== undefined && (!callValueObjects || result.status !== 'success' || typeof valueHash !== 'string' || !isObjectHash(valueHash)
        || result.outputHash !== valueHash || request.outputUploadId.type !== 'some')) throw new Error('a call\'s value named by hash is the output its completion commits');
      // What is stored and handed on is what this build read of them.
      const reason = readRackReason(result.reason);
      const retries = readRackRetries(result.retries);
      if (reason === undefined) delete result.reason; else result.reason = reason;
      if (retries.length === 0) delete result.retries; else result.retries = retries;
    } catch {
      return invalid('Invalid completion body');
    }

    return coordinator.run(request.repo, request.leaseId, async () => {
    // Land the output before any lease transition. Only the lease holder
    // may commit; a fenced-out agent's completion falls through to the
    // state machine below, which discards it without touching storage.
    const held = await heldLease(request.repo, request.leaseId, rackId);
    // A task or unit lease's attempt, which the cloud records (#214)
    const attempt = held !== null && !isFunctionLease(held.event) ? held.attempt : undefined;
    if (held !== null && result.status === 'success') {
      if (request.inlineOutput.type === 'some') {
        // Small output: server computes the hash — the agent's is ignored.
        result.outputHash = await bridge.writeInline(request.repo, request.inlineOutput.value);
      } else if (request.outputUploadId.type === 'some') {
        if (result.outputHash === undefined) {
          return invalid('outputUploadId without outputHash');
        }
        // A whole output, staged: taken in once the store's copy of it hashes
        // to its hash (#210)
        const verified = await bridge.commitStaged(request.repo, result.outputHash, request.outputUploadId.value);
        if (!verified) {
          // Tampered/corrupt upload: reject — the lease stays claimed, so
          // the agent may upload it again; otherwise visibility expiry → cloud.
          return refuse(422, 'output-rejected', 'Output verification failed');
        }
      }
      if (attempt !== undefined) {
        const outputHash = result.outputHash;
        if (outputHash === undefined || !isObjectHash(outputHash)) {
          return invalid('A success names its output\'s hash');
        }
        // Every object the output names is in the store, committed by the
        // lease or held already, and re-referenced until the loop roots it
        let whole: boolean;
        try {
          whole = await attempts.verifyOutput(held, outputHash);
        } catch (err) {
          return unavailable(`The output could not be checked: ${messageOf(err)}`);
        }
        if (!whole) {
          return refuse(422, 'output-incomplete',
            `Output ${outputHash} is not whole in the store: commit every object it names before completing`);
        }
      }
    }
    if (held !== null && attempt !== undefined) {
      try {
        await logs.flush?.(held.repo, held.taskHash, held.inputsHash, attempt.executionId);
        await attempts.outcome(held, result);
      } catch (err) {
        // The lease stays claimed: the agent completes it again
        return unavailable(`The attempt's outcome was not recorded: ${messageOf(err)}`);
      }
    }

    const disposition = await leaseStore.complete(request.repo, request.leaseId, rackId, result);
    if (held !== null) {
      // What the lease wrote and nothing committed leaves no version at a
      // content address (#214); also call when targets were recorded and later
      // released (`[]`) so bridges free per-lease write state.
      if (held.targets !== undefined) {
        await bridge.discardWrites(request.repo, request.leaseId, held.targets).catch((err: unknown) => {
          console.warn(`rack lease ${request.leaseId}: the versions it wrote and never committed were not discarded: ${messageOf(err)}`);
        });
      }
      // A run parked on the attempt runs its next cycle at once (#208): the
      // waker finds its outcome recorded
      const run = attempt !== undefined ? leaseRun(held.event) : undefined;
      if (run !== undefined && options?.wake !== undefined) {
        await options.wake(request.repo, run).catch((err: unknown) => {
          console.warn(`rack lease ${request.leaseId}: could not wake run ${run.id}, which its park's backstop wakes: ${messageOf(err)}`);
        });
      }
    }
    await options?.onLeaseSignal?.({ kind: 'completed', repo: request.repo, leaseId: request.leaseId, disposition });
    return answer(RackCompleteResponseType, { disposition: variant(disposition, null) });
    });
  });

  // POST /api/rack/storage — data-plane descriptors for a HELD lease. The
  // request's `need` set must be within the lease's closure (F5, #214): the
  // objects its guest reads, as the cloud computed them when it granted the
  // lease. Anything else is a hard 403 — a compromised agent must not walk
  // the repo's object store. The objects its guest wrote go in by PUTs at
  // their content addresses, bound to their SHA-256 and the lease, which
  // their commits take in.
  app.post('/api/rack/storage', async (c) => {
    const rackId = c.get('rackId');
    let request: RackStorageRequest;
    try {
      request = (await decodeBody(c, RackStorageRequestType)) as RackStorageRequest;
    } catch {
      return invalid('Invalid storage request body');
    }
    return coordinator.run(request.repo, request.leaseId, async () => {
    const lease = await heldLease(request.repo, request.leaseId, rackId);
    if (lease === null) {
      return forbidden('No such lease held by this rack');
    }
    if (!isLeaseEventV2(lease.event)) {
      return forbidden(`Lease ${lease.leaseId} is no work this deployment runs`);
    }
    // A function call's whole output is its value, staged only where the
    // source takes one as an object: on any other a call writes nothing to the
    // store, its staging included. Refused before any capability is issued
    if (request.output.type === 'some' && isFunctionLease(lease.event) && !callValueObjects) {
      return forbidden(`Lease ${lease.leaseId} is a function call's, which writes nothing to the store: this source takes no call's value as an object`);
    }

    if (request.need.length > 0) {
      let allowed: Set<string>;
      try {
        allowed = await admitted(lease);
      } catch (err) {
        return unavailable(`The lease's closure could not be read: ${messageOf(err)}`);
      }
      for (const hash of request.need) {
        if (!allowed.has(hash)) {
          return forbidden(`Hash ${hash} is not part of lease ${lease.leaseId}`);
        }
      }
    }

    // Inline as far as the request asks (RACK_INLINE_MAX_HEADER; a request that
    // names nothing as every request did before), the reply's inline bytes held
    // to its bound: past it, its objects are URLs
    const room: RackInlineRoom = { objectBytes: readRackInlineMax(c.req.header(RACK_INLINE_MAX_HEADER) ?? null), left: RACK_INLINE_REPLY_BYTES };
    const objects = await mapBounded(request.need, STORAGE_READS_AT_ONCE, async (hash): Promise<RackObjectDescriptor> => {
      const descriptor = await bridge.readDescriptor(request.repo, hash, room);
      return descriptor.kind === 'inline'
        ? variant('inline', { hash, data: descriptor.data })
        : variant('url', { hash, url: descriptor.url });
    });

    // A whole output, staged (#210)
    let output: RackStorageResponse['output'] = none;
    if (request.output.type === 'some') {
      output = some(await bridge.stagedTarget(
        request.repo, lease.workspace, request.output.value.hash, request.output.value.size,
      ));
    }

    // #94 Slice B: published env layers for the lease's OWN environment.
    // Scope (F5): the requested hash must equal the lease's declared env —
    // the index/manifest are deployment-global, so this check is the only
    // thing between a rack credential and every published environment.
    let env: RackStorageResponse['env'] = none;
    if (request.envManifest.type === 'some') {
      const envHash = request.envManifest.value;
      if (lease.event.environment !== envHash) {
        return forbidden(`Environment ${envHash} is not part of lease ${lease.leaseId}`);
      }
      // Built with the e3 release the lease's work names, which is the
      // runtime its guest runs; the deployment's own for a lease that names
      // none.
      const release = lease.event.e3Version ?? e3Version;
      const record = envIndex !== undefined && release !== undefined
        ? await envIndex.get(envHash, release)
        : null;
      const manifestJson = record === null ? null : await bridge.readEnvManifest(record.manifestKey);
      if (manifestJson === null) {
        return refuse(404, 'environment-not-published',
          `Environment ${envHash} has no published layers (build it, or the deployment predates publication)`);
      }
      const manifest = JSON.parse(manifestJson) as EnvLayerManifest;
      const layers = await mapBounded(manifest.layers, STORAGE_READS_AT_ONCE, async layer => ({
          digest: layer.digest,
          url: await bridge.presignEnvLayer(envLayerBlobKey(layer.digest)),
          sizeBytes: BigInt(layer.sizeBytes),
      }));
      env = some({ manifestJson, layers });
    }

    // #214: commit any finished PUTs and release their targets BEFORE issuing
    // new targets so a combined request frees target slots first, never
    // releases a freshly issued target, and bounds MAX_LEASE_TARGETS to
    // uncommitted in-flight writes for every lease (not only run leases).
    const issued = new Set(lease.targets ?? []);
    if (request.outputs.length > 0 || request.commits.length > 0) {
      if (isFunctionLease(lease.event)) {
        return forbidden(`Lease ${lease.leaseId} is a function call's, which writes nothing to the store`);
      }
      if (request.outputs.length > MAX_STORAGE_OBJECTS || request.commits.length > MAX_STORAGE_OBJECTS) {
        return refuse(400, 'too-many-objects', `A request declares or commits at most ${MAX_STORAGE_OBJECTS} objects`);
      }
    }
    // Validate the complete batch before committing or issuing any capability.
    // A rejected batch must leave no untracked upload for a later cleanup.
    for (const { hash, size } of [...request.outputs, ...request.commits]) {
      if (!isObjectHash(hash) || size < 0n || size > BigInt(MAX_RACK_OBJECT_BYTES)) {
        return invalid(`Output ${hash} is not an object this lease can write: a SHA-256, of at most ${MAX_RACK_OBJECT_BYTES} bytes`);
      }
    }

    // #214: an object PUT through a target is taken in once the version it
    // made is checked: never a body read. Commits are idempotent per the
    // storage-bridge contract so retries after a dropped reply succeed even
    // after the first commit released the target.
    const committed: RackStorageResponse['committed'] = [];
    const released = new Set<string>();
    for (const { hash, size, version } of request.commits) {
      const ok = await bridge.commitWrite(request.repo, lease.leaseId, rackId, hash, Number(size), version);
      committed.push({ hash, committed: ok });
      if (ok) released.add(hash);
    }
    const toRelease = [...released].filter((hash) => issued.has(hash));
    if (toRelease.length > 0) {
      try {
        const stillHeld = await leaseStore.releaseTargets(request.repo, lease.leaseId, rackId, toRelease);
        if (!stillHeld) return forbidden('No such lease held by this rack');
        for (const hash of toRelease) issued.delete(hash);
      } catch (err) {
        console.warn(`rack lease ${lease.leaseId}: committed write targets were not released: ${messageOf(err)}`);
      }
    }

    const fresh = [...new Set(request.outputs.map(({ hash }) => hash))].filter((hash) => !issued.has(hash));
    if (issued.size + fresh.length > MAX_LEASE_TARGETS) {
      return refuse(400, 'too-many-objects', `The lease writes more than ${MAX_LEASE_TARGETS} objects`);
    }
    if (fresh.length > 0 && !await leaseStore.recordTargets(request.repo, lease.leaseId, rackId, fresh)) {
      return forbidden('No such lease held by this rack');
    }
    for (const hash of fresh) issued.add(hash);
    const targets = await mapBounded(request.outputs, STORAGE_READS_AT_ONCE, async ({ hash, size }) => {
      const target = await bridge.writeTarget(request.repo, lease.leaseId, hash, Number(size));
      return {
        hash,
        target: target === null
          ? variant('held', null) as RackWriteTarget
          : variant('put', { url: target.url, headers: new Map(Object.entries(target.headers)) }) as RackWriteTarget,
      };
    });
    const freshSet = new Set(fresh);
    const putHashes = new Set(targets.filter(({ target }) => target.type === 'put').map(({ hash }) => hash));
    const heldTargets = [...new Set(targets
      .filter(({ hash, target }) => target.type === 'held' && freshSet.has(hash) && !putHashes.has(hash))
      .map(({ hash }) => hash))];
    if (heldTargets.length > 0) {
      try {
        const stillHeld = await leaseStore.releaseTargets(request.repo, lease.leaseId, rackId, heldTargets);
        if (!stillHeld) return forbidden('No such lease held by this rack');
      } catch (err) {
        console.warn(`rack lease ${lease.leaseId}: held write targets were not released: ${messageOf(err)}`);
      }
    }
    if (options?.onWritesCommitted !== undefined) {
      const noted = [...new Set([...released, ...targets.filter(({ target }) => target.type === 'held').map(({ hash }) => hash)])];
      if (noted.length > 0) options.onWritesCommitted(lease, noted);
    }
    return answer(RackStorageResponseType, { objects, output, env, targets, committed });
    });
  });

  // POST /api/rack/logs — batched stdout/stderr for a HELD lease → LogStore
  // under its attempt's execution id (visible in the task UI live, #214).
  app.post('/api/rack/logs', async (c) => {
    const rackId = c.get('rackId');
    let request: RackLogsRequest;
    try {
      request = (await decodeBody(c, RackLogsRequestType)) as RackLogsRequest;
    } catch {
      return invalid('Invalid logs body');
    }
    return coordinator.run(request.repo, request.leaseId, async () => {
    const lease = await heldLease(request.repo, request.leaseId, rackId);
    if (lease === null) {
      return forbidden('No such lease held by this rack');
    }
    const executionId = lease.attempt?.executionId;
    if (executionId === undefined) {
      // Refused for good, so the rack posts it no more
      return forbidden(`Lease ${lease.leaseId} runs no attempt whose log is kept: a function call's output rides its completion`);
    }
    try {
      try {
        for (const chunk of request.chunks) {
          await logs.append(request.repo, lease.taskHash, lease.inputsHash, executionId, chunk.stream.type, chunk.data);
        }
      } finally {
        // A sink that buffers stores the batch before the rack is answered: a
        // serverless host is frozen once it answers, and the rack's next post
        // may reach another host
        await logs.flush?.(request.repo, lease.taskHash, lease.inputsHash, executionId);
      }
    } catch (err) {
      // Told its lines were not stored, a rack posts them again while it
      // holds the lease. Its batches carry one stream each, so a re-post
      // repeats no line of another stream.
      return unavailable(`Logs not stored: ${err instanceof Error ? err.message : String(err)}`);
    }
    return answer(BooleanType, true);
    });
  });

  // The routes of a run lease (`RACK_RUNS`): its rack polls what its source
  // asks of it, answers, and sends each task's log, for a lease it holds
  const runs = options?.runs;
  const heldRun = async (repo: string, leaseId: string, rackId: string): Promise<RackLeaseRecord | null> => {
    const lease = await heldLease(repo, leaseId, rackId);
    return lease !== null && isLeaseEventV2(lease.event) && isRunLease(lease.event) ? lease : null;
  };

  // POST /api/rack/run/asks — the asks not yet answered after a cursor, held
  // while there are none, outside the lease's fence as a watch is, so the
  // lease's reads and writes go on meanwhile. `cancelled` once the rack no
  // longer holds the lease.
  app.post('/api/rack/run/asks', async (c) => {
    if (runs === undefined) return refuse(404, 'not-found', 'This source leases no rack runs');
    const rackId = c.get('rackId');
    let request: { repo: string; leaseId: string; after: number; waitMs: number };
    try {
      const body = runRequest(await c.req.json());
      const { after, waitMs } = body;
      if (typeof after !== 'number' || !Number.isSafeInteger(after) || after < 0) throw new Error('after');
      if (waitMs !== undefined && (typeof waitMs !== 'number' || !Number.isFinite(waitMs) || waitMs < 0)) throw new Error('waitMs');
      request = { repo: body.repo, leaseId: body.leaseId, after, waitMs: Math.min(watchWindowMs, (waitMs as number | undefined) ?? watchWindowMs) };
    } catch { return invalid('Invalid run asks request'); }
    if (await heldRun(request.repo, request.leaseId, rackId) === null) return c.json({ asks: [], cancelled: true });
    const signal = options?.signal ? AbortSignal.any([c.req.raw.signal, options.signal]) : c.req.raw.signal;
    const { asks, ended } = await runs.asks(request.repo, request.leaseId, request.after, request.waitMs, signal);
    const held = !ended && await heldRun(request.repo, request.leaseId, rackId) !== null;
    return c.json({ asks: asks.slice(0, RUN_ASKS_AT_ONCE), cancelled: !held });
  });

  // POST /api/rack/run/answers — the rack's answers to its source's asks
  app.post('/api/rack/run/answers', async (c) => {
    if (runs === undefined) return refuse(404, 'not-found', 'This source leases no rack runs');
    const rackId = c.get('rackId');
    let request: { repo: string; leaseId: string; answers: { seq: number; answer: unknown }[] };
    try {
      const body = runRequest(await c.req.json());
      const { answers } = body;
      if (!Array.isArray(answers) || answers.length > RUN_ASKS_AT_ONCE) throw new Error('answers');
      for (const each of answers as unknown[]) {
        const { seq, answer } = (each ?? {}) as Record<string, unknown>;
        if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 1 || typeof answer !== 'object' || answer === null) throw new Error('answer');
      }
      request = { repo: body.repo, leaseId: body.leaseId, answers: answers as { seq: number; answer: unknown }[] };
    } catch { return invalid('Invalid run answers'); }
    return coordinator.run(request.repo, request.leaseId, async () => {
      if (await heldRun(request.repo, request.leaseId, rackId) === null) return forbidden('No such run lease held by this rack');
      await runs.answer(request.repo, request.leaseId, request.answers);
      return c.json({ taken: true });
    });
  });

  // POST /api/rack/run/logs — a task's log, as the rack's run writes it, for
  // the ask that names the task
  app.post('/api/rack/run/logs', async (c) => {
    if (runs === undefined) return refuse(404, 'not-found', 'This source leases no rack runs');
    const rackId = c.get('rackId');
    let request: { repo: string; leaseId: string; seq: number; chunks: { stream: 'stdout' | 'stderr'; text: string }[] };
    try {
      const body = runRequest(await c.req.json());
      const { seq, chunks } = body;
      if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 1 || !Array.isArray(chunks)) throw new Error('logs');
      for (const chunk of chunks as unknown[]) {
        const { stream, text } = (chunk ?? {}) as Record<string, unknown>;
        if ((stream !== 'stdout' && stream !== 'stderr') || typeof text !== 'string') throw new Error('chunk');
      }
      request = { repo: body.repo, leaseId: body.leaseId, seq, chunks: chunks as { stream: 'stdout' | 'stderr'; text: string }[] };
    } catch { return invalid('Invalid run logs'); }
    return coordinator.run(request.repo, request.leaseId, async () => {
      if (await heldRun(request.repo, request.leaseId, rackId) === null) return forbidden('No such run lease held by this rack');
      if (!await runs.logs(request.repo, request.leaseId, request.seq, request.chunks)) return forbidden(`Ask ${request.seq} is not one of lease ${request.leaseId}'s`);
      return c.json({ taken: true });
    });
  });

  return app;
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
