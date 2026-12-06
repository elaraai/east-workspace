/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import {
  DictType,
  East,
  IntegerType,
  PatchType,
  SortedMap,
  StringType,
  StructType,
  compareFor,
  diffFor,
  encodeBeast2For,
  equalFor,
  variant,
  type ValueTypeOf,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import {
  AmbiguousWriteError,
  CloudPayloadLimitError,
  ReferentialIntegrityError,
  SimulatedCluster,
  assertReferentialIntegrity,
} from './sim-cluster.js';
import { packageImport } from '../package-files.js';
import { recordHistory, recordMutate } from '../records.js';
import { workspaceCreate } from '../workspaces.js';
import { workspaceDeploy } from '../workspace-files.js';
import { workspaceGetDataset, workspaceSetDataset } from '../trees.js';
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

  it('Multi-Instance API Mode: concurrent mutations with CAS contention, ambiguous-write timeouts, idempotency, and GC sweeps preserve linearizability', async () => {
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
      // and microtask interleaving so all 3 API instances race on CAS.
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

      // Each logical client submits one keyed +1 mutation; on AmbiguousWriteError it retries
      // with the SAME idempotencyKey against a DIFFERENT API instance (just like behind an ALB).
      const submitWithRetry = async (opId: number): Promise<void> => {
        const idempotencyKey = `op-${seed}-${opId}`;
        for (let attempt = 0; attempt < 10; attempt++) {
          const inst = instances[(opId + attempt) % instances.length]!;
          try {
            const outcome = await recordMutate(
              cluster.storage,
              inst.runner,
              cluster.repo,
              'prod',
              'counter',
              'add',
              [encodeInt(1n)],
              { actor: `user:${opId}`, idempotencyKey },
            );
            assert.equal(outcome.kind, 'committed', `op ${opId} failed: ${JSON.stringify(outcome)}`);
            return;
          } catch (err) {
            if (err instanceof AmbiguousWriteError) continue;
            throw err;
          }
        }
        assert.fail(`op ${opId} exhausted retries after repeated ambiguous writes`);
      };

      // Run in concurrent waves interleaved with GC sweeps
      for (let wave = 0; wave < totalOps; wave += 6) {
        await Promise.all(Array.from({ length: 6 }, (_, i) => submitWithRetry(wave + i)));
        // Disable ambiguous write during GC sweep check and run GC
        cluster.storage.setPolicy({ seed: seed + wave + 1, ambiguousDatasetWriteRate: 0, enforceDynamoDbLimit: true });
        await cluster.runGc();
        await assertReferentialIntegrity(cluster.storage, cluster.repo);
        cluster.storage.setPolicy({
          seed: seed + wave + 17,
          ambiguousDatasetWriteRate: 0.35,
          enforceDynamoDbLimit: true,
          beforeDatasetWriteIf: async () => {
            if ((++yieldStep) % 2 === 0) await Promise.resolve();
          },
        });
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
      await assertReferentialIntegrity(cluster.storage, cluster.repo);
    }
  });

  it('Step Functions Amnesia Mode: diamond reactive dataflow reloads fresh state between every step, survives mid-run user edits and GC, and stays under 256 KiB', async () => {
    for (const seed of [777, 888]) {
      const cluster = new SimulatedCluster({ seed });
      await cluster.init();

      const x = e3.input('x', IntegerType, variant('value', 10n));
      const taskB = e3.task('b', [x], East.function([IntegerType], IntegerType, (_$, v) => v.multiply(2n)), { runner: { runtime: 'east-node', platforms: [] } });
      const taskC = e3.task('c', [x], East.function([IntegerType], IntegerType, (_$, v) => v.add(5n)), { runner: { runtime: 'east-node', platforms: [] } });
      const taskD = e3.task('d', [taskB.output, taskC.output], East.function([IntegerType, IntegerType], IntegerType, (_$, bVal, cVal) => bVal.add(cVal)), { runner: { runtime: 'east-node', platforms: [] } });
      const pkg = e3.package(`diamond_sfn_${seed}`, '1.0.0', taskD);
      await deployPkg(cluster, 'main', pkg);

      // Inject a mid-run user edit to input `.inputs.x` (10 -> 25) AND a GC sweep
      // right between stateless Step Functions transitions!
      let injectedEdit = false;
      let ranMidGc = false;
      const res = await cluster.runStepFunctionDataflow({
        workspace: 'main',
        betweenSteps: async (stepIndex) => {
          if (!injectedEdit && stepIndex === 2) {
            injectedEdit = true;
            await workspaceSetDataset(
              cluster.storage,
              cluster.repo,
              'main',
              [variant('field', 'inputs'), variant('field', 'x')],
              25n,
              IntegerType,
            );
          }
          if (!ranMidGc && stepIndex === 4) {
            ranMidGc = true;
            await cluster.runGc();
          }
        },
      });

      assert.equal(injectedEdit, true);
      assert.equal(ranMidGc, true);
      assert.equal(res.finalized.success, true);
      assert.ok(res.stepsExecuted >= 4);
      assert.ok(res.maxSfnStateBytes > 0 && res.maxSfnStateBytes < 256 * 1024);

      // Final outputs MUST reflect the post-edit input x = 25:
      // b = 25 * 2 = 50, c = 25 + 5 = 30, d = 50 + 30 = 80
      const outB = await workspaceGetDataset(cluster.storage, cluster.repo, 'main', taskB.output.path);
      const outC = await workspaceGetDataset(cluster.storage, cluster.repo, 'main', taskC.output.path);
      const outD = await workspaceGetDataset(cluster.storage, cluster.repo, 'main', taskD.output.path);
      assert.ok(intEq(outB as bigint, 50n), `expected b=50, got ${String(outB)}`);
      assert.ok(intEq(outC as bigint, 30n), `expected c=30, got ${String(outC)}`);
      assert.ok(intEq(outD as bigint, 80n), `expected d=80, got ${String(outD)}`);
      await assertReferentialIntegrity(cluster.storage, cluster.repo);
    }
  });

  it('enforces hard DynamoDB 400 KiB and Step Functions 256 KiB payload limits (negative controls)', async () => {
    // 1. DynamoDB limit negative control (tighten cap after workspaceCreate to test dataset-ref limit)
    const cluster = new SimulatedCluster({ seed: 42 });
    await cluster.init();
    await workspaceCreate(cluster.storage, cluster.repo, 'ws');
    cluster.storage.setPolicy({ seed: 42, enforceDynamoDbLimit: true, dynamoDbLimitBytes: 64 });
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
      (err: unknown) => err instanceof CloudPayloadLimitError && err.service === 'dynamodb' && err.limit === 64,
    );

    // 2. Step Functions state payload limit negative control
    const sfnCluster = new SimulatedCluster({ seed: 43 });
    await sfnCluster.init();
    const inp = e3.input('v', IntegerType, variant('value', 1n));
    const t = e3.task('inc', [inp], East.function([IntegerType], IntegerType, (_$, v) => v.add(1n)), { runner: { runtime: 'east-node', platforms: [] } });
    await deployPkg(sfnCluster, 'sfn_ws', e3.package('sfn_limit_pkg', '1.0.0', t));

    await assert.rejects(
      sfnCluster.runStepFunctionDataflow({
        workspace: 'sfn_ws',
        enforceSfnLimit: true,
        sfnLimitBytes: 32,
      }),
      (err: unknown) => err instanceof CloudPayloadLimitError && err.service === 'sfn' && err.limit === 32,
    );
  });

  it('assertReferentialIntegrity detects a missing/dangling reachable object (negative control)', async () => {
    const cluster = new SimulatedCluster({ seed: 55 });
    await cluster.init();

    const items = e3.record('items', ItemsType, {
      initial: new Map(),
      indexes: (index) => ({ by_tag: index.on(['tag']) }),
      mutations: (mutation) => ({ patch: mutation.patch() }),
    });
    const inst = cluster.createInstance();
    await deployPkg(cluster, 'ws', e3.package('ref_check_pkg', '1.0.0', items), inst.runner);

    const before = new SortedMap<string, ItemRow>(undefined, strCmp);
    const after = new SortedMap<string, ItemRow>([['k1', { count: 1n, tag: 'a' }]], strCmp);
    const res = await recordMutate(
      cluster.storage,
      inst.runner,
      cluster.repo,
      'ws',
      'items',
      'patch',
      [encodeItemsPatch(diffItems(before, after))],
      { actor: 'test' },
    );
    assert.equal(res.kind, 'committed');
    await assertReferentialIntegrity(cluster.storage, cluster.repo);

    // Corrupt storage by deleting the live state object directly
    const ref = await cluster.storage.datasets.read(cluster.repo, 'ws', 'records/items');
    assert.ok(ref !== null && ref.type === 'value');
    await cluster.storage.repos.gcDeleteObjects(cluster.repo, [ref.value.hash]);

    await assert.rejects(
      assertReferentialIntegrity(cluster.storage, cluster.repo),
      (err: unknown) => err instanceof ReferentialIntegrityError && err.findings.length > 0,
    );
  });
});
