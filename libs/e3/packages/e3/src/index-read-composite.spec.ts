/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A composite record's indexes, read as a plain record's are (#2059).
 *
 * A composite keeps an index's entries a source at a time, and a body reads
 * the index: every reader of every kind gives, over a composite, the rows it
 * gives over a plain record of the same rows, in the same order — the index's
 * key, then the row's — and its body is in the program once, however many
 * sources there are.
 *
 * A summary's entries, and a span's, stand for the rows of every source and
 * are one collection, which e3 merges as it commits: they are read over a real
 * record beside the others, on every runner, in e3-core's
 * `index-readers-composite.spec.ts`.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ArrayType, DateTimeType, DictType, East, Expr, FloatType, IRType, IntegerType, NullType, OptionType, SetType, SortedMap, SortedSet, StringType, StructType,
  VariantType, compareFor, decodeBeast2For, encodeBeast2For, encodeEastIR, none, printFor, some, variant,
  type EastType, type ValueTypeOf,
} from '@elaraai/east';
import { function_ } from './function.js';
import { index } from './index-input.js';
import type { IndexRead } from './index-read.js';
import { record } from './record.js';
import type { IndexBuilder, IndexDraft } from './record-builders.js';
import { recordComposite } from './record-composite.js';
import { builtIndex } from './record-programs.js';
import { assertEast, at, indexEntries, seededStream } from './test-helpers.js';
import type { FunctionDef, IRBundle, RecordDef } from './types.js';

const ItemType = StructType({ title: StringType, start: OptionType(DateTimeType), end: OptionType(DateTimeType) });
const LoadType = DictType(DateTimeType, FloatType);
const UnitType = StructType({ jobs: DictType(StringType, ItemType), load: LoadType });
/** A row with a field for each kind of index: its site and tags, when it runs, where it stands, its counts, and what it nests. */
const RowType = StructType({
  site: StringType, tags: SetType(StringType), start: OptionType(DateTimeType), end: OptionType(DateTimeType), x: OptionType(FloatType),
  y: OptionType(FloatType), counts: DictType(StringType, IntegerType), jobs: DictType(StringType, ItemType), units: DictType(StringType, UnitType),
});
type Row = ValueTypeOf<typeof RowType>;

/** The sources, in East's order of their names; `idle` holds no row. */
const SOURCES = ['depot', 'idle', 'office', 'works'] as const;
const KeyType = VariantType({ depot: StringType, idle: StringType, office: StringType, works: StringType });
type Key = ValueTypeOf<typeof KeyType>;
const RowsType = DictType(KeyType, RowType);

const DAY = 86_400_000n;
const HOUR = 3_600_000n;
const instant = East.compile(East.function([IntegerType], DateTimeType, (_$, ms) => East.DateTime.fromEpochMilliseconds(ms)), []);
const JAN_5 = East.compile(East.function([DateTimeType], IntegerType, (_$, t) => t.toEpochMilliseconds()), [])(at('2026-01-05T00:00:00.000'));
const SITES = ['S0', 'S1', 'S2', 'S3'];
const byString = compareFor(StringType);
const byInstant = compareFor(DateTimeType);

