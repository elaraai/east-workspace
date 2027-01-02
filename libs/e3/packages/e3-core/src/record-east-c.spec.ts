/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A record's programs on east-c (east-workspace#1573, #2101).
 *
 * A record's mutations and indexes declared with no runner run on east-c,
 * naming no platform: their programs call none, so every runtime runs them
 * alike, and east-c starts in milliseconds. A local runner runs them, and a
 * task on east-c alone, on the east-c that comes with e3, whatever the project
 * has installed; a task that names a library package beside it runs on the
 * project's. Where there is no east-c a write fails, saying so: nothing runs
 * it on another runtime.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  DictType, East, IntegerType, PatchType, SortedMap, StringType, StructType, compareFor, diffFor, encodeBeast2For, equalFor, variant,
  type ValueTypeOf,
} from '@elaraai/east';
import e3, { type Runner } from '@elaraai/e3';
import { RunnerType, decodeMutationObject, decodeRecordIndexObject, type RunnerValue } from '@elaraai/e3-types';
import { recordMutate, resolveRecord, type MutationOutcome } from './records.js';
import { packageImport } from './package-files.js';
import { packageRead } from './packages.js';
import { datasetWrite } from './trees.js';
import { workspaceCreate } from './workspaces.js';
import { workspaceDeploy } from './workspace-files.js';
import { createTestRepo, removeTestRepo, createTempDir, removeTempDir, withEnv } from './test-helpers.js';
import { LocalStorage } from './storage/local/index.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import type { StorageBackend } from './index.js';

const Row = StructType({ owner: StringType, score: IntegerType });
const RowsType = DictType(StringType, Row);
type Rows = ValueTypeOf<typeof RowsType>;
const keyOrder = compareFor(StringType);

/** East-c naming no platform, reading its inputs lazily: what a record's
 *  programs run on when they name no runner. */
const EAST_C: RunnerValue = variant('east_c', { platforms: [], decode: variant('lazy', null) });
const sameRunner = equalFor(RunnerType);

/** A record with an index and a patch door, neither naming a runner: a patch
 *  runs the program that maintains the index. */
const rows = e3.record('rows', RowsType, {
  initial: new Map(),
  indexes: (index) => ({ rows_by_owner: index.on(['owner']) }),
  mutations: (mutation) => ({ patch: mutation.patch() }),
});

/** The rows after the `n`th write: `n` rows, each its owner's. */
function rowsAfter(n: number): Rows {
  const held = new SortedMap<string, ValueTypeOf<typeof Row>>(undefined, keyOrder);
  for (let i = 0; i < n; i++) held.set(`r-${i}`, { owner: `o-${i % 3}`, score: BigInt(i) });
  return held;
}

