/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A reader for each kind of index over a composite record (#2059) — on every
 * runner, over sources large enough for each index to be stored in several
 * segments: each gives the rows a plain record of the same rows gives, in the
 * same order, and decodes of each source no more segments than the same read
 * of a plain record holding that source's rows alone.
 *
 * One call reads all of them, so the runner's verbose account, a line an
 * input, says what each read cost: segments, a count, never a clock.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import {
  ArrayType, DateTimeType, DictType, East, Expr, FloatType, IntegerType, NullType, OptionType, SetType, StringType, StructType, VariantType,
  decodeBeast2For, encodeBeast2For, equalFor, none, printFor, some, variant,
  type EastType, type ValueTypeOf,
} from '@elaraai/east';
import e3, { type FunctionDef, type IndexBuilder, type IndexDraft, type IndexRead, type RecordDef } from '@elaraai/e3';
import { functionCallUnkept } from './execution/functionCallUnkept.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import { packageImport } from './package-files.js';
import { recordMutate } from './records.js';
import { LocalStorage } from './storage/local/index.js';
import type { StorageBackend } from './storage/interfaces.js';
import { at, createTempDir, createTestRepo, decodedOf, onRuntime, removeTempDir, removeTestRepo, stockRuntimesOnPath } from './test-helpers.js';
import { workspaceCreate } from './workspaces.js';
import { workspaceDeploy } from './workspace-files.js';

const HOUR = 3_600_000n;
const DAY = 24n * HOUR;
const FIRST = at('2026-01-05T00:00:00.000');

/** The sources, in East's order of their names, which their rows take in turn. */
const SOURCES = ['depot', 'office', 'works'] as const;
const KeyType = VariantType({ depot: StringType, office: StringType, works: StringType });
type Key = ValueTypeOf<typeof KeyType>;

/** A job: the site it is on, the crews on it, when it runs, or not yet, where it stands, and its parts' sheets. */
const JobType = StructType({
  site: StringType, crews: SetType(StringType), start: OptionType(DateTimeType), end: OptionType(DateTimeType),
  x: OptionType(FloatType), y: OptionType(FloatType), parts: DictType(StringType, IntegerType),
});
const JobsType = DictType(KeyType, JobType);
const JOBS = 12_000n;

/** A line: its units, each with its jobs and the sheets it counted, a value a day. */
const UnitType = StructType({ jobs: DictType(StringType, StructType({ start: DateTimeType, end: DateTimeType })), sheets: DictType(DateTimeType, FloatType) });
const LineType = StructType({ name: StringType, units: DictType(StringType, UnitType) });
const LinesType = DictType(KeyType, LineType);
const LINES = 48n;

/** The rows of some sources, made where the data is: row i is source i mod 3's. */
const jobsOf = East.function([SetType(StringType)], JobsType, ($, sources) => {
  const rows = $.let(new Map(), JobsType);
  $.for(East.Array.range(0n, JOBS), ($, i) => {
    const key = $.const(East.str`j${i.add(100_000n)}`);
    const tagged = $.const(i.remainder(3n).equal(0n).ifElse(
      () => variant('works', key), () => i.remainder(3n).equal(1n).ifElse(() => variant('depot', key), () => variant('office', key))), KeyType);
    $.if(sources.has(tagged.getTag()), ($) => {
      // Job i starts twenty minutes after the one before it; one in fifty has no start yet and one no end; most run an
      // hour to nine, one in four hundred forty days and one in four thousand four hundred.
      const starts = $.const(East.DateTime.fromEpochMilliseconds(East.value(FIRST, DateTimeType).toEpochMilliseconds().add(i.multiply(HOUR / 3n))));
      const hours = $.const(i.remainder(4000n).equal(11n).ifElse(() => 9600n, () => i.remainder(400n).equal(7n).ifElse(() => 960n, () => i.remainder(9n).add(1n))));
      const parts = $.let(new Map([['cover', 500n]]), DictType(StringType, IntegerType));
      $.if(i.remainder(5n).equal(0n), ($) => { $(parts.insert('insert', i.remainder(11n).add(1n).multiply(100n))); });
      const crews = $.let(new Set(['north']), SetType(StringType));
      $.if(i.remainder(4n).equal(0n), ($) => { $(crews.insert('south')); });
      const placed = $.const(i.remainder(40n).notEqual(9n));
      $(rows.insert(tagged, {
        site: East.str`S${i.remainder(47n).add(100n)}`,
        crews,
        start: i.remainder(50n).equal(49n).ifElse(() => none, () => some(starts)),
        end: i.remainder(50n).equal(48n).ifElse(() => none, () => some(East.DateTime.fromEpochMilliseconds(starts.toEpochMilliseconds().add(hours.multiply(HOUR))))),
        x: placed.ifElse(() => some(i.remainder(200n).toFloat().multiply(0.5)), () => none),
        y: placed.ifElse(() => some(i.divide(200n).toFloat().multiply(0.5)), () => none),
        parts,
      }));
    });
  });
  return rows;
});
const linesOf = East.function([SetType(StringType)], LinesType, ($, sources) => {
  // An instant by its milliseconds from the first.
  const instant = $.const(East.function([IntegerType], DateTimeType, (_$, ms) =>
    East.DateTime.fromEpochMilliseconds(East.value(FIRST, DateTimeType).toEpochMilliseconds().add(ms))));
  const rows = $.let(new Map(), LinesType);
  $.for(East.Array.range(0n, LINES), ($, line) => {
    const key = $.const(East.str`L${line.add(100n)}`);
    const tagged = $.const(line.remainder(3n).equal(0n).ifElse(
      () => variant('works', key), () => line.remainder(3n).equal(1n).ifElse(() => variant('depot', key), () => variant('office', key))), KeyType);
    $.if(sources.has(tagged.getTag()), ($) => {
      const units = $.let(new Map(), DictType(StringType, UnitType));
      $.for(East.Array.range(0n, 4n), ($, unit) => {
        const jobs = $.let(new Map(), UnitType.fields.jobs);
        $.for(East.Array.range(0n, 60n), ($, j) => {
          const from = $.const(j.multiply(2n * DAY).add(line.add(unit).remainder(24n).multiply(HOUR)));
          $(jobs.insert(East.str`j${j.add(100n)}`, { start: instant(from), end: instant(from.add(j.remainder(20n).equal(7n).ifElse(() => 960n, () => j.remainder(9n).add(1n)).multiply(HOUR))) }));
        });
        const sheets = $.let(new Map(), UnitType.fields.sheets);
        $.for(East.Array.range(0n, 120n), ($, day) => { $(sheets.insert(instant(day.multiply(DAY).add(6n * HOUR)), day.add(unit).remainder(16n).toFloat().multiply(250.0))); });
        $(units.insert(East.str`U${unit.add(1n)}`, { jobs, sheets }));
      });
      $(rows.insert(tagged, { name: East.str`Line ${line.add(1n)}`, units }));
    });
  });
  return rows;
});

const span = { from: 'start', to: 'end' } as const;
/** Every kind of index over the jobs, and over the lines what they nest. */
const jobIndexes = (index: IndexBuilder<typeof JobsType>): Record<string, IndexDraft> => ({
  by_site: index.on(['site']),
  by_site_crew: index.on(['site', 'crews']),
  in_time: index.interval(span),
  site_weeks: index.flatSeries({ key: 'site', ...span, tile: 'week' }),
  weeks_of_sites: index.flatSeries({ key: 'site', ...span, tile: 'week', order: 'time' }),
  site_load: index.summary({ key: 'site', ...span, tile: 'week' }),
  load: index.totals({ ...span, tile: 'week' }),
  by_area: index.area({ x: 'x', y: 'y', cell: 0.25 }),
  by_part: index.entries('parts'),
});
const lineIndexes = (index: IndexBuilder<typeof LinesType>): Record<string, IndexDraft> => ({
  nested: index.nestedSeries({
    collections: { units: index.nestedSeries.rows({ jobs: index.nestedSeries.items(span, { rollup: true }), sheets: index.nestedSeries.values({ rollup: 'sum' }) }) },
    tile: 'week', summary: ['week', 'month'],
  }),
});

/** An index's readers, called by name. */
type Readers = Readonly<Record<string, (given?: unknown) => IndexRead>>;
interface Reader {
  readonly record: 'jobs' | 'lines';
  readonly index: string;
  readonly args: readonly EastType[];
  readonly read: (entries: Readers, ...args: Expr[]) => IndexRead;
  readonly calls: readonly (readonly unknown[])[];
  /** Whether the index's entries stand for the rows of every source: one collection, which e3 merges as it commits. */
  readonly merged?: true;
}

const WEEK = [at('2026-06-08T00:00:00.000'), at('2026-06-15T00:00:00.000')];
const MONTHS = [at('2026-02-01T00:00:00.000'), at('2026-04-01T00:00:00.000')];
const [D, S] = [DateTimeType, StringType];
const line = (n: number, source: Key['type']): Key => variant(source, `L${100 + n}`);
const onLines = (window: readonly Date[]): unknown[][] => [line(0, 'works'), line(1, 'depot'), line(44, 'office'), line(0, 'depot')].map((row) => [row, ...window]);
const unit = { path: [variant('units', 'U3')] };

const READERS: Readonly<Record<string, Reader>> = {
  of: { record: 'jobs', index: 'by_site', args: [S], read: (e, site) => e.of!(site), calls: [['S117'], ['S999']] },
  of_part: { record: 'jobs', index: 'by_site_crew', args: [S], read: (e, site) => e.of!({ site }), calls: [['S117']] },
  between: { record: 'jobs', index: 'by_site', args: [S, S], read: (e, from, to) => e.between!({ from, to }), calls: [['S117', 'S120'], ['S000', 'S999']] },
  overlapping: { record: 'jobs', index: 'in_time', args: [D, D], read: (e, from, to) => e.overlapping!({ from, to }), calls: [WEEK, [at('2026-06-10T03:00:00.000'), at('2026-06-10T04:00:00.000')]] },
  unset: { record: 'jobs', index: 'in_time', args: [], read: (e) => e.unset!(), calls: [[]] },
  events: { record: 'jobs', index: 'site_weeks', args: [S, D, D], read: (e, key, from, to) => e.events!({ key, from, to }), calls: [['S117', ...WEEK], ['S111', at('2026-12-28T00:00:00.000'), at('2027-01-04T00:00:00.000')]] },
  events_in_time: { record: 'jobs', index: 'weeks_of_sites', args: [D, D], read: (e, from, to) => e.events!({ from, to }), calls: [WEEK] },
  site_totals: { record: 'jobs', index: 'site_load', args: [S, D, D], read: (e, key, from, to) => e.totals!({ key, from, to }), calls: [['S117', ...MONTHS]], merged: true },
  record_totals: { record: 'jobs', index: 'load', args: [D, D], read: (e, from, to) => e.totals!({ from, to }), calls: [MONTHS], merged: true },
  within: { record: 'jobs', index: 'by_area', args: [FloatType, FloatType, FloatType], read: (e, x, y, side) => e.within!({ x, y, width: side, height: side }), calls: [[20.0, 10.0, 5.0], [30.0, 20.0, 0.0]] },
  unplaced: { record: 'jobs', index: 'by_area', args: [], read: (e) => e.unplaced!(), calls: [[]] },
  entries_of: { record: 'jobs', index: 'by_part', args: [S], read: (e, part) => e.of!(part), calls: [['insert']] },
  entries_rows: { record: 'jobs', index: 'by_part_rows', args: [KeyType], read: (e, key) => e.of!(key), calls: [[variant('office', 'j100002')], [variant('depot', 'j100002')]] },
  items: { record: 'lines', index: 'nested', args: [KeyType, D, D], read: (e, row, from, to) => e.items!({ collection: ['units', 'jobs'], row, from, to, ...unit }), calls: onLines(MONTHS) },
  values: { record: 'lines', index: 'nested', args: [KeyType, D, D], read: (e, row, from, to) => e.items!({ collection: ['units', 'sheets'], row, from, to, ...unit }), calls: onLines(MONTHS) },
  subtree: { record: 'lines', index: 'nested', args: [KeyType, D, D], read: (e, row, from, to) => e.subtree!({ collection: ['units', 'jobs'], row, from, to }), calls: onLines(MONTHS) },
  totals: { record: 'lines', index: 'nested', args: [KeyType, D, D], read: (e, row, from, to) => e.totals!({ collection: ['units', 'sheets'], row, from, to, tile: 'month', ...unit }), calls: onLines(MONTHS) },
  subtotals: { record: 'lines', index: 'nested', args: [KeyType, D, D], read: (e, row, from, to) => e.subtotals!({ collection: ['units', 'sheets'], row, from, to, rollup: 'sum' }), calls: onLines(MONTHS) },
  subtree_totals: { record: 'lines', index: 'nested', args: [KeyType, D, D], read: (e, row, from, to) => e.subtreeTotals!({ collection: ['units', 'jobs'], row, from, to, tile: 'week' }), calls: onLines(MONTHS) },
  span: { record: 'lines', index: 'nested_span', args: [], read: (e) => e.between!({}), calls: [[]], merged: true },
};

const RUNTIMES = stockRuntimesOnPath();
const LIMITS = { timeoutMs: 240_000, maxResultBytes: 16 * 1024 * 1024, maxLogBytes: 64 * 1024 };
const WS = 'main';

/** The records of one kind of row: the composite, a plain record of every source's rows, and one of each source's alone. */
interface Records {
  readonly composite: RecordDef;
  readonly plain: RecordDef;
  readonly alone: readonly RecordDef[];
}

function recordsOf(name: string, type: DictType<typeof KeyType, EastType>, rowsOf: Expr, indexes: unknown): Records {
  // Every one is seeded in its own runner, by the names of the sources it holds rows of.
  const mutations = ((mutation: { reduce(fn: unknown): unknown }) => ({
    seed: mutation.reduce(East.function([type, SetType(StringType)], type, ($, _state, sources) => {
      const rows = $.const(rowsOf as typeof jobsOf);
      return rows(sources) as never;
    })),
  })) as never;
  const plain = (as: string): RecordDef => e3.record(as, type, { initial: new Map() as never, indexes: indexes as never, mutations }) as unknown as RecordDef;
  return {
    composite: e3.recordComposite(`${name}_composite`, type.value, {
      sources: (source) => ({ works: source.mutations(StringType), depot: source.mutations(StringType), office: source.mutations(StringType) }),
      indexes: indexes as never, mutations,
    }) as unknown as RecordDef,
    plain: plain(`${name}_plain`),
    alone: SOURCES.map((source) => plain(`${name}_${source}`)),
  };
}

const RECORDS: Readonly<Record<Reader['record'], Records>> = {
  jobs: recordsOf('jobs', JobsType, jobsOf, jobIndexes),
  lines: recordsOf('lines', LinesType, linesOf, lineIndexes),
};

/** What a read gives, a row a struct, in the order it gives them. */
function givenType(reader: Reader): ArrayType<StructType<{ key: EastType; carried: EastType }>> {
  const input = e3.index(RECORDS[reader.record].plain.indexes[reader.index]!);
  let type: EastType | undefined;
  East.function([input.type, ...reader.args], NullType, ($, entries, ...args) => {
    type = Expr.type(reader.read(input.read(entries) as unknown as Readers, ...args).collect($) as Expr);
  });
  const rows = type as DictType<EastType, EastType>;
  return ArrayType(StructType({ key: rows.key, carried: rows.value }));
}

const GIVEN = Object.fromEntries(Object.entries(READERS).map(([name, reader]) => [name, givenType(reader)]));

/** A function that reads the same of every record: what the composite's read and the plain one's give, in order, and how many each source's alone does. */
function readsAll(name: string, reader: Reader, runtime: (typeof RUNTIMES)[number], decode: 'lazy' | 'whole'): FunctionDef {
  const { composite, plain, alone } = RECORDS[reader.record];
  const type = GIVEN[name]!;
  return e3.function(onRuntime(`${name}_${decode}`, runtime), {
    inputs: [composite, plain, ...alone].map((rec) => e3.index(rec.indexes[reader.index]!)),
    args: [...reader.args],
    output: StructType({ composite: type, plain: type, alone: IntegerType }),
    runner: { runtime, platforms: [], decode },
  }, ($, ...params) => {
    const [ofComposite, ofPlain, ...ofAlone] = params.slice(0, 2 + alone.length) as unknown as Readers[];
    const args = params.slice(2 + alone.length) as unknown as Expr[];
    const inOrder = (entries: Readers) => {
      const given = $.let([], type);
      reader.read(entries, ...args).each($, ($, carried, key) => { $(given.pushLast({ key, carried } as never)); });
      return given;
    };
    const count = $.let(0n);
    for (const entries of ofAlone) reader.read(entries, ...args).each($, ($) => { $.assign(count, count.add(1n)); });
    return { composite: inOrder(ofComposite!), plain: inOrder(ofPlain!), alone: count } as never;
  }) as unknown as FunctionDef;
}

describe('a reader for each kind of index over a composite record, on every runner', { timeout: 900_000, concurrency: false }, () => {
  let repo: string;
  let tempDir: string;
  let storage: StorageBackend;
  let runner: LocalTaskRunner;

  before(async () => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage(dirname(repo));
    runner = new LocalTaskRunner(repo);

    const functions = RUNTIMES.flatMap((runtime) => [
      ...Object.entries(READERS).map(([name, reader]) => readsAll(name, reader, runtime, 'lazy')),
      ...(['between', 'overlapping'] as const).map((name) => readsAll(name, READERS[name]!, runtime, 'whole')),
      // A body that leaves at the first row the read gives it.
      e3.function(onRuntime('first', runtime), {
        inputs: [e3.index(RECORDS.jobs.composite.indexes.by_site!)], args: [], output: OptionType(KeyType), runner: { runtime, platforms: [] },
      }, ($, entries) => {
        (entries as unknown as Readers).between!({}).each($, ($, _carried, key) => { $.return(some(key) as never); });
        return none;
      }),
    ]);
    const zip = join(tempDir, 'pressroom.zip');
    const records = Object.values(RECORDS).flatMap(({ composite, plain, alone }) => [composite, plain, ...alone]);
    await e3.export(e3.package('pressroom', '1.0.0', ...records, ...functions), zip);
    await packageImport(storage, repo, zip);
    await workspaceCreate(storage, repo, WS);
    await workspaceDeploy(storage, repo, WS, 'pressroom', '1.0.0', { runner });
    const encodeSources = encodeBeast2For(SetType(StringType));
    for (const { composite, plain, alone } of Object.values(RECORDS)) {
      const seeds: [RecordDef, readonly string[]][] = [[composite, SOURCES], [plain, SOURCES], ...alone.map((rec, at): [RecordDef, readonly string[]] => [rec, [SOURCES[at]!]])];
      for (const [rec, sources] of seeds) {
        const seeded = await recordMutate(storage, runner, repo, WS, rec.name, 'seed', [encodeSources(new Set(sources))],
          { actor: 'ada@example.com', limits: { timeoutMs: LIMITS.timeoutMs, maxLogBytes: LIMITS.maxLogBytes } });
        assert.equal(seeded.kind, 'committed', `${rec.name}: ${JSON.stringify(seeded)}`);
      }
    }
  });

  /** What each read decoded, a line a read: printed when `E3_INDEX_READERS_COUNTS` is set, and asserted either way. */
  const counted: string[] = [];

  after(() => {
    if (process.env.E3_INDEX_READERS_COUNTS !== undefined) console.log(counted.join('\n'));
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });

  async function call(fn: string, args: Uint8Array[]): Promise<{ value: Uint8Array; stderr: string }> {
    const result = await functionCallUnkept(storage, runner, repo, WS, fn,
      { args: args.map((value) => variant('value', value)), drafts: [] }, { limits: LIMITS, verbose: true });
    if (result.outcome.type !== 'success') assert.fail(`${fn} ended ${result.outcome.type}:\n${result.stderr}`);
    return { value: result.outcome.value.value, stderr: result.stderr };
  }

  /** A call of a function that reads all: the composite's rows held to the plain record's, in order. Gives how many there were, and the log. */
  async function heldInOrder(name: string, reader: Reader, fn: string, given: readonly unknown[]): Promise<{ rows: number; stderr: string }> {
    const type = GIVEN[name]!;
    const read = await call(fn, reader.args.map((arg, at) => encodeBeast2For(arg)(given[at] as never)));
    const value = decodeBeast2For(StructType({ composite: type, plain: type, alone: IntegerType }))(read.value);
    assert.equal(value.composite.length, value.plain.length, `${fn}: as many rows`);
    const [same, print] = [equalFor(type.value), printFor(type.value)];
    for (const [at, row] of value.plain.entries()) {
      if (!same(value.composite[at]!, row)) assert.fail(`${fn}: row ${at} of ${value.plain.length} is ${print(value.composite[at]!)}, not ${print(row)}`);
    }
    if (reader.merged === undefined) assert.equal(value.alone, BigInt(value.plain.length), `${fn}: the sources alone hold the same rows between them`);
    return { rows: value.plain.length, stderr: read.stderr };
  }

  for (const [name, reader] of Object.entries(READERS)) {
    it(`${name}: a plain record's rows in its order, and of each source the segments its own runs touch`, async () => {
      let most = 0;
      for (const given of reader.calls) {
        for (const runtime of RUNTIMES) {
          const { rows, stderr } = await heldInOrder(name, reader, onRuntime(`${name}_lazy`, runtime), given);
          most = Math.max(most, rows);
          if (reader.merged !== undefined) {
            const [composite, plain] = [decodedOf(stderr, 0), decodedOf(stderr, 1)];
            assert.ok(composite.decoded <= plain.decoded, `${runtime} ${name} decodes ${composite.decoded} segments of the one collection, where a plain record's read decodes ${plain.decoded}`);
            continue;
          }
          for (const [at, source] of SOURCES.entries()) {
            // The composite's sources, then the plain record, then each source's rows alone.
            const [composite, alone] = [decodedOf(stderr, at), decodedOf(stderr, SOURCES.length + 1 + at)];
            counted.push(`${runtime} ${name}: ${composite.decoded} of ${composite.segments} segments of ${source}, alone ${alone.decoded}`);
            assert.equal(composite.segments, alone.segments, `${source} files its rows as a record of them alone does`);
            assert.ok(composite.decoded <= alone.decoded, `${runtime} ${name} decodes ${composite.decoded} segments of ${source}, where the read of its rows alone decodes ${alone.decoded}`);
          }
        }
      }
      assert.ok(most > 0, 'a call gives rows');
    });
  }

  it('gives the same over inputs a runner decodes whole', async () => {
    for (const name of ['between', 'overlapping'] as const) {
      for (const runtime of RUNTIMES) {
        const { rows } = await heldInOrder(name, READERS[name]!, onRuntime(`${name}_whole`, runtime), READERS[name]!.calls[0]!);
        assert.ok(rows > 400, `${name} gives ${rows} rows`);
      }
    }
  });

  it('reads no further than the first row a body leaves at: a segment of each source', async () => {
    for (const runtime of RUNTIMES) {
      const { value, stderr } = await call(onRuntime('first', runtime), []);
      assert.ok(equalFor(OptionType(KeyType))(decodeBeast2For(OptionType(KeyType))(value), some(variant('depot', 'j100094'))), 'the least site\'s least key');
      for (const [at, source] of SOURCES.entries()) {
        const { decoded, segments } = decodedOf(stderr, at);
        assert.ok(segments > 2, `${source} is stored in several segments: ${segments}`);
        assert.ok(decoded <= 1, `${runtime} decodes ${decoded} of ${segments} segments of ${source}`);
      }
    }
  });
});
