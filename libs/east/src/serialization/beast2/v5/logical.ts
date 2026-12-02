/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * How many bytes a beast2 blob's value decodes from once its frames are
 * inflated, read from the frame headers alone: what a reader that takes a blob
 * from someone else bounds before it decodes, since a deflate frame of a few
 * kilobytes may declare up to a gibibyte.
 */

import { BufferReader } from "../../binary-utils.js";
import { decodeLimitsOf, type Beast2DecodeLimits } from "../shared.js";
import { FOOTER_MAGIC_V5, MAGIC_BYTES_V5, readSourceMapSectionV5 } from "./codec.js";
import { readFrameHeader } from "./frames.js";
import { readTypeSection } from "./type-section.js";

/**
 * Reads the logical size of a beast2 blob's value: the bytes its frames hold
 * once inflated, without inflating any.
 *
 * @remarks
 * Every byte of a v5 blob after its header sections must be a frame: the walk
 * reads each frame's header from the end of the header sections, each frame
 * ending inside the data and the last exactly at its end, and sums the logical
 * lengths they declare. A decoder reads its frames in order from the same
 * place, and inflates each to exactly the length its header declares, so no
 * decode of the blob can inflate a frame the sum did not count: the sum bounds
 * what a decode holds, whatever the blob's sender wrote.
 *
 * A blob that carries an index footer is refused: the footer is the sender's
 * to write, and a walk that stopped where it says could leave a frame
 * uncounted. An indexed collection's sizes are its extents'
 * (`readBeast2Extents`, `readBeast2SegmentLogicalBytes`). A v4 blob is never
 * compressed: its logical size is its own length.
 *
 * The walk reads the header's sections as a decode does, so a reader that
 * decodes the blob under limits gives the walk the same ones: its type section
 * is then held to `maxTypeSectionBytes` and read as such a decode reads it,
 * keeping nothing ({@link Beast2DecodeLimits}).
 *
 * @param data - the blob
 * @param limits - the limits the reader decodes the blob under; none when left out
 * @returns the bytes its frames hold once inflated
 * @throws {Error} When the data is not a beast2 container, carries an index
 *   footer, or its header, a frame header or a frame's extent is malformed — a
 *   frame running past the data, or bytes after the header that are no frame.
 * @throws {Beast2LimitError} When its type section holds more than the limits allow.
 *
 * @example
 * ```ts
 * if (readBeast2LogicalBytes(body) > cap) throw new Error("too large");
 * const value = decodeBeast2For(type)(body);
 * ```
 */
export function readBeast2LogicalBytes(data: Uint8Array, limits?: Beast2DecodeLimits): number {
  if (data.length < 8) {
    throw new Error(`Data too short for Beast2 format: ${data.length} bytes`);
  }
  for (let i = 0; i < 7; i++) {
    if (data[i] !== MAGIC_BYTES_V5[i]) throw new Error(`beast2: not a beast2 container (magic differs at offset ${i})`);
  }
  if (data[7] === 0x04) return data.length;
  if (data[7] !== 0x05) throw new Error(`Unknown Beast2 version: 0x${data[7]!.toString(16)}`);
  if (data.length >= 16 && FOOTER_MAGIC_V5.every((byte, i) => data[data.length - 8 + i] === byte)) {
    throw new Error("beast2 v5: the blob carries an index footer; a blob's logical size is read from its frames alone — an indexed collection's from its extents");
  }

  const bounds = decodeLimitsOf(limits === undefined ? undefined : { limits });
  const reader = new BufferReader(data, MAGIC_BYTES_V5.length);
  readTypeSection(reader, bounds?.maxTypeSectionBytes);
  readSourceMapSectionV5(reader);
  let logical = 0;
  for (let at = reader.offset; at < data.length;) {
    let header: ReturnType<typeof readFrameHeader>;
    try {
      header = readFrameHeader(data, at);
    } catch (err) {
      throw new Error(`beast2 v5: the bytes at offset ${at} are no frame: ${err instanceof Error ? err.message : String(err)}`);
    }
    logical += header.uncompressedLen;
    at = header.endOffset;
  }
  return logical;
}
