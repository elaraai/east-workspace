/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The upgrade that carries stored dataflow runs into the form with
 * `DataflowGraphTask.load` and `DataflowExecutionState.loadFeeds`: it reads
 * the form `dataflow-align-barrier` writes, upgrades both inline `graph` and
 * S3 `graphHash` objects (writing new graph objects before replacing state,
 * and clearing swept `graphHash` references on non-running historical runs),
 * and writes this release's form.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ArrayType, StringType, StructType,
  decodeBeast2For, encodeBeast2For, equalFor, isTypeValueEqual, none, printFor, some, toEastTypeValue,
  type ValueTypeOf,
} from '@elaraai/east';
import {
  DataflowExecutionStateType, DataflowGraphType, dataflowForce, decodeDataflowExecutionState,
  type DataflowExecutionState,
} from '@elaraai/e3-types';
import { ObjectNotFoundError } from '../errors.js';
import { InMemoryStorage } from '../storage/in-memory/InMemoryStorage.js';
import { uuidv7 } from '../uuid.js';
import { DataflowStateWithAlignBarrierType } from './dataflow-align-barrier.js';
import { DataflowStateWithGraphLoadsType, dataflowGraphLoads } from './dataflow-graph-loads.js';

type Earlier = ValueTypeOf<typeof DataflowStateWithAlignBarrierType>;

const EarlierGraphType = StructType({
  tasks: ArrayType(StructType({
    name: StringType,
    hash: StringType,
    inputs: ArrayType(StringType),
    output: StringType,
    dependsOn: ArrayType(StringType),
  })),
});

function earlierRun(workspace: string, status: string, graphHash: Earlier['graphHash'] = none): Earlier {
  return {
    release: '1.0.122',
    id: uuidv7(),
    repo: 'repo',
    workspace,
    startedAt: new Date('2026-12-01T00:00:00.000Z'),
    force: dataflowForce(false),
    filter: none,
    graph: graphHash.type === 'some'
      ? none
      : some({
        tasks: [{ name: 'etl', hash: 'a'.repeat(64), inputs: ['.inputs.sales'], output: '.tasks.etl.output', dependsOn: [] }],
      }),
    graphHash,
    tasks: new Map(),
    executed: 1n,
    cached: 0n,
    failed: 0n,
    skipped: 0n,
    status,
    completedAt: status === 'running' ? none : some(new Date('2026-12-01T00:01:00.000Z')),
    error: none,
    versionVectors: new Map([['.tasks.etl.output', new Map([['.inputs.sales', 'b'.repeat(64)]])]]),
    inputSnapshot: new Map([['.inputs.sales', 'b'.repeat(64)]]),
    taskOutputPaths: ['.tasks.etl.output'],
    reexecuted: 0n,
    events: [],
    eventSeq: 3n,
    alignBarrier: new Map(),
    pinnedOutputs: new Map(),
    alignStalls: 0n,
  };
}

function carriedOf(earlier: Earlier, graphHash = earlier.graphHash): DataflowExecutionState {
  return {
    ...earlier,
    graph: earlier.graph.type === 'some'
      ? some({ tasks: earlier.graph.value.tasks.map((t) => ({ ...t, load: none })) })
      : none,
    graphHash,
    loadFeeds: new Map(),
  };
}

