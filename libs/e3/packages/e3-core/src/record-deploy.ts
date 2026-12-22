/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * What a deploy does to a workspace's records: the plan it makes for each
 * before it writes anything, and the migrations it runs.
 *
 * A package declares the migrations that carry a record from one type, or one
 * set of values, to the next. A workspace records the ones its state has had
 * applied, by name, in the `$schema` slot of the record's ref. A deploy
 * compares the two. A record the workspace does not hold is minted from the
 * package's initial value, or, declared with none, left unassigned until its
 * first state is committed; one at the end of the package's chain is kept;
 * one partway along it is migrated by the steps it has not applied; anything
 * else is refused, or, under the `reset` policy, reset to the package's
 * initial value, or unassigned again when it declares none. The steps run as
 * tasks before the deploy writes a ref,
 * so one that fails leaves the workspace as it was, and a deploy run again is
 * served the steps that finished from the execution cache.
 *
 * @packageDocumentation
 */

import {
  OptionType, StringType, compareFor, decodeEastIR, diffTypeValues, encodeBeast2For, equalFor, isSameProgram, isTypeValueStructurallyEqual, none,
  printTypeValueSummary, renderTypeDiff, some, variant,
  type EastTypeValue,
} from '@elaraai/east';
import {
  COMPOSITE_SOURCE_NAME, MAX_COMPOSITE_SOURCES, RunnerType, TASK_OBJECT_KIND, TaskObjectType, TaskPartitionType, decodeMigrationObject,
  decodeRecordObject, manifestElementCount,
  type MigrationObject, type PackageObject, type RecordObject, type RecordPlan, type RecordSourceLoad, type RecordSourceObject, type SchemaPolicy,
  type TaskOutputKind,
} from '@elaraai/e3-types';
import { OBJECT_CONCURRENCY, eachAtMost } from './concurrency.js';
import { readManifest } from './dataset-open.js';
import { splicePrimaryManifest, splitFlatManifestBySource } from './record-composite.js';
import { loadSourceMode } from './record-load.js';
import { importedLoadSlots, type DeployedLoads } from './record-load-slots.js';
import {
  appliedMigrations, namedSteps, readRecordState, recordLeafType, writeRecordState, type DeployRecordCommit, type RecordRef,
} from './records.js';
import type { StorageBackend } from './storage/interfaces.js';
import type { TaskRunner } from './execution/interfaces.js';

const encodeTaskObject = encodeBeast2For(TaskObjectType);
const compareString = compareFor(StringType);
const samePartition = equalFor(OptionType(TaskPartitionType));
const sameRunner = equalFor(RunnerType);

/** A workspace's deployment, as a deploy over it finds it. */
export interface PriorDeployment {
  /** The deployed package's object hash. */
  packageHash: string;
  /** The deployed package, whose inputs a deploy compares the workspace's
   *  with. */
  package: PackageObject;
  /** Record ref path -> the ref the workspace holds, the type the deployed
   *  package declares the record as, its migration chain by name, and (for
   *  composite records) its declared source names & source objects. */
  records: Map<string, HeldRecord>;
  /** The ref paths of the records the deployed package declares and the
   *  workspace holds no ref for. A deploy that finishes leaves every dataset
   *  its package declares a ref, so something that wrote the workspace did not
   *  finish, or the ref was lost. */
  missing: ReadonlySet<string>;
}

/** A record as a workspace's deployment holds it. */
export interface HeldRecord {
  ref: RecordRef;
  type: EastTypeValue;
  chain: readonly string[];
  sources?: ReadonlySet<string>;
  sourceObjects?: ReadonlyMap<string, RecordSourceObject>;
}

