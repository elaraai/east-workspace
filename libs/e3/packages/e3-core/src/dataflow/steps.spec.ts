/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Unit tests for dataflow step functions.
 *
 * Tests the individual step functions used by the orchestrator,
 * using inline graph and state construction.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import { some, none, variant, StringType, encodeBeast2For } from '@elaraai/east';
import { E3_RELEASE, dataflowForce, type DataflowForce, type TreePath, type Structure } from '@elaraai/e3-types';
import {
  checkDataflowStart,
  stepInvalidateTasks,
  stepDetectInputChanges,
  stepCheckVersionConsistency,
  stepTaskResultStale,
  stepYield,
  stepTaskSplit,
  stepTaskMergeStarted,
  stepTaskMergeCompleted,
  stepTaskCompleted,
  stepTaskFailed,
  stepTaskForced,
  stepTasksWaiting,
  stepIsComplete,
  stepFinalize,
  stepPrepareTaskAtomic,
  stepTryForwardCache,
  stepApplyTreeUpdate,
  stepIsWorkspaceRegression,
  stepEngageAlignBarrier,
  stepClearAlignBarrierIfSatisfied,
  stepFlushAndClearAlignBarrier,
  waitingTasks,
} from './steps.js';
import { InMemoryStorage } from '../storage/in-memory/InMemoryStorage.js';
import { inputsHash } from '../executions.js';
import { DataflowError, TaskNotFoundError } from '../errors.js';
import * as root from '../index.js';
import * as portable from '../portable.js';
import type { DataflowExecutionState, TaskState, Mutable } from './types.js';
import type { DataflowGraph } from '../dataflow.js';
import { createTestRepo, removeTestRepo, writableStrings } from '../test-helpers.js';
import { LocalStorage } from '../storage/local/index.js';
import { workspaceDeploy } from '../workspaces.js';
import { workspaceSetDataset } from '../trees.js';
import { objectWrite } from '../storage/local/LocalObjectStore.js';
import {
  PackageObjectType,
  TASK_OBJECT_KIND,
  TaskObjectType,
} from '@elaraai/e3-types';
import type { StorageBackend } from '../storage/interfaces.js';
import { East, ArrayType, IRType } from '@elaraai/east';

/**
 * Create a minimal DataflowExecutionState with the given graph and tasks.
 */
function makeState(
  graph: DataflowGraph,
  tasks: Map<string, TaskState>,
  overrides?: Partial<{
    repo: string;
    workspace: string;
    taskOutputPaths: string[];
    executed: bigint;
    cached: bigint;
    force: DataflowForce;
    filter: string;
  }>,
): DataflowExecutionState {
  return {
    release: E3_RELEASE,
    id: 'test-1',
    repo: overrides?.repo ?? '/tmp/test-repo',
    workspace: overrides?.workspace ?? 'test-ws',
    startedAt: new Date(),
    force: overrides?.force ?? dataflowForce(false),
    filter: overrides?.filter === undefined ? none : some(overrides.filter),
    graph: some(graph),
    graphHash: none,
    tasks,
    executed: overrides?.executed ?? 0n,
    cached: overrides?.cached ?? 0n,
    failed: 0n,
    skipped: 0n,
    status: 'running',
    completedAt: none,
    error: none,
    versionVectors: new Map(),
    inputSnapshot: new Map(),
    taskOutputPaths: overrides?.taskOutputPaths ?? [],
    reexecuted: 0n,
    events: [],
    eventSeq: 0n,
    alignBarrier: new Map(),
    pinnedOutputs: new Map(),
    alignStalls: 0n,
    loadFeeds: new Map(),
  } as DataflowExecutionState;
}

/**
 * Create a minimal TaskState with the given status.
 */
function makeTaskState(name: string, status: TaskState['status']): TaskState {
  return {
    name,
    status,
    cached: none,
    outputHash: none,
    error: none,
    exitCode: none,
    startedAt: none,
    completedAt: none,
    duration: none,
    plan: none,
    execution: none,
  } as TaskState;
}

describe('stepYield', () => {
  const graph: DataflowGraph = {
    tasks: [
      { name: 'task-a', hash: 'hash-a', inputs: ['.input'], output: '.out_a', dependsOn: [], load: none },
      { name: 'task-b', hash: 'hash-b', inputs: ['.out_a'], output: '.out_b', dependsOn: ['task-a'], load: none },
      { name: 'task-c', hash: 'hash-c', inputs: ['.out_b'], output: '.out_c', dependsOn: ['task-b'], load: none },
    ],
  };

  it('resets in_progress and deferred tasks to pending', () => {
    const tasks = new Map<string, TaskState>();
    tasks.set('task-a', makeTaskState('task-a', 'in_progress'));
    tasks.set('task-b', makeTaskState('task-b', 'deferred'));
    tasks.set('task-c', makeTaskState('task-c', 'pending'));

    const state = makeState(graph, tasks);
    const { reset } = stepYield(state);

    assert.deepStrictEqual(reset.sort(), ['task-a', 'task-b']);
    assert.strictEqual(state.tasks.get('task-a')!.status, 'pending');
    assert.strictEqual(state.tasks.get('task-b')!.status, 'pending');
    assert.strictEqual(state.tasks.get('task-c')!.status, 'pending');
    // Yield is a pause, not a terminal state
    assert.strictEqual(state.status, 'running');
  });

  it('resets waiting tasks to pending too: a resumed run decides each again', () => {
    const tasks = new Map<string, TaskState>();
    tasks.set('task-a', makeTaskState('task-a', 'waiting'));
    tasks.set('task-b', makeTaskState('task-b', 'waiting'));
    tasks.set('task-c', makeTaskState('task-c', 'completed'));

    const state = makeState(graph, tasks);
    const { reset } = stepYield(state);

    assert.deepStrictEqual(reset.sort(), ['task-a', 'task-b']);
    assert.deepStrictEqual(waitingTasks(state), []);
    assert.strictEqual(state.tasks.get('task-c')!.status, 'completed');
  });

  it('leaves terminal and pending tasks untouched', () => {
    const tasks = new Map<string, TaskState>();
    tasks.set('task-a', makeTaskState('task-a', 'completed'));
    tasks.set('task-b', makeTaskState('task-b', 'failed'));
    tasks.set('task-c', makeTaskState('task-c', 'skipped'));

    const state = makeState(graph, tasks);
    const { reset } = stepYield(state);

    assert.deepStrictEqual(reset, []);
    assert.strictEqual(state.tasks.get('task-a')!.status, 'completed');
    assert.strictEqual(state.tasks.get('task-b')!.status, 'failed');
    assert.strictEqual(state.tasks.get('task-c')!.status, 'skipped');
  });

  it('is idempotent', () => {
    const tasks = new Map<string, TaskState>();
    tasks.set('task-a', makeTaskState('task-a', 'in_progress'));

    const state = makeState(graph, tasks);
    stepYield(state);
    const { reset } = stepYield(state);

    assert.deepStrictEqual(reset, []);
    assert.strictEqual(state.tasks.get('task-a')!.status, 'pending');
  });
});

