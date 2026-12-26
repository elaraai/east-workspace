/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Cross-language functions at `e3 export` (#628): a task's
 * `East.importFunction` references resolve against the manifests the
 * export is given, embed as pure IR in the program its task object names,
 * and are checked against the task's runner for the platform packages the
 * embedded functions need.
 */

import { describe, it, before, after, beforeEach } from 'node:test';
import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import yauzl from 'yauzl';
import {
  East, FunctionType, IntegerType, NullType, StringType,
  decodeBeast2For, decodeEastIR, walkIR, IMPORT_PLATFORM, variant, type IR } from '@elaraai/east';
import { decodePackageObject, decodeTaskObject } from '@elaraai/e3-types';
import { export_ } from './export.js';
import { package_ } from './package.js';
import { task } from './task.js';
import { input } from './input.js';
import { function_ } from './function.js';
import { runnerProvides, type Runner } from './runner.js';
import { importedFunctions, importedPackages, pythonProviders, nodeProviders, findEastNode, resolveFunctionManifests } from './functions-resolve.js';

const log = East.platform('log', [StringType], NullType);
// The line `double` is written on, which its embedded IR's locations name.
const doubleLine = BigInt(/:(\d+):\d+\)?$/.exec(new Error().stack!.split('\n')[1]!)![1]!) + 1n;
const double = East.function([IntegerType], IntegerType, ($, x) => x.multiply(2n));
const shout = East.function([StringType], NullType, ($, s) => { $(log(s.upperCase())); });
const manifest = East.exportFunctions('pricing', '1.0.0', { double, shout }, { providers: { log: 'east-py-std' } });

const dbl = East.importFunction('pricing', 'double', FunctionType([IntegerType], IntegerType));
const sh = East.importFunction('pricing', 'shout', FunctionType([StringType], NullType));

function countImports(ir: IR): number {
  let n = 0;
  walkIR(ir, (node) => { if (node.type === 'Platform' && node.value.name === IMPORT_PLATFORM) n += 1; });
  return n;
}

/** Reads a zip into a path → bytes map. */
async function readZip(zipPath: string): Promise<Map<string, Buffer>> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
      if (err) return reject(err);
      if (!zipfile) return reject(new Error('No zipfile'));
      const entries = new Map<string, Buffer>();
      zipfile.readEntry();
      zipfile.on('entry', (entry) => {
        if (/\/$/.test(entry.fileName)) {
          zipfile.readEntry();
        } else {
          zipfile.openReadStream(entry, (err, readStream) => {
            if (err) return reject(err);
            if (!readStream) return reject(new Error('No read stream'));
            const chunks: Buffer[] = [];
            readStream.on('data', (chunk) => chunks.push(chunk));
            readStream.on('end', () => {
              entries.set(entry.fileName, Buffer.concat(chunks));
              zipfile.readEntry();
            });
          });
        }
      });
      zipfile.on('end', () => resolve(entries));
      zipfile.on('error', reject);
    });
  });
}

/** The program the task object of a bundle's task `name` names. */
function programOf(entries: Map<string, Buffer>, name: string) {
  const object = (hash: string) => new Uint8Array(entries.get(`objects/${hash.slice(0, 2)}/${hash.slice(2)}.beast2`)!);
  const pkgRef = [...entries.keys()].find((key) => key.startsWith('packages/'))!;
  const pkg = decodePackageObject(object(decodeBeast2For(StringType)(entries.get(pkgRef)!)));
  const task = decodeTaskObject(object(pkg.tasks.get(name)!));
  assert.ok(task.body.type === 'east');
  return decodeEastIR(object(task.body.value.program));
}

