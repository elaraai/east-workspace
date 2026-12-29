/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * What a `source.loadDiff` leaves of its source's indexes, which it changes where
 * its rows changed (#2145, `record-diff.ts`).
 *
 * - **What it leaves** is what a build over every row leaves, for an index of
 *   every kind on every runner, however much of the source changed, and it is
 *   the same on each.
 * - **Which way each index is made** is by the counts of the rows alone: built
 *   over every row from where that runs its program over no more of them.
 *
 * What becomes of a load that is stopped, or whose objects are gone, is held by
 * `record-diff-ends.spec.ts`, and of one that others write beside by
 * `record-diff-beside.spec.ts`.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DictType, East, IntegerType, SetType, SortedMap, StringType, StructType, VariantType } from '@elaraai/east';
import e3 from '@elaraai/e3';
import { RecordLab, textOrder, type Ran } from './record-diff.test-utils.js';
import { recordLoad } from './record-load.js';
import { recordHistory, recordReindex } from './records.js';
import { seededStream, stockRunners, withEnv, type StockRunner } from './test-helpers.js';
import { datasetWrite } from './trees.js';
import { RowType, changeRow, makeRow, type Row } from './verify/every-index-rows.js';

const { runtimes } = stockRunners();

describe('the indexes a source.loadDiff leaves', () => {
  const lab = new RecordLab();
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
        const { storage, runner, repo } = lab;
        const ws = `every-${stock.ws}-${record}`;
        const pkg = recordsOf(stock);
        await lab.deployed(ws, pkg.name, () => pkg);
        const manifests: string[] = [];
        let whole = 0;
        for (const { what, source, rows, way, compared, pieces } of steps) {
          const ran: Ran[] = [];
          const before = await lab.stateOf(ws, record);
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

          const ways = await lab.waysOf(ws, record, source, ran);
          const every = [...before.indexes.keys()].sort(textOrder);
          assert.deepEqual(ways, { built: way === 'built' ? every : [], changed: way === 'changed' ? every : [], compared }, what);
          if (way === 'changed') {
            // Nor is any of what another source gave an index read again
            const others = new Set([...before.indexes.values()].flatMap(({ sources }) => [...sources].flatMap(([of, manifest]) => (of === source ? [] : [manifest]))));
            assert.deepEqual(ran.filter(({ inputs }) => inputs.some((input) => others.has(input))), [], `${what}: another source's part of an index is no input`);
          }
          if (pieces === undefined) whole = Math.max(whole, ran.length);
          else assert.ok(ran.length > whole, `${what}: ${ran.length} executions, where one a collection are ${whole}`);

          await lab.assertRebuilt(ws, record, what);
          const { sources, indexes } = await lab.stateOf(ws, record);
          manifests.push([...sources.values(), ...[...indexes.values()].flatMap((index) => [...index.sources.values(), ...(index.merged.type === 'some' ? [index.merged.value] : [])])].join(' '));
          // On one runner, since every one is held to leave the same
          if (way === 'changed' && stock === rebuiltOn) {
            const { hash } = await lab.refOf(ws, record);
            const rebuilt = await recordReindex(storage, runner, repo, ws, record, { actor: 'test:diff' });
            assert.equal(rebuilt.kind, 'committed', JSON.stringify(rebuilt));
            assert.equal((await lab.refOf(ws, record)).hash, hash, `${what}: a rebuild gives the same bytes`);
          }
        }
        assert.deepEqual(manifests, left[record] ??= manifests, `${stock.ws} leaves what ${runtimes[0]!.ws} does`);
      });
    }
  }
});