/** What a deploy does to one record, and what it needs to do it. */
export interface RecordDeployment {
  /** What the deploy decided. */
  plan: RecordPlan;
  /** The record's ref path. */
  path: string;
  /** The hash of the package's initial value; absent for a record the
   *  package does not declare, or declares with no initial value. */
  initial?: string;
  /** The ref the workspace holds; absent for a record it does not. */
  prior?: RecordRef;
  /** The package's migration chain, by name. */
  chain: string[];
  /** The steps to run, in order, for a record to migrate. */
  steps: Array<{ name: string; object: MigrationObject }>;
  /** The indexes the package declares for the record, by name; none for one
   *  it drops. */
  indexes: string[];
  /** Declared sources for a composite record (`name -> RecordSourceObject`);
   *  absent for plain single-source records. */
  sources?: ReadonlyMap<string, RecordSourceObject>;
  /** What the deploy does to the load slots of a composite record it keeps or
   *  migrates. */
  loads?: DeployedLoads;
  /** The loads whose code the deploy changes, and when each takes it. */
  loadPlans?: readonly RecordLoadPlan[];
  /** The load slots the package's initial value brings
   *  ({@link importedLoadSlots}), for a record minted or reset. */
  imported?: Readonly<Record<string, string>>;
}

/**
 * A load whose code a deploy changes, and when its source takes the new code.
 */
export interface RecordLoadPlan {
  /** The record's ref path, such as `records/orders`. */
  readonly record: string;
  /** The source's name. */
  readonly source: string;
  /**
   * - `next-run`: a fed `source.loadDiff`, whose rows are what its code makes
   *   of its last delivery, so the next run gives it that delivery again;
   * - `next-delivery`: a `source.load`, which may add each delivery to its rows
   *   and is given none twice, and a manual load, which is given what it is
   *   sent.
   */
  readonly takes: 'next-run' | 'next-delivery';
}

/**
 * What a deploy says of a load whose code it changes, as a line for whoever
 * deployed.
 *
 * @param plan - The load, and when it takes its new code
 * @returns The line
 *
 * @example
 * ```ts
 * recordLoadPlanLine({ record: 'records/orders', source: 'erp', takes: 'next-delivery' });
 * // "change load records/orders.erp: its new code takes effect with its next delivery, …"
 * ```
 */
export function recordLoadPlanLine({ record, source, takes }: RecordLoadPlan): string {
  return `change load ${record}.${source}: its new code takes effect ${takes === 'next-run'
    ? 'at the next run, which loads its last delivery again'
    : 'with its next delivery, and the rows it holds stay as they are'}`;
}

/** A type as a refusal names it: its head, and its members by name. */
const describe = (type: EastTypeValue): string => printTypeValueSummary(type, 2, 8);

/** What changed between two types, one location per line; both types when
 *  the two differ where assignability cannot see, as a subtype does. A
 *  deploy's input plan says it too. */
export function typeChange(held: EastTypeValue, declared: EastTypeValue): string {
  const diff = renderTypeDiff(diffTypeValues(held, declared));
  return diff !== '' ? diff : `from ${describe(held)} to ${describe(declared)}`;
}

/**
 * Decide what a deploy does to each record, before it writes anything.
 *
 * @remarks
 * For a record the package declares:
 * - the workspace does not hold it: `mint`, from the package's initial value;
 *   or `unassigned`, when the package declares none: nothing is written, and
 *   the record holds no state until its first is committed;
 * - it has applied the whole chain and its type is the package's: `keep`;
 * - it has applied the whole chain and its type is not the package's: refused,
 *   the type changed with no migration;
 * - it has applied a proper prefix of the chain: `migrate`, by the rest. The
 *   state's type must be what the first remaining step takes, and each step
 *   must take what the one before leaves;
 * - it has applied anything else: refused, since an applied migration was
 *   renamed, reordered or removed, or the package is older than the workspace;
 * - the deployed package declares it and the workspace has no ref for it:
 *   refused, since its state was lost and is not the package's to make up.
 *   Under `reset` it is minted, as one the workspace does not hold.
 *
 * A deploy that stopped part way leaves the workspace naming the package
 * before it, while a record it had migrated holds what its steps left. So a
 * record with more steps applied than the deployed package declares is read by
 * the last of them, as this package declares it, and not by the deployed
 * package ({@link carriedRecord}).
 *
 * Under `reset` a record the other rules refuse is reset instead — `reset`, to
 * the package's initial value, or `unassign`, for a record declared with none,
 * to unassigned, for its first state to be committed again — and under `fail`
 * one with steps to run is refused. A record the workspace holds and the
 * package does not declare is dropped only when the deploy allows it.
 *
 * Types compare by their structure ({@link isTypeValueStructurallyEqual}): the
 * package deployed and this one are two builds, which can give a recursive
 * type edited between them one id.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param pkg - The package being deployed
 * @param packageHash - Its object hash
 * @param prior - The workspace's deployment, or null when it has none
 * @param policy - What to do with a record that cannot be kept as it is
 * @param allowDropRecords - Whether a record the package no longer declares
 *   may be dropped
 * @returns One deployment per record, the package's first
 */