describe('export_ links East.importFunction references (#628)', () => {
  let tempDir: string;
  before(() => { tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'e3-link-')); });
  after(() => { fs.rmSync(tempDir, { recursive: true, force: true }); });

  it("embeds the exported IR in the task's program, which runs", async () => {
    const greeting = input('greeting', StringType, variant('value', 'hello'));
    const use = task('use_double', [greeting], East.function([StringType], IntegerType, ($, s) => dbl(s.length()).add(1n)));
    const pkg = package_('importer', '1.0.0', use);
    const zipPath = path.join(tempDir, 'importer.zip');
    await export_(pkg, zipPath, { functions: [manifest] });

    const entries = await readZip(zipPath);
    const bundle = programOf(entries, 'use_double');
    assert.strictEqual(countImports(bundle.ir), 0);
    assert.strictEqual(bundle.compile([])('hello'), 11n);
  });

  it("the task's program carries the embedded functions' locations, so its errors and profile name their source (#1271)", async () => {
    const greeting = input('greeting', StringType, variant('value', 'hello'));
    const use = task('use_double', [greeting], East.function([StringType], IntegerType, ($, s) => dbl(s.length())));
    const zipPath = path.join(tempDir, 'importer-locations.zip');
    await export_(package_('importer', '1.0.0', use), zipPath, { functions: [manifest] });
    const bundle = programOf(await readZip(zipPath), 'use_double');
    // every location the embedded `double` names is where it was written
    let embedded: IR | undefined;
    walkIR(bundle.ir, (node) => {
      if (node.type === 'Let' && node.value.variable.value.name.startsWith('_import0_pricing_double')) embedded = node.value.value;
    });
    assert.ok(embedded !== undefined, 'the import is embedded as a Let');
    const named: bigint[] = [];
    walkIR(embedded, (node) => { if (node.value.loc_id > 0n) named.push(node.value.loc_id); });
    assert.ok(named.length > 0);
    for (const id of named) {
      const [frame] = bundle.source_map!.resolve(id);
      assert.match(frame!.filename, /functions-link\.spec\.[jt]s$/);
      assert.strictEqual(frame!.line, doubleLine);
    }
  });

  it('accepts a platform dependency the runner provides through its stock family', async () => {
    const greeting = input('greeting', StringType, variant('value', 'hello'));
    // no runner named: the standard library, whichever runtime runs it, east-py-std's family
    const use = task('use_shout', [greeting], East.function([StringType], NullType, ($, s) => { $(sh(s)); }));
    const pkg = package_('importer', '1.0.0', use);
    const zipPath = path.join(tempDir, 'importer-file.zip');
    await export_(pkg, zipPath, { functions: [manifest] });
    const bundle = programOf(await readZip(zipPath), 'use_shout');
    assert.strictEqual(countImports(bundle.ir), 0);
  });

  it("rejects a runner that lists no package providing an embedded function's platform call", async () => {
    const greeting = input('greeting', StringType, variant('value', 'hello'));
    const use = task('use_shout', [greeting], East.function([StringType], NullType, ($, s) => { $(sh(s)); }), {
      runner: { runtime: 'east-node', platforms: ['@elaraai/east-node-io'] },
    });
    const pkg = package_('importer', '1.0.0', use);
    await assert.rejects(
      export_(pkg, path.join(tempDir, 'bad-runner.zip'), { functions: [manifest] }),
      /task "use_shout" imports pricing\.shout, which calls platform function "log" provided by east-py-std, but its east-node runner lists @elaraai\/east-node-io/,
    );
  });

  it('rejects a task that names no runner importing a function whose platform call is not the standard library\'s', async () => {
    const query = East.platform('sqlite_query', [StringType], NullType);
    const stored = East.exportFunctions('stored', '1.0.0', { run: East.function([StringType], NullType, ($, s) => { $(query(s)); }) },
      { providers: { sqlite_query: 'east-py-io' } });
    const run = East.importFunction('stored', 'run', FunctionType([StringType], NullType));
    const greeting = input('greeting', StringType, variant('value', 'hello'));
    const use = task('use_run', [greeting], East.function([StringType], NullType, ($, s) => { $(run(s)); }));
    await assert.rejects(
      export_(package_('importer', '1.0.0', use), path.join(tempDir, 'no-runner.zip'), { functions: [stored] }),
      /task "use_run" imports stored\.run, which calls platform function "sqlite_query" provided by east-py-io, but it names no runner, and so has the standard library alone — give it a runner whose platforms list the package providing "sqlite_query"/,
    );
  });

  it("accepts an import whose platform calls a partial stock package implements, and refuses one it does not", async () => {
    // east-c-datascience carries 10 native families of east-py-datascience
    // (google_or, xgboost, lightgbm, gp, scipy, sklearn, pymc, mads, optuna, nn),
    // leaving only causal Python-only.
    const causalExp = East.platform('causal_experiment', [StringType], NullType);
    const fitLgb = East.platform('lightgbm_train_regressor', [StringType], NullType);
    const fitMads = East.platform('mads_optimize', [StringType], NullType);
    const scoreXgb = East.platform('xgboost_predict', [StringType], NullType);
    const lexLp = East.platform('google_or_linear_solve_columns_lexicographic', [StringType], NullType);
    const runCausal = East.function([StringType], NullType, ($, s) => { $(causalExp(s)); });
    const runNative = East.function([StringType], NullType, ($, s) => { $(fitLgb(s)); $(fitMads(s)); $(scoreXgb(s)); $(lexLp(s)); });
    const models = East.exportFunctions('models', '1.0.0', { runCausal, runNative }, {
      providers: {
        causal_experiment: 'east-py-datascience',
        lightgbm_train_regressor: 'east-py-datascience',
        mads_optimize: 'east-py-datascience',
        xgboost_predict: 'east-py-datascience',
        google_or_linear_solve_columns_lexicographic: 'east-py-datascience',
      },
    });
    const causalImport = East.importFunction('models', 'runCausal', FunctionType([StringType], NullType));
    const nativeImport = East.importFunction('models', 'runNative', FunctionType([StringType], NullType));
    const runner: Runner = { runtime: 'east-c', platforms: ['east-c-std', 'east-c-datascience'] };
    const greeting = input('greeting', StringType, variant('value', 'hello'));

    const nativeTask = task('native_ds', [greeting], East.function([StringType], NullType, ($, s) => { $(nativeImport(s)); }), { runner });
    const zipPath = path.join(tempDir, 'partial-ok.zip');
    await export_(package_('importer', '1.0.0', nativeTask), zipPath, { functions: [models] });
    assert.strictEqual(countImports(programOf(await readZip(zipPath), 'native_ds').ir), 0);

    const causalTask = task('causal_ds', [greeting], East.function([StringType], NullType, ($, s) => { $(causalImport(s)); }), { runner });
    await assert.rejects(
      export_(package_('importer', '1.0.0', causalTask), path.join(tempDir, 'partial-bad.zip'), { functions: [models] }),
      /task "causal_ds" imports models\.runCausal, which calls platform function "causal_experiment" provided by east-py-datascience, but its east-c runner lists east-c-std, east-c-datascience, which implements only some of east-py-datascience's functions and not "causal_experiment" — run the task on a runner whose packages provide it/,
    );
    // the python package implements the whole contract
    const onPython = task('causal_ds', [greeting], East.function([StringType], NullType, ($, s) => { $(causalImport(s)); }), {
      runner: { runtime: 'east-py', platforms: ['east-py-std', 'east-py-datascience'] },
    });
    await export_(package_('importer', '1.0.0', onPython), path.join(tempDir, 'partial-py.zip'), { functions: [models] });
  });

  it('rejects a dependency whose manifest names no provider, and an import with no manifest', async () => {
    const unprovided = East.exportFunctions('pricing', '1.0.0', { shout });
    const greeting = input('greeting', StringType, variant('value', 'hello'));
    const use = task('use_shout', [greeting], East.function([StringType], NullType, ($, s) => { $(sh(s)); }));
    const pkg = package_('importer', '1.0.0', use);
    await assert.rejects(
      export_(pkg, path.join(tempDir, 'no-provider.zip'), { functions: [unprovided] }),
      /names no package providing it/,
    );
    // no manifest given and no workspace holds the package: the export names the import and both ways out
    await assert.rejects(
      export_(pkg, path.join(tempDir, 'no-manifest.zip')),
      /task "use_shout" imports from "pricing", but no function manifest was given for it and it is not a member of the uv or npm workspace/,
    );
  });

  it('links e3.function bodies too, against their own runner', async () => {
    const fn = function_('use_double', East.function([IntegerType], IntegerType, ($, n) => dbl(n)), {
      runner: { runtime: 'east-py', platforms: ['east-py-std'] },
    });
    const pkg = package_('importer', '1.0.0', fn);
    const zipPath = path.join(tempDir, 'fn.zip');
    await export_(pkg, zipPath, { functions: [manifest] });
    const entries = await readZip(zipPath);
    // every object is linked: no IMPORT platform survives anywhere in the bundle
    for (const [name, bytes] of entries) {
      if (!name.startsWith('objects/')) continue;
      try {
        const bundle = decodeEastIR(new Uint8Array(bytes));
        assert.strictEqual(countImports(bundle.ir), 0, name);
      } catch {
        // not an IR object
      }
    }
  });

  it('runnerProvides: exact names, stock families, custom runners, and no runner', () => {
    // no runner named: the standard library's whole family, and nothing else
    for (const standard of ['@elaraai/east-node-std', 'east-py-std', 'east-c-std']) {
      assert.ok(runnerProvides(undefined, standard), standard);
      assert.ok(runnerProvides(undefined, standard, 'fs_open_beast'), standard);
    }
    for (const other of ['east-py-io', '@elaraai/east-node-io', 'east-c-datascience', 'acme']) {
      assert.ok(!runnerProvides(undefined, other), other);
    }
    assert.ok(runnerProvides({ runtime: 'east-node', platforms: ['@elaraai/east-node-std'] }, 'east-py-std'));
    assert.ok(runnerProvides({ runtime: 'east-c', platforms: ['east-c-std'] }, '@elaraai/east-node-std'));
    assert.ok(!runnerProvides({ runtime: 'east-node', platforms: ['@elaraai/east-node-std'] }, 'east-py-datascience'));
    assert.ok(runnerProvides({ runtime: 'east-py', platforms: [{ custom: 'acme' }] }, 'acme'));
    assert.ok(!runnerProvides({ runtime: 'east-py', platforms: [{ custom: 'acme' }] }, 'acme2'));
    assert.ok(runnerProvides({ runtime: 'custom', command: ['uv', 'run', 'east-py', 'run'] }, 'anything'));
    // a stock package implementing part of its family's contract provides the functions it carries, and no other
    const cDatascience: Runner = { runtime: 'east-c', platforms: ['east-c-std', 'east-c-datascience'] };
    assert.ok(runnerProvides(cDatascience, 'east-py-datascience'));
    for (const name of [
      'google_or_cpsat_solve',
      'xgboost_predict',
      'lightgbm_train_regressor',
      'gp_train',
      'scipy_optimize_minimize',
      'sklearn_gmm_fit',
      'pymc_train_regression',
      'mads_optimize',
      'optuna_optimize',
      'nn_run',
    ]) {
      assert.ok(runnerProvides(cDatascience, 'east-py-datascience', name), name);
    }
    assert.ok(!runnerProvides(cDatascience, 'east-py-datascience', 'causal_experiment'));
    assert.ok(!runnerProvides(cDatascience, 'east-py-datascience', 'causal_design_validation'));
    assert.ok(runnerProvides({ runtime: 'east-py', platforms: ['east-py-datascience'] }, 'east-py-datascience', 'causal_experiment'));
    assert.ok(runnerProvides(cDatascience, 'east-py-std', 'fs_open_beast'));
    // the language models are a family of their own: east-c runs one, python also fine-tunes it
    const cLlm: Runner = { runtime: 'east-c', platforms: ['east-c-llm'] };
    for (const name of ['llm_info', 'llm_generate', 'llm_generate_typed', 'llm_generate_batch', 'llm_generate_batch_typed', 'llm_score_logprobs']) {
      assert.ok(runnerProvides(cLlm, 'east-py-llm', name), name);
    }
    for (const name of ['llm_finetune_sft', 'llm_finetune_grpo', 'llm_export_gguf_lora']) {
      assert.ok(!runnerProvides(cLlm, 'east-py-llm', name), name);
      assert.ok(runnerProvides({ runtime: 'east-py', platforms: ['east-py-llm'] }, 'east-py-llm', name), name);
    }
    assert.ok(!runnerProvides(cDatascience, 'east-py-llm', 'llm_generate'));
    assert.ok(!runnerProvides(cLlm, 'east-py-datascience', 'xgboost_predict'));
  });
});

