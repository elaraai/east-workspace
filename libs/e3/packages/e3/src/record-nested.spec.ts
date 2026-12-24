/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The nested series index, `index.nestedSeries` (#1434): what TypeScript checks
 * of a declaration from the record's type alone; the refusals, in their
 * words; a row's entries — its items filed by #1433's levels, its totals at
 * each period its summary names (#1739), its items rolled up under every
 * ancestor, and every parent's subtotals, checked by hand; its span, the
 * record's totals at each period it names (#1739); the lean rows the record's
 * other indexes carry beside it; and how a write keeps it and its span — by
 * its patch where the patch can say what it touched, whole where it cannot,
 * both one delta, and maintained equals rebuilt, byte for byte. That every
 * runtime files a row alike is e3-core's series spec.
 *
 * Rows and entries are written as East prints them, and read by East's parser.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  ArrayType, DateTimeType, DictType, East, FloatType, IRType, IntegerType, NullType, OptionType, RecursiveType, SortedMap, StringType,
  StructType, VariantType, compareFor, encodeBeast2For, encodeBeast2PagedFor, equalFor, isTypeEqual, printFor, printType,
  variant, walkIR, type EastType, type IR, type ValueTypeOf,
} from '@elaraai/east';
import {
  NestedEntryKeyType, NestedEntryType, NestedIdType, NestedSpanKeyType, RecordNestedDeclType, RecordSummaryOpType, RecordSummaryTotalsType,
  type RecordSummaryOp, type RecordSummaryTotals,
} from '@elaraai/e3-types';
import { record } from './record.js';
import type { NestedSeriesIndexSpec } from './record-index.js';
import type { IndexBuilder } from './record-builders.js';
import { items, recursive, rows, values } from './record-nested.js';
import { buildMutationProgram, builtIndex, indexBuildProgram, summaryMergeProgram } from './record-programs.js';
import { bundleOf, functionAt } from './record-guards.js';
import { package_ } from './package.js';
import { NestedPatchedType, NestedTouchedType } from './record-nested-programs.js';
import { patchTypeOf } from './record-patches.js';
import { TILE_FNS } from './record-tiles.js';
import { assertEast, compiledProgram, parsed } from './test-helpers.js';
import type { MutationDef, RecordDef, RecordIndexDef } from './types.js';

/**
 * The nested series index a record like `rec` — its name and type — declares under `name`, as `e3.record` builds it;
 * and the builders of the collections it files, `index.nestedSeries`'s.
 */
const series = Object.assign(
  <T extends EastType, const S extends NestedSeriesIndexSpec<T>>(name: string, rec: RecordDef<T>, spec: S): RecordIndexDef =>
    record(rec.name, rec.type, { indexes: (index) => ({ [name]: index.nestedSeries(spec) }) }).indexes[name]!,
  { items, values, rows, recursive },
);

// ── The rows ─────────────────────────────────────────────────────────────────

const Job = StructType({
  product: StringType, start: OptionType(DateTimeType), end: OptionType(DateTimeType), state: StringType, sheets: FloatType,
});
const Stop = StructType({ reason: StringType, start: DateTimeType, end: DateTimeType });
const Alarm = StructType({ code: StringType, severity: StringType, at: DateTimeType });
/** A machine: where it stands, when it was in service, and what it nests. */
const Machine = StructType({
  name: StringType, site: StringType, status: StringType, x: FloatType, y: FloatType,
  installed: OptionType(DateTimeType), retired: OptionType(DateTimeType),
  jobs: DictType(StringType, Job), stops: DictType(StringType, Stop), alarms: DictType(StringType, Alarm),
  load: DictType(DateTimeType, FloatType), output: DictType(DateTimeType, IntegerType),
});
const Machines = DictType(StringType, Machine);
/** The machines' nested series index: every collection a machine nests, filed from a week up and totalled a month at a time. */
const machinesNested = (index: IndexBuilder<typeof Machines>) => index.nestedSeries({
  collections: {
    jobs: index.nestedSeries.items({ from: 'start', to: 'end' }),
    stops: index.nestedSeries.items({ from: 'start', to: 'end' }),
    alarms: index.nestedSeries.items({ at: 'at' }),
    load: index.nestedSeries.values(),
    output: index.nestedSeries.values(),
  },
  tile: 'week',
  summary: ['month'],
});
/** The machines, declaring their nested series index and their patch. */
const machines = () => record('machines', Machines, {
  initial: new Map(),
  indexes: (index) => ({ machines_in_time: machinesNested(index) }),
  mutations: (mutation) => ({ patch: mutation.patch() }),
});
const machinesInTime = (rec: ReturnType<typeof machines>) => rec.indexes.machines_in_time;

/** A hall's members, each with its own load; the hall's strip is their mean. */
const Member = StructType({ name: StringType, load: DictType(DateTimeType, FloatType) });
const Hall = StructType({ name: StringType, site: StringType, members: DictType(StringType, Member) });
const Halls = DictType(StringType, Hall);
const halls = () => record('halls', Halls, {
  initial: new Map(),
  indexes: (index) => ({
    halls_in_time: index.nestedSeries({
      collections: { members: index.nestedSeries.rows({ load: index.nestedSeries.values({ rollup: 'mean' }) }) },
      tile: 'day',
      summary: ['month'],
    }),
  }),
  mutations: (mutation) => ({ patch: mutation.patch() }),
});
const hallsInTime = (rec: ReturnType<typeof halls>) => rec.indexes.halls_in_time;

/** A role in a crew (#1540): what a crew's planned hours are keyed by. */
const Role = VariantType({ assistant: NullType, operator: NullType });
/** A role's planned hours, a value a week, and the shifts booked for it, by a number. */
const Shift = StructType({ at: DateTimeType, who: StringType });
const RoleHours = StructType({ hours: DictType(DateTimeType, FloatType), shifts: DictType(IntegerType, Shift) });
/** A crew and its hours by role. */
const Crew = StructType({ name: StringType, hours: DictType(Role, RoleHours) });
const Crews = DictType(StringType, Crew);
/** The crews: each crew's hours by role, a week at a time, the roles summed a crew. */
const crews = () => record('crews', Crews, {
  initial: new Map(),
  indexes: (index) => ({
    crews_in_time: index.nestedSeries({
      collections: { hours: index.nestedSeries.rows({ hours: index.nestedSeries.values({ rollup: 'sum' }), shifts: index.nestedSeries.items({ at: 'at' }) }) },
      tile: 'week',
      summary: ['month'],
    }),
  }),
  mutations: (mutation) => ({ patch: mutation.patch() }),
});
const crewsInTime = (rec: ReturnType<typeof crews>) => rec.indexes.crews_in_time;

/** An assembly's parts, each holding its jobs and more parts, to any depth; a part's bands are its subtree's jobs. */
const Part = RecursiveType((self) => StructType({ name: StringType, jobs: DictType(StringType, Job), parts: DictType(StringType, self) }));
const Assembly = StructType({ name: StringType, parts: DictType(StringType, Part) });
const Assemblies = DictType(StringType, Assembly);
const assemblies = () => record('assemblies', Assemblies, {
  initial: new Map(),
  indexes: (index) => ({
    assemblies_in_time: index.nestedSeries({
      collections: {
        parts: index.nestedSeries.rows({ jobs: index.nestedSeries.items({ from: 'start', to: 'end' }, { rollup: true }), parts: index.nestedSeries.recursive() }),
      },
      tile: 'week',
      summary: ['month'],
    }),
  }),
  mutations: (mutation) => ({ patch: mutation.patch() }),
});
const assembliesInTime = (rec: ReturnType<typeof assemblies>) => rec.indexes.assemblies_in_time;

/**
 * The lines (#1739): a line's jobs and its load, filed from a day up, each
 * line's totals kept a week and a month, and the record's a week and a
 * quarter — its periods written out of order, as a declaration may.
 */
const lines = () => record('lines', Machines, {
  initial: new Map(),
  indexes: (index) => ({
    lines_in_time: index.nestedSeries({
      collections: { jobs: index.nestedSeries.items({ from: 'start', to: 'end' }), load: index.nestedSeries.values() },
      tile: 'day',
      summary: ['month', 'week'],
      totals: ['quarter', 'week'],
    }),
  }),
  mutations: (mutation) => ({ patch: mutation.patch() }),
});
const linesInTime = (rec: ReturnType<typeof lines>) => rec.indexes.lines_in_time;

/** The works (#1739): an assembly's parts' jobs, rolled up, each part's totals and its subtree's kept a week and a month. */
const works = () => record('works', Assemblies, {
  initial: new Map(),
  indexes: (index) => ({
    works_in_time: index.nestedSeries({
      collections: {
        parts: index.nestedSeries.rows({ jobs: index.nestedSeries.items({ from: 'start', to: 'end' }, { rollup: true }), parts: index.nestedSeries.recursive() }),
      },
      tile: 'week',
      summary: ['week', 'month'],
      totals: ['month'],
    }),
  }),
  mutations: (mutation) => ({ patch: mutation.patch() }),
});
const worksInTime = (rec: ReturnType<typeof works>) => rec.indexes.works_in_time;

/** A ledger's measures, each with more beneath, to any depth. */
const Measure = RecursiveType((self) => StructType({
  label: StringType, readings: DictType(DateTimeType, FloatType), stock: DictType(DateTimeType, FloatType), children: DictType(StringType, self),
}));
const Ledger = StructType({ name: StringType, site: StringType, measures: DictType(StringType, Measure) });
const Ledgers = DictType(StringType, Ledger);
const ledgers = () => record('ledgers', Ledgers, {
  initial: new Map(),
  indexes: (index) => ({
    ledgers_in_time: index.nestedSeries({
      collections: {
        measures: index.nestedSeries.rows({
          readings: index.nestedSeries.values({ rollup: ['sum', 'mean', 'count'] }),
          stock: index.nestedSeries.values({ rollup: { fold: 'last', aggregate: 'sum' } }),
          children: index.nestedSeries.recursive(),
        }),
      },
      tile: 'day',
    }),
  }),
  mutations: (mutation) => ({ patch: mutation.patch() }),
});
const ledgersInTime = (rec: ReturnType<typeof ledgers>) => rec.indexes.ledgers_in_time;

// ── Reading and checking East values ─────────────────────────────────────────

/** A record's key and row types. */
function entryOf(rec: RecordDef): { keyType: EastType; rowType: EastType } {
  const type = rec.type;
  if (type.type !== 'Dict') throw new Error(`a nested index's record is a Dict, not ${printType(type)}`);
  return { keyType: type.key, rowType: type.value };
}

/** A row's entries, as the index's own function gives them. */
function entries(def: RecordIndexDef, key: string, row: unknown): SortedMap<unknown, unknown> {
  const { keyType, rowType } = entryOf(def.record);
  const run = East.compile(functionAt(def.keyFn, [keyType, rowType], DictType(def.keyType, def.valueType)), []);
  return run(key, row) as SortedMap<unknown, unknown>;
}

/** An entry's value, under the key written as East prints one; undefined where there is none. */
function entryAt(def: RecordIndexDef, all: SortedMap<unknown, unknown>, key: string): unknown {
  return all.get(parsed(def.keyType, key));
}

/** Asserts the entry under a key holds the value expected, both written as East prints them. */
function assertEntry(def: RecordIndexDef, all: SortedMap<unknown, unknown>, key: string, value: string): void {
  const held = entryAt(def, all, key);
  assert.ok(held !== undefined, `no entry under ${key}`);
  assertEast(def.valueType, held, parsed(def.valueType, value), `the entry under ${key}`);
}

// ── Rows written as East prints them ─────────────────────────────────────────

/** A job from `start` to `end`, each written as East prints an instant; no end an instant, no start not yet scheduled. */
function job(start: string | undefined, end?: string, product = 'Labels'): string {
  const when = (t: string | undefined) => (t === undefined ? '.none' : `.some ${t}`);
  return `(product="${product}", start=${when(start)}, end=${when(end)}, state="planned", sheets=1200.0)`;
}

/** A machine holding the jobs and loads given, as East prints a Dict of them. */
function machine(jobs: Readonly<Record<string, string>>, load: Readonly<Record<string, number>> = {}, status = 'up'): string {
  const dict = (entries: [string, string][]) => (entries.length === 0 ? '{:}' : `{${entries.map(([k, v]) => `${k}:${v}`).join(', ')}}`);
  return `(name="Press", site="North", status="${status}", x=1.0, y=2.0, installed=.none, retired=.none, ` +
    `jobs=${dict(Object.entries(jobs).map(([id, text]) => [`"${id}"`, text]))}, stops={:}, alarms={:}, ` +
    `load=${dict(Object.entries(load).map(([at, value]) => [at, value.toFixed(2)]))}, output={:})`;
}

/** A record's state, each row written as East prints it. */
function state<T extends EastType>(type: T, rows: Readonly<Record<string, string>>): ValueTypeOf<T> {
  const written = Object.entries(rows).map(([key, row]) => `"${key}":${row}`);
  return parsed(type, written.length === 0 ? '{:}' : `{${written.join(', ')}}`);
}

// ── The declaration ──────────────────────────────────────────────────────────

describe('index.nestedSeries — its declaration', () => {
  it('types its entries from the record and the declaration, and carries the declaration, its tile, its summary and its totals', () => {
    const def = machinesInTime(machines());
    // Its ids: a case for each collection keyed by an id, by its place, holding its Dict's key type (#1540).
    const ids = NestedIdType({ alarms: StringType, jobs: StringType, stops: StringType });
    assert.ok(isTypeEqual(def.keyType, NestedEntryKeyType(StringType, ids)), `its key is ${printType(def.keyType)}`);
    const places = VariantType({ alarms: Alarm, jobs: Job, load: FloatType, output: IntegerType, stops: Stop });
    assert.ok(isTypeEqual(def.valueType, NestedEntryType(places)), `its value is ${printType(def.valueType)}`);
    assert.deepEqual(def.on, []);
    assert.equal(def.multi, true);
    assert.equal(def.nested.tile, 'week');
    assert.deepEqual(def.nested.summary, ['month']);
    assert.deepEqual(def.nested.totals, ['month', 'quarter', 'year'], 'the record\'s totals, where it names none');
    assertEast(RecordNestedDeclType, def.nested.declaration, parsed(RecordNestedDeclType,
      '{"alarms":.items (times=.at "at", rollup=false), "jobs":.items (times=.span (from="start", to="end"), rollup=false), ' +
      '"load":.values (rollups=[]), "output":.values (rollups=[]), "stops":.items (times=.span (from="start", to="end"), rollup=false)}'),
    'the declaration it carries');
  });

  it('carries the periods its summary and its totals name, finest first whatever order they are written in; no summary where it names none (#1739)', () => {
    const named = linesInTime(lines());
    // As its type says them: the periods a reader may ask its totals at.
    const summary: readonly ('week' | 'month')[] = named.nested.summary;
    const totals: readonly ('week' | 'quarter')[] = named.nested.totals;
    assert.deepEqual(summary, ['week', 'month']);
    assert.deepEqual(totals, ['week', 'quarter']);
    assert.deepEqual(named.nested.span.span.tiles, ['week', 'quarter'], 'its span keeps the record\'s totals at them');
    const none: readonly never[] = ledgersInTime(ledgers()).nested.summary;
    assert.deepEqual(none, [], 'no node\'s totals kept');
    assert.deepEqual(ledgersInTime(ledgers()).nested.totals, ['month', 'quarter', 'year'], 'and the record\'s, a month, a quarter and a year');
  });

  it('nests the items\' variant as the declaration nests: child rows a variant of their own, a recursive field none', () => {
    const def = assembliesInTime(assemblies());
    assert.ok(isTypeEqual(def.valueType, NestedEntryType(VariantType({ parts: VariantType({ jobs: Job }) }))), printType(def.valueType));
    assertEast(RecordNestedDeclType, def.nested.declaration, parsed(RecordNestedDeclType,
      '{"parts":.rows {"jobs":.items (times=.span (from="start", to="end"), rollup=true), "parts":.recursive}}'), 'the declaration it carries');
  });

  it('checks each builder against its field from the record\'s type alone, and refuses the same at run time in words', () => {
    const rec = machines();
    // @ts-expect-error — the jobs have no field 'begin'
    const misnamed = () => series('t', rec, { collections: { jobs: series.items({ from: 'begin', to: 'end' }) }, tile: 'week' });
    assert.throws(misnamed, /^Error: e3\.record 'machines': index\.nestedSeries 't' collections.jobs times from 'begin', which is no field of the jobs$/);
    // @ts-expect-error — the alarms are keyed by an id: values() fits no such field
    const alarmsAsValues = () => series('t', rec, { collections: { alarms: series.values() }, tile: 'week' });
    assert.throws(alarmsAsValues, /^Error: e3\.record 'machines': index\.nestedSeries 't' collections.alarms is values\(\), and 'alarms' is keyed by \.String — values are keyed by their instant: declare it with items\(\{ from, to \}\) or items\(\{ at \}\)$/);
    // @ts-expect-error — the load is keyed by its instant: items(…) fits no such field
    const loadAsItems = () => series('t', rec, { collections: { load: series.items({ at: 'at' }) }, tile: 'week' });
    assert.throws(loadAsItems, /^Error: e3\.record 'machines': index\.nestedSeries 't' collections.load is items\(…\), and 'load' is keyed by \.DateTime — a collection keyed by its instant holds values: declare it with values\(\)$/);
    // @ts-expect-error — a machine holds no more machines
    const jobsAsRecursive = () => series('t', rec, { collections: { jobs: series.recursive() }, tile: 'week' });
    assert.throws(jobsAsRecursive, /^Error: e3\.record 'machines': index\.nestedSeries 't' collections.jobs is recursive\(\), and holds .+, not .+ — a recursive field holds more rows like the one listing it$/);
    // @ts-expect-error — no rollup is called median
    const median = () => series('t', halls(), { collections: { members: series.rows({ load: series.values({ rollup: 'median' }) }) }, tile: 'day' });
    assert.throws(median, /rolls up by "median", which is no rollup/);
    // @ts-expect-error — a fold names its aggregate too
    const foldAlone = () => series('t', halls(), { collections: { members: series.rows({ load: series.values({ rollup: { fold: 'last' } }) }) }, tile: 'day' });
    assert.throws(foldAlone, /rolls up by \{ fold: "last" \}, which is no rollup/);
    // @ts-expect-error — the row has no field 'job'
    const unknown = () => series('t', rec, { collections: { job: series.items({ from: 'start', to: 'end' }) }, tile: 'week' });
    assert.throws(unknown, /^Error: e3\.record 'machines': index\.nestedSeries 't' collections names unknown row field 'job'$/);
  });

  describe('refuses, at definition time, in its words', () => {
    const refused = (spec: object, words: string, rec: RecordDef = machines()) =>
      assert.throws(() => series('machines_in_time', rec as never, spec as never), (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message, `e3.record '${rec.name}': index.nestedSeries 'machines_in_time' ${words}`);
        return true;
      });
    const jobs = series.items({ from: 'start', to: 'end' });

    it('collections declaring none, or a field no builder made', () => {
      refused({ collections: {}, tile: 'week' }, 'collections declares no collection');
      refused({ collections: { jobs: { from: 'start' } }, tile: 'week' },
        'collections.jobs is no declaration — declare it with index.nestedSeries.items(times), values(), rows(collections) or recursive()');
    });

    it('a field that is not a Dict, or not one of the row\'s', () => {
      refused({ collections: { status: jobs }, tile: 'week' },
        'collections.status is \'status\', of type .String — a collection is a Dict: Dict<K, Item> keyed by an id, or Dict<DateTime, V> keyed by its instant');
      refused({ collections: { job: jobs }, tile: 'week' }, 'collections names unknown row field \'job\'');
    });

    it('child rows that are not structs', () => {
      const Bay = StructType({ name: StringType, loads: DictType(StringType, FloatType) });
      const bays = record('bays', DictType(StringType, Bay), { initial: new Map() });
      assert.throws(() => series('halls_in_time', bays, { collections: { loads: series.rows({}) } as never, tile: 'day' }),
        /^Error: e3\.record 'bays': index\.nestedSeries 'halls_in_time' collections.loads is rows\(…\), and 'loads' holds \.Float — items and child rows are a Dict<K, Struct> keyed by an id$/);
    });

    it('a time of another type', () => {
      refused({ collections: { jobs: series.items({ from: 'product', to: 'end' } as never) }, tile: 'week' },
        'collections.jobs times from \'product\', of type .String — a time is a DateTime or an Option<DateTime> field of the item');
    });

    it('a rollup with no parent above it, a count with a fold, and a rollup named twice', () => {
      refused({ collections: { load: series.values({ rollup: 'sum' }) }, tile: 'week' },
        'collections.load rolls up, and no row of the index is a parent of its rows — a rollup is a parent\'s subtotal of its children\'s: ' +
        'declare it on a collection under rows(…) or beside recursive()');
      const ledgerSpec = (rollup: unknown) => ({
        collections: { measures: series.rows({ readings: series.values({ rollup } as never), children: series.recursive() }) }, tile: 'day',
      });
      assert.throws(() => series('ledgers_in_time', ledgers(), ledgerSpec({ fold: 'sum', aggregate: 'count' }) as never),
        /^Error: e3\.record 'ledgers': index\.nestedSeries 'ledgers_in_time' collections.measures.readings rolls up by \{ fold: 'sum', aggregate: 'count' \} — a count counts the leaf rows with a value, whatever they fold to: write rollup: "count"$/);
      assert.throws(() => series('ledgers_in_time', ledgers(), ledgerSpec(['sum', 'sum']) as never),
        /^Error: e3\.record 'ledgers': index\.nestedSeries 'ledgers_in_time' collections.measures.readings rolls up by sum twice — name each rollup once$/);
    });

    it('the key form, on or a value beside collections, and a tile of none of the five', () => {
      const collections = { jobs };
      refused({ collections, key: 'site', from: 'installed', to: 'retired', tile: 'week' },
        'takes collections, tile, summary and totals — key, from and to file the record\'s own events: index.flatSeries({ key, from, to, tile })');
      refused({ collections, on: ['site'], tile: 'week' },
        'takes no on with collections — a nested collection is read by its row\'s key, which the rail\'s indexes page');
      refused({ collections, value: () => null, tile: 'week' }, 'takes no value — each entry carries its own item, totals or subtotal');
      assert.throws(() => series('machines_in_time', machines(), { collections, tile: 'fortnight' } as never), /tile/);
    });

    it('a summary or totals that is no list of periods, a period named twice, totals naming none, and an option it does not take (#1739)', () => {
      const collections = { jobs };
      // Its periods in lists, the declaration is taken, by TypeScript and at definition time.
      const taken = series('machines_in_time', machines(), {
        collections: { jobs: series.items({ from: 'start', to: 'end' }) }, tile: 'week', summary: ['month'], totals: ['year'],
      });
      assert.deepEqual([taken.nested?.summary, taken.nested?.totals], [['month'], ['year']]);
      // @ts-expect-error — a summary is a list of periods
      const onePeriod = () => series('machines_in_time', machines(), { collections: { jobs: series.items({ from: 'start', to: 'end' }) }, tile: 'week', summary: 'month' });
      assert.throws(onePeriod, /summary takes a list of periods/);
      // @ts-expect-error — a period is one of the five
      const noPeriod = () => series('machines_in_time', machines(), { collections: { jobs: series.items({ from: 'start', to: 'end' }) }, tile: 'week', totals: ['fortnight'] });
      assert.throws(noPeriod, /totals takes periods/);
      refused({ collections, tile: 'week', summary: 'month' },
        'summary takes a list of periods, each of "day", "week", "month", "quarter", "year", as summary: ["month"] — got "month"');
      refused({ collections, tile: 'week', totals: 'quarter' },
        'totals takes a list of periods, each of "day", "week", "month", "quarter", "year", as totals: ["month"] — got "quarter"');
      refused({ collections, tile: 'week', summary: ['month', 'fortnight'] },
        'summary takes periods: "day", "week", "month", "quarter", "year" — got "fortnight"');
      refused({ collections, tile: 'week', totals: ['month', 7] }, 'totals takes periods: "day", "week", "month", "quarter", "year" — got 7');
      refused({ collections, tile: 'week', summary: ['month', 'week', 'month'] }, 'summary names "month" twice — name each period once');
      refused({ collections, tile: 'week', totals: ['year', 'year'] }, 'totals names "year" twice — name each period once');
      refused({ collections, tile: 'week', totals: [] },
        'totals names no period — the record\'s totals are kept at one period at least: leave totals out to keep a month, a quarter and a year');
      refused({ collections, tile: 'week', total: ['month'] }, 'takes collections, tile, summary, totals, not total');
    });
  });
});

