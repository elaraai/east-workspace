/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * What a record says of a page's Saves from what its ref remembers (`record-pages.ts`), and that it goes on saying so:
 *
 * - **the rule**, each Save read back from the ref's own text, as the next request reads it;
 * - **what e3 does to a record**: a commit of another name over its head, a compaction and a reindex carry its pages on, so
 *   a Save sent again is answered as it ended; a copy, a bundle, and a ref put back from a backup begin the record anew, so
 *   that nothing made for the one before is taken.
 */
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { East, IntegerType, encodeBeast2For, variant } from '@elaraai/east';
import e3 from '@elaraai/e3';
import type { TreePath } from '@elaraai/e3-types';
import { PAGES_REMEMBERED, heardOf, judged, pagesOf, refBegunHere, settled, withPages, type Asked, type Heard } from './record-pages.js';
import { packageImport } from './package-files.js';
import { recordAsked, recordCompact, recordHistory, recordMutate, recordReindex, recordSystemCommit, type MutationOutcome } from './records.js';
import { InMemoryStorage } from './storage/in-memory/InMemoryStorage.js';
import { createTempDir, removeTempDir } from './test-helpers.js';
import { workspaceGetDataset } from './trees.js';
import { InProcessUnitRunner } from './verify/sim-runner.js';
import { workspaceBundleExport, workspaceBundleImport } from './workspace-bundle.js';
import { workspaceDeploy } from './workspace-files.js';
import { workspaceCopy, workspaceCreate } from './workspaces.js';

// ── The rule ────────────────────────────────────────────────────────────────

describe('what a record remembers of pages', () => {
  const NOTHING: Heard = { begun: '', count: 0n };
  let versions: Map<string, string>;
  beforeEach(() => { versions = new Map([['.records.r', 'head']]); });
  const ask = (page: string, first: bigint, last: bigint, since = NOTHING): Asked => ({ page, first, last, since });
  /** Settles a page's Saves up to `last`: the last is in, or nothing new is. */
  const take = (asked: Asked, isIn = true): void => { versions = withPages(versions, settled(pagesOf(new Map(versions)), asked, isIn)); };
  const says = (asked: Asked, n = asked.last) => judged(pagesOf(versions), asked, n);
  const heard = () => heardOf(pagesOf(versions));

  it('takes each number of a page once: one that is in is in, one that was passed over is not and never will be', () => {
    take(ask('p', 1n, 1n)); take(ask('p', 1n, 4n));
    const all = ask('p', 1n, 5n);
    assert.deepEqual([1n, 2n, 3n, 4n, 5n].map((n) => says(all, n)), ['in', 'missing', 'missing', 'in', 'new']);
    assert.equal(versions.get('.records.r'), 'head', 'the ref\'s other slots stand');
  });

  it('closes a number that is not in, and keeps one that is', () => {
    take(ask('p', 1n, 1n)); take(ask('p', 1n, 2n), false);
    assert.deepEqual([says(ask('p', 1n, 1n)), says(ask('p', 1n, 2n)), says(ask('p', 1n, 3n))], ['in', 'missing', 'new']);
  });

  it('keeps nothing of what its page has heard', () => {
    take(ask('p', 1n, 3n)); take(ask('p', 4n, 4n));
    assert.deepEqual([says(ask('p', 1n, 1n)), says(ask('p', 4n, 4n))], ['unknown', 'in']);
    assert.equal(pagesOf(versions).pages.get('p')!.missing.length, 0);
  });

  it(`remembers ${PAGES_REMEMBERED} pages: of one that it dropped, it knows nothing that the page had not heard since`, () => {
    take(ask('p', 1n, 1n));
    const since = heard();
    for (let i = 0; i < PAGES_REMEMBERED; i++) take(ask(`other ${i}`, 1n, 1n, heard()));
    assert.equal(pagesOf(versions).pages.size, PAGES_REMEMBERED);
    assert.equal(says(ask('p', 1n, 1n)), 'unknown', 'sent before it was in');
    assert.equal(says(ask('p', 2n, 2n, since)), 'new', 'made once its first was heard to be in');
  });

  it('takes nothing that was made for another beginning of the record', () => {
    take(ask('p', 1n, 1n));
    const ref = refBegunHere('records/r', variant('value', { hash: 'state', versions }));
    assert.ok(ref.type === 'value'); versions = ref.value.versions as Map<string, string>;
    assert.deepEqual([says(ask('p', 1n, 1n)), says(ask('p', 2n, 2n))], ['unknown', 'unknown']);
    assert.equal(says(ask('q', 1n, 1n, heard())), 'new');
    const input = variant('value', { hash: 'state', versions: new Map([['.inputs.x', 'state']]) });
    assert.equal(refBegunHere('inputs/x', input), input, 'a ref that is no record\'s is as it was');
  });

  it('writes a page that has heard of more than the record has settled down above what it heard: the ref was put back', () => {
    take(ask('q', 1n, 1n));
    take(ask('p', 1n, 1n, { begun: '', count: 9n }));
    assert.deepEqual(heard(), { begun: '', count: 10n });
  });
});

// ── What e3 does to a record ────────────────────────────────────────────────

