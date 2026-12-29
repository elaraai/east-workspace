/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * What a program emitted, applied where a unit's files are held in memory
 * (#1990): what `staged-patch.ts` does in a directory on this machine, for a
 * runner whose units run in a browser's workers, or in this process.
 *
 * The patch is given the same jobs, named before the program runs (a
 * `PatchPlan`), but a unit there cannot wait for a segment, so the patch cannot
 * follow the program in one unit: which segments it reads is known only from
 * the operations. So it is a second unit over those the first left,
 * and each segment it may read is staged before it runs: the ones the changes
 * land in, which East finds as the patch itself does (`patchUnitLandings`), and
 * those beside them a re-cut mostly looks into — the one before, whose size
 * decides where the next starts, and the {@link SEAM_READ_AHEAD} after. The
 * rest of a collection is never read from the store, so a Save costs what it
 * changes and not what the record holds.
 *
 * A re-cut that goes on past those asks for the segment it was not given, by
 * the file the runner protocol asks by, and the unit fails. So the unit is run
 * again with what it asked for, and twice as many after it as the run before
 * was given: a re-cut that goes on for long is a few runs, and one that ends
 * where it mostly does is one. A unit that fails having asked for nothing has
 * failed for its own reason, and its execution fails with it, as one of two
 * steps in one process does (`staged-patch.ts`).
 *
 * Running the unit is the caller's, as is its execution's log
 * ({@link MemoryPatchHost}).
 *
 * Portable: it reaches nothing of Node.
 *
 * @packageDocumentation
 */

import { InMemoryUnitIO, UNIT_REFUSED_EXIT_CODE, type Unit, type UnitOutcome } from '@elaraai/east';
import { patchUnitLandings, type UnitPatchLanding } from '@elaraai/east/internal';
import { OBJECT_CONCURRENCY, eachAtMost } from '../concurrency.js';
import { SEAM_READ_AHEAD, storePatchOutput } from '../store-collection.js';
import type { StorageBackend } from '../storage/interfaces.js';
import { patchUnitOf, unitOutputOf, type PatchPlan } from './unit-forms.js';

/** The threads a unit in memory may use: it frames every output inline. */
const UNIT_THREADS = 1;

/** A program whose output is applied by a patch, which has run. */
export interface ProgramInMemory {
  /** Its unit. */
  readonly unit: Unit;
  /** The files its output is in, by their paths relative to the unit. */
  readonly files: ReadonlyMap<string, Uint8Array>;
}

/** How a run of the patch unit ended. */
export type MemoryPatchRun<E> =
  /** It ran: what it came to, and the files it wrote. */
  | { readonly outcome: UnitOutcome; readonly files: ReadonlyMap<string, Uint8Array> }
  /** Nothing could run it, and why. */
  | { readonly unrun: string }
  /** The execution ended with it: it was stopped. */
  | { readonly ended: E };

/** The execution a patch unit runs in. */
export interface MemoryPatchHost<E> {
  /**
   * Runs the unit: once, or again where a run asked for segments it was not
   * given.
   *
   * @param unit - The unit
   * @param files - Every file it names. Their bytes are the host's to give
   *   away: nothing else holds them
   * @returns How the run ended. One that throws could not be run
   */
  run(unit: Unit, files: ReadonlyMap<string, Uint8Array>): Promise<MemoryPatchRun<E>>;
  /**
   * Says something in the execution's log.
   *
   * @param line - What e3 says
   */
  note(line: string): Promise<void>;
}

/** What a patch run after its program came to. */
export type MemoryPatched<T, E> =
  /** The execution ended with it: it was stopped. */
  | { readonly ended: E }
  /** Its unit failed, and its execution with it, as a program's own failure is:
   *  why, and the code a runner's process ends with for it, which tells
   *  operations a collection refuses from any other failure. */
  | { readonly failed: string; readonly exitCode: number }
  /** Nothing could run it, and why. */
  | { readonly unrun: string }
  /** It answered: what stores what the unit wrote and answers for it, or gives
   *  the answer of a refusal. */
  | { readonly store: () => Promise<T> };

/**
 * Applies what a program emitted, in the program's execution, every file in
 * memory.
 *
 * @typeParam T - What is answered for what the patch comes to
 * @typeParam E - What the execution ends with where it is stopped
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param program - The program, which has run: its files hold the operations
 * @param plan - Says what the patch is given
 * @param host - The execution: how its patch unit is run
 * @returns What it came to. Anything that stops the patch is its execution's
 *   failure, and the log says what the patch was applied to, and why it could
 *   not be run where nothing ran to say so; only `store` throws, where what the
 *   unit wrote cannot be stored.
 *
 * @example
 * ```ts
 * const patched = await applyInMemory(storage, repo, { unit, files }, () => planLaunch(storage, repo, launch.targets, emitted), {
 *   run: async (patch, staged) => {
 *     const io = new InMemoryUnitIO(staged);
 *     const { outcome } = await executeUnit(patch, io, { platforms: () => [] });
 *     return { outcome, files: io.files };
 *   },
 *   note: (line) => attempt.note(line),
 * });
 * ```
 */
export async function applyInMemory<T, E = never>(
  storage: StorageBackend,
  repo: string,
  program: ProgramInMemory,
  plan: () => Promise<PatchPlan<T>>,
  host: MemoryPatchHost<E>,
): Promise<MemoryPatched<T, E>> {
  let planned: PatchPlan<T> | undefined;
  try {
    const emitted = unitOutputOf(program.unit);
    const given = planned = await plan();
    const jobs = given.jobs.map(({ job }) => job);
    const asked = new Set<string>();
    for (let ahead = SEAM_READ_AHEAD; ; ahead *= 2) {
      // The unit's own copy of each, every run: the program's are its caller's,
      // a summary's fold is one this process keeps, and a run gives its away.
      // `new Uint8Array` copies whatever it is given; a Buffer's `slice` shares
      const io = new InMemoryUnitIO([
        ...[...program.files].filter(([name]) => name === emitted || name.startsWith(`${emitted}.segments/`)).map(([name, bytes]) => [name, new Uint8Array(bytes)] as const),
        ...[...given.folds].map(([name, ir]) => [name, new Uint8Array(ir)] as const),
      ]);
      const landings = await patchUnitLandings(io, jobs, async (at) => {
        const { base, job } = given.jobs[at]!;
        io.write(job.base, await storage.objects.read(repo, base));
      });
      await stageSegments(storage, repo, given, landings, { asked, ahead }, io);
      const run = await host.run(patchUnitOf(jobs, UNIT_THREADS, true), io.files);

      if ('ended' in run) return run;
      if ('unrun' in run) return await unrun(host, given, run.unrun);
      const { outcome, files: written } = run;
      if (outcome.type === 'ok') return { store: async () => given.stored(await storeJobs(storage, repo, given, landings, written)) };
      const refused = given.refused(outcome);
      if (refused !== null) return { store: () => Promise.resolve(refused) };

      // Only a unit that failed asks for more: one whose operations were refused read what refuses them
      const more = outcome.type !== 'failed' ? []
        : [...written.keys()].filter((name) => name.endsWith(WANT)).map((name) => name.slice(0, -WANT.length)).filter((file) => !asked.has(file));
      if (more.length === 0) {
        // Why is the unit's to say, as a program's failure is
        await host.note(`the patch failed: ${given.said()}`);
        return { failed: outcome.value.message, exitCode: outcome.type === 'failed' ? 1 : UNIT_REFUSED_EXIT_CODE };
      }
      for (const file of more) asked.add(file);
      await host.note(`the patch reads on past the segments it was given: running it again with ${more.join(', ')} and those after`);
    }
  } catch (err) {
    return unrun(host, planned, err instanceof Error ? err.message : String(err));
  }
}

/** A patch no unit ran to say the failure of, once its execution's log says why
 *  and what it was applied to. */
async function unrun<E>(host: MemoryPatchHost<E>, plan: PatchPlan<unknown> | undefined, why: string): Promise<{ readonly unrun: string }> {
  // The log's store may be what failed: the execution's failure says why too
  await host.note(`the patch could not be run: ${why}${plan === undefined ? '' : `; ${plan.said()}`}`).catch(() => {});
  return { unrun: why };
}

/** What a unit asks for a segment by, after the segment's file. */
const WANT = '.want';

/** The file of a segment of a manifest. */
const segmentFile = (manifest: string, hash: string): string => `${manifest}.segments/${hash}.beast2`;

/** Stages the segments each job's patch is given: those its changes land in,
 *  and those beside them a re-cut may look into; and those the runs before asked
 *  for, with as many after each as this run looks `ahead`. */
async function stageSegments(
  storage: StorageBackend, repo: string, plan: PatchPlan<unknown>, landings: readonly (UnitPatchLanding | null)[],
  { asked, ahead }: { readonly asked: ReadonlySet<string>; readonly ahead: number }, io: InMemoryUnitIO,
): Promise<void> {
  const reads = new Map<string, string>();
  for (const [at, landing] of landings.entries()) {
    if (landing === null) continue;
    const { manifest: { entries }, landed } = landing;
    const { base } = plan.jobs[at]!.job;
    io.makeDirectory(`${base}.segments`);
    const give = (from: number, to: number): void => {
      for (const { hash } of entries.slice(Math.max(0, from), to)) reads.set(segmentFile(base, hash), hash);
    };
    for (const i of landed) give(i - 1, i + 1 + SEAM_READ_AHEAD);
    if (asked.size === 0) continue;
    for (const [i, { hash }] of entries.entries()) if (asked.has(segmentFile(base, hash))) give(i, i + 1 + ahead);
  }
  await eachAtMost([...reads], OBJECT_CONCURRENCY, async ([file, hash]) => {
    io.write(file, await storage.objects.read(repo, hash));
  });
}

/** Stores what each job that had something to apply wrote, and answers their
 *  manifests, by the jobs' places. A job wrote something exactly where its
 *  operations were found to land: a change is never dropped unsaid. */
async function storeJobs(
  storage: StorageBackend, repo: string, plan: PatchPlan<unknown>, landings: readonly (UnitPatchLanding | null)[], files: ReadonlyMap<string, Uint8Array>,
): Promise<Map<number, string>> {
  const manifests = new Map<number, string>();
  await eachAtMost([...landings.entries()], OBJECT_CONCURRENCY, async ([at, landing]) => {
    const { base, job } = plan.jobs[at]!;
    const output = files.get(job.output);
    if (landing === null && output === undefined) return;
    if (output === undefined) throw new Error(`the unit wrote no ${job.output}`);
    if (landing === null) throw new Error(`the unit wrote ${job.output}, whose job was found to have nothing to apply`);
    manifests.set(at, await storePatchOutput(storage, repo, { stored: base, manifest: landing.manifest }, output, async (hash) => {
      const segment = files.get(segmentFile(job.output, hash));
      if (segment === undefined) return false;
      const stored = await storage.objects.write(repo, segment);
      if (stored !== hash) throw new Error(`the segment ${hash} of ${job.output} holds bytes whose hash is ${stored}`);
      return true;
    }));
  });
  return manifests;
}
