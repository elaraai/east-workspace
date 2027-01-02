/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The load slots of a composite record's ref, and the rule that reads them:
 * every state a source can be in, for both kinds of load, forced and not.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  LOAD_PENDING_SLOT, applyDeployedLoads, deliveryDue, deliveryLoaded, importedLoadSlots, loadAsOfSlot, loadCommitSlot, loadExecutionSlot,
  loadFeedSlot, loadIdSlot, loadSlotOf, loadSourceSlot, pendingSourcesOf, pendingWithout, type LoadMode,
} from './record-load-slots.js';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);

/** Every slot of a source, given a delivery. */
const given = (source: string, delivery = A): [string, string][] => [
  [loadSourceSlot(source), delivery], [loadCommitSlot(source), 'c'.repeat(64)], [loadFeedSlot(source), 'feed'],
  [loadAsOfSlot(source), '2026-01-01T00:00:00.000'], [loadExecutionSlot(source), 'execution'], [loadIdSlot(source), 'load'],
];
const others: [string, string][] = [['.records.orders', B], ['$schema', 'one,two'], ['$pages', 'pages']];

describe('loadSlotOf', () => {
  it('names the source and field of each slot, and no other slot\'s', () => {
    const fields = given('erp').map(([slot]) => loadSlotOf(slot));
    assert.deepEqual(fields, ['delivery', 'commit', 'feed', 'asOf', 'execution', 'loadId'].map((field) => ({ source: 'erp', field })));
    for (const slot of [LOAD_PENDING_SLOT, '$load', '$load.', '$load.erp.other', '$load.erp.feed.more', '$load.1erp', '$loads.erp', '.records.orders', '$schema']) {
      assert.equal(loadSlotOf(slot), null, slot);
    }
  });
});

describe('deliveryLoaded and deliveryDue', () => {
  const modes: LoadMode[] = ['replace', 'patch'];
  for (const [state, slots, loaded] of [
    ['given nothing', [], false],
    ['given another delivery', given('erp', B), false],
    ['given the delivery', given('erp'), true],
    ['given it, and marked to be given it again', [...given('erp'), [LOAD_PENDING_SLOT, 'erp']], false],
    ['given it, another source marked', [...given('erp'), [LOAD_PENDING_SLOT, 'erp2,wms']], true],
    ['given nothing, another source given it', given('wms'), false],
  ] as [string, [string, string][], boolean][]) {
    it(`a source ${state} ${loaded ? 'holds' : 'does not hold'} it`, async () => {
      const versions = new Map([...others, ...slots]);
      assert.equal(deliveryLoaded(versions, 'erp', A), loaded);
      for (const mode of modes) {
        for (const forced of [false, true]) {
          let asked = 0;
          const due = await deliveryDue(versions, 'erp', A, forced, () => { asked++; return Promise.resolve(mode); });
          assert.equal(due, !loaded || (forced && mode === 'replace'), `${mode}, ${forced ? 'forced' : 'not forced'}`);
          assert.equal(asked, loaded && forced ? 1 : 0, 'the mode is asked only when it decides');
        }
      }
    });
  }
});

describe('applyDeployedLoads', () => {
  const after = (slots: [string, string][], loads: Parameters<typeof applyDeployedLoads>[1]) => {
    const versions = new Map([...others, ...slots]);
    applyDeployedLoads(versions, loads);
    for (const [slot, value] of others) assert.equal(versions.get(slot), value, slot);
    return versions;
  };

  it('marks each load to give again, beside those marked already', () => {
    const versions = after([...given('erp'), ...given('wms'), [LOAD_PENDING_SLOT, 'wms']], { again: ['erp'], once: [], gone: [] });
    assert.equal(versions.get(LOAD_PENDING_SLOT), 'erp,wms');
    for (const [slot, value] of [...given('erp'), ...given('wms')]) assert.equal(versions.get(slot), value);
  });

  it('marks no load given each delivery once, and keeps what it was given', () => {
    const versions = after([...given('erp'), [LOAD_PENDING_SLOT, 'erp']], { again: [], once: ['erp'], gone: [] });
    assert.equal(versions.has(LOAD_PENDING_SLOT), false);
    assert.equal(deliveryLoaded(versions, 'erp', A), true);
  });

  it('drops every slot of a load that is gone, and of no other', () => {
    const versions = after([...given('erp'), ...given('erp2'), [LOAD_PENDING_SLOT, 'erp,erp2']], { again: [], once: [], gone: ['erp'] });
    for (const [slot] of given('erp')) assert.equal(versions.has(slot), false, slot);
    for (const [slot, value] of given('erp2')) assert.equal(versions.get(slot), value);
    assert.deepEqual([...pendingSourcesOf(versions)], ['erp2']);
    assert.equal(pendingWithout(versions, 'erp2'), undefined);
  });
});

describe('importedLoadSlots', () => {
  it('brings what each source was given and from what, and leaves the history, the queue and every other slot', () => {
    const slots = importedLoadSlots(new Map([...others, ...given('erp'), [LOAD_PENDING_SLOT, 'erp']]));
    assert.deepEqual(Object.keys(slots).sort(), [LOAD_PENDING_SLOT, loadSourceSlot('erp'), loadAsOfSlot('erp'), loadExecutionSlot('erp'), loadFeedSlot('erp')].sort());
    assert.equal(slots[loadSourceSlot('erp')], A);
    assert.deepEqual(importedLoadSlots(new Map(others)), {});
  });
});
