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
 * east-c is a script of the test's own, which `EAST_C_BINARY` names: it notes
 * each run and then is the real one, or does in its place what a broken one
 * does. So a case says how many processes a launch takes, and what an east-c
 * that is of an earlier release, crashes, is killed or is not there comes to.
 */

import { describe, it, before, beforeEach, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  ArrayType, DictType, East, FunctionType, IntegerType, NullType, SortedMap, StringType, StructType, VariantType,
  compareFor, diffFor, encodeBeast2For, encodeEastIR, none, some, toEastTypeValue, variant, type EastType, type ValueTypeOf,
} from '@elaraai/east';
import { eastCBinary } from '@elaraai/east-c-cli/binary';
import e3 from '@elaraai/e3';
import {
  DELTA_CONFLICT, DELTA_EXTERNAL, RecordIndexObjectType, RecordSummaryTotalsType, TASK_OBJECT_KIND, TaskObjectType, encodeDatasetBlob, mutationDeltaType,
  type DeltaTarget,
} from '@elaraai/e3-types';
import { DatasetSegments } from '../dataset-open.js';
import { inputsHash } from '../executions.js';
import { packageImport } from '../package-files.js';
import { packageRead } from '../packages.js';
import { executeLaunch } from '../record-launch.js';
import type { StorageBackend } from '../storage/interfaces.js';
import { LocalStorage } from '../storage/local/index.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo } from '../test-helpers.js';
import { datasetWrite } from '../trees.js';
import { modelApplied } from '../verify/delta-model.js';
import type { MutationResult, MutationTargets, TaskExecuteOptions } from './interfaces.js';
import { LocalTaskRunner, type LocalTaskRunnerOptions } from './LocalTaskRunner.js';
import { otherRelease } from './runner-program.js';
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
  skip: process.platform === 'win32' ? 'the east-c here is a POSIX shell script' : false,
}, () => {
  let repo: string;
  let tempDir: string;
  /** Where the test's east-c is, and what it notes. */
  let bin: string;
  let storage: LocalStorage;
  /** The program that emits the delta it is given, on east-c naming no
   *  platform, as a record's is. */
  let emits: string;
  let targets: Extract<MutationTargets, { kind: 'plain' }>;
  /** The object of a summary by press. */
  let summary: string;
  /** The process's own `EAST_C_BINARY`. */
  let named: string | undefined;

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
    bin = join(tempDir, 'bin');
    mkdirSync(bin);
    named = process.env.EAST_C_BINARY;
    process.env.EAST_C_BINARY = join(bin, 'east-c');
    eastCScript();
  });
  afterEach(() => {
    if (named === undefined) delete process.env.EAST_C_BINARY;
    else process.env.EAST_C_BINARY = named;
    rmSync(bin, { recursive: true, force: true });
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

  /** The real east-c, as a shell reads it. */
  const eastC = JSON.stringify(eastCBinary());

  /** Writes the test's east-c: it notes that it was run, does `first` when
   *  given it, and then is the real one. */
  function eastCScript(first = ''): void {
    writeFileSync(join(bin, 'east-c'), [
      '#!/bin/sh',
      `echo run >> ${JSON.stringify(join(bin, 'runs'))}`,
      first,
      `exec ${eastC} "$@"`,
      '',
    ].join('\n'), { mode: 0o755 });
  }

  /** How many times it was run since it was last asked, a process each. */
  function runs(): number {
    const file = join(bin, 'runs');
    if (!existsSync(file)) return 0;
    const lines = readFileSync(file, 'utf8').trim().split('\n');
    rmSync(file);
    return lines.length;
  }

  /** Runs a delta's launch, and answers with its execution's log too. */
  async function launch(
    runner: LocalTaskRunner, delta: string, options: TaskExecuteOptions = {}, on: StorageBackend = storage, to: MutationTargets = targets, program = emits,
  ): Promise<MutationResult & { log: string }> {
    const result = await runner.executeMutation(on, { taskHash: program, inputHashes: [delta], targets: to }, { force: true, ...options });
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
    assert.equal(runs(), 1);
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
    assert.equal(runs(), 1);

    // A write that may change no source is refused by its program, which its launch reads
    const refusal = await deltaOf([[DELTA_EXTERNAL, "cannot mutate external source 'own'", null]], type);
    const none = await launch(new LocalTaskRunner(repo), refusal, {}, storage, { kind: 'composite', state, allowed: new Set() }, program);
    assert.equal(none.execution.outputHash, refusal);
    assert.deepEqual(none.apply, { kind: 'refused', refusal: 'external', message: "cannot mutate external source 'own'" });
    assert.equal(runs(), 1);
  });

  it('answers a delta that is empty, or that its program refused, the execution a success', async () => {
    const runner = new LocalTaskRunner(repo);
    const empty = await deltaOf([]);
    await assertApplied(await launch(runner, empty), empty);
    const refused = await launch(runner, await deltaOf([[DELTA_CONFLICT, 'job j-000003 is not as it was read', null], ...edited]));
    assert.equal(refused.execution.state, 'success');
    assert.deepEqual(refused.apply, { kind: 'refused', refusal: 'conflict', message: 'job j-000003 is not as it was read' });
    assert.equal(runs(), 2);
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
    assert.equal(runs(), 1);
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
    assert.equal(runs(), 2, 'a refusal is the answer, and nothing is run again');
  });

  /** What a log says a launch of the deltas here ran over. */
  const ranOver = (delta: string): string =>
    `it ran task ${emits} over ${delta}; job 0 is primary, ${targets.targets.get('primary')!}; job 1 is run_load, ${targets.targets.get('run_load')!}\n`;

  it('ends in an error where its east-c cannot read the unit, in its words and what to do, the log saying what the launch ran over', async () => {
    // As one of an earlier release refuses a unit of a type it does not know
    eastCScript('echo "Error: the unit is of another type" >&2; exit 2');
    const delta = await deltaOf(edited);
    const result = await launch(new LocalTaskRunner(repo), delta);
    assert.equal(result.execution.state, 'error');
    assert.equal(result.execution.exitCode, undefined, 'an error has none');
    assert.equal(result.execution.error,
      `the runner exited 2 without recording how its unit ended\nExit code: 2\nstderr:\nError: the unit is of another type\n${otherRelease(join(bin, 'east-c'), 2, false)}`);
    assert.deepEqual(result.apply, { kind: 'left', why: 'its program did not succeed' });
    assert.equal(result.log, `Error: the unit is of another type\ne3: ${ranOver(delta)}`);
    assert.equal(runs(), 1);
  });

  it('fails where a signal ended its east-c part way, storing none of what it wrote, and applies the delta when it is launched again', async () => {
    eastCScript([
      'for last; do :; done',
      'dir=$(dirname "$last")',
      'mkdir -p "$dir/output" "$dir/patched-0.beast2.segments"',
      'for torn in output/0.beast2 patched-0.beast2 patched-0.beast2.segments/torn.beast2; do echo torn > "$dir/$torn"; done',
      'kill -9 $$',
    ].join('\n'));
    const delta = await deltaOf(edited);
    const runner = new LocalTaskRunner(repo);
    const killed = await launch(runner, delta);
    assert.equal(killed.execution.state, 'failed');
    assert.deepEqual(killed.apply, { kind: 'left', why: 'its program did not succeed' });
    assert.equal(killed.log, `e3: ${ranOver(delta)}e3: runner killed by SIGKILL\n`);
    eastCScript();
    await assertApplied(await launch(runner, delta), delta);
    assert.equal(runs(), 2);
  });

  it('fails where its east-c is not there, or cannot be started, its log and its error saying which', async () => {
    const delta = await deltaOf(edited);
    const file = join(bin, 'east-c');
    const failed = async (message: RegExp): Promise<void> => {
      const result = await launch(new LocalTaskRunner(repo), delta);
      assert.equal(result.execution.state, 'failed');
      assert.deepEqual(result.apply, { kind: 'left', why: 'its program did not succeed' });
      assert.match(result.execution.error ?? '', message);
      assert.equal(result.log, `${result.execution.error}\n`, 'the log is the one line');
    };
    rmSync(file);
    await failed(new RegExp(`^Error: e3 cannot run east-c: EAST_C_BINARY names ${file}, which is no file$`));
    writeFileSync(file, 'no program', { mode: 0o644 });
    await failed(new RegExp(`^Error: e3 cannot start ${file}\\. Failed to spawn: .*EACCES$`));
    // As a binary whose loader the machine lacks fails to start, which only Linux's does
    rmSync(file);
    writeFileSync(file, '#!/no/such/loader\n', { mode: 0o755 });
    const loader = process.platform === 'linux' ? ', which is there: the loader it needs is not, as on Alpine, which has no glibc' : '';
    await failed(new RegExp(`^Error: e3 cannot start ${file}${loader}\\. Failed to spawn: .*ENOENT$`));
  });

  it('applies what its east-c had recorded doing before a signal ended it', async () => {
    eastCScript(`${eastC} "$@"; kill -9 $$`);
    const delta = await deltaOf(edited);
    await assertApplied(await launch(new LocalTaskRunner(repo), delta), delta);
    assert.equal(runs(), 1, 'and nothing is run again');
  });

  it('answers a refusal its east-c recorded before it was killed', async () => {
    eastCScript(`${eastC} "$@"; kill -9 $$`);
    const result = await launch(new LocalTaskRunner(repo), await deltaOf([['primary', idOf(3), variant('insert', jobOf(3))]]));
    assert.equal(result.execution.state, 'success', result.execution.error);
    assert.ok(result.apply.kind === 'refused' && result.apply.refusal === 'conflict', result.apply.kind);
    assert.equal(runs(), 1, 'a refusal is the answer, however its runner ended');
  });

  it('fails the execution with a patch that recorded its failure, its log saying what the launch ran over', async () => {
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
    assert.equal(runs(), 1);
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
    assert.equal(runs(), 0);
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

  it('answers no ask once its east-c has ended, while what that made is stored', async () => {
    const delta = await deltaOf(edited);
    /** One more ask in each directory of segments there is, made as the first
     *  thing is stored: a fetcher still at work refuses it, in words. */
    const late: string[] = [];
    let answered: string[] = [];
    const result = await launch(new LocalTaskRunner(repo), delta, {}, withObjects(storage, {
      placement: 'download',
      adoptFile: async (at, file, hash) => {
        if (late.length === 0) {
          const [launched] = readdirSync(scratchRoot(repo));
          const dir = join(scratchRoot(repo), launched!);
          for (const name of readdirSync(dir)) if (name.endsWith('.segments')) late.push(join(dir, name, 'late.beast2'));
          for (const segment of late) writeFileSync(`${segment}.want`, '');
          await new Promise((resolve) => setTimeout(resolve, 300));
          answered = late.filter((segment) => existsSync(`${segment}.error`));
        }
        return storage.objects.adoptFile(at, file, hash);
      },
    }));
    await assertApplied(result, delta);
    assert.ok(late.length >= 3, `its input's, and each of the record's collections: ${late.join(', ')}`);
    assert.deepEqual(answered, []);
  });

  it('leaves the delta of an execution the cache served, which a launch of its own relays', async () => {
    const delta = await deltaOf(edited);
    const runner = new LocalTaskRunner(repo);
    await assertApplied(await launch(runner, delta), delta);
    runs();
    const cached = await launch(runner, delta, { force: false });
    assert.equal(cached.execution.cached, true);
    assert.equal(cached.execution.outputHash, delta);
    assert.deepEqual(cached.apply, { kind: 'left', why: "its program's execution was served from the cache" });
    assert.equal(runs(), 0);

    // To a process that has not applied it, as another is
    const relayed = await executeLaunch(new LocalStorage(dirname(repo)), new LocalTaskRunner(repo), repo, { taskHash: emits, inputHashes: [delta], targets });
    assert.equal(relayed.execution.cached, true);
    assert.deepEqual(relayed.apply, await modelApplied(storage, repo, targets, delta));
    assert.equal(runs(), 1);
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
    assert.equal(runs(), 1);
    // One whose delta the cache answers is applied by a launch of its own, here too
    const relayed = await executeLaunch(storage, runner, repo, { taskHash: emits, inputHashes: [delta], targets });
    assert.deepEqual(relayed.apply, await modelApplied(storage, repo, targets, delta));
    assert.deepEqual([sent, runs()], [[], 1], 'no launch is sent');
    // And a task of the same runner still is
    assert.equal((await runner.execute(storage, emits, [delta], { force: true })).outputHash, delta);
    assert.deepEqual([sent, runs()], [[emits], 0]);
  });

  it('runs the function before a program, the program, and the patch of what it emits, all in one process', async () => {
    // The first emits what is added to each press's load, a change at a time; the program gives each press's once, in order
    const HoursType = ArrayType(StructType({ press: StringType, jobs: IntegerType }));
    const first = East.function([HoursType, FunctionType([StringType, IntegerType], NullType)], NullType, ($, hours, emit) => {
      $.for(hours, ($, { press, jobs }) => {
        $(emit(press, jobs));
      });
    });
    const sum = East.function([StringType, IntegerType, IntegerType], IntegerType, (_$, _press, a, b) => a.add(b));
    const program = East.function([DictType(StringType, IntegerType), HoursType, FunctionType([DeltaType.key, DeltaType.value], NullType)], NullType, ($, loads, _hours, emit) => {
      $.for(loads, ($, jobs, press) => {
        $(emit(variant('run_load', { ik: { press }, k: null }), variant('run_load', variant('add', { count: jobs, ms: 0n }))));
      });
    });
    const put = (bytes: Uint8Array): Promise<string> => storage.objects.write(repo, bytes);
    const before = [{ program: await put(encodeEastIR(first.toIR())), merge: some(await put(encodeEastIR(sum.toIR()))) }];
    const task = await put(encodeBeast2For(TaskObjectType)({
      kind: TASK_OBJECT_KIND, body: variant('east', { program: await put(encodeEastIR(program.toIR())), before }), runner: variant('east_c', { platforms: [], decode: variant('lazy', null) }),
      inputs: [{ path: [], index: none, source: none, partition: none }], output: { path: [], kind: variant('dict', { merge: none }) }, role: variant('data', null), environment: none,
    }));
    const hours = await datasetWrite(storage, repo, [[9, 1n], [3, -1n], [9, 2n], [5, 4n], [3, -1n]].map(([press, jobs]) => ({ press: pressOf(Number(press)), jobs: BigInt(jobs!) })), HoursType);
    const delta = await deltaOf([['run_load', loadKey(pressOf(3)), add(-2n)], ['run_load', loadKey(pressOf(5)), add(4n)], ['run_load', loadKey(pressOf(9)), add(3n)]]);

    const result = await launch(new LocalTaskRunner(repo), hours, {}, storage, targets, task);
    await assertApplied(result, delta);
    assert.equal(runs(), 1);
    assert.match(result.log, /^e3: a function before its program took .*; its program took .*; the patch took .*\n$/);
  });

  it('is cancelled as any execution is, and applies nothing', async () => {
    eastCScript(`touch ${JSON.stringify(join(bin, 'running'))}; sleep 60`);
    const aborting = new AbortController();
    const running = launch(new LocalTaskRunner(repo), await deltaOf(edited), { signal: aborting.signal });
    const deadline = Date.now() + 30_000;
    while (!existsSync(join(bin, 'running'))) {
      assert.ok(Date.now() < deadline, 'the unit started');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    aborting.abort();
    const result = await running;
    assert.equal(result.execution.state, 'error');
    assert.equal(result.execution.cancelled, true);
    assert.deepEqual(result.apply, { kind: 'left', why: 'its program did not succeed' });
    assert.equal(runs(), 1);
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