/** The rows: seeded, so that every source holds rows under each site, tag and time, and no source's run is one stretch of the index's. */
function seededRows(count: number): SortedMap<Key, Row> {
  const draw = seededStream(2059);
  const span = (): Pick<Row, 'start' | 'end'> => {
    if (draw() < 0.1) return { start: none, end: none };
    const start = JAN_5 + BigInt(Math.floor(draw() * 400)) * 6n * HOUR;
    // An hour to forty days, and one in six past a year.
    const length = [1n, 9n, 40n, 216n, 960n, 9600n][Math.floor(draw() * 6)]! * HOUR;
    return { start: some(instant(start)), end: draw() < 0.1 ? none : some(instant(start + length)) };
  };
  const jobs = (): Row['jobs'] => new SortedMap(Array.from({ length: Math.floor(draw() * 4) }, (_, i): [string, ValueTypeOf<typeof ItemType>] =>
    [`j${i}`, { title: `t${i}`, ...span() }]), byString);
  const load = (): ValueTypeOf<typeof LoadType> => new SortedMap(Array.from({ length: Math.floor(draw() * 8) }, (): [Date, number] =>
    [instant(JAN_5 + BigInt(Math.floor(draw() * 60)) * DAY), Math.floor(draw() * 40) / 4]), byInstant);
  const rows = new SortedMap<Key, Row>(undefined, compareFor(KeyType));
  const holding = ['works', 'depot', 'office'] as const;
  for (let n = 0; n < count; n++) {
    const placed = draw() < 0.85;
    rows.set(variant(holding[n % holding.length]!, `k${String(n).padStart(4, '0')}`), {
      site: SITES[Math.floor(draw() * SITES.length)]!,
      tags: new SortedSet(['a', 'b', 'c'].filter(() => draw() < 0.5), byString),
      ...span(),
      x: placed ? some(Math.floor(draw() * 40) / 2) : none,
      y: placed ? some(Math.floor(draw() * 40) / 2) : none,
      counts: new SortedMap(['m0', 'm1', 'm2'].filter(() => draw() < 0.6).map((name): [string, bigint] => [name, BigInt(Math.floor(draw() * 9))]), byString),
      jobs: jobs(),
      units: new SortedMap(['U0', 'U1'].filter(() => draw() < 0.7).map((name): [string, ValueTypeOf<typeof UnitType>] => [name, { jobs: jobs(), load: load() }]), byString),
    });
  }
  // As a store decodes them.
  return decodeBeast2For(RowsType)(encodeBeast2For(RowsType)(rows)) as SortedMap<Key, Row>;
}

const ROWS = seededRows(240);

/** What a record's `indexes` is given, for the rows here. */
type Declared = (index: IndexBuilder<typeof RowsType>) => Record<string, IndexDraft>;

const span = { from: 'start', to: 'end' } as const;

/** Every kind whose entries are a source's own, in the records that may declare them together. */
const DECLARED: Readonly<Record<string, Declared>> = {
  flat: (index) => ({
    by_site: index.on(['site']),
    by_site_tag: index.on(['site', 'tags']),
    by_tag: index.on(['tags']),
    site_key: index.key(East.function([KeyType, RowType], StringType, (_$, _key, row) => row.site), {
      value: East.function([KeyType, RowType], OptionType(DateTimeType), (_$, _key, row) => row.start),
    }),
    tag_keys: index.keys(East.function([KeyType, RowType], SetType(StringType), (_$, _key, row) => row.tags)),
    in_time: index.interval(span),
    in_time_on_site: index.interval({ on: ['site'], ...span }),
    by_area: index.area({ x: 'x', y: 'y', cell: 1.0 }),
    site_weeks: index.flatSeries({ key: 'site', ...span, tile: 'week' }),
    weeks_of_sites: index.flatSeries({ key: 'site', ...span, tile: 'week', order: 'time' }),
  }),
  entries: (index) => ({ by_count: index.entries('counts') }),
  nested: (index) => ({
    nested: index.nestedSeries({
      collections: {
        jobs: index.nestedSeries.items(span),
        units: index.nestedSeries.rows({ jobs: index.nestedSeries.items(span, { rollup: true }), load: index.nestedSeries.values({ rollup: 'sum' }) }),
      },
      tile: 'day', summary: ['week'],
    }),
    // Beside a nested series index, one that carries nothing carries the lean row.
    lean_by_site: index.on(['site']),
  }),
};

const PLAIN: Readonly<Record<string, RecordDef>> = Object.fromEntries(Object.entries(DECLARED).map(([name, indexes]) =>
  [name, record(`plain_${name}`, RowsType, { initial: new Map(), indexes: indexes as never }) as unknown as RecordDef]));
/** The same declarations over the four sources, declared in another order than their names'. */
const COMPOSITE: Readonly<Record<string, RecordDef>> = Object.fromEntries(Object.entries(DECLARED).map(([name, indexes]) =>
  [name, recordComposite(`composite_${name}`, RowType, {
    sources: (source) => ({
      works: source.mutations(StringType), office: source.mutations(StringType), idle: source.mutations(StringType), depot: source.mutations(StringType),
    }),
    indexes: indexes as never,
  }) as unknown as RecordDef]));

/** An index's readers, called by name. */
type Readers = Readonly<Record<string, (given?: unknown) => IndexRead>>;

