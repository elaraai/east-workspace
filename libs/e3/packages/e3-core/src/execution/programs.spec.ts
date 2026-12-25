/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A program and the functions that run before it (`BeforeType`): what its IR
 * says of it (`programs.ts`); what a package that names them carries; and a task
 * of three functions run on each stock runner, whole and in pieces, with each
 * way it fails.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import {
  ArrayType, DictType, East, FunctionType, IntegerType, NullType, SortedMap, StringType, StructType, compareFor, encodeBeast2For, encodeEastIR,
  isTypeValueStructurallyEqual, none, some, toEastTypeValue, variant,
  type ValueTypeOf,
} from '@elaraai/east';
import { TASK_OBJECT_KIND, TaskObjectType, type Before, type RunnerValue, type TaskObject } from '@elaraai/e3-types';
import { taskExecute, type ExecutionResult } from './LocalTaskRunner.js';
import { decodeProgramIR, emittedCollectionType } from './programs.js';
import { storeBeforePackage } from '../contract/before-package.js';
import { executionReadLog } from '../executions.js';
import { packageExport, packageImport } from '../package-files.js';
import { InMemoryStorage } from '../storage/in-memory/InMemoryStorage.js';
import { LocalStorage } from '../storage/local/index.js';
import type { StorageBackend } from '../storage/interfaces.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo, stockRuntimesOnPath, withEnv } from '../test-helpers.js';
import { datasetWrite } from '../trees.js';
import { InProcessUnitRunner } from '../verify/sim-runner.js';

const SalesType = ArrayType(StructType({ account: StringType, amount: IntegerType }));
const NamesType = DictType(StringType, StringType);
const AmountsType = DictType(StringType, IntegerType);
const NamedType = DictType(StringType, StructType({ account: StringType, total: IntegerType }));
/** An account's total, and how many accounts have a name. */
const TotalType = StructType({ account: StringType, total: IntegerType, named: IntegerType });
const TotalsType = DictType(StringType, TotalType);

/** Emits what each sale adds to its account, in the sales' own order. */
const amounts = East.function([SalesType, NamesType, FunctionType([StringType, IntegerType], NullType)], NullType, ($, sales, _names, emit) => {
  $.for(sales, ($, sale) => {
    $.if(sale.amount.lessThan(0n), ($) => {
      $.error(East.str`a sale of ${sale.amount}`);
    });
    $(emit(sale.account, sale.amount));
  });
});
/** Makes one of two amounts of an account. */
const added = East.function([StringType, IntegerType, IntegerType], IntegerType, (_$, _account, a, b) => a.add(b));
/** Goes over what the first emitted, an account once each, and gives each account's total by its name. */
const named = East.function([AmountsType, SalesType, NamesType, FunctionType([StringType, NamedType.value], NullType)], NullType, ($, totals, _sales, names, emit) => {
  $.for(totals, ($, total, account) => {
    $.if(names.has(account).not(), ($) => {
      $.error(East.str`no name for ${account}`);
    });
    $(emit(names.get(account), { account, total }));
  });
});
/** Goes over what the second emitted, by name, and gives each total beside how many accounts have a name. */
const program = East.function([NamedType, SalesType, NamesType, FunctionType([StringType, TotalType], NullType)], NullType, ($, totals, _sales, names, emit) => {
  $.for(totals, ($, { account, total }, name) => {
    $.if(total.greaterThan(1_000_000n), ($) => {
      $.error(East.str`${name} comes to ${total}`);
    });
    $(emit(name, { account, total, named: names.size() }));
  });
});
/** Makes one of the totals two pieces gave an account. */
const together = East.function([StringType, TotalType, TotalType], TotalType, (_$, _name, a, b) => ({ account: a.account, total: a.total.add(b.total), named: a.named }));
/** The same in one function, which holds every account's total. */
const whole = East.function([SalesType, NamesType, FunctionType([StringType, TotalType], NullType)], NullType, ($, sales, names, emit) => {
  const totals = $.let(new Map(), AmountsType);
  $.for(sales, ($, sale) => {
    $(totals.insertOrUpdate(sale.account, sale.amount, (_$, held) => held.add(sale.amount)));
  });
  $.for(totals, ($, total, account) => {
    $(emit(names.get(account), { account, total, named: names.size() }));
  });
});

