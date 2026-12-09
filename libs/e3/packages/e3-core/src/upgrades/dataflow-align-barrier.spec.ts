/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The upgrade that carries stored dataflow runs into the form with
 * `alignBarrier`, `pinnedOutputs`, and `alignStalls`: it reads the form
 * `dataflow-force-tasks` writes, and writes this release's. The contract suite
 * (`contract/repository-record.ts`) runs it over every backend; this holds its
 * written form to the type this release reads, and what it carries to the run
 * as it was.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { decodeBeast2For, encodeBeast2For, equalFor, none, printFor, some, type ValueTypeOf } from '@elaraai/east';
import { DataflowExecutionStateType, dataflowForce, decodeDataflowExecutionState, type DataflowExecutionState } from '@elaraai/e3-types';
import { InMemoryStorage } from '../storage/in-memory/InMemoryStorage.js';
import { uuidv7 } from '../uuid.js';
import { DataflowStateWithForceTasksType } from './dataflow-force-tasks.js';
import { DataflowStateWithAlignBarrierType, dataflowAlignBarrier } from './dataflow-align-barrier.js';
import { dataflowGraphLoads } from './dataflow-graph-loads.js';

/** A stored run in the form the step reads. */
type Earlier = ValueTypeOf<typeof DataflowStateWithForceTasksType>;

function earlierRun(workspace: string, status: string): Earlier {
  return {
    release: '1.0.122',
    id: uuidv7(),
    repo: 'repo',
    workspace,
    startedAt: new Date('2026-12-01T00:00:00.000Z'),
    force: dataflowForce(false),
    filter: none,
    graph: some({
      tasks: [{ name: 'etl', hash: 'a'.repeat(64), inputs: ['.inputs.sales'], output: '.tasks.etl.output', dependsOn: [] }],
    }),
    graphHash: none,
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
  };
}

function carriedOf(earlier: Earlier): DataflowExecutionState {
  return {
    ...earlier,
    graph: earlier.graph.type === 'some'
      ? some({ tasks: earlier.graph.value.tasks.map((t) => ({ ...t, load: none })) })
      : none,
    alignBarrier: new Map(),
    pinnedOutputs: new Map(),
    alignStalls: 0n,
    loadFeeds: new Map(),
  };
}

describe('dataflow-align-barrier', () => {
  it('carries runs the release before it stored into align-barrier form, and the next step carries them into this release\'s form', async () => {
    const storage = new InMemoryStorage();
    const store = storage.runStates('repo');
    const encodeEarlier = encodeBeast2For(DataflowStateWithForceTasksType);

    const running = earlierRun('running', 'running');
    const completed = earlierRun('completed', 'completed');
    const current: DataflowExecutionState = {
      ...carriedOf(earlierRun('current', 'running')),
      alignBarrier: new Map([['.inputs.sales', { vvHash: '1'.repeat(64), contentHash: '2'.repeat(64) }]]),
      pinnedOutputs: new Map([['.tasks.etl.output', { hash: '3'.repeat(64), versions: new Map([['.inputs.sales', '1'.repeat(64)]]) }]]),
      alignStalls: 2n,
    };
    const corrupt = carriedOf(earlierRun('corrupt', 'failed'));

    for (const state of [carriedOf(running), carriedOf(completed), current, corrupt]) {
      await store.create(state);
    }
    const stored = async (workspace: string) => {
      const found = (await store.readStored('repo')).find((s) => s.workspace === workspace);
      assert.ok(found !== undefined, `the store holds ${workspace}`);
      return found;
    };

    await (await stored('running')).replace(encodeEarlier(running));
    await (await stored('completed')).replace(encodeEarlier(completed));
    await (await stored('corrupt')).replace(new TextEncoder().encode('not a run'));
    const currentBytes = new Uint8Array((await stored('current')).bytes);

    await assert.rejects(store.read('repo', 'running', running.id), /written by e3 1\.0\.122/, 'before the upgrade, the earlier run does not read');

    assert.equal(await dataflowAlignBarrier.apply(storage, 'repo', null, Date.now() + 60_000), null, 'a part with time to spare does the step whole');

    const sameAlign = equalFor(DataflowStateWithAlignBarrierType);
    for (const earlier of [running, completed]) {
      const afterAlign = await stored(earlier.workspace);
      assert.ok(sameAlign(decodeBeast2For(DataflowStateWithAlignBarrierType)(afterAlign.bytes), {
        ...earlier, alignBarrier: new Map(), pinnedOutputs: new Map(), alignStalls: 0n,
      }), 'stored in align-barrier\'s form');
    }

    assert.equal(await dataflowGraphLoads.apply(storage, 'repo', null, Date.now() + 60_000), null, 'the next step, whole');

    const same = equalFor(DataflowExecutionStateType);
    const print = printFor(DataflowExecutionStateType);
    for (const earlier of [running, completed]) {
      const read = await store.read('repo', earlier.workspace, earlier.id);
      const expected = carriedOf(earlier);
      assert.ok(read !== null && same(read, expected),
        `the ${earlier.workspace} run reads as it was: ${read === null ? 'none' : print(read)}`);
      const rewritten = await stored(earlier.workspace);
      assert.ok(same(decodeDataflowExecutionState(rewritten.bytes), expected), 'stored in this release\'s form');
    }
    assert.deepEqual(new Uint8Array((await stored('current')).bytes), currentBytes, 'a run already in this form is left as it is');
    assert.deepEqual(new Uint8Array((await stored('corrupt')).bytes), new TextEncoder().encode('not a run'), 'corrupt bytes are left as they are');
  });
});
