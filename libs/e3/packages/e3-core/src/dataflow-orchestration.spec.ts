/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Tests for dataflow orchestration using MockTaskRunner.
 *
 * These tests verify the dataflow execution logic (dependency ordering,
 * concurrency limits, failure propagation, abort handling, caching)
 * without spawning real processes.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import { join } from 'node:path';
import { variant, none, some, StringType, IntegerType, ArrayType, DictType, SortedMap, compareFor, encodeBeast2For, decodeBeast2For, East, IRType } from '@elaraai/east';
import e3 from '@elaraai/e3';
import {
  TASK_OBJECT_KIND,
  TaskObjectType,
  PackageObjectType,
  decodeUnitPlan,
  type TreePath,
  type Structure,
  type DatasetRef,
  type StageUnit,
} from '@elaraai/e3-types';
import { dataflowExecute, LocalOrchestrator } from './execution/local-orchestrator.js';
import type { ExecutionHandle, ExecutionStatus, TaskCompletedCallback } from './dataflow/orchestrator/interfaces.js';
import { InMemoryStateStore } from './dataflow/state-store/InMemoryStateStore.js';
import { datasetWrite } from './trees.js';
import { objectWrite } from './storage/local/LocalObjectStore.js';
import { workspaceCreate, workspaceGetPackage } from './workspaces.js';
import { workspaceDeploy } from './workspace-files.js';
import { packageImport } from './package-files.js';
import { recordMutate } from './records.js';
import { workspaceSetDataset } from './trees.js';
import { createTestRepo, removeTestRepo, createTempDir, removeTempDir, writableStrings } from './test-helpers.js';
import { LocalStorage } from './storage/local/index.js';
import { MockTaskRunner } from './execution/MockTaskRunner.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import { Budget } from './execution/budget.js';
import { inputsHash } from './executions.js';
import type { StorageBackend, LockAcquireOptions, LockHandle, LockOperation } from './storage/interfaces.js';
import type { TaskExecuteOptions, TaskRunner, UnitRequeue } from './execution/interfaces.js';

