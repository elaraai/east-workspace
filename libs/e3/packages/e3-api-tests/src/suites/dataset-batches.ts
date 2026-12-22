/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A dataset's batch reads (#1351): several key searches of one collection in
 * one request (`findKeys`), the rows of several keys of a record (the rows
 * form) — or of the keys some runs of another record's index name (#1393) —
 * and the entries of several runs of an index (the runs form).
 *
 * Each is held to the reads it batches, which every server answers already: a
 * search to `find`, a row to a search by its key and a one-row page, a row by
 * runs to a read by the keys the runs' entries name, a run's entries to the
 * pages of its rows by offset — at one content hash, and refused 409 at
 * another, as a pinned page is. A batch read of a dataset whose path ends as
 * an upload's init does is a batch still. A batch's body is beast2 of its
 * request type (e3-types' `DatasetFindKeysRequestType` and its siblings): a
 * JSON body, which a client of an earlier release sends, is refused 415, one
 * that is not beast2 of its type 400 — one naming a list twice, or whose type
 * section passes 1 KiB, among them — and one past the bytes a batch holds —
 * on the wire, or once its frames are inflated — 413. What a batch costs a
 * server — each segment read once — is measured in e3-api-server's own specs;
 * this suite pins what a client sees. The reads of a record run over each form
 * a record takes, a composite one's rows held under three sources.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  ArrayType, IntegerType, NullType, OptionType, StringType, decodeBeast2For, encodeBeast2For, equalFor, none, some, variant,
  type EastType, type ValueTypeOf,
} from '@elaraai/east';
import {
  BEAST2_CONTENT_TYPE, DatasetFindKeysRequestType, DatasetKeyFoundType, datasetRowsType, indexWindowType,
} from '@elaraai/e3-types';
import {
  ApiError,
  fetchWithAuth,
  DatasetHashMismatchError,
  RunsHashMismatchError,
  packageImport,
  workspaceCreate,
  workspaceDeploy,
  workspaceRecordMutate,
  datasetFindKey,
  datasetFindKeys,
  datasetGetPage,
  datasetGetRows,
  datasetGetRuns,
  datasetGetStatus,
  datasetSet,
  type DatasetKeySearch,
} from '@elaraai/e3-api-client';

import { assertMutationCommitted } from '../assertions.js';
import type { TestContext } from '../context.js';
import type { TestSetup } from '../setup.js';
import {
  CountsType, createBatchReadsPackageZip, createUploadNamedPackageZip, ItemGroupKeyType, ItemNoteRowType, ItemRowType,
} from '../fixtures.js';
import { indexEntries, keyLiteral, PLAIN, RECORD_FORMS, recordRows, type RecordForm } from '../record-forms.js';

const PKG = 'batch-reads-pkg';
const VERSION = '1.0.0';
const WS = 'batch-reads-ws';
const itemsPath = [variant('field', 'records'), variant('field', 'items')];
const notesPath = [variant('field', 'records'), variant('field', 'item_notes')];
const UPLOAD_PKG = 'upload-named-pkg';
const UPLOAD_WS = 'upload-named-ws';
const uploadPath = [variant('field', 'inputs'), variant('field', 'upload')];

/** The most bytes a batch read's body holds: e3-api-server's
 *  `DATASET_BATCH_BODY_MAX`, a bound every server keeps. */
const BATCH_BODY_MAX = 16 * 1024 * 1024;

/**
 * ~`length` characters of printable ASCII that deflate cannot shrink,
 * deterministic across runs: a body that is past a bound on the wire, as one
 * letter repeated is not.
 */
function incompressible(length: number): string {
  let seed = 0x2545f491 >>> 0;
  const chars = new Array<string>(length);
  for (let i = 0; i < length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    chars[i] = String.fromCharCode(97 + ((seed >>> 16) % 26));
  }
  return chars.join('');
}

/** The most bytes a client sets a dataset with inline: a larger value goes
 *  through the transfer routes, its init a POST to `<path>/upload`. */
