/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The ONE place cross-version behaviour is asserted, deliberately: of beast2, and
 * of the runner protocol's one exception to lockstep, the tasks and calls of a
 * project whose own runners are of an earlier release than e3.
 *
 * `environment-e2e.spec.ts` used to assert this by accident: it scaffolds a
 * project pinned to the workspace version, which — because the release workflow
 * pushes the bump to `main` — is always the version already published. So the
 * environment it materialized ran the *previous release's* runtime, and six
 * tests silently became a gate on "the N-1 release can read what this tree
 * writes". That is a contract the platform explicitly declines to offer
 * ("none — lockstep upgrade"), and gating on it taxes every wire change by a release while hiding the real
 * defect, that the suite never exercised the code under review at all.
 *
 * So that suite now materializes THIS tree's runtime (see `localStack.ts`), and
 * the cross-version question lives here, stated honestly:
 *
 *  1. The local decoder reads every container version this build claims to
 *     accept. ALWAYS — this is the direction lockstep actually promises: a
 *     user's blobs at rest must keep decoding after an upgrade.
 *  2. The released runtime reads v4. ALWAYS — v4 is released, so it must stay
 *     readable by anything that ever shipped.
 *  3. The released runtime does not read a container NEWER than this tree
 *     writes. ALWAYS — an anti-rot guard, so the skip below can only fire when
 *     the tree is genuinely ahead, never when it has regressed behind a release.
 *  4. The released runtime reads what this tree writes by default — but only
 *     when it is capable of that version. Otherwise this SKIPS with a message
 *     naming the versions involved. It self-heals with no edit the cycle after
 *     a release ships the new reader.
 *
 * The exception (`docs/conventions/WIRE_MIGRATION.md`, *Frozen wires*): a task or
 * a call goes on, with the same result, on its project's own runner of any
 * release after 1.0.147, up to e3's own. What a unit says is held by the bytes
 * East's `runner_protocol.spec.ts` keeps; what it means only a published runner
 * shows. So a small package of a published release (`releasedPackage.ts`) runs
 * here under this tree's e3, on the east-node and the east-c of that release: the
 * first after 1.0.147, and the last. East-py is promised too, and reads a unit
 * with east-c's code. Once such a release is out that suite never skips: npm's
 * list that cannot be read, or an install that fails, fails.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  ArrayType, BEAST2_READ_VERSIONS, BEAST2_WRITE_VERSION, DictType,
  East, IntegerType, SetType, SortedMap, SortedSet, StringType,
  compareFor, decodeBeast2For, decodeEastIR, encodeBeast2For, encodeEastIR, equalFor, variant,
  type EastType,
} from '@elaraai/east';
import {
  LocalStorage, LocalTaskRunner,
  dataflowExecute, functionCallUnkept, packageImport, readDatasetWhole, repoInit,
  workspaceCreate, workspaceDeploy, workspaceGetDatasetHash, workspaceSetDataset,
  type StorageBackend, type TaskExecutionResult,
} from '@elaraai/e3-core';
import { runnerFile } from '@elaraai/e3-core/test';
import { compareReleases } from '@elaraai/e3-types';
import { createTestDir, removeTestDir } from './helpers.js';
import { startNpmStack, stopLocalStack } from './localStack.js';

const WORKSPACE_LIBS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');

/** The lockstep version the scaffold pins, i.e. what is on npm/PyPI today. */
const RELEASED_VERSION = (JSON.parse(
  readFileSync(join(WORKSPACE_LIBS, 'east', 'package.json'), 'utf-8'),
) as { version: string }).version;

/** A trivial program — the subject is the container, not the IR. */
function sampleIr() {
  return East.function([IntegerType], IntegerType, ($, x) => x.multiply(3n)).toIR();
}

function run(command: string, args: string[], cwd: string): string {
  return execFileSync(command, args, {
    cwd, encoding: 'utf-8', stdio: 'pipe',
    shell: process.platform === 'win32',
    maxBuffer: 64 * 1024 * 1024,
  });
}

// ===========================================================================
// The local runtime reads everything it claims to
// ===========================================================================

