/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Several executions run side by side as the parts of one piece of work: a
 * record's index builds, or the launches a load is applied by.
 *
 * Portable: it reaches nothing of Node.
 *
 * @packageDocumentation
 */

import { eachAtMost } from '../concurrency.js';
import type { TaskExecuteOptions } from './interfaces.js';

/** The part of an execution's options its parts share, each its own share of. */
export type SharedOptions = Pick<TaskExecuteOptions, 'signal' | 'onWaiting'>;

/** What work that succeeded cost: an execution's, or several's together. */
export interface WorkRan {
  /** Whether the cache served all of it. */
  readonly cached: boolean;
  /** The most memory any of it used, where its runner says. */
  readonly peakBytes?: number;
}

/**
 * What the parts of a piece of work cost together.
 *
 * @param parts - The parts, each of which succeeded; none for work that ran
 *   nothing
 * @returns Whether the cache served them all, and the most memory any used
 *
 * @example
 * ```ts
 * return { kind: 'built', manifests, ...ranTogether(executions) };
 * ```
 */
export function ranTogether(parts: Iterable<WorkRan>): WorkRan {
  let cached = true;
  let most: number | undefined;
  for (const { cached: served, peakBytes } of parts) {
    cached &&= served;
    if (peakBytes !== undefined) most = Math.max(most ?? 0, peakBytes);
  }
  return { cached, ...(most !== undefined && { peakBytes: most }) };
}

/**
 * Runs `run` for every item, at most `width` at once, until one of them ends
 * the work: the others are then aborted, and what it answered is returned once
 * they have settled.
 *
 * @remarks
 * Each is given a `signal` of its own to pass on, aborted with the caller's and
 * once one has ended the work, and an `onWaiting` that tells the caller's of
 * them all together: the most any of them waits for, and `null` once none does.
 * One that throws ends the work as an answer does, and what it threw is thrown.
 * A part begun after the caller cancelled is run all the same, over a signal
 * already aborted, so what it answers of that is the work's answer.
 *
 * @param items - The parts
 * @param width - The most running at once
 * @param options - The caller's cancellation, and whom to tell of a wait
 * @param run - Runs one, answering what ends the work, or `undefined` to go on
 * @returns What ended the work, or `undefined` once every part has run
 *
 * @example
 * ```ts
 * const ended = await runTogether(tasks, 16, options, async (task, shared) => {
 *   const result = await runner.execute(storage, task, inputs, { ...options, ...shared });
 *   return result.state === 'success' ? undefined : result;
 * });
 * ```
 */
export async function runTogether<T, E>(
  items: readonly T[],
  width: number,
  options: SharedOptions,
  run: (item: T, shared: SharedOptions) => Promise<E | undefined>,
): Promise<E | undefined> {
  const stop = new AbortController();
  const outer = options.signal;
  const onOuter = (): void => { stop.abort(outer?.reason); };
  if (outer?.aborted === true) onOuter();
  outer?.addEventListener('abort', onOuter, { once: true });

  /** What each part waits for, while it waits. */
  const waits = new Map<T, number>();
  const waiting = (item: T, needs: number | null): void => {
    if (needs === null ? !waits.delete(item) : waits.get(item) === needs) return;
    if (needs !== null) waits.set(item, needs);
    options.onWaiting?.(waits.size === 0 ? null : Math.max(...waits.values()));
  };

  let ended: E | undefined;
  try {
    await eachAtMost(items, width, async (item) => {
      // Not run once another has ended the work. The caller's cancellation is
      // the part's own to answer, so work cancelled never reads as run.
      if (ended !== undefined) return;
      try {
        const end = await run(item, {
          signal: stop.signal,
          ...(options.onWaiting !== undefined && { onWaiting: (needs) => waiting(item, needs) }),
        });
        // One stopped because another ended the work says nothing of its own
        if (end === undefined || ended !== undefined) return;
        ended = end;
        stop.abort();
      } catch (err) {
        stop.abort();
        throw err;
      } finally {
        waiting(item, null);
      }
    });
  } finally {
    outer?.removeEventListener('abort', onOuter);
  }
  return ended;
}
