/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Layer 3 formal verification: Multi-Segment Differential Oracle for e3
 * records, mutations, secondary indexes, compaction, reindexing, and rollback.
 *
 * Built entirely on `@elaraai/east` and `@elaraai/east/internal` utilities
 * (`diffFor`, `compareFor`, `equalFor`, `lessFor`, `isImmutableType`,
 * `fromEastTypeValue`, `parseFor`, `printFor`, `SortedMap`, `SortedSet`,
 * `randomStream`, `seedFuzz`, `randomValueFor`, `readBeast2Extents`,
 * `encodeBeast2FenceFor`, `decodeBeast2FenceFor`).
 *
 * @packageDocumentation
 */

import {
  DateTimeType,
  DictType,
  IntegerType,
  PatchType,
  SEGMENT_MAX_COUNT,
  SEGMENT_RULE_KEYED,
  SortedMap,
  SortedSet,
  compareFor,
  decodeBeast2FenceFor,
  decodeBeast2For,
  diffFor,
  encodeBeast2FenceFor,
  encodeBeast2For,
  equalFor,
  isVariant,
  lessFor,
  none,
  parseFor,
  printFor,
  readBeast2Extents,
  readBeast2Manifest,
  segmentKeyTypeOf,
  some,
  toEastTypeValue,
  variant,
  type EastType,
  type EastTypeValue,
  type ValueTypeOf,
} from '@elaraai/east';
import { randomStream, randomValueFor, seedFuzz } from '@elaraai/east/internal';
import {
  TASK_OBJECT_KIND,
  TaskObjectType,
  checkPureDataType,
  decodeCollectionManifest,
  decodeRecordIndexObject,
  isValidCollectionKeyType,
  type ExecutionOwner,
  type ExecutionStatus,
} from '@elaraai/e3-types';
import { DatasetSegments } from '../dataset-open.js';
import { ObjectNotFoundError, RecordSenderError } from '../errors.js';
import type { TaskRunner } from '../execution/interfaces.js';
import { repoGc } from '../gc.js';
import { computeHash } from '../objects.js';
import { mergeSummaryManifests, splicePrimaryManifest } from '../record-composite.js';
import { PLAIN_SOURCE, readRecordState } from '../record-state.js';
import {
  RECORD_KEYS_REMEMBERED,
  recordCompact,
  recordHistory,
  recordMutate,
  recordReindex,
  recordSenders,
  recordSystemCommit,
  resolveRecord,
  type MutationOutcome,
  type RecordMutateOptions,
} from '../records.js';
import type { StorageBackend } from '../storage/interfaces.js';
import { manifestCutElsewhere } from '../store-collection.js';
import { datasetWrite } from '../trees.js';
import { InProcessUnitRunner, assertReferentialIntegrity } from './sim-runner.js';

const MAX_INTEGER = (1n << 63n) - 1n;
const MIN_INTEGER = -(1n << 63n);
const MAX_SEG_COUNT = BigInt(SEGMENT_MAX_COUNT);

const encodeTaskObject = encodeBeast2For(TaskObjectType);
const parseDateTime = parseFor(DateTimeType);
const intEq = equalFor(IntegerType);
const intLess = lessFor(IntegerType);

function mustParseDateTime(text: string): Date {
  const parsed = parseDateTime(text);
  if (!parsed.success) throw new Error(`Invalid East DateTime literal '${text}': ${parsed.error}`);
  return parsed.value;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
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
  mustParseDateTime('2026-12-31T23:59:59.999'),
];

/**
 * Adversarial String boundary values covering NUL, BMP/surrogate UTF-8 vs UTF-16
 * ordering seams (`\uE000`, `\uFFFF`, `\u{10FFFF}`), range delimiters, and quotes.
 */