describe('beast2 wire versions — this build', () => {
  it('decodes every container version in BEAST2_READ_VERSIONS', () => {
    const ir = sampleIr();
    for (const version of BEAST2_READ_VERSIONS) {
      const bytes = encodeEastIR(ir, { version });
      assert.equal(bytes[7], version, `v${version} magic byte`);
      const decoded = decodeEastIR(bytes);
      assert.equal(decoded.compile([])(14n), 42n, `v${version} round-trips and runs`);
    }
  });

  it('writes BEAST2_WRITE_VERSION by default', () => {
    assert.equal(encodeEastIR(sampleIr())[7], BEAST2_WRITE_VERSION);
  });
});

// ===========================================================================
// The released runtime, probed rather than assumed
// ===========================================================================

describe('beast2 wire versions — the released @elaraai/east', () => {
  let workDir: string | undefined;
  let releasedMax: number | undefined;
  let unavailable: string | undefined;

  before(() => {
    try {
      workDir = mkdtempSync(join(tmpdir(), 'e3-released-compat-'));
      writeFileSync(join(workDir, 'package.json'),
        JSON.stringify({ name: 'compat-probe', private: true, type: 'module' }), 'utf-8');
      run('npm', ['install', '--no-audit', '--no-fund', '--no-save',
        `@elaraai/east@${RELEASED_VERSION}`], workDir);
      // Probe, do not assume: ask the released decoder which versions it takes.
      const probe = join(workDir, 'probe.mjs');
      writeFileSync(probe, `
        import { decodeEastIR } from '@elaraai/east';
        const versions = JSON.parse(process.argv[2]);
        const ok = [];
        for (const [version, hex] of versions) {
          try { decodeEastIR(Buffer.from(hex, 'hex')); ok.push(version); } catch { /* unsupported */ }
        }
        process.stdout.write(JSON.stringify(ok));
      `, 'utf-8');
      const ir = sampleIr();
      const candidates = BEAST2_READ_VERSIONS.map(v =>
        [v, Buffer.from(encodeEastIR(ir, { version: v })).toString('hex')]);
      const accepted = JSON.parse(
        run(process.execPath, [probe, JSON.stringify(candidates)], workDir),
      ) as number[];
      releasedMax = accepted.length > 0 ? Math.max(...accepted) : 0;
    } catch (error) {
      // No network, or the version is not published yet. Skip loudly, do not
      // silently pass — this suite exists to be honest about compatibility.
      unavailable = `could not install @elaraai/east@${RELEASED_VERSION}: ${(error as Error).message.split('\n')[0]}`;
    }
  });

  it('reads the v4 container (released, therefore readable forever)', (t) => {
    if (unavailable) return t.skip(unavailable);
    assert.ok(releasedMax !== undefined && releasedMax >= 4,
      `the released runtime must still read v4; it accepted up to v${releasedMax}`);
  });

  it('does not read a container newer than this tree writes', (t) => {
    if (unavailable) return t.skip(unavailable);
    assert.ok(releasedMax! <= BEAST2_WRITE_VERSION,
      `released @elaraai/east@${RELEASED_VERSION} reads up to v${releasedMax}, but this tree ` +
      `writes v${BEAST2_WRITE_VERSION} — the tree is BEHIND the release, not ahead`);
  });

  it('reads what this tree writes by default', (t) => {
    if (unavailable) return t.skip(unavailable);
    if (releasedMax! < BEAST2_WRITE_VERSION) {
      return t.skip(
        `@elaraai/east@${RELEASED_VERSION} reads up to container v${releasedMax}, but this tree ` +
        `writes v${BEAST2_WRITE_VERSION}. Expected while a container bump is unreleased: the ` +
        `stance is lockstep (docs/conventions/BEAST2_WIRE_VERSION.md), so an older reader is not ` +
        `promised new bytes. This unskips itself once v${BEAST2_WRITE_VERSION} ships.`,
      );
    }
    assert.equal(releasedMax, BEAST2_WRITE_VERSION);
  });

  after(() => {
    if (workDir) rmSync(workDir, { recursive: true, force: true });
  });
});

// ===========================================================================
// Tasks and calls on a published release's own runners, under this e3
// ===========================================================================

