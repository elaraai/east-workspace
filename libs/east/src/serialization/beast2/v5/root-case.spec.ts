/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The case a blob's root variant holds, told by the first bytes of its value:
 * the same as a decode finds, and found without reading the rest.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { DictType, IntegerType, NullType, StringType, StructType, VariantType } from "../../../types.js";
import { PatchType } from "../../../patch/type_of_patch.js";
import { diffFor } from "../../../patch/diff.js";
import { SortedMap } from "../../../containers/sortedmap.js";
import { variant } from "../../../containers/variant.js";
import { compareFor } from "../../../comparison.js";
import { encodeBeast2For } from "../index.js";
import { Beast2LimitError } from "../shared.js";
import { readBeast2RootCase } from "./root-case.js";

const RowType = StructType({ name: StringType, rank: IntegerType });
const RowsType = DictType(IntegerType, RowType);
const rowsOf = (count: number, rank = 0n): SortedMap<bigint, { name: string; rank: bigint }> =>
  new SortedMap(Array.from({ length: count }, (_, i) => [BigInt(i), { name: `row ${(i * 48_271) % 65_537}`, rank }]), compareFor(IntegerType));

describe("readBeast2RootCase", () => {
  test("names the case of a patch, of any size and either codec", () => {
    const encoded = { deflate: encodeBeast2For(PatchType(RowsType)), none: encodeBeast2For(PatchType(RowsType), { codec: "none" }) };
    const diff = diffFor(RowsType);
    for (const [codec, encode] of Object.entries(encoded)) {
      for (const count of [1, 20, 20_000]) {
        assert.equal(readBeast2RootCase(encode(diff(rowsOf(count), rowsOf(count, 1n)))), "patch", `${codec}, ${count} rows changed`);
        assert.equal(readBeast2RootCase(encode(variant("replace", { before: rowsOf(count), after: rowsOf(0) }))), "replace", `${codec}, ${count} rows replaced`);
      }
      assert.equal(readBeast2RootCase(encode(diff(rowsOf(20), rowsOf(20)))), "unchanged", codec);
    }
  });

  test("names each case of a variant with more of them than one byte tells", () => {
    const names = Array.from({ length: 200 }, (_, i) => `case_${String(i).padStart(3, "0")}`);
    const type = VariantType(Object.fromEntries(names.map((name) => [name, NullType])) as Record<string, typeof NullType>);
    const encode = encodeBeast2For(type);
    for (const name of names) assert.equal(readBeast2RootCase(encode(variant(name, null))), name);
  });

  test("reads the start of a deflated value and nothing past it", () => {
    const patch = encodeBeast2For(PatchType(RowsType))(diffFor(RowsType)(rowsOf(20_000), rowsOf(20_000, 1n)));
    assert.ok(patch.length > 20_000, `${patch.length} bytes`);
    const damaged = Uint8Array.from(patch);
    damaged.fill(0xff, damaged.length >> 1);
    assert.equal(readBeast2RootCase(damaged), "patch", "its second half is never inflated");
  });

  test("tells nothing of a v4 blob", () => {
    assert.equal(readBeast2RootCase(encodeBeast2For(PatchType(RowsType), { version: 4 })(variant("unchanged", null))), null);
  });

  test("refuses a root that is no variant, a case there is none of, what is no beast2 blob, and a type section past its limit", () => {
    assert.throws(() => readBeast2RootCase(encodeBeast2For(RowsType)(rowsOf(3))), /the blob's root is Dict, and no variant/);
    const none = encodeBeast2For(PatchType(RowsType), { codec: "none" })(variant("unchanged", null));
    const other = Uint8Array.from(none);
    other[other.length - 1] = 0x07;
    assert.throws(() => readBeast2RootCase(other), /Invalid variant tag 7/);
    assert.throws(() => readBeast2RootCase(none.subarray(0, none.length - 4)), /truncated value stream/);
    assert.throws(() => readBeast2RootCase(new TextEncoder().encode('{"type":"patch"}')), /not a beast2 container/);
    assert.throws(() => readBeast2RootCase(none.subarray(0, 7)), /Unknown Beast2 version: none/);
    assert.throws(() => readBeast2RootCase(none, { maxTypeSectionBytes: 4 }), (err: unknown) => err instanceof Beast2LimitError && err.limit === "maxTypeSectionBytes");
  });
});
