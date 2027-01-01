/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A local runner's intake: a delivered collection, or a run of its segments,
 * taken in by an `intake` unit on east-c, which walks and cuts natively, and
 * stored through the store's door. A failure east-c records is the delivery's
 * refusal; where it cannot run the unit, the intake fails saying why.
 *
 * Like a function call, an intake runs in a scratch directory of the
 * repository's, under the runner's budget, and writes nothing durable but the
 * objects its output is stored as. It takes its core before it stages its
 * unit, so the pieces of a large delivery that wait for room hold nothing but
 * their place in the budget's queue.
 *
 * A delivery the store holds whole is placed whole where placing it is a link
 * (`ObjectStore.placement`): a local store's. Where placing it is a download,
 * a run of its segments is staged as a blob of its own — the delivery's
 * header, the run's frames as they are stored, and an index of them — read by
 * ranges, so the store serves a piece no byte of the delivery's other
 * segments. A refusal of a staged run names its segments and offsets as the
 * delivery numbers them, as it does for a delivery the runner reads where it
 * lies.
 *
 * @packageDocumentation
 */

import * as fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import * as path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { variant } from '@elaraai/east';
import type { StorageBackend } from '../storage/interfaces.js';
import { deliveryPiece } from '../delivery-intake.js';
import { DeliveryRefusedError } from '../errors.js';
import { storeDatasetFile } from '../store-collection-file.js';
import { uuidv7 } from '../uuid.js';
import type { IntakeOptions, IntakeResult, IntakeSpec } from './interfaces.js';
import { giveDirectory, spawnAndCapture, type ProcessSettings, type SpawnAndCaptureResult } from './processExec.js';
import { runnerProgram, startFailure } from './runner-program.js';
import { callScratchDir } from './scratch.js';
import { readUnitResult, runnerCommand, stageIntakeUnit, unitArgv, type StockRunner } from './units.js';
import { unitThreads, type Budget, type Grant } from './budget.js';
import { unitCgroups } from './cgroups.js';

/** What an intake runs on: its unit runs no author's program and calls no
 *  platform function, and `decode` says nothing to it. */
const INTAKE_RUNNER: StockRunner = variant('east_c', { platforms: [], decode: variant('lazy', null) });

/** Options for {@link runIntake}: with how the runner runs — the environment
 *  it starts from, and the user and group it runs as, who is given the
 *  intake's scratch directory ({@link ProcessSettings}). */
export interface RunIntakeOptions extends IntakeOptions, ProcessSettings {
  /** The budget the runner spawns under, taking a core from it; absent, the
   *  spawn is not budgeted. */
  budget?: Budget;
  /** Where the search for the runner's command starts, besides this process's
   *  working directory: the repository's parent, by default. */
  runnerSearchDir?: string;
}

/**
 * Takes a delivered collection in, or a run of its segments, through an
 * `intake` unit on east-c, and stores what it wrote through the store's door.
 *
 * @param storage - Storage backend
 * @param repo - The repository: its scratch root holds the unit, and its store
 *   what the unit wrote
 * @param spec - The delivery, its declared type, and the run of its segments
 * @param options - Cancellation, the budget, the runner search, and how the
 *   runner runs
 * @returns The stored manifest, and the runner that took it in
 * @throws {RunnerNotFoundError} When there is no east-c on this machine.
 * @throws {DeliveryRefusedError} When the runner records the delivery's
 *   refusal.
 * @throws {Error} When the runner does not start, or records no result, the
 *   guard stopped it, the intake was aborted (an `AbortError`), or the options
 *   name a user or group on Windows.
 * @throws {RangeError} When a user or group id is not a non-negative integer.
 */
export async function runIntake(
  storage: StorageBackend,
  repo: string,
  spec: IntakeSpec,
  options: RunIntakeOptions,
): Promise<IntakeResult> {
  // A core first: the unit is staged only once it can run.
  let grant: Grant | undefined;
  try {
    grant = await options.budget?.acquire({ signal: options.signal });
  } catch (err) {
    if (options.signal?.aborted) throw abortError();
    throw err;
  }
  try {
    const scratchDir = await callScratchDir(repo, uuidv7().replaceAll('-', ''));
    await fs.mkdir(scratchDir, { recursive: true });
    try {
      // The runner writes what it takes in here, as the user it runs as.
      await giveDirectory(scratchDir, options);
      return await stageAndRun(storage, repo, spec, options, scratchDir, grant);
    } finally {
      try {
        await fs.rm(scratchDir, { recursive: true, force: true });
      } catch {
        // Left for the sweep
      }
    }
  } finally {
    grant?.release();
  }
}

/** Stages the unit in `scratchDir` and runs it under `grant`, in a cgroup of
 *  its own where e3's cgroup is delegated to it. */