// ── A row's entries ──────────────────────────────────────────────────────────

describe('index.nestedSeries — a row\'s entries', () => {
  it('files a job once under the week its length fits, a value at its instant, and keeps their month totals', () => {
    const def = machinesInTime(machines());
    const row = parsed(Machine, machine({ 'j-0042': job('2026-10-02T06:00:00.000', '2026-10-06T06:00:00.000') }, { '2026-10-05T00:00:00.000': 0.82 }));
    const all = entries(def, 'M-7', row);
    assertEast(DictType(def.keyType, def.valueType), all, parsed(DictType(def.keyType, def.valueType), `{
      (collection=.step (key="jobs", rest=.end), row="M-7", path=.end, run=.items, level=.week, tile=2026-09-28T00:00:00.000, item=.id .jobs "j-0042"):
        .item .jobs ${job('2026-10-02T06:00:00.000', '2026-10-06T06:00:00.000')},
      (collection=.step (key="jobs", rest=.end), row="M-7", path=.end, run=.totals, level=.month, tile=2026-10-01T00:00:00.000, item=.none):
        .totals (count=1, ms=345600000, values=.none, byKey=.none),
      (collection=.step (key="load", rest=.end), row="M-7", path=.end, run=.items, level=.week, tile=2026-10-05T00:00:00.000, item=.at 2026-10-05T00:00:00.000):
        .item .load 0.82,
      (collection=.step (key="load", rest=.end), row="M-7", path=.end, run=.totals, level=.month, tile=2026-10-01T00:00:00.000, item=.none):
        .totals (count=1, ms=0, values=.some (sum=0.82, min=0.82, max=0.82, last=0.82), byKey=.none)
    }`), 'M-7\'s entries');
  });

  it('keeps a node\'s totals at each period its summary names, an item counted once in each tile of a period it touches (#1739)', () => {
    const def = linesInTime(lines());
    // A job a week long from Tuesday 29 September 06:00: 138 hours of its first week and 30 of the next, 42 of September and 126 of October.
    const row = parsed(Machine, machine(
      { 'j-1': job('2026-09-29T06:00:00.000', '2026-10-06T06:00:00.000') },
      { '2026-10-05T00:00:00.000': 0.5, '2026-10-12T00:00:00.000': 0.25 },
    ));
    const JOBS = '(collection=.step (key="jobs", rest=.end), row="L-1", path=.end';
    const LOAD = '(collection=.step (key="load", rest=.end), row="L-1", path=.end';
    assertEast(DictType(def.keyType, def.valueType), entries(def, 'L-1', row), parsed(DictType(def.keyType, def.valueType), `{
      ${JOBS}, run=.items, level=.week, tile=2026-09-28T00:00:00.000, item=.id .jobs "j-1"):
        .item .jobs ${job('2026-09-29T06:00:00.000', '2026-10-06T06:00:00.000')},
      ${JOBS}, run=.totals, level=.week, tile=2026-09-28T00:00:00.000, item=.none): .totals (count=1, ms=496800000, values=.none, byKey=.none),
      ${JOBS}, run=.totals, level=.week, tile=2026-10-05T00:00:00.000, item=.none): .totals (count=1, ms=108000000, values=.none, byKey=.none),
      ${JOBS}, run=.totals, level=.month, tile=2026-09-01T00:00:00.000, item=.none): .totals (count=1, ms=151200000, values=.none, byKey=.none),
      ${JOBS}, run=.totals, level=.month, tile=2026-10-01T00:00:00.000, item=.none): .totals (count=1, ms=453600000, values=.none, byKey=.none),
      ${LOAD}, run=.items, level=.day, tile=2026-10-05T00:00:00.000, item=.at 2026-10-05T00:00:00.000): .item .load 0.5,
      ${LOAD}, run=.items, level=.day, tile=2026-10-12T00:00:00.000, item=.at 2026-10-12T00:00:00.000): .item .load 0.25,
      ${LOAD}, run=.totals, level=.week, tile=2026-10-05T00:00:00.000, item=.none):
        .totals (count=1, ms=0, values=.some (sum=0.5, min=0.5, max=0.5, last=0.5), byKey=.none),
      ${LOAD}, run=.totals, level=.week, tile=2026-10-12T00:00:00.000, item=.none):
        .totals (count=1, ms=0, values=.some (sum=0.25, min=0.25, max=0.25, last=0.25), byKey=.none),
      ${LOAD}, run=.totals, level=.month, tile=2026-10-01T00:00:00.000, item=.none):
        .totals (count=2, ms=0, values=.some (sum=0.75, min=0.25, max=0.5, last=0.25), byKey=.none)
    }`), 'L-1\'s entries');
  });

  it('keeps a part\'s totals, and each ancestor\'s of its subtree, at each period its summary names (#1739)', () => {
    const def = worksInTime(works());
    // One job, 24 hours across the end of September, in the week of the 28th: two months, one week.
    const row = parsed(Assembly, `(name="Assembly 1", parts={"p1":(name="p1", jobs={:}, parts={"p1.2":(name="p1.2", ` +
      `jobs={"j-9":${job('2026-09-30T12:00:00.000', '2026-10-01T12:00:00.000')}}, parts={:})})})`);
    const all = entries(def, 'A-1', row);
    const where = '(collection=.step (key="parts", rest=.step (key="jobs", rest=.end)), row="A-1"';
    const P1 = '.step (key=.parts "p1", rest=.end)';
    const P12 = '.step (key=.parts "p1", rest=.step (key=.parts "p1.2", rest=.end))';
    const HALF = '.totals (count=1, ms=43200000, values=.none, byKey=.none)';
    const WHOLE = '.totals (count=1, ms=86400000, values=.none, byKey=.none)';
    assertEntry(def, all, `${where}, path=${P12}, run=.totals, level=.week, tile=2026-09-28T00:00:00.000, item=.none)`, WHOLE);
    assertEntry(def, all, `${where}, path=${P12}, run=.totals, level=.month, tile=2026-09-01T00:00:00.000, item=.none)`, HALF);
    assertEntry(def, all, `${where}, path=${P12}, run=.totals, level=.month, tile=2026-10-01T00:00:00.000, item=.none)`, HALF);
    for (const ancestor of ['.end', P1]) {
      assertEntry(def, all, `${where}, path=${ancestor}, run=.subtreeTotals, level=.week, tile=2026-09-28T00:00:00.000, item=.none)`, WHOLE);
      assertEntry(def, all, `${where}, path=${ancestor}, run=.subtreeTotals, level=.month, tile=2026-09-01T00:00:00.000, item=.none)`, HALF);
      assertEntry(def, all, `${where}, path=${ancestor}, run=.subtreeTotals, level=.month, tile=2026-10-01T00:00:00.000, item=.none)`, HALF);
    }
    const totals = [...all.keys()].filter((key) => /^(totals|subtreeTotals)$/.test((key as { run: variant<string, unknown> }).run.type));
    assert.equal(totals.length, 9, 'three a node holding or above the job, and no other');
  });

  it('files an item with no start nowhere, and counts it in no total', () => {
    const def = machinesInTime(machines());
    const all = entries(def, 'M-7', parsed(Machine, machine({ 'j-1': job(undefined) })));
    assert.equal(all.size, 0, 'no entries');
  });

  it('files values, and items at an instant, at the declared tile alone, an instant covering none of a total', () => {
    const def = machinesInTime(machines());
    const row = parsed(Machine, machine({}, { '2026-10-05T00:00:00.000': 0.5, '2026-10-30T12:00:00.000': 0.75 }));
    row.alarms.set('a-1', parsed(Alarm, '(code="E1", severity="high", at=2026-10-07T09:30:00.000)'));
    const all = entries(def, 'M-7', row);
    for (const [key] of all) {
      const level = (key as { level: variant<string, null> }).level.type;
      assert.ok(level === 'week' || level === 'month', `filed at ${level}`);
    }
    assertEntry(def, all,
      '(collection=.step (key="alarms", rest=.end), row="M-7", path=.end, run=.items, level=.week, tile=2026-10-05T00:00:00.000, item=.id .alarms "a-1")',
      '.item .alarms (code="E1", severity="high", at=2026-10-07T09:30:00.000)');
    assertEntry(def, all,
      '(collection=.step (key="alarms", rest=.end), row="M-7", path=.end, run=.totals, level=.month, tile=2026-10-01T00:00:00.000, item=.none)',
      '.totals (count=1, ms=0, values=.none, byKey=.none)');
    assertEntry(def, all,
      '(collection=.step (key="load", rest=.end), row="M-7", path=.end, run=.totals, level=.month, tile=2026-10-01T00:00:00.000, item=.none)',
      '.totals (count=2, ms=0, values=.some (sum=1.25, min=0.5, max=0.75, last=0.75), byKey=.none)');
  });

  it(`refuses an item touching more than 4096 years, naming its row, its collection and its key`, () => {
    const def = machinesInTime(machines());
    const row = parsed(Machine, machine({ 'j-0042': job('2026-01-01T12:00:00.000', '9999-12-31T00:00:00.000') }));
    assert.throws(() => entries(def, 'M-7', row),
      /"M-7" jobs "j-0042", from 2026-01-01T12:00:00.000 to 9999-12-31T00:00:00.000, touches more than 4096 year tiles: end it within 4096 years of its start/);
  });

  it('files a member\'s value under its path, and keeps the hall\'s mean of its members\' means', () => {
    const def = hallsInTime(halls());
    const row = parsed(Hall, `(name="Hall 1", site="North", members={
      "m-3":(name="Ada", load={2026-10-05T00:00:00.000:0.82}),
      "m-4":(name="Bo", load={2026-10-05T06:00:00.000:0.5, 2026-10-05T18:00:00.000:0.7})
    })`);
    const all = entries(def, 'H1', row);
    assertEntry(def, all,
      '(collection=.step (key="members", rest=.step (key="load", rest=.end)), row="H1", path=.step (key=.members "m-3", rest=.end), run=.items, level=.day, ' +
      'tile=2026-10-05T00:00:00.000, item=.at 2026-10-05T00:00:00.000)',
      '.item .members .load 0.82');
    // Ada's 0.82 and Bo's mean of 0.5 and 0.7, 0.6, averaged.
    assertEntry(def, all,
      '(collection=.step (key="members", rest=.step (key="load", rest=.end)), row="H1", path=.end, run=.subtotals (fold=.mean, aggregate=.mean), ' +
      'level=.week, tile=2026-10-05T00:00:00.000, item=.none)',
      '.subtotal 0.71');
  });

  it('files a part\'s job at its path five deep, and under each of its five ancestors with the path down to it', () => {
    const def = assembliesInTime(assemblies());
    const deepest = `(name="p5", jobs={"j-9":${job('2026-10-02T00:00:00.000', '2026-10-03T00:00:00.000')}}, parts={:})`;
    const chain = ['p4', 'p3', 'p2', 'p1'].reduce((inner, name, i) =>
      `(name="${name}", jobs={:}, parts={"${['p5', 'p4', 'p3', 'p2'][i]}":${inner}})`, deepest);
    const all = entries(def, 'A-1', parsed(Assembly, `(name="Assembly 1", parts={"p1":${chain}})`));
    const pathOf = (names: readonly string[]) => names.reduceRight((rest, key) => `.step (key=.parts "${key}", rest=${rest})`, '.end');
    const names = ['p1', 'p2', 'p3', 'p4', 'p5'];
    const value = `.item .parts .jobs ${job('2026-10-02T00:00:00.000', '2026-10-03T00:00:00.000')}`;
    const where = '(collection=.step (key="parts", rest=.step (key="jobs", rest=.end)), row="A-1"';
    assertEntry(def, all, `${where}, path=${pathOf(names)}, run=.items, level=.week, tile=2026-09-28T00:00:00.000, item=.id .\`parts.jobs\` "j-9")`, value);
    for (let depth = 0; depth < names.length; depth++) {
      assertEntry(def, all,
        `${where}, path=${pathOf(names.slice(0, depth))}, run=.subtree, level=.week, tile=2026-09-28T00:00:00.000, ` +
        `item=.under (path=${pathOf(names.slice(depth))}, id=.\`parts.jobs\` "j-9"))`, value);
    }
    const subtree = [...all.keys()].filter((key) => (key as { run: variant<string, unknown> }).run.type === 'subtree');
    assert.equal(subtree.length, 5, 'under each of its five ancestors, and no other');
  });
});

