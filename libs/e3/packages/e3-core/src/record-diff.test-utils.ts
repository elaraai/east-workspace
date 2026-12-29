/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * What the suites of a load that changes the indexes its rows changed share
 * (#2145, `record-diff.ts`): a repository of their own, how a load made each
 * index, and a record of shifts whose loads are stopped, refused and written
 * beside.
 *
 * Three specs use them, each with a file's time to itself, as a runner is started
 * for every step of a load: `record-diff.spec.ts` holds what a load leaves to
 * what a build over every row does; `record-diff-beside.spec.ts` has others write
 * while it runs; and `record-diff-ends.spec.ts` has its steps end every way, and
 * takes away what it reads.
 */

import { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import {
  DateTimeType, DictType, OptionType, PatchType, SortedMap, StringType, StructType, VariantType, compareFor, encodeBeast2For, none, some, variant,
  type ValueTypeOf,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import { decodeRecordIndexObject, decodeTaskObject } from '@elaraai/e3-types';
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
import { recordMutate } from './records.js';
import { LocalStorage } from './storage/local/index.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo } from './test-helpers.js';
import { datasetWrite, workspaceGetDataset } from './trees.js';
import { uuidv7 } from './uuid.js';
import { workspaceDeploy } from './workspace-files.js';
import { workspaceCreate } from './workspaces.js';

/** An execution a load asked for, and how it ended. */
export interface Ran {
  readonly taskHash: string;
  readonly inputs: readonly string[];
  readonly result: TaskResult;
}

/** The order of Strings, which the rows of these suites are keyed by. */
export const textOrder = compareFor(StringType);

/** A repository of a suite's own, made before it and removed after, and what it asks of the records there. */
export class RecordLab {
  repo!: string;
  storage!: LocalStorage;
  runner!: LocalTaskRunner;
  private dir!: string;

  constructor() {
    before(() => {
      this.repo = createTestRepo();
      this.dir = createTempDir();
      this.runner = new LocalTaskRunner(this.repo);
      this.reopen();
    });
    after(() => {
      removeTestRepo(this.repo);
      removeTempDir(this.dir);
    });
  }

  /** Opens the repository again, as a process that has read none of it does. */
  reopen(): void {
    this.storage = new LocalStorage(dirname(this.repo));
  }

  /** Exports a package and deploys it to a workspace. */
  async deployed(ws: string, name: string, pkg: () => ReturnType<typeof e3.package>): Promise<void> {
    if (!(await this.storage.refs.packageList(this.repo)).some((held) => held.name === name)) {
      const zip = join(this.dir, `${name}.zip`);
      await e3.export(pkg(), zip);
      await packageImport(this.storage, this.repo, zip);
    }
    await workspaceCreate(this.storage, this.repo, ws);
    await workspaceDeploy(this.storage, this.repo, ws, name, '1.0.0', { runner: this.runner });
  }

  /** The ref a workspace holds of a record. */
  async refOf(ws: string, record: string): Promise<{ hash: string; versions: ReadonlyMap<string, string> }> {
    const ref = await this.storage.datasets.read(this.repo, ws, `records/${record}`);
    assert.ok(ref?.type === 'value', `${ws}: ${record} holds a state`);
    return ref.value;
  }

  /** The state a workspace holds of a record. */
  async stateOf(ws: string, record: string): Promise<RecordStateRefs> {
    return readRecordState(this.storage, this.repo, (await this.refOf(ws, record)).hash);
  }

  /** Asserts a record's indexes hold what its rows give. */
  async assertRebuilt(ws: string, record: string, what: string): Promise<void> {
    const report = await verifyRecord(this.storage, this.repo, ws, record, { tier: 'equivalence', historyLimit: 1 });
    assert.deepEqual(report.issues.map((issue) => issue.message), [], what);
  }

  /** How a load made each of its source's indexes, over every row or by what
   *  changed, and whether it compared its rows first. */
  async waysOf(ws: string, record: string, source: string, ran: readonly Ran[]): Promise<{ readonly built: string[]; readonly changed: string[]; readonly compared: boolean }> {
    const { sources, indexes } = await this.stateOf(ws, record);
    const rows = sources.get(source)!;
    const { typeValue } = await DatasetSegments.open(this.storage, this.repo, rows);
    const built = new Set<string>();
    for (const [name, { index }] of indexes) {
      const build = indexBuildTaskHash(decodeRecordIndexObject(await this.storage.objects.read(this.repo, index)));
      if (ran.some(({ taskHash, inputs }) => taskHash === build && inputs[0] === rows)) built.add(name);
    }
    const names = [...indexes.keys()].sort(textOrder);
    return {
      built: names.filter((name) => built.has(name)), changed: names.filter((name) => !built.has(name)),
      compared: ran.some(({ taskHash }) => taskHash === rowsTaskHash(typeValue)),
    };
  }
}

const ShiftType = StructType({ press: StringType, start: OptionType(DateTimeType), end: OptionType(DateTimeType) });
type Shift = ValueTypeOf<typeof ShiftType>;
const ShiftsType = DictType(StringType, ShiftType);
const KeyType = VariantType({ adds: StringType, erp: StringType, own: StringType, wms: StringType });
const RecordType = DictType(KeyType, ShiftType);
const START = new Date('2026-06-01T00:00:00.000Z');

/** A source's shifts, by their key there. */
export type Rows = ReadonlyMap<string, Shift>;

/** The key of a source's shift, by its place. */
export const idOf = (i: number): string => `s-${String(i).padStart(5, '0')}`;
/** A shift of so many hours on a press. */
export const shift = (press: string, hours: number): Shift => ({ press, start: some(START), end: some(new Date(START.getTime() + hours * 3_600_000)) });
/** So many shifts, on so many presses. */
export const rowsOf = (count: number, presses: number): Rows => new Map(Array.from({ length: count }, (_, i) => [idOf(i), shift(`P${i % presses}`, 1 + (i % 7))]));
/** Shifts with others set over them, or beside them. */
export const withRows = (rows: Rows, more: Iterable<readonly [string, Shift]>): Rows => new Map([...rows, ...more]);

/** The two ways a load changes the indexes held, and the source of each: by
 *  what its program says it changes, or by its rows. */
export const SOURCES = ['adds', 'erp'] as const;
type Loaded = typeof SOURCES[number] | 'wms';
/** What each source of a workspace holds first. */
export const FIRST: Record<Loaded, Rows> = { adds: rowsOf(900, 30), erp: rowsOf(900, 30), wms: rowsOf(50, 30) };

/** How a source is loaded, in words. */
export const kindOf = (source: typeof SOURCES[number]): string => (source === 'adds' ? 'a source.load' : 'a source.loadDiff');
/** The executions a load of {@link ShiftsLab.next} is: its program; for a source.loadDiff, the rows compared both ways and
 *  each index's build of both; and a launch for the entries, the source's own totals and everyone's, and for a
 *  source.load one for its rows. */
export const executionsOf = (source: typeof SOURCES[number]): number => (source === 'adds' ? 5 : 10);

/** How a launch that failed ends. */
export const FAILED = { exitCode: 1, error: 'out of luck' };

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

/** What becomes of a load's executions, by their place in the order it asks for them. */
export interface Launched {
  /** Awaited before one runs. */
  readonly before?: (at: number) => Promise<void>;
  /** How one ends instead of being run, by what its output is; `undefined` to run it. */
  readonly ends?: (at: number, output: string) => Partial<TaskResult> | undefined;
}

/** What a state holds of an index, with a source's part, or the merged totals, as another holds them. */
export const mended = (state: RecordStateRefs, from: RecordStateRefs, { parts = [], merged = false }: { readonly parts?: readonly string[]; readonly merged?: boolean }): RecordStateRefs => ({
  ...state,
  indexes: new Map([...state.indexes].map(([name, held]) => [name, {
    ...held,
    sources: new Map([...held.sources].map(([source, manifest]) => [source, parts.includes(source) ? from.indexes.get(name)!.sources.get(source)! : manifest])),
    merged: merged ? from.indexes.get(name)!.merged : held.merged,
  }])),
});

/** A repository of workspaces that each hold a record of shifts, with an index of its entries and a summary. */
export class ShiftsLab extends RecordLab {
  private workspaces = 0;
  private made = 0;
  private saves = 0;

  /** A number no case has been given before. */
  another(): number {
    return ++this.made;
  }

  /** A workspace of its own, whose sources hold {@link FIRST}. */
  async workspace(): Promise<string> {
    const ws = `shifts-${++this.workspaces}`;
    await this.deployed(ws, 'shifts', shifts);
    for (const source of ['adds', 'erp', 'wms'] as const) assert.equal((await this.load(ws, source, FIRST[source])).outcome.kind, 'committed');
    return ws;
  }

  /** Loads a source: how that ended, and what it ran. */
  async load(
    ws: string, source: Loaded, rows: Rows, { before: awaited, ends }: Launched = {}, options: Partial<Parameters<typeof recordLoad>[7]> = {},
  ): Promise<{ outcome: RecordLoadOutcome; ran: Ran[] }> {
    const { storage, runner, repo } = this;
    const ran: Ran[] = [];
    let asked = 0;
    const execute: TaskRunner['execute'] = async (...args) => {
      const at = ++asked;
      const [, taskHash, inputs] = args;
      await awaited?.(at);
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
  next(source: typeof SOURCES[number], held: Rows = FIRST[source]): { readonly delivery: Rows; readonly rows: Rows } {
    const n = this.another();
    const changed: [string, Shift][] = [
      [idOf(100 + n), shift(`P${n % 30}`, 9)], [idOf(700 + n), shift(`Q${n}`, 3)], [`t-${idOf(n)}`, shift(`Q${n}`, 5)],
    ];
    const rows = withRows(held, changed);
    return { delivery: source === 'adds' ? new Map(changed) : rows, rows };
  }

  /** Every row of a source on its press for other hours, and so many of them. */
  everyRow(count: number): Rows {
    return new Map([...rowsOf(count, 30)].map(([id, { press }]) => [id, shift(press, 20 + this.another())]));
  }

  /** Asserts a source holds just these rows, and that every index is what they give. */
  async assertHolds(ws: string, source: string, rows: Rows, what: string): Promise<void> {
    const sorted = (of: Iterable<[string, Shift]>): [string, Shift][] => [...of].sort(([a], [b]) => textOrder(a, b));
    const record = await workspaceGetDataset(this.storage, this.repo, ws, [variant('field', 'records'), variant('field', 'shifts')]) as ValueTypeOf<typeof RecordType>;
    const held = [...record].flatMap(([key, row]): [string, Shift][] => (key.type === source ? [[key.value, row]] : []));
    assert.deepEqual(sorted(held), sorted(rows), what);
    await this.assertRebuilt(ws, 'shifts', what);
  }

  /** Names another state in place of the one a workspace's record holds. */
  async forge(ws: string, change: (state: RecordStateRefs) => RecordStateRefs | Promise<RecordStateRefs>): Promise<void> {
    const { versions } = await this.refOf(ws, 'shifts');
    const hash = await writeRecordState(this.storage, this.repo, await change(await this.stateOf(ws, 'shifts')));
    await this.storage.datasets.write(this.repo, ws, 'records/shifts', variant('value', { hash, versions: new Map(versions) }));
  }

  /** An own shift added, on a press of the day the others are on, or with no time, which moves no total. */
  async save(ws: string, moving: boolean, press = 'P1'): Promise<void> {
    const row: Shift = moving ? shift(press, 1) : { press, start: none, end: none };
    const args = [encodeBeast2For(PatchType(RecordType))(variant('patch', new SortedMap([[variant('own', `o-${++this.saves}`), variant('insert', row)]], compareFor(KeyType))))];
    const outcome = await recordMutate(this.storage, this.runner, this.repo, ws, 'shifts', 'patch', args, { actor: 'test:own' });
    assert.equal(outcome.kind, 'committed', JSON.stringify(outcome));
  }

  /** Every object one names, and those it names. */
  reached(hash: string): Promise<Set<string>> {
    const { readObject, readHead } = gcObjectReaders(this.storage, this.repo);
    return markReachable(readObject, new Set([hash]), { readHead });
  }

  /** The objects a workspace's record names that the store does not hold. */
  async goneOf(ws: string): Promise<string[]> {
    const names = [...await this.reached((await this.refOf(ws, 'shifts')).hash)];
    const stored = await this.storage.objects.touch(this.repo, names);
    return names.filter((_, i) => !stored[i]);
  }

  /** Asserts the store holds every object a workspace's record names. */
  async assertStored(ws: string, what: string): Promise<void> {
    assert.deepEqual(await this.goneOf(ws), [], `${what}: the record names nothing that is gone`);
  }
}
