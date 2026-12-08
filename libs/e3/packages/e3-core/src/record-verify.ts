/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * 3-tier streaming record verifier (`e3 verify`).
 *
 * Verifies both plain (`$record` / bare) and composite (`$composite_record`)
 * records in bounded memory — safe on multi-million-row production records:
 *
 * - **Tier 1 (`structural`, 0 segment downloads):** validates the live state
 *   envelope, every primary/source/index manifest (`level === 0n`, canonical
 *   cut rule, shared header, strictly ascending fences, source-tag fence
 *   purity), composite primary splice equality
 *   (`primary.entries === concat(sources[*].entries)` in canonical
 *   `compareFor(StringType)` order), index object hashes, summary `merged`
 *   presence, and a bounded commit-chain walk (`historyLimit`).
 * - **Tier 2 (`segments`, 1 segment in RAM at a time):** validates every
 *   segment object's exact byte length, SHA-256 digest, BEAST2 v5 header
 *   prefix, extent count, row-0 fence match, inter-segment fence disjointness,
 *   strict East ascending key order, composite primary & index source-tag
 *   purity on every row, and summary tile bounds (`count > 0`, `ms >= 0`,
 *   `<= INTEGER_MAX`).
 * - **Tier 3 (`equivalence`, bounded streaming RAM):** compiles each index's
 *   `buildIr` in-process and streams primary segments one at a time, comparing:
 *   - Entry indexes via an order-independent 256-bit modular-sum multiset hash
 *     (`Σ SHA-256(encode(entry)) mod 2^256`, detecting duplicates unlike XOR)
 *     against a streaming pass over each stored index manifest.
 *   - Summary indexes via an order-independent 256-bit additive-homomorphic
 *     digest plus exact total `count` / `ms` sums against each stored summary
 *     manifest, AND (for composite records) a streaming S-way k-way merge of
 *     per-source summary manifests compared entry-by-entry against `merged`.
 *
 * @packageDocumentation
 */

import {
  NullType,
  SEGMENT_MAX_COUNT,
  SortedMap,
  StringType,
  StructType,
  compareFor,
  decodeBeast2FenceFor,
  decodeBeast2For,
  decodeEastIR,
  encodeBeast2For,
  fromEastTypeValue,
  isTypeValueStructurallyEqual,
  isVariant,
  openBeast2PagesFor,
  readBeast2Extents,
  readBeast2LogicalBytes,
  readBeast2Type,
  segmentKeyTypeOf,
  segmentRuleFor,
  sha256Hex,
  toEastTypeValue,
  type EastTypeValue,
} from '@elaraai/east';
import { beast2SegmentRowsFor, compileFunctionIR } from '@elaraai/east/internal';
import {
  COMPOSITE_RECORD_STATE_KIND,
  CompositeRecordStateType,
  RECORD_STATE_KIND,
  RecordCommitType,
  RecordIndexObjectType,
  RecordStateType,
  decodeCollectionManifest,
  indexCollectionType,
  isCollectionManifestType,
  isCollectionRoot,
  isCompositeRecordStateType,
  isRecordStateType,
  type CollectionManifest,
  type CompositeRecordState,
  type RecordCommit,
  type RecordIndexObject,
  type RecordState,
  type RecordSummaryTotals,
} from '@elaraai/e3-types';
import { resolveRecord } from './records.js';
import type { StorageBackend } from './storage/interfaces.js';

/** Verification depth tier. */
export type VerifyTier = 'structural' | 'segments' | 'equivalence';

/** Options for {@link verifyRecord}. */
export interface VerifyRecordOptions {
  /** Verification depth (default: `'structural'`). */
  readonly tier?: VerifyTier;
  /** Maximum commits walked in the record's audit chain (default: `1000`). */
  readonly historyLimit?: number;
  /** Optional cancellation signal checked between commits, manifests, and segments. */
  readonly signal?: AbortSignal;
}

/** One integrity finding reported by {@link verifyRecord}. */
export interface VerifyIssue {
  /** Tier that detected the issue. */
  readonly tier: VerifyTier;
  /** Stable machine-readable issue code. */
  readonly code: string;
  /** Human-readable description naming the offending object, source, index, or segment. */
  readonly message: string;
}

/** Structured verification report returned by {@link verifyRecord}. */
export interface VerifyRecordReport {
  readonly ok: boolean;
  readonly record: string;
  readonly workspace: string;
  readonly kind: 'plain' | 'composite';
  readonly tier: VerifyTier;
  readonly stateHash: string;
  readonly commitHash: string | null;
  readonly commitsChecked: number;
  readonly historyTruncated: boolean;
  readonly sourcesChecked: number;
  readonly indexesChecked: number;
  readonly segmentsChecked: number;
  readonly rowsChecked: number;
  readonly issues: readonly VerifyIssue[];
}

/** Default commit-chain bound for Tier 1 verification. */
export const DEFAULT_VERIFY_HISTORY_LIMIT = 1000;

/** Maximum byte size of a single stored commit object (1 MiB, matching `readBoundedCommit`). */
const RECORD_COMMIT_MAX_BYTES = 1_048_576;

/** Maximum byte size of a single stored record state envelope (`$record` / `$composite_record`). */
const MAX_RECORD_STATE_BYTES = 1_048_576;

/** Maximum rows permitted in a single canonical segment. */
const MAX_SEGMENT_ROWS = BigInt(SEGMENT_MAX_COUNT);

/** Maximum signed 64-bit integer allowed in East `IntegerType`. */
const INTEGER_MAX = 9_223_372_036_854_775_807n;

/** Bitmask for modular arithmetic `mod 2^256`. */
const MOD_256_MASK = (1n << 256n) - 1n;

const HASH_RE = /^[0-9a-f]{64}$/;
const compareString = compareFor(StringType);
const STATE_DECODE_LIMITS = { maxTypeSectionBytes: 4096, maxEntries: 256, maxTotalEntries: 4096, backReferences: true } as const;
const COMMIT_DECODE_LIMITS = { maxTypeSectionBytes: 4096, maxEntries: 256, maxTotalEntries: 256, backReferences: false } as const;
const INDEX_OBJECT_DECODE_LIMITS = { maxTypeSectionBytes: 4096, maxEntries: 1024, maxTotalEntries: 4096, backReferences: true } as const;
const decodeRecordState = decodeBeast2For(RecordStateType, { limits: STATE_DECODE_LIMITS });
const decodeCompositeRecordState = decodeBeast2For(CompositeRecordStateType, { limits: STATE_DECODE_LIMITS });
const decodeRecordCommit = decodeBeast2For(RecordCommitType, { limits: COMMIT_DECODE_LIMITS });
const decodeRecordIndexObject = decodeBeast2For(RecordIndexObjectType, { limits: INDEX_OBJECT_DECODE_LIMITS });

function checkAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw signal.reason instanceof Error ? signal.reason : new Error(String(signal.reason ?? 'Verification aborted'));
  }
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function sortedKeys(map: ReadonlyMap<string, unknown>): string[] {
  return [...map.keys()].sort(compareString);
}

/** Source-tag expectation for fence & row checks. */
type SourceTagExpectation =
  | { readonly kind: 'primary'; readonly source: string }
  | { readonly kind: 'indexEntry'; readonly source: string };

/** Parsed index metadata retained from Tier 1 for Tiers 2 and 3. */
interface VerifiedIndexMeta {
  readonly name: string;
  readonly indexObj: RecordIndexObject;
  readonly collectionType: EastTypeValue;
  readonly entryKeyType: EastTypeValue;
  readonly plainManifest?: CollectionManifest;
  readonly sourceManifests?: Map<string, CollectionManifest>;
  readonly mergedManifest?: CollectionManifest;
}

/** Streaming 1-segment-at-a-time cursor over a sorted Dict manifest. */
class ManifestRowCursor {
  private segIdx = 0;
  private rowIdx = 0;
  private currentRows: { count: number; element(row: number): unknown } | null = null;
  private readonly openPages: ReturnType<typeof openBeast2PagesFor>;
  private readonly rowsOf: ReturnType<typeof beast2SegmentRowsFor>;

  constructor(
    private readonly storage: StorageBackend,
    private readonly repo: string,
    private readonly manifest: CollectionManifest,
    typeValue: EastTypeValue,
  ) {
    this.openPages = openBeast2PagesFor(typeValue, { frozen: true });
    this.rowsOf = beast2SegmentRowsFor(typeValue);
  }

  async next(signal: AbortSignal | undefined): Promise<[unknown, unknown] | null> {
    while (true) {
      if (this.currentRows !== null && this.rowIdx < this.currentRows.count) {
        return this.currentRows.element(this.rowIdx++) as [unknown, unknown];
      }
      this.currentRows = null;
      if (this.segIdx >= this.manifest.entries.length) return null;
      checkAborted(signal);
      const entry = this.manifest.entries[this.segIdx++]!;
      const bytes = await this.storage.objects.read(this.repo, entry.hash);
      this.currentRows = this.rowsOf(this.openPages(bytes), 0);
      this.rowIdx = 0;
    }
  }
}

/**
 * Verifies a workspace record's structural, segment, and/or index-equivalence
 * integrity in bounded memory.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param workspace - Workspace name
 * @param recordName - Record name declared in the workspace's package
 * @param options - Verification tier, commit walk bound, and abort signal
 * @returns Structured report detailing all checks performed and any issues found
 * @throws {Error} When the workspace or record does not exist, or when `signal` aborts
 */