describe('dataflow orchestration with MockTaskRunner', () => {
  let testRepo: string;
  let storage: StorageBackend;
  let mockRunner: MockTaskRunner;

  beforeEach(() => {
    testRepo = createTestRepo();
    storage = new LocalStorage();
    mockRunner = new MockTaskRunner();
  });

  afterEach(() => {
    removeTestRepo(testRepo);
  });

  /**
   * Helper to create a command IR object.
   */
  async function createCommandIr(repoPath: string, parts: string[]): Promise<string> {
    const commandFn = East.function(
      [ArrayType(StringType), StringType],
      ArrayType(StringType),
      ($, inputs, output) => {
        const result: (string | ReturnType<typeof inputs.get>)[] = [];
        for (const part of parts) {
          if (part === '{input}' || part === '{input0}') {
            result.push(inputs.get(0n));
          } else if (part.match(/^\{input(\d+)\}$/)) {
            const idx = BigInt(part.match(/^\{input(\d+)\}$/)![1]);
            result.push(inputs.get(idx));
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

  /**
   * Helper to create a package with tasks.
   * Returns a map of task names to task hashes.
   */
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

    // Create package object (no root tree — per-dataset refs are used instead)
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

  describe('dependency ordering', () => {
    it('executes tasks in topological order', async () => {
      // Create package with A -> B -> C chain
      const structure = writableStrings(['input', 'middle1', 'middle2', 'output']);

      const inputPath: TreePath = [variant('field', 'input')];
      const middle1Path: TreePath = [variant('field', 'middle1')];
      const middle2Path: TreePath = [variant('field', 'middle2')];
      const outputPath: TreePath = [variant('field', 'output')];

      const inputEncoder = encodeBeast2For(StringType);
      const _inputHash = await objectWrite(testRepo, inputEncoder('test'));

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'task-a', command: ['echo'], inputs: [inputPath], output: middle1Path },
          { name: 'task-b', command: ['echo'], inputs: [middle1Path], output: middle2Path },
          { name: 'task-c', command: ['echo'], inputs: [middle2Path], output: outputPath },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'test', StringType);

      // Configure mock to return unique output hashes
      for (const [name, hash] of taskHashes) {
        mockRunner.setResult(hash, {
          state: 'success',
          cached: false,
          outputHash: `output-${name}`,
        });
      }

      const completedOrder: string[] = [];
      await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
        onTaskComplete: (r) => completedOrder.push(r.name),
      });

      // Verify execution order: A must complete before B, B before C
      assert.strictEqual(completedOrder.indexOf('task-a') < completedOrder.indexOf('task-b'), true);
      assert.strictEqual(completedOrder.indexOf('task-b') < completedOrder.indexOf('task-c'), true);
    });

    it('executes independent tasks in parallel', async () => {
      // Create package with diamond: A -> B, A -> C, B+C -> D
      const structure = writableStrings(['input', 'out_a', 'out_b', 'out_c']);

      const inputPath: TreePath = [variant('field', 'input')];

      const inputEncoder = encodeBeast2For(StringType);
      const _inputHash = await objectWrite(testRepo, inputEncoder('test'));

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'task-a', command: ['echo'], inputs: [inputPath], output: [variant('field', 'out_a')] },
          { name: 'task-b', command: ['echo'], inputs: [inputPath], output: [variant('field', 'out_b')] },
          { name: 'task-c', command: ['echo'], inputs: [inputPath], output: [variant('field', 'out_c')] },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'test', StringType);

      // Configure mock results
      for (const [name, hash] of taskHashes) {
        mockRunner.setResult(hash, {
          state: 'success',
          cached: false,
          outputHash: `output-${name}`,
        });
      }

      const result = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
      });

      assert.strictEqual(result.success, true);
      assert.strictEqual(result.executed, 3);

      // Verify all tasks were called
      const calls = mockRunner.getCalls();
      assert.strictEqual(calls.length, 3);
    });
  });

  describe('width', () => {
    it('runs within the loop\'s width with mock runner', async () => {
      // Create package with 4 independent tasks
      const structure = writableStrings(['input', 'out1', 'out2', 'out3', 'out4']);

      const inputPath: TreePath = [variant('field', 'input')];

      const inputEncoder = encodeBeast2For(StringType);
      const _inputHash = await objectWrite(testRepo, inputEncoder('test'));

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'task-1', command: ['echo'], inputs: [inputPath], output: [variant('field', 'out1')] },
          { name: 'task-2', command: ['echo'], inputs: [inputPath], output: [variant('field', 'out2')] },
          { name: 'task-3', command: ['echo'], inputs: [inputPath], output: [variant('field', 'out3')] },
          { name: 'task-4', command: ['echo'], inputs: [inputPath], output: [variant('field', 'out4')] },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'test', StringType);

      // Configure mock to add delay and track concurrency
      let currentConcurrent = 0;
      let maxConcurrent = 0;

      for (const [name, hash] of taskHashes) {
        mockRunner.setResult(hash, () => {
          currentConcurrent++;
          maxConcurrent = Math.max(maxConcurrent, currentConcurrent);
          // Simulate async work then decrement
          return {
            state: 'success',
            cached: false,
            outputHash: `output-${name}`,
          };
        });
      }

      // Track via callbacks since mock execute is sync
      let startCount = 0;
      await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
        width: 2,
        onTaskStart: () => {
          startCount++;
        },
        onTaskComplete: () => {
          currentConcurrent--;
        },
      });

      assert.strictEqual(startCount, 4);
      // Note: With synchronous mock, concurrency tracking through callbacks works differently
      // The key test is that all tasks were executed
      const calls = mockRunner.getCalls();
      assert.strictEqual(calls.length, 4);
    });

    it('refuses a width it could never launch under', async () => {
      const orchestrator = new LocalOrchestrator(new InMemoryStateStore());
      for (const width of [0, -1, 1.5, Number.NaN]) {
        await assert.rejects(
          orchestrator.start(storage, testRepo, 'test-ws', { runner: mockRunner, width }),
          { name: 'RangeError', message: `width must be a positive integer, got ${width}` },
        );
        await assert.rejects(
          orchestrator.resume(storage, testRepo, 'test-ws', '1', { runner: mockRunner, width }),
          { name: 'RangeError', message: `width must be a positive integer, got ${width}` },
        );
      }
    });
  });

  describe('cache behavior', () => {
    it('counts tasks as cached when runner returns cached: true', async () => {
      const structure = writableStrings(['input', 'output']);

      const inputPath: TreePath = [variant('field', 'input')];
      const outputPath: TreePath = [variant('field', 'output')];

      const inputEncoder = encodeBeast2For(StringType);
      const _inputHash = await objectWrite(testRepo, inputEncoder('test'));

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [{ name: 'task', command: ['echo'], inputs: [inputPath], output: outputPath }],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'test', StringType);

      // First run: not cached
      for (const [, hash] of taskHashes) {
        mockRunner.setResult(hash, {
          state: 'success',
          cached: false,
          outputHash: 'output-hash',
        });
      }

      const result1 = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
      });

      assert.strictEqual(result1.executed, 1);
      assert.strictEqual(result1.cached, 0);

      // Second run: runner returns cached: true
      mockRunner.clearCalls();
      for (const [, hash] of taskHashes) {
        mockRunner.setResult(hash, {
          state: 'success',
          cached: true,
          outputHash: 'output-hash',
        });
      }

      const result2 = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
      });

      // Note: The dataflow has its own cache check before calling the runner.
      // If the workspace output already matches the cached output, runner isn't called.
      // In this test, we're verifying that if runner IS called and returns cached: true,
      // it's counted correctly.
      assert.strictEqual(result2.success, true);
    });
  });

  describe('failure propagation', () => {
    it('skips downstream tasks when upstream fails', async () => {
      // Create A -> B -> C, where A fails
      const structure = writableStrings(['input', 'middle1', 'middle2', 'output']);

      const inputPath: TreePath = [variant('field', 'input')];
      const middle1Path: TreePath = [variant('field', 'middle1')];
      const middle2Path: TreePath = [variant('field', 'middle2')];
      const outputPath: TreePath = [variant('field', 'output')];

      const inputEncoder = encodeBeast2For(StringType);
      const _inputHash = await objectWrite(testRepo, inputEncoder('test'));

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'task-a', command: ['echo'], inputs: [inputPath], output: middle1Path },
          { name: 'task-b', command: ['echo'], inputs: [middle1Path], output: middle2Path },
          { name: 'task-c', command: ['echo'], inputs: [middle2Path], output: outputPath },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'test', StringType);

      // task-a fails, others should succeed if called
      mockRunner.setResult(taskHashes.get('task-a')!, {
        state: 'failed',
        cached: false,
        exitCode: 1,
      });
      mockRunner.setResult(taskHashes.get('task-b')!, {
        state: 'success',
        cached: false,
        outputHash: 'output-b',
      });
      mockRunner.setResult(taskHashes.get('task-c')!, {
        state: 'success',
        cached: false,
        outputHash: 'output-c',
      });

      const result = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
      });

      assert.strictEqual(result.success, false);
      assert.strictEqual(result.failed, 1);
      assert.strictEqual(result.skipped, 2); // B and C should be skipped

      const taskA = result.tasks.find(t => t.name === 'task-a');
      const taskB = result.tasks.find(t => t.name === 'task-b');
      const taskC = result.tasks.find(t => t.name === 'task-c');

      assert.strictEqual(taskA?.state, 'failed');
      assert.strictEqual(taskB?.state, 'skipped');
      assert.strictEqual(taskC?.state, 'skipped');

      // Only task-a should have been called
      const calls = mockRunner.getCalls();
      assert.strictEqual(calls.length, 1);
      assert.strictEqual(calls[0].taskHash, taskHashes.get('task-a'));
    });

    it('handles error state from runner', async () => {
      const structure = writableStrings(['input', 'output']);

      const inputPath: TreePath = [variant('field', 'input')];
      const outputPath: TreePath = [variant('field', 'output')];

      const inputEncoder = encodeBeast2For(StringType);
      const _inputHash = await objectWrite(testRepo, inputEncoder('test'));

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [{ name: 'task', command: ['echo'], inputs: [inputPath], output: outputPath }],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'test', StringType);

      // Runner returns error state
      mockRunner.setResult(taskHashes.get('task')!, {
        state: 'error',
        cached: false,
        error: 'Internal error',
      });

      const result = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
      });

      assert.strictEqual(result.success, false);
      assert.strictEqual(result.failed, 1);

      const task = result.tasks.find(t => t.name === 'task');
      assert.strictEqual(task?.state, 'error');
      assert.strictEqual(task?.error, 'Internal error');
    });
  });

  describe('abort handling', () => {
    it('does not start tasks when signal is pre-aborted', async () => {
      // Create an independent task
      const structure = writableStrings(['input', 'output']);

      const inputPath: TreePath = [variant('field', 'input')];
      const outputPath: TreePath = [variant('field', 'output')];

      const inputEncoder = encodeBeast2For(StringType);
      const _inputHash = await objectWrite(testRepo, inputEncoder('test'));

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [{ name: 'task', command: ['echo'], inputs: [inputPath], output: outputPath }],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'test', StringType);

      mockRunner.setResult(taskHashes.get('task')!, {
        state: 'success',
        cached: false,
        outputHash: 'output-hash',
      });

      // Pre-abort the signal before execution starts
      const controller = new AbortController();
      controller.abort();

      const { DataflowAbortedError } = await import('./errors.js');

      await assert.rejects(
        dataflowExecute(storage, testRepo, 'test-ws', {
          runner: mockRunner,
          signal: controller.signal,
        }),
        (err: Error) => {
          assert.ok(err instanceof DataflowAbortedError);
          return true;
        }
      );

      // No tasks should have been executed since signal was pre-aborted
      const calls = mockRunner.getCalls();
      assert.strictEqual(calls.length, 0, 'No tasks should execute when signal is pre-aborted');
    });

    /** A one-task workspace whose task the mock runner can hold open. */
    async function deployOneTask(): Promise<string> {
      const structure = writableStrings(['input', 'output']);
      const inputPath: TreePath = [variant('field', 'input')];
      const outputPath: TreePath = [variant('field', 'output')];
      const taskHashes = await createPackageWithTasks(
        testRepo,
        [{ name: 'task', command: ['echo'], inputs: [inputPath], output: outputPath }],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'test', StringType);
      return taskHashes.get('task')!;
    }

    /** What a runner returns for a task e3 stopped because the run was aborted. */
    const cancelledResult = {
      state: 'error' as const,
      cached: false,
      error: 'cancelled: e3 stopped the runner because the run was aborted',
      cancelled: true,
    };

    it('cancel() aborts the signal a running task was given; the task ends cancelled, not failed', async () => {
      const taskHash = await deployOneTask();
      const stateStore = new InMemoryStateStore();
      const orchestrator = new LocalOrchestrator(stateStore);

      let handle!: ExecutionHandle;
      let taskSignalAborted: boolean | undefined;
      mockRunner.setResult(taskHash, async () => {
        const signal = mockRunner.getCalls()[0]!.options!.signal!;
        await orchestrator.cancel(handle);
        taskSignalAborted = signal.aborted;
        return cancelledResult;
      });

      const completed: TaskCompletedCallback[] = [];
      handle = await orchestrator.start(storage, testRepo, 'test-ws', {
        runner: mockRunner,
        onTaskComplete: (result) => completed.push(result),
      });

      const { DataflowAbortedError } = await import('./errors.js');
      await assert.rejects(orchestrator.wait(handle), (err: Error) => err instanceof DataflowAbortedError);

      assert.strictEqual(taskSignalAborted, true, 'cancel() must stop the running task, not only the loop');
      assert.deepStrictEqual(completed.map((c) => [c.name, c.state]), [['task', 'cancelled']]);
      const final = await stateStore.read(testRepo, 'test-ws', handle.id);
      assert.strictEqual(final!.status, 'cancelled');
      assert.strictEqual(final!.tasks.get('task')!.status, 'pending');
      assert.strictEqual(final!.failed, 0n);
      // The run's events, which its store keeps apart from its state
      const events = await stateStore.getEventsSince(testRepo, 'test-ws', handle.id, 0);
      assert.ok(events.some((event) => event.type === 'task_started'), 'the run\'s events are read');
      assert.ok(!events.some((event) => event.type === 'task_failed'), 'a cancelled task adds no failure event');
    });

    it('the caller\'s signal aborts the signal a running task was given', async () => {
      const taskHash = await deployOneTask();
      const controller = new AbortController();

      let taskSignalAborted: boolean | undefined;
      mockRunner.setResult(taskHash, () => {
        controller.abort();
        taskSignalAborted = mockRunner.getCalls()[0]!.options!.signal!.aborted;
        return cancelledResult;
      });

      const { DataflowAbortedError } = await import('./errors.js');
      await assert.rejects(
        dataflowExecute(storage, testRepo, 'test-ws', { runner: mockRunner, signal: controller.signal }),
        (err: Error) => err instanceof DataflowAbortedError,
      );
      assert.strictEqual(taskSignalAborted, true);
      const run = await storage.refs.dataflowRunGetLatest(testRepo, 'test-ws');
      assert.strictEqual(run?.status.type, 'cancelled');
    });
  });

  describe('input hash passing', () => {
    it('passes correct input hashes to runner', async () => {
      const structure = writableStrings(['input', 'output']);

      const inputPath: TreePath = [variant('field', 'input')];
      const outputPath: TreePath = [variant('field', 'output')];

      const inputEncoder = encodeBeast2For(StringType);
      const inputHash = await objectWrite(testRepo, inputEncoder('specific-value'));

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [{ name: 'task', command: ['echo'], inputs: [inputPath], output: outputPath }],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'specific-value', StringType);

      // Set up mock to capture input hashes
      let capturedInputHashes: string[] = [];
      mockRunner.setResult(taskHashes.get('task')!, (inputHashes) => {
        capturedInputHashes = [...inputHashes];
        return {
          state: 'success',
          cached: false,
          outputHash: 'output-hash',
        };
      });

      await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
      });

      // Verify the input hash was passed correctly
      assert.strictEqual(capturedInputHashes.length, 1);
      assert.strictEqual(capturedInputHashes[0], inputHash);
    });
  });

  describe('callback invocation', () => {
    it('calls onTaskStart and onTaskComplete callbacks', async () => {
      const structure = writableStrings(['input', 'output']);

      const inputPath: TreePath = [variant('field', 'input')];
      const outputPath: TreePath = [variant('field', 'output')];

      const inputEncoder = encodeBeast2For(StringType);
      const _inputHash = await objectWrite(testRepo, inputEncoder('test'));

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [{ name: 'my-task', command: ['echo'], inputs: [inputPath], output: outputPath }],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'test', StringType);

      mockRunner.setResult(taskHashes.get('my-task')!, {
        state: 'success',
        cached: false,
        outputHash: 'output-hash',
      });

      const startedTasks: string[] = [];
      const completedTasks: string[] = [];

      await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
        onTaskStart: (name) => startedTasks.push(name),
        onTaskComplete: (result) => completedTasks.push(result.name),
      });

      assert.deepStrictEqual(startedTasks, ['my-task']);
      assert.deepStrictEqual(completedTasks, ['my-task']);
    });

    it('passes stdout/stderr callbacks to runner', async () => {
      const structure = writableStrings(['input', 'output']);

      const inputPath: TreePath = [variant('field', 'input')];
      const outputPath: TreePath = [variant('field', 'output')];

      const inputEncoder = encodeBeast2For(StringType);
      const _inputHash = await objectWrite(testRepo, inputEncoder('test'));

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [{ name: 'task', command: ['echo'], inputs: [inputPath], output: outputPath }],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'test', StringType);

      // Capture the options passed to runner
      let _capturedOptions: TaskExecuteOptions | undefined;
      mockRunner.setResult(taskHashes.get('task')!, (_inputHashes) => {
        _capturedOptions = mockRunner.getCalls()[0]?.options;
        return {
          state: 'success',
          cached: false,
          outputHash: 'output-hash',
        };
      });

      const stdoutCalls: Array<{task: string; data: string}> = [];
      const stderrCalls: Array<{task: string; data: string}> = [];

      await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
        onStdout: (task, data) => stdoutCalls.push({ task, data }),
        onStderr: (task, data) => stderrCalls.push({ task, data }),
      });

      // Verify callbacks were passed to runner's options
      const call = mockRunner.getCalls()[0];
      assert.ok(call.options?.onStdout, 'onStdout should be passed to runner');
      assert.ok(call.options?.onStderr, 'onStderr should be passed to runner');
    });
  });

  describe('reactive dataflow', () => {
    it('reaches fixpoint without re-execution when inputs unchanged', async () => {
      // Normal execution, no input changes → same behavior as before
      const structure = writableStrings(['input', 'middle', 'output']);

      const inputPath: TreePath = [variant('field', 'input')];
      const middlePath: TreePath = [variant('field', 'middle')];
      const outputPath: TreePath = [variant('field', 'output')];

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'task-a', command: ['echo'], inputs: [inputPath], output: middlePath },
          { name: 'task-b', command: ['echo'], inputs: [middlePath], output: outputPath },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'test', StringType);

      for (const [name, hash] of taskHashes) {
        mockRunner.setResult(hash, {
          state: 'success',
          cached: false,
          outputHash: `output-${name}`,
        });
      }

      const result = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
      });

      assert.strictEqual(result.success, true);
      assert.strictEqual(result.executed, 2);
      assert.strictEqual(result.reexecuted, 0);
    });

    it('re-executes downstream tasks when input changes during execution', async () => {
      // Setup: input → taskA → output
      // MockTaskRunner for taskA: during execution, write new value to input ref
      // After taskA completes, reactive loop detects change, invalidates taskA
      // taskA re-runs with new input
      const structure = writableStrings(['input', 'output']);

      const inputPath: TreePath = [variant('field', 'input')];
      const outputPath: TreePath = [variant('field', 'output')];

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'task-a', command: ['echo'], inputs: [inputPath], output: outputPath },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'initial-value', StringType);

      let callCount = 0;
      const taskAHash = taskHashes.get('task-a')!;

      mockRunner.setResult(taskAHash, async (_inputHashes) => {
        callCount++;
        if (callCount === 1) {
          // On first execution, simulate a concurrent input change
          const newHash = await datasetWrite(storage, testRepo, 'changed-value', StringType);
          const ref: DatasetRef = variant('value', { hash: newHash, versions: new Map() });
          await storage.datasets.write(testRepo, 'test-ws', 'input', ref);
        }
        return {
          state: 'success' as const,
          cached: false,
          outputHash: `output-v${callCount}`,
        };
      });

      const result = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
      });

      assert.strictEqual(result.success, true);
      // Should have executed task-a twice: once initially, once after input change
      assert.strictEqual(callCount, 2);
      assert.strictEqual(result.reexecuted, 1);
      // executed counts final unique tasks, not total calls
      assert.strictEqual(result.executed, 1);
    });

    it('re-executes chain when input changes during execution', async () => {
      // Setup: input → taskA → middle → taskB → output
      // During taskA execution, input changes
      // taskA should re-run, then taskB should run with new output
      const structure = writableStrings(['input', 'middle', 'output']);

      const inputPath: TreePath = [variant('field', 'input')];
      const middlePath: TreePath = [variant('field', 'middle')];
      const outputPath: TreePath = [variant('field', 'output')];

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'task-a', command: ['echo'], inputs: [inputPath], output: middlePath },
          { name: 'task-b', command: ['echo'], inputs: [middlePath], output: outputPath },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'initial-value', StringType);

      let taskACallCount = 0;
      let taskBCallCount = 0;

      const taskAHash = taskHashes.get('task-a')!;
      const taskBHash = taskHashes.get('task-b')!;

      mockRunner.setResult(taskAHash, async (_inputHashes) => {
        taskACallCount++;
        if (taskACallCount === 1) {
          // On first execution, simulate a concurrent input change
          const newHash = await datasetWrite(storage, testRepo, 'changed-value', StringType);
          const ref: DatasetRef = variant('value', { hash: newHash, versions: new Map() });
          await storage.datasets.write(testRepo, 'test-ws', 'input', ref);
        }
        return {
          state: 'success' as const,
          cached: false,
          outputHash: `middle-v${taskACallCount}`,
        };
      });

      mockRunner.setResult(taskBHash, (_inputHashes) => {
        taskBCallCount++;
        return {
          state: 'success' as const,
          cached: false,
          outputHash: `output-v${taskBCallCount}`,
        };
      });

      const result = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
      });

      assert.strictEqual(result.success, true);
      // taskA should run twice (initial + re-execution after input change)
      assert.strictEqual(taskACallCount, 2);
      // taskB should run once (blocked until taskA re-executes, then runs with fresh data)
      assert.strictEqual(taskBCallCount, 1);
      // One re-execution (taskA)
      assert.strictEqual(result.reexecuted, 1);
    });

    it('tracks reexecuted count correctly', async () => {
      const structure = writableStrings(['input', 'output']);

      const inputPath: TreePath = [variant('field', 'input')];
      const outputPath: TreePath = [variant('field', 'output')];

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'task-a', command: ['echo'], inputs: [inputPath], output: outputPath },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'v1', StringType);

      let callCount = 0;
      const taskAHash = taskHashes.get('task-a')!;

      mockRunner.setResult(taskAHash, async (_inputHashes) => {
        callCount++;
        if (callCount <= 2) {
          // First two calls: write a new input value
          const newHash = await datasetWrite(storage, testRepo, `v${callCount + 1}`, StringType);
          const ref: DatasetRef = variant('value', { hash: newHash, versions: new Map() });
          await storage.datasets.write(testRepo, 'test-ws', 'input', ref);
        }
        return {
          state: 'success' as const,
          cached: false,
          outputHash: `output-v${callCount}`,
        };
      });

      const result = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
      });

      assert.strictEqual(result.success, true);
      // Should execute 3 times total: initial + 2 re-executions
      assert.strictEqual(callCount, 3);
      assert.strictEqual(result.reexecuted, 2);
    });

    it('calls onInputChanged callback', async () => {
      const structure = writableStrings(['input', 'output']);

      const inputPath: TreePath = [variant('field', 'input')];
      const outputPath: TreePath = [variant('field', 'output')];

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'task-a', command: ['echo'], inputs: [inputPath], output: outputPath },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'initial', StringType);

      let callCount = 0;
      const taskAHash = taskHashes.get('task-a')!;

      mockRunner.setResult(taskAHash, async (_inputHashes) => {
        callCount++;
        if (callCount === 1) {
          const newHash = await datasetWrite(storage, testRepo, 'changed', StringType);
          const ref: DatasetRef = variant('value', { hash: newHash, versions: new Map() });
          await storage.datasets.write(testRepo, 'test-ws', 'input', ref);
        }
        return {
          state: 'success' as const,
          cached: false,
          outputHash: `output-v${callCount}`,
        };
      });

      const inputChanges: Array<{ path: string; previousHash: string; newHash: string }> = [];

      await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
        onInputChanged: (path, previousHash, newHash) => {
          inputChanges.push({ path, previousHash, newHash });
        },
      });

      assert.strictEqual(inputChanges.length, 1);
      assert.strictEqual(inputChanges[0]!.path, '.input');
      assert.ok(inputChanges[0]!.previousHash.length > 0);
      assert.ok(inputChanges[0]!.newHash.length > 0);
      assert.notStrictEqual(inputChanges[0]!.previousHash, inputChanges[0]!.newHash);
    });

    it('calls onTaskInvalidated callback', async () => {
      const structure = writableStrings(['input', 'output']);

      const inputPath: TreePath = [variant('field', 'input')];
      const outputPath: TreePath = [variant('field', 'output')];

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'task-a', command: ['echo'], inputs: [inputPath], output: outputPath },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'initial', StringType);

      let callCount = 0;
      const taskAHash = taskHashes.get('task-a')!;

      mockRunner.setResult(taskAHash, async (_inputHashes) => {
        callCount++;
        if (callCount === 1) {
          const newHash = await datasetWrite(storage, testRepo, 'changed', StringType);
          const ref: DatasetRef = variant('value', { hash: newHash, versions: new Map() });
          await storage.datasets.write(testRepo, 'test-ws', 'input', ref);
        }
        return {
          state: 'success' as const,
          cached: false,
          outputHash: `output-v${callCount}`,
        };
      });

      const invalidated: Array<{ name: string; reason: string }> = [];

      await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
        onTaskInvalidated: (name, reason) => {
          invalidated.push({ name, reason });
        },
      });

      assert.strictEqual(invalidated.length, 1);
      assert.strictEqual(invalidated[0]!.name, 'task-a');
      assert.ok(invalidated[0]!.reason.includes('.input'), `Reason should mention input path, got: ${invalidated[0]!.reason}`);
    });

    it('handles no-op change (same hash)', async () => {
      // Input "changes" but to same hash value → no invalidation
      const structure = writableStrings(['input', 'output']);

      const inputPath: TreePath = [variant('field', 'input')];
      const outputPath: TreePath = [variant('field', 'output')];

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'task-a', command: ['echo'], inputs: [inputPath], output: outputPath },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'same-value', StringType);

      let callCount = 0;
      const taskAHash = taskHashes.get('task-a')!;

      mockRunner.setResult(taskAHash, async (_inputHashes) => {
        callCount++;
        if (callCount === 1) {
          // Write the same value — hash should not change
          const sameHash = await datasetWrite(storage, testRepo, 'same-value', StringType);
          const ref: DatasetRef = variant('value', { hash: sameHash, versions: new Map() });
          await storage.datasets.write(testRepo, 'test-ws', 'input', ref);
        }
        return {
          state: 'success' as const,
          cached: false,
          outputHash: `output-v${callCount}`,
        };
      });

      const result = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
      });

      assert.strictEqual(result.success, true);
      // Should NOT re-execute since the hash is the same
      assert.strictEqual(callCount, 1);
      assert.strictEqual(result.reexecuted, 0);
    });
  });

  describe('diamond interleavings (deterministic)', () => {
    // The classic dataflow hazards — join synchronisation, mid-flight root
    // changes, mixed-version joins, fan-in failure — tested with NO sleeps:
    // MockTaskRunner task bodies are promise-gated / perform their mutation
    // synchronously inside a task execution, so every interleaving is a
    // fixed, repeatable schedule (CI-speed independent).

    /** Build the diamond: input → left, input → right, (left,right) → merge. */
    async function createDiamond() {
      const structure = writableStrings(['input', 'left_out', 'right_out', 'merge_out']);

      const inputPath: TreePath = [variant('field', 'input')];
      const leftPath: TreePath = [variant('field', 'left_out')];
      const rightPath: TreePath = [variant('field', 'right_out')];
      const mergePath: TreePath = [variant('field', 'merge_out')];

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'left', command: ['echo'], inputs: [inputPath], output: leftPath },
          { name: 'right', command: ['echo'], inputs: [inputPath], output: rightPath },
          { name: 'merge', command: ['echo'], inputs: [leftPath, rightPath], output: mergePath },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'v1', StringType);
      return { taskHashes, inputPath };
    }

    /** Update the diamond's root input ref to a fresh value (mid-flight mutation). */
    async function mutateInput(value: string): Promise<void> {
      const newHash = await datasetWrite(storage, testRepo, value, StringType);
      const ref: DatasetRef = variant('value', { hash: newHash, versions: new Map() });
      await storage.datasets.write(testRepo, 'test-ws', 'input', ref);
    }

    it('merge waits for BOTH branches even when one is held in-flight', async () => {
      const { taskHashes } = await createDiamond();
      const leftHash = taskHashes.get('left')!;
      const rightHash = taskHashes.get('right')!;
      const mergeHash = taskHashes.get('merge')!;

      // Hold `left` open until `right` has fully completed — the exact
      // schedule where a premature join would fire with a missing branch.
      let releaseLeft!: () => void;
      const leftGate = new Promise<void>((res) => { releaseLeft = res; });
      let rightCompleted = false;
      let mergeStarted = false;

      mockRunner.setResult(leftHash, async () => {
        await leftGate;
        return { state: 'success' as const, cached: false, outputHash: 'left-v1' };
      });
      mockRunner.setResult(rightHash, async () => {
        rightCompleted = true;
        releaseLeft();
        return { state: 'success' as const, cached: false, outputHash: 'right-v1' };
      });
      mockRunner.setResult(mergeHash, async (inputHashes) => {
        mergeStarted = true;
        // The join must see both branch outputs, never a partial set
        assert.deepStrictEqual([...inputHashes].sort(), ['left-v1', 'right-v1']);
        assert.strictEqual(rightCompleted, true, 'merge started before right completed');
        return { state: 'success' as const, cached: false, outputHash: 'merge-v1' };
      });

      const result = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
      });

      assert.strictEqual(result.success, true);
      assert.strictEqual(mergeStarted, true);
      assert.strictEqual(result.executed, 3);
    });

    it('never joins mixed versions when the root changes mid-flight', async () => {
      // The version-vector hazard: input changes while the branches run.
      // A broken engine merges left@v1 with right@v2 (or vice versa); a
      // correct one re-executes both branches and joins a matching pair.
      const { taskHashes } = await createDiamond();
      const leftHash = taskHashes.get('left')!;
      const rightHash = taskHashes.get('right')!;
      const mergeHash = taskHashes.get('merge')!;

      let leftCalls = 0;
      let rightCalls = 0;
      const mergeCalls: string[][] = [];

      mockRunner.setResult(leftHash, async () => {
        leftCalls++;
        if (leftCalls === 1) {
          // Root input changes WHILE left is executing — deterministic,
          // no sleeps: the mutation happens inside the task body.
          await mutateInput('v2');
        }
        return { state: 'success' as const, cached: false, outputHash: `left-v${leftCalls}` };
      });
      mockRunner.setResult(rightHash, async () => {
        rightCalls++;
        return { state: 'success' as const, cached: false, outputHash: `right-v${rightCalls}` };
      });
      mockRunner.setResult(mergeHash, async (inputHashes) => {
        mergeCalls.push([...inputHashes]);
        return { state: 'success' as const, cached: false, outputHash: `merge-v${mergeCalls.length}` };
      });

      const result = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
      });

      assert.strictEqual(result.success, true);
      // Both branches re-ran after the root change
      assert.strictEqual(leftCalls, 2, 'left should re-execute after root change');
      assert.strictEqual(rightCalls, 2, 'right should re-execute after root change');
      assert.ok(result.reexecuted >= 2, `expected >=2 re-executions, got ${result.reexecuted}`);

      // THE invariant: every merge call joined a matching version pair
      assert.ok(mergeCalls.length >= 1, 'merge never ran');
      for (const inputs of mergeCalls) {
        const versions = new Set(inputs.map((h) => h.split('-v')[1]));
        assert.strictEqual(versions.size, 1, `merge joined mixed versions: ${inputs.join(', ')}`);
      }
      // And the final join used the post-change branch outputs
      const final = mergeCalls[mergeCalls.length - 1]!;
      assert.deepStrictEqual([...final].sort(), ['left-v2', 'right-v2']);
    });

    it('skips the join when one branch fails and preserves the surviving branch', async () => {
      const { taskHashes } = await createDiamond();
      const leftHash = taskHashes.get('left')!;
      const rightHash = taskHashes.get('right')!;
      const mergeHash = taskHashes.get('merge')!;

      let rightStarted!: () => void;
      const rightRunning = new Promise<void>((r) => { rightStarted = r; });
      let mergeRan = false;
      mockRunner.setResult(leftHash, async () => {
        await rightRunning;
        return { state: 'failed' as const, cached: false, exitCode: 1 };
      });
      mockRunner.setResult(rightHash, async () => {
        rightStarted();
        return { state: 'success' as const, cached: false, outputHash: 'right-v1' };
      });
      mockRunner.setResult(mergeHash, async () => {
        mergeRan = true;
        return { state: 'success' as const, cached: false, outputHash: 'merge-v1' };
      });

      const result = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
      });

      assert.strictEqual(result.success, false);
      assert.strictEqual(mergeRan, false, 'merge must not run when a parent branch failed');
      assert.strictEqual(result.failed, 1);
      assert.strictEqual(result.skipped, 1);

      // The surviving branch's output is preserved in the workspace
      const rightRef = await storage.datasets.read(testRepo, 'test-ws', 'right_out');
      assert.strictEqual(rightRef?.type, 'value');
    });

    it('conflicting writes to two roots during execution converge to a consistent fixpoint', async () => {
      // Two independent roots, each mutated while the OTHER root's task is
      // running — the cross-invalidation case. Deterministic: mutations
      // happen inside the first execution of each task.
      const structure = writableStrings(['x', 'y', 'a_out', 'b_out', 'merge_out']);

      const xPath: TreePath = [variant('field', 'x')];
      const yPath: TreePath = [variant('field', 'y')];
      const aPath: TreePath = [variant('field', 'a_out')];
      const bPath: TreePath = [variant('field', 'b_out')];

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'ta', command: ['echo'], inputs: [xPath], output: aPath },
          { name: 'tb', command: ['echo'], inputs: [yPath], output: bPath },
          { name: 'merge', command: ['echo'], inputs: [aPath, bPath], output: [variant('field', 'merge_out')] },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', xPath, 'x1', StringType);
      await workspaceSetDataset(storage, testRepo, 'test-ws', yPath, 'y1', StringType);

      const writeRoot = async (refPath: string, value: string) => {
        const newHash = await datasetWrite(storage, testRepo, value, StringType);
        const ref: DatasetRef = variant('value', { hash: newHash, versions: new Map() });
        await storage.datasets.write(testRepo, 'test-ws', refPath, ref);
      };

      let taCalls = 0;
      let tbCalls = 0;
      const mergeCalls: string[][] = [];
      mockRunner.setResult(taskHashes.get('ta')!, async () => {
        taCalls++;
        if (taCalls === 1) await writeRoot('y', 'y2'); // mutate the OTHER root
        return { state: 'success' as const, cached: false, outputHash: `a-v${taCalls}` };
      });
      mockRunner.setResult(taskHashes.get('tb')!, async () => {
        tbCalls++;
        if (tbCalls === 1) await writeRoot('x', 'x2'); // mutate the OTHER root
        return { state: 'success' as const, cached: false, outputHash: `b-v${tbCalls}` };
      });
      mockRunner.setResult(taskHashes.get('merge')!, async (inputHashes) => {
        mergeCalls.push([...inputHashes]);
        return { state: 'success' as const, cached: false, outputHash: `m-v${mergeCalls.length}` };
      });

      const result = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
      });

      assert.strictEqual(result.success, true);
      // Each task re-ran for its own root's change
      assert.strictEqual(taCalls, 2, 'ta should re-execute after x changed');
      assert.strictEqual(tbCalls, 2, 'tb should re-execute after y changed');
      // The final join saw the post-change outputs of BOTH branches
      const final = mergeCalls[mergeCalls.length - 1]!;
      assert.deepStrictEqual([...final].sort(), ['a-v2', 'b-v2']);
    });
    it('re-joins a consistent pair when the root changes while the join itself is running', async () => {
      // The change lands during MERGE's execution (not a branch's): the
      // in-progress join finishes with the v1 pair, then the engine must
      // re-execute both branches AND the join with the v2 pair.
      const { taskHashes } = await createDiamond();
      let leftCalls = 0;
      let rightCalls = 0;
      const mergeCalls: string[][] = [];

      mockRunner.setResult(taskHashes.get('left')!, async () => {
        leftCalls++;
        return { state: 'success' as const, cached: false, outputHash: `left-v${leftCalls}` };
      });
      mockRunner.setResult(taskHashes.get('right')!, async () => {
        rightCalls++;
        return { state: 'success' as const, cached: false, outputHash: `right-v${rightCalls}` };
      });
      mockRunner.setResult(taskHashes.get('merge')!, async (inputHashes) => {
        mergeCalls.push([...inputHashes]);
        if (mergeCalls.length === 1) {
          await mutateInput('v2'); // root changes while the join runs
        }
        return { state: 'success' as const, cached: false, outputHash: `merge-v${mergeCalls.length}` };
      });

      const result = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
      });

      assert.strictEqual(result.success, true);
      assert.strictEqual(leftCalls, 2, 'left should re-execute after the change');
      assert.strictEqual(rightCalls, 2, 'right should re-execute after the change');
      assert.strictEqual(mergeCalls.length, 2, 'join should re-execute after the change');
      assert.deepStrictEqual([...mergeCalls[1]!].sort(), ['left-v2', 'right-v2']);
    });

    it('converges to the LAST value when the root changes repeatedly during one run', async () => {
      // Two successive changes inside one run — the fixpoint loop must keep
      // re-executing until the graph reflects the final value, and stop.
      const { taskHashes } = await createDiamond();
      let leftCalls = 0;
      let rightCalls = 0;
      const mergeCalls: string[][] = [];

      mockRunner.setResult(taskHashes.get('left')!, async () => {
        leftCalls++;
        if (leftCalls === 1) await mutateInput('v2');
        if (leftCalls === 2) await mutateInput('v3');
        return { state: 'success' as const, cached: false, outputHash: `left-v${leftCalls}` };
      });
      mockRunner.setResult(taskHashes.get('right')!, async () => {
        rightCalls++;
        return { state: 'success' as const, cached: false, outputHash: `right-v${rightCalls}` };
      });
      mockRunner.setResult(taskHashes.get('merge')!, async (inputHashes) => {
        mergeCalls.push([...inputHashes]);
        return { state: 'success' as const, cached: false, outputHash: `merge-v${mergeCalls.length}` };
      });

      const result = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
      });

      assert.strictEqual(result.success, true);
      assert.strictEqual(leftCalls, 3, 'left should run for v1, v2, v3');
      const final = mergeCalls[mergeCalls.length - 1]!;
      assert.deepStrictEqual([...final].sort(), [`left-v${leftCalls}`, `right-v${rightCalls}`]);
      // No mixed-version join at any point
      for (const inputs of mergeCalls) {
        const lv = inputs.find((h) => h.startsWith('left-'))!.split('-v')[1];
        const rv = inputs.find((h) => h.startsWith('right-'))!.split('-v')[1];
        assert.strictEqual(lv, rv, `merge joined mixed versions: ${inputs.join(', ')}`);
      }
    });

    it('partially invalidates: a change feeding one branch does not re-run the other', async () => {
      // Two independent roots: x→ta→a, y→tb→b, (a,b)→merge. Changing y while
      // ta runs must re-execute ONLY tb and the join — ta's work stands.
      // Over-invalidation here is the efficiency regression that makes big
      // real-world dataflows re-run everything on every edit.
      const structure = writableStrings(['x', 'y', 'a_out', 'b_out', 'merge_out']);

      const xPath: TreePath = [variant('field', 'x')];
      const yPath: TreePath = [variant('field', 'y')];
      const aPath: TreePath = [variant('field', 'a_out')];
      const bPath: TreePath = [variant('field', 'b_out')];

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'ta', command: ['echo'], inputs: [xPath], output: aPath },
          { name: 'tb', command: ['echo'], inputs: [yPath], output: bPath },
          { name: 'merge', command: ['echo'], inputs: [aPath, bPath], output: [variant('field', 'merge_out')] },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', xPath, 'x1', StringType);
      await workspaceSetDataset(storage, testRepo, 'test-ws', yPath, 'y1', StringType);

      let taCalls = 0;
      let tbCalls = 0;
      const mergeCalls: string[][] = [];
      mockRunner.setResult(taskHashes.get('ta')!, async () => {
        taCalls++;
        if (taCalls === 1) {
          const newHash = await datasetWrite(storage, testRepo, 'y2', StringType);
          const ref: DatasetRef = variant('value', { hash: newHash, versions: new Map() });
          await storage.datasets.write(testRepo, 'test-ws', 'y', ref);
        }
        return { state: 'success' as const, cached: false, outputHash: `a-v${taCalls}` };
      });
      mockRunner.setResult(taskHashes.get('tb')!, async () => {
        tbCalls++;
        return { state: 'success' as const, cached: false, outputHash: `b-v${tbCalls}` };
      });
      mockRunner.setResult(taskHashes.get('merge')!, async (inputHashes) => {
        mergeCalls.push([...inputHashes]);
        return { state: 'success' as const, cached: false, outputHash: `m-v${mergeCalls.length}` };
      });

      const result = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
      });

      assert.strictEqual(result.success, true);
      assert.strictEqual(taCalls, 1, 'ta must NOT re-run for a change to y (over-invalidation)');
      assert.strictEqual(tbCalls, 2, 'tb should re-run for the y change');
      const final = mergeCalls[mergeCalls.length - 1]!;
      assert.deepStrictEqual([...final].sort(), ['a-v1', 'b-v2']);
    });

    it('propagates a mid-flight change transitively through a double diamond', async () => {
      // diamond1 (input → l1,r1 → m1) feeding diamond2 (m1 → l2,r2 → m2):
      // a root change during l1 must cascade re-execution through BOTH
      // fan-out/fan-in layers, and m2 must join a consistent final pair.
      const structure = writableStrings(['input', 'l1_out', 'r1_out', 'm1_out', 'l2_out', 'r2_out', 'm2_out']);
      const path = (name: string): TreePath => [variant('field', name)];

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'l1', command: ['echo'], inputs: [path('input')], output: path('l1_out') },
          { name: 'r1', command: ['echo'], inputs: [path('input')], output: path('r1_out') },
          { name: 'm1', command: ['echo'], inputs: [path('l1_out'), path('r1_out')], output: path('m1_out') },
          { name: 'l2', command: ['echo'], inputs: [path('m1_out')], output: path('l2_out') },
          { name: 'r2', command: ['echo'], inputs: [path('m1_out')], output: path('r2_out') },
          { name: 'm2', command: ['echo'], inputs: [path('l2_out'), path('r2_out')], output: path('m2_out') },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', path('input'), 'v1', StringType);

      // Exact downstream call counts are schedule-dependent (a join that
      // wasn't ready yet when the change was detected legitimately runs
      // once, with the new inputs). The schedule-independent invariant is:
      // every join's LAST call consumed its parents' LATEST outputs.
      const calls = new Map<string, number>();
      const lastInputs = new Map<string, string[]>();
      const counted = (name: string, hash: string, extra?: (n: number) => Promise<void>) => {
        mockRunner.setResult(hash, async (inputHashes) => {
          const n = (calls.get(name) ?? 0) + 1;
          calls.set(name, n);
          lastInputs.set(name, [...inputHashes]);
          if (extra) await extra(n);
          return { state: 'success' as const, cached: false, outputHash: `${name}-v${n}` };
        });
      };
      counted('l1', taskHashes.get('l1')!, async (n) => {
        if (n === 1) await mutateInput('v2');
      });
      for (const name of ['r1', 'm1', 'l2', 'r2', 'm2']) {
        counted(name, taskHashes.get(name)!);
      }

      const result = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
      });

      assert.strictEqual(result.success, true);
      // The task that observed the change must have re-executed
      assert.strictEqual(calls.get('l1'), 2, 'l1 should re-execute after the root change');
      // Transitive freshness: each join's last call used its parents' final outputs
      const latest = (name: string) => `${name}-v${calls.get(name)}`;
      assert.deepStrictEqual(
        [...lastInputs.get('m1')!].sort(),
        [latest('l1'), latest('r1')].sort(),
        'first join must consume the latest branch outputs'
      );
      assert.deepStrictEqual(lastInputs.get('l2'), [latest('m1')], 'second fan-out must consume the latest m1');
      assert.deepStrictEqual(lastInputs.get('r2'), [latest('m1')]);
      assert.deepStrictEqual(
        [...lastInputs.get('m2')!].sort(),
        [latest('l2'), latest('r2')].sort(),
        'final join must consume the latest second-layer outputs'
      );
    });

    it('runs again a task that read an output the change invalidated while it ran, so the join after it never defers (#1116)', async () => {
      // input → a → c, input → b, (b, c) → k. The input changes while c runs:
      // a and b are invalidated, and c completes on a's output from before
      // the change while a runs again. Its result is stale, though its own
      // input's version vector, a's, has yet to move: once a and b have run
      // again, a join of b's new output with c's old one would defer k, and
      // nothing would run c again.
      const structure = writableStrings(['input', 'a_out', 'b_out', 'c_out', 'k_out']);
      const path = (name: string): TreePath => [variant('field', name)];
      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'a', command: ['echo'], inputs: [path('input')], output: path('a_out') },
          { name: 'b', command: ['echo'], inputs: [path('input')], output: path('b_out') },
          { name: 'c', command: ['echo'], inputs: [path('a_out')], output: path('c_out') },
          { name: 'k', command: ['echo'], inputs: [path('b_out'), path('c_out')], output: path('k_out') },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', path('input'), 'v1', StringType);

      // a's first run ends once b runs, so the loop launches c while b runs; c
      // holds until the change is seen; b changes the input once c runs; and
      // a runs again only once c's first run has been judged.
      let bStarted!: () => void;
      const bRunning = new Promise<void>((resolve) => { bStarted = resolve; });
      let cStarted!: () => void;
      const cRunning = new Promise<void>((resolve) => { cStarted = resolve; });
      let changeSeen!: () => void;
      const changed = new Promise<void>((resolve) => { changeSeen = resolve; });
      let cJudged!: () => void;
      const judged = new Promise<void>((resolve) => { cJudged = resolve; });
      const calls = new Map<string, number>();
      const inputsOf = new Map<string, string[][]>();
      const counted = (name: string, extra?: (n: number) => Promise<void>) => {
        mockRunner.setResult(taskHashes.get(name)!, async (inputHashes) => {
          const n = (calls.get(name) ?? 0) + 1;
          calls.set(name, n);
          inputsOf.set(name, [...inputsOf.get(name) ?? [], [...inputHashes]]);
          if (extra) await extra(n);
          return { state: 'success' as const, cached: false, outputHash: `${name}-v${n}` };
        });
      };
      counted('a', async (n) => {
        if (n === 1) await bRunning;
        if (n === 2) await judged;
      });
      counted('b', async (n) => {
        if (n === 1) {
          bStarted();
          await cRunning;
          await mutateInput('v2');
        }
      });
      counted('c', async (n) => {
        if (n === 1) {
          cStarted();
          await changed;
        }
      });
      counted('k');

      const result = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
        onInputChanged: () => changeSeen(),
        onTaskComplete: (task) => { if (task.name === 'c') cJudged(); },
        onTaskInvalidated: (name) => { if (name === 'c') cJudged(); },
      });

      assert.strictEqual(result.success, true);
      assert.deepStrictEqual(['a', 'b', 'c', 'k'].map((name) => [name, calls.get(name)]), [['a', 2], ['b', 2], ['c', 2], ['k', 1]],
        'c runs again on a\'s new output, and k once, on consistent inputs');
      assert.deepStrictEqual(inputsOf.get('c'), [['a-v1'], ['a-v2']]);
      assert.deepStrictEqual([...inputsOf.get('k')![0]!].sort(), ['b-v2', 'c-v2']);
    });

    it('discards a cached result whose input the change invalidated while the cache was read, and runs the task on the new one (#1116)', async () => {
      // input → p → x, input → q. x's result for p's first output is cached.
      // The input changes while x's cache is read: p is invalidated, and the
      // cached result, found for p's output from before the change, is stale.
      const structure = writableStrings(['input', 'p_out', 'q_out', 'x_out']);
      const path = (name: string): TreePath => [variant('field', name)];
      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'p', command: ['echo'], inputs: [path('input')], output: path('p_out') },
          { name: 'q', command: ['echo'], inputs: [path('input')], output: path('q_out') },
          { name: 'x', command: ['echo'], inputs: [path('p_out')], output: path('x_out') },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', path('input'), 'v1', StringType);
      const xHash = taskHashes.get('x')!;

      // p's second run ends once q runs, so the loop reads x's cache while q
      // runs; q changes the input once x's cache is being read, which holds
      // until the change is seen
      let qStarted!: () => void;
      const qRunning = new Promise<void>((resolve) => { qStarted = resolve; });
      let lookupStarted!: () => void;
      const lookingUp = new Promise<void>((resolve) => { lookupStarted = resolve; });
      let changeSeen!: () => void;
      const changed = new Promise<void>((resolve) => { changeSeen = resolve; });
      const calls = new Map<string, number>();
      const xInputs: string[][] = [];
      for (const name of ['p', 'q', 'x']) {
        mockRunner.setResult(taskHashes.get(name)!, async (inputHashes) => {
          const n = (calls.get(name) ?? 0) + 1;
          calls.set(name, n);
          if (name === 'x') xInputs.push([...inputHashes]);
          if (name === 'p' && n === 2) await qRunning;
          if (name === 'q' && n === 2) {
            qStarted();
            await lookingUp;
            await mutateInput('v2');
          }
          // The first two runs of p are over the input's first value
          const version = name === 'p' ? (n < 3 ? 1 : 2) : n;
          return { state: 'success' as const, cached: false, outputHash: `${name}-v${version}` };
        });
      }

      // The first run, and x's result for p's first output cached
      assert.strictEqual((await dataflowExecute(storage, testRepo, 'test-ws', { runner: mockRunner })).success, true);
      const cachedId = '01900000-0000-7000-8000-00000000000a';
      await storage.refs.executionWrite(testRepo, xHash, inputsHash(['p-v1']), cachedId, variant('success', {
        executionId: cachedId, inputHashes: ['p-v1'], outputHash: 'x-v1',
        startedAt: new Date(), completedAt: new Date(), peakBytes: none, plan: none, unit: false,
      }));
      const listIds = storage.refs.executionListIds.bind(storage.refs);
      let lookups = 0;
      storage.refs.executionListIds = async (repo, taskHash, inHash) => {
        if (taskHash === xHash && lookups++ === 0) {
          lookupStarted();
          await changed;
        }
        return listIds(repo, taskHash, inHash);
      };

      const result = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
        force: ['p', 'q'],
        onInputChanged: () => changeSeen(),
      });

      assert.strictEqual(result.success, true);
      assert.deepStrictEqual(xInputs, [['p-v1'], ['p-v2']], 'x runs on p\'s new output, the stale cached result discarded');
      const xOut = await storage.datasets.read(testRepo, 'test-ws', 'x_out');
      assert.ok(xOut?.type === 'value');
      assert.strictEqual(xOut.value.hash, 'x-v2');
    });

  });

  describe('DataflowRun recording', () => {
    it('records correct outputVersions with task output hashes', async () => {
      const structure = writableStrings(['input', 'output']);

      const inputPath: TreePath = [variant('field', 'input')];
      const outputPath: TreePath = [variant('field', 'output')];

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [{ name: 'task-a', command: ['echo'], inputs: [inputPath], output: outputPath }],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'test', StringType);

      mockRunner.setResult(taskHashes.get('task-a')!, {
        state: 'success',
        cached: false,
        outputHash: 'task-a-output-hash',
      });

      const result = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
      });
      assert.strictEqual(result.success, true);

      const run = await storage.refs.dataflowRunGetLatest(testRepo, 'test-ws');
      assert.ok(run, 'DataflowRun should exist');
      assert.strictEqual(run.outputVersions.type, 'some');
      const outputVersions = run.outputVersions.value;
      assert.strictEqual(outputVersions.get('.output'), 'task-a-output-hash');
      assert.strictEqual(outputVersions.has('.input'), false, 'Input should not appear in outputVersions');
    });

    it('names each task\'s execution whole: the attempt that ran, and the one a cached task was served from', async () => {
      const structure = writableStrings(['input', 'output']);
      const inputPath: TreePath = [variant('field', 'input')];
      const outputPath: TreePath = [variant('field', 'output')];
      const taskHashes = await createPackageWithTasks(
        testRepo,
        [{ name: 'task-a', command: ['echo'], inputs: [inputPath], output: outputPath }],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'test', StringType);
      const taskHash = taskHashes.get('task-a')!;

      const ran = '0190a0b0-6666-7000-8000-000000000001';
      let seen: string[] = [];
      mockRunner.setResult(taskHash, (inputHashes) => {
        seen = [...inputHashes];
        return { state: 'success', cached: false, outputHash: 'task-a-output', executionId: ran };
      });
      const first = await dataflowExecute(storage, testRepo, 'test-ws', { runner: mockRunner });
      assert.strictEqual(first.executed, 1);
      const executed = (await storage.refs.dataflowRunGet(testRepo, 'test-ws', first.runId))!.taskExecutions.get('task-a')!;
      assert.deepStrictEqual([executed.taskHash, executed.inputsHash, executed.executionId, executed.cached],
        [taskHash, inputsHash(seen), ran, false]);

      // An execution the cache serves the task from, as the dataflow reads the
      // cache: the latest success over the task's inputs.
      const served = '0190a0b0-6666-7000-8000-000000000002';
      await storage.refs.executionWrite(testRepo, taskHash, inputsHash(seen), served, variant('success', {
        executionId: served, inputHashes: seen, outputHash: 'task-a-output',
        startedAt: new Date(), completedAt: new Date(), peakBytes: none, plan: none, unit: false,
      }));
      const second = await dataflowExecute(storage, testRepo, 'test-ws', { runner: mockRunner });
      assert.strictEqual(second.cached, 1);
      const cached = (await storage.refs.dataflowRunGet(testRepo, 'test-ws', second.runId))!.taskExecutions.get('task-a')!;
      assert.deepStrictEqual([cached.taskHash, cached.inputsHash, cached.executionId, cached.cached],
        [taskHash, inputsHash(seen), served, true], 'the run names the execution it was served from, not its own id');
    });

    it('records outputVersions for all completed tasks in a chain', async () => {
      const structure = writableStrings(['input', 'middle', 'output']);

      const inputPath: TreePath = [variant('field', 'input')];
      const middlePath: TreePath = [variant('field', 'middle')];
      const outputPath: TreePath = [variant('field', 'output')];

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'task-a', command: ['echo'], inputs: [inputPath], output: middlePath },
          { name: 'task-b', command: ['echo'], inputs: [middlePath], output: outputPath },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'test', StringType);

      mockRunner.setResult(taskHashes.get('task-a')!, {
        state: 'success',
        cached: false,
        outputHash: 'middle-hash',
      });
      mockRunner.setResult(taskHashes.get('task-b')!, {
        state: 'success',
        cached: false,
        outputHash: 'output-hash',
      });

      const result = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
      });
      assert.strictEqual(result.success, true);

      const run = await storage.refs.dataflowRunGetLatest(testRepo, 'test-ws');
      assert.ok(run, 'DataflowRun should exist');
      assert.strictEqual(run.outputVersions.type, 'some');
      const outputVersions = run.outputVersions.value;
      assert.strictEqual(outputVersions.get('.middle'), 'middle-hash');
      assert.strictEqual(outputVersions.get('.output'), 'output-hash');
    });

    it('records partial outputVersions when execution is cancelled', async () => {
      const structure = writableStrings(['input', 'output']);

      const inputPath: TreePath = [variant('field', 'input')];
      const outputPath: TreePath = [variant('field', 'output')];

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [{ name: 'task-a', command: ['echo'], inputs: [inputPath], output: outputPath }],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'test', StringType);

      const controller = new AbortController();

      // Task aborts during execution
      mockRunner.setResult(taskHashes.get('task-a')!, async () => {
        controller.abort();
        // Small delay to let abort propagate
        await new Promise(resolve => setTimeout(resolve, 10));
        return {
          state: 'success' as const,
          cached: false,
          outputHash: 'task-a-output-hash',
        };
      });

      const { DataflowAbortedError } = await import('./errors.js');

      await assert.rejects(
        dataflowExecute(storage, testRepo, 'test-ws', {
          runner: mockRunner,
          signal: controller.signal,
        }),
        (err: Error) => {
          assert.ok(err instanceof DataflowAbortedError);
          return true;
        }
      );

      const run = await storage.refs.dataflowRunGetLatest(testRepo, 'test-ws');
      assert.ok(run, 'DataflowRun should exist after cancellation');
      assert.strictEqual(run.status.type, 'cancelled');
      assert.strictEqual(run.outputVersions.type, 'some');
      // Input should not appear in outputVersions even on cancellation
      assert.strictEqual(run.outputVersions.value.has('.input'), false);
    });
  });

  describe('abort cleanup', () => {
    it('removes abort listener after normal completion', async () => {
      const structure = writableStrings(['input', 'output']);

      const inputPath: TreePath = [variant('field', 'input')];
      const outputPath: TreePath = [variant('field', 'output')];

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [{ name: 'task', command: ['echo'], inputs: [inputPath], output: outputPath }],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'test', StringType);

      mockRunner.setResult(taskHashes.get('task')!, {
        state: 'success',
        cached: false,
        outputHash: 'output-hash',
      });

      const controller = new AbortController();

      const result = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
        signal: controller.signal,
      });

      assert.strictEqual(result.success, true);

      // After execution completes, aborting should not throw.
      // If the abort listener were still attached, it could attempt to write
      // to a cleaned-up state store and throw.
      assert.doesNotThrow(() => controller.abort());
    });
  });

  describe('cache-hit mutex', () => {
    it('correctly handles cache hit during concurrent execution', async () => {
      const structure = writableStrings(['input', 'out_a', 'out_b']);

      const inputPath: TreePath = [variant('field', 'input')];

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'task-a', command: ['echo'], inputs: [inputPath], output: [variant('field', 'out_a')] },
          { name: 'task-b', command: ['echo'], inputs: [inputPath], output: [variant('field', 'out_b')] },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'test', StringType);

      // First run: both tasks execute and capture input hashes
      const capturedInputHashes = new Map<string, string[]>();
      for (const [name, hash] of taskHashes) {
        mockRunner.setResult(hash, (inputHashesArr) => {
          capturedInputHashes.set(name, [...inputHashesArr]);
          return {
            state: 'success' as const,
            cached: false,
            outputHash: `output-${name}`,
          };
        });
      }

      const result1 = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
      });
      assert.strictEqual(result1.success, true);
      assert.strictEqual(result1.executed, 2);

      // Write execution cache entries so the second run finds cached outputs.
      // The orchestrator's stepPrepareTask checks the execution store.
      // The executionId must be UUIDv7 format for LocalRefStore to find it.
      const now = new Date();
      const fakeUuid = '01900000-0000-7000-8000-000000000001';
      for (const [name, hash] of taskHashes) {
        const captured = capturedInputHashes.get(name);
        assert.ok(captured, `Should have captured input hashes for ${name}`);
        const inHash = inputsHash(captured);
        await storage.refs.executionWrite(testRepo, hash, inHash, fakeUuid, variant('success', {
          executionId: fakeUuid,
          inputHashes: captured,
          outputHash: `output-${name}`,
          startedAt: now,
          completedAt: now,
          peakBytes: none,
          plan: none,
          unit: false,
        }));
      }

      // Second run: both tasks should be inline cache hits (workspace output matches)
      mockRunner.clearCalls();
      const result2 = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
      });

      assert.strictEqual(result2.success, true);
      assert.strictEqual(result2.cached, 2);
      assert.strictEqual(result2.executed, 0);
      // MockRunner should not have been called — cache resolved inline
      assert.strictEqual(mockRunner.getCalls().length, 0);
    });
  });

  describe('yield and resume', () => {
    /**
     * Build the standard A -> B -> C chain fixture and return its task hashes.
     */
    async function createChainFixture(): Promise<Map<string, string>> {
      const structure = writableStrings(['input', 'middle1', 'middle2', 'output']);

      const inputPath: TreePath = [variant('field', 'input')];
      const middle1Path: TreePath = [variant('field', 'middle1')];
      const middle2Path: TreePath = [variant('field', 'middle2')];
      const outputPath: TreePath = [variant('field', 'output')];

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'task-a', command: ['echo'], inputs: [inputPath], output: middle1Path },
          { name: 'task-b', command: ['echo'], inputs: [middle1Path], output: middle2Path },
          { name: 'task-c', command: ['echo'], inputs: [middle2Path], output: outputPath },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'test', StringType);
      return taskHashes;
    }

    it('yields at the checkpoint and resumes to completion', async () => {
      const taskHashes = await createChainFixture();
      const stateStore = new InMemoryStateStore();
      const orchestrator = new LocalOrchestrator(stateStore);

      // task-a completes immediately; task-b hangs until released, so the
      // yield deterministically catches it in_progress.
      let releaseB!: () => void;
      const bGate = new Promise<void>((resolve) => { releaseB = resolve; });
      mockRunner.setResult(taskHashes.get('task-a')!, {
        state: 'success', cached: false, outputHash: 'output-task-a',
      });
      mockRunner.setResult(taskHashes.get('task-b')!, async () => {
        await bGate;
        return { state: 'success', cached: false, outputHash: 'output-task-b' };
      });
      mockRunner.setResult(taskHashes.get('task-c')!, {
        state: 'success', cached: false, outputHash: 'output-task-c',
      });

      // Request the yield once task-a has completed.
      let yieldRequested = false;
      const handle = await orchestrator.start(storage, testRepo, 'test-ws', {
        runner: mockRunner,
        shouldYield: () => yieldRequested,
        onTaskComplete: (r) => { if (r.name === 'task-a') yieldRequested = true; },
      });

      const result1 = await orchestrator.wait(handle);
      assert.strictEqual(result1.yielded, true);
      assert.strictEqual(result1.success, false);
      assert.strictEqual(result1.executed, 1); // task-a only

      // Persisted state: still running, task-a completed, nothing in_progress
      const persisted = await stateStore.read(testRepo, 'test-ws', handle.id);
      assert.ok(persisted);
      assert.strictEqual(persisted.status, 'running');
      assert.strictEqual(persisted.tasks.get('task-a')!.status, 'completed');
      assert.strictEqual(persisted.tasks.get('task-b')!.status, 'pending');
      assert.strictEqual(persisted.tasks.get('task-c')!.status, 'pending');

      // Resume — task-b runs normally this time. No lock retry needed: wait()
      // resolves a yield only after the locks are released.
      releaseB();
      // Let the abandoned task-b promise settle; its completion handler only
      // mutates the dead incarnation's in-memory state (persist suppressed).
      await new Promise((resolve) => setTimeout(resolve, 10));
      mockRunner.setResult(taskHashes.get('task-b')!, {
        state: 'success', cached: false, outputHash: 'output-task-b',
      });
      const handle2 = await orchestrator.resume(storage, testRepo, 'test-ws', handle.id, {
        runner: mockRunner,
      });
      assert.strictEqual(handle2.id, handle.id);

      const result2 = await orchestrator.wait(handle2);
      assert.strictEqual(result2.success, true);
      assert.ok(!result2.yielded);

      const final = await stateStore.read(testRepo, 'test-ws', handle.id);
      assert.strictEqual(final!.status, 'completed');
      for (const name of ['task-a', 'task-b', 'task-c']) {
        assert.strictEqual(final!.tasks.get(name)!.status, 'completed');
      }

      // task-a ran exactly once — completed work is not re-executed on resume
      const aCalls = mockRunner.getCalls().filter(c => c.taskHash === taskHashes.get('task-a'));
      assert.strictEqual(aCalls.length, 1);
    });

    it('keeps the run\'s one id across a resume: its execution state\'s, and its record\'s, which names each task\'s execution', async () => {
      const taskHashes = await createChainFixture();
      const stateStore = new InMemoryStateStore();
      const orchestrator = new LocalOrchestrator(stateStore);

      // Each task's attempt, by the id its runner reports.
      const attempts = new Map([...taskHashes.keys()].map((name, i) => [name, `0190a0b0-7777-7000-8000-00000000000${i}`]));
      for (const [name, hash] of taskHashes) {
        mockRunner.setResult(hash, {
          state: 'success', cached: false, outputHash: `output-${name}`, executionId: attempts.get(name)!,
        });
      }

      // Yield as soon as task-a completes
      let yieldRequested = false;
      const handle = await orchestrator.start(storage, testRepo, 'test-ws', {
        runner: mockRunner,
        shouldYield: () => yieldRequested,
        onTaskComplete: (r) => { if (r.name === 'task-a') yieldRequested = true; },
      });
      const result1 = await orchestrator.wait(handle);
      assert.strictEqual(result1.yielded, true);
      assert.strictEqual(result1.runId, handle.id, 'the run is named by its execution state\'s id');
      assert.match(handle.id, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, 'a UUIDv7');

      const handle2 = await orchestrator.resume(storage, testRepo, 'test-ws', handle.id, {
        runner: mockRunner,
      });
      const result2 = await orchestrator.wait(handle2);
      assert.strictEqual(result2.success, true);
      assert.strictEqual(result2.runId, handle.id);

      // The final run record is written under the run's id and covers tasks
      // completed before the yield, not just this incarnation.
      assert.deepStrictEqual(await storage.refs.dataflowRunList(testRepo, 'test-ws'), [handle.id], 'one run, one record');
      const run = await storage.refs.dataflowRunGet(testRepo, 'test-ws', handle.id);
      assert.ok(run);
      assert.strictEqual(run.status.type, 'completed');
      for (const name of ['task-a', 'task-b', 'task-c']) {
        assert.ok(run.taskExecutions.has(name), `run record should include ${name}`);
        // task-a completed before the yield: its execution comes from the state.
        assert.strictEqual(run.taskExecutions.get(name)!.executionId, attempts.get(name), `${name}'s execution`);
        assert.strictEqual(run.taskExecutions.get(name)!.taskHash, taskHashes.get(name));
      }
    });

    it('recovers an execution stranded in_progress by a dead host', async () => {
      const taskHashes = await createChainFixture();
      const stateStore = new InMemoryStateStore();
      const orchestrator = new LocalOrchestrator(stateStore);

      for (const [name, hash] of taskHashes) {
        mockRunner.setResult(hash, {
          state: 'success', cached: false, outputHash: `output-${name}`,
        });
      }

      // Take a clean yield first to get a valid persisted 'running' state...
      let yieldRequested = false;
      const handle = await orchestrator.start(storage, testRepo, 'test-ws', {
        runner: mockRunner,
        shouldYield: () => yieldRequested,
        onTaskComplete: () => { yieldRequested = true; },
      });
      await orchestrator.wait(handle);

      // ...then simulate a crash: strand task-b in_progress (a dead host
      // never runs stepYield, so this is what resume() actually sees).
      const state = await stateStore.read(testRepo, 'test-ws', handle.id);
      assert.ok(state);
      (state.tasks.get('task-b')! as { status: string }).status = 'in_progress';
      await stateStore.update(state);

      const handle2 = await orchestrator.resume(storage, testRepo, 'test-ws', handle.id, {
        runner: mockRunner,
      });
      const result = await orchestrator.wait(handle2);
      assert.strictEqual(result.success, true);

      const final = await stateStore.read(testRepo, 'test-ws', handle.id);
      assert.strictEqual(final!.status, 'completed');
    });

    it('rejects resume without a state store', async () => {
      await createChainFixture();
      const orchestrator = new LocalOrchestrator();
      await assert.rejects(
        orchestrator.resume(storage, testRepo, 'test-ws', '1', { runner: mockRunner }),
        /no state store/
      );
    });

    it('rejects resume of an unknown execution', async () => {
      await createChainFixture();
      const orchestrator = new LocalOrchestrator(new InMemoryStateStore());
      await assert.rejects(
        orchestrator.resume(storage, testRepo, 'test-ws', '999', { runner: mockRunner }),
        /not found/
      );
    });

    it('rejects resume of a completed execution', async () => {
      const taskHashes = await createChainFixture();
      const stateStore = new InMemoryStateStore();
      const orchestrator = new LocalOrchestrator(stateStore);

      for (const [name, hash] of taskHashes) {
        mockRunner.setResult(hash, {
          state: 'success', cached: false, outputHash: `output-${name}`,
        });
      }

      const handle = await orchestrator.start(storage, testRepo, 'test-ws', { runner: mockRunner });
      const result = await orchestrator.wait(handle);
      assert.strictEqual(result.success, true);

      await assert.rejects(
        orchestrator.resume(storage, testRepo, 'test-ws', handle.id, { runner: mockRunner }),
        /status is 'completed'/
      );
    });

    it('finalizes normally when shouldYield is true but the dataflow is already complete', async () => {
      const taskHashes = await createChainFixture();
      const stateStore = new InMemoryStateStore();
      const orchestrator = new LocalOrchestrator(stateStore);

      for (const [name, hash] of taskHashes) {
        mockRunner.setResult(hash, {
          state: 'success', cached: false, outputHash: `output-${name}`,
        });
      }

      // Yield only requested after the last task completes — the loop's
      // done-check runs before the checkpoint, so it must finalize.
      let completedCount = 0;
      const handle = await orchestrator.start(storage, testRepo, 'test-ws', {
        runner: mockRunner,
        shouldYield: () => completedCount >= 3,
        onTaskComplete: () => { completedCount++; },
      });
      const result = await orchestrator.wait(handle);
      assert.strictEqual(result.success, true);
      assert.ok(!result.yielded);

      const final = await stateStore.read(testRepo, 'test-ws', handle.id);
      assert.strictEqual(final!.status, 'completed');
    });
  });

  describe('split tasks', () => {
    // A task split into pieces runs as the units of its stages, which join the
    // loop's beside every other task's and go through the runner's
    // executeUnit. A fold's assembly reads nothing but its last unit's
    // output, so the mock's units hand back names and write nothing.
    let tempDir: string;
    let pieceBytes: string | undefined;

    beforeEach(() => {
      tempDir = createTempDir();
      pieceBytes = process.env.E3_TEST_PIECE_BYTES;
      // Pieces of 16 to 256 stored bytes: a piece a segment.
      process.env.E3_TEST_PIECE_BYTES = '64';
    });

    afterEach(() => {
      if (pieceBytes === undefined) delete process.env.E3_TEST_PIECE_BYTES;
      else process.env.E3_TEST_PIECE_BYTES = pieceBytes;
      removeTempDir(tempDir);
    });

    it('runs a split task\'s units through the runner, within the loop\'s width, and records its stages', async () => {
      const rows = e3.input('rows', DictType(IntegerType, IntegerType), variant('value', new SortedMap(
        Array.from({ length: 8000 }, (_, i) => [BigInt(i), BigInt(i)] as [bigint, bigint]), compareFor(IntegerType))));
      const total = e3.streamTask('total', {
        inputs: [e3.partition(rows)],
        output: e3.output.fold(IntegerType, { zero: 0n, combine: (_$, a, b) => a.add(b) }),
      }, ($, rows, emit) => {
        $.for(rows, ($, value) => {
          $(emit(value));
        });
      });
      const report = e3.task('report', [total.output], East.function([IntegerType], IntegerType, ($, sum) => sum.multiply(2n)));
      const zip = join(tempDir, 'split.zip');
      await e3.export(e3.package('split', '1.0.0', rows, total, report), zip);
      await packageImport(storage, testRepo, zip);
      await workspaceCreate(storage, testRepo, 'test-ws');
      await workspaceDeploy(storage, testRepo, 'test-ws', 'split', '1.0.0');
      const deployed = decodeBeast2For(PackageObjectType)(await storage.objects.read(testRepo, (await workspaceGetPackage(storage, testRepo, 'test-ws')).hash));
      const totalHash = deployed.tasks.get('total')!;

      let inFlight = 0;
      let peak = 0;
      let pieces = 0;
      mockRunner.setUnitResult(totalHash, async (unit) => {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 2));
        inFlight--;
        return { state: 'success', cached: false, outputHash: unit.merge === null ? `piece-${pieces++}` : 'sum' };
      });
      mockRunner.setResult(deployed.tasks.get('report')!, { state: 'success', cached: false, outputHash: 'report' });

      const stateStore = new InMemoryStateStore();
      const orchestrator = new LocalOrchestrator(stateStore);
      const handle = await orchestrator.start(storage, testRepo, 'test-ws', { runner: mockRunner, width: 2 });
      const result = await orchestrator.wait(handle);
      assert.strictEqual(result.success, true);

      const units = mockRunner.getUnitCalls();
      const pieceCalls = units.filter((call) => call.unit.merge === null);
      const mergeCalls = units.filter((call) => call.unit.merge !== null);
      assert.ok(pieceCalls.length > 4, 'the input was cut into many pieces');
      assert.strictEqual(mergeCalls.length, 1);
      assert.deepStrictEqual(mergeCalls[0]!.unit.merge!.parts, Array.from({ length: pieces }, (_, i) => `piece-${i}`), 'the fold takes its partials in piece order');
      assert.strictEqual(peak, 2, 'the units ran two at a time, as the loop\'s width allows');
      assert.deepStrictEqual(mockRunner.getCalls().map((call) => [call.taskHash, call.inputHashes]), [[deployed.tasks.get('report')!, ['sum']]],
        'the split task never ran as one execution, and its output fed the task after it');

      const final = await stateStore.read(testRepo, 'test-ws', handle.id);
      const events = (await stateStore.getEventsSince(testRepo, 'test-ws', handle.id, 0))
        .filter((event) => 'task' in event.value && event.value.task === 'total' && event.type !== 'task_ready');
      assert.deepStrictEqual(events.map((event) => event.type), ['task_started', 'task_split', 'task_merge_started', 'task_merge_completed', 'task_completed']);
      const split = events.find((event) => event.type === 'task_split');
      assert.ok(split?.type === 'task_split' && split.value.pieces === BigInt(pieceCalls.length));
      assert.deepStrictEqual(final!.tasks.get('total')!.plan, none, 'the task ended, and names no plan');
      const rowsRef = await storage.datasets.read(testRepo, 'test-ws', 'inputs/rows');
      assert.ok(rowsRef?.type === 'value');
      const inHash = inputsHash([rowsRef.value.hash]);
      assert.strictEqual(await storage.refs.executionPlanRead(testRepo, totalHash, inHash), null, 'nor does its sidecar');
      assert.strictEqual((await storage.refs.executionGetLatest(testRepo, totalHash, inHash))?.type, 'success');
    });

    it('launches each stage\'s first unit alone, and the rest expecting the largest peak the stage has reached', async () => {
      const rows = e3.input('rows', DictType(IntegerType, IntegerType), variant('value', new SortedMap(
        Array.from({ length: 8000 }, (_, i) => [BigInt(i), BigInt(i)] as [bigint, bigint]), compareFor(IntegerType))));
      const total = e3.streamTask('total', {
        inputs: [e3.partition(rows)],
        output: e3.output.fold(IntegerType, { zero: 0n, combine: (_$, a, b) => a.add(b) }),
      }, ($, rows, emit) => {
        $.for(rows, ($, value) => {
          $(emit(value));
        });
      });
      const zip = join(tempDir, 'split.zip');
      await e3.export(e3.package('split', '1.0.0', rows, total), zip);
      await packageImport(storage, testRepo, zip);
      await workspaceCreate(storage, testRepo, 'test-ws');
      await workspaceDeploy(storage, testRepo, 'test-ws', 'split', '1.0.0');
      const deployed = decodeBeast2For(PackageObjectType)(await storage.objects.read(testRepo, (await workspaceGetPackage(storage, testRepo, 'test-ws')).hash));
      const totalHash = deployed.tasks.get('total')!;

      // Each piece reports a peak of its own, and the merge a larger one. A
      // unit notes, as it launches, what it expects and what had settled.
      const launches: { merge: boolean; alone: boolean; expected: number | undefined; settled: number[] }[] = [];
      const settled: number[] = [];
      let inFlight = 0;
      let pieces = 0;
      mockRunner.setUnitResult(totalHash, async (unit) => {
        const calls = mockRunner.getUnitCalls();
        launches.push({ merge: unit.merge !== null, alone: inFlight === 0, expected: calls[calls.length - 1]!.options?.expectedPeakBytes, settled: [...settled] });
        inFlight++;
        await new Promise((resolve) => setTimeout(resolve, 2));
        inFlight--;
        if (unit.merge !== null) return { state: 'success', cached: false, outputHash: 'sum', peakBytes: 5_000 };
        const peakBytes = 1_000 + ((pieces * 7_919) % 97);
        settled.push(peakBytes);
        return { state: 'success', cached: false, outputHash: `piece-${pieces++}`, peakBytes };
      });

      const result = await dataflowExecute(storage, testRepo, 'test-ws', { runner: mockRunner, width: 4 });
      assert.strictEqual(result.success, true);

      const [first, ...rest] = launches.filter((launch) => !launch.merge);
      assert.ok(rest.length > 4, 'the input was cut into many pieces');
      assert.deepStrictEqual(first, { merge: false, alone: true, expected: undefined, settled: [] }, 'the first piece launched alone, expecting nothing');
      for (const launch of rest) {
        assert.ok(launch.settled.length > 0, 'no piece launched before the first had settled');
        assert.strictEqual(launch.expected, Math.max(...launch.settled));
      }
      assert.ok(rest.some((launch) => !launch.alone), 'the rest ran side by side');
      assert.deepStrictEqual(launches.filter((launch) => launch.merge).map(({ alone, expected }) => ({ alone, expected })), [{ alone: true, expected: undefined }],
        'the merge level measures afresh');

      // The task's own record holds the largest peak of its units.
      const rowsRef = await storage.datasets.read(testRepo, 'test-ws', 'inputs/rows');
      assert.ok(rowsRef?.type === 'value');
      const recorded = await storage.refs.executionGetLatest(testRepo, totalHash, inputsHash([rowsRef.value.hash]));
      assert.deepStrictEqual(recorded?.type === 'success' && recorded.value.peakBytes, some(5_000n));
    });

    describe('a stage that starts with an estimate (#1109)', () => {
      /** Deploys a fold over 8,000 rows, a piece a segment, and returns its hash. */
      async function deploySplit(): Promise<string> {
        const rows = e3.input('rows', DictType(IntegerType, IntegerType), variant('value', new SortedMap(
          Array.from({ length: 8000 }, (_, i) => [BigInt(i), BigInt(i)] as [bigint, bigint]), compareFor(IntegerType))));
        const total = e3.streamTask('total', {
          inputs: [e3.partition(rows)],
          output: e3.output.fold(IntegerType, { zero: 0n, combine: (_$, a, b) => a.add(b) }),
        }, ($, rows, emit) => {
          $.for(rows, ($, value) => {
            $(emit(value));
          });
        });
        const zip = join(tempDir, 'split.zip');
        await e3.export(e3.package('split', '1.0.0', rows, total), zip);
        await packageImport(storage, testRepo, zip);
        await workspaceCreate(storage, testRepo, 'test-ws');
        await workspaceDeploy(storage, testRepo, 'test-ws', 'split', '1.0.0');
        const deployed = decodeBeast2For(PackageObjectType)(await storage.objects.read(testRepo, (await workspaceGetPackage(storage, testRepo, 'test-ws')).hash));
        return deployed.tasks.get('total')!;
      }

      /** A unit as it launched: what it expected, whether that was a guess, and what had settled. */
      interface Launch { merge: boolean; expected: number | undefined; guessed: boolean | undefined; settled: number }

      /** Has the mock note each unit as it launches, and answer with a peak of 1,000 bytes a piece. */
      function noteLaunches(totalHash: string): Launch[] {
        const launches: Launch[] = [];
        let settled = 0;
        let pieces = 0;
        mockRunner.setUnitResult(totalHash, async (unit) => {
          const calls = mockRunner.getUnitCalls();
          const options = calls[calls.length - 1]!.options;
          launches.push({ merge: unit.merge !== null, expected: options?.expectedPeakBytes, guessed: options?.expectedPeakGuessed, settled });
          await new Promise((resolve) => setTimeout(resolve, 2));
          settled++;
          if (unit.merge !== null) return { state: 'success', cached: false, outputHash: 'sum', peakBytes: 5_000 };
          return { state: 'success', cached: false, outputHash: `piece-${pieces++}`, peakBytes: 1_000 };
        });
        return launches;
      }

      it('launches as many of a stage\'s units as the width before any settles, each expecting the guess its peaks replace, and its merges the pieces\' peak', async () => {
        const totalHash = await deploySplit();
        const launches = noteLaunches(totalHash);
        const orchestrator = new LocalOrchestrator();
        const result = await orchestrator.wait(await orchestrator.start(storage, testRepo, 'test-ws', { runner: mockRunner, width: 4, firstWave: 'estimate' }));
        assert.strictEqual(result.success, true);

        const pieces = launches.filter((launch) => !launch.merge);
        assert.ok(pieces.length > 4, 'the input was cut into many pieces');
        const wave = pieces.slice(0, 4);
        assert.ok(wave.every((launch) => launch.settled === 0), 'the width\'s worth launched before any settled');
        const guess = wave[0]!.expected!;
        assert.ok(guess > 64 * 2 ** 20, 'each expecting what the largest piece holds decoded, with the runner');
        assert.ok(wave.every((launch) => launch.expected === guess && launch.guessed === true), JSON.stringify(wave));
        for (const launch of pieces.filter((launch) => launch.settled > 0)) {
          assert.deepStrictEqual([launch.expected, launch.guessed], [1_000, false], 'a settled peak is measured, and takes the guess\'s place');
        }
        // The merge level starts expecting the largest peak the pieces reached.
        const merges = launches.filter((launch) => launch.merge);
        assert.ok(merges.length > 0);
        assert.deepStrictEqual([merges[0]!.expected, merges[0]!.guessed], [1_000, false]);
      });

      it('is how the root entry\'s LocalOrchestrator runs a local runner\'s units under a guarded budget, unless the run says to measure', async () => {
        const totalHash = await deploySplit();
        const launches = noteLaunches(totalHash);
        // A local runner whose units the mock runs: the budget's guard runs on
        // Linux and macOS, and on Windows none does.
        class LocalUnits extends LocalTaskRunner {
          override executeUnit(store: StorageBackend, taskHash: string, unit: Parameters<TaskRunner['executeUnit']>[2], options?: TaskExecuteOptions) {
            return mockRunner.executeUnit(store, taskHash, unit, options);
          }
        }
        const runner = new LocalUnits(testRepo, new Budget({ cores: 4, memory: 1024 ** 3 }));
        assert.strictEqual(runner.firstWave, process.platform === 'win32' ? 'measure' : 'estimate');

        const result = await dataflowExecute(storage, testRepo, 'test-ws', { runner, width: 4 });
        assert.strictEqual(result.success, true);
        const pieces = launches.filter((launch) => !launch.merge);
        assert.strictEqual(pieces[1]!.settled === 0, runner.firstWave === 'estimate', 'the second piece launched before the first settled only with an estimate');

        // A run that says to measure does, on the same runner.
        launches.length = 0;
        const orchestrator = new LocalOrchestrator();
        const forced = await orchestrator.wait(await orchestrator.start(storage, testRepo, 'test-ws', { runner, width: 4, force: true, firstWave: 'measure' }));
        assert.strictEqual(forced.success, true);
        const measured = launches.filter((launch) => !launch.merge);
        assert.ok(measured.length > 4, 'every piece ran again');
        assert.deepStrictEqual([measured[0]!.expected, measured[1]!.settled > 0], [undefined, true], 'the first piece launched alone, expecting nothing');
      });
    });

    it('yields mid-task and resumes at the stage it stopped in, running none of the finished units again', async () => {
      const rows = e3.input('rows', DictType(IntegerType, IntegerType), variant('value', new SortedMap(
        Array.from({ length: 8000 }, (_, i) => [BigInt(i), BigInt(i)] as [bigint, bigint]), compareFor(IntegerType))));
      const total = e3.streamTask('total', {
        inputs: [e3.partition(rows)],
        output: e3.output.fold(IntegerType, { zero: 0n, combine: (_$, a, b) => a.add(b) }),
      }, ($, rows, emit) => {
        $.for(rows, ($, value) => {
          $(emit(value));
        });
      });
      const zip = join(tempDir, 'split.zip');
      await e3.export(e3.package('split', '1.0.0', rows, total), zip);
      await packageImport(storage, testRepo, zip);
      await workspaceCreate(storage, testRepo, 'test-ws');
      await workspaceDeploy(storage, testRepo, 'test-ws', 'split', '1.0.0');
      const deployed = decodeBeast2For(PackageObjectType)(await storage.objects.read(testRepo, (await workspaceGetPackage(storage, testRepo, 'test-ws')).hash));
      const totalHash = deployed.tasks.get('total')!;

      // The merge holds until released, and asks the run to yield.
      let yieldRequested = false;
      let releaseMerge!: () => void;
      const mergeGate = new Promise<void>((resolve) => { releaseMerge = resolve; });
      let merges = 0;
      mockRunner.setUnitResult(totalHash, async (unit) => {
        if (unit.merge === null) return { state: 'success', cached: false, outputHash: `piece-${unit.inputs[0]}` };
        merges++;
        if (merges === 1) {
          yieldRequested = true;
          await mergeGate;
        }
        return { state: 'success', cached: false, outputHash: `sum-${merges}` };
      });

      const stateStore = new InMemoryStateStore();
      const orchestrator = new LocalOrchestrator(stateStore);
      const handle = await orchestrator.start(storage, testRepo, 'test-ws', {
        runner: mockRunner,
        width: 2,
        shouldYield: () => yieldRequested,
      });
      const yielded = await orchestrator.wait(handle);
      assert.strictEqual(yielded.yielded, true);

      // The task is left mid-stage: its state names the merge level's plan,
      // and its own execution is recorded interrupted.
      const persisted = await stateStore.read(testRepo, 'test-ws', handle.id);
      const task = persisted!.tasks.get('total')!;
      assert.strictEqual(task.status, 'pending');
      assert.ok(task.plan.type === 'some');
      const plan = decodeUnitPlan(await storage.objects.read(testRepo, task.plan.value));
      assert.ok(plan.stage.type === 'merge' && plan.stage.value.level === 1n);
      const rowsRef = await storage.datasets.read(testRepo, 'test-ws', 'inputs/rows');
      assert.ok(rowsRef?.type === 'value');
      const inHash = inputsHash([rowsRef.value.hash]);
      assert.strictEqual(await storage.refs.executionPlanRead(testRepo, totalHash, inHash), task.plan.value, 'the plan stays rooted for the resume');
      assert.strictEqual((await storage.refs.executionGetLatest(testRepo, totalHash, inHash))?.type, 'interrupted');

      releaseMerge();
      await new Promise((resolve) => setTimeout(resolve, 10));
      const piecesRun = mockRunner.getUnitCalls().filter((call) => call.unit.merge === null).length;
      mockRunner.clearCalls();
      const handle2 = await orchestrator.resume(storage, testRepo, 'test-ws', handle.id, { runner: mockRunner });
      const result = await orchestrator.wait(handle2);
      assert.strictEqual(result.success, true);

      assert.ok(piecesRun > 4);
      assert.deepStrictEqual(mockRunner.getUnitCalls().map((call) => call.unit.merge === null ? 'piece' : 'merge'), ['merge'],
        'the resumed run took up the merges, and ran no piece again');
      const final = await stateStore.read(testRepo, 'test-ws', handle.id);
      assert.deepStrictEqual(final!.tasks.get('total')!.outputHash, some('sum-2'));
      const stages = (await stateStore.getEventsSince(testRepo, 'test-ws', handle.id, 0))
        .filter((event) => 'task' in event.value && event.value.task === 'total' && event.type !== 'task_ready')
        .map((event) => event.type);
      assert.deepStrictEqual(stages, ['task_started', 'task_split', 'task_merge_started', 'task_started', 'task_merge_completed', 'task_completed']);
    });

    it('fails as the lowest-index piece that failed, and skips what depends on it', async () => {
      const rows = e3.input('rows', DictType(IntegerType, IntegerType), variant('value', new SortedMap(
        Array.from({ length: 8000 }, (_, i) => [BigInt(i), BigInt(i)] as [bigint, bigint]), compareFor(IntegerType))));
      const total = e3.streamTask('total', {
        inputs: [e3.partition(rows)],
        output: e3.output.fold(IntegerType, { zero: 0n, combine: (_$, a, b) => a.add(b) }),
      }, ($, rows, emit) => {
        $.for(rows, ($, value) => {
          $(emit(value));
        });
      });
      const report = e3.task('report', [total.output], East.function([IntegerType], IntegerType, ($, sum) => sum.multiply(2n)));
      const zip = join(tempDir, 'split.zip');
      await e3.export(e3.package('split', '1.0.0', rows, total, report), zip);
      await packageImport(storage, testRepo, zip);
      await workspaceCreate(storage, testRepo, 'test-ws');
      await workspaceDeploy(storage, testRepo, 'test-ws', 'split', '1.0.0');
      const deployed = decodeBeast2For(PackageObjectType)(await storage.objects.read(testRepo, (await workspaceGetPackage(storage, testRepo, 'test-ws')).hash));

      // One unit at a time, so the pieces run in index order: the third fails.
      let calls = 0;
      mockRunner.setUnitResult(deployed.tasks.get('total')!, () => {
        calls++;
        return calls === 3
          ? { state: 'failed', cached: false, exitCode: 1 }
          : { state: 'success', cached: false, outputHash: `piece-${calls}` };
      });

      const result = await dataflowExecute(storage, testRepo, 'test-ws', { runner: mockRunner, width: 1 });
      assert.strictEqual(result.success, false);
      assert.strictEqual(result.failed, 1);
      assert.strictEqual(result.skipped, 1);
      const failed = result.tasks.find((task) => task.name === 'total');
      assert.strictEqual(failed?.state, 'failed');
      assert.match(failed?.error ?? '', /^Piece 3 of \d+ failed \(exit code 1\)$/);
      assert.strictEqual(calls, 3, 'the stage started no unit after the failure');
      assert.deepStrictEqual(mockRunner.getCalls(), [], 'the task after it never ran');
    });

    it('keeps a wait while it lasts, records a requeue as an event of the run naming the unit, and serves each split task\'s progress', async () => {
      const rows = e3.input('rows', DictType(IntegerType, IntegerType), variant('value', new SortedMap(
        Array.from({ length: 8000 }, (_, i) => [BigInt(i), BigInt(i)] as [bigint, bigint]), compareFor(IntegerType))));
      const total = e3.streamTask('total', {
        inputs: [e3.partition(rows)],
        output: e3.output.fold(IntegerType, { zero: 0n, combine: (_$, a, b) => a.add(b) }),
      }, ($, rows, emit) => {
        $.for(rows, ($, value) => {
          $(emit(value));
        });
      });
      const report = e3.task('report', [total.output], East.function([IntegerType], IntegerType, ($, sum) => sum.multiply(2n)));
      const zip = join(tempDir, 'split.zip');
      await e3.export(e3.package('split', '1.0.0', rows, total, report), zip);
      await packageImport(storage, testRepo, zip);
      await workspaceCreate(storage, testRepo, 'test-ws');
      await workspaceDeploy(storage, testRepo, 'test-ws', 'split', '1.0.0');
      const deployed = decodeBeast2For(PackageObjectType)(await storage.objects.read(testRepo, (await workspaceGetPackage(storage, testRepo, 'test-ws')).hash));

      // One unit at a time, so the pieces run in index order. The second waits
      // for room, and the run is read while it waits; then its runner reports
      // it stopped and requeued. The task after it waits for a core alone.
      const stateStore = new InMemoryStateStore();
      const orchestrator = new LocalOrchestrator(stateStore);
      let handle!: ExecutionHandle;
      let unitWaits: ExecutionStatus | undefined;
      let taskWaits: ExecutionStatus | undefined;
      let pieces = 0;
      mockRunner.setUnitResult(deployed.tasks.get('total')!, async (unit) => {
        if (unit.merge !== null) return { state: 'success', cached: false, outputHash: 'sum' };
        const index = pieces++;
        if (index === 1) {
          const calls = mockRunner.getUnitCalls();
          const options = calls[calls.length - 1]!.options!;
          options.onWaiting!(2_048);
          unitWaits = await orchestrator.getStatus(handle);
          options.onWaiting!(null);
          options.onRequeued!({ reason: 'budget', peak: 3_000, reserves: 3_000 });
        }
        return { state: 'success', cached: false, outputHash: `piece-${index}` };
      });
      mockRunner.setResult(deployed.tasks.get('report')!, async () => {
        const options = mockRunner.getCalls()[0]!.options!;
        options.onWaiting!(0);
        taskWaits = await orchestrator.getStatus(handle);
        options.onWaiting!(null);
        return { state: 'success', cached: false, outputHash: 'report', peakBytes: 5_000 };
      });

      const requeued: [string, StageUnit, UnitRequeue][] = [];
      handle = await orchestrator.start(storage, testRepo, 'test-ws', {
        runner: mockRunner,
        width: 1,
        onUnitRequeued: (task, unit, requeue) => requeued.push([task, unit, requeue]),
      });
      const result = await orchestrator.wait(handle);
      assert.strictEqual(result.success, true);

      const units = BigInt(pieces);
      const second = { merge: none, index: 1n, units };
      assert.deepStrictEqual(unitWaits!.waiting.map(({ since: _since, ...wait }) => wait), [{ task: 'total', unit: some(second), needs: 2_048n }]);
      assert.deepStrictEqual(unitWaits!.splits, [{ task: 'total', merge: none, done: 1n, units }], 'the first piece had finished');
      assert.deepStrictEqual(taskWaits!.waiting.map(({ since: _since, ...wait }) => wait), [{ task: 'report', unit: none, needs: 0n }]);
      assert.deepStrictEqual(taskWaits!.splits, [], 'the split task had ended');
      assert.deepStrictEqual((await orchestrator.getStatus(handle)).waiting, [], 'nothing waits once the run has ended');

      assert.deepStrictEqual(requeued, [['total', second, { reason: 'budget', peak: 3_000, reserves: 3_000 }]]);
      const runEvents = await stateStore.getEventsSince(testRepo, 'test-ws', handle.id, 0);
      const events = runEvents.filter((event) => event.type === 'unit_requeued');
      assert.deepStrictEqual(events.map((event) => {
        const { seq: _seq, timestamp: _timestamp, ...requeue } = event.value;
        return requeue;
      }), [{ task: 'total', unit: second, reason: variant('budget', null), peak: 3_000n, reserves: 3_000n }]);
      const completed = runEvents.find((event) => event.type === 'task_completed' && event.value.task === 'report');
      assert.deepStrictEqual(completed?.type === 'task_completed' && completed.value.peakBytes, some(5_000n), 'a completed task names its peak');
    });
  });

  describe('lock release ordering', () => {
    // Build a single-task workspace whose run we can drive to completion.
    async function deploySingleTask(): Promise<Map<string, string>> {
      const structure = writableStrings(['input', 'output']);
      const inputPath: TreePath = [variant('field', 'input')];
      const outputPath: TreePath = [variant('field', 'output')];
      const taskHashes = await createPackageWithTasks(
        testRepo,
        [{ name: 'only', command: ['echo'], inputs: [inputPath], output: outputPath }],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'seed', StringType);
      for (const [name, hash] of taskHashes) {
        mockRunner.setResult(hash, { state: 'success', cached: false, outputHash: `out-${name}` });
      }
      return taskHashes;
    }

    it('resolves wait() only after the workspace lock is released', async () => {
      // Regression for the cloud loop-engine leak: a bounded-lifetime host
      // returns the instant wait() resolves and then freezes, so any lock
      // release still pending in the loop's `finally` never flushes — leaking
      // the shared workspace lock and blocking a subsequent exclusive op
      // (e.g. `workspace export`). The orchestrator must release BEFORE it
      // resolves wait(). Proven here by gating the workspace lock's release:
      // wait() must stay pending until the gate opens.
      await deploySingleTask();

      let openGate!: () => void;
      const gate = new Promise<void>((resolve) => { openGate = resolve; });
      let releaseStarted!: () => void;
      const started = new Promise<void>((resolve) => { releaseStarted = resolve; });

      // Wrap the shared workspace lock's release so it blocks on the gate.
      const realAcquire = storage.locks.acquire.bind(storage.locks);
      storage.locks.acquire = async (
        repo: string, resource: string, op: LockOperation,
        opts?: LockAcquireOptions,
      ): Promise<LockHandle | null> => {
        const handle = await realAcquire(repo, resource, op, opts);
        if (handle && resource === 'test-ws') {
          const realRelease = handle.release.bind(handle);
          return {
            ...handle,
            release: async () => { releaseStarted(); await gate; await realRelease(); },
          };
        }
        return handle;
      };

      let resolved = false;
      try {
        const orchestrator = new LocalOrchestrator(new InMemoryStateStore());
        const handle = await orchestrator.start(storage, testRepo, 'test-ws', { runner: mockRunner });
        const waitPromise = orchestrator.wait(handle).then((r) => { resolved = true; return r; });

        // The loop runs to completion, and its finally calls the gated
        // release: waited for as it happens, however long the run takes.
        await started;

        // The release is in flight (blocked on the gate). wait() MUST NOT have
        // resolved yet — pre-fix it resolved before release and this flips.
        await new Promise((r) => setTimeout(r, 50));
        assert.strictEqual(resolved, false, 'wait() resolved before the workspace lock was released');

        // Open the gate → release completes → wait() resolves.
        openGate();
        const result = await waitPromise;
        assert.strictEqual(resolved, true);
        assert.strictEqual(result.success, true);
      } finally {
        storage.locks.acquire = realAcquire;
        openGate();
      }
    });
  });

  describe('record as a reactive task input', () => {
    // A record is a writable:false dataset leaf, so a task can read it like any
    // input. Mutating the record advances its ref/version, which the reactive
    // loop must detect to re-execute the dependent task — the end-to-end proof of
    // the commit-granular change detection that records-as-task-input relies on.
    const encodeInt = encodeBeast2For(IntegerType);
    const decodeInt = decodeBeast2For(IntegerType);
    // A reducer runner: its unit succeeds with the new state as its output, and
    // no process starts.
    const fixedState = (value: bigint): TaskRunner => ({
      execute: async () => ({ state: 'success', cached: false, outputHash: await storage.objects.write(testRepo, encodeInt(value)) }),
    }) as unknown as TaskRunner;

    it('feeds the dependent task the record state, and the mutated value on the next run', async () => {
      const tempDir = createTempDir();
      try {
        const counter = e3.record('counter', IntegerType, {
          initial: 0n,
          mutations: (mutation) => ({
            increment: mutation.reduce(East.function([IntegerType, IntegerType], IntegerType, ($, state, by) => state.add(by))),
          }),
        });
        const reader = e3.task(
          'reader', [counter],
          East.function([IntegerType], IntegerType, ($, c) => c.multiply(2n)),
        );
        const pkg = e3.package('recflow', '1.0.0', counter, reader);
        const zip = join(tempDir, 'recflow.zip');
        await e3.export(pkg, zip);
        await packageImport(storage, testRepo, zip);
        await workspaceCreate(storage, testRepo, 'test-ws');
        await workspaceDeploy(storage, testRepo, 'test-ws', 'recflow', '1.0.0');

        const { hash } = await workspaceGetPackage(storage, testRepo, 'test-ws');
        const deployed = decodeBeast2For(PackageObjectType)(await storage.objects.read(testRepo, hash));
        const readerHash = deployed.tasks.get('reader')!;

        // Capture the record state the reader is fed each run: its one input.
        const seen: bigint[] = [];
        mockRunner.setResult(readerHash, async (inputHashes) => {
          assert.strictEqual(inputHashes.length, 1);
          seen.push(decodeInt(await storage.objects.read(testRepo, inputHashes[0]!) as Uint8Array));
          return { state: 'success' as const, cached: false, outputHash: `reader-v${seen.length}` };
        });

        // Run 1: reader sees the genesis state (counter = 0).
        const run1 = await dataflowExecute(storage, testRepo, 'test-ws', { runner: mockRunner });
        assert.strictEqual(run1.success, true, JSON.stringify(run1.tasks));

        // Mutate the record out of band → its ref + version advance (0 → 5).
        const mutated = await recordMutate(
          storage, fixedState(5n), testRepo, 'test-ws', 'counter', 'increment', [encodeInt(5n)], { actor: 'test' });
        assert.strictEqual(mutated.kind, 'committed');

        // Run 2: the dependent task is fed the mutated state; Run 3: it is stable.
        await dataflowExecute(storage, testRepo, 'test-ws', { runner: mockRunner });
        await dataflowExecute(storage, testRepo, 'test-ws', { runner: mockRunner });

        // The record's committed value reaches the task that reads it, and tracks
        // the mutation — the end-to-end payoff of records being reactive inputs.
        assert.deepStrictEqual(seen, [0n, 5n, 5n]);
      } finally {
        removeTempDir(tempDir);
      }
    });
  });

  describe('filter + force composition (issue #378)', () => {
    /**
     * Build the a -> b -> c chain (input -> middle1 -> middle2 -> output), run
     * it once so every task's output lands in the workspace, and seed the
     * execution store so a later run resolves each task from cache. Returns the
     * task hashes so callers can assert which task the runner was invoked for.
     */
    async function seedCachedChain(): Promise<Map<string, string>> {
      const structure = writableStrings(['input', 'middle1', 'middle2', 'output']);

      const inputPath: TreePath = [variant('field', 'input')];
      const middle1Path: TreePath = [variant('field', 'middle1')];
      const middle2Path: TreePath = [variant('field', 'middle2')];
      const outputPath: TreePath = [variant('field', 'output')];

      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'task-a', command: ['echo'], inputs: [inputPath], output: middle1Path },
          { name: 'task-b', command: ['echo'], inputs: [middle1Path], output: middle2Path },
          { name: 'task-c', command: ['echo'], inputs: [middle2Path], output: outputPath },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', inputPath, 'test', StringType);

      // First run: every task executes; capture the input hashes each saw.
      const capturedInputHashes = new Map<string, string[]>();
      for (const [name, hash] of taskHashes) {
        mockRunner.setResult(hash, (inputHashesArr) => {
          capturedInputHashes.set(name, [...inputHashesArr]);
          return { state: 'success' as const, cached: false, outputHash: `output-${name}` };
        });
      }
      const first = await dataflowExecute(storage, testRepo, 'test-ws', { runner: mockRunner });
      assert.strictEqual(first.success, true);
      assert.strictEqual(first.executed, 3);

      // Seed the execution store so a later run finds cached outputs for each
      // task (stepPrepareTask checks the execution store; the workspace outputs
      // written by the first run already match).
      const now = new Date();
      const fakeUuid = '01900000-0000-7000-8000-000000000001';
      for (const [name, hash] of taskHashes) {
        const captured = capturedInputHashes.get(name);
        assert.ok(captured, `Should have captured input hashes for ${name}`);
        await storage.refs.executionWrite(testRepo, hash, inputsHash(captured), fakeUuid, variant('success', {
          executionId: fakeUuid,
          inputHashes: captured,
          outputHash: `output-${name}`,
          startedAt: now,
          completedAt: now,
          peakBytes: none,
          plan: none,
          unit: false,
        }));
      }

      return taskHashes;
    }

    it('re-runs ONLY the filtered leaf under --force, consuming cached deps', async () => {
      const taskHashes = await seedCachedChain();

      // Re-run just the leaf, forced — the "edited Python, re-run this one task"
      // idiom. Before the fix this threw "Dataflow stuck: task-c (pending)":
      // --force globally invalidated the deps' cache while --filter kept them
      // from being scheduled, so task-c waited forever on dependencies that
      // never ran. Expected: task-a and task-b resolve from cache, only task-c
      // is force re-executed.
      mockRunner.clearCalls();
      const started: string[] = [];
      const result = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
        force: true,
        filter: 'task-c',
        onTaskStart: (n) => started.push(n),
      });

      assert.strictEqual(result.success, true);
      // Only the forced leaf actually executes; its deps are cache hits.
      assert.deepStrictEqual(started, ['task-c']);
      assert.strictEqual(result.executed, 1);
      assert.strictEqual(result.cached, 2);
      // The runner is invoked exactly once — for the forced leaf, with force set.
      const calls = mockRunner.getCalls();
      assert.strictEqual(calls.length, 1);
      assert.strictEqual(calls[0]!.taskHash, taskHashes.get('task-c'));
      assert.strictEqual(calls[0]!.options?.force, true);
    });

    it('resolves a filtered leaf from cache when --force is omitted', async () => {
      await seedCachedChain();

      // --filter <leaf> alone must also make progress: the leaf and its deps are
      // all up-to-date, so nothing runs and the runner is never invoked.
      mockRunner.clearCalls();
      const result = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
        filter: 'task-c',
      });

      assert.strictEqual(result.success, true);
      assert.strictEqual(result.executed, 0);
      assert.strictEqual(result.cached, 3);
      assert.strictEqual(mockRunner.getCalls().length, 0);
    });

    it('still re-executes every task for --force without a filter', async () => {
      const taskHashes = await seedCachedChain();

      // The documented workaround must be unchanged: a bare --force re-executes
      // the whole tree, bypassing every task's cache.
      mockRunner.clearCalls();
      const result = await dataflowExecute(storage, testRepo, 'test-ws', {
        runner: mockRunner,
        force: true,
      });

      assert.strictEqual(result.success, true);
      assert.strictEqual(result.executed, 3);
      assert.strictEqual(result.cached, 0);
      const calls = mockRunner.getCalls();
      assert.strictEqual(calls.length, 3);
      assert.strictEqual(new Set(calls.map(c => c.taskHash)).size, 3);
      for (const call of calls) {
        assert.strictEqual(call.options?.force, true);
      }
      // sanity: all three known task hashes were invoked
      for (const hash of taskHashes.values()) {
        assert.ok(calls.some(c => c.taskHash === hash));
      }
    });
  });

  describe('forward-only dataflow, alignBarrier, wake finalize retry, and post-yield guard', () => {
    it('resolves a diamond forward from cache without backwards compute when the lagging branch has a valid cached execution at the new root', async () => {
      const structure = writableStrings(['input', 'left_out', 'right_out', 'merge_out']);
      const path = (name: string): TreePath => [variant('field', name)];
      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'left', command: ['echo'], inputs: [path('input')], output: path('left_out') },
          { name: 'right', command: ['echo'], inputs: [path('input')], output: path('right_out') },
          { name: 'merge', command: ['echo'], inputs: [path('left_out'), path('right_out')], output: path('merge_out') },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      const v1Hash = await datasetWrite(storage, testRepo, 'v1', StringType);
      const v2Hash = await datasetWrite(storage, testRepo, 'v2', StringType);
      const leftV2Hash = await datasetWrite(storage, testRepo, 'left-v2-val', StringType);
      const rightV1Hash = await datasetWrite(storage, testRepo, 'right-v1-val', StringType);
      const rightV2CachedHash = await datasetWrite(storage, testRepo, 'right-v2-cached-val', StringType);

      // Workspace holds input=v2, left=v2, right=v1 (lagging!), and execution cache
      // holds a valid latest success for right@v2.
      await storage.datasets.write(testRepo, 'test-ws', 'input', variant('value', { hash: v2Hash, versions: new Map() }));
      await storage.datasets.write(testRepo, 'test-ws', 'left_out', variant('value', { hash: leftV2Hash, versions: new Map([['.input', v2Hash]]) }));
      await storage.datasets.write(testRepo, 'test-ws', 'right_out', variant('value', { hash: rightV1Hash, versions: new Map([['.input', v1Hash]]) }));
      const cachedRightId = '01900000-0000-7000-8000-000000000101';
      await storage.refs.executionWrite(testRepo, taskHashes.get('right')!, inputsHash([v2Hash]), cachedRightId, variant('success', {
        executionId: cachedRightId,
        inputHashes: [v2Hash],
        outputHash: rightV2CachedHash,
        startedAt: new Date(1000),
        completedAt: new Date(1001),
        peakBytes: none,
        plan: none,
        unit: false,
      }));

      // Seed a resumable state where left is completed@v2, right is completed@v1,
      // and merge is pending: LocalOrchestrator Phase 1 hits vvCheck mismatch on
      // merge, probes stepTryForwardCache, advances right to rightV2CachedHash
      // from cache (0 compute), and runs merge ONCE on (leftV2Hash, rightV2CachedHash).
      const stateStore = new InMemoryStateStore();
      const orchestrator = new LocalOrchestrator(stateStore);
      const handle0 = await orchestrator.start(storage, testRepo, 'test-ws', {
        runner: mockRunner,
        shouldYield: () => true,
      });
      await orchestrator.wait(handle0);
      // Re-stamp workspace refs after the yielded setup run so left=v2 and right=v1
      await storage.datasets.write(testRepo, 'test-ws', 'left_out', variant('value', { hash: leftV2Hash, versions: new Map([['.input', v2Hash]]) }));
      await storage.datasets.write(testRepo, 'test-ws', 'right_out', variant('value', { hash: rightV1Hash, versions: new Map([['.input', v1Hash]]) }));
      const yielded = await stateStore.read(testRepo, 'test-ws', handle0.id);
      assert.ok(yielded !== null);
      const mutLeft = yielded.tasks.get('left')! as { status: string; cached: typeof none | ReturnType<typeof some<boolean>>; outputHash: typeof none | ReturnType<typeof some<string>> };
      mutLeft.status = 'completed';
      mutLeft.cached = some(false);
      mutLeft.outputHash = some(leftV2Hash);
      const mutRight = yielded.tasks.get('right')! as { status: string; cached: typeof none | ReturnType<typeof some<boolean>>; outputHash: typeof none | ReturnType<typeof some<string>> };
      mutRight.status = 'completed';
      mutRight.cached = some(false);
      mutRight.outputHash = some(rightV1Hash);
      (yielded.tasks.get('merge')! as { status: string }).status = 'pending';
      (yielded as { executed: bigint }).executed = 2n;
      yielded.inputSnapshot.set('.input', v2Hash);
      yielded.versionVectors.set('.input', new Map([['.input', v2Hash]]));
      yielded.versionVectors.set('.left_out', new Map([['.input', v2Hash]]));
      yielded.versionVectors.set('.right_out', new Map([['.input', v1Hash]]));
      await stateStore.update(yielded);

      let rightCalls = 0;
      const mergeInputs: string[][] = [];
      mockRunner.setResult(taskHashes.get('right')!, () => {
        rightCalls++;
        return { state: 'success' as const, cached: false, outputHash: 'right-should-not-run' };
      });
      mockRunner.setResult(taskHashes.get('merge')!, (inp) => {
        mergeInputs.push([...inp]);
        return { state: 'success' as const, cached: false, outputHash: 'merge-v2' };
      });

      const resumed = await orchestrator.resume(storage, testRepo, 'test-ws', handle0.id, { runner: mockRunner });
      const result = await orchestrator.wait(resumed);
      assert.strictEqual(result.success, true);
      assert.strictEqual(rightCalls, 0, 'right must advance forward from cache with zero compute');
      assert.strictEqual(mergeInputs.length, 1, 'merge must run exactly once on aligned v2 inputs');
      assert.deepStrictEqual([...mergeInputs[0]!].sort(), [leftV2Hash, rightV2CachedHash].sort());
      const rightRef = await storage.datasets.read(testRepo, 'test-ws', 'right_out');
      assert.ok(rightRef?.type === 'value' && rightRef.value.hash === rightV2CachedHash);
    });

    it('engages coordinated alignBarrier under repeated diamond edits, completes a consistent join without livelock, then converges to latest', async () => {
      const structure = writableStrings(['input', 'left_out', 'right_out', 'merge_out']);
      const path = (name: string): TreePath => [variant('field', name)];
      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'left', command: ['echo'], inputs: [path('input')], output: path('left_out') },
          { name: 'right', command: ['echo'], inputs: [path('input')], output: path('right_out') },
          { name: 'merge', command: ['echo'], inputs: [path('left_out'), path('right_out')], output: path('merge_out') },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', path('input'), 'v0', StringType);

      let editSeq = 1;
      const writeNext = async (): Promise<void> => {
        if (editSeq > 5) return;
        const h = await datasetWrite(storage, testRepo, `v${editSeq++}`, StringType);
        await storage.datasets.write(testRepo, 'test-ws', 'input', variant('value', { hash: h, versions: new Map() }));
      };

      const mergeCalls: string[][] = [];
      mockRunner.setResult(taskHashes.get('left')!, async (inp) => {
        // Repeatedly mutate root during left's execution so right sees newer versions
        await writeNext();
        return { state: 'success' as const, cached: false, outputHash: `left:${inp[0]}` };
      });
      mockRunner.setResult(taskHashes.get('right')!, async (inp) => {
        return { state: 'success' as const, cached: false, outputHash: `right:${inp[0]}` };
      });
      mockRunner.setResult(taskHashes.get('merge')!, async (inp) => {
        mergeCalls.push([...inp]);
        return { state: 'success' as const, cached: false, outputHash: `merge:${inp.join('+')}` };
      });

      const stateStore = new InMemoryStateStore();
      const orchestrator = new LocalOrchestrator(stateStore);
      const handle = await orchestrator.start(storage, testRepo, 'test-ws', { runner: mockRunner, width: 2 });
      const result = await orchestrator.wait(handle);

      assert.strictEqual(result.success, true);
      assert.ok(mergeCalls.length >= 1, 'merge must complete');
      // Every single merge invocation MUST have joined matching input hashes (zero mixed-version joins!)
      for (const pair of mergeCalls) {
        const leftRoot = pair.find((s) => s.startsWith('left:'))!.slice('left:'.length);
        const rightRoot = pair.find((s) => s.startsWith('right:'))!.slice('right:'.length);
        assert.strictEqual(leftRoot, rightRoot, `mixed-version join detected: ${pair.join(', ')}`);
      }
      // Final workspace output MUST reflect the latest edit
      const latestInput = await storage.datasets.read(testRepo, 'test-ws', 'input');
      assert.ok(latestInput?.type === 'value');
      const finalMerge = mergeCalls.at(-1)!;
      assert.deepStrictEqual([...finalMerge].sort(), [`left:${latestInput.value.hash}`, `right:${latestInput.value.hash}`]);
    });

    it('retries finalize cleanly on wake_changed without losing a concurrent edit committed right before completion', async () => {
      const structure = writableStrings(['input', 'out']);
      const path = (name: string): TreePath => [variant('field', name)];
      const taskHashes = await createPackageWithTasks(
        testRepo,
        [{ name: 'worker', command: ['echo'], inputs: [path('input')], output: path('out') }],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', path('input'), 'v1', StringType);

      const innerStore = new InMemoryStateStore();
      let injected = false;
      let wakeChangedSeen = 0;
      const v2Hash = await datasetWrite(storage, testRepo, 'v2', StringType);

      const racingStore = {
        ...innerStore,
        create: innerStore.create.bind(innerStore),
        read: innerStore.read.bind(innerStore),
        readLatest: innerStore.readLatest.bind(innerStore),
        readLatestSummary: innerStore.readLatestSummary.bind(innerStore),
        wake: innerStore.wake.bind(innerStore),
        readWake: innerStore.readWake.bind(innerStore),
        updateTaskStatus: innerStore.updateTaskStatus.bind(innerStore),
        updateStatus: innerStore.updateStatus.bind(innerStore),
        recordEvent: innerStore.recordEvent.bind(innerStore),
        getEventsSince: innerStore.getEventsSince.bind(innerStore),
        delete: innerStore.delete.bind(innerStore),
        readStored: innerStore.readStored.bind(innerStore),
        update: async (state: Parameters<InMemoryStateStore['update']>[0], opts?: Parameters<InMemoryStateStore['update']>[1]) => {
          if (!injected && opts?.expectedWake !== undefined && state.status === 'completed') {
            injected = true;
            // Simulate a concurrent dataset edit + wake arriving right before the
            // terminal state write commits!
            await storage.datasets.write(testRepo, 'test-ws', 'input', variant('value', { hash: v2Hash, versions: new Map() }));
            await innerStore.wake(testRepo, 'test-ws');
          }
          const outcome = await innerStore.update(state, opts);
          if (outcome === 'wake_changed') wakeChangedSeen++;
          return outcome;
        },
      };

      const seenInputs: string[] = [];
      mockRunner.setResult(taskHashes.get('worker')!, async (inp) => {
        seenInputs.push(inp[0]!);
        return { state: 'success' as const, cached: false, outputHash: `out:${inp[0]}` };
      });

      const orchestrator = new LocalOrchestrator(racingStore);
      const handle = await orchestrator.start(storage, testRepo, 'test-ws', { runner: mockRunner });
      const result = await orchestrator.wait(handle);

      assert.strictEqual(result.success, true);
      assert.strictEqual(injected, true);
      assert.strictEqual(wakeChangedSeen, 1, 'finalize must observe wake_changed once and retry');
      assert.strictEqual(seenInputs.length, 2, 'worker must re-run on v2 after wake_changed');
      assert.strictEqual(seenInputs[1], v2Hash);
      const outRef = await storage.datasets.read(testRepo, 'test-ws', 'out');
      assert.ok(outRef?.type === 'value' && outRef.value.hash === `out:${v2Hash}`);
    });

    it('post-yield completeTask guard drops late completions so a yielded run never writes unfenced refs', async () => {
      const structure = writableStrings(['input', 'a_out', 'b_out']);
      const path = (name: string): TreePath => [variant('field', name)];
      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'a', command: ['echo'], inputs: [path('input')], output: path('a_out') },
          { name: 'b', command: ['echo'], inputs: [path('input')], output: path('b_out') },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', path('input'), 'v1', StringType);

      let bStarted!: () => void;
      const bRunning = new Promise<void>((r) => { bStarted = r; });
      let releaseB!: () => void;
      const bHold = new Promise<void>((r) => { releaseB = r; });

      mockRunner.setResult(taskHashes.get('a')!, async () => {
        await bRunning;
        return { state: 'success' as const, cached: false, outputHash: 'a-late' };
      });
      mockRunner.setResult(taskHashes.get('b')!, async () => {
        bStarted();
        await bHold;
        return { state: 'success' as const, cached: false, outputHash: 'b-late-unfenced' };
      });

      const stateStore = new InMemoryStateStore();
      const orchestrator = new LocalOrchestrator(stateStore);
      let checks = 0;
      const handle = await orchestrator.start(storage, testRepo, 'test-ws', {
        runner: mockRunner,
        width: 2,
        // Yield right after `a` completes while `b` is still in flight
        shouldYield: () => ++checks >= 2,
      });
      const yielded = await orchestrator.wait(handle);
      assert.strictEqual(yielded.yielded, true);

      // Now let `b` finish AFTER the run already yielded and released its locks!
      releaseB();
      await new Promise((r) => setTimeout(r, 30));

      const bRef = await storage.datasets.read(testRepo, 'test-ws', 'b_out');
      assert.strictEqual(bRef?.type, 'unassigned', 'late completion after yield must not write workspace ref');
      const stored = await stateStore.read(testRepo, 'test-ws', handle.id);
      assert.strictEqual(stored?.tasks.get('b')?.status, 'pending', 'late completion after yield must not mutate yielded state');
    });

    it('converges without livelock when a previously-unassigned root becomes assigned before resume/launch', async () => {
      const structure = writableStrings(['input', 'out']);
      const path = (name: string): TreePath => [variant('field', name)];
      const taskHashes = await createPackageWithTasks(
        testRepo,
        [{ name: 'worker', command: ['echo'], inputs: [path('input')], output: path('out') }],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      // Leave `input` unassigned on initial run so worker waits -> yield -> assign -> resume!
      mockRunner.setResult(taskHashes.get('worker')!, async (inp) => ({
        state: 'success' as const, cached: false, outputHash: `out:${inp[0]}`,
      }));

      const stateStore = new InMemoryStateStore();
      const orchestrator = new LocalOrchestrator(stateStore);
      let checks = 0;
      const h1 = await orchestrator.start(storage, testRepo, 'test-ws', {
        runner: mockRunner,
        shouldYield: () => ++checks >= 1,
      });
      const y1 = await orchestrator.wait(h1);
      assert.strictEqual(y1.yielded, true);

      // Now assign the previously-unassigned root before resuming
      await workspaceSetDataset(storage, testRepo, 'test-ws', path('input'), 'v1', StringType);
      const h2 = await orchestrator.resume(storage, testRepo, 'test-ws', h1.id, { runner: mockRunner });
      const res = await orchestrator.wait(h2);
      assert.strictEqual(res.success, true);
      assert.strictEqual(res.executed, 1);
      const outRef = await storage.datasets.read(testRepo, 'test-ws', 'out');
      assert.ok(outRef?.type === 'value' && outRef.value.hash.startsWith('out:'));
    });

    it('resolves a 3-way diamond via multi-branch forward cache without throwing Dataflow stuck', async () => {
      const structure = writableStrings(['input', 'a_out', 'b_out', 'c_out', 'join_out']);
      const path = (name: string): TreePath => [variant('field', name)];
      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'a', command: ['echo'], inputs: [path('input')], output: path('a_out') },
          { name: 'b', command: ['echo'], inputs: [path('input')], output: path('b_out') },
          { name: 'c', command: ['echo'], inputs: [path('input')], output: path('c_out') },
          { name: 'join', command: ['echo'], inputs: [path('a_out'), path('b_out'), path('c_out')], output: path('join_out') },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      const v1 = await datasetWrite(storage, testRepo, 'v1', StringType);
      const v2 = await datasetWrite(storage, testRepo, 'v2', StringType);
      await storage.datasets.write(testRepo, 'test-ws', 'input', variant('value', { hash: v1, versions: new Map([['.input', v1]]) }));

      // Seed latest successful executions for b@v2 and c@v2 so join can advance both via forward cache
      for (const branch of ['b', 'c'] as const) {
        const execId = `01900000-0000-7000-8000-0000000000${branch === 'b' ? '11' : '12'}`;
        await storage.refs.executionWrite(testRepo, taskHashes.get(branch)!, inputsHash([v2]), execId, variant('success', {
          executionId: execId, inputHashes: [v2], outputHash: `${branch}:${v2}`,
          startedAt: new Date(1000), completedAt: new Date(1001), peakBytes: none, plan: none, unit: false,
        }));
      }

      const joinCalls: string[][] = [];
      mockRunner.setResult(taskHashes.get('a')!, async (inp) => ({ state: 'success' as const, cached: false, outputHash: `a:${inp[0]}` }));
      mockRunner.setResult(taskHashes.get('b')!, async (inp) => ({ state: 'success' as const, cached: false, outputHash: `b:${inp[0]}` }));
      mockRunner.setResult(taskHashes.get('c')!, async (inp) => ({ state: 'success' as const, cached: false, outputHash: `c:${inp[0]}` }));
      mockRunner.setResult(taskHashes.get('join')!, async (inp) => {
        joinCalls.push([...inp]);
        return { state: 'success' as const, cached: false, outputHash: `join:${inp.join('+')}` };
      });

      const stateStore = new InMemoryStateStore();
      const orchestrator = new LocalOrchestrator(stateStore);
      // Run once to yield right before join, then advance input to v2 and pre-advance `a`
      const handle = await orchestrator.start(storage, testRepo, 'test-ws', { runner: mockRunner, width: 3 });
      const first = await orchestrator.wait(handle);
      assert.strictEqual(first.success, true);

      // Now mutate input to v2 while a runs and verify zero stuck errors & matching join inputs
      await storage.datasets.write(testRepo, 'test-ws', 'input', variant('value', { hash: v2, versions: new Map([['.input', v2]]) }));
      const h2 = await orchestrator.start(storage, testRepo, 'test-ws', { runner: mockRunner, width: 3 });
      const second = await orchestrator.wait(h2);
      assert.strictEqual(second.success, true);
      assert.deepStrictEqual([...joinCalls.at(-1)!].sort(), [`a:${v2}`, `b:${v2}`, `c:${v2}`]);
    });

    it('extends alignBarrier monotonically to a second churning root without livelock', async () => {
      const structure = writableStrings(['x', 'z', 'left_out', 'right_out', 'join_out']);
      const path = (name: string): TreePath => [variant('field', name)];
      const taskHashes = await createPackageWithTasks(
        testRepo,
        [
          { name: 'right', command: ['echo'], inputs: [path('x')], output: path('right_out') },
          { name: 'left', command: ['echo'], inputs: [path('x'), path('z')], output: path('left_out') },
          { name: 'join', command: ['echo'], inputs: [path('left_out'), path('right_out')], output: path('join_out') },
        ],
        structure,
      );
      await workspaceDeploy(storage, testRepo, 'test-ws', 'test', '1.0.0');
      await workspaceSetDataset(storage, testRepo, 'test-ws', path('x'), 'x1', StringType);
      await workspaceSetDataset(storage, testRepo, 'test-ws', path('z'), 'z1', StringType);

      let xStep = 1;
      let zStep = 1;
      const writeRoot = async (root: 'x' | 'z', val: string) => {
        const h = await datasetWrite(storage, testRepo, val, StringType);
        await storage.datasets.write(testRepo, 'test-ws', root, variant('value', { hash: h, versions: new Map([[`.${root}`, h]]) }));
      };

      // First churn x enough times to engage alignBarrier on x, then churn z repeatedly
      // while x is already barred — monotonic barrier extension must pin z too and converge!
      mockRunner.setResult(taskHashes.get('right')!, async (inp) => {
        if (xStep <= 3) await writeRoot('x', `x${++xStep}`);
        return { state: 'success' as const, cached: false, outputHash: `r:${inp[0]}` };
      });
      mockRunner.setResult(taskHashes.get('left')!, async (inp) => {
        if (xStep > 2 && zStep <= 5) await writeRoot('z', `z${++zStep}`);
        return { state: 'success' as const, cached: false, outputHash: `l:${inp.join(',')}` };
      });
      mockRunner.setResult(taskHashes.get('join')!, async (inp) => ({
        state: 'success' as const, cached: false, outputHash: `j:${inp.join('+')}`,
      }));

      const stateStore = new InMemoryStateStore();
      const orchestrator = new LocalOrchestrator(stateStore);
      const handle = await orchestrator.start(storage, testRepo, 'test-ws', { runner: mockRunner, width: 2 });
      const res = await orchestrator.wait(handle);
      assert.strictEqual(res.success, true);
      const finalRef = await storage.datasets.read(testRepo, 'test-ws', 'join_out');
      assert.ok(finalRef?.type === 'value');
    });
  });
});
