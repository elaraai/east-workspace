/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The programs a stored change is applied with (`record-delta-programs.ts`),
 * each run as a task on east-c, as e3 runs it. What a delta's merge makes of
 * two changes of one key, and what each program that reads a change gives the
 * patch it is for.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import {
  ArrayType, BooleanType, DictType, East, FloatType, FunctionType, IntegerType, MatrixType, NullType, OptionType, RecursiveType, SetType, SortedMap, SortedSet,
  StringType, StructType, VariantType, VectorType, compareFor, diffFor, encodeBeast2For, encodeEastIR, equalFor, isVariant, none, printFor, printType, some,
  toEastTypeValue, variant,
  type EastType, type ValueTypeOf, type option,
} from '@elaraai/east';
import { randomStream, randomType, randomValueFor, seedFuzz } from '@elaraai/east/internal';
import {
  RecordSummaryTotalsType, TASK_OBJECT_KIND, TaskObjectType, mutationDeltaType, patchOpsType, type DeltaTarget,
} from '@elaraai/e3-types';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import { computeHash } from './objects.js';
import {
  deltaMerge, deltaRoute, entriesMoved, rowsNotIn, storedAlike, storedRelay, summaryNet, totalsMoved,
  type DeltaArm, type PatchProgram, type RangeProgram,
} from './record-delta-programs.js';
import { summaryFold } from './record-fold.js';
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
const total = (ik: string, count: bigint, ms: bigint): [ValueTypeOf<typeof TotalKey>, Totals] => [{ ik, k: null }, { count, ms }];