export async function planRecordDeployments(
  storage: StorageBackend,
  repo: string,
  pkg: PackageObject,
  packageHash: string,
  prior: PriorDeployment | null,
  policy: SchemaPolicy,
  allowDropRecords: boolean,
): Promise<RecordDeployment[]> {
  const deployments: RecordDeployment[] = [];
  const declared = new Set<string>();
  for (const recordHash of pkg.records.values()) {
    const recordObject = decodeRecordObject(await storage.objects.read(repo, recordHash));
    const path = recordObject.path;
    declared.add(path);
    const initial = pkg.data.refs.get(path);
    const type = recordLeafType(pkg.data.structure, path);
    if (type === undefined) continue;
    if (recordObject.sources.size > MAX_COMPOSITE_SOURCES) {
      throw new Error(`record '${path}' declares ${recordObject.sources.size} sources, exceeding the limit of ${MAX_COMPOSITE_SOURCES}`);
    }
    for (const srcName of recordObject.sources.keys()) {
      if (!COMPOSITE_SOURCE_NAME.test(srcName)) {
        throw new Error(`record '${path}' declares invalid composite source name '${srcName}'`);
      }
    }
    const chain = recordObject.migrations.map((step) => step.name);
    // A record declared with no initial value has an unassigned ref in the
    // package, and holds no state until its first is committed from outside
    const deployment = {
      path,
      ...(initial?.type === 'value' && { initial: initial.value.hash, imported: importedLoadSlots(initial.value.versions) }),
      chain,
      steps: [],
      indexes: [...recordObject.indexes.keys()],
      ...(recordObject.sources.size > 0 && { sources: new Map(recordObject.sources) }),
    };

    let held = prior?.records.get(path);
    const fix = policy === 'reset' ? ''
      : initial?.type === 'value'
        ? ' Deploy with --schema=reset to reset it to the package\'s initial value.'
        : ' Deploy with --schema=reset to unassign it, for its first state to be committed again: the package declares no initial value.';
    if (held === undefined) {
      const action = prior?.missing.has(path) === true && policy !== 'reset'
        ? variant('refused', {
          reason: `has no state in the workspace, whose deployment declares it: a deploy or a copy that did not finish, or something else, lost it.${fix}`,
        })
        : initial?.type === 'value' ? variant('mint', null) : variant('unassigned', null);
      deployments.push({ ...deployment, plan: { record: path, action } });
      continue;
    }
    // Under `reset`, a record declared with no initial value has none to reset
    // to: it goes back to unassigned, and the plan says so
    const priorRef = held.ref;
    const refuse = (reason: string): RecordDeployment => ({
      ...deployment,
      prior: priorRef,
      plan: {
        record: path,
        action: policy !== 'reset' ? variant('refused', { reason: `${reason}${fix}` })
          : initial?.type === 'value' ? variant('reset', { reason }) : variant('unassign', { reason }),
      },
    });

    const applied = appliedMigrations(held.ref.versions);
    if (applied.length > chain.length || applied.some((name, i) => chain[i] !== name)) {
      deployments.push(refuse(
        `has had migrations ${namedSteps(applied)} applied, and the package declares ${namedSteps(chain)}: ` +
        `an applied migration was renamed, reordered or removed, or the package is older than the workspace.`,
      ));
      continue;
    }
    if (applied.length > held.chain.length) {
      held = await carriedRecord(storage, repo, held, recordObject.migrations[applied.length - 1]!.migration);
    }
    if (applied.length === chain.length) {
      const migrate = `  Declare a migration ${chain.length === 0 ? 'for it' : `after '${chain[chain.length - 1]}'`} to carry its state.`;
      if (!isTypeValueStructurallyEqual(held.type, type)) {
        deployments.push(refuse(`changed type with no migration:\n${typeChange(held.type, type).replace(/^/gm, '    ')}\n${migrate}`));
      } else {
        const heldSources = held.sources ?? new Set<string>();
        const heldIsComposite = heldSources.size > 0;
        const nextIsComposite = recordObject.sources.size > 0;
        const sourcesMatch = heldIsComposite === nextIsComposite
          && heldSources.size === recordObject.sources.size
          && [...recordObject.sources.keys()].every((s) => heldSources.has(s));
        const taken = sourcesMatch ? await rowsTaken(storage, repo, recordObject, held) : null;
        if (!sourcesMatch) {
          deployments.push(refuse(
            heldIsComposite !== nextIsComposite
              ? `changed from a ${heldIsComposite ? 'composite' : 'plain'} record to a ${nextIsComposite ? 'composite' : 'plain'} record with no migration.\n${migrate}`
              : `changed composite sources with no migration.\n${migrate}`,
          ));
        } else if (taken !== null) {
          deployments.push(refuse(
            `turned source '${taken.source}' from source.mutations to a load, and it holds ${taken.rows === 1 ? '1 row' : `${taken.rows} rows`}, ` +
            `which its deliveries would write over.\n${migrate}`,
          ));
        } else {
          deployments.push({
            ...deployment,
            ...await deployedLoads(storage, repo, recordObject, held),
            prior: held.ref,
            plan: { record: path, action: variant('keep', { deploy: prior!.packageHash !== packageHash }) },
          });
        }
      }
      continue;
    }

    const steps: RecordDeployment['steps'] = [];
    for (const { name, migration } of recordObject.migrations.slice(applied.length)) {
      steps.push({ name, object: decodeMigrationObject(await storage.objects.read(repo, migration)) });
    }
    // The chain starts where the workspace is and ends where the package
    // declares the record, each step taking what the one before leaves. The
    // SDK checks the last two when it builds the package; the first is the
    // workspace's to meet.
    let at = held.type;
    let broken: string | undefined;
    for (const [i, step] of steps.entries()) {
      if (!isTypeValueStructurallyEqual(at, step.object.from)) {
        broken = i === 0
          ? `holds its state as ${describe(at)}, and its next migration, '${step.name}', takes it as ${describe(step.object.from)}.`
          : `has a migration, '${step.name}', that takes it as ${describe(step.object.from)}, where '${steps[i - 1]!.name}' leaves it as ${describe(at)}.`;
        break;
      }
      at = step.object.to;
    }
    if (broken === undefined && !isTypeValueStructurallyEqual(at, type)) {
      broken = `has a last migration, '${steps[steps.length - 1]!.name}', that leaves it as ${describe(at)}, and the package declares it as ${describe(type)}.`;
    }
    if (broken !== undefined) {
      deployments.push(refuse(broken));
    } else if (policy === 'fail') {
      deployments.push({
        ...deployment,
        prior: held.ref,
        plan: {
          record: path,
          action: variant('refused', {
            reason: `has migrations ${namedSteps(steps.map((step) => step.name))} to run, and this deploy runs none. ` +
              `Deploy with --schema=migrate to run them.`,
          }),
        },
      });
    } else {
      deployments.push({
        ...deployment,
        ...await deployedLoads(storage, repo, recordObject, held),
        prior: held.ref,
        steps,
        plan: { record: path, action: variant('migrate', { steps: steps.map((step) => step.name) }) },
      });
    }
  }

  for (const [path, held] of prior?.records ?? []) {
    if (declared.has(path)) continue;
    deployments.push({
      path,
      prior: held.ref,
      chain: [],
      steps: [],
      indexes: [],
      plan: {
        record: path,
        action: allowDropRecords
          ? variant('drop', null)
          : variant('refused', {
            reason: 'is not declared by the package, so deploying drops its state and history. Deploy with --allow-drop-records to drop it.',
          }),
      },
    });
  }
  return deployments;
}

