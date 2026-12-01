/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, truncateSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { none, variant } from '@elaraai/east';
import { Budget, LocalStorage, atomicWriteFile, processOwner, repoInit } from '@elaraai/e3-core';
import { PLACEMENT_RECORD_MAX_BYTES, encodePlacementRecord, type RackPlacementRecord } from '@elaraai/e3-rack/protocol';
import { PLACEMENT_WRITER_CHECK_MS, commandPlacement, openCommandRack, rackAsked, rackEnvironmentLine, rackPlacementLine, readRackPlacement,
  unattachedLine } from './rack-options.js';

const task = { taskName: 'train', role: 'task' as const };
const unit = { taskName: 'score', role: 'unit' as const };

it('prints a line for a task a rack claims, a transfer retried, and a rack\'s work this machine runs after all', () => {
  assert.equal(rackPlacementLine({ kind: 'placed', ...task, where: 'rack', rackLabel: 'rack-a', leaseId: 'a' }), '  [RACK] train → rack-a');
  assert.equal(rackPlacementLine({ kind: 'placed', ...task, where: 'rack', rackLabel: 'rack-a', leaseId: 'a', needs: { kind: 'task', cores: 8, memoryBytes: 16 * 1024 ** 3, gpu: false } }),
    '  [RACK] train → rack-a (cap 16 GB)');
  assert.equal(rackPlacementLine({ kind: 'outgrew', ...task, where: 'rack', rackLabel: 'rack-a', leaseId: 'a', capBytes: 16 * 1024 ** 3 }),
    '  [RACK] train failed: memory-limit-exceeded (cap 16 GB); raise --memory-limit or --size');
  assert.equal(rackPlacementLine({ kind: 'outgrew', ...unit, where: 'rack', rackLabel: 'rack-a', leaseId: 'u', capBytes: 3 * 1024 ** 3, againBytes: 4.5 * 1024 ** 3 }),
    '  [RACK] score outgrew its 3 GB cap on rack-a: runs again under 4.5 GB');
  assert.equal(rackPlacementLine({ kind: 'stopped', ...unit, where: 'rack', rackLabel: 'rack-a', leaseId: 'u', peakBytes: 2 * 1024 ** 3, againBytes: 2 * 1024 ** 3 }),
    '  [RACK] score stopped on rack-a at 2 GB, its host short of memory: runs again reserving 2 GB');
  assert.equal(rackPlacementLine({ kind: 'retried', ...task, where: 'rack', rackLabel: 'rack-a', leaseId: 'a', retry: { transfer: 'input', attempt: 2, of: 5, cause: 'connection reset' } }),
    '  [RACK] train input transfer retried (2 of 5): connection reset');
  assert.equal(rackPlacementLine({ kind: 'placed', ...task, where: 'local', reason: 'fallback:input-transfer-failed: connection reset',
    detail: { code: 'input-transfer-failed', attempts: 5, cause: 'connection reset' } }), '  [LOCAL] train (input-transfer-failed: connection reset)');
  assert.equal(rackPlacementLine({ kind: 'placed', ...task, where: 'local', reason: 'fallback:guest-crashed: the VM exited 137', detail: { code: 'guest-crashed', detail: 'the VM exited 137' } }),
    '  [LOCAL] train (guest-crashed: the VM exited 137)');
  assert.equal(rackPlacementLine({ kind: 'placed', ...task, where: 'local', reason: 'spill' }), '  [LOCAL] train (spill)');
  assert.equal(rackPlacementLine({ kind: 'placed', ...task, where: 'local', reason: 'no-rack-holds:gpu' }), '  [LOCAL] train (no-rack-holds:gpu)');
  assert.equal(rackPlacementLine({ kind: 'placed', ...task, where: 'local', reason: 'source-unreachable' }), '  [LOCAL] train (source-unreachable)');
  assert.equal(rackPlacementLine({ kind: 'waiting', ...task, where: 'rack', rackLabel: 'rack-a', leaseId: 'a', needs: { kind: 'task', cores: 2, memoryBytes: 4 * 1024 ** 3, gpu: false },
    free: { cores: 1, memoryBytes: 1024 ** 3, gpus: 0 } }), '  [RACK] train waiting: needs 2 cores and 4 GB, rack-a has 1 core and 1 GB free');
  // What it waits for is what it reserves, not the cap it may grow to: here a core, not memory.
  assert.equal(rackPlacementLine({ kind: 'waiting', ...unit, where: 'rack', rackLabel: 'rack-a', leaseId: 'u',
    needs: { kind: 'unit', cores: 1, memoryBytes: 3 * 1024 ** 3, reserveBytes: 2 * 1024 ** 3, gpu: false }, free: { cores: 0, memoryBytes: 2.5 * 1024 ** 3, gpus: 0 } }),
  '  [RACK] score waiting: needs 1 core and 2 GB, rack-a has 0 cores and 2.5 GB free');
  assert.equal(rackPlacementLine({ kind: 'waiting', ...task, where: 'rack', rackLabel: 'rack-a', leaseId: 'g', needs: { kind: 'task', cores: 4, memoryBytes: 8 * 1024 ** 3, gpu: true },
    free: { cores: 8, memoryBytes: 32 * 1024 ** 3, gpus: 0 } }), '  [RACK] train waiting: needs 4 cores, a GPU and 8 GB, rack-a has 8 cores, 0 GPUs and 32 GB free');
  assert.equal(rackPlacementLine({ kind: 'waiting', ...unit, where: 'rack', rackLabel: 'rack-a', leaseId: 'u', needs: { kind: 'unit', cores: 1, memoryBytes: 3 * 1024 ** 3, gpu: false } }),
    '  [RACK] score waiting: needs 1 core and 3 GB, rack-a has no free slot');
  assert.equal(rackPlacementLine({ kind: 'placed', ...task, where: 'local', reason: 'no-rack-for-tier:py' }), '  [LOCAL] train (no-rack-for-tier:py)');
  assert.equal(rackPlacementLine({ kind: 'placed', ...task, where: 'local', reason: 'fallback:rack-unavailable' }), '  [LOCAL] train (fallback:rack-unavailable)');
  assert.equal(rackPlacementLine({ kind: 'placed', ...task, where: 'local', reason: 'environment:native-package:fastfit' }), '  [LOCAL] train (environment:native-package:fastfit)');
  assert.equal(rackPlacementLine({ kind: 'placed', ...task, where: 'local', reason: 'no-rack-for-environment:py' }), '  [LOCAL] train (no-rack-for-environment:py)');
  // Fetch-bound work says what its fetch would cost against how long it ran, a unit's as a task's
  assert.equal(rackPlacementLine({ kind: 'placed', ...unit, where: 'local', reason: 'fetch-bound', fetch: { bytes: 903 * 1024 ** 2, fetchMs: 90_300, ranMs: 19_400, measured: true } }),
    '  [LOCAL] score (fetch-bound: 903 MB ≈ 90 s to fetch, ran 19 s)');
  assert.equal(rackPlacementLine({ kind: 'placed', ...task, where: 'local', reason: 'fetch-bound', fetch: { bytes: 1.2 * 1024 ** 3, fetchMs: 10_300, ranMs: 420, measured: false } }),
    '  [LOCAL] train (fetch-bound: 1.2 GB ≈ 10 s to fetch at an assumed 1 Gbit/s, ran 0.4 s)');
});

