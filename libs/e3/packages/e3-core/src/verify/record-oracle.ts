/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Layer 3 formal verification: Multi-Segment Differential Oracle for e3
 * records, mutations, secondary indexes, compaction, reindexing, and rollback.
 *
 * Built entirely on `@elaraai/east` and `@elaraai/east/internal` utilities
 * (`randomStream`, `seedFuzz`, `randomValueFor`, `diffFor`, `compareFor`,
 * `equalFor`, `parseFor`, `printFor`, `SortedMap`, `SortedSet`).
 *
 * @packageDocumentation
 */

import {
  DateTimeType,
  DictType,
  PatchType,
  SEGMENT_RULE_KEYED,
  SortedMap,
  SortedSet,
  compareFor,
  decodeBeast2FenceFor,
  decodeBeast2For,
  encodeBeast2For,
  equalFor,
  isVariant,
  none,
  parseFor,
  printFor,
  segmentKeyTypeOf,
  some,
  toEastTypeValue,
  variant,
  type EastType,
  type EastTypeValue,
  type ValueTypeOf,
} from '@elaraai/east';
import { diffFor, randomStream, randomValueFor, seedFuzz } from '@elaraai/east/internal';
import {
  TASK_OBJECT_KIND,
  TaskObjectType,
  decodeRecordIndexObject,
} from '@elaraai/e3-types';
import { DatasetSegments, readManifest } from '../dataset-open.js';
import type { TaskRunner } from '../execution/interfaces.js';
import { repoGc } from '../gc.js';
import {
  readRecordState,
  recordCompact,
  recordHistory,
  recordMutate,
  recordReindex,
  recordSystemCommit,
  resolveRecord,
} from '../records.js';
import type { StorageBackend } from '../storage/interfaces.js';
import { datasetWrite } from '../trees.js';
import { assertReferentialIntegrity } from './sim-cluster.js';

const MAX_INTEGER = (1n << 63n) - 1n;
const MIN_INTEGER = -(1n << 63n);

const encodeTaskObject = encodeBeast2For(TaskObjectType);

const parseDateTime = parseFor(DateTimeType);
const printDateTime = printFor(DateTimeType);

function mustParseDateTime(text: string): Date {
  const parsed = parseDateTime(text);
  if (!parsed.success) throw new Error(`Invalid East DateTime literal '${text}': ${parsed.error}`);
  return parsed.value;
}

/** Adversarial DateTime boundaries parsed strictly through East's DateTime parser. */
export const ADVERSARIAL_DATETIMES: readonly Date[] = [
  mustParseDateTime('1969-12-31T23:59:59.999'),
  mustParseDateTime('1970-01-01T00:00:00.000'),
  mustParseDateTime('2024-02-29T12:00:00.000'),
  mustParseDateTime('2025-12-31T23:59:59.999'),
  mustParseDateTime('9999-12-31T23:59:59.999'),
];

/** Tile-boundary DateTimes within a bounded 2-year schedule window (safe for summary/series 4,096-tile cap). */
export const SCHEDULE_BOUNDARY_DATETIMES: readonly Date[] = [
  mustParseDateTime('2025-01-01T00:00:00.000'),
  mustParseDateTime('2025-01-06T00:00:00.000'),
  mustParseDateTime('2025-03-31T23:59:59.999'),
  mustParseDateTime('2025-04-01T00:00:00.000'),
  mustParseDateTime('2025-06-30T23:59:59.999'),
  mustParseDateTime('2025-12-31T23:59:59.999'),
  mustParseDateTime('2026-01-01T00:00:00.000'),
  mustParseDateTime('2026-06-15T12:30:00.000'),
];

/** Adversarial String boundary values covering NUL, max Unicode, range delimiters, and quotes. */
export const ADVERSARIAL_STRINGS: readonly string[] = [
  '',
  '\u0000',
  '\u{10FFFF}',
  '..',
  '...',
  '"',
  'a..b',
  'z\u0000a',
  '\\',
  ' ',
];

/** Adversarial Integer boundary values including 64-bit signed extremes. */
export const ADVERSARIAL_INTEGERS: readonly bigint[] = [
  0n,
  1n,
  -1n,
  MAX_INTEGER,
  MIN_INTEGER,
];

/** Adversarial Float boundary values including NaN, ±Infinity, and negative zero. */
export const ADVERSARIAL_FLOATS: readonly number[] = [
  NaN,
  Infinity,
  -Infinity,
  0.0,
  -0.0,
  Number.MAX_VALUE,
  Number.MIN_VALUE,
];

// =============================================================================
// Cycle-Safe Pure-Data & Key Type Validators
// =============================================================================

/**
 * Cycle-safe check that an East type contains only pure serializable data:
 * rejects `Function`, `AsyncFunction`, `Ref`, and `Never` anywhere in the type
 * graph, including inside `RecursiveType` wrappers.
 *
 * @param type - East type or EastTypeValue to validate
 * @returns `null` when pure data, or a descriptive refusal naming the offending path
 */
