/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A mutation's program and its apply in one launch on this machine
 * (`LocalTaskRunner.executeMutation`, #1990), with real runner processes.
 *
 * The program here emits the delta it is given, so each case is one delta and
 * the collections it is applied to, and what the launch answers is held to what
 * the same changes come to on whole values (`verify/delta-model.ts`). The
 * runners are found in a
 * project of the test's own: scripts that note each run and then are the real
 * runner, or do in its place what a broken one does. So a case says how many
 * processes a launch takes, and what an east-c that is of an earlier release,
 * crashes or is killed comes to.
 */

import { describe, it, before, beforeEach, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ArrayType, DictType, East, FunctionType, IntegerType, NullType, SortedMap, StringType, StructType, VariantType,
  compareFor, diffFor, encodeBeast2For, encodeEastIR, none, some, toEastTypeValue, variant, type EastType, type ValueTypeOf,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import {
  DELTA_CONFLICT, DELTA_EXTERNAL, RecordIndexObjectType, RecordSummaryTotalsType, TASK_OBJECT_KIND, TWO_PASS_PROGRAM_KIND, TaskObjectType,
  encodeDatasetBlob, encodeTwoPassProgram, mutationDeltaType, type DeltaTarget,
} from '@elaraai/e3-types';
import { DatasetSegments } from '../dataset-open.js';
import { inputsHash } from '../executions.js';
import { packageImport } from '../package-files.js';
import { packageRead } from '../packages.js';
import { executeLaunch } from '../record-launch.js';
import type { StorageBackend } from '../storage/interfaces.js';
import { LocalStorage } from '../storage/local/index.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo, stockRuntimesOnPath, watchObjects } from '../test-helpers.js';
import { datasetWrite } from '../trees.js';
import { modelApplied } from '../verify/delta-model.js';
import type { MutationResult, MutationTargets, TaskExecuteOptions } from './interfaces.js';
import { LocalTaskRunner, type LocalTaskRunnerOptions } from './LocalTaskRunner.js';
import { scratchRoot } from './scratch.js';

const JobType = StructType({ press: StringType, hours: IntegerType });
type Job = ValueTypeOf<typeof JobType>;
const JobsType = DictType(StringType, JobType);
const PressType = StructType({ press: StringType });
const LoadKeyType = StructType({ ik: PressType, k: NullType });
const LoadType = DictType(LoadKeyType, RecordSummaryTotalsType);
const TARGETS: DeltaTarget[] = [
  { name: 'primary', keyType: StringType, collectionType: JobsType },
  { name: 'run_load', keyType: LoadKeyType, collectionType: LoadType, summary: true },
];
const DeltaType = mutationDeltaType(TARGETS);

const N = 20_000;
const idOf = (i: number): string => `j-${String(i).padStart(6, '0')}`;
const pressOf = (i: number): string => `P-${String(i).padStart(5, '0')}`;
const jobOf = (i: number): Job => ({ press: pressOf(i % 4_000), hours: BigInt(i % 9) });
const loadKey = (press: string) => ({ ik: { press }, k: null });
const jobDiff = diffFor(JobType) as (a: Job, b: Job) => unknown;
const add = (count: bigint) => variant('add', { count, ms: 0n });

/** An entry of a delta: its target, its key and its op. */
type Entry = [target: string, key: unknown, op: unknown];

/** A job's hours changed, and a job taken from its press's total. */
const edited: Entry[] = [
  ['primary', idOf(10_000), variant('update', jobDiff(jobOf(10_000), { ...jobOf(10_000), hours: 99n }))],
  ['run_load', loadKey(pressOf(7)), add(-1n)],
];

describe('a mutation\'s program and its apply in one launch', {
  skip: process.platform === 'win32' ? 'the runners here are POSIX shell scripts' : false,
}, () => {
  let repo: string;
  let tempDir: string;
  let project: string;
  let storage: LocalStorage;
  /** The program that emits the delta it is given, on east-c naming no
   *  platform, as a record's is. */
  let emits: string;
  let targets: Extract<MutationTargets, { kind: 'plain' }>;
  /** The object of a summary by press. */
  let summary: string;
  let cwd: string;

  before(async () => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage(dirname(repo));
    emits = await programOf('emits', DeltaType);
    summary = await storage.objects.write(repo, encodeBeast2For(RecordIndexObjectType)({
      keyIr: 'a'.repeat(64), multi: false, valueIr: none, keyType: toEastTypeValue(PressType), valueType: toEastTypeValue(RecordSummaryTotalsType),
      buildIr: 'b'.repeat(64), runner: variant('east_c', { platforms: [], decode: variant('lazy', null) }), form: variant('summary', { mergeIr: 'c'.repeat(64) }),
    }));
    const loads = new Map<string, bigint>();
    for (let i = 0; i < N; i++) loads.set(jobOf(i).press, (loads.get(jobOf(i).press) ?? 0n) + 1n);
    targets = {
      kind: 'plain',
      targets: new Map([
        ['primary', await datasetWrite(storage, repo, sorted(StringType, Array.from({ length: N }, (_, i) => [idOf(i), jobOf(i)])), JobsType)],
        ['run_load', await datasetWrite(storage, repo, sorted(LoadKeyType, [...loads].map(([press, count]) => [loadKey(press), { count, ms: 0n }])), LoadType)],
      ]),
      indexes: new Map([['run_load', summary]]),
    };
  });
  after(() => {
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });
  beforeEach(() => {
    project = join(tempDir, 'project');
    mkdirSync(join(project, 'node_modules', '.bin'), { recursive: true });
    cwd = process.cwd();
    process.chdir(project);
    runnerScript('east-c');
    runnerScript('east-node');
  });
  afterEach(() => {
    process.chdir(cwd);
    rmSync(project, { recursive: true, force: true });
    const root = scratchRoot(repo);
    assert.deepEqual(existsSync(root) ? readdirSync(root) : [], [], 'no launch leaves its directory behind');
  });

  const sorted = (type: EastType, entries: Iterable<[unknown, unknown]>): SortedMap<unknown, unknown> =>
    new SortedMap(entries, compareFor(toEastTypeValue(type)) as (a: unknown, b: unknown) => -1 | 0 | 1);

  /** Deploys a program that emits the delta of a type it is given, and
   *  answers its task. */
  function programOf(name: string, type: ReturnType<typeof mutationDeltaType>): Promise<string> {
    return deployed(name, e3.package(name, '1.0.0', e3.streamTask(name, {
      inputs: [e3.input(`${name}_delta`, type)],
      output: e3.output.dict(type.key, type.value),
      runner: { runtime: 'east-c', platforms: [] },
    }, ($, delta, emit) => {
      $.for(delta, ($, op, key) => {
        $(emit(key, op));
      });
    })));
  }

  /** Deploys the package of one task, both of a name, and answers the task. */
  async function deployed(name: string, pkg: Parameters<typeof e3.export>[0]): Promise<string> {
    const zip = join(tempDir, `${name}.zip`);
    await e3.export(pkg, zip);
    await packageImport(storage, repo, zip);
    return (await packageRead(storage, repo, name, '1.0.0')).tasks.get(name)!;
  }

  /** Stores a delta. */
  async function deltaOf(entries: Entry[], type = DeltaType): Promise<string> {
    const held = sorted(type.key, entries.map(([target, key, op]): [unknown, unknown] => [variant(target, key), variant(target, op)]));
    return storage.objects.write(repo, await encodeDatasetBlob(type, held, (objects) => storage.objects.writeMany(repo, objects)));
  }

  const eastNode = [process.execPath, join(dirname(fileURLToPath(import.meta.resolve('@elaraai/east-node-cli'))), '..', 'bin', 'east-node.mjs')].map((path) => JSON.stringify(path)).join(' ');
  // With no east-c on this machine its script runs east-node, and so with
  // east-py's, so every case of which runner is tried runs here all the same
  const runtime = (name: 'east-c' | 'east-py'): string =>
    stockRuntimesOnPath().includes(name) ? JSON.stringify(execFileSync('sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim()) : eastNode;
  const eastC = runtime('east-c');
  const runs = { 'east-c': eastC, 'east-node': eastNode, 'east-py': runtime('east-py') };

  /** Puts a runner in the project: it notes that it was run, does `first` when
   *  given it, and then is the real runner. */
  function runnerScript(name: keyof typeof runs, first = ''): void {
    writeFileSync(join(project, 'node_modules', '.bin', name), [
      '#!/bin/sh',
      `echo "${name}" >> ${JSON.stringify(join(project, 'calls'))}`,
      first,
      `exec ${runs[name]} "$@"`,
      '',
    ].join('\n'), { mode: 0o755 });
  }

  /** A runner in a project of only some of the runners, on a machine with no
   *  other. */
  function runnerOfOnly(...names: (keyof typeof runs)[]): LocalTaskRunner {
    const bin = join(project, 'node_modules', '.bin');
    rmSync(bin, { recursive: true });
    mkdirSync(bin);
    for (const name of names) runnerScript(name);
    return new LocalTaskRunner(repo, undefined, { env: { ...process.env, PATH: '/usr/bin:/bin' } });
  }

  /** The runners that were run since it was last asked, a process each. */
  function calls(): string[] {
    const file = join(project, 'calls');
    if (!existsSync(file)) return [];
    const lines = readFileSync(file, 'utf8').trim().split('\n');
    rmSync(file);
    return lines;
  }

  /** Runs a delta's launch, and answers with its execution's log too. */
  async function launch(
    runner: LocalTaskRunner, delta: string, options: TaskExecuteOptions = {}, on: StorageBackend = storage, to: MutationTargets = targets, program = emits,
  ): Promise<MutationResult & { log: string }> {
    const result = await runner.executeMutation(on, { taskHash: program, inputHashes: [delta], targets: to }, { anyRuntime: true, force: true, ...options });
    const log = await storage.logs.read(repo, program, inputsHash([delta]), result.execution.executionId, 'stderr');
    return { ...result, log: log.data };
  }

  /** Asserts a launch applied a delta, to the manifests of the values after. */
  async function assertApplied(result: MutationResult, delta: string): Promise<void> {
    assert.equal(result.execution.state, 'success', result.execution.error);
    assert.equal(result.execution.outputHash, delta, 'the execution\'s output is the delta');
    assert.equal(result.apply.kind, 'applied');
    assert.deepEqual(result.apply, await modelApplied(storage, repo, targets, delta));
  }

  it('applies the delta in its program\'s own process on east-c, to the bytes the store gives the values after, and says where the time went', async () => {
    const delta = await deltaOf(edited);
    const result = await launch(new LocalTaskRunner(repo), delta);
    await assertApplied(result, delta);
    assert.deepEqual(calls(), ['east-c']);
    const took = String.raw`took \d+\.\d ms \(load \d+\.\d, compile \d+\.\d, execute \d+\.\d, output \d+\.\d\)`;
    assert.match(result.log, new RegExp(`^e3: its program ${took}; the patch ${took}\n$`));
    assert.ok(result.execution.peakBytes !== undefined && result.execution.peakBytes > 0);
  });

  it('applies a composite record\'s, each source\'s collections and the merged of them', async () => {
    const KeyType = VariantType({ erp: StringType, own: StringType, shop: StringType });
    const SourcesType = DictType(KeyType, JobType);
    const composite: DeltaTarget[] = [
      { name: 'primary', keyType: KeyType, collectionType: SourcesType },
      { name: 'run_load', keyType: StructType({ ik: StructType({ press: StringType }), k: StringType }), collectionType: LoadType, summary: true },
    ];
    const type = mutationDeltaType(composite, { externalRefusal: true });
    const rowsOf = (source: string, n: number) => datasetWrite(storage, repo, sorted(KeyType, Array.from({ length: n }, (_, i) => [variant(source, idOf(i)), jobOf(i)])), SourcesType);
    const loadOf = (count: bigint) => datasetWrite(storage, repo, sorted(LoadKeyType, Array.from({ length: 3_000 }, (_, i) => [loadKey(pressOf(i)), { count, ms: 0n }])), LoadType);
    const state = {
      sources: new Map([['erp', await rowsOf('erp', 5_000)], ['own', await rowsOf('own', 3_000)], ['shop', await rowsOf('shop', 3_000)]]),
      indexes: new Map([['run_load', {
        index: summary,
        sources: new Map([['erp', await loadOf(3n)], ['own', await loadOf(1n)], ['shop', await loadOf(2n)]]),
        merged: some(await loadOf(6n)),
      }]]),
    };
    const allowed = new Set(['own', 'shop']);
    const delta = await deltaOf([
      ['primary', variant('own', idOf(5)), variant('delete', jobOf(5))],
      ['primary', variant('shop', idOf(2_000)), variant('update', jobDiff(jobOf(2_000), { ...jobOf(2_000), hours: 99n }))],
      ['run_load', { ik: { press: pressOf(5) }, k: 'own' }, add(-1n)],
      ['run_load', { ik: { press: pressOf(9) }, k: 'shop' }, add(1n)],
    ], type);
    const program = await programOf('emits_composite', type);
    const result = await launch(new LocalTaskRunner(repo), delta, {}, storage, { kind: 'composite', state, allowed }, program);
    assert.equal(result.execution.state, 'success', result.execution.error);
    assert.equal(result.apply.kind, 'applied');
    assert.deepEqual(result.apply, await modelApplied(storage, repo, { kind: 'composite', state, allowed }, delta));
    assert.deepEqual(calls(), ['east-c']);

    // A write that may change no source is refused by its program, which its launch reads
    const refusal = await deltaOf([[DELTA_EXTERNAL, "cannot mutate external source 'own'", null]], type);
    const none = await launch(new LocalTaskRunner(repo), refusal, {}, storage, { kind: 'composite', state, allowed: new Set() }, program);
    assert.equal(none.execution.outputHash, refusal);
    assert.deepEqual(none.apply, { kind: 'refused', refusal: 'external', message: "cannot mutate external source 'own'" });
    assert.deepEqual(calls(), ['east-c']);
  });

  it('answers a delta that is empty, or that its program refused, the execution a success', async () => {
    const runner = new LocalTaskRunner(repo);
    const empty = await deltaOf([]);
    await assertApplied(await launch(runner, empty), empty);
    const refused = await launch(runner, await deltaOf([[DELTA_CONFLICT, 'job j-000003 is not as it was read', null], ...edited]));
    assert.equal(refused.execution.state, 'success');
    assert.deepEqual(refused.apply, { kind: 'refused', refusal: 'conflict', message: 'job j-000003 is not as it was read' });
    assert.deepEqual(calls(), ['east-c', 'east-c']);
  });

  it('fails with the words of a program that raised, and nothing of e3\'s after them', async () => {
    const program = await deployed('raises', e3.package('raises', '1.0.0', e3.streamTask('raises', {
      inputs: [e3.input('raises_delta', DeltaType)],
      output: e3.output.dict(DeltaType.key, DeltaType.value),
      runner: { runtime: 'east-c', platforms: [] },
    }, ($, _delta, _emit) => {
      $.error('the job is locked');
    })));
    const result = await launch(new LocalTaskRunner(repo), await deltaOf(edited), {}, storage, targets, program);
    assert.equal(result.execution.state, 'failed');
    assert.match(result.log, /the job is locked/);
    assert.doesNotMatch(result.log, /e3:/);
    assert.deepEqual(result.apply, { kind: 'left', why: 'its program did not succeed' });
    assert.deepEqual(calls(), ['east-c'], 'and no other runner is tried');
  });

  it('answers a refusal as the record\'s answer, the execution a success and the delta its output', async () => {
    const runner = new LocalTaskRunner(repo);
    for (const [refusal, entries] of [
      ['conflict', [['primary', idOf(3), variant('insert', jobOf(3))]]],
      ['integrity', [['run_load', loadKey(pressOf(7)), add(-9n)]]],
    ] as const) {
      const delta = await deltaOf(entries.map((entry): Entry => [...entry]));
      const result = await launch(runner, delta);
      assert.equal(result.execution.state, 'success', result.execution.error);
      assert.equal(result.execution.outputHash, delta);
      assert.ok(result.apply.kind === 'refused' && result.apply.refusal === refusal, result.apply.kind);
      assert.deepEqual(result.apply, await modelApplied(storage, repo, targets, delta));
    }
    assert.deepEqual(calls(), ['east-c', 'east-c'], 'a refusal is the answer, and no other runner is tried');
  });

  it('runs on east-node where no east-c runs, or its east-c is of a release before the unit, and tries that east-c once', async () => {
    for (const [words, code] of [
      ['east-c: the native binary for this platform is not installed', 1],
      // As one refuses a unit file of a type it does not know
      ['Error: the unit is of another type', 2],
    ] as const) {
      runnerScript('east-c', `echo "${words}" >&2; exit ${code}`);
      const delta = await deltaOf(edited);
      const runner = new LocalTaskRunner(repo);
      const first = await launch(runner, delta);
      await assertApplied(first, delta);
      assert.deepEqual(calls(), ['east-c', 'east-node']);
      assert.match(first.log, new RegExp(`^${words}\ne3: east-c exited ${code} without recording a result for the unit, so it runs on east-node\ne3: its program took `));
      await assertApplied(await launch(runner, delta), delta);
      assert.deepEqual(calls(), ['east-node']);
    }
  });

  it('runs on east-node where a signal ended its east-c part way, over none of what that one wrote', async () => {
    runnerScript('east-c', [
      'for last; do :; done',
      'dir=$(dirname "$last")',
      'mkdir -p "$dir/output" "$dir/patched-0.beast2.segments"',
      'for torn in output/0.beast2 patched-0.beast2 patched-0.beast2.segments/torn.beast2; do echo torn > "$dir/$torn"; done',
      'kill -9 $$',
    ].join('\n'));
    const delta = await deltaOf(edited);
    const killed = await launch(new LocalTaskRunner(repo), delta);
    await assertApplied(killed, delta);
    assert.match(killed.log, /^e3: east-c was ended by SIGKILL without recording a result for the unit, so it runs on east-node$/m);
    assert.deepEqual(calls(), ['east-c', 'east-node']);
  });

  it('runs on east-py in a project whose one runner it is, a delta the cache answers for too, and looks for the others once', async () => {
    const unfound = (name: string, next: string): string => `e3: ${name} did not start \\(.*ENOENT.*\\) without recording a result for the unit, so it runs on ${next}\n`;
    const runner = runnerOfOnly('east-py');
    const delta = await deltaOf(edited);
    const first = await launch(runner, delta);
    await assertApplied(first, delta);
    assert.match(first.log, new RegExp(`^${unfound('east-c', 'east-node')}${unfound('east-node', 'east-py')}e3: its program took `));
    const second = await launch(runner, delta);
    await assertApplied(second, delta);
    assert.match(second.log, /^e3: its program took /);
    assert.deepEqual(calls(), ['east-py', 'east-py']);

    // The program's execution is served from the cache, to a process that has not applied its delta, whose launch relays it
    const spec = { taskHash: emits, inputHashes: [delta], targets };
    const relayed = await executeLaunch(new LocalStorage(dirname(repo)), runnerOfOnly('east-py'), repo, spec, { anyRuntime: true });
    assert.equal(relayed.execution.cached, true);
    assert.deepEqual(relayed.apply, await modelApplied(storage, repo, targets, delta));
    assert.deepEqual(calls(), ['east-py']);
  });

  it('fails where no runner is installed, its log naming each', async () => {
    const none = await launch(runnerOfOnly(), await deltaOf(edited));
    assert.equal(none.execution.state, 'failed');
    assert.deepEqual(none.apply, { kind: 'left', why: 'its program did not succeed' });
    assert.match(none.log, /^e3: east-c did not start .*\ne3: east-node did not start .*\ne3: east-py did not start \(.*ENOENT.*\)\n/);
  });

  it('fails where no runner runs the unit, its log saying what the launch ran over', async () => {
    runnerScript('east-c', 'exit 2');
    runnerScript('east-node', 'exit 2');
    const delta = await deltaOf(edited);
    const neither = await launch(new LocalTaskRunner(repo), delta);
    assert.equal(neither.execution.state, 'failed');
    assert.deepEqual(neither.apply, { kind: 'left', why: 'its program did not succeed' });
    assert.match(neither.log, new RegExp(
      `^e3: it ran task ${emits} over ${delta}; job 0 is primary, ${targets.targets.get('primary')!}; job 1 is run_load, ${targets.targets.get('run_load')!}$`, 'm'));
    assert.deepEqual(calls(), ['east-c', 'east-node']);
  });

  it('applies what its east-c had recorded doing before a signal ended it', async () => {
    runnerScript('east-c', `${eastC} "$@"; kill -9 $$`);
    const delta = await deltaOf(edited);
    await assertApplied(await launch(new LocalTaskRunner(repo), delta), delta);
    assert.deepEqual(calls(), ['east-c'], 'and nothing is run again');
  });

  it('answers a refusal its east-c recorded before it was killed', async () => {
    runnerScript('east-c', `${eastC} "$@"; kill -9 $$`);
    const result = await launch(new LocalTaskRunner(repo), await deltaOf([['primary', idOf(3), variant('insert', jobOf(3))]]));
    assert.equal(result.execution.state, 'success', result.execution.error);
    assert.ok(result.apply.kind === 'refused' && result.apply.refusal === 'conflict', result.apply.kind);
    assert.deepEqual(calls(), ['east-c'], 'a refusal is the answer, however its runner ended');
  });

  it('fails the execution with a patch that recorded its failure, its log saying what the launch ran over, and tries no other runner', async () => {
    const delta = await deltaOf(edited);
    const primary = await DatasetSegments.open(storage, repo, targets.targets.get('primary')!);
    const lost = new Set(primary.manifest.entries.map((entry) => entry.hash));
    const result = await launch(new LocalTaskRunner(repo), delta, {}, withObjects(storage, {
      materialize: async (at, hash, dest, options) => {
        if (lost.has(hash)) throw new Error('the disk answered with an error');
        return storage.objects.materialize(at, hash, dest, options);
      },
    }));
    assert.equal(result.execution.state, 'failed');
    assert.match(result.execution.error ?? '', /the disk answered with an error/);
    assert.match(result.log, new RegExp(`^e3: its program took .*; the patch took .*; it ran task ${emits} over ${delta}; job 0 is primary, ${targets.targets.get('primary')!}; job 1 is `, 'm'));
    assert.deepEqual(result.apply, { kind: 'left', why: 'its program did not succeed' });
    assert.deepEqual(calls(), ['east-c']);
  });

  it('runs nothing where a collection cannot be staged, as where an input cannot', async () => {
    const delta = await deltaOf(edited);
    for (const unstaged of [targets.targets.get('primary')!, delta]) {
      await assert.rejects(launch(new LocalTaskRunner(repo), delta, {}, withObjects(storage, {
        materialize: async (at, hash, dest, options) => {
          if (hash === unstaged) throw new Error('the disk answered with an error');
          return storage.objects.materialize(at, hash, dest, options);
        },
      })), /^Error: the disk answered with an error$/);
    }
    assert.deepEqual(calls(), []);
  });

  it('places of each collection only the segments its changes land in, whatever the store', async () => {
    const delta = await deltaOf(edited);
    for (const placement of [undefined, 'download'] as const) {
      const placed: string[] = [];
      const result = await launch(new LocalTaskRunner(repo), delta, {}, withObjects(storage, {
        ...(placement !== undefined && { placement }),
        materialize: async (at, hash, dest, options) => {
          placed.push(hash);
          return storage.objects.materialize(at, hash, dest, options);
        },
      }));
      await assertApplied(result, delta);
      for (const [name, hash] of targets.targets) {
        const { manifest } = await DatasetSegments.open(storage, repo, hash);
        const taken = manifest.entries.filter((entry) => placed.includes(entry.hash)).length;
        // The one it lands in, and at most the one after it, which a re-cut looks into
        assert.ok(taken >= 1 && taken <= 2 && manifest.entries.length > 2,`${name}: ${taken} of ${manifest.entries.length} segments, placing one a ${placement ?? 'link'}`);
      }
    }
  });

  it('leaves the delta of an execution the cache served', async () => {
    const delta = await deltaOf(edited);
    const runner = new LocalTaskRunner(repo);
    await assertApplied(await launch(runner, delta), delta);
    calls();
    const cached = await launch(runner, delta, { force: false });
    assert.equal(cached.execution.cached, true);
    assert.equal(cached.execution.outputHash, delta);
    assert.deepEqual(cached.apply, { kind: 'left', why: "its program's execution was served from the cache" });
    assert.deepEqual(calls(), []);
  });

  it('runs here though its runner has a body, as a rack\'s has, that runs work elsewhere: what it changes is here', async () => {
    const delta = await deltaOf(edited);
    const sent: string[] = [];
    const elsewhere: LocalTaskRunnerOptions = {
      body: (request) => {
        sent.push(request.taskHash);
        return Promise.resolve({
          inputsHash: request.ids.inHash, executionId: request.ids.executionId, cached: false, state: 'success', outputHash: delta,
          exitCode: 0, duration: 1, error: null, cancelled: false,
        });
      },
    };
    const runner = new LocalTaskRunner(repo, undefined, elsewhere);
    await assertApplied(await launch(runner, delta), delta);
    assert.deepEqual(calls(), ['east-c']);
    // One whose delta the cache answers is applied by a launch of its own, here too
    const spec = { taskHash: emits, inputHashes: [delta], targets };
    const relayed = await executeLaunch(storage, runner, repo, spec, { anyRuntime: true });
    assert.deepEqual(relayed.apply, await modelApplied(storage, repo, targets, delta));
    assert.deepEqual([sent, calls()], [[], ['east-c']], 'no launch is sent');
    // And a task of the same runner still is
    assert.equal((await runner.execute(storage, emits, [delta], { force: true })).outputHash, delta);
    assert.deepEqual([sent, calls()], [[emits], []]);
  });

  it('runs a program of two functions and applies what the second emits, all in one process, looking at the program beside its inputs', async () => {
    // The first emits what is added to each press's load, a change at a time; the second gives each press's once, in order
    const HoursType = ArrayType(StructType({ press: StringType, jobs: IntegerType }));
    const first = East.function([HoursType, FunctionType([StringType, IntegerType], NullType)], NullType, ($, hours, emit) => {
      $.for(hours, ($, { press, jobs }) => {
        $(emit(press, jobs));
      });
    });
    const sum = East.function([StringType, IntegerType, IntegerType], IntegerType, (_$, _press, a, b) => a.add(b));
    const second = East.function([DictType(StringType, IntegerType), FunctionType([DeltaType.key, DeltaType.value], NullType)], NullType, ($, loads, emit) => {
      $.for(loads, ($, jobs, press) => {
        $(emit(variant('run_load', { ik: { press }, k: null }), variant('run_load', variant('add', { count: jobs, ms: 0n }))));
      });
    });
    const put = (bytes: Uint8Array): Promise<string> => storage.objects.write(repo, bytes);
    const program = await put(encodeTwoPassProgram({
      kind: TWO_PASS_PROGRAM_KIND, first: { program: await put(encodeEastIR(first.toIR())), merge: some(await put(encodeEastIR(sum.toIR()))) },
      second: { program: await put(encodeEastIR(second.toIR())), inputs: [] }, type: toEastTypeValue(DeltaType),
    }));
    const task = await put(encodeBeast2For(TaskObjectType)({
      kind: TASK_OBJECT_KIND, body: variant('east', { program }), runner: variant('east_c', { platforms: [], decode: variant('lazy', null) }),
      inputs: [{ path: [], index: none, source: none, partition: none }], output: { path: [], kind: variant('dict', { merge: none }) }, role: variant('data', null), environment: none,
    }));
    const hours = await datasetWrite(storage, repo, [[9, 1n], [3, -1n], [9, 2n], [5, 4n], [3, -1n]].map(([press, jobs]) => ({ press: pressOf(Number(press)), jobs: BigInt(jobs!) })), HoursType);
    const delta = await deltaOf([['run_load', loadKey(pressOf(3)), add(-2n)], ['run_load', loadKey(pressOf(5)), add(4n)], ['run_load', loadKey(pressOf(9)), add(3n)]]);

    for (const [met, reads] of [['not met it', ['readRange']], ['met it', []]] as const) {
      const asked: string[] = [];
      const result = await launch(new LocalTaskRunner(repo), hours, {}, watchObjects(storage, (method, hash) => {
        if (hash === program) asked.push(method);
      }), targets, task);
      await assertApplied(result, delta);
      assert.deepEqual(asked, reads, `a process that has ${met} asks the store for the program's own object no more than that, and never waits on it alone`);
      assert.deepEqual(calls(), ['east-c']);
      assert.match(result.log, /^e3: its program took .*; its second pass took .*; the patch took .*\n$/);
    }
  });

  it('is cancelled as any execution is, and applies nothing', async () => {
    runnerScript('east-c', `touch ${JSON.stringify(join(project, 'running'))}; sleep 60`);
    const aborting = new AbortController();
    const running = launch(new LocalTaskRunner(repo), await deltaOf(edited), { signal: aborting.signal });
    const deadline = Date.now() + 30_000;
    while (!existsSync(join(project, 'running'))) {
      assert.ok(Date.now() < deadline, 'the unit started');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    aborting.abort();
    const result = await running;
    assert.equal(result.execution.state, 'error');
    assert.equal(result.execution.cancelled, true);
    assert.deepEqual(result.apply, { kind: 'left', why: 'its program did not succeed' });
    assert.deepEqual(calls(), ['east-c'], 'a runner e3 stopped is not one that could not run');
  });

  it('keeps apart the launches that run at once', async () => {
    const runner = new LocalTaskRunner(repo);
    const deltas = await Promise.all(Array.from({ length: 8 }, (_, i) =>
      deltaOf([['primary', idOf(2_000 * i + 5), variant('delete', jobOf(2_000 * i + 5))], ['run_load', loadKey(jobOf(2_000 * i + 5).press), add(-1n)]])));
    const results = await Promise.all(deltas.map((delta) => launch(runner, delta)));
    for (const [i, result] of results.entries()) await assertApplied(result, deltas[i]!);
  });
});

/** A store with some of its objects' members in place of its own. */
function withObjects(storage: StorageBackend, members: Partial<StorageBackend['objects']>): StorageBackend {
  const objects = Object.create(storage.objects, Object.fromEntries(Object.entries(members).map(([name, value]) => [name, { value }]))) as StorageBackend['objects'];
  return new Proxy(storage, {
    get(target, property, receiver) {
      if (property === 'objects') return objects;
      const value = Reflect.get(target, property, receiver) as unknown;
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}
