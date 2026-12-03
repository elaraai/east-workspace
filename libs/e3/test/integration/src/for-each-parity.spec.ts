/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Per-item fan-out parity across all three stock runners (`east-node`,
 * `east-c`, `east-py`) for `e3.forEach` (issue #1274).
 *
 * Per runner on PATH:
 * - A 10-run Monte Carlo task (`ArrayType(IntegerType)` seeds + broadcast base
 *   seed, calling `Random.seed` and `Random.normal`) folded (`e3.output.fold`)
 *   and emitted as an array (`e3.output.array`) matches a 1-unit serial
 *   `streamTask` over the same seeds bit-for-bit.
 * - Extending the seeds array from 10 to 12 re-runs only the 2 new seeds and
 *   serves the first 10 from the execution cache.
 * - A multi-spec per-item `Dict` task (`e3.forEach(specs)` + broadcast points
 *   array, emitting into `e3.output.dict`) matches a 1-unit serial `streamTask`
 *   over the same specs bit-for-bit.
 * - Editing 1 entry of `specs` re-runs only that 1 spec and serves the rest
 *   from the execution cache.
 *
 * Across all runners on PATH, the deterministic multi-spec task writes the
 * exact same manifest hash.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import e3, { type Runner, type TaskDef } from '@elaraai/e3';
import {
  ArrayType,
  DictType,
  East,
  FloatType,
  IntegerType,
  SortedMap,
  StringType,
  StructType,
  compareFor,
  decodeBeast2For,
  encodeBeast2For,
  encodeBeast2PagedFor,
} from '@elaraai/east';
import { Random } from '@elaraai/east-node-std';
import { LocalStorage, readDatasetWhole, workspaceGetDatasetHash } from '@elaraai/e3-core';
import { createTestDir, removeTestDir, runE3Command } from './helpers.js';

const SeedsType = ArrayType(IntegerType);
const StatsType = StructType({ count: IntegerType, sum: FloatType });
const SpecType = StructType({ scale: FloatType, bias: FloatType });
const SpecsType = DictType(StringType, SpecType);
const PointsType = ArrayType(FloatType);
const ScoresType = DictType(StringType, FloatType);

const DRAWS_PER_RUN = 20n;
const INITIAL_SEEDS = Array.from({ length: 10 }, (_, i) => BigInt(i));
const EXTENDED_SEEDS = Array.from({ length: 12 }, (_, i) => BigInt(i));
const BASE_SEED = 1000n;
const POINTS = [1.0, 2.5, 4.0, -1.5, 3.0];

/** Six deterministic specs keyed by name. */
function makeSpecs(overrideC?: { scale: number; bias: number }): SortedMap<string, { scale: number; bias: number }> {
  return new SortedMap<string, { scale: number; bias: number }>([
    ['spec_a', { scale: 1.0, bias: 0.5 }],
    ['spec_b', { scale: 2.0, bias: -0.25 }],
    ['spec_c', overrideC ?? { scale: 0.5, bias: 1.0 }],
    ['spec_d', { scale: -1.5, bias: 2.0 }],
    ['spec_e', { scale: 3.0, bias: 0.0 }],
    ['spec_f', { scale: 0.25, bias: 0.75 }],
  ], compareFor(StringType));
}

/** Shared East helper for one Monte Carlo trial: seed RNG and sum N(0, 1) draws. */
const runTrial = East.function([IntegerType], FloatType, ($, seed) => {
  $(Random.seed(seed));
  const acc = $.let(0.0);
  const i = $.let(0n);
  $.while(East.less(i, DRAWS_PER_RUN), ($) => {
    $.assign(acc, acc.add(Random.normal()));
    $.assign(i, i.add(1n));
  });
  return acc;
});

/** Shared East helper for scoring one spec over the broadcast points array. */
const scoreSpec = East.function([SpecType, PointsType], FloatType, ($, spec, points) => {
  const total = $.let(0.0);
  $.for(points, ($, p) => {
    $.assign(total, total.add(p.multiply(spec.scale).add(spec.bias)));
  });
  return total;
});

/** Builds the forEach vs serial parity package for one stock runner. */
function parityPackage(name: string, runner: Runner) {
  const seeds = e3.input('seeds', SeedsType);
  const baseSeed = e3.input('base_seed', IntegerType);
  const specs = e3.input('specs', SpecsType);
  const points = e3.input('points', PointsType);

  const mcArray = e3.streamTask('mc_array', {
    inputs: [e3.forEach(seeds), baseSeed],
    output: e3.output.array(FloatType),
    runner,
  }, ($, seed, base, emit) => {
    $(emit(runTrial(base.add(seed))));
  });
  const mcArraySerial = e3.streamTask('mc_array_serial', {
    inputs: [seeds, baseSeed],
    output: e3.output.array(FloatType),
    runner,
  }, ($, allSeeds, base, emit) => {
    $.for(allSeeds, ($, seed) => {
      $(emit(runTrial(base.add(seed))));
    });
  });

  const mcFold = e3.streamTask('mc_fold', {
    inputs: [e3.forEach(seeds), baseSeed],
    output: e3.output.fold(StatsType, {
      zero: { count: 0n, sum: 0.0 },
      combine: (_$, a, b) => ({ count: a.count.add(b.count), sum: a.sum.add(b.sum) }),
    }),
    runner,
  }, ($, seed, base, emit) => {
    $(emit({ count: 1n, sum: runTrial(base.add(seed)) }));
  });
  const mcFoldSerial = e3.streamTask('mc_fold_serial', {
    inputs: [seeds, baseSeed],
    output: e3.output.fold(StatsType, {
      zero: { count: 0n, sum: 0.0 },
      combine: (_$, a, b) => ({ count: a.count.add(b.count), sum: a.sum.add(b.sum) }),
    }),
    runner,
  }, ($, allSeeds, base, emit) => {
    $.for(allSeeds, ($, seed) => {
      $(emit({ count: 1n, sum: runTrial(base.add(seed)) }));
    });
  });

  const specsEach = e3.streamTask('specs_each', {
    inputs: [e3.forEach(specs), points],
    output: e3.output.dict(StringType, FloatType),
    runner,
  }, ($, entry, pts, emit) => {
    $(emit(entry.key, scoreSpec(entry.value, pts)));
  });
  const specsSerial = e3.streamTask('specs_serial', {
    inputs: [specs, points],
    output: e3.output.dict(StringType, FloatType),
    runner,
  }, ($, allSpecs, pts, emit) => {
    $.for(allSpecs, ($, spec, key) => {
      $(emit(key, scoreSpec(spec, pts)));
    });
  });

  const tasks = { mcArray, mcArraySerial, mcFold, mcFoldSerial, specsEach, specsSerial };
  return { tasks, pkg: e3.package(name, '1.0.0', ...Object.values(tasks)) };
}

/** Whether `binary` resolves on PATH and answers `version`. */
function onPath(binary: string): boolean {
  return spawnSync(binary, ['version'], { stdio: 'ignore', shell: process.platform === 'win32' }).status === 0;
}

const RUNNERS: { name: string; runner: Runner }[] = [
  { name: 'east-node', runner: { runtime: 'east-node', platforms: ['@elaraai/east-node-std'] } },
  { name: 'east-c', runner: { runtime: 'east-c', platforms: ['east-c-std'] } },
  { name: 'east-py', runner: { runtime: 'east-py', platforms: ['east-py-std'] } },
];

/** Deterministic multi-spec output hashes across runners for cross-runner parity. */
const writtenSpecs = new Map<string, string>();

describe('e3.forEach parity across runners', () => {
  let inputDir: string;
  const inputFiles: Record<string, string> = {};

  before(() => {
    inputDir = createTestDir();
    mkdirSync(inputDir, { recursive: true });
    const files: Record<string, Uint8Array> = {
      seeds: encodeBeast2PagedFor(SeedsType)(INITIAL_SEEDS),
      seeds_extended: encodeBeast2PagedFor(SeedsType)(EXTENDED_SEEDS),
      base_seed: encodeBeast2For(IntegerType)(BASE_SEED),
      specs: encodeBeast2PagedFor(SpecsType)(makeSpecs()),
      specs_edited: encodeBeast2PagedFor(SpecsType)(makeSpecs({ scale: 9.0, bias: 1.0 })),
      points: encodeBeast2PagedFor(PointsType)(POINTS),
    };
    for (const [name, bytes] of Object.entries(files)) {
      inputFiles[name] = join(inputDir, `${name}.beast2`);
      writeFileSync(inputFiles[name], bytes);
    }
  });

  after(() => {
    removeTestDir(inputDir);
  });

  for (const { name, runner } of RUNNERS) {
    describe(name, { skip: onPath(name) ? false : `${name} not on PATH` }, () => {
      let dir: string;
      let repo: string;
      let tasks: ReturnType<typeof parityPackage>['tasks'];
      const storage = new LocalStorage();

      const outputHash = async (task: TaskDef): Promise<string> => {
        const { hash } = await workspaceGetDatasetHash(storage, repo, 'ws', task.output.path);
        assert.ok(hash !== null, `${task.name} has an output`);
        return hash;
      };

      const itemLines = async (task: string): Promise<string[]> => {
        const logs = await runE3Command(['task', 'logs', repo, `ws.${task}`, '--all'], dir);
        assert.equal(logs.exitCode, 0, logs.stderr);
        return logs.stdout.split('\n').filter((line) => line.startsWith('item '));
      };

      before(async () => {
        dir = createTestDir();
        mkdirSync(dir, { recursive: true });
        repo = join(dir, 'repo');
        const packageName = `foreach_parity_${name.replace('-', '_')}`;
        const built = parityPackage(packageName, runner);
        tasks = built.tasks;
        const zip = join(dir, 'foreach-parity.zip');
        await e3.export(built.pkg, zip);

        for (const args of [
          ['repo', 'create', repo],
          ['package', 'import', repo, zip],
          ['workspace', 'create', repo, 'ws'],
          ['workspace', 'deploy', repo, 'ws', `${packageName}@1.0.0`],
          ['dataset', 'set', repo, 'ws.seeds', '--from-file', inputFiles['seeds']!],
          ['dataset', 'set', repo, 'ws.base_seed', '--from-file', inputFiles['base_seed']!],
          ['dataset', 'set', repo, 'ws.specs', '--from-file', inputFiles['specs']!],
          ['dataset', 'set', repo, 'ws.points', '--from-file', inputFiles['points']!],
        ]) {
          const res = await runE3Command(args, dir);
          assert.equal(res.exitCode, 0, `e3 ${args.join(' ')}:\n${res.stderr}\n${res.stdout}`);
        }
        const runRes = await runE3Command(['dataflow', 'run', repo, 'ws'], dir);
        assert.equal(runRes.exitCode, 0, `dataflow run:\n${runRes.stderr}\n${runRes.stdout}`);
      });

      after(() => {
        removeTestDir(dir);
      });

      it('10-run Monte Carlo array matches a 1-unit serial run bit-for-bit', async () => {
        const lines = await itemLines('mc_array');
        assert.equal(lines.filter((line) => /^item \d+\/10 completed /.test(line)).length, 10, lines.join('\n'));
        assert.equal(await outputHash(tasks.mcArray), await outputHash(tasks.mcArraySerial));
        const arr = decodeBeast2For(ArrayType(FloatType))(await readDatasetWhole(storage, repo, await outputHash(tasks.mcArray)));
        assert.equal(arr.length, 10);
      });

      it('10-run Monte Carlo fold matches a 1-unit serial run bit-for-bit', async () => {
        const lines = await itemLines('mc_fold');
        assert.equal(lines.filter((line) => /^item \d+\/10 completed /.test(line)).length, 10, lines.join('\n'));
        assert.equal(await outputHash(tasks.mcFold), await outputHash(tasks.mcFoldSerial));
        const stats = decodeBeast2For(StatsType)(await readDatasetWhole(storage, repo, await outputHash(tasks.mcFold)));
        assert.equal(stats.count, 10n);
      });

      it('multi-spec per-item Dict matches a 1-unit serial run bit-for-bit', async () => {
        const lines = await itemLines('specs_each');
        assert.equal(lines.filter((line) => /^item \d+\/6 completed /.test(line)).length, 6, lines.join('\n'));
        const hash = await outputHash(tasks.specsEach);
        assert.equal(hash, await outputHash(tasks.specsSerial));
        writtenSpecs.set(name, hash);
        const scores = decodeBeast2For(ScoresType)(await readDatasetWhole(storage, repo, hash));
        assert.equal(scores.size, 6);
      });

      it('extending seeds from 10 to 12 and editing 1 spec re-run only the new/changed items', async () => {
        for (const args of [
          ['dataset', 'set', repo, 'ws.seeds', '--from-file', inputFiles['seeds_extended']!],
          ['dataset', 'set', repo, 'ws.specs', '--from-file', inputFiles['specs_edited']!],
          ['dataflow', 'run', repo, 'ws'],
        ]) {
          const res = await runE3Command(args, dir);
          assert.equal(res.exitCode, 0, `e3 ${args.join(' ')}:\n${res.stderr}\n${res.stdout}`);
        }

        // Monte Carlo array: 10 cached, 2 completed, still matches serial 12-seed run.
        const mcLines = await itemLines('mc_array');
        assert.equal(mcLines.filter((line) => /^item \d+\/12 cached /.test(line)).length, 10, mcLines.join('\n'));
        assert.equal(mcLines.filter((line) => /^item \d+\/12 completed /.test(line)).length, 2, mcLines.join('\n'));
        assert.equal(await outputHash(tasks.mcArray), await outputHash(tasks.mcArraySerial));
        assert.equal(await outputHash(tasks.mcFold), await outputHash(tasks.mcFoldSerial));

        // Multi-spec Dict: 5 cached, 1 completed, still matches serial run.
        const specLines = await itemLines('specs_each');
        assert.equal(specLines.filter((line) => /^item \d+\/6 cached /.test(line)).length, 5, specLines.join('\n'));
        assert.equal(specLines.filter((line) => /^item \d+\/6 completed /.test(line)).length, 1, specLines.join('\n'));
        assert.equal(await outputHash(tasks.specsEach), await outputHash(tasks.specsSerial));
      });
    });
  }

  it('produces the exact same multi-spec manifest across all runners on PATH', {
    skip: RUNNERS.filter(({ name }) => onPath(name)).length < 2 ? 'fewer than two runners on PATH' : false,
  }, () => {
    const [first, ...rest] = [...writtenSpecs];
    assert.ok(first !== undefined && rest.length > 0, `outputs from ${writtenSpecs.size} runner(s)`);
    for (const [runnerName, hash] of rest) {
      assert.equal(hash, first[1], `${runnerName}'s specs_each manifest differs from ${first[0]}'s`);
    }
  });
});
