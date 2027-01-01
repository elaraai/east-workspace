/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * How the segment fetcher finds an ask its watch missed (#2179): by looking
 * through the directories itself. A Save may ask for 100,000 segments, so what
 * counts is how often it takes the same ask up, and that is counted here, not
 * timed.
 *
 * In a file of its own, since it stands in for `node:fs`, and the clock, for
 * its whole process: no watch says anything here, and the fetcher's clock moves
 * only as a test turns it.
 */

import { describe, it, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs, { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import fsPromises, { writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { SegmentFetcher, type SegmentReads } from './segment-fetch.js';
import { createTempDir, removeTempDir } from '../test-helpers.js';
import type { StorageBackend } from '../storage/interfaces.js';

describe("the segment fetcher's looks for an ask its watch missed", () => {
  /** The clock's own timer, which a test waits by while it turns the fetcher's. */
  const after = setTimeout;

  let dir: string;
  /** The asks taken up, one entry each time. */
  let taken: string[];
  /** The directories read, one entry a read, and those being read now. */
  let reads: string[];
  let reading: string[];
  /** What each read of a directory waits for, and then fails with. */
  let held: Promise<void> | undefined;
  let fails: Error | undefined;
  /** Whether the next read that finds a name gives its first one twice. */
  let twice: boolean;
  /** The objects whose first placement waits for a promise, and then fails. */
  let failing: Map<string, Promise<void>>;
  let fetcher: SegmentFetcher;
  /** The segments of two collections, 16 each, in the order of each. */
  let a: string[];
  let b: string[];

  beforeEach(() => {
    dir = createTempDir();
    taken = [];
    reads = [];
    reading = [];
    held = undefined;
    fails = undefined;
    twice = false;
    failing = new Map();
    const readdir = fsPromises.readdir.bind(fsPromises) as (at: string) => Promise<string[]>;
    mock.method(fsPromises, 'readdir', async (at: string) => {
      reads.push(at);
      reading.push(at);
      try {
        await held;
        if (fails !== undefined) throw fails;
        const names = await readdir(at);
        if (!twice || names.length === 0) return names;
        twice = false;
        return [names[0]!, ...names];
      } finally {
        reading.splice(reading.indexOf(at), 1);
      }
    });
    mock.method(fs, 'watch', () => { throw new Error('no watch'); });
    syncBuiltinESMExports();
    const fetchers = SegmentFetcher.prototype as unknown as { ask(this: SegmentFetcher, want: string): void };
    const { ask } = fetchers;
    mock.method(fetchers, 'ask', function (this: SegmentFetcher, want: string) {
      taken.push(want);
      ask.call(this, want);
    });
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  });

  afterEach(() => {
    mock.timers.reset();
    mock.restoreAll();
    syncBuiltinESMExports();
    removeTempDir(dir);
  });

  /** Starts the fetcher over the two collections. */
  function start(kind: SegmentReads): void {
    const objects = {
      placement: 'download',
      materialize: async (_repo: string, hash: string, dest: string) => {
        const failure = failing.get(hash);
        if (failure !== undefined) {
          failing.delete(hash);
          await failure;
          throw new Error('Please reduce your request rate.');
        }
        await writeFile(dest, hash);
      },
    };
    fetcher = new SegmentFetcher({ objects } as unknown as StorageBackend, 'repo', true, kind);
    [a, b] = ['a', 'b'].map((name) => {
      const at = join(dir, `${name}.segments`);
      mkdirSync(at);
      return Array.from({ length: 16 }, (_, i) => {
        const file = join(at, `${name}-${i}.beast2`);
        fetcher.add(`${name}-${i}`, file);
        return file;
      });
    }) as [string[], string[]];
    fetcher.start();
  }

  /** Asks for segments as a runner does. */
  function ask(...files: string[]): void {
    for (const file of files) writeFileSync(`${file}.want`, '');
  }

  /** Waits, the fetcher's clock standing still, until `done`, or for a second. */
  async function until(done: () => boolean): Promise<boolean> {
    for (let waited = 0; waited < 200 && !done(); waited++) await new Promise((resolve) => after(resolve, 5));
    return done();
  }

  /** Turns the fetcher's clock on by 100 ms `times` times, each time until no
   *  directory is being read, or those that are wait on the test. */
  async function turn(times = 1): Promise<void> {
    for (let i = 0; i < times; i++) {
      mock.timers.tick(100);
      await new Promise((resolve) => after(resolve, 5));
      if (held === undefined) await until(() => reading.length === 0);
      // The look sets the next going once its last read has answered
      await new Promise((resolve) => after(resolve, 1));
    }
  }

  const placed = (...files: string[]): Promise<boolean> => until(() => files.every((file) => existsSync(file)));

  it('finds an ask at its next look, 100 ms on, and takes none up again until there is another', async () => {
    start('patch');
    const asked = [...a.slice(0, 8), ...b.slice(0, 8)];
    ask(...asked);
    await turn();
    assert.equal(await placed(...asked), true, 'placed after one look');
    await turn(10);
    assert.equal(taken.length, 16, 'each taken up once in eleven looks');
    ask(a[12]!);
    await turn();
    assert.equal(await placed(a[12]!), true, 'one more, after one look');
    await turn(10);
    assert.equal(taken.length, 16 + 9, 'its directory gone through once more, and the other not');
    await fetcher.stop();
  });

  it('begins no look before the last has ended', async () => {
    start('patch');
    let free = (): void => {};
    held = new Promise((resolve) => { free = resolve; });
    ask(a[3]!);
    await turn(5);
    assert.equal(reading.length, new Set(reading).size, 'no directory is being read twice');
    held = undefined;
    free();
    await until(() => reading.length === 0);
    await turn();
    assert.equal(await placed(a[3]!), true);
    await fetcher.stop();
  });

  it('looks no more once it is stopped, be it in the middle of a look', async () => {
    start('patch');
    await turn();
    let free = (): void => {};
    held = new Promise((resolve) => { free = resolve; });
    await turn();
    assert.ok(reading.length > 0, 'a look is under way');
    await fetcher.stop();
    const before = reads.length;
    ask(a[3]!, b[3]!);
    held = undefined;
    free();
    await turn(5);
    assert.equal(reads.length, before);
    assert.deepEqual([a[3]!, b[3]!].map((file) => existsSync(file)), [false, false]);
  });

  it('finds an ask in a directory it could not read the last time', async () => {
    start('patch');
    ask(a[3]!, b[3]!);
    fails = Object.assign(new Error('EMFILE: too many open files'), { code: 'EMFILE' });
    await turn(2);
    assert.ok(reads.length >= 2, 'it tried');
    fails = undefined;
    await turn();
    assert.equal(await placed(a[3]!, b[3]!), true);
    await fetcher.stop();
  });

  it('finds an ask after a read that gave the one before it twice', async () => {
    start('patch');
    ask(a[3]!);
    twice = true;
    await turn();
    assert.equal(await placed(a[3]!), true);
    assert.deepEqual(taken, [`${a[3]!}.want`, `${a[3]!}.want`], 'the read gave it twice');
    ask(a[5]!);
    await turn();
    assert.equal(await placed(a[5]!), true);
    await fetcher.stop();
  });

  /** Reads two segments in order, as a runner does, so that the third is on its
   *  way, which `failing` holds. */
  async function readTwo(): Promise<void> {
    for (const at of [0, 1]) {
      ask(a[at]!);
      await turn();
      assert.equal(await placed(a[at]!), true);
    }
    assert.equal(failing.size, 0, 'the third is on its way');
  }

  it('finds an ask while a segment read ahead of the runner does not come', async () => {
    start('scan');
    failing.set('a-2', new Promise(() => {}));
    await readTwo();
    ask(b[5]!);
    await turn();
    assert.equal(await placed(b[5]!), true);
    // It is not stopped: that waits for what is on its way
  });

  it('places a segment asked for while it was read ahead, once that has failed', async () => {
    start('scan');
    let fail = (): void => {};
    failing.set('a-2', new Promise((resolve) => { fail = resolve; }));
    await readTwo();
    ask(a[2]!);
    await turn();
    assert.ok(taken.includes(`${a[2]!}.want`), 'its ask is counted, so no look takes it up again');
    fail();
    await turn();
    assert.equal(await placed(a[2]!), true);
    await fetcher.stop();
  });
});
