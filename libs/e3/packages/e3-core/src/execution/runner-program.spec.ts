/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Where e3 finds a stock runner's program (`runner-program.ts`): each place
 * east-c is looked for, in its order, what is said where there is none, what
 * is said of one that did not start, started directly or through the shell
 * that enters its cgroup, and what of one that may be of another release.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { variant } from '@elaraai/east';
import { eastCBinary } from '@elaraai/east-c-cli/binary';
import { E3_RELEASE } from '@elaraai/e3-types';
import { RunnerNotFoundError } from '../errors.js';
import { createTempDir, removeTempDir, withEnv } from '../test-helpers.js';
import { findOnPath, runnerPath, spawnAndCapture } from './processExec.js';
import { otherRelease, runnerProgram, startFailure, type RunnerSearch } from './runner-program.js';
import type { StockRunner } from './units.js';

const windows = process.platform === 'win32';
const eastC = (...platforms: string[]): StockRunner => variant('east_c', { platforms, decode: variant('lazy', null) });

describe('where a stock runner\'s program is', () => {
  let dir: string;

  beforeEach(() => {
    dir = createTempDir();
  });
  afterEach(() => {
    removeTempDir(dir);
  });

  /** Writes a command into a directory of the test's, and answers the directory. */
  function holding(name: string, command: string): string {
    const bin = join(dir, name);
    mkdirSync(bin, { recursive: true });
    if (windows) writeFileSync(join(bin, `${command}.cmd`), '@exit /b 0\r\n');
    else writeFileSync(join(bin, command), '#!/bin/sh\n', { mode: 0o755 });
    return bin;
  }

  /** A search of a `PATH` of these directories alone, and node's own. */
  const on = (...bins: string[]): RunnerSearch => ({ env: { PATH: bins.join(delimiter) } });

  /** Where the program a search gives is, as its spawn finds it. */
  const found = (runner: StockRunner, search: RunnerSearch): string => {
    const program = runnerProgram(runner, search);
    return dirname(findOnPath(program, runnerPath(search)) ?? program);
  };

  /** What a search that finds none says. */
  const refused = (runner: StockRunner, search: RunnerSearch): string => {
    try {
      return assert.fail(`found ${runnerProgram(runner, search)}`);
    } catch (err) {
      if (!(err instanceof RunnerNotFoundError)) throw err;
      return err.message;
    }
  };

  it('is e3\'s own east-c for one that names no platform, or the one in the binary, whatever is on the PATH', () => {
    const project = holding('project', 'east-c');
    for (const runner of [eastC(), eastC('east-c-std')]) {
      assert.equal(runnerProgram(runner, on(project)), eastCBinary());
      assert.equal(runnerProgram(runner, on()), eastCBinary());
    }
    assert.ok(statSync(eastCBinary()).isFile(), 'a program, which starts with no launcher');
  });

  it('is the project\'s east-c for one that names a library or a package of the project\'s, and e3\'s own where the project has none', () => {
    const project = holding('project', 'east-c');
    for (const runner of [eastC('east-c-datascience'), eastC('east-c-std', 'our-package')]) {
      assert.equal(found(runner, on(project)), project);
      assert.equal(runnerProgram(runner, on()), eastCBinary());
    }
  });

  it('is the file EAST_C_BINARY names before either, in the environment the runner is given', async () => {
    const project = holding('project', 'east-c');
    const mine = join(dir, 'my-east-c');
    writeFileSync(mine, '');
    for (const runner of [eastC(), eastC('east-c-datascience')]) {
      assert.equal(runnerProgram(runner, { env: { PATH: project, EAST_C_BINARY: mine } }), mine);
    }
    await withEnv({ EAST_C_BINARY: mine }, async () => {
      assert.equal(runnerProgram(eastC(), {}), mine, 'this process\'s environment, where the runner is given none');
      assert.equal(runnerProgram(eastC(), on()), eastCBinary(), 'and not where it is');
    });
    assert.equal(runnerProgram(eastC(), { env: { PATH: '', EAST_C_BINARY: '' } }), eastCBinary(), 'an empty one names none');
    assert.equal(refused(eastC(), { env: { PATH: project, EAST_C_BINARY: dir } }),
      `e3 cannot run east-c: EAST_C_BINARY names ${dir}, which is no file`);
  });

  it('is the task\'s environment\'s before all of them, and only where that holds one', () => {
    const project = holding('project', 'east-c');
    const environment = holding('environment', 'east-c');
    const mine = join(dir, 'my-east-c');
    writeFileSync(mine, '');
    const env = { PATH: project, EAST_C_BINARY: mine };
    for (const runner of [eastC(), eastC('east-c-datascience')]) {
      assert.equal(found(runner, { env, extraBins: [environment] }), environment);
      assert.equal(runnerProgram(runner, { env, extraBins: [holding('python', 'east-py')] }), mine);
    }
  });

  it('is never one that lies in the directory e3 is run from, for a task that has no environment', () => {
    const mine = join(dir, 'my-east-c');
    writeFileSync(mine, '');
    const before = process.cwd();
    process.chdir(holding('here', 'east-c'));
    try {
      for (const extraBins of [undefined, []]) {
        assert.equal(runnerProgram(eastC(), { ...on(), extraBins }), eastCBinary());
        assert.equal(runnerProgram(eastC(), { env: { PATH: '', EAST_C_BINARY: mine }, extraBins }), mine);
      }
    } finally {
      process.chdir(before);
    }
  });

  it('is east-node and east-py by name, found on the PATH, and refused with what to install where they are not', () => {
    const project = holding('project', 'east-node');
    holding('project', 'east-py');
    for (const [type, command, install] of [
      ['east_node', 'east-node', `npm install @elaraai/east-node-cli@${E3_RELEASE}`],
      ['east_py', 'east-py', 'uv add elaraai-east-py-cli'],
    ] as const) {
      const runner = variant(type, { platforms: [], decode: variant('lazy', null) }) as StockRunner;
      assert.equal(runnerProgram(runner, on(project)), command);
      // Node's own directory is always on the PATH, and may hold either
      if (findOnPath(command, dirname(process.execPath)) !== null) continue;
      assert.equal(refused(runner, on()), `e3 cannot run ${command}: it is not installed here. Install it in the project: ${install}`);
    }
  });
});

