/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A partitioned `source.load`, run whole and a piece at a time (#2058), on
 * every runner: the same deliveries give the rows the same body gives with no
 * `partition` on east-node, or the load is refused, naming the key a body
 * reached for outside its piece, and the source is as it was. A delivery that is a small
 * part of its source is loaded by its changes and one that is most of it by
 * writing the source anew: in pieces, either leaves the indexes a build of the
 * rows gives. A `source.loadDiff` given one row's id twice is refused however it
 * is loaded, two pieces that each emit it included.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import {
  ArrayType, DateTimeType, DictType, IntegerType, OptionType, SortedMap, StringType, StructType, compareFor, equalFor, none, printFor, some, variant,
  type EastType, type ValueTypeOf,
} from '@elaraai/east';
import e3, { type RecordDef } from '@elaraai/e3';
import { LocalTaskRunner, taskExecute, taskExecuteUnit } from './execution/LocalTaskRunner.js';
import { packageImport } from './package-files.js';
import { recordLoad, type RecordLoadOutcome } from './record-load.js';
import { recordHistory } from './records.js';
import { verifyRecord } from './record-verify.js';
import { LocalStorage } from './storage/local/index.js';
import { datasetWrite, workspaceGetDataset } from './trees.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo, stockRunners, withEnv, type StockRunner } from './test-helpers.js';
import { workspaceCreate } from './workspaces.js';
import { workspaceDeploy } from './workspace-files.js';

const RowType = StructType({ status: StringType, hours: IntegerType });
/** A delivered job: its hours, and the job it names beside its own, which is nothing to a body that does not read it. */
const ItemType = StructType({ hours: IntegerType, other: StringType });
const DeliveryType = DictType(StringType, ItemType);
/** A job of a site, and what a site delivers of it. */
const SiteKeyType = StructType({ site: StringType, id: StringType });
const SiteDeliveryType = DictType(SiteKeyType, IntegerType);

/** How many jobs a delivery holds: enough for several segments, a piece each at the smallest piece size. */
const JOBS = 1_500;
/** Splits a load into a piece for each segment of its larger input. */
const IN_PIECES = { E3_TEST_PIECE_BYTES: '64' };

const { runtimes } = stockRunners();

/** The record a runtime's loads are made into: each body's source with a `partition`, and the same with none, `<name>_plain`. */
function recordOf({ runner }: StockRunner) {
  return e3.recordComposite('jobs', RowType, {
    sources: (source) => {
      // Adds the delivered hours to the job's: the delivery's own keys, read and written.
      const adds: Parameters<typeof source.load<StringType, typeof DeliveryType>>[2] = ($, delivery, current, emit) => {
        $.for(delivery, ($, item, id) => {
          const held = $.const(current.get(id).match({ some: (_$, row) => row.hours, none: () => 0n }));
          $(emit.set(id, { status: 'open', hours: held.add(item.hours) }));
        });
      };
      // A job delivered with no hours goes, and every other job held is marked by whether it was delivered. Each is written twice: set and then
      // deleted, set and then set again, or deleted and then set.
      const marks: typeof adds = ($, delivery, current, emit) => {
        $.for(delivery, ($, item, id) => {
          $(emit.set(id, { status: 'seen', hours: 0n }));
          $.if(item.hours.equal(0n), ($) => { $(emit.delete(id)); })
            .else(($) => { $(emit.set(id, { status: 'delivered', hours: item.hours })); });
        });
        current.each($, ($, row, id) => {
          $.if(delivery.has(id).not(), ($) => {
            $(emit.delete(id));
            $(emit.set(id, { status: 'kept', hours: row.hours }));
          });
        });
      };
      // Takes the place of the job it names, and its hours: that job's key is not the delivery's.
      const replaces: typeof adds = ($, delivery, current, emit) => {
        $.for(delivery, ($, item, id) => {
          const held = $.const(current.get(item.other).match({ some: (_$, row) => row.hours, none: () => 0n }));
          $(emit.delete(item.other));
          $(emit.set(id, { status: 'open', hours: held.add(item.hours) }));
        });
      };
      // Only asks whether the job it names is held.
      const asks: typeof adds = ($, delivery, current, emit) => {
        $.for(delivery, ($, item, id) => {
          $(emit.set(id, { status: current.has(item.other).ifElse(() => 'known', () => 'new'), hours: item.hours }));
        });
      };
      // A job delivered with no hours drops the one it names.
      const drops: typeof adds = ($, delivery, _current, emit) => {
        $.for(delivery, ($, item, id) => {
          $.if(item.hours.equal(0n), ($) => { $(emit.delete(item.other)); })
            .else(($) => { $(emit.set(id, { status: 'open', hours: item.hours })); });
        });
      };
      // Only writes the job it names.
      const writes: typeof adds = ($, delivery, _current, emit) => {
        $.for(delivery, ($, item) => { $(emit.set(item.other, { status: 'named', hours: item.hours })); });
      };
      // Keeps each site's hours in a row of the site's own, beside its jobs'.
      const totals: Parameters<typeof source.load<typeof SiteKeyType, typeof SiteDeliveryType>>[2] = ($, delivery, current, emit) => {
        const sites = $.let(new Map(), DictType(StringType, IntegerType));
        $.for(delivery, ($, hours, key) => {
          $(emit.set(key, { status: 'open', hours }));
          $(sites.merge(key.site, hours, (_$, held, more) => held.add(more), () => 0n));
        });
        $.for(sites, ($, hours, site) => {
          const key = $.const({ site, id: '~ total' });
          const held = $.const(current.get(key).match({ some: (_$, row) => row.hours, none: () => 0n }));
          $(emit.set(key, { status: 'total', hours: held.add(hours) }));
        });
      };
      // Keeps every site's in one row, of one site.
      const total: typeof totals = ($, delivery, current, emit) => {
        const key = $.const({ site: 'S10', id: '~ total' });
        const held = $.const(current.get(key).match({ some: (_$, row) => row.hours, none: () => 0n }));
        $(emit.set(key, { status: 'total', hours: held.add(delivery.reduce((_$, sum, hours) => sum.add(hours), 0n)) }));
      };
      const both = <N extends string>(name: N, fn: typeof adds) => ({
        [name]: source.load(StringType, DeliveryType, fn, { ...runner, partition: {} }),
        [`${name}_plain`]: source.load(StringType, DeliveryType, fn, runner),
      });
      return {
        ...both('adds', adds), ...both('marks', marks), ...both('replaces', replaces), ...both('asks', asks), ...both('drops', drops), ...both('writes', writes),
        totals: source.load(SiteKeyType, SiteDeliveryType, totals, { ...runner, partition: { by: ['site'] } }),
        totals_plain: source.load(SiteKeyType, SiteDeliveryType, totals, runner),
        total: source.load(SiteKeyType, SiteDeliveryType, total, { ...runner, partition: { by: ['site'] } }),
        total_plain: source.load(SiteKeyType, SiteDeliveryType, total, runner),
      };
    },
  }) as RecordDef;
}

/** A job with a span, so a summary can total it: what an index of it holds. */
const ShiftType = StructType({ status: StringType, hours: IntegerType, start: OptionType(DateTimeType), end: OptionType(DateTimeType) });

/** A list of shifts, which may name one twice. */
const ListType = ArrayType(StructType({ id: StringType, hours: IntegerType }));

/** A record whose sources are loaded in pieces, with an index of its rows and a summary every piece adds to: one by the rows it changes, and one by all it is to hold, `snap`, and the same with no `partition`, `snap_plain`. */
function indexedRecordOf({ runner }: StockRunner) {
  return e3.recordComposite('shifts', ShiftType, {
    sources: (source) => ({
      snap: source.loadDiff(StringType, ListType, ($, list, emit) => {
        $.for(list, ($, shift) => { $(emit(shift.id, { status: 'listed', hours: shift.hours, start: none, end: none })); });
      }, { ...runner, partition: {} }),
      snap_plain: source.loadDiff(StringType, ListType, ($, list, emit) => {
        $.for(list, ($, shift) => { $(emit(shift.id, { status: 'listed', hours: shift.hours, start: none, end: none })); });
      }, runner),
      erp: source.load(StringType, DeliveryType, ($, delivery, current, emit) => {
        $.for(delivery, ($, item, id) => {
          $.if(item.hours.equal(0n), ($) => { $(emit.delete(id)); }).else(($) => {
            const held = $.const(current.get(id).match({ some: (_$, row) => row.hours, none: () => 0n }));
            const start = $.const(new Date('2026-06-01T00:00:00.000Z'), DateTimeType);
            const hours = $.const(held.add(item.hours));
            $(emit.set(id, { status: item.other, hours, start: some(start), end: some(start.addHours(hours)) }));
          });
        });
      }, { ...runner, partition: {} }),
      own: source.mutations(StringType),
    }),
    initial: { own: new Map() },
    indexes: (index) => ({
      by_status: index.on(['status'], runner),
      totals: index.totals({ on: ['status'], from: 'start', to: 'end', tile: 'day' }, runner),
    }),
  });
}

const idOf = (letter: string, i: number): string => `${letter}${i + 10_000}`;
/** Jobs `letter10000` on, each naming the job at `other`'s place for it. */
const jobsOf = (letter: string, hours: (i: number) => number, other: (i: number) => string): ValueTypeOf<typeof DeliveryType> => new SortedMap(
  Array.from({ length: JOBS }, (_, i) => [idOf(letter, i), { hours: BigInt(hours(i)), other: other(i) }]), compareFor(StringType));
const sitesOf = (hours: number): ValueTypeOf<typeof SiteDeliveryType> => new SortedMap(
  Array.from({ length: JOBS }, (_, i) => [{ site: `S${10 + Math.floor(i / 50)}`, id: idOf('j', i) }, BigInt(hours)]), compareFor(SiteKeyType));

/** Each body's deliveries, in the order they are loaded, and, of one that leaves its piece, the way it does. */
const CASES: Record<string, { readonly type: EastType; readonly deliveries: readonly unknown[]; readonly leaves?: RegExp }> = {
  adds: { type: DeliveryType, deliveries: [jobsOf('a', () => 5, () => ''), jobsOf('a', (i) => i % 7, () => '')] },
  marks: { type: DeliveryType, deliveries: [jobsOf('a', () => 5, () => ''), new SortedMap([...jobsOf('a', (i) => i % 7, () => '')].filter((_, i) => i % 3 !== 0), compareFor(StringType))] },
  totals: { type: SiteDeliveryType, deliveries: [sitesOf(1), sitesOf(2)] },
  replaces: {
    type: DeliveryType, leaves: /current\.get of "a\d+"/,
    deliveries: [jobsOf('a', () => 5, (i) => idOf('a', i)), jobsOf('b', () => 1, (i) => idOf('a', i))],
  },
  asks: { type: DeliveryType, leaves: /current\.has of "a\d+"/, deliveries: [jobsOf('a', () => 5, (i) => idOf('a', i)), jobsOf('a', () => 1, (i) => idOf('a', JOBS - 1 - i))] },
  drops: { type: DeliveryType, leaves: /emit\.delete of "a\d+"/, deliveries: [jobsOf('a', () => 5, () => ''), jobsOf('a', (i) => i % 2, (i) => idOf('a', JOBS - 1 - i))] },
  writes: { type: DeliveryType, leaves: /emit\.set of "a\d+"/, deliveries: [jobsOf('a', (i) => i, (i) => idOf('a', JOBS - 1 - i))] },
  total: { type: SiteDeliveryType, leaves: /current\.get of \(site="S10", id="~ total"\)/, deliveries: [sitesOf(1)] },
};

describe('a partitioned source.load, whole and in pieces', () => {
  let repo: string;
  let tempDir: string;
  let storage: LocalStorage;
  let runner: LocalTaskRunner;
  let record: RecordDef;

  before(async () => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage(dirname(repo));
    runner = new LocalTaskRunner(repo);
    for (const runtime of runtimes) {
      record = recordOf(runtime);
      const zip = join(tempDir, `${runtime.ws}.zip`);
      await e3.export(e3.package(`loads_${runtime.ws}`, '1.0.0', record), zip);
      await packageImport(storage, repo, zip);
      for (const ws of [`${runtime.ws}_whole`, `${runtime.ws}_pieces`]) {
        await workspaceCreate(storage, repo, ws);
        await workspaceDeploy(storage, repo, ws, `loads_${runtime.ws}`, '1.0.0', { runner });
      }
      const indexed = join(tempDir, `${runtime.ws}_indexed.zip`);
      await e3.export(e3.package(`indexed_${runtime.ws}`, '1.0.0', indexedRecordOf(runtime)), indexed);
      await packageImport(storage, repo, indexed);
      for (const ws of [`${runtime.ws}_indexed`, `${runtime.ws}_listed`]) {
        await workspaceCreate(storage, repo, ws);
        await workspaceDeploy(storage, repo, ws, `indexed_${runtime.ws}`, '1.0.0', { runner });
      }
    }
  });

  after(() => {
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });

  /** A source's rows, by their keys in it. */
  async function rowsOf(ws: string, source: string): Promise<SortedMap<unknown, unknown>> {
    const keyType = (record.type as DictType<EastType, EastType>).key as unknown as { cases: Record<string, EastType> };
    const rows = await workspaceGetDataset(storage, repo, ws, [variant('field', 'records'), variant('field', 'jobs')]) as Map<{ type: string; value: unknown }, unknown>;
    return new SortedMap([...rows].filter(([key]) => key.type === source).map(([key, row]) => [key.value, row] as const),
      compareFor(keyType.cases[source]!) as (a: unknown, b: unknown) => number);
  }

  /** Loads one delivery, run anew: how it ended, and how many pieces of it were run. */
  async function load(ws: string, source: string, type: EastType, delivery: unknown, into = 'jobs', on = runner): Promise<{ outcome: RecordLoadOutcome; pieces: number }> {
    let pieces = 1;
    const outcome = await recordLoad(storage, on, repo, ws, into, source, await datasetWrite(storage, repo, delivery, type), {
      actor: 'test:pieces', force: true,
      onPartitionProgress: (progress) => { if (progress.phase === 'partition') pieces = Math.max(pieces, progress.total); },
    });
    return { outcome, pieces };
  }

  /** The rows a body with no `partition` leaves after each of its deliveries, on the first runtime: what every runtime is held to. */
  async function plainly(name: string): Promise<SortedMap<unknown, unknown>[]> {
    const { type, deliveries } = CASES[name]!;
    const ws = `${runtimes[0]!.ws}_whole`;
    const rows: SortedMap<unknown, unknown>[] = [];
    for (const [n, delivery] of deliveries.entries()) {
      const { outcome } = await load(ws, `${name}_plain`, type, delivery);
      assert.equal(outcome.kind, 'committed', `delivery ${n}, no partition`);
      rows.push(await rowsOf(ws, `${name}_plain`));
    }
    return rows;
  }

  for (const [name, { type, deliveries, leaves }] of Object.entries(CASES)) {
    let expected: Promise<SortedMap<unknown, unknown>[]> | undefined;
    for (const { ws } of runtimes) {
      it(`${name} on ${ws}: ${leaves === undefined ? 'the same rows whole and in pieces' : 'the same rows whole, and refused in pieces'}`, async () => {
        const print = printFor(DictType(type === DeliveryType ? StringType : SiteKeyType, RowType));
        const same = equalFor(DictType(type === DeliveryType ? StringType : SiteKeyType, RowType));
        const plain = await (expected ??= plainly(name));
        for (const [n, delivery] of deliveries.entries()) {
          const right = plain[n]!;

          const whole = await load(`${ws}_whole`, name, type, delivery);
          assert.equal(whole.outcome.kind, 'committed', `delivery ${n}, whole: ${whole.outcome.kind === 'failed' ? whole.outcome.stderr : ''}`);
          assert.equal(whole.pieces, 1);
          assert.ok(same(await rowsOf(`${ws}_whole`, name) as never, right as never), `delivery ${n}, whole: other rows than with no partition`);

          const before = await rowsOf(`${ws}_pieces`, name);
          const split = await withEnv(IN_PIECES, () => load(`${ws}_pieces`, name, type, delivery));
          assert.ok(split.pieces > 1, `delivery ${n} ran in ${split.pieces} piece`);
          const rows = await rowsOf(`${ws}_pieces`, name);
          if (split.outcome.kind === 'failed') {
            assert.ok(leaves !== undefined, `delivery ${n}, in ${split.pieces} pieces: ${split.outcome.stderr}`);
            assert.match(split.outcome.stderr, leaves);
            assert.match(split.outcome.stderr, /`partition`/);
            assert.ok(same(rows as never, before as never), 'a refused load leaves the source as it was');
          } else {
            assert.equal(split.outcome.kind, 'committed');
            assert.ok(same(rows as never, right as never),
              `delivery ${n}, in ${split.pieces} pieces: ${rows.size} rows, ${right.size} with no partition: ${print(new SortedMap([...rows].slice(0, 3), compareFor(type === DeliveryType ? StringType : SiteKeyType) as never) as never)}`);
            assert.ok(leaves === undefined || n + 1 < deliveries.length, 'the body leaves its piece, and was not refused');
          }
        }
      });
    }
  }

  it('its changes are applied here though its program ran elsewhere, where a body, as a rack\'s does, runs what the runner is given', async () => {
    const ws = `${runtimes[0]!.ws}_listed`;
    let sent = 0;
    const rack = new LocalTaskRunner(repo, undefined, {
      body: ({ taskHash, inputHashes, unit }) => {
        sent++;
        return unit === undefined ? taskExecute(storage, repo, taskHash, inputHashes) : taskExecuteUnit(storage, repo, taskHash, unit);
      },
    });
    const delivery = jobsOf('r', (i) => i % 5, (i) => `s${i % 3}`);
    const { outcome, pieces } = await withEnv(IN_PIECES, () => load(ws, 'erp', DeliveryType, delivery, 'shifts', rack));
    assert.equal(outcome.kind, 'committed', outcome.kind === 'failed' ? outcome.stderr : outcome.kind);
    assert.ok(sent > pieces, `${sent} units ran elsewhere: its ${pieces} pieces, and what made their changes one`);
    const [last] = await recordHistory(storage, repo, ws, 'shifts');
    assert.equal(last?.commit.delta.type, 'some', 'it was made by its changes');
    const report = await verifyRecord(storage, repo, ws, 'shifts', { tier: 'equivalence' });
    assert.deepEqual(report.issues.map((issue) => issue.message), []);
  });

  for (const { ws: runtime } of runtimes) {
    it(`indexes on ${runtime}: what a build of the rows gives, whether written anew or by what changed`, async () => {
      const ws = `${runtime}_indexed`;
      /** Shifts from `first` on, each with a status and its hours: one with none is taken away. */
      const shifts = (first: number, count: number, status: (i: number) => string, hours: (i: number) => number): ValueTypeOf<typeof DeliveryType> => new SortedMap(
        Array.from({ length: count }, (_, i) => [idOf('a', first + i), { hours: BigInt(hours(i)), other: status(i) }]), compareFor(StringType));
      const steps = [
        // Every row of an empty source, and then a part of it: some moved to another status, some taken away, some new
        { way: 'anew', delivery: shifts(0, 6_000, (i) => `s${i % 5}`, (i) => 1 + (i % 30)) },
        { way: 'by what changed', delivery: shifts(4_500, 3_000, (i) => `s${i % 7}`, (i) => i % 5) },
      ];
      for (const { way, delivery } of steps) {
        const { outcome, pieces } = await withEnv(IN_PIECES, () => load(ws, 'erp', DeliveryType, delivery, 'shifts'));
        assert.equal(outcome.kind, 'committed', `${way}: ${outcome.kind === 'failed' ? outcome.stderr : outcome.kind}`);
        assert.ok(pieces > 1, `${way} ran in ${pieces} piece`);
        const [last] = await recordHistory(storage, repo, ws, 'shifts');
        assert.equal(last?.commit.delta.type, way === 'anew' ? 'none' : 'some', `${way}: a load made by its changes names them on its commit`);
        const report = await verifyRecord(storage, repo, ws, 'shifts', { tier: 'equivalence' });
        assert.deepEqual(report.issues.map((issue) => issue.message), [], way);
      }
      const rows = await workspaceGetDataset(storage, repo, ws, [variant('field', 'records'), variant('field', 'shifts')]) as Map<unknown, unknown>;
      // 1,500 of the 3,000 were held, and a fifth of the 3,000 have no hours
      assert.equal(rows.size, 6_000 - 300 + 1_200);
    });

    it(`an id listed twice on ${runtime}: refused, naming it, by what changed, anew and by two pieces that each emit it`, async () => {
      const ws = `${runtime}_listed`;
      /** Shifts, the last of them under its own id or the first's. */
      const list = (count: number, twice: boolean): ValueTypeOf<typeof ListType> =>
        Array.from({ length: count }, (_, i) => ({ id: idOf('a', twice && i === count - 1 ? 0 : i), hours: BigInt(i) }));
      const ways = [
        { way: 'by what changed', source: 'snap_plain', count: 1_500, env: {} },
        { way: 'anew', source: 'snap_plain', count: 6_000, env: {} },
        { way: 'in pieces', source: 'snap', count: 6_000, env: IN_PIECES },
      ];
      for (const { way, source, count, env } of ways) {
        const loadOf = (twice: boolean) => withEnv(env, () => load(ws, source, ListType, list(count, twice), 'shifts'));
        const { outcome, pieces } = await loadOf(false);
        assert.equal(outcome.kind, 'committed', `${way}: ${outcome.kind === 'failed' ? outcome.stderr : outcome.kind}`);
        assert.equal(pieces > 1, way === 'in pieces', `${way} ran in ${pieces}`);
        const [held] = await recordHistory(storage, repo, ws, 'shifts');
        assert.equal(held?.commit.delta.type, way === 'by what changed' ? 'some' : 'none', `${way}: a load made by its changes names them on its commit`);
        const again = await loadOf(true);
        assert.ok(again.outcome.kind === 'failed', `${way}: ${again.outcome.kind}`);
        assert.match(again.outcome.stderr, /duplicate Dict key emitted: .*"a10000"/, way);
        assert.equal((await recordHistory(storage, repo, ws, 'shifts'))[0]?.hash, held?.hash, `${way}: a refused load leaves the record as it was`);
      }
    });
  }
});