export const ADVERSARIAL_STRINGS: readonly string[] = [
  '',
  '\u0000',
  '\uE000',
  '\uFFFF',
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
// Cycle-Safe Pure-Data & Key Type Validators (Re-Exported from `@elaraai/e3-types`)
// =============================================================================

export { checkPureDataType, isValidCollectionKeyType };

// =============================================================================
// Adversarial Value Mixer (Built Over `@elaraai/east/internal` `randomValueFor`)
// =============================================================================

/** Options configuring {@link adversarialValueFor}. */
export interface AdversarialValueOptions {
  /** Seed for private per-generator PRNG + synchronized `@elaraai/east/internal` `seedFuzz`. */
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

const TWO_YEAR_SPAN_MS = 2 * 365 * 24 * 3600 * 1000;

/** Whether a type holds a variant with no cases: stored data may be of one, but no value of it can be drawn. */
function holdsCaselessVariant(node: EastTypeValue): boolean {
  switch (node.type) {
    case 'Variant':
      return node.value.length === 0 || node.value.some((c) => holdsCaselessVariant(c.type));
    case 'Struct':
      return node.value.some((field) => holdsCaselessVariant(field.type));
    case 'Array':
    case 'Set':
      return holdsCaselessVariant(node.value);
    case 'Dict':
      return holdsCaselessVariant(node.value.key) || holdsCaselessVariant(node.value.value);
    case 'Recursive':
      return node.value.type === 'wrapper' && holdsCaselessVariant(node.value.value.inner);
    default:
      return false;
  }
}

/**
 * Builds a deterministic value generator for any pure East type that combines
 * `@elaraai/east/internal`'s `randomValueFor` with targeted boundary values
 * (`MAX_INTEGER`, `MIN_INTEGER`, `NaN`, `±Infinity`, `-0.0`, `\u0000`,
 * `\uE000`, `\uFFFF`, `\u{10FFFF}`, `..`, `"`, pre-1970 & `LAST_INSTANT`
 * DateTimes, and `Blob`/`Vector`/`Matrix`/`Recursive` coverage).
 *
 * @remarks
 * Synchronously reseeds East's module-level fuzz PRNG from this generator's
 * own private `randomStream` immediately before each sample, so multiple
 * coexisting generators can be interleaved with 100% deterministic outputs.
 *
 * @param type - Target pure East type
 * @param options - Seed and adversarial mixing knobs
 * @returns Function producing one deterministic value per call
 * @throws {Error} When `type` fails {@link checkPureDataType}, or holds a variant with no cases, which no value can be drawn of
 */
export function adversarialValueFor<T extends EastType>(
  type: T,
  options: AdversarialValueOptions,
): () => ValueTypeOf<T> {
  const refusal = checkPureDataType(type);
  if (refusal !== null) throw new Error(`adversarialValueFor refused impure type: ${refusal}`);

  const typeValue = toEastTypeValue(type);
  if (holdsCaselessVariant(typeValue)) throw new Error('adversarialValueFor refused a type holding a variant with no cases: no value of it can be drawn');
  const baseGen = randomValueFor(type, { maxDepth: options.maxDepth ?? 3 });
  const rand = randomStream(options.seed ^ 0x9e37_79b9);
  const rate = options.adversarialRate ?? 0.25;

  const pick = <E>(arr: readonly E[]): E => arr[Math.floor(rand() * arr.length)]!;

  const mix = (node: EastTypeValue, val: unknown, wrappers: Map<bigint, EastTypeValue>): unknown => {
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
          if (rand() < rate) {
            return new Date(pick(SCHEDULE_BOUNDARY_DATETIMES).getTime());
          }
          const baseMs = SCHEDULE_BOUNDARY_DATETIMES[0]!.getTime();
          return new Date(baseMs + Math.floor(rand() * TWO_YEAR_SPAN_MS));
        }
        if (rand() < rate) return new Date(pick(ADVERSARIAL_DATETIMES).getTime());
        return val;
      case 'Blob':
        if (rand() < rate) {
          const choice = Math.floor(rand() * 3);
          if (choice === 0) return new Uint8Array(0);
          if (choice === 1) return new Uint8Array([0x00, 0xff, 0x00, 0x7f, 0x80]);
          return new Uint8Array([0xff, 0xff, 0xff]);
        }
        return val;
      case 'Vector': {
        if (val instanceof Float64Array) {
          const out = new Float64Array(val);
          for (let i = 0; i < out.length; i++) {
            if (rand() < rate) out[i] = pick(ADVERSARIAL_FLOATS);
          }
          return out;
        }
        if (val instanceof BigInt64Array) {
          const out = new BigInt64Array(val);
          for (let i = 0; i < out.length; i++) {
            if (rand() < rate) {
              out[i] = options.safeIntegers === true ? pick([0n, 1n, -1n, 100n, -100n]) : pick(ADVERSARIAL_INTEGERS);
            }
          }
          return out;
        }
        if (val instanceof Uint8Array) {
          const out = new Uint8Array(val);
          for (let i = 0; i < out.length; i++) {
            if (rand() < rate) out[i] = rand() < 0.5 ? 0 : 1;
          }
          return out;
        }
        return val;
      }
      case 'Matrix': {
        const m = val as { data?: unknown; rows?: number; cols?: number };
        if (m !== null && typeof m === 'object' && m.data !== undefined) {
          if (m.data instanceof Float64Array) {
            for (let i = 0; i < m.data.length; i++) {
              if (rand() < rate) m.data[i] = pick(ADVERSARIAL_FLOATS);
            }
          } else if (m.data instanceof BigInt64Array) {
            for (let i = 0; i < m.data.length; i++) {
              if (rand() < rate) {
                m.data[i] = options.safeIntegers === true ? pick([0n, 1n, -1n, 100n, -100n]) : pick(ADVERSARIAL_INTEGERS);
              }
            }
          }
        }
        return val;
      }
      case 'Array':
        return (val as unknown[]).map((item) => mix(node.value, item, wrappers));
      case 'Set': {
        const cmp = compareFor(node.value);
        const out = new SortedSet<unknown>(undefined, cmp);
        for (const item of val as Iterable<unknown>) out.add(mix(node.value, item, wrappers));
        return out;
      }
      case 'Dict': {
        const cmp = compareFor(node.value.key);
        const out = new SortedMap<unknown, unknown>(undefined, cmp);
        for (const [k, v] of val as Iterable<[unknown, unknown]>) {
          out.set(mix(node.value.key, k, wrappers), mix(node.value.value, v, wrappers));
        }
        return out;
      }
      case 'Struct': {
        const src = val as Record<string, unknown>;
        const out: Record<string, unknown> = {};
        for (const field of node.value) {
          out[field.name] = mix(field.type, src[field.name], wrappers);
        }
        return out;
      }
      case 'Variant': {
        if (!isVariant(val)) return val;
        const matched = node.value.find((c) => c.name === val.type);
        if (matched === undefined) return val;
        return variant(val.type, mix(matched.type, val.value, wrappers));
      }
      case 'Recursive': {
        if (node.value.type === 'wrapper') {
          const { id, inner } = node.value.value;
          const prev = wrappers.get(id);
          wrappers.set(id, inner);
          try {
            return mix(inner, val, wrappers);
          } finally {
            if (prev === undefined) wrappers.delete(id);
            else wrappers.set(id, prev);
          }
        }
        const target = wrappers.get(node.value.value);
        return target !== undefined ? mix(target, val, wrappers) : val;
      }
      default:
        return val;
    }
  };

  return () => {
    // Isolate East's global fuzz PRNG per call from this generator's own stream!
    seedFuzz(Math.floor(rand() * 0x1_0000_0000) >>> 0);
    return mix(typeValue, baseGen(), new Map()) as ValueTypeOf<T>;
  };
}

// =============================================================================
// Minimal 100%-Portable Read-Only Scratch Storage (Zero Writes to Live Store!)
// =============================================================================

/**
 * Minimal portable in-memory StorageBackend used exclusively inside
 * {@link verifyRecordInvariants} for forced fresh `datasetWrite` and index
 * `buildIr` rebuilds so verification NEVER mutates or roots objects in the
 * live storage under test.
 */
