/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A blob's logical size, read from its frame headers: what its value stream
 * inflates to, whatever its frames are compressed to, and the bound a reader
 * of another's blob checks before it decodes one.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { ArrayType, IntegerType, StringType, StructType } from "../../../types.js";
import { encodeBeast2For, readBeast2LogicalBytes } from "../index.js";
import { FOOTER_MAGIC_V5 } from "./codec.js";

const RowType = StructType({ name: StringType, rank: IntegerType });

describe("readBeast2LogicalBytes", () => {
  test("counts what a deflated value inflates to, the same as its uncompressed encoding", () => {
    const value = { name: "x".repeat(1_000_000), rank: 7n };
    const deflated = encodeBeast2For(RowType)(value);
    const raw = encodeBeast2For(RowType, { codec: "none" })(value);
    assert.ok(deflated.length < 20_000, `a run of one letter deflates to little: ${deflated.length} bytes`);
    assert.ok(readBeast2LogicalBytes(deflated) > 1_000_000, "its logical size holds the whole string");
    assert.equal(readBeast2LogicalBytes(deflated), readBeast2LogicalBytes(raw));
    assert.ok(readBeast2LogicalBytes(raw) < raw.length, "an uncompressed frame's logical bytes are its payload, not the header");
  });

  test("refuses a blob that carries an index footer: its sizes are its extents\', and the footer is the sender\'s", () => {
    const rows = Array.from({ length: 500 }, (_, i) => ({ name: `row-${i}`, rank: BigInt(i) }));
    const indexed = encodeBeast2For(ArrayType(RowType), { index: true })(rows);
    assert.throws(() => readBeast2LogicalBytes(indexed), /carries an index footer/);

    // A whole value with a minimal index section and a footer naming it
    // appended: flags 0, no segments. A walk that stopped where the footer
    // says would count nothing past it.
    const body = encodeBeast2For(RowType)({ name: "x".repeat(100_000), rank: 1n });
    const footer = new Uint8Array(16);
    let offset = body.length;
    for (let i = 0; i < 8; i++) { footer[i] = offset % 256; offset = Math.floor(offset / 256); }
    footer.set(FOOTER_MAGIC_V5, 8);
    const forged = new Uint8Array([...body, 0x00, 0x00, ...footer]);
    assert.throws(() => readBeast2LogicalBytes(forged), /carries an index footer/);
  });

  test("counts every byte after the header as a frame, refusing bytes that are no frame and a frame running past the data", () => {
    const body = encodeBeast2For(RowType)({ name: "y".repeat(10_000), rank: 2n });
    assert.throws(() => readBeast2LogicalBytes(new Uint8Array([...body, 0x07])), /the bytes at offset \d+ are no frame/);
    assert.throws(() => readBeast2LogicalBytes(new Uint8Array([...body, 0x00, 0x05, 0x05, 0x01])), /are no frame/);
    // A second whole frame after the first is a frame, and is counted.
    const extra = new Uint8Array([...body, 0x00, 0x03, 0x03, 0x01, 0x02, 0x03]);
    assert.equal(readBeast2LogicalBytes(extra), readBeast2LogicalBytes(body) + 3);
  });

  test("a v4 blob's logical size is its length", () => {
    const blob = encodeBeast2For(RowType, { version: 4 })({ name: "a", rank: 1n });
    assert.equal(readBeast2LogicalBytes(blob), blob.length);
  });

  test("refuses what is not a beast2 blob, and a truncated one", () => {
    assert.throws(() => readBeast2LogicalBytes(new TextEncoder().encode('{"queries":[]}')), /not a beast2 container/);
    assert.throws(() => readBeast2LogicalBytes(new Uint8Array(3)), /too short/);
    const blob = encodeBeast2For(RowType)({ name: "y".repeat(10_000), rank: 2n });
    assert.throws(() => readBeast2LogicalBytes(blob.subarray(0, blob.length - 5)), /are no frame: .*truncated/);
  });
});
