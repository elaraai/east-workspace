/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Per-item fan-out (`e3.forEach`): one unit per element or entry of an Array,
 * Set, or Dict, assembled by the task's output kind (`array`, `set`, `dict`,
 * `fold`). Covers 0-item, 1-item, multi-item, duplicate Array coalescing,
 * per-item cache reuse, nested collections, memory estimation, failure
 * attribution, unit cap enforcement, resume, and LocalOrchestrator integration.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import {
  ArrayType, DictType, FloatType, IntegerType, SetType, StringType, StructType,
  East, SortedMap, SortedSet, compareFor, decodeBeast2For, variant,
  type EastType,
} from '@elaraai/east';
import e3, { type TaskDef } from '@elaraai/e3';
import { decodeTaskObject } from '@elaraai/e3-types';
import { LocalOrchestrator } from './local-orchestrator.js';
import { LocalTaskRunner, probeExecutionCache, taskExecute, taskExecuteBody, type ExecuteOptions, type ExecutionResult } from './LocalTaskRunner.js';
import { SplitTask, isForEachTask, isSplitTask, piecesWeight } from './engine.js';
import { MAX_FOR_EACH_UNITS } from './pieces.js';
import { executionReadLog, inputsHash } from '../executions.js';
import { DatasetSegments, readDatasetWhole } from '../dataset-open.js';
import { uuidv7 } from '../uuid.js';
import { datasetWrite, workspaceSetDataset } from '../trees.js';
import { packageRead } from '../packages.js';
import { packageImport } from '../package-files.js';
import { workspaceCreate } from '../workspaces.js';
import { workspaceDeploy } from '../workspace-files.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo } from '../test-helpers.js';
import { LocalStorage } from '../storage/local/index.js';
import type { StorageBackend } from '../storage/interfaces.js';

