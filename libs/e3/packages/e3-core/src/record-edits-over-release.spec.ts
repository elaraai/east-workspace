/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The edits and the loads release 1.0.147 made to its records, made again by
 * this build: each is answered as the release answered it, and leaves the state
 * the release left, hash for hash (#2100).
 *
 * That release's program of an `edit` or a load is one function, which holds
 * every row it writes. This build's has a function that runs before it, and the
 * runner puts what that one writes in order. So the writes are made over both: the package
 * the release exported, whose programs this e3 still runs, and the same package
 * exported by this build, on each stock runner.
 *
 * The writes and the records are `test/record-edits.mjs`'s, and the answers, in
 * `test/fixtures/release-1.0.147/`, what `test/generate-record-writes-fixture.mjs`
 * was given by that release's packages. An answer is the outcome in its words,
 * a digest of every manifest the state names, and one of what the commit says it
 * changed.
 *
 * One answer is worded anew, on purpose: an update by a patch that does not fit
 * what the body had made of its row was the runtime's own refusal, which names
 * no row, and this build's names it before the same words. Each runtime words
 * its own, and the release's are east-c's.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as east from '@elaraai/east';
import e3, { type PackageDef } from '@elaraai/e3';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import { packageImport } from './package-files.js';
import { splicePrimaryManifest } from './record-composite.js';
import { recordLoad } from './record-load.js';
import { readRecordState } from './record-state.js';
import { verifyRecord } from './record-verify.js';
import { recordHistory, recordMutate, recordSystemCommit } from './records.js';
import { LocalStorage } from './storage/local/index.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo, stockRunners, type StockRunner } from './test-helpers.js';
import { datasetRead, datasetWrite } from './trees.js';
import { workspaceDeploy } from './workspace-files.js';
import { workspaceCreate } from './workspaces.js';
import type { StorageBackend } from './index.js';

/** What the 1.0.147 release exported, and how it answered each write. */
const RELEASED = fileURLToPath(new URL('../../test/fixtures/release-1.0.147/', import.meta.url));

/** What `record-edits.json` says of the release: how it answered each write, by its record and what it is. */
interface Released {
  release: string;
  package: { name: string; version: string };
  answers: Record<string, Record<string, string>>;
}

/** What a write is made with, from this build. */
const core = { datasetRead, datasetWrite, readRecordState, recordHistory, recordLoad, recordMutate, recordSystemCommit, splicePrimaryManifest };

/** `test/record-edits.mjs`: the package, and the writes made to each of its records, which the release's generator runs too. */
interface RecordEdits {
  editedRecords(of: typeof east): string[];
  editsPackage(sdk: { east: typeof east; e3: typeof e3 }, options?: StockRunner['runner']): PackageDef<Record<string, unknown>>;
  answersOf(name: string, side: {
    east: typeof east; core: typeof core; storage: StorageBackend; runner: LocalTaskRunner; repo: string; ws: string;
  }): Promise<Record<string, string>>;
}

const WS = 'main';
const { editedRecords, editsPackage, answersOf } = await import(new URL('../../test/record-edits.mjs', import.meta.url).href) as RecordEdits;
const released = JSON.parse(await readFile(join(RELEASED, 'record-edits.json'), 'utf8')) as Released;
const records = editedRecords(east);

/** What this build says of an update that does not fit what the body had made of its row, before the runtime's own words for it. */
const UNFIT = /^failed update of "[^"]+", whose patch does not fit what this mutation had made of the row: /;

/** The release's answer as this build words it on a runtime, given its own: a patch that does not fit names its row. */
function reworded(theirs: string, mine: string, runtime: string): string {
  const unfit = UNFIT.exec(mine);
  if (unfit === null || !theirs.startsWith('failed ') || theirs.endsWith('which this mutation already deleted')) return theirs;
  return runtime === 'c' ? `${unfit[0]}${theirs.slice('failed '.length)}` : mine;
}

/** The records written on each side: every list of writes on the runner the release ran them on, and some of them elsewhere, where each write starts a runner that is slow to. */
const FEW = records.filter((name) => name !== 'lists' && (!name.startsWith('edited_') || name.startsWith('edited_composite_')));

const { runtimes } = stockRunners();
/** The release's programs, and this build's on each runtime. An index is on the runner a record defaults to, east-c, whichever side it is. */
const sides: { of: string; runtime: string; records: string[]; zip: (dir: string) => Promise<string> }[] = [
  { of: `the programs release ${released.release} exported`, runtime: 'c', records: FEW, zip: () => Promise.resolve(join(RELEASED, 'record-edits.zip')) },
  ...runtimes.map(({ ws, runner }) => ({
    of: `the programs this build exports, on ${ws}`, runtime: ws, records: ws === 'c' ? records : FEW,
    zip: async (dir: string) => {
      const zip = join(dir, `${ws}.zip`);
      await e3.export(editsPackage({ east, e3 }, runner), zip);
      return zip;
    },
  })),
];

describe('the edits and the loads a released e3 made to its records, made again by this build', {
  // Each side writes to a repository of its own, a runner at a time: one after another they take most of a file's ten minutes on Windows
  concurrency: 2,
  skip: runtimes.some(({ ws }) => ws === 'c') ? false : 'needs east-c on PATH, which the release ran them on',
}, () => {
  it('has the release\'s answers to every write', () => {
    assert.deepEqual(Object.keys(released.answers), records);
    const outcomes = new Set(Object.values(released.answers).flatMap((answers) => Object.values(answers)).map((answer) => answer.split(' ')[0]));
    assert.deepEqual([...outcomes].sort(), ['committed', 'conflict', 'failed'], 'every way a write is answered');
  });

  for (const { of, runtime, records: written, zip } of sides) {
    describe(of, () => {
      let repo: string;
      let dir: string;
      let storage: StorageBackend;
      let runner: LocalTaskRunner;

      before(async () => {
        repo = createTestRepo();
        dir = createTempDir();
        storage = new LocalStorage(dirname(repo));
        runner = new LocalTaskRunner(repo);
        await packageImport(storage, repo, await zip(dir));
        await workspaceCreate(storage, repo, WS);
        await workspaceDeploy(storage, repo, WS, released.package.name, released.package.version, { runner });
      });

      after(() => {
        removeTestRepo(repo);
        removeTempDir(dir);
      });

      for (const name of written) {
        it(`${name}: every write answered as the release answered it`, async () => {
          const answers = await answersOf(name, { east, core, storage, runner, repo, ws: WS });
          const theirs = released.answers[name]!;
          assert.deepEqual(answers, Object.fromEntries(Object.entries(theirs).map(([what, answer]) => [what, reworded(answer, answers[what] ?? '', runtime)])));
          const report = await verifyRecord(storage, repo, WS, name, { tier: 'equivalence', historyLimit: 1 });
          assert.deepEqual(report.issues.map((issue) => issue.message), [], 'its indexes are what a rebuild gives');
        });
      }
    });
  }
});
