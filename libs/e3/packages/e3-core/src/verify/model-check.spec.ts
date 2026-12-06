/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertModelHolds,
  canonicalStateKey,
  fnv1a128Hex,
  formatModelViolation,
  lockHierarchyModel,
  modelCheck,
  reactiveDataflowModel,
  recordCommitGcModel,
  type ModelSpec,
} from './model-check.js';

describe('Layer 1: exhaustive BFS safety & Tarjan SCC weak-fairness model checker', () => {
  describe('core engine semantics', () => {
    it('finds shortest BFS counterexample trace on safety invariant violation', () => {
      const spec: ModelSpec<number, string> = {
        name: 'counter-overflow',
        initial: [0],
        stateKey: (s) => String(s),
        actions: (s) => [
          { action: '+1', next: s + 1 },
          { action: '+2', next: s + 2 },
        ],
        invariants: [
          { name: 'below-4', check: (s) => s < 4 || `reached ${s}` },
        ],
      };

      const res = modelCheck(spec);
      assert.equal(res.ok, false);
      assert.equal(res.violation?.kind, 'invariant');
      if (res.violation?.kind === 'invariant') {
        assert.equal(res.violation.property, 'below-4');
        assert.equal(res.violation.detail, 'reached 4');
        // Shortest path 0 -> 2 -> 4 is 2 steps (shorter than 0->1->2->3->4)
        assert.equal(res.violation.trace.length, 2);
        assert.deepEqual(res.violation.trace.map((t) => t.action), ['+2', '+2']);
        assert.match(formatModelViolation(spec, res.violation), /Safety invariant 'below-4' violated/);
      }
    });

    it('fails hard with state_cap when maxStates is exceeded (never silently truncates)', () => {
      const spec: ModelSpec<number, string> = {
        name: 'unbounded-counter',
        initial: [0],
        stateKey: (s) => String(s),
        actions: (s) => [{ action: 'inc', next: s + 1 }],
        invariants: [{ name: 'non-negative', check: (s) => s >= 0 }],
        maxStates: 25,
      };

      const res = modelCheck(spec);
      assert.equal(res.ok, false);
      assert.equal(res.violation?.kind, 'state_cap');
      if (res.violation?.kind === 'state_cap') {
        assert.equal(res.violation.limit, 25);
        assert.equal(res.violation.exploredStates, 25);
      }
      assert.throws(() => assertModelHolds(spec), /State cap exceeded/);
    });

    it('filters unfair loops and passes when weak fairness guarantees eventual progress', () => {
      // Worker A can spin forever if B is never scheduled, OR B finishes the job.
      // Because B is continuously enabled in state 'spin', weak fairness on 'B'
      // excludes the unfair A-only cycle, so goal 'done' MUST hold.
      type S = 'spin' | 'done';
      const spec: ModelSpec<S, string> = {
        name: 'weak-fairness-progress',
        initial: ['spin'],
        stateKey: (s) => s,
        actions: (s) => s === 'done'
          ? []
          : [
            { action: 'A:spin', next: 'spin', fairness: ['A'] },
            { action: 'B:finish', next: 'done', fairness: ['B'] },
          ],
        invariants: [],
        liveness: [
          { name: 'eventually-done', goal: (s) => s === 'done', fairLabels: ['A', 'B'] },
        ],
      };

      const res = assertModelHolds(spec);
      assert.equal(res.ok, true);
      assert.equal(res.exploredStates, 2);
    });

    it('detects a genuinely weakly-fair livelock cycle via Tarjan SCC and produces a lasso', () => {
      // Two processes ping-pong between s0 and s1, taking BOTH fair labels A and B
      // inside the cycle while never reaching 'done' — genuinely weakly fair livelock!
      type S = 's0' | 's1' | 'done';
      const spec: ModelSpec<S, string> = {
        name: 'fair-livelock',
        initial: ['s0'],
        stateKey: (s) => s,
        actions: (s) => {
          if (s === 's0') {
            return [
              { action: 'A:flip', next: 's1', fairness: ['A'] },
              { action: 'A:finish', next: 'done', fairness: ['A'] },
            ];
          }
          if (s === 's1') {
            return [{ action: 'B:flop', next: 's0', fairness: ['B'] }];
          }
          return [];
        },
        invariants: [],
        liveness: [
          { name: 'must-finish', goal: (s) => s === 'done', fairLabels: ['A', 'B'] },
        ],
      };

      const res = modelCheck(spec);
      assert.equal(res.ok, false);
      assert.equal(res.violation?.kind, 'liveness_cycle');
      if (res.violation?.kind === 'liveness_cycle') {
        assert.equal(res.violation.property, 'must-finish');
        assert.ok(res.violation.cycle.length >= 2);
        const cycleActions = new Set(res.violation.cycle.map((c) => c.action));
        assert.ok(cycleActions.has('A:flip') && cycleActions.has('B:flop'));
        assert.match(formatModelViolation(spec, res.violation), /FAIR CYCLE/);
      }
    });

    it('detects terminal deadlock violating liveness', () => {
      type S = 'start' | 'stuck' | 'done';
      const spec: ModelSpec<S, string> = {
        name: 'deadlock-liveness',
        initial: ['start'],
        stateKey: (s) => s,
        actions: (s) => s === 'start'
          ? [
            { action: 'fail-stuck', next: 'stuck', fairness: ['worker'] },
            { action: 'succeed', next: 'done', fairness: ['worker'] },
          ]
          : [],
        invariants: [],
        liveness: [{ name: 'reach-done', goal: (s) => s === 'done', fairLabels: ['worker'] }],
      };

      const res = modelCheck(spec);
      assert.equal(res.ok, false);
      assert.equal(res.violation?.kind, 'liveness_deadlock');
      if (res.violation?.kind === 'liveness_deadlock') {
        assert.equal(res.violation.deadlockState, 'stuck');
        assert.deepEqual(res.violation.trace.map((t) => t.action), ['fail-stuck']);
      }
    });

    it('produces insertion-order-independent canonical keys and 128-bit FNV-1a digests', () => {
      const a = { z: new Set(['b', 'a']), a: new Map([['y', 2n], ['x', 1n]]) };
      const b = { a: new Map([['x', 1n], ['y', 2n]]), z: new Set(['a', 'b']) };
      assert.equal(canonicalStateKey(a), canonicalStateKey(b));
      assert.equal(fnv1a128Hex(canonicalStateKey(a)), fnv1a128Hex(canonicalStateKey(b)));
      assert.equal(fnv1a128Hex('hello').length, 32);
      assert.notEqual(fnv1a128Hex('hello'), fnv1a128Hex('world'));
    });
  });

  describe('e3 protocol models', () => {
    it('proves strict 4-level lock hierarchy is deadlock-free and live across gc/copy/dataflow/mutate', () => {
      const res = assertModelHolds(lockHierarchyModel({ discipline: 'strict-4-level' }));
      assert.ok(res.exploredStates > 50, `expected non-trivial lock state space, got ${res.exploredStates}`);
    });

    it('catches the pre-existing L2->L1 lock inversion deadlock (negative control)', () => {
      const res = modelCheck(lockHierarchyModel({ discipline: 'legacy-l2-before-l1' }));
      assert.equal(res.ok, false);
      assert.equal(res.violation?.kind, 'invariant');
      if (res.violation?.kind === 'invariant') {
        assert.equal(res.violation.property, 'no-deadlock');
        assert.equal(res.violation.trace.length, 2);
      }
    });

    it('catches unsorted two-workspace copy deadlock (negative control)', () => {
      const res = modelCheck(lockHierarchyModel({ discipline: 'legacy-unsorted-copy' }));
      assert.equal(res.ok, false);
      assert.equal(res.violation?.kind, 'invariant');
      if (res.violation?.kind === 'invariant') {
        assert.equal(res.violation.property, 'no-deadlock');
      }
    });

    it('proves record CAS + idempotency + ambiguous retry + $restore touchReachable + concurrent GC safety and liveness', () => {
      const res = assertModelHolds(recordCommitGcModel({ touchOnRestore: true }));
      assert.ok(res.exploredStates > 200, `expected rich interleaved CAS+GC state space, got ${res.exploredStates}`);
    });

    it('catches dangling ref when $restore omits touchReachable under concurrent GC (negative control)', () => {
      const res = modelCheck(recordCommitGcModel({ touchOnRestore: false }));
      assert.equal(res.ok, false);
      assert.equal(res.violation?.kind, 'invariant');
      if (res.violation?.kind === 'invariant') {
        assert.equal(res.violation.property, 'no-dangling-ref');
      }
    });

    it('proves forward-only diamond reactive dataflow with durable wake is VV-safe and convergent', () => {
      const res = assertModelHolds(reactiveDataflowModel({ lostWakeBug: false, maxUserEdits: 2 }));
      assert.ok(res.exploredStates > 100, `expected rich reactive dataflow state space, got ${res.exploredStates}`);
    });

    it('catches stale finalization when finalize omits durable wake check (negative control)', () => {
      const res = modelCheck(reactiveDataflowModel({ lostWakeBug: true, maxUserEdits: 1 }));
      assert.equal(res.ok, false);
      assert.equal(res.violation?.kind, 'invariant');
      if (res.violation?.kind === 'invariant') {
        assert.equal(res.violation.property, 'completed-run-matches-latest-input');
      }
    });
  });
});