describe('what is said of a runner that may be of another release', () => {
  const todo = `Lock the project's East at ${E3_RELEASE} and install it, or name another runner where you named this one. Export the package again if the task has an environment.`;

  it('is what to do, where it could not read its unit, or left a result that does not read', () => {
    for (const unread of [false, true]) {
      assert.equal(otherRelease('east-node', 2, unread), `If it could not read its unit, east-node is of a release that e3 ${E3_RELEASE} does not run. ${todo}`);
    }
    for (const exitCode of [0, 1, 4]) {
      assert.equal(otherRelease('east-node', exitCode, true), `east-node wrote a result that e3 ${E3_RELEASE} does not read: it is of another release. ${todo}`);
    }
  });

  it('is nothing where it ended as a unit ends, and as one that crashed does', () => {
    for (const exitCode of [0, 1, 4]) assert.equal(otherRelease('east-node', exitCode, false), null, `exit ${exitCode}, and no result`);
    for (const exitCode of [3, 139, null]) assert.equal(otherRelease('east-node', exitCode, true), null, `exit ${exitCode}`);
  });

  it('is nothing of the east-c that came with e3, and what to do of any other', () => {
    for (const [exitCode, unread] of [[2, false], [1, true]] as const) {
      assert.equal(otherRelease(eastCBinary(), exitCode, unread), null);
      assert.ok(otherRelease('east-c', exitCode, unread)?.endsWith(todo));
    }
  });
});

describe('why a runner did not start', () => {
  let dir: string;

  beforeEach(() => {
    dir = createTempDir();
  });
  afterEach(() => {
    removeTempDir(dir);
  });

  it('is nothing for one that did, however it ended', async () => {
    for (const script of ['process.exit(0)', 'process.exit(2)', ...(windows ? [] : ['process.kill(process.pid, "SIGKILL")'])]) {
      assert.equal(startFailure(process.execPath, await spawnAndCapture([process.execPath, '-e', script], dir)), null, script);
    }
  });

  /** How a program ends started as e3 starts a runner: directly, and through
   *  the shell that enters its cgroup. */
  const started = async (program: string): Promise<string[]> => {
    const said: string[] = [];
    for (const args of [[program, 'exec'], ['/bin/sh', '-c', 'exec "$@"', 'cgroup', program, 'exec']]) {
      const why = startFailure(program, await spawnAndCapture(args, dir));
      assert.ok(why !== null, args.join(' '));
      said.push(why);
    }
    return said;
  };

  it('is what the system said of a program that cannot be run', { skip: windows ? 'cgroups, and modes, are POSIX\'s' : false }, async () => {
    const program = join(dir, 'east-c');
    writeFileSync(program, 'no program', { mode: 0o644 });
    for (const why of await started(program)) {
      assert.ok(why.startsWith(`e3 cannot start ${program}. `), why);
      assert.match(why, /EACCES|[Pp]ermission denied/);
    }
  });

  it('says that the loader is what is missing, of a program that is there', { skip: process.platform === 'linux' ? false : 'a missing loader is Linux\'s' }, async () => {
    // e3's own east-c, asking for a loader no machine has
    const binary = readFileSync(eastCBinary());
    const loader = binary.indexOf('/ld-linux-');
    assert.ok(loader >= 0, 'the binary names its loader');
    binary.write('/no-linux-', loader, 'latin1');
    const program = join(dir, 'east-c');
    writeFileSync(program, binary, { mode: 0o755 });
    for (const why of await started(program)) {
      assert.ok(why.startsWith(`e3 cannot start ${program}, which is there: the loader it needs is not, as on Alpine, which has no glibc. `), why);
    }
  });
});
