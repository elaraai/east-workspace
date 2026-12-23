/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A launch's second unit where a unit's files are held in memory: the delta a
 * mutation's program emitted, applied to the record beside it (#1990). What
 * `mutation-launch.ts` does in a directory on this machine, for a runner whose
 * units run in a browser's workers, or in this process.
 *
 * The delta is routed to one job a collection of the record it changes
 * (`record-launch.ts`), and a `patch` unit applies the jobs over the files
 * staged for it. Such a unit cannot wait for a segment, so each it may read is
 * staged before it runs: the ones the changes land in, and those beside them a
 * re-cut mostly looks into — the one before, whose size decides where the next
 * starts, and the {@link SEAM_READ_AHEAD} after. The rest of a collection is
 * never read from the store, so a Save costs what it changes and not what the
 * record holds.
 *
 * A re-cut that goes on past those finds no file, and the unit fails. So a
 * unit that fails here leaves the delta to the process, as one nothing could
 * run does: the process runs the same patch over the store, where it reaches
 * every segment, and fails in its own words where the unit's failure was one of
 * the delta's or the record's.
 *
 * Running the unit is the caller's, as is its execution's log
 * ({@link MemoryPatchHost}).
 *
 * Portable: it reaches nothing of Node.
 *
 * @packageDocumentation
 */

import type { Unit, UnitOutcome } from '@elaraai/east';
import { OBJECT_CONCURRENCY, eachAtMost } from '../concurrency.js';
import { landingSegments, leftToProcess, routeMutation, type LaunchDelta, type LaunchedPatch, type MutationJob, type RoutedMutation } from '../record-launch.js';
import { SEAM_READ_AHEAD, storePatchOutput } from '../store-collection.js';
import type { StorageBackend } from '../storage/interfaces.js';
import type { LaunchTargets } from './interfaces.js';
import { patchUnitOf, unitOutputOf } from './unit-forms.js';

/** The threads a unit in memory may use: it frames every output inline. */
const UNIT_THREADS = 1;

/** A mutation's program, which has run, and whose merge has run if its output
 *  needed one. */
