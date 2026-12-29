/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Executions run side by side as one piece of work (`together.ts`): what ends
 * it, what the others are told, what the caller hears of their waits, and what
 * they cost together.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ranTogether, runTogether } from './together.js';

/** Settles once a signal is aborted. */
const aborted = (signal: AbortSignal | undefined): Promise<void> => new Promise((resolve) => {
  if (signal!.aborted) resolve();
  else signal!.addEventListener('abort', () => resolve(), { once: true });
});
const turn = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });

describe('executions run together', () => {
  it('runs every part, at most so many at once, and answers nothing where none ends the work', async () => {
    let running = 0;
    let most = 0;
    const ran: number[] = [];
    const ended = await runTogether([0, 1, 2, 3, 4, 5, 6], 3, {}, async (item) => {
      most = Math.max(most, ++running);
      await turn();
      running--;
      ran.push(item);
      return undefined;
    });
    assert.equal(ended, undefined);
    assert.equal(most, 3);
    assert.deepEqual(ran.sort(), [0, 1, 2, 3, 4, 5, 6]);
  });

  it('stops the others once one ends the work, starts no more, and answers what the first said', async () => {
    const begun: number[] = [];
    let settled = 0;
    const ended = await runTogether([0, 1, 2, 3, 4], 3, {}, async (item, { signal }) => {
      begun.push(item);
      if (item === 1) return 'one failed';
      await aborted(signal);
      await turn();
      settled++;
      return `${item} was stopped`;
    });
    assert.equal(ended, 'one failed');
    assert.deepEqual(begun, [0, 1, 2]);
    assert.equal(settled, 2, 'the others had ended before it answered');
  });

  it('throws what one throws once the others have been stopped and have ended', async () => {
    let settled = 0;
    await assert.rejects(runTogether([0, 1, 2, 3], 2, {}, async (item, { signal }) => {
      if (item === 0) throw new Error('refused');
      await aborted(signal);
      settled++;
      return undefined;
    }), /^Error: refused$/);
    assert.equal(settled, 1);
  });

  it('passes the caller\'s cancellation to each, those begun after it too, whose answer is the work\'s', async () => {
    const caller = new AbortController();
    const cancelled = runTogether([0, 1], 2, { signal: caller.signal }, async (item, { signal }) => {
      await aborted(signal);
      return `${item} cancelled: ${String(signal!.reason)}`;
    });
    await turn();
    caller.abort('the run ended');
    assert.match((await cancelled)!, /^\d cancelled: the run ended$/);
    // Cancelled before anything began: a part is asked all the same
    assert.equal(await runTogether([0, 1], 1, { signal: caller.signal }, (item, { signal }) => Promise.resolve(signal!.aborted ? `${item} cancelled` : undefined)), '0 cancelled');
  });

  it('tells the caller of the parts\' waits as one: the most any waits for, and null once none does', async () => {
    const heard: Array<number | null> = [];
    const gates = new Map<string, () => void>();
    const gate = (name: string): Promise<void> => new Promise((resolve) => { gates.set(name, resolve); });
    const run = runTogether(['a', 'b'], 2, { onWaiting: (needs) => { heard.push(needs); } }, async (item, { onWaiting }) => {
      onWaiting!(item === 'a' ? 10 : 30);
      onWaiting!(item === 'a' ? 10 : 30);
      await gate(item);
      onWaiting!(null);
      onWaiting!(null);
      await gate(`${item} runs`);
      return undefined;
    });
    await turn();
    assert.deepEqual([...heard], [10, 30]);
    gates.get('b')!();
    await turn();
    assert.deepEqual([...heard], [10, 30, 10]);
    gates.get('a')!();
    await turn();
    assert.deepEqual([...heard], [10, 30, 10, null]);
    gates.get('a runs')!();
    gates.get('b runs')!();
    await run;
    assert.deepEqual([...heard], [10, 30, 10, null], 'one that is not waiting ends without a word');
    // One that ends as it waits waits no more, and a caller that asks for no word gives the parts none to call
    await runTogether(['a'], 1, { onWaiting: (needs) => { heard.push(needs); } }, (_item, { onWaiting }) => { onWaiting!(5); return Promise.resolve(undefined); });
    assert.deepEqual(heard.slice(4), [5, null]);
    await runTogether(['a'], 1, {}, (_item, shared) => { assert.equal('onWaiting' in shared, false); return Promise.resolve(undefined); });
  });
});

describe('what executions cost together', () => {
  it('is served by the cache where every one was, and used the most memory any did, where one says', () => {
    assert.deepEqual(ranTogether([]), { cached: true }, 'nothing ran');
    assert.deepEqual(ranTogether([{ cached: true }, { cached: true }]), { cached: true });
    assert.deepEqual(ranTogether([{ cached: true, peakBytes: 30 }, { cached: false }, { cached: true, peakBytes: 70 }, { cached: true, peakBytes: 0 }]), { cached: false, peakBytes: 70 });
    // Any part's own members are not the whole's
    assert.deepEqual(ranTogether([{ cached: true, peakBytes: 0, kind: 'moved' } as { cached: boolean; peakBytes: number }]), { cached: true, peakBytes: 0 });
  });
});
