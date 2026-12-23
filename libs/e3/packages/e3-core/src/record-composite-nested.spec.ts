/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A nested series index of values a day, on a composite record: its rows nest
 * nothing keyed by an id, so its key's ids have no case — with the values
 * alone, and beside child rows that nest nothing in time.
 *
 * Each composite stands beside a plain record of the same rows under the same
 * keys. What a dataflow loads into the one source and a patch writes to the
 * other must leave the composite's readers giving what the plain record's
 * give, in a task on every runner; its totals kept as the plain record's are,
 * to the byte; and the whole verified against its rows.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import {
  DateTimeType, DictType, FloatType, PatchType, SortedMap, StringType, StructType, VariantType,
  compareFor, diffFor, encodeBeast2For, equalFor, printFor, variant, type ValueTypeOf,
} from '@elaraai/east';
import e3, { type IndexBuilder } from '@elaraai/e3';
import { RecordNestedTotalsType } from '@elaraai/e3-types';
import { LocalOrchestrator } from './dataflow/orchestrator/LocalOrchestrator.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import { packageImport } from './package-files.js';
import { verifyRecord } from './record-verify.js';
import { PLAIN_SOURCE, readRecordState } from './record-state.js';
import { recordMutate, recordReindex } from './records.js';
import { LocalStorage } from './storage/local/index.js';
import { at, createTempDir, createTestRepo, onRuntime, removeTempDir, removeTestRepo, stockRuntimesOnPath } from './test-helpers.js';
import { workspaceGetDataset, workspaceSetDataset } from './trees.js';
import { workspaceDeploy } from './workspace-files.js';
import { workspaceCreate } from './workspaces.js';

const Levels = DictType(DateTimeType, FloatType);
/** A gauge: its level a day, and the parts it is made of, which nest nothing in time. */
const Gauge = StructType({ site: StringType, level: Levels, parts: DictType(StringType, StructType({ label: StringType })) });
const Feed = DictType(StringType, Gauge);
const Key = VariantType({ metered: StringType, own: StringType });
const Gauges = DictType(Key, Gauge);
/** What a task reads of every gauge: its levels in a window, and their totals a week. */
const Read = DictType(Key, StructType({ levels: Levels, weeks: DictType(DateTimeType, RecordNestedTotalsType) }));

const WS = 'main';
const RUNTIMES = stockRuntimesOnPath();
const FROM = at('2026-01-08T00:00:00.000');
const TO = at('2026-02-10T00:00:00.000');

/** What each nested series index files: a gauge's levels alone, and its levels beside its parts. */
const FILED = {
  alone: (index: IndexBuilder<typeof Gauges>) => ({ level: index.nestedSeries.values() }),
  beside: (index: IndexBuilder<typeof Gauges>) => ({ level: index.nestedSeries.values(), parts: index.nestedSeries.rows({}) }),
} as const;
type Filed = keyof typeof FILED;

/** A gauge of `days` levels from 5 January, each its own; `n` tells one gauge's from another's. */
function gauge(n: number, days: number): ValueTypeOf<typeof Gauge> {
  const first = at('2026-01-05T06:00:00.000').getTime();
  return {
    site: `S${n % 2}`,
    level: new SortedMap(Array.from({ length: days }, (_, day) => [new Date(first + day * 86_400_000), ((n * 13 + day * 7) % 40) / 4]), compareFor(DateTimeType)),
    parts: new SortedMap([['dial', { label: `Dial ${n}` }]], compareFor(StringType)),
  };
}

/** Gauges by name, in their order. */
const feed = (gauges: ReadonlyArray<readonly [string, ValueTypeOf<typeof Gauge>]>): ValueTypeOf<typeof Feed> =>
  new SortedMap(gauges.map(([name, row]) => [name, row]), compareFor(StringType));

/** The rows of both sources, as the record holds them. */
const rowsOf = (metered: ValueTypeOf<typeof Feed>, own: ValueTypeOf<typeof Feed>): ValueTypeOf<typeof Gauges> =>
  new SortedMap<ValueTypeOf<typeof Key>, ValueTypeOf<typeof Gauge>>([
    ...[...metered].map(([name, row]): [ValueTypeOf<typeof Key>, ValueTypeOf<typeof Gauge>] => [variant('metered', name), row]),
    ...[...own].map(([name, row]): [ValueTypeOf<typeof Key>, ValueTypeOf<typeof Gauge>] => [variant('own', name), row]),
  ], compareFor(Key));

