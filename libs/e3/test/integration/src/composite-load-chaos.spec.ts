/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Composite Record Manual Load Crash-Recovery & Concurrency Chaos Suite:
 *
 * 1. **Real-`LocalStorage` + `east-node` AND real-`east-c` `SIGKILL` (`kill -9`) crash recovery**:
 *    - Launches a manual `e3 load` child process running a pure-East busy-loop composite
 *      load transform.
 *    - Delivers `SIGKILL` (`kill -9`) mid-execution, verifying:
 *      - the spawned runner process exits promptly via the stdin lifeline (no orphan process),
 *      - live composite record state and audit chain remain intact (`verifyRecord --equivalence`),
 *      - a queued tail manual load resumes cleanly once the crashed worker's lease expires
 *        (crashed head marked `lost`, tail claimed and committed in strict FIFO order!),
 *      - concurrent `own` mutations survive without loss,
 *      - GC cleanly sweeps abandoned staging/scratch state.
 * 2. **Full Concurrent Chaos Matrix**:
 *    - Concurrent manual FIFO loads on `erp` (`v1..v4` strictly ordered) + cumulative patch
 *      loads on sibling `wms` (`+10, +20, +30 = 60`),
 *    - Concurrent `own` mutations (`own-0..own-5`),
 *    - Concurrent fed dataflow run (`LocalOrchestrator` feeding `fed_src`),
 *    - Concurrent `recordCompact`, lock-free retention `repoGc`, and `workspaceDeploy`,
 *    - Final full **Tier 3 `verifyRecord --equivalence`** verification and exact state assertions.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import e3, { type Runner } from '@elaraai/e3';
import {
  ArrayType,
  DateTimeType,
  IntegerType,
  OptionType,
  PatchType,
  SortedMap,
  StringType,
  StructType,
  compareFor,
  decodeBeast2,
  encodeBeast2For,
  encodeBeast2PagedFor,
  none,
  some,
  variant,
} from '@elaraai/east';
import {
  InProcessRecordLoadDispatch,
  LocalOrchestrator,
  LocalStorage,
  LocalTaskRunner,
  RepositoryBusyError,
  WorkspaceLockError,
  loadIsTerminal,
  packageImport,
  readDatasetWhole,
  recordCompact,
  recordLoadSubmit,
  recordMutate,
  repoGc,
  storeDatasetBytes,
  verifyRecord,
  workspaceCreate,
  workspaceDeploy,
  workspaceGetDatasetHash,
  workspaceSetDataset,
} from '@elaraai/e3-core';
import { alive, createTestDir, processTree, removeTestDir, runE3Command, spawnE3Command, waitFor } from './helpers.js';

/**
 * Returns true once `pid` is no longer running: either gone from the process
 * table, or (in a PID namespace without a zombie-reaping init) a Linux `Z`
 * defunct zombie that has already terminated.
 */
function isTerminated(pid: number): boolean {
  if (!alive(pid)) return true;
  if (process.platform === 'linux') {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf-8');
      const rparen = stat.lastIndexOf(')');
      if (rparen !== -1 && stat.slice(rparen + 2, rparen + 3) === 'Z') return true;
    } catch {
      return true;
    }
  }
  return false;
}