/** A reader held to one behaviour over both records: the index it reads, its arguments, the read, and what it is called with. */
interface Reader {
  readonly record: keyof typeof DECLARED;
  readonly index: string;
  readonly args: readonly EastType[];
  readonly read: (entries: Readers, ...args: Expr[]) => IndexRead;
  readonly calls: readonly (readonly unknown[])[];
}

const WINDOWS: readonly (readonly [Date, Date])[] = [
  [at('2026-01-20T00:00:00.000'), at('2026-02-03T00:00:00.000')],
  [at('2026-02-10T06:00:00.000'), at('2026-02-10T07:00:00.000')],
  [at('2025-06-01T00:00:00.000'), at('2027-06-01T00:00:00.000')],
  [at('2026-02-10T00:00:00.000'), at('2026-02-10T00:00:00.000')],
];
const KEYS: readonly Key[] = [...[...ROWS.keys()].filter((_, at) => at % 24 === 0), variant('idle', 'k0000')];
const onSite = (reads: readonly (readonly unknown[])[]): unknown[][] => ['S1', 'S9'].flatMap((site) => reads.map((read) => [site, ...read]));
const onRow = (reads: readonly (readonly unknown[])[]): unknown[][] => KEYS.flatMap((key) => reads.map((read) => [key, ...read]));
const D = DateTimeType;
const unit = { path: [variant('units', 'U0')] };

const READERS: Readonly<Record<string, Reader>> = {
  of: { record: 'flat', index: 'by_site', args: [StringType], read: (e, site) => e.of!(site), calls: [['S1'], ['S9']] },
  of_part: { record: 'flat', index: 'by_site_tag', args: [StringType], read: (e, site) => e.of!({ site }), calls: [['S1'], ['S9']] },
  of_tag: { record: 'flat', index: 'by_tag', args: [StringType], read: (e, tag) => e.of!(tag), calls: [['b'], ['z']] },
  of_key: { record: 'flat', index: 'site_key', args: [StringType], read: (e, site) => e.of!(site), calls: [['S2']] },
  between: { record: 'flat', index: 'by_site', args: [StringType, StringType], read: (e, from, to) => e.between!({ from, to }), calls: [['S1', 'S3'], ['S0', 'S9'], ['S3', 'S1']] },
  between_all: { record: 'flat', index: 'site_key', args: [], read: (e) => e.between!({}), calls: [[]] },
  between_tags: { record: 'flat', index: 'by_tag', args: [StringType, StringType], read: (e, from, to) => e.between!({ from, to }), calls: [['a', 'd'], ['b', 'c']] },
  between_keys: { record: 'flat', index: 'tag_keys', args: [StringType], read: (e, from) => e.between!({ from }), calls: [['a'], ['c']] },
  overlapping: { record: 'flat', index: 'in_time', args: [D, D], read: (e, from, to) => e.overlapping!({ from, to }), calls: WINDOWS },
  overlapping_on: { record: 'flat', index: 'in_time_on_site', args: [StringType, D, D], read: (e, site, from, to) => e.overlapping!({ on: { site }, from, to }), calls: onSite(WINDOWS) },
  unset: { record: 'flat', index: 'in_time', args: [], read: (e) => e.unset!(), calls: [[]] },
  unset_on: { record: 'flat', index: 'in_time_on_site', args: [StringType], read: (e, site) => e.unset!({ on: { site } }), calls: onSite([[]]) },
  within: { record: 'flat', index: 'by_area', args: [FloatType, FloatType, FloatType], read: (e, x, y, side) => e.within!({ x, y, width: side, height: side }), calls: [[3.0, 4.0, 5.0], [-9.0, -9.0, 5.0], [0.0, 0.0, 30.0]] },
  unplaced: { record: 'flat', index: 'by_area', args: [], read: (e) => e.unplaced!(), calls: [[]] },
  events: { record: 'flat', index: 'site_weeks', args: [StringType, D, D], read: (e, key, from, to) => e.events!({ key, from, to }), calls: onSite(WINDOWS) },
  events_in_time: { record: 'flat', index: 'weeks_of_sites', args: [D, D], read: (e, from, to) => e.events!({ from, to }), calls: WINDOWS },
  entries_of: { record: 'entries', index: 'by_count', args: [StringType], read: (e, name) => e.of!(name), calls: [['m1'], ['zz']] },
  entries_rows: { record: 'entries', index: 'by_count_rows', args: [KeyType], read: (e, key) => e.of!(key), calls: onRow([[]]) },
  entries_rows_all: { record: 'entries', index: 'by_count_rows', args: [], read: (e) => e.between!({}), calls: [[]] },
  lean: { record: 'nested', index: 'lean_by_site', args: [], read: (e) => e.between!({}), calls: [[]] },
  items: { record: 'nested', index: 'nested', args: [KeyType, D, D], read: (e, row, from, to) => e.items!({ collection: ['jobs'], row, from, to }), calls: onRow(WINDOWS) },
  items_of_unit: { record: 'nested', index: 'nested', args: [KeyType, D, D], read: (e, row, from, to) => e.items!({ collection: ['units', 'jobs'], row, from, to, ...unit }), calls: onRow(WINDOWS) },
  values: { record: 'nested', index: 'nested', args: [KeyType, D, D], read: (e, row, from, to) => e.items!({ collection: ['units', 'load'], row, from, to, ...unit }), calls: onRow(WINDOWS) },
  subtree: { record: 'nested', index: 'nested', args: [KeyType, D, D], read: (e, row, from, to) => e.subtree!({ collection: ['units', 'jobs'], row, from, to }), calls: onRow(WINDOWS) },
  totals: { record: 'nested', index: 'nested', args: [KeyType, D, D], read: (e, row, from, to) => e.totals!({ collection: ['units', 'load'], row, from, to, ...unit }), calls: onRow(WINDOWS) },
  subtotals: { record: 'nested', index: 'nested', args: [KeyType, D, D], read: (e, row, from, to) => e.subtotals!({ collection: ['units', 'load'], row, from, to, rollup: 'sum' }), calls: onRow(WINDOWS) },
  subtree_totals: { record: 'nested', index: 'nested', args: [KeyType, D, D], read: (e, row, from, to) => e.subtreeTotals!({ collection: ['units', 'jobs'], row, from, to }), calls: onRow(WINDOWS) },
};