const INLINE_SET_MAX = 1024 * 1024;

const encodeCounts = encodeBeast2For(CountsType);

/** How many items the record holds: more than a page's 10,000 entries, so a
 *  read of every run of the index is cut and read on. */
const ROWS = 12_000n;

const encodeInt = encodeBeast2For(IntegerType);
const noteRowsEqual = equalFor(datasetRowsType(StringType, ItemNoteRowType));
const keysEqual = equalFor(ArrayType(StringType));
const rowEqual = equalFor(OptionType(ItemRowType));
/** Equal windows of the items' `by_group` index, each entry naming its item by its id. */
const windowEqual = equalFor(indexWindowType(StringType, ItemGroupKeyType, NullType, ItemRowType));

/** The answers of a read of a record's rows in a form, each naming its row by its id. */
function rowAnswers<Row extends EastType>(form: RecordForm, rowType: Row): (bytes: Uint8Array) => { key: string; row: ValueTypeOf<OptionType<Row>>; position: bigint }[] {
  const decode = decodeBeast2For(datasetRowsType(form.KeyType, rowType)) as
    (bytes: Uint8Array) => { key: ValueTypeOf<EastType>; row: ValueTypeOf<OptionType<Row>>; position: bigint }[];
  return (bytes) => decode(bytes).map((answer) => ({ ...answer, key: form.idOf(answer.key) }));
}

/** The runs named, less the first `taken` of their entries: what a read cut at a page's bounds asks again. */
function runsAfter(runs: readonly (readonly [number, number])[], taken: number): [number, number][] {
  const rest: [number, number][] = [];
  let skip = taken;
  for (const [row, count] of runs) {
    if (skip >= count) { skip -= count; continue; }
    rest.push([row + skip, count - skip]);
    skip = 0;
  }
  return rest;
}

