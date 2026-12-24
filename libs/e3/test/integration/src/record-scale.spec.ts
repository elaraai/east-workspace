/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A record's Saves at scale (#1990, E): what a Save costs follows what it
 * changes and not the record it changes, and at every size it leaves what a
 * rebuild would.
 *
 * One record is seeded at each of several sizes, with an index of every kind
 * but a nested series, which no record has beside an index of entries. Each is
 * then saved to: one row, 300 together, 300 spread, then ever more spread over
 * the whole record, new rows between its rows, every row, and every row
 * deleted. Each Save is made by a launch on east-c, by one on east-node, by one
 * that applies the delta the first left, its program not run again, and by none,
 * where this process has what that delta came to: over the same state, which a
 * rollback goes back to between them.
 *
 * - **One state:** each way leaves the same state, by its hash. Its rows are
 *   the Writer's for the rows it should hold, and its indexes are a rebuild's.
 * - **One Save's work:** a row's keys in every index lie among those of the
 *   rows near it, so its Save reads as many segments of each collection, and
 *   writes as many, in the smallest record as in the largest. A segment itself
 *   may differ: an index of few entries is one segment, which holds more of
 *   them in a larger record. The manifests, which grow with a record, are
 *   measured beside them.
 * - **Bounded memory:** no runner on east-c holds more than
 *   {@link RUNNER_PEAK_MB} MiB of a Save or a load at the sizes run here, and the
 *   largest Saves are made by `e3 mutate` under a heap of {@link E3_HEAP_MB} MiB.
 * - **Times** are printed by size, by Save and by way. None is asserted.
 *
 * And one composite record at each size is loaded: from a source of each kind,
 * every row, then some of them changed, then every one. Its rows and indexes
 * are held to the Writer's and a rebuild's as a Save's are, and its runners to
 * the same memory.
 *
 * On a pull request the records are small, and so are the Saves. The nightly
 * job (`nightly-runners.yml`) sets larger ones, as its environment can:
 *
 *     E3_RECORD_SCALE_ROWS=10000,1000000 E3_RECORD_SCALE_SAVE=10000 \
 *       node --test dist/record-scale.spec.js
 *
 * `E3_RECORD_SCALE_SAVE` is the most rows one Save changes, so the Saves of
 * every row are made of a record of no more rows than that.
 * `E3_RECORD_SCALE_NOTE` sets the characters of noise in each row's note, which
 * is what makes a row wide. The repositories are made under the temp directory:
 * at a million rows of a hundred bytes they hold about a gigabyte, so point
 * `TMPDIR` at a disk.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DateTimeType, DictType, East, FloatType, IntegerType, NullType, SetType, StringType, StructType, VariantType,
  encodeBeast2For, printFor, variant, type ValueTypeOf,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import {
  LocalStorage, LocalTaskRunner, PLAIN_SOURCE, packageImport, readManifest, readRecordState, recordHistory, recordLoad, recordMutate, recordReindex, recordSystemCommit, repoGc, repoInit,
  storeCollection, workspaceCreate, workspaceDeploy,
  type MutationOutcome, type RecordLoadOutcome, type StorageBackend, type TaskRunner,
} from '@elaraai/e3-core';
import { createTestDir, removeTestDir, runE3Command } from './helpers.js';
import { noEastC } from './record-jobs.js';

