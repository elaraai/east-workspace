/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A wide view's key searches, asked again: what the segments a server keeps
 * between requests save it (#1837).
 *
 * A board of many presses, a row a press, asks e3 one batch of key searches
 * each time its view rests, as a page does when every row of a plan is
 * expanded: a range a press a level of the record's series index, over the
 * half year in view (`findKeys`). The server walks each segment the searches'
 * bounds land in once — its keys decoded and checked, where each row starts
 * noted — and keeps it, to its budget. A view of many presses lands in more
 * segments than the default budget, 64 MiB, holds, so the same batch asked
 * again walks them all again; a server given a budget that holds them walks
 * none.
 *
 * The batch is asked of two servers over one repository: one whose kept
 * segments cannot hold the view's, and one given a budget that holds them
 * (`keptSegmentsBytes`, as `e3-api-server --kept-segments` gives it). Small
 * scale runs in CI and checks the counts — asked again, the first server walks
 * the view's segments again and the second walks none, and every answer is the
 * same — never a time. There the view's segments weigh far less than 64 MiB,
 * so the first server is given a budget of a byte, which keeps the segment
 * read last alone. `E3_KEPT_BENCH=1` runs it at a wide view's size — 1,070
 * presses, 2,000,000 jobs over three years, and every press in view: 4,280
 * searches, each landing in a segment or two of its own — the first server
 * given no budget and the second 2 GiB, and prints for each the segments the
 * batch walked and its time, the first time and asked again, the median of
 * three:
 *
 *     E3_KEPT_BENCH=1 node --test dist/kept-segments-bench.spec.js
 *
 * `E3_KEPT_BENCH_PRESSES`, `E3_KEPT_BENCH_JOBS` and `E3_KEPT_BENCH_VIEW` (the
 * presses in view, from the middle of the works) set the sizes, and
 * `E3_KEPT_BENCH_KEPT` the second server's budget, as `--kept-segments` takes
 * it. The repository is made under the system's temporary directory
 * (`TMPDIR`): at full scale it holds some hundreds of megabytes.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import e3 from '@elaraai/e3';
import { datasetFindKeys, datasetGetStatus, type DatasetKeySearch } from '@elaraai/e3-api-client';
import { createServer, type Server } from '@elaraai/e3-api-server';
import { decodedSegmentStats } from '@elaraai/e3-api-server/handlers';
import { parseMemory } from '@elaraai/e3-core';
import { RecordLevelType } from '@elaraai/e3-types';
import { DateTimeType, DictType, StringType, StructType, encodeBeast2PagedFor, printFor, variant, type ValueTypeOf } from '@elaraai/east';
import { createTestDir, removeTestDir, runE3Command } from './helpers.js';

const full = process.env.E3_KEPT_BENCH === '1';

/** A size: the environment's, or the full run's, or the suite's. */
function sizeOf(name: string, small: number, large: number): number {
  const given = process.env[name];
  if (given === undefined) return full ? large : small;
  const size = Number(given);
  assert.ok(Number.isInteger(size) && size > 0, `${name} is a whole number of 1 or more, not ${given}`);
  return size;
}

const PRESSES = sizeOf('E3_KEPT_BENCH_PRESSES', 40, 1_070);
const JOBS = sizeOf('E3_KEPT_BENCH_JOBS', 12_000, 2_000_000);
/** How many presses the view holds: every press at full scale, and at most the works' in the suite. */
const VIEW = sizeOf('E3_KEPT_BENCH_VIEW', Math.min(30, PRESSES), PRESSES);
assert.ok(VIEW <= PRESSES, `a view of ${VIEW} presses fits the works' ${PRESSES}`);
/** The second server's budget: one that holds the view's segments. */
const KEPT_TEXT = process.env.E3_KEPT_BENCH_KEPT ?? '2G';
const KEPT = parseMemory(KEPT_TEXT) ?? assert.fail(`E3_KEPT_BENCH_KEPT is a size, as 2G, not ${KEPT_TEXT}`);

/** A print job: the press it runs on, and when it runs. */
const JobType = StructType({ press: StringType, start: DateTimeType, end: DateTimeType });
const JobsType = DictType(StringType, JobType);
type Job = ValueTypeOf<typeof JobType>;
const BY_PRESS = 'jobs_by_press';
/** The levels a series index of week tiles files at. */
const LEVELS = ['week', 'month', 'quarter', 'year'] as const;

const HOUR_MS = 3_600_000;
const WEEK_MS = 7 * 24 * HOUR_MS;
/** Where the jobs start, and their span: three years of hours. */
const FROM = Date.UTC(2024, 0, 1);
const SPAN_HOURS = 3 * 365 * 24;
/** The view's weeks: half a year from the middle of the span. */
const WINDOW_FROM = FROM + 78 * WEEK_MS;
const WINDOW_TO = WINDOW_FROM + 26 * WEEK_MS;

const padded = (n: number, width: number): string => String(n).padStart(width, '0');
const pressKey = (press: number): string => `P-${padded(press, 5)}`;

/**
 * The record's jobs: job `i` on press `i mod PRESSES`, a press's jobs spread
 * evenly over the span; most a few hours to a few days long, filed at the
 * week, one in ten 200 hours, filed at the month, and one in a hundred 1,000
 * hours, filed at the quarter.
 */
function jobs(): Map<string, Job> {
  const stride = Math.max(1, Math.floor(SPAN_HOURS / Math.ceil(JOBS / PRESSES)));
  const out = new Map<string, Job>();
  for (let i = 0; i < JOBS; i++) {
    const press = i % PRESSES;
    const hours = Math.floor(i / PRESSES) * stride + ((i * 7919) % stride);
    const nth = Math.floor(i / PRESSES) + press;
    const length = nth % 100 === 0 ? 1_000 : nth % 10 === 0 ? 200 : 4 + (nth % 60);
    const start = FROM + hours * HOUR_MS;
    out.set(`j${padded(i, 8)}`, { press: pressKey(press), start: new Date(start), end: new Date(start + length * HOUR_MS) });
  }
  return out;
}

const printString = printFor(StringType);
const printLevel = printFor(RecordLevelType);
const printDateTime = printFor(DateTimeType);

/** The view's searches: a range a press a level, over its weeks, for each press in view from the middle of the works. */
const SEARCHES: DatasetKeySearch[] = Array.from({ length: VIEW }, (_x, i) => pressKey(Math.floor((PRESSES - VIEW) / 2) + i))
  .flatMap((press) => LEVELS.map((level) => {
    const lead = [printString(press), printLevel(variant(level, null))];
    return { from: [...lead, printDateTime(new Date(WINDOW_FROM))], to: [...lead, printDateTime(new Date(WINDOW_TO))] };
  }));

/** One ask of the batch: its answers, the segments the server walked for it, and its time. */
interface Asked {
  readonly results: readonly { found: boolean; row: number; count: number }[];
  readonly walked: number;
  readonly ms: number;
}

describe('a wide view\'s key searches, asked again', { concurrency: false }, () => {
  let testDir: string;
  /** A server whose kept segments cannot hold the view's: given none at full scale, a byte in the suite. */
  let short: Server;
  /** A server given a budget that holds them. */
  let holding: Server;
  let hash: string;
  const opts = { token: null };
  const path = [variant('field', 'records'), variant('field', 'jobs')];

  const ask = async (server: Server): Promise<Asked> => {
    const before = decodedSegmentStats().decodes;
    const started = performance.now();
    const found = await datasetFindKeys(`http://localhost:${server.port}`, 'bench', 'ws', path, { queries: SEARCHES, index: BY_PRESS, hash }, opts);
    return { results: found.results, walked: decodedSegmentStats().decodes - before, ms: performance.now() - started };
  };

  before(async () => {
    testDir = createTestDir();
    const reposDir = join(testDir, 'repos');
    mkdirSync(reposDir, { recursive: true });
    const repoDir = join(reposDir, 'bench');
    const run = async (what: string, args: string[]): Promise<void> => {
      const started = performance.now();
      const done = await runE3Command(args, testDir);
      assert.equal(done.exitCode, 0, `${what} failed: ${done.stderr}`);
      if (full) console.log(`${what}: ${((performance.now() - started) / 1000).toFixed(1)} s`);
    };

    // The record, with no first state of its own: it is seeded from a file, as a large record is.
    const record = e3.record('jobs', JobsType, {
      indexes: (index) => ({ [BY_PRESS]: index.flatSeries({ key: 'press', from: 'start', to: 'end', tile: 'week' }) }),
      mutations: (mutation) => ({ patch: mutation.patch() }),
    });
    const zipPath = join(testDir, 'kept-bench.zip');
    await e3.export(e3.package('kept-bench', '1.0.0', record), zipPath);
    const seedPath = join(testDir, 'jobs.beast2');
    writeFileSync(seedPath, encodeBeast2PagedFor(JobsType)(jobs()));

    await run('repo create', ['repo', 'create', repoDir]);
    await run('package import', ['package', 'import', repoDir, zipPath]);
    await run('workspace create', ['workspace', 'create', repoDir, 'ws']);
    await run('workspace deploy', ['workspace', 'deploy', repoDir, 'ws', 'kept-bench@1.0.0']);
    await run(`seed of ${JOBS} jobs`, ['seed', repoDir, 'jobs', seedPath, '-w', 'ws']);

    short = await createServer({ reposDir, port: 0, host: 'localhost', ...(!full && { keptSegmentsBytes: 1 }) });
    holding = await createServer({ reposDir, port: 0, host: 'localhost', keptSegmentsBytes: KEPT });
    await short.start();
    await holding.start();
    const status = await datasetGetStatus(`http://localhost:${short.port}`, 'bench', 'ws', path, opts);
    assert.ok(status.hash.type === 'some', 'the record holds a state');
    hash = status.hash.value;
  });

  after(async () => {
    await short?.stop();
    await holding?.stop();
    if (testDir !== undefined) removeTestDir(testDir);
  });

  it('walks the view\'s segments again where the server cannot keep them, and none where its budget holds them', async () => {
    const shortFirst = await ask(short);
    const shortAgain = await ask(short);
    const heldFirst = await ask(holding);
    const heldAgain = await ask(holding);

    assert.equal(shortFirst.results.length, SEARCHES.length);
    assert.ok(shortFirst.results.some((result) => result.count > 0), 'the view holds jobs');
    for (const asked of [shortAgain, heldFirst, heldAgain]) assert.deepEqual(asked.results, shortFirst.results, 'every ask is answered alike');
    assert.ok(shortFirst.walked >= 2, `the view lands in several segments: ${shortFirst.walked}`);
    assert.equal(heldFirst.walked, shortFirst.walked, 'each server walks the view\'s segments the first time');
    assert.equal(heldAgain.walked, 0, 'a server whose budget holds them walks none of them again');
    // The segment read last stays, whatever the budget, and may be one the batch asks for again.
    if (!full) assert.ok(shortAgain.walked >= shortFirst.walked - 1, `a server that cannot keep them walks them again: ${shortAgain.walked}`);

    if (full) {
      for (const [name, server, first, again] of [
        ['given no budget (64 MiB)', short, shortFirst, shortAgain],
        [`given ${KEPT_TEXT}`, holding, heldFirst, heldAgain],
      ] as const) {
        const times = [again.ms, (await ask(server)).ms, (await ask(server)).ms].sort((a, b) => a - b);
        console.log(
          `${name.padEnd(26)} ${SEARCHES.length} searches: ${String(first.walked).padStart(5)} segments walked, `
          + `${first.ms.toFixed(0).padStart(6)} ms first; ${String(again.walked).padStart(5)} walked, ${times[1]!.toFixed(0).padStart(6)} ms asked again`,
        );
      }
    }
  });
});
