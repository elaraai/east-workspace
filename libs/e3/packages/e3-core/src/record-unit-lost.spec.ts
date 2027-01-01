/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * What a record answers where a launch of it ended in an error, and not in a
 * failure of its program's (#2155): a runner that could not read its unit, as
 * one of another release cannot; one that ended and said nothing of its unit;
 * and a store that would not take what the launch wrote. A Save, a load, its
 * merge of totals and a reindex have failed, and are no request that was
 * wrong, and a deploy throws. Each says why first, and then what else the
 * launch's log holds. How the execution itself is recorded is in
 * `execution/unit-lost.spec.ts`.
 */

import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DictType, PatchType, StringType, StructType, encodeBeast2For, variant } from '@elaraai/east';
import e3 from '@elaraai/e3';
import { inputsHash } from './executions.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import { otherRelease } from './execution/runner-program.js';
import { ShiftsLab } from './record-diff.test-utils.js';
import { recordMutate, recordReindex, type RecordMutateLimits } from './records.js';
import { LocalStorage } from './storage/local/index.js';
import type { StorageBackend } from './storage/interfaces.js';
import { createTempDir, removeTempDir, withEnv } from './test-helpers.js';

const JobsType = DictType(StringType, StructType({ press: StringType }));

/** This machine's runner, which leaves what its launches write in another store
 *  than its caller's, where it is given one. */
class RunnerInto extends LocalTaskRunner {
  into: StorageBackend | undefined;

  override execute(...[storage, ...rest]: Parameters<LocalTaskRunner['execute']>): ReturnType<LocalTaskRunner['execute']> {
    return super.execute(this.into ?? storage, ...rest);
  }

  override executeMutation(...[storage, ...rest]: Parameters<LocalTaskRunner['executeMutation']>): ReturnType<LocalTaskRunner['executeMutation']> {
    return super.executeMutation(this.into ?? storage, ...rest);
  }
}

