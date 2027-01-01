/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A function from an input, through e3 on each stock runtime: in a record's
 * rows, where a mutation, an index's key, a call and a task call it; as a
 * mutation's argument and a call's; and in another task's output.
 *
 * The same package is deployed to a workspace per runtime installed, and each
 * comes to the same values, and holds the record and its index at the same
 * hashes. With fewer than two installed it skips, and says which it has.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import {
  ArrayType, DictType, East, FunctionType, IntegerType, NullType, StringType, StructType, decodeBeast2For, encodeBeast2For, equalFor, printFor, variant,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import { readDatasetWhole } from './dataset-open.js';
import { functionCallUnkept } from './execution/functionCallUnkept.js';
import { dataflowExecute } from './execution/local-orchestrator.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import { packageImport } from './package-files.js';
import { PLAIN_SOURCE, readRecordState } from './record-state.js';
import { recordMutate } from './records.js';
import { LocalStorage } from './storage/local/index.js';
import type { StorageBackend } from './storage/interfaces.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo, stockRunners } from './test-helpers.js';
import { workspaceCreate } from './workspaces.js';
import { workspaceDeploy } from './workspace-files.js';

const Step = FunctionType([IntegerType], IntegerType);
/** A counter, and the function that gives its next count. */
const Counter = StructType({ step: Step, count: IntegerType });
const Counters = DictType(StringType, Counter);
const Steps = DictType(StringType, Step);
const Counts = ArrayType(IntegerType);

const LIMITS = { timeoutMs: 120_000, maxResultBytes: 1024 * 1024, maxLogBytes: 64 * 1024 };
const equalCounts = equalFor(Counts);
const printCounts = printFor(Counts);
const decodeCounts = decodeBeast2For(Counts);
const decodeCount = decodeBeast2For(IntegerType);

describe('a function from an input, on each stock runtime', { timeout: 480_000 }, () => {
  let repo: string;
  let tempDir: string;
  let storage: StorageBackend;
  let taskRunner: LocalTaskRunner;
  /** The runtimes to compare: east-node, and east-c and east-py where installed; and why this skips with fewer than two. */
  const { runtimes, missing } = stockRunners();
  /** Makes the function that adds a number, as its caller hands it over. */
  const adds = East.compile(East.function([IntegerType], Step, (_$, n) => East.function([IntegerType], IntegerType, (_$, x) => x.add(n))), []);

  before(async () => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage(dirname(repo));
    taskRunner = new LocalTaskRunner(repo);
    if (missing) return;
    for (const { ws, runner } of runtimes) {
      const counters = e3.record('counters', Counters, {
        initial: new Map([['a', { step: adds(1n), count: 0n }]]),
        indexes: (index) => ({
          by_next: index.key(East.function([StringType, Counter], IntegerType, (_$, _key, row) => row.step(row.count)), runner),
        }),
        mutations: (mutation) => ({
          add: mutation.edit(East.function([Counters, StringType, Step, e3.mutation.editType(Counters)], NullType, ($, _state, key, step, edit) => {
            $(edit.set(key, { step, count: step(0n) }));
          }), runner),
          count: mutation.edit(East.function([Counters, StringType, e3.mutation.editType(Counters)], NullType, ($, state, key, edit) => {
            const row = $.const(state.get(key));
            $(edit.set(key, { step: row.step, count: row.step(row.count) }));
          }), runner),
        }),
      });
      const next = e3.function('next', { inputs: [counters], args: [StructType({ step: Step })], output: Counts, ...runner },
        ($, counters, arg) => {
          const counts = $.const(counters.toArray((_$, row) => row.step(row.count)));
          $(counts.pushLast(arg.step(1n)));
          return counts;
        });
      const nexts = e3.task('nexts', [counters], East.function([Counters], Counts, (_$, counters) => counters.toArray((_$, row) => row.step(row.count))), runner);
      const steps = e3.task('steps', [counters], East.function([Counters], Steps, (_$, counters) => counters.map((_$, row) => row.step)), runner);
      const firsts = e3.task('firsts', [steps.output], East.function([Steps], IntegerType, (_$, steps) => steps.sum((_$, step) => step(0n))), runner);

      const zip = join(tempDir, `counters-${ws}.zip`);
      await e3.export(e3.package(`counters-${ws}`, '1.0.0', counters, next, nexts, steps, firsts), zip);
      await packageImport(storage, repo, zip);
      await workspaceCreate(storage, repo, ws);
      await workspaceDeploy(storage, repo, ws, `counters-${ws}`, '1.0.0', { runner: taskRunner });
    }
  });

  after(() => {
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });

  /** The state's rows and index, by hash. */
  async function held(ws: string): Promise<{ primary: string; index: string }> {
    const ref = await storage.datasets.read(repo, ws, 'records/counters');
    if (ref?.type !== 'value') assert.fail(`${ws}: the record holds a state`);
    const state = await readRecordState(storage, repo, ref.value.hash);
    if (state.kind === 'composite') assert.fail('expected plain record state');
    return { primary: state.primary, index: state.indexes.get('by_next')!.sources.get(PLAIN_SOURCE)! };
  }

  /** What a task last wrote. */
  async function output(ws: string, task: string): Promise<Uint8Array> {
    const ref = await storage.datasets.read(repo, ws, `tasks/${task}/output`);
    if (ref?.type !== 'value') assert.fail(`${ws}: ${task} has written its output`);
    return readDatasetWhole(storage, repo, ref.value.hash);
  }

  /** Holds counts to those expected. */
  const holds = (counts: bigint[], expected: bigint[], what: string): void =>
    assert.ok(equalCounts(counts, expected), `${what}: ${printCounts(counts)}, expected ${printCounts(expected)}`);

  it('a mutation calls its argument and a row\'s, an index\'s key, a call and a task call the rows\', and a task another\'s output', { skip: missing }, async () => {
    const states: Array<{ ws: string; primary: string; index: string }> = [];
    for (const { ws } of runtimes) {
      const mutate = async (mutation: string, ...args: Uint8Array[]): Promise<void> => {
        const outcome = await recordMutate(storage, taskRunner, repo, ws, 'counters', mutation, args, { actor: 'cli:test' });
        assert.equal(outcome.kind, 'committed', `${ws}/${mutation}: ${JSON.stringify(outcome)}`);
      };
      const [a, b] = ['a', 'b'].map((key) => encodeBeast2For(StringType)(key)) as [Uint8Array, Uint8Array];
      await mutate('add', b, encodeBeast2For(Step)(adds(40n)));
      await mutate('count', a);
      await mutate('count', b);
      await mutate('count', b);

      // a counts 1, by ones; b 120, by forties
      const { outcome, stderr } = await functionCallUnkept(storage, taskRunner, repo, ws, 'next',
        { args: [variant('value', encodeBeast2For(StructType({ step: Step }))({ step: adds(8n) }))], drafts: [] }, { limits: LIMITS });
      if (outcome.type !== 'success') assert.fail(`${ws}: the call ended ${outcome.type}:\n${stderr}`);
      holds(decodeCounts(outcome.value.value), [2n, 160n, 9n], `${ws}, a call`);

      const run = await dataflowExecute(storage, repo, ws, { runner: taskRunner });
      assert.equal(run.success, true, `${ws}: ${JSON.stringify(run.tasks)}`);
      holds(decodeCounts(await output(ws, 'nexts')), [2n, 160n], `${ws}, a task`);
      assert.equal(decodeCount(await output(ws, 'firsts')), 41n, `${ws}, a task over another's output`);
      states.push({ ws, ...await held(ws) });
    }
    for (const { ws, primary, index } of states.slice(1)) {
      assert.equal(primary, states[0]!.primary, `${ws} disagrees with ${states[0]!.ws} on the record`);
      assert.equal(index, states[0]!.index, `${ws} disagrees with ${states[0]!.ws} on the index`);
    }
  });
});