/** The last release whose runners are promised nothing. A bump of
 *  `BEAST2_WRITE_VERSION` ends the promise for each release that does not read
 *  what it writes, and this is then the last of those. */
const UNPROMISED = '1.0.146';

// For one run of CI: this tree's own packages, under its own version, from the stand-in registry
process.env['npm_config_@elaraai:registry'] = await startNpmStack();

/** The releases to run: the first whose runners are promised to go on, and the
 *  last, which are one while there is only one, or while npm's list has none
 *  of them yet; and none before there is one. */
function promisedReleases(): string[] {
  if (compareReleases(RELEASED_VERSION, UNPROMISED) <= 0) return [];
  const listed = JSON.parse(run('npm', ['view', '@elaraai/e3', 'versions', '--json'], tmpdir())) as string | string[];
  const [first = RELEASED_VERSION] = [listed].flat()
    .filter((release) => !release.includes('-') && compareReleases(release, UNPROMISED) > 0)
    .sort(compareReleases);
  return [...new Set([first, RELEASED_VERSION])];
}

/** Read as the file loads: what throws in the body of a `describe` fails no run. */
const PROMISED = promisedReleases();

/** `count` integers, each of `0` to `count - 1` once, in an order of their own. */
const scattered = (count: number): bigint[] => Array.from({ length: count }, (_, i) => BigInt((i * 7919) % count));

const ROWS = scattered(10_000);
/** More than one sorted run holds, which a runner closes at 131,072. */
const MANY = scattered(200_000);
const SumsType = DictType(IntegerType, IntegerType);

/** What the values emitted at each key add up to. */
function sums(emitted: Iterable<readonly [bigint, bigint]>): Map<bigint, bigint> {
  const held = new SortedMap<bigint, bigint>([], compareFor(IntegerType));
  for (const [key, value] of emitted) held.set(key, (held.get(key) ?? 0n) + value);
  return held;
}

/** What each task of the package makes on either runner: its output's type, and its value. */
const OUTPUTS: Readonly<Record<string, readonly [EastType, unknown]>> = {
  value: [IntegerType, 10_000n],
  array: [ArrayType(IntegerType), ROWS],
  set: [SetType(IntegerType), new SortedSet(MANY, compareFor(IntegerType))],
  dict: [SumsType, sums(ROWS.map((row) => [row % 100n, row]))],
  empty: [SumsType, sums([])],
  fold: [IntegerType, 49_995_000n],
  split: [SumsType, sums(ROWS.flatMap((row) => [[row, 1n], [row + 10_000n, 2n], [row + 20_000n, 3n], [row / 2n, 10n]] as const))],
  loop: [IntegerType, 106n],
};

