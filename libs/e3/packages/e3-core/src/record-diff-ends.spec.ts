/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A load that changes the indexes its rows changed, whatever ends it and
 * whatever is gone (#2145, `record-diff.ts`): stopped, handed back, failed or
 * refused at any launch; an object gone, of what it left when it is taken up
 * again, or of what the record holds; and a part of an index that is wrong, or
 * that another release cut. The same is held of a `source.load` made by its
 * changes, where it is so. `record-diff.spec.ts` holds what a load leaves, and
 * `record-diff-beside.spec.ts` what others write while one runs.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { UNIT_REFUSED_EXIT_CODE, some } from '@elaraai/east';
import { encodeCollectionManifest } from '@elaraai/e3-types';
import { DatasetSegments } from './dataset-open.js';
import { FAILED, FIRST, SOURCES, ShiftsLab, executionsOf, idOf, kindOf, mended, rowsOf, shift, withRows, type Ran, type Rows } from './record-diff.test-utils.js';
import type { RecordStateRefs } from './record-state.js';
import { recordReindex } from './records.js';
import { objectPath } from './storage/local/localHelpers.js';
import { workspaceResolveTaskHashes } from './tasks.js';

describe('a load that changes the indexes its rows changed, whatever ends it and whatever is gone', () => {
  const lab = new ShiftsLab();
  /** What a load says it builds over every row, since it could not work out what changed of it. */
  const built = (said: readonly string[]): string[] => said.flatMap((text) => /^e3: building (.*) of 'shifts\.erp' over every row, /.exec(text)?.[1] ?? []);

  for (const source of SOURCES) {
    const count = executionsOf(source);
    const kind = kindOf(source);

    it(`${kind}: ends as a launch of it did, and is taken up from what the others had left`, async () => {
      const ws = await lab.workspace();
      const known = new Set((await workspaceResolveTaskHashes(lab.storage, lab.repo, ws, `shifts.${source}`, { includeLoadStages: true })).hashes);
      let held = FIRST[source];
      for (const [how, end, ends] of [
        ['stopped', { state: 'error', cancelled: true }, 'cancelled'],
        ['handed back', { handedBack: 'no-capacity' }, 'handed_back'],
        // A source.loadDiff goes on without a step that failed
        ...(source === 'adds' ? [['failed', FAILED, 'failed'] as const] : []),
      ] as const) {
        for (let at = 1; at <= count; at++) {
          const { delivery, rows } = lab.next(source, held);
          const before = await lab.refOf(ws, 'shifts');
          const stopped = await lab.load(ws, source, delivery, { ends: (of) => (of === at ? end : undefined) });
          assert.equal(stopped.outcome.kind, ends, `${how} at ${at}`);
          assert.deepEqual(await lab.refOf(ws, 'shifts'), before, `${how} at ${at}: the record is as it was`);
          if (stopped.outcome.kind === 'failed') {
            assert.match(stopped.outcome.stderr, at === 1 ? /^out of luck$/
              : /^applying the changes to '(primary:adds|by_press|totals)' of 'shifts\.adds': out of luck$/);
          }

          const left = new Set(stopped.ran.filter(({ result }) => result.state === 'success').map(({ taskHash, inputs }) => [taskHash, ...inputs].join(' ')));
          const again = await lab.load(ws, source, delivery);
          assert.equal(again.outcome.kind, 'committed', `${how} at ${at}, and taken up`);
          assert.equal(again.ran.length, count, `${how} at ${at}: each of its tasks once`);
          for (const { taskHash, inputs, result } of again.ran) {
            assert.equal(result.cached, left.has([taskHash, ...inputs].join(' ')), `${how} at ${at}: what had run is not run again`);
            assert.ok(known.has(taskHash), 'its log is found under the load');
          }
          held = rows;
        }
      }
      await lab.assertHolds(ws, source, held, 'every load once');
    });

    it(`${kind}: writes the indexes anew that refuse what changed`, async () => {
      const ws = await lab.workspace();
      const { delivery, rows } = lab.next(source);
      const { outcome, ran } = await lab.load(ws, source, delivery, { ends: (_at, output) => (output === 'patch' ? { exitCode: UNIT_REFUSED_EXIT_CODE } : undefined) });
      assert.equal(outcome.kind, 'committed');
      assert.deepEqual((await lab.waysOf(ws, 'shifts', source, ran)).built, ['by_press', 'totals']);
      await lab.assertHolds(ws, source, rows, 'refused');
    });

    it(`${kind}: runs again all it is told to, and what is gone of what it left`, async () => {
      const ws = await lab.workspace();
      let held = FIRST[source];
      // Of a source.loadDiff that builds its indexes too: its program, the rows compared, a build
      // an index, and the totals of every source summed
      for (const [way, executions, deliver] of [
        ['by what changed', count, () => lab.next(source, held)],
        ...(source === 'erp' ? [['by every row', 6, () => { const rows = lab.everyRow(900); return { delivery: rows, rows }; }] as const] : []),
      ] as const) {
        /** A load of its own that ran whole, and whose worker lost it before the commit. */
        const lost = async (): Promise<{ delivery: Rows; rows: Rows; ran: Ran[] }> => {
          const of = deliver();
          const { outcome, ran } = await lab.load(ws, source, of.delivery, {}, { beforeCommit: () => Promise.resolve(false) });
          assert.equal(outcome.kind, 'fenced');
          assert.equal(ran.length, executions, way);
          return { ...of, ran };
        };

        const forced = await lost();
        const again = await lab.load(ws, source, forced.delivery, {}, { force: true });
        assert.equal(again.outcome.kind, 'committed');
        assert.deepEqual(again.ran.map(({ result }) => result.cached), Array.from({ length: executions }, () => false), `force, ${way}`);
        held = forced.rows;

        // A segment of what an execution left, or its manifest
        for (let at = 0; at < executions; at++) {
          for (const manifest of [false, true]) {
            const { delivery, rows, ran } = await lost();
            const kept = await lab.reached((await lab.refOf(ws, 'shifts')).hash);
            const output = ran[at]!.result.outputHash!;
            const gone = manifest ? output : [...await lab.reached(output)].find((hash) => !kept.has(hash) && hash !== output);
            if (gone === undefined || kept.has(gone)) continue;
            rmSync(objectPath(lab.repo, gone));
            const { outcome } = await lab.load(ws, source, delivery);
            const what = `${way}, execution ${at + 1}, its ${manifest ? 'manifest' : 'segment'} gone`;
            assert.equal(outcome.kind, 'committed', `${what}: ${outcome.kind === 'failed' ? outcome.stderr : outcome.kind}`);
            held = rows;
            await lab.assertStored(ws, what);
          }
        }
        await lab.assertHolds(ws, source, held, `every load once, ${way}`);
      }
    });
  }

  it('a source.loadDiff: builds over every row an index a failed step was to say the changes of, or to make them, and says so', async () => {
    const ws = await lab.workspace();
    // Nothing stands in for its own program
    const { outcome: ended } = await lab.load(ws, 'erp', lab.next('erp').rows, { ends: (at) => (at === 1 ? FAILED : undefined) });
    assert.equal(ended.kind === 'failed' ? ended.stderr : ended.kind, FAILED.error);

    let rows = FIRST.erp;
    for (let at = 2; at <= 10; at++) {
      rows = lab.next('erp', rows).rows;
      const said: string[] = [];
      const { outcome, ran } = await lab.load(ws, 'erp', rows, { ends: (of) => (of === at ? FAILED : undefined) }, { onStderr: (text) => said.push(text) });
      assert.equal(outcome.kind, 'committed', `at ${at}`);
      // The rows are compared for both indexes, and the rest is of one
      const ways = await lab.waysOf(ws, 'shifts', 'erp', ran);
      assert.equal(ways.built.length, at <= 3 ? 2 : 1, `at ${at}: ${ways.built.join(', ')}`);
      assert.deepEqual(built(said), at <= 3 ? ['the indexes'] : [`index '${ways.built[0]}'`], `at ${at}`);
      assert.ok(said.some((text) => text.endsWith(`: ${FAILED.error}\n`)), `at ${at}: it says why`);
      await lab.assertHolds(ws, 'erp', rows, `at ${at}`);
    }

    // Where the build fails too, the load does, and says of which
    const { outcome } = await lab.load(ws, 'erp', lab.everyRow(900), { ends: (at) => (at === 4 ? FAILED : undefined) });
    assert.match(outcome.kind === 'failed' ? outcome.stderr : outcome.kind, /^building index '(by_press|totals)' for 'shifts\.erp': out of luck$/);
  });

  it('a source.loadDiff: mends a record that has lost an object of the source, or of its indexes', async () => {
    const ws = await lab.workspace();
    let rows = FIRST.erp;
    /** The manifests of what a state holds that a load of `erp` may read. */
    const held: Record<string, (state: RecordStateRefs) => string> = {
      "the source's rows": ({ sources }) => sources.get('erp')!,
      "the source's part of an index": ({ indexes }) => indexes.get('by_press')!.sources.get('erp')!,
      "the source's part of a summary": ({ indexes }) => indexes.get('totals')!.sources.get('erp')!,
      "a summary's totals of every source": ({ indexes }) => (indexes.get('totals')!.merged as { value: string }).value,
    };
    for (const [of, manifestIn] of Object.entries(held)) {
      for (const lost of ['every segment', 'the manifest', 'what its manifest holds']) {
        const what = `${of}, ${lost}`;
        const at = manifestIn(await lab.stateOf(ws, 'shifts'));
        const { entries } = (await DatasetSegments.open(lab.storage, lab.repo, at)).manifest;
        for (const hash of lost === 'every segment' ? entries.map((entry) => entry.hash) : [at]) rmSync(objectPath(lab.repo, hash));
        if (lost === 'what its manifest holds') writeFileSync(objectPath(lab.repo, at), '');
        lab.reopen();
        rows = lab.next('erp', rows).rows;
        const said: string[] = [];
        const { outcome } = await lab.load(ws, 'erp', rows, {}, { onStderr: (text) => said.push(text) });
        assert.equal(outcome.kind, 'committed', `${what}: ${outcome.kind === 'failed' ? outcome.stderr : outcome.kind}`);
        assert.deepEqual(built(said), [of === "the source's rows" ? 'the indexes' : `index '${of.endsWith('an index') ? 'by_press' : 'totals'}'`], what);
        await lab.assertStored(ws, what);
        await lab.assertHolds(ws, 'erp', rows, what);
      }
    }
  });

  it('a source.loadDiff: leaves a part of an index that is gone where it changes nothing in it, and a reindex mends it', async () => {
    const ws = await lab.workspace();
    let rows = rowsOf(6_000, 30);
    assert.equal((await lab.load(ws, 'erp', rows)).outcome.kind, 'committed');
    const { entries } = (await DatasetSegments.open(lab.storage, lab.repo, (await lab.stateOf(ws, 'shifts')).indexes.get('by_press')!.sources.get('erp')!)).manifest;
    assert.ok(entries.length > 1);
    rmSync(objectPath(lab.repo, entries[0]!.hash));
    lab.reopen();

    // A row on the last of the presses, whose entry is the index's last
    rows = withRows(rows, [['z-last', shift('P9', 3)]]);
    const { outcome, ran } = await lab.load(ws, 'erp', rows);
    assert.equal(outcome.kind, 'committed', outcome.kind === 'failed' ? outcome.stderr : outcome.kind);
    assert.deepEqual((await lab.waysOf(ws, 'shifts', 'erp', ran)).built, []);
    assert.deepEqual(await lab.goneOf(ws), [entries[0]!.hash]);
    assert.equal((await recordReindex(lab.storage, lab.runner, lab.repo, ws, 'shifts', { actor: 'test:reindex' })).kind, 'committed');
    await lab.assertStored(ws, 'reindexed');
    await lab.assertHolds(ws, 'erp', rows, 'reindexed');
  });

  it('leaves a part or a total that is wrong as wrong as it was where it changes it, and right where it builds it', async () => {
    // Beside a twin whose indexes are right, and is given the same
    const [ws, twin] = [await lab.workspace(), await lab.workspace()];
    const onTwo = async (rows: Rows): Promise<{ ran: Ran[]; is: RecordStateRefs; right: RecordStateRefs }> => {
      const { outcome, ran } = await lab.load(ws, 'erp', rows);
      assert.equal(outcome.kind, 'committed');
      assert.equal((await lab.load(twin, 'erp', rows)).outcome.kind, 'committed');
      return { ran, is: await lab.stateOf(ws, 'shifts'), right: await lab.stateOf(twin, 'shifts') };
    };
    /** Which of the source's parts and of the totals are not as they should be. */
    const wrongIn = ({ is, right }: { is: RecordStateRefs; right: RecordStateRefs }): string[] => [...right.indexes].flatMap(([name, index]) => [
      ...(is.indexes.get(name)!.sources.get('erp') === index.sources.get('erp') ? [] : [name]),
      ...(index.merged.type === 'some' && (is.indexes.get(name)!.merged as { value: string }).value !== index.merged.value ? [`${name}, everyone's`] : []),
    ]);

    let rows = FIRST.erp;
    for (const [wrong, stays] of [
      [{ parts: ['erp'] }, ['by_press', 'totals']],
      [{ merged: true }, ["totals, everyone's"]],
    ] as const) {
      const what = JSON.stringify(wrong);
      /** Leaves what `wrong` says as it was before a row of a press of its own came. */
      const unmended = async (press: string): Promise<string> => {
        const was = await lab.stateOf(ws, 'shifts');
        const id = `x-${press}`;
        rows = withRows(rows, [[id, shift(press, 6)]]);
        assert.deepEqual(wrongIn(await onTwo(rows)), [], `${what}: right before`);
        await lab.forge(ws, (state) => mended(state, was, wrong));
        return id;
      };

      // Another row changes: what is right is changed right, and what is wrong keeps what is wrong with it
      await unmended('X1');
      rows = withRows(rows, [[idOf(5), shift('P7', 11)]]);
      const apart = await onTwo(rows);
      assert.deepEqual(wrongIn(apart), stays, `${what}: another row changed`);
      assert.deepEqual((await lab.waysOf(ws, 'shifts', 'erp', apart.ran)).built, [], `${what}: nothing refuses it`);

      // Every row changes: the parts are built, and the totals summed from them
      const hours = 12 + lab.another();
      rows = new Map([...rows].map(([id, { press }]) => [id, shift(press, hours)]));
      const every = await onTwo(rows);
      assert.deepEqual(wrongIn(every), [], `${what}: every row changed`);
      assert.deepEqual((await lab.waysOf(ws, 'shifts', 'erp', every.ran)).built, ['by_press', 'totals']);

      // The row it is wrong about changes: what is wrong refuses it, and is made again
      const id = await unmended('X2');
      rows = withRows(rows, [[id, shift('P3', 6)]]);
      const refused = await onTwo(rows);
      assert.deepEqual(wrongIn(refused), [], `${what}: the row it is wrong about changed`);
      await lab.assertHolds(ws, 'erp', rows, what);
    }
  });

  it('builds over every row where the rows, or an index, lie in segments another release cut', async () => {
    const ws = await lab.workspace();
    /** The same manifest, as a release with another rule would have written it. */
    const older = async (manifest: string): Promise<string> => lab.storage.objects.write(
      lab.repo, encodeCollectionManifest({ ...(await DatasetSegments.open(lab.storage, lab.repo, manifest)).manifest, rule: 'an older rule' }));

    let rows = lab.next('erp').rows;
    await lab.forge(ws, async (state) => ({ ...state, sources: new Map(state.sources).set('erp', await older(state.sources.get('erp')!)) }));
    const byRows = await lab.load(ws, 'erp', rows);
    assert.equal(byRows.outcome.kind, 'committed');
    assert.deepEqual(await lab.waysOf(ws, 'shifts', 'erp', byRows.ran), { built: ['by_press', 'totals'], changed: [], compared: false });
    await lab.assertHolds(ws, 'erp', rows, 'the rows');

    /** The rows with two of one press trading their hours, which moves no entry of
     *  `by_press`, and no total: the presses are as they were, and the hours of each. */
    const traded = (of: Rows): Rows => {
      const [one, other] = [of.get(idOf(30))!, of.get(idOf(60))!];
      assert.equal(one.press, other.press);
      return withRows(of, [[idOf(30), { ...one, end: other.end }], [idOf(60), { ...other, end: one.end }]]);
    };
    for (const [name, part] of [['by_press', 'erp'], ['totals', 'erp'], ['totals', 'merged']] as const) {
      for (const change of [(of: Rows) => lab.next('erp', of).rows, traded]) {
        const what = `${name}, ${part}${change === traded ? ', where nothing of it moved' : ''}`;
        rows = change(rows);
        await lab.forge(ws, async (state) => {
          const { index, sources, merged } = state.indexes.get(name)!;
          return {
            ...state, indexes: new Map(state.indexes).set(name, {
              index,
              sources: part === 'erp' ? new Map(sources).set('erp', await older(sources.get('erp')!)) : sources,
              merged: part === 'merged' && merged.type === 'some' ? some(await older(merged.value)) : merged,
            }),
          };
        });
        const byIndex = await lab.load(ws, 'erp', rows);
        assert.equal(byIndex.outcome.kind, 'committed', what);
        assert.deepEqual((await lab.waysOf(ws, 'shifts', 'erp', byIndex.ran)).built, [name], what);
        await lab.assertHolds(ws, 'erp', rows, what);
        // A Save writes in segments of its own release's cut, and is refused of another's
        await lab.save(ws, true);
      }
    }
  });
});
