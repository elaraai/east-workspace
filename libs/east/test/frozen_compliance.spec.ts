/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Frozen task inputs (#539) — the shared cross-runtime semantics, as East
 * code replayed by every runtime's compliance harness.
 *
 * Frozen values enter East through the `freeze*` test platform functions.
 * Each runtime's harness implements them as an encode + frozen decode
 * through its own beast2 path, so the fixtures exercise the real frozen
 * construction everywhere: TS below via
 * `decodeBeast2For(type, { frozen: true })`, east-c via
 * `east_beast2_decode_full(..., frozen)`, east-py via the east-c bridge.
 *
 * The pinned contract: mutating a frozen value throws the uniform runtime
 * error naming the copy-first remedy; frozen collections (incl. Vector and
 * Matrix) are value types under `Is` while mutable and mixed operands keep
 * identity semantics; `Ref` remains an identity cell; equality, ordering,
 * printing and encoding are identical to the mutable twin. A function is frozen
 * with what it captured: it runs, and says so where it assigns a variable that
 * it captured.
 */

import { describeEast as describe, assertEast as assert } from "./platforms.spec.js";
import {
  East, encodeBeast2For, decodeBeast2For, ref, some,
  ArrayType, SetType, DictType, StructType, RefType, VectorType, MatrixType, OptionType,
  FunctionType, IntegerType, FloatType, StringType, BlobType,
  type EastType, type ValueTypeOf,
} from "../src/index.js";

const Arr = ArrayType(IntegerType);
const Tags = SetType(StringType);
const Row = StructType({ id: IntegerType, xs: ArrayType(FloatType) });
const Table = DictType(StringType, Row);
const Cell = RefType(IntegerType);
const Vec = VectorType(FloatType);
const Mat = MatrixType(IntegerType);
const Step = FunctionType([], IntegerType);

// The freeze capability, declared per fixture type so every runtime's
// harness mirrors plain monomorphic signatures.
const freezeArray = East.platform("freezeArray", [Arr], Arr);
const freezeSet = East.platform("freezeSet", [Tags], Tags);
const freezeDict = East.platform("freezeDict", [Table], Table);
const freezeRef = East.platform("freezeRef", [Cell], Cell);
const freezeVector = East.platform("freezeVector", [Vec], Vec);
const freezeMatrix = East.platform("freezeMatrix", [Mat], Mat);
const freezeFunction = East.platform("freezeFunction", [Step], Step);

function freezeVia<T extends EastType>(type: T): (x: ValueTypeOf<T>) => ValueTypeOf<T> {
  const encode = encodeBeast2For(type);
  const decode = decodeBeast2For(type, { frozen: true });
  return (x) => decode(encode(x));
}

const extraPlatform = [
  freezeArray.implement(freezeVia(Arr)),
  freezeSet.implement(freezeVia(Tags)),
  freezeDict.implement(freezeVia(Table)),
  freezeRef.implement(freezeVia(Cell)),
  freezeVector.implement(freezeVia(Vec)),
  freezeMatrix.implement(freezeVia(Mat)),
  freezeFunction.implement(freezeVia(Step)),
];

const FROZEN = /cannot mutate a frozen value/;

/** What a function can capture and then change. */
const CAPTURED = ["a variable", "an array", "a set", "a dict", "a ref", "a struct's array", "an option's array", "another function"] as const;
const Holding = StructType({
  add: FunctionType([IntegerType], IntegerType),
  /** For each of {@link CAPTURED}, a function that adds one to the one it holds there, and gives the two. */
  change: DictType(StringType, Step),
  vector: FunctionType([], Vec),
});
const Holdings = DictType(StringType, Holding);

const holding = East.compile(East.function([IntegerType], Holding, ($, one) => {
  const variable = $.let(one);
  const inner = $.let(one);
  const array = $.const([1n], Arr);
  const set = $.const(new Set(["a"]), Tags);
  const dict = $.const(new Map([["a", { id: 1n, xs: [] }]]), Table);
  const cell = $.const(ref(1n), Cell);
  const row = $.const({ id: 1n, xs: [1.5] }, Row);
  const option = $.const(some([1n]), OptionType(Arr));
  const vector = $.const(East.Vector.fromArray([1.5]));
  const assigns = $.const(East.function([], IntegerType, ($) => { $.assign(inner, inner.add(1n)); return inner; }));
  const change = $.let(new Map(), DictType(StringType, Step));
  $(change.insert("a variable", East.function([], IntegerType, ($) => { $.assign(variable, variable.add(1n)); return variable; })));
  $(change.insert("an array", East.function([], IntegerType, ($) => { $(array.pushLast(2n)); return array.size(); })));
  $(change.insert("a set", East.function([], IntegerType, ($) => { $(set.insert("b")); return set.size(); })));
  $(change.insert("a dict", East.function([], IntegerType, ($) => { $(dict.insert("b", { id: 2n, xs: [] })); return dict.size(); })));
  $(change.insert("a ref", East.function([], IntegerType, ($) => { $(cell.update(one.add(1n))); return cell.get(); })));
  $(change.insert("a struct's array", East.function([], IntegerType, ($) => { $(row.xs.pushLast(2.5)); return row.xs.size(); })));
  $(change.insert("an option's array", East.function([], IntegerType, ($) => { $(option.unwrap("some").pushLast(2n)); return option.unwrap("some").size(); })));
  $(change.insert("another function", East.function([], IntegerType, () => assigns())));
  return { add: East.function([IntegerType], IntegerType, (_$, x) => x.add(one)), change, vector: East.function([], Vec, () => vector) };
}), []);

/** One holding, in the bytes of each version that a reader opens. */
const HOLDING_BYTES = {
  5: encodeBeast2For(Holdings)(new Map([["a", holding(1n)]])),
  4: encodeBeast2For(Holdings, { version: 4 })(new Map([["a", holding(1n)]])),
};

describe("Frozen", (test) => {
  test("frozen array mutations throw; the mutable twin accepts them", $ => {
    const a = $.let([1n, 2n], Arr);
    const f = $.let(freezeArray(a));
    $(assert.throws(f.pushLast(3n), FROZEN));
    $(assert.throws(f.popLast(), FROZEN));
    $(assert.throws(f.update(0n, 9n), FROZEN));
    $(assert.throws(f.clear(), FROZEN));
    $(a.pushLast(3n));
    $(assert.equal(a, [1n, 2n, 3n]));
    $(assert.equal(f, [1n, 2n]));
  });

  test("copying a frozen array yields a mutable scratch value", $ => {
    const f = $.let(freezeArray([1n, 2n]));
    const scratch = $.let(f.copy());
    $(scratch.pushLast(3n));
    $(assert.equal(scratch, [1n, 2n, 3n]));
    $(assert.equal(f, [1n, 2n]));
  });

  test("frozen set mutations throw; reads still serve", $ => {
    const f = $.let(freezeSet(new Set(["a", "b"])));
    $(assert.throws(f.insert("z"), FROZEN));
    $(assert.throws(f.delete("a"), FROZEN));
    $(assert.throws(f.clear(), FROZEN));
    $(assert.equal(f.has("a"), true));
    $(assert.equal(f.size(), 2n));
  });

  test("frozen dict mutations throw, including through a read-out element", $ => {
    const d = $.let(new Map([["a", { id: 1n, xs: [1.5] }]]), Table);
    const f = $.let(freezeDict(d));
    $(assert.throws(f.insert("z", { id: 9n, xs: [] }), FROZEN));
    $(assert.throws(f.update("a", { id: 9n, xs: [] }), FROZEN));
    $(assert.throws(f.delete("a"), FROZEN));
    $(assert.throws(f.clear(), FROZEN));
    // The nested array read out of a frozen dict is itself frozen.
    $(assert.throws(f.get("a").xs.pushLast(9.0), FROZEN));
    // The mutable twin accepts the same nested write.
    $(d.get("a").xs.pushLast(9.0));
    $(assert.equal(d.get("a").xs.size(), 2n));
    $(assert.equal(f.get("a").xs.size(), 1n));
  });

  test("frozen ref assignment throws", $ => {
    const f = $.let(freezeRef(East.value(ref(1n), Cell)));
    $(assert.throws(f.update(East.value(2n)), FROZEN));
    $(assert.equal(f.get(), 1n));
  });

  test("a frozen function reads what it captured, and assigns none of it; the mutable twin does", $ => {
    // Each made in a block of its own: two functions that share a variable are not under test here.
    const make = $.const(East.function([IntegerType], StructType({ read: Step, assign: Step }), ($, from) => {
      const kept = $.let(from);
      const moved = $.let(from);
      const read = $.const(East.function([], IntegerType, (_$) => kept));
      const assign = $.const(East.function([], IntegerType, ($) => { $.assign(moved, 5n); return moved; }));
      return { read, assign };
    }));
    const made = $.const(make(1n));
    const read = $.const(freezeFunction(made.read));
    const assign = $.const(freezeFunction(made.assign));
    $(assert.equal(read(), 1n));
    $(assert.throws(assign(), /cannot assign a variable that a frozen function captured/));
    $(assert.equal(made.assign(), 5n));
  });

  for (const [version, bytes] of Object.entries(HOLDING_BYTES)) {
    test(`a function in a version ${version} blob that was opened runs, and is frozen with whatever it captured; in one that was decoded it is not`, $ => {
      const blob = $.const(bytes, BlobType);
      const opened = $.const(blob.openBeast(Holdings).get("a"));
      const decoded = $.const(blob.decodeBeast(Holdings, 'v2').get("a"));
      $(assert.equal(opened.add(10n), 11n));
      $(assert.equal(decoded.add(10n), 11n));
      for (const kind of CAPTURED) {
        $(assert.throws(opened.change.get(kind)(), /task inputs are immutable/));
        $(assert.equal(decoded.change.get(kind)(), 2n));
      }
    });

    // Nothing changes a Vector in place: a frozen one is a value under `Is`.
    test(`a Vector that a function in a version ${version} blob captured is a value under Is where the blob was opened, and itself where it was decoded`, $ => {
      const blob = $.const(bytes, BlobType);
      $(assert.equal(East.is(blob.openBeast(Holdings).get("a").vector(), blob.openBeast(Holdings).get("a").vector()), true));
      $(assert.equal(East.is(blob.decodeBeast(Holdings, 'v2').get("a").vector(), blob.decodeBeast(Holdings, 'v2').get("a").vector()), false));
    });
  }

  test("Is on two frozen collections is deep value equality", $ => {
    const a = $.let([1n, 2n], Arr);
    const f1 = $.let(freezeArray(a));
    const f2 = $.let(freezeArray(a));
    $(assert.is(f1, f1));
    // Two separate freezes are distinct objects but equal values.
    $(assert.is(f1, f2));
    $(assert.equal(East.is(f1, freezeArray([9n])), false));
  });

  test("Is keeps identity semantics for mutable and mixed operands", $ => {
    const a = $.let([1n, 2n], Arr);
    const b = $.let([1n, 2n], Arr);
    const f = $.let(freezeArray(a));
    $(assert.is(a, a));
    $(assert.equal(East.is(a, b), false));
    $(assert.equal(East.is(f, a), false));
  });

  test("Is recurses into nested frozen containers by value", $ => {
    const d = $.let(new Map([["a", { id: 1n, xs: [1.5, 2.5] }]]), Table);
    const f1 = $.let(freezeDict(d));
    const f2 = $.let(freezeDict(d));
    $(assert.is(f1, f2));
    // Rows read out of two distinct frozen decodes compare by value too —
    // struct Is recurses field-wise into the frozen nested arrays.
    $(assert.is(f1.get("a"), f2.get("a")));
  });

  test("frozen Vector and Matrix are value types under Is", $ => {
    const v = $.let(East.Vector.fromArray([1.5, 2.5]));
    const fv1 = $.let(freezeVector(v));
    const fv2 = $.let(freezeVector(v));
    $(assert.is(fv1, fv2));
    $(assert.equal(East.is(v, fv1), false));
    $(assert.equal(East.is(fv1, freezeVector(East.Vector.fromArray([9.0]))), false));

    const m = $.let(East.Matrix.fromArray([[1n, 2n], [3n, 4n]]));
    const fm1 = $.let(freezeMatrix(m));
    const fm2 = $.let(freezeMatrix(m));
    $(assert.is(fm1, fm2));
    $(assert.equal(East.is(m, fm1), false));
  });

  test("a frozen Ref stays an identity cell under Is", $ => {
    const r = $.let(East.value(ref(1n), Cell));
    const f1 = $.let(freezeRef(r));
    const f2 = $.let(freezeRef(r));
    $(assert.is(f1, f1));
    $(assert.equal(East.is(f1, f2), false));
  });

  test("equality, ordering, printing and encoding match the mutable twin", $ => {
    const d = $.let(new Map([
      ["a", { id: 1n, xs: [1.5] }],
      ["b", { id: 2n, xs: [] }],
    ]), Table);
    const f = $.let(freezeDict(d));
    $(assert.equal(f, d));
    $(assert.equal(East.less(f, d), false));
    $(assert.equal(East.less(d, f), false));
    $(assert.equal(East.print(f), East.print(d)));
    $(assert.equal(East.Blob.encodeBeast(f, 'v2'), East.Blob.encodeBeast(d, 'v2')));
  });

  test("frozen collections keep serving reads and iteration", $ => {
    const f = $.let(freezeDict(new Map([
      ["a", { id: 1n, xs: [1.0, 2.0] }],
      ["b", { id: 2n, xs: [3.0] }],
    ])));
    const total = $.let(0.0, FloatType);
    $.for(f, (inner$, row) => {
      inner$.assign(total, total.add(row.xs.reduce((_$, acc, x) => acc.add(x), 0.0)));
    });
    $(assert.equal(total, 6.0));
    $(assert.equal(f.get("b").id, 2n));
    $(assert.equal(f.keys().has("a"), true));
  });
}, { extraPlatform });
