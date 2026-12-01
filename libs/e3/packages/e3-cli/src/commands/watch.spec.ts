/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * What `e3 watch` says after each save's deploy about the inputs people set:
 * that a save reset some under `--inputs reset`, on each save that does; and
 * that the deploy kept them, once a watch.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { watchInputHints } from './watch.js';

const KEPT = "Kept the inputs people set; restart the watch with --inputs reset to give them the package's values.";
const RESET = 'Restart the watch without --inputs reset to keep the inputs people set.';

describe('watchInputHints', () => {
  it('says the watch kept the inputs people set once, however many saves keep them', () => {
    const hints = watchInputHints();
    assert.deepEqual(hints({ resetByPolicy: 0, kept: 0 }), [], 'nothing set yet, nothing said');
    assert.deepEqual(hints({ resetByPolicy: 0, kept: 2 }), [KEPT]);
    assert.deepEqual(hints({ resetByPolicy: 0, kept: 2 }), [], 'not again on the next save');
    assert.deepEqual(hints({ resetByPolicy: 0, kept: 3 }), []);
  });

  it('says a save reset the inputs people set on every save that resets one', () => {
    const hints = watchInputHints();
    assert.deepEqual(hints({ resetByPolicy: 1, kept: 0 }), [RESET]);
    assert.deepEqual(hints({ resetByPolicy: 1, kept: 0 }), [RESET], 'each save that resets one loses what someone set');
    assert.deepEqual(hints({ resetByPolicy: 0, kept: 0 }), []);
  });

  it('keeps what it has said apart for each watch', () => {
    assert.deepEqual(watchInputHints()({ resetByPolicy: 0, kept: 1 }), [KEPT]);
    assert.deepEqual(watchInputHints()({ resetByPolicy: 0, kept: 1 }), [KEPT]);
  });
});