describe('stepTaskForced', () => {
  const graph: DataflowGraph = {
    tasks: [
      { name: 'extract', hash: 'hash-a', inputs: ['.input'], output: '.out_a', dependsOn: [], load: none },
      { name: 'model', hash: 'hash-b', inputs: ['.out_a'], output: '.out_b', dependsOn: ['extract'], load: none },
      { name: 'report', hash: 'hash-c', inputs: ['.out_b'], output: '.out_c', dependsOn: ['model'], load: none },
    ],
  };

  /** The tasks a run that forces `force`, under `filter`, forces. */
  function forced(force: boolean | string[], filter?: string): string[] {
    const tasks = new Map(graph.tasks.map((task) => [task.name, makeTaskState(task.name, 'pending')] as const));
    const state = makeState(graph, tasks, { force: dataflowForce(force), ...(filter !== undefined && { filter }) });
    return graph.tasks.map((task) => task.name).filter((name) => stepTaskForced(state, name));
  }

  it('forces no task, every task, or the tasks named, and no other', () => {
    assert.deepStrictEqual(forced(false), []);
    assert.deepStrictEqual(forced(true), ['extract', 'model', 'report']);
    assert.deepStrictEqual(forced(['model']), ['model'], 'a named task, and not the task it depends on, nor its dependent');
    assert.deepStrictEqual(forced(['report', 'extract']), ['extract', 'report']);
    assert.deepStrictEqual(forced([]), [], 'naming none forces none');
  });

  it('forces, under a filter, the filter\'s task for every task, and the tasks named in its run set', () => {
    assert.deepStrictEqual(forced(true, 'model'), ['model'], 'the filter\'s task, and not the one it depends on');
    assert.deepStrictEqual(forced(['extract'], 'model'), ['extract'], 'a task the filter\'s task depends on');
  });
});

describe('checkDataflowStart', () => {
  const graph: DataflowGraph = {
    tasks: [
      { name: 'extract', hash: 'hash-a', inputs: ['.input'], output: '.out_a', dependsOn: [], load: none },
      { name: 'model', hash: 'hash-b', inputs: ['.out_a'], output: '.out_b', dependsOn: ['extract'], load: none },
      { name: 'report', hash: 'hash-c', inputs: ['.out_b'], output: '.out_c', dependsOn: ['model'], load: none },
    ],
  };

  it('refuses a start naming a task the graph lacks, or forcing one its filter leaves out, and lets any other through', () => {
    const notFound = (task: string) => (err: unknown) => err instanceof TaskNotFoundError && err.task === task;
    assert.throws(() => checkDataflowStart(graph, { filter: 'forecast' }), notFound('forecast'));
    assert.throws(() => checkDataflowStart(graph, { force: ['model', 'forecast'] }), notFound('forecast'));
    assert.throws(() => checkDataflowStart(graph, { force: ['report'], filter: 'model' }), (err: unknown) => err instanceof DataflowError
      && err.message === 'the run forces \'report\', which the filter \'model\' leaves out: a filtered run runs \'model\' and the tasks it depends on, and no other');
    for (const options of [{}, { force: true }, { force: ['report'] }, { force: ['extract'], filter: 'model' }, { filter: 'report' }]) {
      assert.doesNotThrow(() => checkDataflowStart(graph, options), JSON.stringify(options));
    }
  });

  it('is the check every entry exports, which a start makes', () => {
    assert.strictEqual(root.checkDataflowStart, checkDataflowStart);
    assert.strictEqual(portable.checkDataflowStart, checkDataflowStart);
  });
});

describe('tasks waiting on an unassigned input', () => {
  // input → a → b → c, b reading another input too; d reads that input alone
  const graph: DataflowGraph = {
    tasks: [
      { name: 'a', hash: 'hash-a', inputs: ['.input'], output: '.out_a', dependsOn: [], load: none },
      { name: 'b', hash: 'hash-b', inputs: ['.out_a', '.other'], output: '.out_b', dependsOn: ['a'], load: none },
      { name: 'c', hash: 'hash-c', inputs: ['.out_b'], output: '.out_c', dependsOn: ['b'], load: none },
      { name: 'd', hash: 'hash-d', inputs: ['.other'], output: '.out_d', dependsOn: [], load: none },
    ],
  };
  /** Every task pending, under `filter` when given. */
  const pending = (filter?: string): DataflowExecutionState => makeState(
    graph,
    new Map(graph.tasks.map((task) => [task.name, makeTaskState(task.name, 'pending')] as const)),
    filter === undefined ? undefined : { filter },
  );
  /** Each task's status, in the state's order. */
  const statuses = (state: DataflowExecutionState): [string, string][] =>
    [...state.tasks.values()].map((task) => [task.name, task.status]);

  it('leaves the task waiting, and its dependents with it, each naming what it waits on, no other task, and no event', () => {
    const state = pending();
    const { waiting } = stepTasksWaiting(state, 'a', ['.input']);
    assert.deepStrictEqual(waiting, [
      { task: 'a', inputs: ['.input'] },
      { task: 'b', inputs: ['.out_a'] },
      { task: 'c', inputs: ['.out_b'] },
    ]);
    assert.deepStrictEqual(waitingTasks(state), ['a', 'b', 'c']);
    assert.strictEqual(state.tasks.get('d')!.status, 'pending');
    assert.deepStrictEqual(state.events, []);
  });

  it('leaves no dependent outside the filter\'s run set waiting', () => {
    const state = pending('b');
    const { waiting } = stepTasksWaiting(state, 'a', ['.input']);
    assert.deepStrictEqual(waiting.map((each) => each.task), ['a', 'b']);
    assert.strictEqual(state.tasks.get('c')!.status, 'pending', 'outside the run set, as it was');
  });

  it('ends the run with them: complete once the rest has run, and finalized completed, counting them', () => {
    const state = pending();
    stepTasksWaiting(state, 'a', ['.input']);
    assert.strictEqual(stepIsComplete(state), false, 'd has yet to run');
    (state.tasks.get('d') as Mutable<TaskState>).status = 'completed';
    assert.strictEqual(stepIsComplete(state), true);
    const { result } = stepFinalize(state);
    assert.deepStrictEqual([result.success, result.waiting, result.failed, result.skipped], [true, 3, 0, 0]);
    assert.strictEqual(state.status, 'completed');
  });

  it('decides them again as an input is assigned, unless a task they read still waits', () => {
    const state = pending();
    stepTasksWaiting(state, 'a', ['.input']);
    stepTasksWaiting(state, 'd', ['.other']);
    // `.other` assigned: d is decided again; b reads it too, but still waits
    // on a, and c on b
    const { invalidated } = stepInvalidateTasks(state, [{ path: '.other' }]);
    assert.deepStrictEqual(invalidated, [], 'none had run');
    assert.deepStrictEqual(statuses(state), [['a', 'waiting'], ['b', 'waiting'], ['c', 'waiting'], ['d', 'pending']]);
    // `.input` assigned: a, and b and c after it, are decided again
    stepInvalidateTasks(state, [{ path: '.input' }]);
    assert.deepStrictEqual(waitingTasks(state), []);
  });

  it('decides a waiting dependent again as the task it waited on completes, unless another it reads still waits', () => {
    const state = pending();
    stepTasksWaiting(state, 'a', ['.input']);
    // `.input` assigned and a run, as the loop runs it once decided again
    (state.tasks.get('a') as Mutable<TaskState>).status = 'in_progress';
    const { result } = stepTaskCompleted(state, 'a', 'out-a', false, 10, { inputsHash: 'inputs-a', executionId: 'execution-a' });
    assert.deepStrictEqual(result.newlyReady, ['b', 'd'], 'b, decided again, and d, which reads the other input alone');
    assert.deepStrictEqual(statuses(state), [['a', 'completed'], ['b', 'ready'], ['c', 'waiting'], ['d', 'ready']],
      'c waits on b still');
  });

  it('is the step every entry exports', () => {
    assert.strictEqual(root.stepTasksWaiting, stepTasksWaiting);
    assert.strictEqual(portable.stepTasksWaiting, stepTasksWaiting);
    assert.strictEqual(root.waitingTasks, waitingTasks);
    assert.strictEqual(portable.waitingTasks, waitingTasks);
  });
});

