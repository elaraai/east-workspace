/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A patch unit, through `executeUnit`: what it asks of its host and when, the
 * order its jobs' work is done in, what each refusal is in words, and what a
 * unit that does not end `ok` leaves. That the bytes a patch writes are the
 * Writer's for `applyFor` of the value, and that it reads only the segments it
 * must, the primitive's spec holds (`v5/patch.spec.ts`); what every runner
 * comes to for a unit, the runner corpus (`test/runner_corpus.spec.ts`).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ArrayType, DictType, IntegerType, NullType, OptionType, RecursiveType, SetType, StringType, StructType, VariantType,
  ConflictError, East, EastError, EastTypeValueType, InMemoryUnitIO, SortedMap, SortedSet, UnitOutcomeType,
  Beast2ManifestWriter, applyFor, compareFor, decodeBeast2FenceFor, decodeCollectionManifest, dictPatchOpsType, diffFor,
  decodeBeast2For, encodeBeast2FenceFor, encodeBeast2For, encodeBeast2PagedFor, encodeBeast2SegmentsFor, encodeCollectionManifest, encodeEastIR, equalFor, executeUnit,
  none, printFor, setPatchOpsType, sha256Hex, some, spliceBeast2, toEastTypeValue, variant,
  type CollectionManifest, type EastIR, type EastType, type EastTypeValue, type Unit, type UnitOutcome,
} from "./index.js";
import { resolveUnitPaths } from "./runner_io.js";
import { canonicalTypeValue } from "./type_of_type.js";
import { UnitPatchConflictError, patchUnitJobs, patchUnitLandings, type UnitPatchLanding } from "./runner_patch.js";

// =============================================================================
// The harness
// =============================================================================

const equalOutcome = equalFor(UnitOutcomeType);
const printOutcome = printFor(UnitOutcomeType);
/** A type as a refusal prints it: with nothing shared, so nothing in it is
 *  printed as a reference to another part. */
const printTypeValue = (type: EastTypeValue): string => printFor(EastTypeValueType)(canonicalTypeValue(type));
const printType = (type: EastType): string => printTypeValue(toEastTypeValue(type));

/** Holds a result's outcome to the one expected, showing it otherwise. */
function assertOutcome(actual: UnitOutcome, expected: UnitOutcome, message = ""): void {
  assert.ok(equalOutcome(actual, expected), `${message}${message && ": "}${printOutcome(actual)}, expected ${printOutcome(expected)}`);
}

const ok: UnitOutcome = variant("ok", null);
const failed = (message: string): UnitOutcome => variant("failed", { message, locations: [] });

const RowType = StructType({ qty: IntegerType, note: StringType });
type Row = { qty: bigint; note: string };
const TableType = DictType(StringType, RowType);
const NamesType = SetType(StringType);
const TotalsType = DictType(StringType, IntegerType);

const key = (i: number): string => `k${String(i).padStart(7, "0")}`;
const row = (i: number): Row => ({ qty: BigInt(i), note: `row ${i}`.padEnd(24 + (i % 40), ".") });

/** A table of `n` rows at every second key, so a key between two is free. */
function tableOf(n: number): SortedMap<string, Row> {
  return new SortedMap(Array.from({ length: n }, (_, i) => [key(2 * i), row(2 * i)] as [string, Row]), compareFor(StringType));
}

/** The collection's manifest directory as the Writer writes it: the manifest,
 *  each segment by its hash, and the hash of the header object. */
function written(type: EastType, elements: Iterable<unknown>): { manifest: Uint8Array; segments: Map<string, Uint8Array>; header: string } {
  const segments = new Map<string, Uint8Array>();
  let manifest: Uint8Array | undefined;
  const writer = new Beast2ManifestWriter(type, {
    object: (hash, bytes) => { segments.set(hash, bytes.slice()); },
    manifest: (bytes) => { manifest = bytes.slice(); },
  });
  for (const element of elements) writer.add(element as never);
  writer.finish();
  const header = decodeCollectionManifest(manifest!).header;
  segments.delete(header);
  return { manifest: manifest!, segments, header };
}

/** A Set's elements or a Dict's pairs, in order. */
const elementsOf = (value: unknown): Iterable<unknown> => value instanceof SortedMap ? value.entries() : value as Iterable<unknown>;

/** Stages a collection at `path` as e3 stages a patch's base: its manifest and
 *  its segments beside it, with no header object. */
function stage(files: Map<string, Uint8Array>, path: string, type: EastType, value: unknown): CollectionManifest {
  const { manifest, segments } = written(type, elementsOf(value));
  files.set(path, manifest);
  for (const [hash, bytes] of segments) files.set(`${path}.segments/${hash}.beast2`, bytes);
  return decodeCollectionManifest(manifest);
}

/** The type a patch's ops of a Set or a Dict are staged as. */
function opsTypeOf(type: EastType): EastType {
  return type.type === "Dict"
    ? DictType(type.key as EastType, dictPatchOpsType(type.value as EastType))
    : DictType((type as { key: EastType }).key, setPatchOpsType((type as { key: EastType }).key));
}

/** The ops that take `before` to `after`, in key order: a delete of each key
 *  only the first holds, an insert of each only the second does, and an
 *  update of each whose value differs. */
function opsBetween(type: EastType, before: unknown, after: unknown): SortedMap<unknown, unknown> {
  const ops = new SortedMap<unknown, unknown>(undefined, compareFor((type as { key: EastType }).key));
  if (type.type === "Dict") {
    const [a, b] = [before, after] as [SortedMap<unknown, unknown>, SortedMap<unknown, unknown>];
    const equal = equalFor(type.value as EastType) as (x: unknown, y: unknown) => boolean;
    const diff = diffFor(type.value as EastType) as (x: unknown, y: unknown) => unknown;
    for (const [k, v] of a) {
      if (!b.has(k)) ops.set(k, variant("delete", v));
      else if (!equal(v, b.get(k))) ops.set(k, variant("update", diff(v, b.get(k))));
    }
    for (const [k, v] of b) if (!a.has(k)) ops.set(k, variant("insert", v));
  } else {
    const [a, b] = [before, after] as [SortedSet<unknown>, SortedSet<unknown>];
    for (const k of a) if (!b.has(k)) ops.set(k, variant("delete", null));
    for (const k of b) if (!a.has(k)) ops.set(k, variant("insert", null));
  }
  assert.ok((equalFor(type) as (x: unknown, y: unknown) => boolean)(applied(type, before, ops), after), "applyFor of the ops is the second value");
  return ops;
}

/** Ops as one blob. */
const opsBlob = (type: EastType, ops: unknown): Uint8Array => encodeBeast2For(opsTypeOf(type))(ops as never);

/** `applyFor` of a value and ops. */
function applied(type: EastType, before: unknown, ops: unknown): unknown {
  return (applyFor(type) as (base: unknown, patch: unknown) => unknown)(before, variant("patch", ops));
}

/** The conflict `applyFor` raises for a value and ops. */
function conflictOf(type: EastType, before: unknown, ops: unknown): ConflictError {
  try {
    applied(type, before, ops);
  } catch (err) {
    if (err instanceof ConflictError) return err;
    throw err;
  }
  throw new Error("the ops apply");
}

