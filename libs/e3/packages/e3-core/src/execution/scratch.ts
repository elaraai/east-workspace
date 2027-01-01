/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Scratch directories of local task executions (issue #770) and calls.
 *
 * An execution stages its inputs in a scratch directory, and its runner writes
 * the output there, once, in order (no runner spills anywhere). The directory
 * is named after the execution attempt and the orchestrator process that owns
 * it — `e3-exec-<task8>-<in8>-<pid>-<pidStartTime>-<executionId>` — and the
 * execution removes it when it finishes. A function or one-shot call a local
 * runner runs does the same in `e3-call-<pid>-<pidStartTime>-<callId>`. A
 * process that dies leaves its directories behind; {@link sweepScratchDirs}
 * removes them once that process is gone.
 *
 * Scratch directories are created inside the repository, under
 * `<repo>/tmp/scratch`, or under `E3_SCRATCH_DIR` when it is set. Inside the
 * repository they are on the object store's filesystem, so an output that is
 * not a collection is stored by a link rather than a copy, and no output waits
 * in memory on a tmpfs temp directory. A collection output is read back and
 * written as segment objects, which is a copy: until the execution finishes,
 * the disk holds the output and its segments both.
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import { OBJECT_CONCURRENCY, eachAtMost } from '../concurrency.js';
import { getPidStartTime, processExited } from './processHelpers.js';

/** The name prefix of every execution scratch directory. */
const SCRATCH_PREFIX = 'e3-exec-';

/** The name prefix of every call scratch directory. */
const CALL_SCRATCH_PREFIX = 'e3-call-';

/**
 * The directory a repository's execution and call scratch directories are
 * created under: `E3_SCRATCH_DIR`, or `<repo>/tmp/scratch`.
 *
 * @remarks
 * Always absolute, whatever form the repository or `E3_SCRATCH_DIR` is named
 * in: a runner runs in its scratch directory, so a path into it relative to the
 * caller's working directory would name nothing.
 *
 * @param repo - Path to the e3 repository
 * @returns The scratch root, as an absolute path
 */
export function scratchRoot(repo: string): string {
  return path.resolve(process.env.E3_SCRATCH_DIR ?? path.join(repo, 'tmp', 'scratch'));
}

/**
 * The scratch directory for one execution attempt, owned by this process: its
 * name carries the execution's task and inputs hashes, this process's pid and
 * start time, and the attempt's id.
 *
 * @remarks
 * The attempt's id is what keeps two attempts at one execution apart when they
 * run at once in one process — two mutations of a record over the same state
 * with the same arguments, say. Its dashes are dropped, so the name keeps the
 * five fields {@link sweepScratchDirs} reads.
 *
 * @param repo - Path to the e3 repository
 * @param taskHash - Hash of the task object
 * @param inHash - Combined inputs hash
 * @param executionId - The attempt's execution id
 * @returns The directory's path (not yet created)
 */
export async function executionScratchDir(repo: string, taskHash: string, inHash: string, executionId: string): Promise<string> {
  const pidStartTime = await getPidStartTime(process.pid);
  return path.join(
    scratchRoot(repo),
    `${SCRATCH_PREFIX}${taskHash.slice(0, 8)}-${inHash.slice(0, 8)}-${process.pid}-${pidStartTime}-${executionId.replaceAll('-', '')}`
  );
}

/**
 * The scratch directory for one call — a function or one-shot call a local
 * runner runs — owned by this process: its name carries this process's pid and
 * start time, and the call's id.
 *
 * @param repo - Path to the e3 repository
 * @param callId - The call's id, unique to it, with no dashes
 * @returns The directory's path (not yet created)
 */
export async function callScratchDir(repo: string, callId: string): Promise<string> {
  const pidStartTime = await getPidStartTime(process.pid);
  return path.join(scratchRoot(repo), `${CALL_SCRATCH_PREFIX}${process.pid}-${pidStartTime}-${callId}`);
}

/**
 * Removes a scratch directory, or what a runner wrote in one.
 *
 * @remarks
 * `fs.rm` begins with every file of a directory at once, and each holds memory
 * until it is gone: the 285,000 that a Save of 10,000 rows spread over
 * 10,000,000 leaves took half of all that e3 held (#2045). Here
 * {@link OBJECT_CONCURRENCY} files of a directory go at once, in as many of the
 * target's own directories side by side; one deeper waits for the one beside it.
 * One that cannot be removed keeps none of the others. A link is removed, and
 * what it leads to is left alone.
 *
 * @param target - The directory, or a file; one that is not there is removed
 * @throws {Error} When something of it cannot be removed, once the rest is.
 */
export async function removeScratch(target: string): Promise<void> {
  if (await removeDirectory(target, OBJECT_CONCURRENCY)) return;
  // A file, or a directory with something left in it, which says why
  await fs.rm(target, { recursive: true, force: true });
}

/** Removes a directory and all it can of what is in it, `sideBySide` of the
 *  directories in it at once.
 *  @returns Whether it was a directory, and is gone */
async function removeDirectory(directory: string, sideBySide: number): Promise<boolean> {
  const { directories, files } = await namesIn(directory);
  await Promise.all([
    eachAtMost(files, OBJECT_CONCURRENCY, (name) => fs.unlink(path.join(directory, name)).catch(() => undefined)),
    eachAtMost(directories, sideBySide, (name) => removeDirectory(path.join(directory, name), 1)),
  ]);
  return fs.rmdir(directory).then(() => true, () => false);
}

/** The names in a directory: none where a link stands in its place, which a
 *  process the runner left behind may have put there. Looked at once they are
 *  read, so names read through a link are never taken for the directory's. */
async function namesIn(directory: string): Promise<{ directories: string[]; files: string[] }> {
  const read = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
  const isDirectory = await fs.lstat(directory).then((stats) => stats.isDirectory(), () => false);
  const names = (directories: boolean): string[] => (isDirectory ? read : []).filter((entry) => entry.isDirectory() === directories).map((entry) => entry.name);
  return { directories: names(true), files: names(false) };
}

/**
 * Removes the execution and call scratch directories whose owner has exited.
 *
 * A directory's owner is gone when the pid in its name no longer has the
 * start time in its name. Where the platform reports no start time (Windows,
 * and any pid `/proc` cannot answer for), the pid's existence decides: a
 * directory is removed when its pid does not exist. Directories of live
 * processes, and anything else under the scratch root, are left alone.
 *
 * @param repo - Path to the e3 repository whose scratch root is swept
 * @returns The number of directories removed
 */
export async function sweepScratchDirs(repo: string): Promise<number> {
  const root = scratchRoot(repo);
  let entries: string[];
  try {
    entries = await fs.readdir(root);
  } catch {
    return 0; // no scratch root yet
  }
  let removed = 0;
  for (const entry of entries) {
    // The owner's pid and start time, from the name's fields.
    let owner: string[];
    if (entry.startsWith(SCRATCH_PREFIX)) {
      // <task8>-<in8>-<pid>-<pidStartTime>-<executionId>
      const fields = entry.slice(SCRATCH_PREFIX.length).split('-');
      if (fields.length !== 5) continue;
      owner = fields.slice(2, 4);
    } else if (entry.startsWith(CALL_SCRATCH_PREFIX)) {
      // <pid>-<pidStartTime>-<callId>
      const fields = entry.slice(CALL_SCRATCH_PREFIX.length).split('-');
      if (fields.length !== 3) continue;
      owner = fields.slice(0, 2);
    } else {
      continue;
    }
    if (!await processExited(Number(owner[0]), Number(owner[1]))) continue;
    try {
      await removeScratch(path.join(root, entry));
      removed++;
    } catch {
      // Left for the next sweep
    }
  }
  return removed;
}