/**
 * The first source, by name, of a record's that people wrote rows of and the
 * package declares a load of: a load's deliveries write over what its source
 * holds, and people's rows are nowhere else.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param record - The record, as the package declares it
 * @param held - The record, as the workspace holds it
 * @returns The source and how many rows it holds, or `null` for none
 */
async function rowsTaken(
  storage: StorageBackend,
  repo: string,
  record: RecordObject,
  held: HeldRecord,
): Promise<{ readonly source: string; readonly rows: number } | null> {
  const turned = [...record.sources]
    .filter(([source, { kind }]) => kind.type === 'load' && held.sourceObjects?.get(source)?.kind.type === 'mutations')
    .map(([source]) => source).sort(compareString);
  if (turned.length === 0) return null;
  const state = await readRecordState(storage, repo, held.ref.hash);
  if (state.kind !== 'composite') return null;
  for (const source of turned) {
    const rows = await readManifest(storage, repo, state.sources.get(source)!);
    if (rows !== null && manifestElementCount(rows) > 0) return { source, rows: manifestElementCount(rows) };
  }
  return null;
}

/**
 * What a deploy does to the load sources of a record it keeps or migrates, and
 * the loads whose code it changes.
 *
 * @remarks
 * A load's rows were made of its last delivery by the code the workspace had.
 * A `source.loadDiff` whose code changed is given that delivery again, since
 * its rows are its last delivery's. A `source.load` never is: each delivery may
 * have added to its rows, so its new code takes effect with the next. Only
 * code that does something else is a change ({@link sameLoad}).
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param record - The record, as the package declares it
 * @param held - The record, as the workspace holds it
 * @returns The two, or nothing for a record that was and is no composite
 */
