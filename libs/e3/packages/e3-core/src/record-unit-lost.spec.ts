/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * What a record answers where a runner could not read its unit (#2155), as one
 * of another release cannot: a reindex and a load have failed, in the runner's
 * words, and are no request that was wrong, and a deploy throws them. How the
 * execution itself is recorded is in `execution/unit-lost.spec.ts`.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DictType, StringType, StructType } from '@elaraai/east';
import e3 from '@elaraai/e3';
import { inputsHash } from './executions.js';
import { ShiftsLab } from './record-diff.test-utils.js';
import { recordReindex } from './records.js';
import { createTempDir, removeTempDir, withEnv } from './test-helpers.js';

describe('a record whose runner could not read its unit', {
  skip: process.platform === 'win32' ? 'the east-c here is a POSIX shell script' : false,
}, () => {
  const lab = new ShiftsLab();
  let dir: string;
  /** An east-c that cannot read its unit, for `EAST_C_BINARY` to name. */
  let lost: string;
  before(() => {
    dir = createTempDir();
    lost = join(dir, 'east-c');
    writeFileSync(lost, '#!/bin/sh\necho "Error: the unit is of another type" >&2\nexit 2\n', { mode: 0o755 });
  });
  after(() => removeTempDir(dir));

  const words = 'Error: the unit is of another type';
  const said = `the runner exited 2 without recording how its unit ended\nExit code: 2\nstderr:\n${words}`;

  /** A package of one record of jobs, of its name, with an index of them by press. */
  const jobs = (name: string) => (): ReturnType<typeof e3.package> => e3.package(name, '1.0.0', e3.record(name, DictType(StringType, StructType({ press: StringType })), {
    initial: new Map([[name, { press: 'P1' }]]),
    indexes: (index) => ({ by_press: index.on(['press']) }),
  }));

  it('fails a reindex, in the runner\'s words', async () => {
    await lab.deployed('reindexed', 'jobs', jobs('jobs'));
    const outcome = await withEnv({ EAST_C_BINARY: lost }, () =>
      recordReindex(lab.storage, lab.runner, lab.repo, 'reindexed', 'jobs', { actor: 'test:lost' }));
    assert.deepEqual(outcome, { kind: 'failed', exitCode: -1, stderr: `building index 'by_press': ${said}` });
  });

  it('fails a load whose merge of every source\'s totals ends so, in the runner\'s words, naming the merge\'s execution', async () => {
    const ws = await lab.workspace();
    const held = await lab.refOf(ws, 'shifts');
    // Its program, the rows compared, a build an index, and the totals of every source summed
    const { outcome, ran } = await withEnv({ EAST_C_BINARY: undefined }, () => lab.load(ws, 'erp', lab.everyRow(900), {
      before: (at) => {
        if (at === 6) process.env.EAST_C_BINARY = lost;
        return Promise.resolve();
      },
    }));
    assert.equal(ran.length, 6);
    const { taskHash, inputs, result } = ran[5]!;
    assert.deepEqual(outcome, {
      kind: 'failed', exitCode: -1, stderr: `merging summary index: ${words}\n`,
      taskHash, inputsHash: inputsHash([...inputs]), executionId: result.executionId,
    });
    assert.deepEqual(await lab.refOf(ws, 'shifts'), held, 'the record is as it was');
  });

  it('has a deploy that builds an index throw the runner\'s words', async () => {
    await assert.rejects(withEnv({ EAST_C_BINARY: lost }, () => lab.deployed('built', 'presses', jobs('presses'))),
      new Error(`building the indexes of record 'records/presses' failed: building index 'by_press': ${said}`));
  });
});