it('prints a line when an environment\'s layers are built for a rack, and what the build came to', () => {
  const envHash = `3f9a2b1c0d4e${'0'.repeat(52)}`;
  assert.equal(rackEnvironmentLine({ kind: 'building', envHash, platform: 'x86_64-manylinux_2_28' }), '  [ENV] 3f9a2b1c0d4e for x86_64-manylinux_2_28: building');
  assert.equal(rackEnvironmentLine({ kind: 'built', envHash, platform: 'x86_64-manylinux_2_28', ms: 48_200, layers: 4, bytes: 2.1 * 1024 ** 3, fresh: 1 }),
    '  [ENV] 3f9a2b1c0d4e built in 48 s: 4 layers, 2.1 GB (1 new)');
  assert.equal(rackEnvironmentLine({ kind: 'built', envHash, platform: 'aarch64-apple-darwin', ms: 400, layers: 1, bytes: 2048, fresh: 0 }),
    '  [ENV] 3f9a2b1c0d4e built in 0 s: 1 layer, 2 KB (0 new)');
  // Built over the tier image its rack boots it over
  assert.equal(rackEnvironmentLine({ kind: 'building', envHash, platform: 'x86_64-manylinux_2_28', over: 'py-datascience' }),
    '  [ENV] 3f9a2b1c0d4e for x86_64-manylinux_2_28 over py-datascience: building');
  assert.equal(rackEnvironmentLine({ kind: 'built', envHash, platform: 'x86_64-manylinux_2_28', over: 'py-datascience', ms: 41_000, layers: 2, bytes: 6.2 * 1024 ** 2, fresh: 2, fromTier: 31 }),
    '  [ENV] 3f9a2b1c0d4e built in 41 s: 2 layers, 6.2 MB (2 new), 31 distributions from the tier');
  assert.equal(rackEnvironmentLine({ kind: 'built', envHash, platform: 'x86_64-manylinux_2_28', over: 'py', ms: 9_000, layers: 1, bytes: 1024, fresh: 1, fromTier: 1 }),
    '  [ENV] 3f9a2b1c0d4e built in 9 s: 1 layer, 1 KB (1 new), 1 distribution from the tier');
});