// ── Its span (#1438) ─────────────────────────────────────────────────────────

describe('index.nestedSeries — its span, beside it (#1438)', () => {
  it('keeps each collection\'s tiles beside it, `<name>_span`, a month, a quarter and a year where it names no period, with how many items or values touch each and the milliseconds its items cover, summed across rows as a summary\'s totals are', () => {
    const rec = machines();
    const span = rec.indexes.machines_in_time.nested!.span;
    assert.equal((rec.indexes as Readonly<Record<string, RecordIndexDef>>).machines_in_time_span, span, 'the span beside the nested series index');
    assert.equal(span.span.of, 'machines_in_time');
    assert.deepEqual(span.span.tiles, ['month', 'quarter', 'year']);
    assert.ok(isTypeEqual(span.keyType, NestedSpanKeyType), `its key is ${printType(span.keyType)}`);
    assert.ok(span.mergeFn !== undefined && span.multi, 'its rows\' totals summed under each key');
    // A job across a tile's end counts in both tiles, with its milliseconds in each, and once in the tile of a coarser
    // period holding both: 42h of j-1 in September and its other 126h in October; 48h of j-2 in October and its other
    // 24h in November. October's quarter counts j-2 once, where its months' counts added up would count it twice.
    const row = parsed(Machine, machine(
      { 'j-1': job('2026-09-29T06:00:00.000', '2026-10-06T06:00:00.000'), 'j-2': job('2026-10-30T00:00:00.000', '2026-11-02T00:00:00.000') },
      { '2026-11-02T00:00:00.000': 0.5, '2026-11-09T00:00:00.000': 0.7 },
    ));
    const JOBS = '(collection=.step (key="jobs", rest=.end)';
    const LOAD = '(collection=.step (key="load", rest=.end)';
    const all = entries(span, 'M-7', row);
    assertEast(DictType(span.keyType, span.valueType), all, parsed(DictType(span.keyType, span.valueType), `{
      ${JOBS}, level=.month, tile=2026-09-01T00:00:00.000): (count=1, ms=151200000),
      ${JOBS}, level=.month, tile=2026-10-01T00:00:00.000): (count=2, ms=626400000),
      ${JOBS}, level=.month, tile=2026-11-01T00:00:00.000): (count=1, ms=86400000),
      ${JOBS}, level=.quarter, tile=2026-07-01T00:00:00.000): (count=1, ms=151200000),
      ${JOBS}, level=.quarter, tile=2026-10-01T00:00:00.000): (count=2, ms=712800000),
      ${JOBS}, level=.year, tile=2026-01-01T00:00:00.000): (count=2, ms=864000000),
      ${LOAD}, level=.month, tile=2026-11-01T00:00:00.000): (count=2, ms=0),
      ${LOAD}, level=.quarter, tile=2026-10-01T00:00:00.000): (count=2, ms=0),
      ${LOAD}, level=.year, tile=2026-01-01T00:00:00.000): (count=2, ms=0)
    }`), 'M-7\'s months, quarters and year');
    assert.equal(entries(span, 'M-7', parsed(Machine, machine({ 'j-1': job(undefined) }))).size, 0, 'an item with no start touches no tile');
  });

  it('keeps the record\'s totals at the periods `totals` names, and at no other (#1739)', () => {
    const span = linesInTime(lines()).nested.span;
    assert.deepEqual(span.span.tiles, ['week', 'quarter']);
    // A job a week long from Tuesday 29 September 06:00: two weeks, and the two quarters either side of October.
    const row = parsed(Machine, machine(
      { 'j-1': job('2026-09-29T06:00:00.000', '2026-10-06T06:00:00.000') },
      { '2026-10-05T00:00:00.000': 0.5, '2026-10-12T00:00:00.000': 0.25 },
    ));
    const JOBS = '(collection=.step (key="jobs", rest=.end)';
    const LOAD = '(collection=.step (key="load", rest=.end)';
    assertEast(DictType(span.keyType, span.valueType), entries(span, 'L-1', row), parsed(DictType(span.keyType, span.valueType), `{
      ${JOBS}, level=.week, tile=2026-09-28T00:00:00.000): (count=1, ms=496800000),
      ${JOBS}, level=.week, tile=2026-10-05T00:00:00.000): (count=1, ms=108000000),
      ${JOBS}, level=.quarter, tile=2026-07-01T00:00:00.000): (count=1, ms=151200000),
      ${JOBS}, level=.quarter, tile=2026-10-01T00:00:00.000): (count=1, ms=453600000),
      ${LOAD}, level=.week, tile=2026-10-05T00:00:00.000): (count=1, ms=0),
      ${LOAD}, level=.week, tile=2026-10-12T00:00:00.000): (count=1, ms=0),
      ${LOAD}, level=.quarter, tile=2026-10-01T00:00:00.000): (count=2, ms=0)
    }`), 'L-1\'s weeks and quarters');
  });

  it('counts a part\'s jobs at every depth under their collection, and a member\'s values under theirs', () => {
    const span = assemblies().indexes.assemblies_in_time.nested!.span;
    const deep = `(name="p2", jobs={"j-9":${job('2027-03-02T00:00:00.000', '2027-03-03T00:00:00.000')}}, parts={:})`;
    const top = `(name="p1", jobs={"j-1":${job('2026-10-02T00:00:00.000', '2026-10-03T00:00:00.000')}}, parts={"p2":${deep}})`;
    const all = entries(span, 'A-1', parsed(Assembly, `(name="Assembly 1", parts={"p1":${top}})`));
    const JOBS = '(collection=.step (key="parts", rest=.step (key="jobs", rest=.end))';
    assertEast(DictType(span.keyType, span.valueType), all, parsed(DictType(span.keyType, span.valueType), `{
      ${JOBS}, level=.month, tile=2026-10-01T00:00:00.000): (count=1, ms=86400000),
      ${JOBS}, level=.month, tile=2027-03-01T00:00:00.000): (count=1, ms=86400000),
      ${JOBS}, level=.quarter, tile=2026-10-01T00:00:00.000): (count=1, ms=86400000),
      ${JOBS}, level=.quarter, tile=2027-01-01T00:00:00.000): (count=1, ms=86400000),
      ${JOBS}, level=.year, tile=2026-01-01T00:00:00.000): (count=1, ms=86400000),
      ${JOBS}, level=.year, tile=2027-01-01T00:00:00.000): (count=1, ms=86400000)
    }`), 'the parts\' months, quarters and years');
    const hall = halls().indexes.halls_in_time.nested!.span;
    const members = entries(hall, 'H-1', parsed(Hall,
      '(name="Hall 1", site="North", members={"a":(name="a", load={2026-01-05T00:00:00.000:0.5}), "b":(name="b", load={2026-02-02T00:00:00.000:0.5})})'));
    const LOAD = '(collection=.step (key="members", rest=.step (key="load", rest=.end))';
    assertEast(DictType(hall.keyType, hall.valueType), members, parsed(DictType(hall.keyType, hall.valueType), `{
      ${LOAD}, level=.month, tile=2026-01-01T00:00:00.000): (count=1, ms=0),
      ${LOAD}, level=.month, tile=2026-02-01T00:00:00.000): (count=1, ms=0),
      ${LOAD}, level=.quarter, tile=2026-01-01T00:00:00.000): (count=2, ms=0),
      ${LOAD}, level=.year, tile=2026-01-01T00:00:00.000): (count=2, ms=0)
    }`), 'the members\' months, quarter and year');
  });

  it('refuses an index named as a nested series index\'s span', () => {
    assert.throws(() => record('machines', Machines, {
      initial: new Map(),
      indexes: (index) => ({ machines_in_time: machinesNested(index), machines_in_time_span: index.on(['name']) }),
    }), /an index named 'machines_in_time_span' — the name is the span the nested series index 'machines_in_time' keeps beside it/);
  });
});

// ── Parents' subtotals ───────────────────────────────────────────────────────

describe('index.nestedSeries — every parent\'s subtotals, by hand', () => {
  // m1 holds m11 and m12; m2 holds readings alone; m3 holds readings of its
  // own, and m31, whose stock it derives.
  const ledger = `(name="Ledger 1", site="North", measures={
    "m1":(label="Plant", readings={:}, stock={:}, children={
      "m11":(label="Press", readings={2026-10-05T00:00:00.000:2.0, 2026-10-06T00:00:00.000:4.0},
             stock={2026-10-05T00:00:00.000:10.0, 2026-10-07T00:00:00.000:12.0}, children={:}),
      "m12":(label="Folder", readings={2026-10-05T00:00:00.000:6.0}, stock={2026-10-06T00:00:00.000:5.0}, children={:})
    }),
    "m2":(label="Dock", readings={2026-10-12T00:00:00.000:1.0}, stock={:}, children={:}),
    "m3":(label="Kiln", readings={2026-10-05T00:00:00.000:100.0}, stock={:}, children={
      "m31":(label="Burner", readings={2026-10-05T00:00:00.000:7.0}, stock={2026-10-05T00:00:00.000:3.0}, children={:})
    })
  })`;
  const def = ledgersInTime(ledgers());
  const all = entries(def, 'L1', parsed(Ledger, ledger));
  const pathOf = (names: readonly string[]) => names.reduceRight((rest, key) => `.step (key=.measures "${key}", rest=${rest})`, '.end');
  const ROLLUPS = {
    sum: '(fold=.sum, aggregate=.sum)', mean: '(fold=.mean, aggregate=.mean)', count: '(fold=.count, aggregate=.count)',
    last: '(fold=.last, aggregate=.sum)',
  } as const;
  /** The subtotal of a collection, by a rollup, at a node, a level and a tile; undefined where there is none. */
  const subtotal = (collection: 'readings' | 'stock', rollup: keyof typeof ROLLUPS, path: readonly string[], level: string, tile: string) =>
    entryAt(def, all, `(collection=.step (key="measures", rest=.step (key="${collection}", rest=.end)), row="L1", path=${pathOf(path)}, ` +
      `run=.subtotals ${ROLLUPS[rollup]}, level=.${level}, tile=${tile}T00:00:00.000, item=.none)`);
  const assertSubtotal = (got: unknown, expected: number, what: string) =>
    assertEast(def.valueType, got, parsed(def.valueType, `.subtotal ${expected.toFixed(4)}`), what);

  it('sums: a parent its children\'s sums, the ledger every top measure\'s draw', () => {
    assertSubtotal(subtotal('readings', 'sum', ['m1'], 'day', '2026-10-05'), 8, 'm1 on 5 Oct: 2 + 6');
    assertSubtotal(subtotal('readings', 'sum', [], 'day', '2026-10-05'), 108, 'the ledger on 5 Oct: m1\'s 8 and m3\'s own 100');
    assertSubtotal(subtotal('readings', 'sum', [], 'week', '2026-10-05'), 112, 'the ledger the week of 5 Oct: m1\'s 12 and m3\'s 100');
  });

  it('means as a mean of means', () => {
    assertSubtotal(subtotal('readings', 'mean', ['m1'], 'week', '2026-10-05'), 4.5, 'm1 the week of 5 Oct: m11\'s 3 and m12\'s 6');
    assertSubtotal(subtotal('readings', 'mean', [], 'week', '2026-10-05'), 52.25, 'the ledger: m1\'s 4.5 and m3\'s 100');
  });

  it('counts the leaf rows beneath that draw a value, a parent child adding its own count', () => {
    assertSubtotal(subtotal('readings', 'count', ['m1'], 'day', '2026-10-05'), 2, 'm1: m11 and m12');
    assertSubtotal(subtotal('readings', 'count', [], 'day', '2026-10-05'), 3, 'the ledger: m1\'s two and m3, which holds its own');
  });

  it('sums a last fold: each child\'s latest in the tile', () => {
    assertSubtotal(subtotal('stock', 'last', ['m1'], 'week', '2026-10-05'), 17, 'm1 the week of 5 Oct: m11\'s 12 on the 7th and m12\'s 5');
    assertSubtotal(subtotal('stock', 'last', [], 'day', '2026-10-05'), 13, 'the ledger on 5 Oct: m1\'s 10 and m3\'s 3');
  });

  it('draws a node\'s own values where it holds them, while another collection of the node still derives', () => {
    assert.equal(subtotal('readings', 'sum', ['m3'], 'day', '2026-10-05'), undefined, 'm3 holds its own readings, and keeps no subtotal of them');
    assertSubtotal(subtotal('stock', 'last', ['m3'], 'day', '2026-10-05'), 3, 'm3 holds no stock, and derives m31\'s');
  });

  it('keeps none in a tile no descendant\'s value touches', () => {
    assert.equal(subtotal('readings', 'sum', ['m1'], 'day', '2026-10-08'), undefined, 'm1 on 8 Oct');
    assert.equal(subtotal('readings', 'sum', ['m1'], 'week', '2026-10-12'), undefined, 'm1 the week of 12 Oct');
  });

  it('keeps each level\'s tiles from the index\'s tile to the year', () => {
    for (const [level, tile] of [['day', '2026-10-12'], ['week', '2026-10-12'], ['month', '2026-10-01'], ['quarter', '2026-10-01'], ['year', '2026-01-01']] as const) {
      assert.ok(subtotal('readings', 'sum', [], level, tile) !== undefined, `the ledger's sum at ${level} ${tile}`);
    }
    assertSubtotal(subtotal('readings', 'sum', [], 'year', '2026-01-01'), 113, 'the ledger\'s year: m1\'s 12, m2\'s 1 and m3\'s own 100, not m31\'s');
  });
});

