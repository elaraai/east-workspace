/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Re-cutting — a collection's pieces in, in order, and the canonical whole out,
 * segment by segment.
 *
 * The cut rule decides where a segment starts from the elements since the last
 * boundary and nothing else. So a piece the Writer wrote — a partition's
 * output, the segments of a record around an edit — cuts where the whole cuts
 * from the first boundary the two share: once the whole starts a segment where
 * the piece started one, every later segment of the piece is a segment of the
 * whole, byte for byte, and is carried over without being read. Only where the
 * two can disagree is anything re-cut: at a seam, where a piece's last segment
 * ended only because the piece did, and through elements given one by one — an
 * edited region — until the whole starts a segment where a piece does again.
 *
 * What comes out is what the Writer writes for the whole value, segment for
 * segment; nothing in it records where the pieces were cut.
 */

import { type EastTypeValue, EastTypeValueType, isDataTypeValue, isTypeValueEqual } from "../../../type_of_type.js";
import type { EastType } from "../../../types.js";
import { printFor } from "../../east.js";
import { compareFor } from "../../../comparison.js";
import { BufferReader, BufferWriter } from "../../binary-utils.js";
import { type PlatformDecodeContext, buildPlatformContext } from "../shared.js";
import { asTypeValue, readTypeSection } from "./type-section.js";
import { MAGIC_BYTES_V5, type V5DecodeContext, type V5Decoder, buildV5Decoder, isSegmentedRoot, readSourceMapSectionV5 } from "./codec.js";
import { FrameReader } from "./frames.js";
import { readBeast2Extents } from "./geometry.js";
import { askElement, startsSegmentAfter } from "./boundary.js";
import { canonicalElementWalkerFor } from "./canonical.js";
import {
  Beast2ElementWriter,
  elementEncoderFor,
  type Beast2ElementOf,
  type Beast2ElementWriterOptions,
  type Beast2Segment,
} from "./stream.js";

/**
 * A segment of a collection the Writer wrote, as {@link recutBeast2For} takes
 * it: what a manifest entry records of it, and a way to read it.
 *
 * A re-cut reads a segment only where it has to look inside — at a seam, or to
 * re-cut through it — so a segment it carries over is never read at all.
 */
export interface Beast2SegmentRef {
  /** Elements (pairs, for a Dict) in the segment; at least one. */
  readonly count: number;
  /** Set/Dict: the segment's first key in its canonical bare encoding
   *  (`encodeBeast2FenceFor`) — a manifest entry's fence. Array: empty, and
   *  the first element is read when a seam needs it. */
  readonly fence: Uint8Array;
  /** The segment's logical size, when the caller knows it; otherwise it is
   *  read from the segment's frame when a seam after it needs it. */
  readonly logicalBytes?: number;
  /** Set/Dict: the fence of the segment that followed this one in the
   *  collection it was written in. The rule started a segment at that key
   *  after this one, so a seam where the same key follows again is decided
   *  without reading anything. */
  readonly nextFence?: Uint8Array;
  /**
   * Reads the segment.
   *
   * @returns the segment as a standalone blob holding exactly it
   */
  read(): Uint8Array | Promise<Uint8Array>;
}

/**
 * A piece of a collection, as {@link recutBeast2For} takes it: a run of
 * consecutive segments of a collection the Writer wrote, under the header the
 * re-cut writes, or elements.
 */
export type Beast2RecutPiece<T extends EastType = EastType, R extends Beast2SegmentRef = Beast2SegmentRef> =
  | { readonly segments: Iterable<R> | AsyncIterable<R> }
  | { readonly elements: Iterable<Beast2ElementOf<T>> | AsyncIterable<Beast2ElementOf<T>> };

/** Where {@link recutBeast2For} puts the whole's segments, in order. */
export interface Beast2RecutSink<R extends Beast2SegmentRef = Beast2SegmentRef> {
  /**
   * Receives a segment the re-cut wrote.
   *
   * @param segment - the segment, as a standalone blob
   */
  written(segment: Beast2Segment): void | Promise<void>;
  /**
   * Receives a segment of a piece that is a segment of the whole as it
   * stands, never read.
   *
   * @param segment - the reference it came as
   */
  carried(segment: R): void | Promise<void>;
}