describe('a record\'s programs on east-c', () => {
  let repo: string;
  let tempDir: string;
  let storage: StorageBackend;
  let runner: LocalTaskRunner;

  beforeEach(async () => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage(dirname(repo));
    runner = new LocalTaskRunner(repo);
  });

  afterEach(() => {
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });

  /** Deploys the record to workspace `main`. */
  async function deploy(): Promise<void> {
    const zip = join(tempDir, 'rows.zip');
    await e3.export(e3.package('rows', '1.0.0', rows), zip);
    await packageImport(storage, repo, zip);
    await workspaceCreate(storage, repo, 'main');
    await workspaceDeploy(storage, repo, 'main', 'rows', '1.0.0', { runner });
  }

  /** Writes the rows after the `n`th write through the patch door, from those after the one before. */
  function write(n: number): Promise<MutationOutcome> {
    const patch = diffFor(RowsType)(rowsAfter(n - 1), rowsAfter(n));
    return recordMutate(storage, runner, repo, 'main', 'rows', 'patch', [encodeBeast2For(PatchType(RowsType))(patch)], { actor: 'cli:test' });
  }

  /**
   * Runs `body` in a project whose own runners do not work: they are searched
   * for from its directory, where e3 puts them ahead of any other on the
   * `PATH`. `ran` is where each notes that it was run.
   */
  async function inProjectOfBrokenRunners(body: (ran: string) => Promise<void>): Promise<void> {
    const project = join(tempDir, 'project');
    const bin = join(project, 'node_modules', '.bin');
    const ran = join(project, 'ran');
    mkdirSync(bin, { recursive: true });
    for (const name of ['east-c', 'east-node']) {
      writeFileSync(join(bin, name), `#!/bin/sh\necho ${name} >> ${JSON.stringify(ran)}\necho "Error: the project's own ${name}" >&2\nexit 3\n`, { mode: 0o755 });
    }
    const cwd = process.cwd();
    process.chdir(project);
    try {
      await body(ran);
    } finally {
      process.chdir(cwd);
    }
  }

  it('declares its mutations and its indexes on east-c, naming no platform, when they name no runner', async () => {
    await deploy();
    const resolved = await resolveRecord(storage, repo, 'main', 'rows');
    assert.ok(resolved !== null);
    const mutation = decodeMutationObject(await storage.objects.read(repo, resolved.mutations.get('patch')!));
    const index = decodeRecordIndexObject(await storage.objects.read(repo, resolved.indexes.get('rows_by_owner')!));
    assert.ok(sameRunner(mutation.runner, EAST_C), 'the mutation runs on east-c, naming no platform');
    assert.ok(sameRunner(index.runner, EAST_C), 'and so does the index');
  });

  it('runs them on e3\'s own east-c, whatever the project has installed', {
    skip: process.platform === 'win32' ? 'the project\'s runners here are POSIX shell scripts' : false,
  }, async () => {
    await inProjectOfBrokenRunners(async (ran) => {
      await deploy();
      for (const n of [4, 7]) {
        const outcome = await write(n);
        assert.strictEqual(outcome.kind, 'committed', JSON.stringify(outcome));
      }
      assert.ok(!existsSync(ran), 'the project\'s own runners were never run');
    });
  });

  it('fails a write where there is no east-c, saying why, and commits the same write once there is', async () => {
    await deploy();
    const missing = join(tempDir, 'no-such-east-c');
    const failed = await withEnv({ EAST_C_BINARY: missing }, () => write(4));
    assert.deepStrictEqual(failed, {
      kind: 'failed', exitCode: -1, stderr: `Error: e3 cannot run east-c: EAST_C_BINARY names ${missing}, which is no file\n`,
    });
    const outcome = await write(4);
    assert.strictEqual(outcome.kind, 'committed', JSON.stringify(outcome));
  });

  // Who sends a write tells by the code whether its program refused the change (1) or the machine ended it, which says
  // nothing of the change (e3-ui's `changeRefused`)
  it('fails a write whose east-c the machine ends, as it does one that runs out of memory, with no exit code of a program\'s: -1, and the signal in its words; and commits the same write after', {
    skip: process.platform === 'win32' ? 'Windows has no signals: a process ended from elsewhere leaves only its exit code' : false,
  }, async () => {
    await deploy();
    const ended = join(tempDir, 'east-c-ended');
    writeFileSync(ended, '#!/bin/sh\nkill -9 $$\n', { mode: 0o755 });
    const failed = await withEnv({ EAST_C_BINARY: ended }, () => write(4));
    assert.ok(failed.kind === 'failed', JSON.stringify(failed));
    assert.deepStrictEqual([failed.exitCode, failed.stderr.includes('e3: runner killed by SIGKILL')], [-1, true], failed.stderr);
    const outcome = await write(4);
    assert.strictEqual(outcome.kind, 'committed', JSON.stringify(outcome));
  });

  it('runs a task on e3\'s own east-c too, and one that names a library package on the project\'s', {
    skip: process.platform === 'win32' ? 'the project\'s runners here are POSIX shell scripts' : false,
  }, async () => {
    const on = async (name: string, runsOn: Runner): Promise<string> => {
      const task = e3.task(name, [e3.input(`${name}_n`, IntegerType)], East.function([IntegerType], IntegerType, ($, n) => n.add(1n)), { runner: runsOn });
      const zip = join(tempDir, `${name}.zip`);
      await e3.export(e3.package(name, '1.0.0', task), zip);
      await packageImport(storage, repo, zip);
      return (await packageRead(storage, repo, name, '1.0.0')).tasks.get(name)!;
    };
    const plain = await on('plain', { runtime: 'east-c', platforms: ['east-c-std'] });
    const library = await on('library', { runtime: 'east-c', platforms: ['east-c-std', 'east-c-datascience'] });
    const input = await datasetWrite(storage, repo, 1n, IntegerType);
    await inProjectOfBrokenRunners(async (ran) => {
      const own = await runner.execute(storage, plain, [input]);
      assert.strictEqual(own.state, 'success', JSON.stringify(own));
      assert.strictEqual(own.outputHash, await datasetWrite(storage, repo, 2n, IntegerType));
      assert.ok(!existsSync(ran));

      const projects = await runner.execute(storage, library, [input]);
      assert.strictEqual(projects.state, 'failed', JSON.stringify(projects));
      assert.strictEqual(projects.exitCode, 3);
      assert.match(projects.error ?? '', /Error: the project's own east-c$/, 'and its failure is the task\'s: no other runs it');
    });
  });
});