// ── The lean rows ────────────────────────────────────────────────────────────

describe('index.nestedSeries — the record\'s other indexes carry its lean rows', () => {
  const rec = record('machines', Machines, {
    initial: new Map(),
    indexes: (index) => ({
      machines_in_time: machinesNested(index),
      machines_by_site_status: index.on(['site', 'status']),
      machines_in_service: index.interval({ from: 'installed', to: 'retired' }),
      machines_on_floor: index.area({ x: 'x', y: 'y', cell: 1 }),
      machines_by_site_week: index.flatSeries({ key: 'site', from: 'installed', to: 'retired', tile: 'week' }),
      machines_by_name: index.on(['name'], { value: East.function([StringType, Machine], StringType, (_$, _key, row) => row.name) }),
    }),
  });
  const {
    machines_in_time: nested, machines_by_site_status: plain, machines_in_service: interval, machines_on_floor: area,
    machines_by_site_week: keyed, machines_by_name: named,
  } = rec.indexes;
  const assembled = package_('machines', '1.0.0', rec).records.machines!;
  const row = parsed(Machine, machine({ 'j-1': job('2026-10-02T06:00:00.000') }, { '2026-10-05T00:00:00.000': 0.5 })
    .replace('installed=.none', 'installed=.some 2026-01-05T00:00:00.000'));
  const lean = parsed(Machine, machine({}).replace('installed=.none', 'installed=.some 2026-01-05T00:00:00.000'));

  it('carries the lean machine where an index carries nothing or the row: every listed collection empty', () => {
    for (const declared of [plain, interval, area, keyed]) {
      const built = builtIndex(assembled, assembled.indexes[declared.name]!);
      assert.ok(isTypeEqual(built.valueType, Machine), `${declared.name} carries ${printType(built.valueType)}`);
      const carried = new Set<unknown>();
      const run = indexBuildProgram(Machines, built).compile([]) as (piece: unknown, emit: (entry: unknown, value: unknown) => null) => unknown;
      run(parsed(Machines, `{"M-7":${printFor(Machine)(row)}}`), (_entry, value) => { carried.add(value); return null; });
      assert.ok(carried.size > 0, `${declared.name} files the machine`);
      for (const value of carried) assertEast(Machine, value, lean, `what ${declared.name} carries`);
    }
  });

  it('leaves an index with a value of its own, and the nested index itself, as declared', () => {
    assert.equal(builtIndex(assembled, assembled.indexes[named.name]!), assembled.indexes[named.name]);
    assert.equal(builtIndex(assembled, assembled.indexes[nested.name]!), assembled.indexes[nested.name]);
  });

  it('is part of its record from its declaration, whichever index is declared first: a package builds it with the record (#1435)', () => {
    const held = record('machines', Machines, {
      initial: new Map(),
      indexes: (index) => ({ machines_by_site: index.on(['site']), machines_in_time: machinesNested(index) }),
    });
    assert.ok(isTypeEqual(builtIndex(held, held.indexes.machines_by_site).valueType, Machine), 'an index declared before it carries the lean machine');
    const packaged = package_('machines', '1.0.0', held).records.machines!;
    assert.deepEqual(Object.keys(packaged.indexes).sort(), ['machines_by_site', 'machines_in_time', 'machines_in_time_span'], 'built with the record, its span beside it');
    assert.ok(isTypeEqual(builtIndex(packaged, packaged.indexes.machines_by_site!).valueType, Machine), 'its other index carries the lean machine');
  });
});

// ── A lean row filled with entries read of it ────────────────────────────────

/** A row's lean form, as the record's other indexes carry it. */
function leanOf(def: RecordIndexDef, key: string, row: unknown): unknown {
  const { keyType, rowType } = entryOf(def.record);
  return East.compile(functionAt(def.nested!.lean, [keyType, rowType], rowType), [])(key, row);
}

/** A lean row filled with entries, each `{ ik, value }`, as a reader of the index's cells fills it (#1438). */
function filled(def: RecordIndexDef, key: string, lean: unknown, read: readonly [unknown, unknown][]): unknown {
  const { keyType, rowType } = entryOf(def.record);
  const entry = StructType({ ik: def.keyType, value: def.valueType });
  const fill = East.compile(functionAt(def.nested!.fill, [keyType, rowType, ArrayType(entry)], rowType), []);
  return fill(key, lean, read.map(([ik, value]) => ({ ik, value })));
}

