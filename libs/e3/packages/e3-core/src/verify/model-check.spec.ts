/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { compareFor, SortedMap, SortedSet, StringType } from '@elaraai/east';
import {
  assertModelHolds,
  canonicalStateKey,
  compositeRecordCommitGcModel,
  deployBesideDeployModel,
  deployBesideMutationsModel,
  fedLoadDataflowModel,
  fnv1a128Hex,
  formatModelViolation,
  lockHierarchyModel,
  modelCheck,
  patchLaunchGcModel,
  reactiveDataflowModel,
  recordCommitGcModel,
  recordLoadQueueModel,
  type ModelSpec,
} from './model-check.js';

const compareStrings = compareFor(StringType);

describe('Layer 1: exhaustive BFS safety & Tarjan SCC weak-fairness model checker', () => {
  describe('core engine semantics', () => {
    it('finds shortest BFS counterexample trace on safety invariant violation (including depth-0 initial failure)', () => {
      const initFailSpec: ModelSpec<number, string> = {
        name: 'initial-failure',
        initial: [10],
        stateKey: (s) => String(s),
        actions: () => [],
        invariants: [{ name: 'below-4', check: (s) => s < 4 || `initial ${s}` }],
      };
      const initRes = modelCheck(initFailSpec);
      assert.equal(initRes.ok, false);
      assert.equal(initRes.violation?.kind, 'invariant');
      if (initRes.violation?.kind === 'invariant') {
        assert.equal(initRes.violation.trace.length, 0);
        assert.equal(initRes.violation.failingState, 10);
        assert.equal(initRes.violation.detail, 'initial 10');
      }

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

    it('validates maxStates & initial and enforces exact state_cap boundary', () => {
      const base: ModelSpec<number, string> = {
        name: 'bounded-counter',
        initial: [0],
        stateKey: (s) => String(s),
        actions: (s) => s < 4 ? [{ action: 'inc', next: s + 1 }] : [],
        invariants: [{ name: 'non-negative', check: (s) => s >= 0 }],
      };

      // Invalid maxStates & empty initial must throw immediately (never silently bypass!)
      assert.throws(() => modelCheck({ ...base, maxStates: Number.NaN }), RangeError);
      assert.throws(() => modelCheck({ ...base, maxStates: 0 }), RangeError);
      assert.throws(() => modelCheck({ ...base, maxStates: -5 }), RangeError);
      assert.throws(() => modelCheck({ ...base, maxStates: 2.5 }), RangeError);
      assert.throws(() => modelCheck({ ...base, initial: [] }), /initial state list must be non-empty/);

      // Exact state count (5 states: 0..4) passes at maxStates=5, fails hard at maxStates=4
      const exact = assertModelHolds({ ...base, maxStates: 5 });
      assert.equal(exact.exploredStates, 5);

      const capped = modelCheck({ ...base, maxStates: 4 });
      assert.equal(capped.ok, false);
      assert.equal(capped.violation?.kind, 'state_cap');
      if (capped.violation?.kind === 'state_cap') {
        assert.equal(capped.violation.limit, 4);
        assert.equal(capped.violation.exploredStates, 4);
      }
      assert.throws(() => assertModelHolds({ ...base, maxStates: 4 }), /State cap exceeded/);
    });

    it('filters unfair loops and passes when weak fairness guarantees eventual progress', () => {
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

    it('emits a genuinely weakly-fair witness cycle when a fair label is partially disabled in an SCC with self-loops', () => {
      // Regression test: in SCC {s0, s1}, 'B' is enabled at s0 (leading to 'done') and disabled at s1.
      // Self-loop s0 -> s0 (A:spin) is UNFAIR because 'B' stays continuously enabled at s0!
      // The emitted witness cycle MUST visit s1 (where 'B' is disabled) so it genuinely satisfies WF(A) & WF(B).
      type S = 's0' | 's1' | 'done';
      const spec: ModelSpec<S, string> = {
        name: 'partially-disabled-fair-cycle',
        initial: ['s1'],
        stateKey: (s) => s,
        actions: (s) => {
          if (s === 's1') return [{ action: 'A:back', next: 's0', fairness: ['A'] }];
          if (s === 's0') {
            return [
              { action: 'A:spin', next: 's0', fairness: ['A'] },
              { action: 'A:go', next: 's1', fairness: ['A'] },
              { action: 'B:finish', next: 'done', fairness: ['B'] },
            ];
          }
          return [];
        },
        invariants: [],
        liveness: [{ name: 'reach-done', goal: (s) => s === 'done', fairLabels: ['A', 'B'] }],
      };

      const res = modelCheck(spec);
      assert.equal(res.ok, false);
      assert.equal(res.violation?.kind, 'liveness_cycle');
      if (res.violation?.kind === 'liveness_cycle') {
        const cycleStates = new Set(res.violation.cycle.map((step) => step.state));
        assert.ok(cycleStates.has('s1'), `witness cycle must visit s1 (where 'B' is disabled), got ${JSON.stringify(res.violation.cycle)}`);
        assert.ok(res.violation.cycle.length >= 2);
      }
    });

    it('detects a genuinely weakly-fair livelock cycle via Tarjan SCC and produces a lasso', () => {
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

    it('supports scope: initial vs all for non-absorbing goals, custom isLabelEnabled, and ignoreDeadlock', () => {
      type S = 'init' | 'committed' | 'archived';
      const base: ModelSpec<S, string> = {
        name: 'non-absorbing-goal',
        initial: ['init'],
        stateKey: (s) => s,
        actions: (s) => {
          if (s === 'init') return [{ action: 'commit', next: 'committed', fairness: ['w'] }];
          if (s === 'committed') return [{ action: 'archive', next: 'archived', fairness: ['w'] }];
          return [{ action: 'stay', next: 'archived', fairness: ['w'] }];
        },
        invariants: [],
      };

      // Default scope ('all' = []<>committed) fails on archived -> archived
      const allScope = modelCheck({
        ...base,
        liveness: [{ name: 'always-eventually-committed', goal: (s) => s === 'committed', fairLabels: ['w'] }],
      });
      assert.equal(allScope.ok, false);
      assert.equal(allScope.violation?.kind, 'liveness_cycle');

      // scope: 'initial' (<>committed) passes cleanly
      const initScope = assertModelHolds({
        ...base,
        liveness: [{ name: 'eventually-committed', scope: 'initial', goal: (s) => s === 'committed', fairLabels: ['w'] }],
      });
      assert.equal(initScope.exploredStates, 3);

      // ignoreDeadlock: true ignores terminal non-goal states; custom isLabelEnabled filters unfair cycles
      type D = 'start' | 'stuck' | 'done';
      const deadSpec: ModelSpec<D, string> = {
        name: 'deadlock-and-enabled',
        initial: ['start'],
        stateKey: (s) => s,
        actions: (s) => s === 'start'
          ? [
            { action: 'fail-stuck', next: 'stuck', fairness: ['worker'] },
            { action: 'succeed', next: 'done', fairness: ['worker'] },
          ]
          : [],
        invariants: [],
      };
      const deadFail = modelCheck({
        ...deadSpec,
        liveness: [{ name: 'reach-done', goal: (s) => s === 'done', fairLabels: ['worker'] }],
      });
      assert.equal(deadFail.ok, false);
      assert.equal(deadFail.violation?.kind, 'liveness_deadlock');
      if (deadFail.violation?.kind === 'liveness_deadlock') {
        assert.equal(deadFail.violation.deadlockState, 'stuck');
        assert.deepEqual(deadFail.violation.trace.map((t) => t.action), ['fail-stuck']);
      }
      assertModelHolds({
        ...deadSpec,
        liveness: [{ name: 'reach-done-or-halt', goal: (s) => s === 'done', ignoreDeadlock: true, fairLabels: ['worker'] }],
      });
    });

    it('produces collision-free canonical keys for East/JS runtime types and verified FNV-1a-128 digests', () => {
      const sm1 = new SortedMap<string, bigint>([['y', 2n], ['x', 1n]], compareStrings);
      const sm2 = new SortedMap<string, bigint>([['x', 1n], ['y', 2n]], compareStrings);
      const ss1 = new SortedSet<string>(['b', 'a'], compareStrings);
      const ss2 = new SortedSet<string>(['a', 'b'], compareStrings);
      const a = { z: ss1, a: sm1, d: new Date(1000), b: new Uint8Array([1, 255]) };
      const b = { b: new Uint8Array([1, 255]), d: new Date(1000), a: sm2, z: ss2 };
      assert.equal(canonicalStateKey(a), canonicalStateKey(b));

      // Distinct Dates, -0 vs +0, Uint8Array vs plain object must NEVER collide
      assert.notEqual(canonicalStateKey(new Date(0)), canonicalStateKey(new Date(1)));
      assert.notEqual(canonicalStateKey(new Date(0)), canonicalStateKey({}));
      assert.notEqual(canonicalStateKey(-0), canonicalStateKey(0));
      assert.notEqual(canonicalStateKey(new Uint8Array([1, 2])), canonicalStateKey({ 0: 1, 1: 2 }));

      // Non-plain class instances, functions, symbols must throw instead of collapsing to '{}'
      class Custom { readonly x = 1; }
      assert.throws(() => canonicalStateKey(new Custom()), TypeError);
      assert.throws(() => canonicalStateKey(() => 1), TypeError);
      assert.throws(() => canonicalStateKey(Symbol('s')), TypeError);

      // Official FNV-1a-128 reference vectors
      assert.equal(fnv1a128Hex(''), '6c62272e07bb014262b821756295c58d');
      assert.equal(fnv1a128Hex('a'), 'd228cb696f1a8caf78912b704e4a8964');
      assert.equal(fnv1a128Hex('foobar'), '343e1662793c64bf6f0d3597ba446f18');
    });
  });

  describe('e3 protocol models', () => {
    it('proves strict 4-level lock hierarchy (with L4, release ordering, and copy retry cycles) is deadlock-free and live', () => {
      const res = assertModelHolds(lockHierarchyModel({ discipline: 'strict-4-level' }));
      assert.ok(res.exploredStates > 200, `expected rich lock+retry state space, got ${res.exploredStates}`);
    });

    it('catches the pre-existing gc vs dataflow L3->L1 lock inversion deadlock (negative control)', () => {
      const res = modelCheck(lockHierarchyModel({ discipline: 'legacy-l2-before-l1' }));
      assert.equal(res.ok, false);
      assert.equal(res.violation?.kind, 'invariant');
      if (res.violation?.kind === 'invariant') {
        assert.equal(res.violation.property, 'no-deadlock');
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

    it('proves record CAS + a page\'s Save sent twice and asked about + $compact + 2-level $restore touchReachable + honest two-sweep GC', () => {
      const res = assertModelHolds(recordCommitGcModel({ touchOnRestore: true }));
      assert.ok(res.exploredStates > 500, `expected rich interleaved CAS+GC state space, got ${res.exploredStates}`);
    });

    it('catches dangling ref when $restore omits touchReachable under honest two-sweep GC (negative control)', () => {
      const res = modelCheck(recordCommitGcModel({ touchOnRestore: false }));
      assert.equal(res.ok, false);
      assert.equal(res.violation?.kind, 'invariant');
      if (res.violation?.kind === 'invariant') {
        assert.equal(res.violation.property, 'no-dangling-ref');
      }
    });

    it('catches double-apply when $compact drops the $pages slot under concurrent sendings of one Save (negative control)', () => {
      const spec = recordCommitGcModel({ dropPagesOnCompact: true, begunBeforePages: true });
      const res = modelCheck({ ...spec, invariants: spec.invariants.filter(({ name }) => name === 'idempotency-at-most-once') });
      assert.equal(res.ok, false);
      assert.equal(res.violation?.kind, 'invariant');
      if (res.violation?.kind === 'invariant') {
        assert.equal(res.violation.property, 'idempotency-at-most-once');
      }
    });

    it('catches a page told what is not so when $compact drops the $pages slot, whether its record\'s beginning has a name or not (negative control)', () => {
      for (const begunBeforePages of [false, true]) {
        const res = modelCheck(recordCommitGcModel({ dropPagesOnCompact: true, begunBeforePages }));
        assert.equal(res.ok, false);
        assert.equal(res.violation?.kind, 'invariant');
        if (res.violation?.kind === 'invariant') {
          assert.equal(res.violation.property, 'a-page-is-told-what-became-of-its-save');
        }
      }
    });

    it('proves forward-only diamond reactive dataflow with non-atomic wake & alignBarrier is VV-safe and convergent', () => {
      const res = assertModelHolds(reactiveDataflowModel({ lostWakeBug: false, maxUserEdits: 2 }));
      assert.ok(res.exploredStates > 500, `expected rich reactive dataflow state space, got ${res.exploredStates}`);
    });

    it('catches stale finalization when finalize omits durable wake check (negative control)', () => {
      const res = modelCheck(reactiveDataflowModel({ lostWakeBug: true, maxUserEdits: 1 }));
      assert.equal(res.ok, false);
      assert.equal(res.violation?.kind, 'invariant');
      if (res.violation?.kind === 'invariant') {
        assert.equal(res.violation.property, 'completed-run-matches-latest-input');
      }
    });

    it('catches diamond VV TOCTOU mismatch when D check-vv and prepare-read are non-atomic (negative control)', () => {
      const res = modelCheck(reactiveDataflowModel({ nonAtomicLaunchBug: true, maxUserEdits: 1 }));
      assert.equal(res.ok, false);
      assert.equal(res.violation?.kind, 'invariant');
      if (res.violation?.kind === 'invariant') {
        assert.equal(res.violation.property, 'diamond-vv-consistency');
      }
    });

    it('proves alignBarrier weak-fairness liveness under non-stop cyclic edits, and catches fair livelock (liveness_cycle) when disabled', () => {
      const live = assertModelHolds(reactiveDataflowModel({ continuousEdits: true, disableAlignBarrier: false }));
      assert.ok(live.exploredStates > 100, `expected cyclic state space, got ${live.exploredStates}`);

      const livelock = modelCheck(reactiveDataflowModel({ continuousEdits: true, disableAlignBarrier: true }));
      assert.equal(livelock.ok, false);
      assert.equal(livelock.violation?.kind, 'liveness_cycle');
      if (livelock.violation?.kind === 'liveness_cycle') {
        assert.equal(livelock.violation.property, 'diamond-eventually-aligns-under-continuous-edits');
        assert.ok(livelock.violation.cycle.length >= 2);
      }
    });

    it('proves composite record concurrent own + external erp CAS, summary reconciliation, $restore touchReachable, and honest two-sweep GC', () => {
      const res = assertModelHolds(compositeRecordCommitGcModel());
      assert.ok(res.exploredStates > 500, `expected rich composite CAS+GC state space, got ${res.exploredStates}`);
    });

    it('catches composite dangling ref when $restore omits touchReachable (negative control)', () => {
      const res = modelCheck(compositeRecordCommitGcModel({ touchOnRestore: false }));
      assert.equal(res.ok, false);
      assert.equal(res.violation?.kind, 'invariant');
      if (res.violation?.kind === 'invariant') {
        assert.equal(res.violation.property, 'no-dangling-ref');
      }
    });

    it('catches external source overwrite under naive whole-state CAS (negative control)', () => {
      const res = modelCheck(compositeRecordCommitGcModel({ naiveWholeStateCas: true }));
      assert.equal(res.ok, false);
      assert.equal(res.violation?.kind, 'invariant');
      if (res.violation?.kind === 'invariant') {
        assert.equal(res.violation.property, 'external-source-isolation');
      }
    });

    it('catches stale merged summary when CAS retry skips reconcileSummaryMerged (negative control)', () => {
      const res = modelCheck(compositeRecordCommitGcModel({ skipSummaryReconcileOnCas: true }));
      assert.equal(res.ok, false);
      assert.equal(res.violation?.kind, 'invariant');
      if (res.violation?.kind === 'invariant') {
        assert.equal(res.violation.property, 'summary-merged-consistency');
      }
    });

    for (const composite of [false, true]) {
      const record = composite ? 'a composite record' : 'a plain record';

      it(`proves a Save of ${record} applied by its program's launch, killed at any step, beside another and two-sweep GC`, () => {
        const res = assertModelHolds(patchLaunchGcModel({ composite }));
        assert.ok(res.exploredStates > 50_000, `expected every interleaving of the launch's steps, got ${res.exploredStates} states`);
      });

      it(`catches GC taking a segment the launch of ${record} made again when storing one the store holds does not renew it (negative control)`, () => {
        const res = modelCheck(patchLaunchGcModel({ composite, storeSkipsHeld: true }));
        assert.equal(res.violation?.kind, 'invariant');
        if (res.violation?.kind === 'invariant') {
          assert.equal(res.violation.property, 'no-dangling-ref');
        }
      });

      it(`catches a Save of ${record} that swaps the ref whatever it has come to name (negative control)`, () => {
        const unchecked = patchLaunchGcModel({ composite, swapUnchecked: true });
        const lost = modelCheck(unchecked);
        assert.equal(lost.violation?.kind, 'invariant');
        if (lost.violation?.kind === 'invariant') {
          assert.equal(lost.violation.property, 'writes-kept');
        }

        // And, asked of the store alone: the right segment's Save carries the
        // left one's (10) from a state another write has replaced, and GC
        // takes it
        const carried = modelCheck({ ...unchecked, invariants: unchecked.invariants.filter(({ name }) => name === 'no-dangling-ref') });
        assert.equal(carried.violation?.kind, 'invariant');
        if (carried.violation?.kind === 'invariant') {
          const { trace, detail } = carried.violation;
          assert.equal(trace.map(({ action }) => action).filter((action) => action.endsWith(':swap')).at(-1), 'right:swap');
          assert.equal(detail, 'the live state 31 names 10, which the store does not hold');
        }
      });

      it(`catches a Save of ${record} whose ref is swapped before its segment is stored (negative control)`, () => {
        const res = modelCheck(patchLaunchGcModel({ composite, swapBeforeStored: true }));
        assert.equal(res.violation?.kind, 'invariant');
        if (res.violation?.kind === 'invariant') {
          assert.equal(res.violation.property, 'no-dangling-ref');
        }
      });
    }

    for (const [shape, options] of [
      ['two of one writer\'s and one of another\'s, whose base comes back', { maxCrashes: 0, maxStates: 400_000 }],
      ['one of each writer\'s, one killed at any step', { leftSaves: 1 }],
    ] as const) {
      it(`proves changes to a collection that are launched as tasks, pruned at any time and served again, beside two-sweep GC: ${shape}`, () => {
        const spec = patchLaunchGcModel({ recorded: true, ...options });
        const seen = new Set<string>();
        const res = assertModelHolds({
          ...spec,
          actions: (s) => {
            const steps = spec.actions(s);
            for (const { action } of steps) seen.add(action.replace(/\(.*/, ''));
            return steps;
          },
        });
        assert.ok(res.exploredStates > 100_000, `expected every interleaving of the launch's steps, got ${res.exploredStates} states`);
        assert.ok(seen.has('left:served') || seen.has('right:served'), 'a launch is served from the record of another');
        assert.ok(seen.has('left:look-finds-one-gone') || seen.has('right:look-finds-one-gone'), 'and what it left may have been collected');
      });
    }

    it('catches a change served from the cache whose output nobody looks for (negative control)', () => {
      const res = modelCheck(patchLaunchGcModel({ recorded: true, servedUnlooked: true }));
      assert.equal(res.violation?.kind, 'invariant');
      if (res.violation?.kind === 'invariant') assert.equal(res.violation.property, 'no-dangling-ref');
    });

    it('reaches a success that names what GC took from its first input as it was launched, which is why its output is looked for before a ref names it', () => {
      const spec = patchLaunchGcModel({ recorded: true, maxCrashes: 0, maxStates: 400_000 });
      const res = modelCheck({
        ...spec,
        liveness: [],
        invariants: [{
          name: 'a-success-is-whole',
          check: (s) => s.recorded.every(({ status, side, base, puts }) => {
            const [left, right] = side === 0 ? [puts, base[1]] : [base[0], puts];
            return status !== 'success' || [30 + left * 2 + right, 10 + left, 20 + right].every((id) => s.objects.includes(id));
          }),
        }],
      });
      assert.equal(res.violation?.kind, 'invariant');
    });

    for (const resets of [false, true]) {
      const deploy = resets ? 'a deploy that resets the record' : 'a deploy that migrates the record';

      it(`proves ${deploy}, killed at any step, beside two mutations and two-sweep GC, where any lock may run out at any step`, () => {
        const res = assertModelHolds(deployBesideMutationsModel({ resets }));
        assert.ok(res.exploredStates > 10_000, `expected every interleaving of the steps, got ${res.exploredStates} states`);
      });

      it(`catches ${deploy} writing over a mutation already answered (negative control)`, () => {
        const res = modelCheck(deployBesideMutationsModel({ resets, deployWritesUnchecked: true }));
        assert.equal(res.violation?.kind, 'invariant');
        if (res.violation?.kind === 'invariant') {
          assert.equal(res.violation.property, 'answered-is-kept');
          assert.equal(res.violation.trace.at(-1)?.action, 'deploy:write-ref');
        }
      });

      it(`catches a mutation running the old package's program over what ${deploy} left (negative control)`, () => {
        const unasked = deployBesideMutationsModel({ resets, migrationsUnasked: true });
        const res = modelCheck(unasked);
        assert.equal(res.violation?.kind, 'invariant');
        if (res.violation?.kind === 'invariant') assert.equal(res.violation.property, 'rows-of-its-own-package');

        // With no deploy killed, it takes a lock that ran out
        const unkilled = modelCheck({ ...deployBesideMutationsModel({ resets, migrationsUnasked: true, maxCrashes: 0 }) });
        assert.equal(unkilled.violation?.kind, 'invariant');
        if (unkilled.violation?.kind === 'invariant') {
          assert.equal(unkilled.violation.property, 'rows-of-its-own-package');
          assert.ok(unkilled.violation.trace.some(({ action }) => action.endsWith(':lease-runs-out')));
        }
      });
    }

    it('proves two deploys that add a dataset, either killed at any step, beside two Saves of it, with no lock between any of them', () => {
      const res = assertModelHolds(deployBesideDeployModel());
      assert.ok(res.exploredStates > 1_000, `expected every interleaving of the steps, got ${res.exploredStates} states`);
    });

    it('catches a deploy giving a dataset another deploy added its first state again, where it reads the workspace\'s record once (negative control)', () => {
      const res = modelCheck(deployBesideDeployModel({ recordReadOnce: true, maxCrashes: 0 }));
      assert.equal(res.violation?.kind, 'invariant');
      if (res.violation?.kind === 'invariant') {
        assert.equal(res.violation.property, 'answered-is-kept');
        assert.match(res.violation.trace.at(-1)?.action ?? '', /deploy:write-ref\(its first state\)$/);
      }
    });

    it('catches a deploy naming its package over another\'s, where it does not say which record it read (negative control)', () => {
      const res = modelCheck(deployBesideDeployModel({ namesUnchecked: true }));
      assert.equal(res.violation?.kind, 'invariant');
      if (res.violation?.kind === 'invariant') assert.equal(res.violation.property, 'names-one-deploy-after-another');
    });

    it('proves fed-load diamond convergence (including content-identical no-op) and forward-only alignBarrier liveness under continuous edits', () => {
      const bounded = assertModelHolds(fedLoadDataflowModel({ maxUserEdits: 2 }));
      assert.ok(bounded.exploredStates > 50, `expected rich fed-load bounded state space, got ${bounded.exploredStates}`);

      const continuous = assertModelHolds(fedLoadDataflowModel({ continuousEdits: true }));
      assert.ok(continuous.exploredStates > 100, `expected rich continuous fed-load state space, got ${continuous.exploredStates}`);
    });

    it('catches diamond deadlock when content-identical no-op omits loadFeeds advance (negative control)', () => {
      const res = modelCheck(fedLoadDataflowModel({ maxUserEdits: 1, skipNoopFeedAdvanceBug: true }));
      assert.equal(res.ok, false);
      assert.equal(res.violation?.kind, 'liveness_deadlock');
      if (res.violation?.kind === 'liveness_deadlock') {
        assert.equal(res.violation.property, 'fed-diamond-converges-to-latest-feed');
      }
    });

    it('catches backwards fed load under alignBarrier (negative control)', () => {
      const res = modelCheck(fedLoadDataflowModel({ continuousEdits: true, runLoadBackwardsBug: true }));
      assert.equal(res.ok, false);
      assert.equal(res.violation?.kind, 'invariant');
      if (res.violation?.kind === 'invariant') {
        assert.equal(res.violation.property, 'never-load-backwards');
      }
    });

    it('proves a manual load lands in the order it was sent, once, and ends as its record says, and that its queue drains, under kills, stalls and lost answers', () => {
      const res = assertModelHolds(recordLoadQueueModel({ maxCrashes: 2 }));
      assert.ok(res.exploredStates > 1_000, `expected a rich load queue state space, got ${res.exploredStates}`);
    });

    for (const [bug, options, property] of [
      ['a worker claims any queued load', { skipFifoHeadCheckBug: true }, 'lands-in-the-order-sent'],
      ['loads run in the order of their callers\' ids', { orderByIdBug: true }, 'lands-in-the-order-sent'],
      ['a load whose worker stopped is reported lost and its record never asked', { lostWithoutAskingBug: true }, 'ends-as-the-record-says'],
      ['a load is reported lost and a commit of its worker\'s may still land', { lostWithoutRefWriteBug: true }, 'ends-as-the-record-says'],
      ['a worker commits a load it may no longer hold', { skipLeaseCheckBug: true }, 'ends-as-the-record-says'],
      ['a worker ends a load it no longer holds', { skipOwnerFencingBug: true }, 'only-its-holder-ends-a-load'],
      ['gc roots no queued load\'s delivery', { skipGcLoadRootsBug: true }, 'gc-preserves-queued-deliveries'],
    ] as const) {
      it(`catches a load queue in which ${bug} (negative control)`, () => {
        const res = modelCheck(recordLoadQueueModel(options));
        assert.equal(res.ok, false);
        assert.equal(res.violation?.kind, 'invariant');
        if (res.violation?.kind === 'invariant') assert.equal(res.violation.property, property, res.violation.detail);
      });
    }

    it('catches a queue that stalls when a load whose worker stopped is never handed over (negative control)', () => {
      const res = modelCheck(recordLoadQueueModel({ skipLeaseExpiryBug: true }));
      assert.equal(res.ok, false);
      assert.equal(res.violation?.kind, 'liveness_deadlock');
      if (res.violation?.kind === 'liveness_deadlock') {
        assert.equal(res.violation.property, 'queue-drains-under-crashes');
      }
    });
  });
});
