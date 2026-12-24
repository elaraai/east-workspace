/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A manual load's contract, from its queue to its record, over any backend:
 *
 * - loads run in the order they were sent, whatever their ids and whatever the
 *   clocks of the callers that named them;
 * - a load ends as the record says it did, wherever the worker that ran it
 *   stopped, stalled or lost an answer: one whose commit landed is never
 *   reported lost, and one reported lost never lands;
 * - a load asked again under the id the record names gives its delivery to
 *   nothing again;
 * - loads an earlier process left go on once a repository is opened again, a
 *   process that stops leaves the rest queued, and one whose queue does not
 *   read says so.
 *
 * The load under test adds each delivery to what its source holds, so one given
 * twice shows.
 */

import { describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DictType, IntegerType, StringType, StructType, diffFor, none, variant, type SortedMap, type ValueTypeOf } from '@elaraai/east';
import e3 from '@elaraai/e3';
import { mutationDeltaType, patchOpsType, type RecordLoadJob } from '@elaraai/e3-types';
import { DatasetRefConflictError, RecordLoadCorruptError } from '../errors.js';
import type { TaskResult } from '../execution/interfaces.js';
import { MockTaskRunner } from '../execution/MockTaskRunner.js';
import { packageImport } from '../package-files.js';
import { recordLoad, recordLoadSubmit } from '../record-load.js';
import { recordHistory } from '../records.js';
import type { DatasetRefStore, StorageBackend } from '../storage/interfaces.js';
import { loadIsTerminal } from '../storage/record-load-transitions.js';
import { storeCollection } from '../store-collection.js';
import { InProcessRecordLoadDispatch } from '../transfer/in-process-loads.js';
import { datasetRead, workspaceGetDataset } from '../trees.js';
import { uuidv7 } from '../uuid.js';
import { workspaceDeploy } from '../workspace-files.js';
import { workspaceCreate } from '../workspaces.js';
import type { BackendSetup } from './setup.js';
import { stopsAfter } from './stopping-writes.js';

const Row = StructType({ qty: IntegerType });
const Rows = DictType(StringType, Row);

const orders = e3.recordComposite('orders', Row, {
  sources: (source) => ({
    erp: source.load(StringType, Rows, ($, rows, current, emit) => {
      $.for(rows, ($, row, key) => {
        const held = $.let(0n);
        $.match(current.get(key), { some: ($, prior) => { $.assign(held, prior.qty); }, none: () => {} });
        $(emit.set(key, { qty: held.add(row.qty) }));
      });
    }, { partition: { by: [] } }),
    own: source.mutations(StringType),
  }),
  initial: { own: new Map() },
  mutations: (m) => ({ patch: m.patch() }),
});

/** How far ahead of the first worker's the second's clock is: past its lease. */
const LEASE_PASSED_MS = 120_000;

/** What the load emits: the changes it makes of the record. */
const Changes = mutationDeltaType([{ name: 'primary', keyType: orders.type.key, collectionType: orders.type }], { externalRefusal: true });
/** What the source's rows take of them. */
const Operations = DictType(orders.type.key, patchOpsType(orders.type));
const changed = diffFor(Row);

/** Runs a load's programs without a runner: the source's own, which adds each
 *  delivery's quantity to what the source holds and emits the change, and that
 *  change's route to the source's rows, whose operations e3 then applies. */
class Adding extends MockTaskRunner {
  /** The deliveries it was given, in order. */
  readonly given: string[] = [];
  /** The operations of each change it emitted, by the change. */
  private readonly routes = new Map<string, string>();

