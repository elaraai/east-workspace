/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Tests for platform-package resolution in the loader.
 *
 * The focus is the project-root (`process.cwd()`) resolution fallback added so
 * a project's OWN package can self-resolve its `./platform` subpath through its
 * `exports` map — the load-bearing piece of the TS-East "project-owned platform
 * module" path. A fake project is planted on disk (a `package.json` with a
 * `./platform` export + a compiled `dist/platform.js`) and `process.cwd()` is
 * pointed at it; the CLI-bin root (`process.argv[1]`) never resolves the fake
 * package, so only the cwd fallback can.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, symlinkSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import {
  DictType, East, IntegerType, StringType, SortedMap, compareFor,
  decodeBeast2For, encodeBeast2For, encodeBeast2PagedFor, encodeEastIR, isFrozenValue, Beast2Pages,
  COLLECTION_MANIFEST_KIND, carveBeast2, encodeBeast2FenceFor, encodeCollectionManifest,
  openBeast2PagesFor, readBeast2Extents, segmentRuleFor, toEastTypeValue, variant,
} from '@elaraai/east';

import { inputBytes, loadPlatform, loadPlatformWithMetadata, loadInput, loadInputLazy, lazyInputBytesRead } from './loader.js';
import { runProgram } from './runner.js';

/**
 * Plant a self-contained fake platform package on disk and return its dir.
 * The package is named `name`, exports `./platform` (+ `./package.json` so the
 * metadata path can self-resolve), and ships a compiled `dist/platform.js`
 * whose body is `platformJs`.
 */
function makeFakeProject(name: string, platformJs: string): string {
  const root = mkdtempSync(join(tmpdir(), 'enc-loader-'));
  const proj = join(root, 'project');
  mkdirSync(join(proj, 'dist'), { recursive: true });
  writeFileSync(
    join(proj, 'package.json'),
    JSON.stringify(
      {
        name,
        version: '2.3.4',
        type: 'module',
        exports: {
          './platform': './dist/platform.js',
          './package.json': './package.json',
        },
      },
      null,
      2,
    ),
  );
  writeFileSync(join(proj, 'dist', 'platform.js'), platformJs);
  return proj;
}

/** Run `fn` with `process.cwd()` temporarily pointed at `dir`. */
async function withCwd<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const prev = process.cwd();
  process.chdir(dir);
  try {
    return await fn();
  } finally {
    process.chdir(prev);
  }
}

/** Run `fn` with `E3_RUNNER_SEARCH_DIRS` temporarily set to `value`. */
async function withRunnerSearchDirs<T>(value: string, fn: () => Promise<T>): Promise<T> {
  const prev = process.env.E3_RUNNER_SEARCH_DIRS;
  process.env.E3_RUNNER_SEARCH_DIRS = value;
  try {
    return await fn();
  } finally {
    if (prev === undefined) delete process.env.E3_RUNNER_SEARCH_DIRS;
    else process.env.E3_RUNNER_SEARCH_DIRS = prev;
  }
}

describe('loadPlatform — project-root resolution fallback', () => {
  it("resolves a project's own <name>/platform via the cwd fallback", async () => {
    const proj = makeFakeProject(
      'acme-demo',
      'export default [{ name: "acme.echo", inputs: [], output: { type: "String" }, type: "sync", fn: (x) => x }];\n',
    );
    try {
      const fns = await withCwd(proj, () => loadPlatform('acme-demo'));
      assert.equal(fns.length, 1);
      assert.equal(fns[0]!.name, 'acme.echo');
      assert.equal(fns[0]!.type, 'sync');
    } finally {
      rmSync(dirname(proj), { recursive: true, force: true });
    }
  });

  it('throws a friendly error when no require root resolves the platform', async () => {
    // Neither the CLI-bin root nor cwd has this package installed.
    await assert.rejects(
      () => loadPlatform('@elaraai/definitely-not-a-real-platform-xyz'),
      /Could not load platform package/,
    );
  });

  it('still rejects a package whose ./platform is not a PlatformFunction[]', async () => {
    const proj = makeFakeProject('acme-bad', 'export default { not: "an array" };\n');
    try {
      await assert.rejects(
        () => withCwd(proj, () => loadPlatform('acme-bad')),
        /does not export a valid platform/,
      );
    } finally {
      rmSync(dirname(proj), { recursive: true, force: true });
    }
  });
});