/** Options accepted by {@link recutBeast2For}: those of the Writer the
 *  written segments go through. `headerPrefix` is the header the carried
 *  segments are under, when that is not the one the Writer builds for the
 *  type. */
export type Beast2RecutOptions = Beast2ElementWriterOptions;

/** What a re-cut came to. */
export type Beast2RecutStats = {
  /** The header every segment of the whole is under — what a manifest of it
   *  names. */
  header: Uint8Array;
  /** Segments carried over from the pieces. */
  carried: number;
  /** Segments written. */
  written: number;
};

/**
 * A segment that is not the one its reference describes: what a re-cut or a
 * patch raises for a segment it read and cannot take as a segment of the
 * collection — a blob of another type, of more or fewer segments than one, of
 * another count of elements, with an element that is not the bytes the Writer
 * writes for it, or with keys that are not the ones its place in the
 * collection says.
 *
 * @remarks
 * Whatever a segment's reader raises (`read`) is the caller's own and passes
 * through as it is. This is what is wrong with the bytes it answered, so a
 * caller tells a collection that is not the Writer's from a store that failed.
 */
export class Beast2SegmentError extends Error {
  /**
   * @param message - what is wrong with the segment
   */
  constructor(message: string) {
    super(message);
    this.name = "Beast2SegmentError";
  }
}

/** What a read of a segment's bytes raised, as a {@link Beast2SegmentError}
 *  in its own words: bytes a walk or a decoder refuses are not that segment. */
function segmentError(err: unknown): Beast2SegmentError {
  if (err instanceof Beast2SegmentError) return err;
  return new Beast2SegmentError(err instanceof Error ? err.message : `beast2 v5: a segment does not decode`);
}

/** Raises whatever `read` raises as a {@link Beast2SegmentError}
 *  ({@link segmentError}). */
function asSegmentError<V>(read: () => V): V {
  try {
    return read();
  } catch (err) {
    throw segmentError(err);
  }
}

/**
 * One root element as a segment holds it: its canonical bytes, the length of
 * the key at their front (a Set element's whole length, a Dict pair's key, 0
 * for an Array element), and where it starts in its segment's logical bytes.
 *
 * @internal
 */
export type Beast2SegmentElement = readonly [bytes: Uint8Array, keyLength: number, at: number];

/**
 * How a collection's root elements are read from a segment's bytes: stepped
 * over one at a time, and decoded where a reader asks for one.
 *
 * @internal
 */
export type ElementReader = {
  /**
   * Steps a reader over one root element, holding its bytes to the ones the
   * Writer writes for it (`canonical.ts`).
   *
   * @param reader - positioned at the element
   * @param ctx - a decode context whose definition table is empty
   * @returns the length of the key at the element's front: a Set element's
   *   whole length, a Dict pair's key, 0 for an Array's element
   * @throws When the bytes are not the Writer's.
   *
   * @remarks
   * An element of a type that holds a function is decoded instead: a
   * function's captures' types are known only once its IR is decoded, so
   * there is no other way past one. Such an element is held to what the
   * decoder reads.
   */
  readonly step: (reader: BufferReader, ctx: V5DecodeContext) => number;
  /** Decodes a Set's element or a Dict pair's key; `null` for an Array. */
  readonly key: V5Decoder | null;
  /** Decodes a Dict pair's value, at the end of its key, or an Array's
   *  element; `null` for a Set. */
  readonly value: V5Decoder | null;
};

/**
 * Builds the reader of a collection's root elements.
 *
 * @param typeValue - the collection type (Array/Set/Dict)
 * @returns the reader
 * @internal
 */