describe('a nested series index of values on a composite record', { timeout: 480_000, concurrency: false }, () => {
  let repo: string;
  let tempDir: string;
  let storage: LocalStorage;
  let runner: LocalTaskRunner;

  const FIRST = { metered: feed([['m1', gauge(1, 40)], ['m2', gauge(2, 12)], ['m3', gauge(3, 0)]]), own: feed([['o1', gauge(4, 30)], ['o2', gauge(5, 5)]]) };
  // The feed drops a gauge, changes one's levels and brings another; an own gauge goes, one changes and one is new.
  const NEXT = { metered: feed([['m1', gauge(6, 25)], ['m3', gauge(3, 0)], ['m4', gauge(7, 9)]]), own: feed([['o2', gauge(8, 35)], ['o3', gauge(9, 1)]]) };

  before(async () => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage(dirname(repo));
    runner = new LocalTaskRunner(repo);

    const meters = e3.input('meters', Feed);
    const parts = (Object.keys(FILED) as Filed[]).flatMap((filed) => {
      const indexes = (index: IndexBuilder<typeof Gauges>) => ({
        in_time: index.nestedSeries({ collections: FILED[filed](index), tile: 'day', summary: ['week'], totals: ['month'] }),
        by_site: index.on(['site']),
      });
      const composite = e3.recordComposite(`composite_${filed}`, Gauge, {
        sources: (source) => ({
          metered: source.loadDiff(StringType, meters, ($, rows, emit) => { $.for(rows, ($, row, name) => { $(emit(name, row)); }); }),
          own: source.mutations(StringType),
        }),
        indexes: (index) => indexes(index),
        mutations: (mutation) => ({ patch: mutation.patch() }),
      });
      const plain = e3.record(`plain_${filed}`, Gauges, { initial: new Map(), indexes, mutations: (mutation) => ({ patch: mutation.patch() }) });
      return [composite, plain].flatMap((rec) => [rec, ...RUNTIMES.map((runtime) => e3.task(
        onRuntime(`read_${rec.name}`, runtime),
        { inputs: [rec, e3.index(rec.indexes.in_time)], output: Read, runner: { runtime, platforms: [] } },
        ($, rows, entries) => {
          const from = $.const(FROM);
          const to = $.const(TO);
          const read = $.let(new Map(), Read);
          $.for(rows, ($, _row, key) => {
            const levels = $.let(entries.items({ collection: ['level'], row: key, from, to }).collect($));
            const weeks = $.let(entries.totals({ collection: ['level'], row: key, from, to }).collect($));
            $(read.insert(key, { levels, weeks }));
          });
          return read;
        },
      ))]);
    });

    const zip = join(tempDir, 'gauges.zip');
    await e3.export(e3.package('gauges', '1.0.0', ...parts), zip);
    await packageImport(storage, repo, zip);
    await workspaceCreate(storage, repo, WS);
    await workspaceDeploy(storage, repo, WS, 'gauges', '1.0.0', { runner });
  });

  after(() => {
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });

  /** Writes a record's rows, from `before` to `next`, through its patch door. */
  async function patch(name: string, before: ValueTypeOf<typeof Gauges>, next: ValueTypeOf<typeof Gauges>): Promise<void> {
    const outcome = await recordMutate(storage, runner, repo, WS, name, 'patch', [encodeBeast2For(PatchType(Gauges))(diffFor(Gauges)(before, next))], { actor: 'cli:test' });
    assert.equal(outcome.kind, 'committed', `${name}: ${JSON.stringify(outcome)}`);
  }

  /** The state a record's ref holds. */
  async function stateOf(name: string) {
    const ref = await storage.datasets.read(repo, WS, `records/${name}`);
    if (ref?.type !== 'value') assert.fail(`${name} holds a state`);
    return { hash: ref.value.hash, state: await readRecordState(storage, repo, ref.value.hash) };
  }

  /** What a loop over the rows says each read holds: the levels in the window, and how many each week it touches has. */
  function expected(rows: ValueTypeOf<typeof Gauges>) {
    const weekOf = (day: Date): number => day.getTime() - ((day.getUTCDay() + 6) % 7) * 86_400_000 - day.getTime() % 86_400_000;
    return [...rows].map(([key, row]) => {
      const weeks = new Map<number, number>();
      for (const day of row.level.keys()) weeks.set(weekOf(day), (weeks.get(weekOf(day)) ?? 0) + 1);
      return {
        key,
        levels: [...row.level].filter(([day]) => day >= FROM && day < TO),
        weeks: [...weeks].filter(([week]) => week + 7 * 86_400_000 > FROM.getTime() && week < TO.getTime()),
      };
    });
  }

  /** Runs the dataflow, and holds every composite to its rows and to the plain record beside it. */
  async function holds(rows: ValueTypeOf<typeof Gauges>, when: string): Promise<void> {
    const orchestrator = new LocalOrchestrator(storage.runStates(repo));
    const run = await orchestrator.wait(await orchestrator.start(storage, repo, WS, { runner }));
    assert.equal(run.success, true, `${when}: the dataflow loads the feed and runs each read: ${run.failed} failed`);
    const same = equalFor(Read);
    const print = printFor(Read);
    for (const filed of Object.keys(FILED) as Filed[]) {
      for (const runtime of RUNTIMES) {
        const [composite, plain] = await Promise.all(['composite', 'plain'].map(async (kind) => await workspaceGetDataset(storage, repo, WS, [
          variant('field', 'tasks'), variant('field', onRuntime(`read_${kind}_${filed}`, runtime)), variant('field', 'output'),
        ]) as ValueTypeOf<typeof Read>));
        assert.ok(same(composite!, plain!), `${when}, values ${filed}, ${runtime}: ${print(composite!)}, not ${print(plain!)}`);
        const read = [...composite!].map(([key, { levels, weeks }]) => ({ key, levels: [...levels], weeks: [...weeks].map(([week, totals]) => [week.getTime(), Number(totals.count)]) }));
        assert.deepEqual(read, expected(rows), `${when}, values ${filed}, ${runtime}: what the rows themselves hold`);
      }

      const { state } = await stateOf(`composite_${filed}`);
      const { state: beside } = await stateOf(`plain_${filed}`);
      if (state.kind !== 'composite' || beside.kind === 'composite') assert.fail('a composite beside a plain record');
      const held = await workspaceGetDataset(storage, repo, WS, [variant('field', 'records'), variant('field', `composite_${filed}`)]);
      assert.ok(equalFor(Gauges)(held as ValueTypeOf<typeof Gauges>, rows), `${when}, values ${filed}: both sources' rows`);
      const spans = state.indexes.get('in_time_span')!.merged;
      if (spans.type !== 'some') assert.fail('the record\'s totals are merged across its sources');
      assert.equal(spans.value, beside.indexes.get('in_time_span')!.sources.get(PLAIN_SOURCE)!, `${when}, values ${filed}: the record's totals a month, to the byte`);
      const verified = await verifyRecord(storage, repo, WS, `composite_${filed}`, { tier: 'equivalence' });
      assert.equal(verified.ok, true, `${when}, values ${filed}: ${JSON.stringify(verified.issues)}`);
    }
  }

  it('is loaded, written, read in a task, rebuilt and verified as a plain record\'s is', async () => {
    let held = { metered: feed([]), own: feed([]) };
    for (const [when, next] of [['first loaded', FIRST], ['loaded again', NEXT]] as const) {
      await workspaceSetDataset(storage, repo, WS, [variant('field', 'inputs'), variant('field', 'meters')], next.metered, Feed);
      for (const filed of Object.keys(FILED) as Filed[]) {
        await patch(`composite_${filed}`, rowsOf(feed([]), held.own), rowsOf(feed([]), next.own));
        await patch(`plain_${filed}`, rowsOf(held.metered, held.own), rowsOf(next.metered, next.own));
      }
      held = next;
      await holds(rowsOf(next.metered, next.own), when);
    }
    for (const filed of Object.keys(FILED) as Filed[]) {
      const maintained = await stateOf(`composite_${filed}`);
      const rebuilt = await recordReindex(storage, runner, repo, WS, `composite_${filed}`, { actor: 'cli:test' });
      assert.equal(rebuilt.kind, 'committed', JSON.stringify(rebuilt));
      assert.equal((await stateOf(`composite_${filed}`)).hash, maintained.hash, `values ${filed}: a rebuild gives what the writes kept, to the byte`);
    }
  });
});