/** The sizes the record is seeded at, in rows, smallest first. */
const SIZES = (process.env.E3_RECORD_SCALE_ROWS ?? '10000,40000').split(',').map(Number);
for (const size of SIZES) assert.ok(Number.isInteger(size) && size >= 10_000, `E3_RECORD_SCALE_ROWS holds whole numbers of 10000 or more, not ${process.env.E3_RECORD_SCALE_ROWS}`);
/** The most rows a Save changes: a larger one is not made. */
const LARGEST_SAVE = Number(process.env.E3_RECORD_SCALE_SAVE ?? 1_000);
assert.ok(Number.isInteger(LARGEST_SAVE) && LARGEST_SAVE >= 300, `E3_RECORD_SCALE_SAVE is a whole number of 300 or more, not ${process.env.E3_RECORD_SCALE_SAVE}`);
/** The characters of noise in a row's note. */
const NOTE = Number(process.env.E3_RECORD_SCALE_NOTE ?? 16);
assert.ok(Number.isInteger(NOTE) && NOTE >= 0, `E3_RECORD_SCALE_NOTE is a whole number, not ${process.env.E3_RECORD_SCALE_NOTE}`);
/** e3's own heap for the Saves `e3 mutate` makes, in MiB. */
const E3_HEAP_MB = 256;
/** The most a runner on east-c may hold of a Save or a load, in MiB. It holds no
 *  row it is done with: what a program writes sorts in runs, and every collection
 *  is read and written a segment at a time. Two things grow with a Save until
 *  each is full: a merge holds a decoded segment of each run it reads, 32 at
 *  most, and each summary and each totals folds in a table of 65,536 keys at
 *  most. Every row replaced took 94 MiB in a record of 10,000 rows, 138 in one of
 *  200,000, 143 in one of 400,000 and 189 in one of 1,000,000, whose tables are
 *  not full. With them full, in a record of eight times the presses, it took 216
 *  MiB at 300,000 rows and 230 at 600,000: more than this, which holds the sizes
 *  the nightly job sets. */
const RUNNER_PEAK_MB = 192;

// =============================================================================
// The records
// =============================================================================

const RowType = StructType({
  press: StringType, tags: SetType(StringType), start: DateTimeType, end: DateTimeType,
  x: FloatType, y: FloatType, w: FloatType, h: FloatType,
  metrics: DictType(StringType, IntegerType), rev: IntegerType, note: StringType,
});
type Row = ValueTypeOf<typeof RowType>;
const RowsType = DictType(IntegerType, RowType);

/**
 * The row under a key at a revision. What its indexes file it by is told by
 * the block of 1,024 keys it is in and then by the row, so its keys in each lie
 * among those of the rows near it. A revision files it elsewhere in its block.
 */
const rowAt = East.function([IntegerType, IntegerType, StringType], RowType, ($, key, rev, note) => {
  const block = $.const(key.divide(1_024n).add(1_000_000_000n));
  const at = $.const(key.remainder(1_024n));
  const start = $.const(East.value(new Date(Date.UTC(2026, 0, 1))).addHours(at).addDays(rev));
  return {
    press: East.str`P${block}-${at.add(rev.multiply(3n)).remainder(8n)}`,
    tags: East.Set.generate(2n, StringType, ($, i) => East.str`T${block}-${at.add(rev).add(i.multiply(7n)).remainder(16n)}`),
    start,
    end: start.addHours(at.remainder(40n).add(1n)),
    x: at.toFloat().add(rev.toFloat()), y: at.remainder(37n).toFloat(), w: 2.0, h: 2.0,
    metrics: East.Dict.generate(2n, StringType, IntegerType, ($, i) => East.str`m${at.add(rev).add(i).remainder(5n)}`, ($, i) => rev.add(i)),
    rev, note,
  };
});

const SlotType = StructType({ press: StringType, rev: IntegerType });

/** The note of a row added after the record was seeded. */
const ADDED_NOTE = 'added';