function createPortableScratchStorage(repo: string): StorageBackend {
  const objects = new Map<string, Uint8Array>();
  const executions = new Map<string, Map<string, ExecutionStatus>>();
  const owners = new Map<string, ExecutionOwner>();
  const plans = new Map<string, string>();
  const logs = new Map<string, string>();

  const execKey = (taskHash: string, inHash: string): string => `${taskHash}:${inHash}`;

  const objectStore = {
    placement: 'download' as const,
    write(_r: string, data: Uint8Array): Promise<string> {
      const hash = computeHash(data);
      objects.set(hash, data);
      return Promise.resolve(hash);
    },
    writeMany(_r: string, list: readonly Uint8Array[]): Promise<string[]> {
      return Promise.all(list.map((d) => objectStore.write(_r, d)));
    },
    async writeStream(_r: string, stream: AsyncIterable<Uint8Array>): Promise<string> {
      const chunks: Uint8Array[] = [];
      let total = 0;
      for await (const c of stream) {
        chunks.push(c);
        total += c.byteLength;
      }
      const out = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) {
        out.set(c, off);
        off += c.byteLength;
      }
      return objectStore.write(_r, out);
    },
    touch(_r: string, hashes: readonly string[]): Promise<boolean[]> {
      return Promise.resolve(hashes.map((h) => objects.has(h)));
    },
    read(_r: string, hash: string): Promise<Uint8Array> {
      const b = objects.get(hash);
      if (b === undefined) return Promise.reject(new ObjectNotFoundError(hash));
      return Promise.resolve(b);
    },
    readRange(_r: string, hash: string, offset: number, length: number): Promise<Uint8Array> {
      const b = objects.get(hash);
      if (b === undefined) return Promise.reject(new ObjectNotFoundError(hash));
      return Promise.resolve(b.subarray(offset, offset + length));
    },
    exists(_r: string, hash: string): Promise<boolean> {
      return Promise.resolve(objects.has(hash));
    },
    stat(_r: string, hash: string): Promise<{ size: number }> {
      const b = objects.get(hash);
      if (b === undefined) return Promise.reject(new ObjectNotFoundError(hash));
      return Promise.resolve({ size: b.byteLength });
    },
    list(): Promise<string[]> {
      return Promise.resolve([...objects.keys()]);
    },
    count(): Promise<number> {
      return Promise.resolve(objects.size);
    },
    adoptFile(): Promise<{ hash: string; size: number }> {
      return Promise.reject(new Error('ScratchStorage: adoptFile unsupported'));
    },
    materialize(): Promise<void> {
      return Promise.reject(new Error('ScratchStorage: materialize unsupported'));
    },
  };

  const refStore = {
    executionGet(_r: string, taskHash: string, inHash: string, executionId: string): Promise<ExecutionStatus | null> {
      return Promise.resolve(executions.get(execKey(taskHash, inHash))?.get(executionId) ?? null);
    },
    executionWrite(_r: string, taskHash: string, inHash: string, executionId: string, status: ExecutionStatus): Promise<void> {
      const k = execKey(taskHash, inHash);
      let map = executions.get(k);
      if (map === undefined) {
        map = new Map();
        executions.set(k, map);
      }
      map.set(executionId, status);
      return Promise.resolve();
    },
    executionListIds(_r: string, taskHash: string, inHash: string): Promise<string[]> {
      const map = executions.get(execKey(taskHash, inHash));
      return Promise.resolve(map === undefined ? [] : [...map.keys()].sort());
    },
    executionListAttempts(_r: string, taskHash: string, inHash: string): Promise<Array<{ executionId: string; status: ExecutionStatus | null }>> {
      const map = executions.get(execKey(taskHash, inHash));
      if (map === undefined) return Promise.resolve([]);
      return Promise.resolve([...map.keys()].sort().map((id) => ({ executionId: id, status: map.get(id) ?? null })));
    },
    async executionGetLatest(_r: string, taskHash: string, inHash: string): Promise<ExecutionStatus | null> {
      const ids = await refStore.executionListIds(_r, taskHash, inHash);
      if (ids.length === 0) return null;
      return executions.get(execKey(taskHash, inHash))?.get(ids[ids.length - 1]!) ?? null;
    },
    executionOwnerWrite(_r: string, taskHash: string, inHash: string, executionId: string, owner: ExecutionOwner): Promise<void> {
      owners.set(`${taskHash}:${inHash}:${executionId}`, owner);
      return Promise.resolve();
    },
    executionOwnerRead(_r: string, taskHash: string, inHash: string, executionId: string): Promise<ExecutionOwner | null> {
      return Promise.resolve(owners.get(`${taskHash}:${inHash}:${executionId}`) ?? null);
    },
    executionPlanWrite(_r: string, taskHash: string, inHash: string, planHash: string): Promise<void> {
      plans.set(execKey(taskHash, inHash), planHash);
      return Promise.resolve();
    },
    executionPlanRead(_r: string, taskHash: string, inHash: string): Promise<string | null> {
      return Promise.resolve(plans.get(execKey(taskHash, inHash)) ?? null);
    },
    executionPlanDelete(_r: string, taskHash: string, inHash: string): Promise<void> {
      plans.delete(execKey(taskHash, inHash));
      return Promise.resolve();
    },
  };

  const logStore = {
    append(_r: string, taskHash: string, inHash: string, executionId: string, stream: 'stdout' | 'stderr', data: string): Promise<void> {
      const k = `${taskHash}:${inHash}:${executionId}:${stream}`;
      logs.set(k, (logs.get(k) ?? '') + data);
      return Promise.resolve();
    },
    flush(): Promise<void> {
      return Promise.resolve();
    },
    read(_r: string, taskHash: string, inHash: string, executionId: string, stream: 'stdout' | 'stderr') {
      const data = logs.get(`${taskHash}:${inHash}:${executionId}:${stream}`) ?? '';
      return Promise.resolve({ data, offset: 0, size: data.length, totalSize: data.length, complete: true });
    },
    remove(_r: string, taskHash: string, inHash: string, executionId: string): Promise<void> {
      logs.delete(`${taskHash}:${inHash}:${executionId}:stdout`);
      logs.delete(`${taskHash}:${inHash}:${executionId}:stderr`);
      return Promise.resolve();
    },
  };

  const repoStore = {
    exists(r: string): Promise<boolean> {
      return Promise.resolve(r === repo);
    },
  };

  return {
    upgrades: [],
    objects: objectStore as unknown as StorageBackend['objects'],
    refs: refStore as unknown as StorageBackend['refs'],
    locks: {} as StorageBackend['locks'],
    logs: logStore as unknown as StorageBackend['logs'],
    repos: repoStore as unknown as StorageBackend['repos'],
    datasets: {} as StorageBackend['datasets'],
    calls: {} as StorageBackend['calls'],
    loads: {} as StorageBackend['loads'],
    runStates: () => {
      throw new Error('ScratchStorage: runStates unsupported');
    },
    validateRepository: async () => {},
  };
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
 * Verifies every structural BEAST2 v5 invariant of a stored keyed collection manifest:
 * - raw object is genuinely a `CollectionManifest` (never silently unwrapping a `$record` state!)
 * - `level === 0n` and `rule === SEGMENT_RULE_KEYED` (via East `IntegerType` equality)
 * - `manifestCutElsewhere(manifest) === null` (canonical writer header hash)
 * - `computeHash(headerBytes) === manifest.header`
 * - zero empty segments (`0n < count <= 4096n`)
 * - every segment blob hashes to `entry.hash`, has `readBeast2Extents().counts.length === 1`,
 *   matches `entry.count`, and starts with exact `headerBytes`
 * - row-0 key equals decoded `entry.fence` AND `entry.fence` equals canonical `encodeBeast2FenceFor(keyType)(row0Key)`
 * - keys are strictly ascending across every row and every segment seam
 * - `DatasetSegments.segmentForSync` resolves both row-0 and last-row keys to segment `i`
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
  const manifestBytes = await storage.objects.read(repo, manifestHash);
  if (readBeast2Manifest(manifestBytes) === null) {
    throw new Error(`${label}: object ${manifestHash} is not a raw CollectionManifest (refusing non-manifest / $record)`);
  }
  const manifest = decodeCollectionManifest(manifestBytes);
  if (!intEq(manifest.level, 0n)) {
    throw new Error(`${label}: manifest ${manifestHash} has level=${manifest.level}, expected 0n`);
  }
  if (manifest.rule !== SEGMENT_RULE_KEYED) {
    throw new Error(`${label}: manifest ${manifestHash} has rule='${manifest.rule}', expected '${SEGMENT_RULE_KEYED}'`);
  }
  const cutIssue = manifestCutElsewhere(manifest);
  if (cutIssue !== null) {
    throw new Error(`${label}: manifest ${manifestHash} failed manifestCutElsewhere: ${cutIssue}`);
  }
  const headerBytes = await storage.objects.read(repo, manifest.header);
  const actualHeaderHash = computeHash(headerBytes);
  if (actualHeaderHash !== manifest.header) {
    throw new Error(`${label}: manifest header hash mismatch: computed ${actualHeaderHash} != ${manifest.header}`);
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
  const encodeFence = encodeBeast2FenceFor(keyType);

  const isDict = typeValue.type === 'Dict';
  const collectedMap = isDict ? new SortedMap<unknown, unknown>(undefined, keyCmp) : null;
  const collectedSet = isDict ? null : new SortedSet<unknown>(undefined, keyCmp);

  const segments = await DatasetSegments.open(storage, repo, manifestHash);
  let hasPrev = false;
  let prevKey: unknown = undefined;
  let totalEntries = 0;

  for (let i = 0; i < manifest.entries.length; i++) {
    const entry = manifest.entries[i]!;
    if (!intLess(0n, entry.count)) {
      throw new Error(`${label}: manifest ${manifestHash} segment ${i} has non-positive count=${entry.count}`);
    }
    if (intLess(MAX_SEG_COUNT, entry.count)) {
      throw new Error(`${label}: manifest ${manifestHash} segment ${i} count=${entry.count} exceeds SEGMENT_MAX_COUNT (${MAX_SEG_COUNT})`);
    }
    const segBytes = await segments.segment(i);
    if (!intEq(BigInt(segBytes.byteLength), entry.bytes)) {
      throw new Error(`${label}: segment ${i} byte length ${segBytes.byteLength} != manifest entry.bytes ${entry.bytes}`);
    }
    const actualSegHash = computeHash(segBytes);
    if (actualSegHash !== entry.hash) {
      throw new Error(`${label}: segment ${i} content hash ${actualSegHash} != manifest entry.hash ${entry.hash}`);
    }
    const extents = readBeast2Extents(segBytes);
    if (extents.counts.length !== 1 || !intEq(BigInt(extents.counts[0]!), entry.count)) {
      throw new Error(`${label}: segment ${i} extents counts=[${extents.counts.join(',')}] != single segment of ${entry.count}`);
    }
    if (!bytesEqual(segBytes.subarray(0, extents.prefixEnd), headerBytes)) {
      throw new Error(`${label}: segment ${i} header prefix bytes do not match manifest header ${manifest.header}`);
    }

    const decoded = decodeSeg(segBytes);
    const fenceKey = decodeFence(entry.fence);
    let segCount = 0;
    let firstKey: unknown = undefined;
    let lastKey: unknown = undefined;

    if (isDict) {
      for (const [k, v] of decoded as SortedMap<unknown, unknown>) {
        if (segCount === 0) {
          firstKey = k;
          if (!keyEq(k, fenceKey)) {
            throw new Error(`${label}: segment ${i} row-0 key does not equal manifest fence`);
          }
          const canonicalFence = encodeFence(k);
          if (!bytesEqual(canonicalFence, entry.fence)) {
            throw new Error(`${label}: segment ${i} fence bytes are non-canonical`);
          }
        }
        if (hasPrev && keyCmp(prevKey, k) >= 0) {
          throw new Error(`${label}: keys not strictly ascending at segment ${i} row ${segCount}`);
        }
        prevKey = k;
        lastKey = k;
        hasPrev = true;
        collectedMap!.set(k, v);
        segCount++;
      }
    } else {
      for (const k of decoded as SortedSet<unknown>) {
        if (segCount === 0) {
          firstKey = k;
          if (!keyEq(k, fenceKey)) {
            throw new Error(`${label}: segment ${i} row-0 key does not equal manifest fence`);
          }
          const canonicalFence = encodeFence(k);
          if (!bytesEqual(canonicalFence, entry.fence)) {
            throw new Error(`${label}: segment ${i} fence bytes are non-canonical`);
          }
        }
        if (hasPrev && keyCmp(prevKey, k) >= 0) {
          throw new Error(`${label}: keys not strictly ascending at segment ${i} row ${segCount}`);
        }
        prevKey = k;
        lastKey = k;
        hasPrev = true;
        collectedSet!.add(k);
        segCount++;
      }
    }

    if (!intEq(BigInt(segCount), entry.count)) {
      throw new Error(`${label}: segment ${i} decoded ${segCount} entries != manifest count ${entry.count}`);
    }
    if (segments.segmentForSync(firstKey) !== i) {
      throw new Error(`${label}: segmentForSync(firstKey) returned ${segments.segmentForSync(firstKey)}, expected ${i}`);
    }
    if (segments.segmentForSync(lastKey) !== i) {
      throw new Error(`${label}: segmentForSync(lastKey) returned ${segments.segmentForSync(lastKey)}, expected ${i}`);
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
 * `SortedMap<K, V>` while remaining **100% read-only on `storage`**:
 * 1. Structural BEAST2 v5 manifest integrity on primary and every secondary index.
 * 2. Primary decoded entries equal `oracleRows` (via East `equalFor`).
 * 3. Primary manifest hash equals fresh `datasetWrite` rebuild **byte-for-byte**
 *    (computed in an isolated scratch store — zero writes to `storage`!).
 * 4. Every maintained index manifest hash equals a fresh forced (`force: true`)
 *    rebuild of its `buildIr` over `state.primary` **byte-for-byte** (computed
 *    in an isolated scratch store — zero execution records written to `storage`!).
 * 5. Runs any caller-supplied independent mathematical {@link IndexOracleCheck}.
 *
 * @param storage - Storage backend (read-only during verification)
 * @param _runner - Retained for signature compatibility (scratch rebuilds run via portable `InProcessUnitRunner`)
 * @param repo - Repository identifier
 * @param ws - Workspace name
 * @param recordName - Record name
 * @param oracleRows - Ground-truth canonical rows
 * @param keyType - Primary key East type
 * @param rowType - Primary row East type
 * @param checkIndex - Optional independent index-contents oracle callback
 * @returns Segment counts observed on primary and indexes
 * @throws {Error} On any structural, primary, or secondary index mismatch
 */
export async function verifyRecordInvariants<K, V>(
  storage: StorageBackend,
  _runner: TaskRunner,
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

  // Build isolated read-only scratch storage populated ONLY with primary + index input blobs
  const scratch = createPortableScratchStorage(repo);
  const scratchRunner = new InProcessUnitRunner({ repo, sessionId: 'oracle-scratch' });
  const copyObj = async (hash: string): Promise<void> => {
    if (await scratch.objects.exists(repo, hash)) return;
    await scratch.objects.write(repo, await storage.objects.read(repo, hash));
  };
  const copyManifestTree = async (manifestHash: string): Promise<void> => {
    const bytes = await storage.objects.read(repo, manifestHash);
    await scratch.objects.write(repo, bytes);
    const decoded = decodeCollectionManifest(bytes);
    await copyObj(decoded.header);
    for (const entry of decoded.entries) await copyObj(entry.hash);
  };

  const dictType = DictType(keyType, rowType);
  const dictTypeValue = toEastTypeValue(dictType);
  const keyCmp = compareFor(toEastTypeValue(keyType)) as (a: K, b: K) => number;

  // 3. Byte-for-byte primary manifest equality against fresh rebuild (in scratch!)
  if (state.kind === 'composite') {
    const oracleBySource = new Map<string, SortedMap<K, V>>();
    for (const srcName of state.sources.keys()) {
      oracleBySource.set(srcName, new SortedMap<K, V>(undefined, keyCmp));
    }
    for (const [k, v] of oracleRows) {
      if (!isVariant(k)) {
        throw new Error(`${recordName}.primary: composite oracle key is not a Variant`);
      }
      const bucket = oracleBySource.get(k.type);
      if (bucket === undefined) {
        throw new Error(`${recordName}.primary: composite oracle key source '${k.type}' is not in state.sources`);
      }
      bucket.set(k, v);
    }

    for (const [srcName, srcHash] of state.sources) {
      const verifiedSrc = await verifyCollectionManifest(storage, repo, srcHash, `${recordName}.sources[${srcName}]`);
      for (const k of (verifiedSrc.entries as SortedMap<K, V>).keys()) {
        if (!isVariant(k) || k.type !== srcName) {
          throw new Error(`${recordName}.sources[${srcName}]: contains foreign key tag '${isVariant(k) ? k.type : typeof k}'`);
        }
      }
      const rebuiltSrcHash = await datasetWrite(scratch, repo, oracleBySource.get(srcName)!, dictType);
      if (srcHash !== rebuiltSrcHash) {
        throw new Error(`${recordName}.sources[${srcName}]: maintained manifest ${srcHash} != fresh rebuild ${rebuiltSrcHash}`);
      }
      await copyManifestTree(srcHash);
    }

    const splicedHash = await splicePrimaryManifest(scratch, repo, state.sources, dictTypeValue);
    if (state.primary !== splicedHash) {
      throw new Error(`${recordName}.primary: spliced primary ${state.primary} != fresh splice ${splicedHash}`);
    }
  } else {
    const rebuiltPrimaryHash = await datasetWrite(scratch, repo, oracleRows, dictType);
    if (state.primary !== rebuiltPrimaryHash) {
      throw new Error(`${recordName}.primary: maintained manifest ${state.primary} != fresh rebuild ${rebuiltPrimaryHash}`);
    }
  }

  await copyManifestTree(state.primary);

  // 4. Verify index table matches package declarations + structural & byte-for-byte rebuild equivalence
  if (state.indexes.size !== resolved.indexes.size) {
    throw new Error(`${recordName}: stored index count ${state.indexes.size} != declared ${resolved.indexes.size}`);
  }
  const indexSegments = new Map<string, number>();

  for (const [idxName, idxHash] of resolved.indexes) {
    const idxObj = decodeRecordIndexObject(await storage.objects.read(repo, idxHash));
    await copyObj(idxObj.buildIr);
    if (idxObj.form.type === 'summary') await copyObj(idxObj.form.value.mergeIr);
    const buildTaskHash = await scratch.objects.write(repo, encodeTaskObject({
      kind: TASK_OBJECT_KIND,
      body: variant('east', { program: idxObj.buildIr, before: [] }),
      runner: idxObj.runner,
      inputs: [{ path: [], index: none, source: none, partition: some(variant('cut', { by: [] })) }],
      output: {
        path: [],
        kind: variant('dict', { merge: idxObj.form.type === 'summary' ? some(idxObj.form.value.mergeIr) : none }),
      },
      role: variant('data', null),
      environment: none,
    }));

    if (state.kind === 'composite') {
      const held = state.indexes.get(idxName);
      if (held === undefined) throw new Error(`${recordName}: missing stored index '${idxName}'`);
      if (held.index !== idxHash) throw new Error(`${recordName}: index '${idxName}' hash mismatch`);
      if (held.sources.size !== state.sources.size) {
        throw new Error(`${recordName}.${idxName}: source count ${held.sources.size} != record source count ${state.sources.size}`);
      }

      let totalSegs = 0;
      let combinedEntries: SortedMap<unknown, unknown> | null = null;
      for (const [srcName, srcPrimaryHash] of state.sources) {
        const srcIdxHash = held.sources.get(srcName);
        if (srcIdxHash === undefined) {
          throw new Error(`${recordName}.${idxName}: missing source index manifest for '${srcName}'`);
        }
        const verifiedSrcIdx = await verifyCollectionManifest(storage, repo, srcIdxHash, `${recordName}.${idxName}[${srcName}]`);
        totalSegs += verifiedSrcIdx.segmentCount;
        await copyManifestTree(srcIdxHash);

        const rebuilt = await scratchRunner.execute(scratch, buildTaskHash, [srcPrimaryHash], { force: true });
        if (rebuilt.state !== 'success' || rebuilt.outputHash === undefined) {
          throw new Error(`${recordName}.${idxName}[${srcName}]: forced reference rebuild failed: ${rebuilt.error ?? rebuilt.state}`);
        }
        if (srcIdxHash !== rebuilt.outputHash) {
          throw new Error(
            `${recordName}.${idxName}[${srcName}]: maintained index manifest ${srcIdxHash} != forced rebuild ${rebuilt.outputHash}`,
          );
        }

        if (idxObj.form.type === 'entries' && checkIndex !== undefined) {
          const srcEntries = verifiedSrcIdx.entries as SortedMap<unknown, unknown>;
          if (combinedEntries === null) {
            const idxManifest = decodeCollectionManifest(await storage.objects.read(repo, srcIdxHash));
            const idxKeyType = segmentKeyTypeOf(idxManifest.type as EastTypeValue);
            combinedEntries = new SortedMap<unknown, unknown>(undefined, idxKeyType === null ? undefined : compareFor(idxKeyType));
          }
          for (const [ek, ev] of srcEntries) {
            combinedEntries.set(ek, ev);
          }
        }
      }

      if (idxObj.form.type === 'summary') {
        if (held.merged.type !== 'some') {
          throw new Error(`${recordName}.${idxName}: summary index missing merged manifest`);
        }
        const verifiedMerged = await verifyCollectionManifest(storage, repo, held.merged.value, `${recordName}.${idxName}.merged`);
        indexSegments.set(idxName, verifiedMerged.segmentCount);

        const freshMerged = await mergeSummaryManifests(scratch, scratchRunner, repo, idxObj, held.sources);
        if ('handedBack' in freshMerged) {
          throw new Error(`${recordName}.${idxName}: fresh mergeSummaryManifests handed back: ${freshMerged.handedBack}`);
        }
        if ('cancelled' in freshMerged) {
          throw new Error(`${recordName}.${idxName}: fresh mergeSummaryManifests cancelled`);
        }
        if ('failure' in freshMerged) {
          throw new Error(
            `${recordName}.${idxName}: fresh mergeSummaryManifests failed: ${JSON.stringify(freshMerged.failure)}`,
          );
        }
        if (held.merged.value !== freshMerged.merged) {
          throw new Error(
            `${recordName}.${idxName}: maintained merged manifest ${held.merged.value} != fresh mergeSummaryManifests ${freshMerged.merged}`,
          );
        }
        const rebuiltWhole = await scratchRunner.execute(scratch, buildTaskHash, [state.primary], { force: true });
        if (rebuiltWhole.state !== 'success' || rebuiltWhole.outputHash === undefined) {
          throw new Error(`${recordName}.${idxName}: forced whole-primary rebuild failed: ${rebuiltWhole.error ?? rebuiltWhole.state}`);
        }
        if (held.merged.value !== rebuiltWhole.outputHash) {
          throw new Error(
            `${recordName}.${idxName}: merged manifest ${held.merged.value} != whole-primary buildIr ${rebuiltWhole.outputHash}`,
          );
        }
        if (checkIndex !== undefined) {
          checkIndex(idxName, verifiedMerged.entries as SortedMap<unknown, unknown>, oracleRows);
        }
      } else {
        if (held.merged.type !== 'none') {
          throw new Error(`${recordName}.${idxName}: entry index unexpectedly holds a merged manifest`);
        }
        indexSegments.set(idxName, totalSegs);
        if (checkIndex !== undefined && combinedEntries !== null) {
          checkIndex(idxName, combinedEntries, oracleRows);
        }
      }
    } else {
      const held = state.indexes.get(idxName);
      if (held === undefined) throw new Error(`${recordName}: missing stored index '${idxName}'`);
      if (held.index !== idxHash) throw new Error(`${recordName}: index '${idxName}' hash mismatch`);

      const heldManifest = held.sources.get(PLAIN_SOURCE);
      if (heldManifest === undefined) throw new Error(`${recordName}: index '${idxName}' names no manifest`);
      const verifiedIdx = await verifyCollectionManifest(storage, repo, heldManifest, `${recordName}.${idxName}`);
      indexSegments.set(idxName, verifiedIdx.segmentCount);

      const rebuilt = await scratchRunner.execute(scratch, buildTaskHash, [state.primary], { force: true });
      if (rebuilt.state !== 'success' || rebuilt.outputHash === undefined) {
        throw new Error(`${recordName}.${idxName}: forced reference rebuild failed: ${rebuilt.error ?? rebuilt.state}`);
      }
      if (heldManifest !== rebuilt.outputHash) {
        throw new Error(
          `${recordName}.${idxName}: maintained index manifest ${heldManifest} != forced rebuild ${rebuilt.outputHash} ` +
          `(primary segments=${verifiedPrimary.segmentCount}, index segments=${verifiedIdx.segmentCount})`,
        );
      }

      if (checkIndex !== undefined) {
        checkIndex(idxName, verifiedIdx.entries as SortedMap<unknown, unknown>, oracleRows);
      }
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
  /** Task runner executing mutations and reindexes. */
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
    /** Name of the declared `mutation.edit()` mutation on the record. */
    readonly name: string;
    /** Builds encoded BEAST2 arguments and the matching in-memory oracle update for `key`. */
    readonly makeArgs: (key: K, next: () => number, currentRows: SortedMap<K, V>) => {
      /** Encoded BEAST2 argument buffers passed to `recordMutate`. */
      readonly args: Uint8Array[];
      /** Applies the identical logical mutation to `oracle`. */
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
  /** Run full byte-for-byte primary & index rebuild verification every N operations (default `50`). */
  readonly verifyEvery?: number;
  /** Optional independent mathematical oracle check for decoded indexes. */
  readonly checkIndex?: IndexOracleCheck<K, V>;
  /** Optional predicate identifying keys that mutations may write (defaults to all keys; excludes external sources on composite records). */
  readonly isWritableKey?: (key: K) => boolean;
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
  /** Total fuzz operations executed. */
  readonly operationsExecuted: number;
  /** Count of committed `patch` and `edit` mutations. */
  readonly committedMutations: number;
  /** Count of stale-patch conflicts verified (with ref invariance asserted). */
  readonly conflictsVerified: number;
  /** Count of immediate and delayed (`$idem.log`) idempotency replays verified. */
  readonly idempotentHitsVerified: number;
  /** Count of the program's late requests answered with their commits, the record remembering their keys. */
  readonly lateRequestsAnswered: number;
  /** Count of the program's late requests refused, the record having forgotten their keys. */
  readonly lateRequestsRefused: number;
  /** Count of `$compact` operations executed (with history truncation & pre-compact rollback refusal asserted). */
  readonly compactions: number;
  /** Count of `recordReindex` operations executed (with byte-identical manifest invariance asserted). */
  readonly reindexes: number;
  /** Count of `$rollback` operations executed (preceded by full verification). */
  readonly rollbacks: number;
  /** Count of `repoGc` sweeps executed. */
  readonly gcSweeps: number;
  /** Total unreachable objects reclaimed by GC across the run. */
  readonly gcDeletedObjects: number;
  /** Maximum segment count observed on the primary collection manifest. */
  readonly maxPrimarySegments: number;
  /** Maximum segment count observed per secondary index manifest. */
  readonly maxIndexSegments: ReadonlyMap<string, number>;
  /** Final row count in the record after all operations. */
  readonly finalRowCount: number;
}

/**
 * Runs a deterministic randomized sequence of O(delta) multi-row patches
 * (including targeted segment-fence deletes on segments `0..N-1`), single-row
 * edits, stale conflicts (with ref-invariance verification), immediate &
 * delayed (`$idem.log`) idempotent retries, compactions (verifying history
 * truncation & pre-compact rollback refusal), reindexes (verifying
 * byte-identical index manifest invariance), rollbacks (always verified first),
 * and GC sweeps against a real deployed e3 record.
 *
 * Half of the patches are those of one program that names itself, each
 * following its last. After any operation it may send one of its requests
 * again as it was, however old: the record answers it with its commit while it
 * remembers its key, refuses it after, and changes nothing.
 *
 * @param config - Fuzz workload configuration
 * @returns Aggregated verification report
 * @throws {Error} On any divergence from the `SortedMap` oracle, manifest corruption, or contract violation
 */
export async function runRecordOracleFuzz<K, V>(
  config: RecordOracleFuzzConfig<K, V>,
): Promise<RecordOracleFuzzReport> {
  const { storage, runner, repo, workspace, recordName, keyType, rowType } = config;
  const keyCmp = compareFor(toEastTypeValue(keyType)) as (a: K, b: K) => number;
  const rowEq = equalFor(toEastTypeValue(rowType));
  const diffRow = diffFor(rowType);
  const dictType = DictType(keyType, rowType);
  const encodePatch = encodeBeast2For(PatchType(dictType));
  const rand = randomStream(config.seed);

  const oracle = new SortedMap<K, V>([...config.initialRows], keyCmp);
  const history0 = await recordHistory(storage, repo, workspace, recordName, { limit: 1 });
  if (history0.length === 0) throw new Error(`runRecordOracleFuzz: record '${recordName}' has no genesis commit`);

  // Commits reachable since the last compaction (candidates for `$rollback`)
  let rollbackChain: Array<{ commitHash: string; snapshot: SortedMap<K, V> }> = [
    { commitHash: history0[0]!.hash, snapshot: new SortedMap<K, V>([...oracle], keyCmp) },
  ];
  // Recent keyed mutations remembered for delayed (`$idem.log`) and post-compact replay verification
  type SentPatch = { idempotencyKey: string; options: RecordMutateOptions; patchBytes: Uint8Array; commitHash: string };
  let recentKeyed: SentPatch[] = [];
  // The keys that the record remembers, oldest first
  let rememberedKeys: string[] = [];
  const isRemembered = (sent: SentPatch): boolean => rememberedKeys.includes(sent.idempotencyKey);

  // The program that names itself: all that it sent, and the last that landed.
  // It draws from a stream of its own, so a seed's operations are what they
  // are without it
  const program = 'oracle-program';
  const programRand = randomStream(config.seed ^ 0x2143);
  let programSent: SentPatch[] = [];
  let programLast: { commit: string; key: string } | null = null;

  const verifyEvery = config.verifyEvery ?? 50;
  const isWritableKey = config.isWritableKey ?? (() => true);
  const writableKeys = (): K[] => [...oracle.keys()].filter(isWritableKey);
  const compactProb = config.compactProb ?? 0.02;
  const reindexProb = config.reindexProb ?? 0.03;
  const rollbackProb = config.rollbackProb ?? 0.03;
  const gcProb = config.gcProb ?? 0.02;
  const idemProb = config.idempotentRetryProb ?? 0.08;
  const conflictProb = config.staleConflictProb ?? 0.05;

  let committedMutations = 0;
  let conflictsVerified = 0;
  let idempotentHitsVerified = 0;
  let lateRequestsAnswered = 0;
  let lateRequestsRefused = 0;
  let compactions = 0;
  let reindexes = 0;
  let rollbacks = 0;
  let gcSweeps = 0;
  let gcDeletedObjects = 0;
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

  const mutate = (mutation: string, args: Uint8Array[], options: RecordMutateOptions): Promise<MutationOutcome> =>
    recordMutate(storage, runner, repo, workspace, recordName, mutation, args, options);

  for (let op = 1; op <= config.operations; op++) {
    const roll = rand();

    if (roll < compactProb) {
      const preCompactOldCommit = rollbackChain.length >= 2 ? rollbackChain[0]!.commitHash : null;
      const res = await recordCompact(storage, repo, workspace, recordName, { actor: 'oracle:compact' });
      if (res.kind !== 'committed') throw new Error(`op ${op}: compact failed: ${JSON.stringify(res)}`);
      compactions++;

      // Verify post-compact audit history is truncated to the single $compact head commit
      const postHist = await recordHistory(storage, repo, workspace, recordName, { limit: 10 });
      if (postHist.length !== 1 || postHist[0]!.hash !== res.commitHash || postHist[0]!.commit.mutation !== '$compact') {
        throw new Error(`op ${op}: post-$compact history invalid: ${JSON.stringify(postHist)}`);
      }
      // Verify rollback to a pre-compact commit is refused!
      if (preCompactOldCommit !== null) {
        const refused = await recordSystemCommit(storage, runner, repo, workspace, recordName, {
          name: '$rollback',
          target: { commit: preCompactOldCommit },
          actor: 'oracle:rollback-refused',
        });
        if (refused.kind !== 'invalid') {
          throw new Error(`op ${op}: expected rollback to pre-compact commit ${preCompactOldCommit} to be invalid, got ${refused.kind}`);
        }
      }
      rollbackChain = [{ commitHash: res.commitHash, snapshot: new SortedMap<K, V>([...oracle], keyCmp) }];
      // Compaction cuts pre-compact commits out of the chain, so every remembered
      // idempotency key now answers with `$compact`'s commitHash (records.ts:2603-2621).
      recentKeyed = recentKeyed.map((entry) => ({ ...entry, commitHash: res.commitHash }));
      programSent = programSent.map((entry) => ({ ...entry, commitHash: res.commitHash }));
      const saved = recentKeyed[recentKeyed.length - 1];
      if (saved !== undefined && isRemembered(saved)) {
        const replay = await mutate(config.patchMutation, [saved.patchBytes], saved.options);
        if (replay.kind !== 'committed' || replay.commitHash !== res.commitHash) {
          throw new Error(`op ${op}: post-$compact idempotency replay mismatch: expected=${res.commitHash}, got=${JSON.stringify(replay)}`);
        }
        idempotentHitsVerified++;
      }
    } else if (roll < compactProb + reindexProb) {
      // Snapshot index manifests BEFORE reindex: a healthy record's reindex MUST be a byte-identical no-op!
      const preRef = await storage.datasets.read(repo, workspace, resolved.refPath);
      if (preRef === null || preRef.type !== 'value') throw new Error(`op ${op}: missing ref before reindex`);
      const preState = await readRecordState(storage, repo, preRef.value.hash);

      const res = await recordReindex(storage, runner, repo, workspace, recordName, { actor: 'oracle:reindex' });
      if (res.kind !== 'committed') throw new Error(`op ${op}: reindex failed: ${JSON.stringify(res)}`);
      reindexes++;

      const postState = await readRecordState(storage, repo, res.stateHash);
      if (postState.primary !== preState.primary) {
        throw new Error(`op ${op}: recordReindex unexpectedly changed primary ${preState.primary} -> ${postState.primary}`);
      }
      if (preState.kind !== postState.kind) {
        throw new Error(`op ${op}: recordReindex unexpectedly changed state kind ${preState.kind} -> ${postState.kind}`);
      }
      for (const [idxName, preEntry] of preState.indexes) {
        const postEntry = postState.indexes.get(idxName);
        if (postEntry === undefined) {
          throw new Error(`op ${op}: incremental index '${idxName}' disappeared on recordReindex`);
        }
        for (const [srcName, preSrcHash] of preEntry.sources) {
          const postSrcHash = postEntry.sources.get(srcName);
          if (postSrcHash !== preSrcHash) {
            throw new Error(
              `op ${op}: incremental index '${idxName}'[${srcName}] diverged from fresh recordReindex! ` +
              `pre=${preSrcHash}, post=${postSrcHash ?? 'missing'}`,
            );
          }
        }
        const preMerged = preEntry.merged.type === 'some' ? preEntry.merged.value : null;
        const postMerged = postEntry.merged.type === 'some' ? postEntry.merged.value : null;
        if (preMerged !== postMerged) {
          throw new Error(
            `op ${op}: incremental summary index '${idxName}' merged diverged from fresh recordReindex! ` +
            `pre=${preMerged ?? 'none'}, post=${postMerged ?? 'none'}`,
          );
        }
      }
      rollbackChain.push({ commitHash: res.commitHash, snapshot: new SortedMap<K, V>([...oracle], keyCmp) });
    } else if (roll < compactProb + reindexProb + rollbackProb && rollbackChain.length >= 2) {
      // ALWAYS verify invariants BEFORE rolling back so no bug since last checkpoint can be erased!
      recordStats(await verifyRecordInvariants(storage, runner, repo, workspace, recordName, oracle, keyType, rowType, config.checkIndex));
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
    } else if (roll < compactProb + reindexProb + rollbackProb + conflictProb && writableKeys().length > 0) {
      // O(1) stale patch expecting a bogus row value -> MUST return conflict with ZERO ref/revision change!
      const keys = writableKeys();
      const victimKey = keys[Math.floor(rand() * keys.length)]!;
      const actualVal = oracle.get(victimKey)!;
      let bogusVal = config.mutateRow(actualVal, rand);
      if (rowEq(actualVal, bogusVal)) bogusVal = config.generateRow(rand);
      if (!rowEq(actualVal, bogusVal)) {
        const preVersioned = await storage.datasets.readVersioned(repo, workspace, resolved.refPath);
        const staleOps = new SortedMap<K, unknown>([[victimKey, variant('delete', bogusVal)]], keyCmp);
        const stalePatch = variant('patch', staleOps);
        const res = await mutate(
          config.patchMutation,
          [encodePatch(stalePatch as never)],
          { actor: 'oracle:stale', maxAttempts: 1 },
        );
        if (res.kind !== 'conflict') {
          throw new Error(`op ${op}: expected stale patch conflict, got ${res.kind}`);
        }
        const postVersioned = await storage.datasets.readVersioned(repo, workspace, resolved.refPath);
        if (
          preVersioned === null
          || postVersioned === null
          || preVersioned.revision !== postVersioned.revision
          || (preVersioned.ref.type === 'value' && postVersioned.ref.type === 'value' && preVersioned.ref.value.hash !== postVersioned.ref.value.hash)
        ) {
          throw new Error(`op ${op}: stale patch conflict mutated record ref!`);
        }
        conflictsVerified++;
      }
    } else if (config.editMutation !== undefined && writableKeys().length > 0 && rand() < 0.25) {
      const keys = writableKeys();
      const key = keys[Math.floor(rand() * keys.length)]!;
      const { args, applyOracle } = config.editMutation.makeArgs(key, rand, oracle);
      const res = await mutate(config.editMutation.name, args, { actor: 'oracle:edit' });
      if (res.kind !== 'committed') throw new Error(`op ${op}: edit mutation failed: ${JSON.stringify(res)}`);
      applyOracle(oracle);
      committedMutations++;
      rollbackChain.push({ commitHash: res.commitHash, snapshot: new SortedMap<K, V>([...oracle], keyCmp) });
    } else {
      // O(delta) multi-op patch: tracks ONLY the 1..9 touched keys without cloning/diffing the full map!
      const existingKeys = writableKeys();
      const batchSize = 1 + Math.floor(rand() * 8);
      // Maps each touched key to `{ kind: 'set', value: V } | { kind: 'delete' }`
      const changes = new SortedMap<K, { kind: 'set'; value: V } | { kind: 'delete' }>(undefined, keyCmp);

      const currentOf = (k: K): V | undefined => {
        const pending = changes.get(k);
        if (pending !== undefined) return pending.kind === 'set' ? pending.value : undefined;
        return oracle.get(k);
      };

      // Occasionally target an actual segment fence key (including segment 0!) to stress CDC re-cutting
      if (rand() < 0.2 && existingKeys.length > 10) {
        const ref = await storage.datasets.read(repo, workspace, resolved.refPath);
        if (ref !== null && ref.type === 'value') {
          const st = await readRecordState(storage, repo, ref.value.hash);
          const segs = await DatasetSegments.open(storage, repo, st.primary);
          if (segs.segmentCount >= 2) {
            const segIdx = Math.floor(rand() * segs.segmentCount);
            const fenceKey = await segs.fence(segIdx) as K;
            if (!oracle.has(fenceKey)) {
              throw new Error(`op ${op}: manifest segment ${segIdx} fence key is missing from oracle!`);
            }
            if (isWritableKey(fenceKey)) {
              if (rand() < 0.6) {
                changes.set(fenceKey, { kind: 'delete' });
              } else {
                changes.set(fenceKey, { kind: 'set', value: config.mutateRow(oracle.get(fenceKey)!, rand) });
              }
            }
          }
        }
      }

      for (let j = 0; j < batchSize; j++) {
        const kind = rand();
        if (kind < 0.4 || existingKeys.length === 0) {
          const k = config.generateKey(rand);
          changes.set(k, { kind: 'set', value: config.generateRow(rand) });
        } else if (kind < 0.75) {
          const k = existingKeys[Math.floor(rand() * existingKeys.length)]!;
          const cur = currentOf(k);
          if (cur !== undefined) {
            changes.set(k, { kind: 'set', value: config.mutateRow(cur, rand) });
          }
        } else {
          const k = existingKeys[Math.floor(rand() * existingKeys.length)]!;
          if (currentOf(k) !== undefined && (oracle.size > 5 || rand() < 0.1)) {
            changes.set(k, { kind: 'delete' });
          }
        }
      }

      // Build exact PatchType(DictType(K, V)) in O(changes.size) using East's diffFor(rowType)
      const patchOps = new SortedMap<K, unknown>(undefined, keyCmp);
      for (const [k, ch] of changes) {
        const beforeVal = oracle.get(k);
        if (ch.kind === 'delete') {
          if (beforeVal !== undefined) patchOps.set(k, variant('delete', beforeVal));
        } else if (beforeVal === undefined) {
          patchOps.set(k, variant('insert', ch.value));
        } else if (!rowEq(beforeVal, ch.value)) {
          patchOps.set(k, variant('update', diffRow(beforeVal as never, ch.value as never)));
        }
      }

      const patch = patchOps.size === 0 ? variant('unchanged', null) : variant('patch', patchOps);
      const patchBytes = encodePatch(patch as never);
      const useIdem = rand() < idemProb;
      const byProgram = programRand() < 0.5;
      const idempotencyKey = useIdem || byProgram ? `oracle-idem-${config.seed}-${op}` : undefined;
      const options: RecordMutateOptions = {
        actor: 'oracle:patch',
        ...(idempotencyKey !== undefined && { idempotencyKey }),
        ...(byProgram && { sender: { name: program, after: programLast?.commit ?? null } }),
      };

      const res = await mutate(config.patchMutation, [patchBytes], options);
      if (res.kind !== 'committed') throw new Error(`op ${op}: patch failed: ${JSON.stringify(res)}`);

      // Apply exact delta to oracle in O(changes.size)
      for (const [k, ch] of changes) {
        if (ch.kind === 'delete') oracle.delete(k);
        else oracle.set(k, ch.value);
      }
      committedMutations++;
      rollbackChain.push({ commitHash: res.commitHash, snapshot: new SortedMap<K, V>([...oracle], keyCmp) });

      const sent = idempotencyKey === undefined ? null : { idempotencyKey, options, patchBytes, commitHash: res.commitHash };
      if (sent !== null) rememberedKeys = [...rememberedKeys, sent.idempotencyKey].slice(-RECORD_KEYS_REMEMBERED);
      if (sent !== null && byProgram) {
        programSent.push(sent);
        programLast = { commit: sent.commitHash, key: sent.idempotencyKey };
      }

      if (sent !== null && useIdem) {
        // Immediate replay test (`$idem` slot)
        const replay = await mutate(config.patchMutation, [patchBytes], options);
        if (replay.kind !== 'committed' || replay.commitHash !== res.commitHash) {
          throw new Error(`op ${op}: immediate idempotent replay mismatch: first=${res.commitHash}, replay=${JSON.stringify(replay)}`);
        }
        idempotentHitsVerified++;
        recentKeyed.push(sent);
        if (recentKeyed.length > 6) recentKeyed = recentKeyed.slice(-6);
      } else if (recentKeyed.length >= 2 && rand() < 0.06) {
        // Delayed multi-commit replay test (`$idem.log` memory across intervening commits!)
        const older = recentKeyed.find(isRemembered);
        if (older !== undefined) {
          const delayed = await mutate(config.patchMutation, [older.patchBytes], older.options);
          if (delayed.kind !== 'committed' || delayed.commitHash !== older.commitHash) {
            throw new Error(`op ${op}: delayed $idem.log replay mismatch: expected=${older.commitHash}, got=${JSON.stringify(delayed)}`);
          }
          idempotentHitsVerified++;
        }
      }
    }

    // The program sends one of its requests again as it was, whatever came since
    if (programLast !== null && programRand() < 0.3) {
      const last = (await recordSenders(storage, repo, workspace, recordName)).get(program);
      if (last?.commit !== programLast.commit || last.key !== programLast.key) {
        throw new Error(`op ${op}: the program's last request is ${programLast.key} as ${programLast.commit}, and the record names ${JSON.stringify(last)}`);
      }
      const late = programSent[Math.floor(programRand() * programSent.length)]!;
      const before = await storage.datasets.readVersioned(repo, workspace, resolved.refPath);
      const answer = await mutate(config.patchMutation, [late.patchBytes], late.options).catch((err: unknown) => {
        if (err instanceof RecordSenderError) return err;
        throw err;
      });
      if (isRemembered(late)) {
        if (answer instanceof RecordSenderError || answer.kind !== 'committed' || answer.commitHash !== late.commitHash) {
          throw new Error(`op ${op}: a late request that the record remembers was not answered with its commit ${late.commitHash}: ${JSON.stringify(answer)}`);
        }
        lateRequestsAnswered++;
      } else {
        if (!(answer instanceof RecordSenderError)) {
          throw new Error(`op ${op}: a late request that does not follow the program's last was not refused: ${JSON.stringify(answer)}`);
        }
        lateRequestsRefused++;
      }
      const after = await storage.datasets.readVersioned(repo, workspace, resolved.refPath);
      if (before === null || before.revision !== after?.revision) throw new Error(`op ${op}: a late request changed the record's ref`);
    }

    if (rollbackChain.length > 16) {
      rollbackChain = rollbackChain.slice(-16);
    }

    if (rand() < gcProb) {
      const gcRes = await repoGc(storage, repo, { minAge: 0 });
      gcSweeps++;
      gcDeletedObjects += Number(gcRes.deletedObjects);
      await assertReferentialIntegrity(storage, repo);
    }

    if (op % verifyEvery === 0 || op === config.operations) {
      recordStats(await verifyRecordInvariants(storage, runner, repo, workspace, recordName, oracle, keyType, rowType, config.checkIndex));
      await assertReferentialIntegrity(storage, repo);
      // Verify audit history head commit matches live record state hash!
      const liveRef = await storage.datasets.read(repo, workspace, resolved.refPath);
      const histHead = await recordHistory(storage, repo, workspace, recordName, { limit: 1 });
      if (liveRef === null || liveRef.type !== 'value' || histHead.length === 0 || histHead[0]!.commit.state !== liveRef.value.hash) {
        throw new Error(`op ${op}: audit history head state does not match live record ref`);
      }
    }
  }

  return {
    operationsExecuted: config.operations,
    committedMutations,
    conflictsVerified,
    idempotentHitsVerified,
    lateRequestsAnswered,
    lateRequestsRefused,
    compactions,
    reindexes,
    rollbacks,
    gcSweeps,
    gcDeletedObjects,
    maxPrimarySegments,
    maxIndexSegments,
    finalRowCount: oracle.size,
  };
}