type Job = { base: string; ops: string; fold?: string; output: string };

/** A patch unit of `jobs`. */
function patchUnit(jobs: Job[], options: { fetch?: boolean; platforms?: string[]; threads?: bigint } = {}): Unit {
  return {
    work: variant("patch", { jobs: jobs.map((job) => ({ base: job.base, ops: variant("file", job.ops), fold: job.fold === undefined ? none : some(job.fold), output: job.output })) }),
    platforms: options.platforms ?? [],
    threads: options.threads ?? 1n,
    fetch: options.fetch ?? false,
    result: "result.beast2",
  };
}

/** The one job most cases run. */
const JOB: Job = { base: "base.beast2", ops: "ops.beast2", output: "out.beast2" };

/** A resolver for units that list no platform package. */
const noPackages = (name: string): never => {
  throw new Error(`no platform package ${name} here`);
};

/** An IO that records what a unit asks of its host, in order: each segment
 *  asked for ahead of its read, and each asked for as it is read. */
class AskedIO extends InMemoryUnitIO {
  readonly asked: [how: "want" | "read", path: string, fetch: boolean][] = [];

  override wantSegment(path: string): void {
    this.asked.push(["want", path, true]);
    super.wantSegment(path);
  }

  override segment(path: string, fetch: boolean): void {
    this.asked.push(["read", path, fetch]);
    super.segment(path, fetch);
  }
}

/** The positions of the base's segments `keys` land in: for each, the segment
 *  whose fence is the greatest at or below it, the first for a key below all. */
function landing(manifest: CollectionManifest, keyType: EastType, keys: Iterable<unknown>): number[] {
  const compare = compareFor(keyType) as (a: unknown, b: unknown) => number;
  const fences = manifest.entries.map((entry) => decodeBeast2FenceFor(keyType)(entry.fence) as unknown);
  const landed = new Set<number>();
  for (const k of keys) {
    let at = 0;
    while (at + 1 < fences.length && compare(fences[at + 1], k) <= 0) at++;
    if (fences.length > 0) landed.add(at);
  }
  return [...landed].sort((a, b) => a - b);
}

/** A job's output, held to the Writer's directory of `after`: its manifest
 *  byte for byte, and beside it exactly the segments the base does not hold. */
function assertSparseOutput(io: InMemoryUnitIO, job: Job, type: EastType, after: unknown, base: CollectionManifest): void {
  const expected = written(type, elementsOf(after));
  assert.deepEqual(io.files.get(job.output), expected.manifest, "the manifest is the Writer's of the result");
  const held = new Set(base.entries.map((entry) => entry.hash));
  const made = [...expected.segments.keys()].filter((hash) => !held.has(hash)).sort();
  const prefix = `${job.output}.segments/`;
  const wrote = [...io.files.keys()].filter((path) => path.startsWith(prefix)).map((path) => path.slice(prefix.length, -".beast2".length)).sort();
  assert.deepEqual(wrote, made, "beside it, the segments the job made and no other");
  for (const hash of made) assert.deepEqual(io.files.get(`${prefix}${hash}.beast2`), expected.segments.get(hash), `segment ${hash}`);
  assert.ok(!io.files.has(`${prefix}${expected.header}.beast2`), "no header object: the base's is the result's");
}

/** Runs a patch unit of one job over `files`. */
async function run(files: Map<string, Uint8Array>, unit: Unit = patchUnit([JOB])): Promise<{ io: AskedIO; outcome: UnitOutcome }> {
  const io = new AskedIO(files);
  const result = await executeUnit(unit, io, { platforms: noPackages });
  return { io, outcome: result.outcome };
}

/** The base most cases patch: a table spanning many segments. */
function stagedTable(n = 20_000): { files: Map<string, Uint8Array>; before: SortedMap<string, Row>; base: CollectionManifest } {
  const files = new Map<string, Uint8Array>();
  const before = tableOf(n);
  const base = stage(files, "base.beast2", TableType, before);
  assert.ok(base.entries.length > 8, `the base spans segments: ${base.entries.length}`);
  return { files, before, base };
}

/** A few changes spread over a table: an insert, an update and a delete. */
function editOf(before: SortedMap<string, Row>): SortedMap<string, Row> {
  const after = new SortedMap(before.entries(), compareFor(StringType));
  after.set(key(4_001), row(4_001));
  after.set(key(18_000), { qty: -1n, note: "changed" });
  after.delete(key(31_000));
  return after;
}

// =============================================================================
// What a patch unit does
// =============================================================================