describe('e3.forEach execution', () => {
  let repo: string;
  let tempDir: string;
  let storage: StorageBackend;

  beforeEach(() => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage();
  });

  afterEach(() => {
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });

  /** Exports `task` in a package of its own, imports it, and returns its hash. */
  async function deploy(task: TaskDef): Promise<string> {
    const zip = join(tempDir, `${task.name}.zip`);
    await e3.export(e3.package(task.name, '1.0.0', task), zip);
    await packageImport(storage, repo, zip);
    return (await packageRead(storage, repo, task.name, '1.0.0')).tasks.get(task.name)!;
  }

  /** Runs a deployed task over `inputs`, the values of its inputs in order. */
  async function run(taskHash: string, inputs: [EastType, unknown][], options: ExecuteOptions = {}): Promise<ExecutionResult> {
    const inputHashes: string[] = [];
    for (const [type, value] of inputs) inputHashes.push(await datasetWrite(storage, repo, value, type));
    return taskExecute(storage, repo, taskHash, inputHashes, options);
  }

  /** All non-blank lines of a run's stdout log. */
  async function logLines(taskHash: string, result: ExecutionResult): Promise<string[]> {
    const log = await executionReadLog(storage, repo, taskHash, result.inputsHash, result.executionId, 'stdout');
    return log.data.split('\n').filter((line) => line !== '');
  }

  /** Asserts a run succeeded with the exact manifest hash the value path writes. */
  async function assertOutput(result: ExecutionResult, type: EastType, value: unknown): Promise<void> {
    assert.equal(result.state, 'success', result.error ?? '');
    assert.equal(result.outputHash, await datasetWrite(storage, repo, value, type), 'output matches canonical datasetWrite hash');
  }

  it('fans out Array elements in index order across array, set, dict, and fold outputs', async () => {
    const seeds = e3.input('seeds', ArrayType(IntegerType));
    const factor = e3.input('factor', IntegerType);

    // Non-sorted input verifies Array index order is preserved.
    const values = [3n, 1n, 4n, 2n];

    // 1. array output (preserves order)
    const arrHash = await deploy(e3.streamTask('arr_out', {
      inputs: [e3.forEach(seeds), factor],
      output: e3.output.array(IntegerType),
    }, ($, seed, mult, emit) => {
      $(emit(seed.multiply(mult)));
    }));
    const taskObj = decodeTaskObject(await storage.objects.read(repo, arrHash));
    assert.equal(isSplitTask(taskObj), true);
    assert.equal(isForEachTask(taskObj), true);

    const arrRes = await run(arrHash, [[ArrayType(IntegerType), values], [IntegerType, 10n]]);
    await assertOutput(arrRes, ArrayType(IntegerType), [30n, 10n, 40n, 20n]);
    const lines = await logLines(arrHash, arrRes);
    assert.ok(lines.some((line) => /^plan forEach=4 over=\.inputs\.seeds bytes=\d+$/.test(line)), lines.join('\n'));
    const itemLines = lines.filter((line) => /^item \d+\/4 completed task=/.test(line));
    assert.equal(itemLines.length, 4, lines.join('\n'));

    // 2. set output (union)
    const setHash = await deploy(e3.streamTask('set_out', {
      inputs: [e3.forEach(seeds)],
      output: e3.output.set(IntegerType),
    }, ($, seed, emit) => {
      $(emit(seed.remainder(3n)));
    }));
    const setRes = await run(setHash, [[ArrayType(IntegerType), values]]);
    await assertOutput(setRes, SetType(IntegerType), new SortedSet([0n, 1n, 2n], compareFor(IntegerType)));

    // 3. dict output with merge
    const dictHash = await deploy(e3.streamTask('dict_out', {
      inputs: [e3.forEach(seeds)],
      output: e3.output.dict(IntegerType, IntegerType, { merge: (_$, _k, a, b) => a.add(b) }),
    }, ($, seed, emit) => {
      $(emit(seed.remainder(2n), seed));
    }));
    const dictRes = await run(dictHash, [[ArrayType(IntegerType), values]]);
    await assertOutput(dictRes, DictType(IntegerType, IntegerType),
      new SortedMap<bigint, bigint>([[0n, 6n], [1n, 4n]], compareFor(IntegerType)));

    // 4. fold output (non-commutative string concat verifies exact item order)
    const foldHash = await deploy(e3.streamTask('fold_out', {
      inputs: [e3.forEach(seeds)],
      output: e3.output.fold(StringType, {
        zero: '',
        combine: ($, a, b) => East.equal(a, '').ifElse(($) => b, ($) => East.equal(b, '').ifElse(($) => a, ($) => East.str`${a},${b}`)),
      }),
    }, ($, seed, emit) => {
      $(emit(East.str`${seed}`));
    }));
    const foldRes = await run(foldHash, [[ArrayType(IntegerType), values]]);
    await assertOutput(foldRes, StringType, '3,1,4,2');
  });

  it('fans out Set elements in East key order', async () => {
    const regions = e3.input('regions', SetType(StringType));
    const taskHash = await deploy(e3.streamTask('set_each', {
      inputs: [e3.forEach(regions)],
      output: e3.output.array(StringType),
    }, ($, region, emit) => {
      $(emit(region.upperCase()));
    }));

    const inputSet = new SortedSet(['west', 'east', 'south', 'north'], compareFor(StringType));
    const res = await run(taskHash, [[SetType(StringType), inputSet]]);
    await assertOutput(res, ArrayType(StringType), ['EAST', 'NORTH', 'SOUTH', 'WEST']);
  });

  it('fans out Dict entries as { key, value } in East key order and allows the whole Dict unmarked beside it', async () => {
    const SpecType = StructType({ scale: FloatType, offset: FloatType });
    const SpecsType = DictType(StringType, SpecType);
    const specs = e3.input('specs', SpecsType);

    const taskHash = await deploy(e3.streamTask('dict_each', {
      inputs: [e3.forEach(specs), specs],
      output: e3.output.dict(StringType, FloatType),
    }, ($, entry, allSpecs, emit) => {
      $(emit(entry.key, entry.value.scale.multiply(allSpecs.size().toFloat()).add(entry.value.offset)));
    }));

    const inputDict = new SortedMap<string, { scale: number; offset: number }>([
      ['c', { scale: 3.0, offset: 0.5 }],
      ['a', { scale: 1.0, offset: 0.25 }],
      ['b', { scale: 2.0, offset: 0.75 }],
    ], compareFor(StringType));
    const res = await run(taskHash, [[SpecsType, inputDict], [SpecsType, inputDict]]);
    await assertOutput(res, DictType(StringType, FloatType), new SortedMap<string, number>([
      ['a', 3.25],
      ['b', 6.75],
      ['c', 9.5],
    ], compareFor(StringType)));
  });

  it('handles 0-item collections across array, set, dict, and fold (including collection-typed fold.zero) with 0 units run', async () => {
    const seeds = e3.input('seeds', ArrayType(IntegerType));

    const arrHash = await deploy(e3.streamTask('empty_arr', {
      inputs: [e3.forEach(seeds)],
      output: e3.output.array(IntegerType),
    }, ($, seed, emit) => { $(emit(seed)); }));
    const arrRes = await run(arrHash, [[ArrayType(IntegerType), []]]);
    await assertOutput(arrRes, ArrayType(IntegerType), []);
    const arrLines = await logLines(arrHash, arrRes);
    assert.ok(arrLines.some((line) => /^plan forEach=0 over=\.inputs\.seeds bytes=\d+$/.test(line)), arrLines.join('\n'));
    assert.equal(arrLines.filter((line) => line.startsWith('item ')).length, 0);
    // Second run hits whole-task execution cache.
    const arrCached = await run(arrHash, [[ArrayType(IntegerType), []]]);
    assert.equal(arrCached.cached, true);
    assert.equal(arrCached.outputHash, arrRes.outputHash);

    const setHash = await deploy(e3.streamTask('empty_set', {
      inputs: [e3.forEach(seeds)],
      output: e3.output.set(IntegerType),
    }, ($, seed, emit) => { $(emit(seed)); }));
    await assertOutput(await run(setHash, [[ArrayType(IntegerType), []]]), SetType(IntegerType), new SortedSet([], compareFor(IntegerType)));

    const dictHash = await deploy(e3.streamTask('empty_dict', {
      inputs: [e3.forEach(seeds)],
      output: e3.output.dict(IntegerType, StringType),
    }, ($, seed, emit) => { $(emit(seed, East.str`${seed}`)); }));
    await assertOutput(await run(dictHash, [[ArrayType(IntegerType), []]]), DictType(IntegerType, StringType), new SortedMap([], compareFor(IntegerType)));

    const scalarFoldHash = await deploy(e3.streamTask('empty_scalar_fold', {
      inputs: [e3.forEach(seeds)],
      output: e3.output.fold(IntegerType, { zero: 42n, combine: (_$, a, b) => a.add(b) }),
    }, ($, seed, emit) => { $(emit(seed)); }));
    await assertOutput(await run(scalarFoldHash, [[ArrayType(IntegerType), []]]), IntegerType, 42n);

    // Collection-typed fold.zero must go through the store's collection door.
    const collFoldHash = await deploy(e3.streamTask('empty_coll_fold', {
      inputs: [e3.forEach(seeds)],
      output: e3.output.fold(ArrayType(IntegerType), { zero: [7n, 8n], combine: ($, a, b) => a.concat(b) }),
    }, ($, seed, emit) => { $(emit([seed])); }));
    const collFoldRes = await run(collFoldHash, [[ArrayType(IntegerType), []]]);
    await assertOutput(collFoldRes, ArrayType(IntegerType), [7n, 8n]);
    const opened = await DatasetSegments.open(storage, repo, collFoldRes.outputHash!);
    assert.equal(opened.elementCount, 2);
  });

  it('runs a 1-item collection unwrapped (own: false), handles 0 emitted items, and hits cache when a second item is added', async () => {
    const seeds = e3.input('seeds', ArrayType(IntegerType));
    const taskHash = await deploy(e3.streamTask('single_then_two', {
      inputs: [e3.forEach(seeds)],
      output: e3.output.array(IntegerType),
    }, ($, seed, emit) => {
      $(emit(seed.multiply(10n)));
    }));

    const one = await run(taskHash, [[ArrayType(IntegerType), [5n]]]);
    await assertOutput(one, ArrayType(IntegerType), [50n]);
    const oneOwn = await storage.refs.executionGetLatest(repo, taskHash, one.inputsHash);
    assert.ok(oneOwn?.type === 'success' && oneOwn.value.unit === false && oneOwn.value.plan.type === 'some',
      '1-item forEach records its own task execution with a plan, separate from the unwrapped item unit');
    const oneLines = await logLines(taskHash, one);
    assert.ok(oneLines.some((line) => /^item 1\/1 completed task=/.test(line)), oneLines.join('\n'));

    // Adding a second item reuses the cached unit for 5n.
    const two = await run(taskHash, [[ArrayType(IntegerType), [5n, 9n]]]);
    await assertOutput(two, ArrayType(IntegerType), [50n, 90n]);
    const twoLines = await logLines(taskHash, two);
    assert.ok(twoLines.some((line) => /^item 1\/2 cached task=/.test(line)), twoLines.join('\n'));
    assert.ok(twoLines.some((line) => /^item 2\/2 completed task=/.test(line)), twoLines.join('\n'));

    // 1-item emitting nothing into a Set/Dict still yields an empty canonical collection.
    const silentHash = await deploy(e3.streamTask('silent_one', {
      inputs: [e3.forEach(seeds)],
      output: e3.output.dict(IntegerType, IntegerType),
    }, ($, seed, emit) => {
      $.if(East.less(seed, 0n), ($) => { $(emit(seed, seed)); });
    }));
    await assertOutput(await run(silentHash, [[ArrayType(IntegerType), [5n]]]),
      DictType(IntegerType, IntegerType), new SortedMap([], compareFor(IntegerType)));
  });

  it('coalesces duplicate Array elements into a single unit execution while preserving multiplicity and order', async () => {
    const seeds = e3.input('seeds', ArrayType(IntegerType));
    const taskHash = await deploy(e3.streamTask('dup_arr', {
      inputs: [e3.forEach(seeds)],
      output: e3.output.array(IntegerType),
    }, ($, seed, emit) => {
      $(emit(seed.multiply(10n)));
    }));

    const ranInputs: string[] = [];
    const result = await run(taskHash, [[ArrayType(IntegerType), [2n, 5n, 2n, 7n, 2n]]], {
      body: (request, local) => {
        if (request.role === 'unit') ranInputs.push(request.ids.inHash);
        return local();
      },
    });
    await assertOutput(result, ArrayType(IntegerType), [20n, 50n, 20n, 70n, 20n]);
    assert.equal(ranInputs.length, 3, `only 3 distinct elements should execute, ran ${ranInputs.length}`);
    const lines = await logLines(taskHash, result);
    assert.equal(lines.filter((line) => /^item \d+\/5 completed /.test(line)).length, 3, lines.join('\n'));
    assert.equal(lines.filter((line) => /^item \d+\/5 cached /.test(line)).length, 2, lines.join('\n'));
  });

  it('reuses cached per-item units when extending, shrinking, or editing one entry, and reruns all on unmarked input change', async () => {
    // 1. Extending & shrinking an Array of seeds
    const seeds = e3.input('seeds', ArrayType(IntegerType));
    const scale = e3.input('scale', IntegerType);
    const arrHash = await deploy(e3.streamTask('cache_arr', {
      inputs: [e3.forEach(seeds), scale],
      output: e3.output.fold(IntegerType, { zero: 0n, combine: (_$, a, b) => a.add(b) }),
    }, ($, seed, mult, emit) => {
      $(emit(seed.multiply(mult)));
    }));

    const first = await run(arrHash, [[ArrayType(IntegerType), [1n, 2n, 3n]], [IntegerType, 10n]]);
    await assertOutput(first, IntegerType, 60n);

    // Append 2 seeds: items 1..3 cached, 4..5 completed.
    const extended = await run(arrHash, [[ArrayType(IntegerType), [1n, 2n, 3n, 4n, 5n]], [IntegerType, 10n]]);
    await assertOutput(extended, IntegerType, 150n);
    const extLines = await logLines(arrHash, extended);
    assert.equal(extLines.filter((line) => /^item \d+\/5 cached /.test(line)).length, 3, extLines.join('\n'));
    assert.equal(extLines.filter((line) => /^item \d+\/5 completed /.test(line)).length, 2, extLines.join('\n'));

    // Shrink to subset: 0 items execute, both cached.
    const shrunk = await run(arrHash, [[ArrayType(IntegerType), [2n, 5n]], [IntegerType, 10n]]);
    await assertOutput(shrunk, IntegerType, 70n);
    const shrunkLines = await logLines(arrHash, shrunk);
    assert.equal(shrunkLines.filter((line) => /^item \d+\/2 cached /.test(line)).length, 2, shrunkLines.join('\n'));
    assert.equal(shrunkLines.filter((line) => /^item \d+\/2 completed /.test(line)).length, 0, shrunkLines.join('\n'));

    // Change unmarked broadcast input: all items rerun.
    const changedBroadcast = await run(arrHash, [[ArrayType(IntegerType), [2n, 5n]], [IntegerType, 100n]]);
    await assertOutput(changedBroadcast, IntegerType, 700n);
    const bcastLines = await logLines(arrHash, changedBroadcast);
    assert.equal(bcastLines.filter((line) => /^item \d+\/2 completed /.test(line)).length, 2, bcastLines.join('\n'));

    // 2. Editing a single entry in a Dict reruns only that entry
    const SpecsType = DictType(StringType, IntegerType);
    const specs = e3.input('specs', SpecsType);
    const dictHash = await deploy(e3.streamTask('cache_dict', {
      inputs: [e3.forEach(specs)],
      output: e3.output.dict(StringType, IntegerType),
    }, ($, entry, emit) => {
      $(emit(entry.key, entry.value.multiply(3n)));
    }));
    const d1 = new SortedMap<string, bigint>([['a', 1n], ['b', 2n], ['c', 3n], ['d', 4n]], compareFor(StringType));
    await assertOutput(await run(dictHash, [[SpecsType, d1]]), SpecsType,
      new SortedMap<string, bigint>([['a', 3n], ['b', 6n], ['c', 9n], ['d', 12n]], compareFor(StringType)));

    const d2 = new SortedMap<string, bigint>([['a', 1n], ['b', 20n], ['c', 3n], ['d', 4n]], compareFor(StringType));
    const edited = await run(dictHash, [[SpecsType, d2]]);
    await assertOutput(edited, SpecsType,
      new SortedMap<string, bigint>([['a', 3n], ['b', 60n], ['c', 9n], ['d', 12n]], compareFor(StringType)));
    const editLines = await logLines(dictHash, edited);
    assert.equal(editLines.filter((line) => /^item \d+\/4 cached /.test(line)).length, 3, editLines.join('\n'));
    assert.equal(editLines.filter((line) => /^item \d+\/4 completed /.test(line)).length, 1, editLines.join('\n'));
  });

  it('handles nested collection items and estimates memory under firstWave: estimate', async () => {
    const GroupsType = ArrayType(ArrayType(IntegerType));
    const groups = e3.input('groups', GroupsType);
    const taskHash = await deploy(e3.streamTask('nested_groups', {
      inputs: [e3.forEach(groups)],
      output: e3.output.array(IntegerType),
    }, ($, group, emit) => {
      $(emit(group.sum()));
    }));

    const data: bigint[][] = [[1n, 2n, 3n], [], [10n, 20n]];
    const inputHash = await datasetWrite(storage, repo, data, GroupsType);
    const taskObj = decodeTaskObject(await storage.objects.read(repo, taskHash));
    const result = await taskExecute(storage, repo, taskHash, [inputHash], { firstWave: 'estimate' });
    await assertOutput(result, ArrayType(IntegerType), [6n, 0n, 30n]);
    const lines = await logLines(taskHash, result);
    assert.ok(lines.some((line) => /^wave items units=3 estimate=\d+ from=rows$/.test(line)), lines.join('\n'));

    // Also verify piecesWeight directly on both collection and scalar item units.
    const split = await SplitTask.open(storage, repo, taskHash, taskObj, [inputHash],
      { inHash: inputsHash([inputHash]), executionId: uuidv7(), startTime: Date.now() }, { firstWave: 'estimate' }, null, null);
    assert.ok(split instanceof SplitTask);
    const estimate = await piecesWeight(storage, repo, taskObj, [inputHash], split.stage.units);
    assert.ok(estimate > 64 * 2 ** 20, `expected > 64 MiB runner baseline, got ${estimate}`);
    await split.cancel();
  });

  it('attributes failure to the lowest failing item index and enforces MAX_FOR_EACH_UNITS at runtime', async () => {
    const seeds = e3.input('seeds', ArrayType(IntegerType));
    const pickyHash = await deploy(e3.streamTask('picky_each', {
      inputs: [e3.forEach(seeds)],
      output: e3.output.array(IntegerType),
    }, ($, seed, emit) => {
      $.if(East.equal(seed, 20n), ($) => $.error(East.str`bad item ${seed}`));
      $.if(East.equal(seed, 40n), ($) => $.error(East.str`bad item ${seed}`));
      $(emit(seed));
    }));

    const failed = await run(pickyHash, [[ArrayType(IntegerType), [10n, 20n, 30n, 40n, 50n]]]);
    assert.equal(failed.state, 'failed');
    assert.equal(failed.exitCode, 1);
    assert.match(failed.error ?? '', /^Item 2 of 5 failed \(exit code 1\): .*bad item 20/s);

    // Exceeding MAX_FOR_EACH_UNITS (1,000) fails cleanly during planning.
    const tooMany = Array.from({ length: MAX_FOR_EACH_UNITS + 1 }, (_, i) => BigInt(i));
    const capped = await run(pickyHash, [[ArrayType(IntegerType), tooMany]]);
    assert.equal(capped.state, 'error');
    assert.match(capped.error ?? '',
      new RegExp(`Failed to plan the task's items: forEach input 1 has ${MAX_FOR_EACH_UNITS + 1} items, exceeding the limit of ${MAX_FOR_EACH_UNITS} — use e3\\.partition for large collections`));
  });

  it('resumes a forEach stage mid-way from its $plan, replaying completed items from cache', async () => {
    const seeds = e3.input('seeds', ArrayType(IntegerType));
    const taskHash = await deploy(e3.streamTask('resumed_each', {
      inputs: [e3.forEach(seeds)],
      output: e3.output.fold(IntegerType, { zero: 0n, combine: (_$, a, b) => a.add(b) }),
    }, ($, seed, emit) => {
      $(emit(seed.multiply(2n)));
    }));
    const inputHash = await datasetWrite(storage, repo, [1n, 2n, 3n, 4n], ArrayType(IntegerType));
    const taskObj = decodeTaskObject(await storage.objects.read(repo, taskHash));
    const ids = { inHash: inputsHash([inputHash]), executionId: uuidv7(), startTime: Date.now() };

    const first = await SplitTask.open(storage, repo, taskHash, taskObj, [inputHash], ids, {}, null, null);
    assert.ok(first instanceof SplitTask);
    const planHash = first.stage.plan!;
    assert.equal(first.stage.units.length, 4);
    // Execute only the first two items.
    for (let i = 0; i < 2; i++) {
      const unit = first.stage.units[i]!;
      const uHash = inputsHash(unit.inputs);
      const res = await taskExecuteBody(storage, repo, taskHash, taskObj, unit.inputs,
        { inHash: uHash, executionId: uuidv7(), startTime: Date.now() }, {}, null, 'unit', true);
      first.unitSettled(i, res);
    }
    await first.suspend();

    // Resume from the plan: first 2 hit cache, last 2 execute, then merge folds all 4.
    const second = await SplitTask.open(storage, repo, taskHash, taskObj, [inputHash],
      { inHash: ids.inHash, executionId: uuidv7(), startTime: Date.now() }, {}, planHash, null);
    assert.ok(second instanceof SplitTask);
    assert.equal(second.resumed, true);
    const settled: ExecutionResult[] = [];
    for (let i = 0; i < second.stage.units.length; i++) {
      const unit = second.stage.units[i]!;
      const uHash = inputsHash(unit.inputs);
      const res = await probeExecutionCache(storage, repo, taskHash, uHash)
        ?? await taskExecuteBody(storage, repo, taskHash, taskObj, unit.inputs,
          { inHash: uHash, executionId: uuidv7(), startTime: Date.now() }, {}, null, 'unit', true);
      second.unitSettled(i, res);
      settled.push(res);
    }
    assert.deepEqual(settled.map((r) => r.cached), [true, true, false, false]);
    assert.equal(await second.advance(settled, []), null, 'advances to combine stage');
    assert.equal(second.stage.units.length, 1);
    const mergeUnit = second.stage.units[0]!;
    const mergeHash = inputsHash(mergeUnit.inputs);
    const mergeRes = await taskExecuteBody(storage, repo, taskHash, taskObj, mergeUnit.inputs,
      { inHash: mergeHash, executionId: uuidv7(), startTime: Date.now() }, {}, mergeUnit.merge, 'unit', true);
    second.unitSettled(0, mergeRes);
    const final = await second.advance([mergeRes], []);
    assert.ok(final !== null);
    await assertOutput(final, IntegerType, 20n);
  });

  it('runs end-to-end through LocalOrchestrator, including duplicate coalescing and 0-item downstream chaining', async () => {
    const seeds = e3.input('seeds', ArrayType(IntegerType), variant('value', [3n, 1n, 3n, 2n]));
    const mapped = e3.streamTask('mapped', {
      inputs: [e3.forEach(seeds)],
      output: e3.output.array(IntegerType),
    }, ($, seed, emit) => {
      $(emit(seed.multiply(5n)));
    });
    const total = e3.task('total', [mapped.output],
      East.function([ArrayType(IntegerType)], IntegerType, ($, xs) => xs.sum()));

    const zip = join(tempDir, 'orch-foreach.zip');
    await e3.export(e3.package('orch-foreach', '1.0.0', total), zip);
    await packageImport(storage, repo, zip);
    await workspaceCreate(storage, repo, 'ws');
    await workspaceDeploy(storage, repo, 'ws', 'orch-foreach', '1.0.0');

    const executedUnits: string[] = [];
    const runner = new LocalTaskRunner(repo, undefined, {
      body: (request, local) => {
        if (request.role === 'unit') executedUnits.push(request.ids.inHash);
        return local();
      },
    });
    const orchestrator = new LocalOrchestrator();
    const run1 = await orchestrator.wait(await orchestrator.start(storage, repo, 'ws', { runner }));
    assert.equal(run1.success, true);
    assert.equal(executedUnits.length, 3, 'duplicate seed 3n coalesced in LocalOrchestrator');
    const out1 = await storage.datasets.read(repo, 'ws', 'tasks/total/output');
    assert.ok(out1?.type === 'value');
    assert.equal(decodeBeast2For(IntegerType)(await readDatasetWhole(storage, repo, out1.value.hash)), 45n);

    // Update seeds to empty array: 0-item forEach completes directly and feeds total -> 0n.
    await workspaceSetDataset(storage, repo, 'ws', [variant('field', 'inputs'), variant('field', 'seeds')], [], ArrayType(IntegerType));
    executedUnits.length = 0;
    const run2 = await orchestrator.wait(await orchestrator.start(storage, repo, 'ws', { runner }));
    assert.equal(run2.success, true);
    assert.equal(executedUnits.length, 0, '0-item forEach runs no units');
    const out2 = await storage.datasets.read(repo, 'ws', 'tasks/total/output');
    assert.ok(out2?.type === 'value');
    assert.equal(decodeBeast2For(IntegerType)(await readDatasetWhole(storage, repo, out2.value.hash)), 0n);

    // Re-running with empty seeds hits cache for both tasks.
    const run3 = await orchestrator.wait(await orchestrator.start(storage, repo, 'ws', { runner }));
    assert.equal(run3.success, true);
    assert.deepEqual([run3.executed, run3.cached], [0, 2]);
  });
});