describe('split task stages', () => {
  const graph: DataflowGraph = {
    tasks: [
      { name: 'task-a', hash: 'hash-a', inputs: ['.input'], output: '.out_a', dependsOn: [], load: none },
      { name: 'task-b', hash: 'hash-b', inputs: ['.input'], output: '.out_b', dependsOn: [], load: none },
    ],
  };

  it('names each stage\'s plan in the task\'s state, and records the stages on the timeline', () => {
    const tasks = new Map<string, TaskState>();
    tasks.set('task-a', makeTaskState('task-a', 'in_progress'));
    const state = makeState(graph, tasks);

    stepTaskSplit(state, 'task-a', 'plan-pieces', 12);
    assert.deepStrictEqual(state.tasks.get('task-a')!.plan, some('plan-pieces'));
    stepTaskMergeStarted(state, 'task-a', 'plan-level-1', 1, 2, 3);
    assert.deepStrictEqual(state.tasks.get('task-a')!.plan, some('plan-level-1'));
    stepTaskMergeCompleted(state, 'task-a', 1, 2);

    assert.deepStrictEqual(state.events.map((event) => event.type), ['task_split', 'task_merge_started', 'task_merge_completed']);
    assert.deepStrictEqual(state.events.map((event) => event.value.seq), [1n, 2n, 3n]);
    const [split, started, completed] = state.events;
    assert.ok(split?.type === 'task_split' && started?.type === 'task_merge_started' && completed?.type === 'task_merge_completed');
    assert.strictEqual(split.value.pieces, 12n);
    assert.deepStrictEqual([started.value.level, started.value.levels, started.value.units], [1n, 2n, 3n]);
    assert.deepStrictEqual([completed.value.level, completed.value.levels], [1n, 2n]);
  });

  it('keeps the plan across a yield, and clears it when the task ends, recording the execution it completed with', () => {
    const tasks = new Map<string, TaskState>();
    tasks.set('task-a', makeTaskState('task-a', 'in_progress'));
    tasks.set('task-b', makeTaskState('task-b', 'in_progress'));
    const state = makeState(graph, tasks);
    stepTaskSplit(state, 'task-a', 'plan-a', 4);
    stepTaskSplit(state, 'task-b', 'plan-b', 4);

    stepYield(state);
    assert.strictEqual(state.tasks.get('task-a')!.status, 'pending');
    assert.deepStrictEqual(state.tasks.get('task-a')!.plan, some('plan-a'));

    stepTaskCompleted(state, 'task-a', 'output-a', false, 10, { inputsHash: 'inputs-a', executionId: 'execution-a' });
    stepTaskFailed(state, 'task-b', 'Piece 1 of 4 failed', 1, 10);
    assert.deepStrictEqual(state.tasks.get('task-a')!.plan, none);
    assert.deepStrictEqual(state.tasks.get('task-b')!.plan, none);
    assert.deepStrictEqual(state.tasks.get('task-a')!.execution, some({ inputsHash: 'inputs-a', executionId: 'execution-a' }));
    assert.deepStrictEqual(state.tasks.get('task-b')!.execution, none);
  });
});

describe('stepInvalidateTasks', () => {
  it('does not invalidate failed tasks', () => {
    const graph: DataflowGraph = {
      tasks: [
        { name: 'task-a', hash: 'hash-a', inputs: ['.input'], output: '.output', dependsOn: [], load: none },
      ],
    };

    const tasks = new Map<string, TaskState>();
    tasks.set('task-a', makeTaskState('task-a', 'failed'));

    const state = makeState(graph, tasks);

    const { invalidated } = stepInvalidateTasks(state, [{ path: '.input' }]);

    assert.deepStrictEqual(invalidated, []);
    assert.strictEqual(state.tasks.get('task-a')!.status, 'failed');
  });

  it('resets completed tasks to pending, forgetting the execution each completed with', () => {
    const graph: DataflowGraph = {
      tasks: [
        { name: 'task-a', hash: 'hash-a', inputs: ['.input'], output: '.output', dependsOn: [], load: none },
      ],
    };

    const tasks = new Map<string, TaskState>();
    const completedTask = makeTaskState('task-a', 'completed');
    // Mark as executed (not cached) so the counter decrement path is exercised
    (completedTask as Mutable<TaskState>).cached = some(false);
    (completedTask as Mutable<TaskState>).outputHash = some('old-output');
    (completedTask as Mutable<TaskState>).execution = some({ inputsHash: 'old-inputs', executionId: 'old-execution' });
    tasks.set('task-a', completedTask);

    const state = makeState(graph, tasks, { executed: 1n });

    const { invalidated } = stepInvalidateTasks(state, [{ path: '.input' }]);

    assert.deepStrictEqual(invalidated, ['task-a']);
    assert.strictEqual(state.tasks.get('task-a')!.status, 'pending');
    assert.deepStrictEqual(state.tasks.get('task-a')!.execution, none);
    assert.strictEqual(state.executed, 0n);
  });

  it('resets deferred tasks to pending without counting as invalidated', () => {
    const graph: DataflowGraph = {
      tasks: [
        { name: 'task-a', hash: 'hash-a', inputs: ['.input'], output: '.output', dependsOn: [], load: none },
      ],
    };

    const tasks = new Map<string, TaskState>();
    tasks.set('task-a', makeTaskState('task-a', 'deferred'));

    const state = makeState(graph, tasks);

    const { invalidated } = stepInvalidateTasks(state, [{ path: '.input' }]);

    assert.deepStrictEqual(invalidated, []);
    assert.strictEqual(state.tasks.get('task-a')!.status, 'pending');
  });

  it('does not invalidate skipped tasks', () => {
    const graph: DataflowGraph = {
      tasks: [
        { name: 'task-a', hash: 'hash-a', inputs: ['.input'], output: '.output', dependsOn: [], load: none },
      ],
    };

    const tasks = new Map<string, TaskState>();
    tasks.set('task-a', makeTaskState('task-a', 'skipped'));

    const state = makeState(graph, tasks);

    const { invalidated } = stepInvalidateTasks(state, [{ path: '.input' }]);

    assert.deepStrictEqual(invalidated, []);
    assert.strictEqual(state.tasks.get('task-a')!.status, 'skipped');
  });

  it('does not invalidate pending tasks', () => {
    const graph: DataflowGraph = {
      tasks: [
        { name: 'task-a', hash: 'hash-a', inputs: ['.input'], output: '.output', dependsOn: [], load: none },
      ],
    };

    const tasks = new Map<string, TaskState>();
    tasks.set('task-a', makeTaskState('task-a', 'pending'));

    const state = makeState(graph, tasks);

    const { invalidated } = stepInvalidateTasks(state, [{ path: '.input' }]);

    assert.deepStrictEqual(invalidated, []);
    assert.strictEqual(state.tasks.get('task-a')!.status, 'pending');
  });

  it('does not invalidate in-progress tasks', () => {
    const graph: DataflowGraph = {
      tasks: [
        { name: 'task-a', hash: 'hash-a', inputs: ['.input'], output: '.output', dependsOn: [], load: none },
      ],
    };

    const tasks = new Map<string, TaskState>();
    tasks.set('task-a', makeTaskState('task-a', 'in_progress'));

    const state = makeState(graph, tasks);

    const { invalidated } = stepInvalidateTasks(state, [{ path: '.input' }]);

    assert.deepStrictEqual(invalidated, []);
    assert.strictEqual(state.tasks.get('task-a')!.status, 'in_progress');
  });

  it('decrements cached counter when invalidating cached task', () => {
    const graph: DataflowGraph = {
      tasks: [
        { name: 'task-a', hash: 'hash-a', inputs: ['.input'], output: '.output', dependsOn: [], load: none },
      ],
    };

    const tasks = new Map<string, TaskState>();
    const completedTask = makeTaskState('task-a', 'completed');
    (completedTask as Mutable<TaskState>).cached = some(true);
    (completedTask as Mutable<TaskState>).outputHash = some('old-output');
    tasks.set('task-a', completedTask);

    const state = makeState(graph, tasks, { cached: 1n, executed: 1n });

    const { invalidated } = stepInvalidateTasks(state, [{ path: '.input' }]);

    assert.deepStrictEqual(invalidated, ['task-a']);
    assert.strictEqual(state.tasks.get('task-a')!.status, 'pending');
    assert.strictEqual(state.cached, 0n);
    // executed counter should not be decremented for cached tasks
    assert.strictEqual(state.executed, 1n);
  });
});