describe("a patch unit", () => {
  it("writes the Writer's manifest of the result, and beside it only the segments it made", async () => {
    const { files, before, base } = stagedTable();
    const after = editOf(before);
    files.set("ops.beast2", opsBlob(TableType, opsBetween(TableType, before, after)));
    const { io, outcome } = await run(files);
    assertOutcome(outcome, ok);
    assertSparseOutput(io, JOB, TableType, after, base);
    const out = decodeCollectionManifest(io.read("out.beast2"));
    const carried = out.entries.filter((entry) => base.entries.some((held) => held.hash === entry.hash)).length;
    assert.ok(carried >= base.entries.length - 6, `most of the base is carried by its entries: ${carried} of ${base.entries.length}`);
  });

  it("reads a segment of its base only through its IO, and none its ops do not reach", async () => {
    const { files, before, base } = stagedTable();
    const after = editOf(before);
    const ops = opsBetween(TableType, before, after);
    files.set("ops.beast2", opsBlob(TableType, ops));
    const first = await run(files);
    assertOutcome(first.outcome, ok);
    const read = first.io.asked.filter(([how]) => how === "read").map(([, path]) => path);
    const landed = landing(base, StringType, ops.keys()).map((at) => `base.beast2.segments/${base.entries[at]!.hash}.beast2`);
    assert.equal(landed.length, 3, "three ops, three segments apart");
    for (const path of landed) assert.ok(read.includes(path), `${path} is read`);
    assert.ok(read.length <= 2 * landed.length, `a segment beside one changed may be read, and no more: ${read.length}`);
    assert.deepEqual(first.io.asked.filter(([how]) => how === "want"), [], "a unit whose host places nothing asks for nothing ahead");
    assert.ok(first.io.asked.every(([, , fetch]) => !fetch), "each read says the host places nothing");

    // With every other segment of the base gone, the same output.
    const sparse = new Map([...files].filter(([path]) => !path.startsWith("base.beast2.segments/") || read.includes(path)));
    assert.ok(sparse.size < files.size - 5, "most segments are not staged");
    const second = await run(sparse);
    assertOutcome(second.outcome, ok);
    assertSparseOutput(second.io, JOB, TableType, after, base);
  });

  it("asks its host for every segment its ops land in before it waits for any, and for no other ahead", async () => {
    const { files, before, base } = stagedTable();
    const after = editOf(before);
    const ops = opsBetween(TableType, before, after);
    files.set("ops.beast2", opsBlob(TableType, ops));
    const { io, outcome } = await run(files, patchUnit([JOB], { fetch: true }));
    assertOutcome(outcome, ok);
    const landed = landing(base, StringType, ops.keys()).map((at) => `base.beast2.segments/${base.entries[at]!.hash}.beast2`);
    const firstRead = io.asked.findIndex(([how]) => how === "read");
    assert.deepEqual(io.asked.slice(0, firstRead).map(([how, path]) => [how, path]), landed.map((path) => ["want", path]),
      "the segments the ops land in, in key order, each asked for before any is read");
    assert.ok(io.asked.slice(firstRead).every(([how, , fetch]) => how === "read" && fetch), "then each is read, of a host that places them");
    assertSparseOutput(io, JOB, TableType, after, base);
  });

  it("takes its ops as a manifest directory as it takes a blob", async () => {
    const { files, before, base } = stagedTable();
    // Enough ops to span segments themselves.
    const after = new SortedMap(before.entries(), compareFor(StringType));
    for (let i = 0; i < 6_000; i++) after.set(key(2 * i + 1), row(2 * i + 1));
    const ops = opsBetween(TableType, before, after);
    const opsManifest = stage(files, "ops.beast2", opsTypeOf(TableType), ops);
    assert.ok(opsManifest.entries.length > 1, "the ops span segments");
    const { io, outcome } = await run(files);
    assertOutcome(outcome, ok);
    assertSparseOutput(io, JOB, TableType, after, base);

    const blob = new Map(files);
    for (const path of [...blob.keys()]) if (path.startsWith("ops.beast2")) blob.delete(path);
    blob.set("ops.beast2", encodeBeast2PagedFor(opsTypeOf(TableType))(ops as never));
    const paged = await run(blob);
    assertOutcome(paged.outcome, ok);
    assert.deepEqual(paged.io.files.get("out.beast2"), io.files.get("out.beast2"));
  });

  it("patches a Set, an empty collection, and a collection to nothing", async () => {
    // A Set.
    const names = new SortedSet(Array.from({ length: 30_000 }, (_, i) => key(2 * i)), compareFor(StringType));
    const setFiles = new Map<string, Uint8Array>();
    const setBase = stage(setFiles, "base.beast2", NamesType, names);
    const renamed = new SortedSet(names, compareFor(StringType));
    renamed.add(key(101));
    renamed.delete(key(40_000));
    setFiles.set("ops.beast2", opsBlob(NamesType, opsBetween(NamesType, names, renamed)));
    const set = await run(setFiles);
    assertOutcome(set.outcome, ok, "a Set");
    assertSparseOutput(set.io, JOB, NamesType, renamed, setBase);

    // An empty base, which holds no segment to land in.
    const empty = new SortedMap<string, Row>(undefined, compareFor(StringType));
    const emptyFiles = new Map<string, Uint8Array>();
    const emptyBase = stage(emptyFiles, "base.beast2", TableType, empty);
    assert.equal(emptyBase.entries.length, 0);
    const filled = tableOf(3_000);
    emptyFiles.set("ops.beast2", opsBlob(TableType, opsBetween(TableType, empty, filled)));
    const fill = await run(emptyFiles);
    assertOutcome(fill.outcome, ok, "an empty base");
    assertSparseOutput(fill.io, JOB, TableType, filled, emptyBase);

    // Every element deleted: a manifest of no entries, and no segment.
    const smallFiles = new Map<string, Uint8Array>();
    const small = tableOf(600);
    const smallBase = stage(smallFiles, "base.beast2", TableType, small);
    smallFiles.set("ops.beast2", opsBlob(TableType, opsBetween(TableType, small, empty)));
    const cleared = await run(smallFiles);
    assertOutcome(cleared.outcome, ok, "a base emptied");
    assertSparseOutput(cleared.io, JOB, TableType, empty, smallBase);
    assert.equal(decodeCollectionManifest(cleared.io.read("out.beast2")).entries.length, 0);

    // No op: the base's manifest again, and no segment read.
    const { files, before, base } = stagedTable();
    files.set("ops.beast2", opsBlob(TableType, new SortedMap(undefined, compareFor(StringType))));
    const same = await run(files);
    assertOutcome(same.outcome, ok, "no ops");
    assert.deepEqual(same.io.asked, [], "no segment is read");
    assertSparseOutput(same.io, JOB, TableType, before, base);
  });

  it("patches a collection of a recursive type, whose manifest and ops name it by other ids than a build does", async () => {
    const Part = RecursiveType((self) => StructType({ name: StringType, parts: ArrayType(self) }));
    const Parts = DictType(StringType, Part);
    type PartValue = { name: string; parts: PartValue[] };
    const part = (i: number): PartValue => ({ name: `part ${i}`, parts: i % 3 === 0 ? [] : [{ name: `sub ${i}`, parts: [{ name: "leaf", parts: [] }] }] });
    const before = new SortedMap(Array.from({ length: 4_000 }, (_, i) => [key(2 * i), part(i)] as [string, PartValue]), compareFor(StringType));
    const files = new Map<string, Uint8Array>();
    const base = stage(files, "base.beast2", Parts, before);
    const after = new SortedMap(before.entries(), compareFor(StringType));
    after.set(key(7), part(7));
    after.set(key(4_000), { name: "renamed", parts: [] });
    after.delete(key(6_000));
    files.set("ops.beast2", opsBlob(Parts, opsBetween(Parts, before, after)));
    const { io, outcome } = await run(files);
    assertOutcome(outcome, ok);
    assertSparseOutput(io, JOB, Parts, after, base);
  });

  it("runs each job on its own base, and writes every manifest once all have done their work", async () => {
    const files = new Map<string, Uint8Array>();
    const tables = [tableOf(5_000), tableOf(9_000)];
    const afters = tables.map((before, j) => {
      const after = new SortedMap(before.entries(), compareFor(StringType));
      after.set(key(2 * j + 301), row(j));
      return after;
    });
    const bases = tables.map((before, j) => stage(files, `base-${j}.beast2`, TableType, before));
    tables.forEach((before, j) => files.set(`ops-${j}.beast2`, opsBlob(TableType, opsBetween(TableType, before, afters[j]!))));
    const jobs: Job[] = [0, 1].map((j) => ({ base: `base-${j}.beast2`, ops: `ops-${j}.beast2`, output: `out-${j}.beast2` }));

    // The order the unit's files are written in: both jobs' segments, then
    // both manifests.
    const writes: string[] = [];
    class Recording extends InMemoryUnitIO {
      override write(path: string, bytes: Uint8Array): void {
        writes.push(path);
        super.write(path, bytes);
      }
    }
    const io = new Recording(files);
    const result = await executeUnit(patchUnit(jobs, { threads: 4n }), io, { platforms: noPackages });
    assertOutcome(result.outcome, ok);
    jobs.forEach((job, j) => assertSparseOutput(io, job, TableType, afters[j], bases[j]!));
    assert.deepEqual(writes.slice(-2), ["out-0.beast2", "out-1.beast2"], "the manifests are written last, in the jobs' order");
    assert.ok(writes.slice(0, -2).every((path) => path.includes(".segments/")), "after every job's segments");
    assert.equal(result.steps.length, 1, "a unit of one kind of work is one step");
    for (const phase of ["load", "compile", "execute", "output"] as const) assert.ok(result.steps[0]!.timings[phase] >= 0, phase);
  });

  it("resolves a patch job's paths against the unit's directory", () => {
    const unit = patchUnit([{ base: "base.beast2", ops: "ops.beast2", fold: "fold.beast2", output: "out.beast2" }, JOB]);
    const resolved = resolveUnitPaths(unit, (path) => `/work/${path}`);
    assert.equal(resolved.work.type, "patch");
    if (resolved.work.type !== "patch") return;
    assert.deepEqual(resolved.work.value.jobs.map((job) => [job.base, job.ops.type === "file" ? job.ops.value : job.ops.value.delta, job.fold.type === "some" ? job.fold.value : null, job.output]), [
      ["/work/base.beast2", "/work/ops.beast2", "/work/fold.beast2", "/work/out.beast2"],
      ["/work/base.beast2", "/work/ops.beast2", null, "/work/out.beast2"],
    ]);
    assert.equal(resolved.result, "/work/result.beast2");
  });
});

