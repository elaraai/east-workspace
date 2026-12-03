/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { describeEast, Assert, TestImpl } from "@elaraai/east-node-std";
import {
    ArrayType,
    BlobType,
    BooleanType,
    DateTimeType,
    DictType,
    East,
    FloatType,
    IntegerType,
    MatrixType,
    NullType,
    OptionType,
    RecursiveType,
    RefType,
    SetType,
    SortedMap,
    StringType,
    StructType,
    VariantType,
    VectorType,
    compareFor,
    isValueOf,
    matrix,
    parseFor,
    some,
    none,
    variant,
    type ExprType,
    type ValueTypeOf,
} from "@elaraai/east";
import { UIComponentType, ValueTree } from "@elaraai/east-ui";
import { dictKeyLabel } from "@elaraai/east-ui/internal";

import * as ex from "./value-tree.examples.js";

/** The host value type of a linked list used across recursion tests. */
const ListType = RecursiveType(self => VariantType({
    nil: StructType({}),
    cons: StructType({ head: IntegerType, tail: self }),
}));

describeEast("ValueTree", (test) => {
    Assert.examples(test, {
        valueTreeBasic: ex.valueTreeBasic,
        valueTreeInspect: ex.valueTreeInspect,
        valueTreeVariants: ex.valueTreeVariants,
        valueTreeScoped: ex.valueTreeScoped,
        valueTreePaths: ex.valueTreePaths,
    });

    test("valueTreeVariants is the live configurator", $ => {
        // The mode arms (read / edit / scoped / collections / paths / sink /
        // virtualized / fill) live inside the Reactive body, which TestImpl
        // does not execute, so they cannot be asserted from here;
        // `Assert.examples` above still compiles and evaluates the outer
        // function. The materialization coverage lives in the ValueTree.Root
        // tests below, which construct each node kind directly.
        const panel = $.const(ex.valueTreeVariants.fn() as ExprType<UIComponentType>);
        $(Assert.equal(panel.unwrap().hasTag("ReactiveComponent"), true));
    });

    // ------------------------------------------------------------------
    // Materialization
    // ------------------------------------------------------------------

    test("materializes a struct into struct/leaf/array nodes", $ => {
        const ui = $.let(ValueTree.Root({ rate: 0.15, label: "Base", tags: ["a", "b"] }));
        const root = $.let(ui.unwrap().unwrap("ValueTree").root);
        const fields = $.let(root.unwrap().unwrap("struct").fields);
        $(Assert.equal(fields.size(), 3n));
        $(Assert.equal(fields.get(0n).name, "rate"));
        $(Assert.equal(fields.get(0n).node.unwrap().unwrap("leaf").unwrap("float"), 0.15));
        $(Assert.equal(fields.get(1n).node.unwrap().unwrap("leaf").unwrap("string"), "Base"));
        const items = $.let(fields.get(2n).node.unwrap().unwrap("array").items);
        $(Assert.equal(items.size(), 2n));
        $(Assert.equal(items.get(0n).unwrap().unwrap("leaf").unwrap("string"), "a"));
    });

    test("materializes dict entries, options and variants", $ => {
        const StatusType = VariantType({ running: IntegerType, down: StringType });
        const value = $.const(new Map([
            ["m1", { operator: some("dana"), status: variant("running", 3n) }],
            ["m2", { operator: none, status: variant("down", "belt snapped") }],
        ]), DictType(StringType, StructType({
            operator: OptionType(StringType),
            status: StatusType,
        })));
        const ui = $.let(ValueTree.Root(value));
        const dict = $.let(ui.unwrap().unwrap("ValueTree").root.unwrap().unwrap("dict"));
        $(Assert.equal(dict.editable, true));
        const entries = $.let(dict.entries);
        $(Assert.equal(entries.size(), 2n));
        $(Assert.equal(entries.get(0n).key, "m1"));
        const m1 = $.let(entries.get(0n).node.unwrap().unwrap("struct").fields);
        $(Assert.equal(
            m1.get(0n).node.unwrap().unwrap("option").value.unwrap("some")
                .unwrap().unwrap("leaf").unwrap("string"),
            "dana"));
        const m1status = $.let(m1.get(1n).node.unwrap().unwrap("variant"));
        $(Assert.equal(m1status.tag, "running"));
        // Variant cases are stored in East's canonical (sorted) order.
        $(Assert.equal(m1status.tags, ["down", "running"]));
        $(Assert.equal(m1status.value.unwrap().unwrap("leaf").unwrap("integer"), 3n));
        const m2 = $.let(entries.get(1n).node.unwrap().unwrap("struct").fields);
        $(Assert.equal(m2.get(0n).node.unwrap().unwrap("option").value.hasTag("none"), true));
    });

    test("materializes recursive values by unrolling the type", $ => {
        const value = $.const(
            variant("cons", { head: 1n, tail: variant("cons", { head: 2n, tail: variant("nil", {}) }) }),
            ListType);
        const ui = $.let(ValueTree.Root(value));
        const first = $.let(ui.unwrap().unwrap("ValueTree").root.unwrap().unwrap("variant"));
        $(Assert.equal(first.tag, "cons"));
        const firstFields = $.let(first.value.unwrap().unwrap("struct").fields);
        $(Assert.equal(firstFields.get(0n).node.unwrap().unwrap("leaf").unwrap("integer"), 1n));
        const second = $.let(firstFields.get(1n).node.unwrap().unwrap("variant"));
        $(Assert.equal(second.tag, "cons"));
    });

    test("summarizes sets, blobs and vectors as kinded opaque nodes", $ => {
        const value = $.const({
            tags: new Set(["a", "b"]),
            checksum: new Uint8Array([1, 2, 3]),
            samples: new Float64Array([1.0, 2.0, 3.0]),
        }, StructType({
            tags: SetType(StringType),
            checksum: BlobType,
            samples: VectorType(FloatType),
        }));
        const ui = $.let(ValueTree.Root(value));
        const fields = $.let(ui.unwrap().unwrap("ValueTree").root.unwrap().unwrap("struct").fields);
        $(Assert.equal(fields.get(0n).node.unwrap().unwrap("opaque"), "Set · 2 items"));
        $(Assert.equal(fields.get(1n).node.unwrap().unwrap("opaque"), "Blob · 3 bytes"));
        $(Assert.equal(fields.get(2n).node.unwrap().unwrap("opaque"), "Vector · 3 values"));
    });

    test("materializes non-string dict keys with canonical key text and labels", $ => {
        const value = $.const(new Map([[7n, "critical"], [12n, "routine"]]),
            DictType(IntegerType, StringType));
        const ui = $.let(ValueTree.Root(value));
        const dict = $.let(ui.unwrap().unwrap("ValueTree").root.unwrap().unwrap("dict"));
        // Entry insert/remove needs a typed NEW key — string-keyed only.
        $(Assert.equal(dict.editable, false));
        $(Assert.equal(dict.entries.size(), 2n));
        $(Assert.equal(dict.entries.get(0n).key, "7"));
        $(Assert.equal(dict.entries.get(0n).label, "7"));
        $(Assert.equal(dict.entries.get(0n).node.unwrap().unwrap("leaf").unwrap("string"), "critical"));
    });

    test("struct dict keys mint canonical key text and · -joined labels", $ => {
        const MachineKey = StructType({ machine: StringType, shift: IntegerType });
        const value = $.const(new Map([
            [{ machine: "press", shift: 2n }, 1980n],
            [{ machine: "mill", shift: 1n }, 1200n],
        ]), DictType(MachineKey, IntegerType));
        const ui = $.let(ValueTree.Root(value));
        const dict = $.let(ui.unwrap().unwrap("ValueTree").root.unwrap().unwrap("dict"));
        // `key` is the canonical East print (identity, round-trippable);
        // `label` is the display join.
        $(Assert.equal(dict.entries.get(0n).key, "(machine=\"mill\", shift=1)"));
        $(Assert.equal(dict.entries.get(0n).label, "mill · 1"));
        $(Assert.equal(dict.entries.get(1n).key, "(machine=\"press\", shift=2)"));
        $(Assert.equal(dict.entries.get(1n).label, "press · 2"));
    });

    test("variant and option dict keys mint canonical key text and human labels", $ => {
        const HallKey = VariantType({
            finishing: NullType,
            hall: OptionType(StringType),
            shared: StringType,
        });
        const value = $.const(new SortedMap<ValueTypeOf<typeof HallKey>, bigint>([
            [variant("finishing", null), 1n],
            [variant("hall", none), 2n],
            [variant("hall", some("H100")), 3n],
            [variant("shared", "S1"), 4n],
        ], compareFor(HallKey)), DictType(HallKey, IntegerType));
        const ui = $.let(ValueTree.Root(value));
        const dict = $.let(ui.unwrap().unwrap("ValueTree").root.unwrap().unwrap("dict"));
        $(Assert.equal(dict.entries.size(), 4n));
        $(Assert.equal(dict.entries.get(0n).key, ".finishing"));
        $(Assert.equal(dict.entries.get(0n).label, "Finishing"));
        $(Assert.equal(dict.entries.get(1n).key, ".hall .none"));
        $(Assert.equal(dict.entries.get(1n).label, "Hall"));
        $(Assert.equal(dict.entries.get(2n).key, ".hall .some \"H100\""));
        $(Assert.equal(dict.entries.get(2n).label, "Hall: H100"));
        $(Assert.equal(dict.entries.get(3n).key, ".shared \"S1\""));
        $(Assert.equal(dict.entries.get(3n).label, "Shared: S1"));
    });

    test("East-side dict key labels match host dictKeyLabel across DateTime, Float, Blob, Vector, Matrix, Recursive, depth>6, >80 chars, and non-Option (#1903)", $ => {
        // DateTime precision trimming
        const d0 = new Date("2026-10-01T00:00:00.000Z");
        const d1 = new Date("2026-10-01T14:30:00.000Z");
        const d2 = new Date("2026-10-01T14:30:05.000Z");
        const d3 = new Date("2026-10-01T14:30:05.250Z");
        const dtDict = $.const(new SortedMap([[d0, 1n], [d1, 2n], [d2, 3n], [d3, 4n]], compareFor(DateTimeType)), DictType(DateTimeType, IntegerType));
        const dtEntries = $.let(ValueTree.Root(dtDict).unwrap().unwrap("ValueTree").root.unwrap().unwrap("dict").entries);
        $(Assert.equal(dtEntries.get(0n).label, dictKeyLabel(DateTimeType, d0)));
        $(Assert.equal(dtEntries.get(1n).label, dictKeyLabel(DateTimeType, d1)));
        $(Assert.equal(dtEntries.get(2n).label, dictKeyLabel(DateTimeType, d2)));
        $(Assert.equal(dtEntries.get(3n).label, dictKeyLabel(DateTimeType, d3)));

        // Float clean display (-0 -> "0", 3.0 -> "3", 3.5 -> "3.5")
        const fDict = $.const(new SortedMap([[-0, 1n], [3.0, 2n], [3.5, 3n]], compareFor(FloatType)), DictType(FloatType, IntegerType));
        const fEntries = $.let(ValueTree.Root(fDict).unwrap().unwrap("ValueTree").root.unwrap().unwrap("dict").entries);
        $(Assert.equal(fEntries.get(0n).label, dictKeyLabel(FloatType, -0)));
        $(Assert.equal(fEntries.get(1n).label, dictKeyLabel(FloatType, 3.0)));
        $(Assert.equal(fEntries.get(2n).label, dictKeyLabel(FloatType, 3.5)));

        // Blob short vs >8-byte summary (0x00... sorts before 0x01...)
        const bShort = new Uint8Array([0x01, 0x0a, 0xff]);
        const bLong = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
        const bDict = $.const(new SortedMap([[bShort, 1n], [bLong, 2n]], compareFor(BlobType)), DictType(BlobType, IntegerType));
        const bEntries = $.let(ValueTree.Root(bDict).unwrap().unwrap("ValueTree").root.unwrap().unwrap("dict").entries);
        $(Assert.equal(bEntries.get(0n).label, dictKeyLabel(BlobType, bLong)));
        $(Assert.equal(bEntries.get(1n).label, dictKeyLabel(BlobType, bShort)));

        // Vector & Matrix
        const vKey = new Float64Array([-0, 3.0, 3.5]);
        const vDict = $.const(new SortedMap([[vKey, 1n]], compareFor(VectorType(FloatType))), DictType(VectorType(FloatType), IntegerType));
        const vEntries = $.let(ValueTree.Root(vDict).unwrap().unwrap("ValueTree").root.unwrap().unwrap("dict").entries);
        $(Assert.equal(vEntries.get(0n).label, dictKeyLabel(VectorType(FloatType), vKey)));

        const MatF = MatrixType(FloatType);
        const mKey = matrix(new Float64Array([1, 2, 3, 4, 5, 6]), 2, 3);
        const mDict = $.const(new SortedMap<ValueTypeOf<typeof MatF>, bigint>([[mKey, 1n]], compareFor(MatF)) as never, DictType(MatF, IntegerType));
        const mEntries = $.let(ValueTree.Root(mDict).unwrap().unwrap("ValueTree").root.unwrap().unwrap("dict").entries);
        $(Assert.equal(mEntries.get(0n).label, dictKeyLabel(MatF, mKey)));

        // Recursive key unrolls cleanly
        const rKey = variant("cons", { head: 1n, tail: variant("cons", { head: 2n, tail: variant("nil", {}) }) });
        const rDict = $.const(new SortedMap([[rKey, 1n]], compareFor(ListType)), DictType(ListType, IntegerType));
        const rEntries = $.let(ValueTree.Root(rDict).unwrap().unwrap("ValueTree").root.unwrap().unwrap("dict").entries);
        $(Assert.equal(rEntries.get(0n).label, dictKeyLabel(ListType, rKey)));

        // Non-recursive key nested deeper than MAX_RECURSION_DEPTH (depth 7) is NOT truncated to "…"
        const DeepKey = StructType({
            a: StructType({ b: StructType({ c: StructType({ d: StructType({ e: StructType({ f: StructType({ g: StringType }) }) }) }) }) }),
        });
        const deepVal = { a: { b: { c: { d: { e: { f: { g: "leaf" } } } } } } };
        const deepDict = $.const(new SortedMap([[deepVal, 1n]], compareFor(DeepKey)), DictType(DeepKey, IntegerType));
        const deepEntries = $.let(ValueTree.Root(deepDict).unwrap().unwrap("ValueTree").root.unwrap().unwrap("dict").entries);
        $(Assert.equal(deepEntries.get(0n).label, dictKeyLabel(DeepKey, deepVal)));

        // >80 chars (but <=200 chars) stays unclamped, matching host MAX_PRINT = 200
        const WideKey = StructType({ tag: StringType, n: IntegerType });
        const wideVal = { tag: "a".repeat(120), n: 7n };
        const wideDict = $.const(new SortedMap([[wideVal, 1n]], compareFor(WideKey)), DictType(WideKey, IntegerType));
        const wideEntries = $.let(ValueTree.Root(wideDict).unwrap().unwrap("ValueTree").root.unwrap().unwrap("dict").entries);
        $(Assert.equal(wideEntries.get(0n).label, dictKeyLabel(WideKey, wideVal)));

        // Non-Option variant with { some: String, none: Integer } keeps tags
        const NonOption = VariantType({ some: StringType, none: IntegerType });
        const parseNo = parseFor(NonOption);
        const noSome = parseNo('.some "x"');
        const noNone = parseNo(".none 5");
        if (!noSome.success || !noNone.success) throw new Error("parse failed");
        const noDict = $.const(new SortedMap([[noSome.value, 1n], [noNone.value, 2n]], compareFor(NonOption)), DictType(NonOption, IntegerType));
        const noEntries = $.let(ValueTree.Root(noDict).unwrap().unwrap("ValueTree").root.unwrap().unwrap("dict").entries);
        $(Assert.equal(noEntries.get(0n).label, dictKeyLabel(NonOption, noNone.value)));
        $(Assert.equal(noEntries.get(1n).label, dictKeyLabel(NonOption, noSome.value)));
    });

    test("materializes empty collections with zero children", $ => {
        const value = $.const({
            samples: [],
            thresholds: new Map(),
        }, StructType({
            samples: ArrayType(FloatType),
            thresholds: DictType(StringType, FloatType),
        }));
        const ui = $.let(ValueTree.Root(value));
        const fields = $.let(ui.unwrap().unwrap("ValueTree").root.unwrap().unwrap("struct").fields);
        $(Assert.equal(fields.get(0n).node.unwrap().unwrap("array").items.size(), 0n));
        $(Assert.equal(fields.get(1n).node.unwrap().unwrap("dict").entries.size(), 0n));
    });

    test("carries callbacks and style through the payload", $ => {
        const ui = $.let(ValueTree.Root({ n: 1n }, { style: { height: "320px" } }));
        const payload = $.let(ui.unwrap().unwrap("ValueTree"));
        $(Assert.equal(payload.onEdit.hasTag("none"), true));
        $(Assert.equal(payload.style.unwrap("some").height.unwrap("some"), "320px"));
    });

    test("carries the expansion controls through the style payload", $ => {
        const ui = $.let(ValueTree.Root({ n: 1n }, { style: { openDepth: 0n, toolbar: true } }));
        const style = $.let(ui.unwrap().unwrap("ValueTree").style.unwrap("some"));
        $(Assert.equal(style.openDepth.unwrap("some"), 0n));
        $(Assert.equal(style.toolbar.unwrap("some"), true));
        $(Assert.equal(style.height.hasTag("none"), true));
    });

    test("zero delegates to east's defaultValue across every data type", $ => {
        const T = StructType({
            n: IntegerType,
            tags: ArrayType(StringType),
            opt: OptionType(StringType),
        });
        const ui = $.let(ValueTree.Root(East.value(ValueTree.zero(T), T)));
        const fields = $.let(ui.unwrap().unwrap("ValueTree").root.unwrap().unwrap("struct").fields);
        $(Assert.equal(fields.get(0n).node.unwrap().unwrap("leaf").unwrap("integer"), 0n));
        $(Assert.equal(fields.get(1n).node.unwrap().unwrap("array").items.size(), 0n));
        $(Assert.equal(fields.get(2n).node.unwrap().unwrap("option").value.hasTag("none"), true));
        const vectorOk = $.const(isValueOf(ValueTree.zero(VectorType(FloatType)), VectorType(FloatType)));
        $(Assert.equal(vectorOk, true));
        const refOk = $.const(isValueOf(ValueTree.zero(RefType(IntegerType)), RefType(IntegerType)));
        $(Assert.equal(refOk, true));
        const matrixOk = $.const(isValueOf(ValueTree.zero(MatrixType(FloatType)), MatrixType(FloatType)));
        $(Assert.equal(matrixOk, true));
    });

    // ------------------------------------------------------------------
    // Generated wrappers: rebuild + onUpdate
    // ------------------------------------------------------------------

    test("onUpdate receives the whole value with a leaf edit applied", $ => {
        const T = DictType(StringType, FloatType);
        const data = $.let(new Map([["base", 0.15], ["peak", 0.4]]), T);
        const captured = $.let(new Map(), DictType(StringType, T));
        const onUpdate = $.const(East.function([T], NullType, ($h, next) => {
            $h(captured.insertOrUpdate("root", next));
        }));
        const ui = $.let(ValueTree.Root(data, { onUpdate }));
        const edit = $.let(ui.unwrap().unwrap("ValueTree").onEdit.unwrap("some"));
        $(edit.call([variant("key", "base")], variant("float", 0.99)));
        $(Assert.equal(captured.get("root").get("base"), 0.99));
        $(Assert.equal(captured.get("root").get("peak"), 0.4));
        // The rebuild is functional — the source value is untouched.
        $(Assert.equal(data.get("base"), 0.15));
    });

    test("rebuilds deep edits through dict, array and struct levels", $ => {
        const T = DictType(StringType, StructType({
            machines: ArrayType(StructType({ name: StringType, rate: FloatType })),
        }));
        const data = $.let(new Map([
            ["packing", { machines: [{ name: "Press", rate: 2.5 }, { name: "Mill", rate: 1.25 }] }],
        ]), T);
        const captured = $.let(new Map(), DictType(StringType, T));
        const onUpdate = $.const(East.function([T], NullType, ($h, next) => {
            $h(captured.insertOrUpdate("root", next));
        }));
        const ui = $.let(ValueTree.Root(data, { onUpdate }));
        const edit = $.let(ui.unwrap().unwrap("ValueTree").onEdit.unwrap("some"));
        $(edit.call(
            [variant("key", "packing"), variant("field", "machines"), variant("index", 1n), variant("field", "name")],
            variant("string", "Grinder")));
        const machines = $.let(captured.get("root").get("packing").machines);
        $(Assert.equal(machines.get(1n).name, "Grinder"));
        $(Assert.equal(machines.get(0n).name, "Press"));
        $(Assert.equal(machines.get(1n).rate, 1.25));
    });

    test("applies every leaf kind: string, integer, float, boolean, datetime", $ => {
        const T = StructType({
            name: StringType,
            batch: IntegerType,
            rate: FloatType,
            active: BooleanType,
            commissioned: DateTimeType,
        });
        const data = $.let({
            name: "Press", batch: 42n, rate: 2.5, active: false,
            commissioned: new Date("2021-06-01T00:00:00Z"),
        }, T);
        const captured = $.let(new Map(), DictType(StringType, T));
        const onUpdate = $.const(East.function([T], NullType, ($h, next) => {
            $h(captured.insertOrUpdate("root", next));
        }));
        const ui = $.let(ValueTree.Root(data, { onUpdate }));
        const edit = $.let(ui.unwrap().unwrap("ValueTree").onEdit.unwrap("some"));
        $(edit.call([variant("field", "name")], variant("string", "Mill")));
        $(Assert.equal(captured.get("root").name, "Mill"));
        $(edit.call([variant("field", "batch")], variant("integer", 7n)));
        $(Assert.equal(captured.get("root").batch, 7n));
        $(edit.call([variant("field", "rate")], variant("float", 1.25)));
        $(Assert.equal(captured.get("root").rate, 1.25));
        $(edit.call([variant("field", "active")], variant("boolean", true)));
        $(Assert.equal(captured.get("root").active, true));
        $(edit.call([variant("field", "commissioned")], variant("datetime", new Date("2026-01-01T00:00:00Z"))));
        $(Assert.equal(captured.get("root").commissioned, new Date("2026-01-01T00:00:00Z")));
    });

    test("toggles options: edits through some, tags to none, tags to zeroed some", $ => {
        const T = StructType({ operator: OptionType(StringType) });
        const data = $.let({ operator: some("dana") }, T);
        const captured = $.let(new Map(), DictType(StringType, T));
        const onUpdate = $.const(East.function([T], NullType, ($h, next) => {
            $h(captured.insertOrUpdate("root", next));
        }));
        const ui = $.let(ValueTree.Root(data, { onUpdate }));
        const payload = $.let(ui.unwrap().unwrap("ValueTree"));
        const edit = $.let(payload.onEdit.unwrap("some"));
        const tag = $.let(payload.onTag.unwrap("some"));
        $(edit.call([variant("field", "operator"), variant("some", null)], variant("string", "alex")));
        $(Assert.equal(captured.get("root").operator.unwrap("some"), "alex"));
        $(tag.call([variant("field", "operator")], "none"));
        $(Assert.equal(captured.get("root").operator.hasTag("none"), true));
        $(tag.call([variant("field", "operator")], "some"));
        // Toggling on installs the zero payload ("").
        $(Assert.equal(captured.get("root").operator.unwrap("some"), ""));
    });

    test("switches variant tags with zeroed payloads and edits inside payloads", $ => {
        const StateType = VariantType({
            running: StructType({ rate: FloatType }),
            down: StructType({ reason: StringType }),
        });
        const T = StructType({ state: StateType });
        const data = $.let({ state: variant("running", { rate: 2.5 }) }, T);
        const captured = $.let(new Map(), DictType(StringType, T));
        const onUpdate = $.const(East.function([T], NullType, ($h, next) => {
            $h(captured.insertOrUpdate("root", next));
        }));
        const ui = $.let(ValueTree.Root(data, { onUpdate }));
        const payload = $.let(ui.unwrap().unwrap("ValueTree"));
        const edit = $.let(payload.onEdit.unwrap("some"));
        const tag = $.let(payload.onTag.unwrap("some"));
        $(edit.call(
            [variant("field", "state"), variant("tag", null), variant("field", "rate")],
            variant("float", 3.5)));
        $(Assert.equal(captured.get("root").state.unwrap("running").rate, 3.5));
        $(tag.call([variant("field", "state")], "down"));
        $(Assert.equal(captured.get("root").state.unwrap("down").reason, ""));
    });

    test("array inserts append zeros and removes drop the indexed element", $ => {
        const T = ArrayType(FloatType);
        const data = $.let([1.0, 2.5, 4.0], T);
        const captured = $.let(new Map(), DictType(StringType, T));
        const onUpdate = $.const(East.function([T], NullType, ($h, next) => {
            $h(captured.insertOrUpdate("root", next));
        }));
        const ui = $.let(ValueTree.Root(data, { onUpdate }));
        const payload = $.let(ui.unwrap().unwrap("ValueTree"));
        const insert = $.let(payload.onInsert.unwrap("some"));
        const remove = $.let(payload.onRemove.unwrap("some"));
        $(insert.call([variant("append", null)]));
        $(Assert.equal(captured.get("root"), [1.0, 2.5, 4.0, 0.0]));
        $(remove.call([variant("index", 1n)]));
        $(Assert.equal(captured.get("root"), [1.0, 4.0]));
    });

    test("an array append inside a dict entry never inserts a dict key", $ => {
        const T = DictType(StringType, ArrayType(FloatType));
        const data = $.let(new Map([["a", [1.0]]]), T);
        const captured = $.let(new Map(), DictType(StringType, T));
        const onUpdate = $.const(East.function([T], NullType, ($h, next) => {
            $h(captured.insertOrUpdate("root", next));
        }));
        const ui = $.let(ValueTree.Root(data, { onUpdate }));
        const insert = $.let(ui.unwrap().unwrap("ValueTree").onInsert.unwrap("some"));
        // Terminal `append` step: grows the nested array, not the dict.
        $(insert.call([variant("key", "a"), variant("append", null)]));
        $(Assert.equal(captured.get("root").size(), 1n));
        $(Assert.equal(captured.get("root").get("a"), [1.0, 0.0]));
        // Terminal `key` step: inserts a zeroed dict entry.
        $(insert.call([variant("key", "b")]));
        $(Assert.equal(captured.get("root").size(), 2n));
        $(Assert.equal(captured.get("root").get("b"), []));
    });

    test("non-string-keyed dict values edit through their canonical key step", $ => {
        const T = DictType(IntegerType, FloatType);
        const data = $.let(new Map([[7n, 0.15], [12n, 0.4]]), T);
        const captured = $.let(new Map(), DictType(StringType, T));
        const onUpdate = $.const(East.function([T], NullType, ($h, next) => {
            $h(captured.insertOrUpdate("root", next));
        }));
        const ui = $.let(ValueTree.Root(data, { onUpdate }));
        const edit = $.let(ui.unwrap().unwrap("ValueTree").onEdit.unwrap("some"));
        // The step text is the entry's canonical `key` — the value edits,
        // sibling entries and the source stay untouched.
        $(edit.call([variant("key", "7")], variant("float", 0.99)));
        $(Assert.equal(captured.get("root").get(7n), 0.99));
        $(Assert.equal(captured.get("root").get(12n), 0.4));
        $(Assert.equal(captured.get("root").size(), 2n));
        $(Assert.equal(data.get(7n), 0.15));
    });

    test("struct-keyed dict values edit through the printed key step", $ => {
        const MachineKey = StructType({ machine: StringType, shift: IntegerType });
        const T = DictType(MachineKey, StructType({ units: IntegerType }));
        const data = $.let(new Map([
            [{ machine: "press", shift: 2n }, { units: 1980n }],
            [{ machine: "mill", shift: 1n }, { units: 1200n }],
        ]), T);
        const captured = $.let(new Map(), DictType(StringType, T));
        const onUpdate = $.const(East.function([T], NullType, ($h, next) => {
            $h(captured.insertOrUpdate("root", next));
        }));
        const ui = $.let(ValueTree.Root(data, { onUpdate }));
        const edit = $.let(ui.unwrap().unwrap("ValueTree").onEdit.unwrap("some"));
        $(edit.call(
            [variant("key", "(machine=\"press\", shift=2)"), variant("field", "units")],
            variant("integer", 2000n)));
        $(Assert.equal(captured.get("root").get({ machine: "press", shift: 2n }).units, 2000n));
        $(Assert.equal(captured.get("root").get({ machine: "mill", shift: 1n }).units, 1200n));
        $(Assert.equal(captured.get("root").size(), 2n));
    });

    test("dict removes drop the keyed entry and leave the source untouched", $ => {
        const T = DictType(StringType, FloatType);
        const data = $.let(new Map([["base", 0.15], ["peak", 0.4]]), T);
        const captured = $.let(new Map(), DictType(StringType, T));
        const onUpdate = $.const(East.function([T], NullType, ($h, next) => {
            $h(captured.insertOrUpdate("root", next));
        }));
        const ui = $.let(ValueTree.Root(data, { onUpdate }));
        const remove = $.let(ui.unwrap().unwrap("ValueTree").onRemove.unwrap("some"));
        $(remove.call([variant("key", "base")]));
        $(Assert.equal(captured.get("root").size(), 1n));
        $(Assert.equal(captured.get("root").has("base"), false));
        $(Assert.equal(data.size(), 2n));
    });

    test("rebuilds edits through recursive unrollings", $ => {
        const data = $.let(
            variant("cons", { head: 1n, tail: variant("cons", { head: 2n, tail: variant("nil", {}) }) }),
            ListType);
        const captured = $.let(new Map(), DictType(StringType, ListType));
        const onUpdate = $.const(East.function([ListType], NullType, ($h, next) => {
            $h(captured.insertOrUpdate("root", next));
        }));
        const ui = $.let(ValueTree.Root<typeof ListType>(data, { onUpdate }));
        const edit = $.let(ui.unwrap().unwrap("ValueTree").onEdit.unwrap("some"));
        $(edit.call(
            [variant("tag", null), variant("field", "tail"), variant("tag", null), variant("field", "head")],
            variant("integer", 99n)));
        const second = $.let(captured.get("root").unwrap().unwrap("cons").tail.unwrap().unwrap("cons"));
        $(Assert.equal(second.head, 99n));
        $(Assert.equal(captured.get("root").unwrap().unwrap("cons").head, 1n));
    });

    test("edits beyond the recursion cap pass the value through unchanged", $ => {
        let deep: unknown = variant("nil", {});
        for (let i = 0; i < 10; i += 1) {
            deep = variant("cons", { head: BigInt(i), tail: deep });
        }
        const data = $.let(deep as never, ListType);
        const captured = $.let(new Map(), DictType(StringType, ListType));
        const onUpdate = $.const(East.function([ListType], NullType, ($h, next) => {
            $h(captured.insertOrUpdate("root", next));
        }));
        const ui = $.let(ValueTree.Root<typeof ListType>(data, { onUpdate }));
        const edit = $.let(ui.unwrap().unwrap("ValueTree").onEdit.unwrap("some"));
        const deepPath: unknown[] = [];
        for (let i = 0; i < 8; i += 1) {
            deepPath.push(variant("tag", null), variant("field", "tail"));
        }
        deepPath.push(variant("tag", null), variant("field", "head"));
        $(edit.call(deepPath as never, variant("integer", 999n)));
        // The target sits beyond MAX_RECURSION_DEPTH — nothing changes.
        $(Assert.equal(captured.get("root"), data));
    });

    test("async handlers (the State-writing shape) dispatch through the wrappers", $ => {
        // Hosts writing State pass ASYNC handlers — the payload slots and
        // generated wrappers must accept them (the sync shape is their
        // subtype). Regression: a sync-typed slot rejects these at runtime.
        const T = DictType(StringType, FloatType);
        const data = $.let(new Map([["base", 0.15]]), T);
        const captured = $.let(new Map(), DictType(StringType, T));
        const onUpdate = $.const(East.asyncFunction([T], NullType, ($h, next) => {
            $h(captured.insertOrUpdate("root", next));
        }));
        const ui = $.let(ValueTree.Root(data, { onUpdate }));
        const payload = $.let(ui.unwrap().unwrap("ValueTree"));
        $(payload.onInsert.unwrap("some").call([variant("key", "peak")]));
        $(Assert.equal(captured.get("root").has("peak"), true));
        $(payload.onEdit.unwrap("some").call([variant("key", "base")], variant("float", 0.5)));
        $(Assert.equal(captured.get("root").get("base"), 0.5));
    });

    test("raw path callbacks override the generated handler per event", $ => {
        const T = DictType(StringType, FloatType);
        const data = $.let(new Map([["base", 0.15]]), T);
        const rootCaptured = $.let(new Map(), DictType(StringType, T));
        const pathCaptured = $.let(new Map(), DictType(StringType, ValueTree.Types.Path));
        const onUpdate = $.const(East.function([T], NullType, ($h, next) => {
            $h(rootCaptured.insertOrUpdate("root", next));
        }));
        const onEdit = $.const(East.function(
            [ValueTree.Types.Path, ValueTree.Types.Leaf], NullType,
            ($h, path, _leaf) => {
                $h(pathCaptured.insertOrUpdate("edit", path));
            }));
        const ui = $.let(ValueTree.Root(data, { onUpdate, onEdit }));
        const payload = $.let(ui.unwrap().unwrap("ValueTree"));
        // The raw onEdit wins for leaf edits…
        $(payload.onEdit.unwrap("some").call([variant("key", "base")], variant("float", 1.0)));
        $(Assert.equal(pathCaptured.get("edit"), [variant("key", "base")]));
        $(Assert.equal(rootCaptured.has("root"), false));
        // …while other events still flow through the generated rebuild.
        $(payload.onInsert.unwrap("some").call([variant("key", "peak")]));
        $(Assert.equal(rootCaptured.get("root").has("peak"), true));
    });

    // ------------------------------------------------------------------
    // Scoped dispatch + bubbling
    // ------------------------------------------------------------------

    test("the deepest matching scope receives the rebuilt subtree", $ => {
        const MachineT = StructType({ name: StringType, rate: FloatType });
        const T = DictType(StringType, MachineT);
        const data = $.let(new Map([
            ["press", { name: "Press", rate: 2.5 }],
            ["mill", { name: "Mill", rate: 1.25 }],
        ]), T);
        const rootCaptured = $.let(new Map(), DictType(StringType, T));
        const machineCaptured = $.let(new Map(), DictType(StringType, MachineT));
        const onUpdate = $.const(East.function([T], NullType, ($h, next) => {
            $h(rootCaptured.insertOrUpdate("root", next));
        }));
        const onPress = $.const(East.function([MachineT], NullType, ($h, m) => {
            $h(machineCaptured.insertOrUpdate("press", m));
        }));
        const ui = $.let(ValueTree.Root(data, {
            onUpdate,
            at: [ValueTree.at(T, p => p.entry("press"), onPress)],
        }));
        const edit = $.let(ui.unwrap().unwrap("ValueTree").onEdit.unwrap("some"));
        // Inside the scope: only the scope handler fires, with the subtree.
        $(edit.call([variant("key", "press"), variant("field", "rate")], variant("float", 3.0)));
        $(Assert.equal(machineCaptured.get("press").rate, 3.0));
        $(Assert.equal(machineCaptured.get("press").name, "Press"));
        $(Assert.equal(rootCaptured.has("root"), false));
        // Outside the scope: bubbles to onUpdate, the scope stays quiet.
        $(edit.call([variant("key", "mill"), variant("field", "rate")], variant("float", 1.5)));
        $(Assert.equal(rootCaptured.get("root").get("mill").rate, 1.5));
        $(Assert.equal(machineCaptured.size(), 1n));
    });

    test("nested scopes dispatch deepest-first with bubbling between them", $ => {
        const MachineT = StructType({ name: StringType, rate: FloatType });
        const T = StructType({
            site: StringType,
            machines: DictType(StringType, MachineT),
        });
        const data = $.let({
            site: "Riverside",
            machines: new Map([["m1", { name: "Press", rate: 2.5 }], ["m2", { name: "Mill", rate: 1.25 }]]),
        }, T);
        const rootCaptured = $.let(new Map(), DictType(StringType, T));
        const machinesCaptured = $.let(new Map(), DictType(StringType, DictType(StringType, MachineT)));
        const m1Captured = $.let(new Map(), DictType(StringType, MachineT));
        const onUpdate = $.const(East.function([T], NullType, ($h, next) => {
            $h(rootCaptured.insertOrUpdate("root", next));
        }));
        const onMachines = $.const(East.function([DictType(StringType, MachineT)], NullType, ($h, ms) => {
            $h(machinesCaptured.insertOrUpdate("machines", ms));
        }));
        const onM1 = $.const(East.function([MachineT], NullType, ($h, m) => {
            $h(m1Captured.insertOrUpdate("m1", m));
        }));
        const ui = $.let(ValueTree.Root(data, {
            onUpdate,
            at: [
                ValueTree.at(T, p => p.machines, onMachines),
                ValueTree.at(T, p => p.machines.entry("m1"), onM1),
            ],
        }));
        const edit = $.let(ui.unwrap().unwrap("ValueTree").onEdit.unwrap("some"));
        // Deepest scope wins for m1.
        $(edit.call(
            [variant("field", "machines"), variant("key", "m1"), variant("field", "rate")],
            variant("float", 9.0)));
        $(Assert.equal(m1Captured.get("m1").rate, 9.0));
        $(Assert.equal(machinesCaptured.has("machines"), false));
        // The sibling entry bubbles to the machines scope.
        $(edit.call(
            [variant("field", "machines"), variant("key", "m2"), variant("field", "rate")],
            variant("float", 8.0)));
        $(Assert.equal(machinesCaptured.get("machines").get("m2").rate, 8.0));
        $(Assert.equal(m1Captured.size(), 1n));
        // Fields outside every scope bubble to the root.
        $(edit.call([variant("field", "site")], variant("string", "Lakeside")));
        $(Assert.equal(rootCaptured.get("root").site, "Lakeside"));
        $(Assert.equal(machinesCaptured.size(), 1n));
    });

    test("removing a scope's own subtree dispatches to its parent, not the scope", $ => {
        const MachineT = StructType({ name: StringType, rate: FloatType });
        const T = DictType(StringType, MachineT);
        const data = $.let(new Map([["press", { name: "Press", rate: 2.5 }]]), T);
        const rootCaptured = $.let(new Map(), DictType(StringType, T));
        const pressCaptured = $.let(new Map(), DictType(StringType, MachineT));
        const onUpdate = $.const(East.function([T], NullType, ($h, next) => {
            $h(rootCaptured.insertOrUpdate("root", next));
        }));
        const onPress = $.const(East.function([MachineT], NullType, ($h, m) => {
            $h(pressCaptured.insertOrUpdate("press", m));
        }));
        const ui = $.let(ValueTree.Root(data, {
            onUpdate,
            at: [ValueTree.at(T, p => p.entry("press"), onPress)],
        }));
        const remove = $.let(ui.unwrap().unwrap("ValueTree").onRemove.unwrap("some"));
        $(remove.call([variant("key", "press")]));
        // The scope's subtree no longer exists in the new value — its
        // PARENT (the root) receives the removal.
        $(Assert.equal(rootCaptured.get("root").size(), 0n));
        $(Assert.equal(pressCaptured.size(), 0n));
    });

    test("option scopes receive payload edits; clearing the option bubbles up", $ => {
        const T = StructType({ operator: OptionType(StringType) });
        const data = $.let({ operator: some("dana") }, T);
        const rootCaptured = $.let(new Map(), DictType(StringType, T));
        const nameCaptured = $.let(new Map(), DictType(StringType, StringType));
        const onUpdate = $.const(East.function([T], NullType, ($h, next) => {
            $h(rootCaptured.insertOrUpdate("root", next));
        }));
        const onName = $.const(East.function([StringType], NullType, ($h, name) => {
            $h(nameCaptured.insertOrUpdate("name", name));
        }));
        const ui = $.let(ValueTree.Root(data, {
            onUpdate,
            at: [ValueTree.at(T, p => p.operator.some(), onName)],
        }));
        const payload = $.let(ui.unwrap().unwrap("ValueTree"));
        $(payload.onEdit.unwrap("some").call(
            [variant("field", "operator"), variant("some", null)],
            variant("string", "alex")));
        $(Assert.equal(nameCaptured.get("name"), "alex"));
        $(Assert.equal(rootCaptured.has("root"), false));
        // Clearing the option happens AT the option, above the scope.
        $(payload.onTag.unwrap("some").call([variant("field", "operator")], "none"));
        $(Assert.equal(rootCaptured.get("root").operator.hasTag("none"), true));
        $(Assert.equal(nameCaptured.size(), 1n));
    });

    test("array item scopes receive the rebuilt element", $ => {
        const MachineT = StructType({ name: StringType, rate: FloatType });
        const T = ArrayType(MachineT);
        const data = $.let([{ name: "Press", rate: 2.5 }, { name: "Mill", rate: 1.25 }], T);
        const itemCaptured = $.let(new Map(), DictType(StringType, MachineT));
        const rootCaptured = $.let(new Map(), DictType(StringType, T));
        const onUpdate = $.const(East.function([T], NullType, ($h, next) => {
            $h(rootCaptured.insertOrUpdate("root", next));
        }));
        const onItem = $.const(East.function([MachineT], NullType, ($h, m) => {
            $h(itemCaptured.insertOrUpdate("item", m));
        }));
        const ui = $.let(ValueTree.Root(data, {
            onUpdate,
            at: [ValueTree.at(T, p => p.item(1), onItem)],
        }));
        const edit = $.let(ui.unwrap().unwrap("ValueTree").onEdit.unwrap("some"));
        $(edit.call([variant("index", 1n), variant("field", "name")], variant("string", "Grinder")));
        $(Assert.equal(itemCaptured.get("item").name, "Grinder"));
        $(Assert.equal(rootCaptured.has("root"), false));
    });

    test("scopes built against a mismatched root type fail at authoring time", $ => {
        const OtherT = StructType({ machines: DictType(StringType, FloatType) });
        const noop = East.function([DictType(StringType, FloatType)], NullType, (_$h, _v) => null);
        let threw = false;
        try {
            ValueTree.Root({ n: 1n }, {
                at: [ValueTree.at(OtherT, p => p.machines, noop)],
            });
        } catch {
            threw = true;
        }
        const threwE = $.const(threw);
        $(Assert.equal(threwE, true));
    });
}, { platformFns: TestImpl });
