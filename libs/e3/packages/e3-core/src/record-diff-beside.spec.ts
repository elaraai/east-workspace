/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A load that changes the indexes its rows changed, beside other writers (#2145,
 * `record-diff.ts`): another lands before any launch of it, a reindex that
 * repairs what the load read among them, or as it commits, or without end. The
 * same is held of a `source.load` made by its changes. `record-diff.spec.ts`
 * holds what a load leaves, and `record-diff-ends.spec.ts` what becomes of one
 * that is stopped.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { UNIT_REFUSED_EXIT_CODE } from '@elaraai/east';
import type { TaskResult } from './execution/interfaces.js';
import { FAILED, FIRST, SOURCES, ShiftsLab, executionsOf, kindOf, mended, shift, withRows, type Rows } from './record-diff.test-utils.js';
import type { RecordLoadOutcome } from './record-load.js';
import { verifyRecord } from './record-verify.js';
import { recordReindex } from './records.js';

describe('a load that changes the indexes its rows changed, beside other writers', () => {
  const lab = new ShiftsLab();
  const reindexed = async (ws: string): Promise<void> => {
    assert.equal((await recordReindex(lab.storage, lab.runner, lab.repo, ws, 'shifts', { actor: 'test:reindex' })).kind, 'committed');
  };

  for (const source of SOURCES) {
    const count = executionsOf(source);
    const kind = kindOf(source);

    it(`${kind}: keeps what others write before any launch of it, and what a reindex repairs`, async () => {
      for (const [who, write] of [
        ['a Save that moves a total', (ws: string) => lab.save(ws, true)],
        ['a Save that moves none', (ws: string) => lab.save(ws, false)],
        ['another source\'s load', async (ws: string) => { assert.equal((await lab.load(ws, 'wms', withRows(FIRST.wms, [['w-new', shift('P2', lab.another())]]))).outcome.kind, 'committed'); }],
        ['a reindex', reindexed],
      ] as const) {
        // What a reindex finds wrong: the source's parts, or everyone's totals
        for (const wrong of who === 'a reindex' ? [{ parts: [source] }, { merged: true }, { parts: [source], merged: true }] : [null]) {
          const ws = await lab.workspace();
          let held = FIRST[source];
          for (let at = 1; at <= count; at++) {
            const what = `${who} before launch ${at}${wrong === null ? '' : `, of ${JSON.stringify(wrong)}`}`;
            if (wrong !== null) {
              const was = await lab.stateOf(ws, 'shifts');
              const one = lab.next(source, held);
              assert.equal((await lab.load(ws, source, one.delivery)).outcome.kind, 'committed');
              held = one.rows;
              await lab.forge(ws, (state) => mended(state, was, wrong));
              assert.equal((await verifyRecord(lab.storage, lab.repo, ws, 'shifts', { tier: 'equivalence' })).ok, false, `${what}: it is wrong`);
            }
            const { delivery, rows } = lab.next(source, held);
            const { outcome } = await lab.load(ws, source, delivery, { before: async (of) => { if (of === at) await write(ws); } });
            assert.equal(outcome.kind, 'committed', what);
            held = rows;
            await lab.assertHolds(ws, source, held, what);
          }
        }
      }
    });

    it(`${kind}: sums the totals again where they refuse what a Save moved, and ends where taking it in fails`, async () => {
      const ws = await lab.workspace();
      const totals = async (): Promise<string> => ((await lab.stateOf(ws, 'shifts')).indexes.get('totals')!.merged as { value: string }).value;
      /** Loads beside a Save that lands as it commits, the launch that takes the Save in ending so. */
      const beside = async (delivery: Rows, end?: Partial<TaskResult>): Promise<RecordLoadOutcome> => {
        let landed = false;
        const { outcome, ran } = await lab.load(ws, source, delivery, { ends: (at) => (at === count + 1 ? end : undefined) }, {
          beforeCommit: async () => { if (!landed) { landed = true; await lab.save(ws, true); } return true; },
        });
        assert.ok(ran.length > count, 'the Save was taken in');
        return outcome;
      };

      const first = lab.next(source);
      assert.equal((await beside(first.delivery, { exitCode: UNIT_REFUSED_EXIT_CODE })).kind, 'committed');
      await lab.assertHolds(ws, source, first.rows, 'refused');

      // The source's own part is wrong and the totals are right, so a sum of the parts would be wrong
      const was = await lab.stateOf(ws, 'shifts');
      const second = lab.next(source, first.rows);
      assert.equal((await lab.load(ws, source, second.delivery)).outcome.kind, 'committed');
      await lab.forge(ws, (state) => mended(state, was, { parts: [source] }));
      const third = lab.next(source, second.rows);
      const ended = await beside(third.delivery, FAILED);
      assert.equal(ended.kind === 'failed' ? ended.stderr : ended.kind, `merging summary index: ${FAILED.error}`);
      assert.equal((await lab.load(ws, source, third.delivery)).outcome.kind, 'committed', 'taken up');
      const left = await totals();
      await reindexed(ws);
      assert.equal(await totals(), left, 'the totals were right');
      await lab.assertHolds(ws, source, third.rows, 'failed');
    });

    it(`${kind}: lands beside Saves that never stop, and runs its program once`, async () => {
      const ws = await lab.workspace();
      let held = FIRST[source];
      for (const moving of [true, false]) {
        const { delivery, rows } = lab.next(source, held);
        let loading = true;
        const saving = (async () => {
          let landed = 0;
          for (; loading; landed++) {
            await lab.save(ws, moving, `P${landed % 30}`);
            await wait(20);
          }
          return landed;
        })();
        const { outcome, ran } = await lab.load(ws, source, delivery).finally(() => { loading = false; });
        const landed = await saving;
        assert.ok(outcome.kind === 'committed', outcome.kind);
        assert.ok(landed > 0, 'a Save landed beside it');
        assert.equal(ran.filter(({ taskHash }) => taskHash === outcome.taskHash).length, 1, 'it did not start again');
        held = rows;
        await lab.assertHolds(ws, source, held, moving ? 'each Save moves a total' : 'no Save moves a total');
      }
    });
  }
});