type Entries = SortedMap<{ ik: unknown; k: Key }, unknown>;
const FILED = new Map<unknown, Entries>();

/** An index's entries over the rows, as its record's own build program files them: filed once, however many readers read them. */
function entriesOf(rec: RecordDef, name: string): Entries {
  const def = rec.indexes[name]!;
  const filed = FILED.get(def)
    ?? new SortedMap(indexEntries(rec.type, builtIndex(rec, def), ROWS) as [{ ik: unknown; k: Key }, unknown][], compareFor(index(def).type.key) as never);
  FILED.set(def, filed);
  return filed;
}

/** A composite's entries of an index, a source at a time: a source's are those of its own rows, which their keys name. */
function sourcesOf(rec: RecordDef, name: string): Entries[] {
  const entries = [...entriesOf(rec, name)];
  return SOURCES.map((source) => new SortedMap(entries.filter(([entry]) => entry.k.type === source), compareFor(index(rec.indexes[name]!).type.key) as never));
}

/** What a read gives, a row a struct, in the order it gives them: a type made of the read's own. */
function givenType(reader: Reader): ArrayType<StructType<{ key: EastType; carried: EastType }>> {
  const input = index(PLAIN[reader.record]!.indexes[reader.index]!);
  let type: EastType | undefined;
  East.function([input.type, ...reader.args], NullType, ($, entries, ...args) => {
    type = Expr.type(reader.read(input.read(entries) as unknown as Readers, ...args).collect($) as Expr);
  });
  const rows = type as DictType<EastType, EastType>;
  return ArrayType(StructType({ key: rows.key, carried: rows.value }));
}

/** A function that gives a read's rows, in the order the read gives them, over a record. */
function givesInOrder(rec: RecordDef, reader: Reader, type: ReturnType<typeof givenType>): FunctionDef {
  return function_(`${rec.name}_given`, { inputs: [index(rec.indexes[reader.index]!)], args: [...reader.args], output: type }, ($, entries, ...args) => {
    const given = $.let([], type);
    reader.read(entries as unknown as Readers, ...(args as Expr[])).each($, ($, carried, key) => { $(given.pushLast({ key, carried } as never)); });
    return given;
  });
}

/** A function's body, compiled: its inputs' entries, then its arguments. */
const compiled = (fn: FunctionDef): (...given: unknown[]) => unknown => (fn.body as IRBundle).compile([]) as never;

