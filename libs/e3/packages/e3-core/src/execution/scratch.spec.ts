/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Scratch directories of local executions (issue #770) and calls: where they
 * are created, how they are named, which ones a sweep removes, and how one is
 * removed.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { OBJECT_CONCURRENCY } from '../concurrency.js';
import { callScratchDir, executionScratchDir, removeScratch, scratchRoot, sweepScratchDirs } from './scratch.js';
import { getPidStartTime } from './processHelpers.js';
import { deadPid } from '../test-helpers.js';

describe('scratch directories', () => {
  let root: string;
  let previous: string | undefined;
  /** A repository path, which E3_SCRATCH_DIR overrides wherever it is set. */
  let repo: string;

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'e3-scratch-root-'));
    repo = path.join(root, 'repo');
    previous = process.env.E3_SCRATCH_DIR;
    process.env.E3_SCRATCH_DIR = root;
  });

  afterEach(() => {
    if (previous === undefined) delete process.env.E3_SCRATCH_DIR;
    else process.env.E3_SCRATCH_DIR = previous;
    rmSync(root, { recursive: true, force: true });
  });

  it('are inside the repository, on the object store\'s filesystem, unless E3_SCRATCH_DIR is set', async () => {
    delete process.env.E3_SCRATCH_DIR;
    assert.equal(scratchRoot(repo), path.join(repo, 'tmp', 'scratch'));
    const dir = await executionScratchDir(repo, 'a'.repeat(64), 'b'.repeat(64), '01900000-0000-7000-8000-000000000001');
    assert.equal(path.dirname(dir), path.join(repo, 'tmp', 'scratch'));
  });

  it('is absolute, however the repository or E3_SCRATCH_DIR is named', () => {
    // A runner runs in its scratch directory, where a path relative to the
    // caller's working directory names nothing.
    delete process.env.E3_SCRATCH_DIR;
    assert.equal(scratchRoot(path.join('relative', 'repo')), path.resolve('relative', 'repo', 'tmp', 'scratch'));
    process.env.E3_SCRATCH_DIR = path.join('relative', 'scratch');
    assert.equal(scratchRoot(repo), path.resolve('relative', 'scratch'));
  });

  it('names an execution\'s directory under E3_SCRATCH_DIR after the execution attempt and this process', async () => {
    assert.equal(scratchRoot(repo), root);
    const dir = await executionScratchDir(repo, 'a'.repeat(64), 'b'.repeat(64), '01900000-0000-7000-8000-000000000001');
    assert.equal(path.dirname(dir), root);
    const pidStartTime = await getPidStartTime(process.pid);
    assert.equal(path.basename(dir), `e3-exec-aaaaaaaa-bbbbbbbb-${process.pid}-${pidStartTime}-01900000000070008000000000000001`);
  });

  it('names a call\'s directory after this process and the call', async () => {
    const dir = await callScratchDir(repo, '01900000000070008000000000000001');
    assert.equal(path.dirname(dir), root);
    const pidStartTime = await getPidStartTime(process.pid);
    assert.equal(path.basename(dir), `e3-call-${process.pid}-${pidStartTime}-01900000000070008000000000000001`);
  });

  it('gives two attempts at one execution a directory each', async () => {
    // Two mutations of a record over the same state with the same arguments
    // are one execution, and they run at once: in one directory, each would
    // stage its inputs over the other's and remove the directory under it.
    const first = await executionScratchDir(repo, 'a'.repeat(64), 'b'.repeat(64), '01900000-0000-7000-8000-000000000001');
    const second = await executionScratchDir(repo, 'a'.repeat(64), 'b'.repeat(64), '01900000-0000-7000-8000-000000000002');
    assert.notEqual(first, second);
  });

  it('removes the directories of exited owners and keeps the rest', async () => {
    const dead = deadPid();
    const names = {
      live: path.basename(await executionScratchDir(repo, 'a'.repeat(64), 'b'.repeat(64), '01900000-0000-7000-8000-000000000001')),
      liveCall: path.basename(await callScratchDir(repo, '01900000000070008000000000000004')),
      exitedOwner: `e3-exec-aaaaaaaa-bbbbbbbb-${dead}-12345-01900000000070008000000000000002`,
      exitedCall: `e3-call-${dead}-12345-01900000000070008000000000000005`,
      reusedPid: `e3-exec-aaaaaaaa-bbbbbbbb-${process.pid}-12345-01900000000070008000000000000003`,
      unrelated: 'e3-other-directory',
    };
    for (const name of Object.values(names)) mkdirSync(path.join(root, name));

    const removed = await sweepScratchDirs(repo);

    // Every platform but Windows reports a process's start time. Where none
    // is reported, a pid's existence decides, so there the reused pid — this
    // process, now running — still counts as the owner.
    const startTimes = process.platform !== 'win32';
    assert.equal((await getPidStartTime(process.pid)) !== 0, startTimes, 'this platform reports start times');
    assert.equal(removed, startTimes ? 3 : 2);
    assert.deepEqual(
      readdirSync(root).sort(),
      [names.live, names.liveCall, names.unrelated, ...(startTimes ? [] : [names.reusedPid])].sort(),
    );
    assert.equal(existsSync(path.join(root, names.reusedPid)), !startTimes,
      startTimes ? 'a pid now running with another start time is not the owner' : 'with no start time, a live pid is the owner');
  });

  it('keeps a live owner\'s directory when its recorded start time is unknown', async () => {
    // The writer records 0 where its own platform could not answer (a `ps`
    // that failed, a /proc it could not open). Comparing that against a start
    // time the sweeper CAN resolve says "gone" about an owner that is very
    // much alive — and the sweep would take its staged inputs and its output
    // out from under it. With either side unknown, existence decides.
    const live = path.join(root, `e3-exec-aaaaaaaa-bbbbbbbb-${process.pid}-0-${Date.now()}`);
    mkdirSync(live);
    const dead = path.join(root, `e3-exec-cccccccc-dddddddd-${deadPid()}-0-${Date.now()}`);
    mkdirSync(dead);

    await sweepScratchDirs(repo);

    assert.ok(existsSync(live), 'the live owner\'s directory stays');
    assert.ok(!existsSync(dead), 'the exited owner\'s directory goes');
  });

  it('removes nothing when there is no scratch root', async () => {
    process.env.E3_SCRATCH_DIR = path.join(root, 'absent');
    assert.equal(await sweepScratchDirs(repo), 0);
  });

  it('removes a directory a few files at a time, however many it holds', async () => {
    // What a Save of very many rows leaves: each file begun holds memory until it is gone (#2045)
    const dir = path.join(root, `e3-exec-aaaaaaaa-bbbbbbbb-${deadPid()}-12345-01900000000070008000000000000006`);
    const segments = path.join(dir, 'output.beast2.segments');
    mkdirSync(segments, { recursive: true });
    for (let i = 0; i < 2000; i++) writeFileSync(path.join(segments, `${i}.beast2`), '');
    const underWay = (): number => process.getActiveResourcesInfo().filter((kind) => kind.startsWith('FSReq')).length;

    let most = 0, looks = 0, done = false;
    const look = (): void => { most = Math.max(most, underWay()); looks++; if (!done) setImmediate(look); };
    setImmediate(look);
    assert.equal(await sweepScratchDirs(repo), 1);
    done = true;

    assert.ok(!existsSync(dir));
    assert.ok(looks > 10, `looked ${looks} times while they went`);
    assert.ok(most <= OBJECT_CONCURRENCY, `${most} files were under way at once`);
  });

  it('removes directories in directories, and a link without what it leads to', async () => {
    const dir = path.join(root, 'left'), kept = path.join(root, 'kept');
    mkdirSync(path.join(dir, 'a', 'b'), { recursive: true });
    mkdirSync(path.join(dir, 'empty'));
    mkdirSync(kept);
    for (const file of [path.join(dir, 'x'), path.join(dir, 'a', 'x'), path.join(dir, 'a', 'b', 'x'), path.join(kept, 'x')]) writeFileSync(file, '');
    // A junction on Windows, where a link to a directory needs a right that one does not
    symlinkSync(kept, path.join(dir, 'a', 'link'), 'junction');
    symlinkSync(kept, path.join(root, 'link'), 'junction');

    await removeScratch(dir);
    await removeScratch(path.join(root, 'link'));

    assert.ok(!existsSync(dir));
    assert.deepEqual(readdirSync(root), ['kept']);
    assert.deepEqual(readdirSync(kept), ['x']);
  });

  it('follows no link that takes a directory\'s place while the others go', async () => {
    const dir = path.join(root, 'left'), kept = path.join(root, 'kept');
    mkdirSync(kept);
    writeFileSync(path.join(kept, 'x'), '');
    for (let i = 0; i < 3 * OBJECT_CONCURRENCY; i++) {
      mkdirSync(path.join(dir, `${i}`), { recursive: true });
      for (let j = 0; j < 100; j++) writeFileSync(path.join(dir, `${i}`, `${j}`), '');
    }
    // The last that it comes to, by the order it reads them in
    const order = readdirSync(dir), last = order.slice(-OBJECT_CONCURRENCY);

    const removed = removeScratch(dir);
    while (existsSync(path.join(dir, order[0]!))) await new Promise((resolve) => setImmediate(resolve));
    const swapped = last.filter((name) => existsSync(path.join(dir, name)) && readdirSync(path.join(dir, name)).length === 100);
    for (const name of swapped) {
      renameSync(path.join(dir, name), path.join(root, `moved-${name}`));
      symlinkSync(kept, path.join(dir, name), 'junction');
    }
    await removed;

    assert.ok(swapped.length > 0, 'a link took the place of one not yet come to');
    assert.ok(!existsSync(dir));
    assert.deepEqual(readdirSync(kept), ['x']);
  });

  it('removes one file, and takes what is not there as removed', async () => {
    const file = path.join(root, 'output.beast2');
    writeFileSync(file, '');
    await removeScratch(file);
    await removeScratch(file);
    assert.deepEqual(readdirSync(root), []);
  });

  it('removes the rest where one cannot go, and says so', { skip: process.platform === 'win32' || process.getuid?.() === 0 ? 'permissions hold nobody here' : false }, async () => {
    const dir = path.join(root, 'left'), held = path.join(dir, 'held');
    mkdirSync(held, { recursive: true });
    mkdirSync(path.join(dir, 'other'));
    for (const file of [path.join(held, 'x'), path.join(dir, 'other', 'x'), path.join(dir, 'x')]) writeFileSync(file, '');
    chmodSync(held, 0o500);
    try {
      await assert.rejects(removeScratch(dir), { code: 'EACCES' });
      assert.deepEqual(readdirSync(dir), ['held']);
    } finally {
      chmodSync(held, 0o700);
    }
  });
});