export async function verifyRecord(
  storage: StorageBackend,
  repo: string,
  workspace: string,
  recordName: string,
  options: VerifyRecordOptions = {},
): Promise<VerifyRecordReport> {
  const tier: VerifyTier = options.tier ?? 'structural';
  const historyLimit = options.historyLimit ?? DEFAULT_VERIFY_HISTORY_LIMIT;
  if (!Number.isInteger(historyLimit) || historyLimit < 0) {
    throw new RangeError(`historyLimit must be a non-negative integer, got ${historyLimit}`);
  }
  const signal = options.signal;
  checkAborted(signal);

  const resolved = await resolveRecord(storage, repo, workspace, recordName);
  if (resolved === null) {
    throw new Error(`Record '${recordName}' not found in workspace '${workspace}'`);
  }

  const declaredComposite = resolved.sources.size > 0;
  const kind: 'plain' | 'composite' = declaredComposite ? 'composite' : 'plain';
  const issues: VerifyIssue[] = [];
  const push = (t: VerifyTier, code: string, message: string): void => {
    issues.push({ tier: t, code, message });
  };

  let commitsChecked = 0;
  let historyTruncated = false;
  let sourcesChecked = 0;
  let indexesChecked = 0;
  let segmentsChecked = 0;
  let rowsChecked = 0;

  const ref = await storage.datasets.read(repo, workspace, resolved.refPath);
  if (ref === null || ref.type !== 'value') {
    push('structural', 'record_unassigned', `Record '${recordName}' holds no committed value (ref is ${ref?.type ?? 'missing'})`);
    return {
      ok: false, record: recordName, workspace, kind, tier, stateHash: '', commitHash: null,
      commitsChecked, historyTruncated, sourcesChecked, indexesChecked, segmentsChecked, rowsChecked, issues,
    };
  }

  const stateHash = ref.value.hash;
  const commitHash = ref.value.versions.get(resolved.selfKeypath) ?? null;

  /** Reads an object and verifies its SHA-256 content hash. */
  const readCheckedObject = async (t: VerifyTier, hash: string, label: string): Promise<Uint8Array | null> => {
    checkAborted(signal);
    if (!HASH_RE.test(hash)) {
      push(t, 'invalid_hash', `${label}: '${hash}' is not a valid 64-hex SHA-256 hash`);
      return null;
    }
    let bytes: Uint8Array;
    try {
      bytes = await storage.objects.read(repo, hash);
    } catch (err) {
      push(t, 'missing_object', `${label}: failed to read object ${hash}: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
    const actual = sha256Hex(bytes);
    if (actual !== hash) {
      push(t, 'object_hash_mismatch', `${label}: object ${hash} hashes to ${actual}`);
      return null;
    }
    return bytes;
  };

  /** Tier 1 structural manifest verifier (0 segment downloads). */
  const loadManifestStructural = async (
    hash: string,
    typeValue: EastTypeValue,
    label: string,
    sourceTag?: SourceTagExpectation,
  ): Promise<CollectionManifest | null> => {
    const bytes = await readCheckedObject('structural', hash, label);
    if (bytes === null) return null;
    let objType: EastTypeValue;
    try {
      objType = readBeast2Type(bytes);
    } catch (err) {
      push('structural', 'manifest_corrupt', `${label}: unreadable BEAST2 header on ${hash}: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
    if (!isCollectionManifestType(objType)) {
      push('structural', 'not_collection_manifest', `${label}: object ${hash} is not a collection manifest`);
      return null;
    }
    let manifest: CollectionManifest;
    try {
      manifest = decodeCollectionManifest(bytes);
    } catch (err) {
      push('structural', 'manifest_decode_failed', `${label}: failed to decode manifest ${hash}: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
    if (manifest.level !== 0n) {
      push('structural', 'manifest_level', `${label}: manifest ${hash} has level ${manifest.level}, expected 0`);
    }
    if (!isTypeValueStructurallyEqual(manifest.type, typeValue)) {
      push('structural', 'manifest_type_mismatch', `${label}: manifest ${hash} type does not match declared collection type`);
    }
    const expectedRule = segmentRuleFor(typeValue);
    if (manifest.rule !== expectedRule) {
      push('structural', 'manifest_rule', `${label}: manifest ${hash} has rule '${manifest.rule}', expected '${expectedRule}'`);
    }
    if (!HASH_RE.test(manifest.header)) {
      push('structural', 'manifest_header_hash', `${label}: manifest ${hash} has invalid header hash '${manifest.header}'`);
    } else {
      try {
        await storage.objects.stat(repo, manifest.header);
      } catch (err) {
        push('structural', 'missing_manifest_header', `${label}: header object ${manifest.header} missing: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    const keyType = segmentKeyTypeOf(typeValue);
    const decodeFence = keyType !== null ? decodeBeast2FenceFor(keyType) : null;
    const cmp = keyType !== null ? compareFor(keyType as never) as (a: unknown, b: unknown) => number : null;
    let prevFence: unknown;
    let hasPrev = false;

    for (let i = 0; i < manifest.entries.length; i++) {
      const entry = manifest.entries[i]!;
      if (!HASH_RE.test(entry.hash)) {
        push('structural', 'manifest_entry_hash', `${label}: segment ${i} has invalid hash '${entry.hash}'`);
      }
      if (entry.count <= 0n) {
        push('structural', 'manifest_entry_count', `${label}: segment ${i} has non-positive count ${entry.count}`);
      } else if (entry.count > MAX_SEGMENT_ROWS) {
        push('structural', 'manifest_entry_count_exceeded', `${label}: segment ${i} count ${entry.count} exceeds SEGMENT_MAX_COUNT (${MAX_SEGMENT_ROWS})`);
      }
      if (entry.bytes <= 0n) {
        push('structural', 'manifest_entry_bytes', `${label}: segment ${i} has non-positive byte size ${entry.bytes}`);
      }
      if (decodeFence !== null && cmp !== null) {
        let fence: unknown;
        try {
          fence = decodeFence(entry.fence);
        } catch (err) {
          push('structural', 'manifest_fence_corrupt', `${label}: segment ${i} fence failed to decode: ${err instanceof Error ? err.message : String(err)}`);
          continue;
        }
        if (hasPrev && cmp(prevFence, fence) >= 0) {
          push('structural', 'manifest_fence_order', `${label}: segment ${i} fence is not strictly greater than segment ${i - 1} fence`);
        }
        prevFence = fence;
        hasPrev = true;
        if (sourceTag !== undefined) {
          const tagKey = sourceTag.kind === 'primary' ? fence : (fence as { k: unknown }).k;
          if (!isVariant(tagKey) || tagKey.type !== sourceTag.source) {
            push('structural', 'manifest_fence_source_tag',
              `${label}: segment ${i} fence carries source tag '${isVariant(tagKey) ? tagKey.type : String(typeof tagKey)}', expected '${sourceTag.source}'`);
          }
        }
      }
    }
    return manifest;
  };

  // =========================================================================
  // Tier 1: State envelope, manifests, primary splice, index objects, history
  // =========================================================================
  const stateBytes = await readCheckedObject('structural', stateHash, `record '${recordName}' state`);
  let plainState: RecordState | null = null;
  let compositeState: CompositeRecordState | null = null;
  let primaryHash: string | null = null;

  if (stateBytes !== null) {
    let stateType: EastTypeValue | null = null;
    try {
      stateType = readBeast2Type(stateBytes);
    } catch (err) {
      push('structural', 'state_corrupt', `record '${recordName}' state ${stateHash} has unreadable BEAST2 header: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (stateType !== null) {
      if (isCompositeRecordStateType(stateType)) {
        try {
          if (stateBytes.byteLength > MAX_RECORD_STATE_BYTES || readBeast2LogicalBytes(stateBytes, { maxTypeSectionBytes: 4096 }) > MAX_RECORD_STATE_BYTES) {
            push('structural', 'state_oversized', `composite record '${recordName}' state ${stateHash} exceeds ${MAX_RECORD_STATE_BYTES} bytes`);
          } else {
            const decoded = decodeCompositeRecordState(stateBytes);
            if (decoded.kind !== COMPOSITE_RECORD_STATE_KIND) {
              push('structural', 'state_kind', `record '${recordName}' state ${stateHash} has kind '${decoded.kind}', expected '${COMPOSITE_RECORD_STATE_KIND}'`);
            }
            compositeState = decoded;
            primaryHash = decoded.primary;
            if (!declaredComposite) {
              push('structural', 'unexpected_composite_state', `plain record '${recordName}' holds a '${COMPOSITE_RECORD_STATE_KIND}' state envelope`);
            }
          }
        } catch (err) {
          push('structural', 'state_decode_failed', `failed to decode composite state ${stateHash}: ${err instanceof Error ? err.message : String(err)}`);
        }
      } else if (isRecordStateType(stateType)) {
        try {
          if (stateBytes.byteLength > MAX_RECORD_STATE_BYTES || readBeast2LogicalBytes(stateBytes, { maxTypeSectionBytes: 4096 }) > MAX_RECORD_STATE_BYTES) {
            push('structural', 'state_oversized', `record '${recordName}' state ${stateHash} exceeds ${MAX_RECORD_STATE_BYTES} bytes`);
          } else {
            const decoded = decodeRecordState(stateBytes);
            if (decoded.kind !== RECORD_STATE_KIND) {
              push('structural', 'state_kind', `record '${recordName}' state ${stateHash} has kind '${decoded.kind}', expected '${RECORD_STATE_KIND}'`);
            }
            plainState = decoded;
            primaryHash = decoded.primary;
            if (declaredComposite) {
              push('structural', 'expected_composite_state', `composite record '${recordName}' holds a plain '${RECORD_STATE_KIND}' state envelope`);
            }
          }
        } catch (err) {
          push('structural', 'state_decode_failed', `failed to decode record state ${stateHash}: ${err instanceof Error ? err.message : String(err)}`);
        }
      } else {
        primaryHash = stateHash;
        if (declaredComposite) {
          push('structural', 'expected_composite_state', `composite record '${recordName}' holds a bare value instead of '${COMPOSITE_RECORD_STATE_KIND}'`);
        } else if (resolved.indexes.size > 0) {
          push('structural', 'missing_record_state_envelope', `indexed record '${recordName}' holds a bare value instead of '${RECORD_STATE_KIND}'`);
        }
      }
    }
  }

  let primaryManifest: CollectionManifest | null = null;
  const sourceManifests = new Map<string, CollectionManifest>();
  let spliceMismatch = false;

  if (primaryHash !== null) {
    if (isCollectionRoot(resolved.type)) {
      primaryManifest = await loadManifestStructural(primaryHash, resolved.type, `record '${recordName}' primary`);
    } else {
      await readCheckedObject('structural', primaryHash, `record '${recordName}' value`);
    }
  }

  // Composite sources & splice verification
  if (compositeState !== null) {
    const declaredSources = sortedKeys(resolved.sources);
    const heldSources = sortedKeys(compositeState.sources);
    for (const s of declaredSources) {
      if (!compositeState.sources.has(s)) {
        push('structural', 'missing_source_manifest', `composite record '${recordName}' state is missing declared source '${s}'`);
      }
    }
    for (const s of heldSources) {
      if (!resolved.sources.has(s)) {
        push('structural', 'undeclared_source_manifest', `composite record '${recordName}' state holds undeclared source '${s}'`);
      }
    }

    const expectedSpliced: CollectionManifest['entries'][number][] = [];
    for (const s of declaredSources) {
      const sHash = compositeState.sources.get(s);
      if (sHash === undefined) continue;
      sourcesChecked++;
      const sManifest = await loadManifestStructural(
        sHash,
        resolved.type,
        `record '${recordName}' source '${s}'`,
        { kind: 'primary', source: s },
      );
      if (sManifest === null) {
        spliceMismatch = true;
        continue;
      }
      sourceManifests.set(s, sManifest);
      if (primaryManifest !== null) {
        if (sManifest.header !== primaryManifest.header) {
          spliceMismatch = true;
          push('structural', 'source_header_mismatch', `source '${s}' manifest header ${sManifest.header} does not match primary header ${primaryManifest.header}`);
        }
        if (sManifest.rule !== primaryManifest.rule) {
          spliceMismatch = true;
          push('structural', 'source_rule_mismatch', `source '${s}' manifest rule '${sManifest.rule}' does not match primary rule '${primaryManifest.rule}'`);
        }
      }
      for (const entry of sManifest.entries) expectedSpliced.push(entry);
    }

    if (primaryManifest !== null && !spliceMismatch) {
      if (primaryManifest.entries.length !== expectedSpliced.length) {
        spliceMismatch = true;
        push('structural', 'primary_splice_mismatch',
          `primary manifest has ${primaryManifest.entries.length} segments, but sources concatenate to ${expectedSpliced.length}`);
      } else {
        for (let i = 0; i < expectedSpliced.length; i++) {
          const p = primaryManifest.entries[i]!;
          const e = expectedSpliced[i]!;
          if (p.hash !== e.hash || p.bytes !== e.bytes || p.count !== e.count || !bytesEqual(p.fence, e.fence)) {
            spliceMismatch = true;
            push('structural', 'primary_splice_mismatch',
              `primary segment ${i} (${p.hash}) does not match concatenated source segment (${e.hash})`);
            break;
          }
        }
      }
    }
  }

  // Index structural verification
  const verifiedIndexes: VerifiedIndexMeta[] = [];
  const stateIndexKeys = compositeState !== null
    ? new Set(compositeState.indexes.keys())
    : plainState !== null
      ? new Set(plainState.indexes.keys())
      : new Set<string>();

  for (const idxName of sortedKeys(resolved.indexes)) {
    if (!stateIndexKeys.has(idxName)) {
      push('structural', 'missing_index_state', `record '${recordName}' state is missing declared index '${idxName}'`);
    }
  }
  for (const idxName of [...stateIndexKeys].sort(compareString)) {
    if (!resolved.indexes.has(idxName)) {
      push('structural', 'undeclared_index_state', `record '${recordName}' state holds undeclared index '${idxName}'`);
    }
  }

  const primaryKeyType = resolved.type.type === 'Dict'
    ? (resolved.type.value as { key: EastTypeValue; value: EastTypeValue }).key
    : null;

  for (const idxName of sortedKeys(resolved.indexes)) {
    const declaredIdxHash = resolved.indexes.get(idxName)!;
    const idxBytes = await readCheckedObject('structural', declaredIdxHash, `index '${idxName}' declaration`);
    if (idxBytes === null) continue;
    let indexObj: RecordIndexObject;
    try {
      if (idxBytes.byteLength > MAX_RECORD_STATE_BYTES || readBeast2LogicalBytes(idxBytes, { maxTypeSectionBytes: 4096 }) > MAX_RECORD_STATE_BYTES) {
        push('structural', 'index_declaration_corrupt', `index '${idxName}' object ${declaredIdxHash} exceeds ${MAX_RECORD_STATE_BYTES} bytes`);
        continue;
      }
      indexObj = decodeRecordIndexObject(idxBytes);
    } catch (err) {
      push('structural', 'index_declaration_corrupt', `failed to decode index '${idxName}' object ${declaredIdxHash}: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }
    if (primaryKeyType === null) {
      push('structural', 'indexed_non_dict', `record '${recordName}' declares index '${idxName}' on non-Dict type ${resolved.type.type}`);
      continue;
    }
    indexesChecked++;
    const isSummary = indexObj.form.type === 'summary';
    const collectionType = indexCollectionType(
      isSummary ? NullType : fromEastTypeValue(primaryKeyType),
      fromEastTypeValue(indexObj.keyType),
      fromEastTypeValue(indexObj.valueType),
    );
    const collectionTypeValue = toEastTypeValue(collectionType);
    const entryKeyType = segmentKeyTypeOf(collectionTypeValue)!;

    if (compositeState !== null) {
      const idxState = compositeState.indexes.get(idxName);
      if (idxState === undefined) continue;
      if (idxState.index !== declaredIdxHash) {
        push('structural', 'index_declaration_mismatch',
          `index '${idxName}' state references declaration ${idxState.index}, expected ${declaredIdxHash}`);
      }
      const declaredSources = sortedKeys(resolved.sources);
      for (const s of declaredSources) {
        if (!idxState.sources.has(s)) {
          push('structural', 'missing_index_source_manifest', `index '${idxName}' state is missing declared source '${s}'`);
        }
      }
      for (const s of sortedKeys(idxState.sources)) {
        if (!resolved.sources.has(s)) {
          push('structural', 'undeclared_index_source_manifest', `index '${idxName}' state holds undeclared source '${s}'`);
        }
      }
      const idxSourceManifests = new Map<string, CollectionManifest>();
      for (const s of declaredSources) {
        const sIdxHash = idxState.sources.get(s);
        if (sIdxHash === undefined) continue;
        const m = await loadManifestStructural(
          sIdxHash,
          collectionTypeValue,
          `index '${idxName}' source '${s}'`,
          isSummary ? undefined : { kind: 'indexEntry', source: s },
        );
        if (m !== null) idxSourceManifests.set(s, m);
      }
      let mergedManifest: CollectionManifest | undefined;
      if (isSummary) {
        if (idxState.merged.type !== 'some') {
          push('structural', 'missing_summary_merged', `summary index '${idxName}' is missing materialized 'merged' manifest`);
        } else {
          const m = await loadManifestStructural(idxState.merged.value, collectionTypeValue, `index '${idxName}' merged`);
          if (m !== null) mergedManifest = m;
        }
      } else if (idxState.merged.type !== 'none') {
        push('structural', 'unexpected_entry_merged', `entry index '${idxName}' unexpectedly carries a 'merged' manifest`);
      }
      verifiedIndexes.push({
        name: idxName, indexObj, collectionType: collectionTypeValue, entryKeyType,
        sourceManifests: idxSourceManifests, mergedManifest,
      });
    } else if (plainState !== null) {
      const idxState = plainState.indexes.get(idxName);
      if (idxState === undefined) continue;
      if (idxState.index !== declaredIdxHash) {
        push('structural', 'index_declaration_mismatch',
          `index '${idxName}' state references declaration ${idxState.index}, expected ${declaredIdxHash}`);
      }
      const m = await loadManifestStructural(idxState.manifest, collectionTypeValue, `index '${idxName}'`);
      verifiedIndexes.push({
        name: idxName, indexObj, collectionType: collectionTypeValue, entryKeyType,
        ...(m !== null && { plainManifest: m }),
      });
    }
  }

  // Bounded commit-chain walk
  if (commitHash === null) {
    push('structural', 'missing_head_commit', `record '${recordName}' ref has no self-version commit hash under '${resolved.selfKeypath}'`);
  } else {
    const visited = new Set<string>();
    let at: string | null = commitHash;
    let stoppedOnError = false;
    while (at !== null && commitsChecked < historyLimit) {
      checkAborted(signal);
      if (visited.has(at)) {
        push('structural', 'commit_cycle', `commit chain cycle detected at ${at}`);
        stoppedOnError = true;
        break;
      }
      visited.add(at);
      if (!HASH_RE.test(at)) {
        push('structural', 'invalid_commit_hash', `commit hash '${at}' is not a valid 64-hex SHA-256 hash`);
        stoppedOnError = true;
        break;
      }
      try {
        const stat = await storage.objects.stat(repo, at);
        if (stat.size > RECORD_COMMIT_MAX_BYTES) {
          push('structural', 'commit_oversized', `commit ${at} is ${stat.size} bytes, exceeding ${RECORD_COMMIT_MAX_BYTES}`);
          stoppedOnError = true;
          break;
        }
      } catch (err) {
        push('structural', 'missing_commit', `commit ${at} missing from object store: ${err instanceof Error ? err.message : String(err)}`);
        stoppedOnError = true;
        break;
      }
      const commitBytes = await readCheckedObject('structural', at, `commit ${at}`);
      if (commitBytes === null) {
        stoppedOnError = true;
        break;
      }
      let commit: RecordCommit;
      try {
        if (commitBytes.byteLength > RECORD_COMMIT_MAX_BYTES || readBeast2LogicalBytes(commitBytes, { maxTypeSectionBytes: 4096 }) > RECORD_COMMIT_MAX_BYTES) {
          push('structural', 'commit_oversized', `commit ${at} inflates past ${RECORD_COMMIT_MAX_BYTES} bytes`);
          stoppedOnError = true;
          break;
        }
        commit = decodeRecordCommit(commitBytes);
      } catch (err) {
        push('structural', 'commit_corrupt', `failed to decode commit ${at}: ${err instanceof Error ? err.message : String(err)}`);
        stoppedOnError = true;
        break;
      }
      if (commitsChecked === 0 && commit.state !== stateHash) {
        push('structural', 'head_commit_state_mismatch', `head commit ${at} references state ${commit.state}, but ref holds ${stateHash}`);
      }
      try {
        await storage.objects.stat(repo, commit.state);
      } catch {
        push('structural', 'missing_commit_state', `commit ${at} references missing state object ${commit.state}`);
      }
      commitsChecked++;
      at = commit.parent.type === 'some' ? commit.parent.value : null;
    }
    if (at !== null && !stoppedOnError) historyTruncated = true;
  }

  if (tier === 'structural') {
    return {
      ok: issues.length === 0,
      record: recordName, workspace, kind, tier, stateHash, commitHash,
      commitsChecked, historyTruncated, sourcesChecked, indexesChecked, segmentsChecked, rowsChecked, issues,
    };
  }

  // =========================================================================
  // Tier 2: Segment-by-segment streaming verification (1 segment in RAM)
  // =========================================================================
  const verifyManifestSegments = async (
    manifest: CollectionManifest,
    typeValue: EastTypeValue,
    label: string,
    opts: {
      countPrimaryRows?: boolean;
      sourceTag?: SourceTagExpectation;
      summaryBounds?: boolean;
    } = {},
  ): Promise<void> => {
    const keyType = segmentKeyTypeOf(typeValue);
    const cmp = keyType !== null ? compareFor(keyType as never) as (a: unknown, b: unknown) => number : null;
    const decodeFence = keyType !== null ? decodeBeast2FenceFor(keyType) : null;
    const openPages = openBeast2PagesFor(typeValue, { frozen: true });
    const rowsOf = beast2SegmentRowsFor(typeValue);
    const isDict = typeValue.type === 'Dict';
    const headerBytes = await readCheckedObject('segments', manifest.header, `${label} header`);

    for (let i = 0; i < manifest.entries.length; i++) {
      checkAborted(signal);
      const entry = manifest.entries[i]!;
      let bytes: Uint8Array;
      try {
        bytes = await storage.objects.read(repo, entry.hash);
      } catch (err) {
        push('segments', 'missing_segment', `${label} segment ${i} (${entry.hash}): read failed: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
      segmentsChecked++;
      if (BigInt(bytes.byteLength) !== entry.bytes) {
        push('segments', 'segment_bytes_mismatch',
          `${label} segment ${i} (${entry.hash}): actual length ${bytes.byteLength} != manifest bytes ${entry.bytes}`);
      }
      const actualHash = sha256Hex(bytes);
      if (actualHash !== entry.hash) {
        push('segments', 'segment_hash_mismatch',
          `${label} segment ${i}: object ${entry.hash} hashes to ${actualHash}`);
        continue;
      }
      let extents: { readonly prefixEnd: number; readonly counts: readonly number[] };
      try {
        extents = readBeast2Extents(bytes);
      } catch (err) {
        push('segments', 'segment_extents_corrupt',
          `${label} segment ${i} (${entry.hash}): ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
      if (extents.counts.length !== 1) {
        push('segments', 'segment_extent_count',
          `${label} segment ${i} (${entry.hash}): expected 1 extent, got ${extents.counts.length}`);
        continue;
      }
      if (BigInt(extents.counts[0]!) !== entry.count) {
        push('segments', 'segment_row_count_mismatch',
          `${label} segment ${i} (${entry.hash}): extent count ${extents.counts[0]} != manifest count ${entry.count}`);
      }
      if (headerBytes !== null && (extents.prefixEnd !== headerBytes.byteLength || !bytesEqual(bytes.subarray(0, extents.prefixEnd), headerBytes))) {
        push('segments', 'segment_header_mismatch',
          `${label} segment ${i} (${entry.hash}): BEAST2 header prefix does not match manifest header`);
      }

      let rows: ReturnType<typeof rowsOf>;
      try {
        rows = rowsOf(openPages(bytes), 0);
      } catch (err) {
        push('segments', 'segment_decode_failed',
          `${label} segment ${i} (${entry.hash}): ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
      if (BigInt(rows.count) !== entry.count) {
        push('segments', 'segment_decoded_count_mismatch',
          `${label} segment ${i} (${entry.hash}): decoded count ${rows.count} != manifest count ${entry.count}`);
      }
      if (opts.countPrimaryRows) rowsChecked += rows.count;

      let prevKey: unknown;
      let lastKey: unknown;
      let decodedOk = true;
      for (let r = 0; r < rows.count; r++) {
        let el: unknown;
        try {
          el = rows.element(r);
        } catch (err) {
          push('segments', 'segment_row_corrupt',
            `${label} segment ${i} row ${r}: ${err instanceof Error ? err.message : String(err)}`);
          decodedOk = false;
          break;
        }
        const k = isDict ? (el as [unknown, unknown])[0] : el;
        const v = isDict ? (el as [unknown, unknown])[1] : undefined;

        if (cmp !== null) {
          if (r === 0 && decodeFence !== null) {
            try {
              const fence = decodeFence(entry.fence);
              if (cmp(k, fence) !== 0) {
                push('segments', 'segment_fence_mismatch',
                  `${label} segment ${i} (${entry.hash}): row 0 key does not match manifest fence`);
              }
            } catch {
              // Already reported in Tier 1
            }
          }
          if (r > 0 && cmp(prevKey, k) >= 0) {
            push('segments', 'segment_key_order',
              `${label} segment ${i} (${entry.hash}): key at row ${r} is not strictly greater than row ${r - 1}`);
            break;
          }
          prevKey = k;
          lastKey = k;
        }

        if (opts.sourceTag !== undefined) {
          const tagKey = opts.sourceTag.kind === 'primary' ? k : (k as { k: unknown }).k;
          if (!isVariant(tagKey) || tagKey.type !== opts.sourceTag.source) {
            push('segments',
              opts.sourceTag.kind === 'primary' ? 'primary_source_tag_mismatch' : 'index_source_tag_mismatch',
              `${label} segment ${i} row ${r}: carries source tag '${isVariant(tagKey) ? tagKey.type : String(typeof tagKey)}', expected '${opts.sourceTag.source}'`);
            break;
          }
        }

        if (opts.summaryBounds) {
          const totals = v as RecordSummaryTotals;
          if (totals.count <= 0n || totals.count > INTEGER_MAX || totals.ms < 0n || totals.ms > INTEGER_MAX) {
            push('segments', 'summary_bounds_invalid',
              `${label} segment ${i} row ${r}: summary totals out of bounds (count=${totals.count}, ms=${totals.ms})`);
            break;
          }
        }
      }

      if (decodedOk && cmp !== null && decodeFence !== null && rows.count > 0 && i + 1 < manifest.entries.length) {
        try {
          const nextFence = decodeFence(manifest.entries[i + 1]!.fence);
          if (cmp(lastKey, nextFence) >= 0) {
            push('segments', 'segment_fence_overlap',
              `${label} segment ${i} (${entry.hash}): last key is >= segment ${i + 1} fence`);
          }
        } catch {
          // Already reported in Tier 1
        }
      }
    }
  };

  if (compositeState !== null) {
    for (const s of sortedKeys(sourceManifests)) {
      await verifyManifestSegments(sourceManifests.get(s)!, resolved.type, `source '${s}'`, {
        countPrimaryRows: true,
        sourceTag: { kind: 'primary', source: s },
      });
    }
    // Only re-scan primary segments if Tier 1 detected a splice discrepancy
    if (spliceMismatch && primaryManifest !== null) {
      await verifyManifestSegments(primaryManifest, resolved.type, `record '${recordName}' primary`);
    }
  } else if (primaryManifest !== null) {
    await verifyManifestSegments(primaryManifest, resolved.type, `record '${recordName}' primary`, {
      countPrimaryRows: true,
    });
  }

  for (const idx of verifiedIndexes) {
    const isSummary = idx.indexObj.form.type === 'summary';
    if (idx.plainManifest !== undefined) {
      await verifyManifestSegments(idx.plainManifest, idx.collectionType, `index '${idx.name}'`, {
        summaryBounds: isSummary,
      });
    }
    if (idx.sourceManifests !== undefined) {
      for (const s of sortedKeys(idx.sourceManifests)) {
        await verifyManifestSegments(idx.sourceManifests.get(s)!, idx.collectionType, `index '${idx.name}' source '${s}'`, {
          sourceTag: isSummary ? undefined : { kind: 'indexEntry', source: s },
          summaryBounds: isSummary,
        });
      }
    }
    if (idx.mergedManifest !== undefined) {
      await verifyManifestSegments(idx.mergedManifest, idx.collectionType, `index '${idx.name}' merged`, {
        summaryBounds: true,
      });
    }
  }

  if (tier === 'segments') {
    return {
      ok: issues.length === 0,
      record: recordName, workspace, kind, tier, stateHash, commitHash,
      commitsChecked, historyTruncated, sourcesChecked, indexesChecked, segmentsChecked, rowsChecked, issues,
    };
  }

  // =========================================================================
  // Tier 3: Streaming index equivalence (1 primary segment or S+1 summary
  // segments in RAM at a time)
  // =========================================================================
  if (resolved.type.type === 'Dict' && primaryKeyType !== null && verifiedIndexes.length > 0) {
    const primaryKeyCmp = compareFor(primaryKeyType as never) as (a: unknown, b: unknown) => number;
    const openPrimaryPages = openBeast2PagesFor(resolved.type, { frozen: true });
    const primaryRowsOf = beast2SegmentRowsFor(resolved.type);

    /** Streams a primary manifest 1 segment at a time into a compiled `buildFn(segmentMap, emit)`. */
    const streamPrimaryThroughBuild = async (
      manifest: CollectionManifest,
      buildFn: (piece: SortedMap<unknown, unknown>, emit: (ek: unknown, val: unknown) => null) => null,
      emit: (ek: unknown, val: unknown) => null,
      label: string,
    ): Promise<boolean> => {
      for (let i = 0; i < manifest.entries.length; i++) {
        checkAborted(signal);
        const entry = manifest.entries[i]!;
        let bytes: Uint8Array;
        try {
          bytes = await storage.objects.read(repo, entry.hash);
        } catch (err) {
          push('equivalence', 'missing_primary_segment', `${label}: failed to read primary segment ${i}: ${err instanceof Error ? err.message : String(err)}`);
          return false;
        }
        let segMap: SortedMap<unknown, unknown>;
        try {
          const rows = primaryRowsOf(openPrimaryPages(bytes), 0);
          const pairs: [unknown, unknown][] = new Array(rows.count);
          for (let r = 0; r < rows.count; r++) {
            pairs[r] = rows.element(r) as [unknown, unknown];
          }
          segMap = new SortedMap<unknown, unknown>(pairs, primaryKeyCmp);
        } catch (err) {
          push('equivalence', 'primary_segment_corrupt', `${label}: failed to decode primary segment ${i}: ${err instanceof Error ? err.message : String(err)}`);
          return false;
        }
        try {
          buildFn(segMap, emit);
        } catch (err) {
          push('equivalence', 'build_program_failed', `${label}: buildIr threw on primary segment ${i}: ${err instanceof Error ? err.message : String(err)}`);
          return false;
        }
      }
      return true;
    };

    for (const idx of verifiedIndexes) {
      checkAborted(signal);
      const irBytes = await readCheckedObject('equivalence', idx.indexObj.buildIr, `index '${idx.name}' buildIr`);
      if (irBytes === null) continue;
      let buildFn: (piece: SortedMap<unknown, unknown>, emit: (ek: unknown, val: unknown) => null) => null;
      try {
        const ir = decodeEastIR(irBytes).ir;
        buildFn = compileFunctionIR<[SortedMap<unknown, unknown>, (ek: unknown, val: unknown) => null], null>(ir, []);
      } catch (err) {
        push('equivalence', 'build_ir_compile_failed',
          `index '${idx.name}': failed to compile buildIr ${idx.indexObj.buildIr}: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }

      if (idx.indexObj.form.type !== 'summary') {
        // Entry index: order-independent 256-bit modular-sum multiset hash.
        const encodePair = encodeBeast2For(
          StructType({ key: fromEastTypeValue(idx.entryKeyType), value: fromEastTypeValue(idx.indexObj.valueType) }),
        ) as (val: { key: unknown; value: unknown }) => Uint8Array;

        const verifyEntryManifest = async (pManifest: CollectionManifest, iManifest: CollectionManifest, label: string): Promise<void> => {
          let expectedSum = 0n;
          let expectedCount = 0n;
          const ok = await streamPrimaryThroughBuild(pManifest, buildFn, (ek, val) => {
            const h = BigInt(`0x${sha256Hex(encodePair({ key: ek, value: val }))}`);
            expectedSum = (expectedSum + h) & MOD_256_MASK;
            expectedCount += 1n;
            return null;
          }, label);
          if (!ok) return;

          let actualSum = 0n;
          let actualCount = 0n;
          const cursor = new ManifestRowCursor(storage, repo, iManifest, idx.collectionType);
          try {
            for (;;) {
              const pair = await cursor.next(signal);
              if (pair === null) break;
              const h = BigInt(`0x${sha256Hex(encodePair({ key: pair[0], value: pair[1] }))}`);
              actualSum = (actualSum + h) & MOD_256_MASK;
              actualCount += 1n;
            }
          } catch (err) {
            if (signal?.aborted) throw err;
            push('equivalence', 'index_stream_failed', `${label}: failed streaming index entries: ${err instanceof Error ? err.message : String(err)}`);
            return;
          }
          if (expectedCount !== actualCount || expectedSum !== actualSum) {
            push('equivalence', 'index_equivalence_mismatch',
              `${label}: stored index diverges from primary (expected ${expectedCount} entries / 0x${expectedSum.toString(16).padStart(64, '0')}, `
              + `stored ${actualCount} entries / 0x${actualSum.toString(16).padStart(64, '0')})`);
          }
        };

        if (compositeState !== null && idx.sourceManifests !== undefined) {
          for (const s of sortedKeys(sourceManifests)) {
            const sPrimary = sourceManifests.get(s);
            const sIndex = idx.sourceManifests.get(s);
            if (sPrimary !== undefined && sIndex !== undefined) {
              await verifyEntryManifest(sPrimary, sIndex, `index '${idx.name}' source '${s}'`);
            }
          }
        } else if (primaryManifest !== null && idx.plainManifest !== undefined) {
          await verifyEntryManifest(primaryManifest, idx.plainManifest, `index '${idx.name}'`);
        }
      } else {
        // Summary index:
        // (1) O(1)-RAM 256-bit additive-homomorphic digest + exact total count/ms per primary/source manifest.
        const encodeKey = encodeBeast2For(fromEastTypeValue(idx.entryKeyType)) as (val: unknown) => Uint8Array;
        const summaryWeights = (ek: unknown): [bigint, bigint] => {
          const kb = encodeKey(ek);
          const cBuf = new Uint8Array(kb.byteLength + 1);
          cBuf[0] = 1;
          cBuf.set(kb, 1);
          const mBuf = new Uint8Array(kb.byteLength + 1);
          mBuf[0] = 2;
          mBuf.set(kb, 1);
          return [BigInt(`0x${sha256Hex(cBuf)}`), BigInt(`0x${sha256Hex(mBuf)}`)];
        };

        const verifySummaryManifest = async (pManifest: CollectionManifest, sManifest: CollectionManifest, label: string): Promise<void> => {
          let expectedDigest = 0n;
          let expectedCount = 0n;
          let expectedMs = 0n;
          const ok = await streamPrimaryThroughBuild(pManifest, buildFn, (ek, rawTotals) => {
            const totals = rawTotals as RecordSummaryTotals;
            const [hc, hm] = summaryWeights(ek);
            expectedDigest = (expectedDigest + totals.count * hc + totals.ms * hm) & MOD_256_MASK;
            expectedCount += totals.count;
            expectedMs += totals.ms;
            return null;
          }, label);
          if (!ok) return;

          let actualDigest = 0n;
          let actualCount = 0n;
          let actualMs = 0n;
          const cursor = new ManifestRowCursor(storage, repo, sManifest, idx.collectionType);
          try {
            for (;;) {
              const pair = await cursor.next(signal);
              if (pair === null) break;
              const totals = pair[1] as RecordSummaryTotals;
              const [hc, hm] = summaryWeights(pair[0]);
              actualDigest = (actualDigest + totals.count * hc + totals.ms * hm) & MOD_256_MASK;
              actualCount += totals.count;
              actualMs += totals.ms;
            }
          } catch (err) {
            if (signal?.aborted) throw err;
            push('equivalence', 'summary_stream_failed', `${label}: failed streaming summary entries: ${err instanceof Error ? err.message : String(err)}`);
            return;
          }
          if (expectedCount !== actualCount || expectedMs !== actualMs || expectedDigest !== actualDigest) {
            push('equivalence', 'summary_equivalence_mismatch',
              `${label}: stored summary diverges from primary (expected count=${expectedCount} ms=${expectedMs}, stored count=${actualCount} ms=${actualMs})`);
          }
        };

        if (compositeState !== null && idx.sourceManifests !== undefined) {
          for (const s of sortedKeys(sourceManifests)) {
            const sPrimary = sourceManifests.get(s);
            const sIndex = idx.sourceManifests.get(s);
            if (sPrimary !== undefined && sIndex !== undefined) {
              await verifySummaryManifest(sPrimary, sIndex, `summary '${idx.name}' source '${s}'`);
            }
          }

          // (2) Streaming S-way k-way merge of per-source summaries vs materialized `merged`.
          if (idx.mergedManifest !== undefined) {
            const keyCmp = compareFor(idx.entryKeyType as never) as (a: unknown, b: unknown) => number;
            const srcCursors = sortedKeys(idx.sourceManifests).map((s) =>
              new ManifestRowCursor(storage, repo, idx.sourceManifests!.get(s)!, idx.collectionType),
            );
            const mergedCursor = new ManifestRowCursor(storage, repo, idx.mergedManifest, idx.collectionType);
            try {
              const heads: ([unknown, unknown] | null)[] = await Promise.all(srcCursors.map((c) => c.next(signal)));
              let mismatch = false;
              for (;;) {
                checkAborted(signal);
                // Pick minimum key across all non-exhausted source summary cursors.
                let minKey: unknown;
                let hasMin = false;
                for (let i = 0; i < heads.length; i++) {
                  const h = heads[i];
                  if (h === null || h === undefined) continue;
                  if (!hasMin || keyCmp(h[0], minKey) < 0) {
                    minKey = h[0];
                    hasMin = true;
                  }
                }
                const mergedNext = await mergedCursor.next(signal);
                if (!hasMin) {
                  if (mergedNext !== null) {
                    push('equivalence', 'summary_merged_extra',
                      `summary '${idx.name}': merged manifest contains extra trailing tile not present in any source`);
                  }
                  break;
                }
                let sumCount = 0n;
                let sumMs = 0n;
                for (let i = 0; i < heads.length; i++) {
                  const h = heads[i];
                  if (h === null || h === undefined) continue;
                  if (keyCmp(h[0], minKey) === 0) {
                    const totals = h[1] as RecordSummaryTotals;
                    sumCount += totals.count;
                    sumMs += totals.ms;
                    heads[i] = await srcCursors[i]!.next(signal);
                  }
                }
                if (sumCount > INTEGER_MAX || sumMs > INTEGER_MAX) {
                  push('equivalence', 'summary_merged_overflow',
                    `summary '${idx.name}': summed source totals overflow INTEGER_MAX (count=${sumCount}, ms=${sumMs})`);
                  mismatch = true;
                  break;
                }
                if (mergedNext === null) {
                  push('equivalence', 'summary_merged_missing',
                    `summary '${idx.name}': merged manifest ended early before expected tile`);
                  mismatch = true;
                  break;
                }
                const mTotals = mergedNext[1] as RecordSummaryTotals;
                if (keyCmp(mergedNext[0], minKey) !== 0 || mTotals.count !== sumCount || mTotals.ms !== sumMs) {
                  push('equivalence', 'summary_merged_mismatch',
                    `summary '${idx.name}': merged tile diverges from S-way sum of sources (expected count=${sumCount} ms=${sumMs}, stored count=${mTotals.count} ms=${mTotals.ms})`);
                  mismatch = true;
                  break;
                }
              }
              void mismatch;
            } catch (err) {
              if (signal?.aborted) throw err;
              push('equivalence', 'summary_merged_stream_failed',
                `summary '${idx.name}': failed streaming merged verification: ${err instanceof Error ? err.message : String(err)}`);
            }
          }
        } else if (primaryManifest !== null && idx.plainManifest !== undefined) {
          await verifySummaryManifest(primaryManifest, idx.plainManifest, `summary '${idx.name}'`);
        }
      }
    }
  }

  return {
    ok: issues.length === 0,
    record: recordName, workspace, kind, tier, stateHash, commitHash,
    commitsChecked, historyTruncated, sourcesChecked, indexesChecked, segmentsChecked, rowsChecked, issues,
  };
}
