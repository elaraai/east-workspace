/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The record the specs of a mutation's patch unit write (#1990): jobs on
 * presses, with an entry index and a summary over them, and what a spec needs
 * to write it on a real east-c over a repository on disk.
 */

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DateTimeType, DictType, East, IntegerType, NullType, OptionType, PatchType, SortedMap, StringType, StructType,
  compareFor, diffFor, encodeBeast2For, some, type ValueTypeOf,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import { packageImport, type StorageBackend } from '@elaraai/e3-core';

export const JobType = StructType({ press: StringType, start: OptionType(DateTimeType), end: OptionType(DateTimeType), rev: IntegerType });
export type Job = ValueTypeOf<typeof JobType>;
export const JobsType = DictType(StringType, JobType);
export type Jobs = ValueTypeOf<typeof JobsType>;

/** The package holding the record, its version the number of migrations the
 *  record declares, plus one: each leaves every row as it was, so a deploy of
 *  a later version migrates the record and changes nothing it holds. A task
 *  beside it counts the rows, through the entry index. */
export function jobsPackage(version: number) {
  const jobs = e3.record('jobs', JobsType, {
    initial: new SortedMap([], compareFor(StringType)),
    indexes: (index) => ({
      by_press: index.on(['press']),
      press_load: index.summary({ key: 'press', from: 'start', to: 'end', tile: 'day' }),
    }),
    migrations: (migration) => Array.from({ length: version - 1 }, (_, step) =>
      migration.rows(`checked_${step + 1}`, East.function([StringType, JobType], JobType, ($, _id, job) => job))),
    mutations: (mutation) => ({
      patch: mutation.patch(),
      add: mutation.edit(East.function([JobsType, StringType, IntegerType, e3.mutation.editType(JobsType)], NullType, ($, state, id, by, edit) => {
        const job = $.let(state.get(id));
        $(edit.set(id, { press: job.press, start: job.start, end: job.end, rev: job.rev.add(by) }));
      })),
    }),
  });
  const byPress = e3.index(jobs.indexes.by_press);
  const counted = e3.task('counted', [byPress], East.function([byPress.type], IntegerType, ($, entries) => entries.size()));
  return e3.package('jobs', `${version}.0.0`, jobs, counted);
}

/** Exports a version of the package and imports it. */
export async function importJobs(storage: StorageBackend, repo: string, dir: string, version: number): Promise<void> {
  const zip = join(dir, `jobs-${version}.zip`);
  await e3.export(jobsPackage(version), zip);
  await packageImport(storage, repo, zip);
}

export const jobId = (i: number): string => `j-${String(i).padStart(6, '0')}`;

/** The job numbered `i` as the Save numbered `save` leaves it, on another
 *  press than the Save before. */
export function jobOf(i: number, save: number): Job {
  const start = Date.UTC(2026, 0, 1 + (i % 28), i % 24);
  return { press: `P${(i + 7 * save) % 400}`, start: some(new Date(start)), end: some(new Date(start + (1 + (i % 40)) * 3_600_000)), rev: BigInt(save) };
}

export const jobsOf = (entries: Iterable<[string, Job]>): Jobs => new SortedMap(entries, compareFor(StringType));

/** The first `n` jobs, as Save 0 leaves them. */
export const firstJobs = (n: number): Jobs => jobsOf(Array.from({ length: n }, (_, i): [string, Job] => [jobId(i), jobOf(i, 0)]));

const diffJobs = diffFor(JobsType);
const encodeJobsPatch = encodeBeast2For(PatchType(JobsType));

/** The argument of a `patch` from one set of jobs to another. */
export const patchOf = (from: Jobs, to: Jobs): Uint8Array => encodeJobsPatch(diffJobs(from, to));

/** The hash of the state a workspace's record holds. */
export async function stateOf(storage: StorageBackend, repo: string, workspace: string): Promise<string> {
  const ref = await storage.datasets.read(repo, workspace, 'records/jobs');
  assert.ok(ref?.type === 'value');
  return ref.value.hash;
}

/** Why a spec that runs a real east-c through a script of its own is skipped
 *  here, or `false`. */
export const noEastC: string | false = process.platform === 'win32' ? 'the runner here is started by a POSIX shell script'
  : spawnSync('east-c', ['version'], { stdio: 'ignore' }).status === 0 ? false : 'no east-c on PATH';

/**
 * Puts an east-c in a project, found ahead of any other: a script that does
 * something before each patch unit and then is the real east-c, in the same
 * process.
 *
 * @param project - The directory the repository lies in
 * @param before - The shell commands it runs before a patch unit
 */
export function eastCIn(project: string, before: string): void {
  const bin = join(project, 'node_modules', '.bin');
  mkdirSync(bin, { recursive: true });
  const real = execFileSync('sh', ['-c', 'command -v east-c'], { encoding: 'utf8' }).trim();
  writeFileSync(join(bin, 'east-c'), [
    '#!/bin/sh',
    'case "$*" in',
    `  *patch-unit.beast2*) ${before} ;;`,
    'esac',
    `exec ${JSON.stringify(real)} "$@"`,
    '',
  ].join('\n'), { mode: 0o755 });
}

/** The command that writes a runner's pid to a file, whole as soon as it is
 *  there. */
export const pidTo = (file: string): string => `echo $$ > ${JSON.stringify(`${file}.new`)} && mv ${JSON.stringify(`${file}.new`)} ${JSON.stringify(file)}`;
