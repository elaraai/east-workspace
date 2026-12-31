/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Beast2 container — version-agnostic public entry points.
 *
 * Decoders dispatch on the magic's version byte (`v4` = 0x04, `v5` = 0x05) so
 * every entry point accepts blobs of either container version. Encoders write
 * the v4 container by default. See `SPEC.md` for the magic registry and
 * version policy, `v4/SPEC.md` and `v5/SPEC.md` for the wire formats.
 */

import { toEastTypeValue, type EastTypeValue } from "../../type_of_type.js";
import { isVariant } from "../../containers/variant.js";
import type { EastType, ValueTypeOf } from "../../types.js";
import { IRType, type FunctionIR, type AsyncFunctionIR } from "../../ir.js";
import type { PlatformFunction } from "../../platform.js";
import { EastIR, AsyncEastIR } from "../../eastir.js";
import type { SourceMap } from "../../location.js";
import { BufferReader } from "../binary-utils.js";
import { Beast2LimitError, decodeLimitsOf, type Beast2DecodeLimits, type Beast2DecodeOptions } from "./shared.js";
import { readTypeSection } from "./v5/type-section.js";
import {
  MAGIC_BYTES,
  encodeBeast2V4For,
  decodeBeast2V4For,
  decodeBeast2V4,
  decodeIRWithSourceMapV4,
  readBeast2V4Type,
} from "./v4/container.js";
import {
  encodeBeast2V5For,
  decodeBeast2V5For,
  decodeBeast2V5ForAsync,
  decodeBeast2V5,
  decodeIRWithSourceMapV5,
} from "./v5/codec.js";
import type { Beast2Codec } from "./v5/frames.js";
import { BEAST2_WRITE_VERSION, type Beast2Version } from "./version.js";

export { MAGIC_BYTES } from "./v4/container.js";
export { MAGIC_BYTES_V5 } from "./v5/codec.js";
export type { Beast2DecodeOptions, Beast2DecodeLimits } from "./shared.js";
export { Beast2LimitError } from "./shared.js";
export type { Beast2Codec } from "./v5/frames.js";
export {
  Beast2Writer,
  type Beast2WriterOptions,
  Beast2ElementWriter,
  type Beast2ElementWriterOptions,
  type Beast2ElementOf,
  type Beast2Segment,
  type Beast2SegmentSink,
  encodeBeast2SegmentsFor,
  encodeBeast2PagedFor,
  type Beast2PagedEncodeOptions,
  iterBeast2SegmentsFor,
  Beast2Pages,
  openBeast2PagesFor,
  type Beast2PagesOptions,
  type Beast2PagesCacheStats,
} from "./v5/stream.js";
export {
  type Beast2Extents,
  readBeast2Extents,
  readBeast2SegmentLogicalBytes,
  carveBeast2,
  spliceBeast2,
  rebuildBeast2,
  type RebuildBeast2Options,
  type Beast2RangeReader,
  type Beast2SyncRangeReader,
  type Beast2RangedExtents,
  type ReadBeast2ExtentsRangedOptions,
  readBeast2ExtentsRanged,
  readBeast2ExtentsSync,
  isBeast2SyncRangeReader,
  carveBeast2Ranged,
  spliceBeast2Tail,
  spliceBeast2Segments,
} from "./v5/geometry.js";
export {
  openBeast2LazyFor,
  isBeast2LazySafe,
  beast2LazyStats,
  type Beast2LazySafeOptions,
  type Beast2LazyOptions,
  type Beast2LazyStats,
} from "./v5/lazy.js";
export {
  beast2PagedLoopStats,
  type Beast2PagedLoopStats,
} from "./v5/project.js";
export {
  RUN_MAX_COUNT,
  RUN_MAX_BYTES,
  FOLD_TABLE_MAX_KEYS,
  FOLD_TABLE_MAX_KEY_BYTES,
  Beast2RunSorter,
  type Beast2RunSink,
  type Beast2RunSorterOptions,
} from "./v5/runs.js";
export {
  RUN_MERGE_FAN_IN,
  mergeBeast2For,
  type Beast2MergeSource,
  type Beast2MergeOptions,
  type Beast2MergeStats,
} from "./v5/merge.js";
export { decodeBeast2ElementsFor } from "./v5/elements.js";
export {
  recutBeast2For,
  Beast2SegmentError,
  type Beast2SegmentRef,
  type Beast2RecutPiece,
  type Beast2RecutSink,
  type Beast2RecutOptions,
  type Beast2RecutStats,
} from "./v5/recut.js";
export {
  patchBeast2For,
  patchBeast2LanderFor,
  patchBeast2LandingFor,
  type Beast2PatchOps,
  type Beast2PatchFold,
  type Beast2PatchOptions,
  type Beast2PatchStats,
} from "./v5/patch.js";
export {
  intakeBeast2For,
  Beast2IntakeError,
  type Beast2IntakeOptions,
  type Beast2IntakeStats,
} from "./v5/intake.js";
export {
  COLLECTION_MANIFEST_KIND,
  CollectionManifestType,
  CollectionManifestEntryType,
  type CollectionManifest,
  type CollectionManifestEntry,
  type Beast2ManifestSource,
  isCollectionManifestType,
  isCollectionManifest,
  isBeast2ManifestSource,
  encodeCollectionManifest,
  decodeCollectionManifest,
  readBeast2Manifest,
  manifestElementCount,
  manifestByteSize,
} from "./v5/manifest.js";
export { Beast2ManifestWriter, type Beast2ManifestSink } from "./v5/manifest-writer.js";
export { sha256Hex } from "./v5/sha256.js";
export { configureFramePool, type FramePoolSettings } from "./v5/frame-pool.js";
export {
  SEGMENT_MIN_COUNT,
  SEGMENT_TARGET_COUNT,
  SEGMENT_MAX_COUNT,
  SEGMENT_MIN_BYTES,
  SEGMENT_TARGET_BYTES,
  SEGMENT_MAX_BYTES,
  ELEMENT_MAX_BYTES,
  SEGMENT_READ_MAX_BYTES,
  SEGMENT_RULE_KEYED,
  SEGMENT_RULE_ARRAY,
  SegmentCutter,
  segmentBoundaryHash,
  isSegmentBoundary,
  startsSegmentAfter,
  segmentRuleFor,
  segmentKeyTypeOf,
  encodeBeast2FenceFor,
  decodeBeast2FenceFor,
} from "./v5/boundary.js";
export { fnv1a64 } from "./shared.js";
export { readBeast2LogicalBytes } from "./v5/logical.js";
import { readIndex, MAGIC_BYTES_V5 } from "./v5/codec.js";
import type { Beast2SyncRangeReader } from "./v5/range.js";

