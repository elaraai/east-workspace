/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Which case a beast2 blob's root variant holds, read from the first bytes of
 * its value: what tells a record's patch that names the rows it changes from
 * one that replaces them all, whatever number of rows either holds.
 */

import { BufferReader } from "../../binary-utils.js";
import { decodeLimitsOf, type Beast2DecodeLimits } from "../shared.js";
import { MAGIC_BYTES_V5, readSourceMapSectionV5 } from "./codec.js";
import { FrameReader, openFramePrefix } from "./frames.js";
import { readTypeSection } from "./type-section.js";

/** The bytes of the value's first frame inflated to find its first one: more
 *  than a deflated block's tables take. */
const PROBE_BYTES = 4096;

/**
 * Reads which case a beast2 blob's root variant holds, and nothing of the
 * case's value.
 *
 * @remarks
 * A variant is written as its case and then the case's value, so the first
 * bytes of the value stream tell it. A deflated frame is inflated as far as
 * holds them where the runtime can inflate a part of one, and whole where it
 * cannot, as in a browser. No value is decoded either way.
 *
 * @param data - the blob
 * @param limits - the limits the type section is read under; none when left out
 * @returns the case's name, or `null` for a v4 blob, whose value is not looked for
 * @throws {Error} When the data is not a beast2 container, its root is no
 *   variant, or its first bytes name no case of it.
 * @throws {Beast2LimitError} When its type section holds more than the limits allow.
 *
 * @example
 * ```ts
 * // A patch of a Dict: "unchanged", "patch" or "replace"
 * const named = readBeast2RootCase(encodeBeast2For(PatchType(RowsType))(patch)) === "patch";
 * ```
 */
export function readBeast2RootCase(data: Uint8Array, limits?: Beast2DecodeLimits): string | null {
  for (let i = 0; i < 7; i++) {
    if (data[i] !== MAGIC_BYTES_V5[i]) throw new Error(`beast2: not a beast2 container (magic differs at offset ${i})`);
  }
  if (data[7] === 0x04) return null;
  if (data[7] !== MAGIC_BYTES_V5[7]) throw new Error(`Unknown Beast2 version: ${data[7] === undefined ? "none" : `0x${data[7].toString(16)}`}`);

  const bounds = decodeLimitsOf(limits === undefined ? undefined : { limits });
  const reader = new BufferReader(data, MAGIC_BYTES_V5.length);
  const { rootType } = readTypeSection(reader, bounds?.maxTypeSectionBytes);
  if (rootType.type !== "Variant") throw new Error(`beast2 v5: the blob's root is ${rootType.type}, and no variant`);
  readSourceMapSectionV5(reader);

  let value = openFramePrefix(data.subarray(reader.offset, reader.offset + PROBE_BYTES));
  if (value === null || value.offset >= value.buffer.length) value = new FrameReader(data, reader.offset).next();
  const index = value.readVarint();
  const held = rootType.value[index];
  if (held === undefined) throw new Error(`Invalid variant tag ${index}`);
  return held.name;
}
