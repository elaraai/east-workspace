/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Records whose rows hold a function, or whose index makes one (#2165).
 *
 * `==` calls every two functions equal, so a Save that changed a row's function
 * alone was "Committed" and kept the old one. A patch asks whether the two are
 * one program and captured the same. An index's projection stands in two
 * programs, the one that builds the index and the one that maintains it, where
 * East may give its variables other names: a function that it makes is the same
 * in both, or no row of the record could be saved again.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DictType, East, FunctionType, IntegerType, NullType, PatchType, SortedMap, StringType, StructType,
  compareFor, decodeBeast2For, diffFor, encodeBeast2For, unchangedFor, variant, type ValueTypeOf,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import { readDatasetWhole, readManifest } from './dataset-open.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import type { StorageBackend } from './index.js';
import { packageImport } from './package-files.js';
import { PLAIN_SOURCE, readRecordState } from './record-state.js';
import { recordMutate, recordReindex } from './records.js';
import { LocalStorage } from './storage/local/index.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo } from './test-helpers.js';
import { workspaceDeploy } from './workspace-files.js';
import { workspaceCreate } from './workspaces.js';

const Rule = FunctionType([IntegerType], IntegerType);
const Priced = StructType({ owner: StringType, rule: Rule, byKind: DictType(StringType, Rule) });
const PricedRows = DictType(StringType, Priced);
const Rated = StructType({ owner: StringType, rate: IntegerType });
const RatedRows = DictType(StringType, Rated);
const PricedEdit = e3.mutation.editType(PricedRows);
const RatedEdit = e3.mutation.editType(RatedRows);
const KEYS = ['a', 'b', 'c', 'd', 'e'];
const ACTOR = { actor: 'cli:test', maxAttempts: 1 };
const text = encodeBeast2For(StringType);
const number = encodeBeast2For(IntegerType);

/** A function that adds `n`, which it captured. */
const adds = East.function([IntegerType], Rule, (_$, n) => East.function([IntegerType], IntegerType, (_$, x) => x.add(n)));
const adder = East.compile(adds, []);
/** A row whose functions all add `n`. */
const pricedRow = (n: bigint): ValueTypeOf<typeof Priced> => ({ owner: 'o', rule: adder(n), byKind: new Map([['k', adder(n)]]) });

/** Rows by key, in their order. */
function rowsOf<Row>(row: Row): SortedMap<string, Row> {
  return new SortedMap(KEYS.map((key) => [key, row]), compareFor(StringType));
}

/** Projections that make a function from the row: with names that e3's own programs use and with others, and one whose function has a loop. */
const MAKES = {
  plain: East.function([StringType, Rated], Rule, (_$, _key, row) =>
    East.function([IntegerType], IntegerType, (_$, x) => x.multiply(row.rate))),
  other: East.function([StringType, Rated], Rule, (_$, _tariffKey, tariff) =>
    East.function([IntegerType], IntegerType, (_$, hours) => hours.multiply(tariff.rate))),
  looping: East.function([StringType, Rated], Rule, (_$, _key, row) => East.function([IntegerType], IntegerType, ($, x) => {
    const sum = $.let(0n);
    $.for(East.Array.range(0n, 3n), ($, n) => { $.assign(sum, sum.add(n.multiply(row.rate).multiply(x))); });
    return sum;
  })),
};

for (const runtime of ['east-c', 'east-node'] as const) {
  const runner = { runtime, platforms: [] as [] };
  /** Rows that hold functions, with an index that carries them whole and one of the entries of a field. */
  const priced = e3.record('priced', PricedRows, {
    initial: () => rowsOf(pricedRow(1n)),
    indexes: (index) => ({
      by_owner: index.on(['owner'], { value: East.function([StringType, Priced], Priced, (_$, _key, row) => row), runner }),
      by_kind: index.entries('byKind'),
    }),
    mutations: (mutation) => ({
      edit: mutation.edit(East.function([PricedRows, StringType, IntegerType, PricedEdit], NullType, ($, rows, key, n, edit) => {
        const rule = $.const(adds(n));
        $(edit.set(key, { owner: rows.get(key).owner, rule, byKind: new Map([['k', rule]]) }));
      }), { runner }),
      reduce: mutation.reduce(East.function([PricedRows, StringType, IntegerType], PricedRows, ($, rows, key, n) => {
        const next = $.let(rows.copy());
        const rule = $.const(adds(n));
        $(next.insertOrUpdate(key, { owner: rows.get(key).owner, rule, byKind: new Map([['k', rule]]) }));
        return next;
      }), { runner }),
      patch: mutation.patch({ runner }),
    }),
  });
  /** Rows that hold none, and an index that makes one from each. */
  const rated = (Object.entries(MAKES)).map(([name, value]) => e3.record(name, RatedRows, {
    initial: () => rowsOf({ owner: 'o', rate: 2n }),
    indexes: (index) => ({ by_owner: index.on(['owner'], { value, runner }) }),
    mutations: (mutation) => ({
      rate: mutation.edit(East.function([RatedRows, StringType, IntegerType, RatedEdit], NullType, ($, rows, key, rate, edit) => {
        $(edit.set(key, { ...rows.get(key), rate }));
      }), { runner }),
      move: mutation.edit(East.function([RatedRows, StringType, StringType, RatedEdit], NullType, ($, rows, key, owner, edit) => {
        $(edit.set(key, { ...rows.get(key), owner }));
      }), { runner }),
      remove: mutation.edit(East.function([RatedRows, StringType, RatedEdit], NullType, ($, _rows, key, edit) => { $(edit.delete(key)); }), { runner }),
      patch: mutation.patch({ runner }),
    }),
  }));

  describe(`a record that holds functions, on ${runtime}`, () => {
    let repo: string;
    let dir: string;
    let storage: StorageBackend;
    let tasks: LocalTaskRunner;

    before(async () => {
      repo = createTestRepo();
      dir = createTempDir();
      storage = new LocalStorage(dirname(repo));
      tasks = new LocalTaskRunner(repo);
      const zip = join(dir, 'functions.zip');
      await e3.export(e3.package('functions', '1.0.0', priced, ...rated), zip);
      await packageImport(storage, repo, zip);
      await workspaceCreate(storage, repo, 'main');
      await workspaceDeploy(storage, repo, 'main', 'functions', '1.0.0', { runner: tasks });
    });

    after(() => {
      removeTestRepo(repo);
      removeTempDir(dir);
    });

    const save = (record: string, mutation: string, ...args: Uint8Array[]) => recordMutate(storage, tasks, repo, 'main', record, mutation, args, ACTOR);
    const state = async (record: string) => {
      const held = await storage.datasets.read(repo, 'main', `records/${record}`);
      assert.ok(held?.type === 'value');
      return readRecordState(storage, repo, held.value.hash);
    };
    const pricedRows = async () => decodeBeast2For(PricedRows)(await readDatasetWhole(storage, repo, (await state('priced')).primary));
    const indexesOf = async (record: string) => Promise.all([...(await state(record)).indexes].map(async ([name, { sources }]) => {
      const hash = sources.get(PLAIN_SOURCE)!;
      const { type } = (await readManifest(storage, repo, hash))!;
      return { name, type, entries: decodeBeast2For(type)(await readDatasetWhole(storage, repo, hash)) };
    }));
    /** Saves, and compares each of the record's indexes with the one that a reindex then makes. */
    const saved = async (record: string, mutation: string, ...args: Uint8Array[]) => {
      assert.equal((await save(record, mutation, ...args)).kind, 'committed', mutation);
      const held = await indexesOf(record);
      assert.equal((await recordReindex(storage, tasks, repo, 'main', record, ACTOR)).kind, 'committed', `the reindex after ${mutation}`);
      const anew = await indexesOf(record);
      for (const [i, { name, type, entries }] of held.entries()) {
        assert.ok(unchangedFor(type)(entries, anew[i]!.entries), `${name} after ${mutation} is the index that a reindex makes`);
      }
    };
    /** The rows with the functions of one of them made to add `n`. */
    const withRow = (rows: ValueTypeOf<typeof PricedRows>, key: string, n: bigint) => new SortedMap([...rows], compareFor(StringType)).set(key, pricedRow(n));
    const pricedPatch = encodeBeast2For(PatchType(PricedRows));

    it('keeps the function that an edit, a reduce or a patch gives a row, and refuses one made against another', async () => {
      await saved('priced', 'edit', text('a'), number(2n));
      await saved('priced', 'reduce', text('b'), number(3n));
      const from = await pricedRows();
      const row = pricedPatch(diffFor(PricedRows)(from, withRow(from, 'c', 4n)));
      await saved('priced', 'patch', row);
      const now = await pricedRows();
      const whole = pricedPatch(variant('replace', { before: now, after: withRow(now, 'd', 5n) }));
      await saved('priced', 'patch', whole);
      const values = async () => [...(await pricedRows()).values()].flatMap(({ rule, byKind }) => [rule(10n), byKind.get('k')!(10n)]);
      assert.deepEqual(await values(), [12n, 12n, 13n, 13n, 14n, 14n, 15n, 15n, 11n, 11n]);

      // Somebody else changes the functions of `c` and `d`: what was made against those before is a conflict, and writes nothing
      await saved('priced', 'edit', text('c'), number(6n));
      await saved('priced', 'edit', text('d'), number(7n));
      const gone = pricedPatch(variant('patch', new SortedMap([['c', variant('delete', pricedRow(4n))]], compareFor(StringType))));
      for (const [patch, detail] of [
        [row, 'update of "c", whose row no longer matches the patch'],
        [whole, 'the patch replaces a state the record no longer holds'],
        [gone, 'delete of "c", whose row no longer matches the patch'],
      ] as const) {
        assert.deepEqual(await save('priced', 'patch', patch), { kind: 'conflict', attempts: 1, detail });
      }
      assert.deepEqual(await values(), [12n, 12n, 13n, 13n, 16n, 16n, 17n, 17n, 11n, 11n]);
      await saved('priced', 'patch', pricedPatch(variant('patch', new SortedMap([['c', variant('delete', pricedRow(6n))]], compareFor(StringType)))));
    });

    for (const { name } of rated) {
      it(`saves a record whose index makes functions, again and again, and after a reindex (${name})`, async () => {
        for (const rate of [3n, 4n]) assert.equal((await save(name, 'rate', text('a'), number(rate))).kind, 'committed');
        await saved(name, 'rate', text('a'), number(5n));
        await saved(name, 'move', text('b'), text('p'));
        await saved(name, 'remove', text('c'));
        const from = decodeBeast2For(RatedRows)(await readDatasetWhole(storage, repo, (await state(name)).primary));
        const to = new SortedMap([...from], compareFor(StringType)).set('d', { owner: 'o', rate: 9n });
        await saved(name, 'patch', encodeBeast2For(PatchType(RatedRows))(diffFor(RatedRows)(from, to)));
      });
    }
  });
}

/**
 * The package that a release exported before functions were compared, with that
 * release's programs, as `test/generate-record-writes-fixture.mjs` writes it:
 * `rated` rows, and an index that makes a function from each.
 */
const RELEASED = fileURLToPath(new URL('../../test/fixtures/release-1.0.147/record-functions.zip', import.meta.url));

describe('a package that an earlier release exported, whose index makes functions', () => {
  it('is saved as it was', async () => {
    const repo = createTestRepo();
    try {
      const storage = new LocalStorage(dirname(repo));
      const tasks = new LocalTaskRunner(repo);
      await packageImport(storage, repo, RELEASED);
      await workspaceCreate(storage, repo, 'main');
      await workspaceDeploy(storage, repo, 'main', 'functions', '1.0.0', { runner: tasks });
      for (const args of [[text('a'), number(3n)], [text('a'), number(4n)]]) {
        assert.equal((await recordMutate(storage, tasks, repo, 'main', 'plain', 'rate', args, ACTOR)).kind, 'committed');
      }
      assert.equal((await recordMutate(storage, tasks, repo, 'main', 'plain', 'move', [text('b'), text('p')], ACTOR)).kind, 'committed');
    } finally {
      removeTestRepo(repo);
    }
  });
});