// ── self-resolving imports (#652) ─────────────────────────────────────────────

function toolAvailable(cmd: string, probe: string[]): boolean {
  try { execFileSync(cmd, probe, { stdio: 'ignore', shell: process.platform === 'win32' }); return true; } catch { return false; }
}

describe('export_ resolves an imported workspace package itself (#652)', () => {
  // the resolver honours EAST_PY (a named east-py), as does this gate
  const hasTools = toolAvailable('uv', ['--version']) && toolAvailable(process.env['EAST_PY'] || 'east-py', ['--help']);
  let ws: string;
  let events: string[];

  before(() => {
    if (!hasTools) return;
    // A uv workspace with one member, `pricing`, whose root module declares
    // `east_functions` — the python package a TypeScript task imports from.
    ws = fs.mkdtempSync(path.join(os.tmpdir(), 'e3-resolve-ws-'));
    fs.writeFileSync(path.join(ws, 'pyproject.toml'),
      '[project]\nname = "root"\nversion = "0.1.0"\nrequires-python = ">=3.11"\n\n' +
      '[tool.uv.workspace]\nmembers = ["packages/*"]\n');
    const dir = path.join(ws, 'packages', 'pricing');
    fs.mkdirSync(path.join(dir, 'src', 'pricing'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'pyproject.toml'),
      '[project]\nname = "pricing"\nversion = "2.5.0"\nrequires-python = ">=3.11"\n\n' +
      '[build-system]\nrequires = ["hatchling"]\nbuild-backend = "hatchling.build"\n');
    // `shout` calls `my.log`, which only the workspace's own `acme_platform`
    // (beside the package on its source root) provides — so an owner that
    // imports `triple` alone must not be failed by it.
    fs.writeFileSync(path.join(dir, 'src', 'pricing', '__init__.py'),
      'from east import East, IntegerType, NullType, StringType\n\n' +
      'my_log = East.platform("my.log", [StringType], NullType)\n' +
      'triple = East.function([IntegerType], IntegerType, lambda b, x: x * 3)\n\n' +
      '@East.function([StringType], NullType)\n' +
      'def shout(b, s):\n' +
      '    b.do(my_log(s))\n\n' +
      'east_functions = {"triple": triple, "shout": shout}\n');
    fs.writeFileSync(path.join(dir, 'src', 'acme_platform.py'),
      'from east.runtime.platform import platform_function, platform_functions\n' +
      'from east.types.types import NullType, StringType\n\n' +
      '@platform_function(inputs=[StringType], output=NullType, name="my.log")\n' +
      'def my_log(s):\n' +
      '    print(s)\n\n' +
      'platform = platform_functions(__name__)\n');
    // A second member, `discount`, which exports beside `pricing`.
    const other = path.join(ws, 'packages', 'discount');
    fs.mkdirSync(path.join(other, 'src', 'discount'), { recursive: true });
    fs.writeFileSync(path.join(other, 'pyproject.toml'),
      '[project]\nname = "discount"\nversion = "1.0.0"\nrequires-python = ">=3.11"\n\n' +
      '[build-system]\nrequires = ["hatchling"]\nbuild-backend = "hatchling.build"\n');
    fs.writeFileSync(path.join(other, 'src', 'discount', '__init__.py'),
      'from east import East, IntegerType\n\n' +
      'bump = East.function([IntegerType], IntegerType, lambda b, x: x + 1)\n\n' +
      'east_functions = {"bump": bump}\n');
    execFileSync('uv', ['lock'], { cwd: ws, stdio: 'ignore', shell: process.platform === 'win32' });
  });
  after(() => { if (hasTools) fs.rmSync(ws, { recursive: true, force: true }); });
  // Each test exports afresh: the export cache lives in the workspace's node_modules.
  beforeEach(() => { if (hasTools) fs.rmSync(path.join(ws, 'node_modules'), { recursive: true, force: true }); });

  /** Runs `f` with the workspace as the export's working directory. */
  async function inWorkspace<T>(f: () => Promise<T>): Promise<T> {
    const prev = process.cwd();
    process.chdir(ws);
    try { return await f(); } finally { process.chdir(prev); }
  }

  it('finds the package in the uv workspace, exports it with east-py, and links — no manifest given',
    { skip: hasTools ? false : 'uv and east-py on PATH' }, async () => {
      const triple = East.importFunction('pricing', 'triple', FunctionType([IntegerType], IntegerType));
      const n = input('n', IntegerType, variant('value', 4n));
      const use = task('use_triple', [n], East.function([IntegerType], IntegerType, ($, x) => triple(x).add(1n)));
      const pkg = package_('importer', '1.0.0', use);
      const zipPath = path.join(ws, 'importer.zip');
      events = [];
      await inWorkspace(() => export_(pkg, zipPath, { onEvent: (e) => { if (e.kind === 'functions') events.push(`${e.package}:${e.count}:${e.tool}`); } }));
      assert.deepStrictEqual(events, ['pricing:1:east-py export-functions']);
      const bundle = programOf(await readZip(zipPath), 'use_triple');
      assert.strictEqual(countImports(bundle.ir), 0);
      assert.strictEqual(bundle.compile([])(4n), 13n);
      // the python function's locations ride into the program (#1271)
      const files = bundle.source_map!.entries().flatMap((stack) => stack.map((l) => l.filename));
      assert.ok(files.some((f) => f.endsWith('src/pricing/__init__.py')), files.join(', '));
    });

  it('an explicit manifest wins for its package, and no export runs for it',
    { skip: hasTools ? false : 'uv and east-py on PATH' }, async () => {
      const given = East.exportFunctions('pricing', '0.0.1', { triple: East.function([IntegerType], IntegerType, ($, x) => x.multiply(30n)) });
      const triple = East.importFunction('pricing', 'triple', FunctionType([IntegerType], IntegerType));
      const n = input('n', IntegerType, variant('value', 4n));
      const use = task('use_triple', [n], East.function([IntegerType], IntegerType, ($, x) => triple(x)));
      const pkg = package_('importer', '1.0.0', use);
      const zipPath = path.join(ws, 'importer-explicit.zip');
      events = [];
      await inWorkspace(() => export_(pkg, zipPath, { functions: [given], onEvent: (e) => { if (e.kind === 'functions') events.push(e.package); } }));
      assert.deepStrictEqual(events, []);
      assert.strictEqual(programOf(await readZip(zipPath), 'use_triple').compile([])(4n), 120n);
    });

  it("a function the package does not export is the exporter's own error, naming the import",
    { skip: hasTools ? false : 'uv and east-py on PATH' }, async () => {
      const missing = East.importFunction('pricing', 'quadruple', FunctionType([IntegerType], IntegerType));
      const n = input('n', IntegerType, variant('value', 4n));
      const use = task('use_missing', [n], East.function([IntegerType], IntegerType, ($, x) => missing(x)));
      const pkg = package_('importer', '1.0.0', use);
      await assert.rejects(
        inWorkspace(() => export_(pkg, path.join(ws, 'missing.zip'))),
        /exports no function quadruple — its east_functions are triple, shout/,
      );
    });

  it('each owner links against the manifest exported for its own runner, of the functions it imports',
    { skip: hasTools ? false : 'uv and east-py on PATH' }, async () => {
      // A, naming no runner, imports the pure `triple`; B on an east-py
      // runner listing the workspace's `acme_platform` imports `shout`, whose
      // `my.log` that package provides. One export writes two manifests — one
      // per provider set, of the functions its owner imports — and each owner
      // links its own.
      const triple = East.importFunction('pricing', 'triple', FunctionType([IntegerType], IntegerType));
      const shout = East.importFunction('pricing', 'shout', FunctionType([StringType], NullType));
      const n = input('n', IntegerType, variant('value', 4n));
      const s = input('s', StringType, variant('value', 'hi'));
      const a = task('use_triple', [n], East.function([IntegerType], IntegerType, ($, x) => triple(x).add(1n)));
      const b = task('use_shout', [s], East.function([StringType], NullType, ($, x) => { $(shout(x)); }), {
        runner: { runtime: 'east-py', platforms: [{ custom: 'acme_platform' }, 'east-py-std'] },
      });
      const pkg = package_('importer', '1.0.0', a, b);
      const zipPath = path.join(ws, 'importer-two-owners.zip');
      events = [];
      await inWorkspace(() => export_(pkg, zipPath, { onEvent: (e) => { if (e.kind === 'functions') events.push(`${e.package}:${e.count}:${e.tool}`); } }));
      assert.deepStrictEqual(events, ['pricing:2:east-py export-functions']);
      const entries = await readZip(zipPath);
      assert.strictEqual(programOf(entries, 'use_triple').compile([])(4n), 13n);
      assert.strictEqual(countImports(programOf(entries, 'use_shout').ir), 0);
      // B's providers are the runner's; an owner that names no runner importing `shout` has none for `my.log`
      const c = task('use_shout_default', [s], East.function([StringType], NullType, ($, x) => { $(shout(x)); }));
      await assert.rejects(
        inWorkspace(() => export_(package_('importer', '1.0.0', c), path.join(ws, 'unprovided.zip'))),
        /platform function\(s\) no -p package provides: my\.log/,
      );
    });

  it('one process exports each package, its manifests for every provider set, and the packages export at once (#1459)',
    { skip: !hasTools ? 'uv and east-py on PATH' : process.platform === 'win32' ? 'the counting east-py is a shell script' : false }, async () => {
      // An east-py that logs each export and holds it until two are running,
      // then saying how many were: an export run after another never sees two.
      // `version`, which the export cache asks, passes straight through.
      const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'e3-resolve-count-'));
      const wrapper = path.join(scratch, 'east-py');
      fs.writeFileSync(wrapper,
        '#!/bin/sh\n' +
        'if [ "$1" = version ]; then exec "$REAL_EAST_PY" "$@"; fi\n' +
        'touch "$COUNT_DIR/running.$$"\n' +
        'i=0\n' +
        'while [ "$(ls "$COUNT_DIR" | grep -c "^running\\.")" -lt 2 ] && [ "$i" -lt 300 ]; do sleep 0.1; i=$((i+1)); done\n' +
        'echo "$(ls "$COUNT_DIR" | grep -c "^running\\.") $*" >> "$COUNT_LOG"\n' +
        'exec "$REAL_EAST_PY" "$@"\n', { mode: 0o755 });
      const saved = { EAST_PY: process.env['EAST_PY'], COUNT_DIR: process.env['COUNT_DIR'], COUNT_LOG: process.env['COUNT_LOG'], REAL_EAST_PY: process.env['REAL_EAST_PY'] };
      Object.assign(process.env, {
        REAL_EAST_PY: process.env['EAST_PY'] || 'east-py', EAST_PY: wrapper, COUNT_DIR: scratch, COUNT_LOG: path.join(ws, 'exports.log'),
      });
      try {
        const triple = East.importFunction('pricing', 'triple', FunctionType([IntegerType], IntegerType));
        const shout = East.importFunction('pricing', 'shout', FunctionType([StringType], NullType));
        const bump = East.importFunction('discount', 'bump', FunctionType([IntegerType], IntegerType));
        const n = input('n', IntegerType, variant('value', 4n));
        const s = input('s', StringType, variant('value', 'hi'));
        const a = task('use_triple', [n], East.function([IntegerType], IntegerType, ($, x) => bump(triple(x))));
        const b = task('use_shout', [s], East.function([StringType], NullType, ($, x) => { $(shout(x)); }), {
          runner: { runtime: 'east-py', platforms: [{ custom: 'acme_platform' }, 'east-py-std'] },
        });
        const zipPath = path.join(ws, 'importer-at-once.zip');
        await inWorkspace(() => export_(package_('importer', '1.0.0', a, b), zipPath, { cores: 2 }));
        const lines = fs.readFileSync(path.join(ws, 'exports.log'), 'utf-8').trim().split('\n').sort();
        assert.strictEqual(lines.length, 2, lines.join('\n'));
        assert.match(lines[0]!, /^2 export-functions discount --batch \S+ --name discount --package-version 1\.0\.0$/);
        assert.match(lines[1]!, /^2 export-functions pricing --batch \S+ --name pricing --package-version 2\.5\.0$/);
        const entries = await readZip(zipPath);
        assert.strictEqual(programOf(entries, 'use_triple').compile([])(4n), 13n);
        assert.strictEqual(countImports(programOf(entries, 'use_shout').ir), 0);
      } finally {
        for (const [key, value] of Object.entries(saved)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
        fs.rmSync(scratch, { recursive: true, force: true });
        fs.rmSync(path.join(ws, 'exports.log'), { force: true });
      }
    });

  it('a redeploy whose python has not changed runs no export; a source edit in the package exports it again, and the cache keeps one state per package (#1459)',
    { skip: hasTools ? false : 'uv and east-py on PATH' }, async () => {
      const triple = East.importFunction('pricing', 'triple', FunctionType([IntegerType], IntegerType));
      const n = input('n', IntegerType, variant('value', 4n));
      const pkg = package_('importer', '1.0.0', task('use_triple', [n], East.function([IntegerType], IntegerType, ($, x) => triple(x).add(1n))));
      const exportTo = async (zip: string): Promise<string[]> => {
        const seen: string[] = [];
        await inWorkspace(() => export_(pkg, path.join(ws, zip), {
          onEvent: (e) => { if (e.kind === 'functions') seen.push(`${e.package}:${e.count}:${e.cached ? 'cached' : 'exported'}`); },
        }));
        return seen;
      };
      assert.deepStrictEqual(await exportTo('first.zip'), ['pricing:1:exported']);
      assert.deepStrictEqual(await exportTo('again.zip'), ['pricing:1:cached']);
      // the manifest the cache kept is the one the export wrote: the same package
      assert.deepStrictEqual(fs.readFileSync(path.join(ws, 'again.zip')), fs.readFileSync(path.join(ws, 'first.zip')));

      const source = path.join(ws, 'packages', 'pricing', 'src', 'pricing', '__init__.py');
      const other = path.join(ws, 'packages', 'discount', 'src', 'discount', '__init__.py');
      const [sourceText, otherText] = [fs.readFileSync(source, 'utf-8'), fs.readFileSync(other, 'utf-8')];
      try {
        // a package outside pricing's closure changes nothing for it
        fs.writeFileSync(other, `${otherText}\n# edited\n`);
        assert.deepStrictEqual(await exportTo('other-edited.zip'), ['pricing:1:cached']);
        fs.writeFileSync(source, `${sourceText}\n# edited\n`);
        assert.deepStrictEqual(await exportTo('edited.zip'), ['pricing:1:exported']);
        assert.deepStrictEqual(await exportTo('edited-again.zip'), ['pricing:1:cached']);
        assert.strictEqual(fs.readdirSync(path.join(ws, 'node_modules', '.cache', 'e3', 'functions', 'pricing')).length, 1,
          'one source state kept per package');
      } finally {
        fs.writeFileSync(source, sourceText);
        fs.writeFileSync(other, otherText);
      }
    });

  it('an east-py that reports another version exports the package again, as one upgraded where it stands would (#1459)',
    { skip: !hasTools ? 'uv and east-py on PATH' : process.platform === 'win32' ? 'the east-py that reports a version is a shell script' : false }, async () => {
      // An east-py at one path whose `version` says what EAST_PY_REPORTS says,
      // as an east-py upgraded in place would; it runs the real one otherwise.
      const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'e3-resolve-version-'));
      const wrapper = path.join(scratch, 'east-py');
      fs.writeFileSync(wrapper,
        '#!/bin/sh\n' +
        'if [ "$1" = version ]; then echo "east-py $EAST_PY_REPORTS"; exit 0; fi\n' +
        'exec "$REAL_EAST_PY" "$@"\n', { mode: 0o755 });
      const saved = { EAST_PY: process.env['EAST_PY'], REAL_EAST_PY: process.env['REAL_EAST_PY'], EAST_PY_REPORTS: process.env['EAST_PY_REPORTS'] };
      Object.assign(process.env, { REAL_EAST_PY: process.env['EAST_PY'] || 'east-py', EAST_PY: wrapper, EAST_PY_REPORTS: '1.0.0' });
      try {
        const triple = East.importFunction('pricing', 'triple', FunctionType([IntegerType], IntegerType));
        const n = input('n', IntegerType, variant('value', 4n));
        const pkg = package_('importer', '1.0.0', task('use_triple', [n], East.function([IntegerType], IntegerType, ($, x) => triple(x).add(1n))));
        const exportTo = async (zip: string): Promise<string[]> => {
          const seen: string[] = [];
          await inWorkspace(() => export_(pkg, path.join(ws, zip), {
            onEvent: (e) => { if (e.kind === 'functions') seen.push(`${e.package}:${e.count}:${e.cached ? 'cached' : 'exported'}`); },
          }));
          return seen;
        };
        assert.deepStrictEqual(await exportTo('reports-1.zip'), ['pricing:1:exported']);
        assert.deepStrictEqual(await exportTo('reports-1-again.zip'), ['pricing:1:cached']);
        process.env['EAST_PY_REPORTS'] = '1.0.1';
        assert.deepStrictEqual(await exportTo('reports-2.zip'), ['pricing:1:exported']);
        assert.deepStrictEqual(await exportTo('reports-2-again.zip'), ['pricing:1:cached']);
      } finally {
        for (const [key, value] of Object.entries(saved)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
        fs.rmSync(scratch, { recursive: true, force: true });
      }
    });

  it('a task that runs pure IR captures no python environment, and keeps its hash across python edits that leave the function it embeds where it was written; a line moved above that function makes it another program (#738)',
    { skip: hasTools ? false : 'uv and east-py on PATH' }, async () => {
      const triple = East.importFunction('pricing', 'triple', FunctionType([IntegerType], IntegerType));
      const n = input('n', IntegerType, variant('value', 4n));
      const pkg = package_('importer', '1.0.0',
        task('on_c', [n], East.function([IntegerType], IntegerType, ($, x) => triple(x).add(1n)),
          { runner: { runtime: 'east-c', platforms: ['east-c-std'] } }),
        task('on_py', [n], East.function([IntegerType], IntegerType, ($, x) => triple(x).add(1n)),
          { runner: { runtime: 'east-py', platforms: ['east-py-std'] } }));
      /** Each task's object hash in the bundle exported to `zip`, each checked to name no environment. */
      const hashesOf = async (zip: string): Promise<Record<string, string>> => {
        await inWorkspace(() => export_(pkg, path.join(ws, zip)));
        const entries = await readZip(path.join(ws, zip));
        const object = (hash: string) => new Uint8Array(entries.get(`objects/${hash.slice(0, 2)}/${hash.slice(2)}.beast2`)!);
        const ref = [...entries.keys()].find((key) => key.startsWith('packages/'))!;
        const tasks = decodePackageObject(object(decodeBeast2For(StringType)(entries.get(ref)!))).tasks;
        const hashes: Record<string, string> = {};
        for (const name of ['on_c', 'on_py']) {
          assert.strictEqual(decodeTaskObject(object(tasks.get(name)!)).environment.type, 'none', `${name} captures no environment`);
          hashes[name] = tasks.get(name)!;
        }
        return hashes;
      };
      const base = await hashesOf('base.zip');
      const source = path.join(ws, 'packages', 'pricing', 'src', 'pricing', '__init__.py');
      const other = path.join(ws, 'packages', 'discount', 'src', 'discount', '__init__.py');
      const [sourceText, otherText] = [fs.readFileSync(source, 'utf-8'), fs.readFileSync(other, 'utf-8')];
      try {
        // `triple` stays where it was written: another function grows, the module ends later, another package changes
        const kept: Array<[string, string, string]> = [
          [source, sourceText.replace('    b.do(my_log(s))\n', '    b.do(my_log(s))\n    b.do(my_log(s))\n'), 'another-function.zip'],
          [source, `${sourceText}\n# the end of the module\n`, 'module-end.zip'],
          [other, `${otherText}\n# another package\n`, 'another-package.zip'],
        ];
        for (const [file, text, zip] of kept) {
          assert.notStrictEqual(text, file === source ? sourceText : otherText, `${zip}: the edit changes the file`);
          fs.writeFileSync(file, text);
          try {
            assert.deepStrictEqual(await hashesOf(zip), base, zip);
          } finally {
            fs.writeFileSync(file, file === source ? sourceText : otherText);
          }
        }
        // A comment above it moves its line, which its errors, a caught error's stack and its closures name
        fs.writeFileSync(source, `# a comment above\n${sourceText}`);
        const moved = await hashesOf('moved.zip');
        assert.notStrictEqual(moved['on_c'], base['on_c']);
        assert.notStrictEqual(moved['on_py'], base['on_py']);
      } finally {
        fs.writeFileSync(source, sourceText);
        fs.writeFileSync(other, otherText);
      }
    });

  it('the functions and packages an IR imports, and the python providers a runner implies', () => {
    const both = East.function([IntegerType], IntegerType, ($, x) => { $(sh(East.print(x))); return dbl(x); });
    assert.deepStrictEqual(importedPackages(both.toIR().ir), ['pricing']);
    assert.deepStrictEqual([...importedFunctions(both.toIR().ir)].map(([p, names]) => [p, [...names].sort()]), [['pricing', ['double', 'shout']]]);
    assert.deepStrictEqual(importedPackages(East.function([IntegerType], IntegerType, ($, x) => x).toIR().ir), []);
    assert.deepStrictEqual(pythonProviders({ runtime: 'east-node', platforms: ['@elaraai/east-node-std', '@elaraai/east-node-io'] }), ['east-py-io', 'east-py-std']);
    assert.deepStrictEqual(pythonProviders({ runtime: 'east-c', platforms: ['east-c-std'] }), ['east-py-std']);
    assert.deepStrictEqual(pythonProviders({ runtime: 'east-py', platforms: ['east-py-std', { custom: 'acme' }] }), ['acme', 'east-py-std']);
    assert.deepStrictEqual(pythonProviders({ runtime: 'east-node', platforms: [{ custom: '@acme/node-platform' }] }), []);
    assert.deepStrictEqual(pythonProviders({ runtime: 'custom', command: ['uv', 'run', 'east-py', 'run'] }), []);
    assert.deepStrictEqual(pythonProviders(undefined), ['east-py-std'], 'no runner named: the standard library');
  });
});