async function terminatedWithin(pid: number, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (!isTerminated(pid)) {
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return true;
}

const DeliveryRow = StructType({ id: StringType, qty: IntegerType, group: StringType, hold: IntegerType });
const DeliveryArray = ArrayType(DeliveryRow);
const OrderRow = StructType({
  qty: IntegerType,
  group: StringType,
  start: OptionType(DateTimeType),
  end: OptionType(DateTimeType),
});
const DAY_START = new Date('2026-06-01T00:00:00.000Z');
const DAY_END = new Date('2026-06-01T08:00:00.000Z');

function onPath(binary: string): boolean {
  return spawnSync(binary, ['version'], { stdio: 'ignore' }).status === 0;
}

const KILL_RUNNERS: ReadonlyArray<{ readonly name: string; readonly runner: Runner; readonly holdIters: bigint; readonly available: boolean }> = [
  { name: 'east-node', runner: { runtime: 'east-node', platforms: [] }, holdIters: 2_000_000_000n, available: true },
  { name: 'east-c', runner: { runtime: 'east-c', platforms: [] }, holdIters: 20_000_000_000n, available: onPath('east-c') },
];

describe('composite manual load kill-9 crash recovery & concurrency chaos', { concurrency: false }, () => {
  let dir: string;
  let repo: string;

  beforeEach(() => {
    dir = createTestDir();
    mkdirSync(dir, { recursive: true });
    repo = join(dir, 'repo');
  });

  afterEach(() => {
    removeTestDir(dir);
  });

  for (const { name, runner, holdIters, available } of KILL_RUNNERS) {
    it(
      `recovers from SIGKILL (kill -9) mid-load on ${name}, kills runner via stdin lifeline, expires lease to resume FIFO tail, and passes Tier 3 verifyRecord`,
      { skip: available ? false : `${name} not on PATH` },
      async () => {
        const storage = new LocalStorage();
        const orders = e3.recordComposite('orders', OrderRow, {
          sources: (source) => ({
            erp: source.loadDiff(StringType, DeliveryArray, ($, rows, emit) => {
              $.for(rows, ($, row) => {
                const i = $.let(0n);
                const acc = $.let(0n);
                $.while(i.less(row.hold), ($) => {
                  $.assign(acc, acc.add(i).mod(1_000_003n));
                  $.assign(i, i.add(1n));
                });
                $(emit(row.id, { qty: row.qty.add(acc.mod(2n)), group: row.group, start: some(DAY_START), end: some(DAY_END) }));
              });
            }, { runner }),
            own: source.mutations(StringType),
          }),
          initial: {
            own: new Map([['init-1', { qty: 1n, group: 'base', start: some(DAY_START), end: some(DAY_END) }]]),
          },
          indexes: (index) => ({
            by_group: index.on(['group']),
            totals_by_group: index.totals({ on: ['group'], from: 'start', to: 'end', tile: 'week' }),
          }),
          mutations: (m) => ({ patch: m.patch() }),
        });

        const zip = join(dir, 'kill9.zip');
        await e3.export(e3.package('kill9-pkg', '1.0.0', orders), zip);
        for (const args of [
          ['repo', 'create', repo],
          ['package', 'import', repo, zip],
          ['workspace', 'create', repo, 'ws'],
          ['workspace', 'deploy', repo, 'ws', 'kill9-pkg@1.0.0'],
        ]) {
          const res = await runE3Command(args, dir);
          assert.equal(res.exitCode, 0, `e3 ${args.join(' ')} failed: ${res.stderr}`);
        }

        // Prepare a long-running pure delivery (j1) + a fast tail delivery (j2).
        const heldFile = join(dir, 'held.beast2');
        writeFileSync(heldFile, encodeBeast2PagedFor(DeliveryArray)([
          { id: 'e-held', qty: 10n, group: 'g1', hold: holdIters },
        ]));

        // Launch CLI `e3 load` running j1 in a separate OS process.
        const proc = spawnE3Command(['load', repo, 'orders.erp', '-w', 'ws', '--from-file', heldFile], dir);
        let tailJob: Awaited<ReturnType<typeof recordLoadSubmit>>;
        let pidsBefore: number[] = [];
        try {
          // Wait until the load job is in `running` state AND a long-lived child
          // runner subprocess is stably present across two samples (filtering out
          // short-lived `ps`/`sysctl` lock-check children on macOS).
          await waitFor(async () => {
            const page = await storage.loads.list(repo, 'ws', { record: 'orders', source: 'erp', limit: 5 });
            if (!page.loads.some((j) => j.state.type === 'running')) return false;
            const first = processTree(proc.pid);
            if (first.length <= 1) return false;
            await new Promise((resolve) => setTimeout(resolve, 150));
            const second = processTree(proc.pid);
            const firstChildren = new Set(first.slice(1));
            if (!second.slice(1).some((pid) => firstChildren.has(pid))) return false;
            pidsBefore = second;
            return true;
          }, 30_000);

          assert.ok(pidsBefore.length > 1, `expected runner child in process tree, got [${pidsBefore.join(', ')}]`);

          // Enqueue tail load j2 AND commit a concurrent `own` mutation while j1 is mid-flight!
          const tailHash = await storeDatasetBytes(storage, repo, encodeBeast2PagedFor(DeliveryArray)([
            { id: 'e-tail', qty: 42n, group: 'g2', hold: 0n },
          ]));
          tailJob = await recordLoadSubmit(storage, repo, 'ws', 'orders', 'erp', tailHash, { actor: 'test:tail' });

          const ownPatch = encodeBeast2For(PatchType(orders.type))(
            variant('patch', new SortedMap([
              [variant('own', 'own-live'), variant('insert', { qty: 9n, group: 'base', start: none, end: none })],
            ], compareFor(orders.type.key))),
          );
          const mutRes = await recordMutate(
            storage, new LocalTaskRunner(repo), repo, 'ws', 'orders', 'patch', [ownPatch], { actor: 'test:own' },
          );
          assert.equal(mutRes.kind, 'committed', `expected own mutation committed, got ${JSON.stringify(mutRes)}`);

          // Deliver SIGKILL (kill -9) to the CLI process holding j1!
          proc.kill('SIGKILL');
          await proc.result;
        } finally {
          proc.kill('SIGKILL');
          await proc.result.catch(() => {});
        }
        // Verify every process in the runner tree exits promptly via stdin EOF lifeline!
        let allExited = true;
        for (const pid of pidsBefore) {
          if (!(await terminatedWithin(pid, 15_000))) allExited = false;
        }
        assert.equal(allExited, true, `runner tree [${pidsBefore.join(', ')}] did not exit promptly after SIGKILL`);

        // Before lease expiry, the record MUST already be completely intact and verify clean.
        const preReport = await verifyRecord(storage, repo, 'ws', 'orders', { tier: 'equivalence' });
        assert.equal(preReport.ok, true, `pre-resume verify failed: ${JSON.stringify(preReport.issues)}`);

        // Simulate lease expiry via a fresh worker whose clock is past the dead worker's 60s lease:
        // it MUST take the killed head over, end it `lost` since the record does not name it, and
        // claim & commit the queued tail `tailJob`!
        const futureClock = () => Date.now() + 120_000;
        const dispatch = new InProcessRecordLoadDispatch({
          storage,
          getRepoPath: () => repo,
          getRunner: () => new LocalTaskRunner(repo),
          now: futureClock,
          stopAfterJobId: tailJob.id,
        });
        try {
          let done = await dispatch.execute(repo, 'ws', 'orders', 'erp', tailJob.id, { waitMs: 30_000 });
          while (done === null || !loadIsTerminal(done.state)) {
            done = await dispatch.wait(repo, 'ws', tailJob.id, { waitMs: 5_000 })
              ?? await storage.loads.get(repo, 'ws', tailJob.id);
          }
          assert.equal(done.state.type, 'committed', `expected tail committed, got ${done.state.type}`);
        } finally {
          await dispatch.close();
        }

        // Verify the killed head job was marked `lost`!
        const listed = await storage.loads.list(repo, 'ws', { record: 'orders', source: 'erp', limit: 10 });
        const lost = listed.loads.find((j) => j.id !== tailJob.id);
        assert.ok(lost !== undefined && lost.state.type === 'lost', `expected killed job lost, got ${lost?.state.type}`);

        // Verify final state has tail `erp:e-tail` (42), `own:own-live` (9), `own:init-1` (1), and ZERO partial `e-held`!
        const { hash } = await workspaceGetDatasetHash(storage, repo, 'ws', [variant('field', 'records'), variant('field', 'orders')]);
        assert.ok(hash !== null);
        const rows = decodeBeast2(await readDatasetWhole(storage, repo, hash)).value as Map<{ type: string; value: string }, { qty: bigint; group: string }>;
        const byKey = new Map([...rows.entries()].map(([k, v]) => [`${k.type}:${k.value}`, v]));
        assert.equal(byKey.has('erp:e-held'), false, 'killed head committed nothing');
        assert.equal(byKey.get('erp:e-tail')?.qty, 42n, 'tail delivery committed after lease expiry');
        assert.equal(byKey.get('own:own-live')?.qty, 9n, 'concurrent own mutation survived');
        assert.equal(byKey.get('own:init-1')?.qty, 1n);

        // GC sweeps cleanly and Tier 3 equivalence verification holds!
        await repoGc(storage, repo, { dryRun: false, minAge: 0 });
        const postReport = await verifyRecord(storage, repo, 'ws', 'orders', { tier: 'equivalence' });
        assert.equal(postReport.ok, true, `post-recovery verify failed: ${JSON.stringify(postReport.issues)}`);
      },
    );
  }

  it('concurrent chaos: manual FIFO loads, sibling patch loads, fed dataflow, own mutations, compact, GC, and deploy pass Tier 3 verifyRecord', async () => {
    const storage = new LocalStorage();
    const feedInput = e3.input('erp_feed', DeliveryArray, variant('value', []));
    const orders = e3.recordComposite('orders', OrderRow, {
      sources: (source) => ({
        erp: source.loadDiff(StringType, DeliveryArray, ($, rows, emit) => {
          $.for(rows, ($, row) => {
            $(emit(row.id, { qty: row.qty, group: row.group, start: some(DAY_START), end: some(DAY_END) }));
          });
        }),
        wms: source.load(StringType, DeliveryArray, ($, rows, current, emit) => {
          $.for(rows, ($, row) => {
            const prev = $.let(0n);
            $.match(current.get(row.id), {
              some: ($, existing) => { $.assign(prev, existing.qty); },
              none: () => {},
            });
            $(emit.set(row.id, { qty: prev.add(row.qty), group: row.group, start: some(DAY_START), end: some(DAY_END) }));
          });
        }),
        fed_src: source.loadDiff(StringType, feedInput, ($, rows, emit) => {
          $.for(rows, ($, row) => {
            $(emit(row.id, { qty: row.qty, group: row.group, start: some(DAY_START), end: some(DAY_END) }));
          });
        }),
        own: source.mutations(StringType),
      }),
      initial: {
        own: new Map([['init', { qty: 1n, group: 'g0', start: some(DAY_START), end: some(DAY_END) }]]),
      },
      indexes: (index) => ({
        by_group: index.on(['group']),
        totals_by_group: index.totals({ on: ['group'], from: 'start', to: 'end', tile: 'week' }),
      }),
      mutations: (m) => ({ patch: m.patch() }),
    });

    const zip = join(dir, 'chaos.zip');
    await e3.export(e3.package('chaos-pkg', '1.0.0', feedInput, orders), zip);
    await runE3Command(['repo', 'create', repo], dir);
    await packageImport(storage, repo, zip);
    await workspaceCreate(storage, repo, 'ws');
    const runner = new LocalTaskRunner(repo);
    await workspaceDeploy(storage, repo, 'ws', 'chaos-pkg', '1.0.0', { runner });

    const dispatch = new InProcessRecordLoadDispatch({
      storage,
      getRepoPath: () => repo,
      getRunner: () => runner,
    });
    const orchestrator = new LocalOrchestrator(storage.runStates(repo));

    // Pre-store 4 sequential FIFO deliveries for `erp` and 3 cumulative patch deliveries for `wms`.
    const erpHashes: string[] = [];
    for (let v = 1; v <= 4; v++) {
      erpHashes.push(await storeDatasetBytes(storage, repo, encodeBeast2PagedFor(DeliveryArray)([
        { id: 'shared', qty: BigInt(v * 100), group: 'g1', hold: 0n },
        { id: `v${v}`, qty: BigInt(v), group: 'g2', hold: 0n },
      ])));
    }
    const wmsHashes: string[] = [];
    for (const delta of [10n, 20n, 30n]) {
      wmsHashes.push(await storeDatasetBytes(storage, repo, encodeBeast2PagedFor(DeliveryArray)([
        { id: 'acc', qty: delta, group: 'g1', hold: 0n },
      ])));
    }

    // Update fed input so dataflow has work to load into `fed_src`.
    await workspaceSetDataset(
      storage, repo, 'ws',
      [variant('field', 'inputs'), variant('field', 'erp_feed')],
      [{ id: 'f1', qty: 500n, group: 'g3', hold: 0n }],
      DeliveryArray,
    );

    // Enqueue all 4 `erp` loads strictly in FIFO order, and all 3 `wms` patch loads in FIFO order.
    const erpJobs = [];
    for (const h of erpHashes) {
      erpJobs.push(await recordLoadSubmit(storage, repo, 'ws', 'orders', 'erp', h, { actor: 'chaos:erp' }));
    }
    const wmsJobs = [];
    for (const h of wmsHashes) {
      wmsJobs.push(await recordLoadSubmit(storage, repo, 'ws', 'orders', 'wms', h, { actor: 'chaos:wms' }));
    }

    const waitJob = async (rec: string, src: string, id: string) => {
      let cur = await dispatch.execute(repo, 'ws', rec, src, id, { waitMs: 30_000 });
      while (cur === null || !loadIsTerminal(cur.state)) {
        cur = await dispatch.wait(repo, 'ws', id, { waitMs: 5_000 })
          ?? await storage.loads.get(repo, 'ws', id);
        if (cur === null) throw new Error(`load ${id} vanished`);
      }
      return cur;
    };

    // Start fed dataflow first so it acquires its L2 shared + L3 dataflow lock cleanly,
    // then fire the entire concurrent chaos storm right alongside it!
    const isExpectedContention = (err: unknown): boolean =>
      err instanceof WorkspaceLockError || err instanceof RepositoryBusyError;

    const flowHandle = await orchestrator.start(storage, repo, 'ws', { runner });
    const flowPromise = orchestrator.wait(flowHandle);
    try {
      const erpPromises = erpJobs.map((j) => waitJob('orders', 'erp', j.id));
      const wmsPromises = wmsJobs.map((j) => waitJob('orders', 'wms', j.id));
      const ownPromises = Array.from({ length: 6 }, (_, i) => {
        const patch = encodeBeast2For(PatchType(orders.type))(
          variant('patch', new SortedMap([[variant('own', `own-${i}`), variant('insert', { qty: BigInt(i + 1), group: 'g0', start: some(DAY_START), end: some(DAY_END) })]], compareFor(orders.type.key))),
        );
        // Each of the six runs its program again whenever another writer commits first, and the last waits for them all:
        // on a slow host that is longer than a mutation's own 30 seconds.
        return recordMutate(storage, runner, repo, 'ws', 'orders', 'patch', [patch], { actor: `chaos:own-${i}`, maxRetryMs: 120_000 });
      });
      const compactPromise = recordCompact(storage, repo, 'ws', 'orders', { actor: 'chaos:compact' }).catch((err) => {
        if (isExpectedContention(err)) return null;
        throw err;
      });
      // Lock-free concurrent GC (retention window) must succeed cleanly right beside live loads, mutations, and dataflow.
      const gcPromise = repoGc(storage, repo, { dryRun: false, retention: { windowMs: 60_000 } });
      // Re-deploy may transiently contend on the exclusive workspace lock while dataflow/loads hold the shared lock.
      const deployPromise = workspaceDeploy(storage, repo, 'ws', 'chaos-pkg', '1.0.0', { runner }).catch((err) => {
        if (isExpectedContention(err)) return null;
        throw err;
      });

      const [erpDone, wmsDone, ownDone, flowDone] = await Promise.all([
        Promise.all(erpPromises),
        Promise.all(wmsPromises),
        Promise.all(ownPromises),
        flowPromise,
        compactPromise,
        gcPromise,
        deployPromise,
      ]);

      for (const j of erpDone) assert.equal(j.state.type, 'committed', `erp load ${j.id} ended ${j.state.type}`);
      for (const j of wmsDone) assert.equal(j.state.type, 'committed', `wms load ${j.id} ended ${j.state.type}`);
      for (const m of ownDone) assert.equal(m.kind, 'committed', `own mutation ended ${JSON.stringify(m)}`);
      assert.equal(flowDone.success, true, `fed dataflow failed (failed=${flowDone.failed})`);
    } finally {
      await dispatch.close();
    }

    // Verify final composite record contents:
    // - `erp`: strictly reflects final v4 (`shared=400`, `v4=4`, and NO `v1`/`v2`/`v3`!)
    // - `wms`: strictly reflects exact cumulative patch sum (`acc=60`!)
    // - `fed_src`: reflects `f1=500`
    // - `own`: reflects `init=1` plus ALL 6 `own-0..own-5`!
    const { hash } = await workspaceGetDatasetHash(storage, repo, 'ws', [variant('field', 'records'), variant('field', 'orders')]);
    assert.ok(hash !== null);
    const rows = decodeBeast2(await readDatasetWhole(storage, repo, hash)).value as Map<{ type: string; value: string }, { qty: bigint; group: string }>;
    const byKey = new Map([...rows.entries()].map(([k, v]) => [`${k.type}:${k.value}`, v]));

    assert.equal(byKey.get('erp:shared')?.qty, 400n, 'FIFO erp converged to v4');
    assert.equal(byKey.get('erp:v4')?.qty, 4n);
    assert.equal(byKey.has('erp:v1'), false);
    assert.equal(byKey.has('erp:v2'), false);
    assert.equal(byKey.has('erp:v3'), false);
    assert.equal(byKey.get('wms:acc')?.qty, 60n, 'cumulative wms patches summed cleanly (10+20+30=60)');
    assert.equal(byKey.get('fed_src:f1')?.qty, 500n, 'fed dataflow load committed cleanly');
    assert.equal(byKey.get('own:init')?.qty, 1n);
    for (let i = 0; i < 6; i++) {
      assert.equal(byKey.get(`own:own-${i}`)?.qty, BigInt(i + 1), `own-${i} survived chaos`);
    }

    // Run final GC sweep AND full Tier 3 streaming equivalence verification!
    await repoGc(storage, repo, { dryRun: false, minAge: 0 });
    const report = await verifyRecord(storage, repo, 'ws', 'orders', { tier: 'equivalence' });
    assert.equal(report.ok, true, `Tier 3 verifyRecord failed after concurrent chaos: ${JSON.stringify(report.issues)}`);
  });
});