describe('loadPlatform — E3_RUNNER_SEARCH_DIRS (the e3 dataflow-run path)', () => {
  it('resolves a SCOPED project package by self-reference when cwd is a scratch dir', async () => {
    // Reproduces what `e3 dataflow run` actually does: the runner is spawned in
    // a scratch cwd (NOT the project), so the cwd fallback cannot help — only
    // the project root that e3 propagates via E3_RUNNER_SEARCH_DIRS can. The
    // scaffold names packages `@elaraai/<name>`, so resolution must work for a
    // SCOPED self-reference (`@elaraai/acme/platform`).
    const proj = makeFakeProject(
      '@elaraai/acme',
      'export default [{ name: "acme.apply_safety_buffer", inputs: [], output: { type: "Integer" }, type: "sync", fn: () => 0n }];\n',
    );
    const scratch = mkdtempSync(join(tmpdir(), 'enc-scratch-'));
    try {
      const fns = await withCwd(scratch, () =>
        withRunnerSearchDirs(proj, () => loadPlatform('@elaraai/acme')),
      );
      assert.equal(fns.length, 1);
      assert.equal(fns[0]!.name, 'acme.apply_safety_buffer');
    } finally {
      rmSync(dirname(proj), { recursive: true, force: true });
      rmSync(scratch, { recursive: true, force: true });
    }
  });

  it('still fails (not silently) when neither cwd nor E3_RUNNER_SEARCH_DIRS resolves it', async () => {
    const scratch = mkdtempSync(join(tmpdir(), 'enc-scratch-'));
    try {
      await assert.rejects(
        () =>
          withCwd(scratch, () =>
            withRunnerSearchDirs(scratch, () => loadPlatform('@elaraai/nope-not-here')),
          ),
        /Could not load platform package/,
      );
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});

describe('loadPlatform — a global install, whose bin links into the install', () => {
  it("resolves a package installed beside the CLI from its script's real path, with no NODE_PATH", () => {
    // npm's global layout: <prefix>/lib/node_modules holds the CLI and the
    // packages installed beside it, and the bin node is started with links
    // into the CLI's own. The walk up from the link's directory reaches no
    // node_modules; the walk up from the script's real path does. A link to
    // the CLI's bin directory stands for npm's link to its script: as a
    // junction, it links on Windows too.
    const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..');
    const prefix = mkdtempSync(join(tmpdir(), 'enc-global-'));
    const scratch = mkdtempSync(join(tmpdir(), 'enc-scratch-'));
    const platform = makeFakeProject(
      'acme-global',
      'export default [{ name: "acme.global", inputs: [], output: { type: "String" }, type: "sync", fn: () => "" }];\n',
    );
    try {
      const modules = join(prefix, 'lib', 'node_modules');
      const cli = join(modules, '@elaraai', 'east-node-cli');
      mkdirSync(cli, { recursive: true });
      cpSync(join(packageDir, 'package.json'), join(cli, 'package.json'));
      cpSync(join(packageDir, 'bin'), join(cli, 'bin'), { recursive: true });
      symlinkSync(join(packageDir, 'dist'), join(cli, 'dist'), 'junction');
      cpSync(platform, join(modules, 'acme-global'), { recursive: true });
      symlinkSync(join(cli, 'bin'), join(prefix, 'bin'), 'junction');

      const env = { ...process.env };
      delete env.NODE_PATH;
      delete env.E3_RUNNER_SEARCH_DIRS;
      const result = spawnSync(process.execPath, [join(prefix, 'bin', 'east-node.mjs'), 'version', '-p', 'acme-global'],
        { cwd: scratch, env, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /^ {2}acme-global 2\.3\.4 \(1 platform functions\)$/m, result.stdout);
    } finally {
      rmSync(prefix, { recursive: true, force: true });
      rmSync(scratch, { recursive: true, force: true });
      rmSync(dirname(platform), { recursive: true, force: true });
    }
  });
});

describe('loadPlatformWithMetadata — project-root resolution fallback', () => {
  it("reads name/version from the project's own package.json via the cwd fallback", async () => {
    const proj = makeFakeProject('acme-meta', 'export default [];\n');
    try {
      const meta = await withCwd(proj, () => loadPlatformWithMetadata('acme-meta'));
      assert.equal(meta.name, 'acme-meta');
      assert.equal(meta.version, '2.3.4');
      assert.deepEqual(meta.fns, []);
    } finally {
      rmSync(dirname(proj), { recursive: true, force: true });
    }
  });
});

describe('loadInputLazy — the input pages from its file descriptor', () => {
  const DT = DictType(IntegerType, StringType);
  const table = new SortedMap<bigint, string>(
    Array.from({ length: 2000 }, (_, i) => [BigInt(i), `row-${i}`] as [bigint, string]),
    compareFor(IntegerType),
  );

  it('serves keyed reads frozen and un-hydrated, fetching one segment per read', () => {
    const dir = mkdtempSync(join(tmpdir(), 'enc-lazy-'));
    try {
      const path = join(dir, 'table.beast2');
      writeFileSync(path, encodeBeast2PagedFor(DT)(table));
      // What the loader hands back is not yet known to be anything: asked here, of
      // the value itself, before it is read as East's sorted collection.
      const value = loadInputLazy(path);
      assert.ok(value instanceof SortedMap);
      assert.ok(isFrozenValue(value));
      assert.equal(value.size, 2000);

      const proto = Beast2Pages.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
      const originalGet = proto.get!;
      let keyed = 0;
      proto.get = function (this: unknown, ...args: unknown[]) { keyed++; return originalGet.apply(this, args); };
      try {
        assert.equal(value.get(1234n), 'row-1234');
      } finally {
        proto.get = originalGet;
      }
      assert.equal(keyed, 1, 'the keyed read reaches the pager');
      assert.equal((value as unknown as { hydrated: boolean }).hydrated, false, 'served reads never hydrate');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('falls back (undefined) for index-less blobs, non-beast2 files and missing files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'enc-lazy-'));
    try {
      const indexless = join(dir, 'whole.beast2');
      writeFileSync(indexless, encodeBeast2For(DT)(table));
      assert.equal(loadInputLazy(indexless), undefined);
      const text = join(dir, 'value.json');
      writeFileSync(text, '{}');
      assert.equal(loadInputLazy(text), undefined);
      assert.equal(loadInputLazy(join(dir, 'missing.beast2')), undefined);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('loadInputLazy — an input staged as a manifest over segment files', () => {
  const DT = DictType(IntegerType, StringType);

  /** `n` rows keyed 0..n-1. */
  const rows = (n: number): SortedMap<bigint, string> => new SortedMap<bigint, string>(
    Array.from({ length: n }, (_, i) => [BigInt(i), `row-${i}`] as [bigint, string]),
    compareFor(IntegerType),
  );

  /**
   * Stages `value` the way e3 does: the manifest at `<dir>/table.beast2` and
   * one file per segment under `<dir>/table.beast2.segments/`, named by the
   * segment's own hash.
   */
  function stageManifest(dir: string, value: SortedMap<bigint, string>): string {
    const blob = encodeBeast2PagedFor(DT)(value);
    const extents = readBeast2Extents(blob);
    const segmentDir = join(dir, 'table.beast2.segments');
    mkdirSync(segmentDir, { recursive: true });
    const fence = encodeBeast2FenceFor(IntegerType);
    const pages = openBeast2PagesFor(DT)(blob);
    const entries = Array.from({ length: extents.offsets.length }, (_, i) => {
      const segment = carveBeast2(blob, i, i + 1, extents);
      const hash = createHash('sha256').update(segment).digest('hex');
      writeFileSync(join(segmentDir, `${hash}.beast2`), segment);
      return { hash, fence: fence(pages.fence(i)), count: BigInt(extents.counts[i]!), bytes: BigInt(segment.byteLength) };
    });
    const path = join(dir, 'table.beast2');
    writeFileSync(path, encodeCollectionManifest({
      kind: COLLECTION_MANIFEST_KIND,
      level: 0n,
      type: toEastTypeValue(DT),
      rule: segmentRuleFor(DT),
      header: 'header',
      entries,
    }));
    return path;
  }

  it('is the collection the manifest describes, read one segment at a time', () => {
    const dir = mkdtempSync(join(tmpdir(), 'enc-manifest-'));
    try {
      const table = rows(20_000);
      const path = stageManifest(dir, table);
      const value = loadInputLazy(path);
      assert.ok(value instanceof SortedMap);
      assert.ok(isFrozenValue(value));
      assert.equal(value.size, 20_000);

      // A keyed read decodes ONE segment: the fences came with the manifest,
      // so the bisect reads nothing, and only the owning segment's file is
      // opened. That is the whole claim of staging by link.
      const before = lazyInputBytesRead(value)!;
      assert.equal(value.get(9_999n), 'row-9999');
      const after = lazyInputBytesRead(value)!;
      assert.ok(after > before, 'the read reached a segment file');
      assert.ok(after < 20_000 * 8, `one segment, not the value: ${after} bytes`);
      assert.equal((value as unknown as { hydrated: boolean }).hydrated, false, 'served reads never hydrate');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('iterates the whole collection in canonical order', () => {
    const dir = mkdtempSync(join(tmpdir(), 'enc-manifest-'));
    try {
      const value = loadInputLazy(stageManifest(dir, rows(5_000))) as SortedMap<bigint, string>;
      let n = 0n;
      for (const [key, row] of value) {
        assert.equal(key, n);
        assert.equal(row, `row-${n}`);
        n++;
      }
      assert.equal(n, 5_000n);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('is the value the eager load splices from the same files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'enc-manifest-'));
    try {
      const table = rows(5_000);
      const path = stageManifest(dir, table);
      const eager = loadInput(path, toEastTypeValue(DT)) as SortedMap<bigint, string>;
      assert.equal(eager.size, 5_000);
      assert.equal(eager.get(4_999n), 'row-4999');
      const lazy = loadInputLazy(path) as SortedMap<bigint, string>;
      assert.deepEqual([...lazy.keys()], [...eager.keys()]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('falls back to the eager load when a segment file is missing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'enc-manifest-'));
    try {
      const path = stageManifest(dir, rows(5_000));
      rmSync(join(dir, 'table.beast2.segments'), { recursive: true, force: true });
      assert.equal(loadInputLazy(path), undefined);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /**
   * A host that places segments as the runner reads them, on a thread of its
   * own — the runner waits on its own thread — until stopped: each segment of
   * `segmentDir` asked for, from `store`, where they were moved; or, given a
   * refusal, why it cannot.
   */
  function host(segmentDir: string, store: string, refusal?: string): { stop: () => Promise<string[]> } {
    const worker = new Worker(`
      const { parentPort, workerData } = require('node:worker_threads');
      const { copyFileSync, existsSync, readdirSync, renameSync, writeFileSync } = require('node:fs');
      const { join } = require('node:path');
      const { segmentDir, store, refusal } = workerData;
      const placed = [];
      const serve = () => {
        for (const name of readdirSync(segmentDir)) {
          if (!name.endsWith('.want')) continue;
          const segment = name.slice(0, -'.want'.length);
          const file = join(segmentDir, segment);
          if (placed.includes(segment) || existsSync(file)) continue;
          placed.push(segment);
          if (refusal !== undefined) {
            // Written whole, as e3's host writes it: under a name of its own,
            // then renamed into place, so a runner that finds it reads all of it.
            writeFileSync(file + '.error.partial', refusal);
            renameSync(file + '.error.partial', file + '.error');
          } else {
            copyFileSync(join(store, segment), file + '.placing');
            renameSync(file + '.placing', file);
          }
        }
      };
      const timer = setInterval(serve, 2);
      parentPort.on('message', () => { clearInterval(timer); parentPort.postMessage(placed); });
    `, { eval: true, workerData: { segmentDir, store, refusal } });
    return {
      stop: async () => {
        const placed = new Promise<string[]>((resolve) => worker.once('message', resolve));
        worker.postMessage('stop');
        const names = await placed;
        await worker.terminate();
        return names;
      },
    };
  }

  /** Runs `fn` with the host placing segments as they are read. */
  function fetching<T>(fn: () => T): T {
    const saved = process.env.E3_FETCH_SEGMENTS;
    process.env.E3_FETCH_SEGMENTS = '1';
    try {
      return fn();
    } finally {
      if (saved === undefined) delete process.env.E3_FETCH_SEGMENTS;
      else process.env.E3_FETCH_SEGMENTS = saved;
    }
  }

  /** Moves a staged manifest's segment files out, to where its host places
   *  them from. */
  function unplace(dir: string): { segmentDir: string; store: string; segments: number } {
    const segmentDir = join(dir, 'table.beast2.segments');
    const store = join(dir, 'store');
    mkdirSync(store);
    const names = readdirSync(segmentDir);
    for (const name of names) renameSync(join(segmentDir, name), join(store, name));
    return { segmentDir, store, segments: names.length };
  }

  it('asks the host for each segment it reads, when the host places them as they are read', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'enc-manifest-'));
    try {
      const path = stageManifest(dir, rows(20_000));
      const { segmentDir, store, segments } = unplace(dir);
      assert.ok(segments > 4, `precondition: several segments, got ${segments}`);
      const placing = host(segmentDir, store);
      let row: string | undefined;
      let size = 0;
      try {
        fetching(() => {
          const value = loadInputLazy(path) as SortedMap<bigint, string>;
          size = value.size;
          row = value.get(9_999n);
        });
      } finally {
        const placed = await placing.stop();
        assert.equal(placed.length, 1, `the one segment the read touched was asked for, of ${segments}: ${placed.join(', ')}`);
      }
      assert.equal(size, 20_000, 'the size is the manifest\'s, and asks for nothing');
      assert.equal(row, 'row-9999');

      // The eager load splices every segment, and asks for each it lacks.
      const all = host(segmentDir, store);
      try {
        const eager = fetching(() => loadInput(path, toEastTypeValue(DT))) as SortedMap<bigint, string>;
        assert.equal(eager.size, 20_000);
      } finally {
        assert.equal((await all.stop()).length, segments - 1, 'every segment not placed already');
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails with the host's words when the host cannot place a segment", async () => {
    const dir = mkdtempSync(join(tmpdir(), 'enc-manifest-'));
    try {
      const path = stageManifest(dir, rows(20_000));
      const { segmentDir, store } = unplace(dir);
      const refusing = host(segmentDir, store, 'the store is throttling');
      try {
        assert.throws(
          () => fetching(() => (loadInputLazy(path) as SortedMap<bigint, string>).get(9_999n)),
          (err: unknown) => err instanceof Error && /^beast2 v5: manifest segment .*\.beast2 cannot be placed: the store is throttling$/.test(err.message),
        );
      } finally {
        await refusing.stop();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('holds an empty collection with no segment files at all', () => {
    const dir = mkdtempSync(join(tmpdir(), 'enc-manifest-'));
    try {
      const path = stageManifest(dir, rows(0));
      assert.equal((loadInputLazy(path) as SortedMap<bigint, string>).size, 0);
      assert.equal((loadInput(path, toEastTypeValue(DT)) as SortedMap<bigint, string>).size, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('measures a staged input by the value it names, not by the manifest file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'enc-manifest-'));
    try {
      const path = stageManifest(dir, rows(20_000));
      const segmentDir = join(dir, 'table.beast2.segments');
      const value = readdirSync(segmentDir).reduce((sum, name) => sum + statSync(join(segmentDir, name)).size, statSync(path).size);
      assert.equal(inputBytes(path), value);
      assert.ok(statSync(path).size * 10 < value, 'the manifest file is a small fraction of the value');

      const blob = join(dir, 'blob.beast2');
      writeFileSync(blob, encodeBeast2PagedFor(DT)(rows(1_000)));
      assert.equal(inputBytes(blob), statSync(blob).size, 'a blob is its own file');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a program opens it lazily, or decodes it whole when told to, and answers the same', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'enc-manifest-'));
    try {
      const path = stageManifest(dir, rows(20_000));
      const irPath = join(dir, 'program.beast2');
      writeFileSync(irPath, encodeEastIR(East.function([DT], StringType, ($, table) => table.get(9_999n)).toIR()));
      const outputPath = join(dir, 'output.beast2');

      const run = async (decode: 'lazy' | 'whole'): Promise<string[]> => {
        const lines: string[] = [];
        const original = console.error;
        console.error = (...args: unknown[]) => { lines.push(args.map(String).join(' ')); };
        try {
          await runProgram(irPath, [], [], [path], outputPath, true, decode === 'lazy' ? variant('lazy', null) : variant('whole', null));
        } finally {
          console.error = original;
        }
        assert.equal(decodeBeast2For(StringType)(new Uint8Array(readFileSync(outputPath))), 'row-9999');
        return lines;
      };
      const lazy = await run('lazy');
      assert.ok(lazy.some((line) => line.includes('input 0: opened lazily')), lazy.join('\n'));
      const whole = await run('whole');
      assert.ok(whole.some((line) => /input 0: decoded whole — \+[\d.]+ (B|KB|MB) resident/.test(line)), whole.join('\n'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('holds no descriptor per segment file while the body iterates', { skip: existsSync('/proc/self/fd') ? false : 'counts descriptors in /proc/self/fd' }, () => {
    // An index build over one partition iterates the whole primary, and a
    // descriptor held per segment ran out of them — EMFILE — around a million
    // rows at the common limit of 1024.
    const dir = mkdtempSync(join(tmpdir(), 'enc-manifest-'));
    try {
      const value = loadInputLazy(stageManifest(dir, rows(60_000))) as SortedMap<bigint, string>;
      const segments = readdirSync(join(dir, 'table.beast2.segments')).length;
      assert.ok(segments > 20, `precondition: many segment files, got ${segments}`);
      const descriptors = (): number => readdirSync('/proc/self/fd').length;

      const before = descriptors();
      let n = 0n;
      for (const [key] of value) {
        assert.equal(key, n);
        n++;
      }
      assert.equal(n, 60_000n);
      const held = descriptors() - before;
      assert.ok(held <= 1, `iterating ${segments} segment files left ${held} descriptors open`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