const jobs = e3.record('jobs', RowsType, {
  indexes: (index) => ({
    by_press: index.on(['press']),
    by_slot: index.key(East.function([IntegerType, RowType], SlotType, (_$, _key, row) => ({ press: row.press, rev: row.rev }))),
    by_tags: index.keys(East.function([IntegerType, RowType], SetType(StringType), (_$, _key, row) => row.tags)),
    by_window: index.interval({ on: ['press'], from: 'start', to: 'end' }),
    by_area: index.area({ on: ['press'], x: 'x', y: 'y', width: 'w', height: 'h', cell: 4 }),
    by_series: index.flatSeries({ key: 'press', from: 'start', to: 'end', tile: 'week' }),
    by_summary: index.summary({ key: 'press', from: 'start', to: 'end', tile: 'month' }),
    by_totals: index.totals({ on: ['press'], from: 'start', to: 'end', tile: 'month' }),
    by_metric: index.entries('metrics'),
  }),
  // Each takes the first key it changes, the keys from one to the next and how
  // many it changes, and a number that changes nothing: a Save made again over
  // the state it was made over is one the execution cache answers for, and
  // another number makes it another Save
  mutations: (mutation) => ({
    stamp: mutation.edit(East.function([RowsType, IntegerType, IntegerType, IntegerType, IntegerType, e3.mutation.editType(RowsType)], NullType,
      ($, state, first, stride, count, _again, edit) => {
        const made = $.let(0n);
        $.while(East.less(made, count), ($) => {
          const key = $.const(first.add(made.multiply(stride)));
          const row = $.const(state.get(key));
          $(edit.set(key, rowAt(key, row.rev.add(1n), row.note)));
          $.assign(made, made.add(1n));
        });
      })),
    add: mutation.edit(East.function([RowsType, IntegerType, IntegerType, IntegerType, IntegerType, e3.mutation.editType(RowsType)], NullType,
      ($, _state, first, stride, count, _again, edit) => {
        const made = $.let(0n);
        $.while(East.less(made, count), ($) => {
          const key = $.const(first.add(made.multiply(stride)));
          $(edit.set(key, rowAt(key, 0n, ADDED_NOTE)));
          $.assign(made, made.add(1n));
        });
      })),
    drop: mutation.edit(East.function([RowsType, IntegerType, IntegerType, IntegerType, IntegerType, e3.mutation.editType(RowsType)], NullType,
      ($, _state, first, stride, count, _again, edit) => {
        const made = $.let(0n);
        $.while(East.less(made, count), ($) => {
          $(edit.delete(first.add(made.multiply(stride))));
          $.assign(made, made.add(1n));
        });
      })),
  }),
});

/** The sources of the record that is loaded: each kind, whole and in pieces. */
const FEEDS = ['diff', 'diff_cut', 'set', 'set_cut'] as const;
type Feed = (typeof FEEDS)[number];
const FedKeyType = VariantType({ diff: IntegerType, diff_cut: IntegerType, set: IntegerType, set_cut: IntegerType });
const FedRowsType = DictType(FedKeyType, RowType);

const feeds = e3.recordComposite('feeds', RowType, {
  sources: (source) => ({
    diff: source.loadDiff(IntegerType, RowsType, ($, rows, emit) => { $.for(rows, ($, row, key) => { $(emit(key, row)); }); }),
    diff_cut: source.loadDiff(IntegerType, RowsType, ($, rows, emit) => { $.for(rows, ($, row, key) => { $(emit(key, row)); }); }, { partition: {} }),
    set: source.load(IntegerType, RowsType, ($, rows, _held, emit) => { $.for(rows, ($, row, key) => { $(emit.set(key, row)); }); }),
    set_cut: source.load(IntegerType, RowsType, ($, rows, _held, emit) => { $.for(rows, ($, row, key) => { $(emit.set(key, row)); }); }, { partition: {} }),
  }),
  indexes: (index) => ({
    by_press: index.on(['press']),
    by_window: index.interval({ on: ['press'], from: 'start', to: 'end' }),
    by_series: index.flatSeries({ key: 'press', from: 'start', to: 'end', tile: 'week' }),
    by_summary: index.summary({ key: 'press', from: 'start', to: 'end', tile: 'month' }),
    by_metric: index.entries('metrics'),
  }),
});

/** Noise each seeded row's note is a piece of. */
const NOISE = ((): string => {
  let state = 12_345;
  return Array.from({ length: NOTE + 65_536 }, () => {
    state = (state * 48_271) % 2_147_483_647;
    return String.fromCharCode(48 + (state % 75));
  }).join('');
})();
const noteOf = (key: number): string => NOISE.slice((key * 31) % 65_536, ((key * 31) % 65_536) + NOTE);

