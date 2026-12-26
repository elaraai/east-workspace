/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A task split into pieces (engine.ts): a unit per piece, assembled by the
 * task's output kind, with every output the manifest the value path writes
 * for the same value. `E3_TEST_PIECE_BYTES` makes the pieces small, so a
 * few thousand rows are many pieces.
 *
 * The tasks are real SDK definitions, exported and imported as packages, that
 * name no runner: east-c runs them.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import {
  ArrayType, BooleanType, DictType, FunctionType, IntegerType, NullType, SetType, StringType, StructType,
  East, SortedMap, SortedSet, compareFor, encodeBeast2For, encodeEastIR, equalFor, linkImports, none, parseFor, some, variant,
  type EastType,
} from '@elaraai/east';
import e3, { type TaskDef } from '@elaraai/e3';
import { StopReasonType, TaskObjectType, decodeTaskObject, decodeUnitPlan, type PartitionProgress, type TaskObject } from '@elaraai/e3-types';
import { executeSplitTask, probeExecutionCache, taskExecute, taskExecuteBody, type ExecuteOptions, type ExecutionResult } from './LocalTaskRunner.js';
import { SplitTask, inputReads, inputUses, isMergeUnitInputs } from './engine.js';
import { processOwner } from './processHelpers.js';
import { Budget } from './budget.js';
import type { MemorySampler } from './memory.js';
import type { UnitRequeue } from './interfaces.js';
import { executionReadLog, inputsHash } from '../executions.js';
import { DatasetSegments } from '../dataset-open.js';
import { uuidv7 } from '../uuid.js';
import { datasetWrite } from '../trees.js';
import { packageRead } from '../packages.js';
import { packageImport } from '../package-files.js';
import { HeldLogStore, createTempDir, createTestRepo, logsAtEachEnd, removeTempDir, removeTestRepo, withLogStore } from '../test-helpers.js';
import { LocalStorage } from '../storage/local/index.js';
import type { StorageBackend } from '../storage/interfaces.js';

const SalesType = DictType(IntegerType, IntegerType);
const CountsType = DictType(IntegerType, IntegerType);
const sales = e3.input('sales', SalesType);

/** `n` rows keyed `0 … n-1`, each valued its key. */
function salesOf(n: number): SortedMap<bigint, bigint> {
  return new SortedMap(Array.from({ length: n }, (_, i) => [BigInt(i), BigInt(i)] as [bigint, bigint]), compareFor(IntegerType));
}

