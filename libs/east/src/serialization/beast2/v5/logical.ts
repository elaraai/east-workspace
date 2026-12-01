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
import { MAGIC_BYTES_V5, readIndex, readSourceMapSectionV5 } from "./codec.js";
import { readFrameHeader } from "./frames.js";
import { readU64LE } from "./range.js";
import { readTypeSection } from "./type-section.js";

/**
 * Reads the logical size of a beast2 blob's value: the bytes its value stream
 * holds once every frame is inflated, without inflating any.
 *
 * @remarks
 * A v5 blob's value stream is a run of frames, each of whose headers declares
 * the logical bytes it inflates to, and a decoder inflates each frame to
 * exactly that, so their sum bounds what a decode of the blob holds. This walks
 * the frames' headers from the end of the header sections to the end of the
 * value stream — the blob's end, or the index of a blob that carries one —
 * and sums the lengths they declare. A v4 blob is never compressed: its
 * logical size is its own length.
 *
 * @param data - the blob
 * @returns the bytes its value stream holds once inflated
 * @throws {Error} When the data is not a beast2 container, or its header or a
 *   frame header is malformed or runs past the end of the data.
 *
 * @example
 * ```ts
 * if (readBeast2LogicalBytes(body) > cap) throw new Error("too large");
 * const value = decodeBeast2For(type)(body);
 * ```
 */
export function readBeast2LogicalBytes(data: Uint8Array): number {
  if (data.length < 8) {
    throw new Error(`Data too short for Beast2 format: ${data.length} bytes`);
  }
  for (let i = 0; i < 7; i++) {
    if (data[i] !== MAGIC_BYTES_V5[i]) throw new Error(`beast2: not a beast2 container (magic differs at offset ${i})`);
  }
  if (data[7] === 0x04) return data.length;
  if (data[7] !== 0x05) throw new Error(`Unknown Beast2 version: 0x${data[7]!.toString(16)}`);

  const reader = new BufferReader(data, MAGIC_BYTES_V5.length);
  readTypeSection(reader);
  readSourceMapSectionV5(reader);
  // A blob that carries an index ends its value stream where the index starts.
  const end = readIndex(data) === null ? data.length : readU64LE(data, data.length - 16);
  let logical = 0;
  for (let at = reader.offset; at < end;) {
    const header = readFrameHeader(data, at);
    if (header.endOffset > end) {
      throw new Error(`beast2 v5: frame at offset ${at} runs past the end of the value stream (${end})`);
    }
    logical += header.uncompressedLen;
    at = header.endOffset;
  }
  return logical;
}