async function deployedLoads(
  storage: StorageBackend,
  repo: string,
  record: RecordObject,
  held: HeldRecord,
): Promise<Pick<RecordDeployment, 'loads' | 'loadPlans'>> {
  const again: string[] = [];
  const once: string[] = [];
  const loadPlans: RecordLoadPlan[] = [];
  const loads = new Set<string>();
  for (const [source, { kind }] of [...record.sources].sort(([a], [b]) => compareString(a, b))) {
    if (kind.type !== 'load') continue;
    loads.add(source);
    const replaces = await loadSourceMode(storage, repo, kind.value) === 'replace';
    if (!replaces) once.push(source);
    const before = held.sourceObjects?.get(source);
    if (before?.kind.type !== 'load' || await sameLoad(storage, repo, before.kind.value, kind.value)) continue;
    const reloads = replaces && kind.value.feed.type === 'some';
    if (reloads) again.push(source);
    loadPlans.push({ record: record.path, source, takes: reloads ? 'next-run' : 'next-delivery' });
  }
  const gone = [...held.sources ?? []].filter((source) => !loads.has(source)).sort(compareString);
  return {
    ...((loads.size > 0 || gone.length > 0) && { loads: { again, once, gone } }),
    ...(loadPlans.length > 0 && { loadPlans }),
  };
}