export function elementReaderFor(typeValue: EastTypeValue): ElementReader {
  const typeCtx = new Map<bigint, V5Decoder>();
  let key: V5Decoder | null = null;
  let value: V5Decoder | null = null;
  if (typeValue.type === "Dict") {
    key = buildV5Decoder(typeValue.value.key, typeCtx);
    value = buildV5Decoder(typeValue.value.value, typeCtx);
  } else if (typeValue.type === "Set") {
    key = buildV5Decoder(typeValue.value, typeCtx);
  } else {
    value = buildV5Decoder((typeValue as { value: EastTypeValue }).value, typeCtx);
  }
  // A type that holds a function is no data type, and no walk steps over a
  // value of it: its elements are decoded.
  if (!isDataTypeValue(typeValue)) {
    const decodeKey = key;
    const decodeValue = value;
    return {
      key,
      value,
      step: (reader, ctx) => {
        const start = reader.offset;
        decodeKey?.(reader, ctx);
        const keyLength = reader.offset - start;
        decodeValue?.(reader, ctx);
        return keyLength;
      },
    };
  }
  const walk = canonicalElementWalkerFor(typeValue);
  // The definitions of the element being walked: an element's aliasing is its
  // own, so the list is emptied at each.
  const defs: EastTypeValue[] = [];
  return {
    key,
    value,
    step: (reader) => {
      defs.length = 0;
      return walk(reader, defs);
    },
  };
}

/**
 * A segment read for a re-cut: its frame's logical bytes, and where its
 * elements lie in them.
 *
 * @internal
 */
export class SegmentContent {
  /** What an element is decoded through, placed at whichever is asked for. */
  private readonly decoding: BufferReader;

  constructor(
    /** The frame's logical bytes: the element count, then the elements. */
    private readonly logical: Uint8Array,
    /** Where the first element starts. */
    private readonly start: number,
    private readonly count: number,
    private readonly read: ElementReader,
    /** The decode context of the segment's elements, whose definition table
     *  is emptied at each: an element's aliasing is its own. */
    private readonly ctx: V5DecodeContext,
  ) {
    this.decoding = new BufferReader(logical, start);
  }

  /** The elements' canonical bytes before compression — what the cut rule
   *  measures a segment by. */
  get logicalBytes(): number {
    return this.logical.length - this.start;
  }

  /**
   * Each element's bytes, the length of its key and where it starts, in order.
   *
   * Every element is stepped over against an empty definition table and held
   * to the bytes the Writer writes for it ({@link ElementReader}), and none is
   * decoded. So an element that refers to a container outside itself — a
   * segment written before aliasing was scoped per element — fails here, and
   * so does one that decodes but that the Writer would write otherwise: a
   * varint that is not minimal, a nested container in more than one run, a
   * String that is not well-formed UTF-8. Neither is moved by byte copy into a
   * segment that would then not be the Writer's.
   *
   * @throws {Beast2SegmentError} When an element is not the Writer's bytes, or
   *   bytes are left after the last.
   */
  *elements(): Generator<Beast2SegmentElement, void> {
    const reader = new BufferReader(this.logical, this.start);
    const step = this.read.step;
    const ctx = this.ctx;
    let keyLength = 0;
    const next = (): void => {
      ctx.containers.length = 0;
      keyLength = step(reader, ctx);
    };
    for (let i = 0; i < this.count; i++) {
      const start = reader.offset;
      asSegmentError(next);
      yield [this.logical.subarray(start, reader.offset), keyLength, start];
    }
    ctx.containers.length = 0;
    if (reader.offset !== this.logical.length) {
      throw new Beast2SegmentError(`beast2 v5: ${this.logical.length - reader.offset} logical bytes after a segment's last element`);
    }
  }

  /**
   * An element's key, decoded: a Set's element, or a Dict pair's key.
   *
   * @param element - an element {@link elements} gave
   * @returns the key, decoded as the segment was read (frozen, or not)
   * @throws {TypeError} When the collection is an Array, whose elements have
   *   no keys.
   * @throws {Beast2SegmentError} When the key does not decode.
   */
  key(element: Beast2SegmentElement): unknown {
    const decode = this.read.key;
    if (decode === null) throw new TypeError("beast2 v5: an Array's elements have no keys");
    const reader = this.decoding;
    const ctx = this.ctx;
    ctx.containers.length = 0;
    reader.offset = element[2];
    try {
      return decode(reader, ctx);
    } catch (err) {
      throw segmentError(err);
    } finally {
      ctx.containers.length = 0;
    }
  }