describe('index.nestedSeries — child rows and items keyed by any type (#1540)', () => {
  const def = crewsInTime(crews());
  const crew = parsed(Crew, '(name="Crew 1", hours={' +
    '.assistant:(hours={2026-10-05T00:00:00.000:4.0}, shifts={:}), ' +
    '.operator:(hours={2026-10-05T00:00:00.000:8.0, 2026-10-12T00:00:00.000:6.0}, shifts={2:(at=2026-10-06T06:00:00.000, who="Ada"), 10:(at=2026-10-07T06:00:00.000, who="Bo")})})');
  const all = entries(def, 'C1', crew);
  const HOURS = '(collection=.step (key="hours", rest=.step (key="hours", rest=.end)), row="C1"';
  const SHIFTS = '(collection=.step (key="hours", rest=.step (key="shifts", rest=.end)), row="C1"';
  const role = (name: string) => `.step (key=.hours .${name}, rest=.end)`;

  it('holds a child row\'s key and an item\'s id in their own types, each under its collection\'s case of the index\'s ids', () => {
    const ids = NestedIdType({ hours: Role, 'hours.shifts': IntegerType });
    assert.ok(isTypeEqual(def.keyType, NestedEntryKeyType(StringType, ids)), `its key is ${printType(def.keyType)}`);
  });

  it('files each role\'s hours under the role, a Role value, and each shift under its number', () => {
    assertEntry(def, all, `${HOURS}, path=${role('operator')}, run=.items, level=.week, tile=2026-10-05T00:00:00.000, item=.at 2026-10-05T00:00:00.000)`,
      '.item .hours .hours 8.0');
    assertEntry(def, all, `${HOURS}, path=${role('assistant')}, run=.items, level=.week, tile=2026-10-05T00:00:00.000, item=.at 2026-10-05T00:00:00.000)`,
      '.item .hours .hours 4.0');
    assertEntry(def, all, `${SHIFTS}, path=${role('operator')}, run=.items, level=.week, tile=2026-10-05T00:00:00.000, item=.id .\`hours.shifts\` 10)`,
      '.item .hours .shifts (at=2026-10-07T06:00:00.000, who="Bo")');
  });

  it('keeps its keys in their types\' own order: a role\'s shifts by their numbers, 2 before 10, never as their text sorts', () => {
    const print = printFor(def.keyType);
    const shifts = [...all.keys()].map((ik) => print(ik as never)).filter((text) => text.includes('key="shifts"') && text.includes('run=.items'));
    assert.deepEqual(shifts.map((text) => /item=\.id \.`hours\.shifts` (\d+)/.exec(text)?.[1]), ['2', '10']);
  });

  it('sums a crew\'s roles: the crew\'s subtotal of a week is its roles\' hours in it', () => {
    const subtotal = (tile: string) => entryAt(def, all,
      `${HOURS}, path=.end, run=.subtotals (fold=.sum, aggregate=.sum), level=.week, tile=${tile}T00:00:00.000, item=.none)`);
    assertEast(def.valueType, subtotal('2026-10-05'), parsed(def.valueType, '.subtotal 12.0'), 'the week both roles have hours in');
    assertEast(def.valueType, subtotal('2026-10-12'), parsed(def.valueType, '.subtotal 6.0'), 'the week the operator alone has');
  });

  it('takes child rows that nest nothing in time, declared rows({}): names them among its ids and files nothing of them', () => {
    // A press's kinds of task, keyed by the kind: rows a page draws, holding no collection of their own.
    const Kind = VariantType({ ink_fill: NullType, wash: NullType });
    const Press = StructType({ name: StringType, load: DictType(DateTimeType, FloatType), kinds: DictType(Kind, StructType({ name: StringType })) });
    const presses = record('presses', DictType(StringType, Press), {
      initial: new Map(),
      indexes: (index) => ({
        presses_in_time: index.nestedSeries({ collections: { load: index.nestedSeries.values(), kinds: index.nestedSeries.rows({}) }, tile: 'day', summary: ['month'] }),
      }),
      mutations: (mutation) => ({ patch: mutation.patch() }),
    });
    const kinds = presses.indexes.presses_in_time;
    assert.ok(isTypeEqual(kinds.keyType, NestedEntryKeyType(StringType, NestedIdType({ kinds: Kind }))), `its key is ${printType(kinds.keyType)}`);
    const press = parsed(Press, '(name="Press 1", load={2026-10-05T00:00:00.000:0.5}, kinds={.ink_fill:(name="Ink fill"), .wash:(name="Wash")})');
    const filed = entries(kinds, 'P1', press);
    const print = printFor(kinds.keyType);
    assert.deepEqual([...filed.keys()].map((ik) => /collection=\.step \(key="(\w+)"/.exec(print(ik as never))?.[1]).filter((place) => place !== 'load'), [],
      'every entry is the load\'s');
    // The lean row keeps its kinds, which hold nothing to take out; filled, it is the row.
    const lean = leanOf(kinds, 'P1', press);
    assertEast(Press, lean, parsed(Press, '(name="Press 1", load={:}, kinds={.ink_fill:(name="Ink fill"), .wash:(name="Wash")})'), 'the lean row');
    assertEast(Press, filled(kinds, 'P1', lean, [...filed]), press as never, 'the row filled whole');
    // The index itself declares one at least, and a tree of bare rows is still refused.
    assert.throws(() => series('bare_in_time', presses, { collections: {} as never, tile: 'day' }),
      /^Error: e3\.record 'presses': index\.nestedSeries 'bare_in_time' collections declares no collection$/);
  });

  it('refuses a collection whose field\'s name holds a dot, and rows that recurse keyed by another type than the rows listing them', () => {
    const Dotted = StructType({ name: StringType, 'a.b': DictType(StringType, Job) });
    const dotted = record('dotted', DictType(StringType, Dotted), { initial: new Map() });
    assert.throws(() => series('dotted_in_time', dotted, { collections: { 'a.b': series.items({ from: 'start', to: 'end' }) } as never, tile: 'week' }),
      /^Error: e3\.record 'dotted': index\.nestedSeries 'dotted_in_time' collections\.a\.b is 'a\.b' — an index names its child rows and items by their place, its field names joined by '\.': name the field without one$/);
    const Node = RecursiveType((self) => StructType({ name: StringType, load: DictType(DateTimeType, FloatType), children: DictType(IntegerType, self) }));
    const Tree = StructType({ name: StringType, nodes: DictType(StringType, Node) });
    const trees = record('trees', DictType(StringType, Tree), { initial: new Map() });
    assert.throws(() => series('trees_in_time', trees, {
      collections: { nodes: series.rows({ load: series.values(), children: series.recursive() }) } as never, tile: 'week',
    }), /^Error: e3\.record 'trees': index\.nestedSeries 'trees_in_time' collections\.nodes\.children is recursive\(\), and 'children' is keyed by \.Integer, where the rows listing it are keyed by \.String — rows that recurse are keyed by one type all the way down$/);
  });
});

describe('index.nestedSeries — a lean row filled with the entries read of it (#1438)', () => {
  const [machinesIndex, hallsIndex, assembliesIndex, ledgersIndex] =
    [machinesInTime(machines()), hallsInTime(halls()), assembliesInTime(assemblies()), ledgersInTime(ledgers())];
  // Past a year long: filed once a year it touches (#1433).
  const PAST_A_YEAR = job('2026-06-01T00:00:00.000', '2027-08-01T00:00:00.000');
  const machineRow = parsed(Machine, machine({
    'j-1': job('2026-10-02T06:00:00.000', '2026-10-02T14:00:00.000'),
    'j-2': job('2026-11-03T06:00:00.000', '2026-11-03T14:00:00.000'),
    'j-3': PAST_A_YEAR,
  }, { '2026-10-05T00:00:00.000': 0.5, '2026-11-09T00:00:00.000': 0.75 }).replace('stops={:}, alarms={:}',
    'stops={"s-1":(reason="Clean", start=2026-10-06T08:00:00.000, end=2026-10-06T10:00:00.000)}, ' +
    'alarms={"a-1":(code="E7", severity="high", at=2026-10-07T09:30:00.000)}').replace('output={:}', 'output={2026-10-05T00:00:00.000:40}'));
  const hallRow = parsed(Hall, '(name="Hall 1", site="North", members={' +
    '"m-3":(name="Ada", load={2026-10-05T00:00:00.000:0.82, 2026-11-09T00:00:00.000:0.5}), "m-4":(name="Bo", load={2026-10-05T00:00:00.000:0.6})})');
  const assemblyRow = parsed(Assembly, '(name="Assembly 1", parts={"p1":(name="p1", jobs={"j-1":' +
    job('2026-10-02T06:00:00.000', '2026-10-02T14:00:00.000') + '}, parts={"p1.2":(name="p1.2", jobs={"j-9":' +
    job('2026-11-03T06:00:00.000', '2026-11-03T14:00:00.000') + '}, parts={:})})})');
  const ledgerRow = parsed(Ledger, '(name="Ledger 1", site="North", measures={"m1":(label="M1", readings={:}, stock={:}, children={' +
    '"m1.1":(label="M1.1", readings={2026-10-05T00:00:00.000:3.0, 2026-10-12T00:00:00.000:4.0}, stock={2026-10-05T00:00:00.000:10.0}, children={:}), ' +
    '"m1.2":(label="M1.2", readings={2026-10-05T00:00:00.000:5.0}, stock={:}, children={:})})})');

  it('is the row, filled with every entry it files: items, values, child rows and a tree, an item filed in two tiles once', () => {
    // A crew's hours by role, and a role's shifts by their number: child rows and items keyed by other types than String (#1540).
    const crewRow = parsed(Crew, '(name="Crew 1", hours={' +
      '.assistant:(hours={2026-10-05T00:00:00.000:4.0}, shifts={:}), ' +
      '.operator:(hours={2026-10-05T00:00:00.000:8.0, 2026-10-12T00:00:00.000:6.0}, shifts={2:(at=2026-10-06T06:00:00.000, who="Ada"), 10:(at=2026-10-07T06:00:00.000, who="Bo")})})');
    const cases: [RecordIndexDef, EastType, unknown][] = [
      [machinesIndex, Machine, machineRow], [hallsIndex, Hall, hallRow], [assembliesIndex, Assembly, assemblyRow], [ledgersIndex, Ledger, ledgerRow],
      [crewsInTime(crews()), Crew, crewRow],
    ];
    for (const [def, rowType, row] of cases) {
      const all = entries(def, 'R-1', row);
      assertEast(rowType, filled(def, 'R-1', leanOf(def, 'R-1', row), [...all]), row as never, `${def.name}: the row filled whole`);
    }
    // The job past a year long is filed in 2026's year tile and 2027's, and comes back once.
    const machineEntries = [...entries(machinesIndex, 'R-1', machineRow).keys()]
      .filter((ik) => printFor(machinesIndex.keyType)(ik as never).includes('item=.id .jobs \"j-3\"'));
    assert.equal(machineEntries.length, 2, 'filed twice');
  });

  it('holds only the items read, filled with some cells\' entries', () => {
    const def = machinesIndex;
    const print = printFor(def.keyType);
    // October's week tiles: j-1, the stop, the alarm, and each value of the week of October 5th.
    const october = [...entries(def, 'R-1', machineRow)].filter(([ik]) => /level=\.week, tile=2026-(09-28|10-)/.test(print(ik as never)));
    const expected = parsed(Machine, machine({ 'j-1': job('2026-10-02T06:00:00.000', '2026-10-02T14:00:00.000') }, { '2026-10-05T00:00:00.000': 0.5 })
      .replace('stops={:}, alarms={:}',
        'stops={"s-1":(reason="Clean", start=2026-10-06T08:00:00.000, end=2026-10-06T10:00:00.000)}, ' +
        'alarms={"a-1":(code="E7", severity="high", at=2026-10-07T09:30:00.000)}').replace('output={:}', 'output={2026-10-05T00:00:00.000:40}'));
    assertEast(Machine, filled(def, 'R-1', leanOf(def, 'R-1', machineRow), october), expected, 'the October weeks read');
  });

  it('fills nothing from a total or a subtotal', () => {
    for (const [def, row] of [[assembliesIndex, assemblyRow], [hallsIndex, hallRow]] as const) {
      const print = printFor(def.keyType);
      const others = [...entries(def, 'R-1', row)].filter(([ik]) => !/run=\.(items|subtree),/.test(print(ik as never)));
      assert.ok(others.length > 0, `${def.name} files totals or subtotals`);
      const lean = leanOf(def, 'R-1', row);
      assertEast(entryOf(def.record).rowType, filled(def, 'R-1', lean, others), lean as never, `${def.name}: the lean row as it was`);
    }
  });

  it('puts an item filed under a parent back in the node holding it, once beside its own entry', () => {
    const def = assembliesIndex;
    const print = printFor(def.keyType);
    const all = [...entries(def, 'R-1', assemblyRow)];
    const under = all.filter(([ik]) => /run=\.subtree,/.test(print(ik as never)));
    // Every part's jobs are filed under the row: filled with them alone, every part holds its own.
    assert.ok(under.length > 0, 'the assembly files its parts\' jobs under their parents');
    const lean = leanOf(def, 'R-1', assemblyRow);
    assertEast(Assembly, filled(def, 'R-1', lean, under), assemblyRow as never, 'every part holding its own jobs');
    // Under p1 alone: p1.2's job in p1.2, and none of p1's own, which is filed under the row.
    const p1 = under.filter(([ik]) => /path=\.step \(key=\.parts "p1", rest=\.end\), run=/.test(print(ik as never)));
    assertEast(Assembly, filled(def, 'R-1', lean, p1), parsed(Assembly, '(name="Assembly 1", parts={"p1":(name="p1", jobs={:}, parts={' +
      '"p1.2":(name="p1.2", jobs={"j-9":' + job('2026-11-03T06:00:00.000', '2026-11-03T14:00:00.000') + '}, parts={:})})})'), 'p1\'s descendants\' jobs');
    // Beside each job's own entry, each job once.
    assertEast(Assembly, filled(def, 'R-1', lean, all), assemblyRow as never, 'the row, each job once');
  });
});

// ── Through a write and a rebuild ────────────────────────────────────────────

/** The `[entry, value]` pairs an index's build program emits for a state. */
function emitted(def: RecordIndexDef, recordType: EastType, rows: unknown): [unknown, unknown][] {
  const out: [unknown, unknown][] = [];
  const run = indexBuildProgram(recordType, def).compile([]) as (piece: unknown, emit: (entry: unknown, value: unknown) => null) => unknown;
  run(rows, (entry, value) => {
    out.push([entry, value]);
    return null;
  });
  return out;
}

/** The delta a patch's program emits for a write of a patch to a state: each entry's target, its key there and its op. */
function written(rec: RecordDef, mut: MutationDef, before: unknown, patch: unknown): Array<{ target: string; key: unknown; op: variant<string, unknown> }> {
  const changes: Array<{ target: string; key: unknown; op: variant<string, unknown> }> = [];
  const run = compiledProgram(buildMutationProgram(rec, mut));
  run(before, patch, (key: variant<string, unknown>, op: variant<string, variant<string, unknown>>) => {
    changes.push({ target: key.type, key: key.value, op: op.value });
    return null;
  });
  return changes;
}

/** The patch from one state to another, as a client's diff makes it: each row it updates by the row's own patch. */
function diffOf(rec: RecordDef, before: unknown, after: unknown): unknown {
  return East.compile(East.patchesFor(rec.type).diff, [])(before as never, after as never);
}

/**
 * The same write with each row it updates replaced whole: the patch's `update`
 * of a row a `replace` of it, before and after, which the index can only
 * compare whole.
 */
function replacingRows(rec: RecordDef, before: unknown, after: unknown): unknown {
  const patch = diffOf(rec, before, after) as variant<string, unknown>;
  if (patch.type !== 'patch') return patch;
  const { keyType } = entryOf(rec);
  const held = before as SortedMap<unknown, unknown>;
  const next = after as SortedMap<unknown, unknown>;
  const ops = [...(patch.value as SortedMap<unknown, variant<string, unknown>>)].map(([key, op]): [unknown, unknown] =>
    [key, op.type === 'update' ? variant('update', variant('replace', { before: held.get(key), after: next.get(key) })) : op]);
  return variant('patch', new SortedMap(ops, compareFor(keyType)));
}

/**
 * Asserts a write keeps an index as a rebuild builds it: the write's ops for
 * the index, applied to its entries before, are its entries after, byte for
 * byte as e3 stores them; and the same write with each row it updates
 * replaced whole, which the index compares whole, gives the same ops — and
 * returns the ops.
 */
function maintainedIsRebuilt(rec: RecordDef, index: RecordIndexDef, before: unknown, after: unknown, what: string): SortedMap<unknown, variant<string, unknown>> {
  const patch = rec.mutations.patch;
  if (patch === undefined) throw new Error(`record '${rec.name}' declares no patch for a write to go through`);
  const assembled = package_('nested', '1.0.0', rec).records[rec.name]!;
  const { keyType } = entryOf(rec);
  const entryKey = StructType({ ik: index.keyType, k: keyType });
  const collection = DictType(entryKey, index.valueType);
  const opsType = patchTypeOf(collection);
  if (opsType.type !== 'Variant') throw new Error(`a Dict's patch is a variant, not ${printType(opsType)}`);
  const deltaType = opsType.cases.patch!;
  const opsOf = (sent: unknown) => new SortedMap(written(assembled, patch, before, sent)
    .filter((change) => change.target === index.name).map((change) => [change.key, change.op]) as never, compareFor(entryKey));
  const held = new SortedMap(emitted(index, rec.type, before) as never, compareFor(entryKey));
  const rebuilt = new SortedMap(emitted(index, rec.type, after) as never, compareFor(entryKey));
  const ops = opsOf(diffOf(rec, before, after));
  const apply = East.compile(East.patchesFor(collection).apply, []);
  const maintained = apply(held, variant('patch', ops));
  assert.deepEqual(encodeBeast2PagedFor(collection)(maintained as never), encodeBeast2PagedFor(collection)(rebuilt as never), `${what}: maintained is rebuilt`);
  const print = printFor(deltaType);
  assert.equal(print(opsOf(replacingRows(rec, before, after)) as never), print(ops as never), `${what}: by the patch, the delta compared whole`);
  return ops as SortedMap<unknown, variant<string, unknown>>;
}

/** The ops of a write by their kind, each entry's run and level as East prints them, to compare as a table. */
function opsTable(ops: SortedMap<unknown, variant<string, unknown>>): string[] {
  const words: string[] = [];
  for (const [key, op] of ops) {
    const ik = (key as { ik: { run: variant<string, unknown>; level: variant<string, unknown>; path: unknown } }).ik;
    words.push(`${op.type} ${ik.run.type} ${ik.level.type}`);
  }
  return words.sort();
}

/** The ops of a write as {@link opsTable} gives them, each led by its row's key as East prints it. */
function rowOpsTable(ops: SortedMap<unknown, variant<string, unknown>>): string[] {
  const words: string[] = [];
  for (const [key, op] of ops) {
    const entry = key as { ik: { run: variant<string, unknown>; level: variant<string, unknown> }; k: string };
    words.push(`${printFor(StringType)(entry.k)} ${op.type} ${entry.ik.run.type} ${entry.ik.level.type}`);
  }
  return words.sort();
}

describe('index.nestedSeries — through a write and a rebuild', () => {
  const OCT_2 = '2026-10-02T06:00:00.000';
  const OCT_2_NIGHT = '2026-10-02T14:00:00.000';

  it('a job moved within its tile: an update of its entry, and its month total unchanged', () => {
    const rec = machines();
    const index = machinesInTime(rec);
    const before = state(Machines, { 'M-7': machine({ 'j-1': job(OCT_2, OCT_2_NIGHT) }) });
    const after = state(Machines, { 'M-7': machine({ 'j-1': job('2026-10-03T06:00:00.000', '2026-10-03T14:00:00.000') }) });
    assert.deepEqual(opsTable(maintainedIsRebuilt(rec, index, before, after, 'moved within its week')), ['update items week']);
  });

  it('a job moved to the next week: a delete and an insert, and October\'s total unchanged', () => {
    const rec = machines();
    const index = machinesInTime(rec);
    const before = state(Machines, { 'M-7': machine({ 'j-1': job(OCT_2, OCT_2_NIGHT) }) });
    const after = state(Machines, { 'M-7': machine({ 'j-1': job('2026-10-09T06:00:00.000', '2026-10-09T14:00:00.000') }) });
    assert.deepEqual(opsTable(maintainedIsRebuilt(rec, index, before, after, 'moved a week on')), ['delete items week', 'insert items week']);
  });

  it('a job moved into November: its entries moved, and October\'s total and November\'s changed', () => {
    const rec = machines();
    const index = machinesInTime(rec);
    const before = state(Machines, { 'M-7': machine({ 'j-1': job(OCT_2, OCT_2_NIGHT) }) });
    const after = state(Machines, { 'M-7': machine({ 'j-1': job('2026-11-03T06:00:00.000', '2026-11-03T14:00:00.000') }) });
    assert.deepEqual(opsTable(maintainedIsRebuilt(rec, index, before, after, 'moved into November')),
      ['delete items week', 'delete totals month', 'insert items week', 'insert totals month']);
  });

  it('a job stretched from 8 hours to 40 days: its week entry deleted, a quarter entry inserted, each month it touches totalled', () => {
    const rec = machines();
    const index = machinesInTime(rec);
    const before = state(Machines, { 'M-7': machine({ 'j-1': job(OCT_2, OCT_2_NIGHT) }) });
    const after = state(Machines, { 'M-7': machine({ 'j-1': job(OCT_2, '2026-11-11T06:00:00.000') }) });
    assert.deepEqual(opsTable(maintainedIsRebuilt(rec, index, before, after, 'stretched to 40 days')),
      ['delete items week', 'insert items quarter', 'insert totals month', 'update totals month']);
  });

  it('a job moved from M-7 to M-9: M-7\'s entries deleted and its total updated, M-9\'s inserted', () => {
    const rec = machines();
    const index = machinesInTime(rec);
    const other = { 'j-2': job('2026-10-12T06:00:00.000', '2026-10-14T06:00:00.000') };
    const before = state(Machines, { 'M-7': machine({ 'j-1': job(OCT_2, OCT_2_NIGHT), ...other }), 'M-9': machine({}) });
    const after = state(Machines, { 'M-7': machine(other), 'M-9': machine({ 'j-1': job(OCT_2, OCT_2_NIGHT) }) });
    assert.deepEqual(rowOpsTable(maintainedIsRebuilt(rec, index, before, after, 'moved to another machine')),
      ['"M-7" delete items week', '"M-7" update totals month', '"M-9" insert items week', '"M-9" insert totals month']);
  });

  it('a day\'s load changed: its entry and its month\'s total updated', () => {
    const rec = machines();
    const index = machinesInTime(rec);
    const jobs = { 'j-1': job(OCT_2, OCT_2_NIGHT) };
    const before = state(Machines, { 'M-7': machine(jobs, { '2026-10-05T00:00:00.000': 0.82, '2026-10-06T00:00:00.000': 0.5 }) });
    const after = state(Machines, { 'M-7': machine(jobs, { '2026-10-05T00:00:00.000': 0.9, '2026-10-06T00:00:00.000': 0.5 }) });
    assert.deepEqual(opsTable(maintainedIsRebuilt(rec, index, before, after, 'a load changed')), ['update items week', 'update totals month']);
  });

  it('a machine deleted: every entry of its deleted', () => {
    const rec = machines();
    const index = machinesInTime(rec);
    const kept = machine({ 'j-5': job('2026-09-01T00:00:00.000', '2026-09-30T00:00:00.000') });
    const before = state(Machines, { 'M-7': machine({ 'j-1': job(OCT_2, OCT_2_NIGHT) }, { '2026-10-05T00:00:00.000': 0.82 }), 'M-8': kept });
    const ops = maintainedIsRebuilt(rec, index, before, state(Machines, { 'M-8': kept }), 'a machine deleted');
    assert.deepEqual(rowOpsTable(ops), ['"M-7" delete items week', '"M-7" delete items week', '"M-7" delete totals month', '"M-7" delete totals month']);
  });

  it('a job moved to another machine, one inserted and one deleted, a day\'s load changed, a machine replaced and one deleted', () => {
    const rec = machines();
    const index = machinesInTime(rec);
    const before = state(Machines, {
      'M-7': machine({ 'j-1': job(OCT_2, OCT_2_NIGHT), 'j-2': job('2026-10-12T06:00:00.000', '2026-10-14T06:00:00.000') }, { '2026-10-05T00:00:00.000': 0.82 }),
      'M-8': machine({ 'j-5': job('2026-09-01T00:00:00.000', '2026-09-30T00:00:00.000') }),
      'M-9': machine({}),
    });
    const after = state(Machines, {
      'M-7': machine({ 'j-3': job('2026-10-20T06:00:00.000') }, { '2026-10-05T00:00:00.000': 0.9 }),
      'M-9': machine({ 'j-1': job(OCT_2, OCT_2_NIGHT) }, { '2026-12-01T00:00:00.000': 0.4 }, 'down'),
    });
    maintainedIsRebuilt(rec, index, before, after, 'moved, inserted, deleted, changed, replaced');
  });

  it('a machine\'s status changed: nothing here', () => {
    const rec = machines();
    const index = machinesInTime(rec);
    const jobs = { 'j-1': job(OCT_2, OCT_2_NIGHT) };
    const ops = maintainedIsRebuilt(rec, index, state(Machines, { 'M-7': machine(jobs) }), state(Machines, { 'M-7': machine(jobs, {}, 'down') }), 'status');
    assert.equal(ops.size, 0, 'no entry changes');
  });

  it('a member\'s load changed, a member added and one removed: the entries, the totals and the hall\'s means', () => {
    const rec = halls();
    const index = hallsInTime(rec);
    const hall = (members: string) => `(name="Hall 1", site="North", members={${members}})`;
    const before = state(Halls, { H1: hall('"m-3":(name="Ada", load={2026-10-05T00:00:00.000:0.82}), "m-4":(name="Bo", load={2026-10-05T00:00:00.000:0.6})') });
    const changed = state(Halls, { H1: hall('"m-3":(name="Ada", load={2026-10-05T00:00:00.000:0.7}), "m-4":(name="Bo", load={2026-10-05T00:00:00.000:0.6})') });
    const moved = state(Halls, { H1: hall('"m-3":(name="Ada", load={2026-10-05T00:00:00.000:0.7}), "m-9":(name="Cy", load={2026-11-05T00:00:00.000:0.2})') });
    const ops = maintainedIsRebuilt(rec, index, before, changed, 'a load changed');
    assert.deepEqual(opsTable(ops), ['update items day', 'update subtotals day', 'update subtotals month', 'update subtotals quarter',
      'update subtotals week', 'update subtotals year', 'update totals month']);
    maintainedIsRebuilt(rec, index, changed, moved, 'a member added and one removed');
  });

  it('a member added to a hall: its load\'s entries inserted under it, and the hall\'s subtotals where its load touches', () => {
    const rec = halls();
    const index = hallsInTime(rec);
    const members = '"m-3":(name="Ada", load={2026-10-05T00:00:00.000:0.7}), "m-4":(name="Bo", load={2026-10-05T00:00:00.000:0.6})';
    const before = state(Halls, { H1: `(name="Hall 1", site="North", members={${members}})` });
    const after = state(Halls, { H1: `(name="Hall 1", site="North", members={${members}, "m-9":(name="Cy", load={2026-11-05T00:00:00.000:0.2})})` });
    assert.deepEqual(opsTable(maintainedIsRebuilt(rec, index, before, after, 'a member added')), ['insert items day', 'insert subtotals day',
      'insert subtotals month', 'insert subtotals week', 'insert totals month', 'update subtotals quarter', 'update subtotals year']);
  });

  it('a part\'s job moved, rolled up: its entries under it, and under its ancestors in the subtree run, moved; the months it left and joined totalled', () => {
    const rec = assemblies();
    const index = assembliesInTime(rec);
    const assembly = (start: string, end: string) =>
      `(name="Assembly 1", parts={"p1":(name="p1", jobs={:}, parts={"p1.2":(name="p1.2", jobs={"j-9":${job(start, end)}}, parts={:})})})`;
    const before = state(Assemblies, { 'A-1': assembly(OCT_2, OCT_2_NIGHT) });
    const after = state(Assemblies, { 'A-1': assembly('2026-11-03T06:00:00.000', '2026-11-03T14:00:00.000') });
    assert.deepEqual(opsTable(maintainedIsRebuilt(rec, index, before, after, 'a part\'s job moved')), [
      'delete items week', 'delete subtree week', 'delete subtree week', 'delete subtreeTotals month', 'delete subtreeTotals month', 'delete totals month',
      'insert items week', 'insert subtree week', 'insert subtree week', 'insert subtreeTotals month', 'insert subtreeTotals month', 'insert totals month',
    ]);
  });

  it('a part\'s job moved, rolled up, and a part added and one removed: under every ancestor too', () => {
    const rec = assemblies();
    const index = assembliesInTime(rec);
    const assembly = (jobs: string, extra = '') =>
      `(name="Assembly 1", parts={"p1":(name="p1", jobs={:}, parts={"p1.2":(name="p1.2", jobs={${jobs}}, parts={:})${extra}})})`;
    const before = state(Assemblies, { 'A-1': assembly(`"j-9":${job(OCT_2, OCT_2_NIGHT)}`) });
    const moved = state(Assemblies, { 'A-1': assembly(`"j-9":${job('2026-11-03T06:00:00.000', '2026-11-03T14:00:00.000')}`) });
    const grown = state(Assemblies, {
      'A-1': `(name="Assembly 1", parts={"p2":(name="p2", jobs={"j-1":${job(OCT_2)}}, parts={:})})`,
    });
    maintainedIsRebuilt(rec, index, before, moved, 'a part\'s job moved');
    maintainedIsRebuilt(rec, index, moved, grown, 'a part added and one removed');
  });

  it('a leaf measure\'s reading changed, added and removed, and a measure added beneath another', () => {
    const rec = ledgers();
    const index = ledgersInTime(rec);
    const measure = (label: string, readings: string, children = '') =>
      `(label="${label}", readings={${readings === '' ? ':' : readings}}, stock={:}, children={${children === '' ? ':' : children}})`;
    const ledger = (m11: string, more = '') => `(name="Ledger 1", site="North", measures={"m1":${measure('Plant', '', `"m11":${m11}${more}`)}})`;
    const before = state(Ledgers, { L1: ledger(measure('Press', '2026-10-05T00:00:00.000:2.0')) });
    const changed = state(Ledgers, { L1: ledger(measure('Press', '2026-10-05T00:00:00.000:3.0, 2026-10-06T00:00:00.000:1.0')) });
    const removed = state(Ledgers, { L1: ledger(measure('Press', '2026-10-06T00:00:00.000:1.0')) });
    const deeper = state(Ledgers, { L1: ledger(measure('Press', '2026-10-06T00:00:00.000:1.0'), `, "m12":${measure('Folder', '', `"m121":${measure('Belt', '2026-10-07T00:00:00.000:5.0')}`)}`) });
    maintainedIsRebuilt(rec, index, before, changed, 'a reading changed and one added');
    maintainedIsRebuilt(rec, index, changed, removed, 'a reading removed');
    maintainedIsRebuilt(rec, index, removed, deeper, 'a measure added beneath another');
  });

  it('a collection replaced whole, and every row inserted from none and deleted to none', () => {
    const rec = machines();
    const index = machinesInTime(rec);
    const one = state(Machines, { 'M-7': machine({ 'j-1': job(OCT_2, OCT_2_NIGHT), 'j-2': job('2026-10-12T06:00:00.000') }) });
    const other = state(Machines, { 'M-7': machine({ 'j-8': job('2026-12-12T06:00:00.000'), 'j-9': job('2027-01-12T06:00:00.000') }) });
    maintainedIsRebuilt(rec, index, one, other, 'the jobs replaced');
    maintainedIsRebuilt(rec, index, state(Machines, {}), one, 'inserted from none');
    maintainedIsRebuilt(rec, index, one, state(Machines, {}), 'deleted to none');
  });
});

// ── A write by its patch ─────────────────────────────────────────────────────

/**
 * What an index's write by its patch makes of a row: `whole` where it cannot
 * say what the patch touched, or the entries it compares, before and after.
 */
function byPatch(index: RecordIndexDef, key: string, held: unknown, next: unknown, patch?: unknown): variant<string, unknown> {
  const { keyType, rowType } = entryOf(index.record);
  const nested = index.nested;
  if (nested === undefined) throw new Error(`'${index.name}' is no nested series index`);
  const entriesType = DictType(index.keyType, index.valueType);
  const run = East.compile(functionAt(nested.byPatch, [keyType, rowType, rowType, patchTypeOf(rowType)], NestedPatchedType(entriesType)), []);
  const sent = patch ?? East.compile(East.patchesFor(rowType).diff, [])(held as never, next as never);
  return run(key, held, next, sent) as variant<string, unknown>;
}

/** Asserts a write by its patch compared the entries expected, before and after, each Dict written as East prints one. */
function assertCompared(index: RecordIndexDef, compared: variant<string, unknown>, before: string, after: string): void {
  assert.equal(compared.type, 'changed', 'by the patch');
  const both = compared.value as { before: unknown; after: unknown };
  const entriesType = DictType(index.keyType, index.valueType);
  assertEast(entriesType, both.before, parsed(entriesType, before), 'the entries before');
  assertEast(entriesType, both.after, parsed(entriesType, after), 'the entries after');
}

describe('index.nestedSeries — a write by its patch', () => {
  const OCT_2 = '2026-10-02T06:00:00.000';
  const OCT_2_NIGHT = '2026-10-02T14:00:00.000';
  const NOV_3 = '2026-11-03T06:00:00.000';
  const NOV_3_NIGHT = '2026-11-03T14:00:00.000';

  it('compares only the items the patch names, and the totals of the tiles they touch', () => {
    const index = machinesInTime(machines());
    const others = { 'j-2': job('2026-10-12T06:00:00.000'), 'j-3': job('2026-12-01T06:00:00.000') };
    const load = { '2026-10-05T00:00:00.000': 0.82 };
    const held = parsed(Machine, machine({ 'j-1': job(OCT_2, OCT_2_NIGHT), ...others }, load));
    const next = parsed(Machine, machine({ 'j-1': job(NOV_3, NOV_3_NIGHT), ...others }, load));
    assertCompared(index, byPatch(index, 'M-7', held, next), `{
      (collection=.step (key="jobs", rest=.end), row="M-7", path=.end, run=.items, level=.week, tile=2026-09-28T00:00:00.000, item=.id .jobs "j-1"):
        .item .jobs ${job(OCT_2, OCT_2_NIGHT)},
      (collection=.step (key="jobs", rest=.end), row="M-7", path=.end, run=.totals, level=.month, tile=2026-10-01T00:00:00.000, item=.none):
        .totals (count=2, ms=28800000, values=.none, byKey=.none)
    }`, `{
      (collection=.step (key="jobs", rest=.end), row="M-7", path=.end, run=.items, level=.week, tile=2026-11-02T00:00:00.000, item=.id .jobs "j-1"):
        .item .jobs ${job(NOV_3, NOV_3_NIGHT)},
      (collection=.step (key="jobs", rest=.end), row="M-7", path=.end, run=.totals, level=.month, tile=2026-10-01T00:00:00.000, item=.none):
        .totals (count=1, ms=0, values=.none, byKey=.none),
      (collection=.step (key="jobs", rest=.end), row="M-7", path=.end, run=.totals, level=.month, tile=2026-11-01T00:00:00.000, item=.none):
        .totals (count=1, ms=28800000, values=.none, byKey=.none)
    }`);
  });

  it('compares a member\'s value, its members\' totals of its month and its hall\'s subtotals, and no other member\'s value', () => {
    const index = hallsInTime(halls());
    const hall = (load: string) => parsed(Hall,
      `(name="Hall 1", site="North", members={"m-3":(name="Ada", load={2026-10-05T00:00:00.000:${load}}), "m-4":(name="Bo", load={2026-10-05T00:00:00.000:0.6})})`);
    const member = '(collection=.step (key="members", rest=.step (key="load", rest=.end)), row="H1", path=.step (key=.members "m-3", rest=.end)';
    const other = '(collection=.step (key="members", rest=.step (key="load", rest=.end)), row="H1", path=.step (key=.members "m-4", rest=.end)';
    const parent = '(collection=.step (key="members", rest=.step (key="load", rest=.end)), row="H1", path=.end, run=.subtotals (fold=.mean, aggregate=.mean)';
    const entries = (load: number) => `{
      ${member}, run=.items, level=.day, tile=2026-10-05T00:00:00.000, item=.at 2026-10-05T00:00:00.000): .item .members .load ${load},
      ${member}, run=.totals, level=.month, tile=2026-10-01T00:00:00.000, item=.none):
        .totals (count=1, ms=0, values=.some (sum=${load}, min=${load}, max=${load}, last=${load}), byKey=.none),
      ${other}, run=.totals, level=.month, tile=2026-10-01T00:00:00.000, item=.none):
        .totals (count=1, ms=0, values=.some (sum=0.6, min=0.6, max=0.6, last=0.6), byKey=.none),
      ${parent}, level=.day, tile=2026-10-05T00:00:00.000, item=.none): .subtotal ${(load + 0.6) / 2},
      ${parent}, level=.week, tile=2026-10-05T00:00:00.000, item=.none): .subtotal ${(load + 0.6) / 2},
      ${parent}, level=.month, tile=2026-10-01T00:00:00.000, item=.none): .subtotal ${(load + 0.6) / 2},
      ${parent}, level=.quarter, tile=2026-10-01T00:00:00.000, item=.none): .subtotal ${(load + 0.6) / 2},
      ${parent}, level=.year, tile=2026-01-01T00:00:00.000, item=.none): .subtotal ${(load + 0.6) / 2}
    }`;
    assertCompared(index, byPatch(index, 'H1', hall('0.82'), hall('0.7')), entries(0.82), entries(0.7));
  });

  it('compares its hall\'s subtotals only at the tiles of each level the member\'s value is in, never another month\'s', () => {
    const index = hallsInTime(halls());
    const OCT_5 = '2026-10-05T00:00:00.000';
    const NOV_9 = '2026-11-09T00:00:00.000';
    const hall = (load: string) => parsed(Hall, `(name="Hall 1", site="North", members={` +
      `"m-3":(name="Ada", load={${OCT_5}:${load}, ${NOV_9}:0.5}), "m-4":(name="Bo", load={${OCT_5}:0.6, ${NOV_9}:0.4})})`);
    const member = '(collection=.step (key="members", rest=.step (key="load", rest=.end)), row="H1", path=.step (key=.members "m-3", rest=.end)';
    const other = '(collection=.step (key="members", rest=.step (key="load", rest=.end)), row="H1", path=.step (key=.members "m-4", rest=.end)';
    const parent = '(collection=.step (key="members", rest=.step (key="load", rest=.end)), row="H1", path=.end, run=.subtotals (fold=.mean, aggregate=.mean)';
    // October 5's day, week and month hold the two members' values that day; its quarter and its year hold November's too.
    const entries = (load: number) => `{
      ${member}, run=.items, level=.day, tile=${OCT_5}, item=.at ${OCT_5}): .item .members .load ${load},
      ${member}, run=.totals, level=.month, tile=2026-10-01T00:00:00.000, item=.none):
        .totals (count=1, ms=0, values=.some (sum=${load}, min=${load}, max=${load}, last=${load}), byKey=.none),
      ${other}, run=.totals, level=.month, tile=2026-10-01T00:00:00.000, item=.none):
        .totals (count=1, ms=0, values=.some (sum=0.6, min=0.6, max=0.6, last=0.6), byKey=.none),
      ${parent}, level=.day, tile=${OCT_5}, item=.none): .subtotal ${(load + 0.6) / 2},
      ${parent}, level=.week, tile=${OCT_5}, item=.none): .subtotal ${(load + 0.6) / 2},
      ${parent}, level=.month, tile=2026-10-01T00:00:00.000, item=.none): .subtotal ${(load + 0.6) / 2},
      ${parent}, level=.quarter, tile=2026-10-01T00:00:00.000, item=.none): .subtotal ${((load + 0.5) / 2 + 0.5) / 2},
      ${parent}, level=.year, tile=2026-01-01T00:00:00.000, item=.none): .subtotal ${((load + 0.5) / 2 + 0.5) / 2}
    }`;
    assertCompared(index, byPatch(index, 'H1', hall('0.82'), hall('0.7')), entries(0.82), entries(0.7));
  });

  it('compares a child row inserted whole, beside what else its patch names', () => {
    const index = assembliesInTime(assemblies());
    const held = parsed(Assembly, `(name="Assembly 1", parts={"p1":(name="p1", jobs={"j-1":${job(OCT_2, OCT_2_NIGHT)}}, parts={:})})`);
    const next = parsed(Assembly, `(name="Assembly 1", parts={"p1":(name="p1", jobs={"j-1":${job(OCT_2, OCT_2_NIGHT)}}, parts={:}), ` +
      `"p2":(name="p2", jobs={:}, parts={"p2.1":(name="p2.1", jobs={"j-7":${job(NOV_3, NOV_3_NIGHT)}}, parts={:})})})`);
    const compared = byPatch(index, 'A-1', held, next);
    assert.equal(compared.type, 'changed', 'by the patch');
    const both = compared.value as { before: SortedMap<unknown, unknown>; after: SortedMap<unknown, unknown> };
    const jobsOf = (all: SortedMap<unknown, unknown>) => [...all.keys()].flatMap((key) => {
      const item = (key as { item: variant<string, unknown> }).item;
      return item.type === 'none' ? [] : [printFor(index.keyType)(key as never)];
    });
    assert.deepEqual(jobsOf(both.before), [], 'no item compared before: p1\'s j-1 is not touched');
    const after = jobsOf(both.after);
    assert.equal(after.length, 3, `j-7 under p2.1, and under p2 and the row in the subtree: ${after.join('; ')}`);
    assert.ok(after.every((key) => key.includes('"j-7"')), 'only j-7');
  });

  it('leaves the row to be compared whole where a replace is on the way, as a recursive child row\'s change always is', () => {
    const machinesIndex = machinesInTime(machines());
    const one = parsed(Machine, machine({ 'j-1': job(OCT_2, OCT_2_NIGHT) }));
    const other = parsed(Machine, machine({ 'j-2': job(NOV_3, NOV_3_NIGHT) }));
    assert.equal(byPatch(machinesIndex, 'M-7', one, other, variant('replace', { before: one, after: other })).type, 'whole', 'the row replaced');
    assert.equal(byPatch(machinesIndex, 'M-7', one, other).type, 'whole', 'its jobs replaced, none of their keys kept');
    const assembliesIndex = assembliesInTime(assemblies());
    const assembly = (start: string, end: string) =>
      parsed(Assembly, `(name="Assembly 1", parts={"p1":(name="p1", jobs={:}, parts={"p1.2":(name="p1.2", jobs={"j-9":${job(start, end)}}, parts={:})})})`);
    assert.equal(byPatch(assembliesIndex, 'A-1', assembly(OCT_2, OCT_2_NIGHT), assembly(NOV_3, NOV_3_NIGHT)).type, 'whole',
      'a part\'s job moved: East patches a part only whole');
  });

  it('compares nothing where the patch names none of what the index files', () => {
    const index = machinesInTime(machines());
    const jobs = { 'j-1': job(OCT_2, OCT_2_NIGHT) };
    assertCompared(index, byPatch(index, 'M-7', parsed(Machine, machine(jobs)), parsed(Machine, machine(jobs, {}, 'down'))), '{:}', '{:}');
  });
});

// ── Its span through a write (#1739) ─────────────────────────────────────────

/** A nested series index's span: the record's totals, beside it. */
function spanOf(index: RecordIndexDef): RecordIndexDef {
  if (index.nested === undefined) throw new Error(`'${index.name}' is no nested series index`);
  return index.nested.span;
}

/** A span's totals as its build sums them: each row's tiles, equal keys folded by the span's own merge. */
function spanTotals(span: RecordIndexDef, recordType: EastType, rows: unknown): SortedMap<unknown, RecordSummaryTotals> {
  const merge = summaryMergeProgram(span).compile([]) as (entry: unknown, a: RecordSummaryTotals, b: RecordSummaryTotals) => RecordSummaryTotals;
  const totals = new SortedMap<unknown, RecordSummaryTotals>(undefined, compareFor(StructType({ ik: span.keyType, k: NullType })) as never);
  for (const [entry, add] of emitted(span, recordType, rows)) {
    const held = totals.get(entry);
    totals.set(entry, held === undefined ? add as RecordSummaryTotals : merge(entry, held, add as RecordSummaryTotals));
  }
  return totals;
}

/**
 * Asserts a write keeps a nested series index's span as a rebuild sums it:
 * the write's changes, added to the totals held, are the totals a rebuild
 * sums, byte for byte — a total never below none, and a tile nothing touches
 * let go; and the same write with each row it updates replaced whole, which
 * the span reads whole, gives the same changes — and returns them, each its
 * key and what it adds as East prints them.
 */
function spanKeptIsRebuilt(rec: RecordDef, index: RecordIndexDef, before: unknown, after: unknown, what: string): string[] {
  const patch = rec.mutations.patch;
  if (patch === undefined) throw new Error(`record '${rec.name}' declares no patch for a write to go through`);
  const assembled = package_('nested', '1.0.0', rec).records[rec.name]!;
  const span = spanOf(index);
  const entryType = StructType({ ik: span.keyType, k: NullType });
  const collection = DictType(entryType, RecordSummaryTotalsType);
  const addsOf = (sent: unknown) => new SortedMap(written(assembled, patch, before, sent)
    .filter((change) => change.target === span.name).map((change) => [change.key, change.op]) as never, compareFor(entryType));
  const adds = addsOf(diffOf(rec, before, after)) as SortedMap<unknown, RecordSummaryOp>;
  const sameInteger = equalFor(IntegerType);
  const integerOrder = compareFor(IntegerType);
  const maintained = spanTotals(span, rec.type, before);
  for (const [key, add] of adds) {
    assert.equal(add.type, 'add', `${what}: every op adds to a total`);
    assert.ok(!(sameInteger(add.value.count, 0n) && sameInteger(add.value.ms, 0n)), `${what}: no change by nothing`);
    const held = maintained.get(key);
    const count = (held?.count ?? 0n) + add.value.count;
    const ms = (held?.ms ?? 0n) + add.value.ms;
    assert.ok(integerOrder(count, 0n) >= 0 && integerOrder(ms, 0n) >= 0, `${what}: a total never falls below none`);
    if (sameInteger(count, 0n)) {
      assert.ok(sameInteger(ms, 0n), `${what}: a tile nothing touches covers no time`);
      maintained.delete(key);
    } else {
      maintained.set(key, { count, ms });
    }
  }
  const encode = encodeBeast2PagedFor(collection);
  assert.deepEqual(encode(maintained as never), encode(spanTotals(span, rec.type, after) as never), `${what}: the totals held plus the write's changes are the rebuild's`);
  const print = printFor(DictType(entryType, RecordSummaryOpType));
  assert.equal(print(addsOf(replacingRows(rec, before, after)) as never), print(adds as never), `${what}: by the patch, the changes its rows read whole give`);
  const printKey = printFor(span.keyType);
  const printTotals = printFor(RecordSummaryTotalsType);
  return [...adds].map(([key, add]) => `${printKey((key as { ik: never }).ik)}: ${printTotals(add.value)}`);
}

/** What a row's patch touched of it, as its index's span is kept by ({@link NestedTouchedType}); the patch East's own diff where none is given. */
function touchedOf(index: RecordIndexDef, held: unknown, next: unknown, patch?: unknown): variant<string, unknown> {
  const { rowType } = entryOf(index.record);
  const span = spanOf(index).span;
  if (span === undefined) throw new Error(`'${index.name}' keeps no span`);
  const walk = East.compile(functionAt(span.touched, [rowType, rowType, patchTypeOf(rowType)], NestedTouchedType(rowType)), []);
  const sent = patch ?? East.compile(East.patchesFor(rowType).diff, [])(held as never, next as never);
  return walk(held, next, sent) as variant<string, unknown>;
}

describe('index.nestedSeries — its span, through a write and a rebuild (#1739)', () => {
  const OCT_2 = '2026-10-02T06:00:00.000';
  const OCT_2_NIGHT = '2026-10-02T14:00:00.000';
  const NOV_3 = '2026-11-03T06:00:00.000';
  const NOV_3_NIGHT = '2026-11-03T14:00:00.000';
  const JOBS = '(collection=.step (key="jobs", rest=.end)';
  const LOAD = '(collection=.step (key="load", rest=.end)';
  // Jobs no write here touches: a row's patch names the job it moves beside them.
  const others = { 'j-7': job('2026-08-03T06:00:00.000', '2026-08-04T06:00:00.000'), 'j-8': job('2026-12-07T06:00:00.000') };

  it('reads of a row only what its patch names: the row before and after holding those items alone, a child row inserted whole', () => {
    const index = machinesInTime(machines());
    const load = { '2026-10-05T00:00:00.000': 0.82 };
    const held = parsed(Machine, machine({ 'j-1': job(OCT_2, OCT_2_NIGHT), ...others }, load));
    const next = parsed(Machine, machine({ 'j-1': job(NOV_3, NOV_3_NIGHT), ...others }, load));
    const moved = touchedOf(index, held, next);
    assert.equal(moved.type, 'touched', 'a job moved');
    const rows = moved.value as { held: unknown; next: unknown };
    assertEast(Machine, rows.held, parsed(Machine, machine({ 'j-1': job(OCT_2, OCT_2_NIGHT) })), 'the machine before, holding the job moved alone');
    assertEast(Machine, rows.next, parsed(Machine, machine({ 'j-1': job(NOV_3, NOV_3_NIGHT) })), 'the machine after, holding it alone');

    // A change of what the index files nothing of: both rows holding none of their collections.
    const stopped = touchedOf(index, held, parsed(Machine, machine({ 'j-1': job(OCT_2, OCT_2_NIGHT), ...others }, load, 'down')));
    assert.equal(stopped.type, 'touched', 'its status changed');
    const neither = stopped.value as { held: unknown; next: unknown };
    assertEast(Machine, neither.held, parsed(Machine, machine({})), 'the machine before, holding nothing');
    assertEast(Machine, neither.next, parsed(Machine, machine({}, {}, 'down')), 'the machine after, holding nothing');

    // Child rows: one updated holds what its own patch names, one inserted is whole, one untouched is not there.
    const hallsIndex = hallsInTime(halls());
    const hall = (members: string) => parsed(Hall, `(name="Hall 1", site="North", members={${members}})`);
    const ADA = (load: string) => `"m-3":(name="Ada", load={2026-10-05T00:00:00.000:${load}, 2026-10-06T00:00:00.000:0.4})`;
    const BO = '"m-4":(name="Bo", load={2026-10-05T00:00:00.000:0.6})';
    const CY = '"m-9":(name="Cy", load={2026-11-05T00:00:00.000:0.2})';
    const crewed = touchedOf(hallsIndex, hall(`${ADA('0.82')}, ${BO}`), hall(`${ADA('0.7')}, ${BO}, ${CY}`));
    assert.equal(crewed.type, 'touched', 'a member\'s load changed, and a member added');
    const halves = crewed.value as { held: unknown; next: unknown };
    assertEast(Hall, halves.held, hall('"m-3":(name="Ada", load={2026-10-05T00:00:00.000:0.82})'), 'the hall before: the load changed, as it was');
    assertEast(Hall, halves.next, hall(`"m-3":(name="Ada", load={2026-10-05T00:00:00.000:0.7}), ${CY}`), 'the hall after: the load as it is, and the member added');
  });

  it('leaves a row to be read whole where a replace is on the way, as a recursive child row\'s change always is', () => {
    const index = machinesInTime(machines());
    const one = parsed(Machine, machine({ 'j-1': job(OCT_2, OCT_2_NIGHT) }));
    const other = parsed(Machine, machine({ 'j-2': job(NOV_3, NOV_3_NIGHT) }));
    assert.equal(touchedOf(index, one, other, variant('replace', { before: one, after: other })).type, 'replaced', 'the row replaced');
    assert.equal(touchedOf(index, one, other).type, 'replaced', 'its jobs replaced, none of their keys kept');
    const assembly = (start: string, end: string) =>
      parsed(Assembly, `(name="Assembly 1", parts={"p1":(name="p1", jobs={:}, parts={"p1.2":(name="p1.2", jobs={"j-9":${job(start, end)}}, parts={:})})})`);
    assert.equal(touchedOf(assembliesInTime(assemblies()), assembly(OCT_2, OCT_2_NIGHT), assembly(NOV_3, NOV_3_NIGHT)).type, 'replaced',
      'a part\'s job moved: East patches a part only whole');
  });

  it('a job moved within its month changes no total', () => {
    const rec = machines();
    const before = state(Machines, { 'M-7': machine({ 'j-1': job(OCT_2, OCT_2_NIGHT), ...others }) });
    const after = state(Machines, { 'M-7': machine({ 'j-1': job('2026-10-03T06:00:00.000', '2026-10-03T14:00:00.000'), ...others }) });
    assert.deepEqual(spanKeptIsRebuilt(rec, machinesInTime(rec), before, after, 'moved within its month'), []);
  });

  it('a job moved into November: October\'s total and November\'s changed — their quarter\'s and their year\'s, which it never left, not at all', () => {
    const rec = machines();
    const before = state(Machines, { 'M-7': machine({ 'j-1': job(OCT_2, OCT_2_NIGHT), ...others }) });
    const after = state(Machines, { 'M-7': machine({ 'j-1': job(NOV_3, NOV_3_NIGHT), ...others }) });
    assert.deepEqual(spanKeptIsRebuilt(rec, machinesInTime(rec), before, after, 'moved into November'), [
      `${JOBS}, level=.month, tile=2026-10-01T00:00:00.000): (count=-1, ms=-28800000)`,
      `${JOBS}, level=.month, tile=2026-11-01T00:00:00.000): (count=1, ms=28800000)`,
    ]);
  });

  it('a job stretched from 8 hours to 40 days: the time it covers added to each period it was in, and November counting it', () => {
    const rec = machines();
    const before = state(Machines, { 'M-7': machine({ 'j-1': job(OCT_2, OCT_2_NIGHT), ...others }) });
    const after = state(Machines, { 'M-7': machine({ 'j-1': job(OCT_2, '2026-11-11T06:00:00.000'), ...others }) });
    // 714 hours of October in place of 8, 246 of November, and 960 of the quarter and the year in place of 8.
    assert.deepEqual(spanKeptIsRebuilt(rec, machinesInTime(rec), before, after, 'stretched to 40 days'), [
      `${JOBS}, level=.month, tile=2026-10-01T00:00:00.000): (count=0, ms=2541600000)`,
      `${JOBS}, level=.month, tile=2026-11-01T00:00:00.000): (count=1, ms=885600000)`,
      `${JOBS}, level=.quarter, tile=2026-10-01T00:00:00.000): (count=0, ms=3427200000)`,
      `${JOBS}, level=.year, tile=2026-01-01T00:00:00.000): (count=0, ms=3427200000)`,
    ]);
  });

  it('a job moved from M-7 to M-9 changes no total: what one row took away the other gives', () => {
    const rec = machines();
    const before = state(Machines, { 'M-7': machine({ 'j-1': job(OCT_2, OCT_2_NIGHT), ...others }), 'M-9': machine({}) });
    const after = state(Machines, { 'M-7': machine(others), 'M-9': machine({ 'j-1': job(OCT_2, OCT_2_NIGHT) }) });
    assert.deepEqual(spanKeptIsRebuilt(rec, machinesInTime(rec), before, after, 'moved to another machine'), []);
  });

  it('a day\'s load changed changes no total, and a day\'s load added is counted in each period', () => {
    const rec = machines();
    const jobs = { 'j-1': job(OCT_2, OCT_2_NIGHT) };
    const before = state(Machines, { 'M-7': machine(jobs, { '2026-10-05T00:00:00.000': 0.82, '2026-10-06T00:00:00.000': 0.5 }) });
    const changed = state(Machines, { 'M-7': machine(jobs, { '2026-10-05T00:00:00.000': 0.9, '2026-10-06T00:00:00.000': 0.5 }) });
    const added = state(Machines, { 'M-7': machine(jobs, { '2026-10-05T00:00:00.000': 0.9, '2026-10-06T00:00:00.000': 0.5, '2026-11-09T00:00:00.000': 0.4 }) });
    assert.deepEqual(spanKeptIsRebuilt(rec, machinesInTime(rec), before, changed, 'a load changed'), []);
    assert.deepEqual(spanKeptIsRebuilt(rec, machinesInTime(rec), changed, added, 'a load added'), [
      `${LOAD}, level=.month, tile=2026-11-01T00:00:00.000): (count=1, ms=0)`,
      `${LOAD}, level=.quarter, tile=2026-10-01T00:00:00.000): (count=1, ms=0)`,
      `${LOAD}, level=.year, tile=2026-01-01T00:00:00.000): (count=1, ms=0)`,
    ]);
  });

  it('a machine deleted: what its items and values gave each period, taken away; its status changed: nothing', () => {
    const rec = machines();
    const kept = machine({ 'j-5': job('2026-09-01T00:00:00.000', '2026-09-30T00:00:00.000') });
    const before = state(Machines, { 'M-7': machine({ 'j-1': job(OCT_2, OCT_2_NIGHT) }, { '2026-10-05T00:00:00.000': 0.82 }), 'M-8': kept });
    assert.deepEqual(spanKeptIsRebuilt(rec, machinesInTime(rec), before, state(Machines, { 'M-8': kept }), 'a machine deleted'), [
      `${JOBS}, level=.month, tile=2026-10-01T00:00:00.000): (count=-1, ms=-28800000)`,
      `${JOBS}, level=.quarter, tile=2026-10-01T00:00:00.000): (count=-1, ms=-28800000)`,
      `${JOBS}, level=.year, tile=2026-01-01T00:00:00.000): (count=-1, ms=-28800000)`,
      `${LOAD}, level=.month, tile=2026-10-01T00:00:00.000): (count=-1, ms=0)`,
      `${LOAD}, level=.quarter, tile=2026-10-01T00:00:00.000): (count=-1, ms=0)`,
      `${LOAD}, level=.year, tile=2026-01-01T00:00:00.000): (count=-1, ms=0)`,
    ]);
    const jobs = { 'j-1': job(OCT_2, OCT_2_NIGHT) };
    assert.deepEqual(spanKeptIsRebuilt(rec, machinesInTime(rec), state(Machines, { 'M-7': machine(jobs) }), state(Machines, { 'M-7': machine(jobs, {}, 'down') }), 'status'), []);
  });

  it('at the periods its totals name: a job moved a week on changes its two weeks, and not their quarter', () => {
    const rec = lines();
    const before = state(Machines, { 'L-1': machine({ 'j-1': job(OCT_2, OCT_2_NIGHT), ...others }) });
    const after = state(Machines, { 'L-1': machine({ 'j-1': job('2026-10-09T06:00:00.000', '2026-10-09T14:00:00.000'), ...others }) });
    assert.deepEqual(spanKeptIsRebuilt(rec, linesInTime(rec), before, after, 'moved a week on'), [
      `${JOBS}, level=.week, tile=2026-09-28T00:00:00.000): (count=-1, ms=-28800000)`,
      `${JOBS}, level=.week, tile=2026-10-05T00:00:00.000): (count=1, ms=28800000)`,
    ]);
  });

  it('a job moved to another machine, one inserted and one deleted, a day\'s load changed, a machine replaced and one deleted', () => {
    const rec = machines();
    const before = state(Machines, {
      'M-7': machine({ 'j-1': job(OCT_2, OCT_2_NIGHT), 'j-2': job('2026-10-12T06:00:00.000', '2026-10-14T06:00:00.000') }, { '2026-10-05T00:00:00.000': 0.82 }),
      'M-8': machine({ 'j-5': job('2026-09-01T00:00:00.000', '2026-09-30T00:00:00.000') }),
      'M-9': machine({}),
    });
    const after = state(Machines, {
      'M-7': machine({ 'j-3': job('2026-10-20T06:00:00.000') }, { '2026-10-05T00:00:00.000': 0.9 }),
      'M-9': machine({ 'j-1': job(OCT_2, OCT_2_NIGHT) }, { '2026-12-01T00:00:00.000': 0.4 }, 'down'),
    });
    assert.ok(spanKeptIsRebuilt(rec, machinesInTime(rec), before, after, 'moved, inserted, deleted, changed, replaced').length > 0);
  });

  it('a member\'s load changed, a member added and one removed; a part\'s job moved, which its row is read whole for; a measure added beneath another', () => {
    const hallsRec = halls();
    const hall = (members: string) => `(name="Hall 1", site="North", members={${members}})`;
    const crewed = state(Halls, { H1: hall('"m-3":(name="Ada", load={2026-10-05T00:00:00.000:0.82}), "m-4":(name="Bo", load={2026-10-05T00:00:00.000:0.6})') });
    const changed = state(Halls, { H1: hall('"m-3":(name="Ada", load={2026-10-05T00:00:00.000:0.7}), "m-4":(name="Bo", load={2026-10-05T00:00:00.000:0.6})') });
    const moved = state(Halls, { H1: hall('"m-3":(name="Ada", load={2026-10-05T00:00:00.000:0.7}), "m-9":(name="Cy", load={2026-11-05T00:00:00.000:0.2})') });
    const MEMBERS = '(collection=.step (key="members", rest=.step (key="load", rest=.end))';
    assert.deepEqual(spanKeptIsRebuilt(hallsRec, hallsInTime(hallsRec), crewed, changed, 'a load changed'), []);
    // Bo's value in October gone and Cy's in November come: the quarter and the year hold as many as they did.
    assert.deepEqual(spanKeptIsRebuilt(hallsRec, hallsInTime(hallsRec), changed, moved, 'a member added and one removed'), [
      `${MEMBERS}, level=.month, tile=2026-10-01T00:00:00.000): (count=-1, ms=0)`,
      `${MEMBERS}, level=.month, tile=2026-11-01T00:00:00.000): (count=1, ms=0)`,
    ]);

    const assembliesRec = assemblies();
    const assembly = (start: string, end: string) =>
      `(name="Assembly 1", parts={"p1":(name="p1", jobs={:}, parts={"p1.2":(name="p1.2", jobs={"j-9":${job(start, end)}}, parts={:})})})`;
    const PARTS = '(collection=.step (key="parts", rest=.step (key="jobs", rest=.end))';
    assert.deepEqual(spanKeptIsRebuilt(assembliesRec, assembliesInTime(assembliesRec),
      state(Assemblies, { 'A-1': assembly(OCT_2, OCT_2_NIGHT) }), state(Assemblies, { 'A-1': assembly(NOV_3, NOV_3_NIGHT) }), 'a part\'s job moved'), [
      `${PARTS}, level=.month, tile=2026-10-01T00:00:00.000): (count=-1, ms=-28800000)`,
      `${PARTS}, level=.month, tile=2026-11-01T00:00:00.000): (count=1, ms=28800000)`,
    ]);

    const ledgersRec = ledgers();
    const measure = (label: string, readings: string, children = '') =>
      `(label="${label}", readings={${readings === '' ? ':' : readings}}, stock={:}, children={${children === '' ? ':' : children}})`;
    const ledger = (m11: string, more = '') => `(name="Ledger 1", site="North", measures={"m1":${measure('Plant', '', `"m11":${m11}${more}`)}})`;
    const read = state(Ledgers, { L1: ledger(measure('Press', '2026-10-05T00:00:00.000:2.0')) });
    const deeper = state(Ledgers, { L1: ledger(measure('Press', '2026-10-06T00:00:00.000:1.0'), `, "m12":${measure('Folder', '', `"m121":${measure('Belt', '2026-11-07T00:00:00.000:5.0')}`)}`) });
    assert.ok(spanKeptIsRebuilt(ledgersRec, ledgersInTime(ledgersRec), read, deeper, 'a reading moved a day, and a measure added beneath another').length > 0);
  });

  it('a collection replaced whole, and every row inserted from none and deleted to none', () => {
    const rec = machines();
    const index = machinesInTime(rec);
    const one = state(Machines, { 'M-7': machine({ 'j-1': job(OCT_2, OCT_2_NIGHT), 'j-2': job('2026-10-12T06:00:00.000') }) });
    const other = state(Machines, { 'M-7': machine({ 'j-8': job('2026-12-12T06:00:00.000'), 'j-9': job('2027-01-12T06:00:00.000') }) });
    assert.ok(spanKeptIsRebuilt(rec, index, one, other, 'the jobs replaced').length > 0);
    assert.ok(spanKeptIsRebuilt(rec, index, state(Machines, {}), one, 'inserted from none').length > 0);
    assert.ok(spanKeptIsRebuilt(rec, index, one, state(Machines, {}), 'deleted to none').length > 0);
  });
});

// ── Its programs ─────────────────────────────────────────────────────────────

const encodeIR = encodeBeast2For(IRType);

/**
 * A function's IR in a canonical form: every location id zeroed, and every
 * variable and loop label renamed by its first appearance, so one function is
 * alike wherever a program writes it, whatever was built before it.
 */
function canonicalIR(ir: IR): IR {
  const names = new Map<string, string>();
  const labels = new Map<string, string>();
  const renamed = (seen: Map<string, string>, prefix: string, held: unknown): unknown => {
    if (held === null || typeof held !== 'object') return held;
    const named = held as Record<string, unknown>;
    const name = named['name'];
    if (typeof name !== 'string') return held;
    if (!seen.has(name)) seen.set(name, `${prefix}${seen.size}`);
    return { ...named, name: seen.get(name) };
  };
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (node === null || typeof node !== 'object') return node;
    const proto = Object.getPrototypeOf(node);
    if (proto !== Object.prototype && proto !== null) return node;
    const out: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(node)) {
      out[field] = field === 'loc_id' ? 0n
        : (field === 'type' && typeof value === 'object') || field === 'type_parameters' ? value
          : field === 'label' ? renamed(labels, 'l', walk(value))
            : walk(value);
    }
    if (out['type'] === 'Variable') out['value'] = renamed(names, 'v', out['value']);
    return out;
  };
  return walk(ir) as IR;
}

