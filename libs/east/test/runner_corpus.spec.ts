/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
    ArrayType, BlobType, BooleanType, DateTimeType, DictType, FloatType, FunctionType, IntegerType, NullType, OptionType, SetType, StringType, StructType, VariantType,
    ConflictError, CsvParseConfigType, East, EastError, EastTypeValueType, SortedMap, SortedSet, applyFor, compareFor, dictPatchOpsType, diffFor, equalFor, none, printFor, setPatchOpsType, some, toEastTypeValue, variant,
    Beast2ElementWriter, Beast2ManifestWriter, Beast2RunSorter, RUN_MAX_COUNT, RUN_MERGE_FAN_IN, UnitOutcomeType, UnitType, InMemoryUnitIO, encodeUnit, executeUnit, unitSteps,
    ELEMENT_MAX_BYTES, SEGMENT_MAX_BYTES, SEGMENT_MAX_COUNT, SEGMENT_MIN_BYTES, SEGMENT_MIN_COUNT, SEGMENT_READ_MAX_BYTES, SEGMENT_TARGET_BYTES, SEGMENT_TARGET_COUNT, segmentBoundaryHash, sha256Hex,
    decodeBeast2FenceFor, decodeBeast2For, decodeCollectionManifest, encodeBeast2FenceFor, encodeBeast2For, encodeBeast2PagedFor, encodeBeast2SegmentsFor, encodeCollectionManifest, encodeEastIR,
    intakeBeast2For, mergeBeast2For, openBeast2LazyFor, readBeast2Extents, spliceBeast2, spliceBeast2Tail,
    type AsyncEastIR, type Beast2ManifestSink, type Beast2ManifestSource, type Beast2MergeOptions, type Beast2RunSorterOptions, type BlockBuilder, type CollectionManifest, type EastIR, type EastType, type EastTypeValue,
    type UnitDecode, type UnitOutput, type UnitPatchOps, type UnitStep, type UnitWork, type ValueTypeOf,
} from "../src/index.js";
import { generateFuzzValues, randomType, randomValueFor, seedFuzz } from "../src/fuzz.js";
import type { PlatformFunction } from "../src/platform.js";
import { canonicalTypeValue } from "../src/type_of_type.js";
import { BufferWriter } from "../src/serialization/binary-utils.js";
import { buildV5Encoder, createV5EncodeContext } from "../src/serialization/beast2/v5/codec.js";

/* The runner protocol's conformance corpus: units, each with the outputs and
 * the outcome every runner must come to for it.
 *
 * Each case is a directory — `unit.beast2` beside the files it names, under
 * relative paths — and a `case.beast2` holding what executing it must come
 * to: the outcome, every file the unit writes besides its result, byte for
 * byte, and paths it must not write. TypeScript works each case out with the
 * library's own Writer, RunSorter and Merger, from what the program emits or
 * returns when TypeScript runs it, or from the value a delivery holds: the
 * oracle the three runners are held to.
 * Under EXPORT_TEST_IR (`make test-export`) the cases are written to
 * <dir>/runner_corpus/<case>/, with their names in <dir>/runner_corpus/
 * index.beast2, where each runner's tests execute every case with `exec`.
 * Here every case is also executed by the TypeScript runner, `executeUnit`,
 * over its files held in memory, as a browser holds them.
 *
 * A case whose programs call platform functions holds a unit for each runner,
 * `unit.<runner>.beast2`, that names the runner's own standard package. No
 * package is at hand here: east-node's tests execute those cases in memory. */

/** Each runner, and the package its platform functions are in. */
const RUNNER_PACKAGES = { "east-c": "east-c-std", "east-node": "@elaraai/east-node-std", "east-py": "east-py-std" };

/** The environment variable a runner's tests give a case's directory in, for a
 *  program that opens a file of the case. */
const RUNNER_CASE_ENV = "EAST_RUNNER_CASE";

/** What executing a case's unit must come to. How its inputs are read is the
 *  unit's own `decode`. */
const RunnerCaseType = StructType({
    /** What the case holds. */
    name: StringType,
    /** The outcome. */
    outcome: UnitOutcomeType,
    /** Every file the unit writes besides its result, relative to the case's
     *  directory, with its bytes. Empty for a failure, whose partial output
     *  no reader takes. */
    outputs: ArrayType(StructType({ path: StringType, bytes: BlobType })),
    /** Paths the unit must not write, or must not leave: a second part, the runs
     *  a part was merged from, the output of a step it does not reach. */
    absent: ArrayType(StringType),
    /** For each step the unit begins, the patch jobs that had nothing to
     *  apply. */
    unchanged: ArrayType(ArrayType(IntegerType)),
});

/** A case: its directory, the files it holds, and what executing it must
 *  come to. */
interface RunnerCase {
    dir: string;
    files: Map<string, Uint8Array>;
    expected: Omit<ValueTypeOf<typeof RunnerCaseType>, "unchanged">;
    /** The jobs that had nothing to apply, for each step begun; without it the
     *  unit begins one step, which leaves none. */
    unchanged?: bigint[][];
    /** For a patch: the segments of its bases the unit must read, which are
     *  the ones the case stages. A runner that reads another fails for want of
     *  its file; the TypeScript runner is held here to reading every one. */
    reads?: string[];
}

const cases: RunnerCase[] = [];

/** What a case's `case.beast2` holds. */
const expectationOf = (c: RunnerCase): ValueTypeOf<typeof RunnerCaseType> => ({ ...c.expected, unchanged: c.unchanged ?? [[]] });

type Program = EastIR<any[], any>;

/** Adds the manifest directory of a collection to `files`: the manifest at
 *  `path`, every object it names in `<path>.segments/`, under the source map
 *  given — a runner's, for a collection holding functions. */
function addManifest(files: Map<string, Uint8Array>, path: string, type: EastType, elements: Iterable<unknown>, sourceMap: Program["source_map"] = null): void {
    const writer = new Beast2ManifestWriter(type, {
        object: (hash, bytes) => { files.set(`${path}.segments/${hash}.beast2`, bytes.slice()); },
        manifest: (bytes) => { files.set(path, bytes.slice()); },
    }, { sourceMap });
    for (const element of elements) writer.add(element as never);
    writer.finish();
}

/** Adds a value output to `files` as a unit writes it: a collection as a
 *  manifest directory, under the source map given, anything else as one
 *  blob. */
function addValue(files: Map<string, Uint8Array>, path: string, type: EastType, value: unknown, sourceMap: Program["source_map"] = null): void {
    if (type.type === "Dict") addManifest(files, path, type, (value as SortedMap<unknown, unknown>).entries(), sourceMap);
    else if (type.type === "Array" || type.type === "Set") addManifest(files, path, type, value as Iterable<unknown>, sourceMap);
    else files.set(path, encodeBeast2For(type)(value as never));
}

/** Adds the runs a RunSorter writes for `elements` to `files`, each the
 *  manifest directory `<dir>/<n>.beast2`, and returns how many there are. */
function addRuns(files: Map<string, Uint8Array>, dir: string, type: EastType, elements: Iterable<unknown>, options: Beast2RunSorterOptions): number {
    const sorter = new Beast2RunSorter(type, (run) => ({
        object: (hash, bytes) => { files.set(`${dir}/${run}.beast2.segments/${hash}.beast2`, bytes.slice()); },
        manifest: (bytes) => { files.set(`${dir}/${run}.beast2`, bytes.slice()); },
    }), options);
    for (const element of elements) sorter.add(element as never);
    sorter.finish();
    return sorter.runs;
}

/** The manifest directory at `path` among `files`, as a merge reads it. */
function manifestSource(files: Map<string, Uint8Array>, path: string): Beast2ManifestSource {
    const manifest = decodeCollectionManifest(files.get(path)!);
    return { manifest, segment: (i) => files.get(`${path}.segments/${manifest.entries[i]!.hash}.beast2`)! };
}

/** The sink that adds a manifest directory at `path` to `files`. */
const sinkTo = (files: Map<string, Uint8Array>, path: string): Beast2ManifestSink => ({
    object: (hash, bytes) => { files.set(`${path}.segments/${hash}.beast2`, bytes.slice()); },
    manifest: (bytes) => { files.set(path, bytes.slice()); },
});

/** Merges `parts` into the manifest directory at `path` as every runner does:
 *  all at once where there are no more than RUN_MERGE_FAN_IN, and otherwise in
 *  rounds, each round's consecutive parts in groups of that many, a group of
 *  one passed on as it is. */
function addMerged(files: Map<string, Uint8Array>, path: string, type: EastType, parts: readonly (Uint8Array | Beast2ManifestSource)[], options: Beast2MergeOptions): void {
    let left = [...parts];
    while (left.length > RUN_MERGE_FAN_IN) {
        const merged: (Uint8Array | Beast2ManifestSource)[] = [];
        for (let at = 0; at < left.length; at += RUN_MERGE_FAN_IN) {
            const group = left.slice(at, at + RUN_MERGE_FAN_IN);
            if (group.length === 1) {
                merged.push(group[0]!);
                continue;
            }
            const round = new Map<string, Uint8Array>();
            mergeBeast2For(type, options)(group, sinkTo(round, "part.beast2"));
            merged.push(manifestSource(round, "part.beast2"));
        }
        left = merged;
    }
    mergeBeast2For(type, options)(left, sinkTo(files, path));
}

/** Adds the one part a set or a dict output is, `<dir>/0.beast2`, to `files`:
 *  the runs a RunSorter writes for `elements`, merged, or the empty collection
 *  when there are none. Returns how many runs there were. */
function addPart(files: Map<string, Uint8Array>, dir: string, type: EastType, elements: Iterable<unknown>, options: Beast2RunSorterOptions): number {
    const closed = new Map<string, Uint8Array>();
    const runs = addRuns(closed, "runs", type, elements, options);
    if (runs === 0) addManifest(files, `${dir}/0.beast2`, type, [], options.sourceMap ?? null);
    else addMerged(files, `${dir}/0.beast2`, type, Array.from({ length: runs }, (_, run) => manifestSource(closed, `runs/${run}.beast2`)), options);
    return runs;
}

/** What a program emits when TypeScript runs it on `inputs`, with the platform
 *  functions given: elements, or `[key, value]` pairs for a dict's emit. */
function emissionsOf(program: Program, inputs: unknown[], pairs: boolean, platform: PlatformFunction[] = []): unknown[] {
    const emitted: unknown[] = [];
    program.compile(platform)(...inputs, pairs
        ? (key: unknown, value: unknown) => { emitted.push([key, value]); return null; }
        : (value: unknown) => { emitted.push(value); return null; });
    return emitted;
}

/** The error a program raises when TypeScript runs it on `inputs`. */
function errorOf(program: Program, inputs: unknown[]): EastError {
    try {
        program.compile([])(...inputs);
    } catch (err) {
        if (err instanceof EastError) return err;
        throw err;
    }
    throw new Error("the program did not fail");
}

/** The error a closure raises when called on `x`. */
function closureErrorOf(fn: (x: bigint) => bigint, x: bigint): EastError {
    try {
        fn(x);
    } catch (err) {
        if (err instanceof EastError) return err;
        throw err;
    }
    throw new Error("the closure did not fail");
}

/** The corrupt input's type. */
const CorruptInputType = DictType(IntegerType, StringType);

/** A corrupt input: a high key range spliced before a low one, so the
 *  segments' first keys do not ascend. */
function corruptInput(): Uint8Array {
    return spliceBeast2([1000, 0].map((from) => encodeBeast2PagedFor(CorruptInputType)(
        new SortedMap(Array.from({ length: 6 }, (_, i) => [BigInt(from + i), `row-${from + i}`] as [bigint, string]), compareFor(IntegerType)))));
}

/** An in-memory IO that records every segment a unit asks it to make there,
 *  and every one it asks its host for ahead of reading it. */
class AskedIO extends InMemoryUnitIO {
    readonly asked: [path: string, fetch: boolean][] = [];
    readonly wanted: string[] = [];

    override segment(path: string, fetch: boolean): void {
        this.asked.push([path, fetch]);
        super.segment(path, fetch);
    }

    override wantSegment(path: string): void {
        this.wanted.push(path);
        super.wantSegment(path);
    }
}

/** How a run unit reads its inputs: lazily, and decoded whole. A case over a
 *  collection input is held to the same bytes either way. */
const DECODES: readonly UnitDecode[] = [variant("lazy", null), variant("whole", null)];

const EmitInteger = FunctionType([IntegerType], NullType);
const EmitString = FunctionType([StringType], NullType);
const EmitFloat = FunctionType([FloatType], NullType);
const EmitStringInteger = FunctionType([StringType, IntegerType], NullType);
const EmitStringFloat = FunctionType([StringType, FloatType], NullType);
const TallyType = StructType({ count: IntegerType, total: FloatType });