// =============================================================================
// Several jobs of one delta
// =============================================================================

describe("a patch unit's jobs of one delta", () => {
  const ARMS = ["first", "second"] as const;
  type Ops = SortedMap<string, unknown>;
  const opType = dictPatchOpsType(RowType);
  const DeltaKeyType = VariantType({ first: StringType, second: StringType });
  const DeltaType = DictType(DeltaKeyType, VariantType({ first: opType, second: opType }));
  const opsOf = (entries: [string, unknown][]): Ops => new SortedMap(entries, compareFor(StringType));

  /** A table for each arm, a delta that holds each arm's ops, and the unit that
   *  applies them, whose host places segments as they are read or does not. */
  function stagedDelta(ops: readonly [Ops, Ops]): { files: Map<string, Uint8Array>; before: SortedMap<string, Row>; bases: CollectionManifest[]; unit(fetch: boolean): Unit } {
    const files = new Map<string, Uint8Array>();
    const before = tableOf(9_000);
    const bases = ARMS.map((arm) => stage(files, `base-${arm}.beast2`, TableType, before));
    const changes = ARMS.flatMap((arm, i) => [...ops[i]!].map(([k, op]) => [variant(arm, k), variant(arm, op)] as [unknown, unknown]));
    stage(files, "delta.beast2", DeltaType, new SortedMap(changes, compareFor(DeltaKeyType) as (a: unknown, b: unknown) => -1 | 0 | 1));
    const unit = (fetch: boolean): Unit => ({
      work: variant("patch", {
        jobs: ARMS.map((arm) => ({
          base: `base-${arm}.beast2`,
          ops: variant("delta", { delta: "delta.beast2", arm, source: none, sum: false }),
          fold: none,
          output: `out-${arm}.beast2`,
        })),
      }),
      platforms: [],
      threads: 1n,
      fetch,
      result: "result.beast2",
    });
    return { files, before, bases, unit };
  }

  it("ask their host for every segment their changes land in, all of them, before any waits for one", async () => {
    const ops = [
      opsOf([[key(301), variant("insert", row(301))], [key(12_001), variant("insert", row(12_001))]]),
      opsOf([[key(4_001), variant("insert", row(4_001))], [key(17_001), variant("insert", row(17_001))]]),
    ] as const;
    const { files, before, bases, unit } = stagedDelta(ops);
    const { io, outcome } = await run(files, unit(true));
    assertOutcome(outcome, ok);
    const asked = io.asked.filter(([, path]) => path.startsWith("base-")).map(([how, path]) => [how, path]);
    const landed = ARMS.flatMap((arm, i) => landing(bases[i]!, StringType, ops[i]!.keys()).map((at) => `base-${arm}.beast2.segments/${bases[i]!.entries[at]!.hash}.beast2`));
    assert.equal(landed.length, 4, "two changes a job, two segments apart");
    assert.deepEqual(asked.slice(0, asked.findIndex(([how]) => how === "read")), landed.map((path) => ["want", path]),
      "both jobs' segments, each asked for before a segment of either is read");
    ARMS.forEach((arm, i) => {
      const after = applied(TableType, before, ops[i]);
      assertSparseOutput(io, { base: `base-${arm}.beast2`, ops: "delta.beast2", output: `out-${arm}.beast2` }, TableType, after, bases[i]!);
    });
  });

  it("end with the first job's that does not do its work, whether or not their host places segments", async () => {
    const good = opsOf([[key(5), variant("insert", row(5))]]);
    const bad = opsOf([[key(4_000), variant("insert", row(1))]]);
    const noManifest = new TextEncoder().encode("id,name\n");
    const cases: [name: string, ops: readonly [Ops, Ops], unread: (typeof ARMS)[number] | null, expected: (before: SortedMap<string, Row>) => UnitOutcome][] = [
      ["a conflict, ahead of a job that cannot be begun", [bad, good], "second",
        (before) => variant("conflict", { job: 0n, message: conflictOf(TableType, before, bad).message, locations: [] })],
      ["a job that cannot be begun, ahead of a conflict", [good, bad], "first",
        () => failed("patch: job 0: the base is not a Set's or a Dict's manifest")],
      ["a job that cannot be begun, after one that applies", [good, good], "second",
        () => failed("patch: job 1: the base is not a Set's or a Dict's manifest")],
      ["a conflict, after a job that applies", [good, bad], null,
        (before) => variant("conflict", { job: 1n, message: conflictOf(TableType, before, bad).message, locations: [] })],
    ];
    for (const [name, ops, unread, expected] of cases) {
      const { files, before, unit } = stagedDelta(ops);
      if (unread !== null) files.set(`base-${unread}.beast2`, noManifest);
      for (const fetch of [false, true]) {
        const { io, outcome } = await run(files, unit(fetch));
        assertOutcome(outcome, expected(before), `${name}, fetch ${fetch}`);
        for (const arm of ARMS) assert.ok(!io.files.has(`out-${arm}.beast2`), `${name}: no manifest for '${arm}'`);
      }
    }
  });

  it("land where a host that stages them ahead is told, given the manifest of each base changed and no other", async () => {
    const ops = [opsOf([[key(301), variant("insert", row(301))], [key(12_001), variant("insert", row(12_001))]]), opsOf([])] as const;
    const { files, before, bases, unit } = stagedDelta(ops);
    const { io, staged, landings } = await landingsOf(files, unit(false));
    assert.deepEqual(staged, [0], "the job whose arm is empty reads nothing of its base");
    assert.deepEqual(io.asked.filter(([, path]) => path.startsWith("base-")), [], "and no segment of a base is read");
    assert.deepEqual(landings[0], { manifest: bases[0], landed: landing(bases[0]!, StringType, ops[0].keys()) });
    assert.equal(landings[1], null);

    // With those segments staged, and any beside them the cut looks inside,
    // the unit does its work
    const { entries } = landings[0]!.manifest;
    for (const at of landings[0]!.landed) {
      for (const { hash } of entries.slice(Math.max(0, at - 1), at + 3)) {
        const path = `base-first.beast2.segments/${hash}.beast2`;
        io.makeDirectory("base-first.beast2.segments");
        io.write(path, files.get(path)!);
      }
    }
    assertOutcome((await executeUnit(unit(false), io, { platforms: noPackages })).outcome, ok);
    assertSparseOutput(io, { base: "base-first.beast2", ops: "delta.beast2", output: "out-first.beast2" }, TableType, applied(TableType, before, ops[0]), bases[0]!);
    assert.ok(!io.files.has("out-second.beast2"));
  });
});