describe('the programs of a stored change, as e3 runs them', () => {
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
      body: variant('east', { program: await storage.objects.write(repo, program), before: [] }),
      runner: variant('east_c', { platforms: [], decode: variant('lazy', null) }),
      inputs: inputs.map(() => input),
      output: { path: [], kind: variant('dict', { merge: merge === null ? none : some(await storage.objects.write(repo, merge)) }) },
      role: variant('data', null),
      environment: none,
    }));
    let stderr = '';
    const result = await runner.execute(storage, task, inputs, { force: true, onStderr: (text) => { stderr += text; } });
    if (result.state === 'success') return { output: (await datasetRead(storage, repo, result.outputHash!)).value };
    return { refused: `${stderr}${result.error ?? ''}` };
  }

  /** Runs a program whose output changes a collection of this type, for what it
   *  emits: it reads nothing of the collection, which holds nothing here. */
  async function emitted(held: DictType<EastType, EastType>, { ir, inputs }: PatchProgram, given: string[]): ReturnType<typeof run> {
    assert.equal(inputs, given.length + 1, 'the collection is an input of its own');
    const empty = new SortedMap<unknown, unknown>([], compareFor(held.key) as (a: unknown, b: unknown) => -1 | 0 | 1);
    return run(ir, [await datasetWrite(storage, repo, empty, held), ...given], null);
  }

  /** Stores a delta of these changes. */
  const store = async (changes: readonly Change[]): Promise<string> => datasetWrite(storage, repo, new SortedMap(
    changes.map(([name, key, op]) => [variant(name, key), variant(name, op)] as const), compareFor(DeltaType.key) as (a: unknown, b: unknown) => -1 | 0 | 1), DeltaType);
  /** Asserts a program gave a Dict of these entries and no others. */
  const holds = (type: EastType, answer: Awaited<ReturnType<typeof run>>, expected: ReadonlyArray<readonly [unknown, unknown]>): void => {
    assert.ok('output' in answer, 'refused' in answer ? answer.refused : '');
    const { key } = type as DictType<EastType, EastType>;
    const wanted = new SortedMap(expected.map(([at, op]): [unknown, unknown] => [at, op]), compareFor(key) as (a: unknown, b: unknown) => -1 | 0 | 1);
    assert.ok((equalFor(type) as (a: unknown, b: unknown) => boolean)(answer.output, wanted), (printFor(type) as (value: unknown) => string)(answer.output));
  };

  describe('the relay', () => {
    it('emits each change of a delta as it is, whatever it changes', async () => {
      const own = variant('own', 'z');
      const changes: Change[] = [
        ['$external', "cannot mutate external source 'erp'", null], ['$conflict', 'P1 is not held', null],
        ['primary', own, variant('update', variant('patch', { press: variant('replace', { before: 'P1', after: 'P2' }), hours: variant('unchanged', null) }))],
        ['primary', variant('erp', 'a'), variant('delete', row('P1', 3n))], ['by_press', { ik: 'P1', k: own }, variant('insert', 3n)],
        ['load', { ik: 'P1', k: 'own' }, add(0n, 0n)], ['week', { ik: 'P1', k: 'own' }, add(-LARGEST, LARGEST)],
      ];
      holds(DeltaType, await run(storedRelay(DELTA), [await store(changes)], null), changes.map(([name, key, op]) => [variant(name, key), variant(name, op)]));
      holds(DeltaType, await run(storedRelay(DELTA), [await store([])], null), []);
    });

    it('is one program for a type, of a Dict and nothing else', () => {
      assert.deepEqual(storedRelay(DELTA), storedRelay(toEastTypeValue(DeltaType)));
      assert.throws(() => storedRelay(toEastTypeValue(ArrayType(StringType))), /a launch applies a Dict of changes, not \.Array/);
    });
  });

  describe("a summary's net", () => {
    const net = async (name: string, changes: readonly Change[]): ReturnType<typeof run> => emitted(TotalsType, summaryNet(DELTA, name), [await store(changes)]);
    const of = (ik: string, k: string): ValueTypeOf<typeof ChangeKey> => ({ ik, k });

    it("adds up the sources' changes of each total, under the key it is held by, and gives no other collection's", async () => {
      const changes: Change[] = [
        ['primary', variant('own', 'a'), variant('insert', row('P1', 3n))], ['by_press', { ik: 'P1', k: variant('own', 'a') }, variant('insert', 3n)],
        ['load', of('P1', 'erp'), add(2n, 20n)], ['load', of('P1', 'own'), add(-1n, 5n)], ['load', of('P2', 'own'), add(4n, 0n)],
        ['week', of('P1', 'erp'), add(7n, 70n)],
      ];
      holds(TotalsType, await net('load', changes), [total('P1', 1n, 25n), total('P2', 4n, 0n)]);
      holds(TotalsType, await net('week', changes), [total('P1', 7n, 70n)]);
      holds(TotalsType, await net('week', changes.slice(0, 5)), []);
    });

    it('leaves out a total whose changes come to nothing, and not one whose rows or time alone do', async () => {
      holds(TotalsType, await net('load', [
        ['load', of('P1', 'erp'), add(2n, 20n)], ['load', of('P1', 'own'), add(-2n, -20n)],
        ['load', of('P2', 'erp'), add(2n, 20n)], ['load', of('P2', 'own'), add(-2n, 1n)],
        ['load', of('P3', 'erp'), add(2n, 20n)], ['load', of('P3', 'own'), add(1n, -20n)],
      ]), [total('P2', 0n, 21n), total('P3', 3n, 0n)]);
    });

    it('refuses a sum past an Integer', async () => {
      const answer = await net('load', [['load', of('P1', 'erp'), add(LARGEST, 0n)], ['load', of('P1', 'own'), add(1n, 0n)]]);
      assert.ok('refused' in answer);
      assert.match(answer.refused, /summary totals delta overflows 64-bit Integer/);
    });

    it("is of a summary the delta names, and of no index's entries nor its rows", () => {
      assert.notDeepEqual(summaryNet(DELTA, 'load').ir, summaryNet(DELTA, 'week').ir);
      assert.deepEqual(summaryNet(DELTA, 'load').fold, summaryFold(toEastTypeValue(TotalKey)), 'added by the fold every summary of the key is');
      for (const name of ['by_crew', 'by_press', 'primary']) assert.throws(() => summaryNet(DELTA, name), new RegExp(`the delta names no summary '${name}': it has `));
    });
  });

  describe('what became of a collection between two versions of it', () => {
    /** What a program gives of two stored versions, between two keys. */
    const moved = async (
      type: DictType<EastType, EastType>, program: RangeProgram, versions: string[], from: option<unknown> = none, to: option<unknown> = none,
    ): ReturnType<typeof run> => emitted(type, program, [...versions, await storage.objects.write(repo, program.encodeBounds({ from, to }))]);

    describe("a summary's totals", () => {
      const totalsOf = async (entries: [ValueTypeOf<typeof TotalKey>, Totals][]): Promise<string> =>
        datasetWrite(storage, repo, new SortedMap(entries, compareFor(TotalKey)), TotalsType);
      const program = totalsMoved(toEastTypeValue(TotalsType));
      const was = [total('gone', 2n, 20n), total('less', 5n, 50n), total('more', 1n, 10n), total('same', 3n, 30n), total('time', 4n, 40n)];
      const is = [total('come', 6n, 60n), total('less', 2n, 50n), total('more', 9n, 11n), total('same', 3n, 30n), total('time', 4n, 0n)];
      const changes = [total('come', 6n, 60n), total('gone', -2n, -20n), total('less', -3n, 0n), total('more', 8n, 1n), total('time', 0n, -40n)];

      it('gives each total that differs what it changed by, one that came or went whole, and none that is as it was', async () => {
        const [before, after] = [await totalsOf(was), await totalsOf(is)];
        holds(TotalsType, await moved(TotalsType, program, [before, after]), changes);
        holds(TotalsType, await moved(TotalsType, program, [before, before]), []);
        assert.deepEqual(program.fold, summaryFold(toEastTypeValue(TotalKey)));
      });

      it('gives those from one key up to another, the first in and the last out', async () => {
        const versions = [await totalsOf(was), await totalsOf(is)];
        const at = (ik: string): option<unknown> => some({ ik, k: null });
        holds(TotalsType, await moved(TotalsType, program, versions, at('gone'), at('more')), changes.slice(1, 3));
        holds(TotalsType, await moved(TotalsType, program, versions, none, at('gone')), changes.slice(0, 1));
        holds(TotalsType, await moved(TotalsType, program, versions, at('lesser')), changes.slice(3));
      });

      it('is of totals and nothing else', () => {
        for (const type of [EntriesType, ArrayType(RecordSummaryTotalsType)]) {
          assert.throws(() => totalsMoved(toEastTypeValue(type)), /a summary's totals are a Dict of what each comes to, not /);
        }
      });
    });

    describe("an index's entries", () => {
      const program = entriesMoved(toEastTypeValue(EntriesType));
      const OpsType = DictType(EntryKey, patchOpsType(EntriesType));
      const entry = (ik: string, id: string): ValueTypeOf<typeof EntryKey> => ({ ik, k: variant('erp', id) });
      const entriesOf = async (entries: [ValueTypeOf<typeof EntryKey>, bigint][]): Promise<string> =>
        datasetWrite(storage, repo, new SortedMap(entries, compareFor(EntryKey)), EntriesType);
      const was: [ValueTypeOf<typeof EntryKey>, bigint][] = [[entry('P1', 'gone'), 1n], [entry('P1', 'same'), 2n], [entry('P2', 'moved'), 3n], [entry('P3', 'worth'), 4n]];
      const is: [ValueTypeOf<typeof EntryKey>, bigint][] = [[entry('P1', 'come'), 9n], [entry('P1', 'same'), 2n], [entry('P3', 'moved'), 3n], [entry('P3', 'worth'), 5n]];
      const operations = [
        [entry('P1', 'come'), variant('insert', 9n)], [entry('P1', 'gone'), variant('delete', 1n)], [entry('P2', 'moved'), variant('delete', 3n)],
        [entry('P3', 'moved'), variant('insert', 3n)], [entry('P3', 'worth'), variant('update', diffFor(IntegerType)(4n, 5n))],
      ] as const;

      it('gives an operation for each entry that came, went or changed, and none for one that is as it was', async () => {
        const [before, after] = [await entriesOf(was), await entriesOf(is)];
        holds(OpsType, await moved(EntriesType, program, [before, after]), operations);
        holds(OpsType, await moved(EntriesType, program, [after, after]), []);
        assert.equal(program.fold, null);
      });

      it('gives those from one key up to another, the first in and the last out, though an entry moved past the edge', async () => {
        const versions = [await entriesOf(was), await entriesOf(is)];
        holds(OpsType, await moved(EntriesType, program, versions, none, some(entry('P2', 'moved'))), operations.slice(0, 2));
        holds(OpsType, await moved(EntriesType, program, versions, some(entry('P2', 'moved')), some(entry('P3', 'worth'))), operations.slice(2, 4));
        holds(OpsType, await moved(EntriesType, program, versions, some(entry('P3', 'worth'))), operations.slice(4));
      });

      it('replaces an entry that comes to hold one list in two places, though it is equal: it is stored otherwise', async () => {
        const PairType = StructType({ planned: ArrayType(IntegerType), done: ArrayType(IntegerType) });
        const PairsType = DictType(StringType, PairType);
        const list = [1n, 5n];
        const [two, one] = [{ planned: [1n, 5n], done: [1n, 5n] }, { planned: list, done: list }];
        const stored = (pair: ValueTypeOf<typeof PairType>): Promise<string> => datasetWrite(storage, repo, new SortedMap([['a', pair]]), PairsType);
        const [before, after] = [await stored(two), await stored(one)];
        assert.notEqual(before, after, 'equal values, stored as other bytes');
        const answer = await moved(PairsType, entriesMoved(toEastTypeValue(PairsType)), [before, after]);
        holds(DictType(StringType, patchOpsType(PairsType)), answer, [['a', variant('update', variant('replace', { before: two, after: one }))]]);
        // So is the row it is made of
        holds(PairsType, await run(rowsNotIn(toEastTypeValue(PairsType)), [after, before], null), [['a', one]]);
        holds(PairsType, await run(rowsNotIn(toEastTypeValue(PairsType)), [after, after], null), []);
      });

      it('is of a Dict and nothing else', () => {
        assert.throws(() => entriesMoved(toEastTypeValue(ArrayType(IntegerType))), /an index's entries are a Dict, not \.Array/);
      });
    });
  });

  describe('the rows another version of a source does not hold as they are', () => {
    const program = rowsNotIn(toEastTypeValue(JobsType));
    const rowsOf = async (rows: [string, bigint][]): Promise<string> =>
      datasetWrite(storage, repo, new SortedMap(rows.map(([id, hours]) => [variant('erp', id), row('P1', hours)] as const), compareFor(KeyType)), JobsType);
    const at = (id: string, hours: bigint): [unknown, unknown] => [variant('erp', id), row('P1', hours)];

    it('are the ones that came one way round, and the ones that went the other, each as it is', async () => {
      const [was, is, empty] = [await rowsOf([['a', 1n], ['b', 2n], ['c', 3n]]), await rowsOf([['b', 2n], ['c', 4n], ['d', 5n]]), await rowsOf([])];
      holds(JobsType, await run(program, [is, was], null), [at('c', 4n), at('d', 5n)]);
      holds(JobsType, await run(program, [was, is], null), [at('a', 1n), at('c', 3n)]);
      holds(JobsType, await run(program, [is, is], null), []);
      holds(JobsType, await run(program, [is, empty], null), [at('b', 2n), at('c', 4n), at('d', 5n)]);
      holds(JobsType, await run(program, [empty, is], null), []);
    });

    it('are those that would be stored as other bytes: a zero of another sign, and not a number that is none', async () => {
      const Floats = DictType(StringType, FloatType);
      const floats = (values: [string, number][]): Promise<string> => datasetWrite(storage, repo, new SortedMap(values), Floats);
      const answer = await run(rowsNotIn(toEastTypeValue(Floats)), [await floats([['nan', NaN], ['zero', -0]]), await floats([['nan', NaN], ['zero', 0]])], null);
      holds(Floats, answer, [['zero', -0]]);
    });

    it('are of a Dict and nothing else', () => {
      assert.throws(() => rowsNotIn(toEastTypeValue(ArrayType(JobType))), /a source's rows are a Dict, not \.Array/);
    });
  });

  describe('whether equal values are stored alike', () => {
    const List = ArrayType(IntegerType);
    const Names = SetType(StringType);

    it('is so of a type whose values hold each type of list, set and dict in one place at most', () => {
      for (const type of [
        JobType, FloatType, List, Names, DictType(StringType, IntegerType), VectorType(IntegerType), SetType(VectorType(BooleanType)),
        StructType({ list: List, names: Names, hours: DictType(StringType, FloatType), others: ArrayType(StringType) }),
        OptionType(List), VariantType({ planned: List, done: List, other: Names }),
        RecursiveType((self) => StructType({ hours: IntegerType, next: OptionType(self) })),
      ] as EastType[]) assert.equal(storedAlike(type), true, printType(type));
    });

    it('is not of one that may hold one in two places, nor one that holds Floats as raw memory', () => {
      for (const type of [
        StructType({ planned: List, done: List }), StructType({ planned: List, done: OptionType(List) }), StructType({ names: Names, more: StructType({ names: Names }) }),
        ArrayType(List), DictType(StringType, Names), StructType({ either: VariantType({ planned: List, done: Names }), done: Names }),
        RecursiveType((self) => StructType({ parts: ArrayType(self) })), RecursiveType((self) => StructType({ list: List, next: OptionType(self) })),
        VectorType(FloatType), MatrixType(FloatType), StructType({ at: VectorType(FloatType) }), SetType(VectorType(FloatType)), DictType(VectorType(FloatType), IntegerType),
      ] as EastType[]) assert.equal(storedAlike(type), false, printType(type));
    });

    /** Types as a row has them, and others, from a fixed stream. */
    function* types(seed: number, count: number): Generator<EastType> {
      seedFuzz(seed);
      const next = randomStream(seed + 1);
      for (let i = 0; i < count; i++) {
        if (next() < 0.5) {
          yield randomType(0, { includeFunctions: false });
          continue;
        }
        // Several fields, some of one type
        const drawn = Array.from({ length: 2 + Math.floor(next() * 4) }, () => randomType(1, { includeFunctions: false, includeRecursive: false }));
        yield StructType(drawn.map((type, at) => [`f${at}`, at > 0 && next() < 0.3 ? drawn[0]! : type] as const));
      }
    }

    /** A value made again: `held` given, two alike lists, sets or dicts of one type
     *  are one; and with none, each is its own, and each NaN of a vector another. */
    function rebuilt(type: EastType, value: unknown, held: Map<string, unknown> | null): unknown {
      const whole = (build: () => unknown): unknown => {
        if (held === null) return build();
        const at = `${printType(type)} ${(printFor(type) as (value: unknown) => string)(value)}`;
        if (!held.has(at)) held.set(at, build());
        return held.get(at);
      };
      const ordered = (key: EastType) => compareFor(key) as (a: unknown, b: unknown) => -1 | 0 | 1;
      switch (type.type) {
        case 'Array': return whole(() => (value as unknown[]).map((one) => rebuilt(type.value, one, held)));
        case 'Set': return whole(() => new SortedSet([...value as Iterable<unknown>].map((key) => rebuilt(type.key, key, held)), ordered(type.key)));
        case 'Dict': return whole(() => new SortedMap(
          [...value as Iterable<[unknown, unknown]>].map(([key, one]): [unknown, unknown] => [rebuilt(type.key, key, held), rebuilt(type.value, one, held)]), ordered(type.key)));
        case 'Struct': return Object.fromEntries(Object.entries(type.fields as Record<string, EastType>)
          .map(([name, field]) => [name, rebuilt(field, (value as Record<string, unknown>)[name], held)]));
        case 'Variant': {
          assert.ok(isVariant(value));
          return variant(value.type, rebuilt((type.cases as Record<string, EastType>)[value.type]!, value.value, held));
        }
        case 'Recursive': return rebuilt(type.node, value, held);
        case 'Vector': {
          if (held !== null || !(value instanceof Float64Array)) return value;
          const copy = new Float64Array(value);
          const bits = new BigUint64Array(copy.buffer);
          copy.forEach((one, at) => { if (Number.isNaN(one)) bits[at] = 0xfff8000000000000n; });
          return copy;
        }
        default: return value;
      }
    }

    /** Values of a type, each made twice: with all it can hold in two places so held, and with none. */
    const pairsOf = (type: EastType, count: number): { readonly shared: unknown; readonly apart: unknown }[] => {
      const next = randomValueFor(type) as () => unknown;
      return Array.from({ length: count }, () => next()).map((value) => ({ shared: rebuilt(type, value, new Map()), apart: rebuilt(type, value, null) }));
    };
    /** Whether two values are stored as the same bytes, a row's each. */
    const alike = (type: EastType): ((a: unknown, b: unknown) => boolean) => {
      const encode = encodeBeast2For(DictType(StringType, type)) as (value: unknown) => Uint8Array;
      const stored = (value: unknown): string => computeHash(encode(new SortedMap([['row', value]], compareFor(StringType))));
      return (a, b) => stored(a) === stored(b);
    };

    it('is said of no type two equal values of which are other bytes, over types and values of a fixed stream', () => {
      let [said, differed] = [0, 0];
      for (const type of types(4, 3_000)) {
        const same = alike(type);
        const differing = pairsOf(type, 6).filter(({ shared, apart }) => !same(shared, apart));
        if (storedAlike(type)) {
          said++;
          assert.deepEqual(differing, [], printType(type));
        } else if (differing.length > 0) differed++;
      }
      // Both arms of the rule were tried, and the one that asks for the bytes had cause
      assert.ok(said > 1_000 && differed > 100, `${said} types said to be alike, and ${differed} seen not to be`);
    });

    it('decides how rows are compared, so that those given are those stored otherwise', async () => {
      for (const type of types(5, 40)) {
        const same = alike(type);
        const pairs = pairsOf(type, 6).map((pair, i) => ({ at: `row ${i}`, ...pair }));
        const RowsType = DictType(StringType, type);
        const stored = (rows: [string, unknown][]): Promise<string> => datasetWrite(storage, repo, new SortedMap(rows, compareFor(StringType)), RowsType);
        const answer = await run(rowsNotIn(toEastTypeValue(RowsType)),
          [await stored(pairs.map(({ at, shared }) => [at, shared])), await stored(pairs.map(({ at, apart }) => [at, apart]))], null);
        holds(RowsType, answer, pairs.filter(({ shared, apart }) => !same(shared, apart)).map(({ at, shared }) => [at, shared]));
      }
    });
  });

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

    it('is the bytes release 1.0.147 made, which every load it recorded is named by', () => {
      assert.equal(computeHash(deltaMerge(DELTA)!), 'eccd5edb069ee1ebd8be23d250b85d618bcdce335b140be775610fc3ff2cbb56');
    });
  });

  describe('a route', () => {
    /** The collections a route is to. */
    const HELD = { rows: JobsType, entries: EntriesType, totals: TotalsType };
    /** What a collection's route gives of a delta, between two keys. */
    const routed = async (arm: DeltaArm, changes: readonly Change[], from: option<unknown> = none, to: option<unknown> = none) => {
      const route = deltaRoute(DELTA, arm);
      return emitted(HELD[arm.holds], route, [await store(changes), await storage.objects.write(repo, route.encodeBounds({ from, to }))]);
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
      holds(OPS.totals, await routed({ name: 'load', holds: 'totals', source: 'erp' }, delta), [total('P1', 4n, 6n), total('P3', 0n, 7n)]);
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

    it('is one program for a type, a collection and a source, folded where the collection is a summary\'s totals', () => {
      const arm: DeltaArm = { name: 'primary', holds: 'rows', source: 'erp' };
      assert.deepEqual(deltaRoute(DELTA, arm).ir, deltaRoute(toEastTypeValue(DeltaType), { ...arm }).ir);
      assert.notDeepEqual(deltaRoute(DELTA, arm).ir, deltaRoute(DELTA, { ...arm, source: 'own' }).ir);
      assert.equal(deltaRoute(DELTA, arm).fold, null);
      assert.equal(deltaRoute(DELTA, { name: 'by_press', holds: 'entries', source: 'erp' }).fold, null);
      assert.deepEqual(deltaRoute(DELTA, { name: 'load', holds: 'totals', source: 'erp' }).fold, summaryFold(toEastTypeValue(TotalKey)));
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