const row = East.compile(rowAt, []);

// =============================================================================
// The Saves
// =============================================================================

/** One Save: the mutation, and the first key it changes, the keys from one to
 *  the next, and how many it changes. */
interface Save {
  readonly name: string;
  readonly mutation: 'stamp' | 'add' | 'drop';
  readonly first: number;
  readonly stride: number;
  readonly count: number;
}

/** The row in the middle of the smallest record's sixth block, which every
 *  record holds the neighbours of. */
const ONE_ROW: Save = { name: 'one row', mutation: 'stamp', first: 5 * 1_024 + 512, stride: 2, count: 1 };

/** What a record of `rows` rows is saved: its rows are under the even keys, so
 *  one is added between two of them, and those added are then deleted, which
 *  leaves the rows it was seeded with for the last two Saves. One of more than
 *  {@link LARGEST_SAVE} rows is left out. */
function savesOf(rows: number): Save[] {
  const spread = (name: string, mutation: Save['mutation'], count: number, first = 0): Save =>
    ({ name, mutation, first, stride: 2 * Math.floor(rows / count), count });
  const saves: Save[] = [
    ONE_ROW,
    { name: '300 rows together', mutation: 'stamp', first: 6_000, stride: 2, count: 300 },
    spread('300 rows spread', 'stamp', 300),
    ...[1_000, 10_000, 100_000, 1_000_000].filter((count) => count < rows).map((count) => spread(`${count} rows spread`, 'stamp', count)),
    spread('300 rows added', 'add', 300, 1),
    spread('300 rows deleted', 'drop', 300, 1),
    spread('every row replaced', 'stamp', rows),
    spread('every row deleted', 'drop', rows),
  ];
  return saves.filter(({ count }) => count <= LARGEST_SAVE);
}

/** Whether a Save changes the row under a key. */
function changes({ first, stride, count }: Save, key: number): boolean {
  const nth = (key - first) / stride;
  return Number.isInteger(nth) && nth >= 0 && nth < count;
}

/**
 * The rows a record holds after Saves, in key order.
 *
 * @param rows - How many it was seeded with
 * @param saves - The Saves since, in order
 */
function* rowsAfter(rows: number, saves: readonly Save[]): Generator<[bigint, Row]> {
  for (let key = 0; key < 2 * rows; key++) {
    let rev = key % 2 === 0 ? 0 : -1;
    let note = key % 2 === 0 ? noteOf(key) : '';
    for (const save of saves) {
      if (!changes(save, key)) continue;
      const { mutation } = save;
      if (mutation === 'stamp') rev++;
      else if (mutation === 'drop') rev = -1;
      else { rev = 0; note = ADDED_NOTE; }
    }
    if (rev >= 0) yield [BigInt(key), row(BigInt(key), BigInt(rev), note)];
  }
}

/** What a source of `rows` rows is loaded with, after every row of it: each as
 *  the Save it comes to. A source that is given all it is to hold is also given
 *  less, which takes rows away. */
function loadsOf(feed: Feed, rows: number): Save[] {
  const share = { first: 0, stride: 200, count: Math.floor(rows / 100) };
  return [
    { name: 'one row in 100 changed', mutation: 'stamp', ...share },
    { name: 'every row changed', mutation: 'stamp', first: 0, stride: 2, count: rows },
    ...(feed.startsWith('diff') ? [{ name: 'one row in 100 left out', mutation: 'drop' as const, ...share }] : []),
  ];
}

/** The rows a load delivers: all the source is to hold, or those it sets. */
function* deliveredBy(feed: Feed, rows: number, loads: readonly Save[]): Generator<[bigint, Row]> {
  const last = loads.at(-1);
  const all = feed.startsWith('diff') || last === undefined;
  for (const entry of rowsAfter(rows, loads)) if (all || changes(last, Number(entry[0]))) yield entry;
}

