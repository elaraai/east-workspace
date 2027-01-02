/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import {
  ArrayType,
  DateTimeType,
  DictType,
  East,
  IntegerType,
  OptionType,
  PatchType,
  SortedMap,
  StringType,
  StructType,
  compareFor,
  diffFor,
  encodeBeast2For,
  equalFor,
  none,
  some,
  toEastTypeValue,
  variant,
  type ValueTypeOf,
} from '@elaraai/east';
import { decodePackageObject, decodeRecordCommit } from '@elaraai/e3-types';
import e3 from '@elaraai/e3';
import {
  AmbiguousWriteError,
  CloudPayloadLimitError,
  ReferentialIntegrityError,
  SimulatedCluster,
  assertReferentialIntegrity,
  sfnEnvelopeBytes,
} from './sim-cluster.js';
import { RepositoryBusyError } from '../errors.js';
import { inputsHash } from '../executions.js';
import { packageImport } from '../package-files.js';
import { splicePrimaryManifest } from '../record-composite.js';
import { verifyRecord } from '../record-verify.js';
import { readRecordState } from '../record-state.js';
import { recordAsked, recordCompact, recordHistory, recordMutate, recordReindex, recordSystemCommit } from '../records.js';
import { workspaceCreate, workspaceGetPackage } from '../workspaces.js';
import { workspaceDeploy } from '../workspace-files.js';
import { datasetWrite, workspaceGetDataset, workspaceSetDataset } from '../trees.js';
import { createTempDir, removeTempDir } from '../test-helpers.js';

const ItemRowType = StructType({ count: IntegerType, tag: StringType });
const ItemsType = DictType(StringType, ItemRowType);
type ItemRow = ValueTypeOf<typeof ItemRowType>;

const strCmp = compareFor(StringType);
const intEq = equalFor(IntegerType);
const encodeInt = encodeBeast2For(IntegerType);
const encodeItemsPatch = encodeBeast2For(PatchType(ItemsType));
const diffItems = diffFor(ItemsType);

