/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Virtual composite entry index over `S` per-source BEAST2 v5 manifests
 * (`Dict<{ ik, k }, P>`).
 *
 * Because every composite primary key carries its source tag (`k = variant(s, id)`),
 * entry keys `(ik, k)` are strictly disjoint across sources. This module merges
 * `M_1, ..., M_S` on read without materializing a combined index manifest:
 *
 * - Single-source fast path: when `<= 1` source manifest is non-empty,
 *   {@link openIndexForRead} returns that single `DatasetSegments` directly.
 * - Shared concurrency & deadline discipline: every storage read across all `S`
 *   sources goes through {@link decodedSegmentsAcross} under the single
 *   {@link SEGMENT_READ_CONCURRENCY} limit, checks `deadline` every 256 loop
 *   iterations, and propagates {@link SegmentCorruptError} and
 *   {@link DeadlinePassedError}.
 * - Batched key search ({@link VirtualCompositeIndex.locateAll}): bisects every
 *   source's fences, reads all touched segments across all sources in one
 *   batched call, and combines global rows and minimum keys via East's
 *   `compareFor`.
 * - Synchronized batched multi-rank selection + k-way min-heap merge
 *   ({@link VirtualCompositeIndex.elementsOf},
 *   {@link VirtualCompositeIndex.keysOf}): narrows all target ranks via
 *   zero-I/O fence rank intervals (Phase 1), resolves remaining ranks in
 *   lockstep batched midpoint rounds (Phase 2), and streams spans in ascending
 *   `(ik, k)` order through a binary min-heap (Phase 3), advancing across small
 *   inter-run gaps (`< 64` rows) without re-selecting and enforcing actual
 *   accumulated entry byte budgets when requested.
 *
 * @packageDocumentation
 */

import { segmentKeyTypeOf, type EastTypeValue } from '@elaraai/east';
import {
  eachAtMost, type DatasetSegments, type ResolvedRecordIndex, type StorageBackend,
} from '@elaraai/e3-core/portable';
import type { KeyBound, Located } from './key-search.js';
import {
  comparators, DeadlinePassedError, decodedSegmentsAcross, firstWhere, pastDeadline, readFence,
  SEGMENT_READ_CONCURRENCY, SegmentCorruptError, weighers, type DecodedSegment, type SegmentRef,
} from './segments.js';

/** A span of global rows, `[from, to)`. */
export interface VirtualRowSpan {
  readonly from: number;
  readonly to: number;
}

/** An opened index collection: either one physical manifest or a virtual merge across composite sources. */
export type IndexReader = DatasetSegments | VirtualCompositeIndex;

/** Options for reading elements or keys from a {@link VirtualCompositeIndex}. */
export interface VirtualReadOptions {
  /** When no read may start, on `Date.now()`'s clock, if any. */
  readonly deadline?: number;
  /** Whether to return entries reached before an unread segment past `deadline` (at least one). */
  readonly partialOnDeadline?: boolean;
  /** Cap on actual accumulated decoded entry bytes (always emits at least one entry). */
  readonly byteBudget?: number;
}

/** Inter-run gap below which Phase 3 advances the active min-heap directly instead of re-selecting. */
const SMALL_GAP_THRESHOLD = 64;

/** Per-source fence rank bounds for a candidate key `target`. */
interface FenceBounds {
  readonly loLess: number;
  readonly hiLess: number;
  readonly loLe: number;
  readonly hiLe: number;
  /** Owning segment index when `loLess < hiLess`, or `-1` when exact from fences alone. */
  readonly seg: number;
}

/** In-flight selection state for one target global rank. */
interface RankState {
  readonly orderIdx: number;
  readonly rank: number;
  readonly lo: number[];
  readonly hi: number[];
  resolved: boolean;
}

/** Binary search for the segment holding row `row` in `cumulative`. */
function segOfRow(cumulative: readonly number[], row: number): number {
  let lo = 0;
  let hi = cumulative.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cumulative[mid]! <= row) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function hasLoaded(loaded: Map<DatasetSegments, Map<number, DecodedSegment>>, segments: DatasetSegments, index: number): boolean {
  return loaded.get(segments)?.has(index) === true;
}

function getLoaded(loaded: Map<DatasetSegments, Map<number, DecodedSegment>>, segments: DatasetSegments, index: number): DecodedSegment | undefined {
  return loaded.get(segments)?.get(index);
}

/** Fetches `refs` not already in `loaded` via the single concurrency-capped pool and merges them into `loaded`. */
async function fetchInto(
  storage: StorageBackend,
  repo: string,
  refs: readonly SegmentRef[],
  loaded: Map<DatasetSegments, Map<number, DecodedSegment>>,
  deadline: number | undefined,
): Promise<void> {
  const missing: SegmentRef[] = [];
  for (const ref of refs) {
    if (!hasLoaded(loaded, ref.segments, ref.index)) missing.push(ref);
  }
  if (missing.length === 0) return;
  const fetched = await decodedSegmentsAcross(storage, repo, missing, deadline);
  for (const [segments, byIndex] of fetched) {
    let dest = loaded.get(segments);
    if (dest === undefined) {
      dest = new Map();
      loaded.set(segments, dest);
    }
    for (const [idx, seg] of byIndex) dest.set(idx, seg);
  }
}

