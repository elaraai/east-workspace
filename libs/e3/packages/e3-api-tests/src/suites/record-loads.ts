/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Manual composite-record delivery upload and FIFO load queue API compliance suite.
 *
 * Exercises both local (`e3-api-server`) and browser (`e3-web`) backends through
 * the BEAST2 HTTP wire contract:
 * - `workspaceRecordDescribe` exposing `deliveryType` on external sources
 * - `recordLoadUpload` (scalar + multi-segment collection + dedup + type mismatch + size limit 413)
 * - `workspaceRecordLoad` / `workspaceRecordLoadStart` / `Status` / `Get` / `List` / `Cancel`
 * - Each source's loads in the order they were sent, whatever their ids say, independent sibling sources, and concurrent `own` mutations
 * - Idempotent submit by caller-supplied UUIDv7 `id`
 * - Workspace-scoped manual load logs via `taskLogs(..., '<record>.<source>', ...)`
 * - Concurrent GC safety (`gcScanLoadRoots` + `touchReachable`)
 * - Security hardening: `LoadAccess` RBAC (`readerOpts`), authoritative actor (forged actor ignored),
 *   malformed names/hashes/ids (`invalid_name`), and fed/solution source refusals.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DictType,
  PatchType,
  SortedMap,
  StringType,
  VariantType,
  compareFor,
  decodeBeast2,
  encodeBeast2For,
  encodeBeast2PagedFor,
  none,
  some,
  variant,
  type ValueTypeOf,
} from '@elaraai/east';
import { BEAST2_CONTENT_TYPE, E3_RELEASE, MAX_LOAD_BYTES, TRANSFER_PROTOCOL_VERSION, TransferUploadRequestType } from '@elaraai/e3-types';
import { computeHash } from '@elaraai/e3-core/portable';
import {
  ApiError,
  datasetGet,
  fetchWithAuth,
  packageImport,
  recordLoadUpload,
  recordLoadUploadStream,
  repoGc,
  taskLogs,
  workspaceCreate,
  workspaceDeploy,
  workspaceRecordDescribe,
  workspaceRecordHistory,
  workspaceRecordLoad,
  workspaceRecordLoadCancel,
  workspaceRecordLoadGet,
  workspaceRecordLoadList,
  workspaceRecordLoadStart,
  workspaceRecordLoadStatus,
  workspaceRecordMutate,
} from '@elaraai/e3-api-client';
import type { TestContext } from '../context.js';
import type { TestSetup } from '../setup.js';
import {
  CompositeDeliveryArrayType,
  CompositeMetaDeliveryType,
  CompositeOrderRowType,
  createCompositeLoadPackageZip,
} from '../fixtures.js';

const PKG = 'composite-load-pkg';
const VERSION = '1.0.0';
const WS = 'loads-ws';
const ordersPath = [variant('field', 'records'), variant('field', 'orders')];

const CompositeKeyType = VariantType({
  erp: StringType,
  wms: StringType,
  meta: StringType,
  fail_src: StringType,
  slow_src: StringType,
  fed_src: StringType,
  own: StringType,
});