  /**
   * An element's value, decoded: a Dict pair's value, or an Array's element.
   *
   * A walk of a segment builds no value; this is how a reader gets the one it
   * needs, when it needs it.
   *
   * @param element - an element {@link elements} gave
   * @returns the value, decoded as the segment was read (frozen, or not)
   * @throws {TypeError} When the collection is a Set, whose elements hold no
   *   value.
   * @throws {Beast2SegmentError} When the element does not decode, or decodes
   *   to another length than the walk stepped over.
   */
  value(element: Beast2SegmentElement): unknown {
    const { key, value } = this.read;
    if (value === null) throw new TypeError("beast2 v5: a Set's elements hold no value");
    const reader = this.decoding;
    const ctx = this.ctx;
    const [bytes, , at] = element;
    ctx.containers.length = 0;
    reader.offset = at;
    try {
      // The key first, against the same definition table: the pair was
      // written as one element.
      key?.(reader, ctx);
      const decoded: unknown = value(reader, ctx);
      if (reader.offset !== at + bytes.length) {
        throw new Beast2SegmentError(`beast2 v5: an element decodes to ${reader.offset - at} bytes where its segment holds ${bytes.length} for it`);
      }
      return decoded;
    } catch (err) {
      throw segmentError(err);
    } finally {
      ctx.containers.length = 0;
    }
  }
}

/**
 * Reads a segment: its standalone blob, checked to hold exactly the one
 * segment its reference describes, of the collection's type.
 *
 * @param ref - the segment
 * @param typeValue - the collection type
 * @param read - the collection's element reader ({@link elementReaderFor})
 * @param platform - what a decoded function value is given
 * @param frozen - whether the elements decode frozen
 * @param reader - who reads it, as its refusals name it: `recut` or `patch`
 * @returns the segment's content
 * @throws {Beast2SegmentError} When the blob does not read as a v5 blob, or
 *   holds another type, more or fewer segments than one, or another count of
 *   elements than the reference says. What the reference's `read` raises
 *   passes through as it is.
 * @internal
 */
export async function readSegmentContent(
  ref: Beast2SegmentRef,
  typeValue: EastTypeValue,
  read: ElementReader,
  platform: PlatformDecodeContext,
  frozen: boolean,
  reader: "recut" | "patch",
): Promise<SegmentContent> {
  const blob = await ref.read();
  return asSegmentError(() => {
    const extents = readBeast2Extents(blob);
    if (!isTypeValueEqual(extents.typeValue, typeValue)) {
      const printType = printFor(EastTypeValueType);
      throw new Beast2SegmentError(`beast2 v5: ${reader}: a segment holds ${printType(extents.typeValue)}, not ${printType(typeValue)}`);
    }
    if (extents.offsets.length !== 1 || extents.counts[0] !== ref.count) {
      const holds = extents.offsets.length === 1 ? `${extents.counts[0]} elements` : `${extents.offsets.length} segments`;
      throw new Beast2SegmentError(`beast2 v5: ${reader}: a segment's reference says ${ref.count} elements, and its blob holds ${holds}`);
    }
    const head = new BufferReader(blob, MAGIC_BYTES_V5.length);
    readTypeSection(head);
    const sourceMap = readSourceMapSectionV5(head);
    const frame = new FrameReader(blob, extents.offsets[0]!).next();
    const count = frame.readVarint();
    if (count !== ref.count) {
      throw new Beast2SegmentError(`beast2 v5: ${reader}: a segment's frame declares ${count} elements, its index ${ref.count}`);
    }
    return new SegmentContent(frame.buffer, frame.offset, count, read, { containers: [], sourceMap, frozen, ...platform });
  });
}