describe('a composite record\'s index, read inside a task or a function', () => {
  for (const [name, reader] of Object.entries(READERS)) {
    it(`${name}: the rows a plain record's read gives, in its order`, () => {
      const type = givenType(reader);
      const entries = entriesOf(PLAIN[reader.record]!, reader.index);
      const plain = compiled(givesInOrder(PLAIN[reader.record]!, reader, type));
      const composite = compiled(givesInOrder(COMPOSITE[reader.record]!, reader, type));
      const held = sourcesOf(COMPOSITE[reader.record]!, reader.index);
      let most = 0;
      for (const call of reader.calls) {
        const expected = plain(entries, ...call) as unknown[];
        assertEast(type, composite(...held, ...call), expected as never, `${name}, call ${reader.calls.indexOf(call)}`);
        most = Math.max(most, expected.length);
      }
      assert.ok(most > 0, 'a call gives rows');
    });
  }

  it('gives a body\'s first row from whichever source holds it, and leaves the function there', () => {
    const type = OptionType(KeyType);
    const first = (rec: RecordDef): ((...given: unknown[]) => unknown) => compiled(function_(`${rec.name}_first`, {
      inputs: [index(rec.indexes.in_time!)], args: [D, D], output: type,
    }, ($, entries, from, to) => {
      (entries as unknown as Readers).overlapping!({ from, to }).each($, ($, _carried, key) => { $.return(some(key) as never); });
      return none;
    }));
    const [entries, held] = [entriesOf(PLAIN.flat!, 'in_time'), sourcesOf(COMPOSITE.flat!, 'in_time')];
    const [plain, composite] = [first(PLAIN.flat!), first(COMPOSITE.flat!)];
    const from = new Set<string>();
    for (let day = 0n; day < 60n; day++) {
      const window = [instant(JAN_5 + day * DAY), instant(JAN_5 + (day + 5n) * DAY)];
      const expected = plain(entries, ...window) as ValueTypeOf<typeof type>;
      assertEast(type, composite(...held, ...window), expected, `the first row from day ${day}`);
      if (expected.type === 'some') from.add(expected.value.type);
    }
    assert.deepEqual([...from].sort(byString), ['depot', 'office', 'works'], 'the first is now one source\'s, now another\'s');
  });
});

describe('a composite record\'s index: a run its sources share in any proportion', () => {
  const Reading = StructType({ at: IntegerType });
  const ReadingsType = DictType(KeyType, Reading);
  type Readings = SortedMap<Key, ValueTypeOf<typeof Reading>>;
  const indexes: (index: IndexBuilder<typeof ReadingsType>) => Record<string, IndexDraft> = (index) => ({ by_at: index.on(['at']) });
  const plain = record('readings', ReadingsType, { initial: new Map(), indexes: indexes as never }) as unknown as RecordDef;
  const composite = recordComposite('source_readings', Reading, {
    sources: (source) => ({
      depot: source.mutations(StringType), idle: source.mutations(StringType), office: source.mutations(StringType), works: source.mutations(StringType),
    }),
    indexes: indexes as never,
  }) as unknown as RecordDef;
  const inOrder = (rec: RecordDef): ((...given: unknown[]) => unknown) => compiled(function_(`${rec.name}_in_order`, {
    inputs: [index(rec.indexes.by_at!)], args: [], output: ArrayType(KeyType),
  }, ($, entries) => {
    const given = $.let([], ArrayType(KeyType));
    (entries as unknown as Readers).between!({}).each($, ($, _carried, key) => { $(given.pushLast(key as never)); });
    return given;
  }));
  const [plainOrder, compositeOrder] = [inOrder(plain), inOrder(composite)];

  /** Each source's rows, a `[source, how many, where each stands in the index]`, by how the sources share the index's order. */
  const draw = seededStream(64);
  const SHARED: Readonly<Record<string, readonly (readonly [Key['type'], number, (n: number) => number])[]>> = {
    'one row of each in turn': [['depot', 300, (n) => 3 * n], ['office', 300, (n) => 3 * n + 1], ['works', 300, (n) => 3 * n + 2]],
    'at random': [['depot', 500, () => Math.floor(draw() * 4000)], ['office', 200, () => Math.floor(draw() * 4000)], ['works', 350, () => Math.floor(draw() * 4000)]],
    'many rows of each under one key': [['depot', 700, (n) => Math.floor(n / 150)], ['office', 700, (n) => Math.floor(n / 150)], ['works', 700, (n) => Math.floor(n / 150)]],
    'each source\'s rows apart from the others\'': [['depot', 900, (n) => 9000 + n], ['office', 600, (n) => n], ['works', 800, (n) => 3000 + n]],
    // The source with the most rows is spread thin where the others crowd, so few of its rows stand beside thousands of theirs.
    'two sources crowded between a third\'s rows': [['works', 1500, (n) => 100 * n], ['depot', 1400, (n) => 5000 + 2 * n], ['office', 1400, (n) => 5001 + 2 * n]],
    'one source alone': [['office', 500, (n) => n]],
    'as many rows as a window holds, and one more': [['depot', 64, (n) => 2 * n], ['works', 65, (n) => 2 * n + 1]],
    'no row at all': [],
  };
  for (const [shared, sources] of Object.entries(SHARED)) {
    it(`${shared}: its rows in the index's order, each once`, () => {
      const rows: Readings = new SortedMap(sources.flatMap(([source, count, at]) => Array.from({ length: count }, (_, n): [Key, ValueTypeOf<typeof Reading>] =>
        [variant(source, `r${String(n).padStart(4, '0')}`), { at: BigInt(at(n)) }])), compareFor(KeyType));
      const order = compareFor(index(plain.indexes.by_at!).type.key) as never;
      const entries = indexEntries(ReadingsType, plain.indexes.by_at!, rows) as [{ ik: unknown; k: Key }, unknown][];
      const given = compositeOrder(...SOURCES.map((source) => new SortedMap(entries.filter(([entry]) => entry.k.type === source), order))) as Key[];
      assert.equal(given.length, rows.size);
      assertEast(ArrayType(KeyType), given, plainOrder(new SortedMap(entries, order)) as Key[], shared);
    });
  }
});