export function checkPureDataType(type: EastType | EastTypeValue): string | null {
  const root = isVariant(type) ? (type as EastTypeValue) : toEastTypeValue(type as EastType);
  const visitedWrappers = new Set<bigint>();

  const walk = (node: EastTypeValue, path: string): string | null => {
    switch (node.type) {
      case 'Function':
      case 'AsyncFunction':
      case 'Ref':
      case 'Never':
        return `${path}: '${node.type}' is not allowed in pure stored record/index data`;
      case 'Null':
      case 'Boolean':
      case 'Integer':
      case 'Float':
      case 'String':
      case 'DateTime':
      case 'Blob':
      case 'Vector':
      case 'Matrix':
        return null;
      case 'Array':
        return walk(node.value, `${path}[]`);
      case 'Set':
        return walk(node.value, `${path}<set>`);
      case 'Dict': {
        const keyErr = walk(node.value.key, `${path}<key>`);
        if (keyErr !== null) return keyErr;
        return walk(node.value.value, `${path}<val>`);
      }
      case 'Struct': {
        for (const field of node.value) {
          const err = walk(field.type, `${path}.${field.name}`);
          if (err !== null) return err;
        }
        return null;
      }
      case 'Variant': {
        for (const c of node.value) {
          const err = walk(c.type, `${path}|${c.name}`);
          if (err !== null) return err;
        }
        return null;
      }
      case 'Recursive': {
        const rec = node.value as { type: 'wrapper'; value: { id: bigint; inner: EastTypeValue } } | { type: 'ref'; value: bigint };
        if (rec.type === 'wrapper') {
          if (visitedWrappers.has(rec.value.id)) return null;
          visitedWrappers.add(rec.value.id);
          return walk(rec.value.inner, `${path}(rec)`);
        }
        return null;
      }
      default:
        return `${path}: unsupported type kind '${String((node as { type: unknown }).type)}'`;
    }
  };

  return walk(root, 'root');
}

/**
 * Checks whether an East type is valid as a Dict/Set collection key: pure data
 * with no `Function`, `AsyncFunction`, `Ref`, or `Never` anywhere in its graph.
 *
 * @param type - Candidate key type
 * @returns `true` if valid as a collection key
 */
export function isValidCollectionKeyType(type: EastType | EastTypeValue): boolean {
  return checkPureDataType(type) === null;
}

// =============================================================================
// Adversarial Value Mixer (Built Over `@elaraai/east/internal` `randomValueFor`)
// =============================================================================

/** Options configuring {@link adversarialValueFor}. */
export interface AdversarialValueOptions {
  /** Seed for `@elaraai/east/internal`'s `seedFuzz` + mixer stream. */
  readonly seed: number;
  /** Fraction [0, 1] of scalar leaves replaced with adversarial boundary values (default `0.25`). */
  readonly adversarialRate?: number;
  /** Restrict Integers to safe arithmetic bounds instead of 64-bit extremes (default `false`). */
  readonly safeIntegers?: boolean;
  /** Restrict DateTimes to a 2-year schedule window safe for 4,096-tile series/summary indexes (default `false`). */
  readonly scheduleDates?: boolean;
  /** Optional minimum byte size for adversarial wide strings (for wide-row CDC testing). */
  readonly wideStringBytes?: number;
  /** Maximum recursion/container depth passed to East's `randomValueFor` (default `3`). */
  readonly maxDepth?: number;
}

/**
 * Builds a deterministic value generator for any pure East type that combines
 * `@elaraai/east/internal`'s `randomValueFor` with targeted boundary values
 * (`MAX_INTEGER`, `MIN_INTEGER`, `NaN`, `±Infinity`, `-0.0`, `\u0000`,
 * `\u{10FFFF}`, `..`, `"`, pre-1970 & `LAST_INSTANT` DateTimes).
 *
 * @param type - Target pure East type
 * @param options - Seed and adversarial mixing knobs
 * @returns Function producing one deterministic value per call
 * @throws {Error} When `type` fails {@link checkPureDataType}
 */
