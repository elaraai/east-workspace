/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/*
 * Fills six records and makes a fixed list of writes to each, with the e3 it is
 * given: what each record's state was, and how that e3 answered each write.
 * `generate-record-writes-fixture.mjs` runs it with a released e3 and keeps the
 * answers; `src/record-writes-over-release.spec.ts` runs it with this build and
 * holds it to them (#1990, F1). A state's name is the hash of its bytes, which
 * name its manifests, which name their segments: an equal answer is every byte
 * of the rows and of every index as the release wrote them.
 *
 * The records are three kinds of row, each as a plain record and as a composite
 * one of a loaded source and two written ones, which hold every kind of index
 * between them: `jobs` (on, key, keys, interval, area, flatSeries, summary and
 * totals), `metrics` (entries, with its rows) and `machines` (nestedSeries, with
 * its span). Each is several segments long, so a write leaves some of them as
 * they are. The writes insert, update and delete rows across a record and
 * together in one place, delete the first row of every segment, copy a row by a
 * program of the app's, empty a record and fill it again; and some are refused:
 * a delete of a row that has changed, an insert of one that is there, an update
 * of one that is not, and a write to a loaded source.
 *
 * Every row is worked out from its number, so each run makes the same ones.
 */

const HOUR = 3_600_000;
const FROM = Date.UTC(2026, 0, 1);

/** One of `count` choices for a field of a row at a version of it: the same each time, and spread over them. */
export function choice(i, field, version, count) {
  let mixed = Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(field + 1, 0x85ebca77) ^ Math.imul(version + 1, 0xc2b2ae3d);
  mixed = Math.imul(mixed ^ (mixed >>> 15), 0x2c1b3c6d);
  return ((mixed ^ (mixed >>> 13)) >>> 0) % count;
}

/** A row's identifier. A record is filled with the even ones, so the odd ones are free to insert between them. */
export const idOf = (i) => `r-${String(i).padStart(5, '0')}`;

/**
 * The records: each one's name, its row's type, its key's type, its rows by number and version, and how many it is
 * filled with — by source, where it is composite.
 *
 * @param east - The East to build them with
 * @returns The records, in the order they are written
 */
