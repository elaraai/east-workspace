/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The runner event, v2 (#205): what a launcher sends a runner container, and
 * what the container answers.
 *
 * The event is JSON. A value e3-core types as an East value (a detached call's
 * runner, an intake's declared type) is in East's JSON encoding, whose
 * integers are strings, and bytes are base64. Each mode names e3-core's own
 * call the container makes:
 * - `task`: `taskExecute`, a task over its inputs;
 * - `unit`: `taskExecuteUnit`, a piece or a merge of a split task, which its
 *   caller planned;
 * - `mutation`: `taskExecute` through `launchMutation`, a record's program
 *   and, in the same launch, what it emits applied: a mutation's delta to the
 *   record (#1990), or a load's changes to one of its collections;
 * - `run-detached`: `runDetached`, a function or one-shot call;
 * - `intake`: `runIntake`, a delivery the store holds, or a run of its
 *   segments.
 *
 * A launcher builds the event with the `…ToWire` functions here and sends it
 * as JSON; the container reads it back with {@link decodeRunnerEvent} and the
 * `…FromWire` functions.
 */

import { EastTypeType, fromJSONFor, none, some, toJSONFor, type EastTypeValue } from '@elaraai/east';
import {
  DeliveryRefusedError,
  isObjectHash,
  isUuidv7,
  type DetachedArg,
  type DetachedResult,
  type DetachedSpec,
  type IntakeResult,
  type IntakeSpec,
  type LaunchTargets,
  type LaunchWritten,
  type MutationApply,
  type MutationResult,
  type SplitUnit,
  type TaskResult,
} from '@elaraai/e3-core';
import { RunnerType, type RunnerValue } from '@elaraai/e3-types';

// =============================================================================
// The event
// =============================================================================

/**
 * A unit of a split task, whole (e3-core's `SplitUnit`): its inputs as its
 * record names them, what a merge unit merges, and whether it is its task's
 * own execution. e3-core records a unit with `unit: !own`, so a wire that
 * dropped `own` would hide the one run of a task whose input closes no piece
 * from the task's history.
 */
export interface SplitUnitWire {
  /** The unit's inputs, as its execution records them */
  readonly inputs: readonly string[];
  /** What a merge unit merges: the parts, in piece order, and the hash of the
   *  key range the merge is limited to, or `null` to merge them whole; `null`
   *  for a piece */
  readonly merge: { readonly parts: readonly string[]; readonly range: string | null } | null;
  /** Whether the unit is its task's own execution */
  readonly own: boolean;
}

/** A collection of a record, by its name, and its manifest's hash, or its
 *  index object's: a pair, since a name is any text. */
export type NamedManifestWire = readonly [name: string, hash: string];

/**
 * What a launch's program's output is applied to (e3-core's `LaunchTargets`):
 * the manifest each collection of the record holds, or the one collection it
 * changes.
 */
export type MutationTargetsWire =
  /** A plain record's: `primary`, and each index; and the hash of each index's
   *  object */
  | { readonly kind: 'plain'; readonly targets: readonly NamedManifestWire[]; readonly indexes: readonly NamedManifestWire[] }
  /** A composite record's: its state, and the sources the write may change */
  | {
    readonly kind: 'composite';
    readonly sources: readonly NamedManifestWire[];
    readonly indexes: readonly {
      readonly name: string;
      /** The hash of the index's object */
      readonly index: string;
      readonly sources: readonly NamedManifestWire[];
      /** A summary's totals over every source, or `null` for any other index */
      readonly merged: string | null;
    }[];
    readonly allowed: readonly string[];
  }
  /** One collection's own, whose operations the program emits: its name, as a
   *  refusal says it, its manifest, and whether it is a summary's totals */
  | { readonly kind: 'collection'; readonly target: string; readonly base: string; readonly summary: boolean };

/**
 * A detached call (e3-core's `DetachedSpec`). The program and each value
 * argument are base64; a stored dataset argument is `{dataset}`, the hash of
 * the object its ref names, which the container stages from the store.
 */
export interface DetachedSpecWire {
  /** The program, base64 */
  readonly bodyIr: string;
  /** The arguments, in order: a value's beast2 bytes as base64, or a stored dataset */
  readonly args: readonly (string | { readonly dataset: string })[];
  /** The runner, in East's JSON encoding of `RunnerType` */
  readonly runner: unknown;
  /** The call's limits */
  readonly limits: { readonly timeoutMs: number; readonly maxResultBytes: number; readonly maxLogBytes: number };
  /** The environment spec object the call runs in, when it declares one */
  readonly environment?: string;
}

/**
 * An intake of a delivery the store holds (e3-core's `IntakeSpec` with an
 * `{object}` source): a runner container reads a delivery from the store,
 * never from another host's files.
 */
export interface IntakeSpecWire {
  /** The delivery: the hash of the object it is stored as */
  readonly object: string;
  /** The collection type its header must name, in East's JSON encoding of `EastTypeType` */
  readonly type: unknown;
  /** The delivery's segments `[from, to)` to take in, by its index; absent, the whole delivery */
  readonly segments?: { readonly from: number; readonly to: number };
}

/**
 * The run a task or a unit is part of, when a dataflow launched it: a cancel
 * requested of the run, or its end, stops the execution.
 */
export interface RunnerRun {
  /** The run's workspace */
  readonly workspace: string;
  /** The run's id, a UUIDv7 */
  readonly id: string;
}

/** What every runner event carries. */
interface RunnerEventBase {
  /** The launch's id, a UUIDv7 the launcher minted: the container stamps it on
   *  the `running` records it writes */
  readonly launchId: string;
  /** The repository */
  readonly repo: string;
  /** The longest the call may run, in ms: the container caps it at the time
   *  it has left */
  readonly timeoutMs: number;
}

/** What an event of an execution, a task's, a unit's or a mutation's, carries
 *  beyond the base. */
interface RunnerExecutionFields {
  /** The run the execution is part of, when a dataflow launched it */
  readonly run?: RunnerRun;
  /** The task object's hash */
  readonly taskHash: string;
  /** Run it even when the execution cache holds it */
  readonly force?: boolean;
  /** Pass `-v` to a stock runner's `exec` */
  readonly verbose?: boolean;
  /** The memory, in bytes, the execution is expected to need */
  readonly expectedPeakBytes?: number;
  /** Why the execution runs where it does, which the container adds to the
   *  end of the attempt's stderr log once e3-core has recorded it: a retry
   *  after running out of memory, or a launch on Fargate (#206) */
  readonly notice?: string;
}

/** A task over its inputs: e3-core's `taskExecute`. */
export interface RunnerTaskEvent extends RunnerEventBase, RunnerExecutionFields {
  readonly mode: 'task';
  /** The task's input hashes, in the order its body takes them */
  readonly inputHashes: readonly string[];
}

/** A unit of a split task, which its caller planned: e3-core's `taskExecuteUnit`. */
export interface RunnerUnitEvent extends RunnerEventBase, RunnerExecutionFields {
  readonly mode: 'unit';
  /** The unit */
  readonly unit: SplitUnitWire;
}

/**
 * A record's program, and what it emits applied to the record in the same
 * launch: e3-core's `taskExecute`, through `launchMutation`. Its launcher
 * answers `TaskRunner.executeMutation` with what the container answers.
 *
 * @remarks
 * A record's program calls no platform function, so any stock runtime may run
 * it, and the container gives `taskExecute` its `anyRuntime`. The container
 * reads the program's objects and the collections its delta may change, and no
 * other of the repository (`mutationClosure`).
 */
export interface RunnerMutationEvent extends RunnerEventBase, RunnerExecutionFields {
  readonly mode: 'mutation';
  /** The program's input hashes, in the order its body takes them */
  readonly inputHashes: readonly string[];
  /** What the delta is applied to */
  readonly targets: MutationTargetsWire;
}

/** A function or one-shot call: e3-core's `runDetached`. */
export interface RunnerDetachedEvent extends RunnerEventBase {
  readonly mode: 'run-detached';
  /** The call */
  readonly spec: DetachedSpecWire;
  /** Pass `-v` to a stock runner's `exec` */
  readonly verbose?: boolean;
  /**
   * When the call must have answered by, in ms since the epoch: when it was
   * made, plus its timeout (#209). A request waits on the call, so the time
   * its runner function takes to start, and the container's staging, count
   * against it: the container gives e3-core what is left, and answers
   * `timed_out` at once when nothing is. Absent, the call's timeout counts
   * from its runner's start. Only the cloud's own launches carry one: a
   * rack's clock is not the cloud's, and the delegating runner keeps a leased
   * call's deadline itself.
   */
  readonly deadline?: number;
}

/** An intake of a delivery, or of a run of its segments: e3-core's `runIntake`. */
export interface RunnerIntakeEvent extends RunnerEventBase {
  readonly mode: 'intake';
  /** The intake */
  readonly spec: IntakeSpecWire;
}

/** The runner event, v2. */
export type RunnerEvent = RunnerTaskEvent | RunnerUnitEvent | RunnerMutationEvent | RunnerDetachedEvent | RunnerIntakeEvent;

// =============================================================================
// The answer
// =============================================================================

/** A detached call's outcome (e3-core's `DetachedResult`), the value's bytes as base64. */
export type RunnerDetachedResponse =
  | (Omit<Extract<DetachedResult, { kind: 'success' }>, 'value'> & { readonly value: string })
  | Exclude<DetachedResult, { kind: 'success' }>;

/**
 * An intake's outcome: what it stored (e3-core's `IntakeResult`), or the
 * runner's refusal of the delivery, which the caller raises again as
 * e3-core's `DeliveryRefusedError` ({@link intakeResultFromWire}).
 */
export type RunnerIntakeResponse =
  | {
    readonly kind: 'stored';
    readonly hash: string;
    readonly runner: string;
    readonly fallback?: string;
    readonly peakBytes?: number;
  }
  | {
    readonly kind: 'refused';
    readonly runner: string;
    readonly refusal: string;
    readonly stderr: string;
    readonly delivery: string;
  };

/** The manifests a launch left (e3-core's `LaunchWritten`), for the collections
 *  it changed. */
export type MutationWrittenWire =
  | { readonly kind: 'plain'; readonly targets: readonly NamedManifestWire[] }
  | {
    readonly kind: 'composite';
    readonly sources: readonly NamedManifestWire[];
    readonly indexes: readonly { readonly name: string; readonly sources: readonly NamedManifestWire[]; readonly merged?: string }[];
  }
  | { readonly kind: 'collection'; readonly manifest: string };

/**
 * A mutation's launch's answer (e3-core's `MutationResult`): its program's
 * execution, and how its delta was applied, a refusal or a delta left to its
 * caller among them.
 */
export interface RunnerMutationResponse {
  /** The program's execution */
  readonly execution: TaskResult;
  /** How its delta was applied */
  readonly apply: { readonly kind: 'applied'; readonly written: MutationWrittenWire } | Exclude<MutationApply, { kind: 'applied' }>;
}

/**
 * What a runner container answers: e3-core's `TaskResult` for a task or a
 * unit, which is JSON as it stands; a mutation's, a detached call's and an
 * intake's outcomes as above.
 */
export type RunnerResponse = TaskResult | RunnerMutationResponse | RunnerDetachedResponse | RunnerIntakeResponse;

// =============================================================================
// To and from the wire
// =============================================================================

const runnerToJSON = toJSONFor(RunnerType);
const runnerFromJSON = fromJSONFor(RunnerType);
const typeToJSON = toJSONFor(EastTypeType);
const typeFromJSON = fromJSONFor(EastTypeType);

/**
 * A unit as the wire carries it.
 *
 * @param unit - The unit
 * @returns Its wire form
 */
export function splitUnitToWire(unit: SplitUnit): SplitUnitWire {
  return {
    inputs: [...unit.inputs],
    merge: unit.merge === null ? null : { parts: [...unit.merge.parts], range: unit.merge.range },
    own: unit.own,
  };
}

/**
 * A unit, from the wire.
 *
 * @param wire - Its wire form
 * @returns The unit
 */
export function splitUnitFromWire(wire: SplitUnitWire): SplitUnit {
  return {
    inputs: [...wire.inputs],
    merge: wire.merge === null ? null : { parts: [...wire.merge.parts], range: wire.merge.range },
    own: wire.own,
  };
}

/**
 * What a launch's program's output is applied to, as the wire carries it.
 *
 * @param targets - What it is applied to
 * @returns Its wire form
 */
export function mutationTargetsToWire(targets: LaunchTargets): MutationTargetsWire {
  switch (targets.kind) {
    case 'plain':
      return { kind: 'plain', targets: [...targets.targets], indexes: [...targets.indexes] };
    case 'composite': {
      const { state, allowed } = targets;
      return {
        kind: 'composite',
        sources: [...state.sources],
        indexes: [...state.indexes].map(([name, { index, sources, merged }]) =>
          ({ name, index, sources: [...sources], merged: merged.type === 'some' ? merged.value : null })),
        allowed: [...allowed],
      };
    }
    case 'collection': {
      const { target, base, summary } = targets;
      return { kind: 'collection', target, base, summary };
    }
  }
}

/**
 * What a launch's program's output is applied to, from the wire.
 *
 * @param wire - Its wire form
 * @returns What it is applied to
 */
export function mutationTargetsFromWire(wire: MutationTargetsWire): LaunchTargets {
  switch (wire.kind) {
    case 'plain':
      return { kind: 'plain', targets: new Map(wire.targets), indexes: new Map(wire.indexes) };
    case 'composite':
      return {
        kind: 'composite',
        state: {
          sources: new Map(wire.sources),
          indexes: new Map(wire.indexes.map(({ name, index, sources, merged }) =>
            [name, { index, sources: new Map(sources), merged: merged === null ? none : some(merged) }])),
        },
        allowed: new Set(wire.allowed),
      };
    case 'collection': {
      const { target, base, summary } = wire;
      return { kind: 'collection', target, base, summary };
    }
  }
}

/** What a launch left, as the wire carries it. */
function launchWrittenToWire(written: LaunchWritten): MutationWrittenWire {
  switch (written.kind) {
    case 'plain':
      return { kind: 'plain', targets: [...written.targets] };
    case 'composite':
      return {
        kind: 'composite',
        sources: [...written.result.sources],
        indexes: [...written.result.indexes].map(([name, { sources, merged }]) => ({ name, sources: [...sources], ...(merged !== undefined && { merged }) })),
      };
    case 'collection':
      return { kind: 'collection', manifest: written.manifest };
  }
}

/** What a launch left, from the wire. */
function launchWrittenFromWire(wire: MutationWrittenWire): LaunchWritten {
  switch (wire.kind) {
    case 'plain':
      return { kind: 'plain', targets: new Map(wire.targets) };
    case 'composite':
      return {
        kind: 'composite',
        result: {
          sources: new Map(wire.sources),
          indexes: new Map(wire.indexes.map(({ name, sources, merged }) => [name, { sources: new Map(sources), ...(merged !== undefined && { merged }) }])),
        },
      };
    case 'collection':
      return { kind: 'collection', manifest: wire.manifest };
  }
}

/**
 * A mutation's outcome as the container answers it.
 *
 * @param result - The outcome
 * @returns Its wire form
 */
export function mutationResultToWire({ execution, apply }: MutationResult): RunnerMutationResponse {
  if (apply.kind !== 'applied') return { execution, apply };
  return { execution, apply: { kind: 'applied', written: launchWrittenToWire(apply.written) } };
}

/**
 * A mutation's outcome, from the container's answer.
 *
 * @param response - The answer
 * @returns The outcome
 */
export function mutationResultFromWire({ execution, apply }: RunnerMutationResponse): MutationResult {
  if (apply.kind !== 'applied') return { execution, apply };
  return { execution, apply: { kind: 'applied', written: launchWrittenFromWire(apply.written) } };
}

/**
 * A detached call as the wire carries it.
 *
 * @param spec - The call
 * @returns Its wire form
 */
export function detachedSpecToWire(spec: DetachedSpec): DetachedSpecWire {
  return {
    bodyIr: Buffer.from(spec.bodyIr).toString('base64'),
    args: spec.args.map((arg) => arg instanceof Uint8Array ? Buffer.from(arg).toString('base64') : { dataset: arg.dataset }),
    runner: runnerToJSON(spec.runner),
    limits: { timeoutMs: spec.limits.timeoutMs, maxResultBytes: spec.limits.maxResultBytes, maxLogBytes: spec.limits.maxLogBytes },
    ...(spec.environment !== undefined && { environment: spec.environment }),
  };
}

/**
 * A detached call, from the wire.
 *
 * @param wire - Its wire form
 * @returns The call
 * @throws {RunnerEventError} When its runner does not decode as a `RunnerType`
 */
export function detachedSpecFromWire(wire: DetachedSpecWire): DetachedSpec {
  return {
    bodyIr: new Uint8Array(Buffer.from(wire.bodyIr, 'base64')),
    args: wire.args.map((arg): DetachedArg => typeof arg === 'string'
      ? new Uint8Array(Buffer.from(arg, 'base64'))
      : { dataset: arg.dataset }),
    runner: decodeEast(runnerFromJSON, wire.runner, 'spec.runner') as RunnerValue,
    limits: { timeoutMs: wire.limits.timeoutMs, maxResultBytes: wire.limits.maxResultBytes, maxLogBytes: wire.limits.maxLogBytes },
    ...(wire.environment !== undefined && { environment: wire.environment }),
  };
}

/**
 * An intake as the wire carries it.
 *
 * @param spec - The intake: of a delivery the store holds
 * @returns Its wire form
 * @throws {Error} When the delivery is a file, which a runner container
 *   cannot read
 */
export function intakeSpecToWire(spec: IntakeSpec): IntakeSpecWire {
  if (!('object' in spec.source)) {
    throw new Error('a runner container takes in a delivery the store holds: this intake names a file');
  }
  return {
    object: spec.source.object,
    type: typeToJSON(spec.type),
    ...(spec.segments !== undefined && { segments: { from: spec.segments.from, to: spec.segments.to } }),
  };
}

/**
 * An intake, from the wire.
 *
 * @param wire - Its wire form
 * @returns The intake
 * @throws {RunnerEventError} When its type does not decode as an East type
 */
export function intakeSpecFromWire(wire: IntakeSpecWire): IntakeSpec {
  return {
    source: { object: wire.object },
    type: decodeEast(typeFromJSON, wire.type, 'spec.type') as EastTypeValue,
    ...(wire.segments !== undefined && { segments: { from: wire.segments.from, to: wire.segments.to } }),
  };
}

/**
 * A detached call's outcome as the container answers it.
 *
 * @param result - The outcome
 * @returns Its wire form
 */
export function detachedResultToWire(result: DetachedResult): RunnerDetachedResponse {
  return result.kind === 'success' ? { ...result, value: Buffer.from(result.value).toString('base64') } : result;
}

/**
 * A detached call's outcome, from the container's answer.
 *
 * @param response - The answer
 * @returns The outcome
 */
export function detachedResultFromWire(response: RunnerDetachedResponse): DetachedResult {
  return response.kind === 'success' ? { ...response, value: new Uint8Array(Buffer.from(response.value, 'base64')) } : response;
}

/**
 * What an intake stored, from the container's answer.
 *
 * @param response - The answer
 * @returns What the intake stored
 * @throws {DeliveryRefusedError} When the runner refused the delivery
 */
export function intakeResultFromWire(response: RunnerIntakeResponse): IntakeResult {
  if (response.kind === 'refused') {
    throw new DeliveryRefusedError(response.runner, response.refusal, response.stderr, response.delivery);
  }
  return {
    hash: response.hash,
    runner: response.runner,
    ...(response.fallback !== undefined && { fallback: response.fallback }),
    ...(response.peakBytes !== undefined && { peakBytes: response.peakBytes }),
  };
}

// =============================================================================
// Reading an event
// =============================================================================

/** A runner event that does not read: what is wrong with it. */
export class RunnerEventError extends Error {
  /**
   * @param problem - What is wrong with the event
   */
  constructor(problem: string) {
    super(`runner event: ${problem}`);
    this.name = 'RunnerEventError';
  }
}

/**
 * Reads a runner event: the JSON value a container was handed, checked
 * against the v2 shape.
 *
 * @param value - The event, parsed from its JSON
 * @returns The event
 * @throws {RunnerEventError} When it is not a v2 runner event: a v1 event
 *   (which no launcher sends since elaraai/e3-cloud#205), an unknown mode, or
 *   a field that is missing or of the wrong kind
 */
export function decodeRunnerEvent(value: unknown): RunnerEvent {
  const event = record(value, 'the event');
  if (event.mode === undefined && 'taskName' in event) {
    throw new RunnerEventError('a v1 task event, which this runner no longer runs: launchers send v2 events since elaraai/e3-cloud#205');
  }
  const base: RunnerEventBase = {
    launchId: uuid(event.launchId, 'launchId'),
    repo: text(event.repo, 'repo'),
    timeoutMs: positive(event.timeoutMs, 'timeoutMs'),
  };
  switch (event.mode) {
    case 'task':
      return { mode: 'task', ...base, ...executionFields(event), inputHashes: hashes(event.inputHashes, 'inputHashes') };
    case 'unit':
      return { mode: 'unit', ...base, ...executionFields(event), unit: splitUnitWire(event.unit) };
    case 'mutation':
      return {
        mode: 'mutation',
        ...base,
        ...executionFields(event),
        inputHashes: hashes(event.inputHashes, 'inputHashes'),
        targets: mutationTargetsWire(event.targets),
      };
    case 'run-detached':
      return {
        mode: 'run-detached',
        ...base,
        spec: detachedSpecWire(event.spec),
        ...(event.verbose !== undefined && { verbose: flag(event.verbose, 'verbose') }),
        ...(event.deadline !== undefined && { deadline: count(event.deadline, 'deadline') }),
      };
    case 'intake':
      return { mode: 'intake', ...base, spec: intakeSpecWire(event.spec) };
    default:
      throw new RunnerEventError(`mode is ${JSON.stringify(event.mode)}, not task, unit, mutation, run-detached or intake`);
  }
}

/** The fields the events of an execution share, checked. */
function executionFields(event: Record<string, unknown>): RunnerExecutionFields {
  return {
    taskHash: objectHash(event.taskHash, 'taskHash'),
    ...(event.run !== undefined && { run: runOf(event.run) }),
    ...(event.force !== undefined && { force: flag(event.force, 'force') }),
    ...(event.verbose !== undefined && { verbose: flag(event.verbose, 'verbose') }),
    ...(event.expectedPeakBytes !== undefined && { expectedPeakBytes: count(event.expectedPeakBytes, 'expectedPeakBytes') }),
    ...(event.notice !== undefined && { notice: text(event.notice, 'notice') }),
  };
}

function runOf(value: unknown): RunnerRun {
  const run = record(value, 'run');
  return { workspace: text(run.workspace, 'run.workspace'), id: uuid(run.id, 'run.id') };
}

function splitUnitWire(value: unknown): SplitUnitWire {
  const unit = record(value, 'unit');
  let merge: SplitUnitWire['merge'] = null;
  if (unit.merge !== null) {
    const parts = record(unit.merge, 'unit.merge');
    merge = {
      parts: hashes(parts.parts, 'unit.merge.parts'),
      range: parts.range === null ? null : objectHash(parts.range, 'unit.merge.range'),
    };
  }
  // A merge unit's inputs name its tag and its parts, so they are text, not hashes
  return { inputs: texts(unit.inputs, 'unit.inputs'), merge, own: flag(unit.own, 'unit.own') };
}

function mutationTargetsWire(value: unknown): MutationTargetsWire {
  const targets = record(value, 'targets');
  switch (targets.kind) {
    case 'plain':
      return {
        kind: 'plain',
        targets: namedManifests(targets.targets, 'targets.targets'),
        indexes: namedManifests(targets.indexes, 'targets.indexes'),
      };
    case 'composite':
      return {
        kind: 'composite',
        sources: namedManifests(targets.sources, 'targets.sources'),
        indexes: list(targets.indexes, 'targets.indexes').map((item, i) => {
          const at = `targets.indexes[${i}]`;
          const index = record(item, at);
          return {
            name: text(index.name, `${at}.name`, true),
            index: objectHash(index.index, `${at}.index`),
            sources: namedManifests(index.sources, `${at}.sources`),
            merged: index.merged === null ? null : objectHash(index.merged, `${at}.merged`),
          };
        }),
        allowed: list(targets.allowed, 'targets.allowed').map((source, i) => text(source, `targets.allowed[${i}]`, true)),
      };
    case 'collection':
      return {
        kind: 'collection',
        target: text(targets.target, 'targets.target'),
        base: objectHash(targets.base, 'targets.base'),
        summary: flag(targets.summary, 'targets.summary'),
      };
    default:
      throw new RunnerEventError(`targets.kind is ${JSON.stringify(targets.kind)}, not plain, composite or collection`);
  }
}

function namedManifests(value: unknown, at: string): NamedManifestWire[] {
  return list(value, at).map((item, i) => {
    const pair = list(item, `${at}[${i}]`);
    if (pair.length !== 2) throw new RunnerEventError(`${at}[${i}] is not a name and a manifest`);
    return [text(pair[0], `${at}[${i}][0]`, true), objectHash(pair[1], `${at}[${i}][1]`)];
  });
}

function detachedSpecWire(value: unknown): DetachedSpecWire {
  const spec = record(value, 'spec');
  const limits = record(spec.limits, 'spec.limits');
  const wire: DetachedSpecWire = {
    bodyIr: text(spec.bodyIr, 'spec.bodyIr', true),
    args: list(spec.args, 'spec.args').map((arg, i) => typeof arg === 'string'
      ? arg
      : { dataset: objectHash(record(arg, `spec.args[${i}]`).dataset, `spec.args[${i}].dataset`) }),
    runner: spec.runner,
    limits: {
      timeoutMs: positive(limits.timeoutMs, 'spec.limits.timeoutMs'),
      maxResultBytes: count(limits.maxResultBytes, 'spec.limits.maxResultBytes'),
      maxLogBytes: count(limits.maxLogBytes, 'spec.limits.maxLogBytes'),
    },
    ...(spec.environment !== undefined && { environment: objectHash(spec.environment, 'spec.environment') }),
  };
  // The runner is checked now, so that a malformed one is refused before anything runs
  decodeEast(runnerFromJSON, wire.runner, 'spec.runner');
  return wire;
}

function intakeSpecWire(value: unknown): IntakeSpecWire {
  const spec = record(value, 'spec');
  let segments: IntakeSpecWire['segments'];
  if (spec.segments !== undefined) {
    const run = record(spec.segments, 'spec.segments');
    segments = { from: count(run.from, 'spec.segments.from'), to: count(run.to, 'spec.segments.to') };
  }
  decodeEast(typeFromJSON, spec.type, 'spec.type');
  return {
    object: objectHash(spec.object, 'spec.object'),
    type: spec.type,
    ...(segments !== undefined && { segments }),
  };
}

function decodeEast<T>(decode: (value: unknown) => T, value: unknown, at: string): T {
  try {
    return decode(value);
  } catch (err) {
    throw new RunnerEventError(`${at} does not decode: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function record(value: unknown, at: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new RunnerEventError(`${at} is not an object`);
  }
  return value as Record<string, unknown>;
}

function list(value: unknown, at: string): unknown[] {
  if (!Array.isArray(value)) throw new RunnerEventError(`${at} is not an array`);
  return value;
}

function text(value: unknown, at: string, empty = false): string {
  if (typeof value !== 'string' || (!empty && value === '')) throw new RunnerEventError(`${at} is not a string`);
  return value;
}

function texts(value: unknown, at: string): string[] {
  return list(value, at).map((item, i) => text(item, `${at}[${i}]`));
}

function objectHash(value: unknown, at: string): string {
  if (typeof value !== 'string' || !isObjectHash(value)) throw new RunnerEventError(`${at} is not an object hash`);
  return value;
}

function hashes(value: unknown, at: string): string[] {
  return list(value, at).map((item, i) => objectHash(item, `${at}[${i}]`));
}

function uuid(value: unknown, at: string): string {
  if (typeof value !== 'string' || !isUuidv7(value)) throw new RunnerEventError(`${at} is not a UUIDv7`);
  return value;
}

function flag(value: unknown, at: string): boolean {
  if (typeof value !== 'boolean') throw new RunnerEventError(`${at} is not a boolean`);
  return value;
}

function count(value: unknown, at: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new RunnerEventError(`${at} is not a whole number`);
  }
  return value;
}

function positive(value: unknown, at: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new RunnerEventError(`${at} is not a positive number`);
  }
  return value;
}
