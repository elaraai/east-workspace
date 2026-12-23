/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Neural networks as East data (east-workspace#1357): every operation of
 * docs/neural-networks.md held to its stated shapes and conventions, nn_init
 * and nn_run, the specification's refusals, and the reference families
 * (test/nn.reference.generated.ts) held to what hand-written torch answered —
 * on both runners, the python interpreter and east-c-datascience, which run on
 * the same torch kernels. The selection, expansion and grid operations, the
 * float64 element type, the rotary conventions and the pair-proportional
 * attention paths are east-workspace#1357's R13–R17.
 */
import { East, Expr, variant, some, none, ArrayType, BlobType, BooleanType, DictType, IntegerType, StringType, type BlockBuilder, type NullType, type ValueTypeOf } from "@elaraai/east";
import { describeEast, Assert } from "@elaraai/east-node-std";
import { NeuralNet, NetType, NnBatchType, NnDeviceType, NnPrecisionType, NnWeightsType, NnRunConfigType } from "@elaraai/east-py-datascience";
import * as ex from "./nn.examples.js";
import * as ref from "./nn.reference.generated.js";
import * as torchRef from "./nn.torch.reference.generated.js";

type Block = BlockBuilder<NullType>;
type Net = ValueTypeOf<typeof NetType>;
type Batch = ValueTypeOf<typeof NnBatchType>;
type Weights = ValueTypeOf<typeof NnWeightsType>;
type InputSpec = ValueTypeOf<typeof NeuralNet.Types.NnInputSpecType>;

// ---- builders ---------------------------------------------------------------

const F = (rank: number): InputSpec => ({ dtype: variant("float", null), rank: BigInt(rank) });
const I = (rank: number): InputSpec => ({ dtype: variant("integer", null), rank: BigInt(rank) });
const Bo = (rank: number): InputSpec => ({ dtype: variant("boolean", null), rank: BigInt(rank) });
const F64 = (rank: number): InputSpec => ({ dtype: variant("float64", null), rank: BigInt(rank) });
const ft = (shape: number[], data: number[]) =>
    variant("float", { shape: shape.map(BigInt), data: new Float64Array(data) });
const f64t = (shape: number[], data: number[]) =>
    variant("float64", { shape: shape.map(BigInt), data: new Float64Array(data) });
const it = (shape: number[], data: number[]) =>
    variant("integer", { shape: shape.map(BigInt), data: new BigInt64Array(data.map(BigInt)) });
const bt = (shape: number[], data: boolean[]) =>
    variant("boolean", { shape: shape.map(BigInt), data: new Uint8ClampedArray(data.map(b => b ? 1 : 0)) });
const tensor = (shape: number[], data: number[]) => ({ shape: shape.map(BigInt), data: new Float64Array(data) });
const param = (shape: number[], init = variant("ones", null) as ValueTypeOf<typeof NeuralNet.Types.NnInitType>, lr_scale = 1.0) =>
    ({ shape: shape.map(BigInt), init, trainable: true, decay: 1.0, lr_scale });

/** A network of one node `y`, from inputs (and params) through `op`, after `pre`. */
const net1 = (
    inputs: Record<string, InputSpec>,
    op: Net["nodes"][number]["op"],
    params: Record<string, ReturnType<typeof param>> = {},
    pre: Net["nodes"] = [],
): Net => ({
    inputs: new Map(Object.entries(inputs)),
    params: new Map(Object.entries(params)),
    modules: new Map(),
    nodes: [...pre, { name: "y", op }],
    outputs: new Map([["y", "y"]]),
});

const batch = (entries: Record<string, Batch extends Map<string, infer V> ? V : never>): Batch =>
    new Map(Object.entries(entries));

const run = (
    $: Block, net: Net | Expr<typeof NetType>, b: Batch, weights: Weights = new Map(), outputs: string[] = ["y"],
    seed = 0n, training = false, precision: "f32" | "bf16" = "f32",
) => {
    const n = net instanceof Expr ? $.const(net) : $.const(net, NetType);
    const bb = $.const(b, NnBatchType);
    const w = $.const(weights, NnWeightsType);
    const c = $.const(NeuralNet.runConfig({ device: "cpu", seed, training, precision }));
    return $.const(NeuralNet.run(n, w, bb, outputs, c));
};

const expectFloat = ($: Block, got: ReturnType<typeof run>, name: string, shape: bigint[], data: Float64Array, tol = 1e-5) => {
    const t = $.let(got.get(name).unwrap("float"));
    $(Assert.equal(t.shape, shape));
    $(Assert.equal(t.data.length(), BigInt(data.length)));
    if (data.length > 0) {
        const want = $.let(data);
        $(Assert.lessEqual(t.data.map(($, x, i) => x.subtract(want.get(i)).abs()).max(), tol));
    }
};
const expectFloat64 = ($: Block, got: ReturnType<typeof run>, name: string, shape: bigint[], data: Float64Array, tol = 1e-12) => {
    const t = $.let(got.get(name).unwrap("float64"));
    $(Assert.equal(t.shape, shape));
    $(Assert.equal(t.data.length(), BigInt(data.length)));
    if (data.length > 0) {
        const want = $.let(data);
        $(Assert.lessEqual(t.data.map(($, x, i) => x.subtract(want.get(i)).abs()).max(), tol));
    }
};
const expectInteger = ($: Block, got: ReturnType<typeof run>, name: string, shape: bigint[], data: BigInt64Array) => {
    const t = $.let(got.get(name).unwrap("integer"));
    $(Assert.equal(t.shape, shape));
    $(Assert.equal(t.data, data));
};
const expectBoolean = ($: Block, got: ReturnType<typeof run>, name: string, shape: bigint[], data: Uint8ClampedArray) => {
    const t = $.let(got.get(name).unwrap("boolean"));
    $(Assert.equal(t.shape, shape));
    $(Assert.equal(t.data, data));
};
const f64 = (...xs: number[]) => new Float64Array(xs);
const i64 = (...xs: number[]) => new BigInt64Array(xs.map(BigInt));
const bools = (...xs: boolean[]) => new Uint8ClampedArray(xs.map(b => b ? 1 : 0));
const sh = (...xs: number[]) => xs.map(BigInt);
/** A Park–Miller stream: data both runners see as the same literals. */
const stream = (seed: number) => {
    let x = seed;
    return () => {
        x = (x * 48271) % 2147483647;
        return x / 2147483647;
    };
};
/** `n` floats in (−1, 1) from `seed`. */
const floats = (n: number, seed: number) => {
    const r = stream(seed);
    return Array.from({ length: n }, () => r() * 2 - 1);
};
/** `n` integers in `0 .. k−1` from `seed`. */
const ints = (n: number, k: number, seed: number) => {
    const r = stream(seed);
    return Array.from({ length: n }, () => Math.floor(r() * k) % k);
};

describeEast("NeuralNet platform functions", test => {
    Assert.examples(test, {
        nnInit: ex.nnInit,
        nnRun: ex.nnRun,
        nnDynamicBuilder: ex.nnDynamicBuilder,
        nnTorchStateDict: ex.nnTorchStateDict,
    });

    // ========================================================================
    // Indexing and layout
    // ========================================================================

    test("gather takes rows of a table by index", $ => {
        const net = net1({ table: F(2), index: I(1) }, variant("gather", { table: "table", index: "index" }));
        const out = run($, net, batch({ table: ft([3, 2], [1, 2, 3, 4, 5, 6]), index: it([2], [2, 0]) }));
        expectFloat($, out, "y", sh(2, 2), f64(5, 6, 1, 2));
    });

    test("gather by a rank-0 index answers one row, and refuses an index outside the table", $ => {
        const net = net1({ table: F(2), index: I(0) }, variant("gather", { table: "table", index: "index" }));
        const out = run($, net, batch({ table: ft([3, 2], [1, 2, 3, 4, 5, 6]), index: it([], [1]) }));
        expectFloat($, out, "y", sh(2), f64(3, 4));
        const n = $.let(net, NetType);
        const b = $.let(batch({ table: ft([3, 2], [1, 2, 3, 4, 5, 6]), index: it([], [3]) }), NnBatchType);
        const c = $.let(NeuralNet.runConfig({ device: "cpu" }), NnRunConfigType);
        $(Assert.throws(NeuralNet.run(n, new Map(), b, ["y"], c), /nn_run: node 'y': gather: index 3 is outside 0 \.\. 2/));
    });

    test("embedding_bag sums weighted rows per segment, an empty segment zeros", $ => {
        const net = net1(
            { table: F(2), index: I(1), w: F(1), seg: I(1), sz: I(1) },
            variant("embedding_bag", { table: "table", index: "index", weights: some("w"), segments: "seg", size: "sz" }),
        );
        const out = run($, net, batch({
            table: ft([3, 2], [1, 0, 0, 1, 2, 2]), index: it([3], [0, 1, 2]), w: ft([3], [1, 2, 0.5]),
            seg: it([3], [0, 0, 2]), sz: it([3], [0, 0, 0]),
        }));
        expectFloat($, out, "y", sh(3, 2), f64(1, 2, 0, 0, 1, 1));
    });

    test("embedding_bag without weights sums the rows", $ => {
        const net = net1(
            { table: F(2), index: I(1), seg: I(1), sz: I(1) },
            variant("embedding_bag", { table: "table", index: "index", weights: none, segments: "seg", size: "sz" }),
        );
        const out = run($, net, batch({
            table: ft([2, 2], [1, 2, 3, 4]), index: it([2], [0, 1]), seg: it([2], [1, 1]), sz: it([2], [0, 0]),
        }));
        expectFloat($, out, "y", sh(2, 2), f64(0, 0, 4, 6));
    });

    test("segment_reduce sums, averages, maxes and mins per segment, an empty segment 0", $ => {
        const b = batch({ x: ft([4, 1], [1, 2, 3, 4]), seg: it([4], [0, 0, 2, 2]), sz: ft([3], [0, 0, 0]) });
        for (const [reduce, want] of [["sum", [3, 0, 7]], ["mean", [1.5, 0, 3.5]], ["max", [2, 0, 4]], ["min", [1, 0, 3]]] as const) {
            const net = net1(
                { x: F(2), seg: I(1), sz: F(1) },
                variant("segment_reduce", { x: "x", segments: "seg", size: "sz", reduce: variant(reduce, null) }),
            );
            expectFloat($, run($, net, b), "y", sh(3, 1), f64(...want));
        }
    });

    test("segment_reduce on integers keeps integers", $ => {
        const net = net1(
            { x: I(1), seg: I(1), sz: I(1) },
            variant("segment_reduce", { x: "x", segments: "seg", size: "sz", reduce: variant("max", null) }),
        );
        const out = run($, net, batch({ x: it([3], [5, -2, 7]), seg: it([3], [1, 1, 0]), sz: it([2], [0, 0]) }));
        expectInteger($, out, "y", sh(2), i64(7, 5));
    });

    test("segment_softmax and segment_log_softmax normalise within each segment", $ => {
        const b = batch({ x: ft([4], [1, 1, 2, 5]), seg: it([4], [0, 0, 1, 1]) });
        const soft = net1({ x: F(1), seg: I(1) }, variant("segment_softmax", { x: "x", segments: "seg" }));
        expectFloat($, run($, soft, b), "y", sh(4), f64(0.5, 0.5, 0.04742587357759476, 0.9525741338729858));
        const logs = net1({ x: F(1), seg: I(1) }, variant("segment_log_softmax", { x: "x", segments: "seg" }));
        expectFloat($, run($, logs, b), "y", sh(4), f64(Math.log(0.5), Math.log(0.5), -3.0485873222351074, -0.04858732968568802));
    });

    test("scatter_add adds rows at their index into zeros", $ => {
        const net = net1({ x: F(2), index: I(1), sz: F(1) }, variant("scatter_add", { x: "x", index: "index", size: "sz" }));
        const out = run($, net, batch({ x: ft([3, 2], [1, 2, 3, 4, 5, 6]), index: it([3], [1, 1, 0]), sz: ft([2], [0, 0]) }));
        expectFloat($, out, "y", sh(2, 2), f64(5, 6, 4, 6));
    });

    test("concat joins along an axis, split takes a part, slice takes a window", $ => {
        const cat0 = net1({ a: F(2), b: F(2) }, variant("concat", { inputs: ["a", "b"], axis: 0n }));
        expectFloat($, run($, cat0, batch({ a: ft([1, 2], [1, 2]), b: ft([1, 2], [3, 4]) })), "y", sh(2, 2), f64(1, 2, 3, 4));
        const cat1 = net1({ a: F(2), b: F(2) }, variant("concat", { inputs: ["a", "b"], axis: 1n }));
        expectFloat($, run($, cat1, batch({ a: ft([1, 2], [1, 2]), b: ft([1, 2], [3, 4]) })), "y", sh(1, 4), f64(1, 2, 3, 4));
        const split = net1({ x: F(1) }, variant("split", { x: "x", axis: 0n, sizes: [2n, 3n], part: 1n }));
        expectFloat($, run($, split, batch({ x: ft([5], [1, 2, 3, 4, 5]) })), "y", sh(3), f64(3, 4, 5));
        const sl1 = net1({ x: F(1) }, variant("slice", { x: "x", axis: 0n, start: 1n, stop: some(-1n) }));
        expectFloat($, run($, sl1, batch({ x: ft([5], [1, 2, 3, 4, 5]) })), "y", sh(3), f64(2, 3, 4));
        const sl2 = net1({ x: F(1) }, variant("slice", { x: "x", axis: 0n, start: -2n, stop: none }));
        expectFloat($, run($, sl2, batch({ x: ft([5], [1, 2, 3, 4, 5]) })), "y", sh(2), f64(4, 5));
    });

    test("pad fills with zeros or replicates the edges", $ => {
        const zeros = net1({ x: F(1) }, variant("pad", { x: "x", axis: 0n, before: 1n, after: 2n, mode: variant("zeros", null) }));
        expectFloat($, run($, zeros, batch({ x: ft([2], [1, 2]) })), "y", sh(5), f64(0, 1, 2, 0, 0));
        const rep = net1({ x: F(2) }, variant("pad", { x: "x", axis: 1n, before: 1n, after: 2n, mode: variant("replicate", null) }));
        expectFloat($, run($, rep, batch({ x: ft([1, 2], [1, 2]) })), "y", sh(1, 5), f64(1, 1, 2, 2, 2));
    });

    test("reshape infers one dimension, permute reorders axes, broadcast follows another operand", $ => {
        const rs = net1({ x: F(1) }, variant("reshape", { x: "x", shape: [2n, -1n] }));
        expectFloat($, run($, rs, batch({ x: ft([6], [1, 2, 3, 4, 5, 6]) })), "y", sh(2, 3), f64(1, 2, 3, 4, 5, 6));
        const pm = net1({ x: F(2) }, variant("permute", { x: "x", axes: [1n, 0n] }));
        expectFloat($, run($, pm, batch({ x: ft([2, 3], [1, 2, 3, 4, 5, 6]) })), "y", sh(3, 2), f64(1, 4, 2, 5, 3, 6));
        const bc = net1({ x: F(2), like: F(2) }, variant("broadcast", { x: "x", like: "like" }));
        expectFloat($, run($, bc, batch({ x: ft([2, 1], [1, 2]), like: ft([2, 3], [0, 0, 0, 0, 0, 0]) })), "y", sh(2, 3), f64(1, 1, 1, 2, 2, 2));
    });

    test("where picks by a boolean condition, broadcasting", $ => {
        const net = net1({ c: Bo(1), a: F(1), b: F(1) }, variant("where", { cond: "c", a: "a", b: "b" }));
        const out = run($, net, batch({ c: bt([3], [true, false, true]), a: ft([3], [1, 2, 3]), b: ft([1], [10]) }));
        expectFloat($, out, "y", sh(3), f64(1, 10, 3));
    });

    test("constant is a rank-0 tensor of its case, and cast moves between element types", $ => {
        const cf = net1({}, variant("constant", { value: variant("float", 2.5) }));
        expectFloat($, run($, cf, new Map()), "y", sh(), f64(2.5));
        const ci = net1({}, variant("constant", { value: variant("integer", 3n) }));
        expectInteger($, run($, ci, new Map()), "y", sh(), i64(3));
        const toInt = net1({ x: F(1) }, variant("cast", { x: "x", dtype: variant("integer", null) }));
        expectInteger($, run($, toInt, batch({ x: ft([3], [1.7, -1.7, 2.0]) })), "y", sh(3), i64(1, -1, 2));
        const toFloat = net1({ x: Bo(1) }, variant("cast", { x: "x", dtype: variant("float", null) }));
        expectFloat($, run($, toFloat, batch({ x: bt([2], [true, false]) })), "y", sh(2), f64(1, 0));
        const toBool = net1({ x: I(1) }, variant("cast", { x: "x", dtype: variant("boolean", null) }));
        expectBoolean($, run($, toBool, batch({ x: it([2], [0, 2]) })), "y", sh(2), bools(false, true));
    });

    test("mask_select takes the rows a mask picks, mask_indices their indices, repeat expands rows by counts", $ => {
        const sel = net1({ x: F(2), m: Bo(1) }, variant("mask_select", { x: "x", mask: "m" }));
        const x = ft([3, 2], [1, 2, 3, 4, 5, 6]);
        expectFloat($, run($, sel, batch({ x, m: bt([3], [true, false, true]) })), "y", sh(2, 2), f64(1, 2, 5, 6));
        expectFloat($, run($, sel, batch({ x, m: bt([3], [false, false, false]) })), "y", sh(0, 2), f64());
        const isel = net1({ x: I(1), m: Bo(1) }, variant("mask_select", { x: "x", mask: "m" }));
        expectInteger($, run($, isel, batch({ x: it([3], [7, 8, 9]), m: bt([3], [false, true, true]) })), "y", sh(2), i64(8, 9));
        const idx = net1({ m: Bo(1) }, variant("mask_indices", { mask: "m" }));
        expectInteger($, run($, idx, batch({ m: bt([4], [true, false, false, true]) })), "y", sh(2), i64(0, 3));
        expectInteger($, run($, idx, batch({ m: bt([2], [false, false]) })), "y", sh(0), i64());
        const rep = net1({ x: F(2), c: I(1) }, variant("repeat", { x: "x", counts: "c" }));
        expectFloat($, run($, rep, batch({ x, c: it([3], [2, 0, 1]) })), "y", sh(3, 2), f64(1, 2, 1, 2, 5, 6));
        const cfg = $.let(NeuralNet.runConfig({ device: "cpu" }), NnRunConfigType);
        const w0 = $.let(new Map(), NnWeightsType);
        const negative = $.let(batch({ x, c: it([3], [2, -1, 1]) }), NnBatchType);
        $(Assert.throws(NeuralNet.run($.let(rep, NetType), w0, negative, ["y"], cfg), /nn_run: node 'y': repeat: counts must not be negative/));
        const short = $.let(batch({ x, m: bt([2], [true, false]) }), NnBatchType);
        $(Assert.throws(NeuralNet.run($.let(sel, NetType), w0, short, ["y"], cfg),
            /nn_run: node 'y': mask_select: mask is a boolean vector with one entry per row of x/));
    });

    test("range builds an integer grid short of a rank-0 stop, in either direction", $ => {
        const up = net1({ n: I(0) }, variant("range", { start: 1n, stop: "n", step: 2n }));
        expectInteger($, run($, up, batch({ n: it([], [8]) })), "y", sh(4), i64(1, 3, 5, 7));
        const down = net1({ n: I(0) }, variant("range", { start: 5n, stop: "n", step: -2n }));
        expectInteger($, run($, down, batch({ n: it([], [0]) })), "y", sh(3), i64(5, 3, 1));
        const empty = net1({ n: I(0) }, variant("range", { start: 3n, stop: "n", step: 1n }));
        expectInteger($, run($, empty, batch({ n: it([], [3]) })), "y", sh(0), i64());
        // a grid following a constant length, cast and scaled: a position channel
        const grid = net1({}, variant("div", { a: "t", b: "Lf" }), {}, [
            { name: "L", op: variant("constant", { value: variant("integer", 4n) }) },
            { name: "g", op: variant("range", { start: 0n, stop: "L", step: 1n }) },
            { name: "t", op: variant("cast", { x: "g", dtype: variant("float", null) }) },
            { name: "Lf", op: variant("cast", { x: "L", dtype: variant("float", null) }) },
        ]);
        expectFloat($, run($, grid, new Map()), "y", sh(4), f64(0, 0.25, 0.5, 0.75));
        const cfg = $.let(NeuralNet.runConfig({ device: "cpu" }), NnRunConfigType);
        const zero = $.let(net1({ n: I(0) }, variant("range", { start: 0n, stop: "n", step: 0n })), NetType);
        const b = $.let(batch({ n: it([], [3]) }), NnBatchType);
        $(Assert.throws(NeuralNet.run(zero, $.let(new Map(), NnWeightsType), b, ["y"], cfg), /nn_run: node 'y': range: step must not be zero/));
    });

    test("floor, ceil and round (halves to even) follow torch, and remainder takes the divisor's sign", $ => {
        const un = (op: "floor" | "ceil" | "round") => net1({ x: F(1) }, variant(op, { x: "x" }));
        const x = ft([6], [-1.5, -0.5, 0.5, 1.5, 2.5, 2.7]);
        expectFloat($, run($, un("floor"), batch({ x })), "y", sh(6), f64(-2, -1, 0, 1, 2, 2));
        expectFloat($, run($, un("ceil"), batch({ x })), "y", sh(6), f64(-1, 0, 1, 2, 3, 3));
        expectFloat($, run($, un("round"), batch({ x })), "y", sh(6), f64(-2, 0, 0, 2, 2, 3));
        const rem = net1({ a: F(1), b: F(1) }, variant("remainder", { a: "a", b: "b" }));
        expectFloat($, run($, rem, batch({ a: ft([3], [-7, 7, 7.5]), b: ft([3], [3, -3, 2]) })), "y", sh(3), f64(2, -2, 1.5));
        const irem = net1({ a: I(1), b: I(1) }, variant("remainder", { a: "a", b: "b" }));
        expectInteger($, run($, irem, batch({ a: it([3], [-7, 7, 9]), b: it([3], [3, -3, 3]) })), "y", sh(3), i64(2, -2, 0));
        // a float remainder by zero is NaN; an integer one is refused
        const byZero = net1({ a: F(1), b: F(1) }, variant("is_nan", { x: "r" }), {}, [{ name: "r", op: variant("remainder", { a: "a", b: "b" }) }]);
        expectBoolean($, run($, byZero, batch({ a: ft([2], [1, 1]), b: ft([2], [0, 1]) })), "y", sh(2), bools(true, false));
        const cfg = $.let(NeuralNet.runConfig({ device: "cpu" }), NnRunConfigType);
        const b = $.let(batch({ a: it([1], [1]), b: it([1], [0]) }), NnBatchType);
        $(Assert.throws(NeuralNet.run($.let(irem, NetType), $.let(new Map(), NnWeightsType), b, ["y"], cfg),
            /nn_run: node 'y': remainder: integer division by zero/));
    });

    test("searchsorted finds insertion points on either side, take_along gathers along an axis", $ => {
        const left = net1({ s: F(1), v: F(1) }, variant("searchsorted", { sorted: "s", values: "v", right: false }));
        const b = batch({ s: ft([4], [1, 2, 2, 4]), v: ft([4], [0, 2, 3, 5]) });
        expectInteger($, run($, left, b), "y", sh(4), i64(0, 1, 3, 4));
        const right = net1({ s: F(1), v: F(1) }, variant("searchsorted", { sorted: "s", values: "v", right: true }));
        expectInteger($, run($, right, b), "y", sh(4), i64(0, 3, 3, 4));
        const ileft = net1({ s: I(1), v: I(2) }, variant("searchsorted", { sorted: "s", values: "v", right: false }));
        expectInteger($, run($, ileft, batch({ s: it([3], [10, 20, 30]), v: it([1, 2], [15, 30]) })), "y", sh(1, 2), i64(1, 2));
        const along = net1({ x: F(2), i: I(2) }, variant("take_along", { x: "x", index: "i", axis: 1n }));
        const x = ft([2, 3], [1, 2, 3, 4, 5, 6]);
        expectFloat($, run($, along, batch({ x, i: it([2, 2], [2, 0, 1, 1]) })), "y", sh(2, 2), f64(3, 1, 5, 5));
        const along0 = net1({ x: F(2), i: I(2) }, variant("take_along", { x: "x", index: "i", axis: 0n }));
        expectFloat($, run($, along0, batch({ x, i: it([1, 3], [1, 0, 1]) })), "y", sh(1, 3), f64(4, 2, 6));
        const cfg = $.let(NeuralNet.runConfig({ device: "cpu" }), NnRunConfigType);
        const w0 = $.let(new Map(), NnWeightsType);
        const outside = $.let(batch({ x, i: it([2, 2], [3, 0, 1, 1]) }), NnBatchType);
        $(Assert.throws(NeuralNet.run($.let(along, NetType), w0, outside, ["y"], cfg), /nn_run: node 'y': take_along: index 3 is outside 0 \.\. 2/));
        const offAxis = $.let(batch({ x, i: it([1, 2], [0, 1]) }), NnBatchType);
        $(Assert.throws(NeuralNet.run($.let(along, NetType), w0, offAxis, ["y"], cfg),
            /nn_run: node 'y': take_along: index is shaped \[1, 2\] but x is \[2, 3\]: they differ off the axis/));
    });

    // ========================================================================
    // Dense
    // ========================================================================

    test("linear is x·Wᵀ + b", $ => {
        const net = net1({ x: F(2) }, variant("linear", { x: "x", weight: "w", bias: some("b") }), { w: param([3, 2]), b: param([3]) });
        const weights: Weights = new Map([["w", tensor([3, 2], [1, 0, 0, 1, 1, 1])], ["b", tensor([3], [0.5, 0, -1])]]);
        expectFloat($, run($, net, batch({ x: ft([1, 2], [1, 2]) }), weights), "y", sh(1, 3), f64(1.5, 2, 2));
    });

    test("einsum contracts by explicit subscripts", $ => {
        const mm = net1({ a: F(2), b: F(2) }, variant("einsum", { subscripts: "ij,jk->ik", inputs: ["a", "b"] }));
        expectFloat($, run($, mm, batch({ a: ft([2, 2], [1, 2, 3, 4]), b: ft([2, 2], [0, 1, 1, 0]) })), "y", sh(2, 2), f64(2, 1, 4, 3));
        const dot = net1({ a: F(1), b: F(1) }, variant("einsum", { subscripts: "i,i->", inputs: ["a", "b"] }));
        expectFloat($, run($, dot, batch({ a: ft([3], [1, 2, 3]), b: ft([3], [4, 5, 6]) })), "y", sh(), f64(32));
        const outer = net1({ a: F(1), b: F(1) }, variant("einsum", { subscripts: "i,j->ji", inputs: ["a", "b"] }));
        expectFloat($, run($, outer, batch({ a: ft([2], [1, 2]), b: ft([3], [1, 10, 100]) })), "y", sh(3, 2), f64(1, 2, 10, 20, 100, 200));
    });

    test("conv1d is a cross-correlation with stride, dilation and groups, and no padding", $ => {
        const x = ft([1, 1, 5], [1, 2, 3, 4, 5]);
        const w: Weights = new Map([["w", tensor([1, 1, 2], [1, 1])]]);
        const conv = (stride: number, dilation: number) => net1(
            { x: F(3) }, variant("conv1d", { x: "x", weight: "w", bias: none, stride: BigInt(stride), dilation: BigInt(dilation), groups: 1n }),
            { w: param([1, 1, 2]) },
        );
        expectFloat($, run($, conv(1, 1), batch({ x }), w), "y", sh(1, 1, 4), f64(3, 5, 7, 9));
        expectFloat($, run($, conv(2, 1), batch({ x }), w), "y", sh(1, 1, 2), f64(3, 7));
        expectFloat($, run($, conv(1, 2), batch({ x }), w), "y", sh(1, 1, 3), f64(4, 6, 8));
        const grouped = net1(
            { x: F(3) }, variant("conv1d", { x: "x", weight: "g", bias: some("b"), stride: 1n, dilation: 1n, groups: 2n }),
            { g: param([2, 1, 1]), b: param([2]) },
        );
        const gw: Weights = new Map([["g", tensor([2, 1, 1], [10, 100])], ["b", tensor([2], [1, 2])]]);
        expectFloat($, run($, grouped, batch({ x: ft([1, 2, 2], [1, 2, 3, 4]) }), gw), "y", sh(1, 2, 2), f64(11, 21, 302, 402));
    });

    test("avg_pool1d averages windows and upsample_nearest repeats elements", $ => {
        const pool = net1({ x: F(3) }, variant("avg_pool1d", { x: "x", kernel: 2n, stride: 2n }));
        expectFloat($, run($, pool, batch({ x: ft([1, 1, 5], [1, 2, 3, 4, 5]) })), "y", sh(1, 1, 2), f64(1.5, 3.5));
        const up = net1({ x: F(3) }, variant("upsample_nearest", { x: "x", scale: 2n }));
        expectFloat($, run($, up, batch({ x: ft([1, 1, 3], [1, 2, 3]) })), "y", sh(1, 1, 6), f64(1, 1, 2, 2, 3, 3));
    });

    test("layer_norm normalises the last axis and group_norm each group of channels", $ => {
        const ln = net1({ x: F(2) }, variant("layer_norm", { x: "x", weight: none, bias: none, eps: 0.0 }));
        expectFloat($, run($, ln, batch({ x: ft([1, 3], [1, 2, 3]) })), "y", sh(1, 3), f64(-1.2247448713915890, 0, 1.2247448713915890));
        const lnw = net1({ x: F(2) }, variant("layer_norm", { x: "x", weight: some("w"), bias: some("b"), eps: 0.0 }), { w: param([3]), b: param([3]) });
        const wb: Weights = new Map([["w", tensor([3], [2, 2, 2])], ["b", tensor([3], [1, 1, 1])]]);
        expectFloat($, run($, lnw, batch({ x: ft([1, 3], [1, 2, 3]) }), wb), "y", sh(1, 3), f64(-1.449489742783178, 1, 3.449489742783178));
        const gn1 = net1({ x: F(3) }, variant("group_norm", { x: "x", groups: 1n, weight: none, bias: none, eps: 0.0 }));
        expectFloat($, run($, gn1, batch({ x: ft([1, 2, 2], [1, 3, 2, 4]) })), "y", sh(1, 2, 2),
            f64(-1.3416407864998738, 0.4472135954999579, -0.4472135954999579, 1.3416407864998738));
        const gn2 = net1({ x: F(3) }, variant("group_norm", { x: "x", groups: 2n, weight: none, bias: none, eps: 0.0 }));
        expectFloat($, run($, gn2, batch({ x: ft([1, 2, 2], [1, 3, 2, 4]) })), "y", sh(1, 2, 2), f64(-1, 1, -1, 1));
    });

    // ========================================================================
    // Element-wise
    // ========================================================================

    test("binary arithmetic broadcasts", $ => {
        const bin = (op: "add" | "sub" | "mul" | "div" | "pow") => net1({ a: F(1), b: F(1) }, variant(op, { a: "a", b: "b" }));
        expectFloat($, run($, bin("add"), batch({ a: ft([2], [1, 2]), b: ft([1], [10]) })), "y", sh(2), f64(11, 12));
        expectFloat($, run($, bin("sub"), batch({ a: ft([2], [1, 2]), b: ft([2], [3, 1]) })), "y", sh(2), f64(-2, 1));
        expectFloat($, run($, bin("mul"), batch({ a: ft([2], [1.5, 2]), b: ft([2], [2, 3]) })), "y", sh(2), f64(3, 6));
        expectFloat($, run($, bin("div"), batch({ a: ft([2], [1, 2]), b: ft([2], [2, 4]) })), "y", sh(2), f64(0.5, 0.5));
        expectFloat($, run($, bin("pow"), batch({ a: ft([2], [2, 3]), b: ft([1], [2]) })), "y", sh(2), f64(4, 9));
        const iadd = net1({ a: I(2), b: I(1) }, variant("add", { a: "a", b: "b" }));
        expectInteger($, run($, iadd, batch({ a: it([2, 2], [1, 2, 3, 4]), b: it([2], [10, 20]) })), "y", sh(2, 2), i64(11, 22, 13, 24));
    });

    test("unary functions follow their conventions", $ => {
        const un = (op: string) => net1({ x: F(1) }, variant(op as "exp", { x: "x" }));
        const check = (op: string, x: number[], want: number[], tol = 1e-5) =>
            expectFloat($, run($, un(op), batch({ x: ft([x.length], x) })), "y", sh(x.length), f64(...want), tol);
        check("neg", [1, -2], [-1, 2]);
        check("abs", [-1.5, 2], [1.5, 2]);
        check("exp", [0, 1], [1, Math.E]);
        check("log", [1, Math.E], [0, 1]);
        check("log1p", [0, Math.E - 1], [0, 1]);
        check("sqrt", [4, 9], [2, 3]);
        check("softplus", [0, 30], [Math.log(2), 30]);
        check("sigmoid", [0], [0.5]);
        check("tanh", [0], [0]);
        check("relu", [-1, 2], [0, 2]);
        check("silu", [1], [0.7310585786300049]);
        check("sin", [0, Math.PI / 2], [0, 1]);
        check("cos", [0], [1]);
        check("normal_cdf", [0, 1.96], [0.5, 0.9750021048517795]);
        check("log_normal_cdf", [0, -10], [Math.log(0.5), -53.23128515051248], 1e-3);
        check("normal_quantile", [0.5, 0.975], [0, 1.959963984540054]);
        check("log1mexp", [-0.1, -3], [-2.3521684610440907, -0.05106918094270159]);
    });

    test("gelu has its exact and tanh forms, clamp its optional sides, nan_to_num its three replacements", $ => {
        const exact = net1({ x: F(1) }, variant("gelu", { x: "x", approximate: variant("exact", null) }));
        expectFloat($, run($, exact, batch({ x: ft([1], [1]) })), "y", sh(1), f64(0.8413447460685429));
        const tanh = net1({ x: F(1) }, variant("gelu", { x: "x", approximate: variant("tanh", null) }));
        expectFloat($, run($, tanh, batch({ x: ft([1], [1]) })), "y", sh(1), f64(0.8411919906082768));
        const clamp = net1({ x: F(1) }, variant("clamp", { x: "x", min: some(-1.0), max: some(1.0) }));
        expectFloat($, run($, clamp, batch({ x: ft([3], [-2, 0.5, 3]) })), "y", sh(3), f64(-1, 0.5, 1));
        const lower = net1({ x: F(1) }, variant("clamp", { x: "x", min: some(0.0), max: none }));
        expectFloat($, run($, lower, batch({ x: ft([2], [-2, 3]) })), "y", sh(2), f64(0, 3));
        const n2n = net1({ x: F(1) }, variant("nan_to_num", { x: "x", nan: 0.0, posinf: 9.0, neginf: -9.0 }));
        expectFloat($, run($, n2n, batch({ x: ft([4], [NaN, Infinity, -Infinity, 1]) })), "y", sh(4), f64(0, 9, -9, 1));
        const isnan = net1({ x: F(1) }, variant("is_nan", { x: "x" }));
        expectBoolean($, run($, isnan, batch({ x: ft([2], [NaN, 1]) })), "y", sh(2), bools(true, false));
    });

    test("comparisons answer booleans and the logical operations combine them", $ => {
        const cmp = (op: "eq" | "ne" | "lt" | "le" | "gt" | "ge") => net1({ a: F(1), b: F(1) }, variant(op, { a: "a", b: "b" }));
        const b = batch({ a: ft([3], [1, 2, 3]), b: ft([3], [2, 2, 2]) });
        expectBoolean($, run($, cmp("eq"), b), "y", sh(3), bools(false, true, false));
        expectBoolean($, run($, cmp("ne"), b), "y", sh(3), bools(true, false, true));
        expectBoolean($, run($, cmp("lt"), b), "y", sh(3), bools(true, false, false));
        expectBoolean($, run($, cmp("le"), b), "y", sh(3), bools(true, true, false));
        expectBoolean($, run($, cmp("gt"), b), "y", sh(3), bools(false, false, true));
        expectBoolean($, run($, cmp("ge"), b), "y", sh(3), bools(false, true, true));
        const ieq = net1({ a: I(1), b: I(1) }, variant("eq", { a: "a", b: "b" }));
        expectBoolean($, run($, ieq, batch({ a: it([2], [1, 2]), b: it([1], [2]) })), "y", sh(2), bools(false, true));
        const lb = batch({ a: bt([2], [true, false]), b: bt([2], [true, true]) });
        expectBoolean($, run($, net1({ a: Bo(1), b: Bo(1) }, variant("logical_and", { a: "a", b: "b" })), lb), "y", sh(2), bools(true, false));
        expectBoolean($, run($, net1({ a: Bo(1), b: Bo(1) }, variant("logical_or", { a: "a", b: "b" })), lb), "y", sh(2), bools(true, true));
        expectBoolean($, run($, net1({ a: Bo(1) }, variant("logical_not", { x: "a" })), batch({ a: bt([2], [true, false]) })), "y", sh(2), bools(false, true));
    });

    // ========================================================================
    // float64 (docs/neural-networks.md §2)
    // ========================================================================

    test("float64 is an element type of its own: inputs, cast and constant, promoted with float", $ => {
        const add = net1({ a: F64(1), b: F(1) }, variant("add", { a: "a", b: "b" }));
        // 0.2 as a float is 0.20000000298…: the sum is taken in double, of the float's value
        expectFloat64($, run($, add, batch({ a: f64t([1], [0.1]), b: ft([1], [0.2]) })), "y", sh(1), f64(0.1 + Math.fround(0.2)));
        const keep = net1({ a: F64(1), b: F64(1) }, variant("mul", { a: "a", b: "b" }));
        expectFloat64($, run($, keep, batch({ a: f64t([2], [1e-300, 2.5]), b: f64t([2], [1e-10, 4]) })), "y", sh(2), f64(1e-310, 10));
        const cast = net1({ x: F(1) }, variant("cast", { x: "x", dtype: variant("float64", null) }));
        expectFloat64($, run($, cast, batch({ x: ft([1], [0.1]) })), "y", sh(1), f64(Math.fround(0.1)));
        const back = net1({ x: F64(1) }, variant("cast", { x: "x", dtype: variant("float", null) }));
        expectFloat($, run($, back, batch({ x: f64t([1], [0.1]) })), "y", sh(1), f64(Math.fround(0.1)), 0);
        const c = net1({}, variant("constant", { value: variant("float64", 0.1) }));
        expectFloat64($, run($, c, new Map()), "y", sh(), f64(0.1));
        const toInt = net1({ x: F64(1) }, variant("cast", { x: "x", dtype: variant("integer", null) }));
        expectInteger($, run($, toInt, batch({ x: f64t([2], [12345678901234.7, -2.9]) })), "y", sh(2), i64(12345678901234, -2));
        const where = net1({ c: Bo(1), a: F(1), b: F64(1) }, variant("where", { cond: "c", a: "a", b: "b" }));
        expectFloat64($, run($, where, batch({ c: bt([2], [true, false]), a: ft([2], [1, 1]), b: f64t([2], [0.1, 0.1]) })), "y", sh(2), f64(1, 0.1));
        const lt = net1({ a: F(1), b: F64(1) }, variant("lt", { a: "a", b: "b" }));
        expectBoolean($, run($, lt, batch({ a: ft([2], [0.1, 0.1]), b: f64t([2], [0.1, 0.2]) })), "y", sh(2), bools(false, true));
        const cfg = $.let(NeuralNet.runConfig({ device: "cpu" }), NnRunConfigType);
        const w0 = $.let(new Map(), NnWeightsType);
        const mixed = $.let(net1({ a: F64(1), b: I(1) }, variant("add", { a: "a", b: "b" })), NetType);
        const mixedBatch = $.let(batch({ a: f64t([1], [1]), b: it([1], [1]) }), NnBatchType);
        $(Assert.throws(NeuralNet.run(mixed, w0, mixedBatch, ["y"], cfg),
            /nn_run: node 'y': add: takes float or integer operands of one type, got float64 and integer/));
        const declared = $.let(net1({ x: F64(1) }, variant("neg", { x: "x" })), NetType);
        const given = $.let(batch({ x: ft([1], [1]) }), NnBatchType);
        $(Assert.throws(NeuralNet.run(declared, w0, given, ["y"], cfg), /nn_run: input 'x' is float but the network declares float64/));
        const dense = $.let(net1({ x: F64(2) }, variant("linear", { x: "x", weight: "w", bias: none }), { w: param([1, 1]) }), NetType);
        const row = $.let(batch({ x: f64t([1, 1], [1]) }), NnBatchType);
        $(Assert.throws(NeuralNet.run(dense, w0, row, ["y"], cfg), /nn_run: node 'y': linear: x must be float/));
    });

    test("the cumsum of a million values of 1e-3 is within 1e-9 relative of its sum in float64, and is not in float", $ => {
        const cum = (dtype: InputSpec): Net => net1({ x: dtype }, variant("slice", { x: "c", axis: 0n, start: -1n, stop: none }), {}, [
            { name: "c", op: variant("cumsum", { x: "x", axis: 0n }) },
        ]);
        const cfg = $.let(NeuralNet.runConfig({ device: "cpu" }), NnRunConfigType);
        const w0 = $.let(new Map(), NnWeightsType);
        const n64 = $.let(cum(F64(1)), NetType);
        const b64 = $.let(new Map([["x", variant("float64", { shape: [1000000n], data: East.Vector.fill(1000000n, 1e-3) })]]), NnBatchType);
        const last64 = $.let(NeuralNet.run(n64, w0, b64, ["y"], cfg).get("y").unwrap("float64").data.get(0n));
        $(Assert.lessEqual(last64.subtract(1000.0).abs(), 1e-6));
        const n32 = $.let(cum(F(1)), NetType);
        const b32 = $.let(new Map([["x", variant("float", { shape: [1000000n], data: East.Vector.fill(1000000n, 1e-3) })]]), NnBatchType);
        const last32 = $.let(NeuralNet.run(n32, w0, b32, ["y"], cfg).get("y").unwrap("float").data.get(0n));
        $(Assert.greater(last32.subtract(1000.0).abs(), 1e-6));
    });

    // ========================================================================
    // Along an axis
    // ========================================================================

    test("reductions remove the axis and the scans keep it", $ => {
        const ax = (op: string, axis: number) => net1({ x: F(2) }, variant(op as "sum", { x: "x", axis: BigInt(axis) }));
        const b = batch({ x: ft([2, 3], [1, 2, 3, 4, 5, 6]) });
        expectFloat($, run($, ax("sum", 1), b), "y", sh(2), f64(6, 15));
        expectFloat($, run($, ax("sum", 0), b), "y", sh(3), f64(5, 7, 9));
        expectFloat($, run($, ax("mean", -1), b), "y", sh(2), f64(2, 5));
        expectFloat($, run($, ax("max", 1), b), "y", sh(2), f64(3, 6));
        expectFloat($, run($, ax("min", 0), b), "y", sh(3), f64(1, 2, 3));
        expectFloat($, run($, ax("cumsum", 1), b), "y", sh(2, 3), f64(1, 3, 6, 4, 9, 15));
        expectFloat($, run($, ax("logsumexp", 1), batch({ x: ft([1, 2], [0, 0]) })), "y", sh(1), f64(Math.log(2)));
        expectFloat($, run($, ax("softmax", 1), batch({ x: ft([1, 2], [0, Math.log(3)]) })), "y", sh(1, 2), f64(0.25, 0.75));
        expectFloat($, run($, ax("log_softmax", 1), batch({ x: ft([1, 2], [0, 0]) })), "y", sh(1, 2), f64(-Math.log(2), -Math.log(2)));
        expectFloat($, run($, ax("cummax", 1), batch({ x: ft([1, 3], [1, 3, 2]) })), "y", sh(1, 3), f64(1, 3, 3));
        expectFloat($, run($, ax("cummin", 1), batch({ x: ft([1, 3], [3, 1, 2]) })), "y", sh(1, 3), f64(3, 1, 1));
        const am = net1({ x: F(2) }, variant("argmax", { x: "x", axis: 1n }));
        expectInteger($, run($, am, batch({ x: ft([2, 3], [1, 5, 2, 7, 0, 7]) })), "y", sh(2), i64(1, 0));
        const isum = net1({ x: I(2) }, variant("sum", { x: "x", axis: 0n }));
        expectInteger($, run($, isum, batch({ x: it([2, 2], [1, 2, 3, 4]) })), "y", sh(2), i64(4, 6));
    });

    // ========================================================================
    // Attention
    // ========================================================================

    test("attention softmaxes scaled scores over the allowed keys", $ => {
        const attn = (mask: ValueTypeOf<typeof NeuralNet.Types.NnMaskType>, scale: number | null, extra: Record<string, InputSpec> = {}, bias: string | null = null) => net1(
            { q: F(2), k: F(2), v: F(2), ...extra },
            variant("attention", { q: "q", k: "k", v: "v", heads: 1n, mask, bias: bias === null ? none : some(bias), scale: scale === null ? none : some(scale), dropout: variant("none", null) }),
        );
        const qkv = { q: ft([2, 2], [1, 0, 0, 1]), k: ft([2, 2], [1, 0, 0, 1]), v: ft([2, 2], [1, 2, 3, 4]) };
        expectFloat($, run($, attn(variant("none", null), 1.0), batch(qkv)), "y", sh(2, 2),
            f64(1.5378828427399902, 2.5378828427399904, 2.46211715726001, 3.4621171572600096));
        expectFloat($, run($, attn(variant("causal", null), 1.0), batch(qkv)), "y", sh(2, 2),
            f64(1, 2, 2.46211715726001, 3.4621171572600096));
        expectFloat($, run($, attn(variant("segments", { ids: "ids", causal: false }), 1.0, { ids: I(1) }), batch({ ...qkv, ids: it([2], [0, 1]) })),
            "y", sh(2, 2), f64(1, 2, 3, 4));
        expectFloat($, run($, attn(variant("key_sets", { ptr: "ptr", keys: "keys" }), 1.0, { ptr: I(1), keys: I(1) }),
            batch({ ...qkv, ptr: it([3], [0, 0, 2]), keys: it([2], [0, 1]) })), "y", sh(2, 2), f64(0, 0, 2.46211715726001, 3.4621171572600096));
        expectFloat($, run($, attn(variant("none", null), 1.0, { bias: F(3) }, "bias"), batch({ ...qkv, bias: ft([1, 2, 2], [0, 1000, 0, 1000]) })),
            "y", sh(2, 2), f64(3, 4, 3, 4));
        // the default scale is 1/√dh: with dh = 2 the scores halve their difference
        const p = Math.exp(Math.SQRT1_2) / (1 + Math.exp(Math.SQRT1_2));
        expectFloat($, run($, attn(variant("none", null), null), batch(qkv)), "y", sh(2, 2),
            f64(p + 3 * (1 - p), 2 * p + 4 * (1 - p), (1 - p) + 3 * p, 2 * (1 - p) + 4 * p));
    });

    test("attention splits d across heads and handles a batch dimension", $ => {
        // two heads of one dimension each: head 0 sees columns 0, head 1 columns 1, with a causal mask
        const net = net1({ q: F(3), k: F(3), v: F(3) }, variant("attention", { q: "q", k: "k", v: "v", heads: 2n, mask: variant("causal", null), bias: none, scale: some(1.0), dropout: variant("none", null) }));
        const q = ft([1, 2, 2], [1, 0, 1, 0]);
        const k = ft([1, 2, 2], [1, 0, 0, 0]);
        const v = ft([1, 2, 2], [1, 10, 2, 20]);
        // row 0 attends key 0 only: [1, 10]; row 1: head 0 scores [1, 0] → p = [e/(1+e), 1/(1+e)]; head 1 scores [0, 0] → uniform
        const e = Math.E;
        expectFloat($, run($, net, batch({ q, k, v })), "y", sh(1, 2, 2), f64(1, 10, (e * 1 + 2) / (1 + e), 15));
    });

    test("attention over a segments mask answers the dense mask's answer, ids in any order and batched", $ => {
        const T = 40, d = 8, heads = 2;
        type Mask = ValueTypeOf<typeof NeuralNet.Types.NnMaskType>;
        const attn = (mask: Mask, rank: number, extra: Record<string, InputSpec>, bias: string | null) => net1(
            { q: F(rank), k: F(rank), v: F(rank), ...extra },
            variant("attention", { q: "q", k: "k", v: "v", heads: BigInt(heads), mask, bias: bias === null ? none : some(bias), scale: none, dropout: variant("none", null) }),
        );
        for (const [lead, causal, seed] of [[0, false, 11], [0, true, 12], [2, false, 13], [2, true, 14]] as const) {
            const B = Math.max(lead, 1);
            const shape = lead ? [B, T, d] : [T, d];
            const q = ft(shape, floats(B * T * d, seed));
            const k = ft(shape, floats(B * T * d, seed + 100));
            const v = ft(shape, floats(B * T * d, seed + 200));
            // ids out of order, from six values, with one token alone under its own id
            const ids = ints(B * T, 6, seed + 300);
            for (let b = 0; b < B; b++) ids[b * T] = 9;
            // the dense answer: the same mask as an additive bias over `none`
            const bias = new Array<number>(B * T * T).fill(-1e30);
            for (let b = 0; b < B; b++)
                for (let i = 0; i < T; i++)
                    for (let j = 0; j < T; j++)
                        if (ids[b * T + i] === ids[b * T + j] && (!causal || j <= i)) bias[(b * T + i) * T + j] = 0;
            const dense = run($, attn(variant("none", null), lead ? 3 : 2, { bias: F(lead ? 4 : 3) }, "bias"),
                batch({ q, k, v, bias: ft(lead ? [B, 1, T, T] : [1, T, T], bias) }));
            const want = $.let(dense.get("y").unwrap("float"));
            const structured = run($, attn(variant("segments", { ids: "ids", causal }), lead ? 3 : 2, { ids: I(lead ? 2 : 1) }, null),
                batch({ q, k, v, ids: it(lead ? [B, T] : [T], ids) }));
            const got = $.let(structured.get("y").unwrap("float"));
            $(Assert.equal(got.shape, want.shape));
            $(Assert.lessEqual(got.data.map(($, x, i) => x.subtract(want.data.get(i)).abs()).max(), 1e-5));
        }
    });

    test("attention over a key_sets mask answers the dense mask's answer, and refuses a key listed twice", $ => {
        const Tq = 30, Tk = 20, d = 8, heads = 2;
        type Mask = ValueTypeOf<typeof NeuralNet.Types.NnMaskType>;
        const attn = (mask: Mask, extra: Record<string, InputSpec>, bias: string | null) => net1(
            { q: F(2), k: F(2), v: F(2), ...extra },
            variant("attention", { q: "q", k: "k", v: "v", heads: BigInt(heads), mask, bias: bias === null ? none : some(bias), scale: none, dropout: variant("none", null) }),
        );
        const q = ft([Tq, d], floats(Tq * d, 21));
        const k = ft([Tk, d], floats(Tk * d, 22));
        const v = ft([Tk, d], floats(Tk * d, 23));
        const r = stream(24);
        const ptr: number[] = [0];
        const keys: number[] = [];
        for (let i = 0; i < Tq; i++) {
            const chosen = new Set<number>();
            const count = 1 + Math.floor(r() * 6);
            while (chosen.size < count) chosen.add(Math.floor(r() * Tk) % Tk);
            keys.push(...[...chosen].sort((a, b) => a - b));
            ptr.push(keys.length);
        }
        const bias = new Array<number>(Tq * Tk).fill(-1e30);
        for (let i = 0; i < Tq; i++)
            for (let p = ptr[i] ?? 0; p < (ptr[i + 1] ?? 0); p++) bias[i * Tk + (keys[p] ?? 0)] = 0;
        const dense = run($, attn(variant("none", null), { bias: F(3) }, "bias"), batch({ q, k, v, bias: ft([1, Tq, Tk], bias) }));
        const want = $.let(dense.get("y").unwrap("float"));
        const structured = run($, attn(variant("key_sets", { ptr: "ptr", keys: "keys" }), { ptr: I(1), keys: I(1) }, null),
            batch({ q, k, v, ptr: it([Tq + 1], ptr), keys: it([keys.length], keys) }));
        const got = $.let(structured.get("y").unwrap("float"));
        $(Assert.equal(got.shape, want.shape));
        $(Assert.lessEqual(got.data.map(($, x, i) => x.subtract(want.data.get(i)).abs()).max(), 1e-5));
        const cfg = $.let(NeuralNet.runConfig({ device: "cpu" }), NnRunConfigType);
        const n = $.let(attn(variant("key_sets", { ptr: "ptr", keys: "keys" }), { ptr: I(1), keys: I(1) }, null), NetType);
        const twice = $.let(batch({
            q: ft([2, d], floats(2 * d, 25)), k: ft([2, d], floats(2 * d, 26)), v: ft([2, d], floats(2 * d, 27)),
            ptr: it([3], [0, 2, 2]), keys: it([2], [1, 1]),
        }), NnBatchType);
        $(Assert.throws(NeuralNet.run(n, $.let(new Map(), NnWeightsType), twice, ["y"], cfg),
            /nn_run: node 'y': attention: the mask lists key 1 twice for query 0/));
    });

    test("rotary turns each head's halves by the position's angle", $ => {
        const net = net1({ x: F(2), pos: I(1) }, variant("rotary", { x: "x", positions: "pos", heads: 1n, base: 10000.0, convention: variant("halves", null) }));
        const out = run($, net, batch({ x: ft([2, 2], [1, 0, 1, 0]), pos: it([2], [0, 1]) }));
        expectFloat($, out, "y", sh(2, 2), f64(1, 0, 0.5403023058681398, 0.8414709848078965));
    });

    // ========================================================================
    // Training and noise
    // ========================================================================

    test("dropout is the identity outside training, stop_gradient always", $ => {
        const drop = net1({ x: F(1) }, variant("dropout", { x: "x", p: 0.5 }));
        expectFloat($, run($, drop, batch({ x: ft([3], [1, 2, 3]) })), "y", sh(3), f64(1, 2, 3));
        const sg = net1({ x: F(1) }, variant("stop_gradient", { x: "x" }));
        expectFloat($, run($, sg, batch({ x: ft([2], [1, 2]) })), "y", sh(2), f64(1, 2));
    });

    test("dropout in training keeps each element with probability 1 - p, scaled", $ => {
        const drop = net1({ x: F(1) }, variant("dropout", { x: "x", p: 0.5 }));
        const x = new Array(2000).fill(1.0);
        const out = run($, drop, batch({ x: ft([2000], x) }), new Map(), ["y"], 3n, true);
        const y = $.let(out.get("y").unwrap("float").data);
        // every kept element is 2, every dropped one 0, and about half are kept
        $(Assert.equal(y.map(($, v) => v.multiply(v.subtract(2.0)).abs()).max(), 0.0));
        $(Assert.between(y.sum(), 1600.0, 2400.0));
    });

    test("random_normal and random_uniform draw tensors shaped like an operand", $ => {
        const like = ft([2000], new Array(2000).fill(0));
        const normal = net1({ like: F(1) }, variant("random_normal", { like: "like", keys: none, dtype: none }));
        const n = $.let(run($, normal, batch({ like }), new Map(), ["y"], 1n).get("y").unwrap("float"));
        $(Assert.equal(n.shape, sh(2000)));
        $(Assert.between(n.data.sum().divide(2000.0), -0.15, 0.15));
        $(Assert.between(n.data.map(($, v) => v.multiply(v)).sum().divide(2000.0), 0.8, 1.2));
        const uniform = net1({ like: F(1) }, variant("random_uniform", { like: "like", keys: none, dtype: none }));
        const u = $.let(run($, uniform, batch({ like }), new Map(), ["y"], 1n).get("y").unwrap("float"));
        $(Assert.greaterEqual(u.data.min(), 0.0));
        $(Assert.less(u.data.max(), 1.0));
        $(Assert.between(u.data.sum().divide(2000.0), 0.4, 0.6));
    });

    // ========================================================================
    // Draws keyed by row (R25, R26), the weight cache (R24), torch state dicts (R28)
    // ========================================================================

    test("a row's draws depend on its key alone: the same in one batch and in batches of 1, 7 and 100", $ => {
        const rows = 1000, width = 3;
        const keys = Array.from({ length: rows }, (_, i) => (i * 7919) % 100003);
        const zeros = (n: number) => new Array<number>(n).fill(0);
        const draws = (op: "random_uniform" | "random_normal", keyed: boolean) =>
            net1({ like: F(2), keys: I(1) }, variant(op, { like: "like", keys: keyed ? some("keys") : none, dtype: none }));
        for (const op of ["random_uniform", "random_normal"] as const) {
            const whole = $.let(run($, draws(op, true), batch({ like: ft([rows, width], zeros(rows * width)), keys: it([rows], keys) }), new Map(), ["y"], 5n)
                .get("y").unwrap("float").data);
            $(Assert.equal(whole.length(), BigInt(rows * width)));
            for (const [size, starts] of [[1, [0, 123, 999]], [7, [0, 497, 993]], [100, [0, 900]]] as const) {
                for (const start of starts) {
                    const part = $.let(run($, draws(op, true), batch({
                        like: ft([size, width], zeros(size * width)), keys: it([size], keys.slice(start, start + size)),
                    }), new Map(), ["y"], 5n).get("y").unwrap("float").data);
                    $(Assert.equal(part.map(($, v, i) => v.subtract(whole.get(i.add(BigInt(start * width)))).abs()).max(), 0.0));
                }
            }
            // without keys a row is keyed by its position: a batch of the first rows answers the whole's first rows
            const byPosition = $.let(run($, draws(op, true), batch({ like: ft([rows, width], zeros(rows * width)), keys: it([rows], keys.map((_, i) => i)) }), new Map(), ["y"], 5n)
                .get("y").unwrap("float").data);
            const head = $.let(run($, draws(op, false), batch({ like: ft([4, width], zeros(4 * width)), keys: it([4], [0, 0, 0, 0]) }), new Map(), ["y"], 5n)
                .get("y").unwrap("float").data);
            $(Assert.equal(head.map(($, v, i) => v.subtract(byPosition.get(i)).abs()).max(), 0.0));
            // another seed draws other values
            const other = $.let(run($, draws(op, true), batch({ like: ft([rows, width], zeros(rows * width)), keys: it([rows], keys) }), new Map(), ["y"], 6n)
                .get("y").unwrap("float").data);
            $(Assert.greater(other.map(($, v, i) => v.subtract(whole.get(i)).abs()).max(), 0.0));
        }
        // the uniforms are on [0, 1), the normals standard, to the eye
        const u = $.let(run($, draws("random_uniform", true), batch({ like: ft([rows, width], zeros(rows * width)), keys: it([rows], keys) }), new Map(), ["y"], 5n).get("y").unwrap("float").data);
        $(Assert.greaterEqual(u.min(), 0.0));
        $(Assert.less(u.max(), 1.0));
        $(Assert.between(u.sum().divide(rows * width), 0.47, 0.53));
        const n = $.let(run($, draws("random_normal", true), batch({ like: ft([rows, width], zeros(rows * width)), keys: it([rows], keys) }), new Map(), ["y"], 5n).get("y").unwrap("float").data);
        $(Assert.between(n.sum().divide(rows * width), -0.06, 0.06));
        $(Assert.between(n.map(($, v) => v.multiply(v)).sum().divide(rows * width), 0.9, 1.1));
    });

    test("one seed draws what the python runner drew: uniforms bit for bit, normals within 1e-6, in a module, a loop and a dropout", $ => {
        const family = ref.draws;
        const net = $.let(family.net, NetType);
        const b = $.let(family.batch, NnBatchType);
        const cfg = $.let(NeuralNet.runConfig({ device: "cpu", seed: 11n, training: true }), NnRunConfigType);
        const names = [...family.outputs.keys()];
        const out = $.let(NeuralNet.run(net, $.let(new Map(), NnWeightsType), b, names, cfg));
        for (const [name, want] of family.outputs) {
            if (want.type !== "float") continue;
            const exact = name === "u_keyed" || name === "u_pos" || name === "called" || name === "scalar" || name === "dropped";
            const got = $.let(out.get(name).unwrap("float"));
            $(Assert.equal(got.shape, want.value.shape));
            if (exact) {
                $(Assert.equal(got.data, want.value.data as Float64Array));
            } else {
                const expected = $.let(want.value.data as Float64Array);
                $(Assert.lessEqual(got.data.map(($, v, i) => v.subtract(expected.get(i)).abs().divide(expected.get(i).abs().add(1.0))).max(), 1e-6));
            }
        }
        // the dropout kept each element of ones at 2 or dropped it to 0
        const dropped = $.let(out.get("dropped").unwrap("float").data);
        $(Assert.equal(dropped.map(($, v) => v.multiply(v.subtract(2.0)).abs()).max(), 0.0));
    });

    test("nn_run sees a changed weight: the prepared form follows the weights' vectors, not their first bytes", $ => {
        const net = net1({ x: F(2) }, variant("linear", { x: "x", weight: "w", bias: none }), { w: param([1, 1]) });
        const b = batch({ x: ft([1, 1], [2]) });
        const times2: Weights = new Map([["w", tensor([1, 1], [2])]]);
        const times3: Weights = new Map([["w", tensor([1, 1], [3])]]);
        expectFloat($, run($, net, b, times2), "y", sh(1, 1), f64(4));
        expectFloat($, run($, net, b, times3), "y", sh(1, 1), f64(6));
        expectFloat($, run($, net, b, times2), "y", sh(1, 1), f64(4));
        // a weights value built afresh with the same bytes answers the same
        const again: Weights = new Map([["w", tensor([1, 1], [3])]]);
        expectFloat($, run($, net, b, again), "y", sh(1, 1), f64(6));
    });

    test("nn_import_torch reads a torch-trained state dict, which answers what torch answered; nn_export_torch round-trips it exactly", $ => {
        const blob = $.let(torchRef.stateDict, BlobType);
        const names = $.let(torchRef.names, DictType(StringType, StringType));
        const w = $.let(NeuralNet.importTorch(blob, names));
        $(Assert.equal(w.keys(), new Set(["w1", "b1", "w2", "b2"])));
        $(Assert.equal(w.get("w1").shape, sh(5, 3)));
        const net = $.let(torchRef.net, NetType);
        const b = $.let(torchRef.batch, NnBatchType);
        const cfg = $.let(NeuralNet.runConfig({ device: "cpu" }), NnRunConfigType);
        const out = $.let(NeuralNet.run(net, w, b, ["y"], cfg));
        const want = torchRef.outputs.get("y");
        if (want === undefined || want.type !== "float") throw new Error("the fixture has no float y");
        expectFloat($, out, "y", want.value.shape, want.value.data as Float64Array, 1e-5);
        // export then import: every tensor back exactly (float32 → f64 → float32 is exact)
        const again = $.let(NeuralNet.importTorch(NeuralNet.exportTorch(w, names), names));
        for (const name of ["w1", "b1", "w2", "b2"]) {
            $(Assert.equal(again.get(name).shape, w.get(name).shape));
            $(Assert.equal(again.get(name).data, w.get(name).data));
        }
        // a torch name no entry maps keeps itself
        const raw = $.let(NeuralNet.importTorch(blob, $.let(new Map(), DictType(StringType, StringType))));
        $(Assert.equal(raw.keys(), new Set(["0.weight", "0.bias", "2.weight", "2.bias"])));
        $(Assert.equal(raw.get("0.weight").data, w.get("w1").data));
        // the refusals
        $(Assert.throws(NeuralNet.importTorch(blob, $.let(new Map([["w9", "9.weight"]]), DictType(StringType, StringType))),
            /nn_import_torch: the state dict has no '9\.weight' \(named for 'w9'\)/));
        $(Assert.throws(NeuralNet.importTorch($.let(new Uint8Array([80, 75, 3, 4, 9, 9]), BlobType), names), /nn_import_torch: the blob is not a torch state dict/));
        $(Assert.throws(NeuralNet.exportTorch(w, $.let(new Map([["w1", "same"], ["w2", "same"]]), DictType(StringType, StringType))),
            /nn_export_torch: two weights are named 'same' for torch/));
    });

    // ========================================================================
    // Structure
    // ========================================================================

    test("call runs a module under a weight prefix, and nn_init names its weights by it", $ => {
        const net: Net = {
            inputs: new Map([["x", F(1)]]),
            params: new Map(),
            modules: new Map([["scale", {
                inputs: new Map([["x", F(1)]]),
                params: new Map([["s", param([1], variant("constant", 3.0))]]),
                modules: new Map(),
                nodes: [{ name: "y", op: variant("mul", { a: "x", b: "s" }) }],
                outputs: new Map([["y", "y"], ["twice", "y"]]),
            }]]),
            nodes: [
                { name: "a", op: variant("call", { module: "scale", prefix: "first", inputs: new Map([["x", "x"]]), training: none, precision: none }) },
                { name: "b", op: variant("call", { module: "scale", prefix: "second", inputs: new Map([["x", "a.y"]]), training: none, precision: none }) },
                { name: "y", op: variant("add", { a: "b.y", b: "b.twice" }) },
            ],
            outputs: new Map([["y", "y"], ["a", "a.y"]]),
        };
        const n = $.let(net, NetType);
        const w = $.let(NeuralNet.init(n, 0n));
        $(Assert.equal(w.keys(), new Set(["first.s", "second.s"])));
        $(Assert.equal(w.get("first.s").data, f64(3)));
        const weights: Weights = new Map([["first.s", tensor([1], [2])], ["second.s", tensor([1], [5])]]);
        const out = run($, net, batch({ x: ft([2], [1, 2]) }), weights, ["y", "a"]);
        expectFloat($, out, "a", sh(2), f64(2, 4));
        expectFloat($, out, "y", sh(2), f64(20, 40));
    });

    test("loop carries values for fixed steps, feeds the step, and stops on a boolean output", $ => {
        const body = (nodes: Net["nodes"], outputs: [string, string][], extraInputs: [string, InputSpec][] = []): Net => ({
            inputs: new Map([["x", F(1)], ...extraInputs]),
            params: new Map(),
            modules: new Map(),
            nodes,
            outputs: new Map(outputs),
        });
        const doubling: Net = net1({ x0: F(1) }, variant("loop", {
            body: body([{ name: "two", op: variant("constant", { value: variant("float", 2.0) }) }, { name: "x2", op: variant("mul", { a: "x", b: "two" }) }], [["x", "x2"]]),
            carried: new Map([["x", "x0"]]), inputs: new Map(), step: none, steps: variant("fixed", 3n),
        }));
        expectFloat($, run($, doubling, batch({ x0: ft([1], [1]) })), "y", sh(1), f64(8));
        const stepping: Net = net1({ x0: F(1) }, variant("loop", {
            body: body([
                { name: "fs", op: variant("cast", { x: "step", dtype: variant("float", null) }) },
                { name: "x2", op: variant("add", { a: "x", b: "fs" }) },
            ], [["x", "x2"]], [["step", I(0)]]),
            carried: new Map([["x", "x0"]]), inputs: new Map(), step: some("step"), steps: variant("fixed", 4n),
        }));
        expectFloat($, run($, stepping, batch({ x0: ft([1], [0]) })), "y", sh(1), f64(6));
        const until: Net = net1({ x0: F(1), limit: F(1) }, variant("loop", {
            body: body([
                { name: "one", op: variant("constant", { value: variant("float", 1.0) }) },
                { name: "x2", op: variant("add", { a: "x", b: "one" }) },
                { name: "ge", op: variant("ge", { a: "x2", b: "limit" }) },
                { name: "done", op: variant("reshape", { x: "ge", shape: [] }) },
            ], [["x", "x2"], ["done", "done"]], [["limit", F(1)]]),
            carried: new Map([["x", "x0"]]), inputs: new Map([["limit", "limit"]]), step: none, steps: variant("until", { output: "done", max: 100n }),
        }));
        expectFloat($, run($, until, batch({ x0: ft([1], [0]), limit: ft([1], [5]) })), "y", sh(1), f64(5));
    });

    test("nn_run evaluates only what the asked outputs need", $ => {
        // the unasked output divides by zero on an integer path that would fail: never evaluated
        const net: Net = {
            inputs: new Map([["x", F(1)], ["idx", I(1)]]), params: new Map(), modules: new Map(),
            nodes: [{ name: "bad", op: variant("gather", { table: "x", index: "idx" }) }, { name: "y", op: variant("neg", { x: "x" }) }],
            outputs: new Map([["y", "y"], ["bad", "bad"]]),
        };
        const out = run($, net, batch({ x: ft([2], [1, 2]), idx: it([1], [9]) }));
        expectFloat($, out, "y", sh(2), f64(-1, -2));
    });

    // ========================================================================
    // nn_init
    // ========================================================================

    test("nn_init draws every parameter's shape by its initialisation", $ => {
        const net: Net = {
            inputs: new Map([["x", F(2)]]),
            params: new Map([
                ["z", param([2, 3], variant("zeros", null))],
                ["o", param([4], variant("ones", null))],
                ["c", param([], variant("constant", -1.5))],
                ["n", param([50, 50], variant("normal", 0.1))],
                ["u", param([100], variant("uniform", 0.25))],
                ["xu", param([3, 2], variant("xavier_uniform", null))],
                ["xn", param([3, 2], variant("xavier_normal", null))],
                ["ku", param([3, 2], variant("kaiming_uniform", null))],
                ["kn", param([3, 2], variant("kaiming_normal", null))],
            ]),
            modules: new Map(),
            nodes: [{ name: "y", op: variant("neg", { x: "x" }) }],
            outputs: new Map([["y", "y"]]),
        };
        const n0 = $.let(net, NetType);
        const w = $.let(NeuralNet.init(n0, 42n));
        $(Assert.equal(w.get("z").shape, sh(2, 3)));
        $(Assert.equal(w.get("z").data, f64(0, 0, 0, 0, 0, 0)));
        $(Assert.equal(w.get("o").data, f64(1, 1, 1, 1)));
        $(Assert.equal(w.get("c").shape, sh()));
        $(Assert.equal(w.get("c").data, f64(-1.5)));
        const n = $.let(w.get("n").data);
        $(Assert.equal(n.length(), 2500n));
        $(Assert.between(n.map(($, v) => v.multiply(v)).sum().divide(2500.0), 0.007, 0.013));
        const u = $.let(w.get("u").data);
        $(Assert.lessEqual(u.map(($, v) => v.abs()).max(), 0.25));
        $(Assert.greater(u.map(($, v) => v.abs()).max(), 0.1));
        $(Assert.lessEqual(w.get("xu").data.map(($, v) => v.abs()).max(), 1.0954451150103321));
        $(Assert.lessEqual(w.get("ku").data.map(($, v) => v.abs()).max(), 1.7320508075688772));
        $(Assert.equal(w.get("xn").shape, sh(3, 2)));
        $(Assert.greater(w.get("kn").data.map(($, v) => v.abs()).max(), 0.0));
        // the same seed draws the same weights
        const n1 = $.let(net, NetType);
        const again = $.let(NeuralNet.init(n1, 42n));
        $(Assert.equal(again.get("n").data, w.get("n").data));
    });

    // ========================================================================
    // Refusals (docs/neural-networks.md §6)
    // ========================================================================

    test("the specification's refusals are worded the same on every runner", $ => {
        const cfg = $.let(NeuralNet.runConfig({ device: "cpu" }), NnRunConfigType);
        const w0 = $.let(new Map(), NnWeightsType);
        const bx = $.let(batch({ x: ft([2], [1, 2]) }), NnBatchType);
        const attempt = (net: Net, b = bx, w = w0, outputs = ["y"]) => {
            const n = $.let(net, NetType);
            return NeuralNet.run(n, w, b, outputs, cfg);
        };

        $(Assert.throws(attempt(net1({ x: F(1) }, variant("add", { a: "x", b: "q" }))), /nn_run: node 'y' names an unknown operand 'q'/));
        $(Assert.throws(attempt(net1({ x: F(1) }, variant("add", { a: "x", b: "z" }), {}, [])), /names an unknown operand 'z'/));
        const forward: Net = {
            inputs: new Map([["x", F(1)]]), params: new Map(), modules: new Map(),
            nodes: [{ name: "y", op: variant("neg", { x: "z" }) }, { name: "z", op: variant("neg", { x: "x" }) }],
            outputs: new Map([["y", "y"]]),
        };
        $(Assert.throws(attempt(forward), /nn_run: node 'y' uses 'z' before it is defined/));
        $(Assert.throws(attempt(net1({ x: F(1), y: F(1) }, variant("neg", { x: "x" }))), /nn_run: 'y' is defined twice/));
        $(Assert.throws(attempt(net1({ x: F(1) }, variant("neg", { x: "x" })), bx, w0, ["z"]), /nn_run: unknown output 'z'/));
        $(Assert.throws(attempt(net1({ x: F(1), m: F(1) }, variant("add", { a: "x", b: "m" }))), /nn_run: the batch has no input 'm'/));
        $(Assert.throws(attempt(net1({ x: F(2) }, variant("neg", { x: "x" }))), /nn_run: input 'x' has rank 1 but the network declares rank 2/));
        $(Assert.throws(attempt(net1({ x: I(1) }, variant("neg", { x: "x" }))), /nn_run: input 'x' is float but the network declares integer/));
        $(Assert.throws(attempt(net1({ x: F(1) }, variant("mul", { a: "x", b: "w" }), { w: param([2]) })), /nn_run: the weights have no parameter 'w'/));
        const wrong = $.let(new Map([["w", tensor([3], [1, 1, 1])]]), NnWeightsType);
        $(Assert.throws(attempt(net1({ x: F(1) }, variant("mul", { a: "x", b: "w" }), { w: param([2]) }), bx, wrong),
            /nn_run: parameter 'w' has shape \[3\] but the network declares \[2\]/));
        const lin = $.let(new Map([["w", tensor([2, 3], [1, 1, 1, 1, 1, 1])]]), NnWeightsType);
        const bRow = $.let(batch({ x: ft([1, 2], [1, 2]) }), NnBatchType);
        $(Assert.throws(attempt(net1({ x: F(2) }, variant("linear", { x: "x", weight: "w", bias: none }), { w: param([2, 3]) }),
            bRow, lin), /nn_run: node 'y': linear: x has 2 columns but weight has 3/));
        $(Assert.throws(attempt(net1({ x: F(1), i: I(1) }, variant("add", { a: "x", b: "i" }))),
            /nn_run: node 'y': add: takes float or integer operands of one type, got float and integer/));
        const several: Net = {
            inputs: new Map([["x", F(1)]]),
            params: new Map(),
            modules: new Map([["m", { inputs: new Map([["x", F(1)]]), params: new Map(), modules: new Map(),
                nodes: [{ name: "n", op: variant("neg", { x: "x" }) }], outputs: new Map([["a", "n"], ["b", "x"]]) }]]),
            nodes: [{ name: "c", op: variant("call", { module: "m", prefix: "m", inputs: new Map([["x", "x"]]), training: none, precision: none }) },
                { name: "y", op: variant("neg", { x: "c" }) }],
            outputs: new Map([["y", "y"]]),
        };
        $(Assert.throws(attempt(several), /nn_run: 'c' holds several tensors: name one as 'c\.<name>'/));
        $(Assert.throws(attempt(net1({ x: F(1) }, variant("reshape", { x: "x", shape: [3n] }))), /nn_run: node 'y': reshape: cannot reshape \[2\] to \[3\]/));
    });

    // ========================================================================
    // The reference families: what hand-written torch answered (f32)
    // ========================================================================

    for (const [label, family] of [
        ["the ragged grouped transformer", ref.raggedTransformer],
        ["the conditioned 1-D U-Net", ref.conditionedUnet],
        ["the head on the events a mask selects, written back by their indices", ref.headSelection],
        ["the time grid from range into a sinusoidal embedding", ref.timeGrid],
        ["rotary under both pairing conventions", ref.rotaryConventions],
        ["rotary at a head dimension that is no power of two, far along the sequence", ref.rotaryOddHead],
    ] as const) {
        test(`${label} answers what torch answered, to tolerance`, $ => {
            const net = $.let(family.net, NetType);
            const weights = $.let(family.weights, NnWeightsType);
            const b = $.let(family.batch, NnBatchType);
            const cfg = $.let(NeuralNet.runConfig({ device: "cpu" }), NnRunConfigType);
            const names = [...family.outputs.keys()];
            const out = $.let(NeuralNet.run(net, weights, b, names, cfg));
            for (const [name, want] of family.outputs) {
                if (want.type === "float") {
                    expectFloat($, out, name, want.value.shape, want.value.data as Float64Array, 1e-4);
                } else if (want.type === "integer") {
                    expectInteger($, out, name, want.value.shape, want.value.data as BigInt64Array);
                }
            }
        });
    }

    test("the U-Net's SDE sampler answers a finite sample of the data's shape on every runner", $ => {
        const family = ref.conditionedUnet;
        const net = $.let(family.net, NetType);
        const weights = $.let(family.weights, NnWeightsType);
        const b = $.let(family.batch, NnBatchType);
        const cfg = $.let(NeuralNet.runConfig({ device: "cpu", seed: 5n }), NnRunConfigType);
        const out = $.let(NeuralNet.run(net, weights, b, ["sde_sample"], cfg));
        const t = $.let(out.get("sde_sample").unwrap("float"));
        $(Assert.equal(t.shape, sh(2, 2, 8)));
        $(Assert.less(t.data.map(($, v) => v.abs()).max(), 100.0));
    });

    // ========================================================================
    // R32, R33, R37, R40, R41, R42, R43, R44 + non-finite constant contract
    // ========================================================================

    test("R32: key_sets sparse bias ([pairs, heads] & [pairs, 1]) with -inf masking matches dense", $ => {
        const Tq = 6, Tk = 5, d = 8, heads = 2;
        const q = ft([Tq, d], floats(Tq * d, 41));
        const k = ft([Tk, d], floats(Tk * d, 42));
        const v = ft([Tk, d], floats(Tk * d, 43));
        // Query 0 has keys [0, 1, 2]; query 1 has [1, 3]; query 2 has all -inf on head 0; query 3 is empty; queries 4-5 mixed
        const ptr = [0, 3, 5, 7, 7, 9, 12];
        const keys = [0, 1, 2, 1, 3, 0, 4, 2, 3, 0, 2, 4];
        const pairs = keys.length;

        // Per-head sparse bias [pairs, heads], with -Infinity masking selected pairs and ALL pairs of query 2 on head 0
        const sparseH = [
            0.2, -0.3,   -Infinity, 0.4,  0.1, 0.5,   // q0: key 1 masked on head 0
            -0.5, 0.2,   0.3, -Infinity,              // q1: key 3 masked on head 1
            -Infinity, 0.1,  -Infinity, -0.2,         // q2: ALL keys masked on head 0 -> 0 on head 0!
            0.4, 0.1,    -0.2, 0.3,                   // q4
            0.0, 0.0,    -Infinity, 0.2,  0.5, -0.1,  // q5
        ];
        // Dense reference [heads, Tq, Tk] with -Infinity everywhere else
        const denseBias = new Array<number>(heads * Tq * Tk).fill(-Infinity);
        for (let i = 0; i < Tq; i++) {
            for (let p = ptr[i]!; p < ptr[i + 1]!; p++) {
                const kj = keys[p]!;
                for (let h = 0; h < heads; h++) {
                    denseBias[(h * Tq + i) * Tk + kj] = sparseH[p * heads + h]!;
                }
            }
        }
        const sparseNet = NeuralNet.build($, (_$, g) => {
            const qn = g.input("q", 2), kn = g.input("k", 2), vn = g.input("v", 2);
            const pn = g.input("ptr", 1, "integer"), ksn = g.input("keys", 1, "integer"), bn = g.input("bias", 2);
            return { y: g.attention(qn, kn, vn, heads, { mask: { key_sets: { ptr: pn, keys: ksn } }, bias: bn }) };
        });
        const denseNet = NeuralNet.build($, (_$, g) => {
            const qn = g.input("q", 2), kn = g.input("k", 2), vn = g.input("v", 2), bn = g.input("bias", 3);
            return { y: g.attention(qn, kn, vn, heads, { bias: bn }) };
        });
        const gotH = $.let(run($, sparseNet, batch({ q, k, v, ptr: it([Tq + 1], ptr), keys: it([pairs], keys), bias: ft([pairs, heads], sparseH) })).get("y").unwrap("float"));
        const wantH = $.let(run($, denseNet, batch({ q, k, v, bias: ft([heads, Tq, Tk], denseBias) })).get("y").unwrap("float"));
        $(Assert.equal(gotH.shape, sh(Tq, d)));
        // All-masked query 2 head 0 (indices 16..19) and empty query 3 (indices 24..31) must be exact 0, no NaNs
        $(Assert.equal(gotH.data.slice(16n, 20n).map(($, x) => x.abs()).max(), 0.0));
        $(Assert.equal(gotH.data.slice(24n, 32n).map(($, x) => x.abs()).max(), 0.0));
        // Matches dense everywhere query has at least one unmasked key (dense has NaN on all-inf rows unless masked -> compare non-q2/q3 rows)
        for (const row of [0, 1, 4, 5]) {
            const s = BigInt(row * d), e = BigInt((row + 1) * d);
            $(Assert.lessEqual(gotH.data.slice(s, e).map(($, x, i) => x.subtract(wantH.data.get(i.add(s))).abs()).max(), 1e-5));
        }

        // Broadcast [pairs, 1] sparse bias
        const sparse1 = floats(pairs, 44);
        const dense1 = new Array<number>(Tq * Tk).fill(-1e30);
        for (let i = 0; i < Tq; i++) {
            for (let p = ptr[i]!; p < ptr[i + 1]!; p++) {
                dense1[i * Tk + keys[p]!] = sparse1[p]!;
            }
        }
        const got1 = $.let(run($, sparseNet, batch({ q, k, v, ptr: it([Tq + 1], ptr), keys: it([pairs], keys), bias: ft([pairs, 1], sparse1) })).get("y").unwrap("float"));
        const want1 = $.let(run($, denseNet, batch({ q, k, v, bias: ft([1, Tq, Tk], dense1) })).get("y").unwrap("float"));
        for (const row of [0, 1, 2, 4, 5]) {
            const s = BigInt(row * d), e = BigInt((row + 1) * d);
            $(Assert.lessEqual(got1.data.slice(s, e).map(($, x, i) => x.subtract(want1.data.get(i.add(s))).abs()).max(), 1e-5));
        }
    });

    test("R32: attention dropout (none / fused / deterministic) and GQA/MQA (kv_heads < heads)", $ => {
        const T = 8, d = 8, heads = 4, kvHeads = 2, dh = d / heads;
        const q = ft([T, d], floats(T * d, 51));
        const k = ft([T, kvHeads * dh], floats(T * kvHeads * dh, 52));
        const v = ft([T, kvHeads * dh], floats(T * kvHeads * dh, 53));
        // Repeat each KV head twice to build the dense MHA reference
        const kRepData: number[] = [], vRepData: number[] = [];
        const kRaw = floats(T * kvHeads * dh, 52), vRaw = floats(T * kvHeads * dh, 53);
        for (let t = 0; t < T; t++) {
            for (let h = 0; h < kvHeads; h++) {
                const off = (t * kvHeads + h) * dh;
                for (let r = 0; r < heads / kvHeads; r++) {
                    kRepData.push(...kRaw.slice(off, off + dh));
                    vRepData.push(...vRaw.slice(off, off + dh));
                }
            }
        }
        const kRep = ft([T, d], kRepData), vRep = ft([T, d], vRepData);
        const ids = it([T], [0, 0, 1, 1, 0, 1, 1, 0]);
        const ptr = it([T + 1], [0, 2, 4, 5, 7, 8, 10, 11, 12]);
        const keys = it([12], [0, 1, 1, 2, 2, 2, 3, 4, 4, 5, 6, 7]);

        for (const maskSpec of ["none", "causal", { segments: { ids: "ids", causal: true } }, { key_sets: { ptr: "ptr", keys: "keys" } }] as const) {
            const gqaNet = NeuralNet.build($, (_$, g) => {
                const qn = g.input("q", 2), kn = g.input("k", 2), vn = g.input("v", 2);
                g.input("ids", 1, "integer");
                g.input("ptr", 1, "integer");
                g.input("keys", 1, "integer");
                return { y: g.attention(qn, kn, vn, heads, { mask: maskSpec }) };
            });
            const got = $.let(run($, gqaNet, batch({ q, k, v, ids, ptr, keys })).get("y").unwrap("float"));
            const want = $.let(run($, gqaNet, batch({ q, k: kRep, v: vRep, ids, ptr, keys })).get("y").unwrap("float"));
            $(Assert.equal(got.shape, sh(T, d)));
            $(Assert.lessEqual(got.data.map(($, x, i) => x.subtract(want.data.get(i)).abs()).max(), 1e-5));
        }

        // Attention dropout variants: eval is identical to none; deterministic is seed-reproducible; fused works in training
        const mkDrop = (dropout: "none" | { fused: number } | { deterministic: number }) => NeuralNet.build($, (_$, g) => {
            const qn = g.input("q", 2), kn = g.input("k", 2), vn = g.input("v", 2);
            return { y: g.attention(qn, kn, vn, heads, { mask: "causal", dropout }) };
        });
        const base = $.let(run($, mkDrop("none"), batch({ q, k, v }), new Map(), ["y"], 0n, false).get("y").unwrap("float").data);
        const evalDet = $.let(run($, mkDrop({ deterministic: 0.3 }), batch({ q, k, v }), new Map(), ["y"], 7n, false).get("y").unwrap("float").data);
        const evalFused = $.let(run($, mkDrop({ fused: 0.3 }), batch({ q, k, v }), new Map(), ["y"], 7n, false).get("y").unwrap("float").data);
        $(Assert.lessEqual(evalDet.map(($, x, i) => x.subtract(base.get(i)).abs()).max(), 1e-6));
        $(Assert.lessEqual(evalFused.map(($, x, i) => x.subtract(base.get(i)).abs()).max(), 1e-6));
        // Training mode deterministic: same seed -> identical; different seed -> different
        const trDet1 = $.let(run($, mkDrop({ deterministic: 0.3 }), batch({ q, k, v }), new Map(), ["y"], 7n, true).get("y").unwrap("float").data);
        const trDet2 = $.let(run($, mkDrop({ deterministic: 0.3 }), batch({ q, k, v }), new Map(), ["y"], 7n, true).get("y").unwrap("float").data);
        const trDet3 = $.let(run($, mkDrop({ deterministic: 0.3 }), batch({ q, k, v }), new Map(), ["y"], 8n, true).get("y").unwrap("float").data);
        $(Assert.equal(trDet1, trDet2));
        $(Assert.greater(trDet1.map(($, x, i) => x.subtract(trDet3.get(i)).abs()).max(), 1e-4));
        // Training mode fused: finite output
        const trFused = $.let(run($, mkDrop({ fused: 0.3 }), batch({ q, k, v }), new Map(), ["y"], 7n, true).get("y").unwrap("float").data);
        $(Assert.less(trFused.map(($, x) => x.abs()).max(), 100.0));
        // Refusals: invalid dropout p and invalid kv_heads
        const cfg = $.let(NeuralNet.runConfig({ device: "cpu" }), NnRunConfigType);
        const w0 = $.let(new Map(), NnWeightsType);
        const badP = $.let(mkDrop({ deterministic: 1.0 }), NetType);
        $(Assert.throws(NeuralNet.run(badP, w0, $.let(batch({ q, k, v }), NnBatchType), ["y"], cfg), /dropout p must be in \[0, 1\)/));
        const badKv = $.let(mkDrop("none"), NetType);
        const kBad = ft([T, 3 * dh], floats(T * 3 * dh, 55));
        const vBad = ft([T, 3 * dh], floats(T * 3 * dh, 56));
        $(Assert.throws(NeuralNet.run(badKv, w0, $.let(batch({ q, k: kBad, v: vBad }), NnBatchType), ["y"], cfg), /kv_heads = 3 must divide heads = 4/));
    });

    test("R33: rms_norm normalises by root-mean-square with optional weight", $ => {
        const netNoW = NeuralNet.build($, (_$, g) => ({ y: g.rmsNormOp(g.input("x", 2), { eps: 0.0 }) }));
        // x = [3, 4] -> rms = sqrt((9 + 16)/2) = sqrt(12.5)
        const rms = Math.sqrt(12.5);
        expectFloat($, run($, netNoW, batch({ x: ft([1, 2], [3, 4]) })), "y", sh(1, 2), f64(3 / rms, 4 / rms));
        const netW = NeuralNet.build($, (_$, g) => ({ y: g.rmsNorm(g.input("x", 2), 2, { name: "rn", eps: 1e-6 }) }));
        const w: Weights = new Map([["rn.weight", tensor([2], [2.0, -0.5])]]);
        const rmsEps = Math.sqrt(12.5 + 1e-6);
        expectFloat($, run($, netW, batch({ x: ft([1, 2], [3, 4]) }), w), "y", sh(1, 2), f64(6 / rmsEps, -2 / rmsEps));
        // Works in bf16 precision too (R37)
        expectFloat($, run($, netW, batch({ x: ft([1, 2], [3, 4]) }), w, ["y"], 0n, false, "bf16"), "y", sh(1, 2), f64(6 / rmsEps, -2 / rmsEps), 2e-2);
    });

    test("R37 & R43: nn_run bf16 precision leaves float64 untouched, and call.precision overrides to f32", $ => {
        // 10000.0 + 0.25 is exact in f32 (10000.25) and float64, but rounds to 10000.0 in bf16 (7-bit mantissa)
        const net = NeuralNet.build($, (_$, g) => {
            g.module("adder", (_$, m) => {
                const a = m.input("a", 1), b = m.input("b", 1);
                return { s: m.add(a, b) };
            });
            const a = g.input("a", 1), b = g.input("b", 1);
            const a64 = g.input("a64", 1, "float64"), b64 = g.input("b64", 1, "float64");
            const sBf16 = g.call("adder", { a, b }, { prefix: "m0" }).single();
            const sF32 = g.call("adder", { a, b }, { prefix: "m1", precision: "f32" }).single();
            const s64 = g.add(a64, b64);
            return { s_bf16: sBf16, s_f32: sF32, s64 };
        });
        const b = batch({
            a: ft([1], [10000.0]), b: ft([1], [0.25]),
            a64: f64t([1], [1e15]), b64: f64t([1], [0.125]),
        });
        const out = run($, net, b, new Map(), ["s_bf16", "s_f32", "s64"], 0n, false, "bf16");
        // In bf16 autocast, float stays f32 on add (bf16 autocast covers matmul/linear/conv/norm/attention);
        // test via linear layer which autocasts to bf16!
        expectFloat64($, out, "s64", sh(1), f64(1e15 + 0.125), 0);

        const linNet = NeuralNet.build($, (_$, g) => {
            g.module("lin", (_$, m) => {
                const x = m.input("x", 2);
                const w = m.param("w", [1, 2], { init: "ones" });
                return { y: m.linearOp(x, w) };
            });
            const x = g.input("x", 2);
            const yBf16 = g.call("lin", { x }, { prefix: "a" }).single();
            const yF32 = g.call("lin", { x }, { prefix: "b", precision: "f32" }).single();
            return { y_bf16: yBf16, y_f32: yF32 };
        });
        const lw: Weights = new Map([["a.w", tensor([1, 2], [1, 1])], ["b.w", tensor([1, 2], [1, 1])]]);
        const lOut = run($, linNet, batch({ x: ft([1, 2], [10000.0, 0.25]) }), lw, ["y_bf16", "y_f32"], 0n, false, "bf16");
        // bf16 linear rounds 10000 + 0.25 to 9984 (10000 in bf16 is 9984!), whereas call.precision: f32 keeps exact 10000.25
        const bfVal = $.let(lOut.get("y_bf16").unwrap("float").data.get(0n));
        const f32Val = $.let(lOut.get("y_f32").unwrap("float").data.get(0n));
        $(Assert.equal(f32Val, 10000.25));
        $(Assert.greater(bfVal.subtract(10000.25).abs(), 1.0));
    });

    test("R40: nn_init supports trunc_normal and orthogonal initialisers", $ => {
        const net = $.const(NeuralNet.build($, (_$, g) => {
            const x = g.input("x", 2);
            g.param("tn", [40, 40], { init: { trunc_normal: 0.1 } });
            g.param("tn0", [4], { init: { trunc_normal: 0.0 } });
            g.param("otall", [5, 3], { init: { orthogonal: 2.0 } });
            g.param("owide", [3, 5], { init: { orthogonal: 1.5 } });
            return { y: g.neg(x) };
        }));
        const w = $.let(NeuralNet.init(net, 19n));
        // trunc_normal(0.1) bounded strictly within [-0.2, 0.2], non-zero variance
        const tn = $.let(w.get("tn").data);
        $(Assert.lessEqual(tn.map(($, v) => v.abs()).max(), 0.2 + 1e-12));
        $(Assert.greater(tn.map(($, v) => v.multiply(v)).sum().divide(1600.0), 0.005));
        $(Assert.equal(w.get("tn0").data, f64(0, 0, 0, 0)));
        // orthogonal tall [5, 3] with gain 2 -> Q^T Q = 4 I_3; verify via einsum in nn_run!
        const checkOrtho = $.const(NeuralNet.build($, (_$, g) => {
            const qt = g.param("otall", [5, 3], { init: { orthogonal: 2.0 } });
            const qw = g.param("owide", [3, 5], { init: { orthogonal: 1.5 } });
            return {
                gram_tall: g.einsum("ik,ij->kj", [qt, qt]),
                gram_wide: g.einsum("ik,jk->ij", [qw, qw]),
            };
        }));
        const cfg = $.let(NeuralNet.runConfig({ device: "cpu" }), NnRunConfigType);
        const grams = $.let(NeuralNet.run(checkOrtho, w, $.let(new Map(), NnBatchType), ["gram_tall", "gram_wide"], cfg));
        expectFloat($, grams, "gram_tall", sh(3, 3), f64(4, 0, 0, 0, 4, 0, 0, 0, 4), 1e-5);
        expectFloat($, grams, "gram_wide", sh(3, 3), f64(2.25, 0, 0, 0, 2.25, 0, 0, 0, 2.25), 1e-5);
        // Same seed draws identical weights
        const w2 = $.let(NeuralNet.init(net, 19n));
        $(Assert.equal(w2.get("tn").data, w.get("tn").data));
        $(Assert.equal(w2.get("otall").data, w.get("otall").data));
        // Refusals: negative std, rank < 2 orthogonal
        const badTn = $.const(NeuralNet.build($, (_$, g) => { g.param("p", [2], { init: { trunc_normal: -0.1 } }); return { y: g.input("x", 1) }; }));
        $(Assert.throws(NeuralNet.init(badTn, 0n), /trunc_normal std must be non-negative/));
        const badOrtho = $.const(NeuralNet.build($, (_$, g) => { g.param("p", [4], { init: { orthogonal: 1.0 } }); return { y: g.input("x", 1) }; }));
        $(Assert.throws(NeuralNet.init(badOrtho, 0n), /orthogonal initialisation requires rank at least 2/));
    });

    test("R41: shape_of, floor_div, argsort, argmin, lgamma, expm1, erf, maximum, minimum, is_finite", $ => {
        // shape_of including after dynamic mask_select
        const shapeNet = NeuralNet.build($, (_$, g) => {
            const x = g.input("x", 2), m = g.input("m", 1, "boolean");
            const sel = g.maskSelect(x, m);
            return { rows: g.shapeOf(sel, 0), cols: g.shapeOf(sel, -1) };
        });
        const shOut = run($, shapeNet, batch({ x: ft([4, 3], floats(12, 61)), m: bt([4], [true, false, true, true]) }), new Map(), ["rows", "cols"]);
        expectInteger($, shOut, "rows", sh(), i64(3));
        expectInteger($, shOut, "cols", sh(), i64(3));

        // floor_div (integer only, all sign combinations + refusals on zero & float)
        const fdInt = $.const(NeuralNet.build($, (_$, g) => ({ y: g.floorDiv(g.input("a", 1, "integer"), g.input("b", 1, "integer")) })));
        expectInteger($, run($, fdInt, batch({ a: it([4], [7, -7, 7, -7]), b: it([4], [3, 3, -3, -3]) })), "y", sh(4), i64(2, -3, -3, 2));
        const cfg = $.let(NeuralNet.runConfig({ device: "cpu" }), NnRunConfigType);
        $(Assert.throws(NeuralNet.run(fdInt, $.let(new Map(), NnWeightsType),
            $.let(batch({ a: it([1], [5]), b: it([1], [0]) }), NnBatchType), ["y"], cfg), /integer division by zero/));
        const fdFlt = $.const(NeuralNet.build($, (_$, g) => ({ y: g.floorDiv(g.input("a", 1), g.input("b", 1)) })));
        $(Assert.throws(NeuralNet.run(fdFlt, $.let(new Map(), NnWeightsType),
            $.let(batch({ a: ft([1], [5]), b: ft([1], [2]) }), NnBatchType), ["y"], cfg), /takes integer operands/));

        // argsort (asc/desc + ties + take_along) and argmin
        const sortNet = NeuralNet.build($, (_$, g) => {
            const x = g.input("x", 2);
            const asc = g.argsort(x, 1, false);
            const desc = g.argsort(x, 1, true);
            const sorted = g.takeAlong(x, asc, 1);
            const amin = g.argmin(x, 1);
            return { asc, desc, sorted, amin };
        });
        const sOut = run($, sortNet, batch({ x: ft([2, 4], [3, 1, 1, 2, -5, 4, -5, 0]) }), new Map(), ["asc", "desc", "sorted", "amin"]);
        expectInteger($, sOut, "asc", sh(2, 4), i64(1, 2, 3, 0, 0, 2, 3, 1));
        expectInteger($, sOut, "desc", sh(2, 4), i64(0, 3, 1, 2, 1, 3, 0, 2));
        expectFloat($, sOut, "sorted", sh(2, 4), f64(1, 1, 2, 3, -5, -5, 0, 4));
        expectInteger($, sOut, "amin", sh(2), i64(1, 0));

        // lgamma, expm1, erf, maximum, minimum, is_finite, non-finite constants
        const mathNet = NeuralNet.build($, (_$, g) => {
            const x = g.input("x", 1), y = g.input("y", 1);
            const cPosInf = g.constant(Infinity, "float");
            const cNegInf = g.constant(-Infinity, "float64");
            const cNan = g.constant(NaN, "float");
            return {
                lg: g.lgamma(x),
                em1: g.expm1(y),
                er: g.erf(y),
                mx: g.maximum(x, y),
                mn: g.minimum(x, y),
                fin: g.isFinite(g.input("z", 1)),
                inf_fin: g.isFinite(cPosInf),
                ninf_fin: g.isFinite(cNegInf),
                nan_check: g.isNan(cNan),
            };
        });
        const mOut = run($, mathNet, batch({
            x: ft([3], [1, 2, 5]), y: ft([3], [0, 1, -1]), z: ft([4], [1.0, Infinity, -Infinity, NaN]),
        }), new Map(), ["lg", "em1", "er", "mx", "mn", "fin", "inf_fin", "ninf_fin", "nan_check"]);
        expectFloat($, mOut, "lg", sh(3), f64(0, 0, Math.log(24)));
        expectFloat($, mOut, "em1", sh(3), f64(0, Math.E - 1, Math.exp(-1) - 1));
        expectFloat($, mOut, "er", sh(3), f64(0, 0.8427007929497149, -0.8427007929497149));
        expectFloat($, mOut, "mx", sh(3), f64(1, 2, 5));
        expectFloat($, mOut, "mn", sh(3), f64(0, 1, -1));
        expectBoolean($, mOut, "fin", sh(4), bools(true, false, false, false));
        expectBoolean($, mOut, "inf_fin", sh(), bools(false));
        expectBoolean($, mOut, "ninf_fin", sh(), bools(false));
        expectBoolean($, mOut, "nan_check", sh(), bools(true));
    });

    test("R41: conv2d, max_pool1d, max_pool2d, and upsample_linear", $ => {
        const convNet = NeuralNet.build($, (_$, g) => {
            const x = g.input("x", 4);
            const w = g.param("w", [1, 1, 2, 2], { init: "ones" });
            const b = g.param("b", [1], { init: "zeros" });
            return { y: g.conv2dOp(x, w, { bias: b, stride: [1, 1], dilation: [1, 1], groups: 1 }) };
        });
        const cw: Weights = new Map([["w", tensor([1, 1, 2, 2], [1, 2, 3, 4])], ["b", tensor([1], [0.5])]]);
        // 3x3 input [[1,2,3],[4,5,6],[7,8,9]] with 2x2 kernel [[1,2],[3,4]] + 0.5:
        // (0,0): 1+4+12+20+0.5 = 37.5; (0,1): 2+6+15+24+0.5 = 47.5; (1,0): 4+10+21+32+0.5 = 67.5; (1,1): 5+12+24+36+0.5 = 77.5
        expectFloat($, run($, convNet, batch({ x: ft([1, 1, 3, 3], [1, 2, 3, 4, 5, 6, 7, 8, 9]) }), cw), "y", sh(1, 1, 2, 2), f64(37.5, 47.5, 67.5, 77.5));

        const mp1 = NeuralNet.build($, (_$, g) => ({ y: g.maxPool1d(g.input("x", 3), 2, 2) }));
        expectFloat($, run($, mp1, batch({ x: ft([1, 1, 5], [1, 5, 3, 2, 9]) })), "y", sh(1, 1, 2), f64(5, 3));

        const mp2 = NeuralNet.build($, (_$, g) => ({ y: g.maxPool2d(g.input("x", 4), 2, 2) }));
        expectFloat($, run($, mp2, batch({ x: ft([1, 1, 4, 4], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]) })), "y", sh(1, 1, 2, 2), f64(6, 8, 14, 16));

        const up = NeuralNet.build($, (_$, g) => ({ y: g.upsampleLinear(g.input("x", 3), 2) }));
        // PyTorch align_corners=False linear upsample [1, 3] by 2 -> [1.0, 1.5, 2.5, 3.0]
        expectFloat($, run($, up, batch({ x: ft([1, 1, 2], [1, 3]) })), "y", sh(1, 1, 4), f64(1.0, 1.5, 2.5, 3.0));
    });

    test("R42: scatter_update overwrites indexed rows across all four dtypes including NaN/-inf buffers", $ => {
        // float with NaN and -Infinity in target buffer (overwritten cleanly, untouched stays untouched)
        const netF = NeuralNet.build($, (_$, g) => ({ y: g.scatterUpdate(g.input("t", 2), g.input("idx", 1, "integer"), g.input("v", 2)) }));
        const outF = run($, netF, batch({
            t: ft([4, 2], [NaN, -Infinity, 1, 2, Infinity, NaN, 7, 8]),
            idx: it([2], [0, 2]),
            v: ft([2, 2], [10, 20, 30, 40]),
        }));
        expectFloat($, outF, "y", sh(4, 2), f64(10, 20, 1, 2, 30, 40, 7, 8));

        // Broadcastable values (rank 0 scalar) + empty index
        const netScalar = NeuralNet.build($, (_$, g) => ({ y: g.scatterUpdate(g.input("t", 2), g.input("idx", 1, "integer"), g.input("v", 0)) }));
        expectFloat($, run($, netScalar, batch({ t: ft([3, 2], [1, 2, 3, 4, 5, 6]), idx: it([1], [1]), v: ft([], [-9]) })), "y", sh(3, 2), f64(1, 2, -9, -9, 5, 6));
        expectFloat($, run($, netScalar, batch({ t: ft([2, 2], [1, 2, 3, 4]), idx: it([0], []), v: ft([], [-9]) })), "y", sh(2, 2), f64(1, 2, 3, 4));

        // float64, integer, boolean
        const net64 = NeuralNet.build($, (_$, g) => ({ y: g.scatterUpdate(g.input("t", 1, "float64"), g.input("idx", 1, "integer"), g.input("v", 1, "float64")) }));
        expectFloat64($, run($, net64, batch({ t: f64t([3], [1e15, NaN, 3.0]), idx: it([1], [1]), v: f64t([1], [2.125]) })), "y", sh(3), f64(1e15, 2.125, 3.0), 0);

        const netI = $.const(NeuralNet.build($, (_$, g) => ({ y: g.scatterUpdate(g.input("t", 1, "integer"), g.input("idx", 1, "integer"), g.input("v", 1, "integer")) })));
        expectInteger($, run($, netI, batch({ t: it([4], [1, 2, 3, 4]), idx: it([2], [3, 1]), v: it([2], [99, -5]) })), "y", sh(4), i64(1, -5, 3, 99));

        const netB = NeuralNet.build($, (_$, g) => ({ y: g.scatterUpdate(g.input("t", 1, "boolean"), g.input("idx", 1, "integer"), g.input("v", 1, "boolean")) }));
        expectBoolean($, run($, netB, batch({ t: bt([3], [false, false, true]), idx: it([2], [0, 2]), v: bt([2], [true, false]) })), "y", sh(3), bools(true, false, false));

        // Out-of-range index refusal
        const cfg = $.let(NeuralNet.runConfig({ device: "cpu" }), NnRunConfigType);
        $(Assert.throws(NeuralNet.run(netI, $.let(new Map(), NnWeightsType),
            $.let(batch({ t: it([3], [1, 2, 3]), idx: it([1], [3]), v: it([1], [9]) }), NnBatchType), ["y"], cfg), /index 3 is outside 0 \.\. 2/));
    });

    test("R44: random_uniform/random_normal dtype float64 and float64 segment_softmax/segment_log_softmax", $ => {
        const netU64 = $.const(NeuralNet.build($, (_$, g) => ({
            u: g.randomUniform(g.input("like", 2), { keys: g.input("keys", 1, "integer"), dtype: "float64" }),
            n: g.randomNormal(g.input("like2", 2), { keys: g.input("keys2", 1, "integer"), dtype: "float64" }),
        })));
        const netU32 = $.const(NeuralNet.build($, (_$, g) => ({
            u: g.randomUniform(g.input("like", 2), { keys: g.input("keys", 1, "integer"), dtype: "float" }),
        })));
        const likeT = ft([8, 4], new Array(32).fill(0));
        const keysT = it([8], [1, 2, 3, 4, 5, 6, 7, 8]);
        const out64 = run($, netU64, batch({ like: likeT, keys: keysT, like2: likeT, keys2: keysT }), new Map(), ["u", "n"], 42n);
        const out32 = run($, netU32, batch({ like: likeT, keys: keysT }), new Map(), ["u"], 42n);
        const u64 = $.let(out64.get("u").unwrap("float64"));
        const u32 = $.let(out32.get("u").unwrap("float"));
        const n64 = $.let(out64.get("n").unwrap("float64"));
        $(Assert.equal(u64.shape, sh(8, 4)));
        $(Assert.equal(n64.shape, sh(8, 4)));
        $(Assert.greaterEqual(u64.data.min(), 0.0));
        $(Assert.less(u64.data.max(), 1.0));
        // Same node index & seed: u64 has 53-bit precision while u32 is float32-rounded (diff in (0, 1e-6))
        const diff = $.let(u64.data.map(($, v, i) => v.subtract(u32.data.get(i)).abs()).max());
        $(Assert.greater(diff, 0.0));
        $(Assert.less(diff, 1e-6));
        // Deterministic across repeated calls
        const out64Again = run($, netU64, batch({ like: likeT, keys: keysT, like2: likeT, keys2: keysT }), new Map(), ["u", "n"], 42n);
        $(Assert.equal(out64Again.get("u").unwrap("float64").data, u64.data));
        $(Assert.equal(out64Again.get("n").unwrap("float64").data, n64.data));
        // Refusal: integer/boolean dtype on random_uniform
        const badRand = $.let(net1({ like: F(1) }, variant("random_uniform", { like: "like", keys: none, dtype: some(variant("integer", null)) })), NetType);
        const cfg = $.let(NeuralNet.runConfig({ device: "cpu" }), NnRunConfigType);
        $(Assert.throws(NeuralNet.run(badRand, $.let(new Map(), NnWeightsType), $.let(batch({ like: ft([2], [0, 0]) }), NnBatchType), ["y"], cfg),
            /dtype must be float or float64, got integer/));

        // float64 segment_softmax and segment_log_softmax
        const netSeg64 = NeuralNet.build($, (_$, g) => {
            const x = g.input("x", 1, "float64"), seg = g.input("seg", 1, "integer");
            return { sm: g.segmentSoftmax(x, seg), lsm: g.segmentLogSoftmax(x, seg) };
        });
        const segOut = run($, netSeg64, batch({ x: f64t([4], [1.0, 1.0, 2.0, 5.0]), seg: it([4], [0, 0, 1, 1]) }), new Map(), ["sm", "lsm"]);
        const p3 = Math.exp(3.0) / (1.0 + Math.exp(3.0));
        expectFloat64($, segOut, "sm", sh(4), f64(0.5, 0.5, 1.0 - p3, p3), 1e-12);
        expectFloat64($, segOut, "lsm", sh(4), f64(Math.log(0.5), Math.log(0.5), Math.log(1.0 - p3), Math.log(p3)), 1e-12);
    });

    test("hardened: conv1d/conv2d kernel-fit refusals, negative shape refusal, nn_import_torch collision refusal, xavier_normal variance, non-square conv2d/max_pool2d", $ => {
        const cfg = $.let(NeuralNet.runConfig({ device: "cpu" }), NnRunConfigType);

        // 1. conv1d & conv2d kernel-fit boundary (L = K - 1 => output length 0 must be refused on both runners!)
        const c1d = $.const(NeuralNet.build($, (_$, g) => ({
            y: g.conv1dOp(g.input("x", 3), g.param("w", [1, 1, 3], { init: "ones" })),
        })));
        const w1d = $.let(new Map([["w", tensor([1, 1, 3], [1, 1, 1])]]), NnWeightsType);
        $(Assert.throws(
            NeuralNet.run(c1d, w1d, $.let(batch({ x: ft([1, 1, 2], [1, 2]) }), NnBatchType), ["y"], cfg),
            /the kernel does not fit/,
        ));

        const c2d = $.const(NeuralNet.build($, (_$, g) => ({
            y: g.conv2dOp(g.input("x", 4), g.param("w", [1, 1, 3, 2], { init: "ones" })),
        })));
        const w2d = $.let(new Map([["w", tensor([1, 1, 3, 2], [1, 1, 1, 1, 1, 1])]]), NnWeightsType);
        $(Assert.throws(
            NeuralNet.run(c2d, w2d, $.let(batch({ x: ft([1, 1, 2, 4], [1, 2, 3, 4, 5, 6, 7, 8]) }), NnBatchType), ["y"], cfg),
            /the kernel does not fit/,
        ));

        // 2. Negative tensor shape [-1, -2] (whose product is +2!) must be refused on both runners
        const idNet = $.let(net1({ x: F(2) }, variant("neg", { x: "x" })), NetType);
        const badShapeBatch = $.let(new Map([
            ["x", variant("float", { shape: [-1n, -2n], data: new Float64Array([1.0, 2.0]) })],
        ]), NnBatchType);
        $(Assert.throws(
            NeuralNet.run(idNet, $.let(new Map(), NnWeightsType), badShapeBatch, ["y"], cfg),
            /negative|shape|dimension/i,
        ));

        // 3. nn_import_torch name-collision refusal: two distinct torch keys map to the same weight name
        const twoWeights = $.let(new Map([
            ["a", tensor([2], [1.0, 2.0])],
            ["b", tensor([2], [3.0, 4.0])],
        ]), NnWeightsType);
        const exported = $.let(NeuralNet.exportTorch(twoWeights, new Map()));
        // Map weight "a" -> torch key "b", while torch key "a" also exists -> COLLISION!
        const collidingMap = $.let(new Map([["a", "b"]]));
        $(Assert.throws(
            NeuralNet.importTorch(exported, collidingMap),
            /two entries of the state dict name the weight 'a'/,
        ));

        // 4. nn_init xavier_normal empirical variance check on [50, 50] (expected var = 2 / (50 + 50) = 0.02)
        const xnNet = $.const(NeuralNet.build($, (_$, g) => ({
            y: g.linearOp(g.input("x", 2), g.param("xn", [50, 50], { init: "xavier_normal" })),
        })));
        const xnW = $.let(NeuralNet.init(xnNet, 17n).get("xn").data);
        $(Assert.equal(xnW.length(), 2500n));
        $(Assert.between(xnW.map(($, v) => v.multiply(v)).sum().divide(2500.0), 0.014, 0.028));

        // 5. Non-square conv2d (H=3, W=4, KH=2, KW=3) and non-square max_pool2d (H=4, W=6, kernel=[2,3], stride=[2,3])
        const rectConv = NeuralNet.build($, (_$, g) => ({
            y: g.conv2dOp(g.input("x", 4), g.param("w", [1, 1, 2, 3], { init: "ones" })),
        }));
        const rW: Weights = new Map([["w", tensor([1, 1, 2, 3], [1, 0, 1, 0, 1, 0])]]);
        expectFloat($, run($, rectConv, batch({ x: ft([1, 1, 3, 4], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) }), rW),
            "y", sh(1, 1, 2, 2), f64(10, 13, 22, 25));

        const rectPool = NeuralNet.build($, (_$, g) => ({ y: g.maxPool2d(g.input("x", 4), [2, 3], [2, 3]) }));
        const poolIn: number[] = [];
        for (let i = 1; i <= 24; i++) poolIn.push(i);
        expectFloat($, run($, rectPool, batch({ x: ft([1, 1, 4, 6], poolIn) })),
            "y", sh(1, 1, 2, 2), f64(9, 12, 21, 24));
    });

    test("call(prefix='') resolves flat parameter names without leading dot, and dot-named auto-param layers work on both runners", $ => {
        // Top-level call with empty prefix, nested empty prefix inside prefixed call, and prefixed call inside empty prefix
        const net = $.const(NeuralNet.build($, (_$, g) => {
            g.module("leaf", (_$, m) => {
                const x = m.input("x", 2n);
                return { y: x.linear(2n, 2n, { name: "fc" }) };
            });
            g.module("wrap_empty", (_$, m) => {
                m.module("leaf", (_$, lm) => {
                    const x = lm.input("x", 2n);
                    return { y: x.linear(2n, 2n, { name: "inner" }) };
                });
                const x = m.input("x", 2n);
                return { y: m.call("leaf", { x }).single() };
            });
            const x = g.input("x", 2n);
            const yTop = g.call("leaf", { x }).single();
            const yNested = g.call("wrap_empty", { x }, { prefix: "enc" }).single();
            return { y_top: yTop, y_nested: yNested };
        }));

        const wInit = $.const(NeuralNet.init(net, 5n));
        $(Assert.equal(wInit.has("fc.weight"), true));
        $(Assert.equal(wInit.has("fc.bias"), true));
        $(Assert.equal(wInit.has(".fc.weight"), false));
        $(Assert.equal(wInit.has("enc.inner.weight"), true));
        $(Assert.equal(wInit.has("enc..inner.weight"), false));

        const wFixed = $.const(new Map([
            ["fc.weight", tensor([2, 2], [2, 0, 0, 3])],
            ["fc.bias", tensor([2], [1, -1])],
            ["enc.inner.weight", tensor([2, 2], [1, 1, 0, 1])],
            ["enc.inner.bias", tensor([2], [0.5, 0.25])],
        ]), NnWeightsType);
        const cfg = $.const(NeuralNet.runConfig({ device: "cpu" }));
        const bIn = $.const(new Map([["x", NeuralNet.packFloat(East.Matrix.fromArray([[1.0, 2.0]]))]]), NnBatchType);
        const out = $.const(NeuralNet.run(net, wFixed, bIn, ["y_top", "y_nested"], cfg));
        expectFloat($, out, "y_top", sh(1, 2), f64(3.0, 5.0));
        expectFloat($, out, "y_nested", sh(1, 2), f64(3.5, 2.25));

        // Auto-param conv1d, conv2d, groupNorm, and embedding with dot-separated names
        const layersNet = $.const(NeuralNet.build($, (_$, g) => {
            const idx = g.input("idx", 1n, "integer");
            const emb = idx.embedding(4n, 4n, { name: "tok.emb" });
            const seq = emb.reshape([1n, 4n, 2n]);
            const c1 = seq.conv1d(4n, 4n, 2n, { name: "enc.0" }).groupNorm(2n, 4n, { name: "enc.gn" });
            return { y: c1 };
        }));
        const wLayers = $.const(NeuralNet.init(layersNet, 9n));
        $(Assert.equal(wLayers.has("tok.emb.weight"), true));
        $(Assert.equal(wLayers.has("enc.0.weight"), true));
        $(Assert.equal(wLayers.has("enc.0.bias"), true));
        $(Assert.equal(wLayers.has("enc.gn.weight"), true));
        $(Assert.equal(wLayers.has("enc.gn.bias"), true));
        const bLayers = $.const(new Map([["idx", NeuralNet.packInt(East.Vector.fromArray([0n, 3n]))]]), NnBatchType);
        const outLayers = $.const(NeuralNet.run(layersNet, wLayers, bLayers, ["y"], cfg));
        $(Assert.equal(NeuralNet.unwrapFloat(outLayers.get("y")).shape, sh(1, 4, 1)));
    });

    test("East-only pack/unwrap helpers handle vectors, matrices, scalars, zero-row/zero-col matrices, and typed config expressions", $ => {
        const mF = $.const(East.Matrix.fromArray([[1.0, 2.0, 3.0], [4.0, 5.0, 6.0]]));
        const packedF = $.const(NeuralNet.packFloat(mF));
        const unF = $.const(NeuralNet.unwrapFloatMatrix(packedF));
        $(Assert.equal(unF.rows(), 2n));
        $(Assert.equal(unF.cols(), 3n));
        $(Assert.equal(unF.get(1n, 2n), 6.0));
        $(Assert.equal(NeuralNet.unwrapFloatVector(packedF).length(), 6n));

        const v64 = $.const(East.Vector.fromArray([1.25, 2.5, 3.75, 5.0]));
        const un64 = $.const(NeuralNet.unwrapFloat64Matrix(NeuralNet.packFloat64(v64, [2n, 2n])));
        $(Assert.equal(un64.get(1n, 0n), 3.75));
        $(Assert.equal(NeuralNet.unwrapFloat64Vector(NeuralNet.packFloat64(v64)).length(), 4n));

        const vI = $.const(East.Vector.fromArray([10n, 20n, 30n, 40n]));
        const unI = $.const(NeuralNet.unwrapIntMatrix(NeuralNet.packInt(vI, [2n, 2n])));
        $(Assert.equal(unI.get(0n, 1n), 20n));
        $(Assert.equal(NeuralNet.unwrapIntVector(NeuralNet.packInt(vI)).length(), 4n));

        const vB = $.const(East.Vector.fromArray([true, false, false, true]));
        const unB = $.const(NeuralNet.unwrapBoolMatrix(NeuralNet.packBool(vB, [2n, 2n])));
        $(Assert.equal(unB.get(0n, 0n), true));
        $(Assert.equal(unB.get(0n, 1n), false));
        $(Assert.equal(NeuralNet.unwrapBoolVector(NeuralNet.packBool(vB)).length(), 4n));

        // Zero-row and zero-col matrices must not fail in unwrap*Matrix
        const emptyF = $.const(NeuralNet.unwrapFloatMatrix(NeuralNet.packFloat(East.Vector.zeros(0n), [0n, 4n])));
        $(Assert.equal(emptyF.rows(), 0n));
        $(Assert.equal(emptyF.cols(), 4n));
        const empty64 = $.const(NeuralNet.unwrapFloat64Matrix(NeuralNet.packFloat64(East.Vector.zeros(0n), [3n, 0n])));
        $(Assert.equal(empty64.rows(), 3n));
        $(Assert.equal(empty64.cols(), 0n));
        const emptyI = $.const(NeuralNet.unwrapIntMatrix(NeuralNet.packInt(East.Vector.fill(0n, 0n), [0n, 2n])));
        $(Assert.equal(emptyI.rows(), 0n));
        $(Assert.equal(emptyI.cols(), 2n));
        const emptyB = $.const(NeuralNet.unwrapBoolMatrix(NeuralNet.packBool(East.Vector.fill(0n, false), [2n, 0n])));
        $(Assert.equal(emptyB.rows(), 2n));
        $(Assert.equal(emptyB.cols(), 0n));

        // Refusals: wrong dtype and wrong rank
        $(Assert.throws(NeuralNet.unwrapFloat(NeuralNet.packInt(1n)), /expected 'float' tensor, got 'integer'/));
        $(Assert.throws(NeuralNet.unwrapFloatMatrix(NeuralNet.packFloat(East.Vector.fromArray([1.0, 2.0]))), /expected rank-2 tensor, got rank 1/));

        // Typed East expressions passed into runConfig and dynamic NetBuilder (runtime bias toggle + $.while)
        const dev = $.const(East.inCase(NnDeviceType, "cpu", null));
        const prec = $.const(East.inCase(NnPrecisionType, "f32", null));
        const rCfg = $.const(NeuralNet.runConfig({ device: dev, precision: prec, seed: 3n, training: false }));
        const useBias = $.const(true, BooleanType);
        const dynShape = $.const([2n, 2n], ArrayType(IntegerType));
        const dynNet = $.const(NeuralNet.build($, ($, g) => {
            const x = g.input("x", 2n);
            const p = g.param("extra.w", dynShape);
            const y = x.linear(2n, 2n, { name: "dyn.fc", bias: useBias }).add(p.sum(0n));
            return { y };
        }));
        const dynW = $.const(NeuralNet.init(dynNet, 1n));
        $(Assert.equal(dynW.has("dyn.fc.bias"), true));
        $(Assert.equal(dynW.has("extra.w"), true));
        const dynOut = $.const(NeuralNet.run(dynNet, dynW, $.const(new Map([["x", NeuralNet.packFloat(East.Matrix.fromArray([[1.0, 2.0]]))]]), NnBatchType), ["y"], rCfg));
        $(Assert.equal(NeuralNet.unwrapFloatMatrix(dynOut.get("y")).cols(), 2n));
    });

    test("dropout(0.0) returns exact input under training=true, and boundary p / zero-row draws succeed (#1972)", $ => {
        const net0 = $.const(NeuralNet.build($, (_$, g) => {
            const x = g.input("x", 2n);
            return { y: x.dropout(0.0) };
        }));
        const xData = $.const(East.Matrix.fromArray([[0.125, -3.5, 1.25], [2.75, 0.0, -0.5]]));
        const b0 = $.const(new Map([["x", NeuralNet.packFloat(xData)]]), NnBatchType);
        const cfg = $.const(NeuralNet.runConfig({ device: "cpu", seed: 7n, training: true }));
        const out0 = $.const(NeuralNet.run(net0, $.const(new Map(), NnWeightsType), b0, ["y"], cfg));
        const y0 = $.const(NeuralNet.unwrapFloatMatrix(out0.get("y")));
        $(Assert.equal(y0.rows(), 2n));
        $(Assert.equal(y0.cols(), 3n));
        $(Assert.equal(y0.get(0n, 0n), 0.125));
        $(Assert.equal(y0.get(0n, 1n), -3.5));
        $(Assert.equal(y0.get(1n, 2n), -0.5));

        // Zero-row dropout, random_uniform, and random_normal preserve empty shapes
        const emptyNet = $.const(NeuralNet.build($, (_$, g) => {
            const x = g.input("x", 2n);
            const keys = g.input("keys", 1n, "integer");
            return {
                d: x.dropout(0.15),
                u: g.randomUniform(x),
                uk: g.randomUniform(x, { keys }),
                n: g.randomNormal(x),
                nk: g.randomNormal(x, { keys }),
            };
        }));
        const bEmpty = $.const(new Map([
            ["x", NeuralNet.packFloat(East.Vector.zeros(0n), [0n, 4n])],
            ["keys", NeuralNet.packInt(East.Vector.fill(0n, 0n))],
        ]), NnBatchType);
        const outEmpty = $.const(NeuralNet.run(emptyNet, $.const(new Map(), NnWeightsType), bEmpty, ["d", "u", "uk", "n", "nk"], cfg));
        for (const name of ["d", "u", "uk", "n", "nk"]) {
            const m = $.const(NeuralNet.unwrapFloatMatrix(outEmpty.get(name)));
            $(Assert.equal(m.rows(), 0n));
            $(Assert.equal(m.cols(), 4n));
        }

        // Boundary probabilities (1e-16, 2^-53, 0.15, 0.999999) execute cleanly under int64 threshold
        const pNet = $.const(NeuralNet.build($, (_$, g) => {
            const x = g.input("x", 2n);
            return {
                tiny: x.dropout(1e-16),
                ulp: x.dropout(Math.pow(2, -53)),
                mid: x.dropout(0.15),
                high: x.dropout(0.999999),
            };
        }));
        const ones = $.const(East.Matrix.fromArray([[1.0, 1.0, 1.0, 1.0], [1.0, 1.0, 1.0, 1.0]]));
        const outP = $.const(NeuralNet.run(pNet, $.const(new Map(), NnWeightsType), $.const(new Map([["x", NeuralNet.packFloat(ones)]]), NnBatchType), ["tiny", "ulp", "mid", "high"], cfg));
        const tinyData = $.const(outP.get("tiny").unwrap("float").data);
        const ulpData = $.const(outP.get("ulp").unwrap("float").data);
        const midData = $.const(outP.get("mid").unwrap("float").data);
        const highData = $.const(outP.get("high").unwrap("float").data);
        // Tiny/ULP dropout probabilities keep all 8 entries (scaled by ~1.0); high=0.999999 drops all 8; mid keeps 0.0 or 1/0.85
        $(Assert.equal(tinyData.length(), 8n));
        $(Assert.equal(tinyData.map(($, v) => v.subtract(1.0).abs()).max().less(1e-6), true));
        $(Assert.equal(ulpData.map(($, v) => v.subtract(1.0).abs()).max().less(1e-6), true));
        $(Assert.equal(highData.map(($, v) => v.abs()).max(), 0.0));
        $(Assert.equal(midData.map(($, v) => v.multiply(v.subtract(1.0 / 0.85)).abs()).max().less(1e-5), true));
    });

    test("embedding_bag handles unsorted segments, empty bags, 1D/3D tables, shared segments, and extra batch keys (#1977)", $ => {
        const net = $.const(NeuralNet.build($, (_$, g) => {
            const idx = g.input("idx", 1n, "integer");
            const seg = g.input("seg", 1n, "integer");
            const size = g.input("size", 1n);
            const wt = g.input("wt", 1n);
            const t1 = g.param("t1", [4n]);
            const t2 = g.param("t2", [4n, 2n]);
            const t3 = g.param("t3", [4n, 2n, 2n]);
            return {
                b1: g.embeddingBag(t1, idx, seg, size, wt),
                b2: g.embeddingBag(t2, idx, seg, size),
                b2w: g.embeddingBag(t2, idx, seg, size, wt),
                b3: g.embeddingBag(t3, idx, seg, size, wt),
            };
        }));
        const w = $.const(new Map([
            ["t1", tensor([4], [1, 2, 3, 4])],
            ["t2", tensor([4, 2], [1, 10, 2, 20, 3, 30, 4, 40])],
            ["t3", tensor([4, 2, 2], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16])],
        ]), NnWeightsType);
        // Unsorted segments [3, 1, 3, 1] with leading empty bag 0, middle empty bag 2, trailing empty bag 4
        const b = $.const(batch({
            idx: it([4], [2, 0, 1, 3]),
            seg: it([4], [3, 1, 3, 1]),
            size: ft([5], [0, 0, 0, 0, 0]),
            wt: ft([4], [0.5, 2.0, 1.5, 1.0]),
            extra_ignored_key: ft([8], [9, 9, 9, 9, 9, 9, 9, 9]),
        }), NnBatchType);
        const cfg = $.const(NeuralNet.runConfig({ device: "cpu" }));
        const out = $.const(NeuralNet.run(net, w, b, ["b1", "b2", "b2w", "b3"], cfg));
        // Bag 1: row 0 (w=2.0) + row 3 (w=1.0); Bag 3: row 2 (w=0.5) + row 1 (w=1.5); Bags 0, 2, 4: zeros
        expectFloat($, out, "b1", sh(5), f64(0, 6, 0, 4.5, 0));
        expectFloat($, out, "b2", sh(5, 2), f64(0, 0, 5, 50, 0, 0, 5, 50, 0, 0));
        expectFloat($, out, "b2w", sh(5, 2), f64(0, 0, 6, 60, 0, 0, 4.5, 45, 0, 0));
        expectFloat($, out, "b3", sh(5, 2, 2), f64(
            0, 0, 0, 0,
            15, 18, 21, 24,
            0, 0, 0, 0,
            12, 14, 16, 18,
            0, 0, 0, 0,
        ));

        // Empty index (E = 0) yields all-zero bags
        const bEmpty = $.const(batch({
            idx: it([0], []),
            seg: it([0], []),
            size: ft([3], [0, 0, 0]),
            wt: ft([0], []),
        }), NnBatchType);
        const outEmpty = $.const(NeuralNet.run(net, w, bEmpty, ["b2"], cfg));
        expectFloat($, outEmpty, "b2", sh(3, 2), f64(0, 0, 0, 0, 0, 0));

        // Out-of-range segments still refused
        const bBadSeg = $.const(batch({
            idx: it([2], [0, 1]),
            seg: it([2], [0, 5]),
            size: ft([5], [0, 0, 0, 0, 0]),
            wt: ft([2], [1, 1]),
        }), NnBatchType);
        $(Assert.throws(NeuralNet.run(net, w, bBadSeg, ["b2"], cfg), /segments 5 is outside 0 \.\. 4/));
    });
}, { exportOnly: true });