  override async execute(storage: StorageBackend, _taskHash: string, [first, held]: string[]): Promise<TaskResult> {
    const operations = this.routes.get(first!);
    if (operations !== undefined) return { state: 'success', cached: false, outputHash: operations, executionId: uuidv7() };

    this.given.push(first!);
    const [more, was] = await Promise.all([first!, held!].map((hash) => this.quantityOf(storage, hash)));
    const qty = (was ?? 0n) + more!;
    const key = variant('erp', 'a');
    const op = was === undefined ? variant('insert', { qty }) : variant('update', changed({ qty: was }, { qty }));
    const changes = qty === was ? [] : [op];
    const [delta, routed] = await Promise.all([
      storeCollection(storage, this.repo, Changes, [{ elements: changes.map((change) => [variant('primary', key), variant('primary', change)]) }]),
      storeCollection(storage, this.repo, Operations, [{ elements: changes.map((change) => [key, change]) }]),
    ]);
    this.routes.set(delta, routed);
    await this.building?.();
    return { state: 'success', cached: false, outputHash: delta, executionId: uuidv7() };
  }

  /** The quantity a delivery or the source's rows hold, or none where they hold no row. */
  private async quantityOf(storage: StorageBackend, hash: string): Promise<bigint | undefined> {
    const { value } = await datasetRead(storage, this.repo, hash);
    const [row] = (value as SortedMap<unknown, ValueTypeOf<typeof Row>>).values();
    return row?.qty;
  }

  /** What a case does while a load builds, before it reads the ref to commit. */
  building: (() => Promise<void>) | undefined;

  constructor(private readonly repo: string) {
    super();
  }
}

