/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A deploy that changes who writes a source of a composite record (#2055).
 *
 * A source people write, turned to a load, is written over by its deliveries.
 * So one that holds rows is refused as a changed set of sources is, and its
 * rows stay; one that holds none is kept. The other way, a load turned to a
 * source people write keeps its rows, and nothing of the load is left on the
 * record.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { DictType, East, IntegerType, PatchType, SortedMap, StringType, StructType, VariantType, compareFor, encodeBeast2For, variant } from '@elaraai/east';
import e3 from '@elaraai/e3';
import type { RecordPlan, SchemaPolicy } from '@elaraai/e3-types';
import { LocalOrchestrator } from './dataflow/orchestrator/LocalOrchestrator.js';
import { RecordDeployRefusedError } from './errors.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import { packageImport } from './package-files.js';
import { LOAD_PENDING_SLOT, loadSlotOf } from './record-load-slots.js';
import { recordMutate } from './records.js';
import { LocalStorage } from './storage/local/index.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo } from './test-helpers.js';
import { workspaceGetDataset } from './trees.js';
import { workspaceDeploy } from './workspace-files.js';
import { workspaceCreate } from './workspaces.js';

const Row = StructType({ qty: IntegerType });
const feed = e3.input('feed', DictType(StringType, Row), variant('value', new Map([['fed', { qty: 5n }]])));

/** Who writes the source `plan`: people, or a load of either kind. */
type Writer = 'people' | 'load' | 'loadDiff';

/** The record, its source `plan` written by `writer`; `own` is people's in each. */
function ordersOf(writer: Writer, { plus = 0n, migrated = false }: { plus?: bigint; migrated?: boolean } = {}) {
  return e3.recordComposite('orders', Row, {
    sources: (source) => ({
      own: source.mutations(StringType),
      plan: writer === 'people' ? source.mutations(StringType)
        : writer === 'load'
          ? source.load(StringType, feed, ($, rows, _current, emit) => {
            $.for(rows, ($, row, key) => { $(emit.set(key, { qty: row.qty.add(plus) })); });
          })
          : source.loadDiff(StringType, feed, ($, rows, emit) => {
            $.for(rows, ($, row, key) => { $(emit(key, { qty: row.qty.add(plus) })); });
          }),
    }),
    initial: { own: new Map() },
    mutations: (m) => ({ patch: m.patch() }),
    ...(migrated && {
      migrations: (migration) => [
        migration.rows('feed_plan', East.function([VariantType({ own: StringType, plan: StringType }), Row], Row, (_$, _key, row) => row)),
      ],
    }),
  });
}

describe('a deploy that changes who writes a source', () => {
  let repo: string;
  let dir: string;
  let storage: LocalStorage;
  let runner: LocalTaskRunner;
  let count = 0;

  before(() => {
    repo = createTestRepo();
    dir = createTempDir();
    storage = new LocalStorage(dirname(repo));
    runner = new LocalTaskRunner(repo);
  });
  after(() => {
    removeTestRepo(repo);
    removeTempDir(dir);
  });

  /** A workspace of its own, `first` deployed to it, and what each case does. */
  async function lab(first: ReturnType<typeof ordersOf>) {
    const ws = `ws${++count}`;
    await workspaceCreate(storage, repo, ws);
    const deploy = async (orders: ReturnType<typeof ordersOf>, options: { schema?: SchemaPolicy; plan?: boolean } = {}): Promise<RecordPlan['action']> => {
      const version = `1.0.${++count}`;
      const zip = join(dir, `${ws}-${version}.zip`);
      await e3.export(e3.package(ws, version, feed, orders), zip);
      await packageImport(storage, repo, zip);
      const plans: RecordPlan[] = [];
      try {
        await workspaceDeploy(storage, repo, ws, ws, version, { runner, ...options, onRecordPlan: (plan) => { plans.push(plan); } });
      } catch (err) {
        if (!(err instanceof RecordDeployRefusedError)) throw err;
      }
      assert.equal(plans.length, 1);
      return plans[0]!.action;
    };
    const run = async () => {
      const orchestrator = new LocalOrchestrator(storage.runStates(repo));
      assert.equal((await orchestrator.wait(await orchestrator.start(storage, repo, ws, { runner }))).success, true);
    };
    /** People write rows of `plan`. */
    const write = async (keys: string[]) => {
      const ops = new SortedMap(keys.map((key) => [variant('plan', key), variant('insert', { qty: 1n })] as const), compareFor(first.type.key));
      const saved = await recordMutate(storage, runner, repo, ws, 'orders', 'patch',
        [encodeBeast2For(PatchType(first.type))(variant('patch', ops))], { actor: 'test' });
      assert.equal(saved.kind, 'committed');
    };
    /** The keys `plan` holds, and each quantity. */
    const rows = async (): Promise<Record<string, bigint>> => {
      const all = await workspaceGetDataset(storage, repo, ws, [variant('field', 'records'), variant('field', 'orders')]) as
        SortedMap<{ type: string; value: string }, { qty: bigint }>;
      return Object.fromEntries([...all].filter(([key]) => key.type === 'plan').map(([key, { qty }]) => [key.value, qty]));
    };
    /** The slots a load left on the record's ref. */
    const slots = async (): Promise<string[]> => {
      const ref = await storage.datasets.read(repo, ws, 'records/orders');
      assert.ok(ref?.type === 'value');
      return [...ref.value.versions.keys()].filter((slot) => slot === LOAD_PENDING_SLOT || loadSlotOf(slot) !== null);
    };
    assert.equal((await deploy(first)).type, 'mint');
    return { deploy, run, write, rows, slots };
  }

  for (const writer of ['load', 'loadDiff'] as const) {
    it(`refuses a source people wrote rows of, turned to a source.${writer}, naming it and its rows, and keeps them`, async () => {
      const l = await lab(ordersOf('people'));
      await l.write(['a', 'b']);
      for (const plan of [true, false]) {
        const action = await l.deploy(ordersOf(writer), { plan });
        assert.ok(action.type === 'refused', action.type);
        assert.match(action.value.reason, /^turned source 'plan' from source\.mutations to a load, and it holds 2 rows, which its deliveries would write over\./);
        assert.match(action.value.reason, /Declare a migration for it to carry its state\./);
        assert.match(action.value.reason, /--schema=reset/);
      }
      await l.run();
      assert.deepEqual(await l.rows(), { a: 1n, b: 1n });
    });

    it(`keeps a record whose source people never wrote, turned to a source.${writer}, and loads it`, async () => {
      const l = await lab(ordersOf('people'));
      assert.equal((await l.deploy(ordersOf(writer))).type, 'keep');
      await l.run();
      assert.deepEqual(await l.rows(), { fed: 5n });
    });

    it(`keeps the rows of a source.${writer} turned to a source people write, and nothing of the load`, async () => {
      const l = await lab(ordersOf(writer));
      await l.run();
      // Its changed code waits, where it is a source.loadDiff
      await l.deploy(ordersOf(writer, { plus: 1n }));
      assert.ok((await l.slots()).length > 0);
      assert.equal((await l.deploy(ordersOf('people'))).type, 'keep');
      assert.deepEqual(await l.slots(), []);
      await l.run();
      assert.deepEqual(await l.rows(), { fed: 5n });
      await l.write(['a']);
      assert.deepEqual(await l.rows(), { a: 1n, fed: 5n });
      // And turned back, its rows are people's
      const back = await l.deploy(ordersOf(writer));
      assert.ok(back.type === 'refused');
      assert.match(back.value.reason, /it holds 2 rows/);
    });
  }

  it('says one row as one', async () => {
    const l = await lab(ordersOf('people'));
    await l.write(['a']);
    const action = await l.deploy(ordersOf('loadDiff'));
    assert.ok(action.type === 'refused');
    assert.match(action.value.reason, /it holds 1 row, which/);
  });

  it('resets it under --schema=reset, saying why, and loads it', async () => {
    const l = await lab(ordersOf('people'));
    await l.write(['a']);
    const action = await l.deploy(ordersOf('loadDiff'), { schema: 'reset' });
    assert.ok(action.type === 'reset', action.type);
    assert.match(action.value.reason, /^turned source 'plan' from source\.mutations to a load/);
    await l.run();
    assert.deepEqual(await l.rows(), { fed: 5n });
  });

  it('carries it under a migration, as it does a changed set of sources', async () => {
    const l = await lab(ordersOf('people'));
    await l.write(['a']);
    assert.equal((await l.deploy(ordersOf('loadDiff', { migrated: true }))).type, 'migrate');
    assert.deepEqual(await l.rows(), { a: 1n });
    await l.run();
    assert.deepEqual(await l.rows(), { fed: 5n });
  });
});