const encodeTask = encodeBeast2For(TaskObjectType);

/** A runtime's stock runner, given no platform function. */
function stock(runtime: 'east-node' | 'east-c' | 'east-py'): RunnerValue {
  const value = { platforms: [] as string[], decode: variant('lazy', null) };
  if (runtime === 'east-c') return variant('east_c', value);
  return runtime === 'east-py' ? variant('east_py', value) : variant('east_node', value);
}

const accountOf = (i: number): string => `a${String(i).padStart(3, '0')}`;
/** An account's name: the names are in the reverse of the accounts' order. */
const nameOf = (i: number): string => `n${String(999 - i).padStart(3, '0')}`;

/** `n` sales over `accounts` accounts, in no order of them. */
function salesOf(n: number, accounts: number): ValueTypeOf<typeof SalesType> {
  return Array.from({ length: n }, (_, i) => ({ account: accountOf((i * 37) % accounts), amount: BigInt(i % 11) }));
}

/** A name for each of `accounts` accounts. */
function namesOf(accounts: number): ValueTypeOf<typeof NamesType> {
  return new SortedMap(Array.from({ length: accounts }, (_, i): [string, string] => [accountOf(i), nameOf(i)]), compareFor(StringType));
}

/** What the sales come to, by name. */
function totalsOf(sales: ValueTypeOf<typeof SalesType>, names: ValueTypeOf<typeof NamesType>): ValueTypeOf<typeof TotalsType> {
  const totals = new SortedMap<string, ValueTypeOf<typeof TotalType>>([], compareFor(StringType));
  for (const { account, amount } of sales) {
    const name = names.get(account)!;
    totals.set(name, { account, total: (totals.get(name)?.total ?? 0n) + amount, named: BigInt(names.size) });
  }
  return totals;
}