// ── self-resolving imports from an npm workspace (#652) ──────────────────────

describe('export_ resolves an imported npm workspace package itself (#652)', () => {
  // The @elaraai packages a scaffolded project installs, linked from this
  // tree: the member's `@elaraai/east`, the exporter's `-p @elaraai/east-node-std`
  // and the `@elaraai/east-node-cli` the resolver runs from the workspace (no
  // PATH, no bin shim).
  const LIBS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..');
  const links: Array<[string, string]> = [
    ['@elaraai/east', path.join(LIBS, 'east')],
    ['@elaraai/east-node-std', path.join(LIBS, 'east-node', 'packages', 'east-node-std')],
    ['@elaraai/east-node-cli', path.join(LIBS, 'east-node', 'packages', 'east-node-cli')],
  ];
  const unbuilt = links.filter(([, dir]) => !fs.existsSync(path.join(dir, 'dist')));
  const skip = unbuilt.length === 0 ? false : `not built here: ${unbuilt.map(([n]) => n).join(', ')}`;
  let ws: string;

  before(() => {
    if (skip) return;
    // An npm workspace — root manifest + lockfile — with a BUILT member,
    // `pricing`, whose `./functions` export declares `eastFunctions` (the node
    // package a TypeScript task imports from), and two members that show the
    // two ways a member cannot be exported.
    ws = fs.mkdtempSync(path.join(os.tmpdir(), 'e3-resolve-npm-'));
    const members: Record<string, { name: string; version: string; type: string; exports?: Record<string, string> }> = {
      pricing: { name: 'pricing', version: '2.5.0', type: 'module', exports: { './functions': './dist/functions.js' } },
      unbuilt: { name: 'unbuilt', version: '1.0.0', type: 'module', exports: { './functions': './dist/functions.js' } },
      plain: { name: 'plain', version: '1.0.0', type: 'module' },
    };
    fs.writeFileSync(path.join(ws, 'package.json'), JSON.stringify({ name: 'root', private: true, workspaces: ['packages/*'] }));
    const packages: Record<string, object> = { '': { name: 'root', workspaces: ['packages/*'] } };
    for (const [name, manifest] of Object.entries(members)) {
      const dir = path.join(ws, 'packages', name);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(manifest));
      packages[`packages/${name}`] = { name, version: manifest.version };
      packages[`node_modules/${name}`] = { resolved: `packages/${name}`, link: true };
    }
    fs.writeFileSync(path.join(ws, 'package-lock.json'), JSON.stringify({ name: 'root', lockfileVersion: 3, packages }));
    fs.mkdirSync(path.join(ws, 'packages', 'pricing', 'dist'));
    // `shout` calls a platform no package provides: an owner importing `triple` alone is not failed by it
    fs.writeFileSync(path.join(ws, 'packages', 'pricing', 'dist', 'functions.js'),
      "import { East, IntegerType, NullType, StringType } from '@elaraai/east';\n" +
      "const log = East.platform('my.log', [StringType], NullType);\n" +
      'export const eastFunctions = {\n' +
      '  triple: East.function([IntegerType], IntegerType, ($, x) => x.multiply(3n)),\n' +
      '  shout: East.function([StringType], NullType, ($, s) => { $(log(s)); }),\n' +
      '};\n');
    for (const [name, target] of links) {
      const link = path.join(ws, 'node_modules', ...name.split('/'));
      fs.mkdirSync(path.dirname(link), { recursive: true });
      fs.symlinkSync(target, link, 'junction');
    }
  });
  after(() => { if (!skip) fs.rmSync(ws, { recursive: true, force: true }); });

  /** Runs `f` with the workspace as the export's working directory. */
  async function inWorkspace<T>(f: () => Promise<T>): Promise<T> {
    const prev = process.cwd();
    process.chdir(ws);
    try { return await f(); } finally { process.chdir(prev); }
  }

  it('finds the package in the npm workspace, exports it with east-node from its built ./functions entry, and links — no manifest given',
    { skip }, async () => {
      const triple = East.importFunction('pricing', 'triple', FunctionType([IntegerType], IntegerType));
      const n = input('n', IntegerType, variant('value', 4n));
      const use = task('use_triple', [n], East.function([IntegerType], IntegerType, ($, x) => triple(x).add(1n)));
      const pkg = package_('importer', '1.0.0', use);
      const zipPath = path.join(ws, 'importer.zip');
      const events: string[] = [];
      await inWorkspace(() => export_(pkg, zipPath, { onEvent: (e) => { if (e.kind === 'functions') events.push(`${e.package}:${e.count}:${e.tool}`); } }));
      assert.deepStrictEqual(events, ['pricing:1:east-node export-functions']);
      const bundle = programOf(await readZip(zipPath), 'use_triple');
      assert.strictEqual(countImports(bundle.ir), 0);
      assert.strictEqual(bundle.compile([])(4n), 13n);
    });

  it("an owner importing a function whose platform call its runner cannot provide is the exporter's error, naming the call",
    { skip }, async () => {
      const shout = East.importFunction('pricing', 'shout', FunctionType([StringType], NullType));
      const s = input('s', StringType, variant('value', 'hi'));
      const use = task('use_shout', [s], East.function([StringType], NullType, ($, x) => { $(shout(x)); }));
      await assert.rejects(
        inWorkspace(() => export_(package_('importer', '1.0.0', use), path.join(ws, 'unprovided.zip'))),
        /platform function\(s\) no -p package provides: my\.log/,
      );
    });

  it('the manifests are served per owner: the export for each provider set, of the functions its owners import', { skip }, async () => {
    const runnerA: Runner = { runtime: 'east-node', platforms: ['@elaraai/east-node-std'] };
    const runnerB: Runner = { runtime: 'east-node', platforms: [] };   // another provider set: its own manifest
    const given = East.exportFunctions('other', '1.0.0', { double });
    const resolved = await resolveFunctionManifests([
      { package: 'pricing', functions: ['triple'], owner: 'task "a"', runner: runnerA },
      { package: 'pricing', functions: ['triple'], owner: 'task "b"', runner: runnerB },
      { package: 'other', functions: ['double'], owner: 'task "a"', runner: runnerA },
    ], [given], ws);
    const forA = resolved.forOwner(runnerA);
    const forB = resolved.forOwner(runnerB);
    assert.deepStrictEqual(forA.map((m) => m.package), ['other', 'pricing']);
    assert.deepStrictEqual(forB.map((m) => m.package), ['other', 'pricing']);
    assert.notStrictEqual(forA[1], forB[1], 'one export per provider set');
    assert.deepStrictEqual(forA[1]!.functions.map((f) => f.name), ['triple']);
    assert.deepStrictEqual(resolved.forOwner({ runtime: 'east-py', platforms: ['east-py-io'] }).map((m) => m.package), ['other'], 'a runner no owner had gets no workspace manifest');
  });

  it('a member whose ./functions entry is not built, and one exporting no ./functions, are errors naming the way out',
    { skip }, async () => {
      for (const [name, message] of [
        ['unbuilt', /task "use_it" imports from "unbuilt": its "\.\/functions" entry '.*functions\.js' does not exist — build the package first/],
        ['plain', /task "use_it" imports from "plain", a package of this workspace at '.*plain', but its package\.json exports no "\.\/functions" entry/],
      ] as const) {
        const fn = East.importFunction(name, 'triple', FunctionType([IntegerType], IntegerType));
        const n = input('n', IntegerType, variant('value', 4n));
        const use = task('use_it', [n], East.function([IntegerType], IntegerType, ($, x) => fn(x)));
        await assert.rejects(inWorkspace(() => export_(package_('importer', '1.0.0', use), path.join(ws, `${name}.zip`))), message);
      }
    });

  it("the east-node it runs is the workspace's own install, and PATH only where there is none", { skip }, () => {
    // The member's built module and the exporter must share ONE @elaraai/east:
    // an east-node from elsewhere carries its own copy, which does not
    // recognise the member's functions.
    const own = findEastNode(path.join(ws, 'packages', 'pricing'));
    assert.strictEqual(own.command, process.execPath);
    assert.deepStrictEqual(own.args, [path.join(ws, 'node_modules', '@elaraai', 'east-node-cli', 'bin', 'east-node.mjs')]);
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'e3-no-cli-'));
    try {
      assert.deepStrictEqual(findEastNode(outside), { command: 'east-node', args: [] });
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  it('the node providers a runner implies', () => {
    assert.deepStrictEqual(nodeProviders(undefined), ['@elaraai/east-node-std'], 'no runner named: the standard library');
    assert.deepStrictEqual(nodeProviders({ runtime: 'east-node', platforms: ['@elaraai/east-node-std', { custom: '@acme/api' }] }), ['@acme/api', '@elaraai/east-node-std']);
    assert.deepStrictEqual(nodeProviders({ runtime: 'east-py', platforms: ['east-py-std', 'east-py-io', { custom: 'acme' }] }), ['@elaraai/east-node-io', '@elaraai/east-node-std']);
    assert.deepStrictEqual(nodeProviders({ runtime: 'east-c', platforms: ['east-c-std'] }), ['@elaraai/east-node-std']);
    assert.deepStrictEqual(nodeProviders({ runtime: 'custom', command: ['node', 'run.js'] }), []);
  });
});
