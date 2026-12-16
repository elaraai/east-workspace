/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A local launch's second unit: the delta a mutation's program emitted,
 * applied to the record beside it, on this machine (#1990).
 *
 * The program has run, and its delta lies in the launch's directory. It is
 * routed there to one job a collection of the record it changes
 * (`record-launch.ts`), each collection is staged as its manifest, and a
 * `patch` unit applies the jobs: on east-c, or on east-node where no east-c
 * here runs one. A collection's segments are placed by a fetcher of the unit's
 * own, whatever the store. The ones the changes land in are known from the
 * routing, so they are asked for before the runner starts, and any other, as
 * a re-cut comes to it, when the runner asks.
 *
 * What a runner records is the answer: that it applied the jobs, that one
 * refused its changes, or that it failed, and no other runner is tried. A
 * runner that records nothing could not run the unit: an east-c of an earlier
 * release refuses the unit's file, and one that is not there starts nothing.
 * Where none runs it, or the launch cannot route or stage the delta, the delta
 * is left to the process, which applies it from the start, and the program's
 * log says why.
 *
 * Spawning a runner is the caller's, with its budget, its cgroup and its
 * records ({@link PatchHost}).
 *
 * @packageDocumentation
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { UnitOutcome } from '@elaraai/east';
import { OBJECT_CONCURRENCY, eachAtMost } from '../concurrency.js';
import { routeMutation, type LaunchDelta, type MutationJob } from '../record-launch.js';
import { storePatchOutputFile } from '../store-collection-file.js';
import type { StorageBackend } from '../storage/interfaces.js';
import type { MutationApply, MutationTargets } from './interfaces.js';
import { stageInput, type ProcessSettings } from './processExec.js';
import { SegmentFetcher } from './segment-fetch.js';
import { clearUnitOutput, runnerCommand, stagePatchUnit, unitOutputFile, type StockRunner, type TaskUnit, type UnitInDir } from './units.js';

/**
 * What a launch applies its program's delta to, and who hears how that ended:
 * an execution's option, which a mutation's execution alone is given.
 */
export interface MutationLaunch {
  /** What the delta is applied to. */
  readonly targets: MutationTargets;
  /**
   * Told how the delta was applied, once the execution is recorded a success.
   *
   * @param executionId - The execution whose delta it is
   * @param apply - How it was applied
   */
  answered(executionId: string, apply: MutationApply): void;
}

/** How a runner's run of the patch unit ended. */
export type PatchRun<E> =
  /** It applied every job, or one refused its changes, and it recorded so. */
  | { readonly outcome: Extract<UnitOutcome, { type: 'ok' | 'conflict' }> }
  /** It recorded nothing, and nothing stopped it: it could not run the unit.
   *  `how` it ended, as a log says it. */
  | { readonly unrun: string }
  /** The execution ended with it: it recorded a failure, or it was stopped. */
  | { readonly ended: E };

/** The launch a patch unit runs in. */
export interface PatchHost<E> {
  /** The threads a runner may use. */
  readonly threads: number;
  /** The runners to try, in order: none where none here runs a patch unit. */
  readonly runners: readonly StockRunner[];
  /** The user and group its runners run as. */
  readonly owner: Pick<ProcessSettings, 'uid' | 'gid'>;
  /**
   * Runs the unit on one of them.
   *
   * @param runner - The runner
   * @param unit - The unit, its directory clean of what another wrote
   * @returns How the run ended
   */
  run(runner: StockRunner, unit: UnitInDir): Promise<PatchRun<E>>;
  /**
   * Says something in the execution's log.
   *
   * @param line - What e3 says
   */
  note(line: string): Promise<void>;
}

/**
 * What a launch came to: an execution that ended with its patch unit, or its
 * answer, given by `store` once the runner is done with its core. Where the
 * delta was applied, that stores what the unit wrote.
 */
export type LaunchedPatch<E> = { readonly ended: E } | { readonly store: () => Promise<MutationApply> };

/**
 * Applies the delta a mutation's program emitted to the record's collections,
 * in the program's launch.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param program - The program's unit, which has run, and whose merge has run
 *   if its output needed one: its directory holds the delta
 * @param targets - What the delta is applied to
 * @param host - The launch: its runners, and how one is run
 * @returns What it came to
 * @throws Whatever `host.run` throws. A delta that cannot be routed, or a
 *   collection that cannot be staged, throws nothing: it is left.
 */
export async function applyInLaunch<E>(
  storage: StorageBackend,
  repo: string,
  program: TaskUnit,
  targets: MutationTargets,
  host: PatchHost<E>,
): Promise<LaunchedPatch<E>> {
  const { dir } = program;
  const answer = (apply: MutationApply): LaunchedPatch<E> => ({ store: () => Promise.resolve(apply) });
  const left = async (why: string): Promise<LaunchedPatch<E>> => {
    await host.note(`the launch did not apply the delta, so e3 applies it in its own process: ${why}`);
    return answer({ kind: 'left', why });
  };
  if (host.runners.length === 0) return left('no runner here runs a patch unit');

  const fetcher = new SegmentFetcher(storage, repo, true, false);
  try {
    let routed: Awaited<ReturnType<typeof routeMutation>>;
    let unit: UnitInDir;
    try {
      routed = await routeMutation(storage, repo, targets, await emittedDelta(program), keptIn(dir));
      if ('answer' in routed) return routed.answer.kind === 'left' ? await left(routed.answer.why) : answer(routed.answer);
      await eachAtMost(routed.jobs, OBJECT_CONCURRENCY, ({ base, job }) =>
        stageInput(storage, repo, base.stored, path.join(dir, job.base), { manifests: true, link: true, fetcher, owner: host.owner }));
      fetcher.start();
      fetcher.want(routed.jobs.flatMap(({ lands, job }) => lands.map((hash) => segmentFile(path.join(dir, job.base), hash))));
      unit = await stagePatchUnit(dir, routed.jobs.map(({ job }) => job), host.threads);
    } catch (err) {
      return await left(err instanceof Error ? err.message : String(err));
    }

    const { jobs } = routed;
    let why = '';
    for (const [at, runner] of host.runners.entries()) {
      // A runner that crashed may have written some of it, and the next writes
      // only where nothing is
      if (at > 0) {
        await host.note(`${why}, so it runs on ${runnerCommand(runner)}`);
        await clearUnitOutput(unit);
      }
      const run = await host.run(runner, unit);
      if ('ended' in run) return run;
      if ('outcome' in run) {
        if (run.outcome.type === 'conflict') return answer(routed.refused(Number(run.outcome.value.job), run.outcome.value.message));
        return { store: async () => routed.stored(await storeJobs(storage, repo, dir, jobs)) };
      }
      why = `${runnerCommand(runner)} ${run.unrun} without recording a result for the patch unit`;
    }
    return await left(why);
  } finally {
    await fetcher.stop();
  }
}

/** A segment of a manifest directory. */
const segmentFile = (manifest: string, hash: string): string => path.join(`${manifest}.segments`, `${hash}.beast2`);

/** The delta a finished program's unit left in its directory, or `null` where
 *  it emitted nothing. */
async function emittedDelta(program: TaskUnit): Promise<LaunchDelta | null> {
  const file = await unitOutputFile(program);
  if (file === null) return null;
  return { manifest: await fs.readFile(file), segment: (hash) => fs.readFile(segmentFile(file, hash)) };
}

/** Keeps a routing's files in the launch's directory, each manifest
 *  directory's made as its first object is kept. */
function keptIn(dir: string): { write(name: string, bytes: Uint8Array): Promise<void> } {
  const made = new Map<string, Promise<unknown>>();
  return {
    write: async (name, bytes) => {
      const file = path.join(dir, name);
      const parent = path.dirname(file);
      let making = made.get(parent);
      if (making === undefined) made.set(parent, making = fs.mkdir(parent, { recursive: true }));
      await making;
      await fs.writeFile(file, bytes);
    },
  };
}

/** Stores what each job wrote, and answers their manifests, in the jobs'
 *  order. One that cannot be stored is thrown once every other has settled,
 *  so nothing reads the launch's directory after. */
async function storeJobs(storage: StorageBackend, repo: string, dir: string, jobs: readonly MutationJob[]): Promise<string[]> {
  const manifests: string[] = new Array(jobs.length);
  await eachAtMost([...jobs.keys()], OBJECT_CONCURRENCY, async (i) => {
    const { base, job } = jobs[i]!;
    manifests[i] = await storePatchOutputFile(storage, repo, base, path.join(dir, job.output));
  });
  return manifests;
}