export function adversarialValueFor<T extends EastType>(
  type: T,
  options: AdversarialValueOptions,
): () => ValueTypeOf<T> {
  const refusal = checkPureDataType(type);
  if (refusal !== null) throw new Error(`adversarialValueFor refused impure type: ${refusal}`);

  const typeValue = toEastTypeValue(type);
  seedFuzz(options.seed);
  const baseGen = randomValueFor(type, { maxDepth: options.maxDepth ?? 3 });
  const rand = randomStream(options.seed ^ 0x9e37_79b9);
  const rate = options.adversarialRate ?? 0.25;

  const pick = <E>(arr: readonly E[]): E => arr[Math.floor(rand() * arr.length)]!;

  const mix = (node: EastTypeValue, val: unknown): unknown => {
    switch (node.type) {
      case 'Integer':
        if (rand() < rate) {
          return options.safeIntegers === true
            ? pick([0n, 1n, -1n, 1000n, -1000n])
            : pick(ADVERSARIAL_INTEGERS);
        }
        return val;
      case 'Float':
        if (rand() < rate) return pick(ADVERSARIAL_FLOATS);
        return val;
      case 'String':
        if (rand() < rate) {
          if (options.wideStringBytes !== undefined && rand() < 0.35) {
            return 'w'.repeat(options.wideStringBytes) + pick(ADVERSARIAL_STRINGS);
          }
          return pick(ADVERSARIAL_STRINGS);
        }
        return val;
      case 'DateTime':
        if (options.scheduleDates === true) {
          if (rand() < rate) return pick(SCHEDULE_BOUNDARY_DATETIMES);
          const baseMs = SCHEDULE_BOUNDARY_DATETIMES[0]!.getTime();
          const spanMs = 365 * 24 * 3600 * 1000;
          return new Date(baseMs + Math.floor(rand() * spanMs));
        }
        if (rand() < rate) return pick(ADVERSARIAL_DATETIMES);
        return val;
      case 'Array':
        return (val as unknown[]).map((item) => mix(node.value, item));
      case 'Set': {
        const cmp = compareFor(node.value);
        const out = new SortedSet<unknown>(undefined, cmp);
        for (const item of val as Iterable<unknown>) out.add(mix(node.value, item));
        return out;
      }
      case 'Dict': {
        const cmp = compareFor(node.value.key);
        const out = new SortedMap<unknown, unknown>(undefined, cmp);
        for (const [k, v] of val as Iterable<[unknown, unknown]>) {
          out.set(mix(node.value.key, k), mix(node.value.value, v));
        }
        return out;
      }
      case 'Struct': {
        const src = val as Record<string, unknown>;
        const out: Record<string, unknown> = {};
        for (const field of node.value) {
          out[field.name] = mix(field.type, src[field.name]);
        }
        return out;
      }
      case 'Variant': {
        if (!isVariant(val)) return val;
        const matched = node.value.find((c) => c.name === val.type);
        if (matched === undefined) return val;
        return variant(val.type, mix(matched.type, val.value));
      }
      default:
        return val;
    }
  };

  return () => mix(typeValue, baseGen()) as ValueTypeOf<T>;
}

// =============================================================================
// Structural Manifest & Full Record/Index Equivalence Verifier
// =============================================================================

/** Structural verification summary for a single collection manifest. */
export interface VerifiedCollection {
  /** Number of segments in the manifest. */
  readonly segmentCount: number;
  /** Total entries across all segments. */
  readonly totalEntries: number;
  /** Decoded canonical `SortedMap` (for Dict) or `SortedSet` (for Set) of every entry. */
  readonly entries: SortedMap<unknown, unknown> | SortedSet<unknown>;
}

/**
 * Verifies every structural invariant of a stored keyed collection manifest:
 * - `level === 0n`
 * - `rule === SEGMENT_RULE_KEYED`
 * - header and every segment object exist
 * - zero empty segments (`count > 0n`)
 * - segment entry count matches `entry.count`
 * - row-0 key of segment `i` equals decoded `entry.fence`
 * - keys are strictly ascending across every row and across every segment seam
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param manifestHash - Manifest object hash
 * @param label - Human-readable target label for error messages
 * @returns Verified segment count, total entries, and decoded canonical collection
 * @throws {Error} On any structural invariant violation
 */
