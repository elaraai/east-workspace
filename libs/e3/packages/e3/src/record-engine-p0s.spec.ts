/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Regression suite for Layer 1 record index engine P0/P1 fixes:
 * - root-level `recursive()` refusal in `index.nestedSeries` (+ `rows({ ..., f: recursive() })` support)
 * - linked-IR purity re-check in `export_` + cross-runner index import resolution
 * - `index.area` `within()` rejection of `NaN` / `±Infinity` box coordinates & extents
 * - definition-time validation guards (mutable keys, prototype keys, non-array `on`, unknown nested options)
 * - 64-bit signed integer overflow guards (`PROGRAM_FNS.addedTotals`, `NESTED_FNS.sharedTotals`)
 * - location-free generated index IR (line-number invariance)
 * - hoisted `diff` in `entryMaintenance`, `index.entries` `byPatch`, and conflict early-exit
 * - `nestedSeries` sparse `Dict.range` totals/subtotals and empty `tilesWithin` `reaches` guard
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  ArrayType, AsyncFunctionType, BooleanType, DateTimeType, DictType, East, FloatType, FunctionType, IntegerType, NullType,
  RecursiveType, SortedMap, SortedSet, StringType, StructType,
  compareFor, encodeEastIR, none, sha256Hex, some, toEastTypeValue, variant,
} from '@elaraai/east';
import { DELTA_CONFLICT } from '@elaraai/e3-types';
import { export_ } from './export.js';
import { index } from './index-input.js';
import { readersOn } from './index-read.js';
import { package_ } from './package.js';
import { record } from './record.js';
import { NESTED_FNS } from './record-nested-programs.js';
import { PROGRAM_FNS, buildMutationProgram, builtIndex, indexBuildProgram, indexMaintenance, summaryMergeProgram } from './record-programs.js';

const INTEGER_MAX = (1n << 63n) - 1n;
const INTEGER_MIN = -(1n << 63n);