/**
 * One re-cut in progress: the pieces of a whole go in, in order, a segment or
 * an element at a time, and the whole's segments come out at its sink.
 *
 * @typeParam R - the segment references it is given, and carries over
 * @internal
 */
export class Recutter<R extends Beast2SegmentRef> {
  carried = 0;
  written = 0;
  private readonly keyed: boolean;
  private readonly writer: Beast2ElementWriter;
  private readonly encodeElement: (element: unknown, writer: BufferWriter) => number;
  private readonly platform: PlatformDecodeContext = buildPlatformContext();
  /** Segments the writer has written that the sink has not been given yet. */
  private readonly queue: Beast2Segment[] = [];
  /** A segment that starts where the whole starts one, held until what
   *  follows says whether the whole ends one where it ends: then it is carried
   *  over whole, and otherwise its elements join what follows. The writer's
   *  open segment is empty while one is held. */
  private pending: R | null = null;
  /** What has been read of the segments in hand, so each is read once. */
  private readonly contents = new Map<R, SegmentContent>();
  private readonly scratch = new BufferWriter();

  /**
   * @param typeValue - the collection type (Array/Set/Dict)
   * @param read - the collection's element reader ({@link elementReaderFor})
   * @param sink - where the whole's segments go, in order
   * @param options - the Writer's options for the written segments
   */
  constructor(
    private readonly typeValue: EastTypeValue,
    private readonly read: ElementReader,
    private readonly sink: Beast2RecutSink<R>,
    options: Beast2RecutOptions | undefined,
  ) {
    this.keyed = typeValue.type !== "Array";
    // The writer asks no element: one the re-cut is given is asked as it is
    // taken ({@link element}), and one it moves is written as it is stored.
    this.writer = new Beast2ElementWriter(typeValue, { segment: (segment) => { this.queue.push(segment); } }, { ...options, anyLength: true });
    this.encodeElement = elementEncoderFor(typeValue, options?.sourceMap ?? null);
  }

  /**
   * Takes the next segment of a piece.
   *
   * @param ref - the segment
   * @param continues - whether the segment before it came from the same piece,
   *   whose writer cut between them
   */
  async segment(ref: R, continues: boolean): Promise<void> {
    if (!Number.isInteger(ref.count) || ref.count < 1) {
      throw new Beast2SegmentError(`beast2 v5: recut: a segment holds at least one element, and a reference says ${ref.count}`);
    }
    const pending = this.pending;
    if (pending !== null) {
      // The whole started `pending` where its piece did, so it cuts after it
      // wherever the piece did.
      if (continues || await this.cutsAfter(pending, await this.hashInputOf(ref))) {
        await this.carry(pending);
        this.pending = ref;
        return;
      }
      this.pending = null;
      await this.dissolve(pending);
      await this.dissolve(ref);
      return;
    }
    if (this.writer.openCount === 0) {
      // The whole's first element opens its first segment.
      this.pending = ref;
      return;
    }
    if (startsSegmentAfter(this.writer.openCount, this.writer.openBytes, await this.hashInputOf(ref))) {
      this.writer.closeSegment();
      await this.drain();
      this.pending = ref;
      return;
    }
    await this.dissolve(ref);
  }

  /**
   * Takes the next element, one that is made and not one a segment holds.
   *
   * @param element - an Array or Set element, or a Dict's `[key, value]` pair
   * @throws {EastError} When the element is longer than one may be
   *   (`ELEMENT_MAX_BYTES`), which leaves the re-cut as it was.
   */
  async element(element: unknown): Promise<void> {
    // An encode that threw left its bytes behind; this one starts clean.
    this.scratch.pop();
    const keyLength = this.encodeElement(element, this.scratch);
    const bytes = this.scratch.toUint8Array();
    askElement(this.typeValue, bytes, keyLength);
    await this.encoded(bytes, keyLength);
  }