describe('stepDetectInputChanges', () => {
  let testRepo: string;
  let storage: StorageBackend;

  beforeEach(() => {
    testRepo = createTestRepo();
    storage = new LocalStorage();
  });

  afterEach(() => {
    removeTestRepo(testRepo);
  });

  async function createCommandIr(repoPath: string, parts: string[]): Promise<string> {
    const commandFn = East.function(
      [ArrayType(StringType), StringType],
      ArrayType(StringType),
      ($, inputs, output) => {
        const result: (string | ReturnType<typeof inputs.get>)[] = [];
        for (const part of parts) {
          if (part === '{input}' || part === '{input0}') {
            result.push(inputs.get(0n));
          } else if (part === '{output}') {
            result.push(output);
          } else {
            result.push(part);
          }
        }
        return result;
      }
    );
    const ir = commandFn.toIR().ir;
    const encoder = encodeBeast2For(IRType);
    return objectWrite(repoPath, encoder(ir));
  }

  async function createPackageWithTasks(
    repoPath: string,
    tasks: Array<{
      name: string;
      command: string[];
      inputs: TreePath[];
      output: TreePath;
    }>,
    structure: Structure,
  ): Promise<Map<string, string>> {
    const taskEncoder = encodeBeast2For(TaskObjectType);
    const tasksMap = new Map<string, string>();

    for (const t of tasks) {
      const commandIrHash = await createCommandIr(repoPath, t.command);
      const taskObj = {
        kind: TASK_OBJECT_KIND,
        body: variant('command', { commandIr: commandIrHash }),
        runner: variant('custom', { command: [] }),
        inputs: t.inputs.map((path) => ({ path, index: none, source: none, partition: none })),
        output: { path: t.output, kind: variant('value', null) },
        role: variant('data', null),
        environment: none,
      };
      const taskHash = await objectWrite(repoPath, taskEncoder(taskObj));
      tasksMap.set(t.name, taskHash);
    }

    const pkgEncoder = encodeBeast2For(PackageObjectType);
    const pkgObj = {
      data: {
        structure,
        refs: new Map(),
      },
      tasks: tasksMap,
      functions: new Map(),
      records: new Map(), sources: new Map(),
    };
    const pkgHash = await objectWrite(repoPath, pkgEncoder(pkgObj));
    await storage.refs.packageWrite(repoPath, 'test', '1.0.0', pkgHash);

    return tasksMap;
  }

  it('uses cached structure when provided', async () => {
    const structure = writableStrings(['input', 'output']);

    const inputPath: TreePath = [variant('field', 'input')];
    const outputPath: TreePath = [variant('field', 'output')];

    await createPackageWithTasks(
      testRepo,
      [{ name: 'task-a', command: ['echo'], inputs: [inputPath], output: outputPath }],
      structure,
    );
    await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
    await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'test', StringType);

    // Build a minimal state that mirrors what stepInitialize would produce
    const graph: DataflowGraph = {
      tasks: [
        { name: 'task-a', hash: 'hash-a', inputs: ['.input'], output: '.output', dependsOn: [], load: none },
      ],
    };
    const tasks = new Map<string, TaskState>();
    tasks.set('task-a', makeTaskState('task-a', 'pending'));

    const state = makeState(graph, tasks, {
      repo: testRepo,
      workspace: 'test-ws',
      taskOutputPaths: ['.output'],
    });
    state.inputSnapshot.set('.input', 'initial-hash');

    // Call without cached structure (reads from storage)
    const result1 = await stepDetectInputChanges(storage, state);

    // Reset snapshot to same value
    state.inputSnapshot.set('.input', 'initial-hash');

    // Call with cached structure (should produce the same results)
    const result2 = await stepDetectInputChanges(storage, state, structure);

    assert.ok(result1.changes.length > 0, 'Expected at least one change detected');
    assert.strictEqual(result1.changes.length, result2.changes.length);
    assert.strictEqual(result1.changes[0]!.path, result2.changes[0]!.path);
    assert.strictEqual(result1.changes[0]!.newHash, result2.changes[0]!.newHash);
  });
});

