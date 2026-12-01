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

  test("ends the value stream where a blob's index starts", () => {
    const rows = Array.from({ length: 500 }, (_, i) => ({ name: `row-${i}`, rank: BigInt(i) }));
    const type = ArrayType(RowType);
    const indexed = encodeBeast2For(type, { index: true })(rows);
    const plain = encodeBeast2For(type)(rows);
    assert.equal(readBeast2LogicalBytes(indexed), readBeast2LogicalBytes(plain));
  });

  test("a v4 blob's logical size is its length", () => {
    const blob = encodeBeast2For(RowType, { version: 4 })({ name: "a", rank: 1n });
    assert.equal(readBeast2LogicalBytes(blob), blob.length);
  });

  test("refuses what is not a beast2 blob, and a truncated one", () => {
    assert.throws(() => readBeast2LogicalBytes(new TextEncoder().encode('{"queries":[]}')), /not a beast2 container/);
    assert.throws(() => readBeast2LogicalBytes(new Uint8Array(3)), /too short/);
    const blob = encodeBeast2For(RowType)({ name: "y".repeat(10_000), rank: 2n });
    assert.throws(() => readBeast2LogicalBytes(blob.subarray(0, blob.length - 5)), /truncated|past the end/);
  });
});
