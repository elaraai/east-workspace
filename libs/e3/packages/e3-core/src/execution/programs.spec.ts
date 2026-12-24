/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A program by the hash that names it (`programs.ts`): a function's IR, or two
 * functions one unit runs in turn. Which of them it is, and what learning that
 * reads; what a package that names one carries; and a task of two functions
 * run on each stock runner, whole and in pieces, by a process that knows the
 * program and one that does not, with each way it fails.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import {
  ArrayType, DictType, East, FunctionType, IntegerType, NullType, SortedMap, StringType, StructType, compareFor, encodeBeast2For, encodeEastIR,
  equalFor, isTypeValueStructurallyEqual, none, some, toEastTypeValue, variant,
  type ValueTypeOf,
} from '@elaraai/east';
import {
  PROGRAM_HEAD_BYTES, TASK_OBJECT_KIND, TWO_PASS_PROGRAM_KIND, TaskObjectType, TwoPassProgramType, encodeTwoPassProgram,
  type RunnerValue, type TwoPassProgram,
} from '@elaraai/e3-types';
import { taskExecute, type ExecutionResult } from './LocalTaskRunner.js';
import { decodeProgramIR, emittedCollectionType, heldTwoPassOf, programObjects, twoPassOf } from './programs.js';
import { storeTwoPassPackage } from '../contract/two-pass-package.js';
import { ObjectCorruptError } from '../errors.js';
import { executionReadLog } from '../executions.js';
import { packageExport, packageImport } from '../package-files.js';
import { InMemoryStorage } from '../storage/in-memory/InMemoryStorage.js';
import { LocalStorage } from '../storage/local/index.js';
import type { StorageBackend } from '../storage/interfaces.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo, seededStream, stockRuntimesOnPath, watchObjects, withEnv } from '../test-helpers.js';
import { datasetWrite } from '../trees.js';
import { InProcessUnitRunner } from '../verify/sim-runner.js';

const SalesType = ArrayType(StructType({ account: StringType, amount: IntegerType }));
const NamesType = DictType(StringType, StringType);
const AmountsType = DictType(StringType, IntegerType);
const TotalType = StructType({ name: StringType, total: IntegerType });
const TotalsType = DictType(StringType, TotalType);

/** Emits what each sale adds to its account, in the sales' own order. */
const first = East.function([SalesType, NamesType, FunctionType([StringType, IntegerType], NullType)], NullType, ($, sales, _names, emit) => {
  $.for(sales, ($, sale) => {
    $.if(sale.amount.lessThan(0n), ($) => {
      $.error(East.str`a sale of ${sale.amount}`);
    });
    $(emit(sale.account, sale.amount));
  });
});
/** Makes one of two amounts of an account. */
const added = East.function([StringType, IntegerType, IntegerType], IntegerType, (_$, _account, a, b) => a.add(b));
/** Goes over what the first emitted, an account once each, and gives each account's total under its name. */
const second = East.function([AmountsType, NamesType, FunctionType([StringType, TotalType], NullType)], NullType, ($, amounts, names, emit) => {
  $.for(amounts, ($, total, account) => {
    $.if(names.has(account).not(), ($) => {
      $.error(East.str`no name for ${account}`);
    });
    $(emit(account, { name: names.get(account), total }));
  });
});
/** Makes one of the totals two pieces gave an account. */
const together = East.function([StringType, TotalType, TotalType], TotalType, (_$, _account, a, b) => ({ name: a.name, total: a.total.add(b.total) }));
/** The same in one function, which holds every account's total. */
const whole = East.function([SalesType, NamesType, FunctionType([StringType, TotalType], NullType)], NullType, ($, sales, names, emit) => {
  const totals = $.let(new Map(), AmountsType);
  $.for(sales, ($, sale) => {
    $(totals.insertOrUpdate(sale.account, sale.amount, (_$, held) => held.add(sale.amount)));
  });
  $.for(totals, ($, total, account) => {
    $(emit(account, { name: names.get(account), total }));
  });
});

const sameProgram = equalFor(TwoPassProgramType);
const encodeTask = encodeBeast2For(TaskObjectType);

/** A runtime's stock runner, given no platform function. */
function stock(runtime: 'east-node' | 'east-c' | 'east-py'): RunnerValue {
  const value = { platforms: [] as string[], decode: variant('lazy', null) };
  if (runtime === 'east-c') return variant('east_c', value);
  return runtime === 'east-py' ? variant('east_py', value) : variant('east_node', value);
}