it('prints nothing for work that was never a rack\'s, and of a unit only what went wrong on its rack', () => {
  assert.equal(rackPlacementLine({ kind: 'placed', ...task, where: 'local', reason: 'not-selected' }), undefined);
  assert.equal(rackPlacementLine({ kind: 'placed', ...task, where: 'local', reason: 'gpu-not-east-py' }), undefined);
  // Split progress already describes a task's units as they run.
  assert.equal(rackPlacementLine({ kind: 'placed', ...unit, where: 'rack', rackLabel: 'rack-a', leaseId: 'u' }), undefined);
  assert.equal(rackPlacementLine({ kind: 'placed', ...unit, where: 'local', reason: 'spill' }), undefined);
  assert.equal(rackPlacementLine({ kind: 'retried', ...unit, where: 'rack', rackLabel: 'rack-a', leaseId: 'u', retry: { transfer: 'output', attempt: 3, of: 5, cause: 'HTTP 503' } }),
    '  [RACK] score output transfer retried (3 of 5): HTTP 503');
  assert.equal(rackPlacementLine({ kind: 'placed', ...unit, where: 'local', reason: 'fallback:guest-crashed: out of memory', detail: { code: 'guest-crashed', detail: 'out of memory' } }),
    '  [LOCAL] score (guest-crashed: out of memory)');
  assert.equal(rackPlacementLine({ kind: 'placed', ...unit, where: 'local', reason: 'memory-limit-exceeded',
    detail: { code: 'memory-limit-exceeded', needsBytes: 3 * 1024 ** 3, limitBytes: 2 * 1024 ** 3 } }), '  [LOCAL] score (memory-limit-exceeded: needs 3 GB, limit 2 GB)');
});