/**
 * Whether two declarations of a load make the same rows of a delivery: the
 * same body, over the same pieces of it, on the same runner.
 *
 * @remarks
 * The body is compared as a program ({@link isSameProgram}), and not by its
 * object's hash, which names the lines it was written on. The programs e3
 * builds around it are its own to change, a release at a time, and do what
 * the body says. The feed is no part of it: a load of another feed is given
 * what that feed delivers.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param a - A load
 * @param b - Another
 * @returns Whether the two do the same
 */
async function sameLoad(storage: StorageBackend, repo: string, a: RecordSourceLoad, b: RecordSourceLoad): Promise<boolean> {
  if (!samePartition(a.partition, b.partition) || !sameRunner(a.runner, b.runner)) return false;
  if (a.bodyIr === b.bodyIr) return true;
  const [bodyA, bodyB] = await Promise.all([a, b].map(async ({ bodyIr }) => decodeEastIR(await storage.objects.read(repo, bodyIr)).ir));
  return isSameProgram(bodyA!, bodyB!);
}

/**
 * A record a deploy that stopped part way had migrated, as its state is: the
 * deployed package, which the workspace still names, declares it as it was.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param held - The record, as the deployed package declares it
 * @param migration - The object hash of the last step the record has applied
 * @returns The record at the type the step leaves, with the sources its state
 *   holds. The loads whose code changed, the stopped deploy marked on the ref
 *   as it committed the steps.
 */
async function carriedRecord(storage: StorageBackend, repo: string, held: HeldRecord, migration: string): Promise<HeldRecord> {
  const { to } = decodeMigrationObject(await storage.objects.read(repo, migration));
  const state = await readRecordState(storage, repo, held.ref.hash);
  return {
    ref: held.ref,
    type: to,
    chain: held.chain,
    ...(state.kind === 'composite' && { sources: new Set(state.sources.keys()) }),
  };
}

/** The output a migration step's task writes: the new state whole, or the
 *  output kind its program emits into. */
function stepOutput(step: MigrationObject): TaskOutputKind {
  if (step.form.type === 'value') return variant('value', null);
  switch (step.to.type) {
    case 'Dict': return variant('dict', { merge: none });
    case 'Array': return variant('array', null);
    case 'Set': return variant('set', null);
    default: throw new Error(`a ${step.form.type} migration writes a Dict, an Array or a Set, not ${describe(step.to)}`);
  }
}

/**
 * Run the migrations a deploy owes, before it writes anything.
 *
 * @remarks
 * Each step runs as a task over the record's state before it: a `value` step
 * as one unit, whose runner opens the state lazily, and a `rows` or `rekey`
 * step as a task split over the state into the output kind its program emits
 * into, so a record of any size migrates a piece at a time. The steps write
 * objects and no ref: a failure leaves the workspace as it was, and a deploy
 * run again is served the steps that finished from the execution cache. What
 * they write is named by nothing until the deploy commits, so the caller
 * holds the tasks lock across both.
 *
 * A record's indexes are built over its migrated state afterwards, as the
 * deploy builds every index it owes.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param deployments - What the deploy decided for each record
 * @param runner - Task runner for the steps
 * @param onStep - Told of each step as it starts: the record's ref path, the
 *   step's name, and its place among the steps the record owes, from 1
 * @returns Record ref path -> each step's name and the state it left, in order
 * @throws {Error} When a step is owed and no runner was given, or a step fails.
 */