async function stageAndRun(
  storage: StorageBackend,
  repo: string,
  spec: IntakeSpec,
  options: RunIntakeOptions,
  scratchDir: string,
  grant: Grant | undefined,
): Promise<IntakeResult> {
  const command = runnerCommand(INTAKE_RUNNER);
  const search = { searchDirs: [options.runnerSearchDir ?? path.dirname(repo), process.cwd()], env: options.env };
  const program = runnerProgram(INTAKE_RUNNER, search);
  // A delivery on a filesystem the runner reads is named where it lies. One
  // the store holds whole is linked in where objects are files here, since the
  // runner only reads it; where placing it is a download, a run of its
  // segments is staged as a blob of its own.
  let input: string;
  let segments = spec.segments ?? null;
  let piece: StagedPiece | null = null;
  if ('file' in spec.source) {
    input = spec.source.file;
  } else {
    input = path.join(scratchDir, 'delivery.beast2');
    if (segments !== null && storage.objects.placement === 'download') {
      piece = await stagePiece(storage, repo, spec.source.object, segments, input);
    }
    if (piece === null) await storage.objects.materialize(repo, spec.source.object, input, { link: true });
    else segments = piece.segments;
  }
  const unit = await stageIntakeUnit(scratchDir, input, spec.type, segments, unitThreads(options.budget));
  const argv = unitArgv(INTAKE_RUNNER, unit, false, program);
  const cgroups = options.budget === undefined ? null : await unitCgroups();
  let cgroup: string | null = null;
  let result: SpawnAndCaptureResult;
  try {
    if (cgroups !== null) cgroup = await cgroups.create(`intake-${uuidv7().replaceAll('-', '')}`, null).catch(() => null);
    result = await spawnAndCapture(cgroup === null ? argv : cgroups!.enter(cgroup, argv), scratchDir, {
      signal: options.signal,
      ...search,
      stdinLifeline: true,
      uid: options.uid,
      gid: options.gid,
      onSpawned: (pid, stop) => {
        if (pid !== null) grant?.watch({ pid, stop, ...(cgroup !== null && { cgroup }) });
      },
    });
    grant?.unwatch();
  } finally {
    if (cgroup !== null) await cgroups!.remove(cgroup);
  }
  if (result.stoppedByE3 && options.signal?.aborted) throw abortError();
  const stop = grant?.stopped ?? null;
  if (stop !== null) {
    throw new Error(`${command}: the guard stopped the runner at ${Math.round(stop.peak / 1024 ** 2)} MiB, with the machine nearly out of memory`);
  }

  const { recorded } = await readUnitResult(unit);
  if (recorded?.outcome.type === 'ok' && result.exitCode === 0) {
    // The runner is done with its core: storing what it wrote is e3's work.
    grant?.release();
    const hash = await storeDatasetFile(storage, repo, unit.output, { canonical: true });
    return { hash, runner: command, peakBytes: Number(recorded.peakBytes) };
  }
  if (recorded?.outcome.type === 'failed') {
    const refusal = recorded.outcome.value.message;
    throw new DeliveryRefusedError(command, piece === null ? refusal : piece.inDelivery(refusal), result.stderrTail);
  }
  // No result that reads: the runner did not start, or could not run the unit.
  const ended = result.signal !== null ? `was ended by ${result.signal}` : `exited ${result.exitCode}`;
  throw new Error(startFailure(program, result)
    ?? `${command} ${ended} without recording a result for the intake unit${result.stderrTail.trim() === '' ? '' : `\nstderr:\n${result.stderrTail.trim()}`}`);
}

/** A run of a stored delivery's segments, staged as a blob of its own. */
interface StagedPiece {
  /** The run, as the staged blob numbers its segments: all of them. */
  readonly segments: { readonly from: number; readonly to: number };
  /**
   * A refusal of the staged blob, naming its segments and offsets as the
   * delivery numbers them.
   *
   * @param refusal - The refusal, in the words every runner uses
   * @returns The refusal of the delivery
   */
  inDelivery(refusal: string): string;
}

/**
 * Stages segments `[from, to)` of a delivery the store holds as a blob of their
 * own at `dest` ({@link deliveryPiece}): the delivery's header, the run's
 * frames as they are stored, and a terminator, index and footer for them,
 * read by ranges.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param hash - The delivery's object
 * @param segments - The run, by the delivery's index
 * @param dest - Where the blob is written
 * @returns The staged run; or `null` when the delivery has no index that
 *   parses, the run is not a range of its segments, or they alias one another,
 *   so the runner is given the whole delivery and refuses it in its own words
 * @throws {ObjectNotFoundError} When the store holds no such object.
 * @throws {Error} When the store fails a read of the delivery, as it failed —
 *   a throttle stays a throttle, which a caller that runs the intake in rounds
 *   retries, rather than staging the whole delivery for one piece — and when
 *   the object ends inside the segments its index names.
 */
async function stagePiece(
  storage: StorageBackend,
  repo: string,
  hash: string,
  segments: { readonly from: number; readonly to: number },
  dest: string,
): Promise<StagedPiece | null> {
  const piece = await deliveryPiece(storage, repo, hash, segments);
  if (piece === null) return null;
  await pipeline(piece.bytes, createWriteStream(dest));
  return piece;
}

function abortError(): Error {
  const error = new Error('intake: aborted');
  error.name = 'AbortError';
  return error;
}
