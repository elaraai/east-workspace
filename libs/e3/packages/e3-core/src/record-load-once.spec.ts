/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A fed source of a composite record is given each delivery once (#2053).
 *
 * A `source.load` may add a delivery to what its source holds, so giving it one
 * twice counts it twice. Nothing that leaves the feed as it was — a deploy, a
 * rollback, an import, a run that forces it — gives it the delivery again, and
 * the next delivery after each is given once. A rollback takes the whole record
 * back, and it stays back until a feed gives a new delivery.
 *
 * Every case runs over both kinds of load: `add`, a `source.load` that adds
 * each delivery's quantity to the row it holds, and `diff`, a
 * `source.loadDiff` whose rows are its last delivery's.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import {
  DictType, IntegerType, PatchType, SortedMap, StringType, StructType, compareFor, encodeBeast2For, variant,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import { LocalOrchestrator } from './dataflow/orchestrator/LocalOrchestrator.js';
import { dataflowPredict } from './dataflow.js';
import { DatasetRefConflictError } from './errors.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import { executionFindCurrent } from './executions.js';
import { packageImport } from './package-files.js';
import type { RecordLoadPlan } from './record-deploy.js';
import { recordLoad } from './record-load.js';
import { decodeFeedSlot, loadFeedSlot, loadSourceSlot, pendingSourcesOf } from './record-load-slots.js';
import { recordCompact, recordHistory, recordMutate, recordReindex, recordSystemCommit, resolveRecord } from './records.js';
import { LocalStorage } from './storage/local/index.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo } from './test-helpers.js';
import { workspaceGetDataset, workspaceSetDataset } from './trees.js';
import { workspaceDeploy, workspaceExport } from './workspace-files.js';
import { workspaceStatus } from './workspaceStatus.js';
import { workspaceCreate } from './workspaces.js';

const Row = StructType({ qty: IntegerType });
const Rows = DictType(StringType, Row);
type Kind = 'add' | 'diff';
const KINDS: readonly Kind[] = ['add', 'diff'];
const RECORD = 'records/orders';

/** Rows of one key, `a`, at a quantity. */
const at = (qty: bigint) => new Map([['a', { qty }]]);

/** The feed when it is an input. */
const input = e3.input('feed', Rows, variant('value', new Map([['a', { qty: 5n }]])));
/** The feed when it is a record, with an index or without. */
const bookOf = (indexed: boolean) => e3.record('book', Rows, {
  initial: at(5n),
  ...(indexed && { indexes: (index) => ({ by_qty: index.on(['qty']) }) }),
  mutations: (m) => ({ patch: m.patch() }),
});

/** What a declaration of the record varies. */
interface Declared {
  /** The feed the source names: the input unless given. */
  feed?: typeof input | ReturnType<typeof bookOf>;
  /** Added to each quantity the load is given: its code, when it changes. */
  plus?: bigint;
  /** Whether the record declares an index. */
  indexed?: boolean;
}

/** The record under test. */
function ordersOf(kind: Kind, { feed = input, plus = 0n, indexed = false }: Declared = {}) {
  return e3.recordComposite('orders', Row, {
    sources: (source) => ({
      erp: kind === 'add'
        ? source.load(StringType, feed, ($, rows, current, emit) => {
          $.for(rows, ($, row, key) => {
            const held = $.let(0n);
            $.match(current.get(key), { some: ($, prior) => { $.assign(held, prior.qty); }, none: () => {} });
            $(emit.set(key, { qty: held.add(row.qty).add(plus) }));
          });
        })
        : source.loadDiff(StringType, feed, ($, rows, emit) => {
          $.for(rows, ($, row, key) => { $(emit(key, { qty: row.qty.add(plus) })); });
        }),
      own: source.mutations(StringType),
    }),
    initial: { own: new Map() },
    ...(indexed && { indexes: (index) => ({ by_qty: index.on(['qty']) }) }),
    mutations: (m) => ({ patch: m.patch() }),
  });
}

/** {@link ordersOf} as it is declared with nothing varied, its loads' code
 *  written again further down the file: an edit above it, as an author makes. */
function ordersMoved(kind: Kind): ReturnType<typeof ordersOf> {
  return e3.recordComposite('orders', Row, {
    sources: (source) => ({
      erp: kind === 'add'
        ? source.load(StringType, input, ($, rows, current, emit) => {
          $.for(rows, ($, row, key) => {
            const held = $.let(0n);
            $.match(current.get(key), { some: ($, prior) => { $.assign(held, prior.qty); }, none: () => {} });
            $(emit.set(key, { qty: held.add(row.qty).add(0n) }));
          });
        })
        : source.loadDiff(StringType, input, ($, rows, emit) => {
          $.for(rows, ($, row, key) => { $(emit(key, { qty: row.qty.add(0n) })); });
        }),
      own: source.mutations(StringType),
    }),
    initial: { own: new Map() },
    mutations: (m) => ({ patch: m.patch() }),
  });
}

describe('a delivery is given to a load once', () => {
  let repo: string;
  let dir: string;
  let storage: LocalStorage;
  let runner: LocalTaskRunner;
  let orchestrator: LocalOrchestrator;
  let count = 0;

  before(() => {
    repo = createTestRepo();
    dir = createTempDir();
    storage = new LocalStorage(dirname(repo));
    runner = new LocalTaskRunner(repo);
    orchestrator = new LocalOrchestrator(storage.runStates(repo));
  });
  after(() => {
    removeTestRepo(repo);
    removeTempDir(dir);
  });

  /** A workspace of its own, and what each case does to it. */
  async function lab(kind: Kind) {
    const ws = `ws${++count}`;
    await workspaceCreate(storage, repo, ws);
    const deploy = async (orders: ReturnType<typeof ordersOf>, book?: ReturnType<typeof bookOf>, plan = false): Promise<RecordLoadPlan[]> => {
      const version = `1.0.${++count}`;
      const zip = join(dir, `${ws}-${version}.zip`);
      await e3.export(book === undefined ? e3.package(ws, version, input, orders) : e3.package(ws, version, book, orders), zip);
      await packageImport(storage, repo, zip);
      const loads: RecordLoadPlan[] = [];
      await workspaceDeploy(storage, repo, ws, ws, version, { runner, plan, onRecordLoad: (load) => { loads.push(load); } });
      return loads;
    };
    const run = async (force: boolean | string[] = false, of = ws) => {
      const result = await orchestrator.wait(await orchestrator.start(storage, repo, of, { runner, force }));
      assert.equal(result.success, true);
      return result;
    };
    const ref = async (path = RECORD, of = ws) => {
      const held = await storage.datasets.read(repo, of, path);
      assert.ok(held?.type === 'value');
      return held.value;
    };
    /** The quantity the source holds. */
    const qty = async (of = ws): Promise<bigint | null> => {
      const rows = await workspaceGetDataset(storage, repo, of, [variant('field', 'records'), variant('field', 'orders')]) as
        SortedMap<{ type: string; value: string }, { qty: bigint }>;
      return rows.get(variant('erp', 'a'))?.qty ?? null;
    };
    /** The stored program of the source's body. */
    const body = async (): Promise<string> => {
      const erp = (await resolveRecord(storage, repo, ws, 'orders'))?.sources.get('erp');
      assert.ok(erp?.kind.type === 'load');
      return erp.kind.value.bodyIr;
    };
    const deliver = (n: bigint, of = ws) =>
      workspaceSetDataset(storage, repo, of, [variant('field', 'inputs'), variant('field', 'feed')], at(n), Rows);
    const patch = async (type: ReturnType<typeof ordersOf>['type'], key: string, n: bigint) => {
      const ops = new SortedMap([[variant('own', key), variant('insert', { qty: n })]], compareFor(type.key));
      const saved = await recordMutate(storage, runner, repo, ws, 'orders', 'patch',
        [encodeBeast2For(PatchType(type))(variant('patch', ops))], { actor: 'test' });
      assert.equal(saved.kind, 'committed');
    };
    const head = async () => (await recordHistory(storage, repo, ws, 'orders', { limit: 1 }))[0]!.hash;
    const rollback = async (commit: string) => {
      const done = await recordSystemCommit(storage, runner, repo, ws, 'orders', { name: '$rollback', target: { commit }, actor: 'test' });
      assert.equal(done.kind, 'committed');
    };
    /** The source holds `held` whatever runs, reads as up to date, and is given the next delivery, of 7, once. */
    const settled = async (held: bigint, of = ws) => {
      const predicted = await dataflowPredict(storage, repo, of);
      assert.ok(predicted.answered.has('orders.erp'), 'a run is predicted to give it nothing');
      const { tasks } = await workspaceStatus(storage, runner, repo, of);
      assert.equal(tasks.find((task) => task.name === 'orders.erp')?.status.type, 'up-to-date');
      for (let again = 0; again < 2; again++) {
        await run(false, of);
        assert.equal(await qty(of), held);
      }
    };
    const next = async (held: bigint, of = ws) => {
      await deliver(7n, of);
      await run(false, of);
      const expected = kind === 'add' ? held + 7n : 7n;
      assert.equal(await qty(of), expected, 'the next delivery is given once');
      await run(false, of);
      assert.equal(await qty(of), expected);
    };
    return { ws, deploy, run, ref, qty, body, deliver, patch, head, rollback, settled, next };
  }

  for (const kind of KINDS) {
    describe(kind === 'add' ? 'source.load' : 'source.loadDiff', () => {
      it('is not given again when a deploy moved the lines its code stands on, and the deploy says nothing of it', async () => {
        const l = await lab(kind);
        await l.deploy(ordersOf(kind));
        await l.run();
        assert.equal(await l.qty(), 5n);
        const before = await l.body();
        assert.deepEqual(await l.deploy(ordersMoved(kind)), []);
        assert.notEqual(await l.body(), before, 'the stored program names the lines it stands on');
        assert.equal(pendingSourcesOf((await l.ref()).versions).size, 0);
        await l.settled(5n);
        await l.next(5n);
      });

      it('is not given again when a deploy adds an index to the record', async () => {
        const l = await lab(kind);
        await l.deploy(ordersOf(kind));
        await l.run();
        await l.deploy(ordersOf(kind, { indexed: true }));
        await l.settled(5n);
        await l.next(5n);
      });

      it('takes changed code as its kind does, and the deploy and its plan say when', async () => {
        const l = await lab(kind);
        await l.deploy(ordersOf(kind));
        await l.run();
        const changed = ordersOf(kind, { plus: 1n });
        const said: RecordLoadPlan[] = [{ record: RECORD, source: 'erp', takes: kind === 'add' ? 'next-delivery' : 'next-run' }];
        assert.deepEqual(await l.deploy(changed, undefined, true), said, 'the plan');
        assert.equal(pendingSourcesOf((await l.ref()).versions).size, 0, 'a plan writes nothing');
        assert.deepEqual(await l.deploy(changed), said);
        await l.run();
        // A source.loadDiff's rows are what its code makes of its last
        // delivery; a source.load's are what each delivery has added
        assert.equal(await l.qty(), kind === 'add' ? 5n : 6n);
        await l.settled(kind === 'add' ? 5n : 6n);
        await l.deliver(7n);
        await l.run();
        assert.equal(await l.qty(), kind === 'add' ? 13n : 8n);
      });

      it('is not given again when an unrelated edit is rolled back', async () => {
        const l = await lab(kind);
        const orders = ordersOf(kind);
        await l.deploy(orders);
        await l.run();
        const loaded = await l.head();
        await l.patch(orders.type, 'mine', 1n);
        await l.rollback(loaded);
        await l.settled(5n);
        await l.next(5n);
      });

      it('stays back when a delivery is rolled back, until the next, and rolling that back brings it back', async () => {
        const l = await lab(kind);
        await l.deploy(ordersOf(kind));
        await l.run();
        const good = await l.head();
        await l.deliver(999n);
        await l.run();
        const withBad = kind === 'add' ? 1004n : 999n;
        assert.equal(await l.qty(), withBad);
        const bad = await l.head();
        await l.rollback(good);
        await l.settled(5n);
        await l.rollback(bad);
        await l.settled(withBad);
        await l.rollback(good);
        await l.next(5n);
      });

      it('stays empty when its first delivery is rolled back', async () => {
        const l = await lab(kind);
        await l.deploy(ordersOf(kind));
        const empty = await l.head();
        await l.run();
        await l.rollback(empty);
        await l.run();
        assert.equal(await l.qty(), null);
        await l.deliver(7n);
        await l.run();
        assert.equal(await l.qty(), 7n);
      });

      it('is not given again in a workspace exported, imported and deployed', async () => {
        const l = await lab(kind);
        await l.deploy(ordersOf(kind));
        await l.run();
        const zip = join(dir, `${l.ws}-export.zip`);
        await workspaceExport(storage, repo, l.ws, zip, `${l.ws}-copy`);
        const copy = await packageImport(storage, repo, zip);
        const other = `${l.ws}-copy`;
        await workspaceCreate(storage, repo, other);
        await workspaceDeploy(storage, repo, other, copy.name, copy.version, { runner });
        assert.equal(await l.qty(other), 5n);
        const { versions } = await l.ref(RECORD, other);
        assert.deepEqual([...versions.keys()].filter((slot) => /\.(commit|loadId)$/.test(slot)), [], 'no slot names what the export left behind');
        await l.settled(5n, other);
        await l.next(5n, other);
      });

      it('is not given again when a record that feeds it changes nothing of its rows', async () => {
        const l = await lab(kind);
        const book = bookOf(false);
        await l.deploy(ordersOf(kind, { feed: book }), book);
        await l.run();
        assert.equal(await l.qty(), 5n);
        const indexed = bookOf(true);
        await l.deploy(ordersOf(kind, { feed: indexed }), indexed);
        await l.settled(5n);
        assert.equal((await recordReindex(storage, runner, repo, l.ws, 'book', { actor: 'test' })).kind, 'committed');
        await l.settled(5n);
        assert.equal((await recordCompact(storage, repo, l.ws, 'book', { actor: 'test' })).kind, 'committed');
        await l.settled(5n);
        // The feed stands at the record's head all the same, and its log is found
        const feed = decodeFeedSlot((await l.ref()).versions.get(loadFeedSlot('erp')));
        assert.equal(feed.get('.records.book'), (await l.ref('records/book')).versions.get('.records.book'));
        assert.equal((await executionFindCurrent(storage, repo, l.ws, 'orders.erp'))?.isCurrent, true);
        // Its rows are the next delivery
        const ops = new SortedMap([['a', variant('update', variant('patch', { qty: variant('replace', { before: 5n, after: 7n }) }))]], compareFor(StringType));
        assert.equal((await recordMutate(storage, runner, repo, l.ws, 'book', 'patch',
          [encodeBeast2For(PatchType(Rows))(variant('patch', ops))], { actor: 'test' })).kind, 'committed');
        await l.run();
        assert.equal(await l.qty(), kind === 'add' ? 12n : 7n);
      });

      it('is not added again by a run that forces it, by name or with every task', async () => {
        const l = await lab(kind);
        await l.deploy(ordersOf(kind));
        await l.run(true);
        assert.equal(await l.qty(), 5n, 'a forced run gives it a delivery it was not given');
        for (const force of [true, ['orders.erp']]) {
          const predicted = await dataflowPredict(storage, repo, l.ws, { force });
          assert.equal(predicted.answered.has('orders.erp'), kind === 'add', 'a source.loadDiff is computed again');
          await l.run(force);
          assert.equal(await l.qty(), 5n);
        }
        await l.next(5n);
      });

      it('is given once when two writers give it the same delivery at once', async () => {
        const l = await lab(kind);
        await l.deploy(ordersOf(kind));
        const delivery = (await l.ref('inputs/feed')).hash;
        const load = (backend = storage) => recordLoad(backend, runner, repo, l.ws, 'orders', 'erp', delivery,
          { actor: 'test', feedVV: new Map([['.inputs.feed', delivery]]) });
        // The second lands between the first's read of the ref and its write
        let second: Awaited<ReturnType<typeof load>> | undefined;
        const racing = Object.create(storage) as LocalStorage;
        Object.defineProperty(racing, 'datasets', {
          value: Object.assign(Object.create(storage.datasets) as LocalStorage['datasets'], {
            writeIf: async (...args: Parameters<LocalStorage['datasets']['writeIf']>) => {
              if (second === undefined) {
                second = await load();
                throw new DatasetRefConflictError(l.ws, RECORD, null, null);
              }
              return storage.datasets.writeIf(...args);
            },
          }),
        });
        const first = await load(racing);
        assert.equal(second?.kind, 'committed');
        assert.equal(first.kind, 'noop');
        assert.equal(await l.qty(), 5n);
        assert.equal((await load()).kind, 'noop', 'nor by a caller that asks again');
        assert.equal(await l.qty(), 5n);
      });
    });
  }

  it('is not given to a source.load that takes over a source.loadDiff\'s', async () => {
    const l = await lab('add');
    await l.deploy(ordersOf('diff'));
    await l.run();
    // Its changed code waits for a run, and the next deploy makes it a source.load
    await l.deploy(ordersOf('diff', { plus: 1n }));
    assert.deepEqual([...pendingSourcesOf((await l.ref()).versions)], ['erp']);
    assert.deepEqual(await l.deploy(ordersOf('add')), [{ record: RECORD, source: 'erp', takes: 'next-delivery' }]);
    assert.equal((await l.ref()).versions.get(loadSourceSlot('erp')), (await l.ref('inputs/feed')).hash);
    await l.settled(5n);
    await l.next(5n);
  });
});