export function datasetBatchTests(setup: TestSetup<TestContext>): void {
  /** A deployed record of {@link ROWS} items in a form, and the content hash it holds. */
  const withItems = async (t: Parameters<TestSetup<TestContext>>[0], form: RecordForm): Promise<{ ctx: TestContext; hash: string }> => {
    const ctx = await setup(t);
    const opts = await ctx.opts();
    const zipPath = await createBatchReadsPackageZip(ctx.tempDir, PKG, VERSION, form);
    await packageImport(ctx.config.baseUrl, ctx.repoName, readFileSync(zipPath), opts);
    await workspaceCreate(ctx.config.baseUrl, ctx.repoName, WS, opts);
    await workspaceDeploy(ctx.config.baseUrl, ctx.repoName, WS, `${PKG}@${VERSION}`, opts);
    const seeded = await workspaceRecordMutate(
      ctx.config.baseUrl, ctx.repoName, WS, 'items', 'seed',
      { args: [encodeInt(ROWS)], actor: none, limits: none }, opts,
    );
    assertMutationCommitted(seeded, 'seeding');
    const status = await datasetGetStatus(ctx.config.baseUrl, ctx.repoName, WS, itemsPath, opts);
    assert.ok(status.hash.type === 'some', 'the record holds a state');
    return { ctx, hash: status.hash.value };
  };

  /** The notes seeded on every third of the {@link ROWS} items, and the content hash the notes record holds. */
  const withNotes = async (ctx: TestContext): Promise<string> => {
    const opts = await ctx.opts();
    const seeded = await workspaceRecordMutate(
      ctx.config.baseUrl, ctx.repoName, WS, 'item_notes', 'seed_notes',
      { args: [encodeInt(ROWS)], actor: none, limits: none }, opts,
    );
    assertMutationCommitted(seeded, 'seeding the notes');
    const status = await datasetGetStatus(ctx.config.baseUrl, ctx.repoName, WS, notesPath, opts);
    assert.ok(status.hash.type === 'some', 'the notes record holds a state');
    return status.hash.value;
  };

  /** A deployed input named `upload`, holding its default counts, and the arguments a read of it starts with. */
  const withUploadNamed = async (t: Parameters<TestSetup<TestContext>>[0]) => {
    const ctx = await setup(t);
    const opts = await ctx.opts();
    const zipPath = await createUploadNamedPackageZip(ctx.tempDir, UPLOAD_PKG, VERSION);
    await packageImport(ctx.config.baseUrl, ctx.repoName, readFileSync(zipPath), opts);
    await workspaceCreate(ctx.config.baseUrl, ctx.repoName, UPLOAD_WS, opts);
    await workspaceDeploy(ctx.config.baseUrl, ctx.repoName, UPLOAD_WS, `${UPLOAD_PKG}@${VERSION}`, opts);
    return { opts, base: [ctx.config.baseUrl, ctx.repoName, UPLOAD_WS, uploadPath] as const };
  };

  for (const form of RECORD_FORMS) describe(`dataset batch reads of ${form.name}`, { concurrency: false }, () => {
    const items = recordRows(form, ItemRowType);
    const byGroup = indexEntries(form, ItemGroupKeyType, NullType, ItemRowType);
    /** The ids the entries of a window of the items' `by_group` index name, in order. */
    const idsOfWindow = (bytes: Uint8Array): string[] => byGroup.decode(bytes).map((entry) => entry.key);
    const decodeRows = rowAnswers(form, ItemRowType);
    const decodeNoteRows = rowAnswers(form, ItemNoteRowType);
    /** An item's key as a read names it, by its id. */
    const printKey = keyLiteral(form);

    it('findKeys answers each query as findKey does, at one hash, and refuses a stale hash as findKey does', async (t) => {
      const { ctx, hash } = await withItems(t, form);
      const opts = await ctx.opts();
      const base = [ctx.config.baseUrl, ctx.repoName, WS, itemsPath] as const;

      const searches: DatasetKeySearch[] = [
        { fields: ['"g3"'] },
        { key: '(group="g1", rank=6)' },
        { key: '(group="g1", rank=7)' },
        { prefix: 'g' },
        { prefix: 'h' },
        { from: ['"g2"', '100'], to: ['"g2"', '200'] },
        { from: ['"g4"'] },
      ];
      const batch = await datasetFindKeys(...base, { queries: searches, index: 'by_group', hash }, opts);
      assert.equal(batch.hash, hash, 'every answer is of the content pinned');
      const expected = [];
      for (const query of searches) {
        const { found, row, count } = await datasetFindKey(...base, { ...query, index: 'by_group', hash }, opts);
        expected.push({ found, row, count });
      }
      assert.deepEqual(batch.results, expected);
      assert.deepEqual(batch.results[0], { found: true, row: 7200, count: 2400 }, 'g3 is the fourth fifth of the index');

      // The record's own keys: by a prefix too where a key is its row's id, a String.
      const own: DatasetKeySearch[] = [
        { key: printKey('item-42') }, { key: printKey('item-42x') }, { from: [printKey('item-1')], to: [printKey('item-2')] },
        ...(form === PLAIN ? [{ prefix: 'item-1' }] : []),
      ];
      const ownBatch = await datasetFindKeys(...base, { queries: own }, opts);
      const ownExpected = [];
      for (const query of own) {
        const { found, row, count } = await datasetFindKey(...base, query, opts);
        ownExpected.push({ found, row, count });
      }
      assert.deepEqual(ownBatch.results, ownExpected);

      for (const read of [
        () => datasetFindKeys(...base, { queries: own, hash: '0'.repeat(64) }, opts),
        () => datasetFindKey(...base, { key: printKey('item-42'), hash: '0'.repeat(64) }, opts),
      ]) {
        await assert.rejects(read, (err: unknown) => {
          assert.ok(err instanceof DatasetHashMismatchError, `expected a refused pin, got ${String(err)}`);
          assert.equal(err.currentHash, hash, 'the refusal names the content the record holds');
          return true;
        });
      }
    });

    it('the rows form answers each key\'s row, its absence and its position as a by-key read does, at one hash', async (t) => {
      const { ctx, hash } = await withItems(t, form);
      const opts = await ctx.opts();
      const base = [ctx.config.baseUrl, ctx.repoName, WS, itemsPath] as const;
      const keys = ['item-11999', 'item-0', 'item-5000x', 'item-7', 'a', 'z', 'item-7'];

      const rows = await datasetGetRows(...base, { keys: keys.map(printKey), hash }, opts);
      assert.equal(rows.hash, hash);
      assert.equal(rows.count, keys.length, 'a few rows are well inside the budget');
      assert.equal(BigInt(rows.totalElements), ROWS);
      const answers = decodeRows(rows.data);
      assert.equal(answers.length, keys.length);
      for (const [i, key] of keys.entries()) {
        // A by-key read: a search by the key, then a one-row page at its row.
        const found = await datasetFindKey(...base, { key: printKey(key), hash }, opts);
        const answer = answers[i]!;
        assert.equal(answer.key, key, `key ${i} answers the key asked`);
        assert.equal(answer.position, BigInt(found.row), `key ${i}'s position is its search's row`);
        if (!found.found) {
          assert.ok(rowEqual(answer.row, none), `key ${i} is absent`);
          continue;
        }
        const page = await datasetGetPage(...base, { offset: found.row, limit: 1, hash }, opts);
        const held = [...items.decode(page.data)];
        assert.equal(held.length, 1);
        assert.equal(held[0]![0], key);
        assert.ok(rowEqual(answer.row, some(held[0]![1])), `key ${i}'s row is the one-row page's`);
      }

      await assert.rejects(() => datasetGetRows(...base, { keys: [printKey('item-1')], hash: '0'.repeat(64) }, opts), (err: unknown) => {
        assert.ok(err instanceof DatasetHashMismatchError, `expected a refused pin, got ${String(err)}`);
        assert.equal(err.currentHash, hash);
        return true;
      });
    });

    it('the rows form by runs answers as a read by the keys the runs\' entries name does, pinned to both records apart', async (t) => {
      const { ctx, hash } = await withItems(t, form);
      const opts = await ctx.opts();
      const notesHash = await withNotes(ctx);
      const notes = [ctx.config.baseUrl, ctx.repoName, WS, notesPath] as const;
      const runs: [number, number][] = [[10, 40], [2399, 2], [7200, 25], [11_990, 10]];
      const keysOf = { path: itemsPath, index: 'by_group', runs, hash };

      const read = await datasetGetRows(...notes, { keysOf, hash: notesHash }, opts);
      assert.equal(read.hash, notesHash, 'the answer is of the notes pinned');
      assert.equal(read.count, 77);
      assert.equal(read.runEntries, 77);
      assert.equal(BigInt(read.totalElements), ROWS / 3n, 'a note on every third item');
      // The keys the runs' entries name, and a read of the notes by them.
      const named = idsOfWindow((await datasetGetRuns(ctx.config.baseUrl, ctx.repoName, WS, itemsPath, { runs, hash, index: 'by_group' }, opts)).data);
      const byKeys = await datasetGetRows(...notes, { keys: named.map(printKey), hash: notesHash }, opts);
      const answers = decodeNoteRows(read.data);
      assert.ok(noteRowsEqual(answers, decodeNoteRows(byKeys.data)), 'each entry\'s key, its note or none, and its position, in the runs\' order');
      assert.ok(answers.some((answer) => answer.row.type === 'some') && answers.some((answer) => answer.row.type === 'none'),
        'the runs name items with notes and items without');

      await assert.rejects(() => datasetGetRows(...notes, { keysOf, hash: '0'.repeat(64) }, opts), (err: unknown) => {
        assert.ok(err instanceof DatasetHashMismatchError, `expected the notes' pin refused, got ${String(err)}`);
        assert.equal(err.currentHash, notesHash, 'the refusal names the content the notes hold');
        return true;
      });
      await assert.rejects(() => datasetGetRows(...notes, { keysOf: { ...keysOf, hash: '0'.repeat(64) }, hash: notesHash }, opts), (err: unknown) => {
        assert.ok(err instanceof RunsHashMismatchError, `expected the runs' pin refused, got ${String(err)}`);
        assert.equal(err.currentHash, hash, 'the refusal names the content the items hold');
        return true;
      });
      for (const [refused, why] of [
        [{ ...keysOf, runs: [[11_999, 2]] as [number, number][] }, 'runs past the index'],
        [{ ...keysOf, runs: [[10, 5], [12, 5]] as [number, number][] }, 'overlapping runs'],
        [{ ...keysOf, index: 'by_nothing' }, 'an index the items do not hold'],
      ] as const) {
        await assert.rejects(() => datasetGetRows(...notes, { keysOf: refused, hash: notesHash }, opts), (err: unknown) => {
          assert.ok(err instanceof ApiError && !(err instanceof DatasetHashMismatchError) && !(err instanceof RunsHashMismatchError),
            `${why} are refused, got ${String(err)}`);
          return true;
        });
      }
    });

    it('the rows form by runs cuts an answer at a page\'s bounds, and the rest reads on to every entry\'s key', async (t) => {
      const { ctx, hash } = await withItems(t, form);
      const opts = await ctx.opts();
      const notesHash = await withNotes(ctx);
      // Every run of the index: its five groups, 12,000 entries in all.
      let rest: [number, number][] = [[0, 2400], [2400, 2400], [4800, 2400], [7200, 2400], [9600, 2400]];
      const answers = [];
      let reads = 0;
      while (rest.length > 0) {
        const read = await datasetGetRows(ctx.config.baseUrl, ctx.repoName, WS, notesPath,
          { keysOf: { path: itemsPath, index: 'by_group', runs: rest, hash }, hash: notesHash }, opts);
        reads++;
        assert.ok(read.count > 0 && read.count <= 10_000, `an answer holds at most 10,000 entries, held ${read.count}`);
        assert.equal(read.runEntries, rest.reduce((sum, [, count]) => sum + count, 0), 'it says how many the runs hold');
        answers.push(...decodeNoteRows(read.data));
        rest = runsAfter(rest, read.count);
      }
      assert.ok(reads >= 2, 'twelve thousand entries are more than one answer holds');
      const keys = [];
      for (let offset = 0; offset < Number(ROWS); offset += 5000) {
        const page = await datasetGetPage(ctx.config.baseUrl, ctx.repoName, WS, itemsPath, { offset, limit: 5000, index: 'by_group', hash }, opts);
        keys.push(...idsOfWindow(page.data));
      }
      assert.ok(keysEqual(answers.map((answer) => answer.key), keys), 'read on, the answers hold every entry\'s key, in the index\'s order');
      assert.equal(answers.filter((answer) => answer.row.type === 'some').length, Number(ROWS / 3n), 'and every note');
    });

    it('the runs form answers each run\'s entries as pages by offset do, joined or not, at one hash', async (t) => {
      const { ctx, hash } = await withItems(t, form);
      const opts = await ctx.opts();
      const base = [ctx.config.baseUrl, ctx.repoName, WS, itemsPath] as const;
      const runs: [number, number][] = [[10, 40], [2399, 2], [7200, 25], [11_990, 10]];
      for (const join of [false, true]) {
        const read = await datasetGetRuns(...base, { runs, hash, index: 'by_group', join }, opts);
        assert.equal(read.hash, hash);
        assert.equal(read.count, 77);
        assert.equal(read.runEntries, 77);
        assert.equal(BigInt(read.totalElements), ROWS, 'one entry per item');
        const expected = [];
        for (const [offset, limit] of runs) {
          const page = await datasetGetPage(...base, { offset, limit, index: 'by_group', join, hash }, opts);
          expected.push(...byGroup.decode(page.data));
        }
        assert.ok(windowEqual(byGroup.decode(read.data), expected), `the runs' entries, in order (join ${join})`);
      }

      await assert.rejects(() => datasetGetRuns(...base, { runs, hash: '0'.repeat(64), index: 'by_group' }, opts), (err: unknown) => {
        assert.ok(err instanceof DatasetHashMismatchError, `expected a refused pin, got ${String(err)}`);
        assert.equal(err.currentHash, hash);
        return true;
      });
      await assert.rejects(() => datasetGetRuns(...base, { runs: [[10, 5], [12, 5]], hash, index: 'by_group' }, opts), (err: unknown) => {
        assert.ok(err instanceof ApiError && err.code === 'bad_request', `overlapping runs are refused, got ${String(err)}`);
        return true;
      });
    });

    it('the runs form cuts an answer at a page\'s bounds, and the rest reads on to the same entries', async (t) => {
      const { ctx, hash } = await withItems(t, form);
      const opts = await ctx.opts();
      const base = [ctx.config.baseUrl, ctx.repoName, WS, itemsPath] as const;
      // Every run of the index: its five groups, 12,000 entries in all.
      const groups: [number, number][] = [[0, 2400], [2400, 2400], [4800, 2400], [7200, 2400], [9600, 2400]];
      const entries = [];
      let rest: [number, number][] = groups;
      let reads = 0;
      while (rest.length > 0) {
        const read = await datasetGetRuns(...base, { runs: rest, hash, index: 'by_group' }, opts);
        reads++;
        assert.ok(read.count > 0 && read.count <= 10_000, `a page holds at most 10,000 entries, held ${read.count}`);
        assert.equal(read.runEntries, rest.reduce((sum, [, count]) => sum + count, 0), 'it says how many the runs hold');
        entries.push(...byGroup.decode(read.data));
        // The runs named, less the entries in hand.
        rest = runsAfter(rest, read.count);
      }
      assert.ok(reads >= 2, 'twelve thousand entries are more than one page holds');
      const pages = [];
      for (let offset = 0; offset < Number(ROWS); offset += 5000) {
        const page = await datasetGetPage(...base, { offset, limit: 5000, index: 'by_group', hash }, opts);
        pages.push(...byGroup.decode(page.data));
      }
      assert.equal(entries.length, Number(ROWS));
      assert.ok(windowEqual(entries, pages), 'read on, the runs hold every entry of the index, in its order');
    });
  });

  describe('dataset batch reads', { concurrency: false }, () => {
    it('a dataset named upload is read in a batch as any dataset is, and its own upload still goes through the transfer routes', async (t) => {
      const { opts, base } = await withUploadNamed(t);
      // A batch read is a POST to the dataset's own path, which here ends as
      // an upload's init does: the batch answers it, as each search alone does.
      const queries: DatasetKeySearch[] = [{ key: '"b"' }, { key: '"bb"' }, { prefix: 'c' }];
      const batch = await datasetFindKeys(...base, { queries }, opts);
      const expected = [];
      for (const query of queries) {
        const { found, row, count } = await datasetFindKey(...base, query, opts);
        expected.push({ found, row, count });
      }
      assert.deepEqual(batch.results, expected);
      assert.deepEqual(batch.results[0], { found: true, row: 1, count: 1 }, '"b" is the second of the defaults');

      // Its upload's init is a POST to `<path>/upload`, which names no batch.
      const counts = new Map<string, bigint>();
      for (let i = 0; i < 300_000; i++) counts.set(`k-${String(i).padStart(6, '0')}`, BigInt(i));
      const bytes = encodeCounts(counts);
      assert.ok(bytes.byteLength > INLINE_SET_MAX, `past what a client sets inline, so it is set through the transfer routes: ${bytes.byteLength} bytes`);
      await datasetSet(...base, bytes, opts);
      const after = await datasetFindKeys(...base, { queries: [{ prefix: 'k-' }, { key: '"b"' }] }, opts);
      assert.deepEqual(after.results, [{ found: true, row: 0, count: 300_000 }, { found: false, row: 0, count: 0 }],
        'the batch reads what the upload set');
    });

    it('a batch read whose body passes the bytes a batch holds, on the wire or once inflated, is refused 413, naming the bound', async (t) => {
      const { opts, base } = await withUploadNamed(t);
      // One key literal past the bound: a server never reads such a body whole,
      // nor inflates one whose frames say they hold more. One letter repeated
      // deflates to a fraction of the bound on the wire; letters deflate cannot
      // shrink are past it there too.
      for (const literal of [JSON.stringify('x'.repeat(BATCH_BODY_MAX)), JSON.stringify(incompressible(BATCH_BODY_MAX))]) {
        await assert.rejects(() => datasetFindKeys(...base, { queries: [{ key: literal }] }, opts), (err: unknown) => {
          assert.ok(err instanceof ApiError, `expected the body refused, got ${String(err)}`);
          // Behind a gateway whose own bound is smaller, the gateway refuses it
          // first: 413, in its own words.
          if (err.code === 'http_413') return true;
          assert.equal(err.code, 'payload_too_large', `expected the body refused, got ${err.code}: ${String(err.details)}`);
          assert.match(String(err.details), new RegExp(`past the ${BATCH_BODY_MAX} .*: split it into smaller batches`));
          return true;
        });
      }
      // The same search, its key a short one, is answered.
      const answered = await datasetFindKeys(...base, { queries: [{ key: '"a"' }] }, opts);
      assert.deepEqual(answered.results, [{ found: true, row: 0, count: 1 }]);
    });

    it('a batch read\'s body is beast2 of its request type: a JSON body, as a client of an earlier release sends, is refused 415 for every batch, naming the fix, and one that is not beast2 of its type 400', async (t) => {
      const { ctx, hash } = await withItems(t, PLAIN);
      const opts = await ctx.opts();
      const at = `${ctx.config.baseUrl}/api/repos/${encodeURIComponent(ctx.repoName)}/workspaces/${WS}/datasets/records/items`;
      const send = (query: string, contentType: string, body: string | Uint8Array) =>
        fetchWithAuth(`${at}?${query}`, { method: 'POST', headers: { 'Content-Type': contentType }, body }, opts);
      /** A refusal's status, and its JSON error's type and message. */
      const refusal = async (response: Response) => {
        const { error } = await response.json() as { error: { type: string; message: string } };
        return { status: response.status, type: error.type, message: error.message };
      };
      for (const [query, body] of [
        ['findKeys=true', { queries: [{ key: '"item-1"' }] }],
        [`rows=true&hash=${hash}`, { keys: ['"item-1"'] }],
        [`runs=true&hash=${hash}`, { runs: [[0, 1]] }],
        [`place=true&hash=${hash}`, { index: 'by_group', runs: [[0, 1]] }],
        [`within=true&hash=${hash}`, { index: 'by_group', runs: [[0, 1]], keys: [] }],
      ] as const) {
        const refused = await refusal(await send(query, 'application/json', JSON.stringify(body)));
        assert.deepEqual([refused.status, refused.type], [415, 'batch_body_not_beast2'], `${query}: ${refused.message}`);
        assert.match(refused.message, new RegExp(`^A batch read's body is beast2 \\(Content-Type: ${BEAST2_CONTENT_TYPE.replace('/', '\\/')}\\) of its request type`));
        assert.match(refused.message, /reload the page, or update @elaraai\/e3-api-client/);
      }
      const junk = await refusal(await send('findKeys=true', BEAST2_CONTENT_TYPE, new TextEncoder().encode('{"queries":[]}')));
      assert.deepEqual([junk.status, junk.type], [400, 'bad_request']);
      assert.match(junk.message, /^The body is not beast2 of DatasetFindKeysRequestType: /);
      // Beast2 a writer could make, which a server reads no further than it must:
      // two searches naming one list, which the encoder writes once and names
      // again, and a type section past the 1 KiB a batch's body holds,
      // refused as its length is read.
      const fields = ['"g1"'];
      const aliased = encodeBeast2For(DatasetFindKeysRequestType, { version: 5 })(
        { queries: [0, 1].map(() => ({ key: none, prefix: none, fields: some(fields), from: none, to: none })) });
      const magic = aliased.subarray(0, 8);
      // A structural section (kind 0) of 1,025 bytes (a varint, 0x81 0x08), all there.
      const wide = Uint8Array.from([...magic, 0, 0x81, 0x08, ...new Array<number>(1025).fill(0)]);
      for (const [crafted, words] of [
        [aliased, /names its container \d+ again, and this decode reads no back-reference$/],
        [wide, /the type section holds 1025 bytes, past the 1024 this decode reads$/],
      ] as const) {
        const refused = await refusal(await send('findKeys=true', BEAST2_CONTENT_TYPE, crafted));
        assert.deepEqual([refused.status, refused.type], [400, 'bad_request'], refused.message);
        assert.match(refused.message, /^The body is not beast2 of DatasetFindKeysRequestType: /);
        assert.match(refused.message, words);
      }
      // The same body, beast2 of its type, is answered.
      const body = encodeBeast2For(DatasetFindKeysRequestType)({ queries: [{ key: some('"item-1"'), prefix: none, fields: none, from: none, to: none }] });
      const answered = await send('findKeys=true', BEAST2_CONTENT_TYPE, body);
      assert.equal(answered.status, 200, await answered.clone().text());
      assert.equal(answered.headers.get('Content-Type'), BEAST2_CONTENT_TYPE);
    });

    it('a single key search answers beast2 to a request that takes it, and refuses one that takes none — the JSON a client of an earlier release asks for — 406, naming the fix', async (t) => {
      const { ctx, hash } = await withItems(t, PLAIN);
      const opts = await ctx.opts();
      const at = `${ctx.config.baseUrl}/api/repos/${encodeURIComponent(ctx.repoName)}/workspaces/${WS}/datasets/records/items?find=true&key=${encodeURIComponent('"item-1"')}&hash=${hash}`;
      const ask = (accept: string | undefined) =>
        fetchWithAuth(at, { method: 'GET', headers: accept === undefined ? {} : { 'Accept': accept } }, opts);
      for (const accept of [undefined, BEAST2_CONTENT_TYPE, '*/*']) {
        const answered = await ask(accept);
        assert.equal(answered.status, 200, `Accept: ${accept ?? 'none'}: ${await answered.clone().text()}`);
        assert.equal(answered.headers.get('Content-Type'), BEAST2_CONTENT_TYPE);
        const found = decodeBeast2For(DatasetKeyFoundType)(new Uint8Array(await answered.arrayBuffer()));
        assert.ok(found.found, 'item-1 is held');
      }
      const refused = await ask('application/json');
      assert.equal(refused.status, 406);
      const { error } = await refused.json() as { error: { type: string; message: string } };
      assert.equal(error.type, 'beast2_not_accepted');
      assert.match(error.message, /^A key search answers beast2 .* of DatasetKeyFoundType in @elaraai\/e3-types/);
      assert.match(error.message, /reload the page, or update @elaraai\/e3-api-client/);
    });

    it('refuses a search a single search refuses, naming its place, and more than a batch takes', async (t) => {
      const { ctx } = await withItems(t, PLAIN);
      const opts = await ctx.opts();
      const base = [ctx.config.baseUrl, ctx.repoName, WS, itemsPath] as const;
      for (const [queries, code, words] of [
        [[{ key: '"item-1"' }, { key: 'item-1' }], 'key_parse_error', /^query 1: /],
        [[{ key: '"item-1"' }, { key: '"a"', prefix: 'a' } as unknown as DatasetKeySearch], 'bad_request', /^query 1: .*exactly one form$/],
        [Array.from({ length: 10_001 }, () => ({ key: '"item-1"' })), 'bad_request', /at most 10000 queries; this one has 10001/],
      ] as const) {
        await assert.rejects(() => datasetFindKeys(...base, { queries }, opts), (err: unknown) => {
          assert.ok(err instanceof ApiError, `expected the batch refused, got ${String(err)}`);
          assert.equal(err.code, code, String(err.details));
          assert.match(String(err.details), words);
          return true;
        });
      }
    });
  });
}