function uuidv7Like(seq: number): string {
  const hex = seq.toString(16).padStart(12, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8)}-7000-8000-000000000001`;
}

function apiErrorText(err: ApiError): string {
  if (typeof err.details === 'string') return err.details;
  if (err.details !== null && typeof err.details === 'object' && 'message' in err.details) {
    return String((err.details as { message: unknown }).message);
  }
  return err.message;
}

export function recordLoadTests(setup: TestSetup<TestContext>): void {
  const withComposite: TestSetup<TestContext> = async (t) => {
    const ctx = await setup(t);
    const opts = await ctx.opts();
    const zipPath = await createCompositeLoadPackageZip(ctx.tempDir, PKG, VERSION);
    await packageImport(ctx.config.baseUrl, ctx.repoName, readFileSync(zipPath), opts);
    await workspaceCreate(ctx.config.baseUrl, ctx.repoName, WS, opts);
    await workspaceDeploy(ctx.config.baseUrl, ctx.repoName, WS, `${PKG}@${VERSION}`, opts);
    return ctx;
  };

  describe('manual composite record loads', { concurrency: false }, () => {
    it('describes source deliveryTypes, uploads scalar & collection deliveries (with dedup), commits, and short-circuits no-ops', async (t) => {
      const ctx = await withComposite(t);
      const opts = await ctx.opts();

      const sig = await workspaceRecordDescribe(ctx.config.baseUrl, ctx.repoName, WS, 'orders', opts);
      const erpSig = sig.sources.find((s) => s.name === 'erp');
      const ownSig = sig.sources.find((s) => s.name === 'own');
      assert.ok(erpSig !== undefined && erpSig.external && erpSig.deliveryType.type === 'some');
      assert.ok(ownSig !== undefined && !ownSig.external && ownSig.deliveryType.type === 'none');

      // Collection upload + dedup
      const erpBytes = encodeBeast2PagedFor(CompositeDeliveryArrayType)([
        { id: 'e1', qty: 10n, group: 'north' },
        { id: 'e2', qty: 25n, group: 'south' },
      ]);
      const up1 = await recordLoadUpload(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp', erpBytes, opts);
      const up2 = await recordLoadUpload(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp', erpBytes, opts);
      assert.equal(up2.hash, up1.hash, 'second upload dedups to the same manifest hash');

      // Commit manual collection load
      const res1 = await workspaceRecordLoad(
        ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp',
        { deliveryHash: up1.hash, actor: some('forged-client'), force: false, verbose: false },
        opts,
      );
      assert.equal(res1.state.type, 'committed');

      // Identical delivery is a no-op
      const resNoop = await workspaceRecordLoad(
        ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp',
        { deliveryHash: up1.hash, actor: none, force: false, verbose: false },
        opts,
      );
      assert.equal(resNoop.state.type, 'noop');

      // Scalar upload + commit
      const metaBytes = encodeBeast2For(CompositeMetaDeliveryType)({ note: 'north', qty: 7n });
      const upMeta = await recordLoadUpload(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'meta', metaBytes, opts);
      const resMeta = await workspaceRecordLoad(
        ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'meta',
        { deliveryHash: upMeta.hash, actor: none, force: false, verbose: false },
        opts,
      );
      assert.equal(resMeta.state.type, 'committed');

      // Verify state & history (forged actor ignored under auth)
      const { data } = await datasetGet(ctx.config.baseUrl, ctx.repoName, WS, ordersPath, opts);
      const rows = decodeBeast2(data as Uint8Array).value as Map<{ type: string; value: string }, { qty: bigint; group: string }>;
      const entries = new Map([...rows.entries()].map(([k, v]) => [`${k.type}:${k.value}`, v]));
      assert.equal(entries.get('erp:e1')?.qty, 10n);
      assert.equal(entries.get('erp:e2')?.qty, 25n);
      assert.equal(entries.get('meta:meta')?.qty, 7n);
      assert.equal(entries.get('own:init-1')?.qty, 1n);

      const { commits } = await workspaceRecordHistory(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 10, opts);
      const erpCommit = commits.find((c) => c.mutation === '$load:erp');
      assert.ok(erpCommit !== undefined);
      assert.ok(erpCommit.actor.startsWith('auth:'), `expected authoritative auth: actor, got ${erpCommit.actor}`);
      assert.notEqual(erpCommit.actor, 'forged-client');
    });

    it('runs a source\'s loads in the order they were sent, whatever their ids say, runs sibling sources and own mutations concurrently, and deduplicates submit by id', async (t) => {
      const ctx = await withComposite(t);
      const opts = await ctx.opts();

      const u1 = await recordLoadUpload(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp',
        encodeBeast2PagedFor(CompositeDeliveryArrayType)([{ id: 'k', qty: 1n, group: 'g' }]), opts);
      const u2 = await recordLoadUpload(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp',
        encodeBeast2PagedFor(CompositeDeliveryArrayType)([{ id: 'k', qty: 2n, group: 'g' }]), opts);
      const u3 = await recordLoadUpload(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp',
        encodeBeast2PagedFor(CompositeDeliveryArrayType)([{ id: 'k', qty: 3n, group: 'g' }]), opts);
      const uWms = await recordLoadUpload(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'wms',
        encodeBeast2PagedFor(CompositeDeliveryArrayType)([{ id: 'w1', qty: 50n, group: 'g' }]), opts);

      // Each load's id is older than the one before it: a caller's clock made
      // them, and says nothing of when each was sent
      const now = Date.now();
      const id1 = uuidv7Like(now + 3);
      const id2 = uuidv7Like(now + 2);
      const id3 = uuidv7Like(now + 1);

      // Enqueue 3 sequential loads for `erp` back-to-back without waiting, plus sibling `wms` & concurrent `own` mutation.
      const s1 = await workspaceRecordLoadStart(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp',
        { deliveryHash: u1.hash, actor: none, force: false, verbose: false }, opts, { waitMs: 0, id: id1 });
      // Idempotent duplicate submit returns the exact same job!
      const s1Dup = await workspaceRecordLoadStart(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp',
        { deliveryHash: u1.hash, actor: none, force: false, verbose: false }, opts, { waitMs: 0, id: id1 });
      assert.equal(s1Dup.id, s1.id);

      // Reusing same id with a different deliveryHash is refused with a descriptive error.
      await assert.rejects(
        workspaceRecordLoadStart(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp',
          { deliveryHash: u2.hash, actor: none, force: false, verbose: false }, opts, { waitMs: 0, id: id1 }),
        (err: unknown) => err instanceof ApiError && err.code === 'record_load_id_used' && /different/i.test(apiErrorText(err)),
      );

      const s2 = await workspaceRecordLoadStart(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp',
        { deliveryHash: u2.hash, actor: none, force: false, verbose: false }, opts, { waitMs: 0, id: id2 });
      const s3 = await workspaceRecordLoadStart(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp',
        { deliveryHash: u3.hash, actor: none, force: false, verbose: false }, opts, { waitMs: 0, id: id3 });

      // Run sibling `wms` load & `own` patch concurrently while `erp` queue drains.
      const wmsPromise = workspaceRecordLoad(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'wms',
        { deliveryHash: uWms.hash, actor: none, force: false, verbose: false }, opts);
      const OrderDictPatchType = PatchType(DictType(CompositeKeyType, CompositeOrderRowType));
      const patchBytes = encodeBeast2For(OrderDictPatchType)(variant('patch', new SortedMap([
        [variant('own', 'own-concurrent'), variant('insert', { qty: 77n, group: 'g', start: none, end: none })],
      ], compareFor(CompositeKeyType))));
      const mutPromise = workspaceRecordMutate(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'patch',
        { args: [patchBytes], actor: none, limits: none }, opts);

      const waitDone = async (id: string) => {
        let cur = await workspaceRecordLoadStatus(ctx.config.baseUrl, ctx.repoName, WS, 'orders', id, opts, { waitMs: 10_000 });
        while (cur.state.type === 'queued' || cur.state.type === 'running') {
          cur = await workspaceRecordLoadStatus(ctx.config.baseUrl, ctx.repoName, WS, 'orders', id, opts, { waitMs: 10_000 });
        }
        return cur;
      };

      const [r1, r2, r3, rWms, rMut] = await Promise.all([waitDone(s1.id), waitDone(s2.id), waitDone(s3.id), wmsPromise, mutPromise]);
      assert.equal(r1.state.type, 'committed');
      assert.equal(r2.state.type, 'committed');
      assert.equal(r3.state.type, 'committed');
      assert.equal(rWms.state.type, 'committed');
      assert.equal(rMut.outcome.type, 'committed');

      // Final `erp:k` MUST equal 3 (strict FIFO order), `wms:w1` = 50, `own:own-concurrent` = 77!
      const { data } = await datasetGet(ctx.config.baseUrl, ctx.repoName, WS, ordersPath, opts);
      const rows = decodeBeast2(data as Uint8Array).value as Map<ValueTypeOf<typeof CompositeKeyType>, { qty: bigint; group: string }>;
      const entries = new Map([...rows.entries()].map(([k, v]) => [`${k.type}:${k.value}`, v]));
      assert.equal(entries.get('erp:k')?.qty, 3n, 'FIFO queue ended at last delivery (qty=3)');
      assert.equal(entries.get('wms:w1')?.qty, 50n, 'sibling source load preserved');
      assert.equal(entries.get('own:own-concurrent')?.qty, 77n, 'concurrent own mutation preserved');

      // List pagination & filters
      const page1 = await workspaceRecordLoadList(ctx.config.baseUrl, ctx.repoName, WS, 'orders', opts, { source: 'erp', limit: 2 });
      assert.equal(page1.loads.length, 2);
      assert.equal(page1.next.type, 'some');
      const page2 = await workspaceRecordLoadList(ctx.config.baseUrl, ctx.repoName, WS, 'orders', opts, {
        source: 'erp', limit: 2, before: page1.next.type === 'some' ? page1.next.value : undefined,
      });
      assert.equal(page2.loads.length, 1);
      assert.deepEqual([...page1.loads, ...page2.loads].map((l) => l.id), [s3.id, s2.id, s1.id], 'the last sent is listed first');
      await assert.rejects(
        workspaceRecordLoadList(ctx.config.baseUrl, ctx.repoName, WS, 'orders', opts, { before: s3.id }),
        (err: unknown) => err instanceof ApiError && err.code === 'bad_request',
        'a page goes on from the next of the one before, and no load\'s id',
      );

      const fetched = await workspaceRecordLoadGet(ctx.config.baseUrl, ctx.repoName, WS, 'orders', s3.id, opts);
      assert.equal(fetched.id, s3.id);
      assert.equal(fetched.state.type, 'committed');
    });

    it('serves failed manual load logs via /dataflow/logs/<record>.<source> and preserves deliveries across GC', async (t) => {
      const ctx = await withComposite(t);
      const opts = await ctx.opts();

      // Upload a delivery that triggers `$.error('simulated load transform failure')`
      const badBytes = encodeBeast2PagedFor(CompositeDeliveryArrayType)([{ id: 'bad', qty: -5n, group: 'x' }]);
      const upBad = await recordLoadUpload(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'fail_src', badBytes, opts);

      const failed = await workspaceRecordLoad(
        ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'fail_src',
        { deliveryHash: upBad.hash, actor: none, force: false, verbose: false },
        opts,
      );
      assert.equal(failed.state.type, 'failed');
      if (failed.state.type === 'failed') {
        assert.match(failed.state.value.stderr, /simulated load transform failure/);
      }

      // Run GC with minAge=0 after loading `upOk` then moving on to `upOther` — `gcScanLoadRoots`
      // MUST retain `upOk`'s delivery object even after the record moved on, so re-submitting
      // `upOk.hash` without re-uploading commits cleanly!
      const okBytes = encodeBeast2PagedFor(CompositeDeliveryArrayType)([{ id: 'gc-pin', qty: 42n, group: 'x' }]);
      const otherBytes = encodeBeast2PagedFor(CompositeDeliveryArrayType)([{ id: 'gc-pin', qty: 99n, group: 'x' }]);
      const upOk = await recordLoadUpload(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp', okBytes, opts);
      const upOther = await recordLoadUpload(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp', otherBytes, opts);
      const pinned = await workspaceRecordLoad(
        ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp',
        { deliveryHash: upOk.hash, actor: none, force: false, verbose: false },
        opts,
      );
      assert.equal(pinned.state.type, 'committed');
      const moved = await workspaceRecordLoad(
        ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp',
        { deliveryHash: upOther.hash, actor: none, force: false, verbose: false },
        opts,
      );
      assert.equal(moved.state.type, 'committed');
      await repoGc(ctx.config.baseUrl, ctx.repoName, { dryRun: false, minAge: some(0n), keepRuns: none, keepDays: none }, opts);
      // Re-submitting the retained `upOk.hash` succeeds and reverts qty back to 42 (object survived GC!).
      const pinnedAgain = await workspaceRecordLoad(
        ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp',
        { deliveryHash: upOk.hash, actor: none, force: false, verbose: false },
        opts,
      );
      assert.equal(pinnedAgain.state.type, 'committed');

      // Logs endpoint resolves manual load execution ref via `executionFindCurrent`!
      const logs = await taskLogs(ctx.config.baseUrl, ctx.repoName, WS, 'orders.fail_src', { stream: 'stderr' }, opts);
      assert.match(logs.data, /simulated load transform failure/);

      // Cancel on already terminal load is a clean idempotent no-op
      const lateCancel = await workspaceRecordLoadCancel(ctx.config.baseUrl, ctx.repoName, WS, 'orders', failed.id, opts);
      assert.equal(lateCancel.state.type, 'failed');
    });

    it('enforces LoadAccess RBAC, rejects oversized 413, type mismatch, malformed ids, and fed/solution sources', async (t) => {
      const ctx = await withComposite(t);
      const opts = await ctx.opts();
      const reader = await ctx.readerOpts();

      const validBytes = encodeBeast2PagedFor(CompositeDeliveryArrayType)([{ id: 'r1', qty: 1n, group: 'g' }]);
      const up = await recordLoadUpload(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp', validBytes, opts);
      const load = await workspaceRecordLoad(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp',
        { deliveryHash: up.hash, actor: none, force: false, verbose: false }, opts);

      // Whether a reader may write loads is the server's to say (matching
      // function-drafts.ts): standalone e3-api-server denies upload/submit/cancel
      // while allowing list/get, whereas hosts whose reader is a repository owner
      // allow all of them consistently.
      let readerWrites: boolean;
      try {
        const readerUp = await recordLoadUpload(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp', validBytes, reader);
        assert.equal(readerUp.hash, up.hash);
        readerWrites = true;
      } catch (err) {
        if (!(err instanceof ApiError && err.code === 'permission_denied')) throw err;
        readerWrites = false;
      }
      if (readerWrites) {
        const readerLoad = await workspaceRecordLoad(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp',
          { deliveryHash: up.hash, actor: none, force: false, verbose: false }, reader);
        assert.equal(readerLoad.state.type, 'noop');
        const readerCancel = await workspaceRecordLoadCancel(ctx.config.baseUrl, ctx.repoName, WS, 'orders', readerLoad.id, reader);
        assert.equal(readerCancel.id, readerLoad.id);
        const readerPage = await workspaceRecordLoadList(ctx.config.baseUrl, ctx.repoName, WS, 'orders', reader);
        assert.equal(readerPage.loads.length, 2);
        const readerGet = await workspaceRecordLoadGet(ctx.config.baseUrl, ctx.repoName, WS, 'orders', load.id, reader);
        assert.equal(readerGet.id, load.id);
      } else {
        await assert.rejects(
          workspaceRecordLoadStart(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp',
            { deliveryHash: up.hash, actor: none, force: false, verbose: false }, reader),
          (err: unknown) => err instanceof ApiError && err.code === 'permission_denied',
        );
        await assert.rejects(
          workspaceRecordLoadCancel(ctx.config.baseUrl, ctx.repoName, WS, 'orders', load.id, reader),
          (err: unknown) => err instanceof ApiError && err.code === 'permission_denied',
        );
        const readerPage = await workspaceRecordLoadList(ctx.config.baseUrl, ctx.repoName, WS, 'orders', reader);
        assert.equal(readerPage.loads.length, 1);
        const readerGet = await workspaceRecordLoadGet(ctx.config.baseUrl, ctx.repoName, WS, 'orders', load.id, reader);
        assert.equal(readerGet.id, load.id);
      }

      // Type mismatch upload -> dataset_type_mismatch
      const wrongBytes = encodeBeast2For(StringType)('not-an-array');
      await assert.rejects(
        recordLoadUpload(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp', wrongBytes, opts),
        (err: unknown) => err instanceof ApiError && err.code === 'dataset_type_mismatch',
      );

      // Oversized upload init (> MAX_LOAD_BYTES) -> HTTP 413 payload_too_large
      const protocol = `protocol=${TRANSFER_PROTOCOL_VERSION}&release=${encodeURIComponent(E3_RELEASE)}`;
      const hugeRes = await fetchWithAuth(
        `${ctx.config.baseUrl}/api/repos/${encodeURIComponent(ctx.repoName)}/workspaces/${WS}/records/orders/sources/erp/upload?${protocol}`,
        {
          method: 'POST',
          headers: { 'Content-Type': BEAST2_CONTENT_TYPE, 'Accept': BEAST2_CONTENT_TYPE },
          body: encodeBeast2For(TransferUploadRequestType)({ hash: 'a'.repeat(64), size: MAX_LOAD_BYTES + 1n }),
        },
        opts,
      );
      assert.equal(hugeRes.status, 413);

      // Malformed load id -> invalid_name
      await assert.rejects(
        workspaceRecordLoadGet(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'not-a-uuidv7', opts),
        (err: unknown) => err instanceof ApiError && err.code === 'invalid_name',
      );

      // Fed source and solution source refused with explicit reasons
      await assert.rejects(
        recordLoadUpload(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'fed_src', validBytes, opts),
        (err: unknown) => err instanceof ApiError && err.code === 'record_source_not_loaded' && /fed by the dataflow/i.test(apiErrorText(err)),
      );
      await assert.rejects(
        recordLoadUpload(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'own', validBytes, opts),
        (err: unknown) => err instanceof ApiError && err.code === 'record_source_not_loaded' && /solution mutation source/i.test(apiErrorText(err)),
      );

      // Missing record / missing source / missing valid-UUIDv7 loadId / cross-record loadId isolation
      await assert.rejects(
        workspaceRecordLoadGet(ctx.config.baseUrl, ctx.repoName, WS, 'orders', uuidv7Like(Date.now()), opts),
        (err: unknown) => err instanceof ApiError && err.code === 'execution_not_found',
      );
      await assert.rejects(
        workspaceRecordLoadGet(ctx.config.baseUrl, ctx.repoName, WS, 'other_orders', load.id, opts),
        (err: unknown) => err instanceof ApiError && err.code === 'execution_not_found',
      );
      await assert.rejects(
        workspaceRecordLoadStart(ctx.config.baseUrl, ctx.repoName, WS, 'no_such_record', 'erp',
          { deliveryHash: up.hash, actor: none, force: false, verbose: false }, opts),
        (err: unknown) => err instanceof ApiError && err.code === 'dataset_not_found',
      );
      await assert.rejects(
        workspaceRecordLoadStart(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'no_such_source',
          { deliveryHash: up.hash, actor: none, force: false, verbose: false }, opts),
        (err: unknown) => err instanceof ApiError && err.code === 'record_source_not_found',
      );

      // Malformed source name, malformed delivery hash, missing/wrong-type deliveryHash on submit
      await assert.rejects(
        workspaceRecordLoadStart(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'bad-source',
          { deliveryHash: up.hash, actor: none, force: false, verbose: false }, opts),
        (err: unknown) => err instanceof ApiError && err.code === 'invalid_name',
      );
      await assert.rejects(
        workspaceRecordLoadStart(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp',
          { deliveryHash: 'not-a-hash', actor: none, force: false, verbose: false }, opts),
        (err: unknown) => err instanceof ApiError && err.code === 'invalid_name',
      );
      await assert.rejects(
        workspaceRecordLoadStart(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp',
          { deliveryHash: '0'.repeat(64), actor: none, force: false, verbose: false }, opts),
        (err: unknown) => err instanceof ApiError && err.code === 'object_not_found',
      );
      const metaUp = await recordLoadUpload(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'meta',
        encodeBeast2For(CompositeMetaDeliveryType)({ note: 'wrong', qty: 1n }), opts);
      await assert.rejects(
        workspaceRecordLoadStart(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp',
          { deliveryHash: metaUp.hash, actor: none, force: false, verbose: false }, opts),
        (err: unknown) => err instanceof ApiError && err.code === 'dataset_type_mismatch',
      );

      // A caller whose clock is far off is served as any other: its id is only what its load is asked of by
      const farOff = uuidv7Like(Date.now() - 365 * 24 * 3_600_000);
      const late = await workspaceRecordLoad(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp',
        { deliveryHash: up.hash, actor: none, force: false, verbose: false }, opts, { id: farOff });
      assert.equal(late.id, farOff);
      assert.equal(late.state.type, 'noop');

      // force: true + verbose: true bypasses transform cache while still returning noop on identical data
      const forcedNoop = await workspaceRecordLoad(
        ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp',
        { deliveryHash: up.hash, actor: none, force: true, verbose: true },
        opts,
      );
      assert.equal(forcedNoop.state.type, 'noop');
      if (forcedNoop.state.type === 'noop') {
        assert.equal(forcedNoop.state.value.cached, false, 'force: true must bypass transform cache');
      }

      // Zero-copy upload stream helper works too (dedups via adoption memo on raw bytes hash)
      const streamUp = await recordLoadUploadStream(
        ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'erp',
        { size: validBytes.byteLength, hash: computeHash(validBytes), slice: (s, e) => validBytes.subarray(s, e) },
        opts,
      );
      assert.equal(streamUp.hash, up.hash);
    });

    it('cancels queued and running loads cleanly and cancels on AbortSignal abort during initial start window', async (t) => {
      const ctx = await withComposite(t);
      const opts = await ctx.opts();

      const slowBytes = encodeBeast2PagedFor(CompositeDeliveryArrayType)([
        { id: 'slow-1', qty: 15_000_000n, group: 'slow' },
      ]);
      const fastBytes = encodeBeast2PagedFor(CompositeDeliveryArrayType)([
        { id: 'fast-1', qty: 1n, group: 'fast' },
      ]);
      const upSlow = await recordLoadUpload(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'slow_src', slowBytes, opts);
      const upFast = await recordLoadUpload(ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'slow_src', fastBytes, opts);

      // 1. Start slow j1 and queue j2 behind it; cancel queued j2 immediately, then cancel running j1.
      const j1 = await workspaceRecordLoadStart(
        ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'slow_src',
        { deliveryHash: upSlow.hash, actor: none, force: true, verbose: false }, opts, { waitMs: 0 },
      );
      const j2 = await workspaceRecordLoadStart(
        ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'slow_src',
        { deliveryHash: upFast.hash, actor: none, force: true, verbose: false }, opts, { waitMs: 0 },
      );

      const c2 = await workspaceRecordLoadCancel(ctx.config.baseUrl, ctx.repoName, WS, 'orders', j2.id, opts);
      assert.equal(c2.state.type, 'cancelled', `expected queued load j2 cancelled immediately, got ${c2.state.type}`);

      let c1 = await workspaceRecordLoadCancel(ctx.config.baseUrl, ctx.repoName, WS, 'orders', j1.id, opts);
      const deadline = Date.now() + 15_000;
      while ((c1.state.type === 'queued' || c1.state.type === 'running') && Date.now() < deadline) {
        c1 = await workspaceRecordLoadStatus(ctx.config.baseUrl, ctx.repoName, WS, 'orders', j1.id, opts, { waitMs: 2_000 });
      }
      assert.equal(c1.state.type, 'cancelled', `expected running load j1 cancelled, got ${c1.state.type}`);

      // 2. Abort workspaceRecordLoad via AbortSignal during the initial start window ->
      //    rejects promptly AND cancels using the pre-minted UUIDv7 id (even when the
      //    abort fires while the unabortable start POST is still in flight over WAN
      //    or on a loaded CI runner).
      const abortId = uuidv7Like(Date.now() + 10);
      const ac = new AbortController();
      const abortTimer = setTimeout(() => ac.abort(new Error('client-abort-test')), 200);
      try {
        await assert.rejects(
          workspaceRecordLoad(
            ctx.config.baseUrl, ctx.repoName, WS, 'orders', 'slow_src',
            { deliveryHash: upSlow.hash, actor: none, force: true, verbose: false },
            { ...opts, signal: ac.signal },
            { id: abortId, pollWaitMs: 10_000 },
          ),
        );
      } finally {
        clearTimeout(abortTimer);
      }

      // If the abort raced ahead of the unabortable start POST creating the job,
      // tolerate transient `execution_not_found` until it lands and settles cancelled.
      const abortDeadline = Date.now() + 15_000;
      let afterAbort: Awaited<ReturnType<typeof workspaceRecordLoadStatus>> | null = null;
      while (Date.now() < abortDeadline) {
        try {
          afterAbort = await workspaceRecordLoadStatus(ctx.config.baseUrl, ctx.repoName, WS, 'orders', abortId, opts, { waitMs: 2_000 });
          if (afterAbort.state.type !== 'queued' && afterAbort.state.type !== 'running') break;
        } catch (err) {
          if (err instanceof ApiError && err.code === 'execution_not_found') {
            await new Promise((r) => setTimeout(r, 100));
            continue;
          }
          throw err;
        }
      }
      assert.ok(afterAbort !== null, `expected aborted load ${abortId} to appear and settle cancelled`);
      assert.equal(afterAbort.state.type, 'cancelled', `aborted load should settle cancelled, got ${afterAbort.state.type}`);
    });
  });
}