it('says every reason work runs here to a command that names one piece of work, and when it opened no rack session', () => {
  const call = { taskName: 'fn:read_config', role: 'call' as const };
  const hostCoupled = { kind: 'placed', ...call, where: 'local', reason: 'host-coupled:fs_read_file' } as const;
  assert.equal(rackPlacementLine(hostCoupled), undefined, 'a dataflow run says nothing of work that was never a rack\'s');
  assert.equal(rackPlacementLine(hostCoupled, true), '  [LOCAL] fn:read_config (host-coupled:fs_read_file)');
  assert.equal(rackPlacementLine({ kind: 'placed', ...task, where: 'local', reason: 'gpu-not-east-py' }, true), '  [LOCAL] train (gpu-not-east-py)');
  assert.equal(rackPlacementLine({ kind: 'placed', taskName: 'fn:score', role: 'call', where: 'rack', rackLabel: 'rack-a', leaseId: 'c',
    needs: { kind: 'task', cores: 8, memoryBytes: 16 * 1024 ** 3, gpu: false } }, true), '  [RACK] fn:score → rack-a (cap 16 GB)');
  assert.equal(rackPlacementLine({ kind: 'outgrew', taskName: 'fn:score', role: 'call', where: 'rack', rackLabel: 'rack-a', leaseId: 'c', capBytes: 4 * 1024 ** 3 }, true),
    '  [RACK] fn:score failed: memory-limit-exceeded (cap 4 GB); raise --memory-limit or --size');
  // A split task's progress still tells of its units
  assert.equal(rackPlacementLine({ kind: 'placed', ...unit, where: 'local', reason: 'spill' }, true), undefined);

  const lines: string[] = [];
  const placement = commandPlacement((line) => lines.push(line));
  placement(hostCoupled);
  placement({ kind: 'placed', ...unit, where: 'rack', rackLabel: 'rack-a', leaseId: 'u' });
  assert.deepEqual(lines, ['  [LOCAL] fn:read_config (host-coupled:fs_read_file)']);
});

it('says a command\'s work ran here with no rack session only of work that ran', () => {
  const unattached = { unattached: 'no rack hub is running' };
  assert.equal(unattachedLine(unattached, 'fn:score', true), '  [LOCAL] fn:score (no-rack-session: no rack hub is running)');
  assert.equal(unattachedLine(unattached, 'train', false), undefined, 'a run the cache answered ran nowhere');
  assert.equal(unattachedLine({}, 'train', true), undefined, 'a session\'s work is placed by its own lines');
});

it('takes a rack as asked for by --rack or --rack-only, and not by --no-rack or no flag, which leave it to the policy', () => {
  assert.equal(rackAsked({ rack: true }), true);
  assert.equal(rackAsked({ rackOnly: true }), true);
  assert.equal(rackAsked({ rack: false }), false);
  assert.equal(rackAsked({}), false);
});

it('reads a rack run\'s placement record: none for no file or bytes of no record, a final one, and one not final while its writer lives', async () => {
  const repoPath = mkdtempSync(join(tmpdir(), 'e3-cli-placement-'));
  try {
    const file = join(repoPath, 'rack', 'placement', 'main.beast2');
    const at = new Date('2026-11-30T10:00:00.000Z');
    const me = await processOwner();
    // A pid no process has (past Linux's and macOS's highest), on this boot
    const dead = { pid: 2_147_483_646n, pidStartTime: 1n, bootId: me.bootId };
    const record = (owner: RackPlacementRecord['owner'], final: boolean): RackPlacementRecord => ({
      runId: 'run-1', workspace: 'main', owner, final, at, racks: [], claimed: 1n,
      tasks: [{ task: 'train', where: variant('rack', { rack: 'rack-a', since: at }), units: none }],
      summary: { placed: [{ rackLabel: 'rack-a', tasks: 1n, units: 0n, calls: 0n }], waited: 0n, longestWaitMs: 0n, ranAgain: 0n, transfersRetried: 0n, ranLocally: 0n },
    });
    assert.equal(await readRackPlacement(repoPath, 'main'), null, 'no file');
    await atomicWriteFile(file, new TextEncoder().encode('not a record'));
    assert.equal(await readRackPlacement(repoPath, 'main'), null, 'bytes of no record');
    await atomicWriteFile(file, encodePlacementRecord(record(dead, true)));
    assert.deepEqual(await readRackPlacement(repoPath, 'main'), record(dead, true), 'a final record, whoever wrote it');
    await atomicWriteFile(file, encodePlacementRecord(record(me, false)));
    assert.deepEqual(await readRackPlacement(repoPath, 'main'), record(me, false), 'a live run\'s record: its writer is this process');
    await atomicWriteFile(file, encodePlacementRecord(record(dead, false)));
    assert.equal(await readRackPlacement(repoPath, 'main'), null, 'a record whose writer died before its final write');
    assert.equal(await readRackPlacement(repoPath, 'other'), null, 'another workspace has none');
    // A path it cannot read as a file, and a file larger than any record (sparse: a record, then nothing)
    mkdirSync(join(repoPath, 'rack', 'placement', 'dir.beast2'));
    assert.equal(await readRackPlacement(repoPath, 'dir'), null, 'a directory at the record\'s path');
    await atomicWriteFile(file, encodePlacementRecord(record(dead, true)));
    const size = encodePlacementRecord(record(dead, true)).length;
    assert.deepEqual(await readRackPlacement(repoPath, 'main', { maxBytes: size }), record(dead, true), 'a record at the most bytes read');
    assert.equal(await readRackPlacement(repoPath, 'main', { maxBytes: size - 1 }), null, 'a file larger than the most bytes read is not read');
    truncateSync(file, PLACEMENT_RECORD_MAX_BYTES + 1);
    assert.equal(await readRackPlacement(repoPath, 'main'), null, 'nor one larger than any record');
  } finally {
    rmSync(repoPath, { recursive: true, force: true });
  }
});