/** Rows under the keys the record holds one source's by. */
function* rowsOf(feed: Feed, rows: Iterable<[bigint, Row]>): Generator<[ValueTypeOf<typeof FedKeyType>, Row]> {
  for (const [key, held] of rows) yield [variant(feed, key), held];
}

// =============================================================================
// The work a Save does
// =============================================================================

/** The objects a Save read of the store, and those it wrote. */
interface Work { readonly read: Set<string>; readonly written: Set<string> }

/**
 * A store that keeps the objects read of it and written to it. It says that
 * placing one is a download, so a runner is given only the segments it asks
 * for, as it is on a store that is not this machine's.
 */
function watched(storage: StorageBackend): { storage: StorageBackend; work: Work } {
  const work: Work = { read: new Set(), written: new Set() };
  const objects = new Proxy(storage.objects, {
    get(target, property) {
      if (property === 'placement') return 'download';
      const member = Reflect.get(target, property) as unknown;
      if (typeof member !== 'function') return member;
      return async (repo: string, ...args: unknown[]): Promise<unknown> => {
        if (property === 'read' || property === 'readRange' || property === 'materialize') work.read.add(args[0] as string);
        const answer = await (Reflect.apply(member, target, [repo, ...args]) as Promise<unknown>);
        if (property === 'write' || property === 'writeStream') work.written.add(answer as string);
        else if (property === 'writeMany') for (const hash of answer as string[]) work.written.add(hash);
        else if (property === 'adoptFile') work.written.add((answer as { hash: string }).hash);
        return answer;
      };
    },
  });
  return { storage: Object.create(storage, { objects: { value: objects } }) as StorageBackend, work };
}

/** The collections of a state: the record's rows, and each index. */
async function collectionsOf(storage: StorageBackend, repo: string, stateHash: string): Promise<Map<string, string>> {
  const state = await readRecordState(storage, repo, stateHash);
  return new Map([['rows', state.primary], ...[...state.indexes].map(([name, { sources }]): [string, string] => [name, sources.get(PLAIN_SOURCE)!])]);
}

/** The segments of a state's collections among some objects: each by its
 *  collection's name and its hash, in order. */
async function segmentsAmong(storage: StorageBackend, repo: string, stateHash: string, objects: ReadonlySet<string>): Promise<string[]> {
  const among: string[] = [];
  for (const [name, hash] of await collectionsOf(storage, repo, stateHash)) {
    const manifest = await readManifest(storage, repo, hash);
    assert.ok(manifest !== null);
    for (const entry of manifest.entries) if (objects.has(entry.hash)) among.push(`${name} ${entry.hash}`);
  }
  return among.sort();
}

// =============================================================================
// The runs
// =============================================================================

const encodeInteger = encodeBeast2For(IntegerType);
const printInteger = printFor(IntegerType);
const seconds = (ms: number): string => `${(ms / 1_000).toFixed(ms < 10_000 ? 2 : 1)} s`;
const MiB = 2 ** 20;

