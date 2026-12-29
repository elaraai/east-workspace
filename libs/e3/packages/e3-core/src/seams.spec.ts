/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The seams e3-core's shared code goes through.
 *
 * A mechanism another backend needs reaches storage, locks and compute only
 * through the interfaces a backend implements, so a shared module never
 * imports the local backend, nor reaches into the machine's filesystem on a
 * repository's behalf, nor judges a process alive on the host that answers.
 * The modules that may are listed below, each with why; an entry that no
 * longer needs its exception fails too, so the list only shrinks.
 *
 * And the portable entry (`portable.ts`) runs wherever JavaScript does: every
 * module it reaches imports only another of them, East and e3's types, and
 * names none of Node's globals. The walk that says so is `portable-graph.ts`'s,
 * which a portable entry built on this one is held to as well.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { PORTABLE_PACKAGES, portableWalker } from './portable-graph.js';

/** e3-core's sources: the spec runs from `dist/src`. */
const SRC = fileURLToPath(new URL('../../src/', import.meta.url));

/** Every source module, by its path under `src`, forward-slashed. */
function sources(): string[] {
  return (readdirSync(SRC, { recursive: true }) as string[])
    .map((file) => file.split(sep).join('/'))
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts') && !file.endsWith('.d.ts'));
}