/**
 * Reads the root type a beast2 blob's header declares, without decoding the
 * value.
 *
 * Both container versions carry the type up front, so this is O(header) for
 * either; the version is sniffed from the magic. A decoder built for another
 * type would read garbage, which is what the in-expression opens
 * (`blob.openBeast`, `FileSystem.openBeast`) check against on every runtime.
 *
 * @param data - the blob to inspect
 * @param limits - decode limits (`maxTypeSectionBytes`); when given, holds the
 *   type section to that bound and parses without populating the process-wide
 *   type-section cache or registering recursive type IDs
 * @returns the declared root type
 * @throws {Beast2LimitError} When the type section exceeds
 *   `limits.maxTypeSectionBytes`.
 * @throws {Error} When the data is not a beast2 container, or its type
 *   section is malformed.
 */
export function readBeast2Type(data: Uint8Array, limits?: Beast2DecodeLimits): EastTypeValue {
  const bounds = decodeLimitsOf(limits === undefined ? undefined : { limits });
  if (sniffVersion(data) !== 5) return readBeast2V4Type(data, bounds?.maxTypeSectionBytes);
  return readTypeSection(new BufferReader(data, MAGIC_BYTES_V5.length), bounds?.maxTypeSectionBytes).rootType;
}

/** Head read sizes {@link readBeast2HeaderType} tries, in order. The first
 *  covers every type section anything realistic writes; the last is a ceiling,
 *  not a budget — a blob whose declared type needs more than 16 MiB of type
 *  table is malformed, not merely large. */
const HEADER_TYPE_PROBE_BYTES = [64 * 1024, 1024 * 1024, 16 * 1024 * 1024];