/** A function's fingerprint: the SHA-256 of its IR in canonical form, hex. */
function fingerprint(ir: IR): string {
  return createHash('sha256').update(encodeIR(canonicalIR(ir))).digest('hex');
}

/** How many nodes an IR holds. */
function nodesOf(ir: IR): number {
  let nodes = 0;
  walkIR(ir, () => { nodes += 1; });
  return nodes;
}

/** A nested series index's programs, each's IR: a row's entries, a write's by its patch, the fill, the lean row and the span. */
function programsOf(index: RecordIndexDef): Readonly<Record<'entries' | 'byPatch' | 'fill' | 'lean' | 'span', IR>> {
  const nested = index.nested!;
  return {
    entries: bundleOf(index.keyFn).ir, byPatch: bundleOf(nested.byPatch).ir, fill: bundleOf(nested.fill).ir, lean: bundleOf(nested.lean).ir,
    span: bundleOf(nested.span.keyFn).ir,
  };
}

/** The functions of 50 nodes or more a program writes more than once, in words. */
function repeated(program: IR): string[] {
  const seen = new Map<string, { nodes: number; copies: number }>();
  walkIR(program, (node) => {
    if (node.type !== 'Function') return;
    const nodes = nodesOf(node);
    if (nodes < 50) return;
    const key = fingerprint(node);
    const at = seen.get(key) ?? { nodes, copies: 0 };
    at.copies += 1;
    seen.set(key, at);
  });
  return [...seen.values()].filter((at) => at.copies > 1).map((at) => `${at.copies} copies of a function of ${at.nodes} nodes`);
}