/**
 * Opens a resolved record index for reading: a single `DatasetSegments` for
 * plain indexes, composite summary indexes, and composite entry indexes with
 * at most one non-empty source; or a {@link VirtualCompositeIndex} when two or
 * more composite sources hold entries.
 *
 * @param resolved - Resolved index descriptor from `resolveRecordIndex`
 * @param openManifest - Manifest opener (typically `cachedSegments` bound to backend and repo)
 * @returns Opened single or virtual index reader
 */
export async function openIndexForRead(
  resolved: ResolvedRecordIndex,
  openManifest: (hash: string) => Promise<DatasetSegments>,
): Promise<IndexReader> {
  if (resolved.kind === 'single') {
    return openManifest(resolved.manifest);
  }
  const hashes = [...resolved.sources.values()];
  const opened: DatasetSegments[] = new Array(hashes.length);
  await eachAtMost(
    hashes.map((hash, idx) => ({ hash, idx })),
    SEGMENT_READ_CONCURRENCY,
    async ({ hash, idx }) => {
      opened[idx] = await openManifest(hash);
    },
  );
  const nonEmpty = opened.filter((seg) => seg.elementCount > 0);
  if (nonEmpty.length === 1) return nonEmpty[0]!;
  if (nonEmpty.length === 0) {
    if (opened.length > 0) return opened[0]!;
    throw new SegmentCorruptError('composite index declares no source manifests');
  }
  return new VirtualCompositeIndex(nonEmpty, resolved.collectionType);
}

/**
 * Virtual index merging `S >= 2` non-empty per-source BEAST2 v5 entry index
 * manifests in exact canonical East `(ik, k)` order.
 */
export class VirtualCompositeIndex {
  readonly sources: readonly DatasetSegments[];
  readonly typeValue: EastTypeValue;
  readonly keyType: EastTypeValue;
  readonly elementCount: number;
  readonly bytes: number;
  readonly segmentCount: number;
  private readonly cmp: (a: unknown, b: unknown) => number;
  private readonly weighKey: (value: unknown) => number;
  private readonly weighValue: ((value: unknown) => number) | null;

  constructor(sources: readonly DatasetSegments[], typeValue: EastTypeValue) {
    const keyType = segmentKeyTypeOf(typeValue);
    if (keyType === null) {
      throw new SegmentCorruptError(`VirtualCompositeIndex requires a Set or Dict collection type, got ${typeValue.type}`);
    }
    this.sources = sources;
    this.typeValue = typeValue;
    this.keyType = keyType;
    this.cmp = comparators(keyType);
    this.weighKey = weighers(keyType);
    this.weighValue = typeValue.type === 'Dict'
      ? weighers((typeValue.value as { key: EastTypeValue; value: EastTypeValue }).value)
      : null;
    let elementCount = 0;
    let bytes = 0;
    let segmentCount = 0;
    for (const s of sources) {
      elementCount += s.elementCount;
      bytes += s.bytes;
      segmentCount += s.segmentCount;
    }
    this.elementCount = elementCount;
    this.bytes = bytes;
    this.segmentCount = segmentCount;
  }

  /**
   * Locates every monotone search bound across all `S` sources in canonical
   * merged order, reading all touched segments in one concurrency-capped batch.
   *
   * @param storage - Storage backend
   * @param repo - Repository identifier
   * @param preds - Monotone predicates (false, then true over canonical key order)
   * @param deadline - Optional deadline on `Date.now()`'s clock
   * @returns Combined global location for each predicate
   */
  async locateAll(
    storage: StorageBackend,
    repo: string,
    preds: readonly KeyBound[],
    deadline?: number,
  ): Promise<Located[]> {
    if (preds.length === 0) return [];
    const S = this.sources.length;
    const P = preds.length;
    const perSource: (Located | number)[][] = new Array(S);
    const needed: SegmentRef[] = [];
    let iter = 0;

    for (let si = 0; si < S; si++) {
      const segs = this.sources[si]!;
      const m = segs.segmentCount;
      const firstFence = m > 0 ? readFence(segs, 0) : undefined;
      const rowSlots: (Located | number)[] = new Array(P);
      for (let p = 0; p < P; p++) {
        if ((++iter & 0xff) === 0 && pastDeadline(deadline)) {
          throw new DeadlinePassedError(`the deadline passed while locating ${P} composite search bounds`);
        }
        const pred = preds[p]!;
        if (m === 0) {
          rowSlots[p] = { row: 0, key: undefined, hasKey: false };
          continue;
        }
        if (pred(firstFence)) {
          rowSlots[p] = { row: 0, key: firstFence, hasKey: true };
          continue;
        }
        let lo = 0;
        let hi = m - 1;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (!pred(readFence(segs, mid))) lo = mid;
          else hi = mid - 1;
        }
        if (lo + 1 < m && pred.exact !== undefined) {
          const nextFence = readFence(segs, lo + 1);
          if (pred.exact(nextFence)) {
            rowSlots[p] = { row: segs.cumulative[lo]!, key: nextFence, hasKey: true };
            continue;
          }
        }
        rowSlots[p] = lo;
        needed.push({ segments: segs, index: lo });
      }
      perSource[si] = rowSlots;
    }