  /**
   * Takes the next element, already in its canonical bytes: encoded with
   * aliasing scoped to itself, as {@link element} encodes one. It is moved as
   * a segment holds it, so its length is not asked.
   *
   * @param bytes - the element's canonical bytes (a Dict pair's key, then its
   *   value), which the re-cut copies
   * @param keyLength - the length of the key at the front of `bytes`: a Set
   *   element's whole length, a Dict pair's key; ignored for an Array
   */
  async encoded(bytes: Uint8Array, keyLength: number): Promise<void> {
    const pending = this.pending;
    if (pending !== null) {
      this.pending = null;
      if (await this.cutsAfter(pending, this.keyed ? bytes.subarray(0, keyLength) : bytes)) await this.carry(pending);
      else await this.dissolve(pending);
    }
    this.writer.addEncoded(bytes, keyLength);
    if (this.queue.length > 0) await this.drain();
  }

  /**
   * Writes what is left and hands the last segments to the sink.
   *
   * @returns what the re-cut came to
   */
  async finish(): Promise<Beast2RecutStats> {
    const pending = this.pending;
    this.pending = null;
    // The whole's last segment holds whatever is left, so a held segment ends
    // one wherever it ends.
    if (pending !== null) await this.carry(pending);
    this.writer.finish();
    await this.drain();
    return { header: this.writer.header, carried: this.carried, written: this.written };
  }

  /** Whether the cut rule starts a segment after `held` at an element whose
   *  hash input is `hashInput`. */
  private async cutsAfter(held: R, hashInput: Uint8Array): Promise<boolean> {
    const next = held.nextFence;
    if (this.keyed && next !== undefined && next.length === hashInput.length && next.every((byte, i) => byte === hashInput[i])) {
      return true;
    }
    return startsSegmentAfter(held.count, held.logicalBytes ?? (await this.content(held)).logicalBytes, hashInput);
  }

  /** The bytes the cut rule hashes for a segment's first element: its fence
   *  for a Set or Dict, the element itself for an Array. */
  private async hashInputOf(ref: R): Promise<Uint8Array> {
    if (this.keyed) return ref.fence;
    const first = (await this.content(ref)).elements().next();
    return (first.value as Beast2SegmentElement)[0];
  }

  /** Hands a segment to the sink as it stands, after every segment written
   *  before it. */
  private async carry(ref: R): Promise<void> {
    this.writer.settle();
    await this.drain();
    this.contents.delete(ref);
    this.carried++;
    await this.sink.carried(ref);
  }

  /** Gives a segment's elements to the writer one by one: the whole does not
   *  start a segment where it starts, so the writer cuts them. */
  private async dissolve(ref: R): Promise<void> {
    const content = await this.content(ref);
    this.contents.delete(ref);
    for (const [bytes, keyLength] of content.elements()) {
      this.writer.addEncoded(bytes, keyLength);
      if (this.queue.length > 0) await this.drain();
    }
  }

  private async drain(): Promise<void> {
    while (this.queue.length > 0) {
      this.written++;
      await this.sink.written(this.queue.shift()!);
    }
  }

  /** Reads a segment once ({@link readSegmentContent}). */
  private async content(ref: R): Promise<SegmentContent> {
    const held = this.contents.get(ref);
    if (held !== undefined) return held;
    const content = await readSegmentContent(ref, this.typeValue, this.read, this.platform, false, "recut");
    this.contents.set(ref, content);
    return content;
  }
}