/** What a host that stages a unit's segments ahead of it is told, given its
 *  files but the bases', whose manifests it places as it is asked for them. */
async function landingsOf(files: Map<string, Uint8Array>, unit: Unit): Promise<{ io: AskedIO; staged: number[]; landings: (UnitPatchLanding | null)[] }> {
  if (unit.work.type !== "patch") throw new Error("a patch unit");
  const { jobs } = unit.work.value;
  const io = new AskedIO([...files].filter(([path]) => !path.startsWith("base")));
  const staged: number[] = [];
  const landings = await patchUnitLandings(io, jobs, (at) => {
    staged.push(at);
    io.write(jobs[at]!.base, files.get(jobs[at]!.base)!);
    return Promise.resolve();
  });
  return { io, staged, landings };
}

describe("where a patch unit's file of ops lands", () => {
  it("is told of a file of none, whose base the unit reads all the same", async () => {
    const { files, base } = stagedTable();
    files.set("ops.beast2", opsBlob(TableType, new SortedMap(undefined, compareFor(StringType))));
    const { io, staged, landings } = await landingsOf(files, patchUnit([JOB]));
    assert.deepEqual([staged, landings], [[0], [{ manifest: base, landed: [] }]]);
    assertOutcome((await executeUnit(patchUnit([JOB]), io, { platforms: noPackages })).outcome, ok);
  });

  it("is untold of a job that cannot be made ready, of which the unit itself says why", async () => {
    const { files, before } = stagedTable();
    files.set("ops.beast2", opsBlob(TableType, opsBetween(TableType, before, editOf(before))));
    const text = new TextEncoder().encode("id,name\n");
    const delta: Unit = { ...patchUnit([]), work: variant("patch", { jobs: [{
      base: JOB.base, ops: variant("delta", { delta: "delta.beast2", arm: "first", source: none, sum: false }), fold: none, output: JOB.output,
    }] }) };
    for (const [name, unit, changed, said] of [
      ["a base that is no manifest", patchUnit([JOB]), "base.beast2", "patch: job 0: the base is not a Set's or a Dict's manifest"],
      ["ops that do not read", patchUnit([JOB]), "ops.beast2", "patch: job 0: the ops cannot be read as a Dict in key order"],
      ["a delta that is none", delta, "delta.beast2", "patch: job 0: the delta is not a Dict's manifest"],
    ] as const) {
      const { io, landings } = await landingsOf(new Map(files).set(changed, text), unit);
      assert.deepEqual(landings, [null], name);
      assertOutcome((await executeUnit(unit, io, { platforms: noPackages })).outcome, failed(said), name);
    }
  });
});

// =============================================================================
// Conflicts
// =============================================================================

describe("a patch unit's conflict", () => {
  /** Ops that do not apply to `before`, each with what makes it so. */
  const stale = (before: SortedMap<string, Row>): [name: string, ops: SortedMap<string, unknown>][] => [
    ["an insert of a key the collection holds", new SortedMap([[key(8_000), variant("insert", row(1))]], compareFor(StringType))],
    ["a delete of a key it does not hold", new SortedMap([[key(8_001), variant("delete", row(8_001))]], compareFor(StringType))],
    ["a delete of another value than it holds", new SortedMap([[key(8_000), variant("delete", row(1))]], compareFor(StringType))],
    ["an update of a key it does not hold", new SortedMap([[key(8_001), variant("update", (diffFor(RowType) as (a: Row, b: Row) => unknown)(row(1), row(2)))]], compareFor(StringType))],
    ["an update from another value than it holds", new SortedMap([[key(8_000), variant("update", (diffFor(RowType) as (a: Row, b: Row) => unknown)(row(1), row(2)))]], compareFor(StringType))],
    ["the second of two ops, after one that applies", new SortedMap<string, unknown>([
      [key(3), variant("insert", row(3))],
      [key(8_000), variant("insert", before.get(key(8_000))!)],
      [key(30_001), variant("delete", row(1))],
    ], compareFor(StringType))],
  ];

  for (const [index, name] of stale(tableOf(1)).map(([name], i) => [i, name] as const)) {
    it(`is ${name}, in applyFor's words, and leaves no manifest`, async () => {
      const { files, before } = stagedTable();
      const ops = stale(before)[index]![1];
      files.set("ops.beast2", opsBlob(TableType, ops));
      const expected = conflictOf(TableType, before, ops);
      const { io, outcome } = await run(files);
      assertOutcome(outcome, variant("conflict", { job: 0n, message: expected.message, locations: [] }));
      assert.ok(!io.files.has("out.beast2"), "no manifest is written");
    });
  }

  it("names the job, leaves no job's manifest, and is the first job's that did not do its work", async () => {
    const files = new Map<string, Uint8Array>();
    const before = tableOf(5_000);
    for (const j of [0, 1, 2]) stage(files, `base-${j}.beast2`, TableType, before);
    const good = new SortedMap<string, unknown>([[key(5), variant("insert", row(5))]], compareFor(StringType));
    const bad = new SortedMap<string, unknown>([[key(6), variant("insert", row(6))], [key(4_000), variant("insert", row(1))]], compareFor(StringType));
    const worse = new SortedMap<string, unknown>([[key(2_001), variant("delete", row(1))]], compareFor(StringType));
    files.set("good.beast2", opsBlob(TableType, good));
    files.set("bad.beast2", opsBlob(TableType, bad));
    files.set("worse.beast2", opsBlob(TableType, worse));
    const jobs = (opsOf: string[]): Job[] => opsOf.map((ops, j) => ({ base: `base-${j}.beast2`, ops, output: `out-${j}.beast2` }));

    const second = await run(files, patchUnit(jobs(["good.beast2", "bad.beast2", "worse.beast2"]), { threads: 4n }));
    assertOutcome(second.outcome, variant("conflict", { job: 1n, message: conflictOf(TableType, before, bad).message, locations: [] }));
    for (const j of [0, 1, 2]) assert.ok(!second.io.files.has(`out-${j}.beast2`), `no manifest for job ${j}`);

    // A job that cannot do its work at all, ahead of one that conflicts, is
    // the unit's outcome: the first in the jobs' order.
    files.set("text.beast2", new TextEncoder().encode("not ops"));
    const first = await run(files, patchUnit(jobs(["text.beast2", "bad.beast2", "good.beast2"])));
    assertOutcome(first.outcome, failed("patch: job 0: the ops cannot be read as a Dict in key order"));
    for (const j of [0, 1, 2]) assert.ok(!first.io.files.has(`out-${j}.beast2`), `no manifest for job ${j}`);
  });

  it("is raised to a caller of the jobs as an error of its own", async () => {
    const { files, before } = stagedTable();
    const ops = new SortedMap<string, unknown>([[key(8_000), variant("insert", row(1))]], compareFor(StringType));
    files.set("ops.beast2", opsBlob(TableType, ops));
    const io = new InMemoryUnitIO(files);
    await assert.rejects(
      patchUnitJobs(io, patchUnitJobsOf([JOB]), { fetch: false }),
      (err) => err instanceof UnitPatchConflictError && err.job === 0 && err.message === conflictOf(TableType, before, ops).message && err.locations.length === 0,
    );
  });
});