export async function runRecordMigrations(
  storage: StorageBackend,
  repo: string,
  deployments: readonly RecordDeployment[],
  runner?: TaskRunner,
  onStep?: (path: string, step: { name: string; step: number; steps: number }) => void,
): Promise<Map<string, Array<{ name: string; state: string }>>> {
  const migrated = new Map<string, Array<{ name: string; state: string }>>();
  for (const deployment of deployments) {
    const { action } = deployment.plan;
    if (action.type !== 'migrate') continue;
    if (runner === undefined) {
      throw new Error(
        `deploying record '${deployment.path}' must run migrations ${namedSteps(action.value.steps)}, ` +
        `but this deploy was given no task runner.`,
      );
    }
    const priorState = await readRecordState(storage, repo, deployment.prior!.hash);
    const targetSources = deployment.sources !== undefined && deployment.sources.size > 0
      ? [...deployment.sources.keys()].sort(compareString)
      : null;

    if (targetSources === null) {
      let state = priorState.primary;
      const states: Array<{ name: string; state: string }> = [];
      for (const [i, { name, object }] of deployment.steps.entries()) {
        onStep?.(deployment.path, { name, step: i + 1, steps: deployment.steps.length });
        const taskHash = await storage.objects.write(repo, encodeTaskObject({
          kind: TASK_OBJECT_KIND,
          body: variant('east', { program: object.form.type === 'value' ? object.bodyIr : object.programIr }),
          runner: object.runner,
          inputs: [{ path: [], index: none, source: none, partition: object.form.type === 'value' ? none : some(variant('cut', { by: [] })) }],
          output: { path: [], kind: stepOutput(object) },
          role: variant('data', null),
          environment: none,
        }));
        const result = await runner.execute(storage, taskHash, [state]);
        if (result.state !== 'success' || result.outputHash === undefined) {
          throw new Error(
            `migrating record '${deployment.path}' failed at '${name}': ` +
            `${result.error ?? (result.exitCode !== undefined ? `exit code ${result.exitCode}` : 'the step wrote no output')}`,
          );
        }
        state = result.outputHash;
        states.push({ name, state });
      }
      migrated.set(deployment.path, states);
      continue;
    }

    // Composite record migration:
    // - `rows` steps on a composite state run per-source in parallel and splice back into `$composite_record`.
    // - `rekey` / `value` steps (or migrations from a plain record into a composite record) run on the primary
    //   and split by variant source tag into `$composite_record` once the target composite shape is reached.
    let current:
      | { readonly kind: 'plain'; readonly primary: string }
      | { readonly kind: 'composite'; readonly primary: string; readonly sources: Map<string, string> }
      = priorState.kind === 'composite'
        ? { kind: 'composite', primary: priorState.primary, sources: new Map(priorState.sources) }
        : { kind: 'plain', primary: priorState.primary };
    const states: Array<{ name: string; state: string }> = [];

    for (const [i, { name, object }] of deployment.steps.entries()) {
      onStep?.(deployment.path, { name, step: i + 1, steps: deployment.steps.length });
      const taskHash = await storage.objects.write(repo, encodeTaskObject({
        kind: TASK_OBJECT_KIND,
        body: variant('east', { program: object.form.type === 'value' ? object.bodyIr : object.programIr }),
        runner: object.runner,
        inputs: [{ path: [], index: none, source: none, partition: object.form.type === 'value' ? none : some(variant('cut', { by: [] })) }],
        output: { path: [], kind: stepOutput(object) },
        role: variant('data', null),
        environment: none,
      }));
      const isLast = i === deployment.steps.length - 1;
      const stepToCases: string[] | null = object.to.type === 'Dict' && object.to.value.key.type === 'Variant'
        ? (object.to.value.key.value as Array<{ name: string }>).map((c) => c.name).sort(compareString)
        : null;
      const matchesCurrentSources = current.kind === 'composite' && stepToCases !== null
        && stepToCases.length === current.sources.size
        && stepToCases.every((c: string) => current.kind === 'composite' && current.sources.has(c));

      if (object.form.type === 'rows' && current.kind === 'composite' && matchesCurrentSources) {
        const curSources = current.sources;
        const sourceNames = [...curSources.keys()].sort(compareString);
        const nextSources = new Map<string, string>();
        let firstErr: string | undefined;
        await eachAtMost(sourceNames, OBJECT_CONCURRENCY, async (srcName) => {
          if (firstErr !== undefined) return;
          const result = await runner.execute(storage, taskHash, [curSources.get(srcName)!]);
          if (result.state !== 'success' || result.outputHash === undefined) {
            firstErr ??= `migrating record '${deployment.path}' source '${srcName}' failed at '${name}': ` +
              `${result.error ?? (result.exitCode !== undefined ? `exit code ${result.exitCode}` : 'the step wrote no output')}`;
            return;
          }
          nextSources.set(srcName, result.outputHash);
        });
        if (firstErr !== undefined) throw new Error(firstErr);
        const nextPrimary = await splicePrimaryManifest(storage, repo, nextSources, object.to);
        const stateHash = await writeRecordState(storage, repo, {
          kind: 'composite',
          primary: nextPrimary,
          sources: nextSources,
          indexes: new Map(),
        });
        current = { kind: 'composite', primary: nextPrimary, sources: nextSources };
        states.push({ name, state: stateHash });
      } else {
        const result = await runner.execute(storage, taskHash, [current.primary]);
        if (result.state !== 'success' || result.outputHash === undefined) {
          throw new Error(
            `migrating record '${deployment.path}' failed at '${name}': ` +
            `${result.error ?? (result.exitCode !== undefined ? `exit code ${result.exitCode}` : 'the step wrote no output')}`,
          );
        }
        const matchesTarget = stepToCases !== null
          && stepToCases.length === targetSources.length
          && stepToCases.every((c, idx) => c === targetSources[idx]);
        if (isLast || matchesTarget) {
          const nextSources = await splitFlatManifestBySource(storage, repo, object.to, result.outputHash, targetSources);
          const nextPrimary = await splicePrimaryManifest(storage, repo, nextSources, object.to);
          const stateHash = await writeRecordState(storage, repo, {
            kind: 'composite',
            primary: nextPrimary,
            sources: nextSources,
            indexes: new Map(),
          });
          current = { kind: 'composite', primary: nextPrimary, sources: nextSources };
          states.push({ name, state: stateHash });
        } else {
          current = { kind: 'plain', primary: result.outputHash };
          states.push({ name, state: result.outputHash });
        }
      }
    }
    migrated.set(deployment.path, states);
  }
  return migrated;
}

