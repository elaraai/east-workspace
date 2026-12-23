/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The programs a load is applied with (`record-delta-programs.ts`), each run as
 * a task named for east-c, as a load runs it: on east-node where a machine has no
 * east-c. What a delta's merge makes of two changes of one key, and what its
 * route to a collection gives a `patch` unit.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import {
  ArrayType, DictType, East, FunctionType, IntegerType, NullType, OptionType, SortedMap, StringType, StructType, VariantType, compareFor, encodeBeast2For, encodeEastIR,
  equalFor, none, printFor, some, toEastTypeValue, variant,
  type EastType, type ValueTypeOf, type option,
} from '@elaraai/east';
import {
  RecordSummaryTotalsType, TASK_OBJECT_KIND, TaskObjectType, mutationDeltaType, patchOpsType, type DeltaTarget,
} from '@elaraai/e3-types';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import { deltaMerge, deltaRoute, type DeltaArm } from './record-delta-programs.js';
import { LocalStorage } from './storage/local/index.js';
import { createTestRepo, removeTestRepo } from './test-helpers.js';
import { datasetRead, datasetWrite } from './trees.js';

type Totals = ValueTypeOf<typeof RecordSummaryTotalsType>;
const JobType = StructType({ press: StringType, hours: IntegerType });
const KeyType = VariantType({ erp: StringType, own: StringType });
const JobsType = DictType(KeyType, JobType);
const EntryKey = StructType({ ik: StringType, k: KeyType });
const EntriesType = DictType(EntryKey, IntegerType);
const TotalKey = StructType({ ik: StringType, k: NullType });
const TotalsType = DictType(TotalKey, RecordSummaryTotalsType);
const ChangeKey = StructType({ ik: StringType, k: StringType });

const ROWS: DeltaTarget = { name: 'primary', keyType: KeyType, collectionType: JobsType };
const BY_PRESS: DeltaTarget = { name: 'by_press', keyType: EntryKey, collectionType: EntriesType };
const summary = (name: string): DeltaTarget => ({ name, keyType: ChangeKey, collectionType: TotalsType, summary: true });
/** A record's delta with an index and two summaries, one either side of its rows. */
const DeltaType = mutationDeltaType([BY_PRESS, summary('load'), ROWS, summary('week')], { externalRefusal: true });
const DELTA = toEastTypeValue(DeltaType);

/** One change of a delta: its collection, its key there and its op. */
type Change = readonly [name: string, key: unknown, op: unknown];
const add = (count: bigint, ms: bigint) => variant('add', { count, ms });
const row = (press: string, hours: bigint): ValueTypeOf<typeof JobType> => ({ press, hours });

const LARGEST = (1n << 63n) - 1n;
const encodeTask = encodeBeast2For(TaskObjectType);