/**
 * Reads the root type a beast2 blob's header declares, through ranged reads
 * instead of the whole blob.
 *
 * The sibling of {@link readBeast2Type}, for a blob too big to hold in memory:
 * a delivered file a caller is about to accept as a dataset, where the point of
 * checking the type is to refuse it *before* paying for its bytes. Both
 * container versions carry the type up front, so one head read normally answers
 * it; a type section wider than the probe costs one more read, never the file.
 *
 * Collection roots have a cheaper and stricter check available in
 * `readBeast2Extents(reader)`, which reads the index too. This one is for the
 * roots that have no index.
 *
 * @param reader - synchronous ranged access to the blob
 * @param limits - decode limits (`maxTypeSectionBytes`); when given, holds the
 *   type section to that bound and fails immediately on {@link Beast2LimitError}
 * @returns the declared root type
 * @throws {Beast2LimitError} When the type section exceeds
 *   `limits.maxTypeSectionBytes`.
 * @throws {Error} When the blob is not a beast2 container, or its type section
 *   is malformed or implausibly large.
 */
export function readBeast2HeaderType(reader: Beast2SyncRangeReader, limits?: Beast2DecodeLimits): EastTypeValue {
  const size = reader.size;
  if (size < 8) {
    throw new Error(`Data too short for Beast2 format: ${size} bytes`);
  }
  const maxProbe = limits?.maxTypeSectionBytes !== undefined
    ? Math.min(size, limits.maxTypeSectionBytes + 64)
    : size;
  let lastError: unknown;
  let read = 0;
  for (const probe of HEADER_TYPE_PROBE_BYTES) {
    const length = Math.min(maxProbe, probe);
    if (length <= read && read > 0) break;
    read = length;
    const head = reader.read(0, length);
    if (head.length !== length) {
      throw new Error(`beast2: reader returned ${head.length} bytes for a ${length}-byte range at offset 0`);
    }
    try {
      return readBeast2Type(head, limits);
    } catch (err) {
      // A limit refusal is final (growing the probe cannot satisfy maxTypeSectionBytes).
      // A short head fails the same way a malformed one does, so grow first
      // and only report the failure once the whole type section must be in
      // hand. `length === maxProbe` means we have reached the end of the blob
      // or the configured maxTypeSectionBytes ceiling.
      if (err instanceof Beast2LimitError || length === maxProbe) throw err;
      lastError = err;
    }
  }
  throw new Error(
    `beast2: type section not readable in the first ${read} bytes — ` +
    `${lastError instanceof Error ? lastError.message : String(lastError)}`
  );
}

/**
 * Whether a blob carries the v5 trailing paging index (a well-formed
 * index + footer). O(index) — inspects the blob's tail without decoding any
 * value. `false` for v4 blobs, index-less v5 blobs, and non-beast2 data.
 *
 * @param data - the blob to inspect
 * @returns `true` when a paging reader can seek the blob
 */
export function beast2HasIndex(data: Uint8Array): boolean {
  try {
    return readIndex(data) !== null;
  } catch {
    return false;
  }
}

// =============================================================================
// Magic dispatch
// =============================================================================

export { BEAST2_WRITE_VERSION, BEAST2_READ_VERSIONS, type Beast2Version } from "./version.js";

/**
 * Sniffs the container version from a blob's magic bytes.
 *
 * @param data - the blob to inspect
 * @returns the container version (4 or 5)
 * @throws {Error} When the data is too short, the magic prefix is wrong, or
 *   the version byte is unknown.
 */
function sniffVersion(data: Uint8Array): 4 | 5 {
  if (data.length < 8) {
    throw new Error(`Data too short for Beast2 format: ${data.length} bytes`);
  }
  for (let i = 0; i < 7; i++) {
    if (data[i] !== MAGIC_BYTES[i]) {
      throw new Error(`Invalid Beast2 magic at offset ${i}: expected 0x${MAGIC_BYTES[i]!.toString(16)}, got 0x${data[i]!.toString(16)}`);
    }
  }
  const version = data[7]!;
  if (version === 0x04) return 4;
  if (version === 0x05) return 5;
  throw new Error(`Unknown Beast2 version: 0x${version.toString(16)}`);
}

// =============================================================================
// Public API — Encode
// =============================================================================

/** Options accepted by {@link encodeBeast2For}. */
export type Beast2EncodeOptions = {
  /** Explicit source map to embed (overrides discovery from function values). */
  sourceMap?: SourceMap | null;
  /** Container version to write. Defaults to `5`. Pass `4` to write the
   *  legacy globally-sectioned container for a reader that predates v5. */
  version?: Beast2Version;
  /** v5 only: per-frame codec. Defaults to `"deflate"`. */
  codec?: Beast2Codec;
  /** v5 only: write the trailing index + footer (container roots).
   *  Defaults to `false`. */
  index?: boolean;
};