export interface ProgramInMemory {
  /** Its unit. */
  readonly unit: Unit;
  /** The runs its output closed, in close order. */
  readonly runs: readonly string[];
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

/** The launch a patch unit runs in. */
export interface MemoryPatchHost<E> {
  /**
   * Runs the unit.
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

/**
 * Applies the delta a mutation's program emitted to the record's collections,
 * in the program's launch, every file in memory.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param program - The program, which has run: its files hold the delta
 * @param targets - What the delta is applied to
 * @param host - The launch: how its patch unit is run
 * @returns What it came to. Anything that stops the apply leaves the delta, and
 *   the execution's log says why; only `store` throws, where what the unit
 *   wrote cannot be stored.
 *
 * @example
 * ```ts
 * const patched = await applyInMemory(storage, repo, { unit, runs, files }, launch.targets, {
 *   run: async (patch, staged) => {
 *     const io = new InMemoryUnitIO(staged);
 *     const { outcome } = await executeUnit(patch, io, { platforms: () => [] });
 *     return { outcome, files: io.files };
 *   },
 *   note: (line) => attempt.note(line),
 * });
 * ```
 */
export async function applyInMemory<E = never>(
  storage: StorageBackend,
  repo: string,
  program: ProgramInMemory,
  targets: LaunchTargets,
  host: MemoryPatchHost<E>,
): Promise<LaunchedPatch<E>> {
  const left = async (why: string): Promise<LaunchedPatch<E>> => {
    await host.note(leftToProcess(why));
    return { store: () => Promise.resolve({ kind: 'left', why }) };
  };

  let routed: Exclude<RoutedMutation, { answer: unknown }>;
  let run: MemoryPatchRun<E>;
  try {
    const files = new Map<string, Uint8Array>();
    const delta = emittedDelta(program);
    // A copy of each: a summary's fold is one this process keeps
    const route = await routeMutation(storage, repo, targets, delta, { write: (name, bytes) => { files.set(name, bytes.slice()); } });
    if ('answer' in route) {
      const { answer } = route;
      return answer.kind === 'left' ? await left(answer.why) : { store: () => Promise.resolve(answer) };
    }
    routed = route;
    const landing = await Promise.all(routed.jobs.map(async ({ base, lands, job }) => {
      if (lands !== null) return lands;
      // The job's operations are the program's own output, so its files are staged with them
      for (const [name, bytes] of program.files) {
        if (name === job.ops || name.startsWith(`${job.ops}.segments/`)) files.set(name, bytes.slice());
      }
      return landingSegments(delta!, base.manifest);
    }));
    await stageBases(storage, repo, routed.jobs, landing, files);
    run = await host.run(patchUnitOf(routed.jobs.map(({ job }) => job), UNIT_THREADS, false), files);
  } catch (err) {
    return left(err instanceof Error ? err.message : String(err));
  }

  if ('ended' in run) return run;
  if ('unrun' in run) return left(run.unrun);
  const { outcome, files: written } = run;
  switch (outcome.type) {
    case 'failed':
      return left(outcome.value.message);
    case 'conflict': {
      const refused = routed.refused(Number(outcome.value.job), outcome.value.message);
      return { store: () => Promise.resolve(refused) };
    }
    case 'ok':
      return { store: async () => routed.stored(await storeJobs(storage, repo, routed.jobs, written)) };
  }
}

/** The file of a segment of a manifest. */
const segmentFile = (manifest: string, hash: string): string => `${manifest}.segments/${hash}.beast2`;

/** A file a unit wrote.
 *  @throws {Error} When it wrote none there. */
function fileOf(files: ReadonlyMap<string, Uint8Array>, file: string): Uint8Array {
  const bytes = files.get(file);
  if (bytes === undefined) throw new Error(`the unit wrote no ${file}`);
  return bytes;
}

/** The delta a finished program left, or `null` where it emitted nothing. */
function emittedDelta({ unit, runs, files }: ProgramInMemory): LaunchDelta | null {
  const place = unitOutputOf(unit, runs);
  if (!('file' in place)) return null;
  return {
    file: place.file,
    manifest: fileOf(files, place.file),
    segment: (hash) => new Promise((resolve) => { resolve(fileOf(files, segmentFile(place.file, hash))); }),
  };
}

/** The segments of a job's collection its patch is given: those its changes
 *  land in, and those beside them a re-cut may look into. */
function segmentsStaged({ base }: MutationJob, lands: readonly string[]): string[] {
  const { entries } = base.manifest;
  const at = new Map(entries.map((entry, i) => [entry.hash, i]));
  const staged = new Set<string>();
  for (const hash of lands) {
    const landed = at.get(hash)!;
    for (const { hash: beside } of entries.slice(Math.max(0, landed - 1), landed + 1 + SEAM_READ_AHEAD)) staged.add(beside);
  }
  return [...staged];
}

/** Stages each job's collection: its manifest, and the segments its patch is
 *  given, from those its changes land in (`landing`, in the jobs' order). */
async function stageBases(
  storage: StorageBackend, repo: string, jobs: readonly MutationJob[], landing: ReadonlyArray<readonly string[]>, files: Map<string, Uint8Array>,
): Promise<void> {
  const reads = jobs.flatMap((job, i): Array<readonly [file: string, hash: string]> => [
    [job.job.base, job.base.stored],
    ...segmentsStaged(job, landing[i]!).map((hash) => [segmentFile(job.job.base, hash), hash] as const),
  ]);
  await eachAtMost(reads, OBJECT_CONCURRENCY, async ([file, hash]) => {
    files.set(file, await storage.objects.read(repo, hash));
  });
}

/** Stores what each job wrote, and answers their manifests, in the jobs'
 *  order. */
async function storeJobs(storage: StorageBackend, repo: string, jobs: readonly MutationJob[], files: ReadonlyMap<string, Uint8Array>): Promise<string[]> {
  const manifests: string[] = new Array(jobs.length);
  await eachAtMost([...jobs.keys()], OBJECT_CONCURRENCY, async (i) => {
    const { base, job } = jobs[i]!;
    manifests[i] = await storePatchOutput(storage, repo, base, fileOf(files, job.output), async (hash) => {
      const segment = files.get(segmentFile(job.output, hash));
      if (segment === undefined) return false;
      const stored = await storage.objects.write(repo, segment);
      if (stored !== hash) throw new Error(`the segment ${hash} of ${job.output} holds bytes whose hash is ${stored}`);
      return true;
    });
  });
  return manifests;
}