/** A unit's jobs, as `patchUnitJobs` takes them. */
function patchUnitJobsOf(jobs: Job[]): Extract<Unit["work"], { type: "patch" }>["value"]["jobs"] {
  const work = patchUnit(jobs).work;
  if (work.type !== "patch") throw new Error("a patch unit");
  return work.value.jobs;
}

// =============================================================================
// A fold
// =============================================================================

describe("a patch unit's fold", () => {
  /** Adds a change to the total a key holds; a total of zero leaves the key
   *  absent, and one below zero is refused. */
  const addToTotal = East.function([StringType, OptionType(IntegerType), IntegerType], OptionType(IntegerType), ($, _key, held, change) => {
    const total = $.let(held.match({ none: ($, _none) => change, some: ($, value) => value.add(change) }));
    $.if(East.less(total, 0n), ($) => {
      $.error(East.str`a total below zero: ${total}`);
    });
    return East.equal(total, 0n).ifElse(
      ($) => East.value(none, OptionType(IntegerType)),
      ($) => East.value(some(total), OptionType(IntegerType)),
    );
  });
  const ChangesType = DictType(StringType, IntegerType);

  /** Totals at every second key. */
  const totalsOf = (n: number): SortedMap<string, bigint> =>
    new SortedMap(Array.from({ length: n }, (_, i) => [key(2 * i), BigInt(i + 1)] as [string, bigint]), compareFor(StringType));

  /** A base of totals, the fold, and changes. */
  function stagedTotals(changes: [string, bigint][], fold: EastIR<any[], any> = addToTotal.toIR()): { files: Map<string, Uint8Array>; before: SortedMap<string, bigint>; base: CollectionManifest } {
    const files = new Map<string, Uint8Array>([["fold.beast2", encodeEastIR(fold)]]);
    const before = totalsOf(40_000);
    const base = stage(files, "base.beast2", TotalsType, before);
    assert.ok(base.entries.length > 8, `the base spans segments: ${base.entries.length}`);
    files.set("ops.beast2", encodeBeast2For(ChangesType)(new SortedMap(changes, compareFor(StringType))));
    return { files, before, base };
  }

  const FOLD_JOB: Job = { ...JOB, fold: "fold.beast2" };

  it("folds each change into the value its key holds: a value set, changed, and taken away", async () => {
    const changes: [string, bigint][] = [
      [key(1), 7n],              // absent, set
      [key(20_000), 5n],         // held, changed
      [key(40_000), -20_001n],   // held, to zero: taken away
      [key(60_001), 0n],         // absent, and left so
    ];
    const { files, before, base } = stagedTotals(changes);
    const after = new SortedMap(before.entries(), compareFor(StringType));
    after.set(key(1), 7n);
    after.set(key(20_000), before.get(key(20_000))! + 5n);
    after.delete(key(40_000));
    const { io, outcome } = await run(files, patchUnit([FOLD_JOB]));
    assertOutcome(outcome, ok);
    assertSparseOutput(io, FOLD_JOB, TotalsType, after, base);
  });

  it("refuses the job with the error its fold raises, at the fold's lines, as a conflict", async () => {
    const { files } = stagedTotals([[key(3), 4n], [key(20_000), -1_000_000n], [key(60_000), -1_000_000n]]);
    let raised: EastError | undefined;
    try {
      addToTotal.toIR().compile([])(key(20_000), some(10_001n), -1_000_000n);
    } catch (err) {
      if (err instanceof EastError) raised = err;
    }
    assert.ok(raised !== undefined && raised.location.length > 0, "the fold raises an error with a location");
    const { io, outcome } = await run(files, patchUnit([FOLD_JOB]));
    assertOutcome(outcome, variant("conflict", { job: 0n, message: raised.eastMessage, locations: raised.location }));
    assert.equal(raised.eastMessage, "a total below zero: -989999");
    assert.ok(!io.files.has("out.beast2"), "no manifest is written");
  });

  it("refuses a fold that is not a function over the base's key and value, before its ops are read", async () => {
    const wrong: [name: string, fold: EastIR<any[], any>][] = [
      ["of two arguments", East.function([StringType, OptionType(IntegerType)], OptionType(IntegerType), (_$, _key, held) => held).toIR()],
      ["over another key", East.function([IntegerType, OptionType(IntegerType), IntegerType], OptionType(IntegerType), (_$, _key, held, _change) => held).toIR()],
      ["over another value", East.function([StringType, OptionType(StringType), IntegerType], OptionType(StringType), (_$, _key, held, _change) => held).toIR()],
      ["that returns the value bare", East.function([StringType, OptionType(IntegerType), IntegerType], IntegerType, (_$, _key, _held, change) => change).toIR()],
    ];
    for (const [name, fold] of wrong) {
      // Ops that do not read: the fold is refused first.
      const { files } = stagedTotals([], fold);
      files.set("ops.beast2", new TextEncoder().encode("not ops"));
      const { io, outcome } = await run(files, patchUnit([FOLD_JOB]));
      const got = printTypeValue((fold.ir as { value: { type: EastTypeValue } }).value.type);
      assertOutcome(outcome, failed(`patch: job 0: fold: expected a function (K, Option<V>, A) -> Option<V> over the base (K = .String, V = .Integer), got ${got}`), name);
      assert.deepEqual(io.asked, [], `${name}: no segment is read`);
    }
  });

  it("refuses a fold for a Set, and a fold that calls a platform function", async () => {
    const names = new SortedSet([key(1), key(2)], compareFor(StringType));
    const setFiles = new Map<string, Uint8Array>([["fold.beast2", encodeEastIR(addToTotal.toIR())]]);
    stage(setFiles, "base.beast2", NamesType, names);
    setFiles.set("ops.beast2", encodeBeast2For(ChangesType)(new SortedMap(undefined, compareFor(StringType))));
    const set = await run(setFiles, patchUnit([FOLD_JOB]));
    assertOutcome(set.outcome, failed("patch: job 0: a fold gives the value a Dict holds under a key, and the base is a Set"));

    const now = East.platform("patch_spec_bonus", [], IntegerType);
    const calling = East.function([StringType, OptionType(IntegerType), IntegerType], OptionType(IntegerType), (_$, _key, _held, change) =>
      East.value(some(change.add(now())), OptionType(IntegerType)));
    const { files } = stagedTotals([[key(1), 1n]], calling.toIR());
    const called = await run(files, patchUnit([FOLD_JOB]));
    assertOutcome(called.outcome, failed("patch: job 0: its fold calls a platform function, and a patch calls none"));
  });

  it("holds its changes to the type its fold takes", async () => {
    const { files } = stagedTotals([[key(1), 1n]]);
    files.set("ops.beast2", encodeBeast2For(DictType(StringType, StringType))(new SortedMap([[key(1), "one"]], compareFor(StringType))));
    const { outcome } = await run(files, patchUnit([FOLD_JOB]));
    assertOutcome(outcome, failed(`patch: job 0: the ops hold ${printType(DictType(StringType, StringType))}, and its fold takes ${printType(ChangesType)}`));
  });
});