export async function verifyCollectionManifest(
  storage: StorageBackend,
  repo: string,
  manifestHash: string,
  label: string,
): Promise<VerifiedCollection> {
  const manifest = await readManifest(storage, repo, manifestHash);
  if (manifest === null) {
    throw new Error(`${label}: object ${manifestHash} is not a CollectionManifest`);
  }
  if (manifest.level !== 0n) {
    throw new Error(`${label}: manifest ${manifestHash} has level=${manifest.level}, expected 0n`);
  }
  if (manifest.rule !== SEGMENT_RULE_KEYED) {
    throw new Error(`${label}: manifest ${manifestHash} has rule='${manifest.rule}', expected '${SEGMENT_RULE_KEYED}'`);
  }
  if (!(await storage.objects.exists(repo, manifest.header))) {
    throw new Error(`${label}: manifest ${manifestHash} header ${manifest.header} is missing`);
  }

  const typeValue = manifest.type as EastTypeValue;
  const keyType = segmentKeyTypeOf(typeValue);
  if (keyType === null) {
    throw new Error(`${label}: manifest ${manifestHash} is not a keyed Set/Dict collection`);
  }
  const keyCmp = compareFor(keyType);
  const keyEq = equalFor(keyType);
  const decodeSeg = decodeBeast2For(typeValue);
  const decodeFence = decodeBeast2FenceFor(keyType);

  const isDict = typeValue.type === 'Dict';
  const collectedMap = isDict ? new SortedMap<unknown, unknown>(undefined, keyCmp) : null;
  const collectedSet = isDict ? null : new SortedSet<unknown>(undefined, keyCmp);

  const segments = await DatasetSegments.open(storage, repo, manifestHash);
  let hasPrev = false;
  let prevKey: unknown = undefined;
  let totalEntries = 0;

  for (let i = 0; i < manifest.entries.length; i++) {
    const entry = manifest.entries[i]!;
    if (entry.count <= 0n) {
      throw new Error(`${label}: manifest ${manifestHash} segment ${i} has non-positive count=${entry.count}`);
    }
    const segBytes = await segments.segment(i);
    if (BigInt(segBytes.byteLength) !== entry.bytes) {
      throw new Error(`${label}: segment ${i} byte length ${segBytes.byteLength} != manifest entry.bytes ${entry.bytes}`);
    }
    const decoded = decodeSeg(segBytes);
    const fenceKey = decodeFence(entry.fence);
    let segCount = 0;

    if (isDict) {
      for (const [k, v] of decoded as SortedMap<unknown, unknown>) {
        if (segCount === 0 && !keyEq(k, fenceKey)) {
          throw new Error(`${label}: segment ${i} row-0 key does not equal manifest fence`);
        }
        if (hasPrev && keyCmp(prevKey, k) >= 0) {
          throw new Error(`${label}: keys not strictly ascending at segment ${i} row ${segCount}`);
        }
        prevKey = k;
        hasPrev = true;
        collectedMap!.set(k, v);
        segCount++;
      }
    } else {
      for (const k of decoded as SortedSet<unknown>) {
        if (segCount === 0 && !keyEq(k, fenceKey)) {
          throw new Error(`${label}: segment ${i} row-0 key does not equal manifest fence`);
        }
        if (hasPrev && keyCmp(prevKey, k) >= 0) {
          throw new Error(`${label}: keys not strictly ascending at segment ${i} row ${segCount}`);
        }
        prevKey = k;
        hasPrev = true;
        collectedSet!.add(k);
        segCount++;
      }
    }

    if (BigInt(segCount) !== entry.count) {
      throw new Error(`${label}: segment ${i} decoded ${segCount} entries != manifest count ${entry.count}`);
    }
    totalEntries += segCount;
  }

  return {
    segmentCount: manifest.entries.length,
    totalEntries,
    entries: isDict ? collectedMap! : collectedSet!,
  };
}

/** Optional independent mathematical oracle check for a decoded index collection. */
export type IndexOracleCheck<K, V> = (
  indexName: string,
  decodedIndex: SortedMap<unknown, unknown>,
  oracleRows: SortedMap<K, V>,
) => void;

/** Snapshot verification summary returned by {@link verifyRecordInvariants}. */
export interface RecordVerificationSnapshot {
  /** Number of segments in the primary manifest. */
  readonly primarySegments: number;
  /** Segment counts for every index manifest, by index name. */
  readonly indexSegments: ReadonlyMap<string, number>;
}

/**
 * Verifies a deployed Dict record's live state end-to-end against a reference
 * `SortedMap<K, V>`:
 * 1. Structural manifest integrity on primary and every secondary index.
 * 2. Primary decoded entries equal `oracleRows` (via East `equalFor`).
 * 3. Primary manifest hash equals fresh `datasetWrite` rebuild **byte-for-byte**.
 * 4. Every maintained index manifest hash equals a fresh forced (`force: true`)
 *    rebuild of its `buildIr` over `state.primary` **byte-for-byte**.
 * 5. Runs any caller-supplied mathematical {@link IndexOracleCheck}.
 *
 * @param storage - Storage backend
 * @param runner - Task runner used for forced reference index rebuilds
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param recordName - Record name
 * @param oracleRows - Ground-truth canonical rows
 * @param keyType - Primary key East type
 * @param rowType - Primary row East type
 * @param checkIndex - Optional independent index-contents oracle callback
 * @returns Segment counts observed on primary and indexes
 */