describe('record index engine P0s', () => {
  describe('index.nestedSeries root recursive() refusal and rows() alternative', () => {
    const Job = StructType({ start: DateTimeType, end: DateTimeType, title: StringType });
    const Node = RecursiveType((Self) => StructType({
      name: StringType,
      jobs: DictType(StringType, Job),
      children: DictType(StringType, Self),
    }));

    it('forbids recursive() directly on a record root row in TypeScript and at definition time', () => {
      assert.throws(
        () => record('nodes', DictType(StringType, Node), {
          initial: new Map(),
          indexes: (idx) => ({
            in_time: idx.nestedSeries({
              // @ts-expect-error — root row cannot declare recursive() directly
              collections: { jobs: idx.nestedSeries.items({ from: 'start', to: 'end' }), children: idx.nestedSeries.recursive() },
              tile: 'day',
            }),
          }),
        }),
        /cannot declare recursive\(\) directly — declare 'children' with rows\(\{ …, children: recursive\(\) \}\)/,
      );
    });

    it('supports recursive root rows when the recursive field is declared with rows({ ..., children: recursive() })', () => {
      const rec = record('nodes', DictType(StringType, Node), {
        initial: new Map(),
        indexes: (idx) => ({
          in_time: idx.nestedSeries({
            collections: {
              jobs: idx.nestedSeries.items({ from: 'start', to: 'end' }),
              children: idx.nestedSeries.rows({
                jobs: idx.nestedSeries.items({ from: 'start', to: 'end' }, { rollup: true }),
                children: idx.nestedSeries.recursive(),
              }),
            },
            tile: 'day',
          }),
        }),
      });
      const def = rec.indexes.in_time;
      const runBuild = indexBuildProgram(rec.type, def).compile([]) as (
        piece: unknown, emit: (entry: unknown, value: unknown) => null,
      ) => unknown;
      const t0 = new Date('2026-06-01T00:00:00.000Z');
      const t1 = new Date('2026-06-01T02:00:00.000Z');
      const leaf = { name: 'leaf', jobs: new SortedMap([['j2', { start: t0, end: t1, title: 'child job' }]]), children: new SortedMap() };
      const root = { name: 'root', jobs: new SortedMap([['j1', { start: t0, end: t1, title: 'root job' }]]), children: new SortedMap([['c1', leaf]]) };
      const emitted: Array<{ entry: unknown; value: unknown }> = [];
      runBuild(new SortedMap([['r1', root]]), (entry, value) => { emitted.push({ entry, value }); return null; });
      // Expect root job ('jobs'), child job ('children.jobs'), and rolled-up subtree entry on root.
      assert.ok(emitted.length >= 3, `expected root + descendant + subtree entries, got ${emitted.length}`);
      const lean = (def.nested!.lean as { toIR(): { compile(args: unknown[]): (k: unknown, v: unknown) => unknown } }).toIR().compile([]);
      const stripped = lean('r1', root) as { jobs: Map<string, unknown>; children: Map<string, { jobs: Map<string, unknown> }> };
      assert.equal(stripped.jobs.size, 0, 'root jobs emptied');
      assert.equal(stripped.children.get('c1')!.jobs.size, 0, 'descendant jobs emptied');
    });
  });

  describe('export_ linked-IR purity enforcement and cross-runner index imports', () => {
    const Row = StructType({ n: IntegerType, tag: StringType });
    const log = East.platform('log', [StringType], NullType);
    const impureFn = East.function([IntegerType], IntegerType, ($, n) => {
      $(log(East.print(n)));
      return n.add(1n);
    });
    const pureFn = East.function([IntegerType], IntegerType, (_$, n) => n.multiply(2n));
    const asyncFn = East.asyncFunction([IntegerType], IntegerType, (_$, n) => n.add(1n));
    const manifest = East.exportFunctions('helpers', '1.0.0', { impure: impureFn, pure: pureFn, asyncPure: asyncFn }, {
      providers: { log: 'east-node-std' },
    });
    const impImpure = East.importFunction('helpers', 'impure', FunctionType([IntegerType], IntegerType));
    const impPure = East.importFunction('helpers', 'pure', FunctionType([IntegerType], IntegerType));
    const impAsync = East.importFunction('helpers', 'asyncPure', AsyncFunctionType([IntegerType], IntegerType));

    async function tryExport(pkg: ReturnType<typeof package_>): Promise<void> {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e3-p0-export-'));
      try {
        await export_(pkg, path.join(dir, 'pkg.zip'), { functions: [manifest] });
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }

    it('rejects East.importFunction smuggling a platform call into an index', async () => {
      const rec = record('items', DictType(StringType, Row), {
        initial: new Map(),
        indexes: (idx) => ({
          by_impure: idx.key(East.function([StringType, Row], IntegerType, (_$, _k, row) => impImpure(row.n)), {
            runner: { runtime: 'east-node' },
          }),
        }),
      });
      const pkg = package_('impure-index', '1.0.0', rec);
      await assert.rejects(() => tryExport(pkg), /must not call platform functions \(found 'log'\)/);
    });

    it('rejects East.importFunction smuggling a platform call into a mutation', async () => {
      const rec = record('items', DictType(StringType, Row), {
        initial: new Map(),
        mutations: (mut) => ({
          bump: mut.edit(East.function([DictType(StringType, Row), StringType, StructType({
            set: FunctionType([StringType, Row], NullType),
            delete: FunctionType([StringType], NullType),
            update: FunctionType([StringType, East.patchesFor(Row).patchType], NullType),
          })], NullType, ($, _state, k, edit) => {
            $(edit.set(k, { n: impImpure(1n), tag: 'a' }));
          }), { runner: { runtime: 'east-node' } }),
        }),
      });
      const pkg = package_('impure-mut', '1.0.0', rec);
      await assert.rejects(() => tryExport(pkg), /must not call platform functions \(found 'log'\)/);
    });

    it('rejects East.importFunction smuggling a platform call into a migration', async () => {
      const rec = record('items', DictType(StringType, Row), {
        initial: new Map(),
        migrations: (mig) => [
          mig.rows('m1', East.function([StringType, Row], Row, (_$, _k, row) => ({ n: impImpure(row.n), tag: row.tag })), {
            runner: { runtime: 'east-node' },
          }),
        ],
      });
      const pkg = package_('impure-mig', '1.0.0', rec);
      await assert.rejects(() => tryExport(pkg), /must not call platform functions \(found 'log'\)/);
    });

    it('rejects nested AsyncFunction / CallAsync imported via East.importFunction or declared inline', async () => {
      assert.throws(
        () => record('items', DictType(StringType, Row), {
          initial: new Map(),
          indexes: (idx) => ({
            by_inline_async: idx.key(East.function([StringType, Row], IntegerType, ($, _k, row) => {
              const _nested = $.const(East.asyncFunction([IntegerType], IntegerType, (_$, n) => n));
              return row.n;
            })),
          }),
        }),
        /must be a synchronous East function/,
      );

      const rec = record('items', DictType(StringType, Row), {
        initial: new Map(),
        indexes: (idx) => ({
          by_imported_async: idx.key(East.function([StringType, Row], IntegerType, ($, _k, row) => {
            const _imported = $.const(impAsync);
            return row.n;
          }), { runner: { runtime: 'east-node' } }),
        }),
      });
      const pkg = package_('impure-async', '1.0.0', rec);
      await assert.rejects(() => tryExport(pkg), /must be a synchronous East function/);
    });

    it('resolves index imports across every Dict mutation runner', async () => {
      const rec = record('items', DictType(StringType, Row), {
        initial: new Map(),
        indexes: (idx) => ({
          by_pure: idx.key(East.function([StringType, Row], IntegerType, (_$, _k, row) => impPure(row.n)), {
            runner: { runtime: 'east-py' },
          }),
        }),
        mutations: (mut) => ({
          patch: mut.patch({ runner: { runtime: 'east-node' } }),
        }),
      });
      const pkg = package_('cross-runner', '1.0.0', rec);
      await tryExport(pkg);
    });
  });

  describe('index.area within() rejects NaN and ±Infinity box coordinates/extents', () => {
    const Box = StructType({ x: FloatType, y: FloatType, w: FloatType, h: FloatType });
    const BoxesType = DictType(StringType, Box);

    for (const at of ['corner', 'centre'] as const) {
      it(`ignores NaN and ±Infinity boxes when at='${at}'`, () => {
        const rec = record('boxes', BoxesType, {
          initial: new Map(),
          indexes: (idx) => ({
            by_area: idx.area({ x: 'x', y: 'y', width: 'w', height: 'h', at, cell: 1 }),
          }),
        });
        const def = rec.indexes.by_area;
        const inp = index(def);
        const build = indexBuildProgram(rec.type, def).compile([]) as (
          piece: unknown, emit: (entry: unknown, value: unknown) => null,
        ) => unknown;

        const rows = new SortedMap<string, { x: number; y: number; w: number; h: number }>([
          ['good', { x: 5, y: 5, w: 2, h: 2 }],
          ['nan-width', { x: 5, y: 5, w: Number.NaN, h: 2 }],
          ['nan-height', { x: 5, y: 5, w: 2, h: Number.NaN }],
          ['nan-x', { x: Number.NaN, y: 5, w: 2, h: 2 }],
          ['inf-width', { x: 5, y: 5, w: Number.POSITIVE_INFINITY, h: 2 }],
          ['neg-inf-x-pos-inf-w', { x: Number.NEGATIVE_INFINITY, y: 5, w: Number.POSITIVE_INFINITY, h: 2 }],
          ['inf-y', { x: 5, y: Number.POSITIVE_INFINITY, w: 2, h: 2 }],
        ]);
        const entryKeyType = (inp.type as DictType<StructType<{ ik: typeof def.keyType; k: typeof StringType }>, typeof Box>).key;
        const idxEntries = new SortedMap<unknown, unknown>(undefined, compareFor(toEastTypeValue(entryKeyType)));
        build(rows, (entry, value) => { idxEntries.set(entry, value); return null; });

        const readFn = East.compile(East.function([inp.type], BoxesType, ($, entries) => {
          const reader = readersOn(inp, entries) as unknown as {
            within(w: { x: number; y: number; width: number; height: number }): {
              collect($: unknown): unknown;
            };
          };
          return reader.within({ x: 0, y: 0, width: 20, height: 20 }).collect($) as never;
        }), []) as (entries: unknown) => SortedMap<string, unknown>;

        assert.deepEqual([...readFn(idxEntries).keys()], ['good']);
      });
    }
  });

  describe('definition-time validation guards', () => {
    const Row = StructType({
      name: StringType,
      arr: ArrayType(StringType),
      dict: DictType(StringType, IntegerType),
      x: FloatType,
      y: FloatType,
      start: DateTimeType,
      end: DateTimeType,
      items: DictType(StringType, StructType({ start: DateTimeType, end: DateTimeType })),
      vals: DictType(DateTimeType, FloatType),
    });

    it('refuses mutable key types at definition time', () => {
      assert.throws(() => record('r', DictType(StringType, Row), {
        initial: new Map(),
        indexes: (idx) => ({ bad: idx.on(['arr'] as never) }),
      }), /mutable/);
      assert.throws(() => record('r', DictType(StringType, Row), {
        initial: new Map(),
        indexes: (idx) => ({
          bad: idx.key(East.function([StringType, Row], ArrayType(StringType), (_$, _k, row) => row.arr)),
        }),
      }), /mutable/);
      assert.throws(() => record('r', DictType(StringType, Row), {
        initial: new Map(),
        indexes: (idx) => ({ bad: idx.area({ on: ['arr'] as never, x: 'x', y: 'y', cell: 1 }) }),
      }), /mutable/);
      assert.throws(() => record('r', DictType(StringType, Row), {
        initial: new Map(),
        indexes: (idx) => ({ bad: idx.flatSeries({ key: 'arr' as never, from: 'start', to: 'end', tile: 'day' }) }),
      }), /mutable/);
      assert.throws(() => record('r', DictType(StringType, Row), {
        initial: new Map(),
        indexes: (idx) => ({ bad: idx.summary({ on: ['dict'] as never, key: 'name', from: 'start', to: 'end', tile: 'day' }) }),
      }), /mutable/);
    });

    it('refuses prototype property names like toString and constructor', () => {
      assert.throws(() => record('r', DictType(StringType, Row), {
        initial: new Map(),
        indexes: (idx) => ({ bad: idx.on(['toString'] as never) }),
      }), /unknown row field 'toString'/);
      assert.throws(() => record('r', DictType(StringType, Row), {
        initial: new Map(),
        indexes: (idx) => ({ bad: idx.interval({ from: 'constructor' as never, to: 'end' }) }),
      }), /unknown row field 'constructor'/);
      assert.throws(() => record('r', DictType(StringType, Row), {
        initial: new Map(),
        indexes: (idx) => ({ bad: idx.area({ x: 'toString' as never, y: 'y', cell: 1 }) }),
      }), /unknown row field 'toString'/);
      assert.throws(() => record('r', DictType(StringType, Row), {
        initial: new Map(),
        indexes: (idx) => ({ bad: idx.flatSeries({ key: 'valueOf' as never, from: 'start', to: 'end', tile: 'day' }) }),
      }), /unknown row field 'valueOf'/);
      assert.throws(() => record('r', DictType(StringType, Row), {
        initial: new Map(),
        indexes: (idx) => ({ bad: idx.entries('constructor' as never) }),
      }), /no field of the rows/);
      assert.throws(() => record('r', DictType(StringType, Row), {
        initial: new Map(),
        indexes: (idx) => ({
          bad: idx.nestedSeries({ collections: { toString: idx.nestedSeries.values() } as never, tile: 'day' }),
        }),
      }), /unknown row field 'toString'/);
      assert.throws(() => record('r', DictType(StringType, Row), {
        initial: new Map(),
        indexes: (idx) => ({
          bad: idx.nestedSeries({ collections: { items: idx.nestedSeries.items({ from: 'toString' as never, to: 'end' }) }, tile: 'day' }),
        }),
      }), /no field of the items/);
    });

    it('refuses non-array `on`, non-object area spec, and unknown nestedSeries options', () => {
      assert.throws(() => record('r', DictType(StringType, Row), {
        initial: new Map(),
        indexes: (idx) => ({ bad: idx.on('name' as never) }),
      }), /as a list|list of row field names/);
      assert.throws(() => record('r', DictType(StringType, Row), {
        initial: new Map(),
        indexes: (idx) => ({ bad: idx.interval({ on: 'name' as never, from: 'start', to: 'end' }) }),
      }), /list of row field names/);
      assert.throws(() => record('r', DictType(StringType, Row), {
        initial: new Map(),
        indexes: (idx) => ({ bad: idx.area(null as never) }),
      }), /takes an options object/);
      assert.throws(() => record('r', DictType(StringType, Row), {
        initial: new Map(),
        indexes: (idx) => ({
          bad: idx.nestedSeries({ collections: { vals: idx.nestedSeries.values({ rollups: 'sum' } as never) }, tile: 'day' }),
        }),
      }), /takes rollup, not rollups/);
      assert.throws(() => record('r', DictType(StringType, Row), {
        initial: new Map(),
        indexes: (idx) => ({
          bad: idx.nestedSeries({ collections: { items: idx.nestedSeries.items({ from: 'start', to: 'end' }, { rollups: true } as never) }, tile: 'day' }),
        }),
      }), /takes rollup, not rollups/);
      assert.throws(() => record('r', DictType(StringType, Row), {
        initial: new Map(),
        indexes: (idx) => ({
          bad: idx.nestedSeries({ collections: { items: idx.nestedSeries.items({ from: 'start', to: 'end', at: 'start' } as never) }, tile: 'day' }),
        }),
      }), /times takes from, to, not at/);
      assert.throws(() => record('r', DictType(StringType, Row), {
        initial: new Map(),
        indexes: (idx) => ({
          bad: idx.nestedSeries({ collections: { items: idx.nestedSeries.items(null as never) }, tile: 'day' }),
        }),
      }), /times must be/);
      const Parent = StructType({
        children: DictType(StringType, StructType({ vals: DictType(DateTimeType, FloatType) })),
      });
      assert.throws(() => record('p', DictType(StringType, Parent), {
        initial: new Map(),
        indexes: (idx) => ({
          bad: idx.nestedSeries({
            collections: { children: idx.nestedSeries.rows({ vals: idx.nestedSeries.values({ rollup: { fold: 'sum', aggregate: 'sum', extra: true } as never }) }) },
            tile: 'day',
          }),
        }),
      }), /is no rollup/);
    });
  });

  describe('64-bit signed integer overflow guards', () => {
    it('guards PROGRAM_FNS.addedTotals against positive and negative wraparound', () => {
      const add = East.compile(PROGRAM_FNS.addedTotals, []) as (
        a: { count: bigint; ms: bigint },
        b: { count: bigint; ms: bigint },
      ) => { count: bigint; ms: bigint };

      assert.deepEqual(add({ count: INTEGER_MAX, ms: INTEGER_MAX }, { count: -1n, ms: -1n }), { count: INTEGER_MAX - 1n, ms: INTEGER_MAX - 1n });
      assert.deepEqual(add({ count: INTEGER_MIN, ms: INTEGER_MIN }, { count: 1n, ms: 1n }), { count: INTEGER_MIN + 1n, ms: INTEGER_MIN + 1n });
      assert.throws(() => add({ count: INTEGER_MAX, ms: 0n }, { count: 1n, ms: 0n }), /overflows 64-bit Integer/);
      assert.throws(() => add({ count: 0n, ms: INTEGER_MAX }, { count: 0n, ms: 1n }), /overflows 64-bit Integer/);
      assert.throws(() => add({ count: INTEGER_MIN, ms: 0n }, { count: -1n, ms: 0n }), /overflows 64-bit Integer/);
      assert.throws(() => add({ count: 0n, ms: INTEGER_MIN }, { count: 0n, ms: -1n }), /overflows 64-bit Integer/);
    });

    it('guards NESTED_FNS.sharedTotals against ms overflow', () => {
      const total = East.compile(NESTED_FNS.sharedTotals, []) as (shares: Array<{ tile: Date; ms: bigint }>) => unknown;
      const tile = new Date('2026-01-01T00:00:00.000Z');
      assert.throws(
        () => total([{ tile, ms: INTEGER_MAX }, { tile, ms: 1n }]),
        /sum past the largest Integer/,
      );
    });
  });

  describe('location-free generated index IR', () => {
    const Row = StructType({
      site: StringType,
      x: FloatType,
      y: FloatType,
      start: DateTimeType,
      end: DateTimeType,
      entries: DictType(StringType, IntegerType),
      jobs: DictType(StringType, StructType({ start: DateTimeType, end: DateTimeType })),
    });
    const RecType = DictType(StringType, Row);

    const hashOf = (fn: { toIR(): { source_map: { entries(): readonly (readonly { filename: string }[])[] } } }): string => {
      const ir = fn.toIR();
      const files = ir.source_map.entries().flat().map((loc) => loc.filename);
      assert.deepEqual(files, [], 'generated index function must carry no source locations');
      return sha256Hex(encodeEastIR(ir as never));
    };

    it('produces byte-identical IR across different source lines for every generated index kind', () => {
      const a = record('a', RecType, {
        initial: new Map(),
        indexes: (idx) => ({
          by_site: idx.on(['site']),
          by_interval: idx.interval({ from: 'start', to: 'end' }),
          by_area: idx.area({ x: 'x', y: 'y', cell: 1 }),
          by_series: idx.flatSeries({ key: 'site', from: 'start', to: 'end', tile: 'day' }),
          by_summary: idx.summary({ key: 'site', from: 'start', to: 'end', tile: 'day' }),
          by_totals: idx.totals({ from: 'start', to: 'end', tile: 'day' }),
          by_entries: idx.entries('entries'),
        }),
      });
      // Deliberately declared on different lines below:
      const b = record('a', RecType, {
        initial: new Map(),
        indexes: (idx) => ({
          by_site: idx.on(['site']),
          by_interval: idx.interval({ from: 'start', to: 'end' }),
          by_area: idx.area({ x: 'x', y: 'y', cell: 1 }),
          by_series: idx.flatSeries({ key: 'site', from: 'start', to: 'end', tile: 'day' }),
          by_summary: idx.summary({ key: 'site', from: 'start', to: 'end', tile: 'day' }),
          by_totals: idx.totals({ from: 'start', to: 'end', tile: 'day' }),
          by_entries: idx.entries('entries'),
        }),
      });
      for (const name of Object.keys(a.indexes) as Array<keyof typeof a.indexes>) {
        const ia = builtIndex(a, a.indexes[name]);
        const ib = builtIndex(b, b.indexes[name]);
        assert.equal(hashOf(ia.keyFn as never), hashOf(ib.keyFn as never), `${name}.keyFn`);
        if (ia.valueFn !== undefined && ib.valueFn !== undefined) {
          assert.equal(hashOf(ia.valueFn as never), hashOf(ib.valueFn as never), `${name}.valueFn`);
        }
        assert.equal(
          sha256Hex(encodeEastIR(indexBuildProgram(a.type, ia))),
          sha256Hex(encodeEastIR(indexBuildProgram(b.type, ib))),
          `${name}.buildIr`,
        );
        if (ia.mergeFn !== undefined && ib.mergeFn !== undefined) {
          assert.equal(
            sha256Hex(encodeEastIR(summaryMergeProgram(ia))),
            sha256Hex(encodeEastIR(summaryMergeProgram(ib))),
            `${name}.mergeIr`,
          );
        }
      }

      const na = record('na', RecType, {
        initial: new Map(),
        indexes: (idx) => ({ in_time: idx.nestedSeries({ collections: { jobs: idx.nestedSeries.items({ from: 'start', to: 'end' }) }, tile: 'day' }) }),
      });
      const nb = record('na', RecType, {
        initial: new Map(),
        indexes: (idx) => ({ in_time: idx.nestedSeries({ collections: { jobs: idx.nestedSeries.items({ from: 'start', to: 'end' }) }, tile: 'day' }) }),
      });
      assert.equal(hashOf(na.indexes.in_time.keyFn as never), hashOf(nb.indexes.in_time.keyFn as never), 'nestedSeries.keyFn');
      assert.equal(hashOf(na.indexes.in_time.nested!.lean as never), hashOf(nb.indexes.in_time.nested!.lean as never), 'nestedSeries.lean');
      assert.equal(hashOf(na.indexes.in_time.nested!.byPatch as never), hashOf(nb.indexes.in_time.nested!.byPatch as never), 'nestedSeries.byPatch');
    });
  });

  describe('entryMaintenance hoisting, index.entries byPatch, and conflict early-exit', () => {
    it('index.entries byPatch produces 0 ops on unrelated scalar edits and matches whole-row diff on Dict edits', () => {
      const Row = StructType({ label: StringType, data: DictType(StringType, IntegerType) });
      const rec = record('r', DictType(StringType, Row), {
        initial: new Map(),
        indexes: (idx) => ({ by_data: idx.entries('data') }),
      });
      const maintain = East.compile(indexMaintenance(rec, rec.indexes.by_data), []) as (
        key: string,
        held: ReturnType<typeof some> | typeof none,
        next: ReturnType<typeof some> | typeof none,
        patch: ReturnType<typeof some> | typeof none,
      ) => SortedMap<{ ik: string; k: string }, unknown>;
      const diffRow = East.compile(East.patchesFor(Row).diff, []) as (a: unknown, b: unknown) => unknown;

      const before = { label: 'v1', data: new SortedMap([['a', 1n], ['b', 2n], ['c', 3n]]) };
      const scalarChanged = { label: 'v2', data: new SortedMap([['a', 1n], ['b', 2n], ['c', 3n]]) };
      assert.equal(maintain('r1', some(before), some(scalarChanged), some(diffRow(before, scalarChanged))).size, 0);

      const dictChanged = { label: 'v1', data: new SortedMap([['a', 10n], ['c', 3n], ['d', 4n]]) };
      const byPatch = maintain('r1', some(before), some(dictChanged), some(diffRow(before, dictChanged)));
      const whole = maintain('r1', some(before), some(dictChanged), none);
      assert.deepEqual([...byPatch.entries()], [...whole.entries()]);
      assert.equal(byPatch.size, 3); // update a, delete b, insert d
    });

    it('ends a write at its first stale row: its conflict, nothing of that row or a later one, and no index\'s maintenance of either', () => {
      const Row = StructType({ status: StringType, explode: BooleanType });
      const rec = record('r', DictType(StringType, Row), {
        initial: new Map(),
        indexes: (idx) => ({
          // Throws if dead index maintenance runs on a row marked `explode: true`.
          by_status: idx.key(East.function([StringType, Row], StringType, ($, _k, row) => {
            $.if(row.explode, ($) => { $.error('dead index maintenance ran after conflict'); });
            return row.status;
          })),
        }),
        mutations: (mut) => ({
          patch: mut.patch(),
          delMissing: mut.edit(East.function([DictType(StringType, Row), StringType, StructType({
            set: FunctionType([StringType, Row], NullType),
            delete: FunctionType([StringType], NullType),
            update: FunctionType([StringType, East.patchesFor(Row).patchType], NullType),
          })], NullType, ($, _state, k, edit) => {
            $(edit.set('bomb', { status: 'ok', explode: true }));
            $(edit.delete(k));
          })),
        }),
      });
      const state = new SortedMap([['bomb', { status: 'live', explode: true }]]);
      const diffRow = East.compile(East.patchesFor(Row).diff, []) as (a: unknown, b: unknown) => unknown;

      // 1. All 5 stale-patch conflict cases must emit ONLY DELTA_CONFLICT (zero primary or dead index ops).
      const patchProg = buildMutationProgram(rec, rec.mutations.patch).compile([]) as (
        s: unknown, p: unknown, emit: (k: unknown, v: unknown) => null,
      ) => unknown;
      const runPatch = (patchVal: unknown, held = state): string[] => {
        const out: string[] = [];
        patchProg(held, patchVal, (k) => { out.push((k as { type: string }).type); return null; });
        return out;
      };
      // (a) stale row update
      assert.deepEqual(
        runPatch(variant('patch', new SortedMap([
          ['bomb', variant('update', diffRow({ status: 'stale', explode: true }, { status: 'next', explode: true }))],
        ]))),
        [DELTA_CONFLICT],
        'stale update emits only DELTA_CONFLICT',
      );
      // (b) insert of already-existing key
      assert.deepEqual(
        runPatch(variant('patch', new SortedMap([
          ['bomb', variant('insert', { status: 'dup', explode: true })],
        ]))),
        [DELTA_CONFLICT],
        'duplicate insert emits only DELTA_CONFLICT',
      );
      // (c) update of absent key
      assert.deepEqual(
        runPatch(variant('patch', new SortedMap<string, unknown>([
          ['absent', variant('update', diffRow({ status: 'a', explode: true }, { status: 'b', explode: true }))],
          ['bomb', variant('delete', { status: 'live', explode: true })],
        ]))),
        [DELTA_CONFLICT],
        'update of absent key emits only DELTA_CONFLICT and skips bomb',
      );
      // (d) delete of absent key
      assert.deepEqual(
        runPatch(variant('patch', new SortedMap([
          ['absent', variant('delete', { status: 'a', explode: true })],
          ['bomb', variant('delete', { status: 'live', explode: true })],
        ]))),
        [DELTA_CONFLICT],
        'delete of absent key emits only DELTA_CONFLICT and skips bomb',
      );
      // (e) delete with mismatched row
      assert.deepEqual(
        runPatch(variant('patch', new SortedMap([
          ['bomb', variant('delete', { status: 'stale', explode: true })],
        ]))),
        [DELTA_CONFLICT],
        'stale delete emits only DELTA_CONFLICT',
      );

      // 2. Stale whole-state replace must emit only DELTA_CONFLICT (no primary or index ops)
      assert.deepEqual(
        runPatch(variant('replace', { before: new SortedMap(), after: new SortedMap([['bomb', { status: 'next', explode: true }]]) })),
        [DELTA_CONFLICT],
      );

      // 3. An edit's delete of a missing key must emit only DELTA_CONFLICT and skip index maintenance on `bomb`, which
      // the body wrote first and the write reaches second
      const editProg = buildMutationProgram(rec, rec.mutations.delMissing).compile([]) as (
        s: unknown, k: string, emit: (k: unknown, v: unknown) => null,
      ) => unknown;
      const editOut: Array<{ target: string }> = [];
      editProg(state, 'absent', (k) => { editOut.push({ target: (k as { type: string }).type }); return null; });
      assert.deepEqual(editOut.map((e) => e.target), [DELTA_CONFLICT]);

      // 4. The rows before it are written by then: the conflict, which the delta sorts first, refuses them with it
      const live = { status: 'live', explode: false };
      assert.deepEqual(
        runPatch(variant('patch', new SortedMap<string, unknown>([
          ['a', variant('update', diffRow(live, { status: 'next', explode: false }))],
          ['absent', variant('delete', live)],
          ['bomb', variant('delete', { status: 'live', explode: true })],
        ])), new SortedMap([['a', live], ['bomb', { status: 'live', explode: true }]])),
        ['primary', 'by_status', 'by_status', DELTA_CONFLICT],
      );
      assert.ok(compareFor(StringType)(DELTA_CONFLICT, 'by_status') < 0);
    });
  });

  describe('nestedSeries sparse Dict.range totals/subtotals and empty reaches guard', () => {
    it('reaches returns false for empty tiles even when an item spans 1970-01-01', () => {
      const reaches = East.compile(NESTED_FNS.reaches, []) as (
        within: unknown, start: unknown, end: unknown,
      ) => boolean;
      const emptyWithin = variant('only', {
        tiles: new SortedSet<Date>(undefined, compareFor(toEastTypeValue(DateTimeType))),
        from: new Date(0),
        to: new Date(0),
      });
      assert.equal(
        reaches(emptyWithin, some(new Date('1969-12-31T00:00:00.000Z')), some(new Date('1970-01-02T00:00:00.000Z'))),
        false,
      );
    });

    it('matches whole-row diff for sparse multi-decade value edits across totals and rolled-up subtotals', () => {
      const Child = StructType({ readings: DictType(DateTimeType, FloatType) });
      const Parent = StructType({ children: DictType(StringType, Child) });
      const rec = record('sensors', DictType(StringType, Parent), {
        initial: new Map(),
        indexes: (idx) => ({
          in_time: idx.nestedSeries({
            collections: {
              children: idx.nestedSeries.rows({
                readings: idx.nestedSeries.values({ rollup: ['sum', 'mean'] }),
              }),
            },
            tile: 'month',
            summary: ['month', 'year'],
          }),
        }),
      });
      const maintain = East.compile(indexMaintenance(rec, rec.indexes.in_time), []) as (
        key: string, held: unknown, next: unknown, patch: unknown,
      ) => SortedMap<unknown, unknown>;
      const diffRow = East.compile(East.patchesFor(Parent).diff, []) as (a: unknown, b: unknown) => unknown;

      const dateCompare = compareFor(toEastTypeValue(DateTimeType));
      const d1975 = new Date('1975-03-10T12:00:00.000Z');
      const d2000 = new Date('2000-06-15T12:00:00.000Z');
      const d2026 = new Date('2026-11-20T12:00:00.000Z');
      const before = {
        children: new SortedMap([
          ['c1', { readings: new SortedMap([[d1975, 10], [d2000, 20], [d2026, 30]], dateCompare) }],
          ['c2', { readings: new SortedMap([[d1975, 5], [d2000, 15], [d2026, 25]], dateCompare) }],
        ]),
      };
      const after = {
        children: new SortedMap([
          ['c1', { readings: new SortedMap([[d1975, 12], [d2000, 20], [d2026, 40]], dateCompare) }],
          ['c2', { readings: new SortedMap([[d1975, 5], [d2000, 15], [d2026, 25]], dateCompare) }],
        ]),
      };
      const byPatch = maintain('p1', some(before), some(after), some(diffRow(before, after)));
      const whole = maintain('p1', some(before), some(after), none);
      assert.deepEqual([...byPatch.entries()], [...whole.entries()]);
      assert.ok(byPatch.size > 0);
      // Unused year 2000 should not appear in the emitted delta.
      for (const [entry] of byPatch) {
        const tile = (entry as { ik: { tile: Date } }).ik.tile;
        assert.notEqual(tile.getUTCFullYear(), 2000);
      }
    });
  });
});
