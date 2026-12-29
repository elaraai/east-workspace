/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * An edit and a load made by its changes, each a program with a function that
 * runs before it, whose writes the runner sorts (#2100), on every stock runner: what a value-level
 * comparison with an earlier release (`record-edits-over-release.spec.ts`) does
 * not show. A row is stored as it was when the body set it, whatever the body
 * does to the value after. A row that comes to hold one list in two places has the
 * index entry a rebuild gives it, byte for byte, and one that was equal before
 * keeps the entry it had. And a write that moves as many of a
 * summary's totals as a program sums at once, one more, more that come to
 * nothing between its rows, and more that many rows move, leaves the totals a
 * rebuild sums.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import {
  ArrayType, DateTimeType, DictType, East, FunctionType, IntegerType, NullType, OptionType, SortedMap, StringType, StructType, VariantType,
  compareFor, encodeBeast2For, equalFor, printFor, some, variant,
  type ValueTypeOf,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import { decodeCollectionManifest, manifestElementCount } from '@elaraai/e3-types';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import { packageImport } from './package-files.js';
import { recordLoad } from './record-load.js';
import { readRecordState, type RecordStateRefs } from './record-state.js';
import { verifyRecord } from './record-verify.js';
import { recordHistory, recordMutate, recordReindex } from './records.js';
import { LocalStorage } from './storage/local/index.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo, stockRunners, type StockRunner } from './test-helpers.js';
import { datasetWrite, workspaceGetDataset } from './trees.js';
import { workspaceDeploy } from './workspace-files.js';
import { workspaceCreate } from './workspaces.js';

/** A site's marks, planned and done: two lists, which a body may give one list for. */
const SheetType = StructType({ site: StringType, planned: ArrayType(IntegerType), done: ArrayType(IntegerType) });
const SheetsType = DictType(StringType, SheetType);
/** The key of a sheet a load gives: its source, and its key there. */
const GivenKeyType = VariantType({ erp: StringType, snap: StringType });

/** A delivered sheet's row: one with nothing done has its plan as what was done, which is one list in two places. */
const doneAsPlanned = East.function([SheetType], SheetType, ($, sheet) => {
  const planned = $.const(sheet.planned);
  return { site: sheet.site, planned, done: sheet.done.size().equal(0n).ifElse(() => planned, () => sheet.done) };
});

/** A press's shift, which a summary totals a month at a time. */
const ShiftType = StructType({ press: StringType, start: OptionType(DateTimeType), end: OptionType(DateTimeType) });

/** The most totals a program sums at once (`@elaraai/e3`'s `record-programs.ts`). */
const TOTALS_HELD = 16_384;
/** How many months a shift of these covers, so how many totals it moves. */
const MONTHS = 32;
/** As many shifts as move that many totals between them, each on a press of its own. */
const SHIFTS = TOTALS_HELD / MONTHS;

/** What a write of shifts is told: how many, how many of them each press has, under which letters they are set, and under which they are taken away. */
const AskType = StructType({ count: IntegerType, each: IntegerType, set: ArrayType(StringType), drop: ArrayType(StringType) });

/** Sets and takes away shifts as it is told, of each letter: the first press's, the second's and so on, for {@link MONTHS}, and those of any press past the first {@link SHIFTS} for a day of the first. */
const writeShifts = East.function(
  [AskType, FunctionType([StringType, ShiftType], NullType), FunctionType([StringType], NullType)], NullType,
  ($, ask, put, take) => {
    const start = $.const(new Date('2026-01-15T00:00:00.000Z'), DateTimeType);
    const months = $.const(new Date('2028-08-15T00:00:00.000Z'), DateTimeType);
    $.for(East.Array.range(0n, ask.count), ($, n) => {
      const press = $.const(n.divide(ask.each));
      const end = $.const(press.less(BigInt(SHIFTS)).ifElse(() => months, () => start.addDays(1n)));
      const shift = $.const({ press: East.str`p${press}`, start: some(start), end: some(end) }, ShiftType);
      $.for(ask.set, ($, letter) => { $(put(East.str`${letter}${n}`, shift)); });
      $.for(ask.drop, ($, letter) => { $(take(East.str`${letter}${n}`)); });
    });
  });

/** The records each runtime writes, on it. */
function recordsOf({ runner }: StockRunner) {
  const sheets = e3.record('sheets', SheetsType, {
    initial: new SortedMap([['held', { site: 'x', planned: [1n, 2n], done: [1n, 2n] }]], compareFor(StringType)),
    indexes: (index) => ({
      by_site: index.on(['site'], { value: East.function([StringType, SheetType], SheetType, (_$, _key, row) => row), ...runner }),
    }),
    mutations: (mutation) => ({
      // Moves the row held and makes another, each given one list twice over, which grows after each
      share: mutation.edit(East.function([SheetsType, e3.mutation.editType(SheetsType)], NullType, ($, _state, edit) => {
        const marks = $.let([1n, 2n, 3n], ArrayType(IntegerType));
        $(edit.set('held', { site: 'y', planned: marks, done: marks }));
        $(marks.pushLast(4n));
        $(edit.set('made', { site: 'y', planned: marks, done: marks }));
        $(marks.pushLast(5n));
      }), runner),
    }),
  });
  const given = e3.recordComposite('given', SheetType, {
    sources: (source) => ({
      erp: source.load(StringType, SheetsType, ($, sheets, _current, emit) => {
        const asPlanned = $.const(doneAsPlanned);
        $.for(sheets, ($, sheet, id) => { $(emit.set(id, asPlanned(sheet))); });
      }, runner),
      snap: source.loadDiff(StringType, SheetsType, ($, sheets, emit) => {
        const asPlanned = $.const(doneAsPlanned);
        $.for(sheets, ($, sheet, id) => { $(emit(id, asPlanned(sheet))); });
      }, runner),
    }),
    indexes: (index) => ({
      by_site: index.on(['site'], { value: East.function([GivenKeyType, SheetType], SheetType, (_$, _key, row) => row), ...runner }),
    }),
  });
  const shifts = e3.recordComposite('shifts', ShiftType, {
    sources: (source) => ({
      // Told by one value, which says nothing of how much it changes: made by its changes, however many
      erp: source.load(StringType, AskType, ($, ask, _current, emit) => {
        const write = $.const(writeShifts);
        const put = $.const(East.function([StringType, ShiftType], NullType, ($, id, shift) => { $(emit.set(id, shift)); }));
        const take = $.const(East.function([StringType], NullType, ($, id) => { $(emit.delete(id)); }));
        $(write(ask, put, take));
      }, runner),
      own: source.mutations(StringType),
    }),
    indexes: (index) => ({ press_months: index.totals({ on: ['press'], from: 'start', to: 'end', tile: 'month' }, runner) }),
    mutations: (mutation, { state, edit: editType }) => ({
      write: mutation.edit(East.function([state, AskType, editType], NullType, ($, _state, ask, edit) => {
        const write = $.const(writeShifts);
        const put = $.const(East.function([StringType, ShiftType], NullType, ($, id, shift) => { $(edit.set(variant('own', id), shift)); }));
        const take = $.const(East.function([StringType], NullType, ($, id) => { $(edit.delete(variant('own', id))); }));
        $(write(ask, put, take));
      }), runner),
    }),
  });
  return e3.package('edits', '1.0.0', sheets, given, shifts);
}

const { runtimes } = stockRunners();

for (const runtime of runtimes) {
  describe(`an edit, and a load made by its changes, on ${runtime.ws}`, () => {
    let repo: string;
    let dir: string;
    let storage: LocalStorage;
    let runner: LocalTaskRunner;
    const WS = 'main';

    before(async () => {
      repo = createTestRepo();
      dir = createTempDir();
      storage = new LocalStorage(dirname(repo));
      runner = new LocalTaskRunner(repo);
      const zip = join(dir, 'edits.zip');
      await e3.export(recordsOf(runtime), zip);
      await packageImport(storage, repo, zip);
      await workspaceCreate(storage, repo, WS);
      await workspaceDeploy(storage, repo, WS, 'edits', '1.0.0', { runner });
    });

    after(() => {
      removeTestRepo(repo);
      removeTempDir(dir);
    });

    /** Asserts a record's indexes are what a rebuild of its rows gives, byte for byte. */
    async function assertRebuilt(record: string, what: string): Promise<void> {
      const report = await verifyRecord(storage, repo, WS, record, { tier: 'equivalence', historyLimit: 1 });
      assert.deepEqual(report.issues.map((issue) => issue.message), [], what);
    }

    it('stores a row as it was when it was set, and files one that holds a list twice as a rebuild does', async () => {
      const outcome = await recordMutate(storage, runner, repo, WS, 'sheets', 'share', [], { actor: 'test:edits' });
      assert.equal(outcome.kind, 'committed', JSON.stringify(outcome));
      const rows = await workspaceGetDataset(storage, repo, WS, [variant('field', 'records'), variant('field', 'sheets')]) as ValueTypeOf<typeof SheetsType>;
      const expected: ValueTypeOf<typeof SheetsType> = new SortedMap([
        ['held', { site: 'y', planned: [1n, 2n, 3n], done: [1n, 2n, 3n] }],
        ['made', { site: 'y', planned: [1n, 2n, 3n, 4n], done: [1n, 2n, 3n, 4n] }],
      ], compareFor(StringType));
      assert.ok(equalFor(SheetsType)(rows, expected), printFor(SheetsType)(rows));
      await assertRebuilt('sheets', 'the index holds the rows');
    });

    for (const source of ['erp', 'snap']) {
      it(`files a row that a load comes to give one list for two as a rebuild does: a source.${source === 'erp' ? 'load' : 'loadDiff'}`, async () => {
        const sheets: [string, ValueTypeOf<typeof SheetType>][] = [
          ['two lists', { site: 'x', planned: [1n, 2n], done: [1n, 3n] }],
          ['one, in both places', { site: 'y', planned: [1n, 5n], done: [] }],
          ['two again, which hold the same', { site: 'z', planned: [1n, 5n], done: [1n, 5n] }],
        ];
        // Beside others that stay as they are, so that a source.loadDiff changes the index and does not build it
        const others: typeof sheets = Array.from({ length: 9 }, (_, i) => [`other ${i}`, { site: 'x', planned: [BigInt(i)], done: [0n] }]);
        const load = async (what: string, sheet: ValueTypeOf<typeof SheetType>): Promise<string> => {
          const delivery = new SortedMap([...others, ['held', sheet]], compareFor(StringType));
          const outcome = await recordLoad(storage, runner, repo, WS, 'given', source, await datasetWrite(storage, repo, delivery, SheetsType), { actor: 'test:edits' });
          assert.ok(outcome.kind === 'committed' || outcome.kind === 'noop', `${what}: ${JSON.stringify(outcome)}`);
          return outcome.kind;
        };
        for (const [what, sheet] of sheets) {
          assert.equal(await load(what, sheet), 'committed', what);
          await assertRebuilt('given', what);
        }

        // Equal to the row held, and one list where that has two: neither changes the index, whose entry stays as it is stored
        const entriesOf = async (): Promise<string> => {
          const ref = await storage.datasets.read(repo, WS, 'records/given');
          assert.ok(ref?.type === 'value');
          return (await readRecordState(storage, repo, ref.value.hash)).indexes.get('by_site')!.sources.get(source)!;
        };
        const entries = await entriesOf();
        // A source.loadDiff stores its rows as it is given them, so what it is told is a commit
        assert.equal(await load('one again', { site: 'z', planned: [1n, 5n], done: [] }), source === 'erp' ? 'noop' : 'committed');
        assert.equal(await entriesOf(), entries);
        const reindexed = await recordReindex(storage, runner, repo, WS, 'given', { actor: 'test:edits' });
        assert.equal(reindexed.kind, 'committed', JSON.stringify(reindexed));
        await assertRebuilt('given', 'a reindex stores each entry as its row is');
      });
    }

    for (const [source, by] of [['own', 'an edit'], ['erp', 'a load']] as const) {
      it(`sums what ${by} moves of as many totals as it holds at once, of one more, and of more that come to nothing or that many rows move`, async () => {
        /** Writes shifts as told, and gives the state it leaves. */
        const write = async (what: string, ask: ValueTypeOf<typeof AskType>): Promise<RecordStateRefs> => {
          const outcome = source === 'own'
            ? await recordMutate(storage, runner, repo, WS, 'shifts', 'write', [encodeBeast2For(AskType)(ask)], { actor: 'test:edits' })
            : await recordLoad(storage, runner, repo, WS, 'shifts', source, await datasetWrite(storage, repo, ask, AskType), { actor: 'test:edits' });
          assert.ok(outcome.kind === 'committed', `${what}: ${JSON.stringify(outcome)}`);
          const [last] = await recordHistory(storage, repo, WS, 'shifts');
          assert.equal(last?.commit.delta.type, 'some', `${what}: it was made by its changes`);
          return readRecordState(storage, repo, outcome.stateHash);
        };
        /** The totals held of the source's shifts: their manifest, and how many they are. */
        const totalsOf = async (state: RecordStateRefs): Promise<{ manifest: string; count: number }> => {
          const manifest = state.indexes.get('press_months')!.sources.get(source)!;
          return { manifest, count: manifestElementCount(decodeCollectionManifest(await storage.objects.read(repo, manifest))) };
        };

        const most = await totalsOf(await write('as many as it holds', { count: BigInt(SHIFTS), each: 1n, set: ['a'], drop: [] }));
        assert.equal(most.count, TOTALS_HELD);
        // The same totals again, by other shifts, and the one of a press of its own
        const more = await totalsOf(await write('one more', { count: BigInt(SHIFTS + 1), each: 1n, set: ['b'], drop: [] }));
        assert.equal(more.count, TOTALS_HELD + 1);
        // Every one of them: taken away with `b`, which comes first, and given back with `c`
        const none = await totalsOf(await write('all of them, by nothing', { count: BigInt(SHIFTS + 1), each: 1n, set: ['c'], drop: ['b'] }));
        assert.deepEqual(none, more, 'the totals held are the ones that were');
        // Six shifts move each, which makes a full table worth beginning again: the rest are summed in the next
        const [shifts, past] = [6, 64];
        const shared = await totalsOf(await write('more than it holds, six times each', { count: BigInt(shifts * (SHIFTS + past)), each: BigInt(shifts), set: ['d'], drop: [] }));
        assert.equal(shared.count, TOTALS_HELD + past);
        // A total one of them left wrong is wrong still
        await assertRebuilt('shifts', 'every total is what a rebuild sums');
      });
    }
  });
}
