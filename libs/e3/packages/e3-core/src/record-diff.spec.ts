/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A `source.loadDiff`, which changes the indexes its rows changed (#2145,
 * `record-diff.ts`).
 *
 * - **What it leaves** is what a build over every row leaves, for an index of
 *   every kind on every runner, however much of the source changed, and it is
 *   the same on each.
 * - **Which way each index is made** is by the counts of the rows alone: built
 *   over every row from where that runs its program over no more of them.
 * - **Whatever happens to it**: stopped, handed back, failed or refused at any
 *   launch; another writer landing before any launch, a reindex that repairs what
 *   the load read among them; and an object gone, of what it left when it is taken
 *   up again, or of what the record holds. The same is held of a `source.load`
 *   made by its changes, where it is so.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import {
  DateTimeType, DictType, East, IntegerType, OptionType, PatchType, SetType, SortedMap, StringType, StructType, UNIT_REFUSED_EXIT_CODE, VariantType,
  compareFor, encodeBeast2For, none, some, variant, type ValueTypeOf,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import { decodeRecordIndexObject, decodeTaskObject, encodeCollectionManifest } from '@elaraai/e3-types';
import { DatasetSegments } from './dataset-open.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import type { TaskResult, TaskRunner } from './execution/interfaces.js';
import { gcObjectReaders, markReachable } from './gc-graph.js';
import { packageImport } from './package-files.js';
import { rowsTaskHash } from './record-diff.js';
import { indexBuildTaskHash } from './record-indexes.js';
import { recordLoad, type RecordLoadOutcome } from './record-load.js';
import { readRecordState, writeRecordState, type RecordStateRefs } from './record-state.js';
import { verifyRecord } from './record-verify.js';
import { recordHistory, recordMutate, recordReindex } from './records.js';
import { LocalStorage } from './storage/local/index.js';
import { objectPath } from './storage/local/localHelpers.js';
import { workspaceResolveTaskHashes } from './tasks.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo, seededStream, stockRunners, withEnv, type StockRunner } from './test-helpers.js';
import { datasetWrite, workspaceGetDataset } from './trees.js';
import { uuidv7 } from './uuid.js';
import { RowType, changeRow, makeRow, type Row } from './verify/every-index-rows.js';
import { workspaceDeploy } from './workspace-files.js';
import { workspaceCreate } from './workspaces.js';

/** An execution a load asked for, and how it ended. */
interface Ran {
  readonly taskHash: string;
  readonly inputs: readonly string[];
  readonly result: TaskResult;
}

const textOrder = compareFor(StringType);
const { runtimes } = stockRunners();

let repo: string;
let tempDir: string;
let storage: LocalStorage;
let runner: LocalTaskRunner;
before(() => {
  repo = createTestRepo();
  tempDir = createTempDir();
  storage = new LocalStorage(dirname(repo));
  runner = new LocalTaskRunner(repo);
});
after(() => {
  removeTestRepo(repo);
  removeTempDir(tempDir);
});

/** Exports a package and deploys it to a workspace. */
async function deployed(ws: string, name: string, pkg: () => ReturnType<typeof e3.package>): Promise<void> {
  if (!(await storage.refs.packageList(repo)).some((held) => held.name === name)) {
    const zip = join(tempDir, `${name}.zip`);
    await e3.export(pkg(), zip);
    await packageImport(storage, repo, zip);
  }
  await workspaceCreate(storage, repo, ws);
  await workspaceDeploy(storage, repo, ws, name, '1.0.0', { runner });
}

async function refOf(ws: string, record: string): Promise<{ hash: string; versions: ReadonlyMap<string, string> }> {
  const ref = await storage.datasets.read(repo, ws, `records/${record}`);
  assert.ok(ref?.type === 'value', `${ws}: ${record} holds a state`);
  return ref.value;
}
const stateOf = async (ws: string, record: string): Promise<RecordStateRefs> => readRecordState(storage, repo, (await refOf(ws, record)).hash);

/** Asserts a record's indexes hold what its rows give. */
async function assertRebuilt(ws: string, record: string, what: string): Promise<void> {
  const report = await verifyRecord(storage, repo, ws, record, { tier: 'equivalence', historyLimit: 1 });
  assert.deepEqual(report.issues.map((issue) => issue.message), [], what);
}

/** How a load made each of its source's indexes, over every row or by what
 *  changed, and whether it compared its rows first. */
async function waysOf(ws: string, record: string, source: string, ran: readonly Ran[]): Promise<{ readonly built: string[]; readonly changed: string[]; readonly compared: boolean }> {
  const { sources, indexes } = await stateOf(ws, record);
  const rows = sources.get(source)!;
  const { typeValue } = await DatasetSegments.open(storage, repo, rows);
  const built = new Set<string>();
  for (const [name, { index }] of indexes) {
    const build = indexBuildTaskHash(decodeRecordIndexObject(await storage.objects.read(repo, index)));
    if (ran.some(({ taskHash, inputs }) => taskHash === build && inputs[0] === rows)) built.add(name);
  }
  const names = [...indexes.keys()].sort(textOrder);
  return {
    built: names.filter((name) => built.has(name)), changed: names.filter((name) => !built.has(name)),
    compared: ran.some(({ taskHash }) => taskHash === rowsTaskHash(typeValue)),
  };
}

describe('the indexes a source.loadDiff leaves', () => {
  const RowsType = DictType(StringType, RowType);
  const KeyType = VariantType({ big: StringType, own: StringType, small: StringType });
  const KeyPairType = StructType({ hall: StringType, priority: IntegerType });
  type Rows = SortedMap<string, Row>;

  const shiftId = (i: number): string => `s-${String(i).padStart(5, '0')}`;
  const draw = seededStream(2_145);
  const owned = (): Map<string, Row> => {
    const own = seededStream(41);
    return new Map(Array.from({ length: 40 }, (_, i) => [shiftId(i), makeRow(own)]));
  };

  /** Two records of the same sources, which have an index of every kind between
   *  them: `by_metric`'s kind and `in_time`'s are never of one record. */
  const recordsOf = ({ ws, runner: on }: StockRunner) => e3.package(`every_${ws}`, '1.0.0',
    e3.recordComposite('shifts', RowType, {
      sources: (source) => ({
        big: source.loadDiff(StringType, RowsType, ($, rows, emit) => { $.for(rows, ($, row, id) => { $(emit(id, row)); }); }, on),
        small: source.loadDiff(StringType, RowsType, ($, rows, emit) => { $.for(rows, ($, row, id) => { $(emit(id, row)); }); }, { ...on, partition: {} }),
        own: source.mutations(StringType),
      }),
      initial: { own: owned() },
      indexes: (index) => ({
        by_hall: index.on(['hall'], on),
        by_key_pair: index.key(East.function([KeyType, RowType], KeyPairType, (_$, _k, v) => ({ hall: v.hall, priority: v.priority })), on),
        by_tags: index.keys(East.function([KeyType, RowType], SetType(StringType), (_$, _k, v) => v.tags), on),
        by_window: index.interval({ on: ['hall'], from: 'start', to: 'end' }, on),
        by_area: index.area({ on: ['hall'], x: 'x', y: 'y', width: 'w', height: 'h', cell: 0.25 }, on),
        by_series: index.flatSeries({ key: 'press', from: 'start', to: 'end', tile: 'week' }, on),
        by_summary: index.summary({ key: 'press', from: 'start', to: 'end', tile: 'month' }, on),
        by_totals: index.totals({ on: ['hall'], from: 'start', to: 'end', tile: 'month' }, on),
        by_metric: index.entries('metrics', on),
      }),
    }),
    e3.recordComposite('plans', RowType, {
      sources: (source) => ({
        big: source.loadDiff(StringType, RowsType, ($, rows, emit) => { $.for(rows, ($, row, id) => { $(emit(id, row)); }); }, on),
        small: source.loadDiff(StringType, RowsType, ($, rows, emit) => { $.for(rows, ($, row, id) => { $(emit(id, row)); }); }, { ...on, partition: {} }),
        own: source.mutations(StringType),
      }),
      initial: { own: owned() },
      indexes: (index) => ({
        by_hall: index.on(['hall'], on),
        in_time: index.nestedSeries({
          collections: { steps: index.nestedSeries.items({ from: 'start', to: 'end' }), load: index.nestedSeries.values() },
          tile: 'week', summary: ['week', 'month'], totals: ['month'],
        }, on),
      }),
    }));

  /** Rows with some of them gone, some changed and some new, one in `every`. */
  const mixed = (rows: Rows, every: number, fresh: number): Rows => new SortedMap([
    ...[...rows].flatMap(([id, row]): [string, Row][] => {
      const drawn = draw() * every;
      return drawn < 0.3 ? [] : [[id, drawn < 1 ? changeRow(row, draw) : row]];
    }),
    ...Array.from({ length: fresh }, (_, i): [string, Row] => [shiftId(20_000 + Math.floor(draw() * 40_000) * 2 + i % 2), makeRow(draw)]),
  ], textOrder);
  /** Rows of which just so many are other than they were. */
  const changedIn = (rows: Rows, count: number): Rows => new SortedMap([...rows].map(([id, row], i) => [id, i < count ? { ...changeRow(row, draw), w: row.w + 1_000 } : row]), textOrder);

  /** The deliveries, in turn: what each leaves of its source's rows, and how the
   *  indexes are made of them. */
  const steps: { readonly what: string; readonly source: 'big' | 'small'; readonly rows: Rows; readonly way: 'built' | 'changed'; readonly compared: boolean; readonly pieces?: string }[] = [];
  {
    const held = { big: new SortedMap<string, Row>(undefined, textOrder), small: new SortedMap<string, Row>(undefined, textOrder) };
    const step = (what: string, source: 'big' | 'small', next: (rows: Rows) => Rows, way: 'built' | 'changed', compared: boolean, pieces?: string): void => {
      held[source] = next(held[source]);
      steps.push({ what, source, rows: held[source], way, compared, ...(pieces !== undefined && { pieces }) });
    };
    const first = (count: number) => (): Rows => new SortedMap(Array.from({ length: count }, (_, i) => [shiftId(2 * i), makeRow(draw)]), textOrder);
    step('the first rows of a source', 'big', first(700), 'built', false);
    step("another source's first, few beside it", 'small', first(60), 'built', false);
    step('one row changed', 'big', (rows) => new SortedMap([...rows].map(([id, row], i) => [id, i === 350 ? makeRow(draw) : row]), textOrder), 'changed', true);
    step('some gone, some changed and some new', 'big', (rows) => mixed(rows, 12, 30), 'changed', true);
    step('some of the few', 'small', (rows) => mixed(rows, 6, 4), 'changed', true);
    step('some gone, some changed and some new, in pieces and ranges', 'big', (rows) => mixed(rows, 8, 40), 'changed', true, '64');
    step('most of the rows gone, which their counts say', 'big', (rows) => new SortedMap([...rows].slice(0, 300), textOrder), 'built', false);
    step('one row short of half of them changed', 'big', (rows) => changedIn(rows, 149), 'changed', true);
    step('half of them changed', 'big', (rows) => changedIn(rows, 150), 'built', true);
    step('none left', 'big', () => new SortedMap<string, Row>(undefined, textOrder), 'built', false);
  }

  /** What the first runner left after each delivery: the manifests of each record. */
  const left: Record<string, string[]> = {};
  const rebuiltOn = runtimes.find(({ ws }) => ws === 'c') ?? runtimes[0];
  for (const stock of runtimes) {
    for (const record of ['shifts', 'plans']) {
      it(`are what a build over every row leaves, on ${stock.ws}: ${record}`, { timeout: 480_000 }, async () => {
        const ws = `every-${stock.ws}-${record}`;
        const pkg = recordsOf(stock);
        await deployed(ws, pkg.name, () => pkg);
        const manifests: string[] = [];
        let whole = 0;
        for (const { what, source, rows, way, compared, pieces } of steps) {
          const ran: Ran[] = [];
          const before = await stateOf(ws, record);
          const outcome = await withEnv({ E3_TEST_PIECE_BYTES: pieces }, async () => recordLoad(storage, {
            execute: async (...args) => {
              const result = await runner.execute(...args);
              ran.push({ taskHash: args[1], inputs: args[2], result });
              return result;
            },
          }, repo, ws, record, source, await datasetWrite(storage, repo, rows, RowsType), { actor: 'test:diff' }));
          assert.equal(outcome.kind, 'committed', `${what}: ${outcome.kind === 'failed' ? outcome.stderr : outcome.kind}`);
          const [last] = await recordHistory(storage, repo, ws, record);
          assert.equal(last?.commit.delta.type, 'none', `${what}: its commit names no changes`);

          const ways = await waysOf(ws, record, source, ran);
          const every = [...before.indexes.keys()].sort(textOrder);
          assert.deepEqual(ways, { built: way === 'built' ? every : [], changed: way === 'changed' ? every : [], compared }, what);
          if (way === 'changed') {
            // Nor is any of what another source gave an index read again
            const others = new Set([...before.indexes.values()].flatMap(({ sources }) => [...sources].flatMap(([of, manifest]) => (of === source ? [] : [manifest]))));
            assert.deepEqual(ran.filter(({ inputs }) => inputs.some((input) => others.has(input))), [], `${what}: another source's part of an index is no input`);
          }
          if (pieces === undefined) whole = Math.max(whole, ran.length);
          else assert.ok(ran.length > whole, `${what}: ${ran.length} executions, where one a collection are ${whole}`);

          await assertRebuilt(ws, record, what);
          const { sources, indexes } = await stateOf(ws, record);
          manifests.push([...sources.values(), ...[...indexes.values()].flatMap((index) => [...index.sources.values(), ...(index.merged.type === 'some' ? [index.merged.value] : [])])].join(' '));
          // On one runner, since every one is held to leave the same
          if (way === 'changed' && stock === rebuiltOn) {
            const { hash } = await refOf(ws, record);
            const rebuilt = await recordReindex(storage, runner, repo, ws, record, { actor: 'test:diff' });
            assert.equal(rebuilt.kind, 'committed', JSON.stringify(rebuilt));
            assert.equal((await refOf(ws, record)).hash, hash, `${what}: a rebuild gives the same bytes`);
          }
        }
        assert.deepEqual(manifests, left[record] ??= manifests, `${stock.ws} leaves what ${runtimes[0]!.ws} does`);
      });
    }
  }
});

describe('a load that changes the indexes its rows changed, whatever happens to it', () => {
  const ShiftType = StructType({ press: StringType, start: OptionType(DateTimeType), end: OptionType(DateTimeType) });
  type Shift = ValueTypeOf<typeof ShiftType>;
  const ShiftsType = DictType(StringType, ShiftType);
  const KeyType = VariantType({ adds: StringType, erp: StringType, own: StringType, wms: StringType });
  const RecordType = DictType(KeyType, ShiftType);
  const START = new Date('2026-06-01T00:00:00.000Z');

  const idOf = (i: number): string => `s-${String(i).padStart(5, '0')}`;
  /** A shift of so many hours on a press. */
  const shift = (press: string, hours: number): Shift => ({ press, start: some(START), end: some(new Date(START.getTime() + hours * 3_600_000)) });
  type Rows = ReadonlyMap<string, Shift>;
  const rowsOf = (count: number, presses: number): Rows => new Map(Array.from({ length: count }, (_, i) => [idOf(i), shift(`P${i % presses}`, 1 + (i % 7))]));
  const withRows = (rows: Rows, more: Iterable<readonly [string, Shift]>): Rows => new Map([...rows, ...more]);

  /** The two ways a load changes the indexes held, and the source of each: by
   *  what its program says it changes, or by its rows. */
  const SOURCES = ['adds', 'erp'] as const;
  type Loaded = typeof SOURCES[number] | 'wms';
  const FIRST: Record<Loaded, Rows> = { adds: rowsOf(900, 30), erp: rowsOf(900, 30), wms: rowsOf(50, 30) };

  const shifts = () => e3.package('shifts', '1.0.0', e3.recordComposite('shifts', ShiftType, {
    sources: (source) => ({
      adds: source.load(StringType, ShiftsType, ($, rows, _current, emit) => { $.for(rows, ($, row, id) => { $(emit.set(id, row)); }); }),
      erp: source.loadDiff(StringType, ShiftsType, ($, rows, emit) => { $.for(rows, ($, row, id) => { $(emit(id, row)); }); }),
      own: source.mutations(StringType),
      wms: source.loadDiff(StringType, ShiftsType, ($, rows, emit) => { $.for(rows, ($, row, id) => { $(emit(id, row)); }); }),
    }),
    initial: { own: new Map([['held', shift('P1', 2)]]) },
    indexes: (index) => ({
      by_press: index.on(['press']),
      totals: index.totals({ on: ['press'], from: 'start', to: 'end', tile: 'day' }),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
  }));

  let workspaces = 0;
  /** A workspace of its own, whose sources hold {@link FIRST}. */
  async function workspace(): Promise<string> {
    const ws = `shifts-${++workspaces}`;
    await deployed(ws, 'shifts', shifts);
    for (const source of ['adds', 'erp', 'wms'] as const) assert.equal((await load(ws, source, FIRST[source])).outcome.kind, 'committed');
    return ws;
  }

  /** What becomes of a load's executions, by their place in the order it asks for them. */
  interface Launched {
    /** Awaited before one runs. */
    readonly before?: (at: number) => Promise<void>;
    /** How one ends instead of being run, by what its output is; `undefined` to run it. */
    readonly ends?: (at: number, output: string) => Partial<TaskResult> | undefined;
  }

  /** Loads a source: how that ended, and what it ran. */
  async function load(
    ws: string, source: Loaded, rows: Rows, { before, ends }: Launched = {}, options: Partial<Parameters<typeof recordLoad>[7]> = {},
  ): Promise<{ outcome: RecordLoadOutcome; ran: Ran[] }> {
    const ran: Ran[] = [];
    let asked = 0;
    const execute: TaskRunner['execute'] = async (...args) => {
      const at = ++asked;
      const [, taskHash, inputs] = args;
      await before?.(at);
      const end = ends?.(at, decodeTaskObject(await storage.objects.read(repo, taskHash)).output.kind.type);
      const result: TaskResult = end === undefined ? await runner.execute(...args) : { state: 'failed', cached: false, executionId: uuidv7(), ...end };
      ran.push({ taskHash, inputs, result });
      return result;
    };
    const delivery = await datasetWrite(storage, repo, new SortedMap(rows, textOrder), ShiftsType);
    return { outcome: await recordLoad(storage, { execute }, repo, ws, 'shifts', source, delivery, { actor: 'test:diff', ...options }), ran };
  }

  /** Two rows a source holds, changed, and one more of it: what each case loads,
   *  another each time, under keys and on presses apart. A source.load is
   *  delivered those alone, and a source.loadDiff all its source is to hold. */
  let made = 0;
  function next(source: typeof SOURCES[number], held: Rows = FIRST[source]): { readonly delivery: Rows; readonly rows: Rows } {
    const n = ++made;
    const changed: [string, Shift][] = [
      [idOf(100 + n), shift(`P${n % 30}`, 9)], [idOf(700 + n), shift(`Q${n}`, 3)], [`t-${idOf(n)}`, shift(`Q${n}`, 5)],
    ];
    const rows = withRows(held, changed);
    return { delivery: source === 'adds' ? new Map(changed) : rows, rows };
  }

  /** The rows a source holds. */
  async function heldOf(ws: string, source: string): Promise<Rows> {
    const rows = await workspaceGetDataset(storage, repo, ws, [variant('field', 'records'), variant('field', 'shifts')]) as ValueTypeOf<typeof RecordType>;
    return new Map([...rows].flatMap(([key, row]): [string, Shift][] => (key.type === source ? [[key.value, row]] : [])));
  }
  const sorted = (rows: Rows): [string, Shift][] => [...rows].sort(([a], [b]) => textOrder(a, b));

  /** Asserts a source holds just these rows, and that every index is what they give. */
  async function assertHolds(ws: string, source: string, rows: Rows, what: string): Promise<void> {
    assert.deepEqual(sorted(await heldOf(ws, source)), sorted(rows), what);
    await assertRebuilt(ws, 'shifts', what);
  }

  /** Names another state in place of the one a workspace's record holds. */
  async function forge(ws: string, change: (state: RecordStateRefs) => RecordStateRefs | Promise<RecordStateRefs>): Promise<void> {
    const { versions } = await refOf(ws, 'shifts');
    const hash = await writeRecordState(storage, repo, await change(await stateOf(ws, 'shifts')));
    await storage.datasets.write(repo, ws, 'records/shifts', variant('value', { hash, versions: new Map(versions) }));
  }
  /** What a state holds of an index, with a source's part, or the merged totals, as another holds them. */
  const mended = (state: RecordStateRefs, from: RecordStateRefs, { parts = [], merged = false }: { readonly parts?: readonly string[]; readonly merged?: boolean }): RecordStateRefs => ({
    ...state,
    indexes: new Map([...state.indexes].map(([name, held]) => [name, {
      ...held,
      sources: new Map([...held.sources].map(([source, manifest]) => [source, parts.includes(source) ? from.indexes.get(name)!.sources.get(source)! : manifest])),
      merged: merged ? from.indexes.get(name)!.merged : held.merged,
    }])),
  });

  /** An own shift added, on a press of the day the others are on, or with no time, which moves no total. */
  let saves = 0;
  async function save(ws: string, moving: boolean, press = 'P1'): Promise<void> {
    const row: Shift = moving ? shift(press, 1) : { press, start: none, end: none };
    const args = [encodeBeast2For(PatchType(RecordType))(variant('patch', new SortedMap([[variant('own', `o-${++saves}`), variant('insert', row)]], compareFor(KeyType))))];
    const outcome = await recordMutate(storage, runner, repo, ws, 'shifts', 'patch', args, { actor: 'test:own' });
    assert.equal(outcome.kind, 'committed', JSON.stringify(outcome));
  }

  /** How a launch that failed ends. */
  const FAILED = { exitCode: 1, error: 'out of luck' };
  /** Every object one names, and those it names. */
  const reached = (hash: string): Promise<Set<string>> => {
    const { readObject, readHead } = gcObjectReaders(storage, repo);
    return markReachable(readObject, new Set([hash]), { readHead });
  };
  /** The objects a workspace's record names that the store does not hold. */
  async function goneOf(ws: string): Promise<string[]> {
    const names = [...await reached((await refOf(ws, 'shifts')).hash)];
    const stored = await storage.objects.touch(repo, names);
    return names.filter((_, i) => !stored[i]);
  }
  /** Asserts the store holds every object a workspace's record names. */
  const assertStored = async (ws: string, what: string): Promise<void> => {
    assert.deepEqual(await goneOf(ws), [], `${what}: the record names nothing that is gone`);
  };
  /** What a load says it builds over every row, since it could not work out what changed of it. */
  const built = (said: readonly string[]): string[] => said.flatMap((text) => /^e3: building (.*) of 'shifts\.erp' over every row, /.exec(text)?.[1] ?? []);
  /** Every row of a source on another press for other hours, and so many other rows. */
  const everyRow = (count: number): Rows => new Map([...rowsOf(count, 30)].map(([id, { press }]) => [id, shift(press, 20 + ++made)]));

  for (const source of SOURCES) {
    /** The executions a load of {@link next} is: its program; for a source.loadDiff, the rows compared both ways and
     *  each index's build of both; and a launch for the entries, the source's own totals and everyone's, and for a
     *  source.load one for its rows. */
    const count = source === 'adds' ? 5 : 10;
    const kind = source === 'adds' ? 'a source.load' : 'a source.loadDiff';

    it(`${kind}: ends as a launch of it did, and is taken up from what the others had left`, async () => {
      const ws = await workspace();
      const known = new Set((await workspaceResolveTaskHashes(storage, repo, ws, `shifts.${source}`, { includeLoadStages: true })).hashes);
      let held = FIRST[source];
      for (const [how, end, ends] of [
        ['stopped', { state: 'error', cancelled: true }, 'cancelled'],
        ['handed back', { handedBack: 'no-capacity' }, 'handed_back'],
        // A source.loadDiff goes on without a step that failed
        ...(source === 'adds' ? [['failed', FAILED, 'failed'] as const] : []),
      ] as const) {
        for (let at = 1; at <= count; at++) {
          const { delivery, rows } = next(source, held);
          const before = await refOf(ws, 'shifts');
          const stopped = await load(ws, source, delivery, { ends: (of) => (of === at ? end : undefined) });
          assert.equal(stopped.outcome.kind, ends, `${how} at ${at}`);
          assert.deepEqual(await refOf(ws, 'shifts'), before, `${how} at ${at}: the record is as it was`);
          if (stopped.outcome.kind === 'failed') {
            assert.match(stopped.outcome.stderr, at === 1 ? /^out of luck$/
              : /^applying the changes to '(primary:adds|by_press|totals)' of 'shifts\.adds': out of luck$/);
          }

          const left = new Set(stopped.ran.filter(({ result }) => result.state === 'success').map(({ taskHash, inputs }) => [taskHash, ...inputs].join(' ')));
          const again = await load(ws, source, delivery);
          assert.equal(again.outcome.kind, 'committed', `${how} at ${at}, and taken up`);
          assert.equal(again.ran.length, count, `${how} at ${at}: each of its tasks once`);
          for (const { taskHash, inputs, result } of again.ran) {
            assert.equal(result.cached, left.has([taskHash, ...inputs].join(' ')), `${how} at ${at}: what had run is not run again`);
            assert.ok(known.has(taskHash), 'its log is found under the load');
          }
          held = rows;
        }
      }
      await assertHolds(ws, source, held, 'every load once');
    });

    it(`${kind}: writes the indexes anew that refuse what changed`, async () => {
      const ws = await workspace();
      const { delivery, rows } = next(source);
      const { outcome, ran } = await load(ws, source, delivery, { ends: (_at, output) => (output === 'patch' ? { exitCode: UNIT_REFUSED_EXIT_CODE } : undefined) });
      assert.equal(outcome.kind, 'committed');
      assert.deepEqual((await waysOf(ws, 'shifts', source, ran)).built, ['by_press', 'totals']);
      await assertHolds(ws, source, rows, 'refused');
    });

    it(`${kind}: keeps what others write before any launch of it, and what a reindex repairs`, async () => {
      for (const [who, write] of [
        ['a Save that moves a total', (ws: string) => save(ws, true)],
        ['a Save that moves none', (ws: string) => save(ws, false)],
        ['another source\'s load', async (ws: string) => { assert.equal((await load(ws, 'wms', withRows(FIRST.wms, [['w-new', shift('P2', ++made)]]))).outcome.kind, 'committed'); }],
        ['a reindex', async (ws: string) => { assert.equal((await recordReindex(storage, runner, repo, ws, 'shifts', { actor: 'test:reindex' })).kind, 'committed'); }],
      ] as const) {
        // What a reindex finds wrong: the source's parts, or everyone's totals
        for (const wrong of who === 'a reindex' ? [{ parts: [source] }, { merged: true }, { parts: [source], merged: true }] : [null]) {
          const ws = await workspace();
          let held = FIRST[source];
          for (let at = 1; at <= count; at++) {
            const what = `${who} before launch ${at}${wrong === null ? '' : `, of ${JSON.stringify(wrong)}`}`;
            if (wrong !== null) {
              const was = await stateOf(ws, 'shifts');
              const one = next(source, held);
              assert.equal((await load(ws, source, one.delivery)).outcome.kind, 'committed');
              held = one.rows;
              await forge(ws, (state) => mended(state, was, wrong));
              assert.equal((await verifyRecord(storage, repo, ws, 'shifts', { tier: 'equivalence' })).ok, false, `${what}: it is wrong`);
            }
            const { delivery, rows } = next(source, held);
            const { outcome } = await load(ws, source, delivery, { before: async (of) => { if (of === at) await write(ws); } });
            assert.equal(outcome.kind, 'committed', what);
            held = rows;
            await assertHolds(ws, source, held, what);
          }
        }
      }
    });

    it(`${kind}: sums the totals again where they refuse what a Save moved, and ends where taking it in fails`, async () => {
      const ws = await workspace();
      const totals = async (): Promise<string> => ((await stateOf(ws, 'shifts')).indexes.get('totals')!.merged as { value: string }).value;
      /** Loads beside a Save that lands as it commits, the launch that takes the Save in ending so. */
      const beside = async (delivery: Rows, end?: Partial<TaskResult>): Promise<RecordLoadOutcome> => {
        let landed = false;
        const { outcome, ran } = await load(ws, source, delivery, { ends: (at) => (at === count + 1 ? end : undefined) }, {
          beforeCommit: async () => { if (!landed) { landed = true; await save(ws, true); } return true; },
        });
        assert.ok(ran.length > count, 'the Save was taken in');
        return outcome;
      };

      const first = next(source);
      assert.equal((await beside(first.delivery, { exitCode: UNIT_REFUSED_EXIT_CODE })).kind, 'committed');
      await assertHolds(ws, source, first.rows, 'refused');

      // The source's own part is wrong and the totals are right, so a sum of the parts would be wrong
      const was = await stateOf(ws, 'shifts');
      const second = next(source, first.rows);
      assert.equal((await load(ws, source, second.delivery)).outcome.kind, 'committed');
      await forge(ws, (state) => mended(state, was, { parts: [source] }));
      const third = next(source, second.rows);
      const ended = await beside(third.delivery, FAILED);
      assert.equal(ended.kind === 'failed' ? ended.stderr : ended.kind, `merging summary index: ${FAILED.error}`);
      assert.equal((await load(ws, source, third.delivery)).outcome.kind, 'committed', 'taken up');
      const left = await totals();
      assert.equal((await recordReindex(storage, runner, repo, ws, 'shifts', { actor: 'test:reindex' })).kind, 'committed');
      assert.equal(await totals(), left, 'the totals were right');
      await assertHolds(ws, source, third.rows, 'failed');
    });

    it(`${kind}: lands beside Saves that never stop, and runs its program once`, async () => {
      const ws = await workspace();
      let held = FIRST[source];
      for (const moving of [true, false]) {
        const { delivery, rows } = next(source, held);
        let loading = true;
        const saving = (async () => {
          let landed = 0;
          for (; loading; landed++) {
            await save(ws, moving, `P${landed % 30}`);
            await wait(20);
          }
          return landed;
        })();
        const { outcome, ran } = await load(ws, source, delivery).finally(() => { loading = false; });
        const landed = await saving;
        assert.ok(outcome.kind === 'committed', outcome.kind);
        assert.ok(landed > 0, 'a Save landed beside it');
        assert.equal(ran.filter(({ taskHash }) => taskHash === outcome.taskHash).length, 1, 'it did not start again');
        held = rows;
        await assertHolds(ws, source, held, moving ? 'each Save moves a total' : 'no Save moves a total');
      }
    });

    it(`${kind}: runs again all it is told to, and what is gone of what it left`, async () => {
      const ws = await workspace();
      let held = FIRST[source];
      // Of a source.loadDiff that builds its indexes too: its program, the rows compared, a build
      // an index, and the totals of every source summed
      for (const [way, executions, deliver] of [
        ['by what changed', count, () => next(source, held)],
        ...(source === 'erp' ? [['by every row', 6, () => { const rows = everyRow(900); return { delivery: rows, rows }; }] as const] : []),
      ] as const) {
        /** A load of its own that ran whole, and whose worker lost it before the commit. */
        const lost = async (): Promise<{ delivery: Rows; rows: Rows; ran: Ran[] }> => {
          const of = deliver();
          const { outcome, ran } = await load(ws, source, of.delivery, {}, { beforeCommit: () => Promise.resolve(false) });
          assert.equal(outcome.kind, 'fenced');
          assert.equal(ran.length, executions, way);
          return { ...of, ran };
        };

        const forced = await lost();
        const again = await load(ws, source, forced.delivery, {}, { force: true });
        assert.equal(again.outcome.kind, 'committed');
        assert.deepEqual(again.ran.map(({ result }) => result.cached), Array.from({ length: executions }, () => false), `force, ${way}`);
        held = forced.rows;

        // A segment of what an execution left, or its manifest
        for (let at = 0; at < executions; at++) {
          for (const manifest of [false, true]) {
            const { delivery, rows, ran } = await lost();
            const kept = await reached((await refOf(ws, 'shifts')).hash);
            const output = ran[at]!.result.outputHash!;
            const gone = manifest ? output : [...await reached(output)].find((hash) => !kept.has(hash) && hash !== output);
            if (gone === undefined || kept.has(gone)) continue;
            rmSync(objectPath(repo, gone));
            const { outcome } = await load(ws, source, delivery);
            const what = `${way}, execution ${at + 1}, its ${manifest ? 'manifest' : 'segment'} gone`;
            assert.equal(outcome.kind, 'committed', `${what}: ${outcome.kind === 'failed' ? outcome.stderr : outcome.kind}`);
            held = rows;
            await assertStored(ws, what);
          }
        }
        await assertHolds(ws, source, held, `every load once, ${way}`);
      }
    });
  }

  it('a source.loadDiff: builds over every row an index a failed step was to say the changes of, or to make them, and says so', async () => {
    const ws = await workspace();
    // Nothing stands in for its own program
    const { outcome: ended } = await load(ws, 'erp', next('erp').rows, { ends: (at) => (at === 1 ? FAILED : undefined) });
    assert.equal(ended.kind === 'failed' ? ended.stderr : ended.kind, FAILED.error);

    let rows = FIRST.erp;
    for (let at = 2; at <= 10; at++) {
      rows = next('erp', rows).rows;
      const said: string[] = [];
      const { outcome, ran } = await load(ws, 'erp', rows, { ends: (of) => (of === at ? FAILED : undefined) }, { onStderr: (text) => said.push(text) });
      assert.equal(outcome.kind, 'committed', `at ${at}`);
      // The rows are compared for both indexes, and the rest is of one
      const ways = await waysOf(ws, 'shifts', 'erp', ran);
      assert.equal(ways.built.length, at <= 3 ? 2 : 1, `at ${at}: ${ways.built.join(', ')}`);
      assert.deepEqual(built(said), at <= 3 ? ['the indexes'] : [`index '${ways.built[0]}'`], `at ${at}`);
      assert.ok(said.some((text) => text.endsWith(`: ${FAILED.error}\n`)), `at ${at}: it says why`);
      await assertHolds(ws, 'erp', rows, `at ${at}`);
    }

    // Where the build fails too, the load does, and says of which
    const { outcome } = await load(ws, 'erp', everyRow(900), { ends: (at) => (at === 4 ? FAILED : undefined) });
    assert.match(outcome.kind === 'failed' ? outcome.stderr : outcome.kind, /^building index '(by_press|totals)' for 'shifts\.erp': out of luck$/);
  });

  it('a source.loadDiff: mends a record that has lost an object of the source, or of its indexes', async () => {
    const ws = await workspace();
    let rows = FIRST.erp;
    /** The manifests of what a state holds that a load of `erp` may read. */
    const held: Record<string, (state: RecordStateRefs) => string> = {
      "the source's rows": ({ sources }) => sources.get('erp')!,
      "the source's part of an index": ({ indexes }) => indexes.get('by_press')!.sources.get('erp')!,
      "the source's part of a summary": ({ indexes }) => indexes.get('totals')!.sources.get('erp')!,
      "a summary's totals of every source": ({ indexes }) => (indexes.get('totals')!.merged as { value: string }).value,
    };
    for (const [of, manifestIn] of Object.entries(held)) {
      for (const lost of ['every segment', 'the manifest', 'what its manifest holds']) {
        const what = `${of}, ${lost}`;
        const at = manifestIn(await stateOf(ws, 'shifts'));
        const { entries } = (await DatasetSegments.open(storage, repo, at)).manifest;
        for (const hash of lost === 'every segment' ? entries.map((entry) => entry.hash) : [at]) rmSync(objectPath(repo, hash));
        if (lost === 'what its manifest holds') writeFileSync(objectPath(repo, at), '');
        // In a process that has read none of it before
        storage = new LocalStorage(dirname(repo));
        rows = next('erp', rows).rows;
        const said: string[] = [];
        const { outcome } = await load(ws, 'erp', rows, {}, { onStderr: (text) => said.push(text) });
        assert.equal(outcome.kind, 'committed', `${what}: ${outcome.kind === 'failed' ? outcome.stderr : outcome.kind}`);
        assert.deepEqual(built(said), [of === "the source's rows" ? 'the indexes' : `index '${of.endsWith('an index') ? 'by_press' : 'totals'}'`], what);
        await assertStored(ws, what);
        await assertHolds(ws, 'erp', rows, what);
      }
    }
  });

  it('a source.loadDiff: leaves a part of an index that is gone where it changes nothing in it, and a reindex mends it', async () => {
    const ws = await workspace();
    let rows = rowsOf(6_000, 30);
    assert.equal((await load(ws, 'erp', rows)).outcome.kind, 'committed');
    const { entries } = (await DatasetSegments.open(storage, repo, (await stateOf(ws, 'shifts')).indexes.get('by_press')!.sources.get('erp')!)).manifest;
    assert.ok(entries.length > 1);
    rmSync(objectPath(repo, entries[0]!.hash));
    storage = new LocalStorage(dirname(repo));

    // A row on the last of the presses, whose entry is the index's last
    rows = withRows(rows, [['z-last', shift('P9', 3)]]);
    const { outcome, ran } = await load(ws, 'erp', rows);
    assert.equal(outcome.kind, 'committed', outcome.kind === 'failed' ? outcome.stderr : outcome.kind);
    assert.deepEqual((await waysOf(ws, 'shifts', 'erp', ran)).built, []);
    assert.deepEqual(await goneOf(ws), [entries[0]!.hash]);
    assert.equal((await recordReindex(storage, runner, repo, ws, 'shifts', { actor: 'test:reindex' })).kind, 'committed');
    await assertStored(ws, 'reindexed');
    await assertHolds(ws, 'erp', rows, 'reindexed');
  });

  it('leaves a part or a total that is wrong as wrong as it was where it changes it, and right where it builds it', async () => {
    // Beside a twin whose indexes are right, and is given the same
    const [ws, twin] = [await workspace(), await workspace()];
    const onTwo = async (rows: Rows): Promise<{ ran: Ran[]; is: RecordStateRefs; right: RecordStateRefs }> => {
      const { outcome, ran } = await load(ws, 'erp', rows);
      assert.equal(outcome.kind, 'committed');
      assert.equal((await load(twin, 'erp', rows)).outcome.kind, 'committed');
      return { ran, is: await stateOf(ws, 'shifts'), right: await stateOf(twin, 'shifts') };
    };
    /** Which of the source's parts and of the totals are not as they should be. */
    const wrongIn = ({ is, right }: { is: RecordStateRefs; right: RecordStateRefs }): string[] => [...right.indexes].flatMap(([name, index]) => [
      ...(is.indexes.get(name)!.sources.get('erp') === index.sources.get('erp') ? [] : [name]),
      ...(index.merged.type === 'some' && (is.indexes.get(name)!.merged as { value: string }).value !== index.merged.value ? [`${name}, everyone's`] : []),
    ]);

    let rows = FIRST.erp;
    for (const [wrong, stays] of [
      [{ parts: ['erp'] }, ['by_press', 'totals']],
      [{ merged: true }, ["totals, everyone's"]],
    ] as const) {
      const what = JSON.stringify(wrong);
      /** Leaves what `wrong` says as it was before a row of a press of its own came. */
      const unmended = async (press: string): Promise<string> => {
        const was = await stateOf(ws, 'shifts');
        const id = `x-${press}`;
        rows = withRows(rows, [[id, shift(press, 6)]]);
        assert.deepEqual(wrongIn(await onTwo(rows)), [], `${what}: right before`);
        await forge(ws, (state) => mended(state, was, wrong));
        return id;
      };

      // Another row changes: what is right is changed right, and what is wrong keeps what is wrong with it
      await unmended('X1');
      rows = withRows(rows, [[idOf(5), shift('P7', 11)]]);
      const apart = await onTwo(rows);
      assert.deepEqual(wrongIn(apart), stays, `${what}: another row changed`);
      assert.deepEqual((await waysOf(ws, 'shifts', 'erp', apart.ran)).built, [], `${what}: nothing refuses it`);

      // Every row changes: the parts are built, and the totals summed from them
      const hours = 12 + ++made;
      rows = new Map([...rows].map(([id, { press }]) => [id, shift(press, hours)]));
      const every = await onTwo(rows);
      assert.deepEqual(wrongIn(every), [], `${what}: every row changed`);
      assert.deepEqual((await waysOf(ws, 'shifts', 'erp', every.ran)).built, ['by_press', 'totals']);

      // The row it is wrong about changes: what is wrong refuses it, and is made again
      const id = await unmended('X2');
      rows = withRows(rows, [[id, shift('P3', 6)]]);
      const refused = await onTwo(rows);
      assert.deepEqual(wrongIn(refused), [], `${what}: the row it is wrong about changed`);
      await assertHolds(ws, 'erp', rows, what);
    }
  });

  it('builds over every row where the rows, or an index, lie in segments another release cut', async () => {
    const ws = await workspace();
    /** The same manifest, as a release with another rule would have written it. */
    const older = async (manifest: string): Promise<string> =>
      storage.objects.write(repo, encodeCollectionManifest({ ...(await DatasetSegments.open(storage, repo, manifest)).manifest, rule: 'an older rule' }));

    let rows = next('erp').rows;
    await forge(ws, async (state) => ({ ...state, sources: new Map(state.sources).set('erp', await older(state.sources.get('erp')!)) }));
    const byRows = await load(ws, 'erp', rows);
    assert.equal(byRows.outcome.kind, 'committed');
    assert.deepEqual(await waysOf(ws, 'shifts', 'erp', byRows.ran), { built: ['by_press', 'totals'], changed: [], compared: false });
    await assertHolds(ws, 'erp', rows, 'the rows');

    /** The rows with two of one press trading their hours, which moves no entry of
     *  `by_press`, and no total: the presses are as they were, and the hours of each. */
    const traded = (of: Rows): Rows => {
      const [one, other] = [of.get(idOf(30))!, of.get(idOf(60))!];
      assert.equal(one.press, other.press);
      return withRows(of, [[idOf(30), { ...one, end: other.end }], [idOf(60), { ...other, end: one.end }]]);
    };
    for (const [name, part] of [['by_press', 'erp'], ['totals', 'erp'], ['totals', 'merged']] as const) {
      for (const change of [(of: Rows) => next('erp', of).rows, traded]) {
        const what = `${name}, ${part}${change === traded ? ', where nothing of it moved' : ''}`;
        rows = change(rows);
        await forge(ws, async (state) => {
          const { index, sources, merged } = state.indexes.get(name)!;
          return {
            ...state, indexes: new Map(state.indexes).set(name, {
              index,
              sources: part === 'erp' ? new Map(sources).set('erp', await older(sources.get('erp')!)) : sources,
              merged: part === 'merged' && merged.type === 'some' ? some(await older(merged.value)) : merged,
            }),
          };
        });
        const byIndex = await load(ws, 'erp', rows);
        assert.equal(byIndex.outcome.kind, 'committed', what);
        assert.deepEqual((await waysOf(ws, 'shifts', 'erp', byIndex.ran)).built, [name], what);
        await assertHolds(ws, 'erp', rows, what);
        // A Save writes in segments of its own release's cut, and is refused of another's
        await save(ws, true);
      }
    }
  });
});