    const decoded = needed.length === 0
      ? new Map<DatasetSegments, Map<number, DecodedSegment>>()
      : await decodedSegmentsAcross(storage, repo, needed, deadline);

    // Every predicate requires every source's landing segment; any unread segment refuses the batch whole.
    let unreadPreds = 0;
    for (let p = 0; p < P; p++) {
      let missing = false;
      for (let si = 0; si < S; si++) {
        const entry = perSource[si]![p]!;
        if (typeof entry === 'number' && !decoded.get(this.sources[si]!)?.has(entry)) {
          missing = true;
          break;
        }
      }
      if (missing) unreadPreds++;
    }
    if (unreadPreds > 0) {
      throw new DeadlinePassedError(`the deadline passed with ${unreadPreds} of the batch's ${P} search bounds not yet found`);
    }

    const out: Located[] = new Array(P);
    for (let p = 0; p < P; p++) {
      if ((++iter & 0xff) === 0 && pastDeadline(deadline)) {
        throw new DeadlinePassedError(`the deadline passed while combining ${P} composite search bounds`);
      }
      const pred = preds[p]!;
      let totalRow = 0;
      let hasKey = false;
      let minKey: unknown;
      for (let si = 0; si < S; si++) {
        const segs = this.sources[si]!;
        const entry = perSource[si]![p]!;
        let loc: Located;
        if (typeof entry !== 'number') {
          loc = entry;
        } else {
          const segment = decoded.get(segs)!.get(entry)!;
          const at = firstWhere(segment.count, (row) => pred(segment.key(row)));
          const base = entry === 0 ? 0 : segs.cumulative[entry - 1]!;
          if (at < segment.count) {
            loc = { row: base + at, key: segment.key(at), hasKey: true };
          } else if (entry + 1 < segs.segmentCount) {
            loc = { row: segs.cumulative[entry]!, key: readFence(segs, entry + 1), hasKey: true };
          } else {
            loc = { row: segs.elementCount, key: undefined, hasKey: false };
          }
        }
        totalRow += loc.row;
        if (loc.hasKey) {
          if (!hasKey || this.cmp(loc.key, minKey) < 0) {
            minKey = loc.key;
            hasKey = true;
          }
        }
      }
      out[p] = { row: totalRow, key: minKey, hasKey };
    }
    return out;
  }

  /**
   * Reads elements (`[key, value]` pairs for a Dict) across the given global
   * row spans in canonical merged order.
   */
  async elementsOf(
    storage: StorageBackend,
    repo: string,
    spans: readonly VirtualRowSpan[],
    options: VirtualReadOptions = {},
  ): Promise<unknown[]> {
    return this.readSpans(storage, repo, spans, 'elements', options);
  }

  /**
   * Reads entry keys across the given global row spans in canonical merged
   * order without decoding covering values.
   */
  async keysOf(
    storage: StorageBackend,
    repo: string,
    spans: readonly VirtualRowSpan[],
    options: VirtualReadOptions = {},
  ): Promise<unknown[]> {
    return this.readSpans(storage, repo, spans, 'keys', options);
  }

  /** Computes exact fence-only rank intervals of `target` within one source `segs`. */
  private fenceRankBounds(segs: DatasetSegments, target: unknown): FenceBounds {
    const m = segs.segmentCount;
    if (m === 0) return { loLess: 0, hiLess: 0, loLe: 0, hiLe: 0, seg: -1 };
    const f0 = readFence(segs, 0);
    const c0 = this.cmp(f0, target);
    if (c0 > 0) return { loLess: 0, hiLess: 0, loLe: 0, hiLe: 0, seg: -1 };
    if (c0 === 0) return { loLess: 0, hiLess: 0, loLe: 1, hiLe: 1, seg: -1 };

    let lo = 0;
    let hi = m - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.cmp(readFence(segs, mid), target) <= 0) lo = mid;
      else hi = mid - 1;
    }
    const base = lo === 0 ? 0 : segs.cumulative[lo - 1]!;
    const end = segs.cumulative[lo]!;
    if (this.cmp(readFence(segs, lo), target) === 0) {
      return { loLess: base, hiLess: base, loLe: base + 1, hiLe: base + 1, seg: -1 };
    }
    if (base + 1 === end) {
      return { loLess: end, hiLess: end, loLe: end, hiLe: end, seg: -1 };
    }
    return { loLess: base + 1, hiLess: end, loLe: base + 1, hiLe: end, seg: lo };
  }

  /** Tightens a rank state's per-source bounds using the fixed target sum `rank`. */
  private tighten(st: RankState): void {
    const S = this.sources.length;
    let sumLo = 0;
    let sumHi = 0;
    for (let j = 0; j < S; j++) {
      sumLo += st.lo[j]!;
      sumHi += st.hi[j]!;
    }
    if (sumLo > st.rank || sumHi < st.rank) {
      throw new SegmentCorruptError('beast2 v5: composite index rank bounds are inconsistent — segments are not strictly ascending');
    }
    let allEqual = true;
    for (let j = 0; j < S; j++) {
      const nextHi = Math.min(st.hi[j]!, st.lo[j]! + (st.rank - sumLo));
      const nextLo = Math.max(st.lo[j]!, st.hi[j]! - (sumHi - st.rank));
      if (nextLo > nextHi) {
        throw new SegmentCorruptError('beast2 v5: composite index rank bounds crossed — segments are not strictly ascending');
      }
      st.lo[j] = nextLo;
      st.hi[j] = nextHi;
      if (nextLo !== nextHi) allEqual = false;
    }
    if (allEqual) st.resolved = true;
  }

  /**
   * Synchronized batched multi-rank selection (Phases 1 & 2): maps each target
   * global rank `r` to its unique per-source split `(p_0, ..., p_{S-1})` with
   * `Σ p_i = r` and `max K_i[p_i - 1] < min K_j[p_j]`.
   *
   * When `partialOnDeadline` is true and a deadline expires before every rank
   * resolves, returns the resolved splits for the longest contiguous prefix of
   * `ranks` that completed.
   */
  private async selectPositions(
    storage: StorageBackend,
    repo: string,
    ranks: readonly number[],
    loaded: Map<DatasetSegments, Map<number, DecodedSegment>>,
    deadline: number | undefined,
    partialOnDeadline: boolean,
  ): Promise<Map<number, number[]>> {
    const result = new Map<number, number[]>();
    if (ranks.length === 0) return result;
    const S = this.sources.length;
    const states: RankState[] = [];
    let iter = 0;

    for (let idx = 0; idx < ranks.length; idx++) {
      const r = ranks[idx]!;
      if (r <= 0) {
        result.set(r, new Array<number>(S).fill(0));
        continue;
      }
      if (r >= this.elementCount) {
        result.set(r, this.sources.map((s) => s.elementCount));
        continue;
      }
      states.push({
        orderIdx: idx,
        rank: r,
        lo: new Array<number>(S).fill(0),
        hi: this.sources.map((s) => s.elementCount),
        resolved: false,
      });
    }

    let cutoffOrderIdx = ranks.length;

    // Phase 1: Zero-I/O fence-level narrowing across all sources for each target rank.
    for (const st of states) {
      if (st.orderIdx >= cutoffOrderIdx) break;
      for (let s = 0; s < S && !st.resolved; s++) {
        const Ms = this.sources[s]!;
        const segMin = st.lo[s]! < Ms.elementCount ? segOfRow(Ms.cumulative, st.lo[s]!) : Ms.segmentCount;
        const segMax = st.hi[s]! > 0 ? segOfRow(Ms.cumulative, st.hi[s]! - 1) : -1;
        if (segMin > segMax) continue;

        // 1a. Greatest fence in [segMin, segMax] proven <= st.rank (sumHiLe <= st.rank).
        let fLo = segMin;
        let fHi = segMax;
        let bestLoBounds: FenceBounds[] | null = null;
        while (fLo <= fHi && !st.resolved) {
          if ((++iter & 0xff) === 0 && pastDeadline(deadline)) {
            if (!partialOnDeadline) {
              throw new DeadlinePassedError('the deadline passed during composite index fence narrowing');
            }
            cutoffOrderIdx = Math.min(cutoffOrderIdx, st.orderIdx);
            break;
          }
          const midSeg = (fLo + fHi) >> 1;
          const fence = readFence(Ms, midSeg);
          const bounds: FenceBounds[] = new Array(S);
          let sumLoLess = 0;
          let sumHiLess = 0;
          let sumLoLe = 0;
          let sumHiLe = 0;
          for (let j = 0; j < S; j++) {
            const b = j === s
              ? (() => {
                const base = midSeg === 0 ? 0 : Ms.cumulative[midSeg - 1]!;
                return { loLess: base, hiLess: base, loLe: base + 1, hiLe: base + 1, seg: -1 };
              })()
              : this.fenceRankBounds(this.sources[j]!, fence);
            bounds[j] = b;
            sumLoLess += b.loLess;
            sumHiLess += b.hiLess;
            sumLoLe += b.loLe;
            sumHiLe += b.hiLe;
          }
          if (sumLoLess === sumHiLess && sumLoLe === sumHiLe && sumLoLess <= st.rank && st.rank <= sumHiLe) {
            this.resolveTie(st, bounds.map((b) => b.loLess), bounds.map((b) => b.loLe));
            break;
          }
          if (sumHiLe <= st.rank) {
            bestLoBounds = bounds;
            fLo = midSeg + 1;
          } else {
            fHi = midSeg - 1;
          }
        }
        if (st.orderIdx >= cutoffOrderIdx) break;
        if (bestLoBounds !== null && !st.resolved) {
          for (let j = 0; j < S; j++) st.lo[j] = Math.max(st.lo[j]!, bestLoBounds[j]!.loLe);
          this.tighten(st);
        }
        if (st.resolved) break;

        // 1b. Smallest fence in [segMin, segMax] proven strictly above st.rank (sumLoLess > st.rank).
        fLo = segMin;
        fHi = segMax;
        let bestHiBounds: FenceBounds[] | null = null;
        while (fLo <= fHi && !st.resolved) {
          if ((++iter & 0xff) === 0 && pastDeadline(deadline)) {
            if (!partialOnDeadline) {
              throw new DeadlinePassedError('the deadline passed during composite index fence narrowing');
            }
            cutoffOrderIdx = Math.min(cutoffOrderIdx, st.orderIdx);
            break;
          }
          const midSeg = (fLo + fHi) >> 1;
          const fence = readFence(Ms, midSeg);
          const bounds: FenceBounds[] = new Array(S);
          let sumLoLess = 0;
          let sumHiLess = 0;
          let sumLoLe = 0;
          let sumHiLe = 0;
          for (let j = 0; j < S; j++) {
            const b = j === s
              ? (() => {
                const base = midSeg === 0 ? 0 : Ms.cumulative[midSeg - 1]!;
                return { loLess: base, hiLess: base, loLe: base + 1, hiLe: base + 1, seg: -1 };
              })()
              : this.fenceRankBounds(this.sources[j]!, fence);
            bounds[j] = b;
            sumLoLess += b.loLess;
            sumHiLess += b.hiLess;
            sumLoLe += b.loLe;
            sumHiLe += b.hiLe;
          }
          if (sumLoLess === sumHiLess && sumLoLe === sumHiLe && sumLoLess <= st.rank && st.rank <= sumHiLe) {
            this.resolveTie(st, bounds.map((b) => b.loLess), bounds.map((b) => b.loLe));
            break;
          }
          if (sumLoLess > st.rank) {
            bestHiBounds = bounds;
            fHi = midSeg - 1;
          } else {
            fLo = midSeg + 1;
          }
        }
        if (st.orderIdx >= cutoffOrderIdx) break;
        if (bestHiBounds !== null && !st.resolved) {
          for (let j = 0; j < S; j++) st.hi[j] = Math.min(st.hi[j]!, bestHiBounds[j]!.hiLess);
          this.tighten(st);
        }
      }
    }

    // Phase 2: Lockstep batched weighted-midpoint selection across all remaining unresolved ranks.
    let unresolved = states.filter((st) => !st.resolved && st.orderIdx < cutoffOrderIdx);
    while (unresolved.length > 0) {
      // Sub-step 2a: Select midpoint pivot in the largest remaining span for each unresolved rank.
      const pivots: Array<{ st: RankState; s: number; mid: number; seg: number; base: number }> = [];
      const needPivotSegs: SegmentRef[] = [];

      for (const st of unresolved) {
        if (st.orderIdx >= cutoffOrderIdx) break;
        if ((++iter & 0xff) === 0 && pastDeadline(deadline)) {
          if (!partialOnDeadline) {
            throw new DeadlinePassedError('the deadline passed during composite index rank selection');
          }
          cutoffOrderIdx = Math.min(cutoffOrderIdx, st.orderIdx);
          break;
        }
        let bestS = -1;
        let bestW = 0;
        for (let j = 0; j < S; j++) {
          const w = st.hi[j]! - st.lo[j]!;
          if (w > bestW) {
            bestW = w;
            bestS = j;
          }
        }
        if (bestS < 0) {
          st.resolved = true;
          continue;
        }
        const mid = st.lo[bestS]! + Math.floor((st.hi[bestS]! - st.lo[bestS]!) / 2);
        const Ms = this.sources[bestS]!;
        const seg = segOfRow(Ms.cumulative, mid);
        const base = seg === 0 ? 0 : Ms.cumulative[seg - 1]!;
        pivots.push({ st, s: bestS, mid, seg, base });
        if (mid !== base && !hasLoaded(loaded, Ms, seg)) {
          needPivotSegs.push({ segments: Ms, index: seg });
        }
      }

      if (needPivotSegs.length > 0) {
        await fetchInto(storage, repo, needPivotSegs, loaded, deadline);
      }

      // Sub-step 2b: Fence-check each ready pivot against all other sources; batch only genuinely ambiguous segments.
      const ambiguous: Array<{
        st: RankState;
        s: number;
        mid: number;
        key: unknown;
        bounds: FenceBounds[];
      }> = [];
      const needOtherSegs: SegmentRef[] = [];

      for (const pv of pivots) {
        if (pv.st.orderIdx >= cutoffOrderIdx) break;
        if ((++iter & 0xff) === 0 && pastDeadline(deadline)) {
          if (!partialOnDeadline) {
            throw new DeadlinePassedError('the deadline passed during composite index pivot fence checks');
          }
          cutoffOrderIdx = Math.min(cutoffOrderIdx, pv.st.orderIdx);
          break;
        }
        const Ms = this.sources[pv.s]!;
        let pivotKey: unknown;
        if (pv.mid === pv.base) {
          pivotKey = readFence(Ms, pv.seg);
        } else {
          const segObj = getLoaded(loaded, Ms, pv.seg);
          if (segObj === undefined) {
            if (!partialOnDeadline) {
              throw new DeadlinePassedError('the deadline passed before composite index selection segment was read');
            }
            cutoffOrderIdx = Math.min(cutoffOrderIdx, pv.st.orderIdx);
            break;
          }
          pivotKey = segObj.key(pv.mid - pv.base);
        }

        const bounds: FenceBounds[] = new Array(S);
        let sumLoLess = 0;
        let sumHiLess = 0;
        let sumLoLe = 0;
        let sumHiLe = 0;
        for (let j = 0; j < S; j++) {
          const b = j === pv.s
            ? { loLess: pv.mid, hiLess: pv.mid, loLe: pv.mid + 1, hiLe: pv.mid + 1, seg: -1 }
            : this.fenceRankBounds(this.sources[j]!, pivotKey);
          bounds[j] = b;
          sumLoLess += b.loLess;
          sumHiLess += b.hiLess;
          sumLoLe += b.loLe;
          sumHiLe += b.hiLe;
        }

        if (sumLoLess === sumHiLess && sumLoLe === sumHiLe && sumLoLess <= pv.st.rank && pv.st.rank <= sumHiLe) {
          this.resolveTie(pv.st, bounds.map((b) => b.loLess), bounds.map((b) => b.loLe));
          continue;
        }
        if (sumHiLe <= pv.st.rank) {
          for (let j = 0; j < S; j++) pv.st.lo[j] = Math.max(pv.st.lo[j]!, bounds[j]!.loLe);
          this.tighten(pv.st);
          continue;
        }
        if (sumLoLess > pv.st.rank) {
          for (let j = 0; j < S; j++) pv.st.hi[j] = Math.min(pv.st.hi[j]!, bounds[j]!.hiLess);
          this.tighten(pv.st);
          continue;
        }

        // Exact rank lies inside the fence uncertainty band: batch every ambiguous source's segment.
        ambiguous.push({ st: pv.st, s: pv.s, mid: pv.mid, key: pivotKey, bounds });
        for (let j = 0; j < S; j++) {
          const segIdx = bounds[j]!.seg;
          if (segIdx >= 0 && !hasLoaded(loaded, this.sources[j]!, segIdx)) {
            needOtherSegs.push({ segments: this.sources[j]!, index: segIdx });
          }
        }
      }

      if (needOtherSegs.length > 0) {
        await fetchInto(storage, repo, needOtherSegs, loaded, deadline);
      }

      for (const item of ambiguous) {
        if (item.st.orderIdx >= cutoffOrderIdx) break;
        if ((++iter & 0xff) === 0 && pastDeadline(deadline)) {
          if (!partialOnDeadline) {
            throw new DeadlinePassedError('the deadline passed during composite index segment bisection');
          }
          cutoffOrderIdx = Math.min(cutoffOrderIdx, item.st.orderIdx);
          break;
        }
        const cLess: number[] = new Array(S);
        const cLe: number[] = new Array(S);
        let sumLess = 0;
        let sumLe = 0;
        let missing = false;
        for (let j = 0; j < S; j++) {
          const b = item.bounds[j]!;
          if (b.seg < 0) {
            cLess[j] = b.loLess;
            cLe[j] = b.loLe;
          } else {
            const Mj = this.sources[j]!;
            const segObj = getLoaded(loaded, Mj, b.seg);
            if (segObj === undefined) {
              missing = true;
              break;
            }
            const base = b.seg === 0 ? 0 : Mj.cumulative[b.seg - 1]!;
            const at = firstWhere(segObj.count, (row) => this.cmp(segObj.key(row), item.key) >= 0);
            const c = base + at;
            cLess[j] = c;
            cLe[j] = at < segObj.count && this.cmp(segObj.key(at), item.key) === 0 ? c + 1 : c;
          }
          sumLess += cLess[j]!;
          sumLe += cLe[j]!;
        }
        if (missing) {
          if (!partialOnDeadline) {
            throw new DeadlinePassedError('the deadline passed before composite index selection segment was read');
          }
          cutoffOrderIdx = Math.min(cutoffOrderIdx, item.st.orderIdx);
          break;
        }
        if (sumLess <= item.st.rank && item.st.rank <= sumLe) {
          this.resolveTie(item.st, cLess, cLe);
        } else if (sumLe < item.st.rank) {
          for (let j = 0; j < S; j++) item.st.lo[j] = Math.max(item.st.lo[j]!, cLe[j]!);
          this.tighten(item.st);
        } else {
          for (let j = 0; j < S; j++) item.st.hi[j] = Math.min(item.st.hi[j]!, cLess[j]!);
          this.tighten(item.st);
        }
      }

      unresolved = unresolved.filter((st) => !st.resolved && st.orderIdx < cutoffOrderIdx);
    }

    for (const st of states) {
      if (st.orderIdx < cutoffOrderIdx && st.resolved) {
        result.set(st.rank, st.lo);
      }
    }
    return result;
  }

  /** Assigns an exact split when `sum(cLess) <= st.rank <= sum(cLe)`. */
  private resolveTie(st: RankState, cLess: readonly number[], cLe: readonly number[]): void {
    const S = this.sources.length;
    let rem = st.rank;
    for (let j = 0; j < S; j++) rem -= cLess[j]!;
    for (let j = 0; j < S; j++) {
      const add = Math.min(cLe[j]! - cLess[j]!, rem);
      const pos = cLess[j]! + add;
      st.lo[j] = pos;
      st.hi[j] = pos;
      rem -= add;
    }
    st.resolved = true;
  }

  /**
   * Executes Phases 1–3 for `elementsOf` or `keysOf` over arbitrary global row spans.
   */
  private async readSpans(
    storage: StorageBackend,
    repo: string,
    spans: readonly VirtualRowSpan[],
    mode: 'elements' | 'keys',
    options: VirtualReadOptions,
  ): Promise<unknown[]> {
    const nonEmpty: VirtualRowSpan[] = [];
    for (const span of spans) {
      const from = Math.max(0, span.from);
      const to = Math.min(this.elementCount, span.to);
      if (to > from) nonEmpty.push({ from, to });
    }
    if (nonEmpty.length === 0) return [];

    const { deadline, byteBudget } = options;
    const partialOnDeadline = options.partialOnDeadline === true;
    const S = this.sources.length;
    const loaded = new Map<DatasetSegments, Map<number, DecodedSegment>>();

    // Partition span starts into zero-init, small-gap heap continuation, or batched rank selection.
    const plan: Array<{ span: VirtualRowSpan; start: 'zero' | 'advance' | 'select'; gap: number }> = [];
    const ranksToSelect: number[] = [];
    const rankSeen = new Set<number>();
    let prevEnd = -1;
    for (const span of nonEmpty) {
      if (span.from === 0 && (prevEnd < 0 || span.from < prevEnd)) {
        plan.push({ span, start: 'zero', gap: 0 });
      } else if (prevEnd >= 0 && span.from >= prevEnd && span.from - prevEnd < SMALL_GAP_THRESHOLD) {
        plan.push({ span, start: 'advance', gap: span.from - prevEnd });
      } else {
        plan.push({ span, start: 'select', gap: 0 });
        if (!rankSeen.has(span.from)) {
          rankSeen.add(span.from);
          ranksToSelect.push(span.from);
        }
      }
      prevEnd = span.to;
    }

    const selected = await this.selectPositions(storage, repo, ranksToSelect, loaded, deadline, partialOnDeadline);

    // Phase 3: K-way binary min-heap merge across active sources.
    const pos = new Array<number>(S).fill(0);
    const curSeg = new Array<number>(S).fill(-1);
    const curBase = new Array<number>(S).fill(0);
    const curEnd = new Array<number>(S).fill(0);
    const curKey = new Array<unknown>(S);
    const heap: number[] = [];
    let pendingAdvance = -1;
    let iter = 0;

    const heapPush = (sourceIdx: number): void => {
      heap.push(sourceIdx);
      let i = heap.length - 1;
      while (i > 0) {
        const parent = (i - 1) >> 1;
        if (this.cmp(curKey[heap[i]!], curKey[heap[parent]!]) >= 0) break;
        const tmp = heap[parent]!;
        heap[parent] = heap[i]!;
        heap[i] = tmp;
        i = parent;
      }
    };

    const heapPop = (): number => {
      const top = heap[0]!;
      const last = heap.pop()!;
      if (heap.length > 0) {
        heap[0] = last;
        let i = 0;
        const len = heap.length;
        for (;;) {
          const left = (i << 1) + 1;
          const right = left + 1;
          let smallest = i;
          if (left < len && this.cmp(curKey[heap[left]!], curKey[heap[smallest]!]) < 0) smallest = left;
          if (right < len && this.cmp(curKey[heap[right]!], curKey[heap[smallest]!]) < 0) smallest = right;
          if (smallest === i) break;
          const tmp = heap[i]!;
          heap[i] = heap[smallest]!;
          heap[smallest] = tmp;
          i = smallest;
        }
      }
      return top;
    };

    const out: unknown[] = [];
    let accumulatedBytes = 0;

    const stopOnDeadline = (): unknown[] => {
      if (partialOnDeadline && out.length > 0) return out;
      throw new DeadlinePassedError('the deadline passed before the segment of the first row asked was read');
    };

    /** Ensures the current segment of `targetSource` is decoded, opportunistically batching overlapping unloaded sources. */
    const ensureSourceSegment = async (targetSource: number, prefetchOverlapping: boolean): Promise<DecodedSegment | undefined> => {
      const Mt = this.sources[targetSource]!;
      const segIdx = curSeg[targetSource]!;
      const existing = getLoaded(loaded, Mt, segIdx);
      if (existing !== undefined) return existing;

      const refs: SegmentRef[] = [{ segments: Mt, index: segIdx }];
      if (prefetchOverlapping) {
        const hasUpper = segIdx + 1 < Mt.segmentCount;
        const upperFence = hasUpper ? readFence(Mt, segIdx + 1) : undefined;
        for (let j = 0; j < S; j++) {
          if (j === targetSource || curSeg[j]! < 0) continue;
          const Mj = this.sources[j]!;
          if (hasLoaded(loaded, Mj, curSeg[j]!)) continue;
          if (!hasUpper || this.cmp(curKey[j], upperFence) < 0) {
            refs.push({ segments: Mj, index: curSeg[j]! });
          }
        }
      }
      await fetchInto(storage, repo, refs, loaded, deadline);
      return getLoaded(loaded, Mt, segIdx);
    };

    /** Positions all `S` sources at `split`, batch-fetching any non-fence segments, and builds the heap. */
    const initHeap = async (split: readonly number[]): Promise<boolean> => {
      heap.length = 0;
      pendingAdvance = -1;
      const needed: SegmentRef[] = [];
      for (let j = 0; j < S; j++) {
        const Mj = this.sources[j]!;
        const p = split[j]!;
        pos[j] = p;
        if (p >= Mj.elementCount) {
          curSeg[j] = -1;
          curBase[j] = 0;
          curEnd[j] = 0;
          continue;
        }
        const seg = segOfRow(Mj.cumulative, p);
        const base = seg === 0 ? 0 : Mj.cumulative[seg - 1]!;
        curSeg[j] = seg;
        curBase[j] = base;
        curEnd[j] = Mj.cumulative[seg]!;
        if (p > base && !hasLoaded(loaded, Mj, seg)) {
          needed.push({ segments: Mj, index: seg });
        }
      }
      if (needed.length > 0) {
        await fetchInto(storage, repo, needed, loaded, deadline);
      }
      for (let j = 0; j < S; j++) {
        const seg = curSeg[j]!;
        if (seg < 0) continue;
        const Mj = this.sources[j]!;
        if (pos[j]! === curBase[j]!) {
          curKey[j] = readFence(Mj, seg);
        } else {
          const segObj = getLoaded(loaded, Mj, seg);
          if (segObj === undefined) return false;
          curKey[j] = segObj.key(pos[j]! - curBase[j]!);
        }
        heapPush(j);
      }
      return true;
    };

    /** Flushes a lazily-deferred source advance before the next pop. */
    const flushAdvance = async (prefetchOverlapping: boolean): Promise<boolean> => {
      if (pendingAdvance < 0) return true;
      const j = pendingAdvance;
      pendingAdvance = -1;
      const Mj = this.sources[j]!;
      const nextPos = pos[j]! + 1;
      pos[j] = nextPos;
      if (nextPos >= Mj.elementCount) {
        curSeg[j] = -1;
        return true;
      }
      if (nextPos >= curEnd[j]!) {
        const nextSeg = curSeg[j]! + 1;
        curSeg[j] = nextSeg;
        curBase[j] = curEnd[j]!;
        curEnd[j] = Mj.cumulative[nextSeg]!;
        // Row 0 of the next segment is its fence — zero segment read until popped for elements or advanced past row 0.
        curKey[j] = readFence(Mj, nextSeg);
      } else {
        const segObj = await ensureSourceSegment(j, prefetchOverlapping);
        if (segObj === undefined) return false;
        curKey[j] = segObj.key(nextPos - curBase[j]!);
      }
      heapPush(j);
      return true;
    };

    for (const step of plan) {
      if (step.start === 'zero') {
        const ok = await initHeap(new Array<number>(S).fill(0));
        if (!ok) return stopOnDeadline();
      } else if (step.start === 'select') {
        const split = selected.get(step.span.from);
        if (split === undefined) return stopOnDeadline();
        const ok = await initHeap(split);
        if (!ok) return stopOnDeadline();
      } else {
        // Advance across a small inter-run gap (< 64 rows) using the active heap.
        for (let g = 0; g < step.gap; g++) {
          if ((++iter & 0xff) === 0 && pastDeadline(deadline)) return stopOnDeadline();
          if (!(await flushAdvance(true))) return stopOnDeadline();
          if (heap.length === 0) break;
          pendingAdvance = heapPop();
        }
      }

      const count = step.span.to - step.span.from;
      const prefetch = count > 1;
      for (let i = 0; i < count; i++) {
        if ((++iter & 0xff) === 0 && pastDeadline(deadline)) return stopOnDeadline();
        if (!(await flushAdvance(prefetch))) return stopOnDeadline();
        if (heap.length === 0) break;
        const j = heapPop();

        if (mode === 'keys') {
          out.push(curKey[j]);
        } else {
          const segObj = await ensureSourceSegment(j, prefetch);
          if (segObj === undefined) return stopOnDeadline();
          const el = segObj.element(pos[j]! - curBase[j]!);
          if (byteBudget !== undefined) {
            const entryBytes = this.weighValue !== null
              ? this.weighKey((el as [unknown, unknown])[0]) + this.weighValue((el as [unknown, unknown])[1])
              : this.weighKey(el);
            if (out.length > 0 && accumulatedBytes + entryBytes > byteBudget) {
              return out;
            }
            accumulatedBytes += entryBytes;
          }
          out.push(el);
        }
        pendingAdvance = j;
      }
    }

    return out;
  }
}