describe('a record that remembers pages', () => {
  const REPO = 'pages', counterPath: TreePath = [variant('field', 'records'), variant('field', 'counter')], FROM = 'records/counter';
  const encodeInt = encodeBeast2For(IntegerType);
  const counter = e3.record('counter', IntegerType, {
    initial: 0n,
    mutations: (mutation) => ({ add: mutation.reduce(East.function([IntegerType, IntegerType], IntegerType, (_$, state, by) => state.add(by))) }),
  });
  let dir: string, storage: InMemoryStorage, runner: InProcessUnitRunner, ws: string, made = 0;

  before(async () => {
    dir = createTempDir(); storage = new InMemoryStorage(); runner = new InProcessUnitRunner({ repo: REPO });
    await storage.repos.create(REPO);
    await e3.export(e3.package('counters', '1.0.0', counter), join(dir, 'counters.zip'));
    await packageImport(storage, REPO, join(dir, 'counters.zip'));
  });
  after(() => removeTempDir(dir));
  beforeEach(async () => {
    ws = `w${++made}`;
    await workspaceCreate(storage, REPO, ws); await workspaceDeploy(storage, REPO, ws, 'counters', '1.0.0');
  });

  const value = (at = ws) => workspaceGetDataset(storage, REPO, at, counterPath);
  const heard = async (at = ws) => (await recordAsked(storage, REPO, at, 'counter', [], false)).heard;
  /** Sends a page's Save, or one of it again. */
  const add = (by: bigint, n: bigint, since: Heard, at = ws): Promise<MutationOutcome> => recordMutate(storage, runner, REPO, at, 'counter', 'add', [encodeInt(by)],
    { actor: 'page', from: { page: 'p', first: 1n, last: n, since, mayBeCut: false } });
  /** A page that has saved 5 and then 1, and what it had heard before. */
  const saved = async (): Promise<Heard> => {
    const since = await heard();
    assert.deepEqual([(await add(5n, 1n, since)).kind, (await add(1n, 2n, since)).kind], ['committed', 'committed']);
    return since;
  };
  const head = async () => (await recordHistory(storage, REPO, ws, 'counter'))[0]!;
  const committed = (outcome: MutationOutcome) => { assert.equal(outcome.kind, 'committed'); };

  /** Every commit that e3 makes over a record's head, with what the record holds after. */
  const OVER_THE_HEAD: ReadonlyArray<[string, bigint, () => Promise<void>]> = [
    ['a restore of a state from outside its history', 40n, async () => {
      const state = await storage.objects.write(REPO, encodeInt(40n));
      committed(await recordSystemCommit(storage, runner, REPO, ws, 'counter', { name: '$restore', target: { state, applied: [] }, actor: 'ops' }));
    }],
    ['a rollback to before its Saves', 0n, async () => {
      const first = (await recordHistory(storage, REPO, ws, 'counter')).at(-1)!;
      committed(await recordSystemCommit(storage, runner, REPO, ws, 'counter', { name: '$rollback', target: { commit: first.hash }, actor: 'ops' }));
    }],
    ['a compaction', 6n, async () => { committed(await recordCompact(storage, REPO, ws, 'counter', { actor: 'ops' })); }],
    ['a reindex', 6n, async () => { committed(await recordReindex(storage, runner, REPO, ws, 'counter', { actor: 'ops' })); }],
    ['a deploy of the same package', 6n, async () => { await workspaceDeploy(storage, REPO, ws, 'counters', '1.0.0'); }],
  ];
  for (const [name, holds, act] of OVER_THE_HEAD) {
    it(`goes on remembering them through ${name}: a Save sent again is answered as in, and not applied, and the page's next is taken`, async () => {
      const since = await saved(), before = await heard();
      await act();
      assert.deepEqual(await heard(), before, 'the count stands, and so does the beginning');
      const commits = (await recordHistory(storage, REPO, ws, 'counter')).length, again = await add(5n, 1n, since);
      assert.ok(again.kind === 'committed', again.kind);
      assert.equal(again.commitHash, (await head()).hash, 'by the record\'s head, whose state holds what became of it');
      assert.deepEqual([await value(), (await recordHistory(storage, REPO, ws, 'counter')).length], [holds, commits]);
      assert.equal((await add(100n, 3n, since)).kind, 'committed');
      assert.equal(await value(), holds + 100n);
    });
  }

  /** Every way that a record comes to stand where its pages were not, with the workspace it stands in then. */
  const BEGUN_ANEW: ReadonlyArray<[string, () => Promise<string>]> = [
    ['a copy of its workspace', async () => { await workspaceCopy(storage, REPO, ws, `${ws}-copy`); return `${ws}-copy`; }],
    ['a bundle of its workspace', async () => {
      const pieces: Uint8Array[] = [];
      await workspaceBundleExport(storage, REPO, ws, new WritableStream({ write: (piece: Uint8Array) => { pieces.push(piece); } }));
      await workspaceBundleImport(storage, REPO, `${ws}-made`, pieces);
      return `${ws}-made`;
    }],
    ['a ref put back from a backup, as a host puts it back', async () => {
      const kept = (await storage.datasets.read(REPO, ws, FROM))!;
      committed(await add(1n, 3n, await heard()));
      await storage.datasets.write(REPO, ws, FROM, refBegunHere(FROM, kept));
      return ws;
    }],
  ];
  for (const [name, act] of BEGUN_ANEW) {
    it(`is begun anew by ${name}: nothing that was sent before is taken, and it is not known what became of it`, async () => {
      const since = await saved(), at = await act();
      assert.notEqual((await heard(at)).begun, since.begun);
      for (const n of [1n, 2n, 3n, 4n]) assert.equal((await add(50n, n, since, at)).kind, 'unknown');
      assert.equal(await value(at), 6n);
      assert.equal((await add(100n, 5n, await heard(at), at)).kind, 'committed', 'once it has heard of the record there, the page saves');
      assert.equal(await value(at), 106n);
    });
  }
});