export function recordsOf(east) {
  const {
    DateTimeType, DictType, FloatType, IntegerType, OptionType, SetType, SortedMap, SortedSet, StringType, StructType, VariantType, compareFor, none, some,
  } = east;
  const texts = compareFor(StringType);
  const instants = compareFor(DateTimeType);
  // U+E000 is past the surrogates as UTF-16 orders them, and before U+10FFFF as East does, by code point
  const ODD_TEXTS = ['', String.fromCodePoint(0), String.fromCodePoint(0xe000), String.fromCodePoint(0x10ffff), 'a..b'];
  const kinds = {
    jobs: {
      row: StructType({
        hall: StringType, press: StringType, priority: IntegerType, tags: SetType(StringType),
        start: OptionType(DateTimeType), end: OptionType(DateTimeType),
        x: OptionType(FloatType), y: OptionType(FloatType), w: FloatType, h: FloatType,
      }),
      make: (i, version) => {
        const start = FROM + choice(i, 0, version, 180 * 24) * HOUR;
        const scheduled = choice(i, 1, version, 12) !== 0;
        const placed = choice(i, 2, version, 14) !== 0;
        return {
          hall: `H${choice(i, 3, version, 4)}`,
          press: `P${choice(i, 4, version, 6)}`,
          priority: BigInt(choice(i, 5, version, 10)),
          tags: new SortedSet(['hold', 'night', 'qa', 'rush'].filter((_, tag) => choice(i, 6 + tag, version, 3) === 0), texts),
          start: scheduled ? some(new Date(start)) : none,
          end: scheduled ? some(new Date(start + choice(i, 10, version, 72) * HOUR)) : none,
          x: placed ? some(choice(i, 11, version, 1_600) / 8 - 100) : none,
          y: placed ? some(choice(i, 12, version, 1_600) / 8 - 100) : none,
          w: choice(i, 13, version, 200) / 8,
          h: choice(i, 14, version, 200) / 8,
        };
      },
    },
    metrics: {
      row: StructType({ label: StringType, score: FloatType, big: IntegerType, stamped: DateTimeType, metrics: DictType(StringType, IntegerType) }),
      make: (i, version) => ({
        label: ODD_TEXTS[choice(i, 0, version, 15)] ?? `label ${choice(i, 1, version, 20)}`,
        score: [NaN, Infinity, -Infinity, -0.0][choice(i, 2, version, 12)] ?? choice(i, 3, version, 4_000) / 4 - 500,
        big: [(1n << 63n) - 1n, -(1n << 63n)][choice(i, 4, version, 8)] ?? BigInt(choice(i, 5, version, 500)) - 250n,
        stamped: new Date(FROM + choice(i, 6, version, 720) * HOUR),
        metrics: new SortedMap(['cpu', 'err', 'io', ...ODD_TEXTS.slice(2)].flatMap((name, metric) =>
          choice(i, 7 + metric, version, 3) === 0 ? [[name, BigInt(choice(i, 13 + metric, version, 100))]] : []), texts),
      }),
    },
    machines: {
      row: StructType({
        site: StringType,
        jobs: DictType(StringType, StructType({ title: StringType, start: OptionType(DateTimeType), end: OptionType(DateTimeType) })),
        load: DictType(DateTimeType, FloatType),
      }),
      make: (i, version) => ({
        site: `S${choice(i, 0, version, 3)}`,
        jobs: new SortedMap(['j0', 'j1'].slice(0, choice(i, 1, version, 3)).map((job, at) => {
          const start = FROM + choice(i, 2 + at, version, 60 * 24) * HOUR;
          return [job, {
            title: `job ${at}`,
            start: choice(i, 4 + at, version, 10) === 0 ? none : some(new Date(start)),
            end: choice(i, 6 + at, version, 10) === 0 ? none : some(new Date(start + choice(i, 8 + at, version, 48) * HOUR)),
          }];
        }), texts),
        load: new SortedMap([0, 1].slice(0, choice(i, 10, version, 3)).map((at) =>
          [new Date(FROM + (choice(i, 11, version, 1_400) + at) * HOUR), choice(i, 12 + at, version, 100) / 10]), instants),
      }),
    },
  };
  const CompositeKey = VariantType({ erp: StringType, own: StringType, plan: StringType });
  return Object.entries(kinds).flatMap(([kind, { row, make }]) => [
    { name: kind, kind, row, key: StringType, make, filled: 3_600 },
    { name: `composite_${kind}`, kind, row, key: CompositeKey, make, filled: { erp: 1_200, own: 3_600, plan: 900 } },
  ]);
}

/**
 * Each kind of row's indexes, as an SDK is told them: between them, every kind of index there is.
 *
 * @param east - The East to build them with
 * @returns By kind, `(Key, Row) => (index) => indexes`
 */
export function indexesOf({ East, IntegerType, SetType, StringType, StructType }) {
  return {
    jobs: (Key, Row) => (index) => ({
      by_hall: index.on(['hall']),
      by_hall_priority: index.key(East.function([Key, Row], StructType({ hall: StringType, priority: IntegerType }),
        (_$, _key, row) => ({ hall: row.hall, priority: row.priority }))),
      by_tag: index.keys(East.function([Key, Row], SetType(StringType), (_$, _key, row) => row.tags)),
      by_window: index.interval({ on: ['hall'], from: 'start', to: 'end' }),
      by_area: index.area({ on: ['hall'], x: 'x', y: 'y', width: 'w', height: 'h', cell: 0.25 }),
      by_series: index.flatSeries({ key: 'press', from: 'start', to: 'end', tile: 'week' }),
      by_summary: index.summary({ key: 'press', from: 'start', to: 'end', tile: 'month' }),
      by_totals: index.totals({ on: ['hall'], from: 'start', to: 'end', tile: 'month' }),
    }),
    metrics: () => (index) => ({ by_metric: index.entries('metrics'), by_label: index.on(['label']) }),
    machines: () => (index) => ({
      in_time: index.nestedSeries({
        collections: { jobs: index.nestedSeries.items({ from: 'start', to: 'end' }), load: index.nestedSeries.values() },
        tile: 'week', summary: ['week', 'month'], totals: ['month', 'quarter'],
      }),
      by_site: index.on(['site']),
    }),
  };
}

