/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BlobType, DictType, East, IntegerType, StringType, encodeBeast2For, encodeEastIR, equalFor, none, some, toEastTypeValue, variant } from '@elaraai/east';
import { InMemoryStorage, LocalStorage, repoInit, uuidv7, type DetachedCallRequest, type TaskBodyRequest } from '@elaraai/e3-core';
import {
  EnvironmentSpecType, TASK_OBJECT_KIND, TaskObjectType, type EnvironmentSpec, type ProgramRunnerValue, type RunnerValue, type TaskObject,
} from '@elaraai/e3-types';
import { DEFAULT_RACK_POLICY, RACK_SIZES, RackPolicyError, RackPolicyType, loadPolicy, policyPath, removeRule, savePolicy, selectTask, setEnabled, setMode, setRule } from './policy.js';
import { rackTierFor } from './tiers.js';
import { collectPlatformNames, hostCoupledPlatforms } from './host-coupling.js';
import { EligibilityEvaluator } from './eligibility.js';
import { readDelegation } from '../runner/rack-lease.js';

const REGISTRY = 'source = { registry = "https://pypi.org/simple" }';
/** A workspace's member, `trainer`, that asks for the datascience platform
 *  with its torch extra. */
const TRAINER = ['[[package]]', 'name = "trainer"', 'version = "0.1.0"', 'source = { editable = "packages/trainer" }',
  'dependencies = [{ name = "elaraai-east-py-datascience", extra = ["torch"] }]', ''];
/** A uv workspace's lock, by the routing case of each member: `trainer`,
 *  `lister`, which asks for torch itself, `devonly`, which names the platform
 *  in its development group alone, which its sync leaves out, and `scorer`,
 *  which names neither. */
const WORKSPACE_LOCK = [
  'version = 1', 'requires-python = ">=3.12"', '',
  '[[package]]', 'name = "ws-root"', 'version = "0.1.0"', 'source = { virtual = "." }', '',
  ...TRAINER,
  '[[package]]', 'name = "lister"', 'version = "0.1.0"', 'source = { editable = "packages/lister" }', 'dependencies = [{ name = "torch" }]', '',
  '[[package]]', 'name = "devonly"', 'version = "0.1.0"', 'source = { editable = "packages/devonly" }', 'dependencies = [{ name = "pandas" }]',
  '[package.dev-dependencies]', 'dev = [{ name = "elaraai-east-py-datascience" }]', '',
  '[[package]]', 'name = "scorer"', 'version = "0.1.0"', 'source = { editable = "packages/scorer" }', 'dependencies = [{ name = "pandas" }]', '',
  '[[package]]', 'name = "elaraai-east-py-datascience"', 'version = "1.0.110"', REGISTRY, '[package.optional-dependencies]', 'torch = [{ name = "torch" }]', '',
  '[[package]]', 'name = "torch"', 'version = "2.15.0"', REGISTRY,
  '[[package]]', 'name = "pandas"', 'version = "2.3.0"', REGISTRY, '',
].join('\n');
/** A workspace's lock whose member `trainer` takes the datascience platform
 *  from a local checkout of it. */
const CHECKOUT_LOCK = [
  'version = 1', 'requires-python = ">=3.12"', '',
  ...TRAINER,
  '[[package]]', 'name = "elaraai-east-py-datascience"', 'version = "1.0.110"', 'source = { editable = "../east-py/packages/east-py-datascience" }',
  '[package.optional-dependencies]', 'torch = [{ name = "torch" }]', '',
  '[[package]]', 'name = "torch"', 'version = "2.15.0"', REGISTRY, '',
].join('\n');
/** The lock of a project that is its own root, which installs no datascience platform. */
const PROJECT_LOCK = [
  'version = 1', 'requires-python = ">=3.12"', '',
  '[[package]]', 'name = "pricing"', 'version = "0.1.0"', 'source = { editable = "." }', 'dependencies = [{ name = "pandas" }]', '',
  '[[package]]', 'name = "pandas"', 'version = "2.3.0"', REGISTRY, '',
].join('\n');
/** A project's pyproject, which sets no default groups of its own. */
const PYPROJECT = '[project]\nname = "pricing"\nversion = "0.1.0"\n';

/** Stores an environment's spec, and returns its hash. */
function storeSpec(storage: InMemoryStorage, spec: EnvironmentSpec): Promise<string> {
  return storage.objects.write('repo', encodeBeast2For(EnvironmentSpecType)(spec));
}

/** Stores an environment's file as an export stores one, a beast2 Blob of its
 *  bytes, and returns its hash. */
function storeFile(storage: InMemoryStorage, text: string): Promise<string> {
  return storage.objects.write('repo', encodeBeast2For(BlobType)(new TextEncoder().encode(text)));
}

/** A request to run the task named `name`, which runs the program on an
 *  east-py runner that names the platforms and declares the environment. */
async function taskRequest(storage: InMemoryStorage, program: string, environment: string, platforms: string[], name = 'train'): Promise<TaskBodyRequest> {
  const task: TaskObject = {
    kind: TASK_OBJECT_KIND, body: variant('east', { program, before: [] }), runner: variant('east_py', { platforms, decode: variant('lazy', null) }),
    inputs: [], output: { path: [], kind: variant('value', null) }, role: variant('data', null), environment: some(environment),
  };
  const hash = await storage.objects.write('repo', encodeBeast2For(TaskObjectType)(task));
  return { storage, repo: 'repo', taskHash: hash, task, inputHashes: [],
    ids: { inHash: 'a'.repeat(64), executionId: uuidv7(), startTime: Date.now() }, options: { taskName: name }, role: 'task' };
}

/** Judges the task {@link taskRequest} makes, named `train`, under a rule
 *  that selects it. */
async function judgeTask(storage: InMemoryStorage, program: string, environment: string, platforms: string[], rule: Parameters<typeof setRule>[3] = {}) {
  return new EligibilityEvaluator(setRule(DEFAULT_RACK_POLICY, 'train', 'rack', rule)).evaluate(await taskRequest(storage, program, environment, platforms));
}