export async function verifyRecordInvariants<K, V>(
  storage: StorageBackend,
  runner: TaskRunner,
  repo: string,
  ws: string,
  recordName: string,
  oracleRows: SortedMap<K, V>,
  keyType: EastType,
  rowType: EastType,
  checkIndex?: IndexOracleCheck<K, V>,
): Promise<RecordVerificationSnapshot> {
  const resolved = await resolveRecord(storage, repo, ws, recordName);
  if (resolved === null) throw new Error(`verifyRecordInvariants: record '${recordName}' not found in '${ws}'`);

  const ref = await storage.datasets.read(repo, ws, resolved.refPath);
  if (ref === null || ref.type !== 'value') {
    throw new Error(`verifyRecordInvariants: record '${recordName}' has no value ref`);
  }
  const state = await readRecordState(storage, repo, ref.value.hash);

  // 1. Structural check + decode of primary
  const verifiedPrimary = await verifyCollectionManifest(storage, repo, state.primary, `${recordName}.primary`);
  const actualRows = verifiedPrimary.entries as SortedMap<K, V>;

  // 2. Entry-by-entry comparison against trivial SortedMap oracle
  const keyEq = equalFor(toEastTypeValue(keyType));
  const rowEq = equalFor(toEastTypeValue(rowType));
  const printKey = printFor(keyType);
  if (actualRows.size !== oracleRows.size) {
    throw new Error(`${recordName}.primary: row count mismatch: actual=${actualRows.size}, oracle=${oracleRows.size}`);
  }
  const actualIter = actualRows.entries();
  for (const [expK, expV] of oracleRows) {
    const next = actualIter.next();
    if (next.done === true) {
      throw new Error(`${recordName}.primary: truncated at key ${printKey(expK as never)}`);
    }
    const [actK, actV] = next.value;
    if (!keyEq(actK, expK)) {
      throw new Error(`${recordName}.primary: key order mismatch: actual=${printKey(actK as never)}, expected=${printKey(expK as never)}`);
    }
    if (!rowEq(actV, expV)) {
      throw new Error(`${recordName}.primary: row value mismatch under key ${printKey(expK as never)}`);
    }
  }

  // 3. Byte-for-byte primary manifest equality against fresh encoder rebuild
  const rebuiltPrimaryHash = await datasetWrite(storage, repo, oracleRows, DictType(keyType, rowType));
  if (state.primary !== rebuiltPrimaryHash) {
    throw new Error(`${recordName}.primary: maintained manifest ${state.primary} != fresh rebuild ${rebuiltPrimaryHash}`);
  }

  // 4. Verify index table matches package declarations + structural & byte-for-byte rebuild equivalence
  if (state.indexes.size !== resolved.indexes.size) {
    throw new Error(`${recordName}: stored index count ${state.indexes.size} != declared ${resolved.indexes.size}`);
  }
  const indexSegments = new Map<string, number>();

  for (const [idxName, idxHash] of resolved.indexes) {
    const held = state.indexes.get(idxName);
    if (held === undefined) throw new Error(`${recordName}: missing stored index '${idxName}'`);
    if (held.index !== idxHash) throw new Error(`${recordName}: index '${idxName}' hash mismatch`);

    const verifiedIdx = await verifyCollectionManifest(storage, repo, held.manifest, `${recordName}.${idxName}`);
    indexSegments.set(idxName, verifiedIdx.segmentCount);

    // Forced fresh index build over state.primary
    const idxObj = decodeRecordIndexObject(await storage.objects.read(repo, idxHash));
    const buildTaskHash = await storage.objects.write(repo, encodeTaskObject({
      kind: TASK_OBJECT_KIND,
      body: variant('east', { program: idxObj.buildIr }),
      runner: idxObj.runner,
      inputs: [{ path: [], index: none, partition: some(variant('cut', { by: [] })) }],
      output: {
        path: [],
        kind: variant('dict', { merge: idxObj.form.type === 'summary' ? some(idxObj.form.value.mergeIr) : none }),
      },
      role: variant('data', null),
      environment: none,
    }));
    const rebuilt = await runner.execute(storage, buildTaskHash, [state.primary], { force: true, anyRuntime: true });
    if (rebuilt.state !== 'success' || rebuilt.outputHash === undefined) {
      throw new Error(`${recordName}.${idxName}: forced reference rebuild failed: ${rebuilt.error ?? rebuilt.state}`);
    }
    if (held.manifest !== rebuilt.outputHash) {
      throw new Error(
        `${recordName}.${idxName}: maintained index manifest ${held.manifest} != forced rebuild ${rebuilt.outputHash} ` +
        `(primary segments=${verifiedPrimary.segmentCount}, index segments=${verifiedIdx.segmentCount})`,
      );
    }

    if (checkIndex !== undefined) {
      checkIndex(idxName, verifiedIdx.entries as SortedMap<unknown, unknown>, oracleRows);
    }
  }

  return { primarySegments: verifiedPrimary.segmentCount, indexSegments };
}

// =============================================================================
// Randomized Multi-Segment Differential Oracle Driver
// =============================================================================