/**
 * Builds an encoder closure for the given type.
 *
 * The returned function encodes values of `type` into a self-contained beast2
 * blob. The container version defaults to v5 — the segment-terminated record
 * stream (see `v5/SPEC.md`), deflate-framed — and accepts the `codec` and
 * `index` options. Pass `version: 4` for the legacy container; decode entry
 * points accept every version regardless.
 *
 * @param type - the root East type (as `EastType` or `EastTypeValue`)
 * @param options - encode options (source map, container version, v5 codec/index)
 * @returns a reusable function encoding values of `type` to beast2 bytes
 */
export function encodeBeast2For(type: EastTypeValue, options?: Beast2EncodeOptions): (value: any) => Uint8Array
export function encodeBeast2For<T extends EastType>(type: T, options?: Beast2EncodeOptions): (value: ValueTypeOf<T>) => Uint8Array
export function encodeBeast2For(type: EastTypeValue | EastType, options?: Beast2EncodeOptions): (value: any) => Uint8Array {
  if ((options?.version ?? BEAST2_WRITE_VERSION) === 4) {
    return encodeBeast2V4For(type as EastTypeValue, options);
  }
  return encodeBeast2V5For(type as EastTypeValue, options);
}

// =============================================================================
// Public API — Decode (known type)
// =============================================================================

/**
 * Builds a decoder closure for the given type.
 *
 * The returned function dispatches on the blob's magic version byte, so v4
 * blobs decode through the same entry point as newer container versions. It
 * decodes a blob whose header names `type`, or a subtype of it whose variant
 * tags line up — each of its variants holds the first cases of `type`'s, so a
 * `none` reads as any `Option` — and refuses any other, naming both types.
 *
 * @param type - the expected root East type (as `EastType` or `EastTypeValue`)
 * @param options - decode options (platform functions for decoded functions)
 * @returns a reusable function decoding beast2 bytes to values of `type`,
 *   which throws when the blob's header names a type that does not read as it
 */
export function decodeBeast2For(type: EastTypeValue, options?: Beast2DecodeOptions): (data: Uint8Array) => any
export function decodeBeast2For<T extends EastType>(type: T, options?: Beast2DecodeOptions): (data: Uint8Array) => ValueTypeOf<T>
export function decodeBeast2For(type: EastTypeValue | EastType, options?: Beast2DecodeOptions): (data: Uint8Array) => any {
  const typeValue = toTypeValue(type);
  // Version decoders are built lazily on first use — most call sites only ever
  // see one container version.
  let v4: ((data: Uint8Array) => any) | undefined;
  let v5: ((data: Uint8Array) => any) | undefined;
  return (data: Uint8Array) => {
    if (sniffVersion(data) === 5) {
      v5 ??= decodeBeast2V5For(typeValue, options);
      return v5(data);
    }
    v4 ??= decodeBeast2V4For(typeValue, options);
    return v4(data);
  };
}

/**
 * Builds an async decoder closure for the given type.
 *
 * Identical to {@link decodeBeast2For} but decompresses v5 deflate frames with
 * the platform's native async decompressor (`DecompressionStream`). The sync
 * entry points work everywhere too (browsers fall back to a portable inflate);
 * prefer this variant for large blobs in browsers, where the native
 * decompressor is faster. v4 blobs decode synchronously.
 *
 * @param type - the expected root East type (as `EastType` or `EastTypeValue`)
 * @param options - decode options (platform functions for decoded functions)
 * @returns a reusable async function decoding beast2 bytes to values of
 *   `type`, which rejects when the blob's header names a type that does not
 *   read as it
 */
export function decodeBeast2ForAsync(type: EastTypeValue, options?: Beast2DecodeOptions): (data: Uint8Array) => Promise<any>
export function decodeBeast2ForAsync<T extends EastType>(type: T, options?: Beast2DecodeOptions): (data: Uint8Array) => Promise<ValueTypeOf<T>>
export function decodeBeast2ForAsync(type: EastTypeValue | EastType, options?: Beast2DecodeOptions): (data: Uint8Array) => Promise<any> {
  const typeValue = toTypeValue(type);
  let v4: ((data: Uint8Array) => any) | undefined;
  let v5: ((data: Uint8Array) => Promise<any>) | undefined;
  return async (data: Uint8Array) => {
    if (sniffVersion(data) === 5) {
      v5 ??= decodeBeast2V5ForAsync(typeValue, options);
      return v5(data);
    }
    v4 ??= decodeBeast2V4For(typeValue, options);
    return v4(data);
  };
}