it('matches whole names, literal punctuation, wildcards, and first-rule precedence', () => {
  let policy = setRule(DEFAULT_RACK_POLICY, 'train', 'rack');
  assert.equal(selectTask(policy, 'train').target, 'rack');
  assert.equal(selectTask(policy, 'train_xgb').target, 'local');
  policy = setRule(policy, 'train_*', 'local');
  policy = setRule(policy, '*', 'rack', { size: 'small', timeoutMinutes: 12 });
  assert.equal(selectTask(policy, 'train_xgb').target, 'local');
  assert.equal(selectTask(policy, 'other').size, 'small');
  assert.equal(selectTask(policy, 'other').timeoutMinutes, 12);
  assert.equal(selectTask(policy, 'other').ruleTimeoutMinutes, 12, 'the time is its rule\'s own');
  assert.equal(selectTask(policy, 'train').size, 'large');
  assert.equal(selectTask(policy, 'train').timeoutMinutes, 1440);
  assert.equal(selectTask(policy, 'train').ruleTimeoutMinutes, null, 'its rule sets none: the default is the policy\'s');
  assert.equal(selectTask(DEFAULT_RACK_POLICY, 'train').ruleTimeoutMinutes, null, 'no rule matches it');
  const literal = setRule(DEFAULT_RACK_POLICY, 'task[?].*', 'rack');
  assert.equal(selectTask(literal, 'task[x].anything').target, 'rack');
  assert.equal(selectTask(literal, 'taskxx.anything').target, 'local');
  assert.equal(selectTask(literal, 'task[xx].anything').target, 'local');
  assert.equal(selectTask(setMode(DEFAULT_RACK_POLICY, 'auto'), 'anything').target, 'rack');
  assert.equal(removeRule(policy, 'train').rules.length, 2);
  assert.equal(setRule(policy, 'train', 'local').rules.length, 3);
  assert.equal(DEFAULT_RACK_POLICY.rules.length, 0);
});