describe('dataflow-graph-loads', () => {
  it('writes this release\'s form', () => {
    assert.ok(
      isTypeValueEqual(toEastTypeValue(DataflowStateWithGraphLoadsType), toEastTypeValue(DataflowExecutionStateType)),
      'the execution state\'s type changed: its form is the next upgrade\'s to carry, from this one\'s frozen form',
    );
  });

  it('upgrades inline graph, S3 graphHash, clears swept graphHash on completed runs, and leaves current/corrupt untouched', async () => {
    const storage = new InMemoryStorage();
    await storage.repos.create('repo');
    const store = storage.runStates('repo');
    const encodeEarlier = encodeBeast2For(DataflowStateWithAlignBarrierType);
    const encodeEarlierGraph = encodeBeast2For(EarlierGraphType);

    const oldGraphObj = {
      tasks: [{ name: 'etl', hash: 'a'.repeat(64), inputs: ['.inputs.sales'], output: '.tasks.etl.output', dependsOn: [] }],
    };
    const oldGraphHash = await storage.objects.write('repo', encodeEarlierGraph(oldGraphObj));
    const sweptGraphHash = 'f'.repeat(64);

    const inlineRun = earlierRun('inline', 'running');
    const cloudRunning = earlierRun('cloud-running', 'running', some(oldGraphHash));
    const cloudSwept = earlierRun('cloud-swept', 'completed', some(sweptGraphHash));
    const current: DataflowExecutionState = {
      ...carriedOf(earlierRun('current', 'running')),
      loadFeeds: new Map([['orders.erp', new Map([['.inputs.erp_book', 'c'.repeat(64)]])]]),
    };
    const corrupt = carriedOf(earlierRun('corrupt', 'failed'));

    for (const state of [carriedOf(inlineRun), carriedOf(cloudRunning), carriedOf(cloudSwept, none), current, corrupt]) {
      await store.create(state);
    }
    const stored = async (workspace: string) => {
      const found = (await store.readStored('repo')).find((s) => s.workspace === workspace);
      assert.ok(found !== undefined, `the store holds ${workspace}`);
      return found;
    };

    await (await stored('inline')).replace(encodeEarlier(inlineRun));
    await (await stored('cloud-running')).replace(encodeEarlier(cloudRunning));
    await (await stored('cloud-swept')).replace(encodeEarlier(cloudSwept));
    await (await stored('corrupt')).replace(new TextEncoder().encode('not a run'));
    const currentBytes = new Uint8Array((await stored('current')).bytes);

    await assert.rejects(store.read('repo', 'inline', inlineRun.id), /written by e3 1\.0\.122/);

    assert.equal(await dataflowGraphLoads.apply(storage, 'repo', null, Date.now() + 60_000), null);

    const same = equalFor(DataflowExecutionStateType);
    const print = printFor(DataflowExecutionStateType);

    const readInline = await store.read('repo', 'inline', inlineRun.id);
    assert.ok(readInline !== null && same(readInline, carriedOf(inlineRun)),
      `inline upgraded: ${readInline === null ? 'none' : print(readInline)}`);

    const readCloud = await store.read('repo', 'cloud-running', cloudRunning.id);
    assert.ok(readCloud !== null && readCloud.graphHash.type === 'some');
    assert.notEqual(readCloud.graphHash.value, oldGraphHash, 'upgraded S3 graphHash points to new graph object');
    const upgradedGraphBytes = await storage.objects.read('repo', readCloud.graphHash.value);
    const upgradedGraph = decodeBeast2For(DataflowGraphType)(upgradedGraphBytes);
    assert.deepEqual(upgradedGraph.tasks.map((t) => ({ name: t.name, load: t.load })), [{ name: 'etl', load: none }]);
    assert.ok(same(readCloud, carriedOf(cloudRunning, readCloud.graphHash)));

    const readSwept = await store.read('repo', 'cloud-swept', cloudSwept.id);
    assert.ok(readSwept !== null && readSwept.graphHash.type === 'none', 'missing graphHash cleared on completed run');
    assert.ok(same(readSwept, carriedOf(cloudSwept, none)));

    assert.deepEqual(new Uint8Array((await stored('current')).bytes), currentBytes);
    assert.deepEqual(new Uint8Array((await stored('corrupt')).bytes), new TextEncoder().encode('not a run'));
    assert.ok(same(decodeDataflowExecutionState((await stored('inline')).bytes), carriedOf(inlineRun)));

    // Idempotent second pass
    assert.equal(await dataflowGraphLoads.apply(storage, 'repo', null, Date.now() + 60_000), null);
  });

  it('rethrows ObjectNotFoundError when a running run has a missing graphHash', async () => {
    const storage = new InMemoryStorage();
    await storage.repos.create('repo');
    const store = storage.runStates('repo');
    const encodeEarlier = encodeBeast2For(DataflowStateWithAlignBarrierType);
    const missing = earlierRun('missing-running', 'running', some('e'.repeat(64)));
    await store.create(carriedOf(missing, none));
    const [stored] = await store.readStored('repo');
    assert.ok(stored !== undefined);
    await stored.replace(encodeEarlier(missing));

    await assert.rejects(
      dataflowGraphLoads.apply(storage, 'repo', null, Date.now() + 60_000),
      (err: unknown) => err instanceof ObjectNotFoundError,
    );
  });
});
