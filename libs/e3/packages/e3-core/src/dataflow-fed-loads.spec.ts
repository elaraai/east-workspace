/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * End-to-end tests for PR 4 (Fed Task-Output Sources in Dataflow):
 * - Fed task-output & fed input sources running through `LocalOrchestrator`
 * - Diamond consistency: 1-hop `reconcile(orders, erp_book)` and 2-hop `join(a(orders), b(erp_book))`
 * - Content-identical no-op feed advance (both same-deliveryHash cache hit without double-applying
 *   `patch`, and distinct-deliveryHash no-op shortcut)
 * - `--filter` closure (`dataflowGetDependencyClosure`) pulling in matching fed loads only
 * - Source isolation when a sibling feed is unassigned (`waiting`)
 * - `$userSet` deploy retention (`keep-edited` same-hash retention, type-change reset,
 *   `workspaceExport` stripping vs `workspaceBundleExport` preserving)
 * - Workspace-scoped load logs (`workspaceFindTask`, `workspaceGetTaskHash`, `executionFindCurrent`,
 *   `executionReadLog`) across completed & failed loads (zero record-ref mutation, zero cross-ws leak)
 * - `restoreCachedOutputs` VV + `$load.<src>.feed` consistency
 * - `workspaceStatus` & `e3-sync` `syncDescribe` with fed loads
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import {
  ArrayType,
  East,
  IntegerType,
  StringType,
  StructType,
  none,
  variant,
  type ValueTypeOf,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import { LocalStorage } from './storage/local/index.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import { LocalOrchestrator as ProcessOrchestrator } from './execution/local-orchestrator.js';
import { LocalOrchestrator } from './dataflow/orchestrator/LocalOrchestrator.js';
import type { ExecutionStateStore } from './dataflow/state-store/interfaces.js';
import { dataflowGetDependencyClosure, dataflowGetGraph, dataflowPredict, restoreCachedOutputs } from './dataflow.js';
import { packageImport } from './package-files.js';
import { workspaceCreate } from './workspaces.js';
import { workspaceDeploy, workspaceExport } from './workspace-files.js';
import { workspaceBundleExport, workspaceBundleImport } from './workspace-bundle.js';
import { workspaceGetDataset, workspaceSetDataset } from './trees.js';
import { executionFindCurrent, executionReadLog, inputsHash } from './executions.js';
import { workspaceFindLoadTask, workspaceFindTask, workspaceGetTaskHash } from './tasks.js';
import { workspaceStatus } from './workspaceStatus.js';
import { syncDescribe } from './sync/describe.js';
import { LOAD_PENDING_SLOT, encodeFeedSlot, loadCommitSlot, loadExecutionSlot, loadFeedSlot, loadSourceSlot } from './record-load-slots.js';
import { recordHistory, recordSystemCommit } from './records.js';
import { verifyRecord } from './record-verify.js';
import { uuidv7 } from './uuid.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo } from './test-helpers.js';

const OrderRow = StructType({
  amount: IntegerType,
  tag: StringType,
});

const FeedItem = StructType({
  id: StringType,
  amount: IntegerType,
  tag: StringType,
});
type FeedItemVal = ValueTypeOf<typeof FeedItem>;

const FeedArray = ArrayType(FeedItem);

describe('fed composite record sources in dataflow', () => {
  let repo: string;
  let tempDir: string;
  let storage: LocalStorage;
  let runner: LocalTaskRunner;
  let stateStore: ExecutionStateStore;
  let orchestrator: LocalOrchestrator;

  before(() => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage(dirname(repo));
    runner = new LocalTaskRunner(repo);
    stateStore = storage.runStates(repo);
    orchestrator = new LocalOrchestrator(stateStore);
  });

  after(() => {
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });

  async function runFlow(ws: string, options?: { filter?: string; force?: boolean | string[] }) {
    const handle = await orchestrator.start(storage, repo, ws, {
      runner,
      ...(options?.filter !== undefined && { filter: options.filter }),
      ...(options?.force !== undefined && { force: options.force }),
    });
    return orchestrator.wait(handle);
  }

  it('runs fed task-output & input sources, enforces 1-hop & 2-hop diamond consistency, --filter closure, and source isolation', async () => {
    const erpBook = e3.input('erp_book', IntegerType, variant('value', 10n));
    const crmBook = e3.input('crm_book', FeedArray); // initially unassigned -> source isolation!

    const extractErp = e3.task(
      'extract_erp',
      [erpBook],
      East.function([IntegerType], FeedArray, (_$, scale) => [
        { id: 'e-1', amount: scale.multiply(2n), tag: 'erp' },
        { id: 'e-2', amount: scale.multiply(3n), tag: 'erp' },
      ]),
    );

    const orders = e3.recordComposite('orders', OrderRow, {
      sources: (source) => ({
        erp: source.loadDiff(StringType, extractErp, ($, rows, emit) => {
          $.for(rows, ($, row) => {
            $(emit(row.id, { amount: row.amount, tag: row.tag }));
          });
        }),
        crm: source.loadDiff(StringType, crmBook, ($, rows, emit) => {
          $.for(rows, ($, row) => {
            $(emit(row.id, { amount: row.amount, tag: row.tag }));
          });
        }),
        own: source.mutations(StringType),
      }),
      initial: {
        own: new Map([['o-1', { amount: 1n, tag: 'own' }]]),
      },
      indexes: (index) => ({
        by_tag: index.on(['tag']),
      }),
      mutations: (m) => ({ patch: m.patch() }),
    });

    // 1-hop diamond: reconcile reads both `orders` AND `erp_book` directly
    const reconcile = e3.task(
      'reconcile',
      [orders, erpBook],
      East.function([orders.type, IntegerType], IntegerType, ($, ord, scale) => {
        const sum = $.let(0n);
        $.for(ord, ($, row) => {
          $.assign(sum, sum.add(row.amount));
        });
        return sum.add(scale);
      }),
    );

    // 2-hop diamond: join(a(orders), b(erp_book))
    const branchA = e3.task(
      'branch_a',
      [orders],
      East.function([orders.type], IntegerType, ($, ord) => {
        const sum = $.let(0n);
        $.for(ord, ($, row) => {
          $.assign(sum, sum.add(row.amount));
        });
        return sum;
      }),
    );
    const branchB = e3.task(
      'branch_b',
      [erpBook],
      East.function([IntegerType], IntegerType, (_$, scale) => scale.multiply(10n)),
    );
    const joinAB = e3.task(
      'join_ab',
      [branchA.output, branchB.output],
      East.function([IntegerType, IntegerType], IntegerType, (_$, a, b) => a.add(b)),
    );

    const pkg = e3.package('fed_diamond', '1.0.0', reconcile, joinAB, orders);
    const zipPath = join(tempDir, 'fed-diamond.zip');
    await e3.export(pkg, zipPath);
    await packageImport(storage, repo, zipPath);
    await workspaceCreate(storage, repo, 'ws-diamond');
    await workspaceDeploy(storage, repo, 'ws-diamond', 'fed_diamond', '1.0.0', { runner });

    // Graph invariants: orders.erp dependsOn extract_erp; NO task depends on orders.erp
    const graph = await dataflowGetGraph(storage, repo, 'ws-diamond');
    const erpLoadNode = graph.tasks.find((t) => t.name === 'orders.erp');
    const crmLoadNode = graph.tasks.find((t) => t.name === 'orders.crm');
    assert.ok(erpLoadNode && erpLoadNode.load.type === 'some');
    assert.deepEqual(erpLoadNode.load.value, { record: 'orders', source: 'erp' });
    assert.deepEqual(erpLoadNode.dependsOn, ['extract_erp']);
    assert.ok(crmLoadNode && crmLoadNode.load.type === 'some');
    assert.deepEqual(crmLoadNode.dependsOn, []);
    for (const t of graph.tasks) {
      assert.ok(!t.dependsOn.includes('orders.erp'), `task '${t.name}' must not hard-depend on load node orders.erp`);
      assert.ok(!t.dependsOn.includes('orders.crm'), `task '${t.name}' must not hard-depend on load node orders.crm`);
    }

    // --filter reconcile closure pulls in orders.erp + extract_erp, NOT unrelated orders.crm!
    const closure = dataflowGetDependencyClosure(graph, 'reconcile');
    assert.ok(closure.has('reconcile'));
    assert.ok(closure.has('orders.erp'));
    assert.ok(closure.has('extract_erp'));
    assert.ok(!closure.has('orders.crm'), 'unrelated sibling load orders.crm must stay out of reconcile filter closure');

    // workspaceStatus before first run: orders.erp waiting on extract_erp (or ready), orders.crm waiting on unset crm_book
    const statusBefore = await workspaceStatus(storage, runner, repo, 'ws-diamond');
    const erpStBefore = statusBefore.tasks.find((t) => t.name === 'orders.erp');
    const crmStBefore = statusBefore.tasks.find((t) => t.name === 'orders.crm');
    assert.ok(erpStBefore && erpStBefore.status.type === 'waiting');
    assert.ok(crmStBefore && crmStBefore.status.type === 'waiting');
    assert.equal(statusBefore.datasets.find((d) => d.path === '.records.orders')?.status.type, 'stale');

    // Run 1 (crm_book unassigned -> orders.crm waits, orders.erp loads, reconcile & join_ab succeed!)
    const res1 = await runFlow('ws-diamond');
    assert.equal(res1.success, true);
    assert.equal(res1.waiting, 1, 'only orders.crm waits on unassigned crm_book');

    // erp_book=10 -> erp rows = 20 + 30 = 50, own = 1 -> orders sum = 51
    // reconcile = 51 + 10 = 61; join_ab = 51 + 100 = 151
    assert.equal(
      await workspaceGetDataset(storage, repo, 'ws-diamond', [variant('field', 'tasks'), variant('field', 'reconcile'), variant('field', 'output')]),
      61n,
    );
    assert.equal(
      await workspaceGetDataset(storage, repo, 'ws-diamond', [variant('field', 'tasks'), variant('field', 'join_ab'), variant('field', 'output')]),
      151n,
    );

    // Tier 3 verifyRecord passes
    const ver1 = await verifyRecord(storage, repo, 'ws-diamond', 'orders', { tier: 'equivalence' });
    assert.equal(ver1.ok, true, `verifyRecord failed: ${JSON.stringify(ver1.issues)}`);

    // workspaceStatus after Run 1: orders.erp is up-to-date!
    const statusAfter1 = await workspaceStatus(storage, runner, repo, 'ws-diamond');
    assert.equal(statusAfter1.tasks.find((t) => t.name === 'orders.erp')?.status.type, 'up-to-date');

    // Run 2 with --filter reconcile after bumping erp_book to 20 -> orders.erp & reconcile advance together!
    await workspaceSetDataset(storage, repo, 'ws-diamond', [variant('field', 'inputs'), variant('field', 'erp_book')], 20n, IntegerType);
    const resFilter = await runFlow('ws-diamond', { filter: 'reconcile' });
    assert.equal(resFilter.success, true);
    // erp_book=20 -> erp rows = 40 + 60 = 100, own = 1 -> orders sum = 101 -> reconcile = 101 + 20 = 121
    assert.equal(
      await workspaceGetDataset(storage, repo, 'ws-diamond', [variant('field', 'tasks'), variant('field', 'reconcile'), variant('field', 'output')]),
      121n,
    );

    // Run 3 full dataflow -> orders.erp hits cache; join_ab catches up to 101 + 200 = 301
    const res3 = await runFlow('ws-diamond');
    assert.equal(res3.success, true);
    assert.equal(
      await workspaceGetDataset(storage, repo, 'ws-diamond', [variant('field', 'tasks'), variant('field', 'join_ab'), variant('field', 'output')]),
      301n,
    );

    // Now set crm_book -> orders.crm loads, preserving own + erp!
    const crmRows: FeedItemVal[] = [{ id: 'c-1', amount: 7n, tag: 'crm' }];
    await workspaceSetDataset(storage, repo, 'ws-diamond', [variant('field', 'inputs'), variant('field', 'crm_book')], crmRows, FeedArray);
    const res4 = await runFlow('ws-diamond');
    assert.equal(res4.success, true);
    assert.equal(res4.waiting, 0);
    // orders sum = 101 + 7 = 108 -> reconcile = 128, join_ab = 308
    assert.equal(
      await workspaceGetDataset(storage, repo, 'ws-diamond', [variant('field', 'tasks'), variant('field', 'reconcile'), variant('field', 'output')]),
      128n,
    );
    assert.equal(
      await workspaceGetDataset(storage, repo, 'ws-diamond', [variant('field', 'tasks'), variant('field', 'join_ab'), variant('field', 'output')]),
      308n,
    );
    const statusAllUp = await workspaceStatus(storage, runner, repo, 'ws-diamond');
    assert.equal(statusAllUp.tasks.find((t) => t.name === 'orders.erp')?.status.type, 'up-to-date');
    assert.equal(statusAllUp.tasks.find((t) => t.name === 'orders.crm')?.status.type, 'up-to-date');
    assert.equal(statusAllUp.datasets.find((d) => d.path === '.records.orders')?.status.type, 'up-to-date');

    // syncDescribe over a selection reading the composite record succeeds and preserves record commit VV
    const desc = await syncDescribe(storage, repo, 'ws-diamond', variant('partial', {
      tasks: ['branch_a'],
      binds: { paths: [], functions: [], records: [], pages: [] },
      records: [],
    }));
    const recEdge = desc.datasets.get('records/orders');
    assert.ok(recEdge?.type === 'value');
    assert.ok(recEdge.value.versions.has('.records.orders'), 'record commit VV preserved on sync edge');
  });

  it('handles both kinds of content-identical no-op feed advances without double-applying patch or deadlocking diamonds', async () => {
    const raw = e3.input('raw', IntegerType, variant('value', 1n));

    // Constant output regardless of `raw` -> same deliveryHash on newer feedVV!
    const constExtract = e3.task(
      'const_extract',
      [raw],
      East.function([IntegerType], FeedArray, () => [{ id: 'p-1', amount: 5n, tag: 'const' }]),
    );
    // Reordered output when `raw` changes -> different deliveryHash, same resulting source primary!
    const reorderExtract = e3.task(
      'reorder_extract',
      [raw],
      East.function([IntegerType], FeedArray, ($, n) => {
        $.if(n.equal(1n), ($) => {
          $.return([
            { id: 'r-1', amount: 10n, tag: 'r' },
            { id: 'r-2', amount: 20n, tag: 'r' },
          ]);
        });
        return [
          { id: 'r-2', amount: 20n, tag: 'r' },
          { id: 'r-1', amount: 10n, tag: 'r' },
        ];
      }),
    );

    const ledger = e3.recordComposite('ledger', OrderRow, {
      sources: (source) => ({
        // Additive patch! If a content-identical deliveryHash were double-applied, amount would become 10 instead of 5!
        patch_src: source.load(StringType, constExtract, ($, rows, current, emit) => {
          $.for(rows, ($, row) => {
            const prev = $.let(0n);
            $.match(current.get(row.id), {
              some: ($, r) => { $.assign(prev, r.amount); },
              none: () => {},
            });
            $(emit.set(row.id, { amount: prev.add(row.amount), tag: row.tag }));
          });
        }),
        replace_src: source.loadDiff(StringType, reorderExtract, ($, rows, emit) => {
          $.for(rows, ($, row) => {
            $(emit(row.id, { amount: row.amount, tag: row.tag }));
          });
        }),
        own: source.mutations(StringType),
      }),
      initial: { own: new Map() },
      mutations: (m) => ({ patch: m.patch() }),
    });

    const reconcile = e3.task(
      'reconcile_noop',
      [ledger, raw],
      East.function([ledger.type, IntegerType], IntegerType, ($, rows, n) => {
        const sum = $.let(0n);
        $.for(rows, ($, row) => {
          $.assign(sum, sum.add(row.amount));
        });
        return sum.add(n);
      }),
    );

    const zipPath = join(tempDir, 'fed-noop.zip');
    await e3.export(e3.package('fed_noop', '1.0.0', reconcile, ledger), zipPath);
    await packageImport(storage, repo, zipPath);
    await workspaceCreate(storage, repo, 'ws-noop');
    await workspaceDeploy(storage, repo, 'ws-noop', 'fed_noop', '1.0.0', { runner });

    // Wave 1 (raw = 1) -> sum = 5 + 10 + 20 = 35 -> reconcile = 36
    assert.equal((await runFlow('ws-noop')).success, true);
    assert.equal(
      await workspaceGetDataset(storage, repo, 'ws-noop', [variant('field', 'tasks'), variant('field', 'reconcile_noop'), variant('field', 'output')]),
      36n,
    );
    const commitsAfter1 = (await recordHistory(storage, repo, 'ws-noop', 'ledger')).length;

    // Wave 2 (raw = 2):
    // - const_extract returns identical deliveryHash -> cache hit + $load.patch_src.feed bump, ZERO double-apply!
    // - reorder_extract returns different deliveryHash with identical primary -> noop slot update, ZERO new commit!
    await workspaceSetDataset(storage, repo, 'ws-noop', [variant('field', 'inputs'), variant('field', 'raw')], 2n, IntegerType);
    const res2 = await runFlow('ws-noop');
    assert.equal(res2.success, true);
    // Must converge cleanly with sum STILL 35 (not 40!) -> reconcile = 35 + 2 = 37
    assert.equal(
      await workspaceGetDataset(storage, repo, 'ws-noop', [variant('field', 'tasks'), variant('field', 'reconcile_noop'), variant('field', 'output')]),
      37n,
    );
    const commitsAfter2 = (await recordHistory(storage, repo, 'ws-noop', 'ledger')).length;
    assert.equal(commitsAfter2, commitsAfter1, 'both content-identical no-op advances must mint zero new commits');

    // Verify both $load.<src>.feed slots advanced to raw=2's hash
    const rawRef = await storage.datasets.read(repo, 'ws-noop', 'inputs/raw');
    const recRef = await storage.datasets.read(repo, 'ws-noop', 'records/ledger');
    assert.ok(rawRef?.type === 'value' && recRef?.type === 'value');
    assert.ok(recRef.value.versions.get(loadFeedSlot('patch_src'))?.includes(rawRef.value.hash));
    assert.ok(recRef.value.versions.get(loadFeedSlot('replace_src'))?.includes(rawRef.value.hash));
  });

  it('retains $userSet inputs across redeploys, resets on type change, strips in workspaceExport and keeps in workspaceBundleExport', async () => {
    // v1: default = 10n
    const inpV1 = e3.input('rate', IntegerType, variant('value', 10n));
    const zipV1 = join(tempDir, 'userset-v1.zip');
    await e3.export(e3.package('userset_pkg', '1.0.0', inpV1), zipV1);
    await packageImport(storage, repo, zipV1);

    // v2: default changes to 20n (same type)
    const inpV2 = e3.input('rate', IntegerType, variant('value', 20n));
    const zipV2 = join(tempDir, 'userset-v2.zip');
    await e3.export(e3.package('userset_pkg', '2.0.0', inpV2), zipV2);
    await packageImport(storage, repo, zipV2);

    // v3: type changes to StringType
    const inpV3 = e3.input('rate', StringType, variant('value', 'fast'));
    const zipV3 = join(tempDir, 'userset-v3.zip');
    await e3.export(e3.package('userset_pkg', '3.0.0', inpV3), zipV3);
    await packageImport(storage, repo, zipV3);

    await workspaceCreate(storage, repo, 'ws-user');
    await workspaceDeploy(storage, repo, 'ws-user', 'userset_pkg', '1.0.0', { runner });

    // User explicitly sets `rate` to 10n (the SAME value as v1's default!) -> stamps $userSet
    await workspaceSetDataset(storage, repo, 'ws-user', [variant('field', 'inputs'), variant('field', 'rate')], 10n, IntegerType);
    const refAfterSet = await storage.datasets.read(repo, 'ws-user', 'inputs/rate');
    assert.ok(refAfterSet?.type === 'value');
    assert.equal(refAfterSet.value.versions.get('$userSet'), '1');

    // Redeploy v2 (keep-edited default policy): user's explicit 10n MUST be retained even though it equalled v1's default!
    await workspaceDeploy(storage, repo, 'ws-user', 'userset_pkg', '2.0.0', { runner });
    assert.equal(
      await workspaceGetDataset(storage, repo, 'ws-user', [variant('field', 'inputs'), variant('field', 'rate')]),
      10n,
    );

    // workspaceBundleExport preserves `$userSet`
    const bundleChunks: Uint8Array[] = [];
    const bundleSink = new WritableStream<Uint8Array>({ write(chunk) { bundleChunks.push(chunk); } });
    await workspaceBundleExport(storage, repo, 'ws-user', bundleSink);
    await workspaceBundleImport(storage, repo, 'ws-bundle-copy', bundleChunks);
    const bundledRef = await storage.datasets.read(repo, 'ws-bundle-copy', 'inputs/rate');
    assert.ok(bundledRef?.type === 'value');
    assert.equal(bundledRef.value.versions.get('$userSet'), '1', 'workspaceBundleExport must keep $userSet');

    // workspaceExport strips `$userSet` — re-importing & deploying the exported
    // snapshot package MUST produce a clean dataset ref without `$userSet`!
    const expZip = join(tempDir, 'ws-user-export.zip');
    await workspaceExport(storage, repo, 'ws-user', expZip);
    const expPkg = await packageImport(storage, repo, expZip);
    await workspaceCreate(storage, repo, 'ws-export-check');
    await workspaceDeploy(storage, repo, 'ws-export-check', expPkg.name, expPkg.version, { runner });
    const exportedRef = await storage.datasets.read(repo, 'ws-export-check', 'inputs/rate');
    assert.ok(exportedRef?.type === 'value');
    assert.equal(exportedRef.value.versions.get('$userSet'), undefined, 'workspaceExport must strip $userSet');

    // Redeploy v3 (type changed Integer -> String): MUST reset to v3 default despite $userSet!
    await workspaceDeploy(storage, repo, 'ws-user', 'userset_pkg', '3.0.0', { runner });
    assert.equal(
      await workspaceGetDataset(storage, repo, 'ws-user', [variant('field', 'inputs'), variant('field', 'rate')]),
      'fast',
    );
  });

  it('serves workspace-scoped load logs on success & failure with zero record-ref mutation and zero cross-workspace leakage', async () => {
    const trigger = e3.input('trigger', IntegerType, variant('value', 0n));
    const items = e3.recordComposite('items', OrderRow, {
      sources: (source) => ({
        erp: source.loadDiff(StringType, trigger, ($, n, emit) => {
          $.if(n.equal(1n), ($) => {
            $(East.error('load boom on trigger=1'));
          }).else(($) => {
            $(emit('ok', { amount: n.add(10n), tag: 'ok' }));
          });
        }),
        own: source.mutations(StringType),
      }),
      initial: { own: new Map([['o-1', { amount: 1n, tag: 'own' }]]) },
      mutations: (m) => ({ patch: m.patch() }),
    });

    const zipPath = join(tempDir, 'load-logs.zip');
    await e3.export(e3.package('load_logs', '1.0.0', items), zipPath);
    await packageImport(storage, repo, zipPath);
    await workspaceCreate(storage, repo, 'ws-log-a');
    await workspaceCreate(storage, repo, 'ws-log-b');
    await workspaceDeploy(storage, repo, 'ws-log-a', 'load_logs', '1.0.0', { runner });
    await workspaceDeploy(storage, repo, 'ws-log-b', 'load_logs', '1.0.0', { runner });

    // workspaceFindTask & workspaceGetTaskHash resolve `<record>.<source>`
    const found = await workspaceFindTask(storage, repo, 'ws-log-a', 'items.erp');
    const hash = await workspaceGetTaskHash(storage, repo, 'ws-log-a', 'items.erp');
    assert.equal(found.hash, hash);

    // Run success in ws-log-a
    assert.equal((await runFlow('ws-log-a')).success, true);
    const curOk = await executionFindCurrent(storage, repo, 'ws-log-a', 'items.erp');
    assert.ok(curOk !== null);
    assert.equal(curOk.status.type, 'success');
    assert.equal(curOk.isCurrent, true);

    // Cross-workspace isolation: ws-log-b NEVER ran -> executionFindCurrent MUST return null!
    const curOtherWs = await executionFindCurrent(storage, repo, 'ws-log-b', 'items.erp');
    assert.equal(curOtherWs, null, 'ws-log-a execution must never leak into ws-log-b');

    // Snapshot ws-log-a's record ref revision & hash before triggering failure
    const beforeFail = await storage.datasets.readVersioned(repo, 'ws-log-a', 'records/items');
    assert.ok(beforeFail && beforeFail.ref.type === 'value');
    const loadedBeforeFail = beforeFail.ref.value.versions.get(loadSourceSlot('erp'));

    // Trigger load failure (trigger = 1n)
    await workspaceSetDataset(storage, repo, 'ws-log-a', [variant('field', 'inputs'), variant('field', 'trigger')], 1n, IntegerType);
    const failRes = await runFlow('ws-log-a');
    assert.equal(failRes.success, false);
    assert.equal(failRes.failed, 1);

    // Zero record-ref mutation on failure!
    const afterFail = await storage.datasets.readVersioned(repo, 'ws-log-a', 'records/items');
    assert.ok(afterFail && afterFail.ref.type === 'value');
    assert.equal(afterFail.revision, beforeFail.revision, 'failed load must NEVER mutate the record DatasetRef');
    assert.equal(afterFail.ref.value.hash, beforeFail.ref.value.hash);
    assert.equal(afterFail.ref.value.versions.get(loadSourceSlot('erp')), loadedBeforeFail);

    // Workspace-scoped failure execution & readable stderr log!
    const curFail = await executionFindCurrent(storage, repo, 'ws-log-a', 'items.erp');
    assert.ok(curFail !== null, 'failed fed load must be discoverable via executionFindCurrent');
    assert.equal(curFail.status.type, 'failed');
    const stderr = await executionReadLog(storage, repo, curFail.taskHash, curFail.inputsHash, curFail.executionId, 'stderr');
    assert.ok(stderr.totalSize > 0, 'failed load stderr log must be readable');
    assert.match(stderr.data, /load boom on trigger=1/);

    // workspaceStatus reports the failed fed load cleanly
    const stFail = await workspaceStatus(storage, runner, repo, 'ws-log-a');
    assert.equal(stFail.tasks.find((t) => t.name === 'items.erp')?.status.type, 'failed');

    // And ws-log-b STILL sees null (zero leakage of failure either!)
    assert.equal(await executionFindCurrent(storage, repo, 'ws-log-b', 'items.erp'), null);

    // Live-running cross-workspace isolation: even when a live `running` execution
    // exists in repo-wide storage for ws-log-a's feed hash, ws-log-b (which is NOT
    // running) MUST NOT see it in `executionFindCurrent` or `workspaceStatus`!
    const loadTask = await workspaceFindLoadTask(storage, repo, 'ws-log-a', 'items.erp');
    assert.ok(loadTask !== null);
    const feedRefB = await storage.datasets.read(repo, 'ws-log-b', 'inputs/trigger');
    assert.ok(feedRefB?.type === 'value');
    const liveId = uuidv7();
    const liveInHash = 'a'.repeat(64);
    await storage.refs.executionWrite(repo, loadTask.stage1.taskHash, liveInHash, liveId, variant('running', {
      executionId: liveId,
      startedAt: new Date(),
      pid: BigInt(process.pid),
      pidStartTime: 0n,
      bootId: 'test-boot',
      inputHashes: [feedRefB.value.hash, '0'.repeat(64)],
      unit: false,
    }));
    assert.equal(await executionFindCurrent(storage, repo, 'ws-log-b', 'items.erp'), null, 'live running execution must not leak into idle sibling workspace');
    const stOther = await workspaceStatus(storage, runner, repo, 'ws-log-b');
    assert.equal(stOther.tasks.find((t) => t.name === 'items.erp')?.status.type, 'ready');
    await storage.refs.executionDelete(repo, loadTask.stage1.taskHash, liveInHash, liveId);

    // Cached re-run records TRUE (taskHash, inputsHash, executionId) in DataflowRun.taskExecutions!
    await workspaceSetDataset(storage, repo, 'ws-log-a', [variant('field', 'inputs'), variant('field', 'trigger')], 0n, IntegerType);
    const cachedRun = await runFlow('ws-log-a');
    assert.equal(cachedRun.success, true);
    const runRec = await storage.refs.dataflowRunGet(repo, 'ws-log-a', cachedRun.runId);
    const loadExecRec = runRec?.taskExecutions.get('items.erp');
    assert.ok(loadExecRec !== undefined, 'cached fed load must be recorded in DataflowRun.taskExecutions');
    const storedStatus = await storage.refs.executionGet(repo, loadExecRec.taskHash, loadExecRec.inputsHash, loadExecRec.executionId);
    assert.ok(storedStatus !== null && storedStatus.type === 'success', 'cached fed load DataflowRun entry must resolve to real stored execution');
  });

  it('keeps $load.<src>* on $rollback, so the delivery stays back, and sets $pending when a loadDiff changes across redeploy', async () => {
    const scale = e3.input('scale', IntegerType, variant('value', 5n));
    const makeRec = (mult: bigint) => e3.recordComposite('orders_evol', OrderRow, {
      sources: (source) => ({
        erp: source.loadDiff(StringType, scale, ($, n, emit) => {
          $(emit('k-1', { amount: n.multiply(mult), tag: 'erp' }));
        }),
        own: source.mutations(StringType),
      }),
      initial: { own: new Map() },
      mutations: (m) => ({ patch: m.patch() }),
    });
    const makeSum = (rec: ReturnType<typeof makeRec>) => e3.task(
      'sum_evol',
      [rec],
      East.function([rec.type], IntegerType, ($, rows) => {
        const sum = $.let(0n);
        $.for(rows, ($, row) => { $.assign(sum, sum.add(row.amount)); });
        return sum;
      }),
    );

    const recV1 = makeRec(2n);
    const zipV1 = join(tempDir, 'evol-v1.zip');
    await e3.export(e3.package('evol_pkg', '1.0.0', makeSum(recV1), recV1), zipV1);
    await packageImport(storage, repo, zipV1);

    const recV2 = makeRec(3n);
    const zipV2 = join(tempDir, 'evol-v2.zip');
    await e3.export(e3.package('evol_pkg', '2.0.0', makeSum(recV2), recV2), zipV2);
    await packageImport(storage, repo, zipV2);

    await workspaceCreate(storage, repo, 'ws-evol');
    await workspaceDeploy(storage, repo, 'ws-evol', 'evol_pkg', '1.0.0', { runner });

    // Capture initial seed commit hash before load
    const hist0 = await recordHistory(storage, repo, 'ws-evol', 'orders_evol');
    const seedCommitHash = hist0[0]!.hash;

    // Run v1 -> 5 * 2 = 10
    assert.equal((await runFlow('ws-evol')).success, true);
    assert.equal(
      await workspaceGetDataset(storage, repo, 'ws-evol', [variant('field', 'tasks'), variant('field', 'sum_evol'), variant('field', 'output')]),
      10n,
    );

    // $rollback back to seedCommitHash keeps what erp was last given
    const loaded = await storage.datasets.read(repo, 'ws-evol', 'records/orders_evol');
    assert.ok(loaded?.type === 'value');
    const rb = await recordSystemCommit(storage, runner, repo, 'ws-evol', 'orders_evol', {
      name: '$rollback',
      target: { commit: seedCommitHash },
      actor: 'test:rollback',
    });
    assert.equal(rb.kind, 'committed');
    const refAfterRb = await storage.datasets.read(repo, 'ws-evol', 'records/orders_evol');
    assert.ok(refAfterRb?.type === 'value');
    for (const slot of [loadSourceSlot('erp'), loadCommitSlot('erp'), loadFeedSlot('erp'), loadExecutionSlot('erp')]) {
      assert.notEqual(loaded.value.versions.get(slot), undefined);
      assert.equal(refAfterRb.value.versions.get(slot), loaded.value.versions.get(slot), slot);
    }

    // The next dataflow leaves erp as the rollback did, and its readers follow
    assert.equal((await runFlow('ws-evol')).success, true);
    assert.equal(
      await workspaceGetDataset(storage, repo, 'ws-evol', [variant('field', 'tasks'), variant('field', 'sum_evol'), variant('field', 'output')]),
      0n,
    );

    // Redeploy v2 (load IR changed: mult 2 -> 3) with SAME feed value (5n):
    // deploy MUST mark `'erp'` in `$pending` so next dataflow re-runs load and produces 15n:
    // code corrected after a rollback is what the delivery is loaded again with.
    await workspaceDeploy(storage, repo, 'ws-evol', 'evol_pkg', '2.0.0', { runner });
    const refAfterV2 = await storage.datasets.read(repo, 'ws-evol', 'records/orders_evol');
    assert.ok(refAfterV2?.type === 'value');
    assert.ok(refAfterV2.value.versions.get(LOAD_PENDING_SLOT)?.split(',').includes('erp'), 'load IR change on redeploy must mark source $pending');

    assert.equal((await runFlow('ws-evol')).success, true);
    assert.equal(
      await workspaceGetDataset(storage, repo, 'ws-evol', [variant('field', 'tasks'), variant('field', 'sum_evol'), variant('field', 'output')]),
      15n,
    );
    const refAfterV2Run = await storage.datasets.read(repo, 'ws-evol', 'records/orders_evol');
    assert.ok(refAfterV2Run?.type === 'value');
    assert.equal(refAfterV2Run.value.versions.get(LOAD_PENDING_SLOT), undefined, '$pending must clear after reload');
  });

  it('tracks Stage 2 index-build failures in executionFindCurrent and workspaceStatus', async () => {
    const feed = e3.input('feed_s2', FeedArray, variant('value', [{ id: 'k-1', amount: 1n, tag: 'ok' }]));
    const rec = e3.recordComposite('rec_s2', OrderRow, {
      sources: (source) => ({
        erp: source.loadDiff(StringType, feed, ($, rows, emit) => {
          $.for(rows, ($, row) => {
            $(emit(row.id, { amount: row.amount, tag: row.tag }));
          });
        }, { partition: { by: [] } }),
        own: source.mutations(StringType),
      }),
      initial: { own: new Map() },
      indexes: (index) => ({
        by_tag: index.on(['tag']),
      }),
      mutations: (m) => ({ patch: m.patch() }),
    });
    const zipPath = join(tempDir, 'stage2-fail.zip');
    await e3.export(e3.package('stage2_fail', '1.0.0', rec), zipPath);
    await packageImport(storage, repo, zipPath);
    await workspaceCreate(storage, repo, 'ws-s2');
    await workspaceDeploy(storage, repo, 'ws-s2', 'stage2_fail', '1.0.0', { runner });

    const loadTask = await workspaceFindLoadTask(storage, repo, 'ws-s2', 'rec_s2.erp');
    assert.ok(loadTask !== null);
    // Stage 2 index task hash is in allTaskHashes (distinct from stage1 & delta)
    const stage2Hashes = new Set(loadTask.allTaskHashes.filter((h) => h !== loadTask.stage1.taskHash && h !== loadTask.delta?.taskHash));
    assert.ok(stage2Hashes.size >= 1, 'allTaskHashes must include deterministic Stage 2 index-build hash');

    // Wrap runner to fail Stage 2 while executing Stage 1 normally
    const stage2FailRunner: typeof runner = Object.create(runner);
    stage2FailRunner.execute = async (s, taskHash, inputHashes, execOpts) => {
      if (stage2Hashes.has(taskHash)) {
        const execId = uuidv7();
        const inHash = inputsHash(inputHashes);
        await s.logs.append(repo, taskHash, inHash, execId, 'stderr', 'stage2 index build boom\n');
        await s.refs.executionWrite(repo, taskHash, inHash, execId, variant('failed', {
          executionId: execId,
          startedAt: new Date(),
          completedAt: new Date(),
          exitCode: 2n,
          inputHashes,
          peakBytes: none,
          unit: false,
        }));
        return { state: 'failed', cached: false, executionId: execId, exitCode: 2, error: 'stage2 index build boom' };
      }
      return runner.execute(s, taskHash, inputHashes, execOpts);
    };

    const handle = await orchestrator.start(storage, repo, 'ws-s2', { runner: stage2FailRunner });
    const res = await orchestrator.wait(handle);
    assert.equal(res.success, false);

    // executionFindCurrent & workspaceStatus must find the Stage 2 failure via allTaskHashes!
    const found = await executionFindCurrent(storage, repo, 'ws-s2', 'rec_s2.erp');
    assert.ok(found !== null, 'Stage 2 failure must be found by executionFindCurrent');
    assert.equal(found.status.type, 'failed');
    assert.ok(stage2Hashes.has(found.taskHash), 'found taskHash must be the Stage 2 index-build hash');
    const st = await workspaceStatus(storage, runner, repo, 'ws-s2');
    assert.equal(st.tasks.find((t) => t.name === 'rec_s2.erp')?.status.type, 'failed');
  });

  it('handles chained composite records (rec1 -> rec2 -> reconcile) in --filter closure and reactive waves', async () => {
    const seed = e3.input('chain_seed', IntegerType, variant('value', 10n));
    const rec1 = e3.recordComposite('chain_rec1', OrderRow, {
      sources: (source) => ({
        s1: source.loadDiff(StringType, seed, ($, n, emit) => {
          $(emit('a', { amount: n, tag: 's1' }));
        }),
        own: source.mutations(StringType),
      }),
      initial: { own: new Map() },
      mutations: (m) => ({ patch: m.patch() }),
    });
    const rec2 = e3.recordComposite('chain_rec2', OrderRow, {
      sources: (source) => ({
        s2: source.loadDiff(StringType, rec1, ($, rows, emit) => {
          const total = $.let(0n);
          $.for(rows, ($, row) => { $.assign(total, total.add(row.amount)); });
          $(emit('b', { amount: total.multiply(2n), tag: 's2' }));
        }),
        own: source.mutations(StringType),
      }),
      initial: { own: new Map() },
      mutations: (m) => ({ patch: m.patch() }),
    });
    const reconcile = e3.task(
      'chain_reconcile',
      [rec2, seed],
      East.function([rec2.type, IntegerType], IntegerType, ($, rows, n) => {
        const sum = $.let(0n);
        $.for(rows, ($, row) => { $.assign(sum, sum.add(row.amount)); });
        return sum.add(n);
      }),
    );

    const zipPath = join(tempDir, 'chain-comp.zip');
    await e3.export(e3.package('chain_comp', '1.0.0', reconcile, rec1, rec2), zipPath);
    await packageImport(storage, repo, zipPath);
    await workspaceCreate(storage, repo, 'ws-chain');
    await workspaceDeploy(storage, repo, 'ws-chain', 'chain_comp', '1.0.0', { runner });

    // --filter chain_reconcile closure MUST pull in BOTH chain_rec2.s2 AND chain_rec1.s1!
    const graph = await dataflowGetGraph(storage, repo, 'ws-chain');
    const closure = dataflowGetDependencyClosure(graph, 'chain_reconcile');
    assert.ok(closure.has('chain_rec1.s1'), 'transitive chained load chain_rec1.s1 must be in filter closure');
    assert.ok(closure.has('chain_rec2.s2'), 'chained load chain_rec2.s2 must be in filter closure');

    // Wave 1 (seed = 10 -> rec1=10 -> rec2=20 -> reconcile=30)
    assert.equal((await runFlow('ws-chain', { filter: 'chain_reconcile' })).success, true);
    assert.equal(
      await workspaceGetDataset(storage, repo, 'ws-chain', [variant('field', 'tasks'), variant('field', 'chain_reconcile'), variant('field', 'output')]),
      30n,
    );

    // Wave 2 (seed = 25 -> rec1=25 -> rec2=50 -> reconcile=75)
    await workspaceSetDataset(storage, repo, 'ws-chain', [variant('field', 'inputs'), variant('field', 'chain_seed')], 25n, IntegerType);
    assert.equal((await runFlow('ws-chain', { filter: 'chain_reconcile' })).success, true);
    assert.equal(
      await workspaceGetDataset(storage, repo, 'ws-chain', [variant('field', 'tasks'), variant('field', 'chain_reconcile'), variant('field', 'output')]),
      75n,
    );
  });

  it('restoreCachedOutputs verifies VV + $load.<src>.feed consistency and skips load nodes on redeploy', async () => {
    const scale = e3.input('scale', IntegerType, variant('value', 5n));
    const orders = e3.recordComposite('orders_rc', OrderRow, {
      sources: (source) => ({
        erp: source.loadDiff(StringType, scale, ($, n, emit) => {
          $(emit('k-1', { amount: n.multiply(2n), tag: 'erp' }));
        }),
        own: source.mutations(StringType),
      }),
      initial: { own: new Map() },
      mutations: (m) => ({ patch: m.patch() }),
    });
    const reconcile = e3.task(
      'reconcile_rc',
      [orders, scale],
      East.function([orders.type, IntegerType], IntegerType, ($, rows, n) => {
        const sum = $.let(0n);
        $.for(rows, ($, row) => { $.assign(sum, sum.add(row.amount)); });
        return sum.add(n);
      }),
    );

    const zip1 = join(tempDir, 'rc-v1.zip');
    await e3.export(e3.package('rc_pkg', '1.0.0', reconcile, orders), zip1);
    await packageImport(storage, repo, zip1);
    await workspaceCreate(storage, repo, 'ws-rc');
    await workspaceDeploy(storage, repo, 'ws-rc', 'rc_pkg', '1.0.0', { runner });

    // Run dataflow -> reconcile_rc = 10 + 5 = 15, orders.erp loaded at scale=5
    assert.equal((await runFlow('ws-rc')).success, true);
    assert.equal(
      await workspaceGetDataset(storage, repo, 'ws-rc', [variant('field', 'tasks'), variant('field', 'reconcile_rc'), variant('field', 'output')]),
      15n,
    );

    // dataflowPredict answers both orders_rc.erp and reconcile_rc when up-to-date
    const predUp = await dataflowPredict(storage, repo, 'ws-rc');
    assert.ok(predUp.answered.has('orders_rc.erp'));
    assert.ok(predUp.answered.has('reconcile_rc'));

    // Change scale to 9 without running dataflow -> orders_rc.erp is unanswered, so reconcile_rc MUST also be unanswered!
    await workspaceSetDataset(storage, repo, 'ws-rc', [variant('field', 'inputs'), variant('field', 'scale')], 9n, IntegerType);
    const predStale = await dataflowPredict(storage, repo, 'ws-rc');
    assert.ok(predStale.unanswered.includes('orders_rc.erp'));
    assert.ok(predStale.unanswered.includes('reconcile_rc'));

    // Redeploy same package while scale=9 and orders_rc is still at scale=5 ->
    // restoreCachedOutputs MUST NOT restore stale reconcile_rc!
    await workspaceDeploy(storage, repo, 'ws-rc', 'rc_pkg', '1.0.0', { runner });
    const refAfterDeploy = await storage.datasets.read(repo, 'ws-rc', 'tasks/reconcile_rc/output');
    assert.ok(refAfterDeploy === null || refAfterDeploy.type === 'unassigned', 'restoreCachedOutputs must refuse restoring reconcile_rc when $load.erp.feed disagrees with scale');

    // Run dataflow -> converges cleanly to 18 + 9 = 27!
    assert.equal((await runFlow('ws-rc')).success, true);
    assert.equal(
      await workspaceGetDataset(storage, repo, 'ws-rc', [variant('field', 'tasks'), variant('field', 'reconcile_rc'), variant('field', 'output')]),
      27n,
    );

    // Now redeploy when everything IS consistent -> reconcile_rc IS restored cleanly from cache!
    await workspaceDeploy(storage, repo, 'ws-rc', 'rc_pkg', '1.0.0', { runner });
    assert.equal(
      await workspaceGetDataset(storage, repo, 'ws-rc', [variant('field', 'tasks'), variant('field', 'reconcile_rc'), variant('field', 'output')]),
      27n,
    );

    // Direct test of `restoreCachedOutputs` `$load.<src>.feed` conflict check:
    // even when `orders_rc.erp` IS answered (`loadedHash === feedHash`), if
    // `$load.erp.feed` names a stale `scale` hash disagreeing with live `scale`,
    // `restoreCachedOutputs` MUST skip restoring `reconcile_rc`!
    const recRefBefore = await storage.datasets.read(repo, 'ws-rc', 'records/orders_rc');
    assert.ok(recRefBefore?.type === 'value');
    const tampered = new Map(recRefBefore.value.versions);
    tampered.set(loadFeedSlot('erp'), encodeFeedSlot(new Map([['.inputs.scale', 'f'.repeat(64)]])));
    await storage.datasets.write(repo, 'ws-rc', 'records/orders_rc', variant('value', { hash: recRefBefore.value.hash, versions: tampered }));
    await storage.datasets.write(repo, 'ws-rc', 'tasks/reconcile_rc/output', variant('unassigned', null));
    const kept = await restoreCachedOutputs(storage, repo, 'ws-rc');
    assert.ok(!kept.tasks.includes('reconcile_rc'), 'restoreCachedOutputs must reject reconcile_rc when $load.erp.feed conflicts with scale');
    assert.ok(kept.left >= 1, 'skipped task must be counted in OutputsKept.left');
  });

  it('yields and resumes a fed load cleanly on runner-initiated round handover (cancelled without run abort)', async () => {
    const feedInput = e3.input('feed_yield', FeedArray, variant('value', [{ id: 'y1', amount: 12n, tag: 'a' }]));
    const items = e3.recordComposite('items_yield', OrderRow, {
      sources: (source) => ({
        erp: source.loadDiff(StringType, feedInput, ($, rows, emit) => {
          $.for(rows, ($, row) => {
            $(emit(row.id, { amount: row.amount, tag: row.tag }));
          });
        }),
        own: source.mutations(StringType),
      }),
      initial: { own: new Map([['o1', { amount: 3n, tag: 'own' }]]) },
      mutations: (m) => ({ patch: m.patch() }),
    });
    const total = e3.task(
      'total_yield',
      [items],
      East.function([items.type], IntegerType, ($, rows) => {
        const sum = $.let(0n);
        $.for(rows, ($, row) => {
          $.assign(sum, sum.add(row.amount));
        });
        return sum;
      }),
    );

    const zipPath = join(tempDir, 'fed-yield.zip');
    await e3.export(e3.package('fed_yield_pkg', '1.0.0', feedInput, items, total), zipPath);
    await packageImport(storage, repo, zipPath);
    await workspaceCreate(storage, repo, 'ws-fed-yield');
    await workspaceDeploy(storage, repo, 'ws-fed-yield', 'fed_yield_pkg', '1.0.0', { runner });

    // Round 1: simulate a cloud round handover where the runner stops waiting
    // and returns `{ state: 'error', cancelled: true }` while the run itself is
    // NOT aborted (`shouldYield()` flips true right before completion).
    let wantYield = false;
    let loadCalls = 0;
    const handoverRunner = Object.assign(Object.create(Object.getPrototypeOf(runner)), runner, {
      execute: async (...args: Parameters<LocalTaskRunner['execute']>) => {
        loadCalls++;
        if (loadCalls === 1) {
          wantYield = true;
          return {
            state: 'error' as const,
            cancelled: true,
            cached: false,
            executionId: uuidv7(),
            duration: 1,
          };
        }
        return runner.execute(...args);
      },
    }) as LocalTaskRunner;

    const handle1 = await orchestrator.start(storage, repo, 'ws-fed-yield', {
      runner: handoverRunner,
      shouldYield: () => wantYield,
    });
    const round1 = await orchestrator.wait(handle1);
    assert.equal(round1.yielded, true, 'fed load runner handover must yield instead of failing the run');
    assert.equal(round1.success, false);
    assert.equal(round1.failed, 0);

    const midState = await stateStore.readLatest(repo, 'ws-fed-yield');
    assert.ok(midState !== null);
    assert.equal(midState.status, 'running');
    assert.equal(midState.failed, 0n);
    assert.equal(midState.tasks.get('items_yield.erp')?.status, 'pending');

    // Round 2: resume with the normal runner -> fed load commits and downstream completes.
    const handle2 = await orchestrator.resume(storage, repo, 'ws-fed-yield', midState.id, { runner });
    const round2 = await orchestrator.wait(handle2);
    assert.equal(round2.yielded, undefined);
    assert.equal(round2.success, true);
    assert.equal(
      await workspaceGetDataset(storage, repo, 'ws-fed-yield', [variant('field', 'tasks'), variant('field', 'total_yield'), variant('field', 'output')]),
      15n,
    );
  });

  it('loads and applies what a delivery changes in a run that names no runner, each launch made by the process running it', async () => {
    const feed = e3.input('feed_host', FeedArray, variant('value', [{ id: 'h1', amount: 4n, tag: 'a' }, { id: 'h2', amount: 6n, tag: 'b' }]));
    const items = e3.recordComposite('items_host', OrderRow, {
      sources: (source) => ({
        erp: source.loadDiff(StringType, feed, ($, rows, emit) => {
          $.for(rows, ($, row) => {
            $(emit(row.id, { amount: row.amount, tag: row.tag }));
          });
        }),
        own: source.mutations(StringType),
      }),
      initial: { own: new Map([['o1', { amount: 3n, tag: 'own' }]]) },
      indexes: (index) => ({ by_tag: index.on(['tag']) }),
      mutations: (m) => ({ patch: m.patch() }),
    });
    const total = e3.task(
      'total_host',
      [items],
      East.function([items.type], IntegerType, ($, rows) => {
        const sum = $.let(0n);
        $.for(rows, ($, row) => {
          $.assign(sum, sum.add(row.amount));
        });
        return sum;
      }),
    );

    const zipPath = join(tempDir, 'fed-host.zip');
    await e3.export(e3.package('fed_host_pkg', '1.0.0', feed, items, total), zipPath);
    await packageImport(storage, repo, zipPath);
    await workspaceCreate(storage, repo, 'ws-fed-host');
    await workspaceDeploy(storage, repo, 'ws-fed-host', 'fed_host_pkg', '1.0.0', { runner });

    const host = new ProcessOrchestrator(stateStore);
    /** Runs the workspace with no runner named, and holds the record to its rebuild. */
    const runs = async (expected: bigint): Promise<void> => {
      const run = await host.wait(await host.start(storage, repo, 'ws-fed-host', {}));
      assert.equal(run.success, true);
      assert.equal(
        await workspaceGetDataset(storage, repo, 'ws-fed-host', [variant('field', 'tasks'), variant('field', 'total_host'), variant('field', 'output')]),
        expected,
      );
      const verified = await verifyRecord(storage, repo, 'ws-fed-host', 'items_host', { tier: 'equivalence' });
      assert.equal(verified.ok, true, JSON.stringify(verified.issues));
    };
    await runs(13n);
    // A row changed and moved in the index, one gone and one new: applied over what the first load left
    const changed: FeedItemVal[] = [{ id: 'h1', amount: 5n, tag: 'c' }, { id: 'h3', amount: 7n, tag: 'b' }];
    await workspaceSetDataset(storage, repo, 'ws-fed-host', [variant('field', 'inputs'), variant('field', 'feed_host')], changed, FeedArray);
    await runs(15n);
  });
});