describe('a task split into pieces', () => {
  let repo: string;
  let tempDir: string;
  let storage: StorageBackend;
  let pieceBytes: string | undefined;

  beforeEach(() => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage();
    pieceBytes = process.env.E3_TEST_PIECE_BYTES;
    // Pieces of 16 to 256 stored bytes: a piece a segment.
    process.env.E3_TEST_PIECE_BYTES = '64';
  });

  afterEach(() => {
    if (pieceBytes === undefined) delete process.env.E3_TEST_PIECE_BYTES;
    else process.env.E3_TEST_PIECE_BYTES = pieceBytes;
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

  /** The lines of a run's log: the whole of it, with no blank lines. */
  async function logLines(taskHash: string, result: ExecutionResult): Promise<string[]> {
    const log = await executionReadLog(storage, repo, taskHash, result.inputsHash, result.executionId, 'stdout');
    return log.data.split('\n').filter((line) => line !== '');
  }

  /** The lines of a run's log naming its units: all but the plan's, and each
   *  first wave's. */
  async function unitLines(taskHash: string, result: ExecutionResult): Promise<string[]> {
    return (await logLines(taskHash, result)).filter((line) => !line.startsWith('plan ') && !line.startsWith('wave '));
  }

  /** A budget that notes what each unit asks of it, in order, and each
   *  release. */
  function noting(budget: Budget): { budget: Budget; asked: (number | 'released')[] } {
    const asked: (number | 'released')[] = [];
    const acquire = budget.acquire.bind(budget);
    budget.acquire = async (request = {}) => {
      asked.push(request.memory ?? 0);
      const grant = await acquire(request);
      const release = grant.release.bind(grant);
      grant.release = () => {
        asked.push('released');
        release();
      };
      return grant;
    };
    return { budget, asked };
  }

  /** A task that counts its rows by their key's remainder of 97: every piece
   *  holds every remainder, so its pieces are merged. */
  function remainders(name: string): TaskDef {
    return e3.streamTask(name, {
      inputs: [e3.partition(sales)],
      output: e3.output.dict(IntegerType, IntegerType, { merge: (_$, _key, a, b) => a.add(b) }),
    }, ($, sales, emit) => {
      $.for(sales, ($, _amount, key) => {
        $(emit(key.remainder(97n), 1n));
      });
    });
  }

  /** Asserts a run succeeded with the output the value path writes for `value`. */
  async function assertOutput(result: ExecutionResult, type: EastType, value: unknown): Promise<void> {
    assert.equal(result.state, 'success', result.error ?? '');
    assert.equal(result.outputHash, await datasetWrite(storage, repo, value, type), 'the output is the manifest the value path writes');
  }

  it('merges pieces whose keys overlap, folding their equal keys with the dict\'s merge', async () => {
    const taskHash = await deploy(e3.streamTask('counts', {
      inputs: [e3.partition(sales)],
      output: e3.output.dict(IntegerType, IntegerType, { merge: (_$, _key, a, b) => a.add(b) }),
    }, ($, sales, emit) => {
      $.for(sales, ($, _amount, key) => {
        $(emit(key.remainder(97n), 1n));
      });
    }));

    const result = await run(taskHash, [[SalesType, salesOf(8000)]]);
    const expected = new SortedMap<bigint, bigint>([], compareFor(IntegerType));
    for (let i = 0n; i < 8000n; i++) expected.set(i % 97n, (expected.get(i % 97n) ?? 0n) + 1n);
    await assertOutput(result, CountsType, expected);

    const lines = await unitLines(taskHash, result);
    const pieces = lines.filter((line) => /^piece \d+\/\d+ completed task=/.test(line));
    assert.ok(pieces.length > 4, `the input ran as many pieces:\n${lines.join('\n')}`);
    assert.equal(pieces.length, Number(/^piece \d+\/(\d+)/.exec(pieces[0]!)![1]));
    // Every piece holds every remainder: one group, merged in one range.
    assert.deepEqual(lines.filter((line) => line.startsWith('merge ')).map((line) => line.split(' task=')[0]),
      ['merge level 1/1 unit 1/1 completed']);
    assert.ok(lines.every((line) => / peak=\d+$/.test(line)), `every unit that ran names its runner's peak:\n${lines.join('\n')}`);
  });

  it('concatenates pieces whose keys are disjoint, with no merge', async () => {
    const taskHash = await deploy(e3.streamTask('doubled', {
      inputs: [e3.partition(sales)],
      output: e3.output.dict(IntegerType, IntegerType),
    }, ($, sales, emit) => {
      $.for(sales, ($, amount, key) => {
        $(emit(key, amount.multiply(2n)));
      });
    }));

    const result = await run(taskHash, [[SalesType, salesOf(8000)]]);
    await assertOutput(result, CountsType,
      new SortedMap(Array.from({ length: 8000 }, (_, i) => [BigInt(i), BigInt(2 * i)] as [bigint, bigint]), compareFor(IntegerType)));
    const lines = await unitLines(taskHash, result);
    assert.ok(lines.length > 4 && lines.every((line) => line.startsWith('piece ')), `no merge ran:\n${lines.join('\n')}`);
  });

  it('merges large overlapping parts over key ranges, a unit a range', async () => {
    // Each piece emits four keys a row, scattered over the whole key space, so
    // every part overlaps every other and spans several segments.
    const taskHash = await deploy(e3.streamTask('scattered', {
      inputs: [e3.partition(sales)],
      output: e3.output.dict(IntegerType, IntegerType, { merge: (_$, _key, a, b) => a.add(b) }),
    }, ($, sales, emit) => {
      $.for(sales, ($, _amount, key) => {
        const at = $.const(key.multiply(7919n).remainder(8000n).multiply(4n));
        $(emit(at, 1n));
        $(emit(at.add(1n), 1n));
        $(emit(at.add(2n), 1n));
        $(emit(at.add(3n), 1n));
      });
    }));

    const result = await run(taskHash, [[SalesType, salesOf(8000)]]);
    await assertOutput(result, CountsType,
      new SortedMap(Array.from({ length: 32000 }, (_, i) => [BigInt(i), 1n] as [bigint, bigint]), compareFor(IntegerType)));
    // The log names the units as they finish, in any order.
    const merges = (await unitLines(taskHash, result)).filter((line) => line.startsWith('merge '));
    assert.ok(merges.length >= 2, `the group merges over several ranges:\n${merges.join('\n')}`);
    const units = merges.map((line) => /^merge level 1\/1 unit (\d+)\/(\d+) completed /.exec(line));
    assert.ok(units.every((unit) => unit !== null && Number(unit[2]) === merges.length), merges.join('\n'));
    assert.deepEqual(units.map((unit) => Number(unit![1])).sort((a, b) => a - b), Array.from({ length: merges.length }, (_, i) => i + 1));
  });

  it('unites a set\'s pieces', async () => {
    const taskHash = await deploy(e3.streamTask('remainders', {
      inputs: [e3.partition(sales)],
      output: e3.output.set(IntegerType),
    }, ($, sales, emit) => {
      $.for(sales, ($, _amount, key) => {
        $(emit(key.remainder(100n)));
      });
    }));

    await assertOutput(await run(taskHash, [[SalesType, salesOf(8000)]]), SetType(IntegerType),
      new SortedSet(Array.from({ length: 100 }, (_, i) => BigInt(i)), compareFor(IntegerType)));
  });

  it('concatenates an array\'s pieces in input order', async () => {
    const EventsType = ArrayType(IntegerType);
    const events = e3.input('events', EventsType);
    const taskHash = await deploy(e3.streamTask('shifted', {
      inputs: [e3.partition(events)],
      output: e3.output.array(IntegerType),
    }, ($, events, emit) => {
      $.for(events, ($, value) => {
        $(emit(value.add(1n)));
      });
    }));

    const values = Array.from({ length: 9000 }, (_, i) => BigInt((i * 7919) % 9000));
    const result = await run(taskHash, [[EventsType, values]]);
    await assertOutput(result, EventsType, values.map((v) => v + 1n));
    assert.ok((await unitLines(taskHash, result)).length > 4, 'the input ran as many pieces');
  });

  it('folds a fold\'s partials in piece order', async () => {
    const taskHash = await deploy(e3.streamTask('total', {
      inputs: [e3.partition(sales)],
      output: e3.output.fold(IntegerType, { zero: 0n, combine: (_$, a, b) => a.add(b) }),
    }, ($, sales, emit) => {
      $.for(sales, ($, amount) => {
        $(emit(amount));
      });
    }));

    const result = await run(taskHash, [[SalesType, salesOf(8000)]]);
    await assertOutput(result, IntegerType, (7999n * 8000n) / 2n);
    assert.deepEqual((await unitLines(taskHash, result)).filter((line) => line.startsWith('combine ')).map((line) => line.split(' task=')[0]),
      ['combine level 1/1 unit 1/1 completed']);
  });

  it('keeps a `by` group in one piece, so a dict with no merge takes each group\'s total once', async () => {
    const KeyType = StructType({ account: StringType, id: IntegerType });
    type Key = { account: string; id: bigint };
    const LedgerType = DictType(KeyType, IntegerType);
    const ledger = e3.input('ledger', LedgerType);
    // 1500 rows an account, so accounts run across segments.
    const value = new SortedMap<Key, bigint>(
      Array.from({ length: 9000 }, (_, i) => [{ account: `acct-${Math.floor(i / 1500)}`, id: BigInt(i) }, 1n] as [Key, bigint]),
      compareFor(KeyType));
    const totals = (name: string, by: string[]) => e3.streamTask(name, {
      inputs: [e3.partition(ledger, { by })],
      output: e3.output.dict(StringType, IntegerType),
    }, ($, ledger, emit) => {
      const sums = $.let(ledger.toDict(($, _amount, key) => key.account, ($, amount) => amount, ($, a, b) => a.add(b)));
      $.for(sums, ($, total, account) => {
        $(emit(account, total));
      });
    });

    await assertOutput(await run(await deploy(totals('by_account', ['account'])), [[LedgerType, value]]), DictType(StringType, IntegerType),
      new SortedMap(Array.from({ length: 6 }, (_, a) => [`acct-${a}`, 1500n] as [string, bigint]), compareFor(StringType)));

    // Cut anywhere, an account's rows land in two pieces, which both emit it.
    const split = await run(await deploy(totals('by_row', [])), [[LedgerType, value]]);
    assert.equal(split.state, 'failed');
    assert.match(split.error ?? '', /^Merge unit \d+ of \d+ at level 1 of 1 failed \(exit code 1\): .*duplicate Dict key emitted: "acct-\d"/s);
  });

  it('splits co-partitioned inputs at the same keys', async () => {
    const returns = e3.input('returns', SalesType);
    const taskHash = await deploy(e3.streamTask('net', {
      inputs: [e3.partition(sales), e3.partition(returns)],
      output: e3.output.dict(IntegerType, IntegerType),
    }, ($, sales, returns, emit) => {
      $.for(sales, ($, amount, key) => {
        $(emit(key, amount.subtract(returns.get(key, ($, _key) => 0n))));
      });
    }));

    // Every third key returned, in segments of another geometry.
    const returned = new SortedMap<bigint, bigint>(
      Array.from({ length: 2666 }, (_, i) => [BigInt(3 * i), 1n] as [bigint, bigint]), compareFor(IntegerType));
    const result = await run(taskHash, [[SalesType, salesOf(8000)], [SalesType, returned]]);
    await assertOutput(result, CountsType,
      new SortedMap(Array.from({ length: 8000 }, (_, i) => [BigInt(i), BigInt(i) - (i % 3 === 0 && i < 7998 ? 1n : 0n)] as [bigint, bigint]), compareFor(IntegerType)));
    assert.ok((await unitLines(taskHash, result)).length > 4, 'the inputs ran as many pieces');
  });

  it('cuts co-partitioned inputs over the one that weighs the most, listed first or not, and names it in the log', async () => {
    const refunds = e3.input('refunds', SalesType);
    // The lighter input listed first, whose one piece would carry the heavier
    // whole into one unit if the first listed were cut.
    const taskHash = await deploy(e3.streamTask('net_lighter_first', {
      inputs: [e3.partition(refunds), e3.partition(sales)],
      output: e3.output.dict(IntegerType, IntegerType),
    }, ($, refunds, sales, emit) => {
      $.for(sales, ($, amount, key) => {
        $(emit(key, amount.subtract(refunds.get(key, ($, _key) => 0n))));
      });
    }));

    const refunded = new SortedMap<bigint, bigint>(
      Array.from({ length: 10 }, (_, i) => [BigInt(3 * i), 1n] as [bigint, bigint]), compareFor(IntegerType));
    const result = await run(taskHash, [[SalesType, refunded], [SalesType, salesOf(8000)]]);
    await assertOutput(result, CountsType,
      new SortedMap(Array.from({ length: 8000 }, (_, i) => [BigInt(i), BigInt(i) - (i % 3 === 0 && i < 30 ? 1n : 0n)] as [bigint, bigint]), compareFor(IntegerType)));
    const lines = await logLines(taskHash, result);
    const plan = lines.map((line) => /^plan pieces=(\d+) over=(\S+) bytes=(\d+)$/.exec(line)).find((match) => match !== null);
    assert.ok(plan, `the log names the input the pieces were cut over:\n${lines.join('\n')}`);
    assert.equal(plan[2], '.inputs.sales', 'the heavier input, listed second');
    assert.equal(plan[3], String((await DatasetSegments.open(storage, repo, await datasetWrite(storage, repo, salesOf(8000), SalesType))).bytes),
      'and what it weighs');
    const pieces = (await unitLines(taskHash, result)).filter((line) => line.startsWith('piece '));
    assert.ok(pieces.length > 4, `the heavier input ran as many pieces:\n${lines.join('\n')}`);
    assert.equal(Number(plan[1]), pieces.length, 'as many as the plan names');
  });

  it('cuts no piece over an input the program only looks keys up in, however heavy, so a few rows joined to it are one unit', async () => {
    const TextType = DictType(IntegerType, StringType);
    const changes = e3.input('changes', SalesType);
    const table = e3.input('table', TextType);
    const joined = (name: string, over: 'changes' | 'both'): TaskDef => e3.streamTask(name, {
      inputs: [e3.partition(changes), e3.partition(table)],
      output: e3.output.dict(IntegerType, StringType, { merge: (_$, _key, a, _b) => a }),
    }, ($, changes, table, emit) => {
      $.for(changes, ($, amount, key) => {
        $(emit(key, East.str`${amount} ${table.get(key, ($, _key) => '')}`));
      });
      if (over === 'both') {
        $.for(table, ($, text, key) => {
          $.if(changes.has(key).not(), ($) => { $(emit(key, text)); });
        });
      }
    });
    const rows = new SortedMap<bigint, string>(
      Array.from({ length: 8000 }, (_, i) => [BigInt(i), `row-${i}`] as [bigint, string]), compareFor(IntegerType));
    const changed = new SortedMap<bigint, bigint>([[7n, 1n], [4000n, 2n], [7999n, 3n]], compareFor(IntegerType));
    const expected = new SortedMap<bigint, string>([...changed].map(([key, amount]) => [key, `${amount} row-${key}`] as [bigint, string]), compareFor(IntegerType));

    const lookups = await deploy(joined('lookups', 'changes'));
    const one = await run(lookups, [[SalesType, changed], [TextType, rows]]);
    await assertOutput(one, TextType, expected);
    assert.deepEqual(await unitLines(lookups, one), [], 'the task ran as one unit, its own execution');
    assert.equal((await storage.refs.executionGetLatest(repo, lookups, one.inputsHash))?.value.unit, false);

    // Loop over the table as well, and its rows are the work: many pieces.
    const both = await deploy(joined('both', 'both'));
    const many = await run(both, [[SalesType, changed], [TextType, rows]]);
    await assertOutput(many, TextType, new SortedMap<bigint, string>([...rows, ...expected], compareFor(IntegerType)));
    assert.ok((await unitLines(both, many)).filter((line) => line.startsWith('piece ')).length > 4);
    assert.match((await logLines(both, many))[0]!, /^plan pieces=\d+ over=\.inputs\.table /);
  });

  it('cuts pieces over an input only a function that runs before the program goes over', async () => {
    const TextType = DictType(IntegerType, StringType);
    const added = e3.input('added', SalesType);
    const texts = e3.input('texts', TextType);
    const EmitType = FunctionType([IntegerType, IntegerType], NullType);
    const plain = await deploy(e3.streamTask('lengths_of', {
      inputs: [e3.partition(added), e3.partition(texts)],
      output: e3.output.dict(IntegerType, IntegerType),
    }, ($, changes, table, emit) => {
      $.for(changes, ($, amount, key) => {
        $(emit(key, amount.add(table.get(key).length())));
      });
    }));
    // The same rows, where the lengths are worked out by a function before the program
    const lengths = East.function([SalesType, TextType, EmitType], NullType, ($, _changes, table, emit) => {
      $.for(table, ($, text, key) => { $(emit(key, text.length())); });
    });
    const joined = East.function([CountsType, SalesType, TextType, EmitType], NullType, ($, lengths, changes, _table, emit) => {
      $.for(changes, ($, amount, key) => { $(emit(key, amount.add(lengths.get(key)))); });
    });
    const task = decodeTaskObject(await storage.objects.read(repo, plain));
    const program = await storage.objects.write(repo, encodeEastIR(joined.toIR()));
    const before = [{ program: await storage.objects.write(repo, encodeEastIR(lengths.toIR())), merge: none }];
    const after = await storage.objects.write(repo, encodeBeast2For(TaskObjectType)({ ...task, body: variant('east', { program, before }) }));

    const rows = new SortedMap<bigint, string>(
      Array.from({ length: 8000 }, (_, i) => [BigInt(i), `row-${i}`] as [bigint, string]), compareFor(IntegerType));
    const changed = new SortedMap<bigint, bigint>([[7n, 1n], [4000n, 2n], [7999n, 3n]], compareFor(IntegerType));
    const expected = new SortedMap<bigint, bigint>([[7n, 6n], [4000n, 10n], [7999n, 11n]], compareFor(IntegerType));

    const one = await run(plain, [[SalesType, changed], [TextType, rows]]);
    await assertOutput(one, CountsType, expected);
    assert.deepEqual(await unitLines(plain, one), [], 'a program that only looks keys up in the table is one unit');

    const many = await run(after, [[SalesType, changed], [TextType, rows]]);
    await assertOutput(many, CountsType, expected);
    assert.ok((await unitLines(after, many)).filter((line) => line.startsWith('piece ')).length > 4);
    assert.match((await logLines(after, many))[0]!, /^plan pieces=\d+ over=\.inputs\.texts /);
  });

  it('re-runs only the pieces an insertion touches', async () => {
    const EvenType = DictType(IntegerType, StringType);
    const rows = e3.input('rows', EvenType);
    const taskHash = await deploy(e3.streamTask('lengths', {
      inputs: [e3.partition(rows)],
      output: e3.output.dict(IntegerType, IntegerType),
    }, ($, rows, emit) => {
      $.for(rows, ($, text, key) => {
        $(emit(key, text.length()));
      });
    }));

    const before = new SortedMap<bigint, string>(
      Array.from({ length: 8000 }, (_, i) => [BigInt(2 * i), `row-${2 * i}`] as [bigint, string]), compareFor(IntegerType));
    const first = await run(taskHash, [[EvenType, before]]);
    assert.equal(first.state, 'success', first.error ?? '');
    const after = new SortedMap<bigint, string>([...before], compareFor(IntegerType));
    for (let key = 8001n; key < 8041n; key += 2n) after.set(key, `row-${key}`);
    const second = await run(taskHash, [[EvenType, after]]);
    assert.equal(second.state, 'success', second.error ?? '');

    const lines = await unitLines(taskHash, second);
    const ran = lines.filter((line) => / completed task=/.test(line));
    const cached = lines.filter((line) => / cached task=/.test(line));
    assert.ok(lines.length > 4, `the input ran as many pieces:\n${lines.join('\n')}`);
    assert.ok(ran.length >= 1 && ran.length <= 3, `only the pieces around the insertion ran:\n${lines.join('\n')}`);
    assert.equal(ran.length + cached.length, lines.length);
  });

  it('fails as the lowest-index piece that failed, with the runner\'s message', async () => {
    const taskHash = await deploy(e3.streamTask('picky', {
      inputs: [e3.partition(sales)],
      output: e3.output.dict(IntegerType, IntegerType),
    }, ($, sales, emit) => {
      $.for(sales, ($, amount, key) => {
        $.if(East.equal(key, 1100n), ($) => $.error(East.str`bad row ${key}`));
        $.if(East.equal(key, 2100n), ($) => $.error(East.str`bad row ${key}`));
        $(emit(key, amount));
      });
    }));

    const result = await run(taskHash, [[SalesType, salesOf(8000)]]);
    assert.equal(result.state, 'failed');
    assert.equal(result.exitCode, 1);
    assert.match(result.error ?? '', /^Piece \d+ of \d+ failed \(exit code 1\): .*bad row 1100/s);
    const recorded = await storage.refs.executionGetLatest(repo, taskHash, result.inputsHash);
    assert.equal(recorded?.type, 'failed');
    // A failed piece's record holds its runner's peak, as a success's does.
    const failedLine = (await unitLines(taskHash, result)).find((line) => / failed task=/.test(line))!;
    const [, inputs, peak] = / inputs=(\w+) .* peak=(\d+)$/.exec(failedLine)!;
    const parsed = parseFor(IntegerType)(peak!);
    assert.ok(parsed.success, `the line's peak is an Integer: ${peak}`);
    const peakBytes = parsed.value;
    const piece = await storage.refs.executionGetLatest(repo, taskHash, inputs!);
    assert.deepEqual(piece?.type === 'failed' && piece.value.peakBytes, some(peakBytes));
    assert.ok(recorded?.type === 'failed' && recorded.value.peakBytes.type === 'some' && recorded.value.peakBytes.value >= peakBytes,
      'the task\'s record holds the largest peak its units reached');
  });

  it('records the task cancelled when the run is aborted, and stops its units', async () => {
    const taskHash = await deploy(e3.streamTask('slow', {
      inputs: [e3.partition(sales)],
      output: e3.output.dict(IntegerType, IntegerType),
    }, ($, sales, emit) => {
      $.for(sales, ($, amount, key) => {
        $(emit(key, amount));
      });
    }));

    // Aborted as its first piece ends, two at a time: another is running, and
    // most have not started, however fast a runner is.
    const controller = new AbortController();
    const started = new Set<number>();
    let total = 0;
    const result = await run(taskHash, [[SalesType, salesOf(8000)]], {
      signal: controller.signal,
      budget: new Budget({ cores: 2, memory: 1024 ** 3 }),
      onPartitionProgress: (progress) => {
        total = progress.total;
        if (progress.state === 'started') started.add(progress.index);
        if (progress.state === 'completed') controller.abort();
      },
    });
    assert.equal(result.cancelled, true, result.error ?? '');
    assert.equal(result.state, 'error');
    assert.ok(started.size < total, `the pieces left did not start: ${started.size} of ${total} had`);
    assert.equal((await storage.refs.executionGetLatest(repo, taskHash, result.inputsHash))?.type, 'cancelled');
  });

  it('records the task cancelled when the run is aborted while it plans its pieces, with no stage rooted (#1100)', async () => {
    const taskHash = await deploy(remainders('planned'));
    const input = await datasetWrite(storage, repo, salesOf(8000), SalesType);
    const task = decodeTaskObject(await storage.objects.read(repo, taskHash));
    const ids = { inHash: inputsHash([input]), executionId: uuidv7(), startTime: Date.now() };
    const opened = await SplitTask.open(storage, repo, taskHash, task, [input], ids, { signal: AbortSignal.abort() }, null, null);
    assert.ok(!(opened instanceof SplitTask), 'the task ended as it planned');
    assert.equal(opened.cancelled, true, opened.error ?? '');
    assert.equal(opened.state, 'error');
    const record = await storage.refs.executionGetLatest(repo, taskHash, ids.inHash);
    assert.equal(record?.type, 'cancelled');
    assert.equal(await storage.refs.executionPlanRead(repo, taskHash, ids.inHash), null, 'no stage was rooted');
  });

  it('takes a core of the budget for each unit, and reports each unit\'s progress', async () => {
    const taskHash = await deploy(e3.streamTask('budgeted', {
      inputs: [e3.partition(sales)],
      output: e3.output.dict(IntegerType, IntegerType, { merge: (_$, _key, a, b) => a.add(b) }),
    }, ($, sales, emit) => {
      $.for(sales, ($, _amount, key) => {
        $(emit(key.remainder(10n), 1n));
      });
    }));

    const budget = new Budget({ cores: 2, memory: 1024 ** 3 });
    const events: PartitionProgress[] = [];
    const result = await run(taskHash, [[SalesType, salesOf(8000)]], { budget, onPartitionProgress: (progress) => events.push(progress) });
    assert.equal(result.state, 'success', result.error ?? '');
    assert.equal(budget.peak, 2, 'the units ran two at a time');
    assert.equal(budget.inFlight, 0);

    const pieces = events.filter((event) => event.phase === 'partition');
    const total = pieces[0]!.total;
    assert.ok(total > 4);
    assert.equal(pieces.filter((event) => event.state === 'started').length, total);
    assert.deepEqual(pieces.filter((event) => event.state === 'completed').map((event) => event.completed), Array.from({ length: total }, (_, i) => i + 1));
    assert.deepEqual(events.filter((event) => event.phase === 'merge').map((event) => event.state), ['started', 'completed']);
  });

  it('runs each stage\'s first unit alone, reserves for the rest the largest peak the stage has reached, and records every peak', async () => {
    const taskHash = await deploy(e3.streamTask('measured', {
      inputs: [e3.partition(sales)],
      output: e3.output.dict(IntegerType, IntegerType, { merge: (_$, _key, a, b) => a.add(b) }),
    }, ($, sales, emit) => {
      $.for(sales, ($, _amount, key) => {
        $(emit(key.remainder(97n), 1n));
      });
    }));

    // What each unit asked of the budget, in order, and each release.
    const budget = new Budget({ cores: 4, memory: 1024 ** 3 });
    const asked: (number | 'released')[] = [];
    const acquire = budget.acquire.bind(budget);
    budget.acquire = async (request = {}) => {
      asked.push(request.memory ?? 0);
      const grant = await acquire(request);
      const release = grant.release.bind(grant);
      grant.release = () => {
        asked.push('released');
        release();
      };
      return grant;
    };
    const result = await run(taskHash, [[SalesType, salesOf(8000)]], { budget, firstWave: 'measure' });
    assert.equal(result.state, 'success', result.error ?? '');
    assert.ok(!(await logLines(taskHash, result)).some((line) => line.startsWith('wave ')), 'a stage that measures names no estimate');

    const lines = await unitLines(taskHash, result);
    const peakOf = (line: string) => Number(/ peak=(\d+)$/.exec(line)![1]);
    const pieces = lines.filter((line) => line.startsWith('piece '));
    const first = peakOf(pieces.find((line) => line.startsWith('piece 1/'))!);
    const piecePeaks = pieces.map(peakOf);
    const requests = asked.filter((entry): entry is number => entry !== 'released');
    assert.ok(pieces.length > 4, 'the input ran as many pieces');
    assert.deepEqual(asked.slice(0, 2), [0, 'released'], 'the first piece reserved nothing, and ran alone');
    assert.equal(requests.length, pieces.length + 1, 'every piece, then the merge');
    for (const memory of requests.slice(1, pieces.length)) {
      assert.ok(memory >= first && piecePeaks.includes(memory), `a piece reserved ${memory}, not the largest peak of the pieces before it`);
    }
    assert.equal(requests[pieces.length], 0, 'the merge level measures afresh');

    // Each unit's record holds its runner's peak, and the task's the largest.
    for (const line of lines) {
      const recorded = await storage.refs.executionGetLatest(repo, taskHash, / inputs=(\w+) /.exec(line)![1]!);
      assert.deepEqual(recorded?.type === 'success' && recorded.value.peakBytes, some(BigInt(peakOf(line))));
    }
    const largest = Math.max(...lines.map(peakOf));
    const own = await storage.refs.executionGetLatest(repo, taskHash, result.inputsHash);
    assert.deepEqual(own?.type === 'success' && own.value.peakBytes, some(BigInt(largest)));
    assert.equal(result.peakBytes, largest);
    // The cache serves the task with the peak its record holds.
    const again = await taskExecute(storage, repo, taskHash, [await datasetWrite(storage, repo, salesOf(8000), SalesType)]);
    assert.equal(again.cached, true);
    assert.equal(again.peakBytes, largest);
  });

  it('marks each unit\'s record as a unit\'s, and the task\'s own as the task\'s', async () => {
    const taskHash = await deploy(e3.streamTask('marked', {
      inputs: [e3.partition(sales)],
      output: e3.output.dict(IntegerType, IntegerType, { merge: (_$, _key, a, b) => a.add(b) }),
    }, ($, sales, emit) => {
      $.for(sales, ($, _amount, key) => {
        $(emit(key.remainder(97n), 1n));
      });
    }));

    const result = await run(taskHash, [[SalesType, salesOf(8000)]]);
    assert.equal(result.state, 'success', result.error ?? '');
    const lines = await unitLines(taskHash, result);
    assert.ok(lines.some((line) => line.startsWith('piece ')) && lines.some((line) => line.startsWith('merge ')), `pieces and a merge ran:\n${lines.join('\n')}`);
    for (const line of lines) {
      const recorded = await storage.refs.executionGetLatest(repo, taskHash, / inputs=(\w+) /.exec(line)![1]!);
      assert.equal(recorded?.value.unit, true, line);
      // A merge's record names its inputs as a merge's, a piece's as no merge's
      assert.equal(recorded !== null && isMergeUnitInputs(recorded.value.inputHashes), line.startsWith('merge '), line);
    }
    assert.equal((await storage.refs.executionGetLatest(repo, taskHash, result.inputsHash))?.value.unit, false);
  });

  it('writes each running record, the task\'s own and each unit\'s, after its owner', async () => {
    // A process killed between the two writes then leaves no `running` record
    // without the owner its repair needs.
    const taskHash = await deploy(e3.streamTask('owned', {
      inputs: [e3.partition(sales)],
      output: e3.output.dict(IntegerType, IntegerType),
    }, ($, sales, emit) => {
      $.for(sales, ($, amount, key) => {
        $(emit(key, amount));
      });
    }));
    const owned: { unit: boolean; owner: boolean }[] = [];
    const write = storage.refs.executionWrite.bind(storage.refs);
    storage.refs.executionWrite = async (repoPath, task, inputs, executionId, status) => {
      if (status.type === 'running') {
        owned.push({ unit: status.value.unit, owner: (await storage.refs.executionOwnerRead(repoPath, task, inputs, executionId)) !== null });
      }
      return write(repoPath, task, inputs, executionId, status);
    };

    const result = await run(taskHash, [[SalesType, salesOf(8000)]]);
    assert.equal(result.state, 'success', result.error ?? '');
    assert.equal(owned.filter((record) => !record.unit).length, 1, 'the task\'s own execution was recorded running');
    assert.ok(owned.filter((record) => record.unit).length > 4, 'and each of its many pieces');
    assert.deepEqual(owned.filter((record) => !record.owner), [], 'every one after its owner');
  });

  it('records the task\'s end, and each unit\'s, once its log is flushed, so a reader that finds one ended reads its whole log', async () => {
    const taskHash = await deploy(e3.streamTask('flushed', {
      inputs: [e3.partition(sales)],
      output: e3.output.dict(IntegerType, IntegerType, { merge: (_$, _key, a, b) => a.add(b) }),
    }, ($, sales, emit) => {
      $.for(sales, ($, _amount, key) => {
        $(emit(key.remainder(97n), 1n));
      });
    }));
    // A store that holds appends until they are flushed, as one that gathers
    // them into fewer writes does: a reader elsewhere reads what was flushed.
    const logs = new HeldLogStore(storage.logs);
    const ends = logsAtEachEnd(storage.refs, logs);
    const input = await datasetWrite(storage, repo, salesOf(8000), SalesType);
    // Verbose, each unit's runner writes where its time went to its stderr.
    const result = await taskExecute(withLogStore(storage, logs), repo, taskHash, [input], { verbose: true });
    assert.equal(result.state, 'success', result.error ?? '');

    const own = ends.filter((end) => end.executionId === result.executionId);
    assert.deepEqual(own.map(({ status }) => status), ['success']);
    assert.match(own[0]!.stdout, /^plan pieces=\d+ /, 'the task\'s log names its plan');
    const units = ends.filter((end) => end.executionId !== result.executionId);
    assert.ok(units.length > 4 && units.every((end) => end.status === 'success'), 'the pieces and their merge ran');
    assert.ok(units.every((end) => end.stderr !== ''), 'each unit\'s runner wrote to its log');
    for (const end of ends) {
      const whole = (stream: 'stdout' | 'stderr'): string => logs.appended(repo, end.taskHash, end.inputsHash, end.executionId, stream);
      assert.deepEqual({ stdout: end.stdout, stderr: end.stderr }, { stdout: whole('stdout'), stderr: whole('stderr') },
        `execution ${end.executionId} was recorded ${end.status} with its whole log readable`);
    }
  });

  it('records a task a yielding run suspends interrupted, and one an aborted run stops cancelled, each with why and once its log is flushed', async () => {
    const taskHash = await deploy(e3.streamTask('suspended', {
      inputs: [e3.partition(sales)],
      output: e3.output.dict(IntegerType, IntegerType, { merge: (_$, _key, a, b) => a.add(b) }),
    }, ($, sales, emit) => {
      $.for(sales, ($, _amount, key) => {
        $(emit(key.remainder(97n), 1n));
      });
    }));
    const input = await datasetWrite(storage, repo, salesOf(8000), SalesType);
    const task = decodeTaskObject(await storage.objects.read(repo, taskHash));
    const logs = new HeldLogStore(storage.logs);
    const ends = logsAtEachEnd(storage.refs, logs);
    const held = withLogStore(storage, logs);
    const whole = (executionId: string, stream: 'stdout' | 'stderr'): string => logs.appended(repo, taskHash, inputsHash([input]), executionId, stream);

    // A run that yields leaves the task mid-stage: the plan's line is its log,
    // and why it stopped the last line of its stderr.
    const yielded = uuidv7();
    const suspended = await SplitTask.open(held, repo, taskHash, task, [input], { inHash: inputsHash([input]), executionId: yielded, startTime: Date.now() }, {}, null, null);
    assert.ok(suspended instanceof SplitTask);
    await suspended.suspend();

    // A run aborted mid-stage stops the task, its cause the last line of its
    // stderr. (One aborted while it plans stops there: see #1100's test.)
    const aborted = uuidv7();
    const controller = new AbortController();
    const stopped = await SplitTask.open(held, repo, taskHash, task, [input], { inHash: inputsHash([input]), executionId: aborted, startTime: Date.now() }, { signal: controller.signal }, null, null);
    assert.ok(stopped instanceof SplitTask);
    controller.abort();
    assert.equal((await stopped.advance([], []))?.cancelled, true);

    const yieldCause = 'interrupted: the run yielded mid-stage, and a resumed run takes the stage up again';
    const abortCause = 'cancelled: e3 stopped the task\'s units because the run was aborted';
    assert.deepEqual(ends.map(({ executionId, status, stdout, stderr }) => ({ executionId, status, stdout, stderr })), [
      { executionId: yielded, status: 'interrupted', stdout: whole(yielded, 'stdout'), stderr: `e3: ${yieldCause}\n` },
      { executionId: aborted, status: 'cancelled', stdout: whole(aborted, 'stdout'), stderr: `e3: ${abortCause}\n` },
    ]);
    assert.match(whole(yielded, 'stdout'), /^plan pieces=\d+ /);
    assert.match(whole(aborted, 'stdout'), /^plan pieces=\d+ /);

    // Each record says why the task stopped, as its log's last line does.
    const equal = equalFor(StopReasonType);
    const suspendedRecord = await storage.refs.executionGet(repo, taskHash, inputsHash([input]), yielded);
    assert.ok(suspendedRecord?.type === 'interrupted' && equal(suspendedRecord.value.reason, { kind: variant('yielded', null), message: yieldCause }));
    const cancelledRecord = await storage.refs.executionGet(repo, taskHash, inputsHash([input]), aborted);
    assert.ok(cancelledRecord?.type === 'cancelled' && equal(cancelledRecord.value.reason, { kind: variant('aborted', null), message: abortCause }));
  });

  it('roots each stage\'s plan through its sidecar until the task ends, and a later run takes up the stage it names', async () => {
    const taskHash = await deploy(e3.streamTask('staged', {
      inputs: [e3.partition(sales)],
      output: e3.output.dict(IntegerType, IntegerType, { merge: (_$, _key, a, b) => a.add(b) }),
    }, ($, sales, emit) => {
      $.for(sales, ($, _amount, key) => {
        $(emit(key.remainder(97n), 1n));
      });
    }));
    const input = await datasetWrite(storage, repo, salesOf(8000), SalesType);
    const plans: (string | null)[] = [];
    const write = storage.refs.executionPlanWrite.bind(storage.refs);
    storage.refs.executionPlanWrite = (repoPath, task, inputs, plan) => {
      plans.push(plan);
      return write(repoPath, task, inputs, plan);
    };

    const first = await taskExecute(storage, repo, taskHash, [input]);
    assert.equal(first.state, 'success', first.error ?? '');
    assert.deepEqual(await storage.refs.executionOwnerRead!(repo, taskHash, first.inputsHash, first.executionId), await processOwner(),
      'a task run on its own is owned by the process that drove it');
    assert.equal(plans.length, 3, 'the pieces\' plan, the merge level\'s, and the clear');
    assert.equal(plans[2], null);
    assert.equal(await storage.refs.executionPlanRead(repo, taskHash, first.inputsHash), null, 'an execution that ended roots no plan');
    const pieces = decodeUnitPlan(await storage.objects.read(repo, plans[0]!));
    const merges = decodeUnitPlan(await storage.objects.read(repo, plans[1]!));
    assert.deepEqual([pieces.task, pieces.inputs], [taskHash, first.inputsHash]);
    assert.equal(pieces.stage.type, 'pieces');
    assert.ok(pieces.stage.type === 'pieces' && pieces.stage.value.length > 4, 'the input was cut into many pieces');
    assert.ok(merges.stage.type === 'merge' && merges.stage.value.level === 1n && merges.stage.value.levels === 1n);

    // A run that stopped in its merges left the sidecar naming their plan:
    // the next run takes the merges up, and runs none of its units again.
    await write(repo, taskHash, first.inputsHash, plans[1]!);
    const task = decodeTaskObject(await storage.objects.read(repo, taskHash));
    const ran: string[][] = [];
    const events: PartitionProgress[] = [];
    const resumed = await executeSplitTask(storage, repo, taskHash, task, [input],
      { inHash: first.inputsHash, executionId: uuidv7(), startTime: Date.now() },
      { onPartitionProgress: (progress) => events.push(progress) },
      (unitInputs, ids, merge, _expectedPeakBytes, own) => {
        ran.push(unitInputs);
        return taskExecuteBody(storage, repo, taskHash, task, unitInputs, ids, {}, merge, 'unit', !own);
      },
      { width: 4, owner: null });
    assert.equal(resumed.state, 'success', resumed.error ?? '');
    assert.equal(resumed.outputHash, first.outputHash);
    assert.deepEqual(ran, [], 'every unit of the stage ran before');
    assert.deepEqual([...new Set(events.map((event) => event.phase))], ['merge'], 'the pieces were neither planned nor run again');
  });

  describe('how a program reads its inputs (#1109)', () => {
    const Rows = DictType(IntegerType, IntegerType);

    it('reads an input it loops over a segment at a time, one it reads by key as far as the pager keeps, its size not at all, and one it uses any other way whole', () => {
      const program = East.function([Rows, Rows, Rows, Rows, Rows], IntegerType, ($, looped, keyed, sized, mapped, _unused) => {
        const total = $.let(0n);
        $.for(looped, ($, value) => {
          $.assign(total, total.add(value));
        });
        $.if(keyed.has(1n), ($) => {
          $.assign(total, total.add(keyed.get(1n, ($) => 0n)));
        });
        $.assign(total, total.add(sized.size()));
        $.for(mapped.map(($, value) => value), ($, value) => {
          $.assign(total, total.add(value));
        });
        return total;
      });
      assert.deepEqual(inputReads(program.toIR().ir, 5), ['scan', 'keyed', 'none', 'whole', 'none']);
    });

    it('reads an input used several ways the most of them, and a parameter past the inputs not at all', () => {
      const program = East.function([Rows, Rows, Rows], IntegerType, ($, keyed, mapped, past) => {
        const total = $.let(0n);
        $.for(keyed, ($, value) => {
          $.assign(total, total.add(keyed.get(value, ($) => 0n)));
        });
        $.for(mapped, ($, value) => {
          $.assign(total, total.add(value));
        });
        $.assign(total, total.add(mapped.map(($, value) => value).size()));
        $.assign(total, total.add(past.map(($, value) => value).size()));
        return total;
      });
      assert.deepEqual(inputReads(program.toIR().ir, 2), ['keyed', 'whole']);
    });

    it('reads an input a closure captures as the closure uses it, and one bound to another name whole', () => {
      const program = East.function([Rows, Rows], IntegerType, ($, captured, bound) => {
        const has = $.const(East.function([IntegerType], BooleanType, ($, key) => captured.has(key)));
        const again = $.let(bound);
        const total = $.let(0n);
        $.for(again, ($, value) => {
          $.if(has(value), ($) => {
            $.assign(total, total.add(value));
          });
        });
        return total;
      });
      assert.deepEqual(inputReads(program.toIR().ir, 2), ['keyed', 'whole']);
    });

    it('reads an input it takes a key range of by key, as far as the pager keeps, whatever it then reads of the range (#1616)', () => {
      const Entries = DictType(StructType({ ik: IntegerType, k: IntegerType }), IntegerType);
      const Keys = SetType(StructType({ ik: IntegerType, k: IntegerType }));
      const program = East.function([Entries, Entries, Keys, Keys, Entries], IntegerType, ($, ranged, prefixed, between, led, mapped) => {
        const total = $.let(0n);
        // A run of an index, sized and looped over: the range is a view its pager serves
        $.assign(total, total.add(ranged.range({ from: { ik: 2n }, to: { ik: 5n } }).size()));
        $.for(prefixed.prefix({ ik: 3n }), ($, value) => {
          $.assign(total, total.add(value));
        });
        $.assign(total, total.add(between.range({ from: { ik: 2n }, to: { ik: 5n } }).size()));
        $.assign(total, total.add(led.prefix({ ik: 3n }).size()));
        // A range of what another builtin made is that builtin's read: whole
        $.assign(total, total.add(mapped.map(($, value) => value).range({ from: { ik: 2n } }).size()));
        return total;
      });
      assert.deepEqual(inputReads(program.toIR().ir, 5), ['keyed', 'keyed', 'keyed', 'keyed', 'whole']);
    });

    it('reads an input whose first and last keys it asks for as a loop does, a segment at a time', () => {
      const Keys = SetType(IntegerType);
      const program = East.function([Rows, Keys, Rows, Rows], IntegerType, ($, ended, keys, keyed, mapped) => {
        const total = $.let(0n);
        $.for(ended, ($, value) => { $.assign(total, total.add(value)); });
        $.assign(total, total.add(ended.minKey().unwrap('some')).add(ended.maxKey().unwrap('some')));
        $.assign(total, total.add(keys.minKey().unwrap('some')).add(keys.maxKey().unwrap('some')));
        // Read by key as well, it is the most of the two; of what another builtin made, that builtin's read
        $.assign(total, total.add(keyed.get(keyed.maxKey().unwrap('some'))));
        $.assign(total, total.add(mapped.map(($, value) => value).minKey().unwrap('some')));
        return total;
      });
      assert.deepEqual(inputReads(program.toIR().ir, 4), ['scan', 'scan', 'keyed', 'whole']);
    });

    it('says which inputs it goes over: one it loops over or uses whole, and none it only looks keys up in, or asks the size or the ends of', () => {
      const program = East.function([Rows, Rows, Rows, Rows, Rows, Rows], IntegerType, ($, looped, keyed, asked, both, mapped, _unused) => {
        const total = $.let(asked.size());
        $.for(looped, ($, value, key) => {
          $.assign(total, total.add(value).add(keyed.get(key, ($) => 0n)).add(both.get(key, ($) => 0n)));
        });
        $.if(asked.minKey().equals(asked.maxKey()), ($) => { $.assign(total, 0n); });
        // One read by key, and looped over too
        $.for(both, ($, value) => { $.assign(total, total.add(value)); });
        $.for(mapped.map(($, value) => value), ($, value) => { $.assign(total, total.add(value)); });
        return total;
      });
      assert.deepEqual(inputUses(program.toIR().ir, 6), [
        { read: 'scan', walked: true }, { read: 'keyed', walked: false }, { read: 'scan', walked: false },
        { read: 'keyed', walked: true }, { read: 'whole', walked: true }, { read: 'none', walked: false },
      ]);
    });

    it('follows East.importFunction, immutable Let-bound helpers, nested helpers, immutable aliases, inline callees, and lexical shadowing', () => {
      // Real East.importFunction linked with linkImports: helper scans param 0 and keys into param 1.
      const importedBody = East.function([Rows, Rows], IntegerType, ($, scanned, keyed) => {
        const total = $.let(0n);
        $.for(scanned, ($, value, key) => {
          $.assign(total, total.add(value).add(keyed.get(key, ($) => 0n)));
        });
        return total;
      });
      const manifest = East.exportFunctions('helpers', '1.0.0', { importedBody });
      const imported = East.importFunction('helpers', 'importedBody', FunctionType([Rows, Rows], IntegerType));
      const caller = East.function([Rows, Rows], IntegerType, ($, a, b) => imported(a, b));
      const linked = linkImports(caller.toIR(), [manifest]);
      assert.equal(linked.ir.type, 'Function');
      assert.deepEqual(inputReads(linked.ir, 2), ['scan', 'keyed']);

      // Nested immutable Let-bound helpers, immutable alias, mutable alias, inline callee, and shadowed parameter.
      const program = East.function([Rows, Rows, Rows, Rows, Rows], IntegerType, ($, a, b, c, d, e) => {
        const inner = $.const(East.function([Rows, Rows], IntegerType, ($, keyed, scanned) => {
          const sum = $.let(0n);
          $.for(scanned, ($, value, key) => {
            $.assign(sum, sum.add(value).add(keyed.get(key, ($) => 0n)));
          });
          return sum;
        }));
        // Outer swaps arguments into inner; also defines an inner parameter shadowing an unrelated read.
        const outer = $.const(East.function([Rows, Rows], IntegerType, ($, x, y) => inner(y, x)));
        const constAlias = $.const(c);
        const mutAlias = $.let(d);
        const total = $.let(outer(a, b));
        $.for(constAlias, ($, value) => {
          $.assign(total, total.add(value));
        });
        $.for(mutAlias, ($, value) => {
          $.assign(total, total.add(value));
        });
        // Inline Function callee called directly.
        const inlineFn = East.function([Rows], IntegerType, ($, rows) => {
          const acc = $.let(0n);
          $.for(rows, ($, value) => { $.assign(acc, acc.add(value)); });
          return acc;
        });
        $.assign(total, total.add(inlineFn(e)));
        // Parameter of a helper that maps a fresh non-input dict does not taint `a`.
        const shadowHelper = $.const(East.function([Rows], IntegerType, ($, a) => a.map(($, v) => v).size()));
        $.assign(total, total.add(shadowHelper(d)));
        return total;
      });
      // a -> scan (via outer -> inner), b -> keyed (via outer -> inner), c -> scan (via immutable const alias),
      // d -> whole (mutable alias + mapped in shadowHelper), e -> scan (inline callee).
      assert.deepEqual(inputReads(program.toIR().ir, 5), ['scan', 'keyed', 'scan', 'whole', 'scan']);
    });
  });

  describe('a stage that starts with an estimate (#1109)', () => {
    /** The pieces' widths: the most units of a stage that asked before one
     *  released, from the start of what was asked. */
    const firstWave = (asked: readonly (number | 'released')[]): number[] => {
      const at = asked.indexOf('released');
      return asked.slice(0, at < 0 ? asked.length : at) as number[];
    };

    it('starts every unit at once, each reserving the task\'s previous peak, which the stage\'s peaks raise', async () => {
      const taskHash = await deploy(remainders('estimated'));
      // A first run records the task's peaks: its pieces', its merge's and its own.
      const before = await run(taskHash, [[SalesType, salesOf(8000)]]);
      assert.equal(before.state, 'success', before.error ?? '');
      const previous = before.peakBytes!;
      assert.ok(previous > 0);

      // Other rows: every piece runs again.
      const doubled = new SortedMap([...salesOf(8000)].map(([key, value]) => [key, value * 2n] as [bigint, bigint]), compareFor(IntegerType));
      const { budget, asked } = noting(new Budget({ cores: 4, memory: 1024 ** 3 }));
      const result = await run(taskHash, [[SalesType, doubled]], { budget, firstWave: 'estimate' });
      assert.equal(result.state, 'success', result.error ?? '');

      const lines = await logLines(taskHash, result);
      const pieces = lines.filter((line) => line.startsWith('piece '));
      assert.ok(pieces.length > 4, 'the input ran as many pieces');
      assert.deepEqual(lines.filter((line) => line.startsWith('wave ')), [
        `wave pieces units=${pieces.length} estimate=${previous} from=previous`,
        `wave merge level 1/1 units=1 estimate=${previous} from=previous`,
      ], 'each stage started with the task\'s previous peak');
      assert.ok(lines.indexOf(lines.find((line) => line.startsWith('plan '))!) < lines.indexOf(lines.find((line) => line.startsWith('wave '))!),
        'the plan\'s line comes first');
      const wave = firstWave(asked);
      assert.equal(wave.length, budget.cores, `as many pieces as the budget's cores asked before one released: ${asked.join(' ')}`);
      // The pieces' counts are the first run's, so the cache serves the merge.
      const requests = asked.filter((entry): entry is number => entry !== 'released');
      const ran = lines.filter((line) => / completed task=/.test(line));
      assert.equal(requests.length, ran.length, 'every unit that ran asked once');
      assert.ok(requests.every((memory) => memory >= previous), `every unit reserved the previous peak or more: ${requests.join(' ')}`);
      await assertOutput(result, CountsType, (() => {
        const expected = new SortedMap<bigint, bigint>([], compareFor(IntegerType));
        for (let i = 0n; i < 8000n; i++) expected.set(i % 97n, (expected.get(i % 97n) ?? 0n) + 1n);
        return expected;
      })());
    });

    /** Opens a split task for a first run of `def` over 8000 rows, its
     *  first stage started with an estimate, and returns it with the task,
     *  its pieces' inputs and the input's. */
    async function firstRun(def: TaskDef): Promise<{ split: SplitTask; taskHash: string; task: TaskObject; pieces: DatasetSegments[]; input: DatasetSegments }> {
      const taskHash = await deploy(def);
      const input = await datasetWrite(storage, repo, salesOf(8000), SalesType);
      const task = decodeTaskObject(await storage.objects.read(repo, taskHash));
      const ids = { inHash: inputsHash([input]), executionId: uuidv7(), startTime: Date.now() };
      const split = await SplitTask.open(storage, repo, taskHash, task, [input], ids, { firstWave: 'estimate' }, null, null);
      assert.ok(split instanceof SplitTask);
      const pieces = await Promise.all(split.stage.units.map((unit) => DatasetSegments.open(storage, repo, unit.inputs[0]!)));
      assert.ok(pieces.length > 4, 'the input was cut into many pieces');
      return { split, taskHash, task, pieces, input: await DatasetSegments.open(storage, repo, input) };
    }

    /** Whether `guess` holds the runner, the sorter of a Dict output and
     *  `rows` integer rows decoded: each at least its key and value, 16 bytes
     *  each, and its place in the container beside them. */
    const holds = (guess: number, rows: number): boolean => guess >= 128 * 2 ** 20 + rows * 48 && guess <= 128 * 2 ** 20 + rows * 200;

    it('the first time the task runs, starts every unit at once, reserving what the largest piece holds of its rows decoded, as a guess its peaks replace', async () => {
      const { split, taskHash, task, pieces, input } = await firstRun(remainders('guessed'));
      assert.equal(split.measuring, false, 'the stage does not measure');
      assert.equal(split.stagePeakGuessed, true, 'a guess, which no run measured');
      // The program only loops over its input, which a runner reads a segment
      // at a time: the guess holds two of the input's segments' rows, at most.
      const guess = split.stagePeak!;
      const rows = Math.max(...pieces.map((piece) => piece.elementCount));
      const segment = input.elementCount / input.segmentCount;
      assert.ok(holds(guess, Math.min(rows, 2 * segment)), `${guess} bytes for ${rows} rows, in segments of ${segment}`);

      // A unit's peak, once one settles, is a measurement: it takes the guess's place.
      const unit = split.stage.units[0]!;
      const unitHash = inputsHash(unit.inputs);
      const settled = await taskExecuteBody(storage, repo, taskHash, task, unit.inputs, { inHash: unitHash, executionId: uuidv7(), startTime: Date.now() }, {}, null, 'unit', true);
      split.unitSettled(0, settled);
      assert.equal(split.stagePeakGuessed, false);
      assert.equal(split.stagePeak, settled.peakBytes!);
      assert.equal(split.measuring, false);
      // Ended once its log's lines are written.
      await split.cancel();
    });

    it('counts every row of the largest piece when the program reads its input whole', async () => {
      const { split, pieces } = await firstRun(e3.streamTask('mapped', {
        inputs: [e3.partition(sales)],
        output: e3.output.dict(IntegerType, IntegerType, { merge: (_$, _key, a, b) => a.add(b) }),
      }, ($, sales, emit) => {
        // A Dict of its own, built from every row.
        $.for(sales.map(($, amount) => amount), ($, _amount, key) => {
          $(emit(key.remainder(97n), 1n));
        });
      }));
      const guess = split.stagePeak!;
      const rows = Math.max(...pieces.map((piece) => piece.elementCount));
      assert.ok(holds(guess, rows), `${guess} bytes for ${rows} rows`);
      assert.equal(split.stagePeakGuessed, true);
      await split.cancel();
    });

    it('is how a task run on its own starts its stages under a budget whose guard runs, and not under one without', async () => {
      const taskHash = await deploy(remainders('defaulted'));
      const guarded = await run(taskHash, [[SalesType, salesOf(8000)]], { budget: new Budget({ cores: 4, memory: 1024 ** 3 }) });
      assert.equal(guarded.state, 'success', guarded.error ?? '');
      // No guard runs on Windows: there, every budget measures.
      const waved = (await logLines(taskHash, guarded)).some((line) => /^wave pieces units=\d+ estimate=\d+ from=rows$/.test(line));
      assert.equal(waved, process.platform !== 'win32', 'a guarded budget starts its stages with an estimate');

      const unguarded = await run(taskHash, [[SalesType, salesOf(8001)]], { budget: new Budget({ cores: 4, memory: 1024 ** 3 }, { sampler: null }) });
      assert.equal(unguarded.state, 'success', unguarded.error ?? '');
      assert.ok(!(await logLines(taskHash, unguarded)).some((line) => line.startsWith('wave ')), 'a budget with no guard measures');
    });

    it('runs again a unit the guard stopped far past its estimate, and the task\'s output is unchanged', async () => {
      const MiB = 1024 ** 2;
      // What `remainders` counts, each unit counting to itself first: it runs
      // for many of the guard's measurements, however fast its runner is, so
      // the guard sees one beside another.
      const taskHash = await deploy(e3.streamTask('outgrown', {
        inputs: [e3.partition(sales)],
        output: e3.output.dict(IntegerType, IntegerType, { merge: (_$, _key, a, b) => a.add(b) }),
      }, ($, sales, emit) => {
        const turns = $.let(0n);
        $.while(turns.less(3_000_000n), ($) => { $.assign(turns, turns.add(1n)); });
        $.for(sales, ($, _amount, key) => {
          $(emit(key.remainder(97n), 1n));
        });
      }));
      // Every runner seems to use 600 MiB until the guard has stopped one;
      // two together are past the budget.
      let calm = false;
      const sampler: MemorySampler = {
        sample: async (runners) => new Map(runners.map((runner) => [runner.pid, calm ? MiB : 600 * MiB])),
        machine: async () => null,
      };
      const requeues: UnitRequeue[] = [];
      const budget = new Budget({ cores: 4, memory: 1024 * MiB }, { sampler, sampleMs: 5 });
      const result = await run(taskHash, [[SalesType, salesOf(8000)]], {
        budget, firstWave: 'estimate',
        onRequeued: (requeue) => {
          requeues.push(requeue);
          calm = true;
        },
      });

      const expected = new SortedMap<bigint, bigint>([], compareFor(IntegerType));
      for (let i = 0n; i < 8000n; i++) expected.set(i % 97n, (expected.get(i % 97n) ?? 0n) + 1n);
      await assertOutput(result, CountsType, expected);
      assert.ok(requeues.length >= 1, 'a unit past the budget was stopped and run again');
      assert.ok(requeues.every((requeue) => requeue.reason === 'budget' && requeue.reserves >= 600 * MiB), JSON.stringify(requeues));
      assert.equal(budget.inFlight, 0);
    });

    it('scales heterogeneous-row pieces from stored bytes rather than multiplying row count by sampled row weight', async () => {
      // Huge rows in the first, middle and last segments (~4 KiB each, few rows/segment)
      // alongside pieces of thousands of tiny rows (~10 B each).
      const TextRows = DictType(IntegerType, StringType);
      const textInput = e3.input('text_rows', TextRows);

      // Deterministic pseudo-random printable ASCII so compression ratios stay realistic.
      let seed = 0x12345678;
      const randomText = (len: number): string => {
        let out = '';
        for (let i = 0; i < len; i++) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          out += String.fromCharCode(33 + (seed % 90));
        }
        return out;
      };
      const entries: [bigint, string][] = [];
      let key = 0n;
      // Huge rows (~4 KiB each) at the start (sampled segment 0).
      for (let i = 0; i < 16; i++) entries.push([key++, randomText(4096)]);
      // Thousands of tiny rows (~10 B each) spanning pure tiny-row segments.
      for (let i = 0; i < 8000; i++) entries.push([key++, `v${i}`]);
      // Huge rows (~4 KiB each) in the middle (sampled middle segment).
      for (let i = 0; i < 32; i++) entries.push([key++, randomText(4096)]);
      // Thousands more tiny rows.
      for (let i = 0; i < 8000; i++) entries.push([key++, `w${i}`]);
      // Huge rows (~4 KiB each) at the end (sampled last segment).
      for (let i = 0; i < 16; i++) entries.push([key++, randomText(4096)]);

      const dataset = new SortedMap(entries, compareFor(IntegerType));
      const inputHash = await datasetWrite(storage, repo, dataset, TextRows);

      // Whole-read task: under the old elementCount * meanRowWeight formula, a piece
      // of ~1500+ tiny rows * ~4 KiB/row would exceed 6 MiB on top of the 128 MiB base.
      const wholeTaskHash = await deploy(e3.streamTask('hetero_whole', {
        inputs: [e3.partition(textInput)],
        output: e3.output.dict(IntegerType, IntegerType),
      }, ($, rows, emit) => {
        $.for(rows.map(($, s) => s.length()), ($, len, k) => { $(emit(k, len)); });
      }));
      const wholeTask = decodeTaskObject(await storage.objects.read(repo, wholeTaskHash));
      const wholeSplit = await SplitTask.open(storage, repo, wholeTaskHash, wholeTask, [inputHash],
        { inHash: inputsHash([inputHash]), executionId: uuidv7(), startTime: Date.now() }, { firstWave: 'estimate' }, null, null);
      assert.ok(wholeSplit instanceof SplitTask);
      const pieces = await Promise.all(wholeSplit.stage.units.map((unit) => DatasetSegments.open(storage, repo, unit.inputs[0]!)));
      assert.ok(pieces.length >= 4, `expected multiple heterogeneous pieces, got ${pieces.length}`);
      const maxPieceRows = Math.max(...pieces.map((p) => p.elementCount));
      const maxPieceBytes = Math.max(...pieces.map((p) => p.bytes));
      const baseOverhead = 128 * 2 ** 20;
      const wholeDataEstimate = wholeSplit.stagePeak! - baseOverhead;
      // Old rowWeight * maxPieceRows would be > maxPieceRows * 2000 (several MiB);
      // scaling by storedBytes keeps it proportional to maxPieceBytes (well under 10x stored).
      assert.ok(maxPieceRows >= 500, `expected a piece with many tiny rows, got ${maxPieceRows}`);
      assert.ok(wholeDataEstimate > 0 && wholeDataEstimate < maxPieceBytes * 10,
        `whole data estimate ${wholeDataEstimate} should track max piece stored bytes ${maxPieceBytes} without row-weight inflation (maxPieceRows=${maxPieceRows})`);
      assert.ok(wholeDataEstimate * 3 < maxPieceRows * 4096,
        `whole data estimate ${wholeDataEstimate} should avoid 3x+ row-weight skew vs ${maxPieceRows * 4096}`);
      await wholeSplit.cancel();

      // Scan-read task through an immutable helper: bounded by the 2-segment scan window.
      const scanTaskHash = await deploy(e3.streamTask('hetero_scan_helper', {
        inputs: [e3.partition(textInput)],
        output: e3.output.dict(IntegerType, IntegerType),
      }, ($, rows, emit) => {
        const helper = $.const(East.function([TextRows], IntegerType, ($, inputRows) => {
          const total = $.let(0n);
          $.for(inputRows, ($, text) => { $.assign(total, total.add(text.length())); });
          return total;
        }));
        $(emit(0n, helper(rows)));
      }));
      const scanTask = decodeTaskObject(await storage.objects.read(repo, scanTaskHash));
      const scanSplit = await SplitTask.open(storage, repo, scanTaskHash, scanTask, [inputHash],
        { inHash: inputsHash([inputHash]), executionId: uuidv7(), startTime: Date.now() }, { firstWave: 'estimate' }, null, null);
      assert.ok(scanSplit instanceof SplitTask);
      const scanDataEstimate = scanSplit.stagePeak! - baseOverhead;
      assert.ok(scanDataEstimate > 0 && scanDataEstimate <= wholeDataEstimate,
        `scan helper data estimate ${scanDataEstimate} should not exceed whole estimate ${wholeDataEstimate}`);
      await scanSplit.cancel();
    });

    it('immediately admits queued pieces at the measured stagePeakBytes once piece #1 settles below an inflated estimate', async () => {
      const MiB = 1024 ** 2;
      const taskHash = await deploy(remainders('tightened'));
      const inputHash = await datasetWrite(storage, repo, salesOf(8000), SalesType);
      const task = decodeTaskObject(await storage.objects.read(repo, taskHash));

      // Budget of 200 MiB with 4 cores: initial from=rows estimate is ~128+ MiB,
      // so only ONE unit fits at the initial estimate (2 * 128 MiB > 200 MiB).
      // Once piece #1 settles with peakBytes = 30 MiB, the remaining queued pieces
      // must immediately tighten to 30 MiB and run concurrently (3+ in flight at once).
      const budget = new Budget({ cores: 4, memory: 200 * MiB }, { sampler: null });
      const grantedMemories: number[] = [];
      let concurrentAfterFirst = 0;
      let firstSettled = false;
      let releaseWave: (() => void) | undefined;
      const waveReady = new Promise<void>((resolve) => { releaseWave = resolve; });

      const acquire = budget.acquire.bind(budget);
      budget.acquire = async (request = {}) => {
        const grant = await acquire(request);
        grantedMemories.push(grant.memory);
        return grant;
      };

      let inFlightAfterFirst = 0;
      const result = await executeSplitTask(storage, repo, taskHash, task, [inputHash],
        { inHash: inputsHash([inputHash]), executionId: uuidv7(), startTime: Date.now() },
        { budget, firstWave: 'estimate' },
        async (unitInputs, ids, merge, expectedPeakBytes, own, expectedPeakGuessed, _splitScope, expectedPeakWatch) => {
          const res = await taskExecuteBody(storage, repo, taskHash, task, unitInputs, ids,
            { budget, expectedPeakBytes, expectedPeakGuessed, expectedPeakWatch }, merge, 'unit', !own);
          if (merge === null && !firstSettled) {
            firstSettled = true;
            return { ...res, peakBytes: 30 * MiB };
          }
          if (merge === null) {
            inFlightAfterFirst++;
            concurrentAfterFirst = Math.max(concurrentAfterFirst, inFlightAfterFirst);
            if (inFlightAfterFirst >= 3) releaseWave?.();
            else await Promise.race([waveReady, new Promise((resolve) => setTimeout(resolve, 2000))]);
            inFlightAfterFirst--;
          }
          return { ...res, peakBytes: 30 * MiB };
        },
        { width: 4, owner: null });

      assert.equal(result.state, 'success', result.error ?? '');
      // Piece #1 ran alone at the initial ~128+ MiB estimate; queued pieces tightened to 30 MiB immediately.
      assert.ok(grantedMemories[0]! >= 128 * MiB, `expected initial reservation >= 128 MiB, got ${grantedMemories[0]}`);
      const tightenedGrants = grantedMemories.slice(1).filter((m) => m === 30 * MiB);
      assert.ok(tightenedGrants.length >= 3, `expected queued pieces to tighten to 30 MiB, got ${grantedMemories.join(', ')}`);
      assert.ok(budget.peak >= 3, `expected >= 3 concurrent units after tightening, got peak=${budget.peak}`);
      assert.ok(concurrentAfterFirst >= 3, `expected >= 3 concurrent pieces after piece #1 settled, got ${concurrentAfterFirst}`);
    });
  });

  it('is driven a step at a time: taken up from its plan with the units that settled, each advance writing the one next stage', async () => {
    const taskHash = await deploy(e3.streamTask('stepped', {
      inputs: [e3.partition(sales)],
      output: e3.output.dict(IntegerType, IntegerType, { merge: (_$, _key, a, b) => a.add(b) }),
    }, ($, sales, emit) => {
      $.for(sales, ($, _amount, key) => {
        $(emit(key.remainder(97n), 1n));
      });
    }));
    const input = await datasetWrite(storage, repo, salesOf(8000), SalesType);
    const task = decodeTaskObject(await storage.objects.read(repo, taskHash));
    const ids = { inHash: inputsHash([input]), executionId: uuidv7(), startTime: Date.now() };
    // Each step of a state machine opens the task afresh from the plan it
    // names, and records no owner: no other function can check its liveness.
    const open = async (plan: string | null): Promise<SplitTask> => {
      const split = await SplitTask.open(storage, repo, taskHash, task, [input], ids, {}, plan, null);
      assert.ok(split instanceof SplitTask);
      return split;
    };
    // Settles units `[from, to)` of the stage, from the cache where they ran before.
    const settle = async (split: SplitTask, from: number, to: number): Promise<ExecutionResult[]> => {
      const results: ExecutionResult[] = [];
      for (let i = from; i < to; i++) {
        const unit = split.stage.units[i]!;
        const unitHash = inputsHash(unit.inputs);
        const result = await probeExecutionCache(storage, repo, taskHash, unitHash)
          ?? await taskExecuteBody(storage, repo, taskHash, task, unit.inputs, { inHash: unitHash, executionId: uuidv7(), startTime: Date.now() }, {}, unit.merge, 'unit', !unit.own);
        split.unitSettled(i, result);
        results.push(result);
      }
      return results;
    };

    // A step plans the pieces, settles half of them, and ends.
    const first = await open(null);
    const pieces = first.stage.plan!;
    assert.ok(first.stage.units.length > 4, 'the input was cut into many pieces');
    assert.equal(await storage.refs.executionOwnerRead!(repo, taskHash, ids.inHash, ids.executionId), null, 'a driver naming no owner records none');
    const half = Math.floor(first.stage.units.length / 2);
    const ranFirst = await settle(first, 0, half);

    // The next takes the stage up from its plan: the settled half comes from
    // the cache with the peaks it reached, and only the rest runs.
    const second = await open(pieces);
    assert.equal(second.resumed, true);
    const replayed = await settle(second, 0, half);
    assert.ok(replayed.every((result) => result.cached), 'the pieces that settled replay from the cache');
    assert.equal(second.measuring, false);
    assert.equal(second.stagePeak, Math.max(...ranFirst.map((result) => result.peakBytes!)), 'with the peaks they reached');
    const rest = await settle(second, half, second.stage.units.length);

    // A step that dies once it has advanced leaves the next to advance again,
    // and the two write one next stage.
    const third = await open(pieces);
    const all = await settle(third, 0, third.stage.units.length);
    assert.equal(await second.advance([...replayed, ...rest], []), null);
    assert.equal(await third.advance(all, []), null);
    assert.ok(second.stage.plan !== null && second.stage.plan === third.stage.plan, 'both wrote the one next stage');
    const piecePeak = Math.max(...all.map((result) => result.peakBytes!));
    const merges = decodeUnitPlan(await storage.objects.read(repo, second.stage.plan!));
    assert.deepEqual(merges.peakBytes, some(BigInt(piecePeak)), 'the plan carries the largest peak of the stages before it');

    // A step that takes up the merges and ends the task records the largest
    // peak of every stage, though it ran none of the pieces.
    const last = await open(second.stage.plan!);
    const merged = await settle(last, 0, last.stage.units.length);
    const result = await last.advance(merged, []);
    assert.equal(result?.state, 'success', result?.error ?? '');
    const own = await storage.refs.executionGetLatest(repo, taskHash, ids.inHash);
    assert.deepEqual(own?.type === 'success' && own.value.peakBytes,
      some(BigInt(Math.max(piecePeak, ...merged.map((unit) => unit.peakBytes!)))));
  });

  it('runs a task whose input fits in one piece as one unit, under the task\'s own identity', async () => {
    delete process.env.E3_TEST_PIECE_BYTES;
    const taskHash = await deploy(e3.streamTask('small', {
      inputs: [e3.partition(sales)],
      output: e3.output.dict(IntegerType, IntegerType),
    }, ($, sales, emit) => {
      $.for(sales, ($, amount, key) => {
        $(emit(key, amount));
      });
    }));

    const input = await datasetWrite(storage, repo, salesOf(8000), SalesType);
    const result = await taskExecute(storage, repo, taskHash, [input]);
    assert.equal(result.state, 'success', result.error ?? '');
    assert.equal(result.inputsHash, inputsHash([input]));
    assert.equal(result.outputHash, input, 'the one unit wrote the input back as it was');
    assert.deepEqual(await unitLines(taskHash, result), []);
    assert.equal((await storage.refs.executionGetLatest(repo, taskHash, result.inputsHash))?.value.unit, false, 'its record is the task\'s own');
  });
});