/** How many times a program writes a function. */
function copiesIn(program: IR, fn: { toIR(): { ir: IR } }): number {
  const key = fingerprint(fn.toIR().ir);
  let copies = 0;
  walkIR(program, (node) => {
    if (node.type === 'Function' && fingerprint(node) === key) copies += 1;
  });
  return copies;
}

describe('index.nestedSeries — its programs', () => {
  it('write each function once: none of 50 nodes or more twice in a row\'s entries, a write\'s, the fill, the lean row or the span', () => {
    const declared: ReadonlyArray<readonly [string, RecordIndexDef]> = [
      ['machines', machinesInTime(machines())],
      ['halls', hallsInTime(halls())],
      ['assemblies', assembliesInTime(assemblies())],
      ['ledgers', ledgersInTime(ledgers())],
      // Totals kept at more than one period (#1739): a period more is no function written again.
      ['lines', linesInTime(lines())],
      ['works', worksInTime(works())],
    ];
    for (const [name, index] of declared) {
      for (const [program, fn] of Object.entries(programsOf(index))) {
        assert.deepEqual(repeated(fn), [], `the ${name}' ${program}`);
      }
    }
  });

  it('hold each function their collections call once, and none they do not: no sharing out without a summary or items, no filing in a span', () => {
    const machinesPrograms = programsOf(machinesInTime(machines()));
    for (const program of ['entries', 'byPatch'] as const) {
      assert.equal(copiesIn(machinesPrograms[program], TILE_FNS.placedFilingsOver), 1, `the machines' ${program} file their five collections by one function`);
      assert.equal(copiesIn(machinesPrograms[program], TILE_FNS.placedSharesOver), 1, `the machines' ${program} share their three of items out by one`);
    }
    assert.equal(copiesIn(machinesPrograms.span, TILE_FNS.placedSharesOver), 1, 'the machines\' span shares their items out over each period by one function');
    assert.equal(copiesIn(machinesPrograms.span, TILE_FNS.placedFilingsOver), 0, 'the machines\' span files nothing');
    const linesPrograms = programsOf(linesInTime(lines()));
    for (const program of ['entries', 'byPatch', 'span'] as const) {
      assert.equal(copiesIn(linesPrograms[program], TILE_FNS.placedSharesOver), 1, `the lines' ${program} share their jobs out over each period they name by one function`);
    }
    const ledgersPrograms = programsOf(ledgersInTime(ledgers()));
    for (const program of ['entries', 'byPatch', 'span'] as const) {
      assert.equal(copiesIn(ledgersPrograms[program], TILE_FNS.placedSharesOver), 0, `the ledgers' ${program}: values, and no summary, so nothing shared out`);
    }
  });
});