describe('stepCheckVersionConsistency', () => {
  it('returns consistent for non-conflicting version vectors', () => {
    const graph: DataflowGraph = {
      tasks: [
        { name: 'task-a', hash: 'hash-a', inputs: ['.x', '.y'], output: '.output', dependsOn: [], load: none },
      ],
    };

    const tasks = new Map<string, TaskState>();
    tasks.set('task-a', makeTaskState('task-a', 'pending'));

    const state = makeState(graph, tasks);
    // Both inputs agree on the shared key '.root'
    state.versionVectors.set('.x', new Map([
      ['.root', 'hash-1'],
    ]));
    state.versionVectors.set('.y', new Map([
      ['.root', 'hash-1'],
      ['.other', 'hash-2'],
    ]));

    const result = stepCheckVersionConsistency(state, 'task-a');

    assert.strictEqual(result.consistent, true);
    assert.ok('mergedVV' in result);
    assert.strictEqual(result.mergedVV.get('.root'), 'hash-1');
    assert.strictEqual(result.mergedVV.get('.other'), 'hash-2');
  });

  it('returns inconsistent for conflicting version vectors', () => {
    const graph: DataflowGraph = {
      tasks: [
        { name: 'task-a', hash: 'hash-a', inputs: ['.x', '.y'], output: '.output', dependsOn: [], load: none },
      ],
    };

    const tasks = new Map<string, TaskState>();
    tasks.set('task-a', makeTaskState('task-a', 'pending'));

    const state = makeState(graph, tasks);
    // Inputs disagree on '.root' — different hashes
    state.versionVectors.set('.x', new Map([
      ['.root', 'hash-1'],
    ]));
    state.versionVectors.set('.y', new Map([
      ['.root', 'hash-DIFFERENT'],
    ]));

    const result = stepCheckVersionConsistency(state, 'task-a');

    assert.strictEqual(result.consistent, false);
    assert.ok('conflictPath' in result);
    assert.strictEqual(result.conflictPath, '.root');
  });

  it('treats missing version vectors as consistent', () => {
    const graph: DataflowGraph = {
      tasks: [
        { name: 'task-a', hash: 'hash-a', inputs: ['.x', '.y'], output: '.output', dependsOn: [], load: none },
      ],
    };

    const tasks = new Map<string, TaskState>();
    tasks.set('task-a', makeTaskState('task-a', 'pending'));

    const state = makeState(graph, tasks);
    // Only set VV for one input — the other defaults to empty map
    state.versionVectors.set('.x', new Map([
      ['.root', 'hash-1'],
    ]));

    const result = stepCheckVersionConsistency(state, 'task-a');

    assert.strictEqual(result.consistent, true);
    assert.ok('mergedVV' in result);
    assert.strictEqual(result.mergedVV.get('.root'), 'hash-1');
  });

  it('throws for task not found in graph', () => {
    const graph: DataflowGraph = {
      tasks: [],
    };

    const tasks = new Map<string, TaskState>();
    const state = makeState(graph, tasks);

    assert.throws(
      () => stepCheckVersionConsistency(state, 'nonexistent'),
      { message: /nonexistent.*not found/ },
    );
  });
});

describe('stepTaskResultStale', () => {
  // input → a → c: c reads a's output; x reads two outputs
  const graph: DataflowGraph = {
    tasks: [
      { name: 'a', hash: 'hash-a', inputs: ['.input'], output: '.a_out', dependsOn: [], load: none },
      { name: 'c', hash: 'hash-c', inputs: ['.a_out'], output: '.c_out', dependsOn: ['a'], load: none },
      { name: 'x', hash: 'hash-x', inputs: ['.a_out', '.c_out'], output: '.x_out', dependsOn: ['a', 'c'], load: none },
    ],
  };

  /** A run whose snapshot holds the input at `input`, a's output carrying `aOut`. */
  function run(input: string | null, aOut: string): DataflowExecutionState {
    const state = makeState(graph, new Map(graph.tasks.map((task) => [task.name, makeTaskState(task.name, 'in_progress')] as const)));
    if (input !== null) state.inputSnapshot.set('.input', input);
    state.versionVectors.set('.a_out', new Map([['.input', aOut]]));
    return state;
  }
  const given = (hash: string) => new Map([['.input', hash]]);

  it('is fresh while the root inputs and the inputs\' version vectors are those the task was given', () => {
    assert.strictEqual(stepTaskResultStale(run('v1', 'v1'), 'c', given('v1')), false);
  });

  it('is stale once a root input the task was given has changed, though the output it read has yet to move', () => {
    assert.strictEqual(stepTaskResultStale(run('v2', 'v1'), 'c', given('v1')), true);
  });

  it('is stale once its inputs\' version vectors have moved, or no longer agree, where the snapshot holds no root they name', () => {
    assert.strictEqual(stepTaskResultStale(run(null, 'v2'), 'c', given('v1')), true, 'moved');
    assert.strictEqual(stepTaskResultStale(run(null, 'v1'), 'c', new Map([['.input', 'v1'], ['.other', 'v1']])), true, 'one fewer');
    const another = run(null, 'v1');
    another.versionVectors.set('.a_out', new Map([['.input', 'v1'], ['.other', 'v1']]));
    assert.strictEqual(stepTaskResultStale(another, 'c', given('v1')), true, 'one more');
    assert.strictEqual(stepTaskResultStale(run(null, 'v1'), 'c', given('v1')), false, 'unmoved');
    const disagreeing = run(null, 'v1');
    disagreeing.versionVectors.set('.c_out', new Map([['.input', 'v2']]));
    assert.strictEqual(stepTaskResultStale(disagreeing, 'x', given('v1')), true, 'disagreeing');
  });
});

describe('stepTaskCompleted', () => {
  // b, c → k; d reads the input alone
  const graph: DataflowGraph = {
    tasks: [
      { name: 'b', hash: 'hash-b', inputs: ['.input'], output: '.b_out', dependsOn: [], load: none },
      { name: 'c', hash: 'hash-c', inputs: ['.input'], output: '.c_out', dependsOn: [], load: none },
      { name: 'k', hash: 'hash-k', inputs: ['.b_out', '.c_out'], output: '.k_out', dependsOn: ['b', 'c'], load: none },
      { name: 'd', hash: 'hash-d', inputs: ['.input'], output: '.d_out', dependsOn: [], load: none },
    ],
  };
  const execution = { inputsHash: 'inputs-c', executionId: 'execution-c' };

  it('decides its deferred dependents again: pending, and ready once their inputs are all complete', () => {
    const state = makeState(graph, new Map([
      ['b', makeTaskState('b', 'completed')],
      ['c', makeTaskState('c', 'in_progress')],
      ['k', makeTaskState('k', 'deferred')],
      ['d', makeTaskState('d', 'deferred')],
    ]));
    const { result } = stepTaskCompleted(state, 'c', 'c-v2', false, 10, execution);
    assert.deepStrictEqual(result.newlyReady, ['k']);
    assert.strictEqual(state.tasks.get('k')!.status, 'ready');
    assert.strictEqual(state.tasks.get('d')!.status, 'deferred', 'a task that does not read the output stays deferred');
  });

  it('leaves a deferred dependent pending while another of its inputs is still to complete', () => {
    const state = makeState(graph, new Map([
      ['b', makeTaskState('b', 'in_progress')],
      ['c', makeTaskState('c', 'in_progress')],
      ['k', makeTaskState('k', 'deferred')],
      ['d', makeTaskState('d', 'completed')],
    ]));
    const { result } = stepTaskCompleted(state, 'c', 'c-v2', false, 10, execution);
    assert.deepStrictEqual(result.newlyReady, []);
    assert.strictEqual(state.tasks.get('k')!.status, 'pending');
  });

  it('uses explicit outputVV and invalidates stale completed dependents while keeping executed+cached exact', () => {
    const state = makeState(graph, new Map([
      ['b', { ...makeTaskState('b', 'completed'), cached: some(false), outputHash: some('b-v1') } as TaskState],
      ['c', makeTaskState('c', 'in_progress')],
      ['k', { ...makeTaskState('k', 'completed'), cached: some(true), outputHash: some('k-v1') } as TaskState],
      ['d', { ...makeTaskState('d', 'completed'), cached: some(false), outputHash: some('d-v1') } as TaskState],
    ]), { executed: 2n, cached: 1n });
    state.versionVectors.set('.input', new Map([['.input', 'v99']]));
    state.versionVectors.set('.b_out', new Map([['.input', 'v2']]));
    state.versionVectors.set('.k_out', new Map([['.input', 'v1']]));
    state.versionVectors.set('.d_out', new Map([['.input', 'v1']]));

    // Complete c with explicit outputVV v2 (NOT live state.versionVectors '.input' = v99!)
    const { result } = stepTaskCompleted(state, 'c', 'c-v2', false, 10, execution, undefined, new Map([['.input', 'v2']]));
    assert.deepStrictEqual(state.versionVectors.get('.c_out'), new Map([['.input', 'v2']]));
    // k was completed on v1 and disagrees with c's new v2 -> invalidated back to pending, cached decremented
    assert.strictEqual(state.tasks.get('k')!.status, 'ready', 'k invalidated to pending and made ready since b and c are both completed');
    assert.ok(result.newlyReady.includes('k'));
    assert.strictEqual(state.tasks.get('d')!.status, 'completed', 'independent task d unaffected');
    const completedCount = BigInt([...state.tasks.values()].filter((t) => t.status === 'completed').length);
    assert.strictEqual(state.executed + state.cached, completedCount, 'executed + cached === count(completed)');
  });
});

