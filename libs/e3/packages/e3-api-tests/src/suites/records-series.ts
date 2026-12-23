/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A record read in two dimensions (#1039): a block of presses over a span of
 * weeks, read through a series index (`index.flatSeries`) as a range a
 * press a level in one request (`findKeys`) and the runs they select, from the
 * index alone — each entry carries its job's row whole — and, zoomed out, the
 * totals a summary index (`index.summary`) keeps under each press and
 * week: how many jobs touch it, and the milliseconds of it they cover.
 *
 * The series files each job once (#1433): at the level its length fits, from
 * the week up, under that level's tile holding its start — or, past a year,
 * under each year it touches. The suite works out each job's filings and
 * weeks itself, a week from its Monday, in UTC, half-open, so what a server
 * answers is held to a brute force: under each level's run of tiles, the
 * block's jobs filed there and no other, each once with its row, at one
 * content hash, every job overlapping the weeks among them; and each total,
 * the jobs that touch its week on its press and the time of it they cover.
 * Then a job moved to another week, read and totalled where it went; jobs a
 * hundred days and three years long, each read once; and a joined read, a
 * placement and a membership read of the summary refused. A summary with no
 * key beside them keeps the record's totals a week, on any press, read as one
 * range of weeks (#1732).
 *
 * And records whose rows nest what a series files (#1434), read through their
 * one nested series index: a block of machines' jobs over three weeks as a
 * range a machine a level, each job filed once and carried whole; each
 * machine's month totals of its jobs and its load; a hall's mean of its
 * members' loads a week at a time, as one range; a part's subtree's jobs,
 * filed under it too, as one range a level; and a job moved, read back where
 * it went — each held to a brute force over the rows written. The machines'
 * other index carries each machine without its collections. And the span
 * beside the machines' nested index (#1739): each collection's totals across
 * every machine, a month, a quarter and a year at a time, each period read as
 * one range of it and kept as a job moves.
 *
 * Both run over each form a record takes, a composite one's rows held under
 * three sources.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  ArrayType, DateTimeType, FloatType, IntegerType, NullType, OptionType, SortedMap, StringType, StructType, VariantType, compareFor,
  decodeBeast2For, encodeBeast2For, equalFor, isTypeEqual, isTypeValueEqual, none, parseFor, printFor, printType, some,
  toEastTypeValue, variant,
  type EastType, type ValueTypeOf,
} from '@elaraai/east';
import {
  NestedEntryKeyType, NestedEntryType, NestedIdType, NestedSpanKeyType, RecordLevelType, RecordNestedPathType, RecordNestedRunType,
  RecordSummaryTotalsType, indexWindowType, nestedSpanName,
} from '@elaraai/e3-types';
import {
  ApiError,
  packageImport,
  workspaceCreate,
  workspaceDeploy,
  workspaceRecordDescribe,
  workspaceRecordMutate,
  datasetFindKeys,
  datasetGet,
  datasetGetPage,
  datasetGetRuns,
  datasetGetStatus,
  datasetPlace,
  datasetWithin,
  type DatasetKeySearch,
} from '@elaraai/e3-api-client';

import { assertMutationCommitted } from '../assertions.js';
import type { TestContext } from '../context.js';
import type { TestSetup } from '../setup.js';
import { templateWorkspace } from '../template.js';
import {
  AssembliesType, AssemblyType, HallType, MachineType, MemberType, NestedJobType,
  createNestedSeriesPackageZip, createSeriesRecordPackageZip, JOBS_FROM, JobPressLevelTileKeyType, JobPressWeekKeyType, JobRowType, JobWeekKeyType,
} from '../fixtures.js';
import { indexEntries, keyLiteral, RECORD_FORMS, recordRows, type IndexEntry, type RecordForm } from '../record-forms.js';

const PKG = 'series-record-pkg';
const VERSION = '1.0.0';
const jobsPath = [variant('field', 'records'), variant('field', 'jobs')];

/** How many jobs the record holds: more than a segment's 4,096 entries at
 *  most, so the series spans segments, and its searches and runs cross them. */
const JOBS = 6_000n;
/** The series index, the summary beside it, and the summary with no key: the record's totals a week (#1732). */
const SERIES = 'jobs_by_press_week';
const TOTALS = 'jobs_by_press_week_totals';
const WEEK_TOTALS = 'jobs_week_totals';

type Job = ValueTypeOf<typeof JobRowType>;
/** The jobs by their ids, in the record's order. */
type Jobs = ReadonlyMap<string, Job>;
type PressWeek = ValueTypeOf<typeof JobPressWeekKeyType>;
type Totals = ValueTypeOf<typeof RecordSummaryTotalsType>;

/** A summary window's entries: each press and week, standing for every job of it — its `key` Null — with its totals. */
const TotalsWindowType = ArrayType(StructType({ ik: JobPressWeekKeyType, key: NullType, value: RecordSummaryTotalsType, row: OptionType(JobRowType) }));
/** The summary with no key's window (#1732): each week, standing for every job of it on any press, with its totals. */
const WeekTotalsWindowType = ArrayType(StructType({ ik: JobWeekKeyType, key: NullType, value: RecordSummaryTotalsType, row: OptionType(JobRowType) }));
/** A series window's entry: a job's id under a press, a level and a tile, its row carried whole. */
type SeriesEntry = IndexEntry<typeof JobPressLevelTileKeyType, typeof JobRowType, typeof JobRowType>;
type TotalsEntry = ValueTypeOf<typeof TotalsWindowType>[number];
type WeekTotalsEntry = ValueTypeOf<typeof WeekTotalsWindowType>[number];

const encodeInt = encodeBeast2For(IntegerType);
const decodeTotalsWindow = decodeBeast2For(TotalsWindowType);
const decodeWeekTotalsWindow = decodeBeast2For(WeekTotalsWindowType);
const printDateTime = printFor(DateTimeType);
const printString = printFor(StringType);
/** A summary entry's key, `(ik=…, k=null)`, as a membership read names one. */
const printTotalsEntryKey = printFor(StructType({ ik: JobPressWeekKeyType, k: NullType }));
const printLevel = printFor(RecordLevelType);
/** A key's `on`, printed whole, as an exact search names it (#1432). */
const printOn = printFor(JobPressLevelTileKeyType.fields.on);
const jobEqual = equalFor(JobRowType);
const unjoined = equalFor(OptionType(JobRowType));
const integerEqual = equalFor(IntegerType);
const stringEqual = equalFor(StringType);
const stringOrder = compareFor(StringType);
const pressWeekOrder = compareFor(JobPressWeekKeyType);

/** A day, and a week, in milliseconds. */
const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

/** The week holding an instant, by its start: whole weeks from {@link JOBS_FROM}, a Monday. */
function weekHolding(ms: number): number {
  return JOBS_FROM.getTime() + Math.floor((ms - JOBS_FROM.getTime()) / WEEK_MS) * WEEK_MS;
}

/** The levels the series files at, from its week tile up, and each one's shortest tile (#1433). */
const LEVELS = ['week', 'month', 'quarter', 'year'] as const;
type Level = (typeof LEVELS)[number];
const SHORTEST_MS: Readonly<Record<Level, number>> = { week: 7 * DAY_MS, month: 28 * DAY_MS, quarter: 90 * DAY_MS, year: 365 * DAY_MS };
const MONTHS: Readonly<Record<Exclude<Level, 'week'>, number>> = { month: 1, quarter: 3, year: 12 };

/** The start of the level's tile holding an instant: a week from its Monday, a month, a quarter or a year by the UTC calendar. */
function tileStart(level: Level, ms: number): number {
  if (level === 'week') return weekHolding(ms);
  const held = new Date(ms);
  const month = held.getUTCMonth();
  return Date.UTC(held.getUTCFullYear(), month - (month % MONTHS[level]), 1);
}

/** The start of the level's tile `by` tiles on from the one starting at `start` — back, for a negative `by`. */
function tileStep(level: Level, start: number, by: number): number {
  if (level === 'week') return start + by * WEEK_MS;
  const held = new Date(start);
  return Date.UTC(held.getUTCFullYear(), held.getUTCMonth() + by * MONTHS[level], 1);
}

/** Where the series files a job: once, at the first level whose shortest tile holds its length; past a year, under each year it touches. */
function filingsOf(job: { readonly start: Date; readonly end: Date }): Array<{ level: Level; tile: number }> {
  const start = job.start.getTime();
  const end = job.end.getTime();
  for (const level of LEVELS) {
    if (end - start <= SHORTEST_MS[level]) return [{ level, tile: tileStart(level, start) }];
  }
  const years: Array<{ level: Level; tile: number }> = [];
  for (let year = tileStart('year', start); year < end; year = tileStep('year', year, 1)) years.push({ level: 'year', tile: year });
  return years;
}

/** What a reader reads of the series over `[from, to)`: a run a level, from two tiles before the one holding `from` to the one after the tile holding its last instant. */
function levelRuns(from: number, to: number): Array<{ level: Level; from: number; to: number }> {
  return LEVELS.map((level) => ({ level, from: tileStep(level, tileStart(level, from), -2), to: tileStep(level, tileStart(level, to - 1), 2) }));
}

/** A run's search over one press: from its first tile to the start of the one after its last, under the press and the level. */
function runSearch(press: string, run: { level: Level; from: number; to: number }): DatasetKeySearch {
  const level = printLevel(variant(run.level, null));
  return { from: [printString(press), level, printDateTime(new Date(run.from))], to: [printString(press), level, printDateTime(new Date(run.to))] };
}

/** The weeks a job touches, half-open, by each one's start, with the milliseconds of each it covers. */
function weeksOf(job: Job): Array<{ week: Date; ms: bigint }> {
  const start = job.start.getTime();
  const end = job.end.getTime();
  if (end <= start) return [{ week: new Date(weekHolding(start)), ms: 0n }];
  const weeks: Array<{ week: Date; ms: bigint }> = [];
  for (let week = weekHolding(start); week < end; week += WEEK_MS) {
    weeks.push({ week: new Date(week), ms: BigInt(Math.min(week + WEEK_MS, end) - Math.max(week, start)) });
  }
  return weeks;
}

/** The totals a summary of `jobs` holds, worked out from them: under each press and week, the jobs touching it and the time of it they cover. */
function totalsOf(jobs: Jobs): SortedMap<PressWeek, Totals> {
  const totals = new SortedMap<PressWeek, Totals>(undefined, pressWeekOrder);
  for (const job of jobs.values()) {
    for (const { week, ms } of weeksOf(job)) {
      const key = { on: {}, key: job.press, tile: week };
      const held = totals.get(key) ?? { count: 0n, ms: 0n };
      totals.set(key, { count: held.count + 1n, ms: held.ms + ms });
    }
  }
  return totals;
}

/** The record's totals a week, worked out from its jobs (#1732): under each week's start, the jobs on any press touching it and the time of it they cover. */
function weekTotalsOf(jobs: Jobs): Map<number, Totals> {
  const totals = new Map<number, Totals>();
  for (const job of jobs.values()) {
    for (const { week, ms } of weeksOf(job)) {
      const held = totals.get(week.getTime()) ?? { count: 0n, ms: 0n };
      totals.set(week.getTime(), { count: held.count + 1n, ms: held.ms + ms });
    }
  }
  return totals;
}

/** Whether a press is in the block `[from, to)`. */
function inBlock(press: string, from: string, to: string): boolean {
  return stringOrder(press, from) >= 0 && stringOrder(press, to) < 0;
}

// ── Records nesting what they file (#1434) ───────────────────────────────────

const NESTED_PKG = 'nested-record-pkg';

/** A record's dataset path. */
function recordAt(name: string): typeof jobsPath {
  return [variant('field', 'records'), variant('field', name)];
}

/** Each nested record's rows by their ids, in its order. */
type Machines = ReadonlyMap<string, Machine>;
type Machine = ValueTypeOf<typeof MachineType>;
type NestedJob = ValueTypeOf<typeof NestedJobType>;
type Halls = ReadonlyMap<string, Hall>;
type Hall = ValueTypeOf<typeof HallType>;
type Member = ValueTypeOf<typeof MemberType>;
type Assemblies = ValueTypeOf<typeof AssembliesType>;

/** An hour, in milliseconds. */
const HOUR_MS = 3_600_000;
/** The machines' job lengths, in hours, a job each in turn: filed at the week, the week, the week, the month and the quarter. */
const JOB_HOURS = [4, 30, 80, 200, 1_000] as const;

/**
 * Each nested index's entry key, at its record's keys: its ids (#1540) a case for each collection keyed by an id, by
 * its place — the machines' jobs, the halls' members, the assemblies' parts and their jobs.
 */
const machinesKey = <K extends EastType>(row: K) => NestedEntryKeyType(row, NestedIdType({ jobs: StringType }));
const hallsKey = <K extends EastType>(row: K) => NestedEntryKeyType(row, NestedIdType({ members: StringType }));
const assembliesKey = <K extends EastType>(row: K) => NestedEntryKeyType(row, NestedIdType({ parts: StringType, 'parts.jobs': StringType }));
/** An entry's item and its node's path, which name no row: the same whatever the record's keys. */
const MachineItemType = machinesKey(StringType).fields.item;
const { item: AssemblyItemType, path: AssemblyPathType } = assembliesKey(StringType).fields;
/** What each nested index files, by place, nesting as its declaration nests. */
const MachinePlacesType = VariantType({ jobs: NestedJobType, load: FloatType });
const HallPlacesType = VariantType({ members: VariantType({ load: FloatType }) });
const AssemblyPlacesType = VariantType({ parts: VariantType({ jobs: NestedJobType }) });
/**
 * The window of the span beside the machines' nested index (#1739): a collection's place, a period and a tile of it,
 * standing for every machine's items of it — its `key` Null — with their totals. Its test holds it to `indexWindowType`.
 */
const SpanWindowType = ArrayType(StructType({ ik: NestedSpanKeyType, key: NullType, value: RecordSummaryTotalsType, row: OptionType(MachineType) }));
/** The periods a nested series index keeps its record's totals at when it names none. */
const SPAN_PERIODS = ['month', 'quarter', 'year'] as const;

const decodeSpanWindow = decodeBeast2For(SpanWindowType);
const printTotals = printFor(RecordSummaryTotalsType);
const levelEqual = equalFor(RecordLevelType);
const machineUnjoined = equalFor(OptionType(MachineType));
const printPath = printFor(RecordNestedPathType);
const printRun = printFor(RecordNestedRunType);
const printMachineItem = printFor(MachineItemType);
const printAssemblyItem = printFor(AssemblyItemType);
const printAssemblyPath = printFor(AssemblyPathType);
const machineEntryEqual = equalFor(NestedEntryType(MachinePlacesType));
const assemblyEntryEqual = equalFor(NestedEntryType(AssemblyPlacesType));
const hallEntryEqual = equalFor(NestedEntryType(HallPlacesType));
const machineEqual = equalFor(MachineType);
const dateOrder = compareFor(DateTimeType);

/** The run an entry is in: a node's own items, its totals, its subtree's items, or a parent's mean of its members'. */
const ITEMS = variant('items', null);
const TOTALS_RUN = variant('totals', null);
const SUBTREE = variant('subtree', null);
const MEAN = variant('subtotals', { fold: variant('mean', null), aggregate: variant('mean', null) });

/** A collection's place as a nested key holds it: its field names, folded from the last. */
function pathOf(keys: readonly string[]): unknown {
  return keys.reduceRight<unknown>((rest, key) => variant('step', { key, rest }), variant('end', null));
}

/**
 * A node's path as a nested key holds it (#1540): its child rows' keys, each under the case of the rows it is a key
 * of, folded from the last.
 */
function nodePath(rows: string, keys: readonly string[]): unknown {
  return keys.reduceRight<unknown>((rest, key) => variant('step', { key: variant(rows, key), rest }), variant('end', null));
}

/** The row itself, as a search names a node's path: no child row's key, which every index prints alike. */
const ROW_ITSELF = printPath(pathOf([]) as never);
/** The part `p1` of an assembly, as a search names its path. */
const PART_P1 = printAssemblyPath(nodePath('parts', ['p1']) as never);

/** A nested key's leading fields, as a search names them: the collection's place, the row's key — its literal — the node's path, the run and the level. */
function nestedLead(collection: readonly string[], row: string, path: string, run: unknown, level: Level): string[] {
  return [printPath(pathOf(collection) as never), row, path, printRun(run as never), printLevel(variant(level, null))];
}

/** A search over one run of a nested index at one level: its tiles from `from` to before `to`. */
function nestedRange(collection: readonly string[], row: string, path: string, run: unknown, level: Level, from: number, to: number): DatasetKeySearch {
  const lead = nestedLead(collection, row, path, run, level);
  return { from: [...lead, printDateTime(new Date(from))], to: [...lead, printDateTime(new Date(to))] };
}

/** An exact search of one tile of a nested index's run. */
function nestedTile(collection: readonly string[], row: string, path: string, run: unknown, filed: { level: Level; tile: number }): DatasetKeySearch {
  return { fields: [...nestedLead(collection, row, path, run, filed.level), printDateTime(new Date(filed.tile))] };
}

/** The tiles of a level a span touches, half-open, by each one's start, with the milliseconds of each it covers; an instant covers none of its tile. */
function tilesOf(level: Level, start: number, end: number): Array<{ tile: number; ms: bigint }> {
  if (end <= start) return [{ tile: tileStart(level, start), ms: 0n }];
  const tiles: Array<{ tile: number; ms: bigint }> = [];
  for (let tile = tileStart(level, start); tile < end; tile = tileStep(level, tile, 1)) {
    tiles.push({ tile, ms: BigInt(Math.min(tileStep(level, tile, 1), end) - Math.max(tile, start)) });
  }
  return tiles;
}

/**
 * Jobs' totals a tile of a level at a time, worked out from them: under each tile's start, the jobs touching it and
 * the time of it they cover — a job counted once in every tile it touches, at whichever level.
 */
function tileTotals(level: Level, jobs: Iterable<NestedJob>): Map<number, { count: bigint; ms: bigint }> {
  const totals = new Map<number, { count: bigint; ms: bigint }>();
  for (const job of jobs) {
    for (const { tile, ms } of tilesOf(level, job.start.getTime(), job.end.getTime())) {
      const held = totals.get(tile) ?? { count: 0n, ms: 0n };
      totals.set(tile, { count: held.count + 1n, ms: held.ms + ms });
    }
  }
  return totals;
}

/** The machines: sixty, each with ten jobs over six weeks from {@link JOBS_FROM}, four hours long to forty-one days, and a load each of those days. */
function nestedMachines(): Machines {
  const machines = new SortedMap<string, Machine>(undefined, stringOrder);
  for (let m = 0; m < 60; m++) {
    const name = `M-${String(m).padStart(3, '0')}`;
    const jobs = new SortedMap<string, NestedJob>(undefined, stringOrder);
    for (let j = 0; j < 10; j++) {
      const start = JOBS_FROM.getTime() + ((m * 7 + j * 5) % 42) * DAY_MS + (j % 3) * 6 * HOUR_MS;
      jobs.set(`j-${m}-${j}`, { product: `P-${j % 4}`, start: new Date(start), end: new Date(start + JOB_HOURS[j % JOB_HOURS.length]! * HOUR_MS) });
    }
    const load = new SortedMap<Date, number>(undefined, dateOrder);
    for (let d = 0; d < 42; d++) load.set(new Date(JOBS_FROM.getTime() + d * DAY_MS), ((m * 13 + d * 7) % 100) / 100);
    machines.set(name, { name, site: `Site ${m % 3}`, status: 'up', jobs, load });
  }
  return machines;
}

/** The halls: four, each with five members, each member's load each of six weeks' days but one in four. */
function nestedHalls(): Halls {
  const halls = new SortedMap<string, Hall>(undefined, stringOrder);
  for (let h = 0; h < 4; h++) {
    const members = new SortedMap<string, Member>(undefined, stringOrder);
    for (let m = 0; m < 5; m++) {
      const load = new SortedMap<Date, number>(undefined, dateOrder);
      for (let d = 0; d < 42; d++) {
        if ((d + m) % 4 !== 0) load.set(new Date(JOBS_FROM.getTime() + d * DAY_MS), ((h * 17 + m * 11 + d * 3) % 100) / 100);
      }
      members.set(`m-${m}`, { name: `Member ${m}`, load });
    }
    halls.set(`H-${h}`, { name: `Hall ${h}`, site: `Site ${h % 2}`, members });
  }
  return halls;
}

/** Each assembly's jobs by letter: the day it starts on, after the assembly's own, and how many hours it runs. */
const PART_JOBS = { a: [0, 4], b: [7, 30], c: [9, 200], d: [14, 1_000], e: [3, 8] } as const;

/** Assembly `a`'s job of a letter: from six in the morning of its day, for its hours. */
function partJob(a: number, letter: keyof typeof PART_JOBS): NestedJob {
  const [days, hours] = PART_JOBS[letter];
  const start = JOBS_FROM.getTime() + (a + days) * DAY_MS + 6 * HOUR_MS;
  return { product: 'P-0', start: new Date(start), end: new Date(start + hours * HOUR_MS) };
}

const printJob = printFor(NestedJobType);

/**
 * The assemblies: three, each a part p1 holding p1.1 holding p1.1.1, and p2
 * beside it, a job or two each, written as East prints them and read by its
 * parser — a part is a recursive type.
 */
function nestedAssemblies(): Assemblies {
  const job = (a: number, letter: keyof typeof PART_JOBS) => `"j-${a}-${letter}":${printJob(partJob(a, letter))}`;
  const part = (name: string, jobs: string, parts = '{:}') => `(name="${name}", jobs={${jobs}}, parts=${parts})`;
  const assembly = (a: number) => {
    const deepest = part('p1.1.1', job(a, 'd'));
    const middle = part('p1.1', `${job(a, 'b')}, ${job(a, 'c')}`, `{"p1.1.1":${deepest}}`);
    return `(name="Assembly ${a}", parts={"p1":${part('p1', job(a, 'a'), `{"p1.1":${middle}}`)}, "p2":${part('p2', job(a, 'e'))}})`;
  };
  const read = parseFor(AssembliesType)(`{${[0, 1, 2].map((a) => `"A-${a}":${assembly(a)}`).join(', ')}}`);
  if (!read.success) throw new Error(`the assemblies are not a ${printType(AssembliesType)}: ${read.error}`);
  return read.value;
}

export function seriesRecordTests(setup: TestSetup<TestContext>): void {
  for (const form of RECORD_FORMS) seriesRecordTestsOf(form, setup);
}

/** The suite over records in one form. */
function seriesRecordTestsOf(form: RecordForm, setup: TestSetup<TestContext>): void {
  const jobRows = recordRows(form, JobRowType);
  // The series' windows: the first test holds their type to e3-types' `indexWindowType`.
  const series = indexEntries(form, JobPressLevelTileKeyType, JobRowType, JobRowType);
  /** A row's key as a search names it, by its id. */
  const printKey = keyLiteral(form);

  /** The content hash the record holds now. */
  const hashOf = async (ctx: TestContext, ws: string): Promise<string> => {
    const status = await datasetGetStatus(ctx.config.baseUrl, ctx.repoName, ws, jobsPath, await ctx.opts());
    assert.ok(status.hash.type === 'some', 'the record holds a state');
    return status.hash.value;
  };

  /** The record's jobs, read whole through the ordinary dataset door. */
  const jobsOf = async (ctx: TestContext, ws: string): Promise<Jobs> => {
    const { data } = await datasetGet(ctx.config.baseUrl, ctx.repoName, ws, jobsPath, await ctx.opts());
    return jobRows.decode(data as Uint8Array);
  };

  /**
   * The entries an index's searches select: the searches in one request, then
   * the runs they select, read on until every entry is in hand — each at the
   * hash given, and none joined.
   */
  const readRuns = async <E>(
    ctx: TestContext, ws: string, path: typeof jobsPath, index: string, searches: DatasetKeySearch[], hash: string,
    decode: (bytes: Uint8Array) => readonly E[],
  ): Promise<E[]> => {
    const opts = await ctx.opts();
    const base = [ctx.config.baseUrl, ctx.repoName, ws, path] as const;
    const found = await datasetFindKeys(...base, { queries: searches, index, hash }, opts);
    assert.equal(found.hash, hash, 'every search is answered at the content pinned');
    assert.equal(found.results.length, searches.length, 'an answer a search');
    let rest = found.results.filter((result) => result.count > 0)
      .map((result): [number, number] => [result.row, result.count]).sort((a, b) => a[0] - b[0]);
    const entries: E[] = [];
    while (rest.length > 0) {
      const read = await datasetGetRuns(...base, { runs: rest, hash, index }, opts);
      assert.equal(read.hash, hash, 'the runs are read at the content pinned');
      assert.ok(read.count > 0, 'a read of runs answers some of their entries');
      entries.push(...decode(read.data));
      // The runs named, less the entries in hand.
      let taken = read.count;
      const next: [number, number][] = [];
      for (const [row, count] of rest) {
        if (taken >= count) { taken -= count; continue; }
        next.push([row + taken, count - taken]);
        taken = 0;
      }
      rest = next;
    }
    return entries;
  };

  /** The series entries a block's searches select ({@link readRuns}). */
  const readSeries = (ctx: TestContext, ws: string, searches: DatasetKeySearch[], hash: string): Promise<SeriesEntry[]> =>
    readRuns(ctx, ws, jobsPath, SERIES, searches, hash, series.decode);

  /** Every total the summary holds, paged through at the hash given. */
  const readTotals = async (ctx: TestContext, ws: string, hash: string): Promise<TotalsEntry[]> => {
    const opts = await ctx.opts();
    const base = [ctx.config.baseUrl, ctx.repoName, ws, jobsPath] as const;
    const entries: TotalsEntry[] = [];
    for (let offset = 0; ;) {
      const page = await datasetGetPage(...base, { offset, limit: 1_000, index: TOTALS, hash }, opts);
      assert.equal(page.hash, hash, 'the totals are read at the content pinned');
      entries.push(...decodeTotalsWindow(page.data));
      offset += page.count;
      if (page.count === 0 || offset >= page.totalElements) return entries;
    }
  };

  /**
   * The record's totals of the weeks from `from` to before `to`, read through the summary with no key (#1732) as a
   * horizon reads them: one range of it — its `on` empty, so a bound is the week alone — then the run it selects.
   */
  const readWeekTotals = (ctx: TestContext, ws: string, hash: string, from: number, to: number): Promise<WeekTotalsEntry[]> =>
    readRuns(ctx, ws, jobsPath, WEEK_TOTALS, [{ from: [printDateTime(new Date(from))], to: [printDateTime(new Date(to))] }], hash,
      decodeWeekTotalsWindow);

  /** Holds the record's totals read of the weeks from `from` to before `to` to the ones its jobs give, each once, none joined. */
  const assertWeekTotals = (read: readonly WeekTotalsEntry[], jobs: Jobs, from: number, to: number): void => {
    const expected = [...weekTotalsOf(jobs)].filter(([week]) => week >= from && week < to);
    assert.ok(expected.length > 0, 'the jobs touch some of the weeks');
    assert.equal(read.length, expected.length, 'a total for each of the weeks a job touches, and no other');
    for (const entry of read) {
      const at = printDateTime(entry.ik.tile);
      const want = expected.find(([week]) => week === entry.ik.tile.getTime())?.[1];
      assert.ok(want !== undefined, `the totals hold the week of ${at}, which a job touches`);
      assert.ok(integerEqual(entry.value.count, want.count), `the jobs touching the week of ${at}, on any press: ${entry.value.count} read, ${want.count} there`);
      assert.ok(integerEqual(entry.value.ms, want.ms), `the time they cover of it: ${entry.value.ms} ms read, ${want.ms} there`);
      assert.ok(unjoined(entry.row, none), `the week of ${at} names no row`);
    }
  };

  /** Holds every total read to the ones the jobs give, each once, none joined. */
  const assertTotals = (read: readonly TotalsEntry[], jobs: Jobs): void => {
    const expected = totalsOf(jobs);
    assert.equal(read.length, expected.size, 'a total for each week and press a job touches, and no other');
    for (const entry of read) {
      const at = `${printDateTime(entry.ik.tile)} on ${entry.ik.key}`;
      const want = expected.get(entry.ik);
      assert.ok(want !== undefined, `the summary holds a total for ${at}, which a job touches`);
      assert.ok(integerEqual(entry.value.count, want.count), `the jobs touching ${at}: ${entry.value.count} read, ${want.count} there`);
      assert.ok(integerEqual(entry.value.ms, want.ms), `the time they cover of ${at}: ${entry.value.ms} ms read, ${want.ms} there`);
      assert.ok(unjoined(entry.row, none), `${at} names no row`);
    }
  };

  describe(`records read in two dimensions: ${form.name}`, { concurrency: false }, () => {
    /** The record of {@link JOBS} jobs, deployed and seeded once for the suite. */
    const record = templateWorkspace(setup, async (ctx, ws) => {
      const opts = await ctx.opts();
      const zipPath = await createSeriesRecordPackageZip(ctx.tempDir, PKG, VERSION, form);
      await packageImport(ctx.config.baseUrl, ctx.repoName, readFileSync(zipPath), opts);
      await workspaceCreate(ctx.config.baseUrl, ctx.repoName, ws, opts);
      await workspaceDeploy(ctx.config.baseUrl, ctx.repoName, ws, `${PKG}@${VERSION}`, opts);
      const seeded = await workspaceRecordMutate(
        ctx.config.baseUrl, ctx.repoName, ws, 'jobs', 'seed',
        { args: [encodeInt(JOBS)], actor: none, limits: none }, opts,
      );
      assertMutationCommitted(seeded, 'seeding');
    });

    /** A copy of the record, the test's own, the content hash it holds, and its jobs as it holds them. */
    const withJobs = async (t: Parameters<TestSetup<TestContext>>[0]): Promise<{ ctx: TestContext; ws: string; hash: string; jobs: Jobs }> => {
      const { ctx, workspace: ws } = await record(t);
      return { ctx, ws, hash: await hashOf(ctx, ws), jobs: await jobsOf(ctx, ws) };
    };

    it('describes its series index carrying its rows and its summary holding its totals, both built, each keyed by a press first', async (t) => {
      const { ctx, ws, hash } = await withJobs(t);
      const opts = await ctx.opts();
      const sig = await workspaceRecordDescribe(ctx.config.baseUrl, ctx.repoName, ws, 'jobs', opts);
      assert.deepEqual(sig.indexes.map(({ name, multi, summary, built }) => [name, multi, summary, built]),
        [[SERIES, true, false, true], [TOTALS, true, true, true], [WEEK_TOTALS, true, true, true]]);
      assert.ok(isTypeValueEqual(sig.indexes[0]!.keyType, toEastTypeValue(JobPressLevelTileKeyType)), 'the series is keyed by a press, a level, then a tile');
      assert.ok(isTypeValueEqual(sig.indexes[1]!.keyType, toEastTypeValue(JobPressWeekKeyType)), 'the summary by a press, then a week');
      assert.ok(isTypeValueEqual(sig.indexes[2]!.keyType, toEastTypeValue(JobWeekKeyType)), 'the summary with no key by a week alone (#1732)');
      assert.ok(isTypeValueEqual(sig.indexes[2]!.valueType, toEastTypeValue(RecordSummaryTotalsType)), 'it holds its totals too');
      assert.ok(isTypeValueEqual(sig.indexes[0]!.valueType, toEastTypeValue(JobRowType)), 'the series carries the row whole');
      assert.ok(isTypeValueEqual(sig.indexes[1]!.valueType, toEastTypeValue(RecordSummaryTotalsType)), 'the summary holds its totals');
      assert.ok(isTypeEqual(series.WindowType, indexWindowType(form.KeyType, JobPressLevelTileKeyType, JobRowType, JobRowType)),
        'the series window is e3-types\' index window');
      assert.ok(isTypeEqual(TotalsWindowType, indexWindowType(NullType, JobPressWeekKeyType, RecordSummaryTotalsType, JobRowType)),
        'the summary\'s is too, its key Null');
      const page = await datasetGetPage(ctx.config.baseUrl, ctx.repoName, ws, jobsPath, { offset: 0, limit: 1, index: SERIES, hash }, opts);
      assert.ok(page.segmentCount >= 2, `the series spans segments, got ${page.segmentCount}`);
    });

    it('answers a page, and a read of runs, as full as asked: every job\'s entry, their stored bytes well inside a page\'s', async (t) => {
      const { ctx, ws, hash } = await withJobs(t);
      const opts = await ctx.opts();
      const base = [ctx.config.baseUrl, ctx.repoName, ws, jobsPath] as const;
      const page = await datasetGetPage(...base, { offset: 0, limit: 10_000, index: SERIES, hash }, opts);
      assert.equal(BigInt(page.totalElements), JOBS, 'no job is past a year long: an entry each');
      assert.equal(BigInt(page.count), JOBS, 'every entry in one page: what bounds a page is its bytes as stored, whatever the record\'s form');
      const run = await datasetGetRuns(...base, { runs: [[0, page.totalElements]], hash, index: SERIES }, opts);
      assert.equal(BigInt(run.count), JOBS, 'and in one read of the run holding them');
    });

    it('reads a block of presses over three weeks from the series alone: a range a press a level, every job filed there once with its row, every job of the block overlapping the weeks among them', async (t) => {
      const { ctx, ws, hash, jobs } = await withJobs(t);
      const from = JOBS_FROM.getTime();
      const to = from + 3 * WEEK_MS;
      const presses = Array.from({ length: 8 }, (_, i) => `P-${1005 + i}`);
      const runs = levelRuns(from, to);
      const searches = presses.flatMap((press) => runs.map((run) => runSearch(press, run)));
      assert.equal(searches.length, 8 * 4, 'a range a press a level, whatever the span');
      const entries = await readSeries(ctx, ws, searches, hash);
      for (const entry of entries) {
        const job = jobs.get(entry.key);
        assert.ok(job !== undefined && jobEqual(entry.value, job), `${entry.key}'s entry carries its row whole`);
        assert.ok(unjoined(entry.row, none), `${entry.key} is read from the series alone, never joined`);
        assert.ok(stringEqual(entry.ik.key, job.press), `${entry.key} is filed under its press`);
      }
      // Held to the brute force: under each run, the block's jobs filed there, each once, and no other.
      const read = entries.map((entry) => `${entry.key} ${printLevel(entry.ik.level)} ${printDateTime(entry.ik.tile)}`).sort(stringOrder);
      const expected = [...jobs].filter(([, job]) => inBlock(job.press, 'P-1005', 'P-1013')).flatMap(([key, job]) => filingsOf(job)
        .filter((filed) => runs.some((run) => run.level === filed.level && filed.tile >= run.from && filed.tile < run.to))
        .map((filed) => `${key} ${printLevel(variant(filed.level, null))} ${printDateTime(new Date(filed.tile))}`)).sort(stringOrder);
      assert.deepEqual(read, expected, 'every job the runs hold, each once, and no other');
      // Every job of the block overlapping the weeks is among them: what a reader keeps by its key.
      const keys = new Set(entries.map((entry) => entry.key));
      const overlapping = [...jobs].filter(([, job]) => inBlock(job.press, 'P-1005', 'P-1013')
        && job.start.getTime() < to && Math.max(job.end.getTime(), job.start.getTime() + 1) > from).map(([key]) => key);
      assert.ok(overlapping.length > 0, 'the block has jobs those weeks');
      for (const key of overlapping) assert.ok(keys.has(key), `${key}, overlapping the weeks, is read`);
    });

    it('totals each week and press as the jobs touching it and the time of it they cover, and refuses a joined read, a placement and a membership read', async (t) => {
      const { ctx, ws, hash, jobs } = await withJobs(t);
      const opts = await ctx.opts();
      const totals = await readTotals(ctx, ws, hash);
      assertTotals(totals, jobs);
      // A summary's entry names no row: a joined read of it is refused.
      const base = [ctx.config.baseUrl, ctx.repoName, ws, jobsPath] as const;
      for (const read of [
        () => datasetGetPage(...base, { offset: 0, limit: 10, index: TOTALS, hash, join: true }, opts),
        () => datasetGetRuns(...base, { runs: [[0, 10]], hash, index: TOTALS, join: true }, opts),
      ]) {
        await assert.rejects(read, (err: unknown) => {
          assert.ok(err instanceof ApiError && err.code === 'bad_request', `a joined read of a summary is refused, got ${String(err)}`);
          assert.match(String(err.details), /index 'jobs_by_press_week_totals' of 'records\/jobs' is a summary: each entry stands for every row of its key and names none to join — read it without join/);
          return true;
        });
      }
      // Nor has it a row to place in a record segment, or to answer whether a narrowing holds.
      const entryKey = printTotalsEntryKey({ ik: totals[0]!.ik, k: null });
      for (const [read, unnamed] of [
        [() => datasetPlace(...base, { index: TOTALS, runs: [[0, 10]], hash }, opts), 'to place in a record segment'],
        [() => datasetWithin(...base, { index: TOTALS, runs: [[0, 10]], keys: [entryKey], hash }, opts), 'to answer whether a narrowing holds it'],
      ] as const) {
        await assert.rejects(read, (err: unknown) => {
          assert.ok(err instanceof ApiError && err.code === 'bad_request', `a summary is refused ${unnamed}, got ${String(err)}`);
          assert.equal(String(err.details),
            `index 'jobs_by_press_week_totals' of 'records/jobs' is a summary: each entry stands for every row of its key and names none ${unnamed}`);
          return true;
        });
      }
    });

    it('totals each week as the jobs on any press touching it, read as one range of the summary with no key, a span of weeks or a few (#1732)', async (t) => {
      const { ctx, ws, hash, jobs } = await withJobs(t);
      // The whole span: the weeks before the first job to well past the last one's end, in one search.
      const first = weekHolding(JOBS_FROM.getTime());
      const span = await readWeekTotals(ctx, ws, hash, first - 2 * WEEK_MS, first + 20 * WEEK_MS);
      assertWeekTotals(span, jobs, first - 2 * WEEK_MS, first + 20 * WEEK_MS);
      assert.ok(span.length >= 10, `ten weeks of jobs, a total each: ${span.length}`);
      // One entry a week, whatever the presses: each the sum of the week's totals in the summary by press.
      const byPress = await readTotals(ctx, ws, hash);
      for (const entry of span) {
        const week = byPress.filter((total) => total.ik.tile.getTime() === entry.ik.tile.getTime());
        const count = week.reduce((sum, total) => sum + total.value.count, 0n);
        assert.ok(week.length > 1 && integerEqual(entry.value.count, count),
          `the week of ${printDateTime(entry.ik.tile)}: ${entry.value.count}, its ${week.length} presses' ${count}`);
      }
      // A few weeks inside it: their totals alone.
      assertWeekTotals(await readWeekTotals(ctx, ws, hash, first + 3 * WEEK_MS, first + 5 * WEEK_MS), jobs, first + 3 * WEEK_MS, first + 5 * WEEK_MS);
    });

    it('a job moved three weeks on leaves the week it left, in the series and the totals, and is read and totalled where it went', async (t) => {
      const { ctx, ws, hash, jobs } = await withJobs(t);
      const opts = await ctx.opts();
      const moved = 'job-7';
      const job = jobs.get(moved)!;
      const next = new SortedMap(jobs, stringOrder);
      next.set(moved, { ...job, start: new Date(job.start.getTime() + 3 * WEEK_MS), end: new Date(job.end.getTime() + 3 * WEEK_MS) });
      // Another session moves it, through the record's patch door.
      const patched = await workspaceRecordMutate(ctx.config.baseUrl, ctx.repoName, ws, 'jobs', 'patch',
        { args: [jobRows.patch(jobs, next)], actor: none, limits: none }, opts);
      assertMutationCommitted(patched, 'the move');
      const movedHash = await hashOf(ctx, ws);
      assert.notEqual(movedHash, hash, 'the move gives the record another state');
      const now = await jobsOf(ctx, ws);
      assert.ok(jobEqual(now.get(moved)!, next.get(moved)!), 'the record holds the job where it was moved to');

      // An exact search names the key's own fields: its `on`, empty here, printed whole, then the press, the level and the tile (#1432, #1433).
      const exact = (filed: { level: Level; tile: number }): DatasetKeySearch => ({
        fields: [printOn({}), printString(job.press), printLevel(variant(filed.level, null)), printDateTime(new Date(filed.tile))],
      });
      for (const filed of filingsOf(job)) {
        const read = await readSeries(ctx, ws, [exact(filed)], movedHash);
        assert.ok(!read.some((entry) => stringEqual(entry.key, moved)), `the moved job has left the ${filed.level} of ${printDateTime(new Date(filed.tile))}`);
      }
      for (const filed of filingsOf(next.get(moved)!)) {
        const read = await readSeries(ctx, ws, [exact(filed)], movedHash);
        const entry = read.find((e) => stringEqual(e.key, moved));
        assert.ok(entry !== undefined && jobEqual(entry.value, next.get(moved)!), `it is read in the ${filed.level} of ${printDateTime(new Date(filed.tile))}, its row as moved`);
      }
      assertTotals(await readTotals(ctx, ws, movedHash), now);
      // And the record's totals a week (#1732): the week it left counts one fewer, the one it went to one more.
      const first = weekHolding(JOBS_FROM.getTime());
      assertWeekTotals(await readWeekTotals(ctx, ws, movedHash, first - 2 * WEEK_MS, first + 20 * WEEK_MS), now, first - 2 * WEEK_MS, first + 20 * WEEK_MS);
    });

    it('reads a job a hundred days long, and one three years long, once each among a block\'s runs, each filed where its length fits', async (t) => {
      const { ctx, ws, jobs } = await withJobs(t);
      const opts = await ctx.opts();
      const from = JOBS_FROM.getTime() + WEEK_MS;
      const long = new SortedMap(jobs, stringOrder);
      long.set('job-season', { press: 'P-1005', start: new Date(from), end: new Date(from + 100 * DAY_MS), title: 'A season' });
      long.set('job-years', { press: 'P-1005', start: new Date(from - DAY_MS), end: new Date(from + 3 * 365 * DAY_MS), title: 'Three years' });
      const patched = await workspaceRecordMutate(ctx.config.baseUrl, ctx.repoName, ws, 'jobs', 'patch',
        { args: [jobRows.patch(jobs, long)], actor: none, limits: none }, opts);
      assertMutationCommitted(patched, 'the long jobs');
      const hash = await hashOf(ctx, ws);
      // A hundred days is past a quarter's ninety: filed once, under its year; three years under each of the four it touches.
      assert.deepEqual(filingsOf(long.get('job-season')!).map((filed) => filed.level), ['year']);
      assert.equal(filingsOf(long.get('job-years')!).length, 4);
      const runs = levelRuns(from, from + WEEK_MS);
      const entries = await readSeries(ctx, ws, runs.map((run) => runSearch('P-1005', run)), hash);
      const ofKey = (key: string) => entries.filter((entry) => stringEqual(entry.key, key));
      assert.equal(ofKey('job-season').length, 1, 'the season is read once');
      assert.ok(ofKey('job-years').length >= 1, 'the three years are read under each year the runs hold');
      assert.deepEqual([...new Set(entries.map((entry) => entry.key))].filter((key) => key === 'job-season' || key === 'job-years').sort(stringOrder),
        ['job-season', 'job-years'], 'a reader keeps each once, by its key');
      for (const entry of [...ofKey('job-season'), ...ofKey('job-years')]) {
        assert.ok(jobEqual(entry.value, long.get(entry.key)!), `${entry.key} carries its row whole`);
      }
      assertTotals(await readTotals(ctx, ws, hash), await jobsOf(ctx, ws));
    });
  });

  /** Writes a nested record through its patch door. */
  const writeNested = async (ctx: TestContext, ws: string, record: string, patch: Uint8Array): Promise<void> => {
    const written = await workspaceRecordMutate(ctx.config.baseUrl, ctx.repoName, ws, record, 'patch',
      { args: [patch], actor: none, limits: none }, await ctx.opts());
    assertMutationCommitted(written, `the ${record}`);
  };

  /** The content hash a nested record holds now. */
  const nestedHash = async (ctx: TestContext, ws: string, record: string): Promise<string> => {
    const status = await datasetGetStatus(ctx.config.baseUrl, ctx.repoName, ws, recordAt(record), await ctx.opts());
    assert.ok(status.hash.type === 'some', `${record} holds a state`);
    return status.hash.value;
  };

  describe(`records nesting what they file, read through their nested series index: ${form.name}`, { concurrency: false }, () => {
    const machineRows = recordRows(form, MachineType);
    // Each nested index's windows: an entry's key, its row's, what it carries, and no row — a nested index is read alone.
    const MachinesKeyType = machinesKey(form.KeyType);
    const machinesInTime = indexEntries(form, MachinesKeyType, NestedEntryType(MachinePlacesType), MachineType);
    const hallsInTime = indexEntries(form, hallsKey(form.KeyType), NestedEntryType(HallPlacesType), HallType);
    const assembliesInTime = indexEntries(form, assembliesKey(form.KeyType), NestedEntryType(AssemblyPlacesType), AssemblyType);

    /** The rows the records hold, as written. */
    const machines = nestedMachines();
    const halls = nestedHalls();
    const assemblies = nestedAssemblies();

    /** The records nesting what they file, deployed and written through their patch doors once for the suite. */
    const records = templateWorkspace(setup, async (ctx, ws) => {
      const opts = await ctx.opts();
      const zipPath = await createNestedSeriesPackageZip(ctx.tempDir, NESTED_PKG, VERSION, form);
      await packageImport(ctx.config.baseUrl, ctx.repoName, readFileSync(zipPath), opts);
      await workspaceCreate(ctx.config.baseUrl, ctx.repoName, ws, opts);
      await workspaceDeploy(ctx.config.baseUrl, ctx.repoName, ws, `${NESTED_PKG}@${VERSION}`, opts);
      await writeNested(ctx, ws, 'machines', machineRows.patch(new Map(), machines));
      await writeNested(ctx, ws, 'halls', recordRows(form, HallType).patch(new Map(), halls));
      await writeNested(ctx, ws, 'assemblies', recordRows(form, AssemblyType).patch(new Map(), assemblies));
    });

    /** A copy of the records, the test's own, and the rows written. */
    const withNested = async (t: Parameters<TestSetup<TestContext>>[0]): Promise<{ ctx: TestContext; ws: string; machines: Machines; halls: Halls; assemblies: Assemblies }> => {
      const { ctx, workspace: ws } = await records(t);
      return { ctx, ws, machines, halls, assemblies };
    };

    it('describes the machines\' nested index, keyed by place, row, path, run, level, tile and item, and their other index carrying each machine without its collections', async (t) => {
      const { ctx, ws, machines } = await withNested(t);
      const opts = await ctx.opts();
      const sig = await workspaceRecordDescribe(ctx.config.baseUrl, ctx.repoName, ws, 'machines', opts);
      const nested = sig.indexes.find((index) => stringEqual(index.name, 'machines_in_time'));
      const bySite = sig.indexes.find((index) => stringEqual(index.name, 'machines_by_site'));
      assert.ok(nested !== undefined && nested.built && nested.multi, 'the nested index is built, a row filing many entries');
      assert.ok(isTypeValueEqual(nested.keyType, toEastTypeValue(MachinesKeyType)), 'keyed by place, row, path, run, level, tile and item, its jobs\' ids in their own type');
      assert.ok(isTypeValueEqual(nested.valueType, toEastTypeValue(NestedEntryType(MachinePlacesType))), 'carrying an item, its totals or a subtotal');
      assert.ok(isTypeEqual(machinesInTime.WindowType, indexWindowType(form.KeyType, MachinesKeyType, NestedEntryType(MachinePlacesType), MachineType)),
        'its window is e3-types\' index window');
      assert.ok(bySite !== undefined && isTypeValueEqual(bySite.keyType, toEastTypeValue(StringType)), 'machines_by_site is keyed by the site');
      assert.ok(isTypeValueEqual(bySite.valueType, toEastTypeValue(MachineType)), 'machines_by_site carries a machine');
      // A page of it, read without a join: each machine without its jobs and its load.
      const sited = indexEntries(form, StringType, MachineType, MachineType);
      assert.ok(isTypeEqual(sited.WindowType, indexWindowType(form.KeyType, StringType, MachineType, MachineType)), 'its window too');
      const hash = await nestedHash(ctx, ws, 'machines');
      const page = await datasetGetPage(ctx.config.baseUrl, ctx.repoName, ws, recordAt('machines'),
        { offset: 0, limit: 100, index: 'machines_by_site', hash }, opts);
      const entries = sited.decode(page.data);
      assert.equal(entries.length, machines.size, 'every machine, once');
      const jobs = new SortedMap<string, NestedJob>(undefined, stringOrder);
      const load = new SortedMap<Date, number>(undefined, dateOrder);
      for (const entry of entries) {
        const machine = machines.get(entry.key);
        assert.ok(machine !== undefined && machineEqual(entry.value, { ...machine, jobs, load }), `${entry.key} is carried without its collections`);
        assert.ok(entry.row.type === 'none', `${entry.key} is read from the index alone`);
      }
    });

    it('reads a block of fifty machines\' jobs over three weeks as a range a machine a level, in one request: every job filed there once, carried whole', async (t) => {
      const { ctx, ws, machines } = await withNested(t);
      const hash = await nestedHash(ctx, ws, 'machines');
      const from = JOBS_FROM.getTime() + WEEK_MS;
      const to = from + 3 * WEEK_MS;
      const runs = levelRuns(from, to);
      const block = [...machines.keys()].slice(5, 55);
      const searches = block.flatMap((row) => runs.map((run) => nestedRange(['jobs'], printKey(row), ROW_ITSELF, ITEMS, run.level, run.from, run.to)));
      assert.equal(searches.length, 50 * 4, 'a range a machine a level, whatever the span');
      const entries = await readRuns(ctx, ws, recordAt('machines'), 'machines_in_time', searches, hash, machinesInTime.decode);
      const read: string[] = [];
      for (const entry of entries) {
        assert.ok(entry.ik.item.type === 'id', `${entry.key}: a job, by its id`);
        // The job's id, out of its collection's case of the index's ids.
        const id: string = entry.ik.item.value.value;
        const job = machines.get(entry.key)?.jobs.get(id);
        assert.ok(job !== undefined && machineEntryEqual(entry.value, variant('item', variant('jobs', job))), `${entry.key} ${id} is carried whole`);
        assert.ok(entry.row.type === 'none', `${entry.key} ${id} is read from the index alone`);
        read.push(`${entry.key} ${printMachineItem(entry.ik.item)} ${printLevel(entry.ik.level)} ${printDateTime(entry.ik.tile)}`);
      }
      // Held to the brute force: under each run, the block's jobs filed there, each once, and no other.
      const expected = block.flatMap((row) => [...machines.get(row)!.jobs].flatMap(([id, job]) => filingsOf(job)
        .filter((filed) => runs.some((run) => run.level === filed.level && filed.tile >= run.from && filed.tile < run.to))
        .map((filed) => `${row} ${printMachineItem(variant('id', variant('jobs', id)))} ${printLevel(variant(filed.level, null))} ${printDateTime(new Date(filed.tile))}`)));
      assert.ok(expected.length > 0, 'the block has jobs those weeks');
      assert.deepEqual(read.sort(stringOrder), expected.sort(stringOrder), 'every job the runs hold, each once, and no other');
    });

    it('keeps each machine\'s totals of its jobs and its load a month at a time: how many, the time they cover, and the load\'s sum, least, greatest and last', async (t) => {
      const { ctx, ws, machines } = await withNested(t);
      const hash = await nestedHash(ctx, ws, 'machines');
      const from = tileStep('month', tileStart('month', JOBS_FROM.getTime()), -2);
      const to = tileStep('month', from, 8);
      const searches = [...machines.keys()].flatMap((row) => [
        nestedRange(['jobs'], printKey(row), ROW_ITSELF, TOTALS_RUN, 'month', from, to), nestedRange(['load'], printKey(row), ROW_ITSELF, TOTALS_RUN, 'month', from, to),
      ]);
      const entries = await readRuns(ctx, ws, recordAt('machines'), 'machines_in_time', searches, hash, machinesInTime.decode);
      // Worked out from the rows: each machine's jobs a month, and its load's values in key order.
      const where = (row: string, collection: string, month: number) => `${row} ${collection} ${printDateTime(new Date(month))}`;
      const expected = new Map<string, unknown>();
      for (const [row, machine] of machines) {
        for (const [month, totals] of tileTotals('month', machine.jobs.values())) {
          expected.set(where(row, 'jobs', month), variant('totals', { count: totals.count, ms: totals.ms, values: none, byKey: none }));
        }
        const loads = new Map<number, { count: bigint; sum: number; min: number; max: number; last: number }>();
        for (const [at, value] of machine.load) {
          const month = tileStart('month', at.getTime());
          const held = loads.get(month);
          loads.set(month, held === undefined ? { count: 1n, sum: value, min: value, max: value, last: value }
            : { count: held.count + 1n, sum: held.sum + value, min: Math.min(held.min, value), max: Math.max(held.max, value), last: value });
        }
        for (const [month, { count, sum, min, max, last }] of loads) {
          expected.set(where(row, 'load', month), variant('totals', { count, ms: 0n, values: some({ sum, min, max, last }), byKey: none }));
        }
      }
      assert.equal(entries.length, expected.size, 'a total for each month a machine\'s jobs or load touch, and no other');
      for (const entry of entries) {
        const collection = stringEqual(printPath(entry.ik.collection), printPath(pathOf(['jobs']) as never)) ? 'jobs' : 'load';
        const at = where(entry.key, collection, entry.ik.tile.getTime());
        const want = expected.get(at);
        assert.ok(want !== undefined && machineEntryEqual(entry.value, want as never), `${at}: ${printFor(NestedEntryType(MachinePlacesType))(entry.value)}`);
      }
    });

    it('keeps a hall\'s mean of its members\' loads a week at a time, read as one range: each member\'s mean of its days, and their mean', async (t) => {
      const { ctx, ws, halls } = await withNested(t);
      const hash = await nestedHash(ctx, ws, 'halls');
      const from = tileStep('week', weekHolding(JOBS_FROM.getTime()), -2);
      const to = tileStep('week', from, 12);
      const entries = await readRuns(ctx, ws, recordAt('halls'), 'halls_in_time',
        [nestedRange(['members', 'load'], printKey('H-1'), ROW_ITSELF, MEAN, 'week', from, to)], hash, hallsInTime.decode);
      // Worked out from the rows: each member's values a week, in key order, their mean; the hall's, its members' means' mean, in theirs.
      const means = new Map<number, number[]>();
      for (const member of halls.get('H-1')!.members.values()) {
        const weeks = new Map<number, { sum: number; n: number }>();
        for (const [at, value] of member.load) {
          const week = weekHolding(at.getTime());
          const held = weeks.get(week) ?? { sum: 0, n: 0 };
          weeks.set(week, { sum: held.sum + value, n: held.n + 1 });
        }
        for (const [week, { sum, n }] of weeks) means.set(week, [...(means.get(week) ?? []), sum / n]);
      }
      assert.equal(entries.length, means.size, 'a subtotal for each week a member\'s value touches, and no other');
      for (const entry of entries) {
        const week = printDateTime(entry.ik.tile);
        const own = means.get(entry.ik.tile.getTime());
        assert.ok(own !== undefined && stringEqual(entry.key, 'H-1'), `the week of ${week} is H-1's, which a member's value touches`);
        const mean = own.reduce((sum, value) => sum + value, 0) / own.length;
        assert.ok(hallEntryEqual(entry.value, variant('subtotal', mean)), `the week of ${week}: ${printFor(NestedEntryType(HallPlacesType))(entry.value)}, the members' ${mean}`);
      }
    });

    it('files each part\'s jobs under every part above it too, read under a part as one range a level: its subtree\'s jobs, each once, by their path beneath it', async (t) => {
      const { ctx, ws } = await withNested(t);
      const hash = await nestedHash(ctx, ws, 'assemblies');
      const runs = levelRuns(JOBS_FROM.getTime(), JOBS_FROM.getTime() + 8 * WEEK_MS);
      const searches = runs.map((run) => nestedRange(['parts', 'jobs'], printKey('A-0'), PART_P1, SUBTREE, run.level, run.from, run.to));
      assert.equal(searches.length, 4, 'a range a level');
      const entries = await readRuns(ctx, ws, recordAt('assemblies'), 'assemblies_in_time', searches, hash, assembliesInTime.decode);
      // Beneath p1: p1.1's two jobs and p1.1.1's one — p1's own is in its items, not its subtree.
      const beneath = [{ path: ['p1.1'], letter: 'b' }, { path: ['p1.1'], letter: 'c' }, { path: ['p1.1', 'p1.1.1'], letter: 'd' }] as const;
      const expected = beneath.flatMap(({ path, letter }) => filingsOf(partJob(0, letter)).map((filed) =>
        `${printAssemblyItem(variant('under', { path: nodePath('parts', path), id: variant('parts.jobs', `j-0-${letter}`) }) as never)} ${printLevel(variant(filed.level, null))} ${printDateTime(new Date(filed.tile))}`));
      const read = entries.map((entry) => `${printAssemblyItem(entry.ik.item)} ${printLevel(entry.ik.level)} ${printDateTime(entry.ik.tile)}`);
      assert.deepEqual(read.sort(stringOrder), expected.sort(stringOrder), 'every job beneath p1, each once, and no other');
      for (const entry of entries) {
        assert.ok(stringEqual(printAssemblyPath(entry.ik.path), PART_P1), 'filed under p1');
        assert.ok(entry.ik.item.type === 'under', 'a job beneath it, by its path and id');
        const letter = entry.ik.item.value.id.value.slice(-1) as keyof typeof PART_JOBS;
        assert.ok(assemblyEntryEqual(entry.value, variant('item', variant('parts', variant('jobs', partJob(0, letter))))),
          `${letter} is carried whole`);
      }
    });

    it('reads a job moved three weeks on where it went, and not where it was, and totals the months as the jobs then give them', async (t) => {
      const { ctx, ws, machines } = await withNested(t);
      const row = 'M-007';
      const id = 'j-7-0';
      const machine = machines.get(row)!;
      const job = machine.jobs.get(id)!;
      const moved = { ...job, start: new Date(job.start.getTime() + 3 * WEEK_MS), end: new Date(job.end.getTime() + 3 * WEEK_MS) };
      const jobs = new SortedMap(machine.jobs, stringOrder);
      jobs.set(id, moved);
      const next = new SortedMap(machines, stringOrder);
      next.set(row, { ...machine, jobs });
      // Another session moves it, through the record's patch door.
      await writeNested(ctx, ws, 'machines', machineRows.patch(machines, next));
      const hash = await nestedHash(ctx, ws, 'machines');
      const itemEqual = equalFor(MachineItemType);
      const tile = (filed: { level: Level; tile: number }) =>
        readRuns(ctx, ws, recordAt('machines'), 'machines_in_time', [nestedTile(['jobs'], printKey(row), ROW_ITSELF, ITEMS, filed)], hash, machinesInTime.decode);
      for (const filed of filingsOf(job)) {
        const read = await tile(filed);
        assert.ok(!read.some((entry) => itemEqual(entry.ik.item, variant('id', variant('jobs', id)))), `${id} has left the ${filed.level} of ${printDateTime(new Date(filed.tile))}`);
      }
      for (const filed of filingsOf(moved)) {
        const entry = (await tile(filed)).find((e) => itemEqual(e.ik.item, variant('id', variant('jobs', id))));
        assert.ok(entry !== undefined && machineEntryEqual(entry.value, variant('item', variant('jobs', moved))),
          `${id} is read in the ${filed.level} of ${printDateTime(new Date(filed.tile))}, as moved`);
      }
      const from = tileStep('month', tileStart('month', JOBS_FROM.getTime()), -2);
      const totals = await readRuns(ctx, ws, recordAt('machines'), 'machines_in_time',
        [nestedRange(['jobs'], printKey(row), ROW_ITSELF, TOTALS_RUN, 'month', from, tileStep('month', from, 8))], hash, machinesInTime.decode);
      const expected = tileTotals('month', jobs.values());
      assert.equal(totals.length, expected.size, 'a total for each month its jobs touch');
      for (const entry of totals) {
        const want = expected.get(entry.ik.tile.getTime());
        assert.ok(want !== undefined && machineEntryEqual(entry.value, variant('totals', { count: want.count, ms: want.ms, values: none, byKey: none })),
          `${printDateTime(entry.ik.tile)}: ${printFor(NestedEntryType(MachinePlacesType))(entry.value)}`);
      }
    });

    it('keeps each collection\'s totals across every machine a month, a quarter and a year at a time in the span beside the index, each period read as one range, and keeps them as a job moves (#1739)', async (t) => {
      const { ctx, ws, machines } = await withNested(t);
      const opts = await ctx.opts();
      const SPAN = nestedSpanName('machines_in_time');
      const sig = await workspaceRecordDescribe(ctx.config.baseUrl, ctx.repoName, ws, 'machines', opts);
      const span = sig.indexes.find((index) => stringEqual(index.name, SPAN));
      assert.ok(span !== undefined && span.built && span.summary, 'the span is built, a summary beside the nested index');
      assert.ok(isTypeValueEqual(span.keyType, toEastTypeValue(NestedSpanKeyType)), 'keyed by a collection\'s place, a period, then a tile of it');
      assert.ok(isTypeValueEqual(span.valueType, toEastTypeValue(RecordSummaryTotalsType)), 'holding totals');
      assert.ok(isTypeEqual(SpanWindowType, indexWindowType(NullType, NestedSpanKeyType, RecordSummaryTotalsType, MachineType)),
        'its window is e3-types\' index window, its key Null');

      /** One period of a collection's span, as a horizon reads it: one range of it, its tiles from two before the first job's to before the eighth on. */
      const periodOf = (hash: string, collection: string, period: Level) => {
        const lead = [printPath(pathOf([collection]) as never), printLevel(variant(period, null))];
        const from = tileStep(period, tileStart(period, JOBS_FROM.getTime()), -2);
        return readRuns(ctx, ws, recordAt('machines'), SPAN,
          [{ from: [...lead, printDateTime(new Date(from))], to: [...lead, printDateTime(new Date(tileStep(period, from, 8)))] }], hash, decodeSpanWindow);
      };
      /** Holds the span, a period at a time, to what the rows give: every machine's jobs touching a tile and the time of it they cover, and its loads in it. */
      const assertSpan = async (rows: Machines, when: string): Promise<void> => {
        const hash = await nestedHash(ctx, ws, 'machines');
        for (const period of SPAN_PERIODS) {
          const loads = new Map<number, { count: bigint; ms: bigint }>();
          for (const machine of rows.values()) {
            for (const at of machine.load.keys()) {
              const tile = tileStart(period, at.getTime());
              loads.set(tile, { count: (loads.get(tile)?.count ?? 0n) + 1n, ms: 0n });
            }
          }
          const expected = { jobs: tileTotals(period, [...rows.values()].flatMap((machine) => [...machine.jobs.values()])), load: loads };
          for (const collection of ['jobs', 'load'] as const) {
            const entries = await periodOf(hash, collection, period);
            assert.equal(entries.length, expected[collection].size, `${when}, a total for each ${period} the machines' ${collection} touch, and no other`);
            for (const entry of entries) {
              const at = `${when}, the ${collection} of the ${period} of ${printDateTime(entry.ik.tile)}`;
              const want = expected[collection].get(entry.ik.tile.getTime());
              assert.ok(levelEqual(entry.ik.level, variant(period, null)), `${at}: read under its period`);
              assert.ok(want !== undefined && integerEqual(entry.value.count, want.count) && integerEqual(entry.value.ms, want.ms),
                `${at}: ${printTotals(entry.value)} read, ${want === undefined ? 'none' : printTotals(want)} there`);
              assert.ok(machineUnjoined(entry.row, none), `${at} names no row`);
            }
          }
        }
      };
      // As written, from nothing: every row read whole.
      await assertSpan(machines, 'as written');
      // Another session moves a job a quarter on, into the next year, through the record's patch door: each period's
      // totals are kept from what the patch touched, and are what the rows then give.
      const row = 'M-007';
      const id = 'j-7-0';
      const machine = machines.get(row)!;
      const job = machine.jobs.get(id)!;
      const jobs = new SortedMap(machine.jobs, stringOrder);
      jobs.set(id, { ...job, start: new Date(job.start.getTime() + 13 * WEEK_MS), end: new Date(job.end.getTime() + 13 * WEEK_MS) });
      const next = new SortedMap(machines, stringOrder);
      next.set(row, { ...machine, jobs });
      assert.notEqual(tileStart('year', jobs.get(id)!.start.getTime()), tileStart('year', job.start.getTime()), 'the move crosses a year, so every period\'s totals change');
      await writeNested(ctx, ws, 'machines', machineRows.patch(machines, next));
      await assertSpan(next, 'a job moved');
    });
  });
}