/** The module specifiers a source imports, statically or dynamically. */
function imports(file: string): string[] {
  const text = readFileSync(join(SRC, file), 'utf8');
  return [...text.matchAll(/(?:from|import\()\s*'([^']+)'/g)].map((match) => match[1]!);
}

/** Whether a path falls under one of the directories, or is one of the files. */
function within(file: string, places: readonly string[]): boolean {
  return places.some((place) => place.endsWith('/') ? file.startsWith(place) : file === place);
}

/**
 * The local backend and the local runner, which are local by what they are:
 * the modules that run a unit as a process on this machine, build the
 * environment it runs in here, and judge its processes here. The rest of
 * `execution/` — the engine and its drivers, the planners, the runner
 * interface — is shared, and every backend's driver runs it.
 */
const LOCAL = [
  'storage/local/',
  'execution/LocalTaskRunner.ts', 'execution/processExec.ts', 'execution/processHelpers.ts', 'execution/runDetached.ts', 'execution/runner-program.ts',
  'execution/intake.ts', 'execution/units.ts', 'execution/environment.ts', 'execution/environment-build.ts', 'execution/environment-install.ts',
  'execution/environment-target.ts', 'execution/environment-node-tier.ts', 'execution/scratch.ts', 'execution/budget.ts',
  'execution/cgroups.ts', 'execution/memory.ts', 'execution/segment-fetch.ts', 'execution/staged-patch.ts', 'execution/local-orchestrator.ts',
];

/** Test support: it creates local repositories and temporary files for tests. */
const TEST_SUPPORT = [
  'test-helpers.ts', 'contract/', 'execution/environment.test-utils.ts', 'record-diff.test-utils.ts', 'record-edits-over-release.test-utils.ts',
];

/** The modules besides {@link LOCAL} that may import the local backend, and why. */
const LOCAL_IMPORTS: Record<string, string> = {
  'index.ts': 'the package exports the local backend beside the interfaces',
  'storage/index.ts': 'the storage barrel exports the local backend beside the interfaces',
  'dataflow/state-store/FileStateStore.ts': 'the local implementation of the execution state store',
  'transfer/InMemoryTransferBackend.ts': 'the local server\'s transfer backend, which stages in the repository',
};

/** The modules besides {@link LOCAL} that may use the machine's filesystem, and why. */
const FILE_SYSTEM: Record<string, string> = {
  'dataflow/state-store/FileStateStore.ts': 'the local implementation of the execution state store',
  'transfer/InMemoryTransferBackend.ts': 'the local server\'s transfer backend, which stages in the repository',
  'transfer/process-files.ts': 'a zip job given a file reads or writes it on the machine that runs it',
  'package-files.ts': 'an import reads, and an export writes, a zip given as a file on this machine',
  'workspace-files.ts': 'an export writes a zip given as a file, and a deploy reads a `file` source, on this machine',
  'dataset-adopt-file.ts': 'an adoption takes in a file on this machine',
  'delivery-intake-file.ts': 'an intake reads the index of a delivered file on this machine, to cut it into pieces',
  'store-collection-file.ts': 'the store\'s door reads a runner\'s output files on this machine',
  'environment-layer-unpack.ts': 'a rack composes an environment by unpacking its layers into a directory on this machine',
  'storage/in-memory/InMemoryStorage.ts': 'its object store adopts and materializes files on this machine, as the interface asks',
};

/** Whether a specifier names the local backend. */
const isLocalBackend = (specifier: string): boolean => /(^|\/)storage\/local\/|^\.\/local\//.test(specifier);

/** Whether a specifier names the filesystem or the OS. */
const isFileSystem = (specifier: string): boolean => /^(node:)?(fs|fs\/promises|os)$/.test(specifier);

/** Whether a source judges a pid alive, which only the host running the
 *  process can. */
const judgesProcessAlive = (file: string): boolean =>
  /\b(?:isProcessAlive|processExited)\s*\(/.test(readFileSync(join(SRC, file), 'utf8'));

/** The arguments of each call a source makes of the execution cache's probe. */
const probeCalls = (file: string): string[][] =>
  [...readFileSync(join(SRC, file), 'utf8').matchAll(/\bprobeExecutionCache\s*\(([^()]*)\)/g)]
    .map((match) => match[1]!.split(',').map((arg) => arg.trim()).filter((arg) => arg !== ''));

describe('the seams shared code goes through', () => {
  it('no shared module imports the local backend', () => {
    const reaching = sources()
      .filter((file) => !within(file, [...LOCAL, ...TEST_SUPPORT]) && !(file in LOCAL_IMPORTS))
      .filter((file) => imports(file).some(isLocalBackend));
    assert.deepEqual(reaching, [], 'these reach into the local backend: go through the storage interfaces instead');
  });

  it('no shared module uses the machine\'s filesystem on a repository\'s behalf', () => {
    const reaching = sources()
      .filter((file) => !within(file, [...LOCAL, ...TEST_SUPPORT]) && !(file in FILE_SYSTEM))
      .filter((file) => imports(file).some(isFileSystem));
    assert.deepEqual(reaching, [], 'these use the filesystem: go through the storage interfaces, or say why here');
  });

  it('no shared module judges a process alive on the host that answers', () => {
    const judging = sources()
      .filter((file) => !within(file, [...LOCAL, ...TEST_SUPPORT]))
      .filter(judgesProcessAlive);
    assert.deepEqual(judging, [], 'these judge a pid alive where they run: ask the runner (TaskRunner.executionAlive) or the lock service (LockService.isHolderAlive)');
  });

  it('no shared module probes the execution cache without the liveness it was given', () => {
    // Without one the probe judges on the host that runs it, and rewrites a
    // unit still running on another host as interrupted.
    const probing = sources()
      .filter((file) => !within(file, [...LOCAL, ...TEST_SUPPORT]))
      .filter((file) => probeCalls(file).some((args) => args.length < 5));
    assert.deepEqual(probing, [], 'these probe with the local judgement of what still runs: pass the liveness the driver was given (TaskRunner.executionAlive)');
  });

  it('every exception is still one', () => {
    for (const [list, needs] of [[LOCAL_IMPORTS, isLocalBackend], [FILE_SYSTEM, isFileSystem]] as const) {
      for (const file of Object.keys(list)) {
        assert.ok(existsSync(join(SRC, file)), `${file} is gone: remove its exception`);
        assert.ok(imports(file).some(needs), `${file} no longer needs its exception: remove it`);
      }
    }
    for (const place of LOCAL) assert.ok(existsSync(join(SRC, place)), `${place} is gone: remove it from the local modules`);
  });
});

/** The walk the portable entry is held to: its modules may import East and
 *  e3's types. */
const portableGraph = portableWalker(ts, PORTABLE_PACKAGES);

describe('the portable entry', () => {
  /** A graph of modules held in memory, by path. */
  const graph = (modules: Record<string, string>) => (file: string): string | null => modules[file] ?? null;

  it('reaches nothing but its own modules, East and e3\'s types, and names none of Node\'s globals', () => {
    const { modules, faults } = portableGraph('portable.ts', (file) => {
      const path = join(SRC, file);
      return existsSync(path) ? readFileSync(path, 'utf8') : null;
    });
    assert.deepEqual(faults, [], 'these reach beyond the portable modules: move what needs Node to a module of the root entry');
    for (const carried of [
      'dataflow/orchestrator/LocalOrchestrator.ts', 'execution/engine.ts', 'execution/cache.ts', 'store-collection.ts', 'workspaces.ts', 'gc.ts',
      'zip.ts', 'packages.ts', 'transfer/process.ts',
    ]) {
      assert.ok(modules.includes(carried), `the walk reached ${carried}`);
    }
  });

  it('portable verification harness modules (model-check, sim-runner, record-oracle) reach no Node builtins or globals', () => {
    const readSrc = (file: string): string | null => {
      const path = join(SRC, file);
      return existsSync(path) ? readFileSync(path, 'utf8') : null;
    };
    for (const entry of ['verify/model-check.ts', 'verify/sim-runner.ts', 'verify/record-oracle.ts']) {
      const { faults } = portableGraph(entry, readSrc);
      assert.deepEqual(faults, [], `${entry} reached beyond portable modules`);
    }
  });

  it('fails a module that reaches Node, or a package besides East and e3\'s types, however far from the entry', () => {
    const cases: [what: string, modules: Record<string, string>, faults: string[]][] = [
      ['a builtin', { 'entry.ts': "import { readFile } from 'node:fs/promises';" }, ['entry.ts:1 imports node:fs/promises']],
      ['a builtin by its bare name', { 'entry.ts': "import * as fs from 'fs';" }, ['entry.ts:1 imports fs']],
      ['a type-only import', { 'entry.ts': "import type { Writable } from 'node:stream';" }, ['entry.ts:1 imports node:stream']],
      ['a re-export', { 'entry.ts': "export { createHash } from 'node:crypto';" }, ['entry.ts:1 imports node:crypto']],
      ['a dynamic import', { 'entry.ts': "export const load = () => import('node:zlib');" }, ['entry.ts:1 imports node:zlib']],
      ['an import it computes', { 'entry.ts': 'export const load = (name: string) => import(name);' }, ['entry.ts:1 imports a module it computes']],
      ['an import type', { 'entry.ts': "export type Sink = import('node:stream').Writable;" }, ['entry.ts:1 imports node:stream']],
      ['another package', { 'entry.ts': "import yauzl from 'yauzl';" }, ['entry.ts:1 imports yauzl']],
      ['the SDK', { 'entry.ts': "import { readDatasetFileHeader } from '@elaraai/e3';" }, ['entry.ts:1 imports @elaraai/e3']],
      ['a module further on', {
        'entry.ts': "export * from './a.js';",
        'a.ts': "export { b } from './sub/b.js';",
        'sub/b.ts': "import { randomUUID } from 'node:crypto';\nexport const b = randomUUID;",
      }, ['sub/b.ts:1 imports node:crypto']],
      ['a module that is not there', { 'entry.ts': "import './gone.js';" }, ['entry.ts:1 imports ./gone.js, which is no module']],
      ['Buffer', { 'entry.ts': 'export const bytes = (text: string) => Buffer.from(text);' }, ['entry.ts:1 uses Buffer']],
      ['process', { 'entry.ts': 'export const home = () => process.env.HOME;' }, ['entry.ts:1 uses process']],
      ['process through the global object', { 'entry.ts': 'export const env = () => globalThis.process?.env;' }, ['entry.ts:1 uses globalThis.process']],
      ['Buffer by the global object\'s key', { 'entry.ts': "export const B = globalThis['Buffer'];" }, ['entry.ts:1 uses globalThis.Buffer']],
    ];
    for (const [what, modules, faults] of cases) {
      assert.deepEqual(portableGraph('entry.ts', graph(modules)).faults, faults, what);
    }
  });

  it('passes a graph that reaches only its own modules, East and e3\'s types, and names Node\'s globals only as members', () => {
    const { modules, faults } = portableGraph('entry.ts', graph({
      'entry.ts': [
        "import { variant } from '@elaraai/east';",
        "import type { TaskObject } from '@elaraai/e3-types';",
        "export * from './a.js';",
        "export const load = () => import('./b.js');",
        'export type Task = TaskObject;',
        'export const none = variant;',
      ].join('\n'),
      'a.ts': [
        'export const record = { process: 1, Buffer: 2 };',
        'export interface Shape { process: number; Buffer: string }',
        'export const read = (shape: Shape) => shape.process + shape.Buffer.length;',
      ].join('\n'),
      'b.ts': "export type Read = import('./a.js').Shape;",
    }));
    assert.deepEqual(faults, []);
    assert.deepEqual(modules, ['a.ts', 'b.ts', 'entry.ts']);
  });
});