// =============================================================================
// Public API — Decode (self-describing)
// =============================================================================

/**
 * Decodes a self-describing blob using its embedded root type.
 *
 * @param data - a beast2 blob of any supported container version
 * @param options - decode options (platform functions for decoded functions)
 * @returns the blob's root type and decoded value
 */
export function decodeBeast2(data: Uint8Array, options?: Beast2DecodeOptions): { type: EastTypeValue; value: any } {
  if (sniffVersion(data) === 5) {
    return decodeBeast2V5(data, options);
  }
  return decodeBeast2V4(data, options);
}

// =============================================================================
// Public API — EastIR bundle (IR + source map travelling together)
// =============================================================================
// An EastIR instance carries both the Function IR tree and its SourceMap.
// These helpers serialize / deserialize the bundle end-to-end so that loc_ids
// remain resolvable across process boundaries. Mirrors the C native shape:
// `east_beast2_decode_ir(data, len, &ir_value, &source_map)` — both come out
// of / go into the same blob.

/** Encode an EastIR (or AsyncEastIR) as a beast2 blob that carries both the
 *  IR and its source map. Prefer this over `encodeBeast2For(IRType)(ir)` when
 *  encoding a program rather than opaque IR data. */
export function encodeEastIR<I extends any[], O>(eastIR: EastIR<I, O> | AsyncEastIR<I, O>, options?: Omit<Beast2EncodeOptions, "sourceMap">): Uint8Array {
  return encodeBeast2For(IRType, { ...options, sourceMap: eastIR.source_map })(eastIR.ir as any);
}

/** Decode a beast2 blob whose root is a Function IR into an EastIR. The
 *  returned wrapper has its source_map populated from the blob's source_map
 *  section, so downstream compile() resolves loc_ids automatically. */
export function decodeEastIR<I extends any[] = any[], O = any>(data: Uint8Array): EastIR<I, O> {
  const { ir, sourceMap } = decodeIRWithSourceMap(data);
  if (ir.type !== 'Function') {
    throw new Error(`decodeEastIR: expected Function IR at root, got ${ir.type}. Use decodeAsyncEastIR for async functions.`);
  }
  const result = new EastIR<I, O>(ir as FunctionIR);
  result.source_map = sourceMap;
  return result;
}

/** Async-function variant of decodeEastIR. */
export function decodeAsyncEastIR<I extends any[] = any[], O = any>(data: Uint8Array): AsyncEastIR<I, O> {
  const { ir, sourceMap } = decodeIRWithSourceMap(data);
  if (ir.type !== 'AsyncFunction') {
    throw new Error(`decodeAsyncEastIR: expected AsyncFunction IR at root, got ${ir.type}. Use decodeEastIR for sync functions.`);
  }
  const result = new AsyncEastIR<I, O>(ir as AsyncFunctionIR);
  result.source_map = sourceMap;
  return result;
}

/** Internal: decode an IRType blob of any container version and return both
 *  the IR value and the decoded source map. */
function decodeIRWithSourceMap(data: Uint8Array): { ir: any; sourceMap: SourceMap | null } {
  if (sniffVersion(data) === 5) {
    return decodeIRWithSourceMapV5(data);
  }
  return decodeIRWithSourceMapV4(data);
}

// =============================================================================
// Re-exports
// =============================================================================

// EAST_IR_SYMBOL and EAST_CAPTURES_SYMBOL are exported from compile.js directly

export function compileFunctionIR<I extends any[], O>(ir: FunctionIR, platform: PlatformFunction[]): (...args: I) => O {
  return new EastIR(ir).compile(platform) as (...args: I) => O;
}

export function compileAsyncFunctionIR<I extends any[], O>(ir: AsyncFunctionIR, platform: PlatformFunction[]): (...args: I) => Promise<O> {
  return new AsyncEastIR(ir).compile(platform) as (...args: I) => Promise<O>;
}

// =============================================================================
// Internal helpers
// =============================================================================

/** Normalizes an `EastType | EastTypeValue` to `EastTypeValue`. */
function toTypeValue(type: EastType | EastTypeValue): EastTypeValue {
  return isVariant(type) ? type as EastTypeValue : toEastTypeValue(type as EastType);
}