/** `n` sales over `accounts` accounts, in no order of them. */
function salesOf(n: number, accounts: number): ValueTypeOf<typeof SalesType> {
  return Array.from({ length: n }, (_, i) => ({ account: `a${String((i * 37) % accounts).padStart(3, '0')}`, amount: BigInt(i % 11) }));
}

/** A name for each of `accounts` accounts. */
function namesOf(accounts: number): ValueTypeOf<typeof NamesType> {
  return new SortedMap(Array.from({ length: accounts }, (_, i): [string, string] => {
    const account = `a${String(i).padStart(3, '0')}`;
    return [account, `Account ${account}`];
  }), compareFor(StringType));
}

/** What the sales come to, by account. */
function totalsOf(sales: ValueTypeOf<typeof SalesType>, names: ValueTypeOf<typeof NamesType>): ValueTypeOf<typeof TotalsType> {
  const totals = new SortedMap<string, ValueTypeOf<typeof TotalType>>([], compareFor(StringType));
  for (const { account, amount } of sales) totals.set(account, { name: names.get(account)!, total: (totals.get(account)?.total ?? 0n) + amount });
  return totals;
}

describe('a program by the hash that names it', () => {
  let repo: string;
  let storage: StorageBackend;

  beforeEach(() => {
    repo = createTestRepo();
    storage = new LocalStorage();
  });

  afterEach(() => {
    removeTestRepo(repo);
  });

  const put = (bytes: Uint8Array): Promise<string> => storage.objects.write(repo, bytes);

  /** Stores the two functions as one program, with what `more` changes of it. */
  async function twoPass(more: Partial<TwoPassProgram> = {}): Promise<{ hash: string; program: TwoPassProgram }> {
    const program: TwoPassProgram = {
      kind: TWO_PASS_PROGRAM_KIND,
      first: { program: await put(encodeEastIR(first.toIR())), merge: some(await put(encodeEastIR(added.toIR()))) },
      second: { program: await put(encodeEastIR(second.toIR())), inputs: [1n] },
      type: toEastTypeValue(TotalsType),
      ...more,
    };
    return { hash: await put(encodeTwoPassProgram(program)), program };
  }

  /** Each read of the program's object the store is asked for as `call` runs. */
  async function readsOf(program: string, call: (storage: StorageBackend) => Promise<unknown>): Promise<string[]> {
    const asked: string[] = [];
    await call(watchObjects(storage, (method, hash) => {
      if (hash === program) asked.push(method);
    }));
    return asked;
  }

  describe('which it is', () => {
    it('is said by its head, which a process reads once and keeps', async () => {
      const one = await put(encodeEastIR(whole.toIR()));
      const { hash: two, program } = await twoPass();
      for (const hash of [one, two]) assert.equal(heldTwoPassOf(storage, repo, hash), undefined);

      assert.deepEqual(await readsOf(one, async (watched) => assert.equal(await twoPassOf(watched, repo, one), null)), ['readRange']);
      assert.deepEqual(await readsOf(two, async (watched) => assert.ok(sameProgram((await twoPassOf(watched, repo, two))!, program))), ['readRange']);

      assert.equal(heldTwoPassOf(storage, repo, one), null);
      assert.ok(sameProgram(heldTwoPassOf(storage, repo, two)!, program));
      for (const hash of [one, two]) assert.deepEqual(await readsOf(hash, (watched) => twoPassOf(watched, repo, hash)), []);
    });

    it('is read whole past its head where it is two functions and longer than that', async () => {
      const next = seededStream(7);
      const inputs = Array.from({ length: 12_000 }, () => BigInt(Math.floor(next() * 2 ** 50)));
      const { hash, program } = await twoPass({ second: { program: 'a'.repeat(64), inputs } });
      assert.ok((await storage.objects.stat(repo, hash)).size > PROGRAM_HEAD_BYTES);
      assert.deepEqual(await readsOf(hash, async (watched) => assert.ok(sameProgram((await twoPassOf(watched, repo, hash))!, program))), ['readRange', 'read']);
    });

    it('is what it is made of: itself, or itself, its functions and the first\'s merge', async () => {
      const one = await put(encodeEastIR(whole.toIR()));
      assert.deepEqual(await programObjects(storage, repo, one), [one]);
      const merged = await twoPass();
      const { first: { program, merge }, second: { program: last } } = merged.program;
      assert.deepEqual(await programObjects(storage, repo, merged.hash), [merged.hash, program, merge.type === 'some' ? merge.value : '', last]);
      const unmerged = await twoPass({ first: { program, merge: none } });
      assert.deepEqual(await programObjects(storage, repo, unmerged.hash), [unmerged.hash, program, last]);
    });

    it('is refused by name where it says it is two functions and does not read as that', async () => {
      const { program } = await twoPass();
      const cut = encodeTwoPassProgram(program);
      for (const [bytes, why] of [
        [cut.subarray(0, cut.length - 40), /the program does not decode: the package was exported by another release of the e3 SDK/],
        [encodeTwoPassProgram({ ...program, kind: '$other' }), /the object is not a program: its kind is '\$other'/],
      ] as const) {
        const hash = await put(bytes);
        await assert.rejects(twoPassOf(storage, repo, hash), (err: unknown) => err instanceof ObjectCorruptError && err.message.includes(hash.slice(0, 8)) && why.test(err.message));
      }
    });
  });

  it('gives the Dict it emits into, whichever it is, and a function\'s IR, async or not', async () => {
    for (const program of [encodeEastIR(whole.toIR()), encodeTwoPassProgram((await twoPass()).program)]) {
      assert.ok(isTypeValueStructurallyEqual(emittedCollectionType(program, 'dict'), toEastTypeValue(TotalsType)));
    }

    const waits = East.asyncFunction([StringType], StringType, (_$, text) => text);
    assert.equal(decodeProgramIR(encodeEastIR(added.toIR())).type, 'Function');
    assert.equal(decodeProgramIR(encodeEastIR(waits.toIR())).type, 'AsyncFunction');
    assert.throws(() => decodeProgramIR(new Uint8Array([1, 2, 3])));
  });

  it('travels with a package that names it, every function of it, to where the package is imported', async () => {
    const dir = createTempDir();
    const there = createTestRepo();
    try {
      const { packageHash, programs } = await storeTwoPassPackage(storage, repo, 'two-pass');
      const zip = join(dir, 'two-pass.zip');
      await packageExport(storage, repo, 'two-pass', '1.0.0', zip);
      assert.equal((await packageImport(storage, there, zip)).packageHash, packageHash);
      for (const hash of programs) assert.ok(await storage.objects.exists(there, hash), `${hash} came with it`);
    } finally {
      removeTempDir(dir);
      removeTestRepo(there);
    }
  });

  describe('run as a task', () => {
    /** Stores a task over the sales and the names that runs `program`; one of `split` sales runs in pieces of them. */
    async function taskOf(program: string, runner: RunnerValue, split = false): Promise<string> {
      const input = { path: [], index: none, source: none, partition: none };
      return put(encodeTask({
        kind: TASK_OBJECT_KIND,
        body: variant('east', { program }),
        runner,
        inputs: [split ? { ...input, partition: some(variant('cut', { by: [] })) } : input, input],
        output: { path: [], kind: variant('dict', { merge: some(await put(encodeEastIR(together.toIR()))) }) },
        role: variant('data', null),
        environment: none,
      }));
    }

    const inputsOf = async (sales: ValueTypeOf<typeof SalesType>, names: ValueTypeOf<typeof NamesType>): Promise<string[]> =>
      [await datasetWrite(storage, repo, sales, SalesType), await datasetWrite(storage, repo, names, NamesType)];

    const assertOutput = async (result: ExecutionResult, expected: ValueTypeOf<typeof TotalsType>): Promise<void> => {
      assert.equal(result.state, 'success', result.error ?? '');
      assert.equal(result.outputHash, await datasetWrite(storage, repo, expected, TotalsType), 'the output is the manifest the value path writes');
    };

    for (const runtime of stockRuntimesOnPath()) {
      it(`gives on ${runtime} what one function gives, by a process that has not met it and by one that has, and is served from the cache`, async () => {
        const sales = salesOf(2_000, 97);
        const names = namesOf(97);
        const expected = totalsOf(sales, names);
        const inputs = await inputsOf(sales, names);
        await assertOutput(await taskExecute(storage, repo, await taskOf(await put(encodeEastIR(whole.toIR())), stock(runtime)), inputs), expected);

        const { hash } = await twoPass();
        const task = await taskOf(hash, stock(runtime));
        const run = (force: boolean) => async (watched: StorageBackend): Promise<void> => {
          const result = await taskExecute(watched, repo, task, inputs, { force });
          assert.equal(result.cached, false);
          await assertOutput(result, expected);
        };
        assert.deepEqual(await readsOf(hash, run(false)), ['materialize'], 'it is placed, and its head read where it lies');
        assert.deepEqual(await readsOf(hash, run(true)), [], 'and not placed once the process knows it');
        assert.equal((await taskExecute(storage, repo, task, inputs)).cached, true);
        assert.equal((await taskExecute(storage, repo, task, await inputsOf([], names))).outputHash, await datasetWrite(storage, repo, new SortedMap([], compareFor(StringType)), TotalsType));
      });

      it(`fails on ${runtime} with the words of whichever function failed`, async () => {
        const task = await taskOf((await twoPass()).hash, stock(runtime));
        const refunded = await taskExecute(storage, repo, task, await inputsOf([{ account: 'a001', amount: -5n }], namesOf(3)));
        assert.equal(refunded.state, 'failed');
        assert.match(refunded.error ?? '', /a sale of -5/);
        const unnamed = await taskExecute(storage, repo, task, await inputsOf([{ account: 'a009', amount: 5n }], namesOf(3)));
        assert.equal(unnamed.state, 'failed');
        assert.match(unnamed.error ?? '', /no name for a009/);
        // What the first emits is refused as a task's output is: a key again, where nothing makes one of the two
        const { program } = await twoPass();
        const { hash } = await twoPass({ first: { ...program.first, merge: none } });
        const twice = await taskExecute(storage, repo, await taskOf(hash, stock(runtime)), await inputsOf(salesOf(200, 97), namesOf(97)));
        assert.equal(twice.state, 'failed');
        assert.match(twice.error ?? '', /duplicate Dict key emitted: "a\d{3}"/);
      });
    }

    it('runs in pieces, each both functions over its own, what they give an account made one', async () => {
      const sales = salesOf(20_000, 97);
      const names = namesOf(97);
      const inputs = await inputsOf(sales, names);
      const task = await taskOf((await twoPass()).hash, stock('east-node'), true);
      const result = await withEnv({ E3_TEST_PIECE_BYTES: String(16 * 1024) }, () => taskExecute(storage, repo, task, inputs));
      await assertOutput(result, totalsOf(sales, names));
      const log = (await executionReadLog(storage, repo, task, result.inputsHash, result.executionId, 'stdout')).data;
      assert.ok((log.match(/^piece \d+\/\d+ completed /gm) ?? []).length > 1, log);
      assert.match(log, /^merge level /m);
    });

    it('reads of a program of one function what it always has', async () => {
      const one = await put(encodeEastIR(whole.toIR()));
      const task = await taskOf(one, stock('east-node'));
      const inputs = await inputsOf(salesOf(50, 7), namesOf(7));
      for (const force of [false, true]) {
        assert.deepEqual(await readsOf(one, (watched) => taskExecute(watched, repo, task, inputs, { force })), ['materialize']);
      }
    });

    it('is recorded an error where it does not read, and where it takes an input the task has not', async () => {
      const { program } = await twoPass();
      const inputs = await inputsOf(salesOf(5, 3), namesOf(3));
      const cut = encodeTwoPassProgram(program);
      for (const [hash, why] of [
        [await put(cut.subarray(0, cut.length - 40)), /Failed to read the task's program: .*the program does not decode/],
        [(await twoPass({ second: { ...program.second, inputs: [1n, 4n] } })).hash, /its second function takes input 4 of a task that has 2/],
      ] as const) {
        const result = await taskExecute(storage, repo, await taskOf(hash, stock('east-node')), inputs);
        assert.equal(result.state, 'error');
        assert.match(result.error ?? '', why);
      }
    });

    it('runs in this process alike, over a store in memory', async () => {
      const onDisk = { repo, storage };
      const memory = new InMemoryStorage();
      await memory.repos.create('repo');
      ({ repo, storage } = { repo: 'repo', storage: memory });
      try {
        const sales = salesOf(500, 13);
        const names = namesOf(13);
        const inputs = await inputsOf(sales, names);
        const expected = await datasetWrite(storage, repo, totalsOf(sales, names), TotalsType);
        const runner = new InProcessUnitRunner({ repo });
        const task = await taskOf((await twoPass()).hash, stock('east-node'));
        for (const force of [false, true]) {
          const result = await runner.execute(storage, task, inputs, { force });
          assert.equal(result.outputHash, expected, result.error);
        }
        const missing = await taskOf((await twoPass({ second: { program: 'a'.repeat(64), inputs: [9n] } })).hash, stock('east-node'));
        const refused = await runner.execute(storage, missing, inputs);
        assert.equal(refused.state, 'error');
        assert.match(refused.error ?? '', /its second function takes input 9 of a task that has 2/);
      } finally {
        ({ repo, storage } = onDisk);
      }
    });
  });
});