describe('a composite record\'s index: the program of a read', () => {
  /** A body's mark, which each copy of it in a program repeats. */
  const MARK = 'the body of a read';
  const printIr = printFor(IRType);
  /** How often a function's program holds the mark: its IR, as East prints it. */
  const marks = (fn: FunctionDef): number => printIr((fn.body as IRBundle).ir as ValueTypeOf<typeof IRType>).split(MARK).length - 1;

  for (const [name, reader] of Object.entries(READERS)) {
    it(`${name}: holds the body once`, () => {
      for (const rec of [PLAIN[reader.record]!, COMPOSITE[reader.record]!]) {
        const read = function_(`${rec.name}_marked`, { inputs: [index(rec.indexes[reader.index]!)], args: [...reader.args], output: StringType }, ($, entries, ...args) => {
          const text = $.let('');
          reader.read(entries as unknown as Readers, ...(args as Expr[])).each($, ($) => { $.assign(text, MARK); });
          return text;
        });
        assert.equal(marks(read), 1, rec.name);
      }
    });
  }

  it('grows by each read a body nests, and never by a read for every source', () => {
    const sized = (sources: number, depth: number): { bytes: number; marks: number } => {
      const many = recordComposite(`of_${sources}`, StructType({ site: StringType }), {
        sources: (source) => Object.fromEntries(Array.from({ length: sources }, (_, i) => [`s${String(i).padStart(2, '0')}`, source.mutations(StringType)])),
        indexes: (index) => ({ by_site: index.on(['site']) }),
      }) as unknown as RecordDef;
      const nest = function_('nest', { inputs: [index(many.indexes.by_site!)], args: [StringType], output: StringType }, ($, entries, site) => {
        const text = $.let('');
        const read = (block: typeof $, left: number): void => {
          (entries as unknown as Readers).of!(site).each(block, ($) => {
            if (left > 1) read($, left - 1);
            else $.assign(text, MARK);
          });
        };
        read($, depth);
        return text;
      });
      return { bytes: encodeEastIR(nest.body as IRBundle).byteLength, marks: marks(nest) };
    };
    const one = sized(16, 1);
    const three = sized(16, 3);
    assert.equal(three.marks, 1, 'the innermost body, under two reads of sixteen sources');
    assert.ok(three.bytes <= 3 * one.bytes, `three reads deep are three reads: ${three.bytes} bytes, one read ${one.bytes}`);
  });
});
