/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The upgrade that carries the load slots an earlier release wrote: a record
 * feed's delivery named by the record's state, and a `source.load` marked to
 * be given its last delivery again. Each is left as that release left it, and
 * the first run after the upgrade gives the source nothing.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { DictType, IntegerType, SortedMap, StringType, StructType, equalFor, variant } from '@elaraai/east';
import e3 from '@elaraai/e3';
import { DatasetRefType, type DatasetRef } from '@elaraai/e3-types';
import { LocalOrchestrator } from '../dataflow/orchestrator/LocalOrchestrator.js';
import { LocalTaskRunner } from '../execution/LocalTaskRunner.js';
import { packageImport } from '../package-files.js';
import { LOAD_PENDING_SLOT, loadSourceSlot } from '../record-load-slots.js';
import { readRecordState } from '../record-state.js';
import { LocalStorage } from '../storage/local/index.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo } from '../test-helpers.js';
import { workspaceGetDataset } from '../trees.js';
import { workspaceDeploy } from '../workspace-files.js';
import { workspaceCreate } from '../workspaces.js';
import { compositeLoadDeliveries } from './composite-load-deliveries.js';

const Row = StructType({ qty: IntegerType });
const RECORD = 'records/orders';
const sameRef = equalFor(DatasetRefType);

describe('composite-load-deliveries', () => {
  let repo: string;
  let dir: string;
  let storage: LocalStorage;
  let runner: LocalTaskRunner;

  before(async () => {
    repo = createTestRepo();
    dir = createTempDir();
    storage = new LocalStorage(dirname(repo));
    runner = new LocalTaskRunner(repo);
    const book = e3.record('book', DictType(StringType, Row), {
      initial: new Map([['a', { qty: 5n }]]),
      indexes: (index) => ({ by_qty: index.on(['qty']) }),
    });
    const orders = e3.recordComposite('orders', Row, {
      sources: (source) => ({
        adds: source.load(StringType, book, ($, rows, current, emit) => {
          $.for(rows, ($, row, key) => {
            const held = $.let(0n);
            $.match(current.get(key), { some: ($, prior) => { $.assign(held, prior.qty); }, none: () => {} });
            $(emit.set(key, { qty: held.add(row.qty) }));
          });
        }),
        replaces: source.loadDiff(StringType, book, ($, rows, emit) => { $.for(rows, ($, row, key) => { $(emit(key, row)); }); }),
        own: source.mutations(StringType),
      }),
      initial: { own: new Map() },
    });
    const zip = join(dir, 'p.zip');
    await e3.export(e3.package('p', '1.0.0', book, orders), zip);
    await packageImport(storage, repo, zip);
  });
  after(() => {
    removeTestRepo(repo);
    removeTempDir(dir);
  });

  const read = async (ws: string, path = RECORD): Promise<Extract<DatasetRef, { type: 'value' }>> => {
    const ref = await storage.datasets.read(repo, ws, path);
    assert.ok(ref?.type === 'value');
    return ref;
  };
  const run = async (ws: string) => {
    const orchestrator = new LocalOrchestrator(storage.runStates(repo));
    assert.equal((await orchestrator.wait(await orchestrator.start(storage, repo, ws, { runner }))).success, true);
  };
  const quantities = async (ws: string) => {
    const rows = await workspaceGetDataset(storage, repo, ws, [variant('field', 'records'), variant('field', 'orders')]) as
      SortedMap<{ type: string; value: string }, { qty: bigint }>;
    return [rows.get(variant('adds', 'a'))?.qty, rows.get(variant('replaces', 'a'))?.qty];
  };
  /** A workspace loaded, its slots then as an earlier release wrote them. */
  const earlier = async (ws: string, pending: string) => {
    await workspaceCreate(storage, repo, ws);
    await workspaceDeploy(storage, repo, ws, 'p', '1.0.0', { runner });
    await run(ws);
    assert.deepEqual(await quantities(ws), [5n, 5n]);
    const now = await read(ws);
    const state = (await read(ws, 'records/book')).value.hash;
    const versions = new Map([...now.value.versions, [loadSourceSlot('adds'), state], [loadSourceSlot('replaces'), state], [LOAD_PENDING_SLOT, pending]]);
    await storage.datasets.write(repo, ws, RECORD, variant('value', { hash: now.value.hash, versions }));
    return { now, state };
  };
  const apply = (at: string | null = null, until = Date.now() + 60_000) => compositeLoadDeliveries.apply(storage, repo, at, until);

  it('names a record feed\'s delivery by its rows, and marks no source.load to be given it again', async () => {
    const { now, state } = await earlier('main', 'adds,replaces');
    const rows = (await readRecordState(storage, repo, state)).primary;
    assert.notEqual(rows, state);
    assert.equal(await apply(), null);
    const upgraded = await read('main');
    // As this release writes it, but for the source.loadDiff, which the
    // earlier release's deploy may have changed
    assert.ok(sameRef(upgraded, variant('value', { hash: now.value.hash, versions: new Map([...now.value.versions, [LOAD_PENDING_SLOT, 'replaces']]) })));
    assert.equal(upgraded.value.versions.get(loadSourceSlot('adds')), rows);
    await run('main');
    assert.deepEqual(await quantities('main'), [5n, 5n], 'the first run adds nothing');
    assert.equal((await read('main')).value.versions.has(LOAD_PENDING_SLOT), false);
  });

  it('leaves a repository in the new form, a delivery gc has taken and a workspace with no package as they are', async () => {
    await workspaceCreate(storage, repo, 'empty');
    const { now } = await earlier('swept', 'replaces');
    const gone = 'd'.repeat(64);
    const swept = variant('value', { hash: now.value.hash, versions: new Map([...now.value.versions, [loadSourceSlot('adds'), gone]]) });
    await storage.datasets.write(repo, 'swept', RECORD, swept);
    const before = await read('main');
    const writes: string[] = [];
    const watched = Object.create(storage) as LocalStorage;
    Object.defineProperty(watched, 'datasets', {
      value: Object.assign(Object.create(storage.datasets) as LocalStorage['datasets'], {
        write: async (...args: Parameters<LocalStorage['datasets']['write']>) => { writes.push(args[1]); return storage.datasets.write(...args); },
      }),
    });
    assert.equal(await compositeLoadDeliveries.apply(watched, repo, null, Date.now() + 60_000), null);
    assert.deepEqual(writes, []);
    assert.ok(sameRef(await read('main'), before));
    assert.ok(sameRef(await read('swept'), swept));
  });
});
