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
 * Two specs make them, each with a file's time to itself, as a runner is started
 * for every write: `record-edits-over-release.spec.ts` on east-c, which the
 * release ran them on, and `record-edits-over-release-runners.spec.ts` on the
 * others.
 *
 * The writes and the records are `test/record-edits.mjs`'s, and the answers, in
 * `test/fixtures/release-1.0.147/`, what `test/generate-record-writes-fixture.mjs`
 * was given by that release's packages. An answer is the outcome in its words,
 * a digest of every manifest the state names, and one of what the commit says it
 * changed.
 *
 * Two answers are worded anew, on purpose. An update by a patch that does not fit
 * what the body had made of its row was the runtime's own refusal, which names
 * no row, and this build's names it before the same words. Each runtime words
 * its own, and the release's are east-c's. And the commit of a small
 * `source.loadDiff` said what it changed, where this build's of any size does not
 * (#2145): it works that out itself, and runs no program of the package's for it.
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
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo, type StockRunner } from './test-helpers.js';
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

/** How the release answered each write. */
export const released = JSON.parse(await readFile(join(RELEASED, 'record-edits.json'), 'utf8')) as Released;

/** The records written, in the order they are. */
export const records = editedRecords(east);

/** The records written where each write starts a runner that is slow to: `some` of the lists, and of each kind of record the composite one. */
const FEW = records.filter((name) => name !== 'lists' && (!name.startsWith('edited_') || name.startsWith('edited_composite_')));

/** Why a side is skipped on a machine with no east-c: an index is on the runner a record defaults to, whichever side it is. */
export const NEEDS_EAST_C = 'needs east-c on PATH, which the release ran them on';

/** What this build says of an update that does not fit what the body had made of its row, before the runtime's own words for it. */
const UNFIT = /^failed update of "[^"]+", whose patch does not fit what this mutation had made of the row: /;

/** What a load of `snap`, the `source.loadDiff`, is answered: its state, and what its commit says it changed. */
const SNAP_LOADED = /^(committed [0-9a-f]+) [0-9a-f]+$/;

/** The release's answer to a write as this build words it on a runtime, given its own: a patch that does not fit names its row, and a `source.loadDiff`'s commit no changes. */
function reworded(what: string, theirs: string, mine: string, runtime: string): string {
  if (what.startsWith('snap, ')) return theirs.replace(SNAP_LOADED, '$1 anew');
  const unfit = UNFIT.exec(mine);
  if (unfit === null || !theirs.startsWith('failed ') || theirs.endsWith('which this mutation already deleted')) return theirs;
  return runtime === 'c' ? `${unfit[0]}${theirs.slice('failed '.length)}` : mine;
}

/** A package the writes are made over. */
export interface Side {
  /** Whose programs it holds, as its suite is named */
  readonly of: string;
  /** The runtime its programs run on, as a {@link StockRunner} names it */
  readonly runtime: string;
  /** The records written */
  readonly records: readonly string[];
  /** Gives the package's file, written into the directory given where this build exports it */
  readonly zip: (dir: string) => Promise<string>;
}

/** The programs the release exported, which it ran on east-c. */
export const RELEASED_SIDE: Side = {
  of: `the programs release ${released.release} exported`, runtime: 'c', records: FEW, zip: () => Promise.resolve(join(RELEASED, 'record-edits.zip')),
};

/**
 * The programs this build exports, on a runner.
 *
 * @param runner - The runner: on east-c, which the release ran them on, every
 *   record is written, and on another some of them
 * @returns The side, for {@link sideTests}
 */
export function exportedSide({ ws, runner }: StockRunner): Side {
  return {
    of: `the programs this build exports, on ${ws}`, runtime: ws, records: ws === 'c' ? records : FEW,
    zip: async (dir) => {
      const zip = join(dir, `${ws}.zip`);
      await e3.export(editsPackage({ east, e3 }, runner), zip);
      return zip;
    },
  };
}

/**
 * Registers a side's suite: every write to each of its records answered as the
 * release answered it, and the indexes it leaves equal to a rebuild.
 *
 * @param side - The package the writes are made over, in a repository of its own
 */
export function sideTests({ of, runtime, records: written, zip }: Side): void {
  void describe(of, () => {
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
      void it(`${name}: every write answered as the release answered it`, async () => {
        const answers = await answersOf(name, { east, core, storage, runner, repo, ws: WS });
        const theirs = released.answers[name]!;
        assert.deepEqual(answers, Object.fromEntries(Object.entries(theirs).map(([what, answer]) => [what, reworded(what, answer, answers[what] ?? '', runtime)])));
        const report = await verifyRecord(storage, repo, WS, name, { tier: 'equivalence', historyLimit: 1 });
        assert.deepEqual(report.issues.map((issue) => issue.message), [], 'its indexes are what a rebuild gives');
      });
    }
  });
}