/**
 * Builds a re-cut: `recut(pieces, sink)` writes the canonical whole of a
 * collection given as pieces in order, segment by segment.
 *
 * A piece is either a run of consecutive segments of a collection the Writer
 * wrote — given by reference, and read only where the re-cut must look inside
 * one — or elements. A segment of a piece that is a segment of the whole is
 * carried over as it came; everything else is written, cut by the rule. The
 * segments are exactly those the Writer writes for the whole value, so an edit
 * is a re-cut of the edited elements between the segments around them, and
 * costs what the edit touched plus at most a segment or two each side.
 *
 * @param type - the collection type (Array/Set/Dict)
 * @param options - the Writer's options for the written segments; its
 *   `headerPrefix` is the header the carried segments are under
 * @returns a function taking the pieces, in order, and the sink the whole's
 *   segments go to, and resolving to what the re-cut came to
 * @throws {TypeError} When `type` is not an Array, Set or Dict type.
 *
 * @remarks
 * The pieces' segments must be the Writer's own — cut by the current rule,
 * with aliasing scoped per element and the same codec — or they are carried
 * over as something the Writer would not write; a collection stored some other
 * way is given as its elements. A segment the re-cut reads is held to that,
 * element by element: each is stepped over as the bytes the Writer writes for
 * it, never decoded, and one that is not rejects the re-cut with a
 * {@link Beast2SegmentError}. Elements in one piece must ascend in East
 * order (a Set's elements, a Dict's keys), which the re-cut checks; the order
 * across pieces is the caller's. The returned function rejects, having written
 * part of the whole, when a piece is out of order, a segment's blob is not the
 * one segment its reference describes, or the sink rejects; and, with an
 * `EastError`, when an element of a piece given as elements is longer than one
 * may be (`ELEMENT_MAX_BYTES`). A longer element a segment holds already is
 * moved with the rest.
 *
 * @example
 * ```ts
 * const type = ArrayType(IntegerType);
 * const blob = encodeBeast2PagedFor(type)(values);
 * const extents = readBeast2Extents(blob);
 * const segments = extents.counts.map((count, i) => ({
 *   count,
 *   fence: new Uint8Array(0),
 *   read: () => carveBeast2(blob, i, i + 1, extents),
 * }));
 * const parts: Uint8Array[] = [];
 * await recutBeast2For(type)([{ segments }, { elements: [42n] }], {
 *   written: (segment) => { parts.push(segment.blob); },
 *   carried: (segment) => { parts.push(segment.read() as Uint8Array); },
 * });
 * spliceBeast2(parts);  // encodeBeast2PagedFor(type)([...values, 42n])
 * ```
 */
export function recutBeast2For<T extends EastType, R extends Beast2SegmentRef = Beast2SegmentRef>(
  type: T | EastTypeValue,
  options?: Beast2RecutOptions,
): (pieces: Iterable<Beast2RecutPiece<T, R>> | AsyncIterable<Beast2RecutPiece<T, R>>, sink: Beast2RecutSink<R>) => Promise<Beast2RecutStats> {
  const typeValue = asTypeValue(type);
  if (!isSegmentedRoot(typeValue)) {
    throw new TypeError(`beast2 v5: recut addresses Array, Set or Dict values, not ${typeValue.type}`);
  }
  const read = elementReaderFor(typeValue);
  const dict = typeValue.type === "Dict";
  const keyType: EastTypeValue | null = typeValue.type === "Array" ? null
    : dict ? (typeValue as { value: { key: EastTypeValue } }).value.key : (typeValue as { value: EastTypeValue }).value;
  const cmp = keyType === null ? null : compareFor(keyType) as (a: unknown, b: unknown) => number;
  const printKey = keyType === null ? null : printFor(keyType);

  return async (pieces, sink) => {
    const recut = new Recutter<R>(typeValue, read, sink, options);
    for await (const piece of pieces) {
      if ("segments" in piece) {
        let continues = false;
        for await (const segment of piece.segments) {
          await recut.segment(segment, continues);
          continues = true;
        }
        continue;
      }
      let prev: unknown;
      let has = false;
      for await (const element of piece.elements) {
        if (cmp !== null) {
          const key = dict ? (element as [unknown, unknown])[0] : element;
          if (has && cmp(prev, key) >= 0) {
            const noun = dict ? "Dict keys" : "Set elements";
            throw new Error(`beast2 v5: recut: a piece's ${noun} must ascend strictly in East order, and ${printKey!(key)} follows ${printKey!(prev)}`);
          }
          prev = key;
          has = true;
        }
        await recut.element(element);
      }
    }
    return recut.finish();
  };
}
