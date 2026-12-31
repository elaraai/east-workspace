/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The store's door.
 *
 * One property carries the module, and every test asks it a different way:
 * **whichever way a collection arrives — as elements, as a stock runner's
 * output, as foreign bytes, as collections already stored — it is stored as
 * the one manifest the Writer writes for its value**. The second is what the
 * door exists to make cheap: what it can carry over by reference, it does not
 * read. What a patch unit wrote over a stored collection is held to both: the
 * manifest stored is the Writer's for the value `applyFor` gives, and no segment
 * of the collection is read to store it.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  ArrayType, Beast2ManifestWriter, DictType, InMemoryUnitIO, IntegerType, SEGMENT_RULE_KEYED, SetType, SortedMap, StringType,
  StructType, applyFor, carveBeast2, compareFor, decodeBeast2For, decodeCollectionManifest, dictPatchOpsType, diffFor, encodeBeast2For,
  encodeBeast2PagedFor, encodeCollectionManifest, executeUnit, none, readBeast2Extents, unitOutcomeReport, variant,
  type CollectionManifest, type EastTypeValue, type ValueTypeOf,
} from '@elaraai/east';
import { DatasetSegments } from './dataset-open.js';
import { storeCollection, storeDatasetBytes, storePatchOutput } from './store-collection.js';
import { storeDatasetFile, storePatchOutputFile } from './store-collection-file.js';
import { datasetWrite } from './trees.js';
import { createTempDir, createTestRepo, encodeInSegmentsOf, removeTempDir, removeTestRepo, storeSegmentsOf } from './test-helpers.js';
import { LocalStorage } from './storage/local/index.js';
import type { StorageBackend } from './storage/interfaces.js';

const RowType = StructType({ id: IntegerType, name: StringType });
const TableType = DictType(StringType, RowType);
type Row = ValueTypeOf<typeof RowType>;

const stringOrder = compareFor(StringType);
const key = (i: number): string => `k${String(i).padStart(7, '0')}`;
const row = (i: number): Row => ({ id: BigInt(i), name: `row-${i}` });
/** A table of `n` rows, row `i` under `key(i)`. */
const tableOf = (n: number): SortedMap<string, Row> =>
  new SortedMap(Array.from({ length: n }, (_, i): [string, Row] => [key(i), row(i)]), stringOrder);
const applyTable = applyFor(TableType) as (base: unknown, patch: unknown) => SortedMap<string, Row>;
const rowDiff = diffFor(RowType) as (a: Row, b: Row) => unknown;
/** Operations by key, in key order: what a patch of a table holds. */
const opsOf = (entries: Iterable<[string, unknown]> = []): SortedMap<string, unknown> => new SortedMap(entries, stringOrder);
/** A rename of row `i` of {@link tableOf}'s table, as East's patch has it. */
const rename = (i: number): [string, unknown] => [key(i), variant('update', rowDiff(row(i), { id: BigInt(i), name: `row-${i}!` }))];