describe('forward-only cache, monotonicity guard, and coordinated alignBarrier', () => {
  const LEFT_HASH = 'a'.repeat(64);
  const RIGHT_HASH = 'b'.repeat(64);
  const JOIN_HASH = 'c'.repeat(64);
  // input -> left, right -> join
  const diamond: DataflowGraph = {
    tasks: [
      { name: 'left', hash: LEFT_HASH, inputs: ['.inputs.x'], output: '.tasks.left.output', dependsOn: [], load: none },
      { name: 'right', hash: RIGHT_HASH, inputs: ['.inputs.x'], output: '.tasks.right.output', dependsOn: [], load: none },
      { name: 'join', hash: JOIN_HASH, inputs: ['.tasks.left.output', '.tasks.right.output'], output: '.tasks.join.output', dependsOn: ['left', 'right'], load: none },
    ],
  };

  it('stepTryForwardCache advances a lagging branch only when executionGetLatest is success (never after a later failure)', async () => {
    const storage = new InMemoryStorage();
    await storage.repos.create('repo');
    const x2Hash = await storage.objects.write('repo', encodeBeast2For(StringType)('x2'));
    await storage.datasets.write('repo', 'ws', 'inputs/x', variant('value', { hash: x2Hash, versions: new Map() }));
    const rightTaskHash = await storage.objects.write('repo', encodeBeast2For(TaskObjectType)({
      kind: TASK_OBJECT_KIND,
      body: variant('command', { commandIr: '0'.repeat(64) }),
      runner: variant('custom', { command: [] }),
      inputs: [{ path: [variant('field', 'inputs'), variant('field', 'x')], index: none, source: none, partition: none }],
      output: { path: [variant('field', 'tasks'), variant('field', 'right'), variant('field', 'output')], kind: variant('value', null) },
      role: variant('data', null),
      environment: none,
    }));
    const graphWithRight: DataflowGraph = {
      tasks: diamond.tasks.map((t) => (t.name === 'right' ? { ...t, hash: rightTaskHash } : t)),
    };

    const state = makeState(graphWithRight, new Map([
      ['left', { ...makeTaskState('left', 'completed'), cached: some(false), outputHash: some('l2') } as TaskState],
      ['right', { ...makeTaskState('right', 'completed'), cached: some(false), outputHash: some('r1') } as TaskState],
      ['join', makeTaskState('join', 'pending')],
    ]), { repo: 'repo', workspace: 'ws', taskOutputPaths: ['.tasks.left.output', '.tasks.right.output', '.tasks.join.output'] });
    state.inputSnapshot.set('.inputs.x', x2Hash);
    state.versionVectors.set('.inputs.x', new Map([['.inputs.x', x2Hash]]));
    state.versionVectors.set('.tasks.left.output', new Map([['.inputs.x', x2Hash]]));
    state.versionVectors.set('.tasks.right.output', new Map([['.inputs.x', 'x1-hash']]));

    const inHash = inputsHash([x2Hash]);
    const okId = '01900000-0000-7000-8000-000000000010';
    await storage.refs.executionWrite('repo', rightTaskHash, inHash, okId, variant('success', {
      executionId: okId, inputHashes: [x2Hash], outputHash: 'r2-cached',
      startedAt: new Date(1000), completedAt: new Date(1001), peakBytes: none, plan: none, unit: false,
    }));

    const hit = await stepTryForwardCache(storage, state, 'join', '.inputs.x');
    assert.strictEqual(hit.kind, 'hit');
    if (hit.kind === 'hit') {
      assert.strictEqual(hit.producer, 'right');
      assert.strictEqual(hit.outputHash, 'r2-cached');
      assert.strictEqual(hit.outputVV.get('.inputs.x'), x2Hash);
    }

    // Now record a newer failed attempt for the exact same inputsHash:
    // stepTryForwardCache MUST NOT serve the older success (executionGetLatest === failed)!
    const failId = '01900000-0000-7000-8000-000000000020';
    await storage.refs.executionWrite('repo', rightTaskHash, inHash, failId, variant('failed', {
      executionId: failId, inputHashes: [x2Hash], startedAt: new Date(2000), completedAt: new Date(2001),
      exitCode: 1n, peakBytes: none, unit: false,
    }));
    const miss = await stepTryForwardCache(storage, state, 'join', '.inputs.x');
    assert.strictEqual(miss.kind, 'miss', 'must never serve an older success superseded by a later failure');
  });

  it('stepApplyTreeUpdate guards against workspace regression and records older aligned outputs in state.pinnedOutputs', async () => {
    const storage = new InMemoryStorage();
    await storage.repos.create('repo');
    const xLive = await storage.objects.write('repo', encodeBeast2For(StringType)('x-live'));
    const xPinned = await storage.objects.write('repo', encodeBeast2For(StringType)('x-pinned'));
    await storage.datasets.write('repo', 'ws', 'inputs/x', variant('value', { hash: xLive, versions: new Map() }));
    await storage.datasets.write('repo', 'ws', 'tasks/left/output', variant('value', {
      hash: 'left-live', versions: new Map([['.inputs.x', xLive]]),
    }));

    const state = makeState(diamond, new Map([
      ['left', makeTaskState('left', 'in_progress')],
      ['right', makeTaskState('right', 'pending')],
      ['join', makeTaskState('join', 'pending')],
    ]), { repo: 'repo', workspace: 'ws', taskOutputPaths: ['.tasks.left.output', '.tasks.right.output', '.tasks.join.output'] });
    state.alignBarrier.set('.inputs.x', { vvHash: xPinned, contentHash: xPinned });

    // Pure regression predicate
    assert.strictEqual(
      stepIsWorkspaceRegression(new Map([['.inputs.x', xLive]]), new Map([['.inputs.x', xPinned]]), new Map([['.inputs.x', xLive]])),
      true,
    );
    assert.strictEqual(
      stepIsWorkspaceRegression(new Map([['.inputs.x', xPinned]]), new Map([['.inputs.x', xLive]]), new Map([['.inputs.x', xLive]])),
      false,
    );

    const pinnedVV = new Map([['.inputs.x', xPinned]]);
    await stepApplyTreeUpdate(storage, 'repo', 'ws', '.tasks.left.output', 'left-pinned', pinnedVV, { state, pinOnRegression: true });

    // Workspace ref MUST NOT regress from left-live -> left-pinned
    const wsRef = await storage.datasets.read('repo', 'ws', 'tasks/left/output');
    assert.ok(wsRef !== null && wsRef.type === 'value');
    assert.strictEqual(wsRef.value.hash, 'left-live', 'workspace ref must remain at live version');
    // Older aligned output is held in state.pinnedOutputs for downstream barred consumers
    const pinned = state.pinnedOutputs.get('.tasks.left.output');
    assert.ok(pinned !== undefined);
    assert.strictEqual(pinned.hash, 'left-pinned');
    assert.strictEqual(pinned.versions.get('.inputs.x'), xPinned);
  });

  it('stepEngageAlignBarrier pins monotonically, hides barred root edits from stepDetectInputChanges, and clears on completion', async () => {
    const storage = new InMemoryStorage();
    await storage.repos.create('repo');
    const x1 = await storage.objects.write('repo', encodeBeast2For(StringType)('x1'));
    const x2 = await storage.objects.write('repo', encodeBeast2For(StringType)('x2'));
    await storage.datasets.write('repo', 'ws', 'inputs/x', variant('value', { hash: x1, versions: new Map() }));

    const state = makeState(diamond, new Map([
      ['left', { ...makeTaskState('left', 'completed'), cached: some(false), outputHash: some('l0') } as TaskState],
      ['right', makeTaskState('right', 'pending')],
      ['join', makeTaskState('join', 'deferred')],
    ]), { repo: 'repo', workspace: 'ws', executed: 1n, taskOutputPaths: ['.tasks.left.output', '.tasks.right.output', '.tasks.join.output'] });
    state.inputSnapshot.set('.inputs.x', x1);
    state.versionVectors.set('.tasks.left.output', new Map([['.inputs.x', 'x0']]));

    const engaged = await stepEngageAlignBarrier(storage, state, ['join']);
    assert.deepStrictEqual(engaged.pinnedRoots, ['.inputs.x']);
    assert.deepStrictEqual(engaged.invalidated, ['left'], 'stale completed task in cone invalidated');
    assert.strictEqual(state.tasks.get('join')!.status, 'pending');
    assert.strictEqual(state.alignBarrier.get('.inputs.x')?.contentHash, x1);

    const inputsStructure: Structure = variant('struct', new Map([
      ['inputs', writableStrings(['x'])],
    ]));

    // Mutate .inputs.x while barrier is active: stepDetectInputChanges MUST skip barred root
    await storage.datasets.write('repo', 'ws', 'inputs/x', variant('value', { hash: x2, versions: new Map() }));
    const detectedWhilePinned = await stepDetectInputChanges(storage, state, inputsStructure);
    assert.deepStrictEqual(detectedWhilePinned.changes, [], 'barred root edits are hidden until barrier clears');

    // Re-engaging monotonically keeps existing pinned x1 (never overwrites with x2)
    const reengaged = await stepEngageAlignBarrier(storage, state, ['join']);
    assert.deepStrictEqual(reengaged.pinnedRoots, []);
    assert.strictEqual(state.alignBarrier.get('.inputs.x')?.contentHash, x1);

    // Complete all barred tasks at x1 -> barrier clears -> x2 edit is now detected!
    for (const name of ['left', 'right', 'join'] as const) {
      (state.tasks.get(name) as Mutable<TaskState>).status = 'completed';
    }
    state.versionVectors.set('.tasks.left.output', new Map([['.inputs.x', x1]]));
    state.versionVectors.set('.tasks.right.output', new Map([['.inputs.x', x1]]));
    state.versionVectors.set('.tasks.join.output', new Map([['.inputs.x', x1]]));
    assert.strictEqual(stepClearAlignBarrierIfSatisfied(state), true);
    assert.strictEqual(state.alignBarrier.size, 0);
    assert.strictEqual(state.pinnedOutputs.size, 0);

    const detectedAfterClear = await stepDetectInputChanges(storage, state, inputsStructure);
    assert.strictEqual(detectedAfterClear.changes.length, 1);
    assert.strictEqual(detectedAfterClear.changes[0]!.path, '.inputs.x');
    assert.strictEqual(detectedAfterClear.changes[0]!.newHash, x2);
  });

  it('stepPrepareTaskAtomic returns root_moved when a previously-unassigned root becomes assigned (no livelock)', async () => {
    const storage = new InMemoryStorage();
    await storage.repos.create('repo');
    const x1 = await storage.objects.write('repo', encodeBeast2For(StringType)('x1'));
    await storage.datasets.write('repo', 'ws', 'inputs/x', variant('value', { hash: x1, versions: new Map() }));

    const state = makeState(diamond, new Map([
      ['left', makeTaskState('left', 'ready')],
      ['right', makeTaskState('right', 'ready')],
      ['join', makeTaskState('join', 'pending')],
    ]), { repo: 'repo', workspace: 'ws', taskOutputPaths: ['.tasks.left.output', '.tasks.right.output', '.tasks.join.output'] });
    // inputSnapshot deliberately omits .inputs.x (was unassigned at stepInitialize)

    const prep = await stepPrepareTaskAtomic(storage, state, 'left');
    assert.strictEqual(prep.kind, 'root_moved');
    if (prep.kind === 'root_moved') {
      assert.deepStrictEqual(prep.movedRoots, ['.inputs.x']);
    }
  });

  it('stepTryForwardCache refuses VV-vs-hash TOCTOU when a root advances concurrently in storage', async () => {
    const storage = new InMemoryStorage();
    await storage.repos.create('repo');
    const x2 = await storage.objects.write('repo', encodeBeast2For(StringType)('x2'));
    const x3 = await storage.objects.write('repo', encodeBeast2For(StringType)('x3'));
    // Storage ALREADY moved ahead to x3 while state.inputSnapshot still holds x2!
    await storage.datasets.write('repo', 'ws', 'inputs/x', variant('value', { hash: x3, versions: new Map() }));
    const rightTaskHash = await storage.objects.write('repo', encodeBeast2For(TaskObjectType)({
      kind: TASK_OBJECT_KIND,
      body: variant('command', { commandIr: '0'.repeat(64) }),
      runner: variant('custom', { command: [] }),
      inputs: [{ path: [variant('field', 'inputs'), variant('field', 'x')], index: none, source: none, partition: none }],
      output: { path: [variant('field', 'tasks'), variant('field', 'right'), variant('field', 'output')], kind: variant('value', null) },
      role: variant('data', null),
      environment: none,
    }));
    const graphWithRight: DataflowGraph = {
      tasks: diamond.tasks.map((t) => (t.name === 'right' ? { ...t, hash: rightTaskHash } : t)),
    };
    const inHash3 = inputsHash([x3]);
    const id3 = '01900000-0000-7000-8000-000000000030';
    await storage.refs.executionWrite('repo', rightTaskHash, inHash3, id3, variant('success', {
      executionId: id3, inputHashes: [x3], outputHash: 'right-v3',
      startedAt: new Date(1000), completedAt: new Date(1001), peakBytes: none, plan: none, unit: false,
    }));

    const state = makeState(graphWithRight, new Map([
      ['left', { ...makeTaskState('left', 'completed'), cached: some(false), outputHash: some('l2') } as TaskState],
      ['right', { ...makeTaskState('right', 'completed'), cached: some(false), outputHash: some('r1') } as TaskState],
      ['join', makeTaskState('join', 'pending')],
    ]), { repo: 'repo', workspace: 'ws', taskOutputPaths: ['.tasks.left.output', '.tasks.right.output', '.tasks.join.output'] });
    state.inputSnapshot.set('.inputs.x', x2);
    state.versionVectors.set('.inputs.x', new Map([['.inputs.x', x2]]));
    state.versionVectors.set('.tasks.left.output', new Map([['.inputs.x', x2]]));
    state.versionVectors.set('.tasks.right.output', new Map([['.inputs.x', 'x1']]));

    // Must return miss instead of stamping right-v3 with outputVV={'.inputs.x': x2}!
    const res = await stepTryForwardCache(storage, state, 'join', '.inputs.x');
    assert.strictEqual(res.kind, 'miss');
  });

  it('stepFlushAndClearAlignBarrier flushes pinnedOutputs back to workspace ref under root ABA revert', async () => {
    const storage = new InMemoryStorage();
    await storage.repos.create('repo');
    const x2 = await storage.objects.write('repo', encodeBeast2For(StringType)('x2'));
    const x3 = await storage.objects.write('repo', encodeBeast2For(StringType)('x3'));
    // Initially live x=x3 and workspace ref .tasks.left.output holds left@x3
    await storage.datasets.write('repo', 'ws', 'inputs/x', variant('value', { hash: x3, versions: new Map() }));
    await storage.datasets.write('repo', 'ws', 'tasks/left/output', variant('value', {
      hash: 'left-v3', versions: new Map([['.inputs.x', x3]]),
    }));

    const state = makeState(diamond, new Map([
      ['left', { ...makeTaskState('left', 'completed'), cached: some(false), outputHash: some('left-v2') } as TaskState],
      ['right', { ...makeTaskState('right', 'completed'), cached: some(false), outputHash: some('right-v2') } as TaskState],
      ['join', { ...makeTaskState('join', 'completed'), cached: some(false), outputHash: some('join-v2') } as TaskState],
    ]), { repo: 'repo', workspace: 'ws', taskOutputPaths: ['.tasks.left.output', '.tasks.right.output', '.tasks.join.output'] });
    state.alignBarrier.set('.inputs.x', { vvHash: x2, contentHash: x2 });
    state.inputSnapshot.set('.inputs.x', x2);
    state.versionVectors.set('.tasks.left.output', new Map([['.inputs.x', x2]]));
    state.versionVectors.set('.tasks.right.output', new Map([['.inputs.x', x2]]));
    state.versionVectors.set('.tasks.join.output', new Map([['.inputs.x', x2]]));

    // left finishes at barred x2 while live x=x3 -> pinned into state.pinnedOutputs
    await stepApplyTreeUpdate(storage, 'repo', 'ws', '.tasks.left.output', 'left-v2', new Map([['.inputs.x', x2]]), { state });
    assert.strictEqual(state.pinnedOutputs.get('.tasks.left.output')?.hash, 'left-v2');

    // Live root reverts back to x2 (ABA) before barrier clears
    await storage.datasets.write('repo', 'ws', 'inputs/x', variant('value', { hash: x2, versions: new Map() }));

    const cleared = await stepFlushAndClearAlignBarrier(storage, state);
    assert.strictEqual(cleared, true);
    assert.strictEqual(state.alignBarrier.size, 0);
    assert.strictEqual(state.pinnedOutputs.size, 0);
    const refAfter = await storage.datasets.read('repo', 'ws', 'tasks/left/output');
    assert.ok(refAfter !== null && refAfter.type === 'value');
    assert.strictEqual(refAfter.value.hash, 'left-v2', 'ABA revert flushes pinned left-v2 into workspace ref');
  });

  it('stepClearAlignBarrierIfSatisfied clears when a pending task is permanently blocked by a waiting dep, and stepTaskCompleted orders task_completed before task_invalidated', () => {
    const state = makeState(diamond, new Map([
      ['left', makeTaskState('left', 'waiting')],
      ['right', { ...makeTaskState('right', 'completed'), cached: some(false), outputHash: some('r1') } as TaskState],
      ['join', makeTaskState('join', 'pending')],
    ]), { taskOutputPaths: ['.tasks.left.output', '.tasks.right.output', '.tasks.join.output'] });
    state.alignBarrier.set('.inputs.x', { vvHash: 'x1', contentHash: 'x1' });
    state.versionVectors.set('.tasks.right.output', new Map([['.inputs.x', 'x1']]));

    assert.strictEqual(stepIsComplete(state), true);
    assert.strictEqual(stepClearAlignBarrierIfSatisfied(state), true, 'pending task blocked by waiting dep must not hold barrier open');

    // Event seq order in stepTaskCompleted: task_completed MUST precede downstream task_invalidated
    const state2 = makeState(diamond, new Map([
      ['left', makeTaskState('left', 'in_progress')],
      ['right', { ...makeTaskState('right', 'completed'), cached: some(false), outputHash: some('r2') } as TaskState],
      ['join', { ...makeTaskState('join', 'completed'), cached: some(false), outputHash: some('j1') } as TaskState],
    ]), { executed: 2n, taskOutputPaths: ['.tasks.left.output', '.tasks.right.output', '.tasks.join.output'] });
    state2.versionVectors.set('.tasks.right.output', new Map([['.inputs.x', 'x2']]));
    state2.versionVectors.set('.tasks.join.output', new Map([['.inputs.x', 'x1']]));
    const { event, invalidationEvents } = stepTaskCompleted(
      state2, 'left', 'l2', false, 5, { inputsHash: 'ih', executionId: 'ex' }, undefined, new Map([['.inputs.x', 'x2']]),
    );
    assert.strictEqual(invalidationEvents.length, 1);
    assert.ok(event.value.seq < invalidationEvents[0]!.value.seq, 'task_completed seq must precede downstream task_invalidated seq');
  });
});