/** Configuration for {@link runRecordOracleFuzz}. */
export interface RecordOracleFuzzConfig<K, V> {
  /** Storage backend holding the deployed workspace. */
  readonly storage: StorageBackend;
  /** Task runner executing mutations and forced reference index builds. */
  readonly runner: TaskRunner;
  /** Repository identifier. */
  readonly repo: string;
  /** Workspace name. */
  readonly workspace: string;
  /** Record name declared in the deployed package. */
  readonly recordName: string;
  /** Record primary key East type. */
  readonly keyType: EastType;
  /** Record row East type. */
  readonly rowType: EastType;
  /** Initial rows already committed to the record at deploy (in canonical `SortedMap`). */
  readonly initialRows: SortedMap<K, V>;
  /** Name of the record's `mutation.patch()` mutation. */
  readonly patchMutation: string;
  /** Optional `mutation.edit()` single-key mutation exercised alongside patches. */
  readonly editMutation?: {
    readonly name: string;
    readonly makeArgs: (key: K, next: () => number, currentRows: SortedMap<K, V>) => {
      readonly args: Uint8Array[];
      readonly applyOracle: (oracle: SortedMap<K, V>) => void;
    };
  };
  /** Deterministic PRNG seed. */
  readonly seed: number;
  /** Total randomized fuzz operations to execute. */
  readonly operations: number;
  /** Generates a candidate primary key (may collide with existing keys). */
  readonly generateKey: (next: () => number) => K;
  /** Generates a new row value. */
  readonly generateRow: (next: () => number) => V;
  /** Produces a modified row value from an existing row. */
  readonly mutateRow: (existing: V, next: () => number) => V;
  /** Run full byte-for-byte primary & index rebuild verification every N operations (default `25`). */
  readonly verifyEvery?: number;
  /** Optional independent mathematical oracle check for decoded indexes. */
  readonly checkIndex?: IndexOracleCheck<K, V>;
  /** Probability of running `$compact` on a step (default `0.02`). */
  readonly compactProb?: number;
  /** Probability of running `recordReindex` on a step (default `0.03`). */
  readonly reindexProb?: number;
  /** Probability of running `$rollback` to a recent uncompacted commit (default `0.03`). */
  readonly rollbackProb?: number;
  /** Probability of running `repoGc({ minAge: 0 })` after a step (default `0.02`). */
  readonly gcProb?: number;
  /** Probability of testing idempotency-key replay after a patch commit (default `0.08`). */
  readonly idempotentRetryProb?: number;
  /** Probability of injecting a stale-patch conflict and verifying zero state change (default `0.05`). */
  readonly staleConflictProb?: number;
}

/** Summary report produced by {@link runRecordOracleFuzz}. */
export interface RecordOracleFuzzReport {
  readonly operationsExecuted: number;
  readonly committedMutations: number;
  readonly conflictsVerified: number;
  readonly idempotentHitsVerified: number;
  readonly compactions: number;
  readonly reindexes: number;
  readonly rollbacks: number;
  readonly gcSweeps: number;
  readonly maxPrimarySegments: number;
  readonly maxIndexSegments: ReadonlyMap<string, number>;
  readonly finalRowCount: number;
}

/**
 * Runs a deterministic randomized sequence of multi-row patches (including
 * targeted segment-fence deletes!), single-row edits, stale conflicts,
 * idempotent retries, compactions, reindexes, rollbacks, and GC sweeps against
 * a real deployed e3 record, continuously checking exact equivalence with a
 * trivial `SortedMap` reference oracle and fresh byte-for-byte rebuilds.
 *
 * @param config - Fuzz workload configuration
 * @returns Aggregated verification report
 */