describe('a program, and the functions that run before it', () => {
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

  it('says in its IR the collection it emits into, and is read whether async or not', () => {
    assert.ok(isTypeValueStructurallyEqual(emittedCollectionType(encodeEastIR(program.toIR()), 'dict'), toEastTypeValue(TotalsType)));

    const waits = East.asyncFunction([StringType], StringType, (_$, text) => text);
    assert.equal(decodeProgramIR(encodeEastIR(added.toIR())).type, 'Function');
    assert.equal(decodeProgramIR(encodeEastIR(waits.toIR())).type, 'AsyncFunction');
    assert.throws(() => decodeProgramIR(new Uint8Array([1, 2, 3])));
  });

  it('travel with a package that names them, each with its merge, to where the package is imported', async () => {
    const dir = createTempDir();
    const there = createTestRepo();
    try {
      const { packageHash, programs } = await storeBeforePackage(storage, repo, 'before');
      const zip = join(dir, 'before.zip');
      await packageExport(storage, repo, 'before', '1.0.0', zip);
      assert.equal((await packageImport(storage, there, zip)).packageHash, packageHash);
      for (const hash of programs) assert.ok(await storage.objects.exists(there, hash), `${hash} came with it`);
    } finally {
      removeTempDir(dir);
      removeTestRepo(there);
    }
  });

  describe('run as a task', () => {
    /** The three functions, stored: the program, and the two that run before it; `merged`, whether the first has its merge. */
    async function three(merged = true): Promise<{ program: string; before: Before }> {
      return {
        program: await put(encodeEastIR(program.toIR())),
        before: [
          { program: await put(encodeEastIR(amounts.toIR())), merge: merged ? some(await put(encodeEastIR(added.toIR()))) : none },
          { program: await put(encodeEastIR(named.toIR())), merge: none },
        ],
      };
    }

    /** Stores a task over the sales and the names; one of `split` sales runs in pieces of them. */
    async function taskOf(body: { program: string; before: Before }, runner: RunnerValue, more: { split?: boolean; kind?: TaskObject['output']['kind'] } = {}): Promise<string> {
      const input = { path: [], index: none, source: none, partition: none };
      return put(encodeTask({
        kind: TASK_OBJECT_KIND,
        body: variant('east', body),
        runner,
        inputs: [more.split === true ? { ...input, partition: some(variant('cut', { by: [] })) } : input, input],
        output: { path: [], kind: more.kind ?? variant('dict', { merge: some(await put(encodeEastIR(together.toIR()))) }) },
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
      it(`give on ${runtime} what one function gives, each after the first given what the one before it emitted and every input, and are served from the cache`, async () => {
        const sales = salesOf(2_000, 97);
        const names = namesOf(97);
        const expected = totalsOf(sales, names);
        const inputs = await inputsOf(sales, names);
        await assertOutput(await taskExecute(storage, repo, await taskOf({ program: await put(encodeEastIR(whole.toIR())), before: [] }, stock(runtime)), inputs), expected);

        const task = await taskOf(await three(), stock(runtime));
        const ran = await taskExecute(storage, repo, task, inputs);
        assert.equal(ran.cached, false);
        await assertOutput(ran, expected);
        assert.equal((await taskExecute(storage, repo, task, inputs)).cached, true);
        await assertOutput(await taskExecute(storage, repo, task, await inputsOf([], names)), new SortedMap([], compareFor(StringType)));
      });

      it(`fail on ${runtime} with the words of whichever function failed`, async () => {
        const task = await taskOf(await three(), stock(runtime));
        for (const [account, amount, why] of [
          [1, -5n, /a sale of -5/],
          [9, 5n, /no name for a009/],
          [2, 2_000_000n, /n997 comes to 2000000/],
        ] as const) {
          const failed = await taskExecute(storage, repo, task, await inputsOf([{ account: accountOf(account), amount }], namesOf(3)));
          assert.equal(failed.state, 'failed');
          assert.match(failed.error ?? '', why);
        }
        // What a function emits is refused as a task's output is: a key again, where nothing makes one of the two
        const twice = await taskExecute(storage, repo, await taskOf(await three(false), stock(runtime)), await inputsOf(salesOf(200, 97), namesOf(97)));
        assert.equal(twice.state, 'failed');
        assert.match(twice.error ?? '', /duplicate Dict key emitted: "a\d{3}"/);
      });
    }

    it('run in pieces, each all three over its own, what they give an account made one', async () => {
      const sales = salesOf(20_000, 97);
      const names = namesOf(97);
      const inputs = await inputsOf(sales, names);
      const task = await taskOf(await three(), stock('east-node'), { split: true });
      const result = await withEnv({ E3_TEST_PIECE_BYTES: String(16 * 1024) }, () => taskExecute(storage, repo, task, inputs));
      await assertOutput(result, totalsOf(sales, names));
      const log = (await executionReadLog(storage, repo, task, result.inputsHash, result.executionId, 'stdout')).data;
      assert.ok((log.match(/^piece \d+\/\d+ completed /gm) ?? []).length > 1, log);
      assert.match(log, /^merge level /m);
    });

    it('are refused by the custom runtime, which runs one program', async () => {
      const task = await taskOf(await three(), variant('custom', { command: ['never-run'] }), { kind: variant('value', null) });
      const refused = await taskExecute(storage, repo, task, await inputsOf(salesOf(5, 3), namesOf(3)));
      assert.equal(refused.state, 'error');
      assert.match(refused.error ?? '', /the custom runtime runs one program, and this task has functions to run before its program/);
    });

    it('run in this process alike, over a store in memory', async () => {
      const onDisk = { repo, storage };
      const memory = new InMemoryStorage();
      await memory.repos.create('repo');
      ({ repo, storage } = { repo: 'repo', storage: memory });
      try {
        const sales = salesOf(500, 13);
        const names = namesOf(13);
        const inputs = await inputsOf(sales, names);
        const result = await new InProcessUnitRunner({ repo }).execute(storage, await taskOf(await three(), stock('east-node')), inputs);
        assert.equal(result.outputHash, await datasetWrite(storage, repo, totalsOf(sales, names), TotalsType), result.error);
      } finally {
        ({ repo, storage } = onDisk);
      }
    });
  });
});