/**
 * Fills a record with its rows as they first are, its indexes built over them.
 *
 * @param record - One of {@link recordsOf}'s, deployed in the workspace and empty
 * @param e3 - The e3 to fill it with, as {@link writeRecord} takes it
 * @returns The rows it holds, and the hash of the state they leave
 * @throws {Error} When the rows are not committed
 */
export async function fillRecord({ name, row, key, make, filled }, { east, core, storage, runner, repo, ws }) {
  const { DictType, SortedMap, compareFor, toEastTypeValue, variant } = east;
  const type = DictType(key, row);
  const order = compareFor(key);
  const part = (count, keyOf) => new SortedMap(Array.from({ length: count }, (_, i) => [keyOf(idOf(2 * i)), make(2 * i, 0)]), order);
  let held;
  let primary;
  if (typeof filled !== 'number') {
    const parts = Object.entries(filled).map(([source, count]) => [source, part(count, (id) => variant(source, id))]);
    held = new SortedMap(parts.flatMap(([, of]) => [...of]), order);
    const stored = new Map();
    for (const [source, of] of parts) stored.set(source, await core.datasetWrite(storage, repo, of, type));
    primary = await core.splicePrimaryManifest(storage, repo, stored, toEastTypeValue(type));
  } else {
    held = part(filled, (id) => id);
    primary = await core.datasetWrite(storage, repo, held, type);
  }
  const seeded = await core.recordSystemCommit(storage, runner, repo, ws, name, { name: '$restore', target: { state: primary, applied: [] }, actor: 'cli:test' });
  if (seeded.kind !== 'committed') throw new Error(`${name} was not filled: ${JSON.stringify(seeded)}`);
  return { held, stateHash: seeded.stateHash };
}

/**
 * Fills a record, makes its writes, and says how each was answered.
 *
 * @param record - One of {@link recordsOf}'s, deployed in the workspace and empty
 * @param e3 - The e3 to write it with: its `east`, its `core` and its `types`, as their packages export them, and the
 *   `storage`, `runner`, `repo` and `ws` the record is in; and `committed`, called with what each write is once it has
 *   committed, before the next
 * @returns The state the record was filled to, and for each write what it is and how it was answered, but for the
 *   commit's name, which holds the time it was made
 * @throws {Error} When a write is answered by another kind of outcome than it is made for
 */