export async function runRecordOracleFuzz<K, V>(
  config: RecordOracleFuzzConfig<K, V>,
): Promise<RecordOracleFuzzReport> {
  const { storage, runner, repo, workspace, recordName, keyType, rowType } = config;
  const keyCmp = compareFor(toEastTypeValue(keyType)) as (a: K, b: K) => number;
  const rowEq = equalFor(toEastTypeValue(rowType));
  const dictType = DictType(keyType, rowType);
  const diffDict = diffFor(dictType);
  const encodePatch = encodeBeast2For(PatchType(dictType));
  const rand = randomStream(config.seed);

  const oracle = new SortedMap<K, V>([...config.initialRows], keyCmp);
  const history = await recordHistory(storage, repo, workspace, recordName, { limit: 1 });
  if (history.length === 0) throw new Error(`runRecordOracleFuzz: record '${recordName}' has no genesis commit`);

  // Commits reachable since the last compaction (candidates for `$rollback`)
  let rollbackChain: Array<{ commitHash: string; snapshot: SortedMap<K, V> }> = [
    { commitHash: history[0]!.hash, snapshot: new SortedMap<K, V>([...oracle], keyCmp) },
  ];

  const verifyEvery = config.verifyEvery ?? 25;
  const compactProb = config.compactProb ?? 0.02;
  const reindexProb = config.reindexProb ?? 0.03;
  const rollbackProb = config.rollbackProb ?? 0.03;
  const gcProb = config.gcProb ?? 0.02;
  const idemProb = config.idempotentRetryProb ?? 0.08;
  const conflictProb = config.staleConflictProb ?? 0.05;

  let committedMutations = 0;
  let conflictsVerified = 0;
  let idempotentHitsVerified = 0;
  let compactions = 0;
  let reindexes = 0;
  let rollbacks = 0;
  let gcSweeps = 0;
  let maxPrimarySegments = 0;
  const maxIndexSegments = new Map<string, number>();

  const recordStats = (snap: RecordVerificationSnapshot): void => {
    if (snap.primarySegments > maxPrimarySegments) maxPrimarySegments = snap.primarySegments;
    for (const [name, segs] of snap.indexSegments) {
      if (segs > (maxIndexSegments.get(name) ?? 0)) maxIndexSegments.set(name, segs);
    }
  };

  // Verify initial deployed state before starting mutations
  recordStats(await verifyRecordInvariants(storage, runner, repo, workspace, recordName, oracle, keyType, rowType, config.checkIndex));

  const resolved = await resolveRecord(storage, repo, workspace, recordName);
  if (resolved === null) throw new Error(`runRecordOracleFuzz: record '${recordName}' disappeared`);

  for (let op = 1; op <= config.operations; op++) {
    const roll = rand();

    if (roll < compactProb) {
      const res = await recordCompact(storage, repo, workspace, recordName, { actor: 'oracle:compact' });
      if (res.kind !== 'committed') throw new Error(`op ${op}: compact failed: ${JSON.stringify(res)}`);
      compactions++;
      // Compaction truncates prior history; only the new $compact head is rollback-reachable
      rollbackChain = [{ commitHash: res.commitHash, snapshot: new SortedMap<K, V>([...oracle], keyCmp) }];
    } else if (roll < compactProb + reindexProb) {
      const res = await recordReindex(storage, runner, repo, workspace, recordName, { actor: 'oracle:reindex' });
      if (res.kind !== 'committed') throw new Error(`op ${op}: reindex failed: ${JSON.stringify(res)}`);
      reindexes++;
      rollbackChain.push({ commitHash: res.commitHash, snapshot: new SortedMap<K, V>([...oracle], keyCmp) });
    } else if (roll < compactProb + reindexProb + rollbackProb && rollbackChain.length >= 2) {
      const targetIdx = Math.floor(rand() * (rollbackChain.length - 1));
      const target = rollbackChain[targetIdx]!;
      const res = await recordSystemCommit(storage, runner, repo, workspace, recordName, {
        name: '$rollback',
        target: { commit: target.commitHash },
        actor: 'oracle:rollback',
      });
      if (res.kind !== 'committed') throw new Error(`op ${op}: rollback failed: ${JSON.stringify(res)}`);
      rollbacks++;
      oracle.clear();
      for (const [k, v] of target.snapshot) oracle.set(k, v);
      rollbackChain.push({ commitHash: res.commitHash, snapshot: new SortedMap<K, V>([...oracle], keyCmp) });
    } else if (roll < compactProb + reindexProb + rollbackProb + conflictProb && oracle.size > 0) {
      // Synthesize a stale patch expecting a row value that disagrees with current state -> must return conflict
      const keys = [...oracle.keys()];
      const victimKey = keys[Math.floor(rand() * keys.length)]!;
      const actualVal = oracle.get(victimKey)!;
      let bogusVal = config.mutateRow(actualVal, rand);
      if (rowEq(actualVal, bogusVal)) bogusVal = config.generateRow(rand);
      if (!rowEq(actualVal, bogusVal)) {
        const bogusBefore = new SortedMap<K, V>([...oracle], keyCmp);
        bogusBefore.set(victimKey, bogusVal);
        const targetAfter = new SortedMap<K, V>([...bogusBefore], keyCmp);
        targetAfter.delete(victimKey);
        const stalePatch = diffDict(bogusBefore as never, targetAfter as never);
        const res = await recordMutate(
          storage,
          runner,
          repo,
          workspace,
          recordName,
          config.patchMutation,
          [encodePatch(stalePatch as never)],
          { actor: 'oracle:stale', maxAttempts: 1 },
        );
        if (res.kind !== 'conflict') {
          throw new Error(`op ${op}: expected stale patch conflict, got ${res.kind}`);
        }
        conflictsVerified++;
      }
    } else if (config.editMutation !== undefined && oracle.size > 0 && rand() < 0.25) {
      const keys = [...oracle.keys()];
      const key = keys[Math.floor(rand() * keys.length)]!;
      const { args, applyOracle } = config.editMutation.makeArgs(key, rand, oracle);
      const res = await recordMutate(
        storage,
        runner,
        repo,
        workspace,
        recordName,
        config.editMutation.name,
        args,
        { actor: 'oracle:edit' },
      );
      if (res.kind !== 'committed') throw new Error(`op ${op}: edit mutation failed: ${JSON.stringify(res)}`);
      applyOracle(oracle);
      committedMutations++;
      rollbackChain.push({ commitHash: res.commitHash, snapshot: new SortedMap<K, V>([...oracle], keyCmp) });
    } else {
      // Multi-op patch: mix of inserts, updates, deletes, and targeted segment-fence deletes!
      const nextState = new SortedMap<K, V>([...oracle], keyCmp);
      const existingKeys = [...oracle.keys()];
      const batchSize = 1 + Math.floor(rand() * 8);

      // Occasionally target an actual segment fence key to stress CDC boundary re-cutting!
      if (rand() < 0.2 && oracle.size > 10) {
        const ref = await storage.datasets.read(repo, workspace, resolved.refPath);
        if (ref !== null && ref.type === 'value') {
          const st = await readRecordState(storage, repo, ref.value.hash);
          const segs = await DatasetSegments.open(storage, repo, st.primary);
          if (segs.segmentCount >= 2) {
            const segIdx = 1 + Math.floor(rand() * (segs.segmentCount - 1));
            const fenceKey = await segs.fence(segIdx) as K;
            if (nextState.has(fenceKey)) {
              if (rand() < 0.6) nextState.delete(fenceKey);
              else nextState.set(fenceKey, config.mutateRow(nextState.get(fenceKey)!, rand));
            }
          }
        }
      }

      for (let j = 0; j < batchSize; j++) {
        const kind = rand();
        if (kind < 0.4 || existingKeys.length === 0) {
          // Insert (or overwrite) generated key
          const k = config.generateKey(rand);
          nextState.set(k, config.generateRow(rand));
        } else if (kind < 0.75) {
          // Update existing key
          const k = existingKeys[Math.floor(rand() * existingKeys.length)]!;
          if (nextState.has(k)) {
            nextState.set(k, config.mutateRow(nextState.get(k)!, rand));
          }
        } else {
          // Delete existing key (keep multi-segment record from shrinking to 0 permanently)
          if (nextState.size > 5 || rand() < 0.1) {
            const k = existingKeys[Math.floor(rand() * existingKeys.length)]!;
            nextState.delete(k);
          }
        }
      }

      const patch = diffDict(oracle as never, nextState as never);
      const patchBytes = encodePatch(patch as never);
      const useIdem = rand() < idemProb;
      const idempotencyKey = useIdem ? `oracle-idem-${config.seed}-${op}` : undefined;

      const res = await recordMutate(
        storage,
        runner,
        repo,
        workspace,
        recordName,
        config.patchMutation,
        [patchBytes],
        {
          actor: 'oracle:patch',
          ...(idempotencyKey !== undefined && { idempotencyKey }),
        },
      );
      if (res.kind !== 'committed') throw new Error(`op ${op}: patch failed: ${JSON.stringify(res)}`);
      oracle.clear();
      for (const [k, v] of nextState) oracle.set(k, v);
      committedMutations++;
      rollbackChain.push({ commitHash: res.commitHash, snapshot: new SortedMap<K, V>([...oracle], keyCmp) });

      // If keyed, immediately test idempotent replay — must return the exact same commitHash!
      if (idempotencyKey !== undefined) {
        const replay = await recordMutate(
          storage,
          runner,
          repo,
          workspace,
          recordName,
          config.patchMutation,
          [patchBytes],
          { actor: 'oracle:patch', idempotencyKey },
        );
        if (replay.kind !== 'committed' || replay.commitHash !== res.commitHash) {
          throw new Error(
            `op ${op}: idempotent replay mismatch: first=${res.commitHash}, replay=${JSON.stringify(replay)}`,
          );
        }
        idempotentHitsVerified++;
      }
    }

    // Keep rollbackChain bounded in RAM while keeping recent snapshots available
    if (rollbackChain.length > 16) {
      rollbackChain = rollbackChain.slice(-16);
    }

    if (rand() < gcProb) {
      await repoGc(storage, repo, { minAge: 0 });
      gcSweeps++;
    }

    if (op % verifyEvery === 0 || op === config.operations) {
      recordStats(await verifyRecordInvariants(storage, runner, repo, workspace, recordName, oracle, keyType, rowType, config.checkIndex));
      await assertReferentialIntegrity(storage, repo);
    }
  }

  return {
    operationsExecuted: config.operations,
    committedMutations,
    conflictsVerified,
    idempotentHitsVerified,
    compactions,
    reindexes,
    rollbacks,
    gcSweeps,
    maxPrimarySegments,
    maxIndexSegments,
    finalRowCount: oracle.size,
  };
}

/** Formats a DateTime value via East's canonical DateTime printer for diagnostics. */
export function formatEastDateTime(value: Date): string {
  return printDateTime(value);
}