// Asked for by its sizes, it runs or fails: the nightly job never passes for want of an east-c
describe('a record\'s Saves at scale', { skip: process.env.E3_RECORD_SCALE_ROWS === undefined && noEastC, concurrency: false }, () => {
  let dir: string;
  let eastC: string;
  const storage = new LocalStorage();
  /** By record size: the segments one row's Save read and wrote, and the bytes
   *  of the manifests it wrote. */
  const oneRow = new Map<number, { read: string[]; written: string[]; manifestBytes: number }>();

  before(async () => {
    dir = createTestDir();
    mkdirSync(dir, { recursive: true });
    eastC = execFileSync('sh', ['-c', 'command -v east-c'], { encoding: 'utf8' }).trim();
    await e3.export(e3.package('scale', '1.0.0', jobs, feeds), join(dir, 'scale.zip'));
  });
  after(() => {
    if (dir !== undefined) removeTestDir(dir);
  });

  /** A project of its own, so that an east-c put in it is its alone, with the
   *  records deployed in its repository. */
  const deployed = async (name: string): Promise<{ home: string; bin: string; repo: string; onEastC: LocalTaskRunner }> => {
    const home = join(dir, name);
    const bin = join(home, 'node_modules', '.bin');
    mkdirSync(bin, { recursive: true });
    const repo = join(home, 'repo');
    assert.ok(repoInit(repo).success);
    const onEastC = new LocalTaskRunner(repo);
    await packageImport(storage, repo, join(dir, 'scale.zip'));
    await workspaceCreate(storage, repo, 'ws');
    await workspaceDeploy(storage, repo, 'ws', 'scale', '1.0.0', { runner: onEastC });
    return { home, bin, repo, onEastC };
  };
  /** Holds a runner's peak to {@link RUNNER_PEAK_MB}. */
  const bounded = (peakBytes: number | undefined, what: string): void => {
    assert.ok(peakBytes !== undefined, `${what}: its runner says what it held`);
    assert.ok(peakBytes <= RUNNER_PEAK_MB * MiB, `${what}: its runner held ${Math.round(peakBytes / MiB)} MiB, more than ${RUNNER_PEAK_MB}`);
  };

  for (const rows of SIZES) {
    it(`leaves what a rebuild would of a record of ${rows} rows, each way alike, after each Save`, async (t) => {
      const limits = { timeoutMs: 3_600_000, maxLogBytes: 64 * 1_024 };
      let started = Date.now();
      const { home, bin, repo, onEastC } = await deployed(`of-${rows}`);
      const seed = await storeCollection(storage, repo, RowsType, [{ elements: rowsAfter(rows, []) }]);
      const seeded = committed(await recordSystemCommit(storage, onEastC, repo, 'ws', 'jobs', { name: '$init', target: { state: seed, applied: [] }, actor: 'scale' }));
      t.diagnostic(`seeded ${rows} rows and its indexes in ${seconds(Date.now() - started)}: ${(await Promise.all([...await collectionsOf(storage, repo, seeded.stateHash)]
        .map(async ([name, hash]) => `${name} ${(await readManifest(storage, repo, hash))!.entries.length}`))).join(', ')} segments`);

      /** The peak of the runners of the launch last made. */
      let peak: number | undefined;
      /** What each launch asked for by the Save being made came to: its delta
       *  applied, or left, where the cache answered for its program. */
      let launches: string[] = [];
      const launching = (runner: LocalTaskRunner): TaskRunner => Object.create(runner, {
        executeMutation: {
          value: async (...args: Parameters<LocalTaskRunner['executeMutation']>) => {
            const result = await runner.executeMutation(...args);
            launches.push(result.apply.kind);
            peak = result.execution.peakBytes;
            return result;
          },
        },
      }) as TaskRunner;
      // A runner that has found an east-c unable to run a unit goes on with
      // east-node from then on, so each way has a runner of its own
      const byEastC = launching(onEastC);
      const byEastNode = launching(new LocalTaskRunner(repo));
      const ends = join(home, 'east-c-ends');
      /**
       * Makes a Save over an east-c of this project's own, found ahead of any
       * other, which says how each of its runs ended: the real one, or one that
       * runs nothing, whose units east-node runs instead.
       */
      const withEastC = async (real: boolean, make: () => Promise<string>): Promise<string> => {
        const script = join(bin, 'east-c');
        rmSync(ends, { force: true });
        writeFileSync(script, `#!/bin/sh\n${real ? `'${eastC}' "$@"` : 'false'}\nended=$?\necho "$ended" >> '${ends}'\nexit "$ended"\n`, { mode: 0o755 });
        try {
          const stateHash = await make();
          // The one that runs nothing is tried once: its runner remembers it
          const said = existsSync(ends) ? readFileSync(ends, 'utf8').trim().split('\n') : [];
          assert.ok(real ? said.length > 0 && said.every((ended) => ended === '0') : !said.includes('0'),
            `an east-c that ${real ? 'runs' : 'runs nothing'} ended ${said.join(', ')}`);
          return stateHash;
        } finally {
          rmSync(script, { force: true });
        }
      };

      let again = 0;
      const argsOf = ({ first, stride, count }: Save): bigint[] => [first, stride, count, ++again].map(BigInt);
      const mutate = (save: Save, runner: TaskRunner, on: StorageBackend = storage, args: readonly bigint[] = argsOf(save)): Promise<MutationOutcome> =>
        recordMutate(on, runner, repo, 'ws', 'jobs', save.mutation, args.map((arg) => encodeInteger(arg)), { actor: 'scale', limits });

      const made: Save[] = [];
      for (const save of savesOf(rows)) {
        const before = (await recordHistory(storage, repo, 'ws', 'jobs', { limit: 1 }))[0]!;
        const said: string[] = [];
        const states = new Set<string>();
        let stateHash = '';
        /** Makes the Save one way, over the state every way makes it over, by
         *  launches that come to `expected`. */
        const makeBy = async (way: string, expected: readonly string[], make: () => Promise<string>): Promise<void> => {
          if (states.size > 0) {
            committed(await recordSystemCommit(storage, onEastC, repo, 'ws', 'jobs', { name: '$rollback', target: { commit: before.hash }, actor: 'scale' }));
          }
          peak = undefined;
          launches = [];
          started = Date.now();
          stateHash = await make();
          said.push(`${way} ${seconds(Date.now() - started)}${peak === undefined ? '' : ` (${Math.round(peak / MiB)} MiB)`}`);
          assert.deepEqual(launches, expected, `${save.name}, ${way}: its launches`);
          states.add(stateHash);
        };

        const first = argsOf(save);
        await makeBy('east-c', ['applied'], () => withEastC(true, async () => committed(await mutate(save, byEastC, storage, first)).stateHash));
        bounded(peak, save.name);
        await makeBy('east-node', ['applied'], () => withEastC(false, async () => committed(await mutate(save, byEastNode)).stateHash));
        // The first Save made again: the cache answers for its program. A store
        // of its own stands for another process, which applies its delta in a
        // launch, and this one has what that delta came to
        await makeBy('its delta alone', ['left', 'applied'], async () => committed(await mutate(save, byEastC, new LocalStorage(), first)).stateHash);
        await makeBy('no launch', ['left'], async () => committed(await mutate(save, byEastC, storage, first)).stateHash);
        if (save.count >= 10_000) {
          await makeBy(`e3 mutate under ${E3_HEAP_MB} MiB`, [], async () => {
            const ran = await runE3Command(['mutate', repo, `jobs.${save.mutation}`, ...argsOf(save).map((arg) => printInteger(arg)), '-w', 'ws'], home,
              { env: { NODE_OPTIONS: `--max-old-space-size=${E3_HEAP_MB}` } });
            assert.equal(ran.exitCode, 0, `${save.name}: ${ran.stderr}\n${ran.stdout}`);
            return (await recordHistory(storage, repo, 'ws', 'jobs', { limit: 1 }))[0]!.commit.state;
          });
        }
        if (save === ONE_ROW || save.count === 300) {
          const { storage: on, work } = watched(storage);
          await makeBy('counted', ['applied'], async () => committed(await mutate(save, byEastC, on)).stateHash);
          const read = await segmentsAmong(storage, repo, before.commit.state, work.read);
          const written = await segmentsAmong(storage, repo, stateHash, work.written);
          said.push(`${read.length} segments read, ${written.length} written`);
          if (save.count === 1) {
            const manifests = [...(await collectionsOf(storage, repo, stateHash)).values()];
            const sizes = await Promise.all(manifests.map(async (hash) => (await storage.objects.stat(repo, hash)).size));
            oneRow.set(rows, { read, written, manifestBytes: sizes.reduce((sum, size) => sum + size, 0) });
          }
        }
        assert.equal(states.size, 1, `${save.name}: each way leaves one state`);
        made.push(save);

        started = Date.now();
        const held = await collectionsOf(storage, repo, stateHash);
        assert.equal(held.get('rows'), await storeCollection(storage, repo, RowsType, [{ elements: rowsAfter(rows, made) }]), `${save.name}: its rows are those it should hold, as the Writer writes them`);
        assert.equal(committed(await recordReindex(storage, onEastC, repo, 'ws', 'jobs', { actor: 'scale' })).stateHash, stateHash, `${save.name}: its indexes are a rebuild's`);
        t.diagnostic(`${save.name}: ${said.join(', ')}; checked in ${seconds(Date.now() - started)}`);
      }
      await repoGc(storage, repo, { minAge: 0 });
      rmSync(repo, { recursive: true, force: true });
    });

    it(`leaves what a rebuild would of a record loaded ${rows} rows from each kind of source, holding no more for it`, async (t) => {
      const { repo, onEastC } = await deployed(`fed-${rows}`);
      for (const feed of FEEDS) {
        const loads: Save[] = [];
        const load = async (what: string): Promise<void> => {
          const named = `${feed}, ${what}`;
          const delivery = await storeCollection(storage, repo, RowsType, [{ elements: deliveredBy(feed, rows, loads) }]);
          let started = Date.now();
          const { stateHash, peakBytes } = committed(await recordLoad(storage, onEastC, repo, 'ws', 'feeds', feed, delivery, { actor: 'scale' }));
          const took = `${seconds(Date.now() - started)} (${Math.round((peakBytes ?? 0) / MiB)} MiB)`;
          started = Date.now();
          const state = await readRecordState(storage, repo, stateHash);
          assert.equal(state.sources.get(feed), await storeCollection(storage, repo, FedRowsType, [{ elements: rowsOf(feed, rowsAfter(rows, loads)) }]), `${named}: its rows are those it should hold, as the Writer writes them`);
          assert.equal(committed(await recordReindex(storage, onEastC, repo, 'ws', 'feeds', { actor: 'scale' })).stateHash, stateHash, `${named}: its indexes are a rebuild's`);
          t.diagnostic(`${named}: ${took}; checked in ${seconds(Date.now() - started)}`);
          bounded(peakBytes, named);
        };
        await load('every row added');
        for (const save of loadsOf(feed, rows)) {
          loads.push(save);
          await load(save.name);
        }
      }
      rmSync(repo, { recursive: true, force: true });
    });
  }

  it('reads and writes as many segments of each collection for one row, whatever the record\'s size', (t) => {
    /** How many of some segments are each collection's, as `rows 1, by_area 1`. */
    const counted = (segments: readonly string[]): string => {
      const of = new Map<string, number>();
      for (const name of segments.map((segment) => segment.split(' ')[0]!)) of.set(name, (of.get(name) ?? 0) + 1);
      return [...of].map(([name, count]) => `${name} ${count}`).join(', ');
    };
    const [smallest, ...larger] = SIZES.map((rows) => ({ rows, ...oneRow.get(rows)! }));
    assert.ok(smallest!.read.length > 0 && smallest!.written.length > 0);
    for (const one of [smallest!, ...larger]) {
      t.diagnostic(`${one.rows} rows: ${one.read.length} segments read, ${one.written.length} written, manifests of ${Math.round(one.manifestBytes / 1_024)} KiB`);
      assert.equal(counted(one.read), counted(smallest!.read), `the segments read in a record of ${one.rows} rows`);
      assert.equal(counted(one.written), counted(smallest!.written), `and those written`);
    }
  });
});

function committed<T extends MutationOutcome | RecordLoadOutcome>(outcome: T): Extract<T, { kind: 'committed' }> {
  assert.ok(outcome.kind === 'committed', JSON.stringify(outcome));
  return outcome as Extract<T, { kind: 'committed' }>;
}