// =============================================================================
// Refusals
// =============================================================================

describe("a patch unit's refusals", () => {
  it("refuses a unit that names platforms, asking its host for none", async () => {
    const { files, before } = stagedTable();
    files.set("ops.beast2", opsBlob(TableType, opsBetween(TableType, before, editOf(before))));
    const io = new InMemoryUnitIO(files);
    const asked: string[] = [];
    const result = await executeUnit(patchUnit([JOB], { platforms: ["pkg"] }), io, {
      platforms: (name) => {
        asked.push(name);
        return [];
      },
    });
    assertOutcome(result.outcome, failed("exec: patch: a patch calls no platform function, and its unit names platforms"));
    assert.deepEqual(asked, []);
    assert.ok(!io.files.has("out.beast2"));
  });

  it("refuses a base that is not a Set's or a Dict's manifest under the Writer's rule and header", async () => {
    const { files, before, base } = stagedTable();
    files.set("ops.beast2", opsBlob(TableType, opsBetween(TableType, before, editOf(before))));
    const withBase = (bytes: Uint8Array): Map<string, Uint8Array> => new Map(files).set("base.beast2", bytes);
    const rows = Array.from({ length: 3_000 }, (_, i) => key(i));
    const cases: [name: string, base: Uint8Array, message: string][] = [
      ["a blob that is no manifest", encodeBeast2PagedFor(TableType)(before), "the base is not a Set's or a Dict's manifest"],
      ["bytes that are no beast2", new TextEncoder().encode("id,name\n"), "the base is not a Set's or a Dict's manifest"],
      ["an Array's manifest", written(ArrayType(StringType), rows).manifest, "the base is not a Set's or a Dict's manifest"],
      ["a manifest of manifests", encodeCollectionManifest({ ...base, level: 1n }), "the base is not a Set's or a Dict's manifest"],
      ["another cut rule", encodeCollectionManifest({ ...base, rule: "cdc/keyed/other" }), "the base is cut under another rule than the Writer's"],
      ["another header", encodeCollectionManifest({ ...base, header: sha256Hex(new Uint8Array([1, 2, 3])) }), "the base is under another header than the Writer's"],
      ["a segment of no elements", encodeCollectionManifest({ ...base, entries: base.entries.map((entry, i) => i === 2 ? { ...entry, count: 0n } : entry) }), "the base's manifest is not one the Writer writes"],
      ["a segment named by no hash", encodeCollectionManifest({ ...base, entries: base.entries.map((entry, i) => i === 2 ? { ...entry, hash: "../../ops" } : entry) }), "the base's manifest is not one the Writer writes"],
      ["fences out of order", encodeCollectionManifest({ ...base, entries: [base.entries[1]!, base.entries[0]!, ...base.entries.slice(2)] }), "the base's manifest is not one the Writer writes"],
      ["a fence twice", encodeCollectionManifest({ ...base, entries: [base.entries[0]!, ...base.entries] }), "the base's manifest is not one the Writer writes"],
      ["a fence that is no key", encodeCollectionManifest({ ...base, entries: base.entries.map((entry, i) => i === 2 ? { ...entry, fence: new Uint8Array([0xff, 0xff, 0xff]) } : entry) }), "the base's manifest is not one the Writer writes"],
    ];
    for (const [name, bytes, message] of cases) {
      const { io, outcome } = await run(withBase(bytes));
      assertOutcome(outcome, failed(`patch: job 0: ${message}`), name);
      assert.deepEqual(io.asked, [], `${name}: no segment is read`);
      assert.ok(!io.files.has("out.beast2"), `${name}: no manifest is written`);
    }
  });

  it("refuses ops of another type than a patch of the base holds, by their header, and ops that do not read", async () => {
    const { files, before } = stagedTable();
    const good = opsBetween(TableType, before, editOf(before));
    const opsType = opsTypeOf(TableType);
    const entries = [...good.entries()] as [string, unknown][];
    /** Ops whose segments each hold the entries given, in the order given. */
    const segmentsOf = (...segments: [string, unknown][][]): Uint8Array =>
      spliceBeast2(segments.map((pairs) => encodeBeast2PagedFor(opsType)(new SortedMap(pairs, compareFor(StringType)) as never)));
    const cases: [name: string, ops: Uint8Array, message: string][] = [
      ["the value itself", encodeBeast2For(TableType)(tableOf(3)),
        `the ops hold ${printType(TableType)}, and a patch of the base holds ${printType(opsType)}`],
      ["bytes that are no beast2", new TextEncoder().encode("not ops"), "the ops cannot be read as a Dict in key order"],
      ["an empty file", new Uint8Array(0), "the ops cannot be read as a Dict in key order"],
      ["segments whose keys do not ascend", segmentsOf([entries[2]!], [entries[0]!, entries[1]!]), "the ops cannot be read as a Dict in key order"],
      ["a key twice", segmentsOf([entries[0]!], [entries[0]!]), "the ops cannot be read as a Dict in key order"],
      ["a blob cut short", opsBlob(TableType, good).subarray(0, opsBlob(TableType, good).length - 9), "the ops cannot be read as a Dict in key order"],
    ];
    for (const [name, ops, message] of cases) {
      const { io, outcome } = await run(new Map(files).set("ops.beast2", ops));
      assertOutcome(outcome, failed(`patch: job 0: ${message}`), name);
      assert.deepEqual(io.asked, [], `${name}: no segment of the base is read`);
      assert.ok(!io.files.has("out.beast2"), `${name}: no manifest is written`);
    }

    // Ops named by a file that is not beast2 at all.
    const { outcome } = await run(new Map(files).set("ops.json", new TextEncoder().encode("{}")), patchUnit([{ ...JOB, ops: "ops.json" }]));
    assertOutcome(outcome, failed("patch: job 0: the ops cannot be read as a Dict in key order"));
  });

  it("refuses a segment that does not hold the bytes it is named for, or is not the segment its entry describes", async () => {
    const { files, before, base } = stagedTable();
    const ops = opsBetween(TableType, before, editOf(before));
    files.set("ops.beast2", opsBlob(TableType, ops));
    const at = landing(base, StringType, ops.keys())[1]!;
    const entry = base.entries[at]!;
    const file = `base.beast2.segments/${entry.hash}.beast2`;
    const segment = files.get(file)!;
    const other = files.get(`base.beast2.segments/${base.entries[at + 3]!.hash}.beast2`)!;

    // Other bytes under the segment's name.
    const flipped = segment.slice();
    flipped[flipped.length - 40]! ^= 0x01;
    for (const [name, bytes] of [["a byte changed", flipped], ["cut short", segment.subarray(0, segment.length - 7)], ["another segment's bytes", other], ["no bytes", new Uint8Array(0)]] as const) {
      const { io, outcome } = await run(new Map(files).set(file, bytes));
      assertOutcome(outcome, failed(`patch: job 0: segment ${entry.hash} of the base does not hold the bytes it is named for`), name);
      assert.ok(!io.files.has("out.beast2"), `${name}: no manifest is written`);
    }

    // The bytes it is named for, under an entry that says otherwise.
    const entryAs = (change: Partial<typeof entry>): Uint8Array =>
      encodeCollectionManifest({ ...base, entries: base.entries.map((held, i) => i === at ? { ...held, ...change } : held) });
    const named = (bytes: Uint8Array): { hash: string; bytes: bigint } => ({ hash: sha256Hex(bytes), bytes: BigInt(bytes.length) });
    const notASegment = encodeBeast2For(TableType)(tableOf(2));
    const strings = written(DictType(StringType, StringType), [[key(2 * 4_000), "x"]]);
    const stringSegment = [...strings.segments.values()][0]!;
    // The key before the segment's first: a fence in order that is not its
    // first key.
    const firstKey = decodeBeast2FenceFor(StringType)(entry.fence) as string;
    const before1 = encodeBeast2FenceFor(StringType)(key(Number(firstKey.slice(1)) - 1));
    // The segment and the one after it as one: its fence its first key, and
    // its last keys at and past the next segment's fence.
    const both = new SortedMap([
      ...decodeBeast2For(TableType)(segment).entries(),
      ...decodeBeast2For(TableType)(files.get(`base.beast2.segments/${base.entries[at + 1]!.hash}.beast2`)!).entries(),
    ], compareFor(StringType));
    const overrun = encodeBeast2SegmentsFor(TableType)([both]);
    const fileOf = (bytes: Uint8Array): [string, Uint8Array] => [`base.beast2.segments/${sha256Hex(bytes)}.beast2`, bytes];
    const misdescribed: [name: string, manifest: Uint8Array, extra: [string, Uint8Array][]][] = [
      ["another count", entryAs({ count: entry.count + 1n }), []],
      ["another size", entryAs({ bytes: entry.bytes + 1n }), []],
      ["another fence than its first key", entryAs({ fence: before1 }), []],
      ["a blob that is no segment", entryAs({ ...named(notASegment), count: 2n }), [fileOf(notASegment)]],
      ["a segment of another type", entryAs({ ...named(stringSegment), count: 1n }), [fileOf(stringSegment)]],
      ["a segment that runs past the next one's fence", entryAs({ ...named(overrun), count: BigInt(both.size) }), [fileOf(overrun)]],
    ];
    for (const [name, manifest, extra] of misdescribed) {
      const staged = new Map(files).set("base.beast2", manifest);
      for (const [path, bytes] of extra) staged.set(path, bytes);
      const { io, outcome } = await run(staged);
      assertOutcome(outcome, failed("patch: job 0: a segment of the base is not the segment its manifest entry describes"), name);
      assert.ok(!io.files.has("out.beast2"), `${name}: no manifest is written`);
    }
  });

  it("reports the first refusal in key order: a conflict before a bad segment, and a bad segment before a conflict", async () => {
    const { files, before, base } = stagedTable();
    // Two ops far apart: the first lands in an early segment, the second in a
    // late one.
    const early = key(4_000);
    const late = key(30_000);
    const [atEarly, atLate] = landing(base, StringType, [early, late]) as [number, number];
    assert.ok(atLate > atEarly + 1);
    const corrupt = (staged: Map<string, Uint8Array>, at: number): void => {
      const file = `base.beast2.segments/${base.entries[at]!.hash}.beast2`;
      const bytes = staged.get(file)!.slice();
      bytes[bytes.length - 40]! ^= 0x01;
      staged.set(file, bytes);
    };

    // A conflict early, a bad segment late.
    const first = new Map(files);
    const conflictFirst = new SortedMap<string, unknown>([[early, variant("insert", row(1))], [late, variant("delete", before.get(late)!)]], compareFor(StringType));
    first.set("ops.beast2", opsBlob(TableType, conflictFirst));
    corrupt(first, atLate);
    assertOutcome((await run(first)).outcome, variant("conflict", { job: 0n, message: conflictOf(TableType, before, conflictFirst).message, locations: [] }));

    // A bad segment early, a conflict late.
    const second = new Map(files);
    const conflictLast = new SortedMap<string, unknown>([[early, variant("delete", before.get(early)!)], [late, variant("insert", row(1))]], compareFor(StringType));
    second.set("ops.beast2", opsBlob(TableType, conflictLast));
    corrupt(second, atEarly);
    assertOutcome((await run(second)).outcome, failed(`patch: job 0: segment ${base.entries[atEarly]!.hash} of the base does not hold the bytes it is named for`));
  });

  it("fails, in its IO's words, on a segment its host has not staged and does not place", async () => {
    const { files, before, base } = stagedTable();
    const ops = opsBetween(TableType, before, editOf(before));
    files.set("ops.beast2", opsBlob(TableType, ops));
    const hash = base.entries[landing(base, StringType, ops.keys())[0]!]!.hash;
    files.delete(`base.beast2.segments/${hash}.beast2`);
    const { io, outcome } = await run(files);
    assertOutcome(outcome, failed(`patch: job 0: no such file: base.beast2.segments/${hash}.beast2`));
    assert.ok(!io.files.has("out.beast2"));

    // And in its host's, when the host says why it cannot place one.
    class Refusing extends InMemoryUnitIO {
      override segment(path: string, fetch: boolean): void {
        if (fetch && !this.files.has(path)) throw new Error(`segment ${path} cannot be placed: the store is closed`);
      }
    }
    const refusing = new Refusing(files);
    const result = await executeUnit(patchUnit([JOB], { fetch: true }), refusing, { platforms: noPackages });
    assertOutcome(result.outcome, failed(`patch: job 0: segment base.beast2.segments/${hash}.beast2 cannot be placed: the store is closed`));
  });

  it("refuses a patch of a Null-valued Dict's ops given as a Set's, the two being different types", async () => {
    // A Set<String> and a Dict<String, Null> hold the same keys, and their
    // patches' ops differ: each base takes only its own.
    const Flags = DictType(StringType, NullType);
    const flags = new SortedMap([[key(1), null], [key(2), null]] as [string, null][], compareFor(StringType));
    const files = new Map<string, Uint8Array>();
    stage(files, "base.beast2", Flags, flags);
    files.set("ops.beast2", opsBlob(NamesType, new SortedMap([[key(3), variant("insert", null)]], compareFor(StringType))));
    const { outcome } = await run(files);
    assertOutcome(outcome, failed(`patch: job 0: the ops hold ${printType(opsTypeOf(NamesType))}, and a patch of the base holds ${printType(opsTypeOf(Flags))}`));
  });
});