/**
 * What a deploy commits to each record it keeps. Each commit writes the
 * record's ref, so the package's refs are written but for these records'.
 *
 * @param deployments - What the deploy decided for each record
 * @param migrated - The states {@link runRecordMigrations} left
 * @returns One commit per record the deploy mints, keeps, migrates, resets or
 *   unassigns; none for one it leaves unassigned, whose ref the package's
 *   refs write
 */
export function recordDeployCommits(
  deployments: readonly RecordDeployment[],
  migrated: ReadonlyMap<string, ReadonlyArray<{ name: string; state: string }>>,
): DeployRecordCommit[] {
  const commits: DeployRecordCommit[] = [];
  for (const { plan: { action }, path, initial, imported, prior, chain, loads } of deployments) {
    switch (action.type) {
      case 'mint': commits.push({ kind: 'mint', path, state: initial!, applied: chain, ...(imported !== undefined && { imported }) }); break;
      case 'keep': commits.push({
        kind: 'keep',
        path,
        prior: prior!,
        deployed: action.value.deploy,
        ...(loads !== undefined && { loads }),
      }); break;
      case 'migrate': commits.push({
        kind: 'migrate',
        path,
        prior: prior!,
        steps: migrated.get(path)!,
        applied: chain,
        ...(loads !== undefined && { loads }),
      }); break;
      case 'reset': commits.push({
        kind: 'reset', path, prior: prior!, state: initial!, applied: chain, ...(imported !== undefined && { imported }),
      }); break;
      // A record declared with no initial value goes back to unassigned
      case 'unassign': commits.push({ kind: 'unassign', path, prior: prior! }); break;
      case 'drop': case 'refused': case 'unassigned': break;
    }
  }
  return commits;
}