it('asks whether a record\'s writer lives once for each record it writes, and again once the answer is two seconds old', async () => {
  const repoPath = mkdtempSync(join(tmpdir(), 'e3-cli-placement-'));
  try {
    const file = join(repoPath, 'rack', 'placement', 'main.beast2');
    const writer = { pid: 4242n, pidStartTime: 1n, bootId: 'boot' };
    const written = (at: Date): RackPlacementRecord => ({
      runId: 'run-1', workspace: 'main', owner: writer, final: false, at, racks: [], claimed: 0n, tasks: [],
      summary: { placed: [], waited: 0n, longestWaitMs: 0n, ranAgain: 0n, transfersRetried: 0n, ranLocally: 0n },
    });
    let asked = 0;
    let lives = true;
    let now = 0;
    const options = { alive: async () => { asked++; return lives; }, now: () => now };
    const first = written(new Date('2026-11-30T10:00:00.000Z'));
    await atomicWriteFile(file, encodePlacementRecord(first));
    assert.deepEqual(await readRackPlacement(repoPath, 'main', options), first);
    now = PLACEMENT_WRITER_CHECK_MS - 1;
    assert.deepEqual(await readRackPlacement(repoPath, 'main', options), first);
    assert.equal(asked, 1, 'the same record, read again within two seconds, asks nothing');
    // The writer dies: the answer stands until it is two seconds old
    lives = false;
    now = PLACEMENT_WRITER_CHECK_MS;
    assert.equal(await readRackPlacement(repoPath, 'main', options), null);
    assert.equal(asked, 2);
    // A new record is asked about at once
    lives = true;
    const second = written(new Date('2026-11-30T10:00:00.500Z'));
    await atomicWriteFile(file, encodePlacementRecord(second));
    assert.deepEqual(await readRackPlacement(repoPath, 'main', options), second);
    assert.equal(asked, 3);
  } finally {
    rmSync(repoPath, { recursive: true, force: true });
  }
});

it('throws a command\'s interrupt when it stopped the rack session\'s opening, so its work is never said to run here', async () => {
  const home = mkdtempSync(join(tmpdir(), 'e3-cli-rack-'));
  const rackHome = process.env.E3_RACK_HOME;
  process.env.E3_RACK_HOME = join(home, 'rack');
  try {
    const repoPath = join(home, 'repo');
    assert.ok(repoInit(repoPath).success);
    // Ctrl-C before the hub answered: the opening is given up before any hub
    // is asked or started
    const stop = new AbortController();
    stop.abort(new Error('interrupted'));
    const lines: string[] = [];
    await assert.rejects(() => openCommandRack({ repoPath, workspace: 'dev', storage: new LocalStorage(), label: 'e3 call score',
      budget: new Budget({ cores: 1, memory: 512 * 1024 ** 2 }, { sampler: null }), signal: stop.signal, print: (line) => { lines.push(line); } }), /^Error: interrupted$/);
    assert.deepEqual(lines, []);
  } finally {
    if (rackHome === undefined) delete process.env.E3_RACK_HOME; else process.env.E3_RACK_HOME = rackHome;
    rmSync(home, { recursive: true, force: true });
  }
});
