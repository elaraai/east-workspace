/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The record the specs of a mutation's launch write (#1990): jobs on presses,
 * with an entry index and a summary over them, and what a spec needs to write
 * it on a real east-c over a repository on disk.
 */

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DateTimeType, DictType, East, IntegerType, NullType, OptionType, PatchType, SortedMap, StringType, StructType,
  compareFor, diffFor, encodeBeast2For, some, variant, type ValueTypeOf,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import { packageImport, runnerProgram, type StorageBackend } from '@elaraai/e3-core';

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

/** Why a spec that runs an east-c of its own ({@link eastCDoing}) is skipped
 *  here, or `false`. */
export const noScripts: string | false = process.platform === 'win32' ? 'the east-c here is a POSIX shell script' : false;

/**
 * Has e3 run an east-c of the test's own, in this process and in those started
 * from it: a script that does something before each unit it is given, a
 * mutation's launch among them, and then is e3's own east-c, in the same
 * process.
 *
 * @param dir - The directory the script is put in
 * @param before - The shell commands it runs before a unit
 * @returns Goes back to the east-c e3 ran before
 */
export function eastCDoing(dir: string, before: string): () => void {
  const real = runnerProgram(variant('east_c', { platforms: [], decode: variant('lazy', null) }), { env: {} });
  const script = join(dir, 'east-c');
  writeFileSync(script, ['#!/bin/sh', before, `exec ${JSON.stringify(real)} "$@"`, ''].join('\n'), { mode: 0o755 });
  const named = process.env.EAST_C_BINARY;
  process.env.EAST_C_BINARY = script;
  return () => {
    if (named === undefined) delete process.env.EAST_C_BINARY;
    else process.env.EAST_C_BINARY = named;
  };
}

/** The command that writes a runner's pid to a file, whole as soon as it is
 *  there. */
export const pidTo = (file: string): string => `echo $$ > ${JSON.stringify(`${file}.new`)} && mv ${JSON.stringify(`${file}.new`)} ${JSON.stringify(file)}`;