export async function writeRecord(record, { east, core, types, storage, runner, repo, ws, committed = async () => {} }) {
  const { DictType, PatchType, SortedMap, StringType, compareFor, decodeBeast2FenceFor, diffFor, encodeBeast2For, variant } = east;
  const { name, row, make, filled } = record;
  const type = DictType(record.key, row);
  const order = compareFor(record.key);
  const composite = typeof filled !== 'number';
  const own = (id) => (composite ? variant('own', id) : id);
  const rows = composite ? filled.own : filled;
  const encodePatch = encodeBeast2For(PatchType(type));
  const encodeText = encodeBeast2For(StringType);

  const seeded = await fillRecord(record, { east, core, storage, runner, repo, ws });
  let { held } = seeded;

  const writes = [];
  const write = async (what, mutation, args, expected) => {
    const { commitHash: _made, ...answer } = await core.recordMutate(storage, runner, repo, ws, name, mutation, args, { actor: 'cli:test', maxAttempts: 1 });
    if (answer.kind !== expected) throw new Error(`${name}, ${what}: expected ${expected}, answered ${JSON.stringify(answer)}`);
    writes.push({ what, answer });
    if (answer.kind === 'committed') await committed(what);
    return answer;
  };
  /** A patch from the rows held to the rows a change leaves. */
  const patch = async (what, change) => {
    const next = new SortedMap([...held], order);
    change(next);
    const answer = await write(what, 'patch', [encodePatch(diffFor(type)(held, next))], 'committed');
    held = next;
    return answer;
  };
  /** A patch of one operation, which is refused. */
  const refused = (what, at, op, kind) => write(what, 'patch', [encodePatch(variant('patch', new SortedMap([[at, op]], order)))], kind);
  /** `count` of a part's rows, across it. */
  const across = (count, length) => Array.from({ length: count }, (_, n) => 2 * Math.floor((n * length) / count));

  await patch('rows inserted across it', (next) => {
    for (const i of across(40, rows)) next.set(own(idOf(i + 1)), make(i + 1, 0));
    if (composite) for (const i of across(10, filled.plan)) next.set(variant('plan', idOf(i + 1)), make(i + 1, 0));
  });
  await patch('rows updated across it', (next) => {
    for (const i of across(45, rows)) next.set(own(idOf(i)), make(i, 1));
    if (composite) for (const i of across(12, filled.plan)) next.set(variant('plan', idOf(i)), make(i, 1));
  });
  await patch('one row updated', (next) => next.set(own(idOf(rows)), make(rows, 2)));
  await patch('rows inserted together in one place', (next) => {
    for (let n = 0; n < 1_500; n++) next.set(own(`${idOf(rows)}-${String(n).padStart(4, '0')}`), make(n, 3));
  });
  const { stateHash } = await patch('a run of rows deleted', (next) => {
    for (let i = rows / 2; i < rows / 2 + 900; i += 2) next.delete(own(idOf(i)));
  });

  const state = await core.readRecordState(storage, repo, stateHash);
  const written = types.decodeCollectionManifest(await storage.objects.read(repo, composite ? state.sources.get('own') : state.primary));
  if (written.entries.length < 4) throw new Error(`${name} is ${written.entries.length} segments long: too few for a write to leave some as they are`);
  const firstKeyOf = decodeBeast2FenceFor(record.key);
  await patch('the first row of every segment deleted', (next) => {
    for (const entry of written.entries) if (!next.delete(firstKeyOf(entry.fence))) throw new Error(`${name} holds no row at a segment's first key`);
  });

  if (record.kind === 'jobs') {
    const from = idOf(202);
    await write('a row copied by a program', 'copy', [encodeText(from), encodeText('z-copied')], 'committed');
    held.set(own('z-copied'), held.get(composite ? variant('erp', from) : from));
  }

  const there = own(idOf(402));
  if (!held.has(there)) throw new Error(`${name} holds no row ${idOf(402)}`);
  await refused('a row deleted that has changed', there, variant('delete', make(402, 9)), 'conflict');
  await refused('a row inserted that is there', there, variant('insert', make(402, 9)), 'conflict');
  await refused('a row updated that is not there', own('absent'), variant('update', diffFor(row)(make(1, 0), make(2, 9))), 'conflict');
  if (composite) await refused('a row inserted into a loaded source', variant('erp', 'forged'), variant('insert', make(1, 0)), 'invalid');

  const mine = [...held].filter(([at]) => !composite || at.type !== 'erp');
  await patch('every row a mutation may write deleted', (next) => { for (const [at] of mine) next.delete(at); });
  await patch('and inserted again', (next) => { for (const [at, of] of mine) next.set(at, of); });

  return { name, filled: seeded.stateHash, writes };
}