/** Workspaces with the record deployed, and what each case does with them. */
async function lab(t: TestContext, setup: BackendSetup) {
  const { storage, repo } = await setup(t);
  const dir = mkdtempSync(join(tmpdir(), 'e3-contract-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const zip = join(dir, 'orders.zip');
  await e3.export(e3.package('orders', '1.0.0', orders), zip);
  await packageImport(storage, repo, zip);
  const runner = new Adding(repo);
  let count = 0;

  const deliver = (qty: bigint): Promise<string> => storeCollection(storage, repo, Rows, [{ elements: [['a', { qty }]] }]);
  return {
    storage, repo, runner, deliver,
    async workspace(): Promise<string> {
      const ws = `ws${++count}`;
      await workspaceCreate(storage, repo, ws);
      await workspaceDeploy(storage, repo, ws, 'orders', '1.0.0');
      return ws;
    },
    /** Sends a load of a delivery holding `qty`. */
    async send(ws: string, qty: bigint, id?: string): Promise<RecordLoadJob> {
      return recordLoadSubmit(storage, repo, ws, 'orders', 'erp', await deliver(qty), { actor: 'contract', ...(id !== undefined && { id }) });
    },
    /** A worker over a backend, whose clock is `ahead` of this one's. */
    worker(over: StorageBackend, ahead = 0): InProcessRecordLoadDispatch {
      const worker = new InProcessRecordLoadDispatch({ storage: over, getRunner: () => runner, now: () => Date.now() + ahead });
      t.after(() => worker.close({ abort: true }));
      return worker;
    },
    /** A load once it has ended, whoever runs it. */
    async left(job: RecordLoadJob): Promise<RecordLoadJob> {
      for (const deadline = Date.now() + 20_000; Date.now() < deadline;) {
        const now = await storage.loads.get(repo, job.workspace, job.id);
        if (now !== null && loadIsTerminal(now.state)) return now;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error(`the load ${job.id} did not end`);
    },
    /** A load as `worker` leaves it once it has ended. */
    async ended(worker: InProcessRecordLoadDispatch, job: RecordLoadJob): Promise<RecordLoadJob> {
      const end = await worker.execute(repo, job.workspace, 'orders', 'erp', job.id, { waitMs: 20_000 });
      assert.ok(end !== null && loadIsTerminal(end.state), `the load ends: ${end?.state.type}`);
      return end;
    },
    /** What the record holds of the source: 0 before its first delivery. */
    async held(ws: string): Promise<bigint> {
      const rows = await workspaceGetDataset(storage, repo, ws, [variant('field', 'records'), variant('field', 'orders')]) as
        SortedMap<unknown, { qty: bigint }>;
      return [...rows.values()].reduce((sum, { qty }) => sum + qty, 0n);
    },
    /** The commits the source's loads made, the last first. */
    async commits(ws: string) {
      return (await recordHistory(storage, repo, ws, 'orders')).filter(({ commit }) => commit.mutation === '$load:erp');
    },
  };
}

/** The backend with `writeIf` as a case makes it. */
function writingRefs(storage: StorageBackend, writeIf: DatasetRefStore['writeIf']): StorageBackend {
  const datasets = Object.create(storage.datasets, { writeIf: { value: writeIf } }) as DatasetRefStore;
  return Object.create(storage, { datasets: { value: datasets } }) as StorageBackend;
}

/**
 * Registers a manual load's contract suite over a backend.
 *
 * @param setup - Makes a fresh backend, with a repository in it, for each test
 */
export function manualLoadTests(setup: BackendSetup): void {
  describe('a manual load, from its queue to its record', () => {
    it('runs in the order it was sent, whatever its id and whatever the clock that made it', async (t) => {
      const l = await lab(t, setup);
      const ws = await l.workspace();
      const now = Date.now();
      const idAt = (ms: number, last: string) => {
        const hex = ms.toString(16).padStart(12, '0');
        return `${hex.slice(0, 8)}-${hex.slice(8)}-7000-8000-00000000000${last}`;
      };
      const YEAR_MS = 365 * 24 * 3_600_000;
      // A clock a year ahead, one a year behind, two of one instant whose ids
      // descend, and two that each name the id the other's clock would
      const ids = [idAt(now + YEAR_MS, '1'), idAt(now - YEAR_MS, '1'), idAt(now, '9'), idAt(now, '1'), idAt(now + 2, '1'), idAt(now + 1, '1')];
      const sent: RecordLoadJob[] = [];
      for (const [i, id] of ids.entries()) sent.push(await l.send(ws, 10n ** BigInt(i), id));

      const worker = l.worker(l.storage);
      const ends = await Promise.all(sent.map((job) => l.ended(worker, job)));
      assert.deepEqual(ends.map(({ state }) => state.type), ids.map(() => 'committed'));
      assert.deepEqual(l.runner.given, sent.map(({ deliveryHash }) => deliveryHash), 'each delivery is given in the order it was sent');
      assert.equal(await l.held(ws), 111_111n);
    });

    it('ends as the record says it did, wherever its worker stops', async (t) => {
      const l = await lab(t, setup);
      const ends = new Set<string>();
      for (let writes = 0, stopped = true; stopped; writes++) {
        const at = `after ${writes} writes`;
        const ws = await l.workspace();
        const job = await l.send(ws, 5n);
        const first = l.worker(stopsAfter(l.storage, writes));
        const left = await first.execute(l.repo, ws, 'orders', 'erp', job.id, { waitMs: 450 });
        void first.close();
        stopped = left === null || !loadIsTerminal(left.state);

        // The next process opens the repository, and nobody asks it for the load
        const second = l.worker(l.storage, LEASE_PASSED_MS);
        second.resume(l.repo);
        const { state } = await l.left(job);
        const held = await l.held(ws);
        assert.equal(state.type, held === 0n ? 'lost' : 'committed', `${at}, the record holds ${held}`);
        ends.add(state.type);
        const commits = await l.commits(ws);
        assert.equal(commits.length, state.type === 'committed' ? 1 : 0, at);
        if (state.type === 'committed') {
          assert.equal(state.value.commitHash, commits[0]!.hash, `${at}, it names its commit`);
          assert.equal(state.value.stateHash, commits[0]!.commit.state, `${at}, and the state it left`);
        }

        assert.equal((await l.ended(second, await l.send(ws, 2n))).state.type, 'committed', `${at}, the next load runs`);
        assert.equal(await l.held(ws), held + 2n, `${at}, and each delivery is added once`);
        void second.close();
        assert.ok(writes < 20, 'the worker gets through its writes');
      }
      assert.deepEqual([...ends].sort(), ['committed', 'lost'], 'a worker stops both before its commit lands and after');
    });

    it('never lands once it is reported lost, though its worker only stalled between its last check and its commit', async (t) => {
      const l = await lab(t, setup);
      const ws = await l.workspace();
      const job = await l.send(ws, 5n);
      let reached = (): void => {};
      const stalled = new Promise<void>((resolve) => { reached = resolve; });
      let resume = (): void => {};
      const resumed = new Promise<void>((resolve) => { resume = resolve; });
      const written: ('landed' | 'refused')[] = [];
      const first = l.worker(writingRefs(l.storage, async (...args) => {
        reached();
        await resumed;
        try {
          const answer = await l.storage.datasets.writeIf(...args);
          written.push('landed');
          return answer;
        } catch (err) {
          assert.ok(err instanceof DatasetRefConflictError);
          written.push('refused');
          throw err;
        }
      }));
      void first.execute(l.repo, ws, 'orders', 'erp', job.id, { waitMs: 0 });
      await stalled;

      const second = l.worker(l.storage, LEASE_PASSED_MS);
      assert.equal((await l.ended(second, job)).state.type, 'lost');
      // Closed, or its queue's loop may still take the next load
      await second.close();
      resume();
      // The stalled worker runs the next load once it is done with this one
      assert.equal((await l.ended(first, await l.send(ws, 2n))).state.type, 'committed');
      assert.deepEqual(written, ['refused', 'landed'], 'its commit of the load it lost is refused, and it tries no other');
      assert.equal(await l.held(ws), 2n, 'the record holds nothing of the load reported lost');
      assert.equal((await l.storage.loads.get(l.repo, ws, job.id))?.state.type, 'lost');
    });

    for (const [how, answer] of [
      ['the store\'s answer to it is lost', () => new Error('the connection was reset')],
      ['the store, asked it twice, answers that another write came first', (ws: string) => new DatasetRefConflictError(ws, 'records/orders', 'a', 'b')],
    ] as const) {
      it(`is reported committed, and given once, when its commit lands and ${how}`, async (t) => {
        const l = await lab(t, setup);
        const ws = await l.workspace();
        const job = await l.send(ws, 5n);
        let landed = 0;
        const worker = l.worker(writingRefs(l.storage, async (...args) => {
          const written = await l.storage.datasets.writeIf(...args);
          if (++landed === 1) throw answer(ws);
          return written;
        }));
        const { state } = await l.ended(worker, job);
        const commits = await l.commits(ws);
        assert.equal(commits.length, 1);
        assert.ok(state.type === 'committed' && state.value.commitHash === commits[0]!.hash, state.type);
        assert.equal(await l.held(ws), 5n);
      });
    }

    it('is reported committed when its commit lands as it is cancelled, though the store answers that another write came first', async (t) => {
      const l = await lab(t, setup);
      const ws = await l.workspace();
      const job = await l.send(ws, 5n);
      const worker: InProcessRecordLoadDispatch = l.worker(writingRefs(l.storage, async (...args) => {
        await l.storage.datasets.writeIf(...args);
        await l.storage.loads.requestCancel(l.repo, ws, job.id, { by: none, at: new Date() });
        await worker.cancel(l.repo, ws, job.id);
        throw new DatasetRefConflictError(ws, 'records/orders', 'a', 'b');
      }));
      const { state } = await l.ended(worker, job);
      assert.equal(await l.held(ws), 5n);
      assert.equal(state.type, 'committed');
    });

    it('commits whatever time its build takes, when another write beats it once', async (t) => {
      const l = await lab(t, setup);
      const ws = await l.workspace();
      // Its build takes longer than it may go on retrying for, and a write
      // lands just before its own
      l.runner.building = () => new Promise((resolve) => setTimeout(resolve, 60));
      let writes = 0;
      const storage = writingRefs(l.storage, async (repo, workspace, path, ref, revision) => {
        if (++writes === 1) {
          const held = (await l.storage.datasets.readVersioned(repo, workspace, path))!;
          await l.storage.datasets.writeIf(repo, workspace, path, held.ref, held.revision);
        }
        return l.storage.datasets.writeIf(repo, workspace, path, ref, revision);
      });
      const load = await recordLoad(storage, l.runner, l.repo, ws, 'orders', 'erp', await l.deliver(5n), { actor: 'contract', manual: true, maxRetryMs: 50 });
      assert.equal(load.kind, 'committed');
      assert.equal(writes, 2);
      assert.equal(await l.held(ws), 5n);
    });

    it('goes on once its repository is opened, its source\'s every load in order and every workspace\'s, though no one waits for one', async (t) => {
      const l = await lab(t, setup);
      const [one, other] = [await l.workspace(), await l.workspace()];
      const sent = [await l.send(one, 1n), await l.send(other, 10n), await l.send(one, 2n), await l.send(one, 4n)];
      const worker = l.worker(l.storage);
      worker.resume(l.repo);
      worker.resume(l.repo);
      for (const job of sent) assert.equal((await l.left(job)).state.type, 'committed');
      assert.deepEqual([await l.held(one), await l.held(other)], [7n, 10n]);
      const ofOne = sent.filter(({ workspace }) => workspace === one).map(({ deliveryHash }) => deliveryHash);
      assert.deepEqual(l.runner.given.filter((delivery) => ofOne.includes(delivery)), ofOne);
    });

    it('is settled by the next process though its lease has time left and nothing is queued behind it', async (t) => {
      const l = await lab(t, setup);
      const ws = await l.workspace();
      const job = await l.send(ws, 5n);
      // A process claimed it and was killed
      await l.storage.loads.claimNext(l.repo, ws, 'orders', 'erp', { owner: 'killed', now: new Date(), leaseMs: 1_000 });
      const next = l.worker(l.storage);
      next.resume(l.repo);
      await new Promise((resolve) => setTimeout(resolve, 200));
      assert.equal((await l.storage.loads.get(l.repo, ws, job.id))?.state.type, 'running', 'it is its worker\'s until the lease runs out');
      assert.equal((await l.left(job)).state.type, 'lost');
      assert.equal(await l.held(ws), 0n);
    });

    it('ends as it would have when its process stops, which starts no other, and the rest go on when it starts again', async (t) => {
      const l = await lab(t, setup);
      const ws = await l.workspace();
      const sent = [await l.send(ws, 1n), await l.send(ws, 2n), await l.send(ws, 4n)];
      let building = (): void => {};
      const begun = new Promise<void>((resolve) => { building = resolve; });
      let build = (): void => {};
      const built = new Promise<void>((resolve) => { build = resolve; });
      l.runner.building = async () => {
        building();
        await built;
      };
      const worker = l.worker(l.storage);
      worker.resume(l.repo);
      await begun;
      let closed = false;
      const closing = worker.close().then(() => { closed = true; });
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(closed, false, 'it waits for the load it runs');
      build();
      await closing;
      const states = async () => (await Promise.all(sent.map(({ id }) => l.storage.loads.get(l.repo, ws, id)))).map((job) => job?.state.type);
      assert.deepEqual(await states(), ['committed', 'queued', 'queued']);
      worker.resume(l.repo);
      assert.equal((await worker.execute(l.repo, ws, 'orders', 'erp', sent[1]!.id, { waitMs: 50 }))?.state.type, 'queued', 'a stopped process runs none it is asked for');
      assert.equal(await l.held(ws), 1n);

      worker.open();
      worker.resume(l.repo);
      for (const job of sent) await l.left(job);
      assert.deepEqual(await states(), ['committed', 'committed', 'committed']);
      assert.equal(await l.held(ws), 7n);
    });

    it('is reported lost when its process is stopped at once, and lands nothing', async (t) => {
      const l = await lab(t, setup);
      const ws = await l.workspace();
      const job = await l.send(ws, 5n);
      let building = (): void => {};
      const begun = new Promise<void>((resolve) => { building = resolve; });
      const worker = l.worker(l.storage);
      l.runner.building = async () => {
        building();
        await new Promise((resolve) => setTimeout(resolve, 100));
      };
      worker.resume(l.repo);
      await begun;
      await worker.close({ abort: true });
      assert.equal((await l.storage.loads.get(l.repo, ws, job.id))?.state.type, 'lost');
      assert.equal(await l.held(ws), 0n);
    });

    it('tells whoever waits on it that its queue does not read, naming the load at fault, and goes on once it does', async (t) => {
      const l = await lab(t, setup);
      const [ws, other] = [await l.workspace(), await l.workspace()];
      const broken = await l.send(ws, 1n);
      const job = await l.send(ws, 5n);
      const elsewhere = await l.send(other, 5n);
      const stored = (await l.storage.loads.readStored(l.repo)).find(({ id }) => id === broken.id)!;
      const bytes = (await stored.read())!;
      await stored.replace(new TextEncoder().encode('not a load'));

      const worker = l.worker(l.storage);
      worker.resume(l.repo);
      assert.equal((await l.left(elsewhere)).state.type, 'committed', 'another workspace\'s goes on');
      const names = (err: unknown) => err instanceof RecordLoadCorruptError && err.id === broken.id;
      const asked = Date.now();
      await assert.rejects(worker.execute(l.repo, ws, 'orders', 'erp', job.id, { waitMs: 20_000 }), names);
      assert.ok(Date.now() - asked < 10_000, 'after a few tries, not once the wait is up');
      await assert.rejects(worker.wait(l.repo, ws, job.id, { waitMs: 20_000 }), names, 'and to whoever asks next');
      assert.equal((await l.storage.loads.get(l.repo, ws, job.id))?.state.type, 'queued');

      await stored.replace(bytes);
      assert.equal((await l.left(broken)).state.type, 'committed');
      assert.equal((await l.left(job)).state.type, 'committed');
      assert.equal(await l.held(ws), 6n);
    });

    it('answers the commit it made when it is asked again under its id, and adds nothing', async (t) => {
      const l = await lab(t, setup);
      const ws = await l.workspace();
      const load = { actor: 'contract', manual: true, loadId: uuidv7(), beforeCommit: () => Promise.resolve(true) };
      const delivery = await l.deliver(5n);
      const first = await recordLoad(l.storage, l.runner, l.repo, ws, 'orders', 'erp', delivery, load);
      const again = await recordLoad(l.storage, l.runner, l.repo, ws, 'orders', 'erp', delivery, load);
      assert.ok(first.kind === 'committed' && again.kind === 'committed', again.kind);
      assert.equal(again.commitHash, first.commitHash);
      assert.equal(again.stateHash, first.stateHash);
      assert.equal(await l.held(ws), 5n);
      assert.equal(l.runner.given.length, 1);

      // Another load, though its id is the older, is one the record has not had
      const other = await recordLoad(l.storage, l.runner, l.repo, ws, 'orders', 'erp', delivery, { ...load, loadId: '01900000-0000-7000-8000-000000000001' });
      assert.equal(other.kind, 'committed');
      assert.equal(await l.held(ws), 10n);
    });

    it('is reported a no-op when it changed nothing and its worker stopped before it could say so', async (t) => {
      const l = await lab(t, setup);
      const ends = new Set<string>();
      for (let writes = 0, stopped = true; stopped; writes++) {
        const ws = await l.workspace();
        const before = l.worker(l.storage);
        assert.equal((await l.ended(before, await l.send(ws, 5n))).state.type, 'committed');
        // Closed, or its queue's loop may still take the next load
        await before.close();
        const second = l.worker(l.storage, LEASE_PASSED_MS);
        const job = await l.send(ws, 0n);
        const first = l.worker(stopsAfter(l.storage, writes));
        const left = await first.execute(l.repo, ws, 'orders', 'erp', job.id, { waitMs: 450 });
        void first.close();
        stopped = left === null || !loadIsTerminal(left.state);
        const { state } = await l.ended(second, job);
        const named = (await l.storage.datasets.read(l.repo, ws, 'records/orders'))!;
        assert.ok(named.type === 'value');
        assert.equal(state.type, named.value.versions.get('$load.erp.loadId') === job.id ? 'noop' : 'lost', `after ${writes} writes`);
        if (state.type === 'noop') assert.equal(state.value.stateHash, named.value.hash);
        ends.add(state.type);
        assert.equal((await l.commits(ws)).length, 1);
        assert.equal(await l.held(ws), 5n);
        void second.close();
        assert.ok(writes < 20, 'the worker gets through its writes');
      }
      assert.deepEqual([...ends].sort(), ['lost', 'noop']);
    });
  });
}