it('round-trips policy and refuses corrupt or invalid values with a remedy', async (t) => {
  const repo = await mkdtemp(join(tmpdir(), 'e3r-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  assert.ok(equalFor(RackPolicyType)(await loadPolicy(repo), DEFAULT_RACK_POLICY));
  const policy = setEnabled(setRule(DEFAULT_RACK_POLICY, 'train_*', 'rack'), true);
  await savePolicy(repo, policy);
  assert.ok(equalFor(RackPolicyType)(await loadPolicy(repo), policy));
  await assert.rejects(savePolicy(repo, { ...policy, claimTimeoutSeconds: -1n }), RackPolicyError);
  await writeFile(policyPath(repo), 'corrupt');
  await assert.rejects(loadPolicy(repo), (err: unknown) => err instanceof RackPolicyError && err.message.includes(policyPath(repo)) && err.message.includes('reset'));
});

it('maps only each runtime’s own stock platforms to a rack tier', () => {
  const decode = variant('lazy', null);
  assert.deepEqual(rackTierFor(variant('east_node', { platforms: [], decode })), { tier: 'node' });
  assert.deepEqual(rackTierFor(variant('east_node', { platforms: ['@elaraai/east-node-std', '@elaraai/east-node-io'], decode })), { tier: 'node' });
  assert.deepEqual(rackTierFor(variant('east_py', { platforms: ['east-py-std', 'east-py-io'], decode })), { tier: 'py' });
  assert.deepEqual(rackTierFor(variant('east_py', { platforms: ['east-py-datascience'], decode })), { tier: 'py-datascience' });
  assert.deepEqual(rackTierFor(variant('east_c', { platforms: ['east-c-std'], decode })), { tier: 'c' });
  assert.deepEqual(rackTierFor(variant('east_c', { platforms: ['east-c-std', 'east-c-datascience'], decode })), { tier: 'c-datascience' });
  // The language models run on the datascience tiers, whose images hold them, and take a GPU there
  assert.deepEqual(rackTierFor(variant('east_py', { platforms: ['east-py-std', 'east-py-llm'], decode })), { tier: 'py-datascience' });
  assert.deepEqual(rackTierFor(variant('east_c', { platforms: ['east-c-std', 'east-c-llm'], decode })), { tier: 'c-datascience' });
  assert.deepEqual(rackTierFor(variant('east_c', { platforms: ['east-c-llm'], decode }), { gpu: true }), { tier: 'c-datascience' });
  assert.deepEqual(rackTierFor(variant('east_py', { platforms: ['mine'], decode }), { environment: true, installs: ['elaraai_east_py_llm'] }), { tier: 'py-datascience' });
  assert.deepEqual(rackTierFor(variant('east_node', { platforms: ['east-py-std'], decode })), { ineligible: 'non-stock-platform:east-py-std' });
  assert.deepEqual(rackTierFor(variant('east_py', { platforms: ['mine'], decode })), { ineligible: 'non-stock-platform:mine' });
  assert.deepEqual(rackTierFor(variant('custom', { command: ['mine'] })), { ineligible: 'custom-runner' });
  // One whose author named no runner runs on east-c there as it does here, and takes no GPU
  assert.deepEqual(rackTierFor(variant('default', null)), { tier: 'c' });
  assert.deepEqual(rackTierFor(variant('default', null), { environment: true }), { tier: 'c' });
  assert.deepEqual(rackTierFor(variant('default', null), { gpu: true }), { ineligible: 'gpu-not-east-py' });
});

it('takes a platform package a task\'s environment carries, and gives a GPU to an east-py task and an east-c-datascience task alone, on the tier a rack gives its GPU to', () => {
  const decode = variant('lazy', null);
  const mine = variant('east_py', { platforms: ['mine', 'east-py-std'], decode });
  assert.deepEqual(rackTierFor(mine), { ineligible: 'non-stock-platform:mine' }, 'a rack has nowhere to find it');
  assert.deepEqual(rackTierFor(mine, { environment: true }), { tier: 'py' }, 'its environment carries it');
  assert.deepEqual(rackTierFor(variant('east_node', { platforms: ['@acme/pricing'], decode }), { environment: true }), { tier: 'node' });
  assert.deepEqual(rackTierFor(variant('east_py', { platforms: ['mine', 'east-py-datascience'], decode }), { environment: true }), { tier: 'py-datascience' });
  assert.deepEqual(rackTierFor(mine, { environment: true, installs: ['elaraai-east-py-datascience', 'mine'] }), { tier: 'py-datascience' },
    'its environment installs the datascience platform');
  assert.deepEqual(rackTierFor(mine, { environment: true, installs: ['mine', 'Torch'] }), { tier: 'py-datascience' }, 'or torch, by any spelling of its name');
  assert.deepEqual(rackTierFor(mine, { environment: true, installs: ['mine', 'pandas'] }), { tier: 'py' }, 'and neither');
  assert.deepEqual(rackTierFor(variant('east_node', { platforms: ['@acme/pricing'], decode }), { environment: true, installs: ['torch'] }), { tier: 'node' },
    'a runner of another runtime keeps its own tier');
  assert.deepEqual(rackTierFor(variant('custom', { command: ['mine'] }), { environment: true }), { ineligible: 'custom-runner' });
  assert.deepEqual(rackTierFor(mine, { environment: true, gpu: true }), { tier: 'py-datascience' });
  assert.deepEqual(rackTierFor(variant('east_py', { platforms: ['east-py-std'], decode }), { gpu: true }), { tier: 'py-datascience' });
  // An east-c task whose platforms name east-c-datascience takes one on its own tier, as it runs there without
  assert.deepEqual(rackTierFor(variant('east_c', { platforms: ['east-c-std', 'east-c-datascience'], decode }), { gpu: true }), { tier: 'c-datascience' });
  assert.deepEqual(rackTierFor(variant('east_c', { platforms: ['east-c-datascience'], decode }), { gpu: true }), { tier: 'c-datascience' });
  assert.deepEqual(rackTierFor(variant('east_c', { platforms: ['mine', 'east-c-datascience'], decode }), { environment: true, gpu: true }), { tier: 'c-datascience' });
  assert.deepEqual(rackTierFor(variant('east_c', { platforms: ['mine', 'east-c-datascience'], decode }), { gpu: true }), { ineligible: 'non-stock-platform:mine' },
    'its other platform still has nowhere to be found');
  // Any other runner's task, east-c's without east-c-datascience among them, takes none
  for (const runner of [variant('east_node', { platforms: [], decode }), variant('east_node', { platforms: ['east-node-std'], decode }),
    variant('east_c', { platforms: [], decode }), variant('east_c', { platforms: ['east-c-std'], decode })]) {
    assert.deepEqual(rackTierFor(runner, { gpu: true }), { ineligible: 'gpu-not-east-py' });
    assert.deepEqual(rackTierFor(runner, { environment: true, gpu: true }), { ineligible: 'gpu-not-east-py' });
  }
  assert.deepEqual(rackTierFor(variant('custom', { command: ['mine'] }), { gpu: true }), { ineligible: 'custom-runner' });
});

const fetchGet = East.asyncPlatform('fetch_get', [StringType], StringType);
const envGet = East.platform('env_get', [StringType], StringType);
const sync = East.function([StringType], StringType, ($, value) => envGet(value));
const asyncNested = East.asyncFunction([StringType], StringType, ($, value) => {
  const helper = $.const(East.asyncFunction([StringType], StringType, ($, url) => fetchGet(url)));
  return helper(value);
});

it('scans sync and nested async programs and distinguishes in-memory JSON/CSV text from host files', () => {
  assert.deepEqual(collectPlatformNames(encodeEastIR(sync.toIR())), ['env_get']);
  assert.deepEqual(collectPlatformNames(encodeEastIR(asyncNested.toIR())), ['fetch_get']);
  assert.deepEqual(hostCoupledPlatforms(['fs_read_file', 'json_open', 'json_value', 'json_open_text', 'csv_open', 'csv_open_text', 'path_resolve', 'console_log', 'crypto_uuid', 'random_normal', 'time_now']),
    ['fs_read_file', 'json_open', 'json_value', 'csv_open', 'path_resolve']);
  assert.throws(() => collectPlatformNames(new Uint8Array([1])));
});

it('sends a loop\'s step tasks by rules over their names, the merges of the task that collects its steps by its own, and never the loop', async () => {
  // A step task is named after its loop: a rule names it, or every task of the loop's step
  const rules = setRule(setRule(DEFAULT_RACK_POLICY, 'plan.scored', 'rack', { size: 'small' }), 'restock.*', 'rack');
  assert.deepEqual([selectTask(rules, 'plan.scored').target, selectTask(rules, 'plan.scored').size], ['rack', 'small']);
  assert.equal(selectTask(rules, 'plan.runs').target, 'local');
  assert.equal(selectTask(rules, 'restock.received').target, 'rack');
  assert.deepEqual([selectTask(rules, 'restock').target, selectTask(rules, 'restock_output').target], ['local', 'local'], 'the loop and its collect task are named apart');

  const storage = new InMemoryStorage();
  await storage.repos.create('repo');
  const merge = await storage.objects.write('repo', encodeEastIR(East.function([IntegerType], IntegerType, ($, value) => value.add(1n)).toIR()));
  const coupled = await storage.objects.write('repo', encodeEastIR(sync.toIR()));
  const node: RunnerValue = variant('east_node', { platforms: ['@elaraai/east-node-std'], decode: variant('lazy', null) });
  /** The task that collects a loop's steps into a dict its merges fold with `reducer`, as a merge unit of it is given to a body. */
  const collected = async (reducer: string): Promise<TaskBodyRequest> => {
    const task: TaskObject = {
      kind: TASK_OBJECT_KIND, body: variant('collect', { loop: 'c'.repeat(64), type: toEastTypeValue(DictType(StringType, IntegerType)) }), runner: node,
      inputs: [], output: { path: [], kind: variant('dict', { merge: some(reducer) }) }, role: variant('data', null), environment: none,
    };
    const hash = await storage.objects.write('repo', encodeBeast2For(TaskObjectType)(task));
    return { storage, repo: 'repo', taskHash: hash, task, inputHashes: ['merge'],
      ids: { inHash: 'a'.repeat(64), executionId: uuidv7(), startTime: Date.now() }, options: { taskName: 'plan_output' },
      role: 'unit', logicalTaskHash: hash, unit: { inputs: ['merge'], merge: { parts: [], range: null }, own: false } };
  };
  const onRack = { eligible: true, tier: 'node', size: 'large', timeoutMinutes: 1440, memoryLimit: null, gpu: false, environment: null };
  const policy = setRule(DEFAULT_RACK_POLICY, 'plan_output', 'rack');
  // It runs no program of its own: its merges go where its rule sends them
  assert.deepEqual(await new EligibilityEvaluator(policy).evaluate(await collected(merge)), onRack);
  assert.deepEqual(await new EligibilityEvaluator(DEFAULT_RACK_POLICY).evaluate(await collected(merge)), { eligible: false, reason: 'not-selected' });
  assert.deepEqual(await new EligibilityEvaluator(setRule(policy, 'plan_output', 'rack', { merges: 'local' })).evaluate(await collected(merge)),
    { eligible: false, reason: 'merges-local' });
  // What its output kind folds with is scanned, as a split task's is
  assert.deepEqual(await new EligibilityEvaluator(policy).evaluate(await collected(coupled)), { eligible: false, reason: 'host-coupled:env_get' });

  // A loop has no runner: it is never a rack's, whatever names it
  const loop: TaskObject = {
    kind: TASK_OBJECT_KIND,
    body: variant('loop', { state: 0n, over: some(1n), max: none, condition: none, tasks: [{ name: 'scored', task: 'd'.repeat(64), inputs: [variant('state', null)] }], next: 0n, part: none }),
    runner: variant('custom', { command: [] }),
    inputs: [], output: { path: [], kind: variant('value', null) }, role: variant('data', null), environment: none,
  };
  const loopHash = await storage.objects.write('repo', encodeBeast2For(TaskObjectType)(loop));
  assert.deepEqual(await new EligibilityEvaluator(setRule(DEFAULT_RACK_POLICY, 'plan', 'rack')).evaluateTask(storage, 'repo', loopHash, 'plan'),
    { eligible: false, reason: 'custom-runner' });
});

it('checks reducers even when the first request is a merge with cached maps', async () => {
  const storage = new InMemoryStorage();
  await storage.repos.create('repo');
  const pure = East.function([IntegerType], IntegerType, ($, value) => value.add(1n));
  const program = await storage.objects.write('repo', encodeEastIR(pure.toIR()));
  const reducer = await storage.objects.write('repo', encodeEastIR(sync.toIR()));
  const task: TaskObject = {
    kind: TASK_OBJECT_KIND, body: variant('east', { program, before: [] }),
    runner: variant('east_node', { platforms: ['@elaraai/east-node-std'], decode: variant('lazy', null) }),
    inputs: [], output: { path: [], kind: variant('dict', { merge: some(reducer) }) }, role: variant('data', null), environment: none,
  };
  const hash = await storage.objects.write('repo', encodeBeast2For(TaskObjectType)(task));
  const request: TaskBodyRequest = { storage, repo: 'repo', taskHash: hash, task, inputHashes: ['merge'],
    ids: { inHash: 'a'.repeat(64), executionId: uuidv7(), startTime: Date.now() }, options: { taskName: 'train' },
    role: 'unit', logicalTaskHash: hash, unit: { inputs: ['merge'], merge: { parts: [], range: null }, own: false } };
  const policy = setRule(DEFAULT_RACK_POLICY, 'train', 'rack');
  const evaluator = new EligibilityEvaluator(policy);
  assert.deepEqual(await evaluator.evaluate(request), { eligible: false, reason: 'host-coupled:env_get' });
  assert.deepEqual(await evaluator.evaluate({ ...request, role: 'task' }), { eligible: false, reason: 'host-coupled:env_get' });
  assert.deepEqual(await evaluator.evaluate({ ...request, options: {} }), { eligible: false, reason: 'no-task-name' });
  assert.deepEqual(await evaluator.evaluate({ ...request, options: { taskName: 'other' } }), { eligible: false, reason: 'not-selected' });
  const override = new EligibilityEvaluator(setRule(policy, 'train', 'rack', { allowHostCoupled: true }));
  assert.deepEqual(await override.evaluate(request), { eligible: true, tier: 'node', size: 'large', timeoutMinutes: 1440, memoryLimit: null, gpu: false, environment: null });
  const limited = new EligibilityEvaluator(setRule(policy, 'train', 'rack', { allowHostCoupled: true, size: 'small', memoryLimit: 8 * 1024 ** 3 }));
  assert.deepEqual(await limited.evaluate(request), { eligible: true, tier: 'node', size: 'small', timeoutMinutes: 1440, memoryLimit: 8 * 1024 ** 3, gpu: false, environment: null });
  assert.deepEqual(await new EligibilityEvaluator(setRule(policy, 'train', 'rack', { allowHostCoupled: true, gpu: true })).evaluate(request),
    { eligible: false, reason: 'gpu-not-east-py' });
  const badTask = { ...task, body: variant('east', { program: 'c'.repeat(64), before: [] }) };
  assert.deepEqual(await new EligibilityEvaluator(policy).evaluate({ ...request, task: badTask }), { eligible: false, reason: 'unscannable' });
});

it('sends a task that changes its first input where its rule sends it, and scans what it folds with', async () => {
  const storage = new InMemoryStorage();
  await storage.repos.create('repo');
  const pure = await storage.objects.write('repo', encodeEastIR(East.function([IntegerType], IntegerType, ($, value) => value.add(1n)).toIR()));
  const coupled = await storage.objects.write('repo', encodeEastIR(sync.toIR()));
  const verdict = async (fold: string | null) => {
    const task: TaskObject = {
      kind: TASK_OBJECT_KIND, body: variant('east', { program: pure, before: [] }), runner: variant('east_c', { platforms: ['east-c-std'], decode: variant('lazy', null) }),
      inputs: [], output: { path: [], kind: variant('patch', { fold: fold === null ? none : some(fold) }) }, role: variant('data', null), environment: none,
    };
    const hash = await storage.objects.write('repo', encodeBeast2For(TaskObjectType)(task));
    return new EligibilityEvaluator(setRule(DEFAULT_RACK_POLICY, 'jobs.erp', 'rack')).evaluateTask(storage, 'repo', hash, 'jobs.erp');
  };
  const onRack = { eligible: true, tier: 'c', size: 'large', timeoutMinutes: 1440, memoryLimit: null, gpu: false, environment: null };
  assert.deepEqual(await verdict(null), onRack);
  assert.deepEqual(await verdict(pure), onRack);
  assert.deepEqual(await verdict(coupled), { eligible: false, reason: 'host-coupled:env_get' });
});

it('scans each function that runs before a program, and what makes one of a key it emits again', async () => {
  const storage = new InMemoryStorage();
  await storage.repos.create('repo');
  const pure = await storage.objects.write('repo', encodeEastIR(East.function([IntegerType], IntegerType, ($, value) => value.add(1n)).toIR()));
  const coupled = await storage.objects.write('repo', encodeEastIR(sync.toIR()));
  /** The verdict of a Dict task whose program runs after another, with that one's merge. */
  const verdict = async (first: string, merge: string, program: string) => {
    const task: TaskObject = {
      kind: TASK_OBJECT_KIND, body: variant('east', { program, before: [{ program: first, merge: some(merge) }] }), runner: variant('east_c', { platforms: ['east-c-std'], decode: variant('lazy', null) }),
      inputs: [], output: { path: [], kind: variant('dict', { merge: none }) }, role: variant('data', null), environment: none,
    };
    const hash = await storage.objects.write('repo', encodeBeast2For(TaskObjectType)(task));
    return new EligibilityEvaluator(setRule(DEFAULT_RACK_POLICY, 'train', 'rack')).evaluateTask(storage, 'repo', hash, 'train');
  };
  assert.deepEqual(await verdict(pure, pure, pure), { eligible: true, tier: 'c', size: 'large', timeoutMinutes: 1440, memoryLimit: null, gpu: false, environment: null });
  for (const functions of [[coupled, pure, pure], [pure, coupled, pure], [pure, pure, coupled]] as const) {
    assert.deepEqual(await verdict(...functions), { eligible: false, reason: 'host-coupled:env_get' });
  }
  assert.deepEqual(await verdict(pure, pure, 'c'.repeat(64)), { eligible: false, reason: 'unscannable' }, 'one of them the store lacks');
});

it('takes a task that declares an environment with the platform package it carries, but not one whose environment is files or an image, nor any on Windows', async () => {
  const storage = new InMemoryStorage();
  await storage.repos.create('repo');
  const pure = East.function([IntegerType], IntegerType, ($, value) => value.add(1n));
  const program = await storage.objects.write('repo', encodeEastIR(pure.toIR()));
  const spec = (value: EnvironmentSpec) => storeSpec(storage, value);
  const python = await spec(variant('python', { pyproject: await storeFile(storage, PYPROJECT), lock: await storeFile(storage, PROJECT_LOCK), sdists: [] }));
  const evaluate = (environment: string, platforms: string[] = ['mine'], rule: Parameters<typeof setRule>[3] = {}) => judgeTask(storage, program, environment, platforms, rule);
  if (process.platform === 'win32') {
    assert.deepEqual(await evaluate(python), { eligible: false, reason: 'environment:windows-host' });
  } else {
    const rule = { eligible: true as const, size: 'large' as const, timeoutMinutes: 1440, memoryLimit: null };
    assert.deepEqual(await evaluate(python), { ...rule, tier: 'py', gpu: false, environment: python }, 'its environment carries the package its runner names');
    assert.deepEqual(await evaluate(python, ['mine'], { gpu: true }), { ...rule, tier: 'py-datascience', gpu: true, environment: python });
  }
  assert.deepEqual(await evaluate(await spec(variant('tools', { files: [] }))), { eligible: false, reason: 'environment:tools' });
  assert.deepEqual(await evaluate(await spec(variant('image', { digest: 'sha256:' + 'c'.repeat(64) }))), { eligible: false, reason: 'environment:image' });
  assert.deepEqual(await evaluate('d'.repeat(64)), { eligible: false, reason: 'unscannable' }, 'an environment whose spec the store lacks');
});

it('runs an east-py task whose environment installs the datascience platform or torch over the image that holds them, and gives it a GPU only when its rule asks for one', {
  skip: process.platform === 'win32' ? 'an environment stays local on Windows' : false,
}, async () => {
  const storage = new InMemoryStorage();
  await storage.repos.create('repo');
  const program = await storage.objects.write('repo', encodeEastIR(East.function([IntegerType], IntegerType, ($, value) => value.add(1n)).toIR()));
  const lock = await storeFile(storage, WORKSPACE_LOCK);
  const member = (subjects: string[], requires: string[] = [], of = lock) =>
    storeSpec(storage, variant('workspace_python', { pyproject: 'a'.repeat(64), lock: of, subjects, sdists: [], requires }));
  const rule = { eligible: true as const, size: 'large' as const, timeoutMinutes: 1440, memoryLimit: null };
  const datascience = (environment: string, gpu = false) => ({ ...rule, tier: 'py-datascience', gpu, environment });

  // A project's own platform package, which asks for the datascience platform with its torch extra: the task's runner names it alone
  const trainer = await member(['trainer'], ['elaraai-east-py']);
  assert.deepEqual(await judgeTask(storage, program, trainer, ['trainer']), datascience(trainer), 'the image that holds the platform and torch, which no GPU is taken for');
  assert.deepEqual(await judgeTask(storage, program, trainer, ['trainer'], { gpu: true }), datascience(trainer, true));
  const lister = await member(['lister']);
  assert.deepEqual(await judgeTask(storage, program, lister, ['lister']), datascience(lister), 'torch, listed itself, which only that image holds');
  const checkout = await member(['trainer'], [], await storeFile(storage, CHECKOUT_LOCK));
  assert.deepEqual(await judgeTask(storage, program, checkout, ['trainer']), datascience(checkout), 'the platform from a local checkout of it');
  const scorer = await member(['scorer']);
  assert.deepEqual(await judgeTask(storage, program, scorer, ['scorer']), { ...rule, tier: 'py', gpu: false, environment: scorer },
    'a member that installs neither stays on the slim image');
  const devonly = await member(['devonly']);
  assert.deepEqual(await judgeTask(storage, program, devonly, ['devonly']), { ...rule, tier: 'py', gpu: false, environment: devonly },
    'and so does one whose development group alone names the platform, which its sync leaves out');
  const required = await member(['scorer'], ['elaraai-east-py-datascience']);
  assert.deepEqual(await judgeTask(storage, program, required, ['scorer']), datascience(required), 'a platform required beside the member');
  const project = await storeSpec(storage, variant('python', { pyproject: await storeFile(storage, PYPROJECT), lock, sdists: [] }));
  assert.deepEqual(await judgeTask(storage, program, project, ['trainer']), datascience(project), 'a project that is its own root installs every one of its packages');
  const lost = await member(['trainer'], [], 'e'.repeat(64));
  assert.deepEqual(await judgeTask(storage, program, lost, ['trainer']), { eligible: false, reason: 'unscannable' }, 'an environment whose lock the store lacks');
  const unread = await storeSpec(storage, variant('python', { pyproject: 'f'.repeat(64), lock, sdists: [] }));
  assert.deepEqual(await judgeTask(storage, program, unread, ['trainer']), { eligible: false, reason: 'unscannable' }, 'a project whose pyproject the store lacks');
});

it('reads what an environment installs once for a run, and only where it can move the work: not for a GPU rule, nor a runner that names the datascience platform', {
  skip: process.platform === 'win32' ? 'an environment stays local on Windows' : false,
}, async (t) => {
  const storage = new InMemoryStorage();
  await storage.repos.create('repo');
  const program = await storage.objects.write('repo', encodeEastIR(East.function([IntegerType], IntegerType, ($, value) => value.add(1n)).toIR()));
  const lock = await storeFile(storage, WORKSPACE_LOCK);
  const trainer = await storeSpec(storage, variant('workspace_python', { pyproject: 'a'.repeat(64), lock, subjects: ['trainer'], sdists: [], requires: [] }));
  const reads = t.mock.method(storage.objects, 'read');
  const evaluator = new EligibilityEvaluator(setRule(DEFAULT_RACK_POLICY, 'train_*', 'rack'));
  for (const name of ['train_a', 'train_b']) {
    const verdict = await evaluator.evaluate(await taskRequest(storage, program, trainer, ['trainer'], name));
    assert.deepEqual(verdict.eligible && verdict.tier, 'py-datascience');
  }
  assert.equal(reads.mock.calls.filter((call) => call.arguments[1] === lock).length, 1, 'two tasks that declare one environment: its lock is read once');

  // An environment whose lock the store lacks, where what it installs cannot move the work: never read
  const lost = await storeSpec(storage, variant('workspace_python', { pyproject: 'a'.repeat(64), lock: 'e'.repeat(64), subjects: ['trainer'], sdists: [], requires: [] }));
  const rule = { eligible: true as const, size: 'large' as const, timeoutMinutes: 1440, memoryLimit: null, tier: 'py-datascience' };
  assert.deepEqual(await judgeTask(storage, program, lost, ['trainer'], { gpu: true }), { ...rule, gpu: true, environment: lost }, 'a rule that asks for a GPU');
  assert.deepEqual(await judgeTask(storage, program, lost, ['trainer', 'east-py-datascience']), { ...rule, gpu: false, environment: lost },
    'a runner that names the datascience platform');
});

it('judges a call as a task is judged: its rule by fn:<name>, or every call under the flag, its runner, its environment and its program', async () => {
  const storage = new InMemoryStorage();
  await storage.repos.create('repo');
  const node = variant('east_node', { platforms: [] as string[], decode: variant('lazy', null) });
  const limits = { timeoutMs: 1000, maxResultBytes: 1024, maxLogBytes: 1024 };
  /** A call of the program, named `score` unless a name is given, or none. */
  const call = (bodyIr: Uint8Array, more: { name?: string | null; runner?: ProgramRunnerValue; environment?: string } = {}): DetachedCallRequest => ({
    repo: 'repo', settings: {},
    spec: { bodyIr, args: [], runner: more.runner ?? node, limits, ...(more.environment !== undefined && { environment: more.environment }) },
    options: more.name === null ? {} : { functionName: more.name ?? 'score' },
  });
  const pure = encodeEastIR(East.function([IntegerType], IntegerType, ($, value) => value.add(1n)).toIR());
  const coupled = encodeEastIR(asyncNested.toIR());
  const eligible = { eligible: true as const, tier: 'node' as const, size: 'large' as const, timeoutMinutes: 1440, memoryLimit: null, gpu: false, environment: null };
  const named = new EligibilityEvaluator(setRule(DEFAULT_RACK_POLICY, 'fn:score', 'rack', { size: 'small' }));
  assert.deepEqual(await named.evaluateCall(call(pure), storage), { ...eligible, size: 'small' }, 'its rule names it fn:<name>');
  assert.deepEqual(await named.evaluateCall(call(pure, { name: 'other' }), storage), { eligible: false, reason: 'not-selected' });
  assert.deepEqual(await named.evaluateCall(call(pure, { name: null }), storage), { eligible: false, reason: 'no-function-name' });
  // The flag selects every call, whatever the rules select; a rule that names it still sizes it
  const flagged = new EligibilityEvaluator(setRule(DEFAULT_RACK_POLICY, 'fn:score', 'local', { size: 'medium' }), { selected: true });
  assert.deepEqual(await flagged.evaluateCall(call(pure), storage), { ...eligible, size: 'medium' });
  assert.deepEqual(await flagged.evaluateCall(call(pure, { name: 'other' }), storage), eligible);
  // Fitness still applies: a platform call that reaches the host, unless its rule allows it, and a custom runner
  assert.deepEqual(await flagged.evaluateCall(call(coupled), storage), { eligible: false, reason: 'host-coupled:fetch_get' });
  const allowed = new EligibilityEvaluator(setRule(DEFAULT_RACK_POLICY, 'fn:score', 'rack', { allowHostCoupled: true }));
  assert.deepEqual(await allowed.evaluateCall(call(coupled), storage), eligible);
  assert.deepEqual(await flagged.evaluateCall(call(pure, { runner: variant('custom', { command: ['mine'] }) }), storage), { eligible: false, reason: 'custom-runner' });
  assert.deepEqual(await flagged.evaluateCall(call(pure, { runner: variant('default', null) }), storage), { ...eligible, tier: 'c', size: 'medium' },
    'a function whose author named no runner, on east-c');
  assert.deepEqual(await flagged.evaluateCall(call(new Uint8Array([1])), storage), { eligible: false, reason: 'unscannable' });
  // An environment is judged as a task's is
  const tools = await storeSpec(storage, variant('tools', { files: [] }));
  assert.deepEqual(await flagged.evaluateCall(call(pure, { environment: tools }), storage), { eligible: false, reason: 'environment:tools' });
  if (process.platform !== 'win32') {
    const python = await storeSpec(storage, variant('python', { pyproject: await storeFile(storage, PYPROJECT), lock: await storeFile(storage, PROJECT_LOCK), sdists: [] }));
    assert.deepEqual(await flagged.evaluateCall(call(pure, { environment: python }), storage), { ...eligible, size: 'medium', environment: python });
    // A call whose environment installs the datascience platform runs over the image that holds it, as a task does
    const trainer = await storeSpec(storage, variant('workspace_python', { pyproject: 'a'.repeat(64), lock: await storeFile(storage, WORKSPACE_LOCK),
      subjects: ['trainer'], sdists: [], requires: [] }));
    const py = variant('east_py', { platforms: ['trainer'], decode: variant('lazy', null) });
    assert.deepEqual(await flagged.evaluateCall(call(pure, { environment: trainer, runner: py }), storage),
      { ...eligible, size: 'medium', tier: 'py-datascience', environment: trainer });
    // Where what it installs cannot move the call, its lock is not read: an
    // environment whose lock the store lacks leaves a custom runner its own
    // reason, and a runner of another runtime its tier
    const lost = await storeSpec(storage, variant('workspace_python', { pyproject: 'a'.repeat(64), lock: 'e'.repeat(64), subjects: ['trainer'], sdists: [], requires: [] }));
    assert.deepEqual(await flagged.evaluateCall(call(pure, { environment: lost, runner: variant('custom', { command: ['mine'] }) }), storage),
      { eligible: false, reason: 'custom-runner' });
    assert.deepEqual(await flagged.evaluateCall(call(pure, { environment: lost }), storage), { ...eligible, size: 'medium', environment: lost });
    assert.deepEqual(await flagged.evaluateCall(call(pure, { environment: lost, runner: py }), storage), { eligible: false, reason: 'unscannable' },
      'and one the slim python image would take is judged by it');
  }
});

it('holds a rule\'s memory limit and its GPU, selects them with the task, and names what each size stands for', async (t) => {
  let policy = setRule(DEFAULT_RACK_POLICY, 'score_*', 'rack', { memoryLimit: 8 * 1024 ** 3 });
  policy = setRule(policy, 'train_*', 'rack', { size: 'xlarge', gpu: true });
  assert.deepEqual([selectTask(policy, 'score_rows').memoryLimit, selectTask(policy, 'score_rows').gpu], [8 * 1024 ** 3, false]);
  assert.deepEqual([selectTask(policy, 'train_model').memoryLimit, selectTask(policy, 'train_model').gpu], [null, true]);
  assert.deepEqual([selectTask(policy, 'other').memoryLimit, selectTask(policy, 'other').gpu], [null, false], 'a task no rule matches has neither');
  // Setting a rule again replaces it whole: a limit it does not name is gone.
  assert.equal(selectTask(setRule(policy, 'score_*', 'rack'), 'score_rows').memoryLimit, null);
  for (const bad of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => setRule(DEFAULT_RACK_POLICY, 'x', 'rack', { memoryLimit: bad }), RackPolicyError);
  const repo = await mkdtemp(join(tmpdir(), 'e3r-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  await savePolicy(repo, policy);
  assert.ok(equalFor(RackPolicyType)(await loadPolicy(repo), policy));
  await assert.rejects(savePolicy(repo, { ...policy, rules: [{ ...policy.rules[0]!, memoryLimit: some(0n) }] }), /memoryLimit must be a positive safe integer/);

  assert.deepEqual(RACK_SIZES, {
    serverless: { cores: 2, memoryBytes: 2 * 1024 ** 3 }, small: { cores: 2, memoryBytes: 4 * 1024 ** 3 }, medium: { cores: 4, memoryBytes: 8 * 1024 ** 3 },
    large: { cores: 8, memoryBytes: 16 * 1024 ** 3 }, xlarge: { cores: 16, memoryBytes: 32 * 1024 ** 3 },
  });
});

it('says where a split task\'s merges run: its rule\'s merges, else the policy\'s default, a rack\'s unless set', async (t) => {
  assert.equal(selectTask(DEFAULT_RACK_POLICY, 'rollup').merges, 'rack', 'where its pieces run, as before');
  let policy = setRule({ ...DEFAULT_RACK_POLICY, defaultMerges: variant('local', null) }, 'rollup_*', 'rack');
  policy = setRule(policy, 'heavy_*', 'rack', { merges: 'rack' });
  assert.equal(selectTask(policy, 'rollup_sales').merges, 'local', 'a rule that names none takes the default');
  assert.equal(selectTask(policy, 'heavy_join').merges, 'rack', 'a rule\'s own wins');
  assert.equal(selectTask(setRule(DEFAULT_RACK_POLICY, 'rollup_*', 'rack', { merges: 'local' }), 'rollup_sales').merges, 'local');
  // Setting a rule again replaces it whole: merges it does not name are the default's.
  assert.equal(selectTask(setRule(policy, 'heavy_*', 'rack'), 'heavy_join').merges, 'local');
  const repo = await mkdtemp(join(tmpdir(), 'e3r-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  await savePolicy(repo, policy);
  assert.ok(equalFor(RackPolicyType)(await loadPolicy(repo), policy));
});

it('keeps a split task\'s merge units here when its merges are local, its pieces on a rack, under a command\'s flag too', async () => {
  const storage = new InMemoryStorage();
  await storage.repos.create('repo');
  const program = await storage.objects.write('repo', encodeEastIR(East.function([IntegerType], IntegerType, ($, value) => value.add(1n)).toIR()));
  const reducer = await storage.objects.write('repo', encodeEastIR(East.function([IntegerType, IntegerType, IntegerType], IntegerType, ($, _key, a, b) => a.add(b)).toIR()));
  const task: TaskObject = {
    kind: TASK_OBJECT_KIND, body: variant('east', { program, before: [] }),
    runner: variant('east_node', { platforms: ['@elaraai/east-node-std'], decode: variant('lazy', null) }),
    inputs: [], output: { path: [], kind: variant('dict', { merge: some(reducer) }) }, role: variant('data', null), environment: none,
  };
  const hash = await storage.objects.write('repo', encodeBeast2For(TaskObjectType)(task));
  const ids = { inHash: 'a'.repeat(64), executionId: uuidv7(), startTime: Date.now() };
  const unit = (merge: boolean, name = 'rollup'): TaskBodyRequest => ({ storage, repo: 'repo', taskHash: hash, task, inputHashes: merge ? ['merge'] : ['p'.repeat(64)], ids,
    options: { taskName: name }, role: 'unit', logicalTaskHash: hash,
    unit: merge ? { inputs: ['merge'], merge: { parts: [], range: null }, own: false } : { inputs: ['p'.repeat(64)], merge: null, own: false } });
  const own: TaskBodyRequest = { ...unit(false), unit: { inputs: ['p'.repeat(64)], merge: null, own: true } };
  const onRack = { eligible: true, tier: 'node', size: 'large', timeoutMinutes: 1440, memoryLimit: null, gpu: false, environment: null };
  const local = { eligible: false, reason: 'merges-local' };

  // Today's behaviour: a merge goes where its pieces go
  const before = new EligibilityEvaluator(setRule(DEFAULT_RACK_POLICY, 'rollup', 'rack'));
  assert.deepEqual(await before.evaluate(unit(false)), onRack);
  assert.deepEqual(await before.evaluate(unit(true)), onRack);

  // Its merges local: a piece, and a task's own one unit, on a rack; a merge here, before or after its pieces
  for (const policy of [setRule(DEFAULT_RACK_POLICY, 'rollup', 'rack', { merges: 'local' }), setRule({ ...DEFAULT_RACK_POLICY, defaultMerges: variant('local', null) }, 'rollup', 'rack')]) {
    const evaluator = new EligibilityEvaluator(policy);
    assert.deepEqual(await evaluator.evaluate(unit(true)), local, 'a merge judged first');
    assert.deepEqual(await evaluator.evaluate(unit(false)), onRack);
    assert.deepEqual(await evaluator.evaluate(own), onRack, 'a task\'s own unit is no merge');
    assert.deepEqual(await evaluator.evaluate(unit(true)), local, 'and after its pieces\' verdict');
    assert.deepEqual(await evaluator.evaluate({ ...unit(false), role: 'task', unit: undefined }), onRack, 'a whole task is no merge');
  }
  // A task its policy keeps here is not selected, its merges with it
  const notSelected = new EligibilityEvaluator(setRule({ ...DEFAULT_RACK_POLICY, defaultMerges: variant('local', null) }, 'rollup', 'local'));
  assert.deepEqual(await notSelected.evaluate(unit(true)), { eligible: false, reason: 'not-selected' });
  // A command's flag selects the task, and its rule still says where its merges run, as it says its size
  const flagged = new EligibilityEvaluator(setRule(DEFAULT_RACK_POLICY, 'rollup', 'local', { merges: 'local', size: 'small' }), { selected: true });
  assert.deepEqual(await flagged.evaluate(unit(false)), { ...onRack, size: 'small' });
  assert.deepEqual(await flagged.evaluate(unit(true)), local);
  const flaggedDefault = new EligibilityEvaluator({ ...DEFAULT_RACK_POLICY, defaultMerges: variant('local', null) }, { selected: true });
  assert.deepEqual(await flaggedDefault.evaluate(unit(true, 'unnamed')), local, 'no rule names it: the default says');
});

/** The policy release 1.0.107 stored: enabled, automatic, `train_*` on a rack
 *  at `large` for 90 minutes with host access, `ingest_*` local, and defaults
 *  of `xlarge`, 720 minutes, no spill, 45 s, failures retried. */
const POLICY_1_0_107 = Buffer.from(
  'iUVhc3QNCgUAmQILDAQACAIEYXV0bwEFb3B0SW4BAQgCBWxvY2FsAQRyYWNrAQgFBWxhcmdlAQZtZWRpdW0BCnNlcnZlcmxl' +
  'c3MBBXNtYWxsAQZ4bGFyZ2UBCAIEbm9uZQEEc29tZQUCCAIEbm9uZQEEc29tZQcJBQV0YXNrcwMGdGFyZ2V0BARzaXplBg50' +
  'aW1lb3V0TWludXRlcwgQYWxsb3dIb3N0Q291cGxlZAAKCQkIB2VuYWJsZWQABG1vZGUCBXJ1bGVzCgtkZWZhdWx0U2l6ZQUV' +
  'ZGVmYXVsdFRpbWVvdXRNaW51dGVzBwVzcGlsbAATY2xhaW1UaW1lb3V0U2Vjb25kcwcYcmV0cnlUYXNrRmFpbHVyZXNMb2Nh' +
  'bGx5AAEAACcnAQAAAgd0cmFpbl8qAQEAAbQBAQhpbmdlc3RfKgAAAAAABKALAFoB',
  'base64',
);

it('reads a policy an earlier release stored once the repository\'s upgrade has carried it into this release\'s form', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'e3r-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const repo = join(home, 'repo'); assert(repoInit(repo).success);
  await mkdir(join(repo, 'rack'), { recursive: true });
  await writeFile(policyPath(repo), POLICY_1_0_107);
  await assert.rejects(loadPolicy(repo), RackPolicyError, 'before the upgrade, this release does not read it');

  // The local repository's own steps, in order, as an open applies them to a repository an earlier release wrote.
  const storage = new LocalStorage();
  const names = ['rack-policy-limits', 'rack-policy-weigh-fetch', 'rack-policy-merges', 'rack-policy-keep'];
  const steps = names.map((name) => storage.upgrades.find((upgrade) => upgrade.name === name));
  assert(steps.every((step) => step !== undefined), 'the local backend ships the steps');
  assert.deepEqual(storage.upgrades.map((upgrade) => upgrade.name).filter((name) => name.startsWith('rack-policy-')), names);
  const applyAll = async () => { for (const step of steps) assert.equal(await step!.apply(storage, repo, null, Date.now() + 60_000), null); };
  await applyAll();

  const expected = { ...DEFAULT_RACK_POLICY, enabled: true, mode: variant('auto', null), defaultSize: variant('xlarge', null),
    defaultTimeoutMinutes: 720n, spill: false, claimTimeoutSeconds: 45n, retryTaskFailuresLocally: true, weighFetch: false, defaultMerges: variant('rack', null), keep: variant('split', null), rules: [
      { tasks: 'train_*', target: variant('rack', null), size: some(variant('large', null)), timeoutMinutes: some(90n), allowHostCoupled: true, memoryLimit: none, gpu: false, merges: none },
      { tasks: 'ingest_*', target: variant('local', null), size: none, timeoutMinutes: none, allowHostCoupled: false, memoryLimit: none, gpu: false, merges: none },
    ] };
  const policy = await loadPolicy(repo);
  assert.ok(equalFor(RackPolicyType)(policy, expected),
    'every rule is kept as it was, with no memory limit, no GPU and no merges of its own; no fetch is weighed, merges run on a rack, and a rack keeps what work wrote for a split task alone');
  assert.equal(selectTask(policy, 'train_model').merges, 'rack', 'a split task\'s merges run where they ran before the upgrade');
  assert.equal(readDelegation({ policy }).keepsSession, false, 'and a rack keeps what it kept before the upgrade');
  // What this release writes is what the last step wrote: its frozen form is this release's type.
  const written = { ...policy, weighFetch: true, defaultMerges: variant('local', null), keep: variant('session', null),
    rules: [{ ...policy.rules[0]!, merges: some(variant('rack', null)) }, policy.rules[1]!] };
  await savePolicy(repo, written);
  await applyAll();
  assert.ok(equalFor(RackPolicyType)(await loadPolicy(repo), written), 'a policy this release wrote is left as it is');
});