describe("a load's delta programs, as a load runs them", () => {
  let repo: string;
  let storage: LocalStorage;
  let runner: LocalTaskRunner;

  before(() => {
    repo = createTestRepo();
    storage = new LocalStorage(dirname(repo));
    runner = new LocalTaskRunner(repo);
  });
  after(() => removeTestRepo(repo));

  /** Runs a program of two inputs or one that gives a Dict: what it gives, or its refusal. */
  async function run(program: Uint8Array, inputs: string[], merge: Uint8Array | null): Promise<{ output: unknown } | { refused: string }> {
    const input = { path: [], index: none, source: none, partition: none };
    const task = await storage.objects.write(repo, encodeTask({
      kind: TASK_OBJECT_KIND,
      body: variant('east', { program: await storage.objects.write(repo, program) }),
      runner: variant('east_c', { platforms: [], decode: variant('lazy', null) }),
      inputs: inputs.map(() => input),
      output: { path: [], kind: variant('dict', { merge: merge === null ? none : some(await storage.objects.write(repo, merge)) }) },
      role: variant('data', null),
      environment: none,
    }));
    let stderr = '';
    const result = await runner.execute(storage, task, inputs, { force: true, anyRuntime: true, onStderr: (text) => { stderr += text; } });
    if (result.state === 'success') return { output: (await datasetRead(storage, repo, result.outputHash!)).value };
    return { refused: `${stderr}${result.error ?? ''}` };
  }

  describe('the merge', () => {
    const ChangesType = ArrayType(StructType({ at: DeltaType.key, op: DeltaType.value }));
    /** Emits the changes it is given, in order, as a load's program does. */
    const emits = encodeEastIR(East.function([ChangesType, FunctionType([DeltaType.key, DeltaType.value], NullType)], NullType, ($, changes, emit) => {
      $.for(changes, ($, change) => {
        $(emit(change.at, change.op));
      });
    }).toIR());
    /** What a load's delta is, once its program has emitted these. */
    const merged = async (changes: readonly Change[]): Promise<{ output: unknown } | { refused: string }> => {
      const given = changes.map(([name, key, op]) => ({ at: variant(name, key), op: variant(name, op) }));
      return run(emits, [await datasetWrite(storage, repo, given, ChangesType)], deltaMerge(DELTA));
    };
    const same = equalFor(DeltaType) as (a: unknown, b: unknown) => boolean;
    const print = printFor(DeltaType) as (value: unknown) => string;
    const deltaOf = (changes: readonly Change[]): unknown => new SortedMap(
      changes.map(([name, key, op]) => [variant(name, key), variant(name, op)] as const), compareFor(DeltaType.key) as (a: unknown, b: unknown) => -1 | 0 | 1);

    it('sums what is added to one total of a summary, each summary apart, and leaves every other change as it is', async () => {
      const others: Change[] = [
        ['primary', variant('erp', 'a'), variant('insert', row('P1', 3n))],
        ['by_press', { ik: 'P1', k: variant('erp', 'a') }, variant('insert', 3n)],
      ];
      const p1 = { ik: 'P1', k: 'erp' };
      const answer = await merged([
        ['load', p1, add(2n, 20n)], ...others, ['week', p1, add(5n, 50n)], ['load', p1, add(-1n, -25n)],
        ['load', { ik: 'P2', k: 'erp' }, add(9n, 90n)], ['week', p1, add(1n, 1n)], ['load', p1, add(4n, 6n)],
      ]);
      assert.ok('output' in answer, 'refused' in answer ? answer.refused : '');
      const expected = deltaOf([...others, ['load', p1, add(5n, 1n)], ['load', { ik: 'P2', k: 'erp' }, add(9n, 90n)], ['week', p1, add(6n, 51n)]]);
      assert.ok(same(answer.output, expected), print(answer.output));
    });

    it('refuses a sum past an Integer, of rows or of time, either way', async () => {
      const at = { ik: 'P1', k: 'erp' };
      for (const [first, second] of [
        [add(LARGEST, 0n), add(1n, 0n)], [add(0n, LARGEST), add(0n, 1n)], [add(-LARGEST, 0n), add(-2n, 0n)], [add(0n, -LARGEST), add(0n, -2n)],
      ]) {
        const answer = await merged([['week', at, first], ['week', at, second]]);
        assert.ok('refused' in answer);
        assert.match(answer.refused, /summary totals delta overflows 64-bit Integer/);
      }
      const held = await merged([['week', at, add(LARGEST, -LARGEST)], ['week', at, add(-LARGEST, LARGEST)]]);
      assert.ok('output' in held && same(held.output, deltaOf([['week', at, add(0n, 0n)]])), 'a sum an Integer holds, though it comes to nothing');
    });

    it('refuses two changes of one row, and of one entry of an index, naming it', async () => {
      const key = variant('erp', 'a');
      const twice = await merged([['primary', key, variant('insert', row('P1', 3n))], ['primary', key, variant('insert', row('P1', 3n))]]);
      assert.ok('refused' in twice);
      assert.match(twice.refused, /the load changes \.primary \.erp "a" twice/);
      const entry = await merged([['by_press', { ik: 'P1', k: key }, variant('insert', 3n)], ['by_press', { ik: 'P1', k: key }, variant('delete', 3n)]]);
      assert.ok('refused' in entry);
      assert.match(entry.refused, /the load changes \.by_press \(ik="P1", k=\.erp "a"\) twice/);
    });

    it('is none for a record of no summary, and one program for a type', () => {
      assert.equal(deltaMerge(toEastTypeValue(mutationDeltaType([BY_PRESS, ROWS], { externalRefusal: true }))), null);
      assert.deepEqual(deltaMerge(DELTA), deltaMerge(toEastTypeValue(DeltaType)));
    });
  });

  describe('a route', () => {
    const store = async (changes: readonly Change[]): Promise<string> => datasetWrite(storage, repo, new SortedMap(
      changes.map(([name, key, op]) => [variant(name, key), variant(name, op)] as const), compareFor(DeltaType.key) as (a: unknown, b: unknown) => -1 | 0 | 1), DeltaType);
    /** What a collection's route gives of a delta, between two keys. */
    const routed = async (arm: DeltaArm, changes: readonly Change[], from: option<unknown> = none, to: option<unknown> = none) => {
      const route = deltaRoute(DELTA, arm);
      return run(route.ir, [await store(changes), await storage.objects.write(repo, route.encodeBounds({ base: 'b'.repeat(64), from, to }))], null);
    };
    const holds = (type: EastType, answer: Awaited<ReturnType<typeof run>>, expected: ReadonlyArray<readonly [unknown, unknown]>): void => {
      assert.ok('output' in answer, 'refused' in answer ? answer.refused : '');
      const { key } = type as DictType<EastType, EastType>;
      const wanted = new SortedMap(expected.map(([at, op]): [unknown, unknown] => [at, op]), compareFor(key) as (a: unknown, b: unknown) => -1 | 0 | 1);
      assert.ok((equalFor(type) as (a: unknown, b: unknown) => boolean)(answer.output, wanted), (printFor(type) as (value: unknown) => string)(answer.output));
    };

    const rows = ['a', 'b', 'c', 'd'].map((id, i) => [variant('erp', id), variant('insert', row('P1', BigInt(i)))] as const);
    const entries = rows.map(([k, { value }]) => [{ ik: value.press, k }, variant('insert', value.hours)] as const);
    const erp = (ik: string): ValueTypeOf<typeof ChangeKey> => ({ ik, k: 'erp' });
    const delta: Change[] = [
      ...rows.map(([key, op]): Change => ['primary', key, op]), ...entries.map(([key, op]): Change => ['by_press', key, op]),
      ['load', erp('P1'), add(4n, 6n)], ['load', erp('P2'), add(0n, 0n)], ['load', erp('P3'), add(0n, 7n)], ['week', erp('P1'), add(1n, 1n)],
    ];
    const OPS = {
      rows: DictType(KeyType, patchOpsType(JobsType)),
      entries: DictType(EntryKey, patchOpsType(EntriesType)),
      totals: TotalsType,
    };

    it("gives a collection's own operations, and no other's", async () => {
      holds(OPS.rows, await routed({ name: 'primary', holds: 'rows', source: 'erp' }, delta), rows);
      holds(OPS.entries, await routed({ name: 'by_press', holds: 'entries', source: 'erp' }, delta), entries);
    });

    it('gives those from one key up to another, the first in and the last out', async () => {
      const arm: DeltaArm = { name: 'primary', holds: 'rows', source: 'erp' };
      holds(OPS.rows, await routed(arm, delta, some(variant('erp', 'b')), some(variant('erp', 'd'))), rows.slice(1, 3));
      holds(OPS.rows, await routed(arm, delta, none, some(variant('erp', 'b'))), rows.slice(0, 1));
      holds(OPS.rows, await routed(arm, delta, some(variant('erp', 'bb'))), rows.slice(2));
    });

    it("gives a summary's changes under the key it holds, without those that add nothing", async () => {
      const total = (ik: string, value: Totals) => [{ ik, k: null }, value] as const;
      holds(OPS.totals, await routed({ name: 'load', holds: 'totals', source: 'erp' }, delta), [total('P1', { count: 4n, ms: 6n }), total('P3', { count: 0n, ms: 7n })]);
    });

    it("refuses a change of another source than the load's, in a row, an entry or a total", async () => {
      const own = variant('own', 'z');
      for (const [arm, change] of [
        [{ name: 'primary', holds: 'rows', source: 'erp' }, ['primary', own, variant('insert', row('P1', 1n))]],
        [{ name: 'by_press', holds: 'entries', source: 'erp' }, ['by_press', { ik: 'P1', k: own }, variant('insert', 1n)]],
        [{ name: 'load', holds: 'totals', source: 'erp' }, ['load', { ik: 'P1', k: 'own' }, add(1n, 1n)]],
      ] as const satisfies ReadonlyArray<readonly [DeltaArm, Change]>) {
        const answer = await routed(arm, [change]);
        assert.ok('refused' in answer, arm.name);
        assert.match(answer.refused, /cannot mutate external source 'own'/);
      }
    });

    it('is one program for a type, a collection and a source, whatever it is applied to', () => {
      const arm: DeltaArm = { name: 'primary', holds: 'rows', source: 'erp' };
      assert.deepEqual(deltaRoute(DELTA, arm).ir, deltaRoute(toEastTypeValue(DeltaType), { ...arm }).ir);
      assert.notDeepEqual(deltaRoute(DELTA, arm).ir, deltaRoute(DELTA, { ...arm, source: 'own' }).ir);
      const { encodeBounds } = deltaRoute(DELTA, arm);
      assert.notDeepEqual(encodeBounds({ base: 'a'.repeat(64), from: none, to: none }), encodeBounds({ base: 'b'.repeat(64), from: none, to: none }));
    });

    it("refuses a delta that is not a composite record's, and a collection it does not name", () => {
      assert.throws(() => deltaRoute(DELTA, { name: 'by_crew', holds: 'entries', source: 'erp' }), /the delta names no 'by_crew'/);
      assert.throws(() => deltaRoute(DELTA, { name: 'by_press', holds: 'totals', source: 'erp' }), /says whose change of 'by_press' it holds by its key/);
      assert.throws(() => deltaRoute(DELTA, { name: 'load', holds: 'entries', source: 'erp' }), /says whose change of 'load' it holds by its key/);
      const plain = toEastTypeValue(mutationDeltaType([{ name: 'primary', keyType: StringType, collectionType: DictType(StringType, JobType) }]));
      assert.throws(() => deltaRoute(plain, { name: 'primary', holds: 'rows', source: 'erp' }), /says whose change of 'primary' it holds by its key/);
      assert.throws(() => deltaMerge(toEastTypeValue(OptionType(IntegerType))), /a record's delta is a Dict keyed by what it changes/);
    });
  });
});