describe('a project whose own runners are of a published release, under this e3', {
  skip: PROMISED.length > 0 ? false : `the last release is ${RELEASED_VERSION}, and those after ${UNPROMISED} are promised`,
}, () => {
  after(stopLocalStack);
  for (const release of PROMISED) {
    describe(`of ${release}`, () => {
      const home = process.cwd();
      const named = process.env['EAST_C_BINARY'];
      let project: string;
      let away: string;
      let repo: string;
      let storage: StorageBackend;
      let runner: LocalTaskRunner;

      before(async () => {
        project = createTestDir();
        away = createTestDir();
        for (const dir of [project, away]) mkdirSync(dir);
        writeFileSync(join(project, 'package.json'), JSON.stringify({
          name: 'project', version: '1.0.0', private: true, type: 'module', exports: { './platform': './platform.js', './package.json': './package.json' },
        }));
        writeFileSync(join(project, 'platform.js'), [
          "import { East, IntegerType } from '@elaraai/east';",
          "export default [East.platform('project.double', [IntegerType], IntegerType).implement((n) => n * 2n)];",
          '',
        ].join('\n'));
        run('npm', ['install', '--no-audit', '--no-fund', '--no-save',
          ...['east', 'e3', 'east-node-cli', 'east-node-std', 'east-c-cli'].map((name) => `@elaraai/${name}@${release}`)], project);
        copyFileSync(join(import.meta.dirname, 'releasedPackage.js'), join(project, 'releasedPackage.js'));
        const zip = join(away, 'small.zip');
        run('node', ['releasedPackage.js', zip], project);

        // e3 finds a project's east-node from where e3 is run, and has an
        // east-c of its own, so the project's is named to it
        process.chdir(project);
        const { eastCBinary } = await import(pathToFileURL(join(project, 'node_modules', '@elaraai', 'east-c-cli', 'bin', 'binary.mjs')).href) as { eastCBinary: () => string };
        process.env['EAST_C_BINARY'] = eastCBinary();
        process.env['E3_TEST_PIECE_BYTES'] = '4096';
        repo = join(away, 'repo');
        repoInit(repo);
        runner = new LocalTaskRunner(repo);
        // Any other would be this tree's, on which everything here passes
        for (const runtime of ['east-node', 'east-c'] as const) {
          const file = runnerFile(runtime, repo);
          assert.ok(file !== null && realpathSync.native(file).startsWith(realpathSync.native(project) + sep),
            `e3 runs ${release}'s own ${runtime}, which is in the project, and not ${file}`);
        }

        // A store whose objects are downloaded, as a server's are, so a runner
        // asks for the segments it reads as well as reading them
        const local = new LocalStorage();
        storage = Object.create(local, {
          objects: { value: Object.create(local.objects, { placement: { value: 'download' } }) },
        }) as StorageBackend;
        await packageImport(storage, repo, zip);
        await workspaceCreate(storage, repo, 'dev');
        await workspaceDeploy(storage, repo, 'dev', 'small', '1.0.0');
        for (const [name, value] of [['rows', ROWS], ['many', MANY]] as const) {
          await workspaceSetDataset(storage, repo, 'dev', [variant('field', 'inputs'), variant('field', name)], value, ArrayType(IntegerType));
        }
      });
      after(() => {
        process.chdir(home);
        delete process.env['E3_TEST_PIECE_BYTES'];
        if (named === undefined) delete process.env['EAST_C_BINARY'];
        else process.env['EAST_C_BINARY'] = named;
        for (const dir of [project, away]) removeTestDir(dir);
      });

      /** Runs a task by itself, since a run starts nothing more once one has failed. */
      const ran = async (name: string): Promise<TaskExecutionResult> => {
        const { tasks } = await dataflowExecute(storage, repo, 'dev', { runner, filter: name });
        const task = tasks.find((each) => each.name === name);
        assert.ok(task !== undefined, `${name} ran`);
        return task;
      };
      const makes = async (name: string, [type, expected]: readonly [EastType, unknown]): Promise<void> => {
        const task = await ran(name);
        assert.equal(task.state, 'success', task.error);
        const { hash } = await workspaceGetDatasetHash(storage, repo, 'dev', [variant('field', 'tasks'), variant('field', name), variant('field', 'output')]);
        const made: unknown = decodeBeast2For(type)(await readDatasetWhole(storage, repo, hash!));
        assert.ok(equalFor(type)(made, expected), 'its output is what its program makes');
      };

      for (const on of ['node', 'c']) {
        for (const [kind, output] of Object.entries(OUTPUTS)) {
          it(`east-${on}: ${kind}`, () => makes(`${on}_${kind}`, output));
        }
        it(`east-${on}: a program that fails, in its own words`, async () => {
          const task = await ran(`${on}_fails`);
          assert.deepEqual([task.state, task.exitCode], ['failed', 1], task.error);
          assert.match(task.error ?? '', /there is no stock for 3/);
        });
        it(`east-${on}: a call`, async () => {
          const { outcome, stderr } = await functionCallUnkept(storage, runner, repo, 'dev', `${on}_call`, {
            args: [variant('value', encodeBeast2For(ArrayType(IntegerType))([1n, 2n])), variant('value', encodeBeast2For(StringType)('kg'))], drafts: [],
          }, { limits: { timeoutMs: 60_000, maxResultBytes: 1 << 20, maxLogBytes: 1 << 16 } });
          assert.ok(outcome.type === 'success', stderr);
          assert.deepEqual(decodeBeast2For(ArrayType(StringType))(outcome.value.value), ['1 kg', '2 kg']);
        });
      }
      it('east-node: a call of the project\'s own platform function', () => makes('node_own', [IntegerType, 200n]));
    });
  }
});