describe("runner protocol corpus", () => {
    after(() => {
        if (!process.env.EXPORT_TEST_IR) return;
        const root = join(process.env.EXPORT_TEST_IR, "runner_corpus");
        for (const c of cases) {
            for (const [path, bytes] of c.files) {
                const file = join(root, c.dir, path);
                mkdirSync(dirname(file), { recursive: true });
                writeFileSync(file, bytes);
            }
            writeFileSync(join(root, c.dir, "case.beast2"), encodeBeast2For(RunnerCaseType)(expectationOf(c)));
        }
        writeFileSync(join(root, "index.beast2"), encodeBeast2For(ArrayType(StringType))(cases.map((c) => c.dir)));
    });

    describe("run", () => {
        test("a value: the sum of an Array blob", () => {
            const program = East.function([ArrayType(IntegerType)], IntegerType, ($, xs) => xs.reduce(($, acc, x) => acc.add(x), 0n)).toIR();
            const xs = Array.from({ length: 10_000 }, (_, i) => BigInt(i * 3 - 7_000));
            const out = new Map<string, Uint8Array>();
            addValue(out, "output.beast2", IntegerType, program.compile([])(xs));
            for (const decode of DECODES) {
                cases.push({
                    dir: decode.type === "lazy" ? "value-sum" : "value-sum-whole",
                    files: new Map([
                        ["program.beast2", encodeEastIR(program)],
                        ["input-0.beast2", encodeBeast2PagedFor(ArrayType(IntegerType))(xs)],
                        ["unit.beast2", encodeUnit({
                            work: variant("run", { program: "program.beast2", inputs: ["input-0.beast2"], output: variant("value", "output.beast2"), decode }),
                            platforms: [],
                            threads: 1n,
                            fetch: false,
                            result: "result.beast2",
                        })],
                    ]),
                    expected: { name: `a value: the sum of an Array blob, read ${decode.type === "lazy" ? "lazily" : "whole"}`, outcome: variant("ok", null), outputs: [...out].map(([path, bytes]) => ({ path, bytes })), absent: [] },
                });
            }
        });

        test("a Dict value, written as a manifest directory, from a manifest input", () => {
            const type = DictType(StringType, IntegerType);
            const program = East.function([type], type, ($, d) => d.map(($, value, _key) => value.multiply(2n))).toIR();
            const input = new SortedMap(Array.from({ length: 20_000 }, (_, i) => [`k${String(i).padStart(7, "0")}`, BigInt(i)] as [string, bigint]), compareFor(StringType));
            const files = new Map<string, Uint8Array>([["program.beast2", encodeEastIR(program)]]);
            addManifest(files, "input-0.beast2", type, input.entries());
            const out = new Map<string, Uint8Array>();
            addValue(out, "output.beast2", type, program.compile([])(input));
            assert.ok(decodeCollectionManifest(out.get("output.beast2")!).entries.length > 1, "the output spans segments");
            for (const decode of DECODES) {
                const read = new Map(files);
                read.set("unit.beast2", encodeUnit({
                    work: variant("run", { program: "program.beast2", inputs: ["input-0.beast2"], output: variant("value", "output.beast2"), decode }),
                    platforms: [],
                    threads: 1n,
                    fetch: false,
                    result: "result.beast2",
                }));
                cases.push({
                    dir: decode.type === "lazy" ? "value-dict" : "value-dict-whole",
                    files: read,
                    expected: { name: `a Dict value, written as a manifest directory, from a manifest input read ${decode.type === "lazy" ? "lazily" : "whole"}`, outcome: variant("ok", null), outputs: [...out].map(([path, bytes]) => ({ path, bytes })), absent: [] },
                });
            }

            // A unit whose host places segments as they are read asks only for
            // one absent: with every segment staged beside the manifest, it
            // reads them as any unit does.
            const fetching = new Map(files);
            fetching.set("unit.beast2", encodeUnit({
                work: variant("run", { program: "program.beast2", inputs: ["input-0.beast2"], output: variant("value", "output.beast2"), decode: variant("lazy", null) }),
                platforms: [],
                threads: 1n,
                fetch: true,
                result: "result.beast2",
            }));
            cases.push({
                dir: "value-dict-fetch",
                files: fetching,
                expected: { name: "a unit asking for its segments as it reads them reads those staged beside it", outcome: variant("ok", null), outputs: [...out].map(([path, bytes]) => ({ path, bytes })), absent: [] },
            });
        });

        test("a value from a Set input opened lazily, and a Dict input beside it", () => {
            const program = East.function([SetType(StringType), DictType(StringType, IntegerType)], IntegerType, ($, s, d) =>
                s.reduce(($, acc, x) => acc.add(x.length()).add(d.get(x, ($, _k) => 0n)), 0n)).toIR();
            const set = new SortedSet(Array.from({ length: 30_000 }, (_, i) => `e${i * 7}`), compareFor(StringType));
            const dict = new SortedMap(Array.from({ length: 5_000 }, (_, i) => [`e${i * 3}`, BigInt(i)] as [string, bigint]), compareFor(StringType));
            const files = new Map<string, Uint8Array>([
                ["program.beast2", encodeEastIR(program)],
                ["input-0.beast2", encodeBeast2PagedFor(SetType(StringType))(set)],
            ]);
            addManifest(files, "input-1.beast2", DictType(StringType, IntegerType), dict.entries());
            files.set("unit.beast2", encodeUnit({
                work: variant("run", { program: "program.beast2", inputs: ["input-0.beast2", "input-1.beast2"], output: variant("value", "output.beast2"), decode: variant("lazy", null) }),
                platforms: [],
                threads: 1n,
                fetch: false,
                result: "result.beast2",
            }));
            const out = new Map<string, Uint8Array>();
            addValue(out, "output.beast2", IntegerType, program.compile([])(set, dict));
            cases.push({
                dir: "value-lazy-inputs",
                files,
                expected: { name: "a value from a Set input opened lazily, and a Dict input beside it", outcome: variant("ok", null), outputs: [...out].map(([path, bytes]) => ({ path, bytes })), absent: [] },
            });
        });

        test("an Array emitted by a producer", () => {
            const program = East.function([EmitInteger], NullType, ($, emit) => {
                $.for(East.Array.range(0n, 2_500n), ($, i) => {
                    $(emit(i.multiply(2n)));
                });
            }).toIR();
            const out = new Map<string, Uint8Array>();
            addManifest(out, "out/0.beast2", ArrayType(IntegerType), emissionsOf(program, [], false));
            cases.push({
                dir: "array-producer",
                files: new Map([
                    ["program.beast2", encodeEastIR(program)],
                    ["unit.beast2", encodeUnit({
                        work: variant("run", { program: "program.beast2", inputs: [], output: variant("array", "out"), decode: variant("lazy", null) }),
                        platforms: [],
                        threads: 1n,
                        fetch: false,
                        result: "result.beast2",
                    })],
                ]),
                expected: { name: "an Array emitted by a producer", outcome: variant("ok", null), outputs: [...out].map(([path, bytes]) => ({ path, bytes })), absent: ["out/1.beast2"] },
            });
        });

        test("an Array of wide strings, cut by size, on four threads", () => {
            // The same bytes as on one: framing on a pool changes nothing
            // but where the work is done.
            const program = East.function([EmitString], NullType, ($, emit) => {
                $.for(East.Array.range(0n, 1_500n), ($, i) => {
                    $(emit(East.str`${"x".repeat(4096)}-${i}`));
                });
            }).toIR();
            const out = new Map<string, Uint8Array>();
            addManifest(out, "out/0.beast2", ArrayType(StringType), emissionsOf(program, [], false));
            assert.ok(decodeCollectionManifest(out.get("out/0.beast2")!).entries.length > 3, "cut by size into several segments");
            for (const threads of [1n, 4n]) {
                cases.push({
                    dir: `array-wide-threads-${threads}`,
                    files: new Map([
                        ["program.beast2", encodeEastIR(program)],
                        ["unit.beast2", encodeUnit({
                            work: variant("run", { program: "program.beast2", inputs: [], output: variant("array", "out"), decode: variant("lazy", null) }),
                            platforms: [],
                            threads,
                            fetch: false,
                            result: "result.beast2",
                        })],
                    ]),
                    expected: { name: `an Array of wide strings, cut by size, on ${threads} thread(s)`, outcome: variant("ok", null), outputs: [...out].map(([path, bytes]) => ({ path, bytes })), absent: ["out/1.beast2"] },
                });
            }
        });

        test("a Set emitted in random order, with repeats, its runs merged", () => {
            // 7919 is prime to 100,000: the keys come permuted, and each of
            // the first 40,000 twice, across the element cap.
            const program = East.function([EmitString], NullType, ($, emit) => {
                $.for(East.Array.range(0n, 140_000n), ($, i) => {
                    $(emit(East.str`e${i.multiply(7919n).remainder(100_000n)}`));
                });
            }).toIR();
            const type = SetType(StringType);
            const emitted = emissionsOf(program, [], false);
            const out = new Map<string, Uint8Array>();
            assert.equal(addPart(out, "out", type, emitted, { union: true }), 2, "the element cap closes a run");

            // The part is the Writer's directory of the sorted value.
            const whole = new Map<string, Uint8Array>();
            addManifest(whole, "out/0.beast2", type, new SortedSet(emitted as string[], compareFor(StringType)));
            assert.deepEqual(out, whole);

            cases.push({
                dir: "set-random",
                files: new Map([
                    ["program.beast2", encodeEastIR(program)],
                    ["unit.beast2", encodeUnit({
                        work: variant("run", { program: "program.beast2", inputs: [], output: variant("set", "out"), decode: variant("lazy", null) }),
                        platforms: [],
                        threads: 1n,
                        fetch: false,
                        result: "result.beast2",
                    })],
                ]),
                expected: { name: "a Set emitted in random order, with repeats, its runs merged", outcome: variant("ok", null), outputs: [...out].map(([path, bytes]) => ({ path, bytes })), absent: ["out/1.beast2", "out.runs/0-0.beast2", "out.runs/0-1.beast2"] },
            });
        });

        test("a Dict emitted in random order, its repeated keys summed, its runs merged", () => {
            // The first 150,000 keys are distinct (7919 is prime to 150,000),
            // so the fold table steps aside at its first spill, and the element
            // cap closes the runs, a key repeating within and across them.
            const program = East.function([EmitStringInteger], NullType, ($, emit) => {
                $.for(East.Array.range(0n, 200_000n), ($, i) => {
                    $(emit(East.str`k${i.multiply(7919n).remainder(150_000n)}`, i));
                });
            }).toIR();
            const sum = East.function([StringType, IntegerType, IntegerType], IntegerType, (_$, _key, acc, value) => acc.add(value)).toIR();
            const type = DictType(StringType, IntegerType);
            const merge = sum.compile([]) as (key: unknown, acc: unknown, value: unknown) => unknown;
            const emitted = emissionsOf(program, [], true) as [string, bigint][];
            const out = new Map<string, Uint8Array>();
            assert.equal(addPart(out, "out", type, emitted, { merge }), 2, "the element cap closes a run");

            // The part is the Writer's directory of the folded value.
            const folded = new SortedMap<string, bigint>(undefined, compareFor(StringType));
            for (const [key, value] of emitted) folded.set(key, (folded.get(key) ?? 0n) + value);
            const whole = new Map<string, Uint8Array>();
            addManifest(whole, "out/0.beast2", type, folded.entries());
            assert.deepEqual(out, whole);

            cases.push({
                dir: "dict-sum",
                files: new Map([
                    ["program.beast2", encodeEastIR(program)],
                    ["sum.beast2", encodeEastIR(sum)],
                    ["unit.beast2", encodeUnit({
                        work: variant("run", { program: "program.beast2", inputs: [], output: variant("dict", { dir: "out", merge: some("sum.beast2") }), decode: variant("lazy", null) }),
                        platforms: [],
                        threads: 1n,
                        fetch: false,
                        result: "result.beast2",
                    })],
                ]),
                expected: { name: "a Dict emitted in random order, its repeated keys summed, its runs merged", outcome: variant("ok", null), outputs: [...out].map(([path, bytes]) => ({ path, bytes })), absent: ["out/1.beast2", "out.runs/0-0.beast2", "out.runs/0-1.beast2"] },
            });
        });

        test("a Dict of floats summed within three runs and across them", () => {
            // Each key's values are huge, their negatives and small, so how they
            // group shows in the sum: within a run as the RunSorter folds them,
            // then across the runs in the order they began.
            const program = East.function([EmitStringFloat], NullType, ($, emit) => {
                const values = $.const([1e16, 0.1, -1e16, 3.3, 7e15], ArrayType(FloatType));
                $.for(East.Array.range(0n, 280_000n), ($, i) => {
                    $(emit(East.str`k${i.multiply(7919n).remainder(100_000n)}`, values.get(i.divide(7n).remainder(5n))));
                });
            }).toIR();
            const sum = East.function([StringType, FloatType, FloatType], FloatType, (_$, _key, acc, value) => acc.add(value)).toIR();
            const type = DictType(StringType, FloatType);
            const out = new Map<string, Uint8Array>();
            assert.equal(addPart(out, "out", type, emissionsOf(program, [], true), { merge: sum.compile([]) as (key: unknown, acc: unknown, value: unknown) => unknown }), 3, "three runs");
            cases.push({
                dir: "dict-floats-runs",
                files: new Map([
                    ["program.beast2", encodeEastIR(program)],
                    ["sum.beast2", encodeEastIR(sum)],
                    ["unit.beast2", encodeUnit({
                        work: variant("run", { program: "program.beast2", inputs: [], output: variant("dict", { dir: "out", merge: some("sum.beast2") }), decode: variant("lazy", null) }),
                        platforms: [],
                        threads: 1n,
                        fetch: false,
                        result: "result.beast2",
                    })],
                ]),
                expected: { name: "a Dict of floats summed within three runs and across them", outcome: variant("ok", null), outputs: [...out].map(([path, bytes]) => ({ path, bytes })), absent: ["out/1.beast2", "out.runs/0-0.beast2", "out.runs/0-2.beast2"] },
            });
        });

        test("a Set and a Dict emitted in key order past the element cap, each one run put where its part goes", () => {
            // Every run goes on with the one before it, so there is one of them
            // all, which is the part, and none is left beside it.
            const n = 2n * BigInt(RUN_MAX_COUNT) + 1_000n;
            const setProgram = East.function([EmitInteger], NullType, ($, emit) => {
                $.for(East.Array.range(0n, n), ($, i) => {
                    $(emit(i));
                });
            }).toIR();
            const dictProgram = East.function([EmitStringInteger], NullType, ($, emit) => {
                $.for(East.Array.range(0n, n), ($, i) => {
                    $(emit(East.str`k${i.add(1_000_000n)}`, i.remainder(97n)));
                });
            }).toIR();
            const outputs: [dir: string, named: string, program: Program, output: UnitOutput, type: EastType, pairs: boolean, options: Beast2RunSorterOptions, threads: bigint][] = [
                ["set-in-order", "a Set emitted in key order past the element cap", setProgram, variant("set", "out"), SetType(IntegerType), false, { union: true }, 1n],
                ["dict-in-order", "a Dict emitted in key order past the element cap", dictProgram, variant("dict", { dir: "out", merge: none }), DictType(StringType, IntegerType), true, {}, 1n],
                ["dict-in-order-threads-4", "a Dict emitted in key order past the element cap, on four threads", dictProgram, variant("dict", { dir: "out", merge: none }), DictType(StringType, IntegerType), true, {}, 4n],
            ];
            for (const [dir, name, program, output, type, pairs, options, threads] of outputs) {
                const emitted = emissionsOf(program, [], pairs);
                const out = new Map<string, Uint8Array>();
                assert.equal(addPart(out, "out", type, emitted, options), 1, `${name}: one run`);
                const whole = new Map<string, Uint8Array>();
                addManifest(whole, "out/0.beast2", type, emitted);
                assert.deepEqual(out, whole, `${name}: the Writer's directory of what was emitted`);
                cases.push({
                    dir,
                    files: new Map([
                        ["program.beast2", encodeEastIR(program)],
                        ["unit.beast2", encodeUnit({
                            work: variant("run", { program: "program.beast2", inputs: [], output, decode: variant("lazy", null) }),
                            platforms: [],
                            threads,
                            fetch: false,
                            result: "result.beast2",
                        })],
                    ]),
                    expected: { name, outcome: variant("ok", null), outputs: [...out].map(([path, bytes]) => ({ path, bytes })), absent: ["out/1.beast2", "out.runs/0-0.beast2", `out.runs/0-0.beast2.segments/${decodeCollectionManifest(out.get("out/0.beast2")!).header}.beast2`] },
                });
            }
        });

        test("a Dict key two runs hold without a merge fails, naming it", () => {
            // The first key emitted again once its run has closed: the merge of
            // the runs meets it, and says what the RunSorter says within one.
            const program = East.function([EmitStringInteger], NullType, ($, emit) => {
                $.for(East.Array.range(0n, 131_080n), ($, i) => {
                    $(emit(East.str`k${i.remainder(131_079n)}`, i));
                });
            }).toIR();
            cases.push({
                dir: "dict-duplicate-runs",
                files: new Map([
                    ["program.beast2", encodeEastIR(program)],
                    ["unit.beast2", encodeUnit({
                        work: variant("run", { program: "program.beast2", inputs: [], output: variant("dict", { dir: "out", merge: none }), decode: variant("lazy", null) }),
                        platforms: [],
                        threads: 1n,
                        fetch: false,
                        result: "result.beast2",
                    })],
                ]),
                expected: { name: "a Dict key two runs hold without a merge fails, naming it", outcome: variant("failed", { message: `beast2 v5: duplicate Dict key emitted: "k0" — Dict keys must be unique`, locations: [] }), outputs: [], absent: ["out/0.beast2"] },
            });
        });

        test("a Dict of floats summed as they are emitted", () => {
            // Seven keys: the fold table folds each key's floats as they are
            // emitted, pairwise, and the one run holds the seven. How they
            // group decides the output's bytes.
            const program = East.function([EmitStringFloat], NullType, ($, emit) => {
                $.for(East.Array.range(0n, 140_000n), ($, i) => {
                    $(emit(East.str`f${i.remainder(7n)}`, i.remainder(11n).add(1n).toFloat().multiply(0.1)));
                });
            }).toIR();
            const sum = East.function([StringType, FloatType, FloatType], FloatType, (_$, _key, acc, value) => acc.add(value)).toIR();
            const out = new Map<string, Uint8Array>();
            const runs = addRuns(out, "out", DictType(StringType, FloatType), emissionsOf(program, [], true), { merge: sum.compile([]) as (key: unknown, acc: unknown, value: unknown) => unknown });
            assert.equal(runs, 1, "the fold table writes one run of the seven keys");
            cases.push({
                dir: "dict-floats",
                files: new Map([
                    ["program.beast2", encodeEastIR(program)],
                    ["sum.beast2", encodeEastIR(sum)],
                    ["unit.beast2", encodeUnit({
                        work: variant("run", { program: "program.beast2", inputs: [], output: variant("dict", { dir: "out", merge: some("sum.beast2") }), decode: variant("lazy", null) }),
                        platforms: [],
                        threads: 1n,
                        fetch: false,
                        result: "result.beast2",
                    })],
                ]),
                expected: { name: "a Dict of floats summed as they are emitted", outcome: variant("ok", null), outputs: [...out].map(([path, bytes]) => ({ path, bytes })), absent: ["out/1.beast2"] },
            });
        });

        test("a Set and a Dict that emit nothing are the empty collection", () => {
            const nothing = East.function([EmitString], NullType, (_$, _emit) => null).toIR();
            const emptySet = new Map<string, Uint8Array>();
            assert.equal(addPart(emptySet, "out", SetType(StringType), [], { union: true }), 0);
            cases.push({
                dir: "set-empty",
                files: new Map([
                    ["program.beast2", encodeEastIR(nothing)],
                    ["unit.beast2", encodeUnit({
                        work: variant("run", { program: "program.beast2", inputs: [], output: variant("set", "out"), decode: variant("lazy", null) }),
                        platforms: [],
                        threads: 1n,
                        fetch: false,
                        result: "result.beast2",
                    })],
                ]),
                expected: { name: "a Set that emits nothing is the empty Set", outcome: variant("ok", null), outputs: [...emptySet].map(([path, bytes]) => ({ path, bytes })), absent: ["out/1.beast2"] },
            });

            const program = East.function([EmitStringInteger], NullType, (_$, _emit) => null).toIR();
            const out = new Map<string, Uint8Array>();
            assert.equal(addPart(out, "out", DictType(StringType, IntegerType), [], {}), 0);
            cases.push({
                dir: "dict-empty",
                files: new Map([
                    ["program.beast2", encodeEastIR(program)],
                    ["unit.beast2", encodeUnit({
                        work: variant("run", { program: "program.beast2", inputs: [], output: variant("dict", { dir: "out", merge: none }), decode: variant("lazy", null) }),
                        platforms: [],
                        threads: 1n,
                        fetch: false,
                        result: "result.beast2",
                    })],
                ]),
                expected: { name: "a Dict that emits nothing is the empty Dict", outcome: variant("ok", null), outputs: [...out].map(([path, bytes]) => ({ path, bytes })), absent: ["out/1.beast2"] },
            });
        });

        test("a Dict key emitted twice without a merge fails, naming it", () => {
            const program = East.function([EmitStringInteger], NullType, ($, emit) => {
                $(emit("b", 1n));
                $(emit("a", 2n));
                $(emit("b", 3n));
            }).toIR();
            const type = DictType(StringType, IntegerType);
            let refusal = "";
            try {
                addRuns(new Map(), "out", type, emissionsOf(program, [], true), {});
            } catch (err) {
                refusal = (err as Error).message;
            }
            assert.equal(refusal, `beast2 v5: duplicate Dict key emitted: "b" — Dict keys must be unique`);
            cases.push({
                dir: "dict-duplicate",
                files: new Map([
                    ["program.beast2", encodeEastIR(program)],
                    ["unit.beast2", encodeUnit({
                        work: variant("run", { program: "program.beast2", inputs: [], output: variant("dict", { dir: "out", merge: none }), decode: variant("lazy", null) }),
                        platforms: [],
                        threads: 1n,
                        fetch: false,
                        result: "result.beast2",
                    })],
                ]),
                // The run is written once the program has returned, so no
                // East code is running when the key is refused.
                expected: { name: "a Dict key emitted twice without a merge fails, naming it", outcome: variant("failed", { message: refusal, locations: [] }), outputs: [], absent: [] },
            });
        });

        test("a fold of emitted floats, from zero", () => {
            const program = East.function([EmitFloat], NullType, ($, emit) => {
                $.for(East.Array.range(0n, 5_000n), ($, i) => {
                    $(emit(i.remainder(13n).toFloat().multiply(0.25).subtract(1.5)));
                });
            }).toIR();
            const add = East.function([FloatType, FloatType], FloatType, (_$, acc, value) => acc.add(value)).toIR();
            const combine = add.compile([]) as (acc: number, value: number) => number;
            const out = new Map<string, Uint8Array>();
            addValue(out, "total.beast2", FloatType, (emissionsOf(program, [], false) as number[]).reduce((acc, value) => combine(acc, value), 0));
            cases.push({
                dir: "fold-floats",
                files: new Map([
                    ["program.beast2", encodeEastIR(program)],
                    ["add.beast2", encodeEastIR(add)],
                    ["zero.beast2", encodeBeast2For(FloatType)(0)],
                    ["unit.beast2", encodeUnit({
                        work: variant("run", { program: "program.beast2", inputs: [], output: variant("fold", { path: "total.beast2", zero: "zero.beast2", combine: "add.beast2" }), decode: variant("lazy", null) }),
                        platforms: [],
                        threads: 1n,
                        fetch: false,
                        result: "result.beast2",
                    })],
                ]),
                expected: { name: "a fold of emitted floats, from zero", outcome: variant("ok", null), outputs: [...out].map(([path, bytes]) => ({ path, bytes })), absent: [] },
            });
        });

        test("a fold of structs, field by field, over an input", () => {
            const program = East.function([ArrayType(FloatType), FunctionType([TallyType], NullType)], NullType, ($, xs, emit) => {
                $.for(xs, ($, x, _i, _label) => {
                    $(emit({ count: 1n, total: x }));
                });
            }).toIR();
            const add = East.function([TallyType, TallyType], TallyType, (_$, acc, value) => ({
                count: acc.count.add(value.count),
                total: acc.total.add(value.total),
            })).toIR();
            const combine = add.compile([]) as (acc: unknown, value: unknown) => unknown;
            const xs = Array.from({ length: 3_000 }, (_, i) => (i % 9) * 0.1);
            const out = new Map<string, Uint8Array>();
            addValue(out, "tally.beast2", TallyType, emissionsOf(program, [xs], false).reduce((acc, value) => combine(acc, value), { count: 0n, total: 0 }));
            cases.push({
                dir: "fold-tally",
                files: new Map([
                    ["program.beast2", encodeEastIR(program)],
                    ["add.beast2", encodeEastIR(add)],
                    ["zero.beast2", encodeBeast2For(TallyType)({ count: 0n, total: 0 })],
                    ["input-0.beast2", encodeBeast2PagedFor(ArrayType(FloatType))(xs)],
                    ["unit.beast2", encodeUnit({
                        work: variant("run", { program: "program.beast2", inputs: ["input-0.beast2"], output: variant("fold", { path: "tally.beast2", zero: "zero.beast2", combine: "add.beast2" }), decode: variant("lazy", null) }),
                        platforms: [],
                        threads: 1n,
                        fetch: false,
                        result: "result.beast2",
                    })],
                ]),
                expected: { name: "a fold of structs, field by field, over an input", outcome: variant("ok", null), outputs: [...out].map(([path, bytes]) => ({ path, bytes })), absent: [] },
            });
        });

        test("a fold of arrays, from a zero written as a manifest directory", () => {
            // e3 stages a collection as a manifest directory, a fold's zero
            // among them, and a fold of a collection writes its value as one.
            // The zero is read whole, as an input decoded whole is: empty, as
            // a top-n's is, and spanning segments.
            const Names = ArrayType(StringType);
            const program = East.function([FunctionType([Names], NullType)], NullType, ($, emit) => {
                $.for(East.Array.range(0n, 40n), ($, i) => {
                    $(emit(East.Array.range(0n, 100n).map(($, j) => East.str`e${i}-${j}`)));
                });
            }).toIR();
            const concat = East.function([Names, Names], Names, (_$, acc, value) => acc.concat(value)).toIR();
            const combine = concat.compile([]) as (acc: string[], value: string[]) => string[];
            const emitted = emissionsOf(program, [], false) as string[][];
            const zeros: [dir: string, named: string, zero: string[]][] = [
                ["fold-arrays-empty-zero", "empty, as a top-n's is", []],
                ["fold-arrays-zero", "spanning segments", Array.from({ length: 20_000 }, (_, i) => `z${String(i).padStart(7, "0")}`)],
            ];
            for (const [dir, named, zero] of zeros) {
                const files = new Map<string, Uint8Array>([
                    ["program.beast2", encodeEastIR(program)],
                    ["concat.beast2", encodeEastIR(concat)],
                    ["unit.beast2", encodeUnit({
                        work: variant("run", { program: "program.beast2", inputs: [], output: variant("fold", { path: "names.beast2", zero: "zero.beast2", combine: "concat.beast2" }), decode: variant("lazy", null) }),
                        platforms: [],
                        threads: 1n,
                        fetch: false,
                        result: "result.beast2",
                    })],
                ]);
                addValue(files, "zero.beast2", Names, zero);
                const out = new Map<string, Uint8Array>();
                addValue(out, "names.beast2", Names, emitted.reduce((acc, value) => combine(acc, value), zero));
                if (zero.length > 0) assert.ok(decodeCollectionManifest(files.get("zero.beast2")!).entries.length > 1, "the zero spans segments");
                cases.push({
                    dir,
                    files,
                    expected: { name: `a fold of arrays, from a zero written as a manifest directory: ${named}`, outcome: variant("ok", null), outputs: [...out].map(([path, bytes]) => ({ path, bytes })), absent: [] },
                });
            }
        });

        test("closures emitted into an Array and into a Dict, and returned in an Array, each keeping the line it was written at", () => {
            // A collection holding functions is written under the program's
            // source map: every segment's header holds its stacks, so a
            // closure decoded from any segment errors where it was written.
            const Lookup = FunctionType([IntegerType], IntegerType);
            const emitArray = East.function([FunctionType([Lookup], NullType)], NullType, ($, emit) => {
                $.for(East.Array.range(0n, 3_000n), ($, i) => {
                    $(emit(East.function([IntegerType], IntegerType, (_$, x) => East.value([10n, 20n]).get(x.add(i)))));
                });
            }).toIR();
            const emitDict = East.function([FunctionType([StringType, Lookup], NullType)], NullType, ($, emit) => {
                $.for(East.Array.range(0n, 3_000n), ($, i) => {
                    $(emit(East.str`k${i.multiply(7919n).remainder(3_000n)}`, East.function([IntegerType], IntegerType, (_$, x) => East.value([10n, 20n]).get(x.add(i)))));
                });
            }).toIR();
            const returnArray = East.function([], ArrayType(Lookup), (_$) =>
                East.Array.range(0n, 3_000n).map(($, i) => East.function([IntegerType], IntegerType, (_$, x) => East.value([10n, 20n]).get(x.add(i))))).toIR();

            const arrayOut = new Map<string, Uint8Array>();
            const arrayEmitted = emissionsOf(emitArray, [], false) as ((x: bigint) => bigint)[];
            addManifest(arrayOut, "out/0.beast2", ArrayType(Lookup), arrayEmitted, emitArray.source_map);
            const dictOut = new Map<string, Uint8Array>();
            const dictEmitted = emissionsOf(emitDict, [], true) as [string, (x: bigint) => bigint][];
            assert.equal(addRuns(dictOut, "out", DictType(StringType, Lookup), dictEmitted, { sourceMap: emitDict.source_map }), 1);
            const valueOut = new Map<string, Uint8Array>();
            const returned = returnArray.compile([])() as ((x: bigint) => bigint)[];
            addValue(valueOut, "output.beast2", ArrayType(Lookup), returned, returnArray.source_map);

            const outputs: [dir: string, name: string, program: Program, output: UnitOutput, out: Map<string, Uint8Array>, path: string, type: EastType, first: (x: bigint) => bigint, absent: string[]][] = [
                ["closures-array", "closures emitted into an Array", emitArray, variant("array", "out"), arrayOut, "out/0.beast2", ArrayType(Lookup), arrayEmitted[0]!, ["out/1.beast2"]],
                ["closures-dict", "closures emitted into a Dict, as sorted runs", emitDict, variant("dict", { dir: "out", merge: none }), dictOut, "out/0.beast2", DictType(StringType, Lookup), new Map(dictEmitted).get("k0")!, ["out/1.beast2"]],
                ["closures-value", "closures returned in an Array", returnArray, variant("value", "output.beast2"), valueOut, "output.beast2", ArrayType(Lookup), returned[0]!, []],
            ];
            for (const [dir, name, program, output, out, path, type, first, absent] of outputs) {
                const manifest = decodeCollectionManifest(out.get(path)!);
                assert.ok(manifest.entries.length > 1, `${name}: the output spans segments`);
                // The first segment's first closure, decoded from that segment
                // alone, errors where the closure was written.
                const segment = decodeBeast2For(type)(out.get(`${path}.segments/${manifest.entries[0]!.hash}.beast2`)!) as unknown;
                const decoded = (segment instanceof SortedMap ? segment.get("k0") : (segment as unknown[])[0]) as (x: bigint) => bigint;
                const written = closureErrorOf(first, 5n);
                assert.ok(written.location.length > 0, `${name}: the closure has a location`);
                assert.deepEqual(closureErrorOf(decoded, 5n).location, written.location, `${name}: decoded, it errors where it was written`);
                cases.push({
                    dir,
                    files: new Map([
                        ["program.beast2", encodeEastIR(program)],
                        ["unit.beast2", encodeUnit({
                            work: variant("run", { program: "program.beast2", inputs: [], output, decode: variant("lazy", null) }),
                            platforms: [],
                            threads: 1n,
                            fetch: false,
                            result: "result.beast2",
                        })],
                    ]),
                    expected: { name: `${name}, each keeping the line it was written at`, outcome: variant("ok", null), outputs: [...out].map(([p, bytes]) => ({ path: p, bytes })), absent },
                });
            }
        });

        test("closures of two programs, an input's beside the program's own, in one blob and in a collection", () => {
            // In one blob, the first closure's delta holds both programs'
            // stacks, and each closure decoded names its own lines. In a
            // collection the header holds the program's map alone, so the
            // input's closure is written with no location — never the
            // program's.
            const Lookup = FunctionType([IntegerType], IntegerType);
            const Pair = StructType({ theirs: Lookup, ours: Lookup });
            const other = East.function([], Lookup, (_$) => East.function([IntegerType], IntegerType, (_$, x) => East.value([10n]).get(x))).toIR();
            const input = encodeBeast2For(Lookup)(other.compile([])());
            const theirs = decodeBeast2For(Lookup)(input);
            const pair = East.function([Lookup], Pair, (_$, f) => ({
                theirs: f,
                ours: East.function([IntegerType], IntegerType, (_$, x) => East.value([20n, 30n]).get(x)),
            })).toIR();
            const both = East.function([Lookup], ArrayType(Lookup), (_$, f) => [f, East.function([IntegerType], IntegerType, (_$, x) => East.value([20n, 30n]).get(x))]).toIR();

            const pairOut = new Map<string, Uint8Array>();
            const returned = pair.compile([])(theirs) as { theirs: (x: bigint) => bigint; ours: (x: bigint) => bigint };
            addValue(pairOut, "output.beast2", Pair, returned);
            const decoded = decodeBeast2For(Pair)(pairOut.get("output.beast2")!);
            assert.notDeepEqual(closureErrorOf(returned.theirs, 5n).location, closureErrorOf(returned.ours, 5n).location, "two lines");
            assert.deepEqual(closureErrorOf(decoded.theirs, 5n).location, closureErrorOf(returned.theirs, 5n).location, "the input's closure names its lines");
            assert.deepEqual(closureErrorOf(decoded.ours, 5n).location, closureErrorOf(returned.ours, 5n).location, "the program's closure names its own");

            const bothOut = new Map<string, Uint8Array>();
            const listed = both.compile([])(theirs) as ((x: bigint) => bigint)[];
            addValue(bothOut, "output.beast2", ArrayType(Lookup), listed, both.source_map);
            const manifest = decodeCollectionManifest(bothOut.get("output.beast2")!);
            const segment = decodeBeast2For(ArrayType(Lookup))(bothOut.get(`output.beast2.segments/${manifest.entries[0]!.hash}.beast2`)!);
            assert.deepEqual(closureErrorOf(segment[0]!, 5n).location, [], "the input's closure has no stack in the program's map");
            assert.deepEqual(closureErrorOf(segment[1]!, 5n).location, closureErrorOf(listed[1]!, 5n).location, "the program's closure names its own");

            const outputs: [dir: string, name: string, program: Program, out: Map<string, Uint8Array>][] = [
                ["closures-two-programs", "a value holding a closure an input brought beside the program's own", pair, pairOut],
                ["closures-two-programs-collection", "a collection holding a closure an input brought beside the program's own", both, bothOut],
            ];
            for (const [dir, name, program, out] of outputs) {
                cases.push({
                    dir,
                    files: new Map([
                        ["program.beast2", encodeEastIR(program)],
                        ["input-0.beast2", input],
                        ["unit.beast2", encodeUnit({
                            work: variant("run", { program: "program.beast2", inputs: ["input-0.beast2"], output: variant("value", "output.beast2"), decode: variant("lazy", null) }),
                            platforms: [],
                            threads: 1n,
                            fetch: false,
                            result: "result.beast2",
                        })],
                    ]),
                    expected: { name, outcome: variant("ok", null), outputs: [...out].map(([p, bytes]) => ({ path: p, bytes })), absent: [] },
                });
            }
        });

        test("a program that raises an error fails with its message and location", () => {
            const program = East.function([IntegerType], IntegerType, ($, x) => {
                $.if(East.greater(x, 10n), ($) => {
                    $.error(East.str`too large: ${x}`);
                });
                return x;
            }).toIR();
            const err = errorOf(program, [42n]);
            assert.ok(err.location.length > 0, "the error has a location");
            cases.push({
                dir: "failed-error",
                files: new Map([
                    ["program.beast2", encodeEastIR(program)],
                    ["input-0.beast2", encodeBeast2For(IntegerType)(42n)],
                    ["unit.beast2", encodeUnit({
                        work: variant("run", { program: "program.beast2", inputs: ["input-0.beast2"], output: variant("value", "output.beast2"), decode: variant("lazy", null) }),
                        platforms: [],
                        threads: 1n,
                        fetch: false,
                        result: "result.beast2",
                    })],
                ]),
                expected: { name: "a program that raises an error fails with its message and location", outcome: variant("failed", { message: err.eastMessage, locations: err.location }), outputs: [], absent: [] },
            });
        });

        test("mutating a lazily opened input fails with the frozen-input error", () => {
            const type = DictType(IntegerType, StringType);
            const program = East.function([type], NullType, ($, d) => {
                $.for(d, (_$, _value, _key) => d.insert(999n, "x"));
                return null;
            }).toIR();
            const input = new SortedMap(Array.from({ length: 10 }, (_, i) => [BigInt(i), `row-${i}`] as [bigint, string]), compareFor(IntegerType));
            const blob = encodeBeast2PagedFor(type)(input);
            const err = errorOf(program, [decodeBeast2For(type, { frozen: true })(blob)]);
            cases.push({
                dir: "failed-frozen",
                files: new Map([
                    ["program.beast2", encodeEastIR(program)],
                    ["input-0.beast2", blob],
                    ["unit.beast2", encodeUnit({
                        work: variant("run", { program: "program.beast2", inputs: ["input-0.beast2"], output: variant("value", "output.beast2"), decode: variant("lazy", null) }),
                        platforms: [],
                        threads: 1n,
                        fetch: false,
                        result: "result.beast2",
                    })],
                ]),
                expected: { name: "mutating a lazily opened input fails with the frozen-input error", outcome: variant("failed", { message: err.eastMessage, locations: err.location }), outputs: [], absent: [] },
            });
        });

        test("writing through an element of a lazily opened input fails with the frozen-input error", () => {
            const type = DictType(IntegerType, StructType({ xs: ArrayType(IntegerType) }));
            const program = East.function([type], IntegerType, ($, d) => {
                const row = $.let(d.get(1n));
                $(row.xs.pushLast(42n));
                return d.get(1n).xs.size();
            }).toIR();
            const input = new SortedMap<bigint, { xs: bigint[] }>([[1n, { xs: [1n, 2n] }], [2n, { xs: [] }], [3n, { xs: [3n] }]], compareFor(IntegerType));
            const files = new Map<string, Uint8Array>([["program.beast2", encodeEastIR(program)]]);
            addManifest(files, "input-0.beast2", type, input.entries());
            files.set("unit.beast2", encodeUnit({
                work: variant("run", { program: "program.beast2", inputs: ["input-0.beast2"], output: variant("value", "output.beast2"), decode: variant("lazy", null) }),
                platforms: [],
                threads: 1n,
                fetch: false,
                result: "result.beast2",
            }));
            const err = errorOf(program, [openBeast2LazyFor(type, { frozen: true })(manifestSource(files, "input-0.beast2"))]);
            cases.push({
                dir: "failed-frozen-nested",
                files,
                expected: { name: "writing through an element of a lazily opened input fails with the frozen-input error", outcome: variant("failed", { message: err.eastMessage, locations: err.location }), outputs: [], absent: [] },
            });
        });

        test("a keyed read of a corrupt input opened lazily fails at the read, naming the segments", () => {
            // The segments' first keys do not ascend, which the read checks
            // before it looks.
            const program = East.function([CorruptInputType], BooleanType, (_$, d) => d.has(5n)).toIR();
            const blob = corruptInput();
            const err = errorOf(program, [openBeast2LazyFor(CorruptInputType, { frozen: true })(blob)]);
            assert.equal(err.eastMessage, "beast2 v5: segments 0 and 1 are not disjoint ascending key ranges — the wire must hold the canonical value (corrupt or pre-contract blob)");
            assert.ok(err.location.length > 0, "the error is at the read");
            cases.push({
                dir: "failed-corrupt-read",
                files: new Map([
                    ["program.beast2", encodeEastIR(program)],
                    ["input-0.beast2", blob],
                    ["unit.beast2", encodeUnit({
                        work: variant("run", { program: "program.beast2", inputs: ["input-0.beast2"], output: variant("value", "output.beast2"), decode: variant("lazy", null) }),
                        platforms: [],
                        threads: 1n,
                        fetch: false,
                        result: "result.beast2",
                    })],
                ]),
                expected: { name: "a keyed read of a corrupt input opened lazily fails at the read, naming the segments", outcome: variant("failed", { message: err.eastMessage, locations: err.location }), outputs: [], absent: [] },
            });
        });

        test("a loop over a corrupt input opened lazily fails before its first iteration, naming the segments", () => {
            // The loop checks every segment's first key before it runs an
            // iteration; a body that ran would fail with its own message.
            const program = East.function([CorruptInputType], IntegerType, ($, d) => {
                $.for(d, ($, _value, _key) => {
                    $.error("an iteration ran");
                });
                return 0n;
            }).toIR();
            const blob = corruptInput();
            const err = errorOf(program, [openBeast2LazyFor(CorruptInputType, { frozen: true })(blob)]);
            assert.equal(err.eastMessage, "beast2 v5: segments 0 and 1 are not disjoint ascending key ranges — the wire must hold the canonical value (corrupt or pre-contract blob)");
            cases.push({
                dir: "failed-corrupt-loop",
                files: new Map([
                    ["program.beast2", encodeEastIR(program)],
                    ["input-0.beast2", blob],
                    ["unit.beast2", encodeUnit({
                        work: variant("run", { program: "program.beast2", inputs: ["input-0.beast2"], output: variant("value", "output.beast2"), decode: variant("lazy", null) }),
                        platforms: [],
                        threads: 1n,
                        fetch: false,
                        result: "result.beast2",
                    })],
                ]),
                expected: { name: "a loop over a corrupt input opened lazily fails before its first iteration, naming the segments", outcome: variant("failed", { message: err.eastMessage, locations: err.location }), outputs: [], absent: [] },
            });
        });

        test("a struct and an array holding a corrupt input opened lazily fail where they are built", () => {
            // Each reads the input whole as it goes in, in the whole decoder's
            // words.
            const programs = [
                ["struct", "a struct", East.function([CorruptInputType], IntegerType, ($, d) => {
                    const held = $.let({ rows: d });
                    return held.rows.size();
                }).toIR()],
                ["array", "an array", East.function([CorruptInputType], IntegerType, ($, d) => {
                    const held = $.let([d]);
                    return held.size();
                }).toIR()],
            ] as const;
            for (const [holder, named, program] of programs) {
                const blob = corruptInput();
                const err = errorOf(program, [openBeast2LazyFor(CorruptInputType, { frozen: true })(blob)]);
                assert.equal(err.eastMessage, "beast2 v5: Dict keys are not strictly ascending in East order — the wire must hold the canonical value (corrupt or pre-contract blob)");
                assert.ok(err.location.length > 0, "the error is where the container is built");
                cases.push({
                    dir: `failed-corrupt-${holder}`,
                    files: new Map([
                        ["program.beast2", encodeEastIR(program)],
                        ["input-0.beast2", blob],
                        ["unit.beast2", encodeUnit({
                            work: variant("run", { program: "program.beast2", inputs: ["input-0.beast2"], output: variant("value", "output.beast2"), decode: variant("lazy", null) }),
                            platforms: [],
                            threads: 1n,
                            fetch: false,
                            result: "result.beast2",
                        })],
                    ]),
                    expected: { name: `${named} holding a corrupt input opened lazily fails where it is built`, outcome: variant("failed", { message: err.eastMessage, locations: err.location }), outputs: [], absent: [] },
                });
            }
        });
    });

    describe("merge", () => {
        test("Set runs, overlapping, unioned into one run", () => {
            const type = SetType(StringType);
            const files = new Map<string, Uint8Array>();
            const parts = [0, 1, 2].map((j) => new SortedSet(Array.from({ length: 15_000 }, (_, i) => `e${String(j * 7_000 + i).padStart(7, "0")}`), compareFor(StringType)));
            parts.forEach((part, j) => addManifest(files, `part-${j}.beast2`, type, part));
            files.set("unit.beast2", encodeUnit({
                work: variant("merge", { parts: ["part-0.beast2", "part-1.beast2", "part-2.beast2"], range: none, output: variant("set", "out") }),
                platforms: [],
                threads: 1n,
                fetch: false,
                result: "result.beast2",
            }));
            const out = new Map<string, Uint8Array>();
            mergeBeast2For(type, { union: true })([0, 1, 2].map((j) => manifestSource(files, `part-${j}.beast2`)), {
                object: (hash, bytes) => { out.set(`out/0.beast2.segments/${hash}.beast2`, bytes.slice()); },
                manifest: (bytes) => { out.set("out/0.beast2", bytes.slice()); },
            });
            cases.push({
                dir: "merge-sets",
                files,
                expected: { name: "Set runs, overlapping, unioned into one run", outcome: variant("ok", null), outputs: [...out].map(([path, bytes]) => ({ path, bytes })), absent: ["out/1.beast2"] },
            });
        });

        test("Dict parts summed over a key range", () => {
            const type = DictType(StringType, IntegerType);
            const sum = East.function([StringType, IntegerType, IntegerType], IntegerType, (_$, _key, acc, value) => acc.add(value)).toIR();
            const parts = [0, 1].map((j) => encodeBeast2PagedFor(type)(new SortedMap(Array.from({ length: 25_000 }, (_, i) => [`k${String(i + j * 10_000).padStart(7, "0")}`, BigInt(i)] as [string, bigint]), compareFor(StringType))));
            const range = { from: some("k0012000"), to: some("k0030000") };
            const out = new Map<string, Uint8Array>();
            mergeBeast2For(type, { merge: sum.compile([]) as (key: unknown, acc: unknown, value: unknown) => unknown, from: "k0012000", to: "k0030000" })(parts, {
                object: (hash, bytes) => { out.set(`out/0.beast2.segments/${hash}.beast2`, bytes.slice()); },
                manifest: (bytes) => { out.set("out/0.beast2", bytes.slice()); },
            });
            cases.push({
                dir: "merge-dicts-range",
                files: new Map([
                    ["sum.beast2", encodeEastIR(sum)],
                    ["part-0.beast2", parts[0]!],
                    ["part-1.beast2", parts[1]!],
                    ["range.beast2", encodeBeast2For(StructType({ from: OptionType(StringType), to: OptionType(StringType) }))(range)],
                    ["unit.beast2", encodeUnit({
                        work: variant("merge", { parts: ["part-0.beast2", "part-1.beast2"], range: some("range.beast2"), output: variant("dict", { dir: "out", merge: some("sum.beast2") }) }),
                        platforms: [],
                        threads: 1n,
                        fetch: false,
                        result: "result.beast2",
                    })],
                ]),
                expected: { name: "Dict parts summed over a key range", outcome: variant("ok", null), outputs: [...out].map(([path, bytes]) => ({ path, bytes })), absent: ["out/1.beast2"] },
            });
        });

        test("more parts than are read at once, merged in rounds", () => {
            // A part holds five keys, each a huge value, its negative or a small
            // one, so the sum of a key shows which parts were merged together.
            const type = DictType(StringType, FloatType);
            const sum = East.function([StringType, FloatType, FloatType], FloatType, (_$, _key, acc, value) => acc.add(value)).toIR();
            const merge = sum.compile([]) as (key: unknown, acc: unknown, value: unknown) => unknown;
            const values = [1e16, 0.1, -1e16, 3.3, 7e15, -0.7, 1.1];
            const partOf = (j: number): Uint8Array => encodeBeast2PagedFor(type)(new SortedMap(
                Array.from({ length: 5 }, (_, i) => [`k${i}`, values[(3 * j + i) % values.length]!] as [string, number]), compareFor(StringType)));
            const range = { from: some("k1"), to: some("k4") };
            for (const [count, ranged] of [[RUN_MERGE_FAN_IN, false], [RUN_MERGE_FAN_IN + 1, false], [RUN_MERGE_FAN_IN + 8, false], [RUN_MERGE_FAN_IN + 8, true], [1_100, false]] as const) {
                const parts = Array.from({ length: count }, (_, j) => partOf(j));
                const bounds = ranged ? { from: "k1", to: "k4" } : {};
                const out = new Map<string, Uint8Array>();
                addMerged(out, "out/0.beast2", type, parts, { merge, ...bounds });
                if (count > RUN_MERGE_FAN_IN) {
                    const flat = new Map<string, Uint8Array>();
                    mergeBeast2For(type, { merge, ...bounds })(parts, sinkTo(flat, "out/0.beast2"));
                    // One part over is a group of its own, passed on as it is
                    // and folded in last, as one merge of them all folds it.
                    if (count === RUN_MERGE_FAN_IN + 1) assert.deepEqual(out, flat, `${count} parts: the last is passed on as it is`);
                    else assert.notDeepEqual(out, flat, `${count} parts: the rounds show in the sums`);
                }
                cases.push({
                    dir: `merge-rounds-${count}${ranged ? "-range" : ""}`,
                    files: new Map([
                        ["sum.beast2", encodeEastIR(sum)],
                        ...parts.map((bytes, j) => [`part-${j}.beast2`, bytes] as [string, Uint8Array]),
                        ["range.beast2", encodeBeast2For(StructType({ from: OptionType(StringType), to: OptionType(StringType) }))(range)],
                        ["unit.beast2", encodeUnit({
                            work: variant("merge", { parts: parts.map((_, j) => `part-${j}.beast2`), range: ranged ? some("range.beast2") : none, output: variant("dict", { dir: "out", merge: some("sum.beast2") }) }),
                            platforms: [],
                            threads: 1n,
                            fetch: false,
                            result: "result.beast2",
                        })],
                    ]),
                    // The parts are the unit's to read, and stay where they are.
                    expected: {
                        name: `${count} parts summed${ranged ? " over a key range" : ""}, no more than ${RUN_MERGE_FAN_IN} read at once`,
                        outcome: variant("ok", null),
                        outputs: [...out, ["part-0.beast2", parts[0]!] as const].map(([path, bytes]) => ({ path, bytes })),
                        absent: ["out/1.beast2", "out.runs/1-0.beast2"],
                    },
                });
            }
        });

        test("fold partials, folded in order from zero", () => {
            const add = East.function([FloatType, FloatType], FloatType, (_$, acc, value) => acc.add(value)).toIR();
            const combine = add.compile([]) as (acc: number, value: number) => number;
            const partials = [1e16, 3.3, -1e16, 0.1];
            const out = new Map<string, Uint8Array>();
            addValue(out, "total.beast2", FloatType, partials.reduce((acc, value) => combine(acc, value), 0));
            cases.push({
                dir: "merge-folds",
                files: new Map([
                    ["add.beast2", encodeEastIR(add)],
                    ["zero.beast2", encodeBeast2For(FloatType)(0)],
                    ...partials.map((partial, i) => [`part-${i}.beast2`, encodeBeast2For(FloatType)(partial)] as [string, Uint8Array]),
                    ["unit.beast2", encodeUnit({
                        work: variant("merge", { parts: partials.map((_, i) => `part-${i}.beast2`), range: none, output: variant("fold", { path: "total.beast2", zero: "zero.beast2", combine: "add.beast2" }) }),
                        platforms: [],
                        threads: 1n,
                        fetch: false,
                        result: "result.beast2",
                    })],
                ]),
                expected: { name: "fold partials, folded in order from zero", outcome: variant("ok", null), outputs: [...out].map(([path, bytes]) => ({ path, bytes })), absent: [] },
            });
        });

        test("fold partials of arrays, each a manifest directory, folded in order from zero", () => {
            // A fold of a collection writes each partial as a manifest
            // directory, and e3 stages its zero as one: an empty array, as a
            // top-n's is.
            const Names = ArrayType(StringType);
            const concat = East.function([Names, Names], Names, (_$, acc, value) => acc.concat(value)).toIR();
            const combine = concat.compile([]) as (acc: string[], value: string[]) => string[];
            const partials: string[][] = [
                Array.from({ length: 20_000 }, (_, i) => `p0-${String(i).padStart(7, "0")}`),
                [],
                Array.from({ length: 300 }, (_, i) => `p2-${i}`),
            ];
            const files = new Map<string, Uint8Array>([["concat.beast2", encodeEastIR(concat)]]);
            addValue(files, "zero.beast2", Names, []);
            partials.forEach((partial, i) => addValue(files, `part-${i}.beast2`, Names, partial));
            assert.ok(decodeCollectionManifest(files.get("part-0.beast2")!).entries.length > 1, "a partial spans segments");
            files.set("unit.beast2", encodeUnit({
                work: variant("merge", { parts: partials.map((_, i) => `part-${i}.beast2`), range: none, output: variant("fold", { path: "names.beast2", zero: "zero.beast2", combine: "concat.beast2" }) }),
                platforms: [],
                threads: 1n,
                fetch: false,
                result: "result.beast2",
            }));
            const out = new Map<string, Uint8Array>();
            addValue(out, "names.beast2", Names, partials.reduce((acc, value) => combine(acc, value), []));
            cases.push({
                dir: "merge-folds-arrays",
                files,
                expected: { name: "fold partials of arrays, each a manifest directory, folded in order from zero", outcome: variant("ok", null), outputs: [...out].map(([path, bytes]) => ({ path, bytes })), absent: [] },
            });
        });

        test("Dict parts and fold partials holding closures, merged under the map their program wrote them under", () => {
            // A merge unit has no program, and writes an output holding
            // functions under part 0's header map: a task's parts are written
            // under its program's, so the closures keep their lines, and the
            // merge writes what one unit writing the whole would have.
            const Lookup = FunctionType([IntegerType], IntegerType);
            const Lookups = ArrayType(Lookup);
            const program = East.function([], Lookups, (_$) =>
                East.Array.range(0n, 3_000n).map(($, i) => East.function([IntegerType], IntegerType, (_$, x) => East.value([10n, 20n]).get(x.add(i))))).toIR();
            const closures = program.compile([])() as ((x: bigint) => bigint)[];
            const sourceMap = program.source_map;
            const keyed = closures.map((fn, i) => [`k${String(i).padStart(7, "0")}`, fn] as [string, (x: bigint) => bigint]);

            const Table = DictType(StringType, Lookup);
            const dictFiles = new Map<string, Uint8Array>();
            [0, 1].forEach((j) => addManifest(dictFiles, `part-${j}.beast2`, Table, keyed.slice(j * 1_500, (j + 1) * 1_500), sourceMap));
            dictFiles.set("unit.beast2", encodeUnit({
                work: variant("merge", { parts: ["part-0.beast2", "part-1.beast2"], range: none, output: variant("dict", { dir: "out", merge: none }) }),
                platforms: [],
                threads: 1n,
                fetch: false,
                result: "result.beast2",
            }));
            const dictOut = new Map<string, Uint8Array>();
            mergeBeast2For(Table, { sourceMap })([0, 1].map((j) => manifestSource(dictFiles, `part-${j}.beast2`)), {
                object: (hash, bytes) => { dictOut.set(`out/0.beast2.segments/${hash}.beast2`, bytes.slice()); },
                manifest: (bytes) => { dictOut.set("out/0.beast2", bytes.slice()); },
            });
            const whole = new Map<string, Uint8Array>();
            addManifest(whole, "out/0.beast2", Table, keyed, sourceMap);
            assert.deepEqual(dictOut, whole, "the merge writes what one unit writing the whole would have");
            const merged = decodeCollectionManifest(dictOut.get("out/0.beast2")!);
            const segment = decodeBeast2For(Table)(dictOut.get(`out/0.beast2.segments/${merged.entries[0]!.hash}.beast2`)!);
            assert.deepEqual(closureErrorOf(segment.get("k0000000")!, 5n).location, closureErrorOf(closures[0]!, 5n).location, "a merged closure names its line");

            const concat = East.function([Lookups, Lookups], Lookups, (_$, acc, value) => acc.concat(value)).toIR();
            const foldFiles = new Map<string, Uint8Array>([["concat.beast2", encodeEastIR(concat)]]);
            addValue(foldFiles, "zero.beast2", Lookups, []);
            [0, 1].forEach((j) => addValue(foldFiles, `part-${j}.beast2`, Lookups, closures.slice(j * 1_500, (j + 1) * 1_500), sourceMap));
            foldFiles.set("unit.beast2", encodeUnit({
                work: variant("merge", { parts: ["part-0.beast2", "part-1.beast2"], range: none, output: variant("fold", { path: "lookups.beast2", zero: "zero.beast2", combine: "concat.beast2" }) }),
                platforms: [],
                threads: 1n,
                fetch: false,
                result: "result.beast2",
            }));
            const foldOut = new Map<string, Uint8Array>();
            addValue(foldOut, "lookups.beast2", Lookups, closures, sourceMap);

            cases.push({
                dir: "merge-dicts-closures",
                files: dictFiles,
                expected: { name: "Dict parts holding closures, merged under their program's map", outcome: variant("ok", null), outputs: [...dictOut].map(([path, bytes]) => ({ path, bytes })), absent: ["out/1.beast2"] },
            });
            cases.push({
                dir: "merge-folds-closures",
                files: foldFiles,
                expected: { name: "fold partials holding closures, folded under their program's map", outcome: variant("ok", null), outputs: [...foldOut].map(([path, bytes]) => ({ path, bytes })), absent: [] },
            });
        });
    });

    describe("an element longer than one may be", () => {
        // Each element a unit makes is asked its length, but where its output is
        // `changes`. A long text is made as the program runs, and compresses, so
        // a case's files stay small.
        const EmitTexts = FunctionType([StringType, StringType], NullType);
        const TextsType = DictType(StringType, StringType);
        const CountsType = DictType(StringType, IntegerType);
        /** Joins a key's texts in the order they were emitted. */
        const join = East.function([StringType, StringType, StringType], StringType, (_$, _key, held, more) => held.concat(more)).toIR();
        const sum = East.function([StringType, IntegerType, IntegerType], IntegerType, (_$, _key, held, more) => held.add(more)).toIR();
        const merging = (program: Program): Beast2RunSorterOptions => ({ merge: program.compile([]) as (key: unknown, acc: unknown, value: unknown) => unknown });
        const functions: [string, Uint8Array][] = [["join.beast2", encodeEastIR(join)], ["sum.beast2", encodeEastIR(sum)]];

        /** The characters of a text that makes its element a byte longer than one
         *  may be: the text's length takes four bytes of it, and what is beside
         *  the text takes `beside`. */
        const longer = (beside: number): bigint => BigInt(ELEMENT_MAX_BYTES + 1 - 4 - beside);
        /** Two texts this long come to more than an element may be. */
        const HALF = 40n * 1024n * 1024n;

        /** A run unit of `program` with no input, and the functions an output
         *  folds with. */
        const emittingFiles = (program: Program, output: UnitOutput): Map<string, Uint8Array> => new Map([
            ...functions,
            ["program.beast2", encodeEastIR(program)],
            ["unit.beast2", encodeUnit({
                work: variant("run", { program: "program.beast2", inputs: [], output, decode: variant("lazy", null) }),
                platforms: [],
                threads: 1n,
                fetch: false,
                result: "result.beast2",
            })],
        ]);
        /** What a program emits as TypeScript's own Writer or RunSorter takes it:
         *  the files of the one run it comes to. */
        const written = (program: Program, type: EastType, options: Beast2RunSorterOptions): Map<string, Uint8Array> => {
            const out = new Map<string, Uint8Array>();
            const taker = type.type === "Array" ? new Beast2ManifestWriter(type, sinkTo(out, "out/0.beast2"))
                : new Beast2RunSorter(type, (run) => {
                    assert.equal(run, 0, "one run");
                    return sinkTo(out, "out/0.beast2");
                }, options);
            program.compile([])(type.type === "Dict"
                ? (key: unknown, value: unknown) => { taker.add([key, value] as never); return null; }
                : (value: unknown) => { taker.add(value as never); return null; });
            taker.finish();
            return out;
        };
        /** The East error `work` raises. */
        const refusalIn = (work: () => unknown): EastError => {
            try {
                work();
            } catch (err) {
                if (err instanceof EastError) return err;
                throw err;
            }
            throw new Error("nothing was refused");
        };
        /** A case that fails as TypeScript's own writer does, in `words`. */
        const failing = (dir: string, name: string, files: Map<string, Uint8Array>, words: string, work: () => unknown): void => {
            const err = refusalIn(work);
            assert.equal(err.eastMessage, words, name);
            cases.push({ dir, files, expected: { name, outcome: variant("failed", { message: err.eastMessage, locations: err.location }), outputs: [], absent: [] } });
        };
        const element = "beast2: an element holds 67108865 bytes, more than the 67108864 one may";
        const pairAt = (key: string, bytes: number): string => `beast2: the element at key ${printFor(StringType)(key)} holds ${bytes} bytes, more than the 67108864 one may`;

        /** Each output that is rows: how it is written, what is said of a longer
         *  element, a program that emits one, and one that does so in a `$.try`,
         *  emits what was said in its place and goes on. */
        const outputs = (): [tag: string, named: string, output: UnitOutput, type: EastType, options: Beast2RunSorterOptions, words: string, emits: Program, tries: Program][] => {
            const emitsText = East.function([EmitString], NullType, ($, emit) => {
                $(emit("a"));
                $(emit(East.value("x").repeat(longer(0))));
                $(emit("b"));
            }).toIR();
            const triesText = East.function([EmitString], NullType, ($, emit) => {
                $(emit("b"));
                $.try(($) => {
                    $(emit(East.value("x").repeat(longer(0))));
                }).catch(($, message, _stack) => {
                    $(emit(message));
                });
                $(emit("a"));
            }).toIR();
            const emitsPair = East.function([EmitTexts], NullType, ($, emit) => {
                $(emit("a", "1"));
                $(emit("k", East.value("x").repeat(longer(2))));
                $(emit("b", "2"));
            }).toIR();
            const triesPair = East.function([EmitTexts], NullType, ($, emit) => {
                $(emit("b", "2"));
                $.try(($) => {
                    $(emit("k", East.value("x").repeat(longer(2))));
                }).catch(($, message, _stack) => {
                    $(emit("k", message));
                });
                $(emit("a", "1"));
            }).toIR();
            const joinsPair = East.function([EmitTexts], NullType, ($, emit) => {
                $(emit("k", "held, then "));
                $.try(($) => {
                    $(emit("k", East.value("x").repeat(longer(2))));
                }).catch(($, message, _stack) => {
                    $(emit("k", message));
                });
                $(emit("a", "1"));
                $(emit("k", ", and more"));
            }).toIR();
            // What the fold table holds is short but for its key.
            const emitsCount = East.function([EmitStringInteger], NullType, ($, emit) => {
                $(emit("a", 1n));
                $(emit(East.value("x").repeat(longer(1)), 1n));
            }).toIR();
            const triesCount = East.function([EmitStringInteger], NullType, ($, emit) => {
                $(emit("b", 1n));
                $.try(($) => {
                    $(emit(East.value("x").repeat(longer(1)), 1n));
                }).catch(($, message, _stack) => {
                    $(emit(message, 5n));
                });
                $(emit("a", 2n));
                $(emit("b", 3n));
            }).toIR();
            return [
                ["array", "an Array's", variant("array", "out"), ArrayType(StringType), {}, element, emitsText, triesText],
                ["set", "a Set's", variant("set", "out"), SetType(StringType), { union: true }, element, emitsText, triesText],
                ["dict", "a Dict's", variant("dict", { dir: "out", merge: none }), TextsType, {}, pairAt("k", 67108865), emitsPair, triesPair],
                ["dict-merge", "a Dict's with a merge", variant("dict", { dir: "out", merge: some("join.beast2") }), TextsType, merging(join), pairAt("k", 67108865), emitsPair, joinsPair],
                ["dict-table", "a Dict's whose small values are folded in a table", variant("dict", { dir: "out", merge: some("sum.beast2") }), CountsType, merging(sum), element, emitsCount, triesCount],
            ];
        };

        test("an element of every output refused, by its key, and one in a $.try, which goes on", () => {
            for (const [tag, named, output, type, options, words, emits, tries] of outputs()) {
                failing(`longer-${tag}`, `${named} element longer than one may be fails the unit`, emittingFiles(emits, output), words, () => written(emits, type, options));
                const out = written(tries, type, options);
                const manifest = decodeCollectionManifest(out.get("out/0.beast2")!);
                const held = printFor(type)(decodeBeast2For(type)(out.get(`out/0.beast2.segments/${manifest.entries[0]!.hash}.beast2`)!) as never);
                assert.ok(held.includes(printFor(StringType)(words).slice(1, -1)), `${named}: what was said is in ${held}`);
                cases.push({
                    dir: `longer-${tag}-tried`,
                    files: emittingFiles(tries, output),
                    expected: { name: `${named} element longer than one may be, in a $.try: what is around it is kept`, outcome: variant("ok", null), outputs: [...out].map(([path, bytes]) => ({ path, bytes })), absent: ["out/1.beast2"] },
                });
            }
        });

        test("one a merge makes, and one a program returns", () => {
            const halves = East.function([EmitTexts], NullType, ($, emit) => {
                $(emit("k", East.value("x").repeat(HALF)));
                $(emit("k", East.value("y").repeat(HALF)));
            }).toIR();
            failing("longer-dict-merged", "a Dict's element its merge makes longer than one may be fails the unit", emittingFiles(halves, variant("dict", { dir: "out", merge: some("join.beast2") })), pairAt("k", 83886086),
                () => written(halves, TextsType, merging(join)));

            const array = East.function([], ArrayType(StringType), ($) => {
                const texts = $.let([], ArrayType(StringType));
                $(texts.pushLast("a"));
                $(texts.pushLast(East.value("x").repeat(longer(0))));
                return texts;
            }).toIR();
            const dict = East.function([], TextsType, ($) => {
                const texts = $.let(new Map(), TextsType);
                $(texts.insert("k", East.value("x").repeat(longer(2))));
                return texts;
            }).toIR();
            for (const [tag, named, program, type, words] of [["array", "an Array", array, ArrayType(StringType), element], ["dict", "a Dict", dict, TextsType, pairAt("k", 67108865)]] as const) {
                failing(`longer-value-${tag}`, `${named} returned with an element longer than one may be fails the unit`, emittingFiles(program, variant("value", "output.beast2")), words,
                    () => addValue(new Map(), "output.beast2", type, program.compile([])()));
            }
        });

        /** The files of a Dict of texts whose pairs may be of any length, as the
         *  Writer writes it. */
        const ofAnyLength = (path: string, texts: Iterable<[string, string]>): Map<string, Uint8Array> => {
            const files = new Map<string, Uint8Array>();
            const writer = new Beast2ManifestWriter(TextsType, sinkTo(files, path), { anyLength: true });
            for (const pair of new SortedMap<string, string>(texts, compareFor(StringType))) writer.add(pair as never);
            writer.finish();
            return files;
        };
        const LONG = Number(longer(2));

        test("changes of any length, folded and not, of one run and merged from several", () => {
            const programs: [dir: string, name: string, program: Program, folded: boolean, runs: number, comesTo: [string, string][]][] = [
                ["changes", "changes, one longer than an element may be", East.function([EmitTexts], NullType, ($, emit) => {
                    $(emit("a", "1"));
                    $(emit("k", East.value("x").repeat(longer(2))));
                }).toIR(), false, 1, [["a", "1"], ["k", "x".repeat(LONG)]]],
                ["changes-folded", "changes, one folded to longer than an element may be", East.function([EmitTexts], NullType, ($, emit) => {
                    $(emit("k", East.value("x").repeat(HALF)));
                    $(emit("k", East.value("y").repeat(HALF)));
                }).toIR(), true, 1, [["k", "x".repeat(Number(HALF)) + "y".repeat(Number(HALF))]]],
                ["changes-runs", "changes emitted against key order, two longer than an element may be, their runs merged", East.function([EmitTexts], NullType, ($, emit) => {
                    $(emit("k", East.value("x").repeat(longer(2))));
                    $(emit("j", East.value("y").repeat(longer(1))));
                    $(emit("a", "1"));
                }).toIR(), false, 3, [["a", "1"], ["j", "y".repeat(LONG + 1)], ["k", "x".repeat(LONG)]]],
                ["changes-runs-folded", "changes whose runs fold to one longer than an element may be", East.function([EmitTexts], NullType, ($, emit) => {
                    $(emit("k", East.value("x").repeat(longer(2))));
                    $(emit("k", East.value("y").repeat(HALF)));
                    $(emit("a", "1"));
                    $(emit("k", "z"));
                }).toIR(), true, 2, [["a", "1"], ["k", `${"x".repeat(LONG)}${"y".repeat(Number(HALF))}z`]]],
                ["changes-empty", "changes that are none", East.function([EmitTexts], NullType, (_$, _emit) => null).toIR(), false, 0, []],
            ];
            for (const [dir, name, program, folded, runs, comesTo] of programs) {
                const out = new Map<string, Uint8Array>();
                assert.equal(addPart(out, "out", TextsType, emissionsOf(program, [], true), { anyLength: true, ...(folded && merging(join)) }), runs, `${name}: ${runs} runs`);
                assert.deepEqual(out, ofAnyLength("out/0.beast2", comesTo), `${name}: the Writer's directory of them`);
                cases.push({
                    dir,
                    files: emittingFiles(program, variant("changes", { dir: "out", merge: folded ? some("join.beast2") : none })),
                    expected: { name, outcome: variant("ok", null), outputs: [...out].map(([path, bytes]) => ({ path, bytes })), absent: ["out/1.beast2", "out.runs/0-0.beast2"] },
                });
            }
        });

        test("parts of changes merged, and the same parts as a Dict's", () => {
            const mergeUnit = (parts: Map<string, Uint8Array>[], output: UnitOutput): Map<string, Uint8Array> => new Map([
                ...functions,
                ...parts.flatMap((part) => [...part]),
                ["unit.beast2", encodeUnit({
                    work: variant("merge", { parts: parts.map((_, j) => `part-${j}.beast2`), range: none, output }),
                    platforms: [],
                    threads: 1n,
                    fetch: false,
                    result: "result.beast2",
                })],
            ]);
            const long = "x".repeat(LONG);
            const other = "y".repeat(LONG);
            const apart = [ofAnyLength("part-0.beast2", [["a", "1"], ["k", long]]), ofAnyLength("part-1.beast2", [["b", other], ["m", "2"]])];
            const shared = [ofAnyLength("part-0.beast2", [["a", "1"], ["k", long]]), ofAnyLength("part-1.beast2", [["k", other], ["m", "2"]])];
            const merges: [dir: string, name: string, parts: Map<string, Uint8Array>[], folded: boolean, comesTo: [string, string][]][] = [
                ["merge-changes", "parts of changes, two longer than an element may be, merged", apart, false, [["a", "1"], ["b", other], ["k", long], ["m", "2"]]],
                ["merge-changes-folded", "parts of changes that fold to one longer than an element may be", shared, true, [["a", "1"], ["k", long + other], ["m", "2"]]],
            ];
            for (const [dir, name, parts, folded, comesTo] of merges) {
                const out = new Map<string, Uint8Array>();
                addMerged(out, "out/0.beast2", TextsType, parts.map((part, j) => manifestSource(part, `part-${j}.beast2`)), { anyLength: true, ...(folded && merging(join)) });
                assert.deepEqual(out, ofAnyLength("out/0.beast2", comesTo), `${name}: the Writer's directory of them`);
                cases.push({
                    dir,
                    files: mergeUnit(parts, variant("changes", { dir: "out", merge: folded ? some("join.beast2") : none })),
                    expected: { name, outcome: variant("ok", null), outputs: [...out].map(([path, bytes]) => ({ path, bytes })), absent: ["out/1.beast2"] },
                });
            }
            failing("longer-merge-dicts", "Dict parts that hold an element longer than one may be: the merge fails", mergeUnit(apart, variant("dict", { dir: "out", merge: none })), pairAt("b", 67108865),
                () => addMerged(new Map(), "out/0.beast2", TextsType, apart.map((part, j) => manifestSource(part, `part-${j}.beast2`)), {}));
        });
    });

    describe("intake", () => {
        /** The intake unit a case holds: `delivery.beast2` taken in as
         *  `type.beast2` says, into the manifest directory `output.beast2`. */
        const intakeUnit = (segments: { from: bigint; to: bigint } | null, threads = 1n): Uint8Array => encodeUnit({
            work: variant("intake", { input: "delivery.beast2", type: "type.beast2", segments: segments === null ? none : some(segments), output: "output.beast2" }),
            platforms: [],
            threads,
            fetch: false,
            result: "result.beast2",
        });

        /** A case taking `delivery` in as `type`, whose output is the Writer's
         *  directory of `elements` — held here to the TypeScript intake too. */
        const taken = (dir: string, name: string, type: EastType, delivery: Uint8Array, elements: Iterable<unknown>, segments: { from: bigint; to: bigint } | null = null, threads = 1n): void => {
            const out = new Map<string, Uint8Array>();
            addManifest(out, "output.beast2", type, elements);
            const intake = new Map<string, Uint8Array>();
            intakeBeast2For(type)({ size: delivery.length, read: (offset, length) => delivery.subarray(offset, offset + length) }, {
                object: (hash, bytes) => { intake.set(`output.beast2.segments/${hash}.beast2`, bytes.slice()); },
                manifest: (bytes) => { intake.set("output.beast2", bytes.slice()); },
            }, segments === null ? {} : { segments: { from: Number(segments.from), to: Number(segments.to) } });
            assert.deepEqual(intake, out, "the TypeScript intake writes the Writer's directory");
            cases.push({
                dir,
                files: new Map([
                    ["delivery.beast2", delivery],
                    ["type.beast2", encodeBeast2For(EastTypeValueType)(toEastTypeValue(type))],
                    ["unit.beast2", intakeUnit(segments, threads)],
                ]),
                expected: { name, outcome: variant("ok", null), outputs: [...out].map(([path, bytes]) => ({ path, bytes })), absent: [] },
            });
        };

        /** A case whose delivery is refused with exactly `message`, which
         *  writes no manifest. */
        const refused = (dir: string, name: string, type: EastType | null, delivery: Uint8Array, message: string, segments: { from: bigint; to: bigint } | null = null, typeFile?: Uint8Array): void => {
            if (type !== null) {
                let refusal = "";
                try {
                    intakeBeast2For(type)({ size: delivery.length, read: (offset, length) => delivery.subarray(offset, offset + length) }, { object: () => {}, manifest: () => {} },
                        segments === null ? {} : { segments: { from: Number(segments.from), to: Number(segments.to) } });
                } catch (err) {
                    refusal = (err as Error).message;
                }
                assert.equal(refusal, message, "the TypeScript intake refuses it so");
            }
            cases.push({
                dir,
                files: new Map([
                    ["delivery.beast2", delivery],
                    ["type.beast2", typeFile ?? encodeBeast2For(EastTypeValueType)(toEastTypeValue(type!))],
                    ["unit.beast2", intakeUnit(segments)],
                ]),
                expected: { name, outcome: variant("failed", { message, locations: [] }), outputs: [], absent: ["output.beast2"] },
            });
        };

        /** A v5 blob of `type` whose segments hold the given rows as bytes —
         *  the Writer's or not — each its own uncompressed frame, under the
         *  Writer's header, with an index. */
        const blobOf = (type: EastType, segments: readonly (readonly Uint8Array[])[]): Uint8Array => {
            const chunks: Uint8Array[] = [new Beast2ElementWriter(type, { segment: () => {} }).header];
            let at = chunks[0]!.length;
            const index: { offset: number; count: number }[] = [];
            for (const rows of segments) {
                const logical = new Uint8Array(Buffer.concat([varint(rows.length), ...rows]));
                const frame = new Uint8Array(Buffer.concat([varint(0), varint(logical.length), varint(logical.length), logical]));
                index.push({ offset: at, count: rows.length });
                chunks.push(frame);
                at += frame.length;
            }
            return new Uint8Array(Buffer.concat([...chunks, spliceBeast2Tail(index, at)]));
        };


        const RowType = StructType({
            id: IntegerType,
            name: StringType,
            score: FloatType,
            at: DateTimeType,
            flags: ArrayType(BooleanType),
            lines: ArrayType(StructType({ sku: StringType, qty: IntegerType, price: FloatType })),
            note: OptionType(StringType),
            tags: SetType(StringType),
        });
        const TableType = DictType(StringType, RowType);
        const rowOf = (i: number) => ({
            id: BigInt(i),
            name: `customer-${i}`.padEnd(40 + (i % 50), "."),
            score: (i % 17) * 0.125 - 1,
            at: new Date(Date.UTC(2024, 0, 1) + i * 3_600_000),
            flags: Array.from({ length: i % 5 }, (_, j) => (i + j) % 2 === 0),
            lines: Array.from({ length: 1 + (i % 4) }, (_, j) => ({ sku: `sku-${(i * 7 + j) % 1_000}`, qty: BigInt(j + 1), price: 9.5 + j })),
            note: i % 3 === 0 ? none : some(`note ${i}`),
            tags: new SortedSet([`t${i % 3}`, `u${i % 7}`], compareFor(StringType)),
        });
        const table = new SortedMap(Array.from({ length: 12_000 }, (_, i) => [`k${String(i).padStart(7, "0")}`, rowOf(i)] as [string, ReturnType<typeof rowOf>]), compareFor(StringType));

        test("a delivery the Writer wrote, carried row by row, on one thread and on four", () => {
            const delivery = encodeBeast2PagedFor(TableType)(table);
            assert.ok(readBeast2Extents(delivery).offsets.length > 3, "the delivery spans segments");
            taken("intake-writer", "a delivery the Writer wrote, carried row by row", TableType, delivery, table.entries());
            taken("intake-writer-threads-4", "a delivery the Writer wrote, carried row by row, on four threads", TableType, delivery, table.entries(), null, 4n);
        });

        test("a delivery batched by count, cut again by the rule", () => {
            const Wide = ArrayType(StringType);
            const rows = Array.from({ length: 6_000 }, (_, i) => `${i}:`.padEnd(900, String.fromCharCode(97 + (i % 26))));
            const batches = Array.from({ length: 6 }, (_, b) => rows.slice(b * 1_000, (b + 1) * 1_000));
            taken("intake-batched", "a delivery batched by count, cut again by the rule", Wide, encodeBeast2SegmentsFor(Wide)(batches), rows);
        });

        test("a delivery whose rows the Writer would write otherwise, read and written again", () => {
            const Nested = ArrayType(ArrayType(IntegerType));
            const delivery = blobOf(Nested, [
                [[1n, 2n], [3n]].map(encodeBeast2FenceFor(ArrayType(IntegerType))),
                [
                    // [1, 2] in two runs; an alias to the row before; [3] with
                    // its length padded.
                    new Uint8Array([0x00, 0x01, 0x02, 0x01, 0x04, 0x00]),
                    new Uint8Array([0x01, 0x01]),
                    new Uint8Array([0x00, 0x81, 0x00, 0x06, 0x00]),
                ],
            ]);
            taken("intake-rewritten", "a delivery whose rows the Writer would write otherwise, read and written again", Nested, delivery, [[1n, 2n], [3n], [1n, 2n], [1n, 2n], [3n]]);

            const Floats = ArrayType(FloatType);
            taken("intake-negative-nan", "a delivery holding the negative NaN, written as the Writer's", Floats,
                blobOf(Floats, [[new Uint8Array([0, 0, 0, 0, 0, 0, 0xf8, 0xff]), new Uint8Array([0, 0, 0, 0, 0, 0, 0xf0, 0x3f])]]), [NaN, 1]);
        });

        test("pieces of a delivery, by its index", () => {
            const delivery = encodeBeast2PagedFor(TableType)(table);
            const extents = readBeast2Extents(delivery);
            const entries = [...table.entries()];
            const split = Math.floor(extents.offsets.length / 2);
            const rows = extents.counts.slice(0, split).reduce((a, b) => a + b, 0);
            taken("intake-piece-head", "the head piece of a delivery, by its index", TableType, delivery, entries.slice(0, rows), { from: 0n, to: BigInt(split) });
            taken("intake-piece-tail", "the tail piece of a delivery, by its index", TableType, delivery, entries.slice(rows), { from: BigInt(split), to: BigInt(extents.offsets.length) });
        });

        test("a version 4 delivery, and an empty one", () => {
            const Names = SetType(StringType);
            const names = new SortedSet(Array.from({ length: 2_000 }, (_, i) => `n${(i * 7919) % 2_000}`), compareFor(StringType));
            taken("intake-v4", "a version 4 delivery, read whole", Names, encodeBeast2For(Names, { version: 4 })(names), names);
            const Empty = DictType(StringType, IntegerType);
            taken("intake-empty", "an empty delivery", Empty, encodeBeast2PagedFor(Empty)(new SortedMap<string, bigint>(undefined, compareFor(StringType))), []);
        });

        test("refusals", () => {
            const Names = SetType(StringType);
            refused("intake-unordered", "a Set delivery whose elements do not ascend", Names, blobOf(Names, [[encodeBeast2FenceFor(StringType)("b")], [encodeBeast2FenceFor(StringType)("a")]]),
                `intake: the delivery's Set elements must ascend strictly in East order, and "a" follows "b"`);
            const Lines = ArrayType(StringType);
            refused("intake-undecodable", "a delivery with a row that does not decode", Lines, blobOf(Lines, [[encodeBeast2FenceFor(StringType)("ok")], [new Uint8Array([0x01, 0x80])]]),
                "intake: segment 1 of the delivery holds a row that does not decode: a String is not well-formed UTF-8");
            const header = new Beast2ElementWriter(Lines, { segment: () => {} }).header;
            refused("intake-oversized", "a delivery with a segment larger than one is read in", Lines,
                new Uint8Array(Buffer.concat([header, varint(1), varint(SEGMENT_READ_MAX_BYTES + 1), varint(1), new Uint8Array([0])])),
                `intake: segment 0 of the delivery, at offset ${header.length}, holds 75497474 bytes, more than the 75497473 a segment is read in — ` +
                "it was encoded whole, or cut by an older Writer that bounded a segment by its element count alone: write it again with a current Writer. " +
                "Or an element in it holds more than the 67108864 bytes one may");
            // Its segment is short enough to be read, and its String is too long
            // to be written: the Writer's own refusal.
            refused("intake-longer-element", "a delivery with an element longer than one may be", Lines, encodeBeast2SegmentsFor(Lines)([["a", "x".repeat(ELEMENT_MAX_BYTES - 3)]]),
                "beast2: an element holds 67108865 bytes, more than the 67108864 one may");
            const delivery = encodeBeast2PagedFor(TableType)(table);
            const extents = readBeast2Extents(delivery);
            refused("intake-truncated", "a delivery that ends inside a segment", TableType, delivery.subarray(0, extents.offsets[2]! + 10),
                "intake: segment 2 of the delivery is malformed: its frame runs past the end of the delivery");
            refused("intake-range", "a range past the delivery's segments", TableType, delivery,
                `intake: segments [1, ${extents.offsets.length + 1}) are not a range of the delivery's ${extents.offsets.length}`, { from: 1n, to: BigInt(extents.offsets.length + 1) });
            refused("intake-range-no-index", "a range of a delivery with no index", TableType, encodeBeast2For(TableType)(table),
                "intake: the delivery has no index, so it has no segments to take a range of", { from: 0n, to: 1n });
            refused("intake-not-beast2", "a delivery that is not a beast2 blob", TableType, new TextEncoder().encode("id,name\n1,a\n"),
                "intake: the delivery is not a beast2 blob of version 4 or 5");
            refused("intake-not-collection", "a declared type that is no collection", IntegerType as never, encodeBeast2For(IntegerType)(7n),
                "intake: a delivery is an Array, Set or Dict, not Integer");
            refused("intake-type-file", "a type file that holds no type", null, delivery,
                "exec: intake: its type file does not hold a type", null, encodeBeast2For(StringType)("not a type"));
        });
    });

    describe("steps", () => {
        const RowsType = DictType(StringType, IntegerType);
        const stringOrder = compareFor(StringType);
        const rows = new SortedMap(Array.from({ length: 20_000 }, (_, i) => [`k${String(i).padStart(7, "0")}`, BigInt(i)] as [string, bigint]), stringOrder);
        /** Every third row, its value doubled. */
        const writesOf = East.function([RowsType, EmitStringInteger], NullType, ($, rows, emit) => {
            $.for(rows, ($, value, key) => {
                $.if(value.remainder(3n).equals(0n), ($) => {
                    $(emit(key, value.multiply(2n)));
                });
            });
        }).toIR();
        /** What the writes add to the rows they are of, found by key. */
        const addedOf = East.function([RowsType, RowsType], IntegerType, ($, writes, rows) => {
            const added = $.let(0n);
            $.for(writes, ($, value, key) => {
                $.assign(added, added.add(value).subtract(rows.get(key)));
            });
            return added;
        }).toIR();
        const failing = East.function([RowsType], IntegerType, ($, rows) => {
            $.if(rows.size().greaterThan(0n), ($) => {
                $.error(East.str`${rows.size()} rows are too many`);
            });
            return 0n;
        }).toIR();
        const programs: [string, Uint8Array][] = [["writes-of.beast2", encodeEastIR(writesOf)], ["added-of.beast2", encodeEastIR(addedOf)], ["failing.beast2", encodeEastIR(failing)]];

        const [lazily, whole] = DECODES as [UnitDecode, UnitDecode];
        const emitWrites = (decode: UnitDecode = lazily): UnitStep => variant("run", { program: "writes-of.beast2", inputs: ["rows.beast2"], output: variant("dict", { dir: "writes", merge: none }), decode });
        const sumWrites = (decode: UnitDecode = lazily): UnitStep => variant("run", { program: "added-of.beast2", inputs: ["writes/0.beast2", "rows.beast2"], output: variant("value", "added.beast2"), decode });
        const fail: UnitStep = variant("run", { program: "failing.beast2", inputs: ["rows.beast2"], output: variant("value", "failed.beast2"), decode: lazily });

        const writes = new SortedMap([...rows].filter(([, value]) => value % 3n === 0n).map(([key, value]) => [key, 2n * value] as [string, bigint]), compareFor(StringType));
        const wrote = new Map<string, Uint8Array>();
        assert.equal(addPart(wrote, "writes", RowsType, emissionsOf(writesOf, [rows], true), {}), 1);
        const summed = new Map<string, Uint8Array>();
        addValue(summed, "added.beast2", IntegerType, addedOf.compile([])(writes, rows));

        /** The files of a unit of these steps over the rows. */
        const steppedFiles = (steps: UnitStep[], options: { fetch?: boolean; threads?: bigint; files?: [string, Uint8Array][] } = {}): Map<string, Uint8Array> => {
            const files = new Map<string, Uint8Array>([...programs, ...(options.files ?? [])]);
            addManifest(files, "rows.beast2", RowsType, rows.entries());
            files.set("unit.beast2", encodeUnit({ work: variant("steps", steps), platforms: [], threads: options.threads ?? 1n, fetch: options.fetch ?? false, result: "result.beast2" }));
            return files;
        };
        /** A case of these steps, which all end `ok`, and the files they write. */
        const stepped = (dir: string, name: string, steps: UnitStep[], out: Map<string, Uint8Array>[], options: { fetch?: boolean; threads?: bigint; files?: [string, Uint8Array][] } = {}): void => {
            cases.push({
                dir,
                files: steppedFiles(steps, options),
                expected: { name, outcome: variant("ok", null), outputs: out.flatMap((written) => [...written].map(([path, bytes]) => ({ path, bytes }))), absent: [] },
                unchanged: steps.map(() => []),
            });
        };

        test("a step reads what the one before it wrote, and the input they share", () => {
            stepped("steps-two", "a program's Dict read by the next step's program, over one input", [emitWrites(), sumWrites()], [wrote, summed]);
            stepped("steps-two-whole", "two steps over one input decoded whole", [emitWrites(whole), sumWrites(whole)], [wrote, summed]);
            // Read two ways, the input is opened twice.
            stepped("steps-two-ways", "two steps over one input, the first lazily and the second decoded whole", [emitWrites(), sumWrites(whole)], [wrote, summed]);
            stepped("steps-fetch", "two steps of a host that places segments as they are read", [emitWrites(), sumWrites()], [wrote, summed], { fetch: true });
            stepped("steps-one", "a unit whose steps are one is that step", [emitWrites()], [wrote]);
            stepped("steps-threads-4", "two steps on four threads", [emitWrites(), sumWrites()], [wrote, summed], { threads: 4n });
        });

        test("a step reads in key order what the one before it emitted in none, past what one run holds", () => {
            // 7919 is prime to 100,000: the keys come permuted, 40,000 of them
            // twice, and a key's texts join in the order they were emitted.
            const TextsType = DictType(StringType, StringType);
            const EmitText = FunctionType([StringType, StringType], NullType);
            const emitTexts = East.function([EmitText], NullType, ($, emit) => {
                $.for(East.Array.range(0n, 140_000n), ($, i) => {
                    $(emit(East.str`k${i.multiply(7919n).remainder(100_000n)}`, East.str`${i.remainder(9n)}`));
                });
            }).toIR();
            const join = East.function([StringType, StringType, StringType], StringType, (_$, _key, held, more) => held.concat(more)).toIR();
            /** The keys emitted twice. */
            const joinedOf = East.function([TextsType, EmitText], NullType, ($, texts, emit) => {
                $.for(texts, ($, text, key) => {
                    $.if(text.length().greaterThan(1n), ($) => {
                        $(emit(key, text));
                    });
                });
            }).toIR();

            const texts = new Map<string, Uint8Array>();
            assert.equal(addPart(texts, "texts", TextsType, emissionsOf(emitTexts, [], true), { merge: join.compile([]) as (key: unknown, acc: unknown, value: unknown) => unknown }), 2, "the element cap closes a run");
            const joined = new SortedMap<string, string>(undefined, stringOrder);
            for (let i = 0; i < 40_000; i++) joined.set(`k${(i * 7919) % 100_000}`, `${i % 9}${(i + 100_000) % 9}`);
            const twice = new Map<string, Uint8Array>();
            addManifest(twice, "joined/0.beast2", TextsType, joined.entries());
            stepped("steps-two-runs", "a Dict emitted in no key order past what one run holds, its repeated keys joined, read by the next step's program", [
                variant("run", { program: "emit-texts.beast2", inputs: [], output: variant("dict", { dir: "texts", merge: some("join.beast2") }), decode: lazily }),
                variant("run", { program: "joined-of.beast2", inputs: ["texts/0.beast2"], output: variant("dict", { dir: "joined", merge: none }), decode: lazily }),
            ], [texts, twice], { files: [["emit-texts.beast2", encodeEastIR(emitTexts)], ["join.beast2", encodeEastIR(join)], ["joined-of.beast2", encodeEastIR(joinedOf)]] });
        });

        test("steps of other kinds: a delivery taken in, and parts merged, then read", () => {
            const taken = new Map<string, Uint8Array>();
            addManifest(taken, "taken.beast2", RowsType, writes.entries());
            stepped("steps-intake", "a delivery taken in, then read by a program", [
                variant("intake", { input: "delivery.beast2", type: "type.beast2", segments: none, output: "taken.beast2" }),
                variant("run", { program: "added-of.beast2", inputs: ["taken.beast2", "rows.beast2"], output: variant("value", "added.beast2"), decode: lazily }),
            ], [taken, summed], { files: [["delivery.beast2", encodeBeast2PagedFor(RowsType)(writes)], ["type.beast2", encodeBeast2For(EastTypeValueType)(toEastTypeValue(RowsType))]] });

            const halves = [0, 1].map((half) => encodeBeast2PagedFor(RowsType)(new SortedMap([...writes].filter((_, i) => i % 2 === half), compareFor(StringType))));
            stepped("steps-merge", "parts merged, then read by a program", [
                variant("merge", { parts: ["half-0.beast2", "half-1.beast2"], range: none, output: variant("dict", { dir: "writes", merge: none }) }),
                sumWrites(),
            ], [wrote, summed], { files: [["half-0.beast2", halves[0]!], ["half-1.beast2", halves[1]!]] });
        });

        test("a step that fails ends the unit, and none after it is begun", () => {
            const err = errorOf(failing, [rows]);
            assert.ok(err.location.length > 0, "the error names where it was raised");
            const failed = (dir: string, name: string, steps: UnitStep[], begun: number, message: string, locations: typeof err.location, absent: string[]): void => {
                cases.push({ dir, files: steppedFiles(steps), expected: { name, outcome: variant("failed", { message, locations }), outputs: [], absent }, unchanged: Array.from({ length: begun }, () => []) });
            };
            failed("steps-failed-first", "the first of two steps fails", [fail, emitWrites()], 1, err.eastMessage, err.location, ["failed.beast2", "writes/0.beast2"]);
            failed("steps-failed-middle", "the second of three steps fails", [emitWrites(), fail, sumWrites()], 2, err.eastMessage, err.location, ["failed.beast2", "added.beast2"]);
            failed("steps-none", "a unit whose steps are none", [], 0, "exec: a unit does at least one step, and its steps are none", [], []);
        });
    });

    describe("a function from an input, on each runner", () => {
        const Add = FunctionType([IntegerType], IntegerType);
        const Adds = DictType(StringType, Add);
        const Name = FunctionType([StringType], StringType);
        const basename = East.platform("path_basename", [StringType], StringType);
        /** What TypeScript runs a program with here, where no package is at
         *  hand. */
        const names = [basename.implement((path) => path.split("/").at(-1)!)];
        /** What a program with no input returns, as the file that holds it. */
        const returned = <T extends EastType>(type: T, program: { toIR(): Program }): Uint8Array => encodeBeast2For(type)(program.toIR().compile(names)() as never);
        const adding = (n: bigint) => East.function([], Add, (_$) => East.function([IntegerType], IntegerType, (_$, x) => x.add(n)));
        const add = (n: bigint): Uint8Array => returned(Add, adding(n));
        /** The last part of a path, by the platform function. */
        const nameOf = East.function([], Name, (_$) => East.function([StringType], StringType, (_$, path) => basename(path)));
        const name = returned(Name, nameOf);
        const run = (inputs: string[], output: UnitOutput): UnitStep => variant("run", { program: "program.beast2", inputs, output, decode: variant("lazy", null) });
        /** A case that ends `ok`, of a unit over these files. One whose programs
         *  call platform functions has a unit for each runner. */
        const calling = (dir: string, title: string, work: UnitWork, files: [string, Uint8Array][], out: Map<string, Uint8Array>, options: { platforms?: boolean; absent?: string[] } = {}): void => {
            const unit = (platforms: string[]): Uint8Array => encodeUnit({ work, platforms, threads: 1n, fetch: false, result: "result.beast2" });
            const units: [string, Uint8Array][] = options.platforms
                ? Object.entries(RUNNER_PACKAGES).map(([runner, name]) => [`unit.${runner}.beast2`, unit([name])])
                : [["unit.beast2", unit([])]];
            cases.push({
                dir,
                files: new Map([...files, ...units]),
                expected: { name: title, outcome: variant("ok", null), outputs: [...out].map(([path, bytes]) => ({ path, bytes })), absent: options.absent ?? [] },
                unchanged: (work.type === "steps" ? work.value : [work]).map(() => []),
            });
        };

        test("in each kind of value", () => {
            const Row = StructType({ f: Add });
            const Rows = DictType(StringType, Row);
            const At = FunctionType([IntegerType, IntegerType], IntegerType);
            const Higher = FunctionType([Add, IntegerType], IntegerType);
            const files: [string, Uint8Array][] = [
                ["itself.beast2", add(1n)],
                ["array.beast2", returned(ArrayType(Add), East.function([], ArrayType(Add), ($) => { const f = $.const(adding(2n)); return [f()]; }))],
                ["rows.beast2", returned(Rows, East.function([], Rows, ($) => { const f = $.const(adding(3n)); return new Map([["k", { f: f() }]]); }))],
                ["option.beast2", returned(OptionType(Add), East.function([], OptionType(Add), ($) => { const f = $.const(adding(4n)); return some(f()); }))],
                ["at.beast2", returned(At, East.function([], At, (_$) => East.function([IntegerType, IntegerType], IntegerType, (_$, x, i) => x.multiply(5n).add(i))))],
                ["captures.beast2", returned(Add, East.function([], Add, ($) => {
                    const f = $.const(adding(6n));
                    const inner = $.const(f());
                    return East.function([IntegerType], IntegerType, (_$, x) => inner(x).multiply(2n));
                }))],
                ["higher.beast2", returned(Higher, East.function([], Higher, (_$) => East.function([Add, IntegerType], IntegerType, (_$, f, x) => f(x).add(7n))))],
            ];
            const Answers = ArrayType(IntegerType);
            const program = East.function([Add, ArrayType(Add), Rows, OptionType(Add), At, Add, Higher], Answers, ($, itself, array, rows, option, at, captures, higher) => {
                const first = $.const(array.get(0n));
                const row = $.const(rows.get("k"));
                const held = $.const(option.unwrap("some"));
                const xs = $.const([1n, 2n, 3n], Answers);
                const called = $.const([itself(1n), first(1n), row.f(1n), held(1n), captures(1n), higher(itself, 1n)], Answers);
                // Called by the program, and as a builtin's callback.
                return called.concat(xs.map((_$, x) => itself(x))).concat(xs.map(at));
            }).toIR();
            const out = new Map<string, Uint8Array>();
            addValue(out, "output.beast2", Answers, [2n, 3n, 4n, 5n, 14n, 9n, 2n, 3n, 4n, 5n, 11n, 17n]);
            calling("function-input", "a program calls a function from an input, in each kind of value", run(files.map(([path]) => path), variant("value", "output.beast2")), [["program.beast2", encodeEastIR(program)], ...files], out);
        });

        test("in a fold's zero and parts, and in the rows of a merge's parts", () => {
            // The one that answers more is kept, so each fold calls both.
            const greater = East.function([Add, Add], Add, ($, held, next) => {
                $.if(held(0n).greaterThan(next(0n)), ($) => {
                    $.return(held);
                });
                return next;
            });
            const merge = East.function([StringType, Add, Add], Add, ($, _key, held, next) => {
                const more = $.const(greater);
                return more(held, next);
            }).toIR();
            const most = add(9n);
            const folded = new Map<string, Uint8Array>();
            addValue(folded, "folded.beast2", Add, decodeBeast2For(Add)(most));
            const parts: [string, Uint8Array][] = [["part-0.beast2", most], ["part-1.beast2", add(4n)]];
            calling("function-fold", "a fold whose zero and parts are functions, which it calls", variant("merge", { parts: parts.map(([path]) => path), range: none, output: variant("fold", { path: "folded.beast2", zero: "zero.beast2", combine: "combine.beast2" }) }),
                [["combine.beast2", encodeEastIR(greater.toIR())], ["zero.beast2", add(1n)], ...parts], folded);

            const emitOf = (n: bigint, other: string): Program => East.function([FunctionType([StringType, Add], NullType)], NullType, ($, emit) => {
                const f = $.const(adding(n));
                $(emit("k", f()));
                $(emit(other, f()));
            }).toIR();
            const [first, second] = [emitOf(9n, "a"), emitOf(4n, "z")];
            const staged = new Map<string, Uint8Array>();
            for (const [dir, program] of [["a", first], ["b", second]] as const) addPart(staged, dir, Adds, emissionsOf(program, [], true), { sourceMap: program.source_map });
            const merged = new Map<string, Uint8Array>();
            addMerged(merged, "out/0.beast2", Adds, ["a", "b"].map((dir) => manifestSource(staged, `${dir}/0.beast2`)), { merge: merge.compile([]) as (key: unknown, acc: unknown, value: unknown) => unknown, sourceMap: first.source_map });
            calling("function-merge", "a merge of parts whose rows hold functions, which it calls", variant("merge", { parts: ["a/0.beast2", "b/0.beast2"], range: none, output: variant("dict", { dir: "out", merge: some("merge.beast2") }) }),
                [["merge.beast2", encodeEastIR(merge)], ...staged], merged);
        });

        test("in rows emitted into a Dict, folded as the program ends, and as it runs", () => {
            // A run closes once it is full, inside `emit`, and a key emitted
            // twice within it is folded there: past the element cap the merge
            // calls the rows' functions while the program runs.
            const Row = StructType({ f: Add, n: IntegerType });
            const Rows = DictType(IntegerType, Row);
            const merge = East.function([IntegerType, Row, Row], Row, (_$, _key, held, next) => ({ f: held.f, n: held.f(held.n).add(next.f(next.n)) })).toIR();
            for (const [dir, title, rows] of [
                ["function-emitted", "a program emits a function from an input, a key twice: the merge calls it", 10n],
                ["function-emitted-full-run", "a program emits a function from an input past a full run, a key twice: the merge calls it", BigInt(RUN_MAX_COUNT) + 10n],
            ] as const) {
                const program = East.function([Add, FunctionType([IntegerType, Row], NullType)], NullType, ($, f, emit) => {
                    $(emit(-1n, { f, n: 1n }));
                    $(emit(-1n, { f, n: 2n }));
                    $.for(East.Array.range(0n, rows), ($, i) => {
                        $(emit(i, { f, n: i }));
                    });
                }).toIR();
                const out = new Map<string, Uint8Array>();
                addPart(out, "out", Rows, emissionsOf(program, [decodeBeast2For(Add)(add(40n))], true), { merge: merge.compile([]) as (key: unknown, acc: unknown, value: unknown) => unknown, sourceMap: program.source_map });
                const [entry] = decodeCollectionManifest(out.get("out/0.beast2")!).entries;
                assert.equal(decodeBeast2For(Rows)(out.get(`out/0.beast2.segments/${entry!.hash}.beast2`)!).get(-1n)!.n, 83n, "(1 + 40) + (2 + 40)");
                calling(dir, title, run(["f.beast2"], variant("dict", { dir: "out", merge: some("merge.beast2") })),
                    [["program.beast2", encodeEastIR(program)], ["merge.beast2", encodeEastIR(merge)], ["f.beast2", add(40n)]], out, { absent: ["out/1.beast2", "out.runs/0-0.beast2"] });
            }
        });

        test("in a patch's change, before a run and after one", () => {
            const Base = DictType(StringType, IntegerType);
            const Held = OptionType(IntegerType);
            const fold = East.function([StringType, Held, Add], Held, (_$, _key, held, f) => some(f(held.unwrap("some")))).toIR();
            const program = East.function([Add], IntegerType, (_$, f) => f(1n)).toIR();
            const staged = new Map<string, Uint8Array>();
            addManifest(staged, "base.beast2", Base, new SortedMap([["k", 1n]], compareFor(StringType)).entries());
            const change = returned(Adds, East.function([], Adds, ($) => { const f = $.const(adding(41n)); return new Map([["k", f()]]); }));
            const patch = (output: string): UnitStep => variant("patch", { jobs: [{ base: "base.beast2", ops: variant("file", "change.beast2"), fold: some("fold.beast2"), output }] });
            const out = new Map<string, Uint8Array>();
            for (const path of ["before.beast2", "after.beast2"]) {
                const written = new Map<string, Uint8Array>();
                addManifest(written, path, Base, new SortedMap([["k", 42n]], compareFor(StringType)).entries());
                const manifest = decodeCollectionManifest(written.get(path)!);
                for (const file of [path, ...manifest.entries.map((entry) => `${path}.segments/${entry.hash}.beast2`)]) out.set(file, written.get(file)!);
            }
            addValue(out, "output.beast2", IntegerType, 6n);
            calling("function-patch", "a patch whose change holds a function, which its fold calls, before a run and after it", variant("steps", [patch("before.beast2"), run(["f.beast2"], variant("value", "output.beast2")), patch("after.beast2")]),
                [["fold.beast2", encodeEastIR(fold)], ["program.beast2", encodeEastIR(program)], ["f.beast2", add(5n)], ["change.beast2", change], ...staged], out);
        });

        // Programs that call platform functions, whose words for one that is
        // not there differ from runner to runner: each says "refused" for it.
        const Said = StructType({ computed: ArrayType(IntegerType), said: ArrayType(StringType) });
        /** What a function says of a path. */
        const said = East.function([Name], StringType, ($, f) => {
            const said = $.let("refused");
            $.try(($) => {
                $.assign(said, f("in/it"));
            }).catch((_$) => { /* it stays "refused" */ });
            return said;
        });
        /** A function that the program reads itself, in its body. */
        const reads = <R extends EastType>($: BlockBuilder<R>) => {
            const bytes = $.const(name, BlobType);
            return $.const(bytes.decodeBeast(Name, "v2"));
        };

        test("beside the platform functions that its program calls", () => {
            const Asks = FunctionType([Name, StringType], StringType);
            const asks = returned(Asks, East.function([], Asks, (_$) => East.function([Name, StringType], StringType, (_$, f, path) => f(path))));
            const program = East.function([Add, Name, ArrayType(Name)], Said, ($, add, f, array) => {
                const saidBy = $.const(said);
                const mine = $.const(nameOf);
                const itsOwn = $.const(mine());
                const words = $.const([basename("in/program"), saidBy(itsOwn), saidBy(f), saidBy(array.get(0n))], ArrayType(StringType));
                $(words.append(array.map((_$, f) => saidBy(f))));
                const read = reads($);
                $(words.pushLast(saidBy(read)));
                // One that it reads can call a function that the program lends it.
                const bytes = $.const(asks, BlobType);
                const ask = $.const(bytes.decodeBeast(Asks, "v2"));
                $(words.pushLast(ask(itsOwn, "in/lent")));
                return { computed: [add(1n)], said: words };
            }).toIR();
            const files: [string, Uint8Array][] = [
                ["add.beast2", add(1n)],
                ["name.beast2", name],
                ["array.beast2", returned(ArrayType(Name), East.function([], ArrayType(Name), ($) => { const f = $.const(nameOf); return [f()]; }))],
            ];
            const out = new Map<string, Uint8Array>();
            addValue(out, "output.beast2", Said, { computed: [2n], said: ["program", "it", "refused", "refused", "refused", "refused", "lent"] });
            calling("function-platform", "a program calls platform functions, functions from its inputs, and functions that it reads itself, one of which it lends its own", run(files.map(([path]) => path), variant("value", "output.beast2")),
                [["program.beast2", encodeEastIR(program)], ...files], out, { platforms: true });
        });

        test("in rows emitted past a full run, beside the platform functions that the program and the merge call", () => {
            const Row = StructType({ f: OptionType(Name), said: StringType });
            const Rows = DictType(IntegerType, Row);
            const merge = East.function([IntegerType, Row, Row], Row, ($, _key, held, next) => {
                const saidBy = $.const(said);
                return { f: none, said: East.str`${basename("in/merge")}, ${saidBy(held.f.unwrap("some"))}, ${saidBy(next.f.unwrap("some"))}` };
            }).toIR();
            const program = East.function([Name, FunctionType([IntegerType, Row], NullType)], NullType, ($, f, emit) => {
                $(emit(-1n, { f: some(f), said: "" }));
                $(emit(-1n, { f: some(f), said: "" }));
                $.for(East.Array.range(0n, BigInt(RUN_MAX_COUNT) + 10n), ($, i) => {
                    $(emit(i, { f: none, said: "" }));
                });
                const saidBy = $.const(said);
                const read = reads($);
                $(emit(-2n, { f: none, said: East.str`${saidBy(read)}, ${basename("in/program")}` }));
            }).toIR();
            const out = new Map<string, Uint8Array>();
            addPart(out, "out", Rows, emissionsOf(program, [decodeBeast2For(Name)(name)], true, names), { merge: merge.compile(names) as (key: unknown, acc: unknown, value: unknown) => unknown, sourceMap: program.source_map });
            const [entry] = decodeCollectionManifest(out.get("out/0.beast2")!).entries;
            const rows = decodeBeast2For(Rows)(out.get(`out/0.beast2.segments/${entry!.hash}.beast2`)!);
            assert.deepEqual([rows.get(-2n)!.said, rows.get(-1n)!.said], ["refused, program", "merge, refused, refused"]);
            calling("function-platform-emitted", "a program emits a function from an input past a full run, a key twice, and then calls one that it reads itself", run(["name.beast2"], variant("dict", { dir: "out", merge: some("merge.beast2") })),
                [["program.beast2", encodeEastIR(program)], ["merge.beast2", encodeEastIR(merge)], ["name.beast2", name]], out, { platforms: true, absent: ["out/1.beast2", "out.runs/0-0.beast2"] });
        });

        test("in a file that the program opens", () => {
            const Row = StructType({ add: Add, name: Name });
            const Rows = DictType(StringType, Row);
            const environment = East.platform("env_get", [StringType], OptionType(StringType));
            const openBeast = East.genericPlatform("fs_open_beast", ["T"], [StringType], "T");
            const program = East.function([], Said, ($) => {
                const saidBy = $.const(said);
                const at = $.const(environment(RUNNER_CASE_ENV));
                const rows = $.const(openBeast([Rows], East.str`${at.unwrap("some")}/opened.beast2`));
                const row = $.const(rows.get("k"));
                const words = $.const([saidBy(row.name)], ArrayType(StringType));
                const read = reads($);
                $(words.pushLast(saidBy(read)));
                $(words.pushLast(basename("in/program")));
                return { computed: [row.add(1n)], said: words };
            }).toIR();
            const opened = returned(Rows, East.function([], Rows, ($) => {
                const add = $.const(adding(41n));
                const name = $.const(nameOf);
                return new Map([["k", { add: add(), name: name() }]]);
            }));
            const out = new Map<string, Uint8Array>();
            addValue(out, "output.beast2", Said, { computed: [42n], said: ["refused", "refused", "program"] });
            calling("function-file-opened", "a program calls the functions in a file that it opens, and then one that it reads itself", run([], variant("value", "output.beast2")),
                [["program.beast2", encodeEastIR(program)], ["opened.beast2", opened]], out, { platforms: true });
        });

        test("beside a program that reads JSON and CSV", () => {
            const Row = StructType({ n: IntegerType });
            const jsonValue = East.genericPlatform("json_value_text", ["T"], [StringType, StringType], "T");
            const csvOpen = East.genericPlatform("csv_open_text", ["T"], [StringType, CsvParseConfigType], StringType);
            const csvNext = East.genericPlatform("csv_next", ["T"], [StringType], "T");
            const csvClose = East.platform("csv_close", [StringType], NullType);
            const program = East.function([Name], Said, ($, f) => {
                const saidBy = $.const(said);
                const words = $.const([saidBy(f)], ArrayType(StringType));
                const json = $.const(jsonValue([Row], `{"n":"7"}`, ""));
                const afterJson = reads($);
                $(words.pushLast(saidBy(afterJson)));
                $(words.pushLast(basename("in/json")));
                const config = $.const({
                    delimiter: none, quoteChar: none, escapeChar: none, newline: none, hasHeader: none, nullStrings: none,
                    skipEmptyLines: none, skipShortRows: none, trimFields: none, columnMapping: none, strict: none, defaults: none,
                }, CsvParseConfigType);
                const rows = $.const(csvOpen([Row], "n\r\n8\r\n", config));
                const csv = $.const(csvNext([Row], rows));
                $(csvClose(rows));
                const afterCsv = reads($);
                $(words.pushLast(saidBy(afterCsv)));
                $(words.pushLast(basename("in/csv")));
                return { computed: [json.n, csv.n], said: words };
            }).toIR();
            const out = new Map<string, Uint8Array>();
            addValue(out, "output.beast2", Said, { computed: [7n, 8n], said: ["refused", "refused", "json", "refused", "csv"] });
            calling("function-readers", "a program reads JSON and CSV, and after each calls a function that it reads itself", run(["name.beast2"], variant("value", "output.beast2")),
                [["program.beast2", encodeEastIR(program)], ["name.beast2", name]], out, { platforms: true });
        });
    });

    describe("patch", () => {
        // A patch unit's cases. One that ends `ok` stages its base as e3 stages
        // one: the manifest, and of the segments only those the job must read
        // — worked out here apart from any patch, from the fences, the ops'
        // keys and the result's manifest — with `fetch` off, so a runner that
        // reads another fails for want of the file. Its outputs are the
        // Writer's manifest of the value `applyFor` gives and the segments of
        // it the base does not hold; every segment it carries is `absent`, and
        // so is each `.want` of a unit whose host places segments.

        const keyOf = (type: EastType): EastType => (type as { key: EastType }).key;
        const elementsOf = (type: EastType, value: unknown): Iterable<unknown> =>
            type.type === "Dict" ? (value as SortedMap<unknown, unknown>).entries() : value as Iterable<unknown>;
        /** The type a patch's ops of a Set or a Dict are staged as. */
        const opsTypeOf = (type: EastType): EastType => type.type === "Dict"
            ? DictType(type.key as EastType, dictPatchOpsType(type.value as EastType))
            : DictType(keyOf(type), setPatchOpsType(keyOf(type)));
        const apply = (type: EastType, before: unknown, ops: unknown): unknown =>
            (applyFor(type) as (base: unknown, patch: unknown) => unknown)(before, variant("patch", ops));

        /** A job as a unit names it: its ops in a file of its own, or an arm of
         *  a delta. */
        type UnitJob = { base: string; ops: string | UnitPatchOps; fold: string | null; output: string };
        /** The step that runs these jobs. */
        const patchStep = (jobs: UnitJob[]): UnitStep => variant("patch", {
            jobs: jobs.map((job) => ({ base: job.base, ops: typeof job.ops === "string" ? variant("file", job.ops) : job.ops, fold: job.fold === null ? none : some(job.fold), output: job.output })),
        });
        const patchUnit = (jobs: UnitJob[], options: { threads?: bigint; fetch?: boolean; platforms?: string[] } = {}): Uint8Array =>
            encodeUnit({
                work: patchStep(jobs),
                platforms: options.platforms ?? [],
                threads: options.threads ?? 1n,
                fetch: options.fetch ?? false,
                result: "result.beast2",
            });
        /** The one job most cases run. */
        const ONE = { base: "base.beast2", ops: "ops.beast2", fold: null, output: "out.beast2" };

        /** Adds a patch's base to `files` as e3 stages one: its manifest at
         *  `path` and, of its segments, those at the positions given — all of
         *  them, given none — with no header object, which a patch reads
         *  nothing of. */
        const addBase = (files: Map<string, Uint8Array>, path: string, type: EastType, value: unknown, only?: readonly number[]): CollectionManifest => {
            const all = new Map<string, Uint8Array>();
            addManifest(all, path, type, elementsOf(type, value));
            const manifest = decodeCollectionManifest(all.get(path)!);
            files.set(path, all.get(path)!);
            manifest.entries.forEach((entry, at) => {
                if (only !== undefined && !only.includes(at)) return;
                const file = `${path}.segments/${entry.hash}.beast2`;
                files.set(file, all.get(file)!);
            });
            return manifest;
        };

        /**
         * The positions of the segments of `base` a patch must read to come to
         * `result`, worked out apart from any patch.
         *
         * An op lands in the segment whose fence is the greatest at or below
         * its key. Of the others: a segment that is not a segment of the result
         * is read, since its elements are cut again; and one that is, is read
         * for its logical size — which no manifest entry gives — when the key
         * after it in the result is not the one that followed it in the base.
         */
        const patchReads = (type: EastType, base: CollectionManifest, result: CollectionManifest, keys: Iterable<unknown>): number[] => {
            const compare = compareFor(keyOf(type)) as (a: unknown, b: unknown) => number;
            const decodeFence = decodeBeast2FenceFor(keyOf(type));
            const fences = base.entries.map((entry) => decodeFence(entry.fence) as unknown);
            const reads = new Set<number>();
            for (const key of keys) {
                if (fences.length === 0) break;
                let lo = 0;
                let hi = fences.length - 1;
                while (lo < hi) {
                    const mid = (lo + hi + 1) >> 1;
                    if (compare(fences[mid], key) <= 0) lo = mid;
                    else hi = mid - 1;
                }
                reads.add(lo);
            }
            const landed = new Set(reads);
            const resultAt = new Map(result.entries.map((entry, at) => [entry.hash, at]));
            base.entries.forEach((entry, i) => {
                if (landed.has(i)) return;
                const at = resultAt.get(entry.hash);
                if (at === undefined) {
                    reads.add(i);
                    return;
                }
                const after = result.entries[at + 1];
                const followed = base.entries[i + 1];
                if (after !== undefined && (followed === undefined || Buffer.compare(after.fence, followed.fence) !== 0)) reads.add(i);
            });
            return [...reads].sort((a, b) => a - b);
        };

        /** A job of a case: a collection, and what is applied to it — East's
         *  own patch operations, or the changes a fold takes. */
        type Job = {
            type: EastType;
            before: unknown;
            ops: SortedMap<any, any>;
            /** The fold, and the type its changes are staged as. */
            fold?: { program: Program; changes: EastType };
            /** How the ops are staged: one blob (the default), a blob of
             *  several segments, or a manifest directory. */
            staged?: "paged" | "manifest";
            /** The changes of the case's delta the ops are, where they are not
             *  in a file of their own; and that delta, where it is another than
             *  most cases' one. */
            from?: { arm: string; source?: string; sum?: boolean; delta?: string };
        };
        /** The delta a case's jobs read: where a step that emits one leaves it. */
        const DELTA = "delta/0.beast2";
        /** A job's ops, as a unit names an arm of a delta. */
        const armOf = (from: NonNullable<Job["from"]>): UnitPatchOps =>
            variant("delta", { delta: from.delta ?? DELTA, arm: from.arm, source: from.source === undefined ? none : some(from.source), sum: from.sum ?? false });

        /** A job's ops as a unit reads them: decoded from bytes of their own, so no
         *  object in them is one the base holds. Ops built in memory beside a base —
         *  a diff of a value and a copy of it — can hold the base's own arrays, and
         *  applying those aliases what a stored collection and stored ops never can. */
        const opsAsRead = (job: Job): SortedMap<any, any> => {
            const type = job.fold?.changes ?? opsTypeOf(job.type);
            return decodeBeast2For(type)(encodeBeast2For(type)(job.ops as never)) as SortedMap<any, any>;
        };

        /** The value a job comes to: `applyFor`'s, or its fold's over each
         *  change in key order, as TypeScript runs it — over the ops as a unit
         *  reads them, decoded from their own bytes. */
        const resultOf = (job: Job): unknown => {
            const ops = opsAsRead(job);
            if (job.fold === undefined) return apply(job.type, job.before, ops);
            const fold = job.fold.program.compile([]) as (key: unknown, held: unknown, change: unknown) => { type: string; value: unknown };
            const after = new SortedMap<unknown, unknown>((job.before as SortedMap<unknown, unknown>).entries(), compareFor(keyOf(job.type)));
            for (const [key, change] of ops) {
                const result = fold(key, after.has(key) ? some(after.get(key)) : none, change);
                if (result.type === "some") after.set(key, result.value);
                else after.delete(key);
            }
            return after;
        };

        /** Stages a job's ops, and its fold if it has one. */
        const addOps = (files: Map<string, Uint8Array>, job: Job, ops: string, fold: string): void => {
            const type = job.fold?.changes ?? opsTypeOf(job.type);
            if (job.from === undefined) {
                if (job.staged === "manifest") addManifest(files, ops, type, job.ops.entries());
                else files.set(ops, (job.staged === "paged" ? encodeBeast2PagedFor(type) : encodeBeast2For(type))(job.ops as never));
            }
            if (job.fold !== undefined) files.set(fold, encodeEastIR(job.fold.program));
        };

        /** What a unit's jobs come to, and the files they need. */
        type Staged = {
            files: Map<string, Uint8Array>;
            outputs: { path: string; bytes: Uint8Array }[];
            absent: string[];
            reads: string[];
            jobs: UnitJob[];
            /** The jobs whose delta holds no change of theirs. */
            unchanged: bigint[];
        };
        /** Stages jobs, and works out what they come to. Of a job that has
         *  nothing to apply nothing is staged, its base included. */
        const stage = (jobs: Job[], fetch = false): Staged => {
            const files = new Map<string, Uint8Array>();
            const outputs: { path: string; bytes: Uint8Array }[] = [];
            const absent: string[] = [];
            const reads: string[] = [];
            const unchanged: bigint[] = [];
            const unitJobs = jobs.map((job, j): UnitJob => {
                const tag = jobs.length === 1 ? "" : `-${j}`;
                const [base, ops, fold, out] = [`base${tag}.beast2`, `ops${tag}.beast2`, `fold${tag}.beast2`, `out${tag}.beast2`];
                const named: UnitJob = { base, ops: job.from === undefined ? ops : armOf(job.from), fold: job.fold === undefined ? null : fold, output: out };
                if (job.from !== undefined && job.ops.size === 0) {
                    unchanged.push(BigInt(j));
                    absent.push(out);
                    return named;
                }
                const stored = new Map<string, Uint8Array>();
                const baseManifest = addBase(stored, base, job.type, job.before);
                const expected = new Map<string, Uint8Array>();
                addManifest(expected, out, job.type, elementsOf(job.type, resultOf(job)));
                const outManifest = decodeCollectionManifest(expected.get(out)!);

                files.set(base, stored.get(base)!);
                for (const at of patchReads(job.type, baseManifest, outManifest, job.ops.keys())) {
                    const file = `${base}.segments/${baseManifest.entries[at]!.hash}.beast2`;
                    files.set(file, stored.get(file)!);
                    reads.push(file);
                }
                addOps(files, job, ops, fold);

                const held = new Set(baseManifest.entries.map((entry) => entry.hash));
                outputs.push({ path: out, bytes: expected.get(out)! });
                for (const entry of outManifest.entries) {
                    const file = `${out}.segments/${entry.hash}.beast2`;
                    if (held.has(entry.hash)) absent.push(file);
                    else outputs.push({ path: file, bytes: expected.get(file)! });
                }
                // No header object: the result's is the base's.
                absent.push(`${out}.segments/${outManifest.header}.beast2`);
                if (fetch) {
                    for (const entry of baseManifest.entries) absent.push(`${base}.segments/${entry.hash}.beast2.want`);
                }
                return named;
            });
            return { files, outputs, absent, reads, jobs: unitJobs, unchanged };
        };

        /** A case whose every job writes its output, or has nothing to apply:
         *  its ops staged beside it, or in the delta given. */
        const patched = (dir: string, name: string, jobs: Job[], options: { threads?: bigint; fetch?: boolean; delta?: Map<string, Uint8Array> } = {}): void => {
            const staged = stage(jobs, options.fetch);
            for (const [path, bytes] of options.delta ?? []) staged.files.set(path, bytes);
            staged.files.set("unit.beast2", patchUnit(staged.jobs, options));
            cases.push({
                dir,
                files: staged.files,
                expected: { name, outcome: variant("ok", null), outputs: staged.outputs, absent: staged.absent },
                unchanged: [staged.unchanged],
                reads: staged.reads,
            });
        };

        /** A case that leaves no manifest: its files as given, a unit of the
         *  one job unless they hold one, and the outcome. */
        const unwritten = (dir: string, name: string, files: Map<string, Uint8Array>, outcome: ValueTypeOf<typeof UnitOutcomeType>, outputs: string[] = [ONE.output]): void => {
            if (!files.has("unit.beast2")) files.set("unit.beast2", patchUnit([ONE]));
            cases.push({ dir, files, expected: { name, outcome, outputs: [], absent: outputs } });
        };
        /** A case whose job 0 cannot do its work, in exactly these words. */
        const refusedPatch = (dir: string, name: string, files: Map<string, Uint8Array>, message: string, outputs?: string[]): void =>
            unwritten(dir, name, files, variant("failed", { message: `patch: job 0: ${message}`, locations: [] }), outputs);

        /** What a job says of ops it cannot read. */
        const unreadable = "the ops cannot be read as a Dict in key order";
        /** A type as a job's refusal prints it. */
        const printType = (type: EastType): string => printFor(EastTypeValueType)(canonicalTypeValue(toEastTypeValue(type)));
        /** What a job says of ops of type `held` for a base of `type`, a patch
         *  of which holds ops of another. */
        const opsOfAnother = (held: EastType, type: EastType): string =>
            `the ops hold ${printType(held)}, and a patch of the base holds ${printType(opsTypeOf(type))}`;
        /** What a job says of ops of type `held` where its fold takes `takes`. */
        const changesOfAnother = (held: EastType, takes: EastType): string =>
            `the ops hold ${printType(held)}, and its fold takes ${printType(takes)}`;
        /** What a job says of a fold named for a Set. */
        const foldOnSet = "a fold gives the value a Dict holds under a key, and the base is a Set";
        /** Ops for a base of `type` in one blob of a segment for each list of
         *  pairs, in the order given: the Writer's blobs of each spliced,
         *  wherever their keys fall. */
        const splicedOps = (type: EastType, ...segments: [unknown, unknown][][]): Uint8Array =>
            spliceBeast2(segments.map((pairs) => encodeBeast2PagedFor(opsTypeOf(type))(new SortedMap(pairs, compareFor(keyOf(type))) as never)));

        /** The conflict `applyFor` raises for a value and ops, or null where
         *  they apply. */
        const conflictIn = (type: EastType, before: unknown, ops: unknown): string | null => {
            try {
                apply(type, before, ops);
            } catch (err) {
                if (err instanceof ConflictError) return err.message;
                throw err;
            }
            return null;
        };
        /** The conflict `applyFor` raises for a value and ops. */
        const conflictOf = (type: EastType, before: unknown, ops: unknown): string => {
            const message = conflictIn(type, before, ops);
            if (message === null) throw new Error("the ops apply");
            return message;
        };
        /** A base whole, and ops for it: every segment is staged, since what a
         *  job reads before it is refused is not held to a number. */
        const whole = (type: EastType, before: unknown, ops: SortedMap<any, any>): Map<string, Uint8Array> => {
            const files = new Map<string, Uint8Array>();
            addBase(files, ONE.base, type, before);
            files.set(ONE.ops, encodeBeast2For(opsTypeOf(type))(ops as never));
            return files;
        };
        /** A case whose ops the collection refuses: the conflict `applyFor`
         *  raises for the whole value, in its words. */
        const conflicting = (dir: string, name: string, type: EastType, before: unknown, ops: SortedMap<any, any>): void =>
            unwritten(dir, name, whole(type, before, ops), variant("conflict", { job: 0n, message: conflictOf(type, before, ops), locations: [] }));

        /** The ops that take one Set or Dict to another: a `delete` of what
         *  only the first holds, an `insert` of what only the second does, an
         *  `update` by the value's own patch where they differ. */
        const opsBetween = (type: EastType, before: unknown, after: unknown): SortedMap<any, any> => {
            const ops = new SortedMap<any, any>(undefined, compareFor(keyOf(type)));
            if (type.type === "Dict") {
                const [a, b] = [before, after] as [SortedMap<unknown, unknown>, SortedMap<unknown, unknown>];
                const equal = equalFor(type.value as EastType) as (x: unknown, y: unknown) => boolean;
                const diff = diffFor(type.value as EastType) as (x: unknown, y: unknown) => unknown;
                for (const [k, held] of a) {
                    if (!b.has(k)) ops.set(k, variant("delete", held));
                    else if (!equal(held, b.get(k))) ops.set(k, variant("update", diff(held, b.get(k))));
                }
                for (const [k, value] of b) if (!a.has(k)) ops.set(k, variant("insert", value));
            } else {
                const [a, b] = [before, after] as [SortedSet<unknown>, SortedSet<unknown>];
                for (const k of a) if (!b.has(k)) ops.set(k, variant("delete", null));
                for (const k of b) if (!a.has(k)) ops.set(k, variant("insert", null));
            }
            return ops;
        };

        // A table of narrow rows at every second key, so a key between two is
        // one it does not hold.
        const RowType = StructType({ id: IntegerType, name: StringType });
        type Row = ValueTypeOf<typeof RowType>;
        const TableType = DictType(StringType, RowType);
        const NamesType = SetType(StringType);
        const TotalsType = DictType(StringType, IntegerType);
        const stringOrder = compareFor(StringType) as (a: string, b: string) => number;
        const key = (i: number): string => `k${String(i).padStart(7, "0")}`;
        const row = (i: number): Row => ({ id: BigInt(i), name: `row-${i}` });
        const tableOf = (n: number): SortedMap<string, Row> => new SortedMap(Array.from({ length: n }, (_, i) => [key(2 * i), row(i)] as [string, Row]), stringOrder);
        /** A table and how the Writer cut it: the row each segment starts at,
         *  then its row count. */
        const layoutOf = (n: number): { n: number; before: SortedMap<string, Row>; starts: number[]; segments: number } => {
            const before = tableOf(n);
            const starts = [0];
            for (const entry of addBase(new Map(), ONE.base, TableType, before).entries) starts.push(starts[starts.length - 1]! + Number(entry.count));
            return { n, before, starts, segments: starts.length - 1 };
        };
        type Layout = ReturnType<typeof layoutOf>;
        const table = layoutOf(20_000);
        const middle = table.segments >> 1;
        const firstOf = (l: Layout, s: number): number => l.starts[s]!;
        const lastOf = (l: Layout, s: number): number => l.starts[s + 1]! - 1;
        const insideOf = (l: Layout, s: number): number => (l.starts[s]! + l.starts[s + 1]!) >> 1;

        const KINDS = ["insert", "delete", "update"] as const;
        type Kind = typeof KINDS[number];
        /** An edit of a table: an `insert` just after row `i` (at the odd key
         *  that follows it), or a `delete` or an `update` of row `i`. */
        type Edit = readonly [row: number, kind: Kind];
        const rowDiff = diffFor(RowType) as (a: Row, b: Row) => unknown;
        const tableOps = (l: Layout, edits: Iterable<Edit>, extra: Iterable<readonly [string, unknown]> = []): SortedMap<string, unknown> => {
            const ops = new SortedMap<string, unknown>(undefined, stringOrder);
            for (const [i, kind] of edits) {
                if (kind === "insert") {
                    ops.set(key(2 * i + 1), variant("insert", { id: BigInt(-i - 1), name: `new-${i}` }));
                    continue;
                }
                const held = l.before.get(key(2 * i))!;
                ops.set(key(2 * i), kind === "delete" ? variant("delete", held) : variant("update", rowDiff(held, { id: held.id, name: `${held.name}!` })));
            }
            for (const [k, op] of extra) ops.set(k, op);
            return ops;
        };
        const newRow = (name: string): unknown => variant("insert", { id: -1n, name });
        const onTable = (ops: SortedMap<string, unknown>, l: Layout = table): Job => ({ type: TableType, before: l.before, ops });

        test("the table is cut into enough segments to tell them apart", () => {
            assert.ok(table.segments >= 10, `${table.segments} segments`);
        });

        test("every operation, wherever it falls", () => {
            patched("patch-ends", "inserts before the first key, after the last, and both", [
                onTable(tableOps(table, [], [["a", newRow("first")]])),
                onTable(tableOps(table, [], [["z", newRow("last")]])),
                onTable(tableOps(table, [], [["a", newRow("first")], ["z", newRow("last")]])),
            ]);
            for (const [tag, where, s] of [["first", "the first segment", 0], ["middle", "a middle segment", middle], ["last", "the last segment", table.segments - 1]] as const) {
                const jobs: Job[] = [];
                for (const kind of KINDS) {
                    for (const at of [firstOf(table, s), insideOf(table, s), lastOf(table, s)]) jobs.push(onTable(tableOps(table, [[at, kind]])));
                }
                jobs.push(onTable(tableOps(table, [
                    [firstOf(table, s), "update"], [firstOf(table, s), "insert"],
                    [insideOf(table, s) - 1, "delete"], [insideOf(table, s), "update"], [insideOf(table, s), "insert"],
                    [lastOf(table, s), "delete"], [lastOf(table, s) - 1, "insert"],
                ])));
                patched(`patch-${tag}-segment`, `an insert, a delete and an update at the first key of ${where}, inside it and at its last key, each alone and then together`, jobs);
            }
            const every = Array.from({ length: table.segments }, (_, s) => s);
            patched("patch-every-segment", "an insert, a delete and an update in every segment",
                KINDS.map((kind) => onTable(tableOps(table, every.map((s) => [insideOf(table, s), kind] as const)))));
            patched("patch-every-other-segment", "an insert, a delete and an update in every other segment, the segments between carried",
                KINDS.map((kind) => onTable(tableOps(table, every.filter((s) => s % 2 === 0).map((s) => [insideOf(table, s), kind] as const)))));
            patched("patch-no-ops", "no operation: every segment carried and none read", [onTable(tableOps(table, []))]);
            for (const kind of KINDS) {
                patched(`patch-one-${kind}`, `one ${kind}: one segment read`, [onTable(tableOps(table, [[insideOf(table, middle), kind]]))]);
            }

            // More operations in one segment than it holds: 5,000 keys between
            // two neighbouring rows, and a delete or an update of most rows.
            const extra: [string, unknown][] = [];
            for (let j = 0; j < 5_000; j++) extra.push([`${key(2 * insideOf(table, middle) + 1)}-${String(j).padStart(5, "0")}`, newRow(`many-${j}`)]);
            const edits: Edit[] = [];
            for (let i = firstOf(table, middle); i <= lastOf(table, middle); i++) {
                if (i % 3 === 0) edits.push([i, "delete"]);
                else if (i % 3 === 1) edits.push([i, "update"]);
            }
            patched("patch-many-in-one-segment", "more operations in one segment than it holds elements", [onTable(tableOps(table, edits, extra))]);

            // From a handful of operations to one row in three.
            const next = rng(0x9a7c41);
            patched("patch-spread", "operations spread over the whole collection, from a handful to one row in three", [5_000, 700, 60, 9, 3].map((one) => {
                const spread: Edit[] = [];
                for (let i = 0; i < table.n; i++) {
                    if (next() % one !== 0) continue;
                    spread.push([i, KINDS[next() % 3]!]);
                    if (next() % 4 === 0) spread.push([i, "insert"]);
                }
                return onTable(tableOps(table, spread));
            }));
        });

        test("ops in each form, a host that places segments, and jobs on threads", () => {
            const inserts = tableOps(table, Array.from({ length: 6_000 }, (_, i) => [3 * i, "insert"] as const));
            patched("patch-ops-paged", "ops in a blob of several segments", [{ ...onTable(inserts), staged: "paged" }]);
            patched("patch-ops-manifest", "ops in a manifest directory", [{ ...onTable(inserts), staged: "manifest" }]);
            const few = tableOps(table, [[insideOf(table, 1), "update"], [firstOf(table, middle), "delete"], [lastOf(table, table.segments - 2), "insert"]]);
            patched("patch-fetch", "a host that places segments as they are read: none the job does not read is asked for", [onTable(few)], { fetch: true });
            patched("patch-fetch-jobs", "three jobs of a host that places segments", [onTable(few), { ...onTable(inserts), staged: "manifest" }, onTable(tableOps(table, []))], { fetch: true, threads: 2n });
            patched("patch-threads-4", "eight jobs on four threads, each as it is alone",
                Array.from({ length: 8 }, (_, j) => onTable(tableOps(table, [[insideOf(table, j), KINDS[j % 3]!], [lastOf(table, j + 2), KINDS[(j + 1) % 3]!]]))), { threads: 4n });
        });

        test("a collection that changes shape", () => {
            const [from, to] = [firstOf(table, middle), lastOf(table, middle) + 1];
            const deletes = (rows: number[]): Job => onTable(tableOps(table, rows.map((i) => [i, "delete"] as const)));
            const range = (lo: number, hi: number): number[] => Array.from({ length: hi - lo }, (_, j) => lo + j);
            const kept = range(from, to).filter((i) => i !== from + 5 && i !== from + 6 && i !== to - 2);
            assert.ok(to - from - kept.length < SEGMENT_MIN_COUNT);
            patched("patch-deletes", "a segment shrunk below the rule's minimum, a segment deleted whole, a run of segments, every element, every one but the first, every one but the last", [
                deletes(kept),
                deletes(range(from, to)),
                deletes(range(firstOf(table, middle - 2), lastOf(table, middle + 1) + 1)),
                deletes(range(0, table.n)),
                deletes(range(1, table.n)),
                deletes(range(0, table.n - 1)),
            ]);

            const empty = new SortedMap<string, Row>(undefined, stringOrder);
            patched("patch-into-empty", "inserts into an empty collection: none, one, two, the rule's minimum, and thousands",
                [0, 1, 2, SEGMENT_MIN_COUNT, 6_000].map((n) => ({
                    type: TableType,
                    before: empty,
                    ops: new SortedMap<string, unknown>(Array.from({ length: n }, (_, i) => [key(i), newRow(`into-empty-${i}`)] as [string, unknown]), stringOrder),
                })));

            const one = layoutOf(1);
            patched("patch-one-element", "every operation on a collection of one element", [
                onTable(tableOps(one, [[0, "update"]]), one),
                onTable(tableOps(one, [[0, "insert"]]), one),
                onTable(tableOps(one, [], [["a", newRow("before")]]), one),
                onTable(tableOps(one, [[0, "update"], [0, "insert"]], [["a", newRow("before")]]), one),
                onTable(tableOps(one, [[0, "delete"]]), one),
            ]);

            const small = layoutOf(200);
            assert.equal(small.segments, 1);
            const next = rng(0x51e6);
            patched("patch-one-segment", "operations on a collection of one segment", Array.from({ length: 4 }, () => {
                const edits: Edit[] = [];
                for (let i = 0; i < small.n; i++) {
                    if (next() % 4 === 0) edits.push([i, KINDS[next() % 3]!]);
                }
                return onTable(tableOps(small, edits), small);
            }));

            // Wide rows: a segment that inserts grow past the rule's most
            // bytes, and an element larger than a segment's most.
            const WideType = DictType(StringType, BlobType);
            const wide = (i: number): Uint8Array => new Uint8Array(256 * 1024).fill(i);
            const wideBefore = new SortedMap(Array.from({ length: 48 }, (_, i) => [key(2 * i), wide(i)] as [string, Uint8Array]), stringOrder);
            const grown = new SortedMap<string, unknown>(undefined, stringOrder);
            for (let j = 0; j < 40; j++) grown.set(`${key(41)}-${String(j).padStart(2, "0")}`, variant("insert", wide(100 + j)));
            const huge = new Uint8Array(SEGMENT_MAX_BYTES + 1024 * 1024).fill(7);
            const blobDiff = diffFor(BlobType) as (x: Uint8Array, y: Uint8Array) => unknown;
            patched("patch-wide", "wide rows: a segment grown past the rule's most bytes, and an element larger than a segment's most", [
                { type: WideType, before: wideBefore, ops: grown, staged: "paged" },
                { type: WideType, before: wideBefore, ops: new SortedMap<string, unknown>([
                    [key(21), variant("insert", huge)],
                    [key(60), variant("update", blobDiff(wideBefore.get(key(60))!, huge))],
                ], stringOrder), staged: "paged" },
            ]);
        });

        test("the cut rule's bounds", () => {
            const integerOrder = compareFor(IntegerType) as (x: bigint, y: bigint) => number;
            const IntegersType = SetType(IntegerType);
            for (const [tag, bound] of [["min", SEGMENT_MIN_COUNT], ["target", SEGMENT_TARGET_COUNT], ["max", SEGMENT_MAX_COUNT]] as const) {
                const jobs: Job[] = [];
                for (const n of [bound - 1, bound, bound + 1]) {
                    // Every third integer, so one may be put between any two.
                    const before = new SortedSet(Array.from({ length: n }, (_, i) => BigInt(3 * i)), integerOrder);
                    const at = BigInt(3 * (n >> 1));
                    const ops = (entries: [bigint, unknown][]): Job => ({ type: IntegersType, before, ops: new SortedMap(entries, integerOrder) });
                    jobs.push(
                        ops([[at + 1n, variant("insert", null)]]),
                        ops([[at, variant("delete", null)]]),
                        ops([[at, variant("delete", null)], [at + 1n, variant("insert", null)], [at + 2n, variant("insert", null)]]),
                        ops([[-1n, variant("insert", null)], [BigInt(3 * n), variant("insert", null)]]),
                    );
                }
                patched(`patch-count-${tag}`, `narrow elements either side of ${bound}, the rule's ${tag} count`, jobs);
            }

            const WideType = DictType(StringType, BlobType);
            const sizeOfKey = encodeBeast2FenceFor(StringType);
            const sizeOfBlob = encodeBeast2FenceFor(BlobType);
            /** A blob that makes its pair's canonical bytes exactly `elementBytes`. */
            const blobFor = (k: string, elementBytes: number, fill: number): Uint8Array => {
                const keyBytes = sizeOfKey(k).length;
                let n = elementBytes - keyBytes - 1;
                while (keyBytes + sizeOfBlob(new Uint8Array(n)).length > elementBytes) n--;
                assert.equal(keyBytes + sizeOfBlob(new Uint8Array(n)).length, elementBytes);
                return new Uint8Array(n).fill(fill);
            };
            const blobDiff = diffFor(BlobType) as (x: Uint8Array, y: Uint8Array) => unknown;
            for (const [tag, bound, rows] of [["least", SEGMENT_MIN_BYTES, 9], ["target", SEGMENT_TARGET_BYTES, 6], ["most", SEGMENT_MAX_BYTES, 3]] as const) {
                patched(`patch-bytes-${tag}`, `wide elements either side of the rule's ${tag} bytes`, [-1, 0, 1].map((d) => {
                    const before = new SortedMap(Array.from({ length: rows }, (_, i) => [key(2 * i), blobFor(key(2 * i), bound + d, i)] as [string, Uint8Array]), stringOrder);
                    const at = rows >> 1;
                    return {
                        type: WideType,
                        before,
                        ops: new SortedMap<string, unknown>([
                            [key(2 * at - 1), variant("insert", blobFor(key(2 * at - 1), bound + d, 200))],
                            [key(2 * at), variant("update", blobDiff(before.get(key(2 * at))!, blobFor(key(2 * at), bound - d, 201)))],
                            [key(2 * at + 2), variant("delete", before.get(key(2 * at + 2))!)],
                        ], stringOrder),
                        staged: "paged" as const,
                    };
                }));
            }

            // Keys the rule's hash does and does not start a segment at: below
            // its lowest threshold a key starts one wherever the minimum is
            // met; above its highest, only where a maximum forces one.
            const hashOf = (k: string): number => segmentBoundaryHash(sizeOfKey(k));
            const lowest = 2 ** 32 / SEGMENT_TARGET_COUNT / 4;
            const highest = (2 ** 32 / SEGMENT_TARGET_COUNT) * 4;
            const rows = Array.from({ length: table.n }, (_, i) => i);
            const starting = rows.filter((i) => hashOf(key(2 * i + 1)) < lowest);
            const never = rows.filter((i) => hashOf(key(2 * i + 1)) >= highest).slice(0, 64);
            assert.ok(starting.length >= 2 && never.length === 64, `${starting.length} keys start a segment`);
            const fences = Array.from({ length: table.segments }, (_, s) => [firstOf(table, s), "delete"] as const);
            patched("patch-boundary-hash", "inserted keys the rule's hash starts a segment at, ones it never does, and every key a segment starts at deleted", [
                onTable(tableOps(table, starting.map((i) => [i, "insert"] as const))),
                onTable(tableOps(table, never.map((i) => [i, "insert"] as const))),
                onTable(tableOps(table, fences)),
                onTable(tableOps(table, [...fences, ...starting.map((i) => [i, "insert"] as const)])),
            ]);
        });

        test("keys of every type", () => {
            const drawString = (next: () => number): string => {
                let s = "";
                for (let k = next() % 10; k >= 0; k--) {
                    const r = next() % 8;
                    if (r < 5) s += String.fromCodePoint(0x20 + (next() % 0x5f));
                    else if (r < 7) {
                        // The basic plane, less its surrogates.
                        const c = next() % (0x10000 - 0x800);
                        s += String.fromCodePoint(c < 0xd800 ? c : c + 0x800);
                    } else s += String.fromCodePoint(0x10000 + (next() % 0x100000));
                }
                return s;
            };
            const drawInteger = (next: () => number): bigint => BigInt.asIntN(64, (BigInt(next()) << 32n) | BigInt(next()));
            const drawDate = (next: () => number): Date => new Date(Math.floor((next() / 2 ** 32 - 0.5) * 2 * 8.64e15));
            const PairType = StructType({ a: IntegerType, b: StringType });
            const EitherType = VariantType({ x: IntegerType, y: StringType });
            /** A key type, the keys most likely to be ordered or encoded
             *  wrongly, and a way to draw more. */
            const keyCases: { tag: string; name: string; type: EastType; hard: unknown[]; draw: (next: () => number) => unknown }[] = [
                { tag: "integer", name: "Integer", type: IntegerType, hard: [-(2n ** 63n), 2n ** 63n - 1n, -1n, 0n, 1n, -(2n ** 63n) + 1n, 2n ** 63n - 2n], draw: drawInteger },
                {
                    tag: "float", name: "Float", type: FloatType,
                    hard: [NaN, Infinity, -Infinity, 0, -0, Number.MIN_VALUE, -Number.MIN_VALUE, Number.MAX_VALUE, -Number.MAX_VALUE, Number.EPSILON, 1, -1],
                    draw: (next) => (next() - 2 ** 31) * 2 ** ((next() % 128) - 64),
                },
                {
                    tag: "string", name: "String", type: StringType,
                    hard: ["", "\u0000", "\u0000\u0000", "\u{10FFFF}", "\u{10000}", "\u{FFFF}", "\u{E000}", "\u{D7FF}", "\u{1F600}", "a", "a\u0000", "é", "x".repeat(5_000)],
                    draw: drawString,
                },
                {
                    tag: "datetime", name: "DateTime", type: DateTimeType,
                    hard: [new Date(-8.64e15), new Date(8.64e15), new Date(-1), new Date(0), new Date(1), new Date(-62_135_596_800_000)],
                    draw: drawDate,
                },
                {
                    tag: "blob", name: "Blob", type: BlobType,
                    hard: [new Uint8Array(0), Uint8Array.of(0), Uint8Array.of(0, 0), Uint8Array.of(255), Uint8Array.of(255, 0), new Uint8Array(5_000).fill(9)],
                    draw: (next) => Uint8Array.from({ length: next() % 24 }, () => next() % 256),
                },
                { tag: "boolean", name: "Boolean", type: BooleanType, hard: [false, true], draw: (next) => next() % 2 === 0 },
                { tag: "null", name: "Null", type: NullType, hard: [null], draw: () => null },
                {
                    tag: "struct", name: "a Struct", type: PairType,
                    hard: [{ a: -(2n ** 63n), b: "" }, { a: 2n ** 63n - 1n, b: "\u{10FFFF}" }, { a: 0n, b: "\u0000" }, { a: 0n, b: "" }],
                    draw: (next) => ({ a: BigInt(next() % 50) - 25n, b: drawString(next) }),
                },
                {
                    tag: "variant", name: "a Variant", type: EitherType,
                    hard: [variant("x", -(2n ** 63n)), variant("x", 2n ** 63n - 1n), variant("y", ""), variant("y", "\u{10FFFF}")],
                    draw: (next) => next() % 2 === 0 ? variant("x", drawInteger(next)) : variant("y", drawString(next)),
                },
                {
                    tag: "option", name: "an Option", type: OptionType(DateTimeType),
                    hard: [none, some(new Date(-8.64e15)), some(new Date(8.64e15)), some(new Date(0))],
                    draw: (next) => next() % 16 === 0 ? none : some(drawDate(next)),
                },
            ];
            for (const c of keyCases) {
                // The hardest keys and thousands more, each once, in East order.
                const next = rng(0x6b65 + c.name.length);
                const universe = new SortedSet<unknown>(c.hard, compareFor(c.type));
                for (let i = 0; i < 6_000; i++) universe.add(c.draw(next));
                const keys = [...universe];

                // A Set: the hardest keys are always operated on, one way or the other.
                const setBefore = new SortedSet<unknown>(keys.filter(() => next() % 10 < 6), compareFor(c.type));
                const setAfter = new SortedSet<unknown>(keys.filter((k) => setBefore.has(k) ? next() % 10 < 8 : next() % 10 < 5), compareFor(c.type));
                for (const k of c.hard) {
                    if (setBefore.has(k)) setAfter.delete(k);
                    else setAfter.add(k);
                }

                // A Dict: deleted, updated or inserted.
                const dictBefore = new SortedMap<unknown, bigint>(keys.filter(() => next() % 10 < 6).map((k) => [k, BigInt(next() % 1000)]), compareFor(c.type));
                const dictAfter = new SortedMap<unknown, bigint>(undefined, compareFor(c.type));
                for (const k of keys) {
                    const held = dictBefore.get(k);
                    if (held === undefined) {
                        if (next() % 10 < 5) dictAfter.set(k, BigInt(next() % 1000));
                    } else if (next() % 10 < 8) dictAfter.set(k, next() % 2 === 0 ? held : held + 1n);
                }
                c.hard.forEach((k, i) => {
                    const held = dictBefore.get(k);
                    if (held === undefined) dictAfter.set(k, BigInt(i));
                    else if (i % 2 === 0) dictAfter.delete(k);
                    else dictAfter.set(k, held + 7n);
                });

                const [setType, dictType] = [SetType(c.type), DictType(c.type, IntegerType)];
                patched(`patch-keys-${c.tag}`, `a Set and a Dict of ${c.name} keys, the hardest among them`, [
                    { type: setType, before: setBefore, ops: opsBetween(setType, setBefore, setAfter) },
                    { type: dictType, before: dictBefore, ops: opsBetween(dictType, dictBefore, dictAfter) },
                ]);
            }
        });

        test("values of every type", () => {
            // Generated types, each a Dict's value, updated by its own patches.
            const rows = 1_500;
            const generated = generateFuzzValues({ numTypes: 28, numSamples: 2 * rows, seed: 0x7a7c, valueDepth: 3, includeFunctions: false, nestedRecursive: true, includeTypeValues: true });
            assert.ok(generated.length >= 20, `${generated.length} types`);
            const next = rng(0x7a7c);
            generated.forEach((c, at) => {
                const type = DictType(StringType, c.type);
                const before = new SortedMap<string, unknown>(undefined, stringOrder);
                const after = new SortedMap<string, unknown>(undefined, stringOrder);
                for (let i = 0; i < rows; i++) {
                    const inBefore = next() % 10 < 7;
                    if (inBefore) before.set(key(i), c.values[2 * i]);
                    if (next() % 10 < 7) after.set(key(i), inBefore && next() % 10 < 4 ? c.values[2 * i] : c.values[2 * i + 1]);
                }
                patched(`patch-values-${String(at).padStart(2, "0")}`, `values of a generated type: ${c.typeName}`, [{ type, before, ops: opsBetween(type, before, after) }]);
            });

            // An update by every form of value patch.
            const DeepType = StructType({
                n: IntegerType,
                tags: SetType(StringType),
                attrs: DictType(StringType, IntegerType),
                list: ArrayType(IntegerType),
                opt: OptionType(StringType),
                kind: VariantType({ a: IntegerType, b: StringType }),
                inner: StructType({ x: FloatType, when: DateTimeType }),
            });
            type Deep = ValueTypeOf<typeof DeepType>;
            const deep = (i: number): Deep => ({
                n: BigInt(i),
                tags: new SortedSet([`t${i % 5}`, "common"], stringOrder),
                attrs: new SortedMap([["a", BigInt(i)], ["b", 2n]], stringOrder),
                list: [BigInt(i), 1n, 2n, 3n],
                opt: i % 2 === 0 ? none : some(`opt-${i}`),
                kind: i % 3 === 0 ? variant("a", BigInt(i)) : variant("b", `kind-${i}`),
                inner: { x: i / 7, when: new Date(1_700_000_000_000 + i) },
            });
            /** One form of value patch for each row, by its number. */
            const changed = (i: number): Deep => {
                const v = deep(i);
                switch (i % 12) {
                    case 0: return { ...v, n: v.n + 1n };                                                         // a field replaced
                    case 1: return { ...v, tags: new SortedSet([...v.tags, "added"], stringOrder) };               // a Set's insert
                    case 2: return { ...v, tags: new SortedSet([...v.tags].filter((t) => t !== "common"), stringOrder) }; // a Set's delete
                    case 3: return { ...v, attrs: new SortedMap([...v.attrs, ["c", 3n]], stringOrder) };           // a Dict's insert
                    case 4: return { ...v, attrs: new SortedMap([["a", v.n + 100n]], stringOrder) };               // a Dict's update and delete
                    case 5: return { ...v, list: [v.list[0]!, 9n, ...v.list.slice(1)] };                          // an Array's insert
                    case 6: return { ...v, list: [v.list[0]!, v.list[2]!, 30n] };                                 // an Array's delete and update
                    case 7: return { ...v, opt: v.opt.type === "none" ? some("now") : none };                     // an Option's case replaced
                    case 8: return { ...v, opt: some("another") };                                                // an Option's value patched or its case replaced
                    case 9: return { ...v, kind: v.kind.type === "a" ? variant("a", v.kind.value + 1n) : variant("b", `${v.kind.value}!`) }; // a variant's case patched
                    case 10: return { ...v, kind: v.kind.type === "a" ? variant("b", "was a") : variant("a", -1n) }; // a variant's case replaced
                    default: return { ...v, n: v.n - 1n, inner: { x: NaN, when: v.inner.when }, list: [] };       // several fields, a nested struct's
                }
            };
            const DeepTable = DictType(StringType, DeepType);
            const deepBefore = new SortedMap(Array.from({ length: 6_000 }, (_, i) => [key(i), deep(i)] as [string, Deep]), stringOrder);
            patched("patch-value-patches", "an update by every form of value patch: of every row, one in seven, one in five hundred", [1, 7, 500].map((every) => {
                const after = new SortedMap(deepBefore, stringOrder);
                for (let i = 0; i < deepBefore.size; i += every) after.set(key(i), changed(i));
                return { type: DeepTable, before: deepBefore, ops: opsBetween(DeepTable, deepBefore, after) };
            }));

            // One array held twice by a row: written once, in an element
            // passed on as its bytes and in one written again.
            const AliasedType = StructType({ x: ArrayType(IntegerType), y: ArrayType(IntegerType), z: IntegerType });
            type Aliased = ValueTypeOf<typeof AliasedType>;
            const AliasedTable = DictType(StringType, AliasedType);
            const aliased = (i: number): Aliased => {
                const shared = [BigInt(i), 1n, 2n];
                return { x: shared, y: shared, z: 0n };
            };
            const aliasedBefore = new SortedMap(Array.from({ length: 4_000 }, (_, i) => [key(i), aliased(i)] as [string, Aliased]), stringOrder);
            const aliasedOps = new SortedMap<string, unknown>(undefined, stringOrder);
            const aliasedDiff = diffFor(AliasedType) as (x: Aliased, y: Aliased) => unknown;
            for (let i = 0; i < aliasedBefore.size; i += 9) {
                const held = aliasedBefore.get(key(i))!;
                aliasedOps.set(key(i), variant("update", aliasedDiff(held, { x: held.x, y: held.y, z: 1n })));
            }
            patched("patch-aliased", "rows that hold one array twice: the aliasing kept in an element passed on and in one written again", [{ type: AliasedTable, before: aliasedBefore, ops: aliasedOps }]);
        });

        test("conflicts", () => {
            const present = (s: number): string => key(2 * insideOf(table, s));
            const missing = (s: number): string => key(2 * insideOf(table, s) + 1);
            const held = (k: string): Row => table.before.get(k)!;
            /** Each conflict a Dict's operation raises, at a key of segment `s`. */
            const dictConflicts: [tag: string, name: string, at: (s: number) => [string, unknown]][] = [
                ["delete-absent", "a delete of a key it does not hold", (s) => [missing(s), variant("delete", row(0))]],
                ["delete-other", "a delete that expects another value", (s) => [present(s), variant("delete", { ...held(present(s)), name: "another" })]],
                ["insert-held", "an insert of a key it holds", (s) => [present(s), variant("insert", row(1))]],
                ["update-absent", "an update of a key it does not hold", (s) => [missing(s), variant("update", rowDiff(row(0), row(1)))]],
                ["update-other", "an update whose own patch does not apply", (s) => [present(s), variant("update", rowDiff({ id: -5n, name: "not held" }, { id: -6n, name: "not held" }))]],
            ];
            for (const [tag, name, at] of dictConflicts) {
                // The first operation of all.
                conflicting(`patch-conflict-${tag}`, `${name}, the first operation of all`, TableType, table.before, new SortedMap([at(0)], stringOrder));
                // The last, after an operation that applies in every segment before.
                const applying = Array.from({ length: table.segments - 1 }, (_, s) => [firstOf(table, s), "update"] as const);
                conflicting(`patch-conflict-${tag}-last`, `${name}, after operations that apply in every segment before`, TableType, table.before, tableOps(table, applying, [at(table.segments - 1)]));
                // One in a middle segment, with operations that apply after it too.
                const around = Array.from({ length: table.segments }, (_, s) => [firstOf(table, s), "update"] as const);
                conflicting(`patch-conflict-${tag}-among`, `${name}, among operations that apply before it and after`, TableType, table.before, tableOps(table, around, [at(middle)]));
            }
            conflicting("patch-conflict-first-of-several", "the first operation in key order of several that conflict", TableType, table.before, new SortedMap<string, unknown>([
                [missing(middle + 1), variant("delete", row(0))],
                [present(middle), variant("insert", row(1))],
                [missing(1), variant("update", rowDiff(row(0), row(1)))],
            ], stringOrder));

            // A nested patch that does not apply.
            const InnerType = StructType({ attrs: DictType(StringType, IntegerType), tags: SetType(StringType), list: ArrayType(IntegerType) });
            type Inner = ValueTypeOf<typeof InnerType>;
            const InnerTable = DictType(StringType, InnerType);
            const inner = (i: number): Inner => ({ attrs: new SortedMap([["a", BigInt(i)]], stringOrder), tags: new SortedSet(["t"], stringOrder), list: [1n, 2n, 3n] });
            const innerBefore = new SortedMap(Array.from({ length: 3_000 }, (_, i) => [key(i), inner(i)] as [string, Inner]), stringOrder);
            const unchanged = variant("unchanged", null);
            const nested: [string, string, unknown][] = [
                ["dict-delete", "a nested Dict's delete of a key not there", variant("patch", { attrs: variant("patch", new SortedMap([["zz", variant("delete", 1n)]], stringOrder)), tags: unchanged, list: unchanged })],
                ["dict-insert", "a nested Dict's insert of a key there", variant("patch", { attrs: variant("patch", new SortedMap([["a", variant("insert", 1n)]], stringOrder)), tags: unchanged, list: unchanged })],
                ["set-insert", "a nested Set's insert of an element there", variant("patch", { attrs: unchanged, tags: variant("patch", new SortedMap([["t", variant("insert", null)]], stringOrder)), list: unchanged })],
                ["set-delete", "a nested Set's delete of an element not there", variant("patch", { attrs: unchanged, tags: variant("patch", new SortedMap([["u", variant("delete", null)]], stringOrder)), list: unchanged })],
            ];
            for (const [tag, name, patch] of nested) {
                conflicting(`patch-conflict-nested-${tag}`, name, InnerTable, innerBefore, new SortedMap([[key(2_000), variant("update", patch)]], stringOrder));
            }

            // A Set's.
            const names = new SortedSet(Array.from({ length: 20_000 }, (_, i) => key(2 * i)), stringOrder);
            const applying: [string, unknown][] = [[key(1), variant("insert", null)], [key(2), variant("delete", null)]];
            conflicting("patch-conflict-set-delete", "a Set's delete of an element it does not hold", NamesType, names, new SortedMap([[key(30_001), variant("delete", null)]], stringOrder));
            conflicting("patch-conflict-set-insert", "a Set's insert of an element it holds, after operations that apply", NamesType, names, new SortedMap([...applying, [key(30_000), variant("insert", null)]], stringOrder));

            // A collection that holds nothing.
            const empty = new SortedMap<string, Row>(undefined, stringOrder);
            conflicting("patch-conflict-empty-delete", "a delete on a collection that holds nothing", TableType, empty, new SortedMap([[key(1), variant("delete", row(1))]], stringOrder));
            conflicting("patch-conflict-empty-update", "an update on a collection that holds nothing, after an insert that applies", TableType, empty,
                new SortedMap([[key(0), newRow("applies")], [key(1), variant("update", rowDiff(row(0), row(1)))]], stringOrder));
            conflicting("patch-conflict-empty-set", "a Set's delete on a collection that holds nothing", NamesType, new SortedSet<string>(undefined, stringOrder), new SortedMap([[key(1), variant("delete", null)]], stringOrder));

            // Several jobs: the unit's outcome is the first job's, in the jobs'
            // order, that did not do its work, and no job's manifest is left.
            const small = layoutOf(5_000);
            const good = tableOps(small, [[5, "insert"]]);
            const bad = tableOps(small, [[6, "insert"]], [[key(4_000), variant("insert", row(1))]]);
            const worse = tableOps(small, [], [[key(2_001), variant("delete", row(1))]]);
            const jobsOf = (ops: (SortedMap<string, unknown> | Uint8Array)[]): Map<string, Uint8Array> => {
                const files = new Map<string, Uint8Array>();
                ops.forEach((job, j) => {
                    addBase(files, `base-${j}.beast2`, TableType, small.before);
                    files.set(`ops-${j}.beast2`, job instanceof Uint8Array ? job : encodeBeast2For(opsTypeOf(TableType))(job as never));
                });
                files.set("unit.beast2", patchUnit(ops.map((_, j) => ({ base: `base-${j}.beast2`, ops: `ops-${j}.beast2`, fold: null, output: `out-${j}.beast2` })), { threads: 4n }));
                return files;
            };
            const outputs = ["out-0.beast2", "out-1.beast2", "out-2.beast2"];
            unwritten("patch-conflict-second-job", "a conflict in the second of three jobs, the third conflicting too: the second's, and no job's manifest", jobsOf([good, bad, worse]),
                variant("conflict", { job: 1n, message: conflictOf(TableType, small.before, bad), locations: [] }), outputs);
            unwritten("patch-conflict-last-job", "a conflict in the last of three jobs: no manifest for the two that did their work", jobsOf([good, good, worse]),
                variant("conflict", { job: 2n, message: conflictOf(TableType, small.before, worse), locations: [] }), outputs);
            refusedPatch("patch-failed-before-conflict", "a job that cannot do its work, ahead of one that conflicts: the first in the jobs' order",
                jobsOf([new TextEncoder().encode("not ops"), bad, good]), unreadable, outputs);
        });

        test("a fold", () => {
            /** Adds a change to the total a key holds: a total of zero leaves
             *  the key absent, and one below zero is refused. */
            const addToTotal = East.function([StringType, OptionType(IntegerType), IntegerType], OptionType(IntegerType), ($, _key, held, change) => {
                const total = $.let(held.match({ none: ($, _none) => change, some: ($, value) => value.add(change) }));
                $.if(East.less(total, 0n), ($) => {
                    $.error(East.str`a total below zero: ${total}`);
                });
                return East.equal(total, 0n).ifElse(
                    ($) => East.value(none, OptionType(IntegerType)),
                    ($) => East.value(some(total), OptionType(IntegerType)),
                );
            }).toIR();
            const ChangesType = DictType(StringType, IntegerType);
            const n = 20_000;
            const largest = 2n ** 63n - 1n;
            const totals = new SortedMap(Array.from({ length: n }, (_, i) => [key(2 * i), BigInt(i + 1)] as [string, bigint]), stringOrder);
            const folding = (changes: Iterable<[string, bigint]>, program: Program = addToTotal): Job =>
                ({ type: TotalsType, before: totals, ops: new SortedMap(changes, stringOrder), fold: { program, changes: ChangesType } });

            const next = rng(0xf01d);
            const mixed: [string, bigint][] = [];
            for (let i = 0; i < n; i++) {
                const r = next() % 40;
                if (r === 0) mixed.push([key(2 * i + 1), 5n]);                 // a key it does not hold: set
                else if (r === 1) mixed.push([key(2 * i), 3n]);                // changed
                else if (r === 2) mixed.push([key(2 * i), -BigInt(i + 1)]);    // to zero: taken away
                else if (r === 3) mixed.push([key(2 * i), 0n]);                // nothing: as it was
                else if (r === 4) mixed.push([key(2 * i + 1), 0n]);            // nothing, of a key it does not hold
            }
            patched("patch-fold", "a fold that sets, changes and takes away; one whose every change comes to nothing; and totals at the largest Integer", [
                folding(mixed),
                folding(Array.from({ length: 12 }, (_, s) => [key(2 * s * 1_500 + (s % 2)), 0n] as [string, bigint])),
                folding([[key(2), largest - 2n], [key(7), largest]]),
            ]);

            /** A case whose fold raises an error at `at`, which holds `held`:
             *  the job's conflict, with the fold's message and where it was
             *  written. */
            const raising = (dir: string, name: string, changes: [string, bigint][], at: string, held: bigint | null): void => {
                const change = changes.find(([k]) => k === at)![1];
                const err = errorOf(addToTotal, [at, held === null ? none : some(held), change]);
                assert.ok(err.location.length > 0, "the fold's error names where it was written");
                const files = new Map<string, Uint8Array>([["fold.beast2", encodeEastIR(addToTotal)]]);
                addBase(files, ONE.base, TotalsType, totals);
                files.set(ONE.ops, encodeBeast2For(ChangesType)(new SortedMap(changes, stringOrder)));
                files.set("unit.beast2", patchUnit([{ ...ONE, fold: "fold.beast2" }]));
                unwritten(dir, name, files, variant("conflict", { job: 0n, message: err.eastMessage, locations: err.location }));
            };
            raising("patch-fold-error", "a fold that raises an error at the first change: the job's conflict, at the fold's lines", [[key(0), -2n]], key(0), 1n);
            raising("patch-fold-error-absent", "a fold that raises an error for a key the collection does not hold", [[key(1), -1n]], key(1), null);
            raising("patch-fold-error-later", "a fold that raises an error after changes that apply, with one that would raise after it",
                [[key(3), 4n], [key(20_000), -1_000_000n], [key(39_998), -1_000_000n]], key(20_000), 10_001n);

            // Folds a job refuses, before its ops are read.
            const printType = (type: EastTypeValue): string => printFor(EastTypeValueType)(canonicalTypeValue(type));
            const withFold = (fold: Uint8Array, changes: Uint8Array = encodeBeast2For(ChangesType)(new SortedMap([[key(1), 1n]], stringOrder)), base: [EastType, unknown] = [TotalsType, totals]): Map<string, Uint8Array> => {
                const files = new Map<string, Uint8Array>([["fold.beast2", fold], [ONE.ops, changes]]);
                addBase(files, ONE.base, base[0], base[1]);
                files.set("unit.beast2", patchUnit([{ ...ONE, fold: "fold.beast2" }]));
                return files;
            };
            const notOps = new TextEncoder().encode("not ops");
            const shapes: [string, string, EastIR<any[], any> | AsyncEastIR<any[], any>][] = [
                ["arity", "a fold of two arguments", East.function([StringType, OptionType(IntegerType)], OptionType(IntegerType), (_$, _key, held) => held).toIR()],
                ["key", "a fold over another key type", East.function([IntegerType, OptionType(IntegerType), IntegerType], OptionType(IntegerType), (_$, _key, held, _change) => held).toIR()],
                ["value", "a fold over another value type", East.function([StringType, OptionType(StringType), IntegerType], OptionType(StringType), (_$, _key, held, _change) => held).toIR()],
                ["bare", "a fold that returns the value bare", East.function([StringType, OptionType(IntegerType), IntegerType], IntegerType, (_$, _key, _held, change) => change).toIR()],
                ["async", "a fold that is an async function", East.asyncFunction([StringType, OptionType(IntegerType), IntegerType], OptionType(IntegerType), (_$, _key, held, _change) => held).toIR()],
            ];
            for (const [tag, name, fold] of shapes) {
                const got = printType((fold.ir as { value: { type: EastTypeValue } }).value.type);
                refusedPatch(`patch-fold-shape-${tag}`, `${name}, refused before its ops are read`, withFold(encodeEastIR(fold as Program), notOps),
                    `fold: expected a function (K, Option<V>, A) -> Option<V> over the base (K = .String, V = .Integer), got ${got}`);
            }
            refusedPatch("patch-fold-not-ir", "a fold file that holds no function", withFold(encodeBeast2For(StringType)("not a function")), "its fold file does not hold a function");
            refusedPatch("patch-fold-on-set", "a fold for a Set, which holds no value",
                withFold(encodeEastIR(addToTotal), undefined, [NamesType, new SortedSet([key(1), key(2)], stringOrder)]), foldOnSet);
            const bonus = East.platform("patch_corpus_bonus", [], IntegerType);
            const calling = East.function([StringType, OptionType(IntegerType), IntegerType], OptionType(IntegerType), (_$, _key, _held, change) =>
                East.value(some(change.add(bonus())), OptionType(IntegerType))).toIR();
            refusedPatch("patch-fold-platform", "a fold that calls a platform function", withFold(encodeEastIR(calling)), "its fold calls a platform function, and a patch calls none");
            refusedPatch("patch-fold-changes-type", "changes of another type than the fold takes",
                withFold(encodeEastIR(addToTotal), encodeBeast2For(DictType(StringType, StringType))(new SortedMap([[key(1), "one"]], stringOrder))),
                changesOfAnother(DictType(StringType, StringType), ChangesType));
        });

        test("bad input", () => {
            // A table, and ops that land in three segments far apart.
            const [early, at, late] = [1, middle, table.segments - 2];
            const good = tableOps(table, [[insideOf(table, early), "insert"], [insideOf(table, at), "update"], [insideOf(table, late), "delete"]]);
            const files = (ops: SortedMap<string, unknown> = good): Map<string, Uint8Array> => whole(TableType, table.before, ops);
            const base = decodeCollectionManifest(files().get(ONE.base)!);
            const segmentFile = (entry: { hash: string }): string => `${ONE.base}.segments/${entry.hash}.beast2`;
            const opsType = opsTypeOf(TableType);

            // Ops.
            const entries = [...good.entries()] as [string, unknown][];
            const opsOf = (...segments: [string, unknown][][]): Uint8Array => splicedOps(TableType, ...segments);
            const withOps = (ops: Uint8Array, at: string = ONE.ops): Map<string, Uint8Array> => {
                const staged = files();
                staged.delete(ONE.ops);
                staged.set(at, ops);
                if (at !== ONE.ops) staged.set("unit.beast2", patchUnit([{ ...ONE, ops: at }]));
                return staged;
            };
            const blob = encodeBeast2For(opsType)(good as never);
            refusedPatch("patch-ops-unordered", "ops whose keys do not ascend from one segment to the next", withOps(opsOf([entries[2]!], [entries[0]!, entries[1]!])), unreadable);
            refusedPatch("patch-ops-key-twice", "ops that name a key twice", withOps(opsOf([entries[0]!], [entries[0]!, entries[1]!])), unreadable);
            refusedPatch("patch-ops-not-beast2", "ops that are no beast2", withOps(new TextEncoder().encode("id,name\n1,a\n")), unreadable);
            refusedPatch("patch-ops-empty", "ops in an empty file", withOps(new Uint8Array(0)), unreadable);
            refusedPatch("patch-ops-truncated", "ops cut short", withOps(blob.subarray(0, blob.length - 9)), unreadable);
            refusedPatch("patch-ops-json", "ops in a file that is not beast2 by its name", withOps(new TextEncoder().encode("{}"), "ops.json"), unreadable);
            refusedPatch("patch-ops-value", "the value itself where its ops belong", withOps(encodeBeast2For(TableType)(tableOf(3))), opsOfAnother(TableType, TableType));
            // A Set<String> and a Dict<String, Null> hold the same keys, and
            // their patches' ops are of different types: each takes only its own.
            const FlagsType = DictType(StringType, NullType);
            const flags = whole(FlagsType, new SortedMap([[key(1), null], [key(2), null]] as [string, null][], stringOrder), new SortedMap(undefined, stringOrder));
            flags.set(ONE.ops, encodeBeast2For(opsTypeOf(NamesType))(new SortedMap([[key(3), variant("insert", null)]], stringOrder) as never));
            refusedPatch("patch-ops-of-a-set", "a Set's ops for a Dict of Null values", flags, opsOfAnother(opsTypeOf(NamesType), FlagsType));

            // The base's manifest.
            const withBase = (bytes: Uint8Array): Map<string, Uint8Array> => files().set(ONE.base, bytes);
            const withEntries = (change: (entries: CollectionManifest["entries"]) => CollectionManifest["entries"]): Map<string, Uint8Array> =>
                withBase(encodeCollectionManifest({ ...base, entries: change([...base.entries]) }));
            const array = new Map<string, Uint8Array>();
            addManifest(array, "rows.beast2", ArrayType(StringType), Array.from({ length: 3_000 }, (_, i) => key(i)));
            const notAManifest = "the base is not a Set's or a Dict's manifest";
            const malformed = "the base's manifest is not one the Writer writes";
            refusedPatch("patch-base-blob", "a base that is a blob, not a manifest", withBase(encodeBeast2PagedFor(TableType)(table.before)), notAManifest);
            refusedPatch("patch-base-not-beast2", "a base that is no beast2", withBase(new TextEncoder().encode("id,name\n1,a\n")), notAManifest);
            refusedPatch("patch-base-array", "a base that is an Array's manifest", withBase(array.get("rows.beast2")!), notAManifest);
            refusedPatch("patch-base-level", "a base that is a manifest of manifests", withBase(encodeCollectionManifest({ ...base, level: 1n })), notAManifest);
            refusedPatch("patch-base-rule", "a base cut under another rule", withBase(encodeCollectionManifest({ ...base, rule: "cdc/keyed/other" })), "the base is cut under another rule than the Writer's");
            refusedPatch("patch-base-header", "a base under another header", withBase(encodeCollectionManifest({ ...base, header: sha256Hex(new Uint8Array([1, 2, 3])) })), "the base is under another header than the Writer's");
            refusedPatch("patch-base-count-zero", "a manifest entry of no elements", withEntries((all) => all.map((entry, i) => i === 2 ? { ...entry, count: 0n } : entry)), malformed);
            refusedPatch("patch-base-hash-name", "a manifest entry named by no hash", withEntries((all) => all.map((entry, i) => i === 2 ? { ...entry, hash: "../../ops" } : entry)), malformed);
            refusedPatch("patch-base-hash-upper", "a manifest entry named in upper case", withEntries((all) => all.map((entry, i) => i === 2 ? { ...entry, hash: entry.hash.toUpperCase() } : entry)), malformed);
            refusedPatch("patch-base-fences-unordered", "fences out of key order", withEntries((all) => [all[1]!, all[0]!, ...all.slice(2)]), malformed);
            refusedPatch("patch-base-fence-twice", "a fence twice", withEntries((all) => [all[0]!, ...all]), malformed);
            refusedPatch("patch-base-fence-no-key", "a fence that is no key", withEntries((all) => all.map((entry, i) => i === 2 ? { ...entry, fence: new Uint8Array([0xff, 0xff, 0xff]) } : entry)), malformed);

            // A segment that does not hold the bytes it is named for.
            const entry = base.entries[at]!;
            const segment = files().get(segmentFile(entry))!;
            const other = files().get(segmentFile(base.entries[at + 3]!))!;
            const flipped = segment.slice();
            flipped[flipped.length - 40]! ^= 0x01;
            const misnamed = `segment ${entry.hash} of the base does not hold the bytes it is named for`;
            refusedPatch("patch-segment-flipped", "a segment with one bit changed", files().set(segmentFile(entry), flipped), misnamed);
            refusedPatch("patch-segment-truncated", "a segment cut short", files().set(segmentFile(entry), segment.subarray(0, segment.length - 7)), misnamed);
            refusedPatch("patch-segment-swapped", "another segment's bytes under a segment's name", files().set(segmentFile(entry), other), misnamed);
            refusedPatch("patch-segment-empty", "an empty file under a segment's name", files().set(segmentFile(entry), new Uint8Array(0)), misnamed);

            // The bytes it is named for, which are not the segment its entry
            // describes.
            const misdescribed = "a segment of the base is not the segment its manifest entry describes";
            const named = (bytes: Uint8Array): { hash: string; bytes: bigint } => ({ hash: sha256Hex(bytes), bytes: BigInt(bytes.length) });
            /** The table, with the entry at `at` changed and the files given
             *  beside its segments. */
            const described = (change: Partial<CollectionManifest["entries"][number]>, extra: Uint8Array[] = [], ops: SortedMap<string, unknown> = good): Map<string, Uint8Array> => {
                const staged = files(ops).set(ONE.base, encodeCollectionManifest({ ...base, entries: base.entries.map((held, i) => i === at ? { ...held, ...change } : held) }));
                for (const bytes of extra) staged.set(segmentFile({ hash: sha256Hex(bytes) }), bytes);
                return staged;
            };
            /** Segments written as given: the element writer takes encoded
             *  elements in whatever order they come. */
            const crafted = (type: EastType, elements: (readonly [Uint8Array, number])[]): Uint8Array => {
                const out: Uint8Array[] = [];
                const writer = new Beast2ElementWriter(type, { segment: (made) => { out.push(made.blob); } });
                for (const [bytes, keyLength] of elements) writer.addEncoded(bytes, keyLength);
                writer.finish();
                assert.equal(out.length, 1, "one segment");
                return out[0]!;
            };
            const encodeKey = encodeBeast2FenceFor(StringType);
            const encodeRow = encodeBeast2FenceFor(RowType);
            const pair = (k: string, v: Row): readonly [Uint8Array, number] => {
                const keyBytes = encodeKey(k);
                return [new Uint8Array(Buffer.concat([keyBytes, encodeRow(v)])), keyBytes.length];
            };
            const held = [...decodeBeast2For(TableType)(segment).entries()];
            assert.equal(BigInt(held.length), entry.count);
            assert.deepEqual(crafted(TableType, held.map(([k, v]) => pair(k, v))), segment, "the segment, crafted from its rows, is the Writer's");

            refusedPatch("patch-segment-count", "an entry that says one element more than its segment holds", described({ count: entry.count + 1n }), misdescribed);
            refusedPatch("patch-segment-bytes", "an entry that says one byte more than its segment holds", described({ bytes: entry.bytes + 1n }), misdescribed);
            refusedPatch("patch-segment-fence", "an entry whose fence is not its segment's first key",
                described({ fence: encodeKey(key(2 * firstOf(table, at) - 1)) }), misdescribed);
            const notASegment = encodeBeast2For(TableType)(tableOf(2));
            refusedPatch("patch-segment-not-one", "a blob that is no segment", described({ ...named(notASegment), count: 2n }, [notASegment]), misdescribed);
            const strings = crafted(DictType(StringType, StringType), [[new Uint8Array(Buffer.concat([entry.fence, encodeKey("x")])), entry.fence.length]]);
            refusedPatch("patch-segment-type", "a segment of another type", described({ ...named(strings), count: 1n }, [strings]), misdescribed);
            // Its rows but the last, and then a key past the next segment's fence.
            const past = key(2 * firstOf(table, at + 1) + 1);
            const overrun = crafted(TableType, [...held.slice(0, -1).map(([k, v]) => pair(k, v)), pair(past, row(0))]);
            refusedPatch("patch-segment-overrun", "a segment that holds a key past the next segment's fence", described(named(overrun), [overrun]), misdescribed);
            // Two neighbouring rows the other way round, far from an op.
            const swap = held.length - 8;
            const unordered = crafted(TableType, [...held.slice(0, swap), held[swap + 1]!, held[swap]!, ...held.slice(swap + 2)].map(([k, v]) => pair(k, v)));
            refusedPatch("patch-segment-unordered", "a segment whose keys do not ascend", described(named(unordered), [unordered]), misdescribed);
            // And a delete of the row out of its place: refused as the
            // segment's, never answered as a key that is not there.
            const [lostKey, lostRow] = held[swap]!;
            refusedPatch("patch-segment-unordered-conflict", "a delete of a key its segment holds out of place: the segment's, not a conflict",
                described(named(unordered), [unordered], new SortedMap([[lostKey, variant("delete", lostRow)]], stringOrder)), misdescribed);
            const twice = crafted(TableType, [...held.slice(0, swap), held[swap]!, ...held.slice(swap)].map(([k, v]) => pair(k, v)));
            refusedPatch("patch-segment-key-twice", "a segment that holds a key twice", described({ ...named(twice), count: entry.count + 1n }, [twice]), misdescribed);

            // Elements that alias one another: two pairs encoded under one
            // table of definitions, the second naming the array the first
            // defined, where each must be whole on its own.
            const ListsType = DictType(StringType, ArrayType(IntegerType));
            const encodeList = buildV5Encoder(toEastTypeValue(ArrayType(IntegerType)));
            const context = createV5EncodeContext(null, true);
            context.containerCount = 1;
            const shared = [1n, 2n, 3n];
            const writer = new BufferWriter();
            const aliasing = [key(1), key(2)].map((k) => {
                const start = writer.size;
                const keyBytes = encodeKey(k);
                writer.writeBytes(keyBytes);
                encodeList(shared, writer, context);
                return [writer.toUint8Array().slice(start), keyBytes.length] as const;
            });
            assert.ok(aliasing[1]![0].length < aliasing[0]![0].length, "the second pair refers to the first's array");
            const aliased = crafted(ListsType, aliasing);
            /** A Dict of the keys 1 and 2, its one segment the one given in
             *  place of the Writer's, and an insert at a key past both: a job
             *  that reads the segment and names neither of its pairs. */
            const standIn = (type: EastType, values: readonly [unknown, unknown], inserted: unknown, bytes: Uint8Array): Map<string, Uint8Array> => {
                const staged = whole(type, new SortedMap([[key(1), values[0]], [key(2), values[1]]] as [string, unknown][], stringOrder), new SortedMap([[key(9), variant("insert", inserted)]], stringOrder));
                const manifest = decodeCollectionManifest(staged.get(ONE.base)!);
                assert.equal(manifest.entries.length, 1);
                staged.set(ONE.base, encodeCollectionManifest({ ...manifest, entries: [{ ...manifest.entries[0]!, ...named(bytes) }] }));
                staged.set(segmentFile({ hash: sha256Hex(bytes) }), bytes);
                return staged;
            };
            refusedPatch("patch-segment-aliased", "a segment whose elements alias one another", standIn(ListsType, [shared, shared], [9n], aliased), misdescribed);

            // An element that decodes, and is not the bytes the Writer writes
            // for it. A patch passes an element no op names on as the bytes it
            // is stored in, so it holds each to the Writer's bytes: a segment
            // with one that is not is no segment of the collection, whichever
            // of its elements the ops name.
            const joined = (...parts: Uint8Array[]): Uint8Array => new Uint8Array(Buffer.concat(parts));
            /** A varint in a byte more than it needs: its value, read by a
             *  decoder, and never written so. */
            const padded = (bytes: Uint8Array): Uint8Array => {
                const out = new Uint8Array(bytes.length + 1);
                out.set(bytes);
                out[bytes.length - 1]! |= 0x80;
                return out;
            };
            // A row of the table's segment, far from the op that lands in it.
            const [oddKey, oddRow] = held[swap]!;
            const oddKeyBytes = encodeKey(oddKey);
            const idBytes = encodeBeast2FenceFor(IntegerType)(oddRow.id);
            const nameBytes = encodeKey(oddRow.name);
            assert.ok(oddKeyBytes[0]! < 0x80 && nameBytes[0]! < 0x80, "each String's length is one byte");
            assert.deepEqual(joined(oddKeyBytes, idBytes, nameBytes), pair(oddKey, oddRow)[0], "the row, written by hand, is the Writer's");
            /** The table's segment with that row as the bytes given. */
            const withRow = (bytes: Uint8Array, keyLength: number): Uint8Array =>
                crafted(TableType, held.map(([k, v], i) => i === swap ? [bytes, keyLength] as const : pair(k, v)));
            const paddedKey = joined(padded(oddKeyBytes.subarray(0, 1)), oddKeyBytes.subarray(1));
            const rowsNotWriters: [tag: string, holding: string, segment: Uint8Array][] = [
                ["integer", "an Integer in a byte more than it needs", withRow(joined(oddKeyBytes, padded(idBytes), nameBytes), oddKeyBytes.length)],
                ["string-length", "a String's length in a byte more than it needs", withRow(joined(oddKeyBytes, idBytes, padded(nameBytes.subarray(0, 1)), nameBytes.subarray(1)), oddKeyBytes.length)],
                ["utf8", "a String that is not well-formed UTF-8", withRow(joined(oddKeyBytes, idBytes, new Uint8Array([0x02, 0xc0, 0x80])), oddKeyBytes.length)],
                ["key", "a key's length in a byte more than it needs", withRow(joined(paddedKey, idBytes, nameBytes), paddedKey.length)],
            ];
            for (const [tag, holding, bytes] of rowsNotWriters) {
                refusedPatch(`patch-segment-not-writers-${tag}`, `a segment holding ${holding}, which decodes and is not the Writer's bytes`, described(named(bytes), [bytes]), misdescribed);
            }
            // The same of values of other types: each a Dict of two pairs, the
            // second's value as a decoder reads it and the Writer never writes it.
            const zigzag = (n: bigint): Uint8Array => {
                const out = new BufferWriter();
                out.writeZigzag(n);
                return out.toUint8Array().slice();
            };
            const valuesNotWriters: [tag: string, holding: string, valueType: EastType, values: readonly [unknown, unknown], inserted: unknown, second: Uint8Array][] = [
                // [1, 2, 3] as a run of one and a run of two.
                ["runs", "an Array in two runs", ArrayType(IntegerType), [shared, shared], [9n], new Uint8Array([0x00, 0x01, 0x02, 0x02, 0x04, 0x06, 0x00])],
                ["nan", "the negative NaN", FloatType, [1.5, NaN], 2.5, new Uint8Array([0, 0, 0, 0, 0, 0, 0xf8, 0xff])],
                // A millisecond past the last date a Date holds.
                ["datetime", "a DateTime no Date holds", DateTimeType, [new Date(0), new Date(1)], new Date(5), zigzag(8_640_000_000_000_001n)],
            ];
            for (const [tag, holding, valueType, values, inserted, second] of valuesNotWriters) {
                const type = DictType(StringType, valueType);
                const encodeValue = encodeBeast2FenceFor(valueType);
                const [k1, k2] = [encodeKey(key(1)), encodeKey(key(2))];
                const first = [joined(k1, encodeValue(values[0])), k1.length] as const;
                // The pairs written by hand are the Writer's, but for the one.
                const own = whole(type, new SortedMap([[key(1), values[0]], [key(2), values[1]]] as [string, unknown][], stringOrder), new SortedMap(undefined, stringOrder));
                assert.deepEqual(crafted(type, [first, [joined(k2, encodeValue(values[1])), k2.length]]),
                    own.get(segmentFile(decodeCollectionManifest(own.get(ONE.base)!).entries[0]!)), `${tag}: the segment, crafted from its pairs, is the Writer's`);
                const bytes = crafted(type, [first, [joined(k2, second), k2.length]]);
                refusedPatch(`patch-segment-not-writers-${tag}`, `a segment holding ${holding}, which decodes and is not the Writer's bytes`, standIn(type, values, inserted, bytes), misdescribed);
            }

            // A job holds both a refused op and a bad segment: whichever comes
            // first in key order.
            const corrupt = (staged: Map<string, Uint8Array>, s: number): Map<string, Uint8Array> => {
                const bytes = staged.get(segmentFile(base.entries[s]!))!.slice();
                bytes[bytes.length - 40]! ^= 0x01;
                return staged.set(segmentFile(base.entries[s]!), bytes);
            };
            const conflictFirst = tableOps(table, [[insideOf(table, late), "delete"]], [[key(2 * insideOf(table, early)), newRow("held")]]);
            unwritten("patch-conflict-before-segment", "a conflict at a key before a bad segment: the conflict", corrupt(files(conflictFirst), late),
                variant("conflict", { job: 0n, message: conflictOf(TableType, table.before, conflictFirst), locations: [] }));
            const conflictLast = tableOps(table, [[insideOf(table, early), "delete"]], [[key(2 * insideOf(table, late)), newRow("held")]]);
            refusedPatch("patch-segment-before-conflict", "a bad segment at a key before a conflict: the segment", corrupt(files(conflictLast), early),
                `segment ${base.entries[early]!.hash} of the base does not hold the bytes it is named for`);

            // A unit that names platforms.
            const platforms = files();
            platforms.set("unit.beast2", patchUnit([ONE], { platforms: ["pkg"] }));
            unwritten("patch-platforms", "a patch unit that names platforms", platforms,
                variant("failed", { message: "exec: patch: a patch calls no platform function, and its unit names platforms", locations: [] }));
            // Refused before its step is begun.
            cases.at(-1)!.unchanged = [];
        });

        test("an operation that makes an element longer than one may be, and a longer change that makes none", () => {
            const TextsType = DictType(StringType, StringType);
            const TextOp = dictPatchOpsType(StringType);
            const textDiff = diffFor(StringType) as (x: string, y: string) => unknown;
            // With its key's two bytes and its length's four, a byte too many.
            const longer = "x".repeat(ELEMENT_MAX_BYTES + 1 - 6);
            const refusal = `beast2: the element at key "k" holds 67108865 bytes, more than the 67108864 one may`;
            const short = new SortedMap([["a", "1"], ["k", "2"]] as [string, string][], stringOrder);
            refusedPatch("patch-longer-update", "an update that makes a row longer than one may be", whole(TextsType, short, new SortedMap([["k", variant("update", textDiff("2", longer))]], stringOrder)), refusal);
            refusedPatch("patch-longer-insert", "an insert of a row longer than one may be", whole(TextsType, new SortedMap([["a", "1"]] as [string, string][], stringOrder), new SortedMap([["k", variant("insert", longer)]], stringOrder)), refusal);

            // Both rows are within the limit, and the change that says both is
            // not: the program that makes it says that it emits changes.
            const half = 40 * 1024 * 1024;
            const before = new SortedMap([["a", "1"], ["k", "x".repeat(half)], ["m", "3"]] as [string, string][], stringOrder);
            const replacing = East.function([TextsType, FunctionType([StringType, TextOp], NullType)], NullType, ($, texts, emit) => {
                $(emit("k", variant("update", variant("replace", { before: texts.get("k"), after: East.value("y").repeat(BigInt(half)) }))));
            }).toIR();
            const files = new Map<string, Uint8Array>([["program.beast2", encodeEastIR(replacing)]]);
            const base = addBase(files, ONE.base, TextsType, before);
            files.set("unit.beast2", encodeUnit({
                work: variant("steps", [
                    variant("run", { program: "program.beast2", inputs: [ONE.base], output: variant("changes", { dir: "ops", merge: none }), decode: variant("lazy", null) }),
                    patchStep([{ ...ONE, ops: "ops/0.beast2" }]),
                ]),
                platforms: [],
                threads: 1n,
                fetch: false,
                result: "result.beast2",
            }));
            const emitted = emissionsOf(replacing, [before], true) as [string, unknown][];
            assert.ok(encodeBeast2FenceFor(TextOp)(emitted[0]![1] as never).length > ELEMENT_MAX_BYTES, "the change is longer than an element may be");
            const out = new Map<string, Uint8Array>();
            addPart(out, "ops", opsTypeOf(TextsType), emitted, { anyLength: true });
            const after = new Map<string, Uint8Array>();
            addManifest(after, ONE.output, TextsType, new SortedMap([...before, ["k", "y".repeat(half)]] as [string, string][], stringOrder).entries());
            const held = new Set([base.header, ...base.entries.map((entry) => entry.hash)].map((hash) => `${ONE.output}.segments/${hash}.beast2`));
            cases.push({
                dir: "steps-patch-longer-change",
                files,
                expected: {
                    name: "a change longer than an element may be, emitted and applied by the step after it",
                    outcome: variant("ok", null),
                    outputs: [...out, ...[...after].filter(([path]) => !held.has(path))].map(([path, bytes]) => ({ path, bytes })),
                    absent: [...held],
                },
                unchanged: [[], []],
            });
        });

        describe("an arm of a delta", () => {
            // A delta as a record's is: an arm for each collection a write
            // changes, and the cases that refuse the write. The record's rows are
            // of three sources, told apart by their key's case. It has an index
            // of its rows under their sites, and each site's totals: kept for
            // each source, and for all of them together. `names` is a collection
            // whose keys name no source.
            const RowKey = VariantType({ erp: StringType, own: IntegerType, web: StringType });
            const SOURCES = ["erp", "own", "web"] as const;
            type Source = typeof SOURCES[number];
            const SiteRowType = StructType({ site: StringType, ms: IntegerType, note: StringType });
            const EntryKey = StructType({ ik: StringType, k: RowKey });
            const TotalKey = StructType({ ik: StringType, k: NullType });
            const TotalsOf = StructType({ count: IntegerType, ms: IntegerType });
            const RowsType = DictType(RowKey, SiteRowType);
            const EntriesType = DictType(EntryKey, NullType);
            const SiteTotalsType = DictType(TotalKey, TotalsOf);
            const DeltaKey = VariantType({
                $conflict: StringType, $external: StringType,
                by_site: EntryKey, names: StringType, primary: RowKey, time: StructType({ ik: StringType, k: StringType }),
            });
            const DeltaOp = VariantType({
                $conflict: NullType, $external: NullType,
                by_site: dictPatchOpsType(NullType), names: setPatchOpsType(StringType), primary: dictPatchOpsType(SiteRowType), time: VariantType({ add: TotalsOf }),
            });
            const DeltaType = DictType(DeltaKey, DeltaOp);
            type SiteRow = ValueTypeOf<typeof SiteRowType>;
            type RowId = ValueTypeOf<typeof RowKey>;
            type TotalId = ValueTypeOf<typeof TotalKey>;
            type DeltaId = ValueTypeOf<typeof DeltaKey>;
            type Rows = SortedMap<RowId, SiteRow>;
            type SiteTotals = SortedMap<TotalId, ValueTypeOf<typeof TotalsOf>>;
            type Delta = SortedMap<DeltaId, unknown>;

            /** Adds a change to a site's totals: a site left with no row has
             *  none. */
            const addTotals = East.function([TotalKey, OptionType(TotalsOf), TotalsOf], OptionType(TotalsOf), ($, key, held, change) => {
                const before = $.const(held.match({ none: (_$) => East.value({ count: 0n, ms: 0n }, TotalsOf), some: (_$, totals) => totals }));
                const count = $.const(before.count.add(change.count));
                $.if(count.lessThan(0n), ($) => {
                    $.error(East.str`fewer than no rows at ${key.ik}`);
                });
                $.if(count.equals(0n), ($) => {
                    $.return(none);
                });
                return some({ count, ms: before.ms.add(change.ms) });
            }).toIR();

            const rowsOf = (entries: Iterable<[RowId, SiteRow]>): Rows => new SortedMap(entries, compareFor(RowKey));
            const ofSource = (rows: Rows, source: Source): Rows => rowsOf([...rows].filter(([k]) => k.type === source));
            /** The index of some rows under their sites. */
            const entriesOf = (rows: Rows): SortedMap<ValueTypeOf<typeof EntryKey>, null> =>
                new SortedMap([...rows].map(([k, row]): [ValueTypeOf<typeof EntryKey>, null] => [{ ik: row.site, k }, null]), compareFor(EntryKey));
            const noTotals = (): SiteTotals => new SortedMap(undefined, compareFor(TotalKey));
            /** Each site's totals over some rows. */
            const totalsOf = (rows: Rows): SiteTotals => {
                const totals = noTotals();
                for (const row of rows.values()) {
                    const at = { ik: row.site, k: null };
                    const held = totals.get(at) ?? { count: 0n, ms: 0n };
                    totals.set(at, { count: held.count + 1n, ms: held.ms + row.ms });
                }
                return totals;
            };
            /** What takes one set of totals to another: each site's difference,
             *  where there is one. */
            const totalsBetween = (before: SiteTotals, after: SiteTotals): SiteTotals => {
                const changes = noTotals();
                for (const at of [...before.keys(), ...after.keys()]) {
                    const [a, b] = [before.get(at) ?? { count: 0n, ms: 0n }, after.get(at) ?? { count: 0n, ms: 0n }];
                    if (a.count !== b.count || a.ms !== b.ms) changes.set(at, { count: b.count - a.count, ms: b.ms - a.ms });
                }
                return changes;
            };

            const newDelta = (entries?: Iterable<[DeltaId, unknown]>): Delta => new SortedMap(entries, compareFor(DeltaKey));
            const fold = { program: addTotals, changes: SiteTotalsType };
            /** The write that takes the record's rows from `before` to `after`:
             *  its delta, and the jobs that apply it — to each source's part of
             *  each collection, and last to the totals of all the sources. */
            const writeOf = (before: Rows, after: Rows): { jobs: Job[]; delta: Delta } => {
                const delta = newDelta();
                const jobs: Job[] = [];
                for (const source of SOURCES) {
                    const held = entriesOf(ofSource(before, source));
                    const ops = opsBetween(EntriesType, held, entriesOf(ofSource(after, source)));
                    for (const [k, op] of ops) delta.set(variant("by_site", k), variant("by_site", op));
                    jobs.push({ type: EntriesType, before: held, ops, from: { arm: "by_site", source } });
                }
                for (const source of SOURCES) {
                    const held = ofSource(before, source);
                    const ops = opsBetween(RowsType, held, ofSource(after, source));
                    for (const [k, op] of ops) delta.set(variant("primary", k), variant("primary", op));
                    jobs.push({ type: RowsType, before: held, ops, from: { arm: "primary", source } });
                }
                for (const source of SOURCES) {
                    const held = totalsOf(ofSource(before, source));
                    const ops = totalsBetween(held, totalsOf(ofSource(after, source)));
                    for (const [k, change] of ops) delta.set(variant("time", { ik: k.ik, k: source }), variant("time", variant("add", change)));
                    jobs.push({ type: SiteTotalsType, before: held, ops, fold, from: { arm: "time", source } });
                }
                const held = totalsOf(before);
                jobs.push({ type: SiteTotalsType, before: held, ops: totalsBetween(held, totalsOf(after)), fold, from: { arm: "time", sum: true } });
                return { jobs, delta };
            };
            const deltaFiles = (delta: Delta, path = DELTA): Map<string, Uint8Array> => {
                const files = new Map<string, Uint8Array>();
                addManifest(files, path, DeltaType, delta.entries());
                return files;
            };

            /** The key of a source's row `i`. */
            const rowKeyOf = (source: Source, i: number): RowId => {
                switch (source) {
                    case "erp": return variant("erp", `erp-${key(i)}`);
                    case "own": return variant("own", BigInt(i));
                    case "web": return variant("web", `web-${key(i)}`);
                }
            };
            /** A key just after another's, of its source. */
            const keyAfter = (k: RowId): RowId => {
                switch (k.type) {
                    case "erp": return variant("erp", `${k.value}+`);
                    case "own": return variant("own", k.value + 1n);
                    case "web": return variant("web", `${k.value}+`);
                }
            };
            /** A record of this many rows of each source, over 300 sites. */
            const recordOf = (sizes: Record<Source, number>, next: () => number): Rows => rowsOf(SOURCES.flatMap((source) =>
                Array.from({ length: sizes[source] }, (_, i): [RowId, SiteRow] => [rowKeyOf(source, 2 * i), { site: `site-${next() % 300}`, ms: BigInt(next() % 100_000), note: `row ${i}` }])));
            /** The rows once one in `every` of the sources named is deleted,
             *  moved to another site, given another note, or followed by a new
             *  one. */
            const editedRows = (rows: Rows, sources: readonly Source[], every: number, next: () => number): Rows => {
                const after = rowsOf(rows);
                for (const [k, row] of rows) {
                    if (!sources.includes(k.type) || next() % every !== 0) continue;
                    switch (next() % 4) {
                        case 0: after.delete(k); break;
                        case 1: after.set(k, { ...row, site: `site-${next() % 300}` }); break;
                        case 2: after.set(k, { ...row, note: `${row.note}!` }); break;
                        default: after.set(keyAfter(k), { site: `site-${next() % 300}`, ms: BigInt(next() % 100_000), note: "new" });
                    }
                }
                return after;
            };
            const record = recordOf({ erp: 6_000, own: 3_000, web: 4_000 }, rng(0xde17a));

            test("each source's changes to each collection, and their sum", () => {
                const every = writeOf(record, editedRows(record, SOURCES, 3, rng(1)));
                assert.ok(decodeCollectionManifest(deltaFiles(every.delta).get(DELTA)!).entries.length > 3, "the delta spans segments");
                assert.equal(every.jobs.length, 10);
                assert.ok(every.jobs.every((job) => job.ops.size > 0), "every job has changes to apply");
                patched("patch-delta", "a write of three sources' rows: each source's part of each collection, and the totals of all", every.jobs, { delta: deltaFiles(every.delta) });
                patched("patch-delta-threads-4", "a write of three sources' rows, on four threads", every.jobs, { delta: deltaFiles(every.delta), threads: 4n });
                const own = writeOf(record, editedRows(record, ["own"], 400, rng(2)));
                patched("patch-delta-one-source", "a write of one source's rows: the other sources' collections are unchanged, and not read", own.jobs, { delta: deltaFiles(own.delta) });
                patched("patch-delta-fetch", "a write of one source's rows, of a host that places segments as they are read", own.jobs, { delta: deltaFiles(own.delta), fetch: true });
                const nothing = writeOf(record, record);
                patched("patch-delta-empty", "a delta that holds no change: every job is unchanged", nothing.jobs, { delta: deltaFiles(nothing.delta) });
            });

            test("the changes of an arm whose keys are not asked for a source", () => {
                const after = editedRows(record, SOURCES, 50, rng(3));
                const names = new SortedSet(Array.from({ length: 5_000 }, (_, i) => key(2 * i)), stringOrder);
                const renamed = new SortedSet([...names].filter((_, i) => i % 7 !== 0).concat("a", "z"), stringOrder);
                const changes: [string, EastType, unknown, unknown][] = [
                    ["by_site", EntriesType, entriesOf(record), entriesOf(after)],
                    ["names", NamesType, names, renamed],
                    ["primary", RowsType, record, after],
                ];
                const delta = newDelta();
                const jobs = changes.map(([arm, type, held, becomes]): Job => {
                    const ops = opsBetween(type, held, becomes);
                    for (const [k, op] of ops) delta.set(variant(arm, k) as DeltaId, variant(arm, op));
                    return { type, before: held, ops, from: { arm } };
                });
                patched("patch-delta-arms", "three collections' changes, a Set's among them, each an arm whole", jobs, { delta: deltaFiles(delta) });
            });

            test("an arm whose keys end in a String that no job asks for as a source", () => {
                // A record of one source, whose rows are under String keys: its
                // index's entries end in the row's key, and so do the keys of the
                // index a job patches.
                const PlainEntry = StructType({ ik: StringType, k: StringType });
                const PlainEntries = DictType(PlainEntry, NullType);
                const PlainDelta = DictType(VariantType({ by_name: PlainEntry, primary: StringType }), VariantType({ by_name: dictPatchOpsType(NullType), primary: dictPatchOpsType(RowType) }));
                type PlainId = ValueTypeOf<typeof PlainDelta.key>;
                const named = (rows: SortedMap<string, Row>): SortedMap<ValueTypeOf<typeof PlainEntry>, null> =>
                    new SortedMap([...rows].map(([k, held]): [ValueTypeOf<typeof PlainEntry>, null] => [{ ik: `${held.name.length}`, k }, null]), compareFor(PlainEntry));
                const before = tableOf(4_000);
                const after = new SortedMap([...before].filter((_, i) => i % 5 !== 0).concat([["z", { id: -1n, name: "the last" }]]), stringOrder);
                const delta = new SortedMap<PlainId, unknown>(undefined, compareFor(PlainDelta.key));
                const changes: [string, EastType, unknown, unknown][] = [["by_name", PlainEntries, named(before), named(after)], ["primary", TableType, before, after]];
                const jobs = changes.map(([arm, type, held, becomes]): Job => {
                    const ops = opsBetween(type, held, becomes);
                    for (const [k, op] of ops) delta.set(variant(arm, k) as PlainId, variant(arm, op));
                    return { type, before: held, ops, from: { arm } };
                });
                const files = new Map<string, Uint8Array>();
                addManifest(files, DELTA, PlainDelta, delta.entries());
                patched("patch-delta-entry-keys", "an index's changes under its rows' String keys: the keys as they stand", jobs, { delta: files });
            });

            const largest = 2n ** 63n - 1n;
            const rowAt = (source: Source, i: number, site: string, ms: bigint): [RowId, SiteRow] => [rowKeyOf(source, i), { site, ms, note: "" }];

            test("sums that cancel, that pass an Integer on the way, and that come to one past it", () => {
                // A row of each of two sites, each gone from one source and come
                // to the other.
                const swapped = writeOf(rowsOf([rowAt("erp", 1, "x", 5n), rowAt("web", 1, "y", 7n)]), rowsOf([rowAt("web", 2, "x", 5n), rowAt("erp", 2, "y", 7n)]));
                assert.equal(swapped.jobs.at(-1)!.ops.size, 0);
                patched("patch-delta-sum-cancels", "changes of two sources that come to nothing together: the totals of all are unchanged", swapped.jobs, { delta: deltaFiles(swapped.delta) });
                const partly = writeOf(rowsOf([rowAt("erp", 1, "x", 5n), rowAt("web", 1, "y", 7n)]), rowsOf([rowAt("web", 2, "x", 5n), rowAt("erp", 2, "y", 8n)]));
                assert.equal(partly.jobs.at(-1)!.ops.size, 1);
                patched("patch-delta-sum-cancels-one", "changes of two sources that come to nothing at one of two sites", partly.jobs, { delta: deltaFiles(partly.delta) });

                const beside = rowAt("web", 1, "x", 0n);
                const over = writeOf(rowsOf([beside]), rowsOf([rowAt("erp", 1, "x", largest), rowAt("own", 1, "x", 5n), rowAt("web", 1, "x", -10n)]));
                patched("patch-delta-sum-passes", "a sum past the largest Integer until its last source's change", over.jobs, { delta: deltaFiles(over.delta) });

                const past = writeOf(rowsOf([beside]), rowsOf([rowAt("erp", 1, "x", largest), rowAt("own", 1, "x", 5n), beside]));
                const staged = stage(past.jobs.slice(0, -1));
                addBase(staged.files, "base-9.beast2", SiteTotalsType, totalsOf(rowsOf([beside])));
                staged.files.set("fold-9.beast2", encodeEastIR(addTotals));
                for (const [path, bytes] of deltaFiles(past.delta)) staged.files.set(path, bytes);
                staged.files.set("unit.beast2", patchUnit([...staged.jobs, { base: "base-9.beast2", ops: armOf({ arm: "time", sum: true }), fold: "fold-9.beast2", output: "out-9.beast2" }]));
                unwritten("patch-delta-sum-past", "a sum no Integer holds: the conflict of the job that adds it", staged.files,
                    variant("conflict", { job: 9n, message: `the ms of the changes under ${printFor(TotalKey)({ ik: "x", k: null })} come to ${largest + 5n}, which no Integer holds`, locations: [] }),
                    Array.from({ length: 10 }, (_, j) => `out-${j}.beast2`));
            });

            test("the totals of all applied alone", () => {
                // Their job reads the segments its arm may lie in, by the
                // delta's fences, and the others are not there.
                const write = writeOf(record, editedRows(record, SOURCES, 3, rng(4)));
                const files = deltaFiles(write.delta);
                const { entries } = decodeCollectionManifest(files.get(DELTA)!);
                const arms = entries.map((entry) => (decodeBeast2FenceFor(DeltaKey)(entry.fence) as DeltaId).type);
                let left = 0;
                entries.forEach((entry, i) => {
                    if (i + 1 < entries.length && stringOrder(arms[i + 1]!, "time") < 0) {
                        files.delete(`${DELTA}.segments/${entry.hash}.beast2`);
                        left++;
                    }
                });
                assert.ok(left > 1 && left < entries.length, `${left} of ${entries.length} segments left out`);
                patched("patch-delta-sum-alone", "a job that sums applied alone: the changes of the other arms are not its unit's to take", [write.jobs.at(-1)!], { delta: files });
            });

            const small = recordOf({ erp: 40, own: 30, web: 20 }, rng(5));
            const smallWrite = writeOf(small, editedRows(small, SOURCES, 2, rng(6)));
            test("a source no change is of, two deltas, and operations in a file beside them", () => {
                // Any text may be a source of keys that end in a String.
                const other: Job = { type: SiteTotalsType, before: totalsOf(small), ops: noTotals(), fold, from: { arm: "time", source: "crm" } };
                patched("patch-delta-source-of-none", "a source, named by text, that no change is of: unchanged", [other, ...smallWrite.jobs], { delta: deltaFiles(smallWrite.delta) });
                const more = writeOf(small, editedRows(small, ["web"], 2, rng(7)));
                assert.ok(more.delta.size > 0);
                const inAnother = more.jobs.map((job): Job => ({ ...job, from: { ...job.from!, delta: "more/0.beast2" } }));
                const inFile = onTable(tableOps(table, [[insideOf(table, 1), "update"]]));
                patched("patch-delta-two", "jobs of two deltas, and one whose operations are in a file between them", [...smallWrite.jobs, inFile, ...inAnother],
                    { delta: new Map([...deltaFiles(smallWrite.delta), ...deltaFiles(more.delta, "more/0.beast2")]) });
            });

            /** The jobs of a write as a unit names them, with nothing staged. */
            const namedJobs = (jobs: Job[]): UnitJob[] => jobs.map((job, j) => ({ base: `base-${j}.beast2`, ops: armOf(job.from!), fold: job.fold === undefined ? null : `fold-${j}.beast2`, output: `out-${j}.beast2` }));

            test("a delta that refuses the write", () => {
                // No base and no fold is staged: nothing of a job is read.
                type Refusal = ["$conflict" | "$external", string];
                const refusing = (dir: string, name: string, texts: Refusal[], refusal: { case: string; message: string }, changes: Delta = smallWrite.delta): void => {
                    const files = deltaFiles(newDelta([...changes, ...texts.map(([c, text]): [DeltaId, unknown] => [c === "$conflict" ? variant("$conflict", text) : variant("$external", text), variant(c, null)])]));
                    const jobs = namedJobs(smallWrite.jobs);
                    files.set("unit.beast2", patchUnit(jobs));
                    unwritten(dir, name, files, variant("refused", refusal), jobs.map((job) => job.output));
                };
                refusing("patch-delta-refused", "a delta that holds a conflict beside its changes", [["$conflict", "row 7 is not as it was"]], { case: "$conflict", message: "row 7 is not as it was" });
                refusing("patch-delta-refused-alone", "a delta that holds a conflict and no change", [["$conflict", "stale"]], { case: "$conflict", message: "stale" }, newDelta());
                refusing("patch-delta-refused-several", "a delta of several conflicts: the first in key order", [["$conflict", "b"], ["$conflict", "a"], ["$conflict", "c"]], { case: "$conflict", message: "a" });
                refusing("patch-delta-refused-both", "a delta of two refusing cases: the last case's first", [["$external", "z"], ["$conflict", "a"], ["$external", "y"]], { case: "$external", message: "y" });
                refusing("patch-delta-refused-many", "a delta of thousands of conflicts, over segments, and one of the case after",
                    [...Array.from({ length: 5_000 }, (_, i): Refusal => ["$conflict", key(i)]), ["$external", "no"]], { case: "$external", message: "no" });
            });

            test("a change no job takes, and one two take", () => {
                const outputs = Array.from({ length: 10 }, (_, j) => `out-${j}.beast2`);
                const taking = (dir: string, name: string, jobs: Job[], delta: Delta, message: string): void => {
                    const staged = stage(jobs);
                    for (const [path, bytes] of deltaFiles(delta)) staged.files.set(path, bytes);
                    staged.files.set("unit.beast2", patchUnit(staged.jobs));
                    unwritten(dir, name, staged.files, variant("failed", { message, locations: [] }), outputs);
                };
                const web = [...smallWrite.delta.keys()].find((k) => k.type === "by_site" && k.value.k.type === "web")!;
                taking("patch-delta-untaken-source", "changes of a source no job takes", smallWrite.jobs.filter((job) => job.from!.source !== "web"), smallWrite.delta,
                    `patch: no job takes the delta's change under ${printFor(DeltaKey)(web)}`);
                const named = newDelta([...smallWrite.delta, [variant("names", "x"), variant("names", variant("insert", null))]]);
                taking("patch-delta-untaken-arm", "a change of an arm no job takes", smallWrite.jobs, named, `patch: no job takes the delta's change under ${printFor(DeltaKey)(variant("names", "x"))}`);
                // Two jobs over one source, and one over a source and the arm whole.
                taking("patch-delta-taken-twice", "two jobs that take one source's changes of an arm", [...smallWrite.jobs, smallWrite.jobs[4]!], smallWrite.delta,
                    "patch: job 10: it takes changes of arm 'primary' that job 4 takes");
                taking("patch-delta-taken-whole", "a job that takes an arm whole, after one that takes a source's part of it",
                    [...smallWrite.jobs, { ...smallWrite.jobs[4]!, from: { arm: "primary" } }], smallWrite.delta, "patch: job 10: it takes changes of arm 'primary' that job 3 takes");
            });

            test("a change the collection refuses", () => {
                // Row 0 of the source is not the row the delta deletes.
                const at = 4;
                const held = [...smallWrite.jobs[at]!.before as Rows];
                const [stale] = held.find(([k]) => smallWrite.jobs[at]!.ops.get(k)?.type === "delete")!;
                const now = rowsOf(held.map(([k, row]) => [k, k === stale ? { ...row, ms: row.ms + 1n } : row]));
                const staged = stage(smallWrite.jobs);
                addBase(staged.files, `base-${at}.beast2`, RowsType, now);
                for (const [path, bytes] of deltaFiles(smallWrite.delta)) staged.files.set(path, bytes);
                staged.files.set("unit.beast2", patchUnit(staged.jobs));
                unwritten("patch-delta-conflict", "a delete of a row the source no longer holds so: its job's conflict", staged.files,
                    variant("conflict", { job: BigInt(at), message: conflictOf(RowsType, now, smallWrite.jobs[at]!.ops), locations: [] }), staged.jobs.map((job) => job.output));
            });

            test("a delta, or an arm, that is not one", () => {
                /** A unit of one job over a delta: job 0's refusal of it. */
                const refusedArm = (dir: string, name: string, from: NonNullable<Job["from"]>, message: string, options: { delta?: Map<string, Uint8Array>; fold?: Program; base?: [EastType, unknown] } = {}): void => {
                    const files = new Map<string, Uint8Array>(options.delta ?? deltaFiles(smallWrite.delta));
                    const [type, value] = options.base ?? [RowsType, small];
                    addBase(files, ONE.base, type, value);
                    if (options.fold !== undefined) files.set("fold.beast2", encodeEastIR(options.fold));
                    files.set("unit.beast2", patchUnit([{ ...ONE, ops: armOf(from), fold: options.fold === undefined ? null : "fold.beast2" }]));
                    refusedPatch(dir, name, files, message);
                };
                const notAManifest = "the delta is not a Dict's manifest";
                refusedArm("patch-delta-blob", "a delta in one blob, not a manifest", { arm: "primary" }, notAManifest, { delta: new Map([[DELTA, encodeBeast2PagedFor(DeltaType)(smallWrite.delta as never)]]) });
                refusedArm("patch-delta-not-beast2", "a delta that is no beast2", { arm: "primary" }, notAManifest, { delta: new Map([[DELTA, new TextEncoder().encode("id,name\n1,a\n")]]) });
                const other = (type: EastType, value: Iterable<unknown>): Map<string, Uint8Array> => {
                    const files = new Map<string, Uint8Array>();
                    addManifest(files, DELTA, type, value);
                    return files;
                };
                refusedArm("patch-delta-set", "a delta that is a Set's manifest", { arm: "primary" }, notAManifest, { delta: other(NamesType, new SortedSet(["a"], stringOrder)) });
                refusedArm("patch-delta-keys", "a delta keyed by no variant", { arm: "primary" }, `the delta holds ${printType(TotalsType)}, and a delta is a Dict of variants of the same cases`, { delta: other(TotalsType, new SortedMap([["a", 1n]], stringOrder)) });
                const Uneven = DictType(VariantType({ a: StringType, b: StringType }), VariantType({ a: NullType, c: NullType }));
                refusedArm("patch-delta-cases", "a delta whose operations have other cases than its keys", { arm: "a" }, `the delta holds ${printType(Uneven)}, and a delta is a Dict of variants of the same cases`,
                    { delta: other(Uneven, [[variant("a", "x"), variant("a", null)]]) });
                const Odd = DictType(VariantType({ $odd: IntegerType, primary: StringType }), VariantType({ $odd: NullType, primary: NullType }));
                refusedArm("patch-delta-refusal-type", "a delta whose refusing case holds no String", { arm: "primary" }, "the delta's case '$odd' says why a write is refused, and holds no String", { delta: other(Odd, []) });

                refusedArm("patch-delta-no-arm", "an arm the delta does not have", { arm: "totals" }, "the delta has no arm 'totals'");
                refusedArm("patch-delta-refusing-arm", "a refusing case asked for as an arm", { arm: "$conflict" }, "the delta has no arm '$conflict'");
                refusedArm("patch-delta-no-source", "a source of an arm whose keys name none", { arm: "names", source: "erp" }, "the keys of arm 'names' do not say whose their changes are", { base: [NamesType, new SortedSet(["a"], stringOrder)] });
                refusedArm("patch-delta-unknown-source", "a source no key of the arm can name", { arm: "primary", source: "crm" }, "arm 'primary' has no source 'crm'");
                refusedArm("patch-delta-unknown-entry-source", "a source no entry of the arm can name", { arm: "by_site", source: "crm" }, "arm 'by_site' has no source 'crm'", { base: [EntriesType, entriesOf(small)] });
                const malformedSum = "a sum adds a fold's changes, each a struct of Integers, under keys that end in the String their source is, and names no source";
                const totals: [EastType, unknown] = [SiteTotalsType, totalsOf(small)];
                refusedArm("patch-delta-sum-no-fold", "a sum with no fold", { arm: "time", sum: true }, malformedSum, { base: totals });
                refusedArm("patch-delta-sum-source", "a sum of one source", { arm: "time", source: "erp", sum: true }, malformedSum, { base: totals, fold: addTotals });
                refusedArm("patch-delta-sum-entries", "a sum under keys that name their source by a case", { arm: "by_site", sum: true }, malformedSum, { base: [EntriesType, entriesOf(small)], fold: addTotals });

                refusedArm("patch-delta-other-base", "an arm of another collection than the base", { arm: "primary" }, opsOfAnother(DictType(RowKey, dictPatchOpsType(SiteRowType)), TableType), { base: [TableType, tableOf(3)] });
                refusedArm("patch-delta-fold-of-patches", "a fold over an arm of patch operations", { arm: "primary" }, `fold: expected a function (K, Option<V>, A) -> Option<V> over the base (K = ${printType(RowKey)}, V = ${printType(SiteRowType)}), got ${printType(FunctionType([TotalKey, OptionType(TotalsOf), TotalsOf], OptionType(TotalsOf)))}`, { fold: addTotals });
                const counting = East.function([TotalKey, OptionType(TotalsOf), IntegerType], OptionType(TotalsOf), (_$, _key, held, _change) => held).toIR();
                refusedArm("patch-delta-fold-change", "a fold that takes another change than the arm holds", { arm: "time", source: "erp" }, changesOfAnother(SiteTotalsType, DictType(TotalKey, IntegerType)), { base: totals, fold: counting });

                // A segment of the delta that does not read.
                const files = deltaFiles(smallWrite.delta);
                const [entry] = decodeCollectionManifest(files.get(DELTA)!).entries;
                const at = `${DELTA}.segments/${entry!.hash}.beast2`;
                files.set(at, files.get(at)!.subarray(0, 40));
                refusedArm("patch-delta-truncated", "a delta with a segment cut short", { arm: "primary" }, unreadable, { delta: files });

                // A job finds its arm by the fences. Here the arm is the delta's
                // first, and its segment is named last: found by such fences the
                // arm holds nothing, and the sum would go unapplied, uncounted.
                const SumsFirst = DictType(VariantType({ a: StructType({ ik: StringType, k: StringType }), names: StringType }), VariantType({ a: VariantType({ add: TotalsOf }), names: setPatchOpsType(StringType) }));
                const moved = other(SumsFirst, [
                    [variant("a", { ik: "x", k: "erp" }), variant("a", variant("add", { count: 1n, ms: 1n }))],
                    ...Array.from({ length: 9_000 }, (_, i) => [variant("names", key(i)), variant("names", variant("insert", null))]),
                ]);
                const manifest = decodeCollectionManifest(moved.get(DELTA)!);
                assert.ok(manifest.entries.length > 3, "the delta spans segments");
                moved.set(DELTA, encodeCollectionManifest({ ...manifest, entries: [...manifest.entries.slice(1), manifest.entries[0]!] }));
                refusedArm("patch-delta-fences-unordered", "a delta whose fences do not ascend", { arm: "a", sum: true }, unreadable, { delta: moved, base: totals, fold: addTotals });
            });

            test("writes drawn from seeds", () => {
                for (let seed = 1; seed <= 24; seed++) {
                    const next = rng(Math.imul(seed, 0x9e3779b1));
                    const size = (): number => [0, 1, 7, 60, 900, 2_600][next() % 6]!;
                    const before = recordOf({ erp: size(), own: size(), web: size() }, next);
                    const sources = SOURCES.filter(() => next() % 3 !== 0);
                    const every = [1, 2, 9, 200][next() % 4]!;
                    const write = writeOf(before, editedRows(before, sources, every, next));
                    patched(`patch-delta-seed-${seed}`, `seed ${seed}: ${before.size} rows, one in ${every} of ${sources.length} sources changed`, write.jobs, { delta: deltaFiles(write.delta), threads: next() % 2 === 0 ? 1n : 4n });
                }
            });

            test("a program's delta, applied by the step after it", () => {
                // The program deletes each own row of even ms, and says what
                // that takes from its site's totals.
                const program = East.function([RowsType, FunctionType([DeltaKey, DeltaOp], NullType)], NullType, ($, rows, emit) => {
                    $.for(rows, ($, row, key) => {
                        $.if(row.ms.remainder(2n).equals(0n), ($) => {
                            $(emit(variant("primary", key), variant("primary", variant("delete", row))));
                            $(emit(variant("by_site", { ik: row.site, k: key }), variant("by_site", variant("delete", null))));
                            $(emit(variant("time", { ik: row.site, k: "own" }), variant("time", variant("add", { count: -1n, ms: row.ms.negate() }))));
                        });
                    });
                }).toIR();
                const refusing = East.function([RowsType, FunctionType([DeltaKey, DeltaOp], NullType)], NullType, ($, rows, emit) => {
                    $(emit(variant("$conflict", East.str`${rows.size()} rows, and one was expected`), variant("$conflict", null)));
                }).toIR();
                const merge = East.function([DeltaKey, DeltaOp, DeltaOp], DeltaOp, ($, _key, a, b) => {
                    const held = $.const(a.unwrap("time").unwrap("add"));
                    const more = $.const(b.unwrap("time").unwrap("add"));
                    return variant("time", variant("add", { count: held.count.add(more.count), ms: held.ms.add(more.ms) }));
                }).toIR();
                const own = ofSource(record, "own");
                const write = writeOf(record, rowsOf([...record].filter(([k, row]) => k.type !== "own" || row.ms % 2n !== 0n)));
                const emitted = new Map<string, Uint8Array>();
                addPart(emitted, "delta", DeltaType, emissionsOf(program, [own], true), { merge: merge.compile([]) as (key: unknown, acc: unknown, value: unknown) => unknown });
                assert.deepEqual(emitted, deltaFiles(write.delta), "the program emits the write's delta");

                const emit: UnitStep = variant("run", { program: "program.beast2", inputs: ["rows.beast2"], output: variant("dict", { dir: "delta", merge: some("merge.beast2") }), decode: variant("lazy", null) });
                const unitOf = (staged: Staged, body: Program, options: { fetch?: boolean; threads?: bigint } = {}): Map<string, Uint8Array> => {
                    const files = new Map(staged.files);
                    files.set("program.beast2", encodeEastIR(body));
                    files.set("merge.beast2", encodeEastIR(merge));
                    addManifest(files, "rows.beast2", RowsType, own.entries());
                    files.set("unit.beast2", encodeUnit({ work: variant("steps", [emit, patchStep(staged.jobs)]), platforms: [], threads: options.threads ?? 1n, fetch: options.fetch ?? false, result: "result.beast2" }));
                    return files;
                };
                for (const [dir, name, options] of [
                    ["steps-patch", "a program's delta applied by the step after it", {}],
                    ["steps-patch-fetch", "a program's delta applied by the step after it, of a host that places segments as they are read", { fetch: true }],
                    ["steps-patch-threads-4", "a program's delta applied by the step after it, on four threads", { threads: 4n }],
                ] as const) {
                    const staged = stage(write.jobs, "fetch" in options);
                    cases.push({
                        dir,
                        files: unitOf(staged, program, options),
                        expected: { name, outcome: variant("ok", null), outputs: [...[...emitted].map(([path, bytes]) => ({ path, bytes })), ...staged.outputs], absent: staged.absent },
                        unchanged: [[], staged.unchanged],
                        reads: staged.reads,
                    });
                }

                // What a program writes, the changes that come of it, and those
                // applied: three steps, over rows two of them read. The writes
                // come greatest key first and each in two parts, and the
                // changes are those of the one step above only where the parts
                // joined in the order they were emitted.
                const WritesType = DictType(RowKey, StringType);
                const writesOf = East.function([RowsType, FunctionType([RowKey, StringType], NullType)], NullType, ($, rows, emit) => {
                    $.for(rows, ($, _row, key) => {
                        const at = $.const(key.unwrap("own").negate().add(5_998n));
                        $(emit(variant("own", at), "wri"));
                        $(emit(variant("own", at), "te"));
                    });
                }).toIR();
                const join = East.function([RowKey, StringType, StringType], StringType, (_$, _key, held, more) => held.concat(more)).toIR();
                const changesOf = East.function([WritesType, RowsType, FunctionType([DeltaKey, DeltaOp], NullType)], NullType, ($, writes, rows, emit) => {
                    $.for(writes, ($, text, key) => {
                        const row = $.const(rows.get(key));
                        $.if(text.equals("write").and(() => row.ms.remainder(2n).equals(0n)), ($) => {
                            $(emit(variant("primary", key), variant("primary", variant("delete", row))));
                            $(emit(variant("by_site", { ik: row.site, k: key }), variant("by_site", variant("delete", null))));
                            $(emit(variant("time", { ik: row.site, k: "own" }), variant("time", variant("add", { count: -1n, ms: row.ms.negate() }))));
                        });
                    });
                }).toIR();
                const wrote = new Map<string, Uint8Array>();
                addPart(wrote, "writes", WritesType, emissionsOf(writesOf, [own], true), { merge: join.compile([]) as (key: unknown, acc: unknown, value: unknown) => unknown });
                for (const [dir, name, options] of [
                    ["steps-writes-patch", "a program's writes, the changes they come to, and those applied", {}],
                    ["steps-writes-patch-fetch", "a program's writes, the changes they come to, and those applied, of a host that places segments as they are read", { fetch: true }],
                ] as const) {
                    const staged = stage(write.jobs, "fetch" in options);
                    const files = unitOf(staged, changesOf);
                    files.set("writes-of.beast2", encodeEastIR(writesOf));
                    files.set("join.beast2", encodeEastIR(join));
                    files.set("unit.beast2", encodeUnit({
                        work: variant("steps", [
                            variant("run", { program: "writes-of.beast2", inputs: ["rows.beast2"], output: variant("dict", { dir: "writes", merge: some("join.beast2") }), decode: variant("lazy", null) }),
                            variant("run", { program: "program.beast2", inputs: ["writes/0.beast2", "rows.beast2"], output: variant("dict", { dir: "delta", merge: some("merge.beast2") }), decode: variant("lazy", null) }),
                            patchStep(staged.jobs),
                        ]),
                        platforms: [],
                        threads: 1n,
                        fetch: "fetch" in options,
                        result: "result.beast2",
                    }));
                    cases.push({
                        dir,
                        files,
                        expected: { name, outcome: variant("ok", null), outputs: [...[...wrote, ...emitted].map(([path, bytes]) => ({ path, bytes })), ...staged.outputs], absent: staged.absent },
                        unchanged: [[], [], staged.unchanged],
                        reads: staged.reads,
                    });
                }

                // The step after refuses what the program emitted: the unit's
                // outcome is that step's.
                const outputs = write.jobs.map((_, j) => `out-${j}.beast2`);
                const refused = stage(write.jobs);
                unwritten("steps-patch-refused", "a program that emits why it writes nothing: the step after it is refused", unitOf(refused, refusing), variant("refused", { case: "$conflict", message: "3000 rows, and one was expected" }), outputs);
                cases.at(-1)!.unchanged = [[], []];
                const at = 4;
                const gone = write.jobs[at]!.ops.keys().next().value;
                const now = rowsOf([...own].filter(([k]) => k !== gone));
                const stale = stage(write.jobs);
                addBase(stale.files, `base-${at}.beast2`, RowsType, now);
                unwritten("steps-patch-conflict", "a program's delta over a collection that has moved: the step after it conflicts", unitOf(stale, program),
                    variant("conflict", { job: BigInt(at), message: conflictOf(RowsType, now, write.jobs[at]!.ops), locations: [] }), outputs);
                cases.at(-1)!.unchanged = [[], []];
            });
        });

        describe("patch: a differential fuzzer", () => {
            // Patch units drawn at random, each from a seed: a Set or a Dict of
            // random types, a base of none to thousands of keys, and an edit of
            // it, as East's patch operations, as the changes a fold takes, with
            // one op made stale, or as a refusal a case above pins. Each comes
            // to what `applyFor` and the Writer say, as every case above does,
            // never to what the patch under test writes, and joins the corpus
            // as `patch-fuzz-<seed>`, named for its seed and what the seed
            // chose, so every runner replays it and a failure names the seed.
            // The oracle applies each case's ops as decoded from their own
            // bytes, as a unit reads them: a base and ops built together in
            // memory can share an object, and a stored base and stored ops
            // never can.

            /** How many seeds a run takes, from 1, unless `EAST_RUNNER_FUZZ`
             *  gives another number: a nightly job gives one far larger. */
            const FUZZ_SEEDS_DEFAULT = 64;
            /** Seeds that once failed. Each runs at every tier, so what it
             *  found stays found. */
            const PINNED_FUZZ_SEEDS: readonly number[] = [
                // An Array patch inserting an empty array equal to one the
                // value already holds: the oracle, applying in-memory ops that
                // held the base's own array, wrote the two as one aliased
                // array, where every runner writes two.
                1261,
            ];
            /** The most bytes of elements a base holds, and an edit inserts,
             *  so a case's files stay a few megabytes at most. */
            const FUZZ_BUDGET_BYTES = 1024 * 1024;

            /** A non-negative integer as an environment variable gives it,
             *  refused, naming the variable, otherwise. */
            const wholeNumberOf = (variable: string, text: string): number => {
                const n = Number(text);
                if (text.trim() === "" || !Number.isSafeInteger(n) || n < 0) throw new Error(`${variable} must be a non-negative integer, not "${text}"`);
                return n;
            };
            /** The seeds a run takes: 1 to `EAST_RUNNER_FUZZ`, the pinned ones,
             *  and those `EAST_RUNNER_FUZZ_SEEDS` lists, commas between, to
             *  replay — those alone with `EAST_RUNNER_FUZZ=0`. */
            const fuzzSeeds = (): number[] => {
                const n = wholeNumberOf("EAST_RUNNER_FUZZ", process.env.EAST_RUNNER_FUZZ ?? String(FUZZ_SEEDS_DEFAULT));
                const replay = process.env.EAST_RUNNER_FUZZ_SEEDS ?? "";
                const listed = replay.trim() === "" ? [] : replay.split(",").map((seed) => wholeNumberOf("EAST_RUNNER_FUZZ_SEEDS", seed.trim()));
                return [...new Set([...Array.from({ length: n }, (_, i) => i + 1), ...PINNED_FUZZ_SEEDS, ...listed])].sort((a, b) => a - b);
            };

            /** One of `choices`, drawn from `next` by their weights. */
            const weighted = <T>(next: () => number, choices: readonly (readonly [weight: number, choice: T])[]): T => {
                let r = next() % choices.reduce((sum, [weight]) => sum + weight, 0);
                for (const [weight, choice] of choices) {
                    if (r < weight) return choice;
                    r -= weight;
                }
                throw new Error("no choice to draw");
            };
            /** A whole number in [lo, hi], drawn from `next`. */
            const between = (next: () => number, lo: number, hi: number): number => lo + (next() % (hi - lo + 1));

            /** What a seed draws from: its choices from the file's stream, and
             *  values of any type from the fuzz stream. */
            type Fuzz = { next: () => number; draw: (type: EastType) => unknown };
            /** The draws of `seed`: the fuzz stream reseeded for it, and one
             *  value generator a type object. */
            const fuzzOf = (seed: number): Fuzz => {
                seedFuzz(seed);
                // Mixed first: xorshift's first draws from a small seed are small.
                const next = rng(Math.imul(seed + 1, 0x9e3779b1));
                const drawers = new Map<EastType, () => unknown>();
                return {
                    next,
                    draw: (type) => {
                        let drawer = drawers.get(type);
                        if (drawer === undefined) {
                            drawer = randomValueFor(type);
                            drawers.set(type, drawer);
                        }
                        return drawer();
                    },
                };
            };

            /** The scalars a key is, by weight: those of wide domains more
             *  often, as a Boolean's keys make a collection of two at most. */
            const KEY_SCALARS: readonly (readonly [number, EastType])[] = [
                [3, StringType], [2, IntegerType], [2, FloatType], [2, DateTimeType], [2, BlobType], [1, BooleanType], [1, NullType],
            ];
            /** A random immutable type, as a Set's elements and a Dict's keys
             *  are: a scalar, or a Struct, a Variant or an Option of such
             *  types, nested two deep at most. */
            const keyTypeOf = (next: () => number, depth = 0): EastType => {
                const shape = depth >= 2 ? "scalar" : weighted(next, [[13, "scalar"], [4, "struct"], [2, "variant"], [2, "option"]] as const);
                if (shape === "scalar") return weighted(next, KEY_SCALARS);
                if (shape === "option") return OptionType(keyTypeOf(next, depth + 1));
                const parts = Array.from({ length: between(next, 1, 3) }, () => keyTypeOf(next, depth + 1));
                return shape === "struct"
                    ? StructType(parts.map((part, i) => [`f${i}`, part] as const))
                    : VariantType(Object.fromEntries(parts.map((part, i) => [`c${i}`, part])));
            };
            /** A random data type a Dict's values are, from the fuzz stream: a
             *  scalar, a Struct, a Variant, an Option, an Array, a Set, a Dict,
             *  a Vector or a Matrix, nested a little, and never a function, a
             *  Ref or a recursive type. */
            const valueTypeOf = (): EastType => randomType(0, { includeRecursive: false, includeFunctions: false, nestedRecursive: false, includeTypeValues: false });
            /** The type of a Dict's values, or null for a Set. */
            const valueOf = (type: EastType): EastType | null => type.type === "Dict" ? type.value as EastType : null;

            /** A value of `type` a step from `value`: one place inside it drawn
             *  afresh — a field, a case's value or the case, an element or an
             *  entry put in, taken out or changed — so a diff of the two is a
             *  patch inside it, not the whole replaced. A scalar, a Vector and
             *  a Matrix have no inside, and are drawn afresh. */
            const nearValue = (f: Fuzz, type: EastType, value: unknown): unknown => {
                switch (type.type) {
                    case "Struct": {
                        const names = Object.keys(type.fields);
                        if (names.length === 0) return value;
                        const name = names[f.next() % names.length]!;
                        const fields = value as Record<string, unknown>;
                        return { ...fields, [name]: nearValue(f, type.fields[name] as EastType, fields[name]) };
                    }
                    case "Variant": {
                        const held = value as variant;
                        const others = Object.keys(type.cases).filter((name) => name !== held.type);
                        if (others.length > 0 && f.next() % 4 === 0) {
                            const other = others[f.next() % others.length]!;
                            return variant(other, f.draw(type.cases[other] as EastType));
                        }
                        return variant(held.type, nearValue(f, type.cases[held.type] as EastType, held.value));
                    }
                    case "Array": {
                        const elements = [...(value as unknown[])];
                        const r = f.next() % 3;
                        if (elements.length === 0 || r === 0) elements.splice(f.next() % (elements.length + 1), 0, f.draw(type.value as EastType));
                        else if (r === 1) elements.splice(f.next() % elements.length, 1);
                        else {
                            const at = f.next() % elements.length;
                            elements[at] = nearValue(f, type.value as EastType, elements[at]);
                        }
                        return elements;
                    }
                    case "Set": {
                        const elements = new SortedSet<unknown>(value as SortedSet<unknown>, compareFor(type.key as EastType));
                        if (elements.size === 0 || f.next() % 2 === 0) elements.add(f.draw(type.key as EastType));
                        else elements.delete([...elements][f.next() % elements.size]);
                        return elements;
                    }
                    case "Dict": {
                        const entries = new SortedMap<unknown, unknown>(value as SortedMap<unknown, unknown>, compareFor(type.key as EastType));
                        const r = f.next() % 3;
                        if (entries.size === 0 || r === 0) entries.set(f.draw(type.key as EastType), f.draw(type.value as EastType));
                        else {
                            const at = [...entries.keys()][f.next() % entries.size];
                            if (r === 1) entries.delete(at);
                            else entries.set(at, nearValue(f, type.value as EastType, entries.get(at)));
                        }
                        return entries;
                    }
                    default:
                        return f.draw(type);
                }
            };

            /** A job's collection: its type, a base drawn for it, and how many
             *  keys were drawn for — more than it holds where its key type has
             *  fewer values, or its elements outgrow the budget. */
            type FuzzBase = { type: EastType; before: SortedMap<unknown, unknown> | SortedSet<unknown>; drawn: number };
            /** How many keys a base is drawn with, by weight: none, one, a few,
             *  a segment's worth, and several segments' worth. */
            const BASE_SIZES: readonly (readonly [number, readonly [number, number]])[] = [
                [8, [0, 0]], [8, [1, 1]], [12, [2, 5]], [22, [50, 300]], [25, [1_000, 3_000]], [25, [5_000, 9_000]],
            ];
            /** A spender of the budget for elements of `type`: given an
             *  element's key and value, it counts them as the Writer writes
             *  them, and says whether the budget still holds them. */
            const budgetOf = (type: EastType): ((key: unknown, value: unknown) => boolean) => {
                const keyBytes = encodeBeast2FenceFor(keyOf(type));
                const valueType = valueOf(type);
                const valueBytes = valueType === null ? null : encodeBeast2FenceFor(valueType);
                let left = FUZZ_BUDGET_BYTES;
                return (key, value) => {
                    left -= keyBytes(key).length + (valueBytes === null ? 0 : valueBytes(value).length);
                    return left >= 0;
                };
            };
            /** A base of `kind`, of random types, holding as many distinct keys
             *  as it is drawn with, while its key type has them and the budget
             *  lasts. */
            const baseOf = (f: Fuzz, kind: "Dict" | "Set"): FuzzBase => {
                const keyType = keyTypeOf(f.next);
                const valueType = kind === "Dict" ? valueTypeOf() : null;
                const type = valueType === null ? SetType(keyType) : DictType(keyType, valueType);
                const [lo, hi] = weighted(f.next, BASE_SIZES);
                const drawn = between(f.next, lo, hi);
                const order = compareFor(keyType) as (a: unknown, b: unknown) => number;
                const before = valueType === null ? new SortedSet<unknown>(undefined, order) : new SortedMap<unknown, unknown>(undefined, order);
                const spend = budgetOf(type);
                for (let tries = 0; before.size < drawn && tries < 4 * drawn; tries++) {
                    const k = f.draw(keyType);
                    if (before.has(k)) continue;
                    const v = valueType === null ? null : f.draw(valueType);
                    if (!spend(k, v)) break;
                    if (before instanceof SortedMap) before.set(k, v);
                    else before.add(k);
                }
                return { type, before, drawn };
            };

            /** The shapes an edit takes, by weight. */
            const EDITS = [[6, "nothing"], [12, "one"], [14, "few"], [16, "many"], [12, "run"], [6, "every"], [12, "inserts"], [10, "first"], [10, "last"]] as const;
            /** An edit of a base, drawn: the value after it, and in words what
             *  it was. A key a Dict keeps is given a value near the one it
             *  holds, or one drawn afresh; one given an equal value is not
             *  edited, as `opsBetween` makes no op of it. */
            const editOf = (f: Fuzz, base: FuzzBase): { after: SortedMap<unknown, unknown> | SortedSet<unknown>; words: string } => {
                const { type, before } = base;
                const keyType = keyOf(type);
                const valueType = valueOf(type);
                const order = compareFor(keyType) as (a: unknown, b: unknown) => number;
                const keys = before instanceof SortedMap ? [...before.keys()] : [...before];
                const after = before instanceof SortedMap ? new SortedMap<unknown, unknown>(before, order) : new SortedSet<unknown>(before, order);
                const spend = budgetOf(type);
                const n = keys.length;
                /** Deletes the key at `i`, or, of a Dict, may give it another
                 *  value instead. */
                const change = (i: number): void => {
                    const k = keys[i];
                    if (!(after instanceof SortedMap) || valueType === null || f.next() % 3 === 0) {
                        after.delete(k);
                        return;
                    }
                    const held = (before as SortedMap<unknown, unknown>).get(k);
                    after.set(k, f.next() % 2 === 0 ? nearValue(f, valueType, held) : f.draw(valueType));
                };
                /** Inserts up to `count` keys the base does not hold, of those
                 *  `fits` takes, while the budget lasts, and says how many. */
                const insert = (count: number, fits: (k: unknown) => boolean = () => true): number => {
                    let made = 0;
                    for (let tries = 0; made < count && tries < 8 * count + 8; tries++) {
                        const k = f.draw(keyType);
                        if (before.has(k) || after.has(k) || !fits(k)) continue;
                        const v = valueType === null ? null : f.draw(valueType);
                        if (!spend(k, v)) break;
                        if (after instanceof SortedMap) after.set(k, v);
                        else after.add(k);
                        made++;
                    }
                    return made;
                };
                const shape = n === 0 ? weighted(f.next, [[1, "nothing"], [4, "inserts"]] as const) : weighted(f.next, EDITS);
                switch (shape) {
                    case "nothing":
                        return { after, words: "no edit" };
                    case "one":
                    case "few": {
                        const count = shape === "one" ? 1 : between(f.next, 2, 8);
                        for (let j = 0; j < count; j++) {
                            if (f.next() % 3 === 0) insert(1);
                            else change(f.next() % n);
                        }
                        return { after, words: shape === "one" ? "one edit" : `${count} edits spread out` };
                    }
                    case "many": {
                        const every = weighted(f.next, [[1, 1], [1, 2], [1, 5], [1, 20]] as const);
                        for (let i = 0; i < n; i++) if (f.next() % every === 0) change(i);
                        const made = insert(Math.ceil(n / every / 3));
                        return { after, words: `an edit of ${every === 1 ? "every key" : `one key in ${every}`} and ${made} inserts` };
                    }
                    case "run": {
                        const length = between(f.next, 1, n);
                        const from = f.next() % (n - length + 1);
                        for (let i = from; i < from + length; i++) after.delete(keys[i]);
                        return { after, words: `a run of ${length} keys deleted, from key ${from}` };
                    }
                    case "every":
                        for (const k of keys) after.delete(k);
                        return { after, words: "every key deleted" };
                    case "inserts": {
                        const [lo, hi] = weighted(f.next, [[3, [1, 3]], [3, [4, 50]], [2, [100, 1_000]], [1, [1_000, 3_000]]] as const);
                        return { after, words: `${insert(between(f.next, lo, hi))} inserts alone` };
                    }
                    case "first":
                    case "last": {
                        const m = between(f.next, 1, Math.min(n, 64));
                        const at = (j: number): number => shape === "first" ? j : n - 1 - j;
                        for (let j = 0; j < m; j++) if (f.next() % 2 === 0) change(at(j));
                        const edge = keys[at(m - 1)];
                        const made = insert(between(f.next, 0, m), (k) => shape === "first" ? order(k, edge) < 0 : order(k, edge) > 0);
                        return { after, words: `edits among the ${shape} ${m} keys, and ${made} inserts among them` };
                    }
                }
            };

            /** `ops` with one made stale, in place of one of them or at a key
             *  of its own, and in words how: an insert of a key the base holds;
             *  a delete of one it does not hold, or naming another value than
             *  it holds; or an update of a key it does not hold, or by a patch
             *  that does not apply to the value it holds. */
            const staleOf = (f: Fuzz, base: FuzzBase, ops: SortedMap<any, any>): { ops: SortedMap<any, any>; words: string } => {
                const { type, before } = base;
                const keyType = keyOf(type);
                const valueType = valueOf(type);
                const stale = new SortedMap<any, any>(ops, compareFor(keyType));
                const opKeys = [...ops.keys()];
                const unoperated = (before instanceof SortedMap ? [...before.keys()] : [...before]).filter((k) => !ops.has(k));
                // Where: an op's key, a key the base holds, or one it does not.
                let at: variant = none;
                if (opKeys.length > 0 && f.next() % 4 !== 0) at = some(opKeys[f.next() % opKeys.length]);
                else if (unoperated.length > 0 && f.next() % 2 === 0) at = some(unoperated[f.next() % unoperated.length]);
                else {
                    for (let tries = 0; tries < 16 && at.type === "none"; tries++) {
                        const k = f.draw(keyType);
                        if (!before.has(k) && !ops.has(k)) at = some(k);
                    }
                    if (at.type === "none") at = some(opKeys.length > 0 ? opKeys[0] : unoperated[0]);
                }
                const k = at.value;
                const held = before.has(k);
                const heldValue = before instanceof SortedMap ? before.get(k) : null;
                const equal = valueType === null ? null : equalFor(valueType) as (a: unknown, b: unknown) => boolean;
                const diff = valueType === null ? null : diffFor(valueType) as (a: unknown, b: unknown) => variant;
                /** A value, drawn afresh, the Dict's values hold. */
                const draw = (): unknown => valueType === null ? null : f.draw(valueType);
                /** A value other than `than`, should a few draws find one. */
                const otherThan = (than: unknown): variant => {
                    for (let tries = 0; tries < 8; tries++) {
                        const value = draw();
                        if (!equal!(value, than)) return some(value);
                    }
                    return none;
                };
                /** An update by a patch that changes a value other than the
                 *  one held, which should not apply to the one held. */
                const unapplying = (): variant => {
                    const from = otherThan(heldValue);
                    if (from.type === "none") return none;
                    for (let tries = 0; tries < 8; tries++) {
                        const patch = diff!(from.value, nearValue(f, valueType!, from.value));
                        if (patch.type !== "unchanged") return some(variant("update", patch));
                    }
                    return none;
                };
                /** The ways to make the op at the key stale, in words, each
                 *  giving the op, or none where the base allows it none. */
                const ways: [words: string, op: () => variant][] = held
                    ? [
                        ["an insert of a key the base holds", () => some(variant("insert", draw()))],
                        ...(valueType === null ? [] : [
                            ["a delete naming another value than the base holds", () => {
                                const other = otherThan(heldValue);
                                return other.type === "some" ? some(variant("delete", other.value)) : none;
                            }],
                            ["an update by a patch that does not apply to the value the base holds", unapplying],
                        ] as [string, () => variant][]),
                    ]
                    : [
                        ["a delete of a key the base does not hold", () => some(variant("delete", draw()))],
                        ...(valueType === null ? [] : [
                            ["an update of a key the base does not hold", () => some(variant("update", diff!(draw(), draw())))],
                        ] as [string, () => variant][]),
                    ];
                const first = f.next() % ways.length;
                for (let j = 0; j < ways.length; j++) {
                    const [words, way] = ways[(first + j) % ways.length]!;
                    const op = way();
                    if (op.type === "some") {
                        stale.set(k, op.value);
                        return { ops: stale, words };
                    }
                }
                throw new Error("no way to make an op stale");
            };

            /** The fold a case's changes are folded with: a key comes to its
             *  change, `none` leaving it absent. */
            const foldFor = (keyType: EastType, valueType: EastType): Program =>
                East.function([keyType, OptionType(valueType), OptionType(valueType)], OptionType(valueType), (_$, _key, _held, change) => change as never).toIR();

            /** Stages, over `files` staged whole, a refusal a case above pins,
             *  drawn among those the base and its ops allow: ops whose keys do
             *  not ascend from one segment to the next, ops that name a key
             *  twice, ops of another type than a patch of the base holds, a
             *  fold for a Set, and patch operations where a fold's changes
             *  belong. Gives the refusal in words, and the words a job says of
             *  it. */
            const refusalOf = (f: Fuzz, base: FuzzBase, ops: SortedMap<any, any>, files: Map<string, Uint8Array>, threads: bigint): { words: string; message: string } => {
                const { type, before } = base;
                const keyType = keyOf(type);
                const valueType = valueOf(type);
                const entries = [...ops.entries()] as [unknown, unknown][];
                const inserts = new SortedMap<unknown, unknown>(entries.map(([k]) => [k, variant("insert", null)] as [unknown, unknown]), compareFor(keyType));
                /** Stages a fold, and the changes given in place of the ops. */
                const folding = (program: Program, changes: Uint8Array): void => {
                    files.set("fold.beast2", encodeEastIR(program));
                    files.set(ONE.ops, changes);
                    files.set("unit.beast2", patchUnit([{ ...ONE, fold: "fold.beast2" }], { threads }));
                };
                const refusals: [words: string, stage: () => string][] = [];
                if (entries.length >= 2) {
                    refusals.push(["ops whose keys do not ascend from one segment to the next", () => {
                        const m = between(f.next, 1, entries.length - 1);
                        files.set(ONE.ops, splicedOps(type, entries.slice(m), entries.slice(0, m)));
                        return unreadable;
                    }]);
                }
                if (entries.length >= 1) {
                    refusals.push(["ops that name a key twice", () => {
                        const m = f.next() % entries.length;
                        files.set(ONE.ops, splicedOps(type, entries.slice(0, m + 1), entries.slice(m)));
                        return unreadable;
                    }]);
                }
                if (valueType === null) {
                    const other = DictType(keyType, NullType);
                    refusals.push(["the ops of a Dict of Null values for a Set", () => {
                        files.set(ONE.ops, encodeBeast2For(opsTypeOf(other))(inserts as never));
                        return opsOfAnother(opsTypeOf(other), type);
                    }]);
                    refusals.push(["a fold for a Set", () => {
                        const changes = new SortedMap<unknown, unknown>(entries.map(([k]) => [k, some(null)] as [unknown, unknown]), compareFor(keyType));
                        folding(foldFor(keyType, NullType), encodeBeast2For(DictType(keyType, OptionType(NullType)))(changes as never));
                        return foldOnSet;
                    }]);
                } else {
                    const other = SetType(keyType);
                    refusals.push(["the value itself where its ops belong", () => {
                        files.set(ONE.ops, encodeBeast2For(type)(before as never));
                        return opsOfAnother(type, type);
                    }]);
                    refusals.push(["a Set's ops for a Dict", () => {
                        files.set(ONE.ops, encodeBeast2For(opsTypeOf(other))(inserts as never));
                        return opsOfAnother(opsTypeOf(other), type);
                    }]);
                    refusals.push(["patch operations where a fold's changes belong", () => {
                        folding(foldFor(keyType, valueType), encodeBeast2For(opsTypeOf(type))(ops as never));
                        return changesOfAnother(opsTypeOf(type), DictType(keyType, OptionType(valueType)));
                    }]);
                }
                const [words, stage] = refusals[f.next() % refusals.length]!;
                const message = stage();
                if (!files.has("unit.beast2")) files.set("unit.beast2", patchUnit([ONE], { threads }));
                return { words, message };
            };

            /** The modes a case is drawn in, by weight: ops that apply, ops one
             *  of which is stale, a fold's changes, and a refusal. */
            const MODES = [[65, "ok"], [15, "conflict"], [10, "fold"], [10, "failed"]] as const;
            /** How the ops of a case that writes its output are staged, by
             *  weight. */
            const STAGINGS = [[14, "blob"], [3, "paged"], [3, "manifest"]] as const;
            /** Each way ops are staged, in words. */
            const STAGED_WORDS = { blob: "in one blob", paged: "in a paged blob", manifest: "in a manifest directory" } as const;
            /** What each fuzz case's seed chose, by the case's directory, for
             *  the spread the last test reports. */
            const chosen = new Map<string, { kind: string; mode: string; detail: string }>();

            /** A job in words: its collection's kind and its key's and value's,
             *  its size, its edit, and how many ops the edit makes. */
            const jobWords = (base: FuzzBase, edit: string, ops: number): string => {
                const valueType = valueOf(base.type);
                const kinds = valueType === null ? `Set<${keyOf(base.type).type}>` : `Dict<${keyOf(base.type).type}, ${valueType.type}>`;
                return `a ${kinds} of ${base.before.size} keys (${base.drawn} drawn), ${edit}, ${ops} ops`;
            };

            /** Builds the case of `seed` and pushes it onto the corpus. */
            const fuzzCase = (seed: number): void => {
                const f = fuzzOf(seed);
                const dir = `patch-fuzz-${seed}`;
                const mode = weighted(f.next, MODES);
                const threads = f.next() % 2 === 0 ? 1n : 4n;
                const staging = weighted(f.next, STAGINGS);
                const stagedAs: { staged?: "paged" | "manifest" } = staging === "blob" ? {} : { staged: staging };
                const base = baseOf(f, mode === "fold" || f.next() % 4 !== 0 ? "Dict" : "Set");
                const { type, before } = base;
                const edit = editOf(f, base);
                const ops = opsBetween(type, before, edit.after);
                const job = jobWords(base, edit.words, ops.size);
                /** The case's name: its seed, its jobs, and what it comes to. */
                const named = (outcome: string, jobs = job): string => `seed ${seed}: ${jobs}: ${outcome}, on ${threads} thread${threads === 1n ? "" : "s"}`;
                /** Notes what the seed chose. */
                const note = (outcome: string, detail: string): void => {
                    chosen.set(dir, { kind: type.type, mode: outcome, detail });
                };

                if (mode === "ok") {
                    const jobs: Job[] = [{ type, before, ops, ...stagedAs }];
                    let words = job;
                    if (f.next() % 8 === 0) {
                        const other = baseOf(f, f.next() % 4 !== 0 ? "Dict" : "Set");
                        const otherEdit = editOf(f, other);
                        const otherOps = opsBetween(other.type, other.before, otherEdit.after);
                        jobs.push({ type: other.type, before: other.before, ops: otherOps });
                        words = `${job}; and ${jobWords(other, otherEdit.words, otherOps.size)}`;
                    }
                    note("ok", STAGED_WORDS[staging]);
                    patched(dir, named(`ok, the ops ${STAGED_WORDS[staging]}`, words), jobs, { threads });
                } else if (mode === "fold") {
                    // The edit as a fold's changes: each key it changes to its
                    // value after, or to none; and, now and then, a key to the
                    // value it holds and a key it does not hold to none, which
                    // change nothing.
                    const keyType = keyOf(type);
                    const valueType = valueOf(type)!;
                    const held = before as SortedMap<unknown, unknown>;
                    const after = edit.after as SortedMap<unknown, unknown>;
                    const changes = new SortedMap<unknown, unknown>(undefined, compareFor(keyType));
                    for (const k of ops.keys()) changes.set(k, after.has(k) ? some(after.get(k)) : none);
                    const untouched = [...held.keys()].filter((k) => !changes.has(k));
                    if (untouched.length > 0 && f.next() % 2 === 0) {
                        const k = untouched[f.next() % untouched.length];
                        changes.set(k, some(held.get(k)));
                    }
                    if (f.next() % 2 === 0) {
                        const k = f.draw(keyType);
                        if (!held.has(k) && !changes.has(k)) changes.set(k, none);
                    }
                    const fold = { program: foldFor(keyType, valueType), changes: DictType(keyType, OptionType(valueType)) };
                    note("ok-fold", STAGED_WORDS[staging]);
                    patched(dir, named(`ok through a fold of ${changes.size} changes ${STAGED_WORDS[staging]}`), [{ type, before, ops: changes, fold, ...stagedAs }], { threads });
                } else if (mode === "conflict") {
                    const stale = staleOf(f, base, ops);
                    const message = conflictIn(type, before, stale.ops);
                    if (message === null) {
                        // The stale op's patch applies after all: the value it
                        // comes to, never an expectation made up.
                        note("ok, a stale op applying", stale.words);
                        patched(dir, named(`ok, as ${stale.words} applies after all`), [{ type, before, ops: stale.ops }], { threads });
                    } else {
                        const files = whole(type, before, stale.ops);
                        files.set("unit.beast2", patchUnit([ONE], { threads }));
                        note("conflict", stale.words);
                        unwritten(dir, named(`conflict: ${stale.words}`), files, variant("conflict", { job: 0n, message, locations: [] }));
                    }
                } else {
                    const files = whole(type, before, ops);
                    const refusal = refusalOf(f, base, ops, files, threads);
                    note("failed", refusal.words);
                    refusedPatch(dir, named(`failed: ${refusal.words}`), files, refusal.message);
                }
            };

            test("a seed is the same files at every build", () => {
                /** The case of seed 1, built and taken off the corpus again. */
                const build = (): RunnerCase => {
                    const at = cases.length;
                    fuzzCase(1);
                    const built = cases.splice(at);
                    assert.equal(built.length, 1, "a seed makes one case");
                    return built[0]!;
                };
                // Both from one call site: a fold's IR names the lines it was
                // built from, its callers' among them.
                const [first, again] = [0, 1].map(() => build()) as [RunnerCase, RunnerCase];
                chosen.delete(first.dir);
                const encode = encodeBeast2For(RunnerCaseType);
                assert.equal(again.dir, first.dir);
                assert.deepEqual([...again.files.keys()], [...first.files.keys()], "the same files, in the same order");
                for (const [path, bytes] of first.files) assert.deepEqual(again.files.get(path), bytes, `${path} holds the same bytes`);
                assert.deepEqual(encode(expectationOf(again)), encode(expectationOf(first)), "the same expectation");
                assert.deepEqual(again.reads, first.reads, "the same segments read");
            });

            test("cases drawn from seeds, each come to by applyFor and the Writer", () => {
                for (const seed of fuzzSeeds()) {
                    try {
                        fuzzCase(seed);
                    } catch (err) {
                        throw new Error(`seed ${seed}: its case could not be built`, { cause: err });
                    }
                }
            });

            test("the spread of what the seeds chose", (t) => {
                const counts = new Map<string, number>();
                /** Counts one more of `what`. */
                const count = (what: string): void => {
                    counts.set(what, (counts.get(what) ?? 0) + 1);
                };
                const encode = encodeBeast2For(RunnerCaseType);
                const fuzzed = cases.filter((c) => chosen.has(c.dir));
                let bytes = 0;
                for (const c of fuzzed) {
                    const { kind, mode, detail } = chosen.get(c.dir)!;
                    count(`mode: ${mode}`);
                    count(`${mode}: ${detail}`);
                    count(`kind: ${kind}`);
                    const unit = decodeBeast2For(UnitType)(c.files.get("unit.beast2")!);
                    if (unit.work.type === "patch") {
                        if (unit.work.value.jobs.length > 1) count("jobs: two");
                        for (const job of unit.work.value.jobs) {
                            const segments = decodeCollectionManifest(c.files.get(job.base)!).entries.length;
                            count(`base segments: ${segments >= 2 ? "2+" : segments}`);
                        }
                    }
                    if (c.expected.outcome.type === "ok") {
                        const written = c.expected.outputs.filter((output) => output.path.includes(".segments/")).length;
                        count(`segments a case that writes its output writes: ${written >= 2 ? "2+" : written}`);
                    }
                    bytes += encode(expectationOf(c)).length;
                    for (const file of c.files.values()) bytes += file.length;
                }
                for (const [what, n] of [...counts].sort(([x], [y]) => x.localeCompare(y))) t.diagnostic(`${what}: ${n}`);
                t.diagnostic(`${fuzzed.length} cases, ${bytes} bytes as exported`);
                assert.equal(fuzzed.length, chosen.size, "each seed's case is in the corpus once");
            });
        });
    });

    describe("over the in-memory UnitIO", () => {
        // Every case above, executed by `executeUnit` over the files it stages
        // held in memory: the outputs east-node's `exec` writes to disk, byte
        // for byte, and the same outcome. An in-memory IO holds every segment,
        // so a unit whose host places segments as they are read (`fetch`)
        // asks it only for segments it holds, and never waits on a host.
        test("every case comes to its outputs and its outcome", async () => {
            assert.ok(cases.length > 0, "the corpus holds cases");
            const equalOutcome = equalFor(UnitOutcomeType);
            const printOutcome = printFor(UnitOutcomeType);
            let fetching = 0;
            for (const c of cases) {
                const bytes = c.files.get("unit.beast2");
                if (bytes === undefined) continue; // a unit for each runner, naming its package
                const io = new AskedIO(c.files);
                const unit = decodeBeast2For(UnitType)(bytes);
                const result = await executeUnit(unit, io, {
                    platforms: (name) => { throw new Error(`the corpus names no platform package, not ${name}`); },
                });
                assert.ok(equalOutcome(result.outcome, c.expected.outcome), `${c.dir}: the outcome ${printOutcome(result.outcome)}`);
                assert.deepEqual(result.steps.map((step) => step.unchanged), expectationOf(c).unchanged, `${c.dir}: the steps begun, and the jobs of each that had nothing to apply`);
                assert.equal(result.peakBytes, 0n, `${c.dir}: an IO that measures nothing reports no peak`);
                for (const output of c.expected.outputs) assert.deepEqual(io.files.get(output.path), output.bytes, `${c.dir}: ${output.path}`);
                for (const path of c.expected.absent) assert.ok(!io.files.has(path), `${c.dir}: ${path} is not written`);
                // The runs a part is merged from are the runner's own, beside
                // the output; and a step reads what an earlier one wrote.
                const own = (path: string): boolean => path.includes(".runs/");
                const there = (path: string): boolean => c.files.has(path) || own(path) || (unit.work.type === "steps" && io.files.has(path));
                for (const [path, fetch] of io.asked) {
                    assert.equal(fetch, unit.fetch && !own(path), `${c.dir}: ${path} is asked for as the unit says`);
                    assert.ok(there(path), `${c.dir}: ${path} is staged, so no host is asked for it`);
                }
                for (const path of io.wanted) {
                    assert.ok(unit.fetch, `${c.dir}: ${path} is asked for ahead only of a host that places segments`);
                    assert.ok(c.files.has(path), `${c.dir}: ${path} is staged, so no host is asked for it`);
                }
                if (c.reads !== undefined) {
                    // Of its bases: ops staged as a manifest are read whole.
                    const bases = unitSteps(unit.work).flatMap((step) => step.type === "patch" ? step.value.jobs.map((job) => `${job.base}.segments/`) : []);
                    const read = io.asked.map(([path]) => path).filter((path) => bases.some((base) => path.startsWith(base)));
                    assert.deepEqual(read.sort(), [...c.reads].sort(), `${c.dir}: the segments read are the ones the unit must read`);
                }
                if (unit.fetch) {
                    fetching++;
                    assert.ok(io.asked.length > 0, `${c.dir}: the unit reads segments its host would place`);
                }
            }
            assert.ok(fetching > 0, "the corpus holds a unit whose host places segments as they are read");
        });
    });
});

/** xorshift32: a fixed stream, so a case is the same bytes at every export. */
function rng(seed: number): () => number {
    let s = seed >>> 0 || 1;
    return () => {
        s ^= s << 13; s >>>= 0;
        s ^= s >>> 17;
        s ^= s << 5; s >>>= 0;
        return s;
    };
}

/** `n` as the varint the Writer writes. */
function varint(n: number): Uint8Array {
    const bytes: number[] = [];
    while (n >= 0x80) {
        bytes.push((n % 0x80) | 0x80);
        n = Math.floor(n / 0x80);
    }
    bytes.push(n);
    return new Uint8Array(bytes);
}