describe('a record whose launch ended in an error', {
  skip: process.platform === 'win32' ? 'the east-c here is a POSIX shell script' : false,
}, () => {
  const lab = new ShiftsLab();
  let dir: string;
  let runner: RunnerInto;
  /** A workspace of shifts, whose loads here change nothing it holds. */
  let ws: string;
  before(async () => {
    dir = createTempDir();
    lab.runner = runner = new RunnerInto(lab.repo);
    ws = await lab.workspace();
    await lab.deployed('jobs', 'jobs', jobs('jobs'));
  });
  afterEach(() => { runner.into = undefined; });
  after(() => removeTempDir(dir));

  /** An east-c that does what a shell script does, for `EAST_C_BINARY` to name. */
  const eastC = (name: string, script: string): string => {
    const file = join(dir, name);
    writeFileSync(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    return file;
  };
  /** One that cannot read its unit. */
  const lost = (): string => eastC('lost', `echo "${words}" >&2; exit 2`);
  const words = 'Error: beast2: cannot decode a blob of type';
  /** What is said of it: its words, and what to do about a runner of another release. */
  const said = (): string => `the runner exited 2 without recording how its unit ended\nExit code: 2\nstderr:\n${words}\n${otherRelease(join(dir, 'lost'), 2, false)}`;

  /** A package of one record of jobs, of its name, with an index of them by press. */
  const jobs = (name: string) => (): ReturnType<typeof e3.package> => e3.package(name, '1.0.0', e3.record(name, JobsType, {
    initial: new Map([[name, { press: 'P1' }]]),
    indexes: (index) => ({ by_press: index.on(['press']) }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
  }));

  /** Saves one more job. */
  const save = (limits?: RecordMutateLimits): ReturnType<typeof recordMutate> => {
    const added = encodeBeast2For(PatchType(JobsType))(variant('patch', new Map([['added', variant('insert', { press: 'P2' })]])));
    return recordMutate(lab.storage, runner, lab.repo, 'jobs', 'jobs', 'patch', [added], { actor: 'test:lost', ...(limits !== undefined && { limits }) });
  };

  /** What goes wrong with every launch from here on, and what each then says: why,
   *  and what e3 noted in its log, which names what a launch with a patch ran
   *  over, or how long it took. */
  const wrongs: readonly { readonly what: string; readonly begin: () => void; readonly says: () => string }[] = [
    {
      what: 'whose store refuses what it wrote',
      begin: () => {
        const full = new LocalStorage(dirname(lab.repo));
        const refuse = (): Promise<never> => Promise.reject(new Error('ENOSPC: no space left on device'));
        Object.assign(full.objects, { write: refuse, writeMany: refuse, writeStream: refuse, adoptFile: refuse });
        runner.into = full;
      },
      says: () => 'Failed to read output: Error: ENOSPC: no space left on device\ne3: its program took [^\n]*; the patch took [^\n]*',
    },
    {
      what: 'whose runner exits 0 and records nothing',
      begin: () => { process.env.EAST_C_BINARY = eastC('silent', 'echo "a warning" >&2; exit 0'); },
      says: () => 'the runner exited 0 without recording how its unit ended\na warning\ne3: it ran task [^\n]*',
    },
    {
      what: 'whose runner cannot read its unit',
      begin: () => { process.env.EAST_C_BINARY = lost(); },
      says: () => `${said()}\ne3: it ran task [^\n]*`,
    },
  ];
  for (const { what, begin, says } of wrongs) {
    it(`has a Save ${what} say why`, async () => {
      const held = await lab.refOf('jobs', 'jobs');
      const outcome = await withEnv({ EAST_C_BINARY: undefined }, () => {
        begin();
        return save();
      });
      assert.ok(outcome.kind === 'failed' && outcome.exitCode === -1, outcome.kind);
      assert.match(outcome.stderr, new RegExp(`^${says()}$`));
      assert.deepEqual(await lab.refOf('jobs', 'jobs'), held, 'the record is as it was');
    });

    it(`has a load, a launch of its own changes ${what}, say why`, async () => {
      const held = await lab.refOf(ws, 'shifts');
      // Its program, and then a launch a collection it changes
      const { outcome } = await withEnv({ EAST_C_BINARY: undefined }, () => lab.load(ws, 'adds', lab.next('adds').delivery, {
        before: (at) => {
          if (at === 2) begin();
          return Promise.resolve();
        },
      }));
      assert.ok(outcome.kind === 'failed' && outcome.exitCode === -1, outcome.kind);
      assert.match(outcome.stderr, new RegExp(`^applying the changes to '[^']+' of 'shifts\\.adds': ${says()}$`));
      assert.deepEqual(await lab.refOf(ws, 'shifts'), held, 'the record is as it was');
    });

    it(`has a load beaten to its commit, the launch that adds the other's totals ${what}, say why`, async () => {
      // The load's five, a Save of another source landing before the last, and the launch that adds what the Save moved
      const { outcome, ran } = await withEnv({ EAST_C_BINARY: undefined }, () => lab.load(ws, 'adds', lab.next('adds').delivery, {
        before: async (at) => {
          if (at === 5) await lab.save(ws, true);
          if (at === 6) begin();
        },
      }));
      assert.equal(ran.length, 6);
      const { taskHash, inputs, result } = ran[5]!;
      assert.ok(outcome.kind === 'failed' && outcome.exitCode === -1, outcome.kind);
      assert.match(outcome.stderr, new RegExp(`^merging summary index: ${says()}$`));
      assert.deepEqual([outcome.taskHash, outcome.inputsHash, outcome.executionId], [taskHash, inputsHash([...inputs]), result.executionId]);
    });
  }

  it('fails a load whose merge of every source\'s totals ends so, saying why, and naming the merge\'s execution', async () => {
    const held = await lab.refOf(ws, 'shifts');
    // Its program, the rows compared, a build an index, and the totals of every source summed
    const { outcome, ran } = await withEnv({ EAST_C_BINARY: undefined }, () => lab.load(ws, 'erp', lab.everyRow(900), {
      before: (at) => {
        if (at === 6) process.env.EAST_C_BINARY = lost();
        return Promise.resolve();
      },
    }));
    assert.equal(ran.length, 6);
    const { taskHash, inputs, result } = ran[5]!;
    assert.deepEqual(outcome, {
      kind: 'failed', exitCode: -1, stderr: `merging summary index: ${said()}`,
      taskHash, inputsHash: inputsHash([...inputs]), executionId: result.executionId,
    });
    assert.deepEqual(await lab.refOf(ws, 'shifts'), held, 'the record is as it was');
  });

  it('says once why e3 stopped a Save, which its log ends with', async () => {
    const outcome = await withEnv({ EAST_C_BINARY: eastC('slow', 'echo "a warning" >&2; sleep 60') }, () => save({ timeoutMs: 1_000, maxLogBytes: 64 * 1024 }));
    assert.deepEqual(outcome, {
      kind: 'timed_out', ms: 1_000, stderr: 'a warning\ne3: cancelled: e3 stopped the runner because the run was aborted\n',
    });
  });

  it('fails a reindex, in the runner\'s words', async () => {
    const outcome = await withEnv({ EAST_C_BINARY: lost() }, () => recordReindex(lab.storage, runner, lab.repo, 'jobs', 'jobs', { actor: 'test:lost' }));
    assert.deepEqual(outcome, { kind: 'failed', exitCode: -1, stderr: `building index 'by_press': ${said()}` });
  });

  it('has a deploy that builds an index throw the runner\'s words', async () => {
    await assert.rejects(withEnv({ EAST_C_BINARY: lost() }, () => lab.deployed('built', 'presses', jobs('presses'))),
      new Error(`building the indexes of record 'records/presses' failed: building index 'by_press': ${said()}`));
  });
});
