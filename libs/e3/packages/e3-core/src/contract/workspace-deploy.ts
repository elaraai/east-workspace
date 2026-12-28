/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A deploy's contract over a workspace's inputs, over any backend: what it does
 * with each, as its plan says — an input the deployed package set, one someone
 * set, one whose type changed, one the new package takes from a file, one the
 * deployed package took from a file, one new to the package and one it drops —
 * under each policy and under none, which keeps what people set, a deploy that
 * reads no file, and a plan that writes nothing. And over its task outputs:
 * each one a run would take from the execution cache is kept, as that run
 * would write it, and every other is left for the next run. And over a deploy
 * that stops at any of its writes, which loses no record and no input someone
 * set, and which the next deploy finishes; and one another writer lands beside
 * (`deploy-beside-writers.ts`).
 */

import { describe, it, before, after, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DictType, East, IntegerType, OptionType, SortedMap, StringType, compareFor, decodeBeast2For, encodeBeast2For, equalFor, none, some, variant,
  type EastType,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import { DatasetRefType, type DatasetRef, type InputPlan, type InputPolicy, type TreePath } from '@elaraai/e3-types';
import { InMemoryStateStore } from '../dataflow/state-store/InMemoryStateStore.js';
import type { FinalizeResult } from '../dataflow/types.js';
import { LocalOrchestrator } from '../execution/local-orchestrator.js';
import type { SplitUnit, TaskExecuteOptions, TaskResult } from '../execution/interfaces.js';
import { MockTaskRunner } from '../execution/MockTaskRunner.js';
import { inputsHash } from '../executions.js';
import { packageImport } from '../package-files.js';
import { packageRead } from '../packages.js';
import { RecordDeployRefusedError } from '../errors.js';
import { recordHistory } from '../records.js';
import { workspaceGetDataset, workspaceGetDatasetHash, workspaceSetDataset } from '../trees.js';
import { uuidv7 } from '../uuid.js';
import { workspaceCreate, workspaceGetPackage, workspaceGetState, type WorkspaceDeployOptions } from '../workspaces.js';
import type { OutputsKept } from '../dataflow.js';
import { workspaceDeploy, workspaceExport } from '../workspace-files.js';
import type { StorageBackend } from '../storage/interfaces.js';
import { removeAsRead } from './dataset-ref-store.js';
import { deployBesideWritersTests } from './deploy-beside-writers.js';
import { leaseLapsed } from './other-writers.js';
import type { BackendContext, BackendSetup } from './setup.js';
import { stopsAfter } from './stopping-writes.js';

const PKG = 'inputs-pkg';
const WS = 'inputs-ws';

/** An input's dataset path. */
const input = (name: string): TreePath => [variant('field', 'inputs'), variant('field', name)];

/** A workspace in a fresh backend. */
interface Deployed {
  storage: StorageBackend;
  repo: string;
}

/**
 * Registers a deploy's contract suite over a workspace's inputs.
 *
 * @remarks
 * Every case deploys through the storage interfaces, so a backend runs it over
 * its own stores by giving its own setup. The package's versions:
 * - `1.0.0`: `note` (String, `one`), `limit` (Integer, 10) and `gone`
 *   (String, `g`), and a task over `note`
 * - `2.0.0`: `note` (String, `two`), `limit` a String (`ten`), `fresh`
 *   (Integer, 1), and no `gone`
 * - `3.0.0`: `note` taken from a file, and `limit` as 2.0.0 has it
 *
 * @param setup - Makes a fresh backend and a repository in it for each test
 */
export function workspaceDeployTests(setup: BackendSetup): void {
  describe('a deploy\'s inputs', () => {
    let dir: string;
    let file: string;
    const zips = new Map<string, string>();

    before(async () => {
      dir = mkdtempSync(join(tmpdir(), 'e3-contract-'));
      file = join(dir, 'note.beast2');
      writeFileSync(file, encodeBeast2For(StringType)('from the file'));
      const echo = (note: ReturnType<typeof e3.input<'note', typeof StringType>>) =>
        e3.task('echo', [note], East.function([StringType], StringType, ($, x) => x));
      const versions = {
        '1.0.0': [
          echo(e3.input('note', StringType, variant('value', 'one'))),
          e3.input('limit', IntegerType, variant('value', 10n)),
          e3.input('gone', StringType, variant('value', 'g')),
        ],
        '2.0.0': [
          echo(e3.input('note', StringType, variant('value', 'two'))),
          e3.input('limit', StringType, variant('value', 'ten')),
          e3.input('fresh', IntegerType, variant('value', 1n)),
        ],
        '3.0.0': [
          echo(e3.input('note', StringType, variant('file', file))),
          e3.input('limit', StringType, variant('value', 'ten')),
        ],
      };
      for (const [version, members] of Object.entries(versions)) {
        const zip = join(dir, `${PKG}-${version}.zip`);
        await e3.export(e3.package(PKG, version, ...members), zip);
        zips.set(version, zip);
      }
    });

    after(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    /** A workspace with 1.0.0 deployed, in a fresh backend holding every
     *  version of the package. */
    const deployed = async (t: TestContext): Promise<Deployed> => {
      const { storage, repo } = await setup(t);
      for (const zip of zips.values()) await packageImport(storage, repo, zip);
      await workspaceCreate(storage, repo, WS);
      await workspaceDeploy(storage, repo, WS, PKG, '1.0.0');
      return { storage, repo };
    };

    /** Deploy a version: each input's plan, in the order the deploy says them. */
    const deploy = async (
      { storage, repo }: Deployed,
      version: string,
      options: { inputs?: InputPolicy; plan?: boolean; resolveFileSources?: boolean } = {},
    ): Promise<InputPlan[]> => {
      const plans: InputPlan[] = [];
      await workspaceDeploy(storage, repo, WS, PKG, version, { ...options, onInputPlan: (plan) => plans.push(plan) });
      return plans;
    };

    /** Each input's fate, by its path. */
    const fates = (plans: InputPlan[]): Array<[string, string]> => plans.map((plan) => [plan.input, plan.action.type]);

    /** The reason a plan gives for resetting `path`. */
    const reason = (plans: InputPlan[], path: string): string => {
      const action = plans.find((plan) => plan.input === path)?.action;
      assert.ok(action?.type === 'reset', `${path} is reset`);
      return action.value.reason;
    };

    const value = ({ storage, repo }: Deployed, name: string): Promise<unknown> => workspaceGetDataset(storage, repo, WS, input(name));
    const set = ({ storage, repo }: Deployed, name: string, to: unknown, type: EastType): Promise<void> =>
      workspaceSetDataset(storage, repo, WS, input(name), to, type);

    it('gives each input the package\'s value on a workspace\'s first deploy', async (t) => {
      const { storage, repo } = await setup(t);
      await packageImport(storage, repo, zips.get('1.0.0')!);
      await workspaceCreate(storage, repo, WS);
      assert.deepEqual(fates(await deploy({ storage, repo }, '1.0.0', { inputs: 'keep-edited' })),
        [['inputs/gone', 'package'], ['inputs/limit', 'package'], ['inputs/note', 'package']]);
      assert.equal(await value({ storage, repo }, 'note'), 'one');
    });

    it('gives an input as the deployed package set it the new package\'s value', async (t) => {
      const ws = await deployed(t);
      const plans = await deploy(ws, '2.0.0', { inputs: 'keep-edited' });
      assert.deepEqual(fates(plans).find(([path]) => path === 'inputs/note'), ['inputs/note', 'package']);
      assert.equal(await value(ws, 'note'), 'two');
    });

    it('keeps an input someone set whose type is the new package\'s, as the workspace holds it', async (t) => {
      const ws = await deployed(t);
      await set(ws, 'note', 'mine', StringType);
      const held = await ws.storage.datasets.read(ws.repo, WS, 'inputs/note');

      const plans = await deploy(ws, '2.0.0', { inputs: 'keep-edited' });
      assert.deepEqual(fates(plans).find(([path]) => path === 'inputs/note'), ['inputs/note', 'keep']);
      assert.equal(await value(ws, 'note'), 'mine');
      assert.deepEqual(await ws.storage.datasets.read(ws.repo, WS, 'inputs/note'), held,
        'the ref the workspace held, its value and where it came from');
      assert.equal((await workspaceGetPackage(ws.storage, ws.repo, WS)).version, '2.0.0');
    });

    it('resets an input someone set whose type changed to the new package\'s value, and says why', async (t) => {
      const ws = await deployed(t);
      await set(ws, 'limit', 99n, IntegerType);

      const plans = await deploy(ws, '2.0.0', { inputs: 'keep-edited' });
      assert.match(reason(plans, 'inputs/limit'), /^was set in the workspace, and changed type:\n {4}\S/);
      assert.equal(await value(ws, 'limit'), 'ten');
    });

    it('keeps an input someone set when no policy is given', async (t) => {
      const ws = await deployed(t);
      await set(ws, 'note', 'mine', StringType);
      const held = await ws.storage.datasets.read(ws.repo, WS, 'inputs/note');

      const plans = await deploy(ws, '2.0.0');
      assert.deepEqual(plans.find((plan) => plan.input === 'inputs/note')?.action, variant('keep', null));
      assert.equal(await value(ws, 'note'), 'mine');
      assert.deepEqual(await ws.storage.datasets.read(ws.repo, WS, 'inputs/note'), held, 'the ref the workspace held');
    });

    it('gives an input nobody set the new package\'s value when no policy is given', async (t) => {
      const ws = await deployed(t);

      const plans = await deploy(ws, '2.0.0');
      assert.deepEqual(plans.find((plan) => plan.input === 'inputs/note')?.action, variant('package', null));
      assert.equal(await value(ws, 'note'), 'two', 'the default the new package gives it');
      assert.equal(await value(ws, 'fresh'), 1n);
    });

    it('resets every input someone set under reset, and names the policy', async (t) => {
      const ws = await deployed(t);
      await set(ws, 'note', 'mine', StringType);

      const plans = await deploy(ws, '2.0.0', { inputs: 'reset' });
      assert.match(reason(plans, 'inputs/note'), /the keep-edited policy keeps it$/);
      assert.deepEqual(plans.find((plan) => plan.input === 'inputs/note')?.action,
        variant('reset', { reason: reason(plans, 'inputs/note'), policy: true }), 'only the policy resets it');
      assert.equal(await value(ws, 'note'), 'two');
    });

    it('says a changed type under reset too, which keep-edited would reset as well', async (t) => {
      const ws = await deployed(t);
      await set(ws, 'limit', 99n, IntegerType);

      const plans = await deploy(ws, '2.0.0', { inputs: 'reset' });
      assert.match(reason(plans, 'inputs/limit'), /^was set in the workspace, and changed type:/);
      assert.deepEqual(plans.find((plan) => plan.input === 'inputs/limit')?.action,
        variant('reset', { reason: reason(plans, 'inputs/limit'), policy: false }));
    });

    it('gives an input new to the package its value, and drops one the package no longer declares', async (t) => {
      const ws = await deployed(t);
      await set(ws, 'gone', 'mine', StringType);

      assert.deepEqual(fates(await deploy(ws, '2.0.0', { inputs: 'keep-edited' })),
        [['inputs/fresh', 'package'], ['inputs/limit', 'package'], ['inputs/note', 'package'], ['inputs/gone', 'drop']]);
      assert.equal(await value(ws, 'fresh'), 1n);
      assert.equal(await ws.storage.datasets.read(ws.repo, WS, 'inputs/gone'), null);
    });

    it('takes an input the new package names a file for from its file, whoever set it', async (t) => {
      const ws = await deployed(t);
      await set(ws, 'note', 'mine', StringType);

      const plans = await deploy(ws, '3.0.0', { inputs: 'keep-edited' });
      assert.deepEqual(plans.find((plan) => plan.input === 'inputs/note')?.action, variant('file', { path: file, taken: true }));
      assert.equal(await value(ws, 'note'), 'from the file');
    });

    it('resets an input the deployed package took from a file under either policy, and says why: a value set since cannot be told from the file\'s', async (t) => {
      const ws = await deployed(t);
      await deploy(ws, '3.0.0');
      await set(ws, 'note', 'mine', StringType);

      for (const inputs of ['keep-edited', 'reset'] as const) {
        const plans = await deploy(ws, '2.0.0', { inputs, plan: true });
        assert.match(reason(plans, 'inputs/note'), /^took its value from a file under the deployed package, and a value set since cannot be told from the file's$/);
      }
      await deploy(ws, '2.0.0', { inputs: 'keep-edited' });
      assert.equal(await value(ws, 'note'), 'two');
    });

    it('leaves an input for its file unassigned when the deploy reads no file, and says so', async (t) => {
      const ws = await deployed(t);

      const plans = await deploy(ws, '3.0.0', { resolveFileSources: false });
      assert.deepEqual(plans.find((plan) => plan.input === 'inputs/note')?.action, variant('file', { path: file, taken: false }));
      assert.equal((await ws.storage.datasets.read(ws.repo, WS, 'inputs/note'))?.type, 'unassigned');
      assert.deepEqual(fates(await deploy(ws, '2.0.0', { inputs: 'keep-edited' })).find(([path]) => path === 'inputs/note'),
        ['inputs/note', 'package'], 'nothing was set, so the next package\'s value is given');
    });

    it('says each input\'s fate under a plan, and writes nothing', async (t) => {
      const ws = await deployed(t);
      await set(ws, 'note', 'mine', StringType);
      await set(ws, 'limit', 99n, IntegerType);

      const plans = await deploy(ws, '2.0.0', { inputs: 'keep-edited', plan: true });
      assert.deepEqual(fates(plans),
        [['inputs/fresh', 'package'], ['inputs/limit', 'reset'], ['inputs/note', 'keep'], ['inputs/gone', 'drop']]);
      assert.equal((await workspaceGetPackage(ws.storage, ws.repo, WS)).version, '1.0.0');
      assert.equal(await value(ws, 'note'), 'mine');
      assert.equal(await value(ws, 'limit'), 99n);
      assert.equal(await value(ws, 'gone'), 'g');
    });
  });

  describe('a deploy\'s task outputs', () => {
    let dir: string;
    const zips = new Map<string, string>();
    const OUT_PKG = 'outputs-pkg';
    /** Every task of the package, in the order a deploy keeps them: each
     *  after the tasks it depends on. */
    const ALL = ['beside', 'first', 'both', 'second'];

    before(async () => {
      dir = mkdtempSync(join(tmpdir(), 'e3-contract-'));
      const add = (by: bigint) => East.function([IntegerType], IntegerType, ($, x) => x.add(by));
      const members = (version: string) => {
        const a = e3.input('a', IntegerType, variant('value', 1n));
        const b = e3.input('b', IntegerType, variant('value', 10n));
        // 2.0.0 changes the code of `first`, and nothing else
        const first = e3.task('first', [a], add(version === '2.0.0' ? 2n : 1n));
        return [
          a, b, first,
          e3.task('second', [first.output], add(1n)),
          e3.task('both', [first.output, b], East.function([IntegerType, IntegerType], IntegerType, ($, x, y) => x.add(y))),
          e3.task('beside', [b], add(1n)),
          // 1.1.0 adds an input no task reads
          ...(version === '1.1.0' ? [e3.input('extra', StringType, variant('value', 'x'))] : []),
        ];
      };
      for (const version of ['1.0.0', '1.1.0', '2.0.0']) {
        const zip = join(dir, `${OUT_PKG}-${version}.zip`);
        await e3.export(e3.package(OUT_PKG, version, ...members(version)), zip);
        zips.set(version, zip);
      }
    });

    after(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    /** A fresh backend holding every version of the package, with 1.0.0
     *  deployed to `ws` and run there. */
    const ran = async (t: TestContext): Promise<{ context: BackendContext; runner: StoreRunner }> => {
      const context = await setup(t);
      const { storage, repo } = context;
      for (const zip of zips.values()) await packageImport(storage, repo, zip);
      await workspaceCreate(storage, repo, WS);
      await workspaceDeploy(storage, repo, WS, OUT_PKG, '1.0.0');
      const runner = new StoreRunner(repo);
      const result = await run(context, WS, runner);
      assert.equal(result.success, true);
      assert.deepEqual([...runner.executed].sort(), [...ALL].sort(), 'the first run executes every task');
      runner.executed.length = 0;
      return { context, runner };
    };

    /** Deploys a version: the tasks the deploy said it kept, or null when it
     *  said nothing. A keep that stops short fails the case. */
    const deployKeeping = async (
      { storage, repo }: BackendContext, ws: string, version: string, options: WorkspaceDeployOptions = {},
    ): Promise<readonly string[] | null> => {
      let kept: OutputsKept | null = null;
      await workspaceDeploy(storage, repo, ws, OUT_PKG, version, { ...options, onOutputsKept: (outcome) => { kept = outcome; } });
      if (kept === null) return null;
      const { tasks, left, stopped } = kept as OutputsKept;
      assert.equal(stopped, null, 'the keep did not stop short');
      assert.equal(left, 0, 'and left nothing undecided');
      return tasks;
    };

    /** Each task's output ref, by its name. */
    const outputs = async ({ storage, repo }: BackendContext, ws: string): Promise<Map<string, DatasetRef | null>> =>
      new Map(await Promise.all(ALL.map(async (task) => [task, await storage.datasets.read(repo, ws, `tasks/${task}/output`)] as const)));

    /** The tasks whose outputs are unassigned. */
    const unset = (refs: Map<string, DatasetRef | null>): string[] =>
      ALL.filter((task) => refs.get(task)?.type !== 'value');

    it('keeps the output of a task whose code and inputs did not change', async (t) => {
      const { context } = await ran(t);
      const before = await outputs(context, WS);

      assert.deepEqual(await deployKeeping(context, WS, '1.1.0'), ALL);
      assert.deepEqual(await outputs(context, WS), before, 'each output as the run left it');
      assert.equal(await workspaceGetDataset(context.storage, context.repo, WS, task('second')), 3n);
    });

    it('keeps them when the deploy is given no callback, as a server\'s, a browser\'s or a watch\'s deploy is', async (t) => {
      const { context } = await ran(t);
      const before = await outputs(context, WS);
      await workspaceCreate(context.storage, context.repo, 'other');

      await workspaceDeploy(context.storage, context.repo, WS, OUT_PKG, '1.1.0');
      assert.deepEqual(await outputs(context, WS), before, 'each output as the run left it');
      await workspaceDeploy(context.storage, context.repo, 'other', OUT_PKG, '1.0.0');
      assert.deepEqual(await outputs(context, 'other'), before, 'and in another workspace');
    });

    it('keeps the outputs over an edited input it kept, from the run over that input', async (t) => {
      const { context, runner } = await ran(t);
      await workspaceSetDataset(context.storage, context.repo, WS, input('a'), 5n, IntegerType);
      assert.equal((await run(context, WS, runner)).success, true);
      const before = await outputs(context, WS);
      runner.executed.length = 0;

      assert.deepEqual(await deployKeeping(context, WS, '1.1.0'), ALL, 'the edited input is kept, and every output over it');
      assert.equal(await workspaceGetDataset(context.storage, context.repo, WS, input('a')), 5n);
      assert.deepEqual(await outputs(context, WS), before);
      assert.equal(await workspaceGetDataset(context.storage, context.repo, WS, task('second')), 7n);
      assert.equal((await run(context, WS, runner)).cached, ALL.length);
      assert.deepEqual(runner.executed, []);
    });

    it('fails no deploy when the store fails a write of the keep: no output stays set over one left unset, and a run sets the rest', async (t) => {
      const { context, runner } = await ran(t);
      const { storage, repo } = context;
      const before = await outputs(context, WS);
      // The keep's second write of an output fails: `first`'s, in the
      // levels' order (beside, first, both, second), which `both` and `second`
      // sit on
      const datasets = storage.datasets;
      const write = datasets.write.bind(datasets);
      let outputWrites = 0;
      datasets.write = async (r, ws, path, ref) => {
        if (path.startsWith('tasks/') && ref.type === 'value' && ++outputWrites === 2) throw new Error('the store failed a write');
        return write(r, ws, path, ref);
      };
      t.after(() => { datasets.write = write; });

      let kept: OutputsKept | null = null;
      await workspaceDeploy(storage, repo, WS, OUT_PKG, '1.1.0', { onOutputsKept: (outcome) => { kept = outcome; } });
      datasets.write = write;
      const outcome = kept as OutputsKept | null;
      assert.ok(outcome !== null);
      assert.equal(outcome.stopped, 'the store failed a write');
      assert.equal(outcome.tasks.length + outcome.left, ALL.length, 'what it kept, and what it left for the run');
      assert.deepEqual(outcome.tasks, ['beside'], 'the outputs written over `first`\'s went back');
      assert.equal((await workspaceGetPackage(storage, repo, WS)).version, '1.1.0', 'the deploy happened');
      const after = await outputs(context, WS);
      for (const name of outcome.tasks) assert.deepEqual(after.get(name), before.get(name), `${name} as a run leaves it`);
      assert.deepEqual(unset(after), ['first', 'both', 'second']);

      const next = await run(context, WS, runner);
      assert.equal(next.success, true);
      assert.deepEqual([...runner.executed].sort(), [...unset(after)].sort(), 'the run executes only what the keep left');
      assert.deepEqual(await outputs(context, WS), before);
    });

    it('sets back every output below a failed write, however many levels down, and a run sets them again', async (t) => {
      const context = await setup(t);
      const { storage, repo } = context;
      const add = East.function([IntegerType], IntegerType, ($, x) => x.add(1n));
      const a = e3.input('a', IntegerType, variant('value', 1n));
      const c0 = e3.task('c0', [a], add);
      const c1 = e3.task('c1', [c0.output], add);
      const c2 = e3.task('c2', [c1.output], add);
      const zip = join(dir, 'chain-writeback.zip');
      await e3.export(e3.package('chain', '1.0.0', a, c0, c1, c2, e3.task('beside', [a], add)), zip);
      await packageImport(storage, repo, zip);
      await workspaceCreate(storage, repo, WS);
      await workspaceDeploy(storage, repo, WS, 'chain', '1.0.0');
      const runner = new StoreRunner(repo);
      assert.equal((await run(context, WS, runner)).success, true);
      const NAMES = ['beside', 'c0', 'c1', 'c2'];
      const read = async () => new Map(await Promise.all(NAMES.map(async (name) => [name, await storage.datasets.read(repo, WS, `tasks/${name}/output`)] as const)));
      const before = await read();
      runner.executed.length = 0;
      // The keep's write of `c0`, at the top of the chain, fails
      const datasets = storage.datasets;
      const write = datasets.write.bind(datasets);
      datasets.write = async (r, ws, path, ref) => {
        if (path === 'tasks/c0/output' && ref.type === 'value') throw new Error('the store failed a write');
        return write(r, ws, path, ref);
      };
      t.after(() => { datasets.write = write; });

      let kept: OutputsKept | null = null;
      await workspaceDeploy(storage, repo, WS, 'chain', '1.0.0', { onOutputsKept: (outcome) => { kept = outcome; } });
      datasets.write = write;
      assert.deepEqual(kept, { tasks: ['beside'], left: 3, stopped: 'the store failed a write' });
      const after = await read();
      assert.deepEqual(after.get('beside'), before.get('beside'));
      for (const name of ['c0', 'c1', 'c2']) assert.equal(after.get(name)?.type, 'unassigned', `${name} set back, or never written`);

      assert.equal((await run(context, WS, runner)).success, true);
      assert.deepEqual(runner.executed, ['c0', 'c1', 'c2'], 'the run sets what the keep left, in order');
      assert.deepEqual(await read(), before);
    });

    it('sets an output below a failed write back to the ref the package gave it: one a package carries keeps its value', async (t) => {
      const { context } = await ran(t);
      const { storage, repo } = context;
      const before = await outputs(context, WS);
      // A package that carries the workspace's outputs, as a workspace's
      // export makes one, deployed to another workspace
      const zip = join(dir, `carried-${Math.random().toString(36).slice(2)}.zip`);
      await workspaceExport(storage, repo, WS, zip, 'carried', '1.0.0');
      await packageImport(storage, repo, zip);
      await workspaceCreate(storage, repo, 'other');
      const datasets = storage.datasets;
      const write = datasets.write.bind(datasets);
      let keeping = false;
      datasets.write = async (r, ws, path, ref) => {
        // The deploy writes the package's refs first; the keep's write of
        // `first`'s output then fails
        if (keeping && path === 'tasks/first/output') throw new Error('the store failed a write');
        if (path === 'tasks/second/output') keeping = true;
        return write(r, ws, path, ref);
      };
      t.after(() => { datasets.write = write; });

      let kept: OutputsKept | null = null;
      await workspaceDeploy(storage, repo, 'other', 'carried', '1.0.0', { onOutputsKept: (outcome) => { kept = outcome; } });
      datasets.write = write;
      assert.deepEqual((kept as OutputsKept | null)?.tasks, ['beside']);
      // `both` and `second`, written over `first`, went back to the refs the
      // package carries, not to unassigned: the run's, as the package carries
      // them (a decoded vector is East's map, so the refs compare through East)
      const sameRef = equalFor(OptionType(DatasetRefType));
      const after = await outputs(context, 'other');
      for (const name of ALL) {
        const held = (ref: DatasetRef | null | undefined) => ref === null || ref === undefined ? none : some(ref);
        assert.ok(sameRef(held(after.get(name)), held(before.get(name))), `${name} holds the package's ref`);
      }
    });

    it('fails no deploy when the store fails a read of the keep: it keeps nothing, and a run sets every output', async (t) => {
      const { context, runner } = await ran(t);
      const { storage, repo } = context;
      const before = await outputs(context, WS);
      const refs = storage.refs;
      const latest = refs.executionGetLatestMany.bind(refs);
      refs.executionGetLatestMany = () => Promise.reject(new Error('the store failed a read'));
      t.after(() => { refs.executionGetLatestMany = latest; });

      let kept: OutputsKept | null = null;
      await workspaceDeploy(storage, repo, WS, OUT_PKG, '1.1.0', { onOutputsKept: (outcome) => { kept = outcome; } });
      refs.executionGetLatestMany = latest;
      assert.deepEqual(kept, { tasks: [], left: ALL.length, stopped: 'the store failed a read' });
      assert.equal((await workspaceGetPackage(storage, repo, WS)).version, '1.1.0', 'the deploy happened');
      assert.deepEqual(unset(await outputs(context, WS)), ALL);
      assert.equal((await run(context, WS, runner)).success, true);
      assert.deepEqual(await outputs(context, WS), before);
    });

    it('leaves a task whose input someone changed unset, and every task below it', async (t) => {
      const { context } = await ran(t);
      const before = await outputs(context, WS);
      await workspaceSetDataset(context.storage, context.repo, WS, input('a'), 5n, IntegerType);

      assert.deepEqual(await deployKeeping(context, WS, '1.1.0'), ['beside']);
      const after = await outputs(context, WS);
      assert.deepEqual(unset(after), ['first', 'both', 'second']);
      assert.deepEqual(after.get('beside'), before.get('beside'));
    });

    it('leaves a task whose code changed unset, and keeps an unchanged task beside it', async (t) => {
      const { context } = await ran(t);
      const before = await outputs(context, WS);

      assert.deepEqual(await deployKeeping(context, WS, '2.0.0'), ['beside']);
      const after = await outputs(context, WS);
      assert.deepEqual(unset(after), ['first', 'both', 'second']);
      assert.deepEqual(after.get('beside'), before.get('beside'));
    });

    it('serves a task from an execution another workspace ran over the same code and inputs', async (t) => {
      const { context } = await ran(t);
      await workspaceCreate(context.storage, context.repo, 'other');

      assert.deepEqual(await deployKeeping(context, 'other', '1.0.0'), ALL);
      assert.deepEqual(await outputs(context, 'other'), await outputs(context, WS), 'the outputs the other workspace\'s run left');
    });

    it('keeps nothing a run would not take: a success followed by a failed attempt', async (t) => {
      const { context } = await ran(t);
      const { storage, repo } = context;
      // `first`'s latest attempt over its inputs failed, after the success
      const taskHash = (await packageRead(storage, repo, OUT_PKG, '1.0.0')).tasks.get('first')!;
      const a = (await workspaceGetDatasetHash(storage, repo, WS, input('a'))).hash!;
      const failed = uuidv7();
      await storage.refs.executionWrite(repo, taskHash, inputsHash([a]), failed, variant('failed', {
        executionId: failed, inputHashes: [a], startedAt: new Date(), completedAt: new Date(), exitCode: 1n, peakBytes: none, unit: false,
      }));

      assert.deepEqual(await deployKeeping(context, WS, '1.1.0'), ['beside']);
      assert.deepEqual(unset(await outputs(context, WS)), ['first', 'both', 'second']);
    });

    it('writes each output with its inputs\' merged version vector, as a run\'s cache hit does', async (t) => {
      const { context, runner } = await ran(t);
      const run1 = await outputs(context, WS);
      const merged = run1.get('both');
      assert.ok(merged?.type === 'value');
      assert.deepEqual([...merged.value.versions.keys()].sort(), ['.inputs.a', '.inputs.b'], 'the vector of both of its inputs');

      await deployKeeping(context, WS, '1.1.0');
      assert.deepEqual(await outputs(context, WS), run1, 'the refs the run left');
      const again = await run(context, WS, runner);
      assert.equal(again.cached, ALL.length);
      assert.deepEqual(await outputs(context, WS), run1, 'the refs a run\'s cache hits leave');
    });

    it('a run after the deploy executes nothing it kept', async (t) => {
      const { context, runner } = await ran(t);
      await workspaceSetDataset(context.storage, context.repo, WS, input('a'), 5n, IntegerType);
      const kept = await deployKeeping(context, WS, '1.1.0');
      assert.deepEqual(kept, ['beside']);

      const result = await run(context, WS, runner);
      assert.equal(result.success, true);
      assert.deepEqual([...runner.executed].sort(), ['both', 'first', 'second'], 'only what the deploy left unset');
      assert.equal(result.cached, 1);
      assert.equal(await workspaceGetDataset(context.storage, context.repo, WS, task('second')), 7n);
    });

    it('keeps a split task\'s output, from the execution the split task records of its own, and the run after it executes nothing', async (t) => {
      const context = await setup(t);
      const { storage, repo } = context;
      // The dataflow contract's split task: a fold over a partitioned input,
      // cut into many pieces of 16 to 256 stored bytes
      const pieceBytes = process.env.E3_TEST_PIECE_BYTES;
      process.env.E3_TEST_PIECE_BYTES = '64';
      t.after(() => {
        if (pieceBytes === undefined) delete process.env.E3_TEST_PIECE_BYTES;
        else process.env.E3_TEST_PIECE_BYTES = pieceBytes;
      });
      const rows = e3.input('rows', DictType(IntegerType, IntegerType), variant('value', new SortedMap(
        Array.from({ length: 8000 }, (_, i) => [BigInt(i), BigInt(i)] as [bigint, bigint]), compareFor(IntegerType))));
      const total = e3.streamTask('total', {
        inputs: [e3.partition(rows)],
        output: e3.output.fold(IntegerType, { zero: 0n, combine: (_$, x, y) => x.add(y) }),
      }, ($, rows, emit) => {
        $.for(rows, ($, value) => {
          $(emit(value));
        });
      });
      for (const version of ['1.0.0', '1.1.0']) {
        const zip = join(dir, `split-${version}.zip`);
        // 1.1.0 adds an input the split task does not read
        await e3.export(e3.package('split', version, rows, total, ...(version === '1.1.0' ? [e3.input('extra', StringType, variant('value', 'x'))] : [])), zip);
        await packageImport(storage, repo, zip);
      }
      await workspaceCreate(storage, repo, WS);
      await workspaceDeploy(storage, repo, WS, 'split', '1.0.0');
      const runner = new StoreRunner(repo);
      assert.equal((await run(context, WS, runner)).success, true);
      assert.ok(runner.executed.filter((name) => name === 'total unit').length > 1, 'the task ran in pieces');
      const ran = await storage.datasets.read(repo, WS, 'tasks/total/output');
      runner.executed.length = 0;

      let kept: OutputsKept | null = null;
      await workspaceDeploy(storage, repo, WS, 'split', '1.1.0', { onOutputsKept: (outcome) => { kept = outcome; } });
      assert.deepEqual(kept, { tasks: ['total'], left: 0, stopped: null });
      assert.deepEqual(await storage.datasets.read(repo, WS, 'tasks/total/output'), ran, 'the output the run left');
      const after = await run(context, WS, runner);
      assert.equal(after.success, true);
      assert.deepEqual(runner.executed, [], 'no piece, no merge and no whole task ran');
      assert.equal(after.cached, 1);
    });

    it('writes an output over a record with the record\'s commit in its version vector, as a run does', async (t) => {
      const context = await setup(t);
      const { storage, repo } = context;
      const counter = e3.record('counter', IntegerType, { initial: 7n });
      const read = e3.task('read', [counter], East.function([IntegerType], IntegerType, ($, x) => x.add(1n)));
      for (const version of ['1.0.0', '1.1.0']) {
        const zip = join(dir, `record-${version}.zip`);
        await e3.export(e3.package('record', version, counter, read, ...(version === '1.1.0' ? [e3.input('extra', StringType, variant('value', 'x'))] : [])), zip);
        await packageImport(storage, repo, zip);
      }
      await workspaceCreate(storage, repo, WS);
      await workspaceDeploy(storage, repo, WS, 'record', '1.0.0');
      const runner = new StoreRunner(repo);
      assert.equal((await run(context, WS, runner)).success, true);
      runner.executed.length = 0;

      let kept: OutputsKept | null = null;
      await workspaceDeploy(storage, repo, WS, 'record', '1.1.0', { onOutputsKept: (outcome) => { kept = outcome; } });
      assert.deepEqual(kept, { tasks: ['read'], left: 0, stopped: null });
      const record = await storage.datasets.read(repo, WS, 'records/counter');
      const output = await storage.datasets.read(repo, WS, 'tasks/read/output');
      assert.ok(record?.type === 'value' && output?.type === 'value');
      const commit = record.value.versions.get('.records.counter');
      assert.ok(commit !== undefined && commit !== record.value.hash, 'the record\'s own entry is its commit, not its state');
      assert.deepEqual([...output.value.versions], [['.records.counter', commit]], 'the output names the record by its commit');
      assert.equal((await run(context, WS, runner)).cached, 1);
      assert.deepEqual(runner.executed, []);
      assert.deepEqual(await storage.datasets.read(repo, WS, 'tasks/read/output'), output, 'the ref a run\'s cache hit leaves');
    });

    it('a run that ends as a deploy lands names itself in the workspace\'s record, and leaves it naming the deploy\'s package', async (t) => {
      const { context, runner } = await ran(t);
      const { storage, repo } = context;
      const write = storage.refs.workspaceWrite.bind(storage.refs);
      let writes = 0;
      storage.refs.workspaceWrite = async (...record) => {
        // The run has read the record it is about to write its run into
        if (++writes === 1) await workspaceDeploy(leaseLapsed(storage), repo, WS, OUT_PKG, '1.1.0');
        return write(...record);
      };
      t.after(() => { storage.refs.workspaceWrite = write; });

      const ended = await run(context, WS, runner);
      storage.refs.workspaceWrite = write;
      assert.equal(ended.success, true);
      const state = await workspaceGetState(storage, repo, WS);
      assert.equal(state?.packageVersion, '1.1.0', 'the workspace names the package the deploy did');
      assert.deepEqual(state?.currentRunId, some(ended.runId), 'and the run');
      assert.equal(writes, 3, 'the run\'s write, which is refused, the deploy\'s, and the run\'s again');
    });

    it('a plan sets no output', async (t) => {
      const { context } = await ran(t);
      await workspaceCreate(context.storage, context.repo, 'other');

      assert.equal(await deployKeeping(context, 'other', '1.0.0', { plan: true }), null, 'a plan says nothing kept');
      assert.deepEqual(unset(await outputs(context, 'other')), ALL);
    });
  });

  describe('a deploy that stops part way', () => {
    let dir: string;
    const zips: string[] = [];
    const STOPPED_PKG = 'stopped-pkg';
    /** The datasets both versions declare. */
    const BOTH = ['inputs/note', 'inputs/rate', 'records/counter'];
    const counter: TreePath = [variant('field', 'records'), variant('field', 'counter')];

    // 2.0.0 gives every dataset another value, adds an input and a record, and
    // drops an input: a record made again from the package holds 9, not 7
    before(async () => {
      dir = mkdtempSync(join(tmpdir(), 'e3-contract-'));
      const versions = {
        '1.0.0': [
          e3.input('note', StringType, variant('value', 'one')),
          e3.input('rate', IntegerType, variant('value', 1n)),
          e3.input('gone', StringType, variant('value', 'g')),
          e3.record('counter', IntegerType, { initial: 7n }),
        ],
        '2.0.0': [
          e3.input('note', StringType, variant('value', 'two')),
          e3.input('rate', IntegerType, variant('value', 2n)),
          e3.input('fresh', IntegerType, variant('value', 1n)),
          e3.record('counter', IntegerType, { initial: 9n }),
          e3.record('extra', IntegerType, { initial: 3n }),
        ],
      };
      for (const [version, members] of Object.entries(versions)) {
        const zip = join(dir, `${STOPPED_PKG}-${version}.zip`);
        await e3.export(e3.package(STOPPED_PKG, version, ...members), zip);
        zips.push(zip);
      }
    });

    after(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    /** A fresh backend holding both versions. */
    const backend = async (t: TestContext): Promise<Deployed> => {
      const { storage, repo } = await setup(t);
      for (const zip of zips) await packageImport(storage, repo, zip);
      return { storage, repo };
    };

    /** Deploys 1.0.0 to a workspace, where someone then sets `rate` to 99. */
    const deployed = async ({ storage, repo }: Deployed, ws: string): Promise<void> => {
      await workspaceCreate(storage, repo, ws);
      await workspaceDeploy(storage, repo, ws, STOPPED_PKG, '1.0.0');
      await workspaceSetDataset(storage, repo, ws, input('rate'), 99n, IntegerType);
    };

    it('leaves each record and each input someone set, wherever it stops, and the next deploy finishes it', async (t) => {
      const { storage, repo } = await backend(t);
      let writes = 0;
      for (let stopped = true; stopped; writes++) {
        const ws = `stopped-${writes}`;
        await deployed({ storage, repo }, ws);
        const [init] = await recordHistory(storage, repo, ws, 'counter');

        stopped = await workspaceDeploy(stopsAfter(storage, writes), repo, ws, STOPPED_PKG, '2.0.0').then(() => false, (err: Error) => {
          assert.equal(err.message, 'the writer has stopped');
          return true;
        });
        const at = `after ${writes} writes`;
        for (const path of BOTH) assert.notEqual(await storage.datasets.read(repo, ws, path), null, `${at}, ${path} has a ref`);
        assert.equal(await workspaceGetDataset(storage, repo, ws, counter), 7n, `${at}, the record holds its state`);
        assert.equal(await workspaceGetDataset(storage, repo, ws, input('rate')), 99n, `${at}, the input holds what someone set`);

        const plans: string[] = [];
        await workspaceDeploy(storage, repo, ws, STOPPED_PKG, '2.0.0', { onRecordPlan: ({ record, action }) => plans.push(`${record} ${action.type}`) });
        assert.ok(plans.includes('records/counter keep'), `${at}, the next deploy keeps the record: ${plans.join(', ')}`);
        assert.equal((await workspaceGetPackage(storage, repo, ws)).version, '2.0.0');
        assert.equal(await workspaceGetDataset(storage, repo, ws, counter), 7n);
        assert.equal((await recordHistory(storage, repo, ws, 'counter')).at(-1)!.hash, init!.hash, `${at}, its history goes back to its first commit`);
        assert.equal(await workspaceGetDataset(storage, repo, ws, [variant('field', 'records'), variant('field', 'extra')]), 3n);
        assert.equal(await workspaceGetDataset(storage, repo, ws, input('rate')), 99n);
        assert.equal(await workspaceGetDataset(storage, repo, ws, input('note')), 'two');
        assert.equal(await workspaceGetDataset(storage, repo, ws, input('fresh')), 1n);
        assert.deepEqual([...await storage.datasets.list(repo, ws)].sort(),
          ['inputs/fresh', 'inputs/note', 'inputs/rate', 'records/counter', 'records/extra'], `${at}, and what 2.0.0 drops is gone`);
      }
      assert.ok(writes > 6, `it stopped at each of a deploy's writes: ${writes - 1}`);
    });

    it('leaves every dataset both packages declare a ref throughout, for a reader that takes no lock', async (t) => {
      const { storage, repo } = await backend(t);
      await deployed({ storage, repo }, WS);
      let reads = 0;
      const readAll = async (): Promise<void> => {
        reads++;
        for (const path of BOTH) assert.notEqual(await storage.datasets.read(repo, WS, path), null, `read ${reads}: ${path} has a ref`);
        assert.equal(await workspaceGetDataset(storage, repo, WS, counter), 7n);
      };
      await workspaceDeploy(stopsAfter(storage, Infinity, readAll), repo, WS, STOPPED_PKG, '2.0.0');
      await readAll();
      assert.ok(reads > 6, `read between each of its writes: ${reads}`);
    });

    it('refuses a record its deployment declares and the workspace has no ref for, naming it, and mints it under reset', async (t) => {
      const { storage, repo } = await backend(t);
      await deployed({ storage, repo }, WS);
      await removeAsRead(storage, repo, WS, 'records/counter');

      await assert.rejects(workspaceDeploy(storage, repo, WS, STOPPED_PKG, '2.0.0'), (err: Error) => {
        assert.ok(err instanceof RecordDeployRefusedError);
        assert.match(err.message, /records\/counter.*has no state in the workspace, whose deployment declares it/s);
        assert.match(err.message, /--schema=reset/);
        return true;
      });
      assert.equal((await workspaceGetPackage(storage, repo, WS)).version, '1.0.0', 'nothing was deployed');
      assert.equal(await storage.datasets.read(repo, WS, 'records/counter'), null, 'and nothing made up');

      await workspaceDeploy(storage, repo, WS, STOPPED_PKG, '2.0.0', { schema: 'reset' });
      assert.equal(await workspaceGetDataset(storage, repo, WS, counter), 9n, 'the package\'s initial value, once asked for');
    });
  });

  deployBesideWritersTests(setup);
}

/** A task's output dataset path. */
const task = (name: string): TreePath => [variant('field', 'tasks'), variant('field', name), variant('field', 'output')];

const encodeInteger = encodeBeast2For(IntegerType);
const decodeInteger = decodeBeast2For(IntegerType);

/**
 * A runner over the backend's own stores, as a runner records its work: each
 * task it executes outputs one more than the sum of its Integer inputs,
 * stored as an object, with its execution recorded a success, and each unit
 * of a split task an Integer of its own. It notes each task and unit it
 * executed.
 */
class StoreRunner extends MockTaskRunner {
  /** The tasks it executed, by name. */
  readonly executed: string[] = [];

  constructor(private readonly repo: string) {
    super();
  }

  override async execute(storage: StorageBackend, taskHash: string, inputHashes: string[], options?: TaskExecuteOptions): Promise<TaskResult> {
    this.executed.push(options?.taskName ?? taskHash);
    let sum = 1n;
    for (const hash of inputHashes) {
      // An input that is no Integer, a record's state say, counts nothing
      try {
        sum += decodeInteger(await storage.objects.read(this.repo, hash));
      } catch {
        // not an Integer
      }
    }
    const outputHash = await storage.objects.write(this.repo, encodeInteger(sum));
    const executionId = uuidv7();
    const at = new Date();
    await storage.refs.executionWrite(this.repo, taskHash, inputsHash(inputHashes), executionId, variant('success', {
      executionId, inputHashes, outputHash, startedAt: at, completedAt: at, peakBytes: none, plan: none, unit: false,
    }));
    return { state: 'success', cached: false, outputHash, executionId };
  }

  /** A unit of a split task: a piece or a merge outputs an Integer of its
   *  own, stored as an object. */
  override async executeUnit(storage: StorageBackend, taskHash: string, unit: SplitUnit, options?: TaskExecuteOptions): Promise<TaskResult> {
    this.executed.push(`${options?.taskName ?? taskHash} unit`);
    const outputHash = await storage.objects.write(this.repo, encodeInteger(BigInt(unit.inputs.length)));
    return { state: 'success', cached: false, outputHash, executionId: uuidv7() };
  }
}

/** Runs a workspace's dataflow on `runner`, keeping its state where the
 *  backend's setup says, or in memory. */
async function run(context: BackendContext, ws: string, runner: StoreRunner): Promise<FinalizeResult> {
  const orchestrator = new LocalOrchestrator(context.stateStore ?? new InMemoryStateStore());
  return orchestrator.wait(await orchestrator.start(context.storage, context.repo, ws, { runner }));
}