describe("the store's door", () => {
  let repo: string;
  let dir: string;
  let storage: StorageBackend;

  beforeEach(() => {
    repo = createTestRepo();
    dir = createTempDir();
    storage = new LocalStorage(dirname(repo));
  });

  afterEach(() => {
    removeTestRepo(repo);
    removeTempDir(dir);
  });

  it('stores elements as the manifest the value path writes', async () => {
    const value = new SortedMap<string, Row>(
      Array.from({ length: 20_000 }, (_, i): [string, Row] => [`k${String(i).padStart(7, '0')}`, { id: BigInt(i), name: `row-${i}` }]),
      compareFor(StringType));
    const stored = await storeCollection(storage, repo, TableType, [{ elements: value.entries() }]);
    assert.equal(stored, await datasetWrite(storage, repo, value, TableType));
    const segments = await DatasetSegments.open(storage, repo, stored);
    assert.notEqual(segments.manifest, null);
    assert.ok(segments.segmentCount > 1, `20,000 rows should span segments, not ${segments.segmentCount}`);
  });

  it("stores a stock runner's output as the segments the file holds, and one it cannot carve as foreign bytes", async () => {
    const value = new SortedMap<string, Row>(
      Array.from({ length: 20_000 }, (_, i): [string, Row] => [`k${String(i).padStart(7, '0')}`, { id: BigInt(i), name: `row-${i}` }]),
      compareFor(StringType));
    const expected = await datasetWrite(storage, repo, value, TableType);

    const output = encodeBeast2PagedFor(TableType)(value);
    const path = join(dir, 'output.beast2');
    writeFileSync(path, output);
    const stored = await storeDatasetFile(storage, repo, path, { canonical: true });
    assert.equal(stored, expected);
    const extents = readBeast2Extents(output);
    const segments = await DatasetSegments.open(storage, repo, stored);
    assert.equal(segments.segmentCount, extents.offsets.length);
    for (let i = 0; i < segments.segmentCount; i++) {
      assert.deepEqual(new Uint8Array(await segments.segment(i)), carveBeast2(output, i, i + 1, extents), `segment ${i} is the file's own`);
    }

    // No index to carve by: the output is read as any other program's is.
    const whole = join(dir, 'whole.beast2');
    writeFileSync(whole, encodeBeast2For(TableType)(value));
    assert.equal(await storeDatasetFile(storage, repo, whole, { canonical: true }), expected);
  });

  it("adopts a runner directory's segments sixteen at a time, and writes the manifest once they have settled", async () => {
    const value = new SortedMap<string, Row>(
      Array.from({ length: 40_000 }, (_, i): [string, Row] => [`k${String(i).padStart(7, '0')}`, { id: BigInt(i), name: `row-${i}` }]),
      compareFor(StringType));
    // The directory a stock runner writes a collection as: the manifest, and
    // each object it names in a sibling directory, named by its SHA-256.
    const manifestFile = join(dir, 'output.beast2');
    mkdirSync(`${manifestFile}.segments`);
    const writer = new Beast2ManifestWriter(TableType, {
      object: (hash, bytes) => writeFileSync(join(`${manifestFile}.segments`, `${hash}.beast2`), bytes),
      manifest: (bytes) => writeFileSync(manifestFile, bytes),
    });
    for (const entry of value.entries()) writer.add(entry);
    writer.finish();
    assert.ok(writer.segments > 16, `more segments than are adopted at once: ${writer.segments}`);

    // Each adoption held until sixteen are, as a remote store holds its
    // requests, and then all go on: so the most adopted at once is what the
    // door starts, never a race against a timer. Were sixteen never adopted at
    // once, each would go on after a long while, and the count below fail.
    const objects = storage.objects;
    const adoptFile = objects.adoptFile.bind(objects);
    const write = objects.write.bind(objects);
    let adopting = 0;
    let peak = 0;
    let writesWhileAdopting = 0;
    let sixteen = (): void => {};
    const together = new Promise<void>((resolve) => { sixteen = resolve; });
    objects.adoptFile = async (r: string, file: string, hash?: string) => {
      adopting++;
      peak = Math.max(peak, adopting);
      if (adopting >= 16) sixteen();
      await Promise.race([together, new Promise((resolve) => setTimeout(resolve, 10_000).unref())]);
      try {
        return await adoptFile(r, file, hash);
      } finally {
        adopting--;
      }
    };
    objects.write = (r: string, bytes: Uint8Array) => {
      if (adopting > 0) writesWhileAdopting++;
      return write(r, bytes);
    };
    const stored = await storeDatasetFile(storage, repo, manifestFile, { canonical: true });
    objects.adoptFile = adoptFile;
    objects.write = write;

    assert.equal(stored, await datasetWrite(storage, repo, value, TableType));
    assert.equal(peak, 16, 'sixteen segments adopted at once, never more');
    assert.equal(writesWhileAdopting, 0, 'the manifest is written once every segment has settled');
  });

  it('re-cuts foreign bytes, whatever layout they came in and however they arrive', async () => {
    const value = new SortedMap<string, Row>(
      Array.from({ length: 20_000 }, (_, i): [string, Row] => [`k${String(i).padStart(7, '0')}`, { id: BigInt(i), name: `row-${i}` }]),
      compareFor(StringType));
    const expected = await datasetWrite(storage, repo, value, TableType);
    const layouts: [string, Uint8Array][] = [
      ['batched by count', encodeInSegmentsOf(TableType, 1_000)(value)],
      ['encoded whole', encodeBeast2For(TableType)(value)],
      ['v4', encodeBeast2For(TableType, { version: 4 })(value)],
    ];
    for (const [layout, bytes] of layouts) {
      const path = join(dir, `${layout}.beast2`);
      writeFileSync(path, bytes);
      assert.equal(await storeDatasetFile(storage, repo, path), expected, `a file, ${layout}`);
      assert.equal(await storeDatasetBytes(storage, repo, bytes), expected, `bytes, ${layout}`);
      assert.equal(
        await storeCollection(storage, repo, TableType, [{ stored: await storage.objects.write(repo, bytes) }]),
        expected, `a blob in the store, ${layout}`);
    }
  });

  it('reads an upload as it arrives, a byte at a time', async () => {
    const value = new SortedMap<string, Row>(
      Array.from({ length: 3_000 }, (_, i): [string, Row] => [`k${String(i).padStart(7, '0')}`, { id: BigInt(i), name: `row-${i}` }]),
      compareFor(StringType));
    const bytes = encodeInSegmentsOf(TableType, 250)(value);
    const chunks = (function* () {
      for (let at = 0; at < bytes.length; at++) yield bytes.subarray(at, at + 1);
    })();
    assert.equal(await storeCollection(storage, repo, TableType, [{ chunks }]), await datasetWrite(storage, repo, value, TableType));
  });

  it('assembles stored collections in order, reading nothing but at the seam', async () => {
    const whole = new SortedMap<string, Row>(
      Array.from({ length: 12_000 }, (_, i): [string, Row] => [`k${String(i).padStart(7, '0')}`, { id: BigInt(i), name: `row-${i}` }]),
      compareFor(StringType));
    const low = await datasetWrite(storage, repo, new SortedMap([...whole].slice(0, 6_000), compareFor(StringType)), TableType);
    const high = await datasetWrite(storage, repo, new SortedMap([...whole].slice(6_000), compareFor(StringType)), TableType);
    const segmentHashes = new Set<string>();
    for (const hash of [low, high]) {
      const segments = await DatasetSegments.open(storage, repo, hash);
      assert.ok(segments.segmentCount > 2, `each half should span segments, not ${segments.segmentCount}`);
      for (const entry of segments.manifest!.entries) segmentHashes.add(entry.hash);
    }

    // The store is a class instance: an own property shadows the method on
    // its prototype for this test's storage, which no other test shares.
    const objects = storage.objects;
    const read = objects.read.bind(objects);
    let segmentReads = 0;
    objects.read = (r: string, hash: string) => {
      if (segmentHashes.has(hash)) segmentReads++;
      return read(r, hash);
    };
    const assembled = await storeCollection(storage, repo, TableType, [{ stored: low }, { stored: high }]);
    objects.read = read;

    assert.equal(assembled, await datasetWrite(storage, repo, whole, TableType));
    assert.ok(segmentReads <= 2, `the one seam reads a segment either side at most, not ${segmentReads}`);
  });

  it('carries segments [from, to) of a stored manifest, and re-cuts where elements join them', async () => {
    const value = new SortedMap<string, Row>(
      Array.from({ length: 20_000 }, (_, i): [string, Row] => [`k${String(i).padStart(7, '0')}`, { id: BigInt(i), name: `row-${i}` }]),
      compareFor(StringType));
    const hash = await datasetWrite(storage, repo, value, TableType);
    const segments = await DatasetSegments.open(storage, repo, hash);
    assert.ok(segments.segmentCount >= 6, `20,000 rows should span segments, not ${segments.segmentCount}`);

    // Segment 3 arrives as its elements, a row inserted, between the runs
    // either side of it.
    const edited = new SortedMap(decodeBeast2For(TableType)(await segments.segment(3)) as Map<string, Row>, compareFor(StringType));
    const key = `${await segments.fence(3) as string}-inserted`;
    edited.set(key, { id: -1n, name: 'inserted' });
    const stored = await storeCollection(storage, repo, TableType, [
      { stored: hash, from: 0, to: 3 },
      { elements: edited.entries() },
      { stored: hash, from: 4 },
    ]);

    const expected = new SortedMap(value, compareFor(StringType));
    expected.set(key, { id: -1n, name: 'inserted' });
    assert.equal(stored, await datasetWrite(storage, repo, expected, TableType));
  });

  it('refuses a manifest cut under another rule, and a run of a blob\'s segments, naming the fix', async () => {
    const value = new SortedMap<string, Row>(
      Array.from({ length: 3_000 }, (_, i): [string, Row] => [`k${String(i).padStart(7, '0')}`, { id: BigInt(i), name: `row-${i}` }]),
      compareFor(StringType));
    const blob = encodeInSegmentsOf(TableType, 700)(value);
    const older = await storeSegmentsOf(storage, repo, blob);
    await assert.rejects(storeCollection(storage, repo, TableType, [{ stored: older, from: 1 }]), {
      message: `store: manifest ${older.slice(0, 8)} was cut under test/as-encoded, not the current ${SEGMENT_RULE_KEYED}: ` +
        'an older e3 wrote this repository — re-create it: deploy again and import its data again',
    });
    // A delivery stored whole is read as it came; only a manifest has segments.
    const bare = await storage.objects.write(repo, blob);
    await assert.rejects(storeCollection(storage, repo, TableType, [{ stored: bare, from: 1 }]), {
      message: `store: object ${bare.slice(0, 8)} is not a manifest, and only a manifest has segments to take a run of`,
    });
  });

  it('stores the empty collection, and an Array in the order it was given', async () => {
    assert.equal(
      await storeCollection(storage, repo, TableType, []),
      await datasetWrite(storage, repo, new SortedMap<string, Row>(undefined, compareFor(StringType)), TableType));

    const type = ArrayType(RowType);
    const rows = Array.from({ length: 5_000 }, (_, i): Row => ({ id: BigInt(4_999 - i), name: `row-${i}` }));
    const halves = [
      await datasetWrite(storage, repo, rows.slice(0, 2_500), type),
      await datasetWrite(storage, repo, rows.slice(2_500), type),
    ];
    assert.equal(
      await storeCollection(storage, repo, type, halves.map((stored) => ({ stored }))),
      await datasetWrite(storage, repo, rows, type));
  });

  it('refuses a source of another type, naming it', async () => {
    const other = await datasetWrite(storage, repo, ['a'], ArrayType(StringType));
    await assert.rejects(
      storeCollection(storage, repo, TableType, [{ stored: other }]),
      new RegExp(`store: manifest ${other.slice(0, 8)} holds .*Array.*, not .*Dict`));
    await assert.rejects(
      storeCollection(storage, repo, TableType, [{ chunks: [encodeBeast2PagedFor(ArrayType(StringType))(['a'])] }]),
      /the bytes hold .*Array.*, not .*Dict/);
    await assert.rejects(storeCollection(storage, repo, IntegerType, []), /a collection is an Array, Set or Dict, not Integer/);
  });

  it("reads a source's recursive type by its structure, whatever ids the two give it (#1233)", async () => {
    /** An Array of trees whose heads are `head`, the tree's wrapper numbered `id`. */
    const trees = (id: bigint, head: EastTypeValue): EastTypeValue => variant('Array', variant('Recursive', variant('wrapper', {
      id,
      inner: variant('Struct', [
        { name: 'head', type: head },
        { name: 'kids', type: variant('Array', variant('Recursive', variant('ref', id))) },
      ]),
    })));
    const stored = await storeCollection(storage, repo, trees(0n, variant('String', null)), [{ elements: [{ head: 'a', kids: [] }] }]);
    // A manifest numbers its recursive types from 0, as this declaration does:
    // one id on both sides, and a tree of strings is still not one of integers.
    await assert.rejects(
      storeCollection(storage, repo, trees(0n, variant('Integer', null)), [{ stored }]),
      new RegExp(`store: manifest ${stored.slice(0, 8)} holds .*String.*, not .*Integer`));
    assert.equal(await storeCollection(storage, repo, trees(5n, variant('String', null)), [{ stored }]), stored,
      'one structure under another id is one type');
  });

  it('stores any other value as the object it is', async () => {
    const bytes = encodeBeast2For(RowType)({ id: 1n, name: 'one' });
    const path = join(dir, 'row.beast2');
    writeFileSync(path, bytes);
    const object = await storage.objects.write(repo, bytes);
    assert.equal(await storeDatasetBytes(storage, repo, bytes), object);
    assert.equal(await storeDatasetFile(storage, repo, path), object);
  });

  describe('what a patch unit wrote', () => {
    /** The manifest the Writer writes for a table, stored. */
    const written = (value: SortedMap<string, Row>): Promise<string> =>
      storeCollection(storage, repo, TableType, [{ elements: value.entries() }]);
    /** A table in the store, as a patch takes it: its manifest's hash, and the
     *  manifest. */
    const storedTable = async (value: SortedMap<string, Row>): Promise<{ stored: string; manifest: CollectionManifest }> => {
      const segments = await DatasetSegments.open(storage, repo, await written(value));
      return { stored: segments.hash, manifest: segments.manifest };
    };
    /** The value a table's operations come to: `applyFor`'s. */
    const patched = (before: SortedMap<string, Row>, ops: Iterable<[string, unknown]>): SortedMap<string, Row> =>
      applyTable(before, variant('patch', opsOf(ops)));

    /**
     * Runs `fn`, counting the reads of a manifest's segments, by position.
     *
     * The store is a class instance: an own property shadows the method on its
     * prototype for this test's storage, which no other test shares.
     */
    const countingReads = async <T>(manifest: CollectionManifest, fn: () => Promise<T>): Promise<{ result: T; reads: number[] }> => {
      const at = new Map(manifest.entries.map((entry, i) => [entry.hash, i]));
      const objects = storage.objects;
      const read = objects.read.bind(objects);
      const reads = manifest.entries.map(() => 0);
      objects.read = (r: string, hash: string) => {
        const i = at.get(hash);
        if (i !== undefined) reads[i]!++;
        return read(r, hash);
      };
      try {
        return { result: await fn(), reads };
      } finally {
        objects.read = read;
      }
    };

    /** The operations a job over a table takes: a Dict of East's patch
     *  operations for its rows. */
    const OpsType = DictType(StringType, dictPatchOpsType(RowType));

    /**
     * Runs a patch unit's one job over a stored table, and answers the
     * manifest directory it wrote, on this machine. Only the segments
     * `staged` names are beside the base's manifest: the unit fails were it
     * to read another.
     */
    const runPatch = async (base: { stored: string; manifest: CollectionManifest }, ops: SortedMap<string, unknown>, staged: readonly number[]): Promise<string> => {
      const files = new Map<string, Uint8Array>([
        ['base.beast2', await storage.objects.read(repo, base.stored)],
        ['ops.beast2', encodeBeast2For(OpsType)(ops as never)],
      ]);
      for (const i of staged) {
        const { hash } = base.manifest.entries[i]!;
        files.set(`base.beast2.segments/${hash}.beast2`, await storage.objects.read(repo, hash));
      }
      const io = new InMemoryUnitIO(files);
      const { outcome } = await executeUnit({
        work: variant('patch', { jobs: [{ base: 'base.beast2', ops: variant('file', 'ops.beast2'), fold: none, output: 'out.beast2' }] }),
        platforms: [], threads: 1n, fetch: false, result: 'result.beast2',
      }, io, { platforms: () => [] });
      assert.equal(unitOutcomeReport(outcome), null);
      const output = join(dir, 'out.beast2');
      mkdirSync(`${output}.segments`, { recursive: true });
      for (const [name, bytes] of io.files) {
        if (name.startsWith('out.beast2')) writeFileSync(join(dir, name), bytes);
      }
      return output;
    };
    /** The first row of each of a manifest's segments. */
    const startsOf = (manifest: CollectionManifest): number[] => {
      const starts = [0];
      for (const entry of manifest.entries) starts.push(starts[starts.length - 1]! + Number(entry.count));
      return starts;
    };

    it("is stored as the Writer's manifest for the value after: the segments it made adopted, the rest carried unread", async () => {
      const before = tableOf(20_000);
      const base = await storedTable(before);
      const starts = startsOf(base.manifest);
      const touched = [1, 4];
      const ops = opsOf(touched.map((s) => rename((starts[s]! + starts[s + 1]!) >> 1)));
      const output = await runPatch(base, ops, touched);

      const adopted: string[] = [];
      const objects = storage.objects;
      const adoptFile = objects.adoptFile.bind(objects);
      objects.adoptFile = (r: string, file: string, hash?: string) => {
        adopted.push(hash!);
        return adoptFile(r, file, hash);
      };
      let counted: { result: string; reads: number[] };
      try {
        counted = await countingReads(base.manifest, () => storePatchOutputFile(storage, repo, base, output));
      } finally {
        objects.adoptFile = adoptFile;
      }
      assert.equal(counted.result, await written(patched(before, ops)));
      assert.deepEqual(counted.reads, base.manifest.entries.map(() => 0), 'no segment of the base is read');
      const after = (await DatasetSegments.open(storage, repo, counted.result)).manifest.entries;
      assert.deepEqual(adopted.sort(), touched.map((s) => after[s]!.hash).sort(), 'the segments the job made, and no other');
      assert.deepEqual(decodeBeast2For(TableType)(await objects.read(repo, after[1]!.hash)).size, Number(after[1]!.count), 'and they are in the store');
    });

    it('is stored where the job made every segment, where it made none, and where nothing is left', async () => {
      const before = tableOf(3_000);
      const base = await storedTable(before);
      const all = base.manifest.entries.map((_, i) => i);
      const everyRow = opsOf(Array.from({ length: 3_000 }, (_, i) => rename(i)));
      assert.equal(await storePatchOutputFile(storage, repo, base, await runPatch(base, everyRow, all)), await written(patched(before, everyRow)));
      assert.equal(await storePatchOutputFile(storage, repo, base, await runPatch(base, opsOf(), [])), base.stored);
      const deletes = opsOf([...before].map(([k, v]): [string, unknown] => [k, variant('delete', v)]));
      assert.equal(await storePatchOutputFile(storage, repo, base, await runPatch(base, deletes, all)), await written(tableOf(0)));
    });

    it('is refused where it names a segment neither it nor its base holds, before any manifest is stored', async () => {
      const base = await storedTable(tableOf(20_000));
      const output = await runPatch(base, opsOf([rename(3)]), [0]);
      const held = new Set(base.manifest.entries.map((entry) => entry.hash));
      const [made] = decodeCollectionManifest(readFileSync(output)).entries.filter((entry) => !held.has(entry.hash));
      rmSync(join(`${output}.segments`, `${made!.hash}.beast2`));
      const refusal = {
        message: `store: the patch of manifest ${base.stored.slice(0, 8)} names segment ${made!.hash.slice(0, 8)}, which it did not write and its base does not hold`,
      };
      const objects = storage.objects;
      const write = objects.write.bind(objects);
      let writes = 0;
      objects.write = (r: string, bytes: Uint8Array) => {
        writes++;
        return write(r, bytes);
      };
      try {
        await assert.rejects(storePatchOutputFile(storage, repo, base, output), refusal);
        // Wherever the job's files are held, the refusal is the door's.
        await assert.rejects(storePatchOutput(storage, repo, base, readFileSync(output), () => Promise.resolve(false)), refusal);
      } finally {
        objects.write = write;
      }
      assert.equal(writes, 0);
    });

    it('is stored as the bytes the runner wrote, with nothing else asked of the store for it', async () => {
      const base = await storedTable(tableOf(20_000));
      const output = readFileSync(await runPatch(base, opsOf([rename(3)]), [0]));
      const asked: [method: PropertyKey, given: unknown][] = [];
      const objects = new Proxy(storage.objects, {
        get(target, method) {
          const member: unknown = Reflect.get(target, method, target);
          if (typeof member !== 'function') return member;
          return (...args: unknown[]): unknown => {
            asked.push([method, args[1]]);
            return Reflect.apply(member, target, args);
          };
        },
      });
      // The segment the job made is its caller's to place: what is asked here is the door's own
      const placed: string[] = [];
      const stored = await storePatchOutput(Object.create(storage, { objects: { value: objects } }) as StorageBackend, repo, base, output, (hash) => {
        placed.push(hash);
        return Promise.resolve(true);
      });
      assert.equal(placed.length, 1);
      assert.deepEqual(asked.map(([method]) => method), ['write'], 'one object is written, and nothing read');
      assert.ok(Object.is(asked[0]![1], output), "the runner's own bytes, and no others that say the same");
      assert.deepEqual(new Uint8Array(await storage.objects.read(repo, stored)), new Uint8Array(output));
    });

    it('is refused where it describes a segment of its base otherwise, or says one it made holds no element, or is cut under another rule, or is of another type or level, before a segment is placed', async () => {
      const base = await storedTable(tableOf(20_000));
      const manifest = decodeCollectionManifest(readFileSync(await runPatch(base, opsOf(), [])));
      let placed = 0;
      const place = (): Promise<boolean> => {
        placed++;
        return Promise.resolve(true);
      };
      const patch = `store: the patch of manifest ${base.stored.slice(0, 8)}`;
      const [first, ...rest] = manifest.entries;
      await assert.rejects(
        storePatchOutput(storage, repo, base, encodeCollectionManifest({ ...manifest, entries: [{ ...first!, count: first!.count + 1n }, ...rest] }), place),
        { message: `${patch} describes segment ${first!.hash.slice(0, 8)} otherwise than its base does` });
      // Two segments the base does not hold: the first said to be sound, the second to be of no element, or of fewer
      const [sound, empty] = ['e', 'f'].map((digit) => digit.repeat(64));
      for (const count of [0n, -1n]) {
        await assert.rejects(
          storePatchOutput(storage, repo, base, encodeCollectionManifest({ ...manifest, entries: [{ ...first!, hash: sound! }, { ...first!, hash: empty!, count }, ...rest] }), place),
          { message: `${patch} says segment ffffffff holds ${count} elements, and a segment holds at least one` });
      }
      await assert.rejects(
        storePatchOutput(storage, repo, base, encodeCollectionManifest({ ...manifest, rule: 'test/as-encoded' }), place),
        { message: `${patch} was cut under test/as-encoded, not the current ${SEGMENT_RULE_KEYED}` });
      const names = await DatasetSegments.open(storage, repo, await storeCollection(storage, repo, SetType(StringType), [{ elements: ['a'] }]));
      const another = { message: `${patch} is of another type or level than its base` };
      await assert.rejects(storePatchOutput(storage, repo, base, await storage.objects.read(repo, names.hash), place), another);
      await assert.rejects(storePatchOutput(storage, repo, base, encodeCollectionManifest({ ...manifest, level: 1n }), place), another);
      assert.equal(placed, 0);
    });
  });
});