describe('index.nestedSeries — keyed dict values summary totals (#1983)', () => {
  const Breakdown = StructType({
    name: StringType,
    mix: DictType(DateTimeType, DictType(StringType, FloatType)),
    counts: DictType(DateTimeType, DictType(StringType, IntegerType)),
  });
  const Breakdowns = DictType(StringType, Breakdown);
  const breakdowns = () => record('breakdowns', Breakdowns, {
    initial: new Map(),
    indexes: (index) => ({
      in_time: index.nestedSeries({
        collections: {
          mix: index.nestedSeries.values(),
          counts: index.nestedSeries.values(),
        },
        tile: 'day',
        summary: ['week', 'month'],
      }),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
  });

  it('aggregates Dict<String, Float> and Dict<String, Integer> values per key across summary tiles, tracking count, positive, min, max, last and atLast', () => {
    const rec = breakdowns();
    const def = rec.indexes.in_time;
    const row = parsed(Breakdown, '(name="Zone A", mix={' +
      '2026-10-05T00:00:00.000:{"a":2.0, "b":1.0}, ' +
      '2026-10-06T00:00:00.000:{"a":4.0, "b":0.0}, ' +
      '2026-10-12T00:00:00.000:{"a":6.0, "c":3.0}' +
      '}, counts={' +
      '2026-10-05T00:00:00.000:{"x":2, "y":0}, ' +
      '2026-10-06T00:00:00.000:{"x":5}' +
      '})');
    const all = entries(def, 'Z-1', row);
    const MIX = '(collection=.step (key="mix", rest=.end), row="Z-1", path=.end';
    const COUNTS = '(collection=.step (key="counts", rest=.end), row="Z-1", path=.end';

    assertEntry(def, all, `${MIX}, run=.totals, level=.week, tile=2026-10-05T00:00:00.000, item=.none)`,
      '.totals (count=2, ms=0, values=.none, byKey=.some {' +
      '"a":(count=2, positive=2, sum=6.0, min=2.0, max=4.0, last=4.0, atLast=true), ' +
      '"b":(count=2, positive=1, sum=1.0, min=0.0, max=1.0, last=0.0, atLast=true)})');
    assertEntry(def, all, `${MIX}, run=.totals, level=.month, tile=2026-10-01T00:00:00.000, item=.none)`,
      '.totals (count=3, ms=0, values=.none, byKey=.some {' +
      '"a":(count=3, positive=3, sum=12.0, min=2.0, max=6.0, last=6.0, atLast=true), ' +
      '"b":(count=2, positive=1, sum=1.0, min=0.0, max=1.0, last=0.0, atLast=false), ' +
      '"c":(count=1, positive=1, sum=3.0, min=3.0, max=3.0, last=3.0, atLast=true)})');
    assertEntry(def, all, `${COUNTS}, run=.totals, level=.month, tile=2026-10-01T00:00:00.000, item=.none)`,
      '.totals (count=2, ms=0, values=.none, byKey=.some {' +
      '"x":(count=2, positive=2, sum=7.0, min=2.0, max=5.0, last=5.0, atLast=true), ' +
      '"y":(count=1, positive=0, sum=0.0, min=0.0, max=0.0, last=0.0, atLast=false)})');

    // Program IR deduplication: keyed totals helper bound once in kit across both collections and periods.
    for (const [program, fn] of Object.entries(programsOf(def))) {
      assert.deepEqual(repeated(fn), [], `breakdowns ${program} writes no large function twice`);
    }
  });

  it('maintains keyed dict summary totals incrementally through byPatch identical to full rebuild', () => {
    const rec = breakdowns();
    const def = rec.indexes.in_time;
    const before = parsed(Breakdowns, '{"Z-1":(name="Zone A", mix={2026-10-05T00:00:00.000:{"a":2.0, "b":1.0}, 2026-10-12T00:00:00.000:{"a":6.0}}, counts={:})}');
    const after = parsed(Breakdowns, '{"Z-1":(name="Zone A", mix={2026-10-05T00:00:00.000:{"a":5.0, "c":2.0}, 2026-10-12T00:00:00.000:{"a":6.0}}, counts={2026-10-05T00:00:00.000:{"x":3}})}');
    maintainedIsRebuilt(rec, def, before, after, 'editing one day\'s dict and inserting counts updates week and month byKey totals');

    // Deleting the latest timestamp in a summary tile recomputes last/atLast and drops emptied week tiles.
    const dropLatest = parsed(Breakdowns, '{"Z-1":(name="Zone A", mix={2026-10-05T00:00:00.000:{"a":5.0, "c":2.0}}, counts={2026-10-05T00:00:00.000:{"x":3}})}');
    maintainedIsRebuilt(rec, def, after, dropLatest, 'deleting the last timestamp recomputes last and atLast in month totals');

    // Deleting a whole row's inner values (leaving empty dict) and negative values (`positive` excludes <= 0).
    const withNegAndEmpty = parsed(Breakdowns, '{"Z-1":(name="Zone A", mix={2026-10-05T00:00:00.000:{:}, 2026-10-06T00:00:00.000:{"a":-3.0, "b":4.0}}, counts={:})}');
    maintainedIsRebuilt(rec, def, dropLatest, withNegAndEmpty, 'empty inner dict and negative values maintain byKey totals identically to full rebuild');
    const negEntries = entries(def, 'Z-1', withNegAndEmpty.get('Z-1'));
    const MIX = '(collection=.step (key="mix", rest=.end), row="Z-1", path=.end';
    assertEntry(def, negEntries, `${MIX}, run=.totals, level=.week, tile=2026-10-05T00:00:00.000, item=.none)`,
      '.totals (count=2, ms=0, values=.none, byKey=.some {' +
      '"a":(count=1, positive=0, sum=-3.0, min=-3.0, max=-3.0, last=-3.0, atLast=true), ' +
      '"b":(count=1, positive=1, sum=4.0, min=4.0, max=4.0, last=4.0, atLast=true)})');

    // Deleting the entire entry removes all byKey summary tiles cleanly.
    const emptyRec = parsed(Breakdowns, '{:}');
    maintainedIsRebuilt(rec, def, withNegAndEmpty, emptyRec, 'deleting row removes all keyed dict summary totals');
  });

  it('aggregates keyed dict summary totals across quarter and year summary levels', () => {
    const qy = record('breakdowns_qy', Breakdowns, {
      initial: new Map(),
      indexes: (index) => ({
        in_time: index.nestedSeries({
          collections: { mix: index.nestedSeries.values() },
          tile: 'month',
          summary: ['quarter', 'year'],
        }),
      }),
      mutations: (mutation) => ({ patch: mutation.patch() }),
    });
    const def = qy.indexes.in_time;
    const before = parsed(Breakdowns, '{"Z-1":(name="Zone A", mix={' +
      '2026-07-01T00:00:00.000:{"a":10.0}, ' +
      '2026-08-01T00:00:00.000:{"a":20.0, "b":5.0}, ' +
      '2026-10-01T00:00:00.000:{"a":30.0}}, counts={:})}');
    const all = entries(def, 'Z-1', before.get('Z-1'));
    const MIX = '(collection=.step (key="mix", rest=.end), row="Z-1", path=.end';
    assertEntry(def, all, `${MIX}, run=.totals, level=.quarter, tile=2026-07-01T00:00:00.000, item=.none)`,
      '.totals (count=2, ms=0, values=.none, byKey=.some {' +
      '"a":(count=2, positive=2, sum=30.0, min=10.0, max=20.0, last=20.0, atLast=true), ' +
      '"b":(count=1, positive=1, sum=5.0, min=5.0, max=5.0, last=5.0, atLast=true)})');
    assertEntry(def, all, `${MIX}, run=.totals, level=.year, tile=2026-01-01T00:00:00.000, item=.none)`,
      '.totals (count=3, ms=0, values=.none, byKey=.some {' +
      '"a":(count=3, positive=3, sum=60.0, min=10.0, max=30.0, last=30.0, atLast=true), ' +
      '"b":(count=1, positive=1, sum=5.0, min=5.0, max=5.0, last=5.0, atLast=false)})');
    const after = parsed(Breakdowns, '{"Z-1":(name="Zone A", mix={' +
      '2026-07-01T00:00:00.000:{"a":10.0}, ' +
      '2026-08-01T00:00:00.000:{"a":20.0, "b":5.0}}, counts={:})}');
    maintainedIsRebuilt(qy, def, before, after, 'deleting Q4 entry updates quarter and year byKey totals identically to rebuild');
  });
});
