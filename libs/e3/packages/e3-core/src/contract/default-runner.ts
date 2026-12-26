/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * What a runner does with a program whose author named no runner
 * (`TaskRunner.defaultRunner`), over any runner: it runs a task and a function
 * on what it says it does, with the standard library, whatever that library is
 * called there.
 */

import { describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ArrayType, DictType, East, IntegerType, NullType, SortedMap, StringType, compareFor, decodeBeast2For, encodeBeast2For, variant } from '@elaraai/east';
import e3 from '@elaraai/e3';
import { decodeFunctionObject, decodeTaskObject } from '@elaraai/e3-types';
import type { TaskRunner } from '../execution/interfaces.js';
import { executionReadLog, inputsHash } from '../executions.js';
import { packageImport } from '../package-files.js';
import { packageRead } from '../packages.js';
import type { StorageBackend } from '../storage/interfaces.js';
import { datasetWrite } from '../trees.js';

/** A runner under test, and the repository it runs programs of. */
export interface RunnerContext {
  /** The runner */
  readonly runner: TaskRunner;
  /** The storage its repository is in */
  readonly storage: StorageBackend;
  /** The repository, which exists */
  readonly repo: string;
}

/**
 * Makes a runner and a fresh repository for one test, and registers their
 * cleanup with `t.after`.
 */
export type RunnerSetup = (t: TestContext) => Promise<RunnerContext>;

const WordsType = ArrayType(StringType);
const LengthsType = DictType(StringType, IntegerType);

/** The standard library's `Console.log`, as every runtime's declares it: a
 *  program that calls it runs only where the library is loaded. */
const consoleLog = East.platform('console_log', [StringType], NullType);

/** A task and a function, each naming no runner and calling the library. */
function unnamed(): ReturnType<typeof e3.package> {
  const words = e3.input('words', WordsType);
  const lengths = e3.task('lengths', [words], East.function([WordsType], LengthsType, ($, list) => {
    $(consoleLog(East.str`measuring ${list.size()} words`));
    return list.toDict(($, word) => word, ($, word) => word.length(), ($, held) => held);
  }));
  const longer = e3.function('longer', East.function([WordsType, IntegerType], IntegerType, ($, list, than) => {
    $(consoleLog('counting the longer words'));
    return list.filter(($, word) => East.greater(word.length(), than)).size();
  }));
  return e3.package('unnamed', '1.0.0', words, lengths, longer);
}

/** The package imported into the runner's repository. */
async function imported(t: TestContext, { storage, repo }: RunnerContext) {
  const dir = mkdtempSync(join(tmpdir(), 'e3-default-runner-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const zip = join(dir, 'unnamed.zip');
  await e3.export(unnamed(), zip);
  await packageImport(storage, repo, zip);
  return packageRead(storage, repo, 'unnamed', '1.0.0');
}

/**
 * Registers the default runner's contract suite over a runner.
 *
 * @remarks
 * The programs are what `e3.export` writes for a task and a function given no
 * runner, and each calls the standard library, so a runner that resolves
 * `default` to a runtime without it, or does not resolve it, fails.
 *
 * @param setup - Makes a runner and a fresh repository for each test
 *
 * @example
 * ```ts
 * describe('the local runner', () => {
 *   defaultRunnerTests(async (t) => {
 *     const repo = createTestRepo();
 *     t.after(() => removeTestRepo(repo));
 *     return { runner: new LocalTaskRunner(repo), storage: new LocalStorage(), repo };
 *   });
 * });
 * ```
 */
export function defaultRunnerTests(setup: RunnerSetup): void {
  describe('a program whose author named no runner', () => {
    it('is a task run with the standard library, on what the runner says it runs one on', async (t) => {
      const context = await setup(t);
      const { runner, storage, repo } = context;
      assert.notEqual(runner.defaultRunner.runtime, '', 'the runner names the runtime');
      const taskHash = (await imported(t, context)).tasks.get('lengths')!;
      assert.equal(decodeTaskObject(await storage.objects.read(repo, taskHash)).runner.type, 'default', 'the task says it was given none');

      const inputs = [await datasetWrite(storage, repo, ['pear', 'fig', 'apple'], WordsType)];
      const result = await runner.execute(storage, taskHash, inputs);
      assert.equal(result.state, 'success', result.error);
      const lengths = new SortedMap([['apple', 5n], ['fig', 3n], ['pear', 4n]], compareFor(StringType));
      assert.equal(result.outputHash, await datasetWrite(storage, repo, lengths, LengthsType));
      const log = await executionReadLog(storage, repo, taskHash, inputsHash(inputs), result.executionId, 'stdout');
      assert.match(log.data, /^measuring 3 words$/m, 'and the library it called wrote to its log');
    });

    it('is a function called likewise, reading a stored dataset', async (t) => {
      const context = await setup(t);
      const { runner, storage, repo } = context;
      const fn = decodeFunctionObject(await storage.objects.read(repo, (await imported(t, context)).functions.get('longer')!));
      assert.equal(fn.runner.type, 'default', 'the function says it was given none');

      const result = await runner.runDetached({
        bodyIr: await storage.objects.read(repo, fn.bodyIr),
        args: [{ dataset: await datasetWrite(storage, repo, ['pear', 'fig', 'apple'], WordsType) }, encodeBeast2For(IntegerType)(3n)],
        runner: variant('default', null),
        limits: { timeoutMs: 120_000, maxResultBytes: 1024, maxLogBytes: 64 * 1024 },
      }, { storage, repo });
      if (result.kind !== 'success') assert.fail(`the call ended ${result.kind}: ${result.stderr}`);
      assert.equal(decodeBeast2For(IntegerType)(result.value), 2n);
      assert.match(result.stdout, /^counting the longer words$/m);
    });
  });
}
