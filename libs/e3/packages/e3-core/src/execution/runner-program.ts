/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Where a stock runner's program is, found before anything is started: so a
 * runner that is not there is refused with what to install, however it would
 * have been started, and e3's own east-c starts directly rather than through
 * the npm package's launcher, which is a Node process.
 *
 * @packageDocumentation
 */

import { statSync } from 'node:fs';
import * as path from 'node:path';
import { UNIT_LOST_EXIT_CODE, UNIT_REFUSED_EXIT_CODE } from '@elaraai/east';
import { eastCBinary } from '@elaraai/east-c-cli/binary';
import { E3_RELEASE } from '@elaraai/e3-types';
import { RunnerNotFoundError } from '../errors.js';
import { findOnPath, runnerPath, type SpawnAndCaptureOptions, type SpawnAndCaptureResult } from './processExec.js';
import { runnerCommand, type StockRunner } from './units.js';

/** Where a runner is looked for: what its spawn is given. */
export type RunnerSearch = Pick<SpawnAndCaptureOptions, 'extraBins' | 'searchDirs' | 'env'>;

/** The platform package that is in the east-c binary itself. */
const EAST_C_CARRIES = 'east-c-std';

/** What installs each runner that does not come with e3. */
const INSTALLS = {
  east_node: `npm install @elaraai/east-node-cli@${E3_RELEASE}`,
  east_py: 'uv add elaraai-east-py-cli',
} as const;

/**
 * The program that runs a stock runner's units.
 *
 * @remarks
 * east-node and east-py are found on the `PATH` their process is given
 * ({@link runnerPath}). east-c is, in order:
 *
 * 1. the task's own environment's, where that holds one;
 * 2. the file `EAST_C_BINARY` names, in the environment the runner is given;
 * 3. e3's own, of e3's own release, for a runner that names no platform but
 *    `east-c-std`, which the binary carries;
 * 4. the one on the `PATH`: the project's own, beside which a library package
 *    (`east-c-datascience`) or a project's C package is installed.
 *
 * A runner of the third kind that has no e3's own takes the fourth, and one of
 * the fourth with none on its `PATH` takes e3's own, which says what it lacks.
 *
 * @param runner - The stock runner
 * @param search - The environment's bins, the search dirs and the base
 *   environment, as its spawn is given them
 * @returns The program: a path, or a command its `PATH` holds
 * @throws {RunnerNotFoundError} When there is none on this machine, or
 *   `EAST_C_BINARY` names no file.
 * @example
 * ```ts
 * const search = { searchDirs: [path.dirname(repo), process.cwd()] };
 * const argv = unitArgv(runner, unit, false, runnerProgram(runner, search));
 * ```
 */
export function runnerProgram(runner: StockRunner, search: RunnerSearch): string {
  const command = runnerCommand(runner);
  const onPath = (): boolean => findOnPath(command, runnerPath(search)) !== null;
  if (runner.type !== 'east_c') {
    if (onPath()) return command;
    throw new RunnerNotFoundError(command, `it is not installed here. Install it in the project: ${INSTALLS[runner.type]}`);
  }

  // The environment's bins are the first of the PATH. Each is searched by
  // itself: an empty PATH, as no bins would make, is the current directory
  if (search.extraBins?.some((bin) => findOnPath(command, bin) !== null) === true) return command;
  const named = (search.env ?? process.env).EAST_C_BINARY;
  if (named !== undefined && named !== '') {
    const file = path.resolve(named);
    if (statSync(file, { throwIfNoEntry: false })?.isFile() === true) return file;
    throw new RunnerNotFoundError(command, `EAST_C_BINARY names ${file}, which is no file`);
  }

  const carried = runner.value.platforms.every((platform) => platform === EAST_C_CARRIES);
  if (!carried && onPath()) return command;
  try {
    return eastCBinary();
  } catch (err) {
    if (carried && onPath()) return command;
    throw new RunnerNotFoundError(command, (err as Error).message);
  }
}

/**
 * Why a runner that recorded no result never started, in what the system said
 * of it: its program could not be run, or the shell that enters its cgroup, or
 * its own first line, could not run what it names (exit codes 126 and 127).
 *
 * @param program - The runner's program ({@link runnerProgram})
 * @param result - How its process ended
 * @returns Why it did not start, or `null` when it did
 */
export function startFailure(program: string, result: Pick<SpawnAndCaptureResult, 'exitCode' | 'signal' | 'error'>): string | null {
  const spawned = result.exitCode !== null || result.signal !== null;
  if (spawned && result.exitCode !== 126 && result.exitCode !== 127) return null;
  // A program that is there and is not found is one whose loader is missing
  const loader = process.platform === 'linux' && path.isAbsolute(program) && (result.exitCode === 127 || /ENOENT/.test(result.error ?? ''));
  return `e3 cannot start ${program}${loader ? ', which is there: the loader it needs is not, as on Alpine, which has no glibc' : ''}. ${result.error ?? ''}`.trimEnd();
}

/** Whether a runner's program is e3's own east-c, where this install has one. */
function cameWithE3(program: string): boolean {
  try {
    return program === eastCBinary();
  } catch {
    return false;
  }
}

/**
 * What to do about a runner that did not come with e3, and may be of a release
 * whose units or results are not e3's: what goes below its own words.
 *
 * @remarks
 * Its release is guessed from how it ended, and only where that says it: it
 * could not read its unit, or could not write its result, which
 * {@link UNIT_LOST_EXIT_CODE} does not tell apart; or it ended as a unit ends
 * (`unitExitCode`), and left a result that does not read. A runner that crashed
 * is not told so, whatever it left.
 *
 * @param program - The runner's program ({@link runnerProgram})
 * @param exitCode - What its process exited with, `null` where a signal ended it
 * @param unread - Whether it left a result that does not read (`readUnitResult`)
 * @returns The words, or `null` where nothing says its release was wrong, or it
 *   came with e3
 *
 * @example
 * ```ts
 * otherRelease('east-node', 2, false);
 * // 'If it could not read its unit, east-node is of a release that e3 1.0.148 does not run. Lock …'
 * otherRelease('east-node', 1, false); // null: its program failed
 * ```
 */
export function otherRelease(program: string, exitCode: number | null, unread: boolean): string | null {
  const ended = exitCode === 0 || exitCode === 1 || exitCode === UNIT_REFUSED_EXIT_CODE;
  const why = exitCode === UNIT_LOST_EXIT_CODE ? `If it could not read its unit, ${program} is of a release that e3 ${E3_RELEASE} does not run.`
    : ended && unread ? `${program} wrote a result that e3 ${E3_RELEASE} does not read: it is of another release.`
      : null;
  if (why === null || cameWithE3(program)) return null;
  return `${why} Lock the project's East at ${E3_RELEASE} and install it, or name another runner where you named this one. Export the package again if the task has an environment.`;
}