describe('Layer 2: Deterministic Simulation Testing (SimulatedCluster)', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = createTempDir();
  });

  afterEach(() => {
    removeTempDir(tempDir);
  });

  /** Exports an e3 package into a temp zip and imports/deploys it into the simulated cluster. */
  async function deployPkg(
    cluster: SimulatedCluster,
    ws: string,
    pkg: ReturnType<typeof e3.package>,
    runner = cluster.createInstance().runner,
  ): Promise<void> {
    const zipPath = join(tempDir, `${pkg.name}-${pkg.version}.zip`);
    await e3.export(pkg, zipPath);
    await packageImport(cluster.storage, cluster.repo, zipPath);
    await workspaceCreate(cluster.storage, cluster.repo, ws);
    await workspaceDeploy(cluster.storage, cluster.repo, ws, pkg.name, pkg.version, { runner });
  }

  it('Multi-Instance API Mode: concurrent mutations across isolated instances with ambiguous writes, zero sibling owner_gone corruption, and clock-driven retention GC', async () => {
    for (const seed of [101, 202, 303]) {
      const cluster = new SimulatedCluster({ seed });
      await cluster.init();

      const counter = e3.record('counter', IntegerType, {
        initial: 0n,
        mutations: (mutation) => ({
          add: mutation.reduce(East.function([IntegerType, IntegerType], IntegerType, ($, s, delta) => s.add(delta))),
        }),
      });
      const pkg = e3.package(`multi_inst_${seed}`, '1.0.0', counter);
      const api1 = cluster.createInstance();
      const api2 = cluster.createInstance();
      const api3 = cluster.createInstance();
      await deployPkg(cluster, 'prod', pkg, api1.runner);

      // Enable seeded ambiguous writes (commit lands durably on storage, then throws timeout!)
      // and microtask interleaving across all 3 isolated API instances (each with its own hashMemo cache!).
      let yieldStep = 0;
      cluster.storage.setPolicy({
        seed,
        ambiguousDatasetWriteRate: 0.35,
        enforceDynamoDbLimit: true,
        beforeDatasetWriteIf: async () => {
          if ((++yieldStep) % 2 === 0) await Promise.resolve();
        },
      });

      const instances = [api1, api2, api3] as const;
      const totalOps = 18;
      const { heard: since } = await recordAsked(api1.storage, cluster.repo, 'prod', 'counter', [], false);

      // Six writers, each a page that numbers its own Saves, one of each to a wave
      const submitWithRetry = async (opId: number): Promise<void> => {
        const n = BigInt(Math.floor(opId / 6)) + 1n;
        const from = { page: `page-${opId % 6}`, first: n, last: n, since, mayBeCut: false };
        for (let attempt = 0; attempt < 12; attempt++) {
          const inst = instances[(opId + attempt) % instances.length]!;
          try {
            const outcome = await recordMutate(
              inst.storage,
              inst.runner,
              cluster.repo,
              'prod',
              'counter',
              'add',
              [encodeInt(1n)],
              { actor: `user:${opId}`, from },
            );
            assert.equal(outcome.kind, 'committed', `op ${opId} failed`);
            return;
          } catch (err) {
            if (err instanceof AmbiguousWriteError) continue;
            throw err;
          }
        }
        assert.fail(`op ${opId} exhausted retries after repeated ambiguous writes`);
      };

      // Run in concurrent waves interleaved with SimulatedClock-driven retention-window GC!
      for (let wave = 0; wave < totalOps; wave += 6) {
        await Promise.all([
          ...Array.from({ length: 6 }, (_, i) => submitWithRetry(wave + i)),
          // Concurrent retention-window GC runs RIGHT ALONGSIDE active mutations!
          cluster.runGc({ retention: { windowMs: 60_000 } }),
        ]);
        cluster.clock.advance(65_000);
        await cluster.runGc({ retention: { windowMs: 60_000 } });
        await assertReferentialIntegrity(cluster.storage, cluster.repo);
      }

      cluster.storage.setPolicy({ seed, ambiguousDatasetWriteRate: 0, enforceDynamoDbLimit: true });
      const finalValue = await workspaceGetDataset(
        cluster.storage,
        cluster.repo,
        'prod',
        [variant('field', 'records'), variant('field', 'counter')],
      );
      assert.ok(intEq(finalValue as bigint, BigInt(totalOps)), `seed ${seed}: expected exact counter=${totalOps}, got ${String(finalValue)}`);
      assert.ok(cluster.storage.metrics.injectedAmbiguousWrites > 0, `seed ${seed}: expected ambiguous writes to trigger`);
      assert.ok(cluster.storage.metrics.maxDynamoDbItemBytes < 400 * 1024);

      const history = await recordHistory(cluster.storage, cluster.repo, 'prod', 'counter');
      assert.equal(history.length, totalOps + 1, `seed ${seed}: expected genesis + ${totalOps} distinct commits (zero double-applies)`);

      // Verify zero sibling instances falsely marked live executions as interrupted (owner_gone)!
      const execIdentities = await cluster.rawStorage.refs.executionList(cluster.repo);
      for (const { taskHash, inputsHash: inHash } of execIdentities) {
        const attempts = await cluster.rawStorage.refs.executionListAttempts(cluster.repo, taskHash, inHash);
        for (const { executionId, status } of attempts) {
          assert.notEqual(status?.type, 'interrupted', `spurious owner_gone interrupted execution ${executionId}`);
        }
      }
      await assertReferentialIntegrity(cluster.storage, cluster.repo);
    }
  });

  it('Step Functions Amnesia Mode: real locks, BEAST2 state round-trip, crash recovery, waiting task non-livelock, mid-run edits, and clock-driven retention GC', async () => {
    for (const seed of [777, 888]) {
      const cluster = new SimulatedCluster({ seed });
      await cluster.init();

      const x = e3.input('x', IntegerType, variant('value', 10n));
      const unassigned = e3.input('unassigned', IntegerType);
      const taskB = e3.task('b', [x], East.function([IntegerType], IntegerType, (_$, v) => v.multiply(2n)), { runner: { runtime: 'east-node', platforms: [] } });
      const taskC = e3.task('c', [x], East.function([IntegerType], IntegerType, (_$, v) => v.add(5n)), { runner: { runtime: 'east-node', platforms: [] } });
      const taskD = e3.task('d', [taskB.output, taskC.output], East.function([IntegerType, IntegerType], IntegerType, (_$, bVal, cVal) => bVal.add(cVal)), { runner: { runtime: 'east-node', platforms: [] } });
      // Task W waits on an unassigned input — verifies stepYield is NOT called unconditionally (zero waiting livelock!)
      const taskW = e3.task('w', [unassigned], East.function([IntegerType], IntegerType, (_$, v) => v.add(1n)), { runner: { runtime: 'east-node', platforms: [] } });
      const pkg = e3.package(`diamond_sfn_${seed}`, '1.0.0', taskD, taskW);
      await deployPkg(cluster, 'main', pkg);

      // Enable ambiguous state writes + transient state reads to verify stateless SFN step retries!
      cluster.storage.setPolicy({
        seed,
        ambiguousStateWriteRate: 0.2,
        enforceDynamoDbLimit: true,
      });

      let injectedEdit = false;
      let checkedHeldGcBusy = false;
      let ranMidRetentionGc = false;
      const seenStepIndices: number[] = [];

      const res = await cluster.runStepFunctionDataflow({
        workspace: 'main',
        simulateCrashAtStep: 1,
        betweenSteps: async (stepIndex) => {
          seenStepIndices.push(stepIndex);
          if (!injectedEdit && stepIndex === 2) {
            injectedEdit = true;
            await workspaceSetDataset(
              cluster.rawStorage,
              cluster.repo,
              'main',
              [variant('field', 'inputs'), variant('field', 'x')],
              25n,
              IntegerType,
            );
          }
          if (!checkedHeldGcBusy && stepIndex === 3) {
            checkedHeldGcBusy = true;
            // Stop-the-world held GC MUST be refused because SFN run holds real `main#dataflow` lock!
            await assert.rejects(
              cluster.runGc(),
              (err: unknown) => err instanceof RepositoryBusyError,
            );
          }
          if (!ranMidRetentionGc && stepIndex === 4) {
            ranMidRetentionGc = true;
            // Concurrent retention-window GC runs cleanly beside the locked dataflow!
            await cluster.runGc({ retention: { windowMs: 30_000 } });
            cluster.clock.advance(35_000);
            await cluster.runGc({ retention: { windowMs: 30_000 } });
          }
        },
      });

      // Verify monotonic unique step indices (no duplicate invocations)
      for (let i = 1; i < seenStepIndices.length; i++) {
        assert.equal(seenStepIndices[i], seenStepIndices[i - 1]! + 1);
      }
      assert.equal(injectedEdit, true);
      assert.equal(checkedHeldGcBusy, true);
      assert.equal(ranMidRetentionGc, true);
      assert.equal(res.finalized.success, true);
      assert.equal(res.finalized.waiting, 1, 'task w should remain cleanly waiting without livelock');
      assert.ok(res.maxSfnStateBytes > 0 && res.maxSfnStateBytes < 256 * 1024);

      // Final outputs MUST reflect the post-edit input x = 25: b=50, c=30, d=80
      const outB = await workspaceGetDataset(cluster.rawStorage, cluster.repo, 'main', taskB.output.path);
      const outC = await workspaceGetDataset(cluster.rawStorage, cluster.repo, 'main', taskC.output.path);
      const outD = await workspaceGetDataset(cluster.rawStorage, cluster.repo, 'main', taskD.output.path);
      assert.ok(intEq(outB as bigint, 50n), `expected b=50, got ${String(outB)}`);
      assert.ok(intEq(outC as bigint, 30n), `expected c=30, got ${String(outC)}`);
      assert.ok(intEq(outD as bigint, 80n), `expected d=80, got ${String(outD)}`);

      // Verify DataflowRun was persisted
      const runs = await cluster.rawStorage.refs.dataflowRunList(cluster.repo, 'main');
      assert.ok(runs.includes(res.executionId), 'expected persisted DataflowRun for amnesia run');
      await assertReferentialIntegrity(cluster.storage, cluster.repo);
    }
  });

  it('Step Functions Amnesia Mode: continuous edits engage alignBarrier, mid-run retention GC preserves pinned barrier hashes, and wake_changed retries finalize cleanly', async () => {
    const cluster = new SimulatedCluster({ seed: 1234 });
    await cluster.init();

    const x = e3.input('x', IntegerType, variant('value', 1n));
    const taskB = e3.task('b', [x], East.function([IntegerType], IntegerType, (_$, v) => v.multiply(10n)), { runner: { runtime: 'east-node', platforms: [] } });
    const taskC = e3.task('c', [x], East.function([IntegerType], IntegerType, (_$, v) => v.add(3n)), { runner: { runtime: 'east-node', platforms: [] } });
    const taskD = e3.task('d', [taskB.output, taskC.output], East.function([IntegerType, IntegerType], IntegerType, (_$, bVal, cVal) => bVal.add(cVal)), { runner: { runtime: 'east-node', platforms: [] } });
    const pkg = e3.package('barrier_sfn', '1.0.0', taskD);
    await deployPkg(cluster, 'main', pkg);

    let editValue = 2n;
    let gcUnderBarrier = false;
    let injectedWakeRace = false;

    const res = await cluster.runStepFunctionDataflow({
      workspace: 'main',
      betweenSteps: async (stepIndex) => {
        // Edit x repeatedly on early steps so diamond D hits >=2 deferrals and engages alignBarrier!
        if (stepIndex >= 1 && stepIndex <= 6) {
          const nextVal = editValue++;
          await workspaceSetDataset(
            cluster.rawStorage,
            cluster.repo,
            'main',
            [variant('field', 'inputs'), variant('field', 'x')],
            nextVal,
            IntegerType,
          );
        }
        // Check if alignBarrier is active on the stored run state; if so, advance clock
        // past the retention window and run GC to prove gcScanRunStateRoots protects pinned hashes!
        const stored = await cluster.rawStorage.runStates(cluster.repo).readLatest(cluster.repo, 'main');
        if (stored !== null && stored.alignBarrier.size > 0 && !gcUnderBarrier) {
          gcUnderBarrier = true;
          // Mutate x one more time while barrier is active so the pinned hash is no longer the live ref!
          const liveVal = editValue++;
          await workspaceSetDataset(
            cluster.rawStorage,
            cluster.repo,
            'main',
            [variant('field', 'inputs'), variant('field', 'x')],
            liveVal,
            IntegerType,
          );
          cluster.clock.advance(120_000);
          await cluster.runGc({ retention: { windowMs: 30_000 } });
          await assertReferentialIntegrity(cluster.storage, cluster.repo);
        }
      },
      beforeFinalizeUpdate: async () => {
        // Inject one edit + wake right between readWake/finalScan and conditional
        // store.update(candidate, { expectedWake }) to exercise 'wake_changed'!
        if (!injectedWakeRace) {
          injectedWakeRace = true;
          const finalVal = editValue++;
          await workspaceSetDataset(
            cluster.rawStorage,
            cluster.repo,
            'main',
            [variant('field', 'inputs'), variant('field', 'x')],
            finalVal,
            IntegerType,
          );
        }
      },
    });

    assert.equal(res.finalized.success, true);
    assert.ok(res.alignBarrierEngagements >= 1, `expected alignBarrier to engage under repeated diamond edits, got ${res.alignBarrierEngagements}`);
    assert.equal(gcUnderBarrier, true, 'expected mid-run retention GC to execute while alignBarrier held pinned roots');
    assert.ok(res.wakeRetries >= 1, `expected finalize to observe wake_changed at least once, got ${res.wakeRetries}`);

    const finalX = editValue - 1n;
    const outB = await workspaceGetDataset(cluster.rawStorage, cluster.repo, 'main', taskB.output.path);
    const outC = await workspaceGetDataset(cluster.rawStorage, cluster.repo, 'main', taskC.output.path);
    const outD = await workspaceGetDataset(cluster.rawStorage, cluster.repo, 'main', taskD.output.path);
    assert.ok(intEq(outB as bigint, finalX * 10n), `expected b=${finalX * 10n}, got ${String(outB)}`);
    assert.ok(intEq(outC as bigint, finalX + 3n), `expected c=${finalX + 3n}, got ${String(outC)}`);
    assert.ok(intEq(outD as bigint, finalX * 10n + finalX + 3n), `expected d=${finalX * 10n + finalX + 3n}, got ${String(outD)}`);
    await assertReferentialIntegrity(cluster.storage, cluster.repo);
  });

  it('Step Functions Amnesia Mode steps split tasks (e3.forEach) across stateless reloads, plus SimulatedClock lock TTL expiry & runner.kill() takeover', async () => {
    const cluster = new SimulatedCluster({ seed: 909, lockTtlMs: 5_000 });
    await cluster.init();

    // 1. Split task (e3.forEach) driven stage-by-stage & unit-by-unit across stateless reloads
    const items = e3.input('nums', ArrayType(IntegerType), variant('value', [10n, 20n, 30n]));
    const doubled = e3.streamTask(
      'double_each',
      {
        inputs: [e3.forEach(items)],
        output: e3.output.array(IntegerType),
        runner: { runtime: 'east-node', platforms: [] },
      },
      ($, n, emit) => {
        $(emit(n.multiply(2n)));
      },
    );
    const pkg = e3.package('split_sfn_pkg', '1.0.0', doubled);
    await deployPkg(cluster, 'ws', pkg);

    const sfnRes = await cluster.runStepFunctionDataflow({ workspace: 'ws' });
    assert.equal(sfnRes.finalized.success, true);
    assert.ok(sfnRes.splitUnitsExecuted >= 3, `expected >= 3 split units across amnesia steps, got ${sfnRes.splitUnitsExecuted}`);
    const out = await workspaceGetDataset(cluster.rawStorage, cluster.repo, 'ws', doubled.output.path) as bigint[];
    assert.deepEqual(out, [20n, 40n, 60n]);

    // 2. SimulatedClock-driven lock lease TTL expiry
    const h1 = await cluster.storage.locks.acquire(cluster.repo, 'ws', variant('dataflow', null), { mode: 'exclusive' });
    assert.ok(h1 !== null);
    const blocked = await cluster.storage.locks.acquire(cluster.repo, 'ws', variant('dataflow', null), { mode: 'exclusive' });
    assert.equal(blocked, null, 'lock must block before TTL expires');
    cluster.clock.advance(4_999);
    assert.equal(await cluster.storage.locks.acquire(cluster.repo, 'ws', variant('dataflow', null), { mode: 'exclusive' }), null);
    cluster.clock.advance(1);
    const h2 = await cluster.storage.locks.acquire(cluster.repo, 'ws', variant('dataflow', null), { mode: 'exclusive' });
    assert.ok(h2 !== null, 'expired lock must allow takeover at exact TTL boundary');
    // Stale holder h1 releasing MUST NOT release h2's lock!
    await h1.release();
    assert.notEqual(await cluster.storage.locks.getState(cluster.repo, 'ws'), null);
    await h2.release();

    // 3. runner.kill() crash liveness & takeover
    const worker1 = cluster.createInstance();
    const worker2 = cluster.createInstance();
    const fakeTask = '1'.repeat(64);
    const fakeIn = inputsHash([]);
    const fakeExecId = cluster.nextId();
    await cluster.rawStorage.refs.executionOwnerWrite(cluster.repo, fakeTask, fakeIn, fakeExecId, worker1.runner.getOwner());
    const runningProbe = {
      executionId: fakeExecId,
      inputHashes: [],
      startedAt: cluster.clock.date(),
      pid: 0n,
      pidStartTime: 0n,
      bootId: worker1.runner.getOwner().bootId,
      unit: false,
    };
    assert.equal(await worker2.runner.executionAlive(cluster.rawStorage, fakeTask, fakeIn, runningProbe), true);
    worker1.runner.kill();
    assert.equal(await worker2.runner.executionAlive(cluster.rawStorage, fakeTask, fakeIn, runningProbe), false);
    await assertReferentialIntegrity(cluster.storage, cluster.repo);
  });

  it('enforces hard DynamoDB 400 KiB (datasets, calls.end, event segments) and Base64-JSON SFN 256 KiB payload limits (negative controls)', async () => {
    const cluster = new SimulatedCluster({ seed: 42 });
    await cluster.init();
    await workspaceCreate(cluster.storage, cluster.repo, 'ws');

    // 1. Dataset-ref DynamoDB cap (includes DYNAMODB_ITEM_OVERHEAD_BYTES)
    cluster.storage.setPolicy({ seed: 42, enforceDynamoDbLimit: true, dynamoDbLimitBytes: 320 });
    await assert.rejects(
      cluster.storage.datasets.write(
        cluster.repo,
        'ws',
        'inputs/oversized',
        variant('value', {
          hash: 'a'.repeat(64),
          versions: new Map([
            ['.inputs.oversized', 'b'.repeat(64)],
            ['$extra', 'x'.repeat(128)],
          ]),
        }),
      ),
      (err: unknown) => err instanceof CloudPayloadLimitError && err.service === 'dynamodb' && err.limit === 320,
    );

    // 2. FunctionCallStore `calls.end` DynamoDB cap
    cluster.storage.setPolicy({ seed: 42, enforceDynamoDbLimit: true, dynamoDbLimitBytes: 4096 });
    const callId = cluster.nextId();
    const expiry = new Date(cluster.clock.now() + 60_000);
    await cluster.storage.calls.create(cluster.repo, {
      workspace: 'ws',
      functionObject: 'b'.repeat(64),
      runner: variant('east_node', { platforms: [], decode: variant('lazy', null) }),
      verbose: false,
      deadline: expiry,
      cancel: none,
      keep: { succeeded: 60_000n, failed: 60_000n },
      drafted: [],
      call: {
        id: callId,
        function: some('f'),
        caller: some('test'),
        startedAt: cluster.clock.date(),
        endedAt: none,
        state: variant('running', null),
        package: none,
        args: [],
        inputs: [],
        drafts: [],
        draftEnd: none,
        limits: { timeoutMs: 30_000n, maxResultBytes: 1_048_576n, maxLogBytes: 65_536n },
        expiresAt: expiry,
        stdout: '',
        stderr: '',
        stdoutTruncated: false,
        stderrTruncated: false,
      },
    });
    cluster.storage.setPolicy({ seed: 42, enforceDynamoDbLimit: true, dynamoDbLimitBytes: 512 });
    await assert.rejects(
      cluster.storage.calls.end(cluster.repo, 'ws', callId, {
        state: variant('failed', { exitCode: 1n }),
        endedAt: cluster.clock.date(),
        expiresAt: expiry,
        stdout: '',
        stderr: 'e'.repeat(1024),
        stdoutTruncated: false,
        stderrTruncated: false,
        draftEnd: none,
      }),
      (err: unknown) => err instanceof CloudPayloadLimitError && err.service === 'dynamodb' && err.limit === 512,
    );

    // 3. Base64-JSON SFN state ceiling strictly exceeds raw binary size
    assert.ok(sfnEnvelopeBytes(200 * 1024) > 256 * 1024, '200 KiB raw BEAST2 must exceed 256 KiB Base64-JSON SFN cap');
    const sfnCluster = new SimulatedCluster({ seed: 43 });
    await sfnCluster.init();
    const inp = e3.input('v', IntegerType, variant('value', 1n));
    const t = e3.task('inc', [inp], East.function([IntegerType], IntegerType, (_$, v) => v.add(1n)), { runner: { runtime: 'east-node', platforms: [] } });
    await deployPkg(sfnCluster, 'sfn_ws', e3.package('sfn_limit_pkg', '1.0.0', t));

    await assert.rejects(
      sfnCluster.runStepFunctionDataflow({
        workspace: 'sfn_ws',
        enforceSfnLimit: true,
        sfnLimitBytes: 128,
      }),
      (err: unknown) => err instanceof CloudPayloadLimitError && err.service === 'sfn' && err.limit === 128,
    );
  });

  it('InProcessUnitRunner settles execution as error on storage failure (zero zombie running records) and setPolicy reseeds deterministically', async () => {
    const cluster = new SimulatedCluster({ seed: 61 });
    await cluster.init();

    const inp = e3.input('v', IntegerType, variant('value', 5n));
    const t = e3.task('dbl', [inp], East.function([IntegerType], IntegerType, (_$, v) => v.multiply(2n)), { runner: { runtime: 'east-node', platforms: [] } });
    const pkg = e3.package('cleanup_pkg', '1.0.0', t);
    const inst = cluster.createInstance();
    await deployPkg(cluster, 'ws', pkg, inst.runner);

    const { hash: pkgHash } = await workspaceGetPackage(cluster.rawStorage, cluster.repo, 'ws');
    const pkgObj = decodePackageObject(await cluster.rawStorage.objects.read(cluster.repo, pkgHash));
    const taskHash = pkgObj.tasks.get('dbl')!;
    const inpRef = await cluster.rawStorage.datasets.read(cluster.repo, 'ws', 'inputs/v');
    assert.ok(inpRef !== null && inpRef.type === 'value');

    // Inject deterministic objects.write failure right when storeUnitOutput writes the task output!
    cluster.storage.setPolicy({
      seed: 61,
      beforeObjectWrite: () => {
        throw new Error('simulated output write failure');
      },
    });
    const res = await inst.runner.execute(inst.storage, taskHash, [inpRef.value.hash]);
    assert.equal(res.state, 'error');

    // Verify execution record was settled as 'error', NEVER left zombie 'running'!
    const status = await cluster.rawStorage.refs.executionGet(cluster.repo, taskHash, inputsHash([inpRef.value.hash]), res.executionId);
    assert.equal(status?.type, 'error', 'failed storeUnitOutput must settle execution as error, not leave zombie running');

    // Verify setPolicy reseeds fault PRNG deterministically
    cluster.storage.setPolicy({ seed: 1234, transientObjectErrorRate: 0.5 });
    const trace1: boolean[] = [];
    for (let i = 0; i < 20; i++) {
      try {
        await cluster.storage.objects.exists(cluster.repo, taskHash);
        trace1.push(true);
      } catch {
        trace1.push(false);
      }
    }
    cluster.storage.setPolicy({ seed: 1234, transientObjectErrorRate: 0.5 });
    const trace2: boolean[] = [];
    for (let i = 0; i < 20; i++) {
      try {
        await cluster.storage.objects.exists(cluster.repo, taskHash);
        trace2.push(true);
      } catch {
        trace2.push(false);
      }
    }
    assert.deepEqual(trace1, trace2, 'setPolicy(seed) must reproduce identical fault sequence');
  });

  it('assertReferentialIntegrity detects missing node edges (RecordCommit.parent, index def, task object) and ignores active fault injection', async () => {
    const cluster = new SimulatedCluster({ seed: 55 });
    await cluster.init();

    const items = e3.record('items', ItemsType, {
      initial: new Map(),
      indexes: (index) => ({ by_tag: index.on(['tag']) }),
      mutations: (mutation) => ({ patch: mutation.patch() }),
    });
    const dummy = e3.task('t1', [], East.function([], IntegerType, () => East.value(1n, IntegerType)), { runner: { runtime: 'east-node', platforms: [] } });
    const inst = cluster.createInstance();
    await deployPkg(cluster, 'ws', e3.package('ref_check_pkg', '1.0.0', items, dummy), inst.runner);

    const before = new SortedMap<string, ItemRow>(undefined, strCmp);
    const after = new SortedMap<string, ItemRow>([['k1', { count: 1n, tag: 'a' }]], strCmp);
    const res = await recordMutate(
      inst.storage,
      inst.runner,
      cluster.repo,
      'ws',
      'items',
      'patch',
      [encodeItemsPatch(diffItems(before, after))],
      { actor: 'test' },
    );
    assert.equal(res.kind, 'committed');

    // Even with 100% transient object errors active on cluster.storage, assertReferentialIntegrity
    // unwraps cleanly and passes with zero false positives!
    cluster.storage.setPolicy({ seed: 55, transientObjectErrorRate: 1.0 });
    await assertReferentialIntegrity(cluster.storage, cluster.repo);
    cluster.storage.setPolicy({ seed: 55, transientObjectErrorRate: 0 });

    // 1. Delete RecordCommit.parent (a 'node' edge in audit history) -> MUST be caught!
    const headCommit = decodeRecordCommit(await cluster.rawStorage.objects.read(cluster.repo, res.commitHash));
    assert.equal(headCommit.parent.type, 'some');
    const parentHash = headCommit.parent.value;
    const parentBytes = await cluster.rawStorage.objects.read(cluster.repo, parentHash);
    await cluster.rawStorage.repos.gcDeleteObjects(cluster.repo, [parentHash]);
    await assert.rejects(
      assertReferentialIntegrity(cluster.storage, cluster.repo),
      (err: unknown) => err instanceof ReferentialIntegrityError && err.findings.some((f) => f.includes(parentHash)),
    );
    // Restore parent commit
    await cluster.rawStorage.objects.write(cluster.repo, parentBytes);
    await assertReferentialIntegrity(cluster.storage, cluster.repo);

    // 2. Delete RecordState.indexes['by_tag'].index (a 'node' edge!) -> MUST be caught!
    const ref = await cluster.rawStorage.datasets.read(cluster.repo, 'ws', 'records/items');
    assert.ok(ref !== null && ref.type === 'value');
    const recState = await readRecordState(cluster.rawStorage, cluster.repo, ref.value.hash);
    const idxDefHash = recState.indexes.get('by_tag')!.index;
    const idxDefBytes = await cluster.rawStorage.objects.read(cluster.repo, idxDefHash);
    await cluster.rawStorage.repos.gcDeleteObjects(cluster.repo, [idxDefHash]);
    await assert.rejects(
      assertReferentialIntegrity(cluster.storage, cluster.repo),
      (err: unknown) => err instanceof ReferentialIntegrityError && err.findings.some((f) => f.includes(idxDefHash)),
    );
    await cluster.rawStorage.objects.write(cluster.repo, idxDefBytes);
    await assertReferentialIntegrity(cluster.storage, cluster.repo);

    // 3. Delete PackageObject.tasks['t1'] (a 'node' edge!) -> MUST be caught!
    const { hash: pkgHash } = await workspaceGetPackage(cluster.rawStorage, cluster.repo, 'ws');
    const pkgObj = decodePackageObject(await cluster.rawStorage.objects.read(cluster.repo, pkgHash));
    const taskHash = pkgObj.tasks.get('t1')!;
    await cluster.rawStorage.repos.gcDeleteObjects(cluster.repo, [taskHash]);
    await assert.rejects(
      assertReferentialIntegrity(cluster.storage, cluster.repo),
      (err: unknown) => err instanceof ReferentialIntegrityError && err.findings.some((f) => f.includes(taskHash)),
    );
  });

  it('Composite Record Multi-Instance Mode: concurrent idempotent own mutations across 3 instances, ambiguous write retries, untouched external erp/wms invariance, retention GC, compact/reindex, and Tier 3 equivalence verification', async () => {
    const OrderRowType = StructType({
      status: StringType,
      qty: IntegerType,
      start: OptionType(DateTimeType),
      end: OptionType(DateTimeType),
    });
    type OrderRow = ValueTypeOf<typeof OrderRowType>;
    const DAY0 = new Date('2026-06-01T00:00:00.000Z');
    const DAY0_END = new Date('2026-06-01T08:00:00.000Z');
    const DAY1 = new Date('2026-06-02T00:00:00.000Z');
    const DAY1_END = new Date('2026-06-02T06:00:00.000Z');
    const makeOrder = (status: string, qty: bigint, d: 0 | 1): OrderRow => ({
      status,
      qty,
      start: some(d === 0 ? DAY0 : DAY1),
      end: some(d === 0 ? DAY0_END : DAY1_END),
    });

    for (const seed of [404, 505]) {
      const cluster = new SimulatedCluster({ seed });
      await cluster.init();

      const orders = e3.recordComposite('orders', OrderRowType, {
        sources: (source) => ({
          erp: source.load(StringType, OrderRowType, () => {}),
          wms: source.loadDiff(
            StringType,
            OrderRowType,
            East.function([OrderRowType], DictType(StringType, OrderRowType), () => East.value(new Map(), DictType(StringType, OrderRowType))),
          ),
          own: source.mutations(StringType),
        }),
        indexes: (index) => ({
          by_status: index.on(['status']),
          by_totals: index.totals({ on: ['status'], from: 'start', to: 'end', tile: 'day' }),
        }),
        mutations: (mutation) => ({
          patch: mutation.patch(),
        }),
      });
      const KeyType = orders.type.key;
      const TableType = orders.type;
      const keyCmp = compareFor(KeyType);
      const encodePatch = encodeBeast2For(PatchType(TableType));

      const pkg = e3.package(`comp_dst_${seed}`, '1.0.0', orders);
      const api1 = cluster.createInstance();
      const api2 = cluster.createInstance();
      const api3 = cluster.createInstance();
      await deployPkg(cluster, 'prod', pkg, api1.runner);

      // Seed external `erp` and `wms` sources via $restore with spliced primary
      const ref0 = await cluster.rawStorage.datasets.read(cluster.repo, 'prod', 'records/orders');
      assert.ok(ref0 !== null && ref0.type === 'value');
      const state0 = await readRecordState(cluster.rawStorage, cluster.repo, ref0.value.hash);
      assert.equal(state0.kind, 'composite');

      const erpRows = new SortedMap(
        Array.from({ length: 40 }, (_, i) => [variant('erp', `e-${i}`), makeOrder(i % 2 === 0 ? 'open' : 'held', BigInt(i + 1), 0)] as const),
        keyCmp,
      );
      const wmsRows = new SortedMap(
        Array.from({ length: 30 }, (_, i) => [variant('wms', `w-${i}`), makeOrder(i % 3 === 0 ? 'open' : 'ship', BigInt(i + 10), 1)] as const),
        keyCmp,
      );
      const erpSeedHash = await datasetWrite(cluster.rawStorage, cluster.repo, erpRows, TableType);
      const wmsSeedHash = await datasetWrite(cluster.rawStorage, cluster.repo, wmsRows, TableType);
      const seededPrimary = await splicePrimaryManifest(
        cluster.rawStorage,
        cluster.repo,
        new Map([...state0.sources, ['erp', erpSeedHash], ['wms', wmsSeedHash]]),
        toEastTypeValue(TableType),
      );
      const seeded = await recordSystemCommit(cluster.rawStorage, api1.runner, cluster.repo, 'prod', 'orders', {
        name: '$restore',
        target: { state: seededPrimary, applied: [] },
        actor: 'dst:seed',
      });
      assert.equal(seeded.kind, 'committed');
      const seededState = await readRecordState(cluster.rawStorage, cluster.repo, seeded.stateHash);
      assert.equal(seededState.kind, 'composite');

      // Snapshot external source primary & index manifest hashes — MUST NEVER CHANGE across own mutations!
      const erpPrimary0 = seededState.sources.get('erp')!;
      const wmsPrimary0 = seededState.sources.get('wms')!;
      const erpByStatus0 = seededState.indexes.get('by_status')!.sources.get('erp')!;
      const wmsByStatus0 = seededState.indexes.get('by_status')!.sources.get('wms')!;
      const erpTotals0 = seededState.indexes.get('by_totals')!.sources.get('erp')!;
      const wmsTotals0 = seededState.indexes.get('by_totals')!.sources.get('wms')!;

      let yieldStep = 0;
      cluster.storage.setPolicy({
        seed,
        ambiguousDatasetWriteRate: 0.3,
        enforceDynamoDbLimit: true,
        beforeDatasetWriteIf: async () => {
          if ((++yieldStep) % 2 === 0) await Promise.resolve();
        },
      });

      const instances = [api1, api2, api3] as const;
      const totalOps = 12;
      const { heard: since } = await recordAsked(api1.storage, cluster.repo, 'prod', 'orders', [], false);

      const submitOwnInsert = async (opId: number): Promise<void> => {
        const key = variant('own', `o-${opId}`);
        const row = makeOrder(opId % 2 === 0 ? 'open' : 'draft', BigInt(opId + 1), (opId % 2) as 0 | 1);
        const patch = variant('patch', new SortedMap([[key, variant('insert', row)]], keyCmp));
        const patchBytes = encodePatch(patch as never);
        // Four writers, each a page that numbers its own Saves, one of each to a wave
        const n = BigInt(Math.floor(opId / 4)) + 1n;
        const from = { page: `page-${opId % 4}`, first: n, last: n, since, mayBeCut: false };
        for (let attempt = 0; attempt < 15; attempt++) {
          const inst = instances[(opId + attempt) % instances.length]!;
          try {
            const outcome = await recordMutate(
              inst.storage,
              inst.runner,
              cluster.repo,
              'prod',
              'orders',
              'patch',
              [patchBytes],
              { actor: `user:${opId}`, from },
            );
            assert.equal(outcome.kind, 'committed', `op ${opId} failed`);
            return;
          } catch (err) {
            if (err instanceof AmbiguousWriteError) continue;
            throw err;
          }
        }
        assert.fail(`composite op ${opId} exhausted retries after ambiguous writes`);
      };

      for (let wave = 0; wave < totalOps; wave += 4) {
        await Promise.all([
          ...Array.from({ length: 4 }, (_, i) => submitOwnInsert(wave + i)),
          cluster.runGc({ retention: { windowMs: 60_000 } }),
        ]);
        cluster.clock.advance(65_000);
        await cluster.runGc({ retention: { windowMs: 60_000 } });
        await assertReferentialIntegrity(cluster.storage, cluster.repo);
      }

      cluster.storage.setPolicy({ seed, ambiguousDatasetWriteRate: 0, enforceDynamoDbLimit: true });

      // Exercise compact + reindex + GC after concurrent mutation waves
      const preReindexRef = await cluster.rawStorage.datasets.read(cluster.repo, 'prod', 'records/orders');
      assert.ok(preReindexRef !== null && preReindexRef.type === 'value');
      const preReindexState = await readRecordState(cluster.rawStorage, cluster.repo, preReindexRef.value.hash);
      assert.equal(preReindexState.kind, 'composite');

      // External `erp` and `wms` primary + index manifests MUST be byte-for-byte untouched!
      assert.equal(preReindexState.sources.get('erp'), erpPrimary0);
      assert.equal(preReindexState.sources.get('wms'), wmsPrimary0);
      assert.equal(preReindexState.indexes.get('by_status')!.sources.get('erp'), erpByStatus0);
      assert.equal(preReindexState.indexes.get('by_status')!.sources.get('wms'), wmsByStatus0);
      assert.equal(preReindexState.indexes.get('by_totals')!.sources.get('erp'), erpTotals0);
      assert.equal(preReindexState.indexes.get('by_totals')!.sources.get('wms'), wmsTotals0);

      const reindexed = await recordReindex(cluster.storage, api1.runner, cluster.repo, 'prod', 'orders', { actor: 'dst:reindex' });
      assert.equal(reindexed.kind, 'committed');
      const compacted = await recordCompact(cluster.storage, cluster.repo, 'prod', 'orders', { actor: 'dst:compact' });
      assert.equal(compacted.kind, 'committed');

      cluster.clock.advance(65_000);
      await cluster.runGc({ retention: { windowMs: 60_000 } });
      await assertReferentialIntegrity(cluster.storage, cluster.repo);

      // Verify exact combined row count (40 erp + 30 wms + 12 own = 82)
      const finalRows = await workspaceGetDataset(
        cluster.rawStorage,
        cluster.repo,
        'prod',
        [variant('field', 'records'), variant('field', 'orders')],
      ) as SortedMap<unknown, OrderRow>;
      assert.equal(finalRows.size, 40 + 30 + totalOps);

      // Tier 3 streaming equivalence check MUST pass with 0 issues
      const report = await verifyRecord(cluster.rawStorage, cluster.repo, 'prod', 'orders', { tier: 'equivalence' });
      assert.equal(report.ok, true, `verifyRecord failed: ${JSON.stringify(report.issues)}`);
      assert.equal(report.kind, 'composite');
    }
  });

  it('Step Functions Amnesia Mode (PR 4): fed composite record loads + diamond reconcile + concurrent own mutations + mid-run feed edits + retention GC', async () => {
    const OrderRowType = StructType({
      status: StringType,
      amount: IntegerType,
      start: OptionType(DateTimeType),
      end: OptionType(DateTimeType),
    });
    const FeedRowType = StructType({ id: StringType, amount: IntegerType });
    const FeedArrayType = ArrayType(FeedRowType);
    const DAY_0 = new Date('2026-07-01T00:00:00.000Z');
    const DAY_0_END = new Date('2026-07-01T08:00:00.000Z');

    for (const seed of [401, 402]) {
      const cluster = new SimulatedCluster({ seed });
      await cluster.init();

      const erpScale = e3.input('erp_scale', IntegerType, variant('value', 10n));
      const extractErp = e3.task(
        'extract_erp',
        [erpScale],
        East.function([IntegerType], FeedArrayType, (_$, scale) => [
          { id: 'e-1', amount: scale.multiply(2n) },
          { id: 'e-2', amount: scale.multiply(3n) },
        ]),
        { runner: { runtime: 'east-node', platforms: [] } },
      );

      const orders = e3.recordComposite('orders', OrderRowType, {
        sources: (source) => ({
          erp: source.loadDiff(StringType, extractErp, ($, rows, emit) => {
            $.for(rows, ($, row) => {
              $(emit(row.id, { status: 'open', amount: row.amount, start: some(DAY_0), end: some(DAY_0_END) }));
            });
          }, { runner: { runtime: 'east-node', platforms: [] } }),
          own: source.mutations(StringType),
        }),
        initial: {
          own: new Map([['o-0', { status: 'draft', amount: 5n, start: some(DAY_0), end: some(DAY_0_END) }]]),
        },
        indexes: (index) => ({
          by_status: index.on(['status']),
          totals: index.totals({ on: ['status'], from: 'start', to: 'end', tile: 'day' }),
        }),
        mutations: (mutation) => ({
          patch: mutation.patch(),
        }),
      });

      const reconcile = e3.task(
        'reconcile',
        [orders, erpScale],
        East.function([orders.type, IntegerType], IntegerType, ($, rows, scale) => {
          const sum = $.let(0n);
          $.for(rows, ($, row) => { $.assign(sum, sum.add(row.amount)); });
          return sum.add(scale);
        }),
        { runner: { runtime: 'east-node', platforms: [] } },
      );

      const pkg = e3.package(`fed_sfn_${seed}`, '1.0.0', reconcile, orders);
      const api = cluster.createInstance();
      await deployPkg(cluster, 'main', pkg, api.runner);

      const KeyType = orders.type.key;
      const keyCmp = compareFor(KeyType);
      const encodePatch = encodeBeast2For(PatchType(orders.type));

      let injectedEdit = false;
      let injectedOwn = false;
      cluster.storage.setPolicy({
        seed,
        ambiguousStateWriteRate: 0.15,
        enforceDynamoDbLimit: true,
      });

      const runRes = await cluster.runStepFunctionDataflow({
        workspace: 'main',
        maxSteps: 80,
        betweenSteps: async (step) => {
          if (step === 2 && !injectedOwn) {
            injectedOwn = true;
            const patch = variant('patch', new SortedMap([[
              variant('own', 'o-mid'),
              variant('insert', { status: 'open', amount: 7n, start: some(DAY_0), end: some(DAY_0_END) }),
            ]], keyCmp));
            const mut = await recordMutate(
              api.storage,
              api.runner,
              cluster.repo,
              'main',
              'orders',
              'patch',
              [encodePatch(patch as never)],
              { actor: 'dst:own-mid' },
            );
            assert.equal(mut.kind, 'committed');
          }
          if (step === 3 && !injectedEdit) {
            injectedEdit = true;
            await workspaceSetDataset(
              cluster.rawStorage,
              cluster.repo,
              'main',
              [variant('field', 'inputs'), variant('field', 'erp_scale')],
              20n,
              IntegerType,
            );
            await cluster.runGc({ retention: { windowMs: 60_000 } });
          }
        },
      });

      assert.equal(runRes.finalized.success, true, `seed ${seed}: SFN fed-load run failed`);
      assert.ok(runRes.maxSfnStateBytes < 256 * 1024, `SFN state exceeded 256 KiB: ${runRes.maxSfnStateBytes}`);

      // Final erp_scale = 20 -> erp rows = 40 + 60 = 100; own rows = 5 + 7 = 12 -> orders sum = 112; reconcile = 112 + 20 = 132
      const finalReconcile = await workspaceGetDataset(
        cluster.rawStorage,
        cluster.repo,
        'main',
        [variant('field', 'tasks'), variant('field', 'reconcile'), variant('field', 'output')],
      );
      assert.equal(finalReconcile, 132n, `seed ${seed}: expected exact consistent diamond output 132n`);

      cluster.clock.advance(65_000);
      await cluster.runGc({ retention: { windowMs: 60_000 } });
      await assertReferentialIntegrity(cluster.storage, cluster.repo);

      const report = await verifyRecord(cluster.rawStorage, cluster.repo, 'main', 'orders', { tier: 'equivalence' });
      assert.equal(report.ok, true, `seed ${seed}: Tier 3 verifyRecord failed: ${JSON.stringify(report.issues)}`);
    }
  });

  it('Step Functions Amnesia Mode (PR 4): continuous mid-run feed edits engage forward-only alignBarrier and converge with retention GC', async () => {
    const OrderRowType = StructType({ amount: IntegerType });
    const cluster = new SimulatedCluster({ seed: 409 });
    await cluster.init();

    const feed = e3.input('feed', IntegerType, variant('value', 1n));
    const orders = e3.recordComposite('orders_bar', OrderRowType, {
      sources: (source) => ({
        erp: source.loadDiff(StringType, feed, ($, n, emit) => {
          $(emit('k-1', { amount: n.multiply(10n) }));
        }, { runner: { runtime: 'east-node', platforms: [] } }),
        own: source.mutations(StringType),
      }),
      initial: { own: new Map([['o-0', { amount: 1n }]]) },
      mutations: (m) => ({ patch: m.patch() }),
    });
    const reconcile = e3.task(
      'reconcile_bar',
      [orders, feed],
      East.function([orders.type, IntegerType], IntegerType, ($, rows, n) => {
        const sum = $.let(0n);
        $.for(rows, ($, row) => { $.assign(sum, sum.add(row.amount)); });
        return sum.add(n);
      }),
      { runner: { runtime: 'east-node', platforms: [] } },
    );

    const pkg = e3.package('fed_sfn_barrier', '1.0.0', reconcile, orders);
    const api = cluster.createInstance();
    await deployPkg(cluster, 'main', pkg, api.runner);

    // Edit `feed` repeatedly on consecutive steps so alignStalls crosses threshold
    // and engages forward-only alignBarrier across stateless SFN reloads!
    let editVal = 1n;
    const runRes = await cluster.runStepFunctionDataflow({
      workspace: 'main',
      maxSteps: 100,
      betweenSteps: async (step) => {
        if (step >= 2 && step <= 6) {
          editVal += 1n;
          await workspaceSetDataset(
            cluster.rawStorage,
            cluster.repo,
            'main',
            [variant('field', 'inputs'), variant('field', 'feed')],
            editVal,
            IntegerType,
          );
          await cluster.runGc({ retention: { windowMs: 60_000 } });
        }
      },
    });

    assert.equal(runRes.finalized.success, true, 'SFN barrier run must converge cleanly');
    assert.ok(runRes.alignBarrierEngagements >= 1, `expected forward-only alignBarrier to engage at least once, got ${runRes.alignBarrierEngagements}`);
    assert.ok(runRes.maxSfnStateBytes < 256 * 1024);

    // Final feed = 6n -> orders = 60 + 1 = 61 -> reconcile = 61 + 6 = 67
    const out = await workspaceGetDataset(
      cluster.rawStorage,
      cluster.repo,
      'main',
      [variant('field', 'tasks'), variant('field', 'reconcile_bar'), variant('field', 'output')],
    );
    assert.equal(out, editVal * 10n + 1n + editVal);

    cluster.clock.advance(65_000);
    await cluster.runGc({ retention: { windowMs: 60_000 } });
    await assertReferentialIntegrity(cluster.storage, cluster.repo);
    const report = await verifyRecord(cluster.rawStorage, cluster.repo, 'main', 'orders_bar', { tier: 'equivalence' });
    assert.equal(report.ok, true, `Tier 3 verifyRecord failed: ${JSON.stringify(report.issues)}`);
  });
});
