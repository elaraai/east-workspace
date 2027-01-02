/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Layer 1 formal verification: exhaustive explicit-state BFS safety and
 * Tarjan SCC weak-fairness liveness model checker, plus reusable state-machine
 * models of e3's core concurrency protocols (global 4-level lock hierarchy,
 * record CAS + `$compact` + `$restore` + two-sweep retention GC, a Save applied
 * by its program's launch and a load's change applied by a task beside that GC,
 * a deploy beside mutations whose locks
 * run out, a deploy beside another, and forward-only reactive diamond dataflow
 * with durable `wake` & `alignBarrier`).
 *
 * @remarks
 * Every verification run explores the full reachable state graph up to
 * `maxStates`. Hitting `maxStates` is an explicit verification failure
 * (`kind: 'state_cap'`), never a silent pass.
 *
 * @packageDocumentation
 */

import { compareFor, SortedMap, SortedSet, StringType } from '@elaraai/east';
import { judged, pagesOf, settled, type Asked, type Pages } from '../record-pages.js';

const compareStrings = compareFor(StringType);
const UTF8_ENCODER = new TextEncoder();

/** One enabled state transition from a state. */
export interface ModelStep<S, A> {
  /** Human-readable or structured action describing the transition. */
  readonly action: A;
  /** Resulting successor state. */
  readonly next: S;
  /**
   * Weakly-fair process or action labels progressed by taking this edge.
   * Used by Tarjan SCC liveness verification to filter unfair infinite loops.
   */
  readonly fairness?: readonly string[];
}

/** A safety property that must hold in every reachable state. */
export interface ModelInvariant<S> {
  /** Short name shown in counterexample reports. */
  readonly name: string;
  /** Returns `true` when the invariant holds, or `false` / a failure message when violated. */
  check(state: S): boolean | string;
}

/**
 * A temporal liveness property checked under weak fairness.
 *
 * @remarks
 * - When `scope` is `'all'` (default), checks `□(when => ◇goal)` (or `□◇goal`
 *   when `when` is omitted): from every reachable state matching `when`, every
 *   weakly-fair maximal execution eventually reaches a state where `goal` holds.
 * - When `scope` is `'initial'`, checks `◇goal` (or `when => ◇goal` evaluated
 *   only at initial states): useful for non-absorbing goals that need not hold
 *   again after being reached once.
 */
export interface ModelLiveness<S> {
  /** Short name shown in counterexample reports. */
  readonly name: string;
  /**
   * Trigger scope: `'all'` (default, `□(when => ◇goal)`) or `'initial'`
   * (triggers evaluated on initial states only, `◇goal`).
   */
  readonly scope?: 'all' | 'initial';
  /** Trigger predicate; defaults to `() => true` within `scope`. */
  when?(state: S): boolean;
  /** Goal predicate that must eventually become true. */
  goal(state: S): boolean;
  /**
   * Weakly-fair labels that cannot stay continuously enabled forever without
   * being taken. When omitted, all labels observed on transitions are treated
   * as weakly fair.
   */
  readonly fairLabels?: readonly string[];
  /**
   * Optional explicit enabledness predicate for a fair label at `state`.
   * Defaults to true iff `state` has at least one outgoing transition carrying
   * that label.
   */
  isLabelEnabled?(state: S, label: string): boolean;
  /**
   * Whether a terminal state (zero outgoing transitions) that violates `goal`
   * should be ignored instead of reported as a deadlock counterexample.
   * Defaults to `false`.
   */
  readonly ignoreDeadlock?: boolean;
}

/** Specification of a finite-state model to exhaustively check. */
export interface ModelSpec<S, A> {
  /** Model name for diagnostics. */
  readonly name: string;
  /** Non-empty initial states to seed BFS exploration. */
  readonly initial: readonly S[];
  /** Fast canonical key uniquely identifying a state. */
  stateKey(state: S): string;
  /** Returns all enabled transitions out of `state`. */
  actions(state: S): readonly ModelStep<S, A>[];
  /** Safety invariants checked on every reachable state. */
  readonly invariants: readonly ModelInvariant<S>[];
  /** Optional weak-fairness liveness properties checked via Tarjan SCC. */
  readonly liveness?: readonly ModelLiveness<S>[];
  /**
   * Hard upper bound on explored states (default `100_000`). Reaching this cap
   * fails verification explicitly (`kind: 'state_cap'`) rather than truncating.
   */
  readonly maxStates?: number;
  /** Optional formatter for actions in counterexample traces. */
  formatAction?(action: A): string;
  /** Optional formatter for states in counterexample traces. */
  formatState?(state: S): string;
}

/** One step in a counterexample trace. */
export interface TraceStep<S, A> {
  /** Action taken to reach `state`. */
  readonly action: A;
  /** State reached after taking `action`. */
  readonly state: S;
}

/** Counterexample produced when a model fails verification. */
export type ModelViolation<S, A> =
  | {
    readonly kind: 'invariant';
    readonly property: string;
    readonly detail?: string;
    readonly initial: S;
    readonly trace: readonly TraceStep<S, A>[];
    readonly failingState: S;
  }
  | {
    readonly kind: 'liveness_deadlock';
    readonly property: string;
    readonly initial: S;
    readonly trace: readonly TraceStep<S, A>[];
    readonly triggerIndex: number;
    readonly deadlockState: S;
  }
  | {
    readonly kind: 'liveness_cycle';
    readonly property: string;
    readonly initial: S;
    readonly prefix: readonly TraceStep<S, A>[];
    readonly triggerIndex: number;
    readonly cycle: readonly TraceStep<S, A>[];
  }
  | {
    readonly kind: 'state_cap';
    readonly exploredStates: number;
    readonly limit: number;
  };

/** Outcome of running {@link modelCheck}. */
export interface ModelCheckResult<S, A> {
  /** True iff every invariant and liveness property held over the complete state space. */
  readonly ok: boolean;
  /** Total distinct reachable states explored. */
  readonly exploredStates: number;
  /** Total transitions traversed. */
  readonly exploredTransitions: number;
  /** First violation encountered, if any. */
  readonly violation?: ModelViolation<S, A>;
}

const DEFAULT_MAX_STATES = 100_000;

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Deterministic, collision-free canonical string serialization for state values
 * including primitives (`-0`, `NaN`, `Infinity`, `bigint`), `Date`, binary
 * buffers (`Uint8Array` / `ArrayBuffer`), `Array`, `Set` / `SortedSet`,
 * `Map` / `SortedMap`, `RegExp`, and plain objects with sorted keys.
 *
 * @param value - Value to serialize canonically
 * @returns Deterministic canonical key string
 * @throws {TypeError} On unsupported non-plain objects, functions, or symbols
 */
export function canonicalStateKey(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  const t = typeof value;
  if (t === 'boolean') return String(value);
  if (t === 'number') return Object.is(value, -0) ? '-0' : String(value);
  if (t === 'bigint') return `${value.toString()}n`;
  if (t === 'string') return JSON.stringify(value);
  if (t === 'symbol' || t === 'function') {
    throw new TypeError(`canonicalStateKey: unsupported primitive type '${t}'`);
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return `Date(${Number.isNaN(ms) ? 'NaN' : String(ms)})`;
  }
  if (value instanceof RegExp) {
    return `RegExp(${JSON.stringify(value.source)},${JSON.stringify(value.flags)})`;
  }
  if (value instanceof ArrayBuffer) {
    return `ArrayBuffer(${bytesToHex(new Uint8Array(value))})`;
  }
  if (ArrayBuffer.isView(value)) {
    const view = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    const ctor = value.constructor?.name ?? 'TypedArray';
    return `${ctor}(${bytesToHex(view)})`;
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalStateKey(item)).join(',')}]`;
  }
  if (value instanceof SortedSet || value instanceof Set) {
    const items = [...value].map((item) => canonicalStateKey(item)).sort(compareStrings);
    return `Set{${items.join(',')}}`;
  }
  if (value instanceof SortedMap || value instanceof Map) {
    const entries = [...value.entries()]
      .map(([k, v]) => [canonicalStateKey(k), canonicalStateKey(v)] as const)
      .sort(([a], [b]) => compareStrings(a, b));
    return `Map{${entries.map(([k, v]) => `${k}=>${v}`).join(',')}}`;
  }
  const proto = Object.getPrototypeOf(value) as unknown;
  if (proto !== Object.prototype && proto !== null) {
    const ctor = (value as { constructor?: { name?: string } }).constructor?.name ?? 'Object';
    throw new TypeError(`canonicalStateKey: unsupported non-plain object instance '${ctor}'`);
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort(compareStrings);
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStateKey(record[k])}`).join(',')}}`;
}

/**
 * Fast 128-bit FNV-1a digest of a canonical UTF-8 string, formatted as 32
 * lowercase hex digits.
 *
 * @remarks
 * Useful for compact state keys on very large models where trading exact string
 * identity for fixed 32-byte keys is acceptable; for small-to-medium models,
 * prefer exact {@link canonicalStateKey} strings.
 *
 * @param text - Canonical string representation
 * @returns 32-character lowercase hex digest
 */
export function fnv1a128Hex(text: string): string {
  const bytes = UTF8_ENCODER.encode(text);
  const MASK_128 = (1n << 128n) - 1n;
  const PRIME = 0x0000000001000000000000000000013bn;
  let hash = 0x6c62272e07bb014262b821756295c58dn;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= BigInt(bytes[i]!);
    hash = (hash * PRIME) & MASK_128;
  }
  return hash.toString(16).padStart(32, '0');
}

interface InternalEdge<A> {
  readonly to: number;
  readonly action: A;
  readonly fairness: readonly string[];
}

interface PathSegment<S, A> {
  readonly steps: readonly TraceStep<S, A>[];
  readonly visitedNodes: readonly number[];
  readonly traversedLabels: readonly string[];
}

/**
 * Exhaustively verifies safety invariants (via BFS) and optional weak-fairness
 * liveness properties (via iterative Tarjan SCC decomposition) over a model.
 *
 * @remarks
 * Safety violations always return a shortest BFS counterexample trace from an
 * initial state. Liveness violations return an explicit finite deadlock trace
 * or a provably weakly-fair counterexample lasso (`prefix` + `cycle`).
 *
 * @param spec - Finite-state model specification
 * @returns Verification result including state/transition counts and any counterexample
 * @throws {RangeError} When `maxStates` is not a positive integer
 * @throws {Error} When `spec.initial` is empty
 */
export function modelCheck<S, A>(spec: ModelSpec<S, A>): ModelCheckResult<S, A> {
  const maxStates = spec.maxStates ?? DEFAULT_MAX_STATES;
  if (!Number.isInteger(maxStates) || maxStates < 1) {
    throw new RangeError(`modelCheck(${spec.name}): maxStates must be a positive integer, got ${String(maxStates)}`);
  }
  if (spec.initial.length === 0) {
    throw new Error(`modelCheck(${spec.name}): initial state list must be non-empty`);
  }
  const needGraph = (spec.liveness?.length ?? 0) > 0;

  const states: S[] = [];
  const stateIds = new Map<string, number>();
  const parentIndex: number[] = [];
  const parentAction: Array<A | undefined> = [];
  const depthOf: number[] = [];
  const adjacency: Array<InternalEdge<A>[]> = [];
  const initialIds: number[] = [];

  const traceTo = (idx: number): { initial: S; trace: TraceStep<S, A>[] } => {
    const steps: TraceStep<S, A>[] = [];
    let cur = idx;
    while (parentIndex[cur]! >= 0) {
      steps.push({ action: parentAction[cur]!, state: states[cur]! });
      cur = parentIndex[cur]!;
    }
    steps.reverse();
    return { initial: states[cur]!, trace: steps };
  };

  const checkInvariants = (state: S, idx: number): ModelViolation<S, A> | null => {
    for (const inv of spec.invariants) {
      const res = inv.check(state);
      if (res !== true) {
        const { initial, trace } = traceTo(idx);
        return {
          kind: 'invariant',
          property: inv.name,
          ...(typeof res === 'string' ? { detail: res } : {}),
          initial,
          trace,
          failingState: state,
        };
      }
    }
    return null;
  };

  const queue: number[] = [];
  for (const init of spec.initial) {
    const key = spec.stateKey(init);
    if (stateIds.has(key)) continue;
    if (states.length >= maxStates) {
      return {
        ok: false,
        exploredStates: states.length,
        exploredTransitions: 0,
        violation: { kind: 'state_cap', exploredStates: states.length, limit: maxStates },
      };
    }
    const id = states.length;
    stateIds.set(key, id);
    states.push(init);
    parentIndex.push(-1);
    parentAction.push(undefined);
    depthOf.push(0);
    initialIds.push(id);
    if (needGraph) adjacency.push([]);
    const violation = checkInvariants(init, id);
    if (violation !== null) {
      return { ok: false, exploredStates: states.length, exploredTransitions: 0, violation };
    }
    queue.push(id);
  }

  let transitions = 0;
  const observedLabels = new Set<string>();

  for (let head = 0; head < queue.length; head++) {
    const from = queue[head]!;
    const fromState = states[from]!;
    const steps = spec.actions(fromState);
    const edges = needGraph ? adjacency[from]! : undefined;

    for (const step of steps) {
      transitions++;
      const nextKey = spec.stateKey(step.next);
      let to = stateIds.get(nextKey);
      if (to === undefined) {
        if (states.length >= maxStates) {
          return {
            ok: false,
            exploredStates: states.length,
            exploredTransitions: transitions,
            violation: { kind: 'state_cap', exploredStates: states.length, limit: maxStates },
          };
        }
        to = states.length;
        stateIds.set(nextKey, to);
        states.push(step.next);
        parentIndex.push(from);
        parentAction.push(step.action);
        depthOf.push(depthOf[from]! + 1);
        if (needGraph) adjacency.push([]);

        const violation = checkInvariants(step.next, to);
        if (violation !== null) {
          return { ok: false, exploredStates: states.length, exploredTransitions: transitions, violation };
        }
        queue.push(to);
      }
      if (edges !== undefined) {
        const fairness = step.fairness ?? [];
        for (const label of fairness) observedLabels.add(label);
        edges.push({ to, action: step.action, fairness });
      }
    }
  }

  if (needGraph && spec.liveness !== undefined) {
    for (const prop of spec.liveness) {
      const violation = checkLiveness(prop, states, initialIds, depthOf, adjacency, observedLabels, traceTo);
      if (violation !== null) {
        return {
          ok: false,
          exploredStates: states.length,
          exploredTransitions: transitions,
          violation,
        };
      }
    }
  }

  return {
    ok: true,
    exploredStates: states.length,
    exploredTransitions: transitions,
  };
}

/**
 * Checks one weak-fairness liveness property using BFS reachability in `!goal`
 * followed by iterative Tarjan SCC decomposition.
 */
function checkLiveness<S, A>(
  prop: ModelLiveness<S>,
  states: readonly S[],
  initialIds: readonly number[],
  depthOf: readonly number[],
  adjacency: readonly (readonly InternalEdge<A>[])[],
  observedLabels: ReadonlySet<string>,
  traceTo: (idx: number) => { initial: S; trace: TraceStep<S, A>[] },
): ModelViolation<S, A> | null {
  const n = states.length;
  const isGoal = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (prop.goal(states[i]!)) isGoal[i] = 1;
  }

  const triggerNodes: number[] = [];
  if (prop.scope === 'initial') {
    for (const id of initialIds) {
      if (isGoal[id] === 0 && (prop.when === undefined || prop.when(states[id]!))) {
        triggerNodes.push(id);
      }
    }
  } else {
    for (let i = 0; i < n; i++) {
      if (isGoal[i] === 0 && (prop.when === undefined || prop.when(states[i]!))) {
        triggerNodes.push(i);
      }
    }
  }
  if (triggerNodes.length === 0) return null;

  // BFS strictly inside `!goal` from every trigger node to build trigger -> u paths.
  const inSubgraph = new Uint8Array(n);
  const subParent = new Int32Array(n).fill(-1);
  const subAction: Array<A | undefined> = new Array(n);
  const subTriggerRoot = new Int32Array(n).fill(-1);
  const subQueue: number[] = [];

  for (const t of triggerNodes) {
    inSubgraph[t] = 1;
    subTriggerRoot[t] = t;
    subQueue.push(t);
  }
  for (let head = 0; head < subQueue.length; head++) {
    const u = subQueue[head]!;
    const out = adjacency[u]!;
    if (out.length === 0 && prop.ignoreDeadlock !== true) {
      return buildDeadlockViolation(prop.name, u, states, subParent, subAction, subTriggerRoot, traceTo);
    }
    for (const edge of out) {
      if (isGoal[edge.to] === 1) continue;
      if (inSubgraph[edge.to] === 0) {
        inSubgraph[edge.to] = 1;
        subParent[edge.to] = u;
        subAction[edge.to] = edge.action;
        subTriggerRoot[edge.to] = subTriggerRoot[u]!;
        subQueue.push(edge.to);
      }
    }
  }

  // Compute iterative Tarjan SCCs on the subgraph induced by `inSubgraph`.
  const sccs = tarjanSccs(subQueue, inSubgraph, adjacency);
  const fairLabels = prop.fairLabels !== undefined
    ? [...prop.fairLabels]
    : [...observedLabels].sort(compareStrings);

  // Precompute enabled labels per node when using default transition-based enabledness.
  const enabledCache = new Map<number, Set<string>>();
  const isEnabled = (u: number, label: string): boolean => {
    if (prop.isLabelEnabled !== undefined) return prop.isLabelEnabled(states[u]!, label);
    let set = enabledCache.get(u);
    if (set === undefined) {
      set = new Set<string>();
      for (const edge of adjacency[u]!) {
        for (const l of edge.fairness) set.add(l);
      }
      enabledCache.set(u, set);
    }
    return set.has(label);
  };

  for (const scc of sccs) {
    const members = new Set<number>(scc);
    let nonTrivial = scc.length > 1;
    if (!nonTrivial) {
      const only = scc[0]!;
      nonTrivial = adjacency[only]!.some((e) => e.to === only);
    }
    if (!nonTrivial) continue;

    // Under weak fairness, a non-trivial `!goal` SCC contains a weakly-fair
    // infinite cycle iff NO fair label is enabled at every state of the SCC
    // while absent from every edge internal to the SCC.
    const internalLabels = new Set<string>();
    const witnessingEdges = new Map<string, { from: number; edge: InternalEdge<A> }>();
    for (const u of scc) {
      for (const edge of adjacency[u]!) {
        if (!members.has(edge.to)) continue;
        for (const label of edge.fairness) {
          internalLabels.add(label);
          if (!witnessingEdges.has(label)) {
            witnessingEdges.set(label, { from: u, edge });
          }
        }
      }
    }

    let isFair = true;
    const mustTraverse: Array<{ label: string; from: number; edge: InternalEdge<A> }> = [];
    const mustVisitSet = new Set<number>();
    for (const label of fairLabels) {
      const disabledNode = scc.find((u) => !isEnabled(u, label));
      if (disabledNode === undefined) {
        // Enabled at every state of the SCC: must be taken on at least one internal edge.
        if (!internalLabels.has(label)) {
          isFair = false;
          break;
        }
        const witness = witnessingEdges.get(label)!;
        mustTraverse.push({ label, from: witness.from, edge: witness.edge });
      } else {
        // Disabled at `disabledNode`: visiting `disabledNode` infinitely often satisfies WF(label).
        mustVisitSet.add(disabledNode);
      }
    }

    if (!isFair) continue;

    // Pick the shallowest node in the SCC as cycle entry to keep prefixes concise.
    let start = scc[0]!;
    for (let i = 1; i < scc.length; i++) {
      const candidate = scc[i]!;
      if (depthOf[candidate]! < depthOf[start]!) start = candidate;
    }

    const { initial, trace: prefix, triggerIndex } = buildPrefixTo(start, states, subParent, subAction, subTriggerRoot, traceTo);
    const cycle = buildWitnessCycle(start, members, mustTraverse, [...mustVisitSet], states, adjacency);
    return {
      kind: 'liveness_cycle',
      property: prop.name,
      initial,
      prefix,
      triggerIndex,
      cycle,
    };
  }

  return null;
}

/** Iterative Tarjan's strongly connected components algorithm over an induced subgraph. */
function tarjanSccs<A>(
  nodes: readonly number[],
  inSubgraph: Uint8Array,
  adjacency: readonly (readonly InternalEdge<A>[])[],
): number[][] {
  const n = inSubgraph.length;
  const index = new Int32Array(n).fill(-1);
  const lowlink = new Int32Array(n);
  const onStack = new Uint8Array(n);
  const tarjanStack: number[] = [];
  const result: number[][] = [];
  let nextIndex = 0;

  interface Frame {
    readonly node: number;
    edgePos: number;
  }

  for (const root of nodes) {
    if (index[root]! >= 0) continue;
    const callStack: Frame[] = [{ node: root, edgePos: 0 }];
    index[root] = nextIndex;
    lowlink[root] = nextIndex;
    nextIndex++;
    tarjanStack.push(root);
    onStack[root] = 1;

    while (callStack.length > 0) {
      const frame = callStack[callStack.length - 1]!;
      const u = frame.node;
      const out = adjacency[u]!;

      if (frame.edgePos < out.length) {
        const edge = out[frame.edgePos]!;
        frame.edgePos++;
        const v = edge.to;
        if (inSubgraph[v] === 0) continue;

        if (index[v]! < 0) {
          index[v] = nextIndex;
          lowlink[v] = nextIndex;
          nextIndex++;
          tarjanStack.push(v);
          onStack[v] = 1;
          callStack.push({ node: v, edgePos: 0 });
        } else if (onStack[v] === 1) {
          if (index[v]! < lowlink[u]!) {
            lowlink[u] = index[v]!;
          }
        }
      } else {
        callStack.pop();
        if (callStack.length > 0) {
          const parent = callStack[callStack.length - 1]!.node;
          if (lowlink[u]! < lowlink[parent]!) {
            lowlink[parent] = lowlink[u]!;
          }
        }
        if (lowlink[u] === index[u]) {
          const comp: number[] = [];
          for (;;) {
            const w = tarjanStack.pop()!;
            onStack[w] = 0;
            comp.push(w);
            if (w === u) break;
          }
          result.push(comp);
        }
      }
    }
  }

  return result;
}

/** Builds a prefix `initial -> ... -> trigger -> ... -> target` staying inside `!goal` after `trigger`. */
function buildPrefixTo<S, A>(
  target: number,
  states: readonly S[],
  subParent: Int32Array,
  subAction: readonly (A | undefined)[],
  subTriggerRoot: Int32Array,
  traceTo: (idx: number) => { initial: S; trace: TraceStep<S, A>[] },
): { initial: S; trace: TraceStep<S, A>[]; triggerIndex: number } {
  const trigger = subTriggerRoot[target]!;
  const head = traceTo(trigger);
  const triggerIndex = head.trace.length;
  const suffix: TraceStep<S, A>[] = [];
  let cur = target;
  while (cur !== trigger) {
    suffix.push({ action: subAction[cur]!, state: states[cur]! });
    cur = subParent[cur]!;
  }
  suffix.reverse();
  return {
    initial: head.initial,
    trace: [...head.trace, ...suffix],
    triggerIndex,
  };
}

function buildDeadlockViolation<S, A>(
  property: string,
  deadNode: number,
  states: readonly S[],
  subParent: Int32Array,
  subAction: readonly (A | undefined)[],
  subTriggerRoot: Int32Array,
  traceTo: (idx: number) => { initial: S; trace: TraceStep<S, A>[] },
): ModelViolation<S, A> {
  const { initial, trace, triggerIndex } = buildPrefixTo(deadNode, states, subParent, subAction, subTriggerRoot, traceTo);
  return {
    kind: 'liveness_deadlock',
    property,
    initial,
    trace,
    triggerIndex,
    deadlockState: states[deadNode]!,
  };
}

/** Shortest path inside `members` from `from` to `to`, returning visited nodes and traversed fairness labels. */
function shortestPathIn<S, A>(
  from: number,
  to: number,
  members: ReadonlySet<number>,
  states: readonly S[],
  adjacency: readonly (readonly InternalEdge<A>[])[],
  nonEmpty: boolean,
): PathSegment<S, A> {
  if (!nonEmpty && from === to) {
    return { steps: [], visitedNodes: [], traversedLabels: [] };
  }
  const prevNode = new Map<number, number>();
  const prevEdge = new Map<number, InternalEdge<A>>();
  if (from !== to) prevNode.set(from, from);
  const queue: number[] = [];

  for (const edge of adjacency[from]!) {
    if (!members.has(edge.to)) continue;
    if (edge.to === to) {
      return {
        steps: [{ action: edge.action, state: states[to]! }],
        visitedNodes: [to],
        traversedLabels: [...edge.fairness],
      };
    }
    if (!prevNode.has(edge.to)) {
      prevNode.set(edge.to, from);
      prevEdge.set(edge.to, edge);
      queue.push(edge.to);
    }
  }

  for (let head = 0; head < queue.length; head++) {
    const u = queue[head]!;
    for (const edge of adjacency[u]!) {
      if (!members.has(edge.to)) continue;
      if (edge.to === to) {
        const steps: TraceStep<S, A>[] = [{ action: edge.action, state: states[to]! }];
        const visitedNodes: number[] = [to];
        const traversedLabels: string[] = [...edge.fairness];
        let cur = u;
        while (cur !== from) {
          const e = prevEdge.get(cur)!;
          steps.push({ action: e.action, state: states[cur]! });
          visitedNodes.push(cur);
          for (const l of e.fairness) traversedLabels.push(l);
          cur = prevNode.get(cur)!;
        }
        steps.reverse();
        visitedNodes.reverse();
        return { steps, visitedNodes, traversedLabels };
      }
      if (!prevNode.has(edge.to)) {
        prevNode.set(edge.to, u);
        prevEdge.set(edge.to, edge);
        queue.push(edge.to);
      }
    }
  }
  throw new Error('SCC internal path unreachable');
}

/**
 * Constructs a non-empty closed walk inside `members` starting and ending at
 * `start` that visits every required disabled node in `mustVisit` and traverses
 * every required fair edge in `mustTraverse`, guaranteeing the emitted cycle
 * satisfies weak fairness for every fair label.
 */
function buildWitnessCycle<S, A>(
  start: number,
  members: ReadonlySet<number>,
  mustTraverse: readonly { readonly label: string; readonly from: number; readonly edge: InternalEdge<A> }[],
  mustVisit: readonly number[],
  states: readonly S[],
  adjacency: readonly (readonly InternalEdge<A>[])[],
): TraceStep<S, A>[] {
  const cycle: TraceStep<S, A>[] = [];
  const visitedNodes = new Set<number>([start]);
  const traversedLabels = new Set<string>();
  let cur = start;

  const appendSegment = (seg: PathSegment<S, A>): void => {
    for (const s of seg.steps) cycle.push(s);
    for (const u of seg.visitedNodes) visitedNodes.add(u);
    for (const l of seg.traversedLabels) traversedLabels.add(l);
  };

  // First visit every node witnessing a partially-disabled fair label.
  for (const node of mustVisit) {
    if (visitedNodes.has(node)) continue;
    appendSegment(shortestPathIn(cur, node, members, states, adjacency, false));
    cur = node;
  }

  // Then traverse one witnessing internal edge for any globally-enabled fair label not yet taken.
  for (const req of mustTraverse) {
    if (traversedLabels.has(req.label)) continue;
    appendSegment(shortestPathIn(cur, req.from, members, states, adjacency, false));
    cycle.push({ action: req.edge.action, state: states[req.edge.to]! });
    visitedNodes.add(req.edge.to);
    for (const l of req.edge.fairness) traversedLabels.add(l);
    cur = req.edge.to;
  }

  // Close the cycle back to `start`.
  appendSegment(shortestPathIn(cur, start, members, states, adjacency, false));
  if (cycle.length === 0) {
    return [...shortestPathIn(start, start, members, states, adjacency, true).steps];
  }
  return cycle;
}

/**
 * Formats a {@link ModelViolation} as a human-readable diagnostic trace.
 *
 * @param spec - Model specification (for optional action/state formatters)
 * @param violation - Violation returned by {@link modelCheck}
 * @returns Multi-line formatted trace
 */
export function formatModelViolation<S, A>(
  spec: Pick<ModelSpec<S, A>, 'name' | 'formatAction' | 'formatState'>,
  violation: ModelViolation<S, A>,
): string {
  const fmtAction = spec.formatAction ?? ((a: A) => canonicalStateKey(a));
  const fmtState = spec.formatState ?? ((s: S) => canonicalStateKey(s));

  if (violation.kind === 'state_cap') {
    return `[${spec.name}] State cap exceeded: explored ${violation.exploredStates} states (limit ${violation.limit}). Increase maxStates or tighten symmetry reduction.`;
  }
  if (violation.kind === 'invariant') {
    const lines = [
      `[${spec.name}] Safety invariant '${violation.property}' violated${violation.detail !== undefined ? `: ${violation.detail}` : ''}`,
      `  0. INIT  ${fmtState(violation.initial)}`,
    ];
    for (const [i, step] of violation.trace.entries()) {
      lines.push(`  ${i + 1}. ${fmtAction(step.action)} -> ${fmtState(step.state)}`);
    }
    return lines.join('\n');
  }
  if (violation.kind === 'liveness_deadlock') {
    const lines = [
      `[${spec.name}] Liveness '${violation.property}' violated by terminal deadlock (trigger at step ${violation.triggerIndex}):`,
      `  0. INIT  ${fmtState(violation.initial)}`,
    ];
    for (const [i, step] of violation.trace.entries()) {
      lines.push(`  ${i + 1}. ${fmtAction(step.action)} -> ${fmtState(step.state)}`);
    }
    return lines.join('\n');
  }
  const lines = [
    `[${spec.name}] Liveness '${violation.property}' violated by weakly-fair cycle (trigger at step ${violation.triggerIndex}):`,
    `  0. INIT  ${fmtState(violation.initial)}`,
  ];
  for (const [i, step] of violation.prefix.entries()) {
    lines.push(`  ${i + 1}. ${fmtAction(step.action)} -> ${fmtState(step.state)}`);
  }
  lines.push('  --- FAIR CYCLE ---');
  for (const [i, step] of violation.cycle.entries()) {
    lines.push(`  C${i + 1}. ${fmtAction(step.action)} -> ${fmtState(step.state)}`);
  }
  return lines.join('\n');
}

/**
 * Runs {@link modelCheck} and throws an Error with the formatted
 * counterexample if any invariant, liveness property, or state cap fails.
 *
 * @param spec - Finite-state model specification
 * @returns Passing {@link ModelCheckResult}
 * @throws {Error} With formatted counterexample on failure
 */
export function assertModelHolds<S, A>(spec: ModelSpec<S, A>): ModelCheckResult<S, A> {
  const result = modelCheck(spec);
  if (!result.ok) {
    throw new Error(formatModelViolation(spec, result.violation!));
  }
  return result;
}

// =============================================================================
// Reusable e3 Protocol Models
// =============================================================================

type GcPhase = 'idle' | 'marked' | 'noted';
type UnreachableNote = 'fresh' | 'expired';

/**
 * What a record model keeps of the object store, and of the two-sweep
 * retention gc that runs beside the record's writers (`gc.ts`'s `sweepPage`).
 */
interface SweptStoreState {
  /** The objects the store holds, by id. */
  readonly objects: readonly number[];
  /**
   * Objects written since the gc run under way began (`lastModified >= after`).
   * Emptied as a run begins.
   */
  readonly freshInRun: readonly number[];
  /** Unreachable notes by object: `'fresh'` inside the retention window, `'expired'` once it has passed. */
  readonly notes: Readonly<Record<number, UnreachableNote>>;
  /** How far the gc run under way has got. */
  readonly gcPhase: GcPhase;
  /** What its mark reached. */
  readonly gcMarked: readonly number[];
}

function sortedUnique(ids: readonly number[]): readonly number[] {
  return [...new Set(ids)].sort((a, b) => a - b);
}

/** The store and its gc, as a model's state key has them. */
function sweptStoreKey(s: SweptStoreState): string {
  const notes = Object.keys(s.notes).map(Number).sort((a, b) => a - b).map((id) => `${id}:${s.notes[id]}`);
  return [s.objects.join('.'), s.freshInRun.join('.'), notes.join('.'), s.gcPhase, s.gcMarked.join('.')].join('|');
}

/**
 * The state once objects are stored. One the store held is renewed, as a
 * write, or a restore's `touchReachable`, renews it: whatever gc had noted of
 * it no longer stands. It keeps the time it was written at, as it does in the
 * local store, so a run under way may note it again.
 */
function storing<S extends SweptStoreState>(s: S, ids: readonly number[]): S {
  const notes = { ...s.notes };
  for (const id of ids) delete notes[id];
  const written = ids.filter((id) => !s.objects.includes(id));
  return { ...s, objects: sortedUnique([...s.objects, ...written]), freshInRun: sortedUnique([...s.freshInRun, ...written]), notes };
}

/**
 * The steps gc and the retention window take from a state. Nothing here looks
 * at the live ref but the mark, as a run begins: a sweep goes by what its mark
 * reached, by what was written since, and by the notes.
 *
 * @param s - The state
 * @param at - What the model says of it: `live`, the objects the live ref
 *   reaches; `begins`, whether a run may begin; `writing`, whether a write has
 *   stored objects the ref does not name yet, which the window outlasts; and
 *   `ended`, what a run's end changes besides the store
 * @returns The steps, the window's first
 */
function retentionGcSteps<S extends SweptStoreState>(
  s: S,
  at: { readonly live: readonly number[]; readonly begins: boolean; readonly writing: boolean; readonly ended?: (next: S) => S },
): ModelStep<S, string>[] {
  const steps: ModelStep<S, string>[] = [];
  if (s.gcPhase === 'idle' && !at.writing && Object.values(s.notes).some((note) => note === 'fresh')) {
    const notes: Record<number, UnreachableNote> = {};
    for (const id of Object.keys(s.notes)) notes[Number(id)] = 'expired';
    steps.push({ action: 'clock:retention-window-elapsed', next: { ...s, notes }, fairness: ['clock'] });
  }

  if (s.gcPhase === 'idle' && at.begins) {
    const marked = at.live.filter((id) => s.objects.includes(id));
    steps.push({
      action: `gc:mark(${marked.join(',')})`,
      next: { ...s, gcPhase: 'marked', gcMarked: marked, freshInRun: [] },
      fairness: ['gc'],
    });
  } else if (s.gcPhase === 'marked') {
    // What the mark reached has its note cleared, and what it did not is
    // noted, unless it was written since the run began
    const notes: Record<number, UnreachableNote> = { ...s.notes };
    for (const id of s.objects) {
      if (s.gcMarked.includes(id)) delete notes[id];
      else if (notes[id] === undefined && !s.freshInRun.includes(id)) notes[id] = 'fresh';
    }
    steps.push({ action: 'gc:sweep-note', next: { ...s, gcPhase: 'noted', notes }, fairness: ['gc'] });
  } else if (s.gcPhase === 'noted') {
    // Deleted only where the note still stands, its window passed
    const deleted = s.objects.filter((id) => !s.gcMarked.includes(id) && s.notes[id] === 'expired');
    const notes: Record<number, UnreachableNote> = { ...s.notes };
    for (const id of deleted) delete notes[id];
    const next: S = { ...s, gcPhase: 'idle', gcMarked: [], objects: s.objects.filter((id) => !deleted.includes(id)), notes };
    steps.push({ action: `gc:sweep-delete(${deleted.join(',')})`, next: at.ended?.(next) ?? next, fairness: ['gc'] });
  }
  return steps;
}

/** Options for {@link lockHierarchyModel}. */
export interface LockHierarchyModelOptions {
  /**
   * Lock acquisition discipline to verify:
   * - `'strict-4-level'`: L1 (`TASKS_LOCK`) -> L2 (`compareFor(StringType)`-sorted workspaces) -> L3 (`ws#dataflow`) -> L4 (`ws~state`), with non-atomic step-by-step releases, `endedRunHolds` release ordering, and `workspaceCopy` release-and-retry on contention
   * - `'legacy-l2-before-l1'`: reproduces the real pre-fix deadlock between `gc` (`TASKS(excl) -> wsA#df(excl)`) and `dataflowA` (`wsA(shared) -> wsA#df(excl) -> TASKS(shared)` inside `withDatasetWriteLock`)
   * - `'legacy-unsorted-copy'`: reproduces real pre-fix `workspaceCopy` taking `to(excl) -> from(shared) -> TASKS(shared)` across concurrent `copyAB` vs `copyBA`
   */
  readonly discipline: 'strict-4-level' | 'legacy-l2-before-l1' | 'legacy-unsorted-copy';
  /** Maximum states allowed (default 80,000). */
  readonly maxStates?: number;
}

type LockResource = 'TASKS' | 'wsA' | 'wsB' | 'wsA#df' | 'wsB#df' | 'wsA~state' | 'wsA~load';
type LockMode = 'shared' | 'exclusive';

type LockStep =
  | { readonly kind: 'acquire'; readonly resource: LockResource; readonly mode: LockMode; readonly retryOnContend?: boolean }
  | { readonly kind: 'release'; readonly resource: LockResource };

interface LockOpDef {
  readonly id: string;
  readonly steps: readonly LockStep[];
}

interface LockModelState {
  /** Program counter per operation: `0..steps.length - 1` = next step, `steps.length` = done. */
  readonly pc: readonly number[];
  /** Exclusive owner op index per resource, or -1 if none. */
  readonly exclusive: Readonly<Record<LockResource, number>>;
  /** Shared holder op indices per resource (sorted). */
  readonly shared: Readonly<Record<LockResource, readonly number[]>>;
}

/**
 * Exhaustive formal model of e3's global 4-level lock hierarchy across `gc`,
 * `deploy`, `copy` (with contention release-and-retry cycles), and `dataflow`
 * (including L4 `ws~state` and `endedRunHolds` non-atomic release ordering).
 *
 * @param options - Lock acquisition discipline to check
 * @returns Model specification ready for {@link modelCheck} / {@link assertModelHolds}
 */
export function lockHierarchyModel(options: LockHierarchyModelOptions): ModelSpec<LockModelState, string> {
  const ops: readonly LockOpDef[] = (() => {
    if (options.discipline === 'legacy-l2-before-l1') {
      return [
        // Real withRepositoryHeld: TASKS(excl) -> wsA#df(excl)
        {
          id: 'gc',
          steps: [
            { kind: 'acquire', resource: 'TASKS', mode: 'exclusive' },
            { kind: 'acquire', resource: 'wsA#df', mode: 'exclusive' },
            { kind: 'release', resource: 'wsA#df' },
            { kind: 'release', resource: 'TASKS' },
          ],
        },
        // Real pre-PR2 LocalOrchestrator: wsA(shared) -> wsA#df(excl) -> TASKS(shared) in stepApplyTreeUpdate
        {
          id: 'dataflowA',
          steps: [
            { kind: 'acquire', resource: 'wsA', mode: 'shared' },
            { kind: 'acquire', resource: 'wsA#df', mode: 'exclusive' },
            { kind: 'acquire', resource: 'TASKS', mode: 'shared' },
            { kind: 'release', resource: 'TASKS' },
            { kind: 'release', resource: 'wsA' },
            { kind: 'release', resource: 'wsA#df' },
          ],
        },
      ];
    }
    if (options.discipline === 'legacy-unsorted-copy') {
      return [
        // Real pre-PR2 workspaceCopy(A, B): to=wsB(excl) -> from=wsA(shared) -> TASKS(shared)
        {
          id: 'copyAB',
          steps: [
            { kind: 'acquire', resource: 'wsB', mode: 'exclusive' },
            { kind: 'acquire', resource: 'wsA', mode: 'shared' },
            { kind: 'acquire', resource: 'TASKS', mode: 'shared' },
            { kind: 'release', resource: 'TASKS' },
            { kind: 'release', resource: 'wsA' },
            { kind: 'release', resource: 'wsB' },
          ],
        },
        // Concurrent workspaceCopy(B, A): to=wsA(excl) -> from=wsB(shared) -> TASKS(shared)
        {
          id: 'copyBA',
          steps: [
            { kind: 'acquire', resource: 'wsA', mode: 'exclusive' },
            { kind: 'acquire', resource: 'wsB', mode: 'shared' },
            { kind: 'acquire', resource: 'TASKS', mode: 'shared' },
            { kind: 'release', resource: 'TASKS' },
            { kind: 'release', resource: 'wsB' },
            { kind: 'release', resource: 'wsA' },
          ],
        },
      ];
    }
    // Strict 4-level hierarchy:
    // L1: TASKS -> L2: sorted (wsA before wsB) -> L3: sorted (wsA#df before wsB#df) -> L4: wsA~state
    return [
      {
        id: 'gc',
        steps: [
          { kind: 'acquire', resource: 'TASKS', mode: 'exclusive' },
          { kind: 'acquire', resource: 'wsA#df', mode: 'exclusive' },
          { kind: 'acquire', resource: 'wsB#df', mode: 'exclusive' },
          { kind: 'release', resource: 'wsB#df' },
          { kind: 'release', resource: 'wsA#df' },
          { kind: 'release', resource: 'TASKS' },
        ],
      },
      {
        id: 'deployB',
        steps: [
          { kind: 'acquire', resource: 'TASKS', mode: 'shared' },
          { kind: 'acquire', resource: 'wsB', mode: 'exclusive' },
          { kind: 'release', resource: 'wsB' },
          { kind: 'release', resource: 'TASKS' },
        ],
      },
      {
        id: 'copyAB',
        steps: [
          { kind: 'acquire', resource: 'TASKS', mode: 'shared' },
          { kind: 'acquire', resource: 'wsA', mode: 'shared' },
          // Release-and-retry on wsB contention avoids holding TASKS+wsA across a long wait
          { kind: 'acquire', resource: 'wsB', mode: 'exclusive', retryOnContend: true },
          { kind: 'acquire', resource: 'wsA#df', mode: 'exclusive' },
          { kind: 'release', resource: 'wsA#df' },
          { kind: 'release', resource: 'wsB' },
          { kind: 'release', resource: 'wsA' },
          { kind: 'release', resource: 'TASKS' },
        ],
      },
      {
        id: 'dataflowA',
        steps: [
          { kind: 'acquire', resource: 'TASKS', mode: 'shared' },
          { kind: 'acquire', resource: 'wsA', mode: 'shared' },
          { kind: 'acquire', resource: 'wsA#df', mode: 'exclusive' },
          { kind: 'acquire', resource: 'wsA~state', mode: 'exclusive' },
          { kind: 'release', resource: 'wsA~state' },
          // Release shared wsA strictly BEFORE wsA#df (LocalOrchestrator endedRunHolds contract)
          { kind: 'release', resource: 'wsA' },
          { kind: 'release', resource: 'wsA#df' },
          { kind: 'release', resource: 'TASKS' },
        ],
      },
      {
        id: 'manualLoadA',
        steps: [
          { kind: 'acquire', resource: 'TASKS', mode: 'shared' },
          { kind: 'acquire', resource: 'wsA', mode: 'shared' },
          { kind: 'acquire', resource: 'wsA~load', mode: 'exclusive' },
          { kind: 'release', resource: 'wsA~load' },
          { kind: 'release', resource: 'wsA' },
          { kind: 'release', resource: 'TASKS' },
        ],
      },
    ];
  })();

  const resources: readonly LockResource[] = ['TASKS', 'wsA', 'wsB', 'wsA#df', 'wsB#df', 'wsA~state', 'wsA~load'];
  const dfIdx = ops.findIndex((o) => o.id === 'dataflowA');

  const canAcquire = (s: LockModelState, resource: LockResource, mode: LockMode): boolean => {
    if (s.exclusive[resource] !== -1) return false;
    if (mode === 'exclusive' && s.shared[resource].length > 0) return false;
    return true;
  };

  const applyAcquire = (s: LockModelState, opIdx: number, resource: LockResource, mode: LockMode): LockModelState => {
    const nextPc = [...s.pc];
    nextPc[opIdx] = nextPc[opIdx]! + 1;
    if (mode === 'exclusive') {
      return {
        pc: nextPc,
        exclusive: { ...s.exclusive, [resource]: opIdx },
        shared: s.shared,
      };
    }
    const nextShared = [...s.shared[resource], opIdx].sort((a, b) => a - b);
    return {
      pc: nextPc,
      exclusive: s.exclusive,
      shared: { ...s.shared, [resource]: nextShared },
    };
  };

  const applyRelease = (s: LockModelState, opIdx: number, resource: LockResource): LockModelState => {
    const nextPc = [...s.pc];
    nextPc[opIdx] = nextPc[opIdx]! + 1;
    const nextExclusive = s.exclusive[resource] === opIdx ? { ...s.exclusive, [resource]: -1 } : s.exclusive;
    const nextShared = s.shared[resource].includes(opIdx)
      ? { ...s.shared, [resource]: s.shared[resource].filter((h) => h !== opIdx) }
      : s.shared;
    return { pc: nextPc, exclusive: nextExclusive, shared: nextShared };
  };

  const releaseAllAndRestart = (s: LockModelState, opIdx: number): LockModelState => {
    const nextPc = [...s.pc];
    nextPc[opIdx] = 0;
    const nextExclusive = { ...s.exclusive };
    const nextShared = { ...s.shared };
    for (const r of resources) {
      if (nextExclusive[r] === opIdx) nextExclusive[r] = -1;
      if (nextShared[r].includes(opIdx)) nextShared[r] = nextShared[r].filter((h) => h !== opIdx);
    }
    return { pc: nextPc, exclusive: nextExclusive, shared: nextShared };
  };

  const initial: LockModelState = {
    pc: ops.map(() => 0),
    exclusive: { TASKS: -1, wsA: -1, wsB: -1, 'wsA#df': -1, 'wsB#df': -1, 'wsA~state': -1, 'wsA~load': -1 },
    shared: { TASKS: [], wsA: [], wsB: [], 'wsA#df': [], 'wsB#df': [], 'wsA~state': [], 'wsA~load': [] },
  };

  const allDone = (s: LockModelState): boolean => s.pc.every((p, i) => p === ops[i]!.steps.length);

  return {
    name: `lock-hierarchy(${options.discipline})`,
    initial: [initial],
    maxStates: options.maxStates ?? 80_000,
    stateKey: (s) => `${s.pc.join(',')}|${resources.map((r) => `${s.exclusive[r]}:${s.shared[r].join('.')}`).join(';')}`,
    actions: (s) => {
      const steps: ModelStep<LockModelState, string>[] = [];
      for (let i = 0; i < ops.length; i++) {
        const op = ops[i]!;
        const pc = s.pc[i]!;
        if (pc >= op.steps.length) continue;
        const step = op.steps[pc]!;
        if (step.kind === 'acquire') {
          if (canAcquire(s, step.resource, step.mode)) {
            steps.push({
              action: `${op.id}:acq(${step.resource},${step.mode})`,
              next: applyAcquire(s, i, step.resource, step.mode),
              fairness: [op.id],
            });
          } else if (step.retryOnContend === true) {
            steps.push({
              action: `${op.id}:yield-retry(${step.resource})`,
              next: releaseAllAndRestart(s, i),
              fairness: [op.id],
            });
          }
        } else {
          steps.push({
            action: `${op.id}:rel(${step.resource})`,
            next: applyRelease(s, i, step.resource),
            fairness: [op.id],
          });
        }
      }
      return steps;
    },
    invariants: [
      {
        name: 'mutual-exclusion',
        check: (s) => {
          for (const r of resources) {
            if (s.exclusive[r] !== -1 && s.shared[r].length > 0) {
              return `resource ${r} held exclusively by ${s.exclusive[r]} and shared by ${s.shared[r].join(',')}`;
            }
          }
          return true;
        },
      },
      {
        name: 'ended-run-holds-dataflow-after-shared',
        check: (s) => {
          if (dfIdx < 0 || options.discipline !== 'strict-4-level') return true;
          // While dataflowA is releasing (pc > 4), it must never still hold wsA after releasing wsA#df.
          const holdsWsA = s.shared.wsA.includes(dfIdx);
          const holdsDf = s.exclusive['wsA#df'] === dfIdx;
          if (s.pc[dfIdx]! >= 6 && holdsWsA && !holdsDf) {
            return 'dataflowA released wsA#df before releasing shared wsA';
          }
          return true;
        },
      },
      {
        name: 'no-deadlock',
        check: (s) => {
          if (allDone(s)) return true;
          for (let i = 0; i < ops.length; i++) {
            const pc = s.pc[i]!;
            if (pc >= ops[i]!.steps.length) continue;
            const step = ops[i]!.steps[pc]!;
            if (step.kind === 'release' || canAcquire(s, step.resource, step.mode) || step.retryOnContend === true) {
              return true;
            }
          }
          return `deadlock at pc=[${s.pc.join(',')}]`;
        },
      },
    ],
    liveness: [
      {
        name: 'all-operations-complete',
        goal: allDone,
        fairLabels: ops.map((o) => o.id),
      },
    ],
  };
}

/** Options for {@link recordCommitGcModel}. */
export interface RecordCommitGcModelOptions {
  /**
   * When `true` (default), `$restore` runs `touchReachable` across both the
   * state manifest and its child segment before swinging the ref (matching
   * production `records.ts` + `gc-graph.ts`). When `false`, simulates omitting
   * `touchReachable` so concurrent two-sweep retention GC can leave a dangling ref.
   */
  readonly touchOnRestore?: boolean;
  /**
   * When `false` (default), `$compact` carries forward the ref's `$pages` slot
   * (matching production `records.ts`). When `true`, simulates dropping the
   * slot during `$compact`, so the record no longer knows a page's Save that it
   * took: another sending of it can double-apply it
   * ({@link RecordCommitGcModelOptions.begunBeforePages}), or its page is told
   * that it is not known.
   */
  readonly dropPagesOnCompact?: boolean;
  /**
   * When `false` (default), the record's beginning has a name. When `true`, the
   * record was begun before its ref remembered pages, and its beginning has the
   * empty name, which is how a ref without the slot is read too.
   */
  readonly begunBeforePages?: boolean;
  /** Maximum states allowed (default 100,000). */
  readonly maxStates?: number;
}

type WriterPhase = 'idle' | 'read' | 'wrote_obj' | 'done';
/** What a page was told became of its Save: it is in, it never will be, or it is not known. Null until it is told. */
type SaveTold = Exclude<ReturnType<typeof judged>, 'new'> | null;
type RestorePhase = 'idle' | 'touched' | 'done';
type CompactPhase = 'idle' | 'done';

/** The live objects are manifests 0..2 and segments 10..12. */
interface RecordGcModelState extends SweptStoreState {
  /** Current ref state manifest id (0 = genesis, 1 = w1/w1Dup, 2 = w2). Child segment is `id + 10`. */
  readonly refObj: number;
  /** Monotonic ref revision counter for CAS. */
  readonly rev: number;
  /** What the ref remembers of pages (`$pages`). */
  readonly pages: Pages;
  /** Count of times the page's Save actually mutated the logical record value. */
  readonly saveAppliedCount: number;
  /** Writer 1 (Save 1 of a page — its answer may be lost, and its page then asks what became of it). */
  readonly w1Phase: WriterPhase | 'asks';
  readonly w1BaseRev: number;
  readonly w1AnswersToLose: number;
  readonly w1Told: SaveTold;
  /** Concurrent second sending of the exact same Save. */
  readonly w1DupPhase: WriterPhase;
  readonly w1DupBaseRev: number;
  readonly w1DupTold: SaveTold;
  /** Independent writer 2, which is no page. */
  readonly w2Phase: WriterPhase;
  readonly w2BaseRev: number;
  /** Compaction operation (`$compact`). */
  readonly compactPhase: CompactPhase;
  /** Restore of archived 2-level backup `(0, 10)` with CAS `restoreBaseRev`. */
  readonly restorePhase: RestorePhase;
  readonly restoreBaseRev: number;
  /** Remaining post-completion idle sweeps (bounds state space while still testing quiescent sweeps). */
  readonly postSweepsLeft: number;
}

/**
 * Exhaustive formal model of record CAS mutation, a page's Save sent twice at
 * once and asked about where its answer is lost, `$compact`, `$restore` over
 * 2-level `(manifest -> segment)` graphs, and honest two-sweep retention-window
 * GC (`gc.ts:849-880`).
 *
 * What the ref remembers of pages, and what it says of a Save by that, is
 * production's own rule (`record-pages.ts`). A page that asks has its Save
 * written down as not in where the record has not seen it (`closedRef`), which
 * lands only over the ref it read, as every write of it does.
 *
 * @param options - Configure `touchOnRestore` and `dropPagesOnCompact` negative controls
 * @returns Model specification ready for {@link modelCheck} / {@link assertModelHolds}
 */
export function recordCommitGcModel(options: RecordCommitGcModelOptions = {}): ModelSpec<RecordGcModelState, string> {
  const touchOnRestore = options.touchOnRestore ?? true;
  const dropPagesOnCompact = options.dropPagesOnCompact ?? false;
  const begunBeforePages = options.begunBeforePages ?? false;

  const segOf = (manifestId: number): number => manifestId + 10;

  const begun = begunBeforePages ? '' : 'begun';
  /** The page's Save 1, as each sending of it names it, and the page's question. */
  const save: Asked = { page: 'page', first: 1n, last: 1n, since: { begun, count: 0n } };
  /** What the record says of the Save, and null where it has not seen it. */
  const said = (s: RecordGcModelState): SaveTold => {
    const now = judged(s.pages, save, save.last);
    return now === 'new' ? null : now;
  };

  const initial: RecordGcModelState = {
    refObj: 0,
    rev: 0,
    pages: { ...pagesOf(undefined), begun },
    saveAppliedCount: 0,
    objects: [0, 10],
    freshInRun: [],
    notes: {},
    w1Phase: 'idle',
    w1BaseRev: -1,
    w1AnswersToLose: 1,
    w1Told: null,
    w1DupPhase: 'idle',
    w1DupBaseRev: -1,
    w1DupTold: null,
    w2Phase: 'idle',
    w2BaseRev: -1,
    compactPhase: 'idle',
    restorePhase: 'idle',
    restoreBaseRev: -1,
    gcPhase: 'idle',
    gcMarked: [],
    postSweepsLeft: 1,
  };

  const allOpsDone = (s: RecordGcModelState): boolean =>
    s.w1Phase === 'done'
    && s.w1DupPhase === 'done'
    && s.w2Phase === 'done'
    && s.compactPhase === 'done'
    && s.restorePhase === 'done';

  // Retention window (`windowMs`, e.g. 24h) can only elapse between sweeps when no
  // single write/restore is mid-critical-section — never peeking at live `refObj`!
  const anyWriteOrRestoreInWindow = (s: RecordGcModelState): boolean =>
    s.w1Phase === 'wrote_obj'
    || s.w1DupPhase === 'wrote_obj'
    || s.w2Phase === 'wrote_obj'
    || s.restorePhase === 'touched';

  return {
    name: `record-commit-gc(touchOnRestore=${String(touchOnRestore)},dropPagesOnCompact=${String(dropPagesOnCompact)},begunBeforePages=${String(begunBeforePages)})`,
    initial: [initial],
    maxStates: options.maxStates ?? 100_000,
    stateKey: (s) => [
      s.refObj, s.rev, canonicalStateKey(s.pages), s.saveAppliedCount, sweptStoreKey(s),
      s.w1Phase, s.w1BaseRev, s.w1AnswersToLose, s.w1Told,
      s.w1DupPhase, s.w1DupBaseRev, s.w1DupTold,
      s.w2Phase, s.w2BaseRev,
      s.compactPhase, s.restorePhase, s.restoreBaseRev, s.postSweepsLeft,
    ].join('|'),
    actions: (s) => {
      const steps: ModelStep<RecordGcModelState, string>[] = [];

      // Writer 1 (the page's Save, whose page asks where its answer is lost)
      if (s.w1Phase === 'idle') {
        const told = said(s);
        if (told !== null) {
          steps.push({ action: `w1:told(${told})`, next: { ...s, w1Phase: 'done', w1BaseRev: -1, w1AnswersToLose: 0, w1Told: told }, fairness: ['w1'] });
        } else {
          steps.push({ action: 'w1:read', next: { ...s, w1Phase: 'read', w1BaseRev: s.rev }, fairness: ['w1'] });
        }
      } else if (s.w1Phase === 'read') {
        steps.push({ action: 'w1:write-objs', next: { ...storing(s, [1, segOf(1)]), w1Phase: 'wrote_obj' }, fairness: ['w1'] });
      } else if (s.w1Phase === 'wrote_obj') {
        if (s.rev === s.w1BaseRev) {
          const committed: RecordGcModelState = {
            ...s,
            refObj: 1,
            rev: s.rev + 1,
            pages: settled(s.pages, save, true),
            saveAppliedCount: s.saveAppliedCount + 1,
            w1Phase: 'done',
            w1BaseRev: -1,
            w1AnswersToLose: 0,
            w1Told: 'in',
          };
          steps.push({ action: 'w1:cas-commit', next: committed, fairness: ['w1'] });
          if (s.w1AnswersToLose > 0) {
            steps.push({ action: 'w1:cas-commit-unanswered', next: { ...committed, w1Phase: 'asks', w1Told: null }, fairness: ['w1'] });
          }
        } else {
          steps.push({ action: 'w1:cas-conflict-retry', next: { ...s, w1Phase: 'idle', w1BaseRev: -1 }, fairness: ['w1'] });
        }
        if (s.w1AnswersToLose > 0) {
          steps.push({ action: 'w1:stopped-unanswered', next: { ...s, w1Phase: 'asks', w1BaseRev: -1, w1AnswersToLose: 0 }, fairness: ['w1'] });
        }
      } else if (s.w1Phase === 'asks') {
        const told = said(s);
        if (told !== null) {
          steps.push({ action: `w1:asks-told(${told})`, next: { ...s, w1Phase: 'done', w1Told: told }, fairness: ['w1'] });
        } else {
          steps.push({
            action: 'w1:asks-closes',
            next: { ...s, rev: s.rev + 1, pages: settled(s.pages, save, false), w1Phase: 'done', w1Told: 'missing' },
            fairness: ['w1'],
          });
        }
      }

      // Concurrent second sending w1Dup of the exact same Save
      if (s.w1DupPhase === 'idle') {
        const told = said(s);
        if (told !== null) {
          steps.push({ action: `w1Dup:told(${told})`, next: { ...s, w1DupPhase: 'done', w1DupBaseRev: -1, w1DupTold: told }, fairness: ['w1Dup'] });
        } else {
          steps.push({ action: 'w1Dup:read', next: { ...s, w1DupPhase: 'read', w1DupBaseRev: s.rev }, fairness: ['w1Dup'] });
        }
      } else if (s.w1DupPhase === 'read') {
        steps.push({ action: 'w1Dup:write-objs', next: { ...storing(s, [1, segOf(1)]), w1DupPhase: 'wrote_obj' }, fairness: ['w1Dup'] });
      } else if (s.w1DupPhase === 'wrote_obj') {
        if (s.rev === s.w1DupBaseRev) {
          steps.push({
            action: 'w1Dup:cas-commit',
            next: {
              ...s,
              refObj: 1,
              rev: s.rev + 1,
              pages: settled(s.pages, save, true),
              saveAppliedCount: s.saveAppliedCount + 1,
              w1DupPhase: 'done',
              w1DupBaseRev: -1,
              w1DupTold: 'in',
            },
            fairness: ['w1Dup'],
          });
        } else {
          steps.push({ action: 'w1Dup:cas-conflict-retry', next: { ...s, w1DupPhase: 'idle', w1DupBaseRev: -1 }, fairness: ['w1Dup'] });
        }
      }

      // Independent writer 2, no page (carries forward the $pages slot on ref)
      if (s.w2Phase === 'idle') {
        steps.push({ action: 'w2:read', next: { ...s, w2Phase: 'read', w2BaseRev: s.rev }, fairness: ['w2'] });
      } else if (s.w2Phase === 'read') {
        steps.push({ action: 'w2:write-objs', next: { ...storing(s, [2, segOf(2)]), w2Phase: 'wrote_obj' }, fairness: ['w2'] });
      } else if (s.w2Phase === 'wrote_obj') {
        if (s.rev === s.w2BaseRev) {
          steps.push({
            action: 'w2:cas-commit',
            next: { ...s, refObj: 2, rev: s.rev + 1, w2Phase: 'done', w2BaseRev: -1 },
            fairness: ['w2'],
          });
        } else {
          steps.push({ action: 'w2:cas-conflict-retry', next: { ...s, w2Phase: 'idle', w2BaseRev: -1 }, fairness: ['w2'] });
        }
      }

      // $compact once at least one non-genesis write has landed
      if (s.compactPhase === 'idle' && s.rev > 0) {
        steps.push({
          action: dropPagesOnCompact ? 'compact:drop-pages' : 'compact:commit',
          next: {
            ...s,
            rev: s.rev + 1,
            pages: dropPagesOnCompact ? pagesOf(undefined) : s.pages,
            compactPhase: 'done',
          },
          fairness: ['compact'],
        });
      }

      // $restore of archived 2-level backup (0, 10) once genesis is no longer live
      if (s.restorePhase === 'idle' && s.refObj !== 0) {
        const pair = [0, segOf(0)];
        const wholePresent = pair.every((id) => s.objects.includes(id));
        if (touchOnRestore) {
          if (wholePresent) {
            steps.push({
              action: 'restore:touch-reachable',
              next: { ...storing(s, pair), restorePhase: 'touched', restoreBaseRev: s.rev },
              fairness: ['restore'],
            });
          } else {
            steps.push({
              action: 'restore:refused-missing',
              next: { ...s, restorePhase: 'done' },
              fairness: ['restore'],
            });
          }
        } else if (wholePresent) {
          // Negative control: swings ref directly without touchReachable, leaving any
          // unreachable notes intact for a racing conditional GC delete.
          steps.push({
            action: 'restore:commit-no-touch',
            next: { ...s, refObj: 0, rev: s.rev + 1, restorePhase: 'done' },
            fairness: ['restore'],
          });
        } else {
          steps.push({
            action: 'restore:refused-missing',
            next: { ...s, restorePhase: 'done' },
            fairness: ['restore'],
          });
        }
      } else if (s.restorePhase === 'touched') {
        if (s.rev === s.restoreBaseRev) {
          // Real storage.datasets.writeIf checks CAS revision only (never object existence!)
          steps.push({
            action: 'restore:cas-commit',
            next: { ...s, refObj: 0, rev: s.rev + 1, restorePhase: 'done', restoreBaseRev: -1 },
            fairness: ['restore'],
          });
        } else {
          steps.push({
            action: 'restore:cas-conflict-retry',
            next: { ...s, restorePhase: 'idle', restoreBaseRev: -1 },
            fairness: ['restore'],
          });
        }
      }

      // The retention window, and gc's mark (the root manifest and its child
      // segment), note and delete
      const done = allOpsDone(s);
      steps.push(...retentionGcSteps(s, {
        live: [s.refObj, segOf(s.refObj)],
        begins: !done || s.postSweepsLeft > 0,
        writing: anyWriteOrRestoreInWindow(s),
        ended: (next) => done ? { ...next, postSweepsLeft: Math.max(0, next.postSweepsLeft - 1) } : next,
      }));

      return steps;
    },
    invariants: [
      {
        name: 'no-dangling-ref',
        check: (s) => {
          const seg = segOf(s.refObj);
          if (!s.objects.includes(s.refObj)) {
            return `live ref manifest ${s.refObj} deleted (objects: [${s.objects.join(',')}])`;
          }
          if (!s.objects.includes(seg)) {
            return `live ref segment ${seg} of manifest ${s.refObj} deleted (objects: [${s.objects.join(',')}])`;
          }
          return true;
        },
      },
      {
        name: 'idempotency-at-most-once',
        check: (s) => s.saveAppliedCount <= 1
          ? true
          : `the page's Save applied ${s.saveAppliedCount} times across concurrent sendings`,
      },
      {
        name: 'a-page-is-told-what-became-of-its-save',
        check: (s) => {
          for (const told of [s.w1Told, s.w1DupTold]) {
            // No page has been dropped here, nor the record begun anew
            if (told === 'unknown') return 'the page was told that its Save is not known, by a record that had no cause to forget it';
            if (told !== null && (told === 'in') !== (s.saveAppliedCount > 0)) return `the page was told that its Save is ${told}, which was applied ${s.saveAppliedCount} times`;
          }
          return true;
        },
      },
    ],
    liveness: [
      {
        name: 'writers-eventually-commit',
        goal: (s) => s.w1Phase === 'done' && s.w1DupPhase === 'done' && s.w2Phase === 'done',
        fairLabels: ['w1', 'w1Dup', 'w2'],
      },
    ],
  };
}

/** Options for {@link reactiveDataflowModel}. */
export interface ReactiveDataflowModelOptions {
  /**
   * When `false` (default), finalize checks the durable WAKE token atomically
   * (`'wake_changed'` aborts finalize without mutating `runStatus`) and scans
   * live inputs once right before finalize (protecting against crash-before-wake).
   * When `true`, omits the finalize wake check (negative control -> invariant violation).
   */
  readonly lostWakeBug?: boolean;
  /**
   * When `false` (default), `orch:start-D` snapshots `(bOutVer, cOutVer)`
   * atomically under mutex. When `true`, splits `check-vv` and `prepare-read`
   * across an async gap (negative control -> `diamond-vv-consistency` violation).
   */
  readonly nonAtomicLaunchBug?: boolean;
  /**
   * When `true`, enables continuous cyclic user edits (`0 <-> 1`) to test
   * coordinated monotonic `alignBarrier` liveness under non-stop edits via
   * Tarjan SCC. Default `false` (bounded edits + clean convergence).
   */
  readonly continuousEdits?: boolean;
  /**
   * When `true` with `continuousEdits: true`, disables `alignBarrier` so
   * Tarjan SCC catches the genuine weakly-fair livelock cycle (`liveness_cycle`)!
   */
  readonly disableAlignBarrier?: boolean;
  /** Maximum number of user edits in bounded mode (default 2). */
  readonly maxUserEdits?: number;
  /** Maximum states allowed (default 100,000). */
  readonly maxStates?: number;
}

type TaskPhase = 'pending' | 'running' | 'completed' | 'deferred';

interface DataflowModelState {
  /** Current workspace root input version of X. */
  readonly inputVer: number;
  /** True when user wrote input X and has not yet bumped durable WAKE (models crash-before-wake). */
  readonly pendingWake: boolean;
  /** Monotonic wake counter on the durable WAKE item (modulo 2 in continuousEdits mode). */
  readonly wakeToken: number;
  /** Wake token observed by the orchestrator when it last scanned inputs. */
  readonly runWakeSeen: number;
  /** Input version snapshotted inside run state (`state.inputSnapshot`). */
  readonly inputSnapshot: number;
  /** Active coordinated `alignBarrier` version (-1 when none active). */
  readonly alignBarrier: number;
  /** Consecutive VV deferrals observed on diamond join D. */
  readonly deferCount: number;
  /** Whether the run is active or finalized. */
  readonly runStatus: 'running' | 'completed';
  /** Diamond DAG: X -> B, X -> C, (B, C) -> D. */
  readonly bPhase: TaskPhase;
  readonly bLaunchedVer: number;
  readonly bOutVer: number;
  readonly cPhase: TaskPhase;
  readonly cLaunchedVer: number;
  readonly cOutVer: number;
  readonly dPhase: TaskPhase | 'vv_checked';
  readonly dLaunchedB: number;
  readonly dLaunchedC: number;
  readonly dOutVer: number;
  /** Whether D has produced at least one aligned output (liveness target in continuousEdits mode). */
  readonly everAligned: boolean;
  /** Remaining edits in bounded mode (0 in continuousEdits mode). */
  readonly editsLeft: number;
}

/**
 * Exhaustive formal model of §5.1–§5.2 forward-only reactive diamond dataflow
 * (`X -> B`, `X -> C`, `(B, C) -> D`) with:
 * - non-atomic `write-input` -> `wake` (crash-before-wake),
 * - separate `inputSnapshot` vs live `inputVer`,
 * - forward-only task completion + `deferred` + coordinated monotonic `alignBarrier`,
 * - durable `wake` + `'wake_changed'` atomic finalize guard,
 * - and optional continuous cyclic edits proving Tarjan SCC weak-fairness
 *   liveness of `alignBarrier` (and catching real `liveness_cycle` when disabled).
 *
 * @param options - Configure bounded vs continuous edits and negative controls
 * @returns Model specification ready for {@link modelCheck} / {@link assertModelHolds}
 */
export function reactiveDataflowModel(options: ReactiveDataflowModelOptions = {}): ModelSpec<DataflowModelState, string> {
  const lostWakeBug = options.lostWakeBug ?? false;
  const nonAtomicLaunchBug = options.nonAtomicLaunchBug ?? false;
  const continuousEdits = options.continuousEdits ?? false;
  const disableAlignBarrier = options.disableAlignBarrier ?? false;
  const maxUserEdits = continuousEdits ? 0 : (options.maxUserEdits ?? 2);

  const initial: DataflowModelState = {
    inputVer: 0,
    pendingWake: false,
    wakeToken: 0,
    runWakeSeen: 0,
    inputSnapshot: 0,
    alignBarrier: -1,
    deferCount: 0,
    runStatus: 'running',
    bPhase: 'pending',
    bLaunchedVer: -1,
    bOutVer: -1,
    cPhase: 'pending',
    cLaunchedVer: -1,
    cOutVer: -1,
    dPhase: 'pending',
    dLaunchedB: -1,
    dLaunchedC: -1,
    dOutVer: -1,
    everAligned: false,
    editsLeft: maxUserEdits,
  };

  const allCompleted = (s: DataflowModelState): boolean =>
    s.bPhase === 'completed' && s.cPhase === 'completed' && s.dPhase === 'completed';

  return {
    name: `reactive-dataflow(lostWake=${String(lostWakeBug)},nonAtomic=${String(nonAtomicLaunchBug)},cont=${String(continuousEdits)},noBarrier=${String(disableAlignBarrier)})`,
    initial: [initial],
    maxStates: options.maxStates ?? 100_000,
    stateKey: (s) => [
      s.inputVer, s.pendingWake ? 1 : 0, s.wakeToken, s.runWakeSeen, s.inputSnapshot,
      s.alignBarrier, s.deferCount, s.runStatus,
      s.bPhase, s.bLaunchedVer, s.bOutVer,
      s.cPhase, s.cLaunchedVer, s.cOutVer,
      s.dPhase, s.dLaunchedB, s.dLaunchedC, s.dOutVer,
      s.everAligned ? 1 : 0, s.editsLeft,
    ].join('|'),
    actions: (s) => {
      const steps: ModelStep<DataflowModelState, string>[] = [];

      // 1. User writes input X (non-atomic: wake happens in a separate step!)
      if (continuousEdits) {
        if (!s.everAligned) {
          const nextVer = s.inputVer === 0 ? 1 : 0;
          steps.push({
            action: `user:toggle-input(v${nextVer})`,
            next: { ...s, inputVer: nextVer, pendingWake: true },
          });
        }
      } else if (s.editsLeft > 0) {
        steps.push({
          action: `user:write-input(v${s.inputVer + 1})`,
          next: { ...s, inputVer: s.inputVer + 1, pendingWake: true, editsLeft: s.editsLeft - 1 },
        });
      }

      // 2. Separate wake step (may be delayed or skipped on crash-before-wake!)
      if (s.pendingWake) {
        const nextWake = continuousEdits ? (s.wakeToken === 0 ? 1 : 0) : s.wakeToken + 1;
        steps.push({
          action: `user:wake(${nextWake})`,
          next: {
            ...s,
            pendingWake: false,
            wakeToken: nextWake,
            // Wake-then-inspect starts a fresh run if the prior run already completed
            ...(s.runStatus === 'completed'
              ? {
                runStatus: 'running' as const,
                runWakeSeen: nextWake,
                inputSnapshot: s.inputVer,
                alignBarrier: -1,
                deferCount: 0,
                bPhase: 'pending' as const,
                cPhase: 'pending' as const,
                dPhase: 'pending' as const,
              }
              : {}),
          },
          fairness: ['wake'],
        });
      }

      if (s.runStatus === 'completed') return steps;

      // Active target version for B & C: pinned barrier if active, otherwise latest inputSnapshot
      const targetVer = s.alignBarrier >= 0 ? s.alignBarrier : s.inputSnapshot;

      // 3. Orchestrator detects input changes (skipped while alignBarrier pins inputs)
      // Notice: under continuous edits, invalidations can starve D before it gets a 2nd deferral,
      // so `deferCount` tracks consecutive stalls (invalidations or VV deferrals) without D aligning!
      if (s.alignBarrier < 0 && (s.runWakeSeen !== s.wakeToken || s.inputSnapshot !== s.inputVer)) {
        const nextDefer = Math.min(2, s.deferCount + 1);
        const shouldBarrier = !disableAlignBarrier && nextDefer >= 2;
        steps.push({
          action: shouldBarrier ? `orch:detect-inputs-engage-barrier(v${s.inputVer})` : `orch:detect-inputs(v${s.inputVer})`,
          next: {
            ...s,
            runWakeSeen: s.wakeToken,
            inputSnapshot: s.inputVer,
            deferCount: nextDefer,
            alignBarrier: shouldBarrier ? s.inputVer : -1,
            bPhase: s.bPhase === 'running' ? 'running' : 'pending',
            cPhase: s.cPhase === 'running' ? 'running' : 'pending',
            dPhase: s.dPhase === 'running' || s.dPhase === 'vv_checked' ? s.dPhase : 'pending',
          },
          fairness: ['orch'],
        });
      }

      const inputsDrained = s.alignBarrier >= 0 || (s.runWakeSeen === s.wakeToken && s.inputSnapshot === s.inputVer);

      // 4. Launch & complete B (forward-only: finished result lands without discarding!)
      if (s.bPhase === 'pending' && inputsDrained) {
        steps.push({
          action: `orch:start-B(v${targetVer})`,
          next: { ...s, bPhase: 'running', bLaunchedVer: targetVer },
          fairness: ['orch'],
        });
      }
      if (s.bPhase === 'running') {
        const currentTarget = s.alignBarrier >= 0 ? s.alignBarrier : s.inputSnapshot;
        const stillCurrent = s.bLaunchedVer === currentTarget;
        steps.push({
          action: `B:finish(v${s.bLaunchedVer})`,
          next: {
            ...s,
            bPhase: stillCurrent ? 'completed' : 'pending',
            bOutVer: s.bLaunchedVer,
            // Invalidate completed D if its recorded VV disagrees with newly landed B
            dPhase: s.dPhase === 'completed' && s.dOutVer !== s.bLaunchedVer
              ? 'pending'
              : (s.dPhase === 'deferred' ? 'pending' : s.dPhase),
          },
          fairness: ['B'],
        });
      }

      // 5. Launch & complete C (forward-only)
      if (s.cPhase === 'pending' && inputsDrained) {
        steps.push({
          action: `orch:start-C(v${targetVer})`,
          next: { ...s, cPhase: 'running', cLaunchedVer: targetVer },
          fairness: ['orch'],
        });
      }
      if (s.cPhase === 'running') {
        const currentTarget = s.alignBarrier >= 0 ? s.alignBarrier : s.inputSnapshot;
        const stillCurrent = s.cLaunchedVer === currentTarget;
        steps.push({
          action: `C:finish(v${s.cLaunchedVer})`,
          next: {
            ...s,
            cPhase: stillCurrent ? 'completed' : 'pending',
            cOutVer: s.cLaunchedVer,
            dPhase: s.dPhase === 'completed' && s.dOutVer !== s.cLaunchedVer
              ? 'pending'
              : (s.dPhase === 'deferred' ? 'pending' : s.dPhase),
          },
          fairness: ['C'],
        });
      }

      // 6. Launch D (diamond join): check VV consistency, defer on mismatch, engage alignBarrier on 2nd deferral
      if (s.dPhase === 'pending' && s.bOutVer >= 0 && s.cOutVer >= 0) {
        if (s.bOutVer === s.cOutVer && s.bPhase === 'completed' && s.cPhase === 'completed' && inputsDrained) {
          if (nonAtomicLaunchBug) {
            // Buggy 2-step launch: checks VV consistency, then yields before reading B/C outputs!
            steps.push({
              action: `orch:check-D-vv(v${s.bOutVer})`,
              next: { ...s, dPhase: 'vv_checked' },
              fairness: ['orch'],
            });
          } else {
            steps.push({
              action: `orch:start-D(v${s.bOutVer})`,
              next: { ...s, dPhase: 'running', dLaunchedB: s.bOutVer, dLaunchedC: s.cOutVer },
              fairness: ['orch'],
            });
          }
        } else if (s.bOutVer !== s.cOutVer && (s.bPhase === 'completed' || s.cPhase === 'completed')) {
          const nextDefer = Math.min(2, s.deferCount + 1);
          const shouldBarrier = !disableAlignBarrier && s.alignBarrier < 0 && nextDefer >= 2;
          steps.push({
            action: shouldBarrier ? `orch:defer-D-engage-barrier(v${s.inputSnapshot})` : `orch:defer-D(${nextDefer})`,
            next: {
              ...s,
              dPhase: 'deferred',
              deferCount: nextDefer,
              alignBarrier: shouldBarrier ? s.inputSnapshot : s.alignBarrier,
              // Ensure mismatched upstream re-runs toward the pinned barrier
              ...(shouldBarrier
                ? {
                  bPhase: s.bOutVer === s.inputSnapshot && s.bPhase === 'completed' ? 'completed' : (s.bPhase === 'running' ? 'running' : 'pending'),
                  cPhase: s.cOutVer === s.inputSnapshot && s.cPhase === 'completed' ? 'completed' : (s.cPhase === 'running' ? 'running' : 'pending'),
                }
                : {}),
            },
            fairness: ['orch'],
          });
        }
      }

      if (s.dPhase === 'vv_checked') {
        // Buggy non-atomic prepare reads live bOutVer/cOutVer after an async gap!
        steps.push({
          action: `orch:prepare-start-D(B=v${s.bOutVer},C=v${s.cOutVer})`,
          next: { ...s, dPhase: 'running', dLaunchedB: s.bOutVer, dLaunchedC: s.cOutVer },
          fairness: ['orch'],
        });
      }

      if (s.dPhase === 'running') {
        const aligned = s.dLaunchedB === s.dLaunchedC;
        const currentTarget = s.alignBarrier >= 0 ? s.alignBarrier : s.inputSnapshot;
        const stillCurrent = aligned
          && s.dLaunchedB === currentTarget
          && s.dLaunchedB === s.bOutVer
          && s.dLaunchedC === s.cOutVer;
        const clearingBarrier = s.alignBarrier >= 0 && aligned && s.dLaunchedB === s.alignBarrier;
        steps.push({
          action: `D:finish(v${s.dLaunchedB})`,
          next: {
            ...s,
            dPhase: stillCurrent ? 'completed' : 'pending',
            dOutVer: aligned ? s.dLaunchedB : s.dOutVer,
            everAligned: s.everAligned || aligned,
            deferCount: aligned ? 0 : s.deferCount,
            alignBarrier: clearingBarrier ? -1 : s.alignBarrier,
          },
          fairness: ['D'],
        });
      }

      // 7. Finalize (in bounded mode): final input scan + atomic expectedWake check
      if (!continuousEdits && allCompleted(s) && s.alignBarrier < 0) {
        if (lostWakeBug) {
          // Buggy finalize skips durable WAKE check and final input scan!
          steps.push({
            action: 'orch:finalize-unchecked',
            next: { ...s, runStatus: 'completed' },
            fairness: ['orch'],
          });
        } else if (s.runWakeSeen !== s.wakeToken || s.inputSnapshot !== s.inputVer) {
          // Atomic finalize sees 'wake_changed' or crash-before-wake input drift: stays running!
          steps.push({
            action: 'orch:finalize-wake-changed',
            next: {
              ...s,
              runWakeSeen: s.wakeToken,
              inputSnapshot: s.inputVer,
              bPhase: 'pending',
              cPhase: 'pending',
              dPhase: 'pending',
            },
            fairness: ['orch'],
          });
        } else {
          steps.push({
            action: 'orch:finalize-transact-ok',
            next: { ...s, runStatus: 'completed' },
            fairness: ['orch'],
          });
        }
      }

      return steps;
    },
    invariants: [
      {
        name: 'diamond-vv-consistency',
        check: (s) => (s.dPhase === 'running' && s.dLaunchedB !== s.dLaunchedC)
          ? `D launched with mismatched diamond versions B=${s.dLaunchedB}, C=${s.dLaunchedC}`
          : true,
      },
      {
        name: 'completed-run-matches-latest-input',
        check: (s) => (s.runStatus === 'completed' && !s.pendingWake && (s.bOutVer !== s.inputVer || s.cOutVer !== s.inputVer || s.dOutVer !== s.inputVer))
          ? `finalized run stale after wake: input=${s.inputVer} but outputs B=${s.bOutVer}, C=${s.cOutVer}, D=${s.dOutVer}`
          : true,
      },
    ],
    liveness: continuousEdits
      ? [
        {
          name: 'diamond-eventually-aligns-under-continuous-edits',
          goal: (s) => s.everAligned,
          fairLabels: ['orch', 'B', 'C', 'D', 'wake'],
        },
      ]
      : [
        {
          name: 'converges-once-edits-cease',
          when: (s) => s.editsLeft === 0,
          goal: (s) => s.runStatus === 'completed' && s.dOutVer === s.inputVer,
          fairLabels: ['orch', 'B', 'C', 'D', 'wake'],
        },
      ],
  };
}

/** Options for {@link compositeRecordCommitGcModel}. */
export interface CompositeRecordCommitGcModelOptions {
  /**
   * When `true` (default), `$restore` runs `touchReachable` across the
   * composite state envelope, per-source primary/index manifests, spliced
   * primary, and merged summary manifest before swinging the ref. When `false`,
   * omits `touchReachable` (negative control -> `no-dangling-ref`).
   */
  readonly touchOnRestore?: boolean;
  /**
   * When `false` (default), `own` mutations CAS against the workspace ref and
   * retry on conflict so concurrent external `erp` loads are never overwritten.
   * When `true`, commits `own`'s stale snapshot blindly without CAS check
   * (negative control -> `external-source-isolation`).
   */
  readonly naiveWholeStateCas?: boolean;
  /**
   * When `false` (default), a CAS retry re-reads live `erp` and runs
   * `reconcileSummaryMerged` before committing. When `true`, re-splices primary
   * on CAS conflict but commits the stale pre-conflict `merged` summary
   * (negative control -> `summary-merged-consistency`).
   */
  readonly skipSummaryReconcileOnCas?: boolean;
  /** Maximum states allowed (default 100,000). */
  readonly maxStates?: number;
}

type CompositeWriterPhase = 'idle' | 'read' | 'prepared' | 'done';

interface CompositeRecordGcModelState extends SweptStoreState {
  /** Current committed version of external source `erp` (`0 | 1`). Object id is `10 + refErp`. */
  readonly refErp: number;
  /** Current committed version of solution source `own` (`0 | 1`). Object id is `20 + refOwn`. */
  readonly refOwn: number;
  /** Version pair represented by the live summary `merged` manifest (`40 + erp*2 + own`). */
  readonly refMergedErp: number;
  readonly refMergedOwn: number;
  /** Monotonic ref CAS revision counter. */
  readonly rev: number;
  /** True iff an `own` mutation ever overwrote `refErp`. */
  readonly ownClobberedErp: boolean;
  /** True iff an `erp` load ever overwrote `refOwn`. */
  readonly erpClobberedOwn: boolean;
  /** Solution `own` mutation advancing `own: 0 -> 1`. */
  readonly ownPhase: CompositeWriterPhase;
  readonly ownBaseRev: number;
  readonly ownSnapErp: number;
  readonly ownPreparedMergedErp: number;
  /** External `erp` load advancing `erp: 0 -> 1`. */
  readonly erpPhase: CompositeWriterPhase;
  readonly erpBaseRev: number;
  readonly erpSnapOwn: number;
  readonly erpPreparedMergedOwn: number;
  /** `$restore` of archived composite snapshot `(erp=0, own=0)`. */
  readonly restorePhase: RestorePhase;
  readonly restoreBaseRev: number;
  /** Sweeps left once every operation is done. */
  readonly postSweepsLeft: number;
}

/**
 * Exhaustive formal model of composite record concurrency:
 * - Independent per-source updates (`own` mutation vs external `erp` load),
 * - Zero-copy spliced primary manifests + summary `merged` reconciliation on CAS,
 * - Archived composite `$restore` with `touchReachable`, and
 * - Honest two-sweep retention-window GC over shared per-source manifests.
 *
 * @param options - Configure negative controls for restore touch, CAS isolation, and summary reconciliation
 * @returns Model specification ready for {@link modelCheck} / {@link assertModelHolds}
 */
export function compositeRecordCommitGcModel(
  options: CompositeRecordCommitGcModelOptions = {},
): ModelSpec<CompositeRecordGcModelState, string> {
  const touchOnRestore = options.touchOnRestore ?? true;
  const naiveWholeStateCas = options.naiveWholeStateCas ?? false;
  const skipSummaryReconcileOnCas = options.skipSummaryReconcileOnCas ?? false;

  const erpObj = (v: number): number => 10 + v;
  const ownObj = (v: number): number => 20 + v;
  const spliceObj = (e: number, o: number): number => 30 + e * 2 + o;
  const mergedObj = (e: number, o: number): number => 40 + e * 2 + o;

  const initial: CompositeRecordGcModelState = {
    refErp: 0,
    refOwn: 0,
    refMergedErp: 0,
    refMergedOwn: 0,
    rev: 0,
    ownClobberedErp: false,
    erpClobberedOwn: false,
    objects: [erpObj(0), ownObj(0), spliceObj(0, 0), mergedObj(0, 0)],
    freshInRun: [],
    notes: {},
    ownPhase: 'idle',
    ownBaseRev: -1,
    ownSnapErp: -1,
    ownPreparedMergedErp: -1,
    erpPhase: 'idle',
    erpBaseRev: -1,
    erpSnapOwn: -1,
    erpPreparedMergedOwn: -1,
    restorePhase: 'idle',
    restoreBaseRev: -1,
    gcPhase: 'idle',
    gcMarked: [],
    postSweepsLeft: 1,
  };

  const allOpsDone = (s: CompositeRecordGcModelState): boolean =>
    s.ownPhase === 'done' && s.erpPhase === 'done' && s.restorePhase === 'done';

  const anyWriteOrRestoreInWindow = (s: CompositeRecordGcModelState): boolean =>
    s.ownPhase === 'prepared' || s.erpPhase === 'prepared' || s.restorePhase === 'touched';

  return {
    name: `composite-record-commit-gc(touch=${String(touchOnRestore)},naiveCas=${String(naiveWholeStateCas)},skipMerge=${String(skipSummaryReconcileOnCas)})`,
    initial: [initial],
    maxStates: options.maxStates ?? 100_000,
    stateKey: (s) => [
      s.refErp, s.refOwn, s.refMergedErp, s.refMergedOwn, s.rev,
      s.ownClobberedErp ? 1 : 0, s.erpClobberedOwn ? 1 : 0, sweptStoreKey(s),
      s.ownPhase, s.ownBaseRev, s.ownSnapErp, s.ownPreparedMergedErp,
      s.erpPhase, s.erpBaseRev, s.erpSnapOwn, s.erpPreparedMergedOwn,
      s.restorePhase, s.restoreBaseRev, s.postSweepsLeft,
    ].join('|'),
    actions: (s) => {
      const steps: ModelStep<CompositeRecordGcModelState, string>[] = [];

      // 1. Solution `own` mutation (advances own: 0 -> 1 without touching erp)
      if (s.ownPhase === 'idle') {
        steps.push({
          action: 'own:read',
          next: { ...s, ownPhase: 'read', ownBaseRev: s.rev, ownSnapErp: s.refErp },
          fairness: ['own'],
        });
      } else if (s.ownPhase === 'read') {
        const written = [ownObj(1), spliceObj(s.ownSnapErp, 1), mergedObj(s.ownSnapErp, 1)];
        steps.push({
          action: `own:prepare(erp=${s.ownSnapErp})`,
          next: { ...storing(s, written), ownPhase: 'prepared', ownPreparedMergedErp: s.ownSnapErp },
          fairness: ['own'],
        });
      } else if (s.ownPhase === 'prepared') {
        if (naiveWholeStateCas) {
          // Negative control: commits stale snapshot unconditionally without CAS check
          steps.push({
            action: 'own:naive-overwrite',
            next: {
              ...s,
              refErp: s.ownSnapErp,
              refOwn: 1,
              refMergedErp: s.ownSnapErp,
              refMergedOwn: 1,
              rev: s.rev + 1,
              ownClobberedErp: s.ownClobberedErp || s.ownSnapErp !== s.refErp,
              ownPhase: 'done',
              ownBaseRev: -1,
              ownSnapErp: -1,
              ownPreparedMergedErp: -1,
            },
            fairness: ['own'],
          });
        } else if (s.rev === s.ownBaseRev) {
          steps.push({
            action: 'own:cas-commit',
            next: {
              ...s,
              refOwn: 1,
              refMergedErp: s.ownPreparedMergedErp,
              refMergedOwn: 1,
              rev: s.rev + 1,
              ownPhase: 'done',
              ownBaseRev: -1,
              ownSnapErp: -1,
              ownPreparedMergedErp: -1,
            },
            fairness: ['own'],
          });
        } else if (skipSummaryReconcileOnCas) {
          // Negative control: re-splices primary against live erp, but reuses stale merged summary!
          steps.push({
            action: 'own:cas-splice-without-summary-reconcile',
            next: {
              ...storing(s, [spliceObj(s.refErp, 1)]),
              refOwn: 1,
              refMergedErp: s.ownPreparedMergedErp,
              refMergedOwn: 1,
              rev: s.rev + 1,
              ownPhase: 'done',
              ownBaseRev: -1,
              ownSnapErp: -1,
              ownPreparedMergedErp: -1,
            },
            fairness: ['own'],
          });
        } else {
          // Healthy source-isolated sparse rebase: if our own source did not move
          // (only sibling `erp` moved), re-splice primary & reconcile merged summary in-place.
          if (s.refOwn === 0) {
            steps.push({
              action: `own:cas-rebase-reconcile(erp=${s.refErp})`,
              next: {
                ...storing(s, [spliceObj(s.refErp, 1), mergedObj(s.refErp, 1)]),
                refOwn: 1,
                refMergedErp: s.refErp,
                refMergedOwn: 1,
                rev: s.rev + 1,
                ownPhase: 'done',
                ownBaseRev: -1,
                ownSnapErp: -1,
                ownPreparedMergedErp: -1,
              },
              fairness: ['own'],
            });
          }
          steps.push({
            action: 'own:cas-conflict-retry',
            next: { ...s, ownPhase: 'idle', ownBaseRev: -1, ownSnapErp: -1, ownPreparedMergedErp: -1 },
            fairness: ['own'],
          });
        }
      }

      // 2. External `erp` source load (advances erp: 0 -> 1 without touching own)
      if (s.erpPhase === 'idle') {
        steps.push({
          action: 'erp:read',
          next: { ...s, erpPhase: 'read', erpBaseRev: s.rev, erpSnapOwn: s.refOwn },
          fairness: ['erp'],
        });
      } else if (s.erpPhase === 'read') {
        const written = [erpObj(1), spliceObj(1, s.erpSnapOwn), mergedObj(1, s.erpSnapOwn)];
        steps.push({
          action: `erp:prepare(own=${s.erpSnapOwn})`,
          next: { ...storing(s, written), erpPhase: 'prepared', erpPreparedMergedOwn: s.erpSnapOwn },
          fairness: ['erp'],
        });
      } else if (s.erpPhase === 'prepared') {
        if (naiveWholeStateCas) {
          // Negative control: commits stale snapshot unconditionally without CAS check
          steps.push({
            action: 'erp:naive-overwrite',
            next: {
              ...s,
              refErp: 1,
              refOwn: s.erpSnapOwn,
              refMergedErp: 1,
              refMergedOwn: s.erpSnapOwn,
              rev: s.rev + 1,
              erpClobberedOwn: s.erpClobberedOwn || s.erpSnapOwn !== s.refOwn,
              erpPhase: 'done',
              erpBaseRev: -1,
              erpSnapOwn: -1,
              erpPreparedMergedOwn: -1,
            },
            fairness: ['erp'],
          });
        } else if (s.rev === s.erpBaseRev) {
          steps.push({
            action: 'erp:cas-commit',
            next: {
              ...s,
              refErp: 1,
              refMergedErp: 1,
              refMergedOwn: s.erpPreparedMergedOwn,
              rev: s.rev + 1,
              erpPhase: 'done',
              erpBaseRev: -1,
              erpSnapOwn: -1,
              erpPreparedMergedOwn: -1,
            },
            fairness: ['erp'],
          });
        } else {
          // Healthy source-isolated external load reconciliation: if `erp` itself did
          // not move (only `own` moved), re-splice primary & reconcile merged summary in-place.
          if (s.refErp === 0) {
            steps.push({
              action: `erp:cas-rebase-reconcile(own=${s.refOwn})`,
              next: {
                ...storing(s, [spliceObj(1, s.refOwn), mergedObj(1, s.refOwn)]),
                refErp: 1,
                refMergedErp: 1,
                refMergedOwn: s.refOwn,
                rev: s.rev + 1,
                erpPhase: 'done',
                erpBaseRev: -1,
                erpSnapOwn: -1,
                erpPreparedMergedOwn: -1,
              },
              fairness: ['erp'],
            });
          }
          steps.push({
            action: 'erp:cas-conflict-retry',
            next: { ...s, erpPhase: 'idle', erpBaseRev: -1, erpSnapOwn: -1, erpPreparedMergedOwn: -1 },
            fairness: ['erp'],
          });
        }
      }

      // 3. `$restore` of archived composite snapshot (erp=0, own=0)
      if (s.restorePhase === 'idle' && (s.refErp !== 0 || s.refOwn !== 0)) {
        const targetObjs = [erpObj(0), ownObj(0), spliceObj(0, 0), mergedObj(0, 0)];
        const wholePresent = targetObjs.every((id) => s.objects.includes(id));
        if (touchOnRestore) {
          if (wholePresent) {
            steps.push({
              action: 'restore:touch-reachable',
              next: { ...storing(s, targetObjs), restorePhase: 'touched', restoreBaseRev: s.rev },
              fairness: ['restore'],
            });
          } else {
            steps.push({
              action: 'restore:refused-missing',
              next: { ...s, restorePhase: 'done' },
              fairness: ['restore'],
            });
          }
        } else if (wholePresent) {
          // Negative control: swings ref without touchReachable
          steps.push({
            action: 'restore:commit-no-touch',
            next: {
              ...s,
              refErp: 0,
              refOwn: 0,
              refMergedErp: 0,
              refMergedOwn: 0,
              rev: s.rev + 1,
              restorePhase: 'done',
            },
            fairness: ['restore'],
          });
        } else {
          steps.push({
            action: 'restore:refused-missing',
            next: { ...s, restorePhase: 'done' },
            fairness: ['restore'],
          });
        }
      } else if (s.restorePhase === 'touched') {
        if (s.rev === s.restoreBaseRev) {
          steps.push({
            action: 'restore:cas-commit',
            next: {
              ...s,
              refErp: 0,
              refOwn: 0,
              refMergedErp: 0,
              refMergedOwn: 0,
              rev: s.rev + 1,
              restorePhase: 'done',
              restoreBaseRev: -1,
            },
            fairness: ['restore'],
          });
        } else {
          steps.push({
            action: 'restore:cas-conflict-retry',
            next: { ...s, restorePhase: 'idle', restoreBaseRev: -1 },
            fairness: ['restore'],
          });
        }
      }

      // 4. The retention window, and gc walking the composite's roots
      const done = allOpsDone(s);
      steps.push(...retentionGcSteps(s, {
        live: [erpObj(s.refErp), ownObj(s.refOwn), spliceObj(s.refErp, s.refOwn), mergedObj(s.refMergedErp, s.refMergedOwn)],
        begins: !done || s.postSweepsLeft > 0,
        writing: anyWriteOrRestoreInWindow(s),
        ended: (next) => done ? { ...next, postSweepsLeft: Math.max(0, next.postSweepsLeft - 1) } : next,
      }));

      return steps;
    },
    invariants: [
      {
        name: 'no-dangling-ref',
        check: (s) => {
          const needed = [
            { label: 'erp source manifest', id: erpObj(s.refErp) },
            { label: 'own source manifest', id: ownObj(s.refOwn) },
            { label: 'spliced primary + envelope', id: spliceObj(s.refErp, s.refOwn) },
            { label: 'merged summary manifest', id: mergedObj(s.refMergedErp, s.refMergedOwn) },
          ];
          for (const item of needed) {
            if (!s.objects.includes(item.id)) {
              return `live composite ${item.label} (${item.id}) deleted (objects: [${s.objects.join(',')}])`;
            }
          }
          return true;
        },
      },
      {
        name: 'external-source-isolation',
        check: (s) => {
          if (s.ownClobberedErp) return 'own mutation overwrote external source erp';
          if (s.erpClobberedOwn) return 'external erp load overwrote solution source own';
          return true;
        },
      },
      {
        name: 'summary-merged-consistency',
        check: (s) => (s.refMergedErp === s.refErp && s.refMergedOwn === s.refOwn)
          ? true
          : `merged summary (${s.refMergedErp},${s.refMergedOwn}) disagrees with live sources (${s.refErp},${s.refOwn})`,
      },
    ],
    liveness: [
      {
        name: 'concurrent-own-and-erp-both-commit',
        goal: (s) => s.ownPhase === 'done' && s.erpPhase === 'done',
        fairLabels: ['own', 'erp'],
      },
    ],
  };
}

/** Options for {@link patchLaunchGcModel}. */
export interface PatchLaunchGcModelOptions {
  /**
   * When `false` (default), the record is a plain one, and a Save that loses
   * the swap launches again over the latest state. When `true`, its two
   * segments are two sources' of a composite record, and a Save whose source
   * stands as it read it names what its launch made again, over the latest
   * state, with no second launch (`tryRebasePatch`).
   */
  readonly composite?: boolean;
  /**
   * When `false` (default), a launch is a mutation's, of which nothing is
   * recorded that names its base or what it left. When `true`, it is an
   * execution of a task whose output is its first input changed, as a load's
   * change to a collection is, and the record of it keeps what it names from gc
   * until gc prunes it: the base while it runs, and then the output. The same
   * change to the same base is served from that record, and what it left is
   * looked for before the ref is swapped. Not with `composite`.
   */
  readonly recorded?: boolean;
  /**
   * Negative control, of recorded launches: the ref is swapped to what the
   * cache served, and nobody looks for it (-> `no-dangling-ref`).
   */
  readonly servedUnlooked?: boolean;
  /**
   * Negative control: storing a segment the store holds already leaves it as
   * it was, gc's note of it standing (-> `no-dangling-ref`).
   */
  readonly storeSkipsHeld?: boolean;
  /**
   * Negative control: the ref is swapped whatever it has come to name since
   * the Save read it (-> `writes-kept`, and `no-dangling-ref` through a segment
   * the Save carried).
   */
  readonly swapUnchecked?: boolean;
  /**
   * Negative control: the ref is swapped before the segment the launch made
   * is stored (-> `no-dangling-ref`).
   */
  readonly swapBeforeStored?: boolean;
  /** How many Saves the left segment's writer lands, the second putting back
   *  what the first changed (default 2). */
  readonly leftSaves?: 1 | 2;
  /** How many launches may be killed, each at any step before its swap (default 1). */
  readonly maxCrashes?: number;
  /** Maximum states allowed (default 200,000). */
  readonly maxStates?: number;
}

/**
 * How far a Save has got: the ref read; its program run and its patch unit at
 * work on the base, in one launch; the segment the unit made stored; and the
 * manifest naming it, beside the segment carried from the base, stored.
 *
 * A recorded launch goes on: its success recorded (`made`), or an earlier one's
 * answered in its place (`served`); and what it left looked for and renewed.
 */
type LaunchPhase = 'idle' | 'read' | 'launched' | 'stored' | 'named' | 'made' | 'served' | 'looked';

/** The record as a state of it stands: what its left segment holds, and its right. */
type TwoSegments = readonly [left: number, right: number];

interface LaunchingWriter {
  /** How many Saves it has yet to land, the one under way among them. */
  readonly savesLeft: number;
  readonly phase: LaunchPhase;
  /** The ref it read: its revision, and the state it names. */
  readonly baseRev: number;
  readonly base: TwoSegments;
  /** Whether what the cache answers is passed over, some of it having been gone. */
  readonly forced: boolean;
}

/** The record of a launch: the change, a segment of the base, and how it stands. */
interface RecordedLaunch {
  readonly side: 0 | 1;
  readonly base: TwoSegments;
  readonly puts: number;
  readonly status: 'running' | 'success';
}

interface PatchLaunchGcModelState extends SweptStoreState {
  /** The state the live ref names, and the ref's revision. */
  readonly ref: TwoSegments;
  readonly rev: number;
  /** The writer of the left segment, and the writer of the right. */
  readonly writers: readonly [LaunchingWriter, LaunchingWriter];
  /** What each writer's last Save to land put in its segment. */
  readonly landed: TwoSegments;
  readonly crashesLeft: number;
  /** The launches recorded, where they are: at most one of each. */
  readonly recorded: readonly RecordedLaunch[];
}

/**
 * Exhaustive formal model of a Save whose delta its program's launch applies
 * (`TaskRunner.executeMutation`), beside another and two-sweep retention gc; and
 * of a load's change to a collection, whose launch is a task's execution
 * ({@link PatchLaunchGcModelOptions.recorded}).
 *
 * What the launch adds to {@link recordCommitGcModel}, which stores a state in
 * one step, is when each object of it is there:
 * - the new manifest names segments the launch carried from its base and never
 *   stored, which gc may take once another write has moved the ref;
 * - the segment it made is stored before the manifest that names it, and either
 *   before the ref does, so gc may mark, note and delete in between;
 * - it may be a segment the store holds from an earlier state, noted
 *   unreachable: the left segment's second Save puts back what its first
 *   changed;
 * - and the launch may be killed at any step, leaving what it stored, which gc
 *   collects.
 *
 * What a recorded launch adds is what is not looked for (`touchReachable`'s
 * `held`), and what that comes to:
 * - as its success is recorded, the segment it carries is passed over. The
 *   record that it runs keeps its base, but from the gc runs that begin after
 *   it: one that had begun may take the segment, where the ref has moved on, and
 *   the success then names what is gone;
 * - as the ref is swapped, only what the ref names is passed over. So what such
 *   a success lacks, or one served from a record that gc has pruned since, is
 *   found gone, and launched again.
 *
 * A retry of a Save that landed is {@link recordCommitGcModel}'s.
 *
 * @param options - The record's shape, whose launch it is, how many launches may be killed, and the negative controls
 * @returns Model specification ready for {@link modelCheck} / {@link assertModelHolds}
 * @throws {RangeError} When the launches of a `composite` record are `recorded`.
 *
 * @example
 * ```ts
 * assertModelHolds(patchLaunchGcModel());
 * assertModelHolds(patchLaunchGcModel({ composite: true }));
 * assertModelHolds(patchLaunchGcModel({ recorded: true }));
 * ```
 */
export function patchLaunchGcModel(options: PatchLaunchGcModelOptions = {}): ModelSpec<PatchLaunchGcModelState, string> {
  const composite = options.composite ?? false;
  const storeSkipsHeld = options.storeSkipsHeld ?? false;
  const swapUnchecked = options.swapUnchecked ?? false;
  const swapBeforeStored = options.swapBeforeStored ?? false;
  const recorded = options.recorded ?? false;
  const servedUnlooked = options.servedUnlooked ?? false;
  if (recorded && composite) throw new RangeError('patchLaunchGcModel: recorded launches are of one collection, and not of a composite record');

  /** What each writer's Saves put in its segment, in order. */
  const saves: readonly [readonly number[], readonly number[]] = [[1, 0].slice(0, options.leftSaves ?? 2), [1]];
  const segment = (side: 0 | 1, holds: number): number => 10 * (side + 1) + holds;
  const manifest = ([left, right]: TwoSegments): number => 30 + left * 2 + right;
  const objectsOf = (state: TwoSegments): readonly number[] => [manifest(state), segment(0, state[0]), segment(1, state[1])];
  const withSide = <T>(pair: readonly [T, T], side: 0 | 1, value: T): readonly [T, T] => side === 0 ? [value, pair[1]] : [pair[0], value];

  const resting = (savesLeft: number): LaunchingWriter => ({ savesLeft, phase: 'idle', baseRev: -1, base: [-1, -1], forced: false });
  const initial: PatchLaunchGcModelState = {
    ref: [0, 0],
    rev: 0,
    writers: [resting(saves[0].length), resting(saves[1].length)],
    landed: [0, 0],
    crashesLeft: options.maxCrashes ?? 1,
    recorded: [],
    objects: sortedUnique(objectsOf([0, 0])),
    freshInRun: [],
    notes: {},
    gcPhase: 'idle',
    gcMarked: [],
  };

  const allLanded = (s: PatchLaunchGcModelState): boolean => s.writers.every(({ savesLeft }) => savesLeft === 0);
  const leftOver = (s: PatchLaunchGcModelState): readonly number[] => s.objects.filter((id) => !objectsOf(s.ref).includes(id));

  const launchKey = ({ side, base, puts }: Omit<RecordedLaunch, 'status'>): string => `${side}/${base.join('.')}/${puts}`;
  const outputOf = ({ side, base, puts }: Omit<RecordedLaunch, 'status'>): TwoSegments => withSide(base, side, puts);
  /** The records once one says how its launch stands, or none does. */
  const recording = (s: PatchLaunchGcModelState, launch: Omit<RecordedLaunch, 'status'>, status: RecordedLaunch['status'] | null): PatchLaunchGcModelState => ({
    ...s,
    recorded: [...s.recorded.filter((held) => launchKey(held) !== launchKey(launch)), ...(status === null ? [] : [{ ...launch, status }])]
      .sort((a, b) => compareStrings(launchKey(a), launchKey(b))),
  });
  /** What the ref keeps from gc, and the records (`executionStatusRoots`). */
  const kept = (s: PatchLaunchGcModelState): readonly number[] => sortedUnique([
    ...objectsOf(s.ref),
    ...s.recorded.flatMap((launch) => objectsOf(launch.status === 'success' ? outputOf(launch) : launch.base)),
  ]);

  return {
    name: `patch-launch-gc(composite=${String(composite)},recorded=${String(recorded)},servedUnlooked=${String(servedUnlooked)},storeSkipsHeld=${String(storeSkipsHeld)},swapUnchecked=${String(swapUnchecked)},swapBeforeStored=${String(swapBeforeStored)})`,
    initial: [initial],
    maxStates: options.maxStates ?? 200_000,
    stateKey: (s) => [
      s.ref.join('.'), s.rev, s.landed.join('.'), s.crashesLeft, sweptStoreKey(s),
      ...s.writers.map(({ savesLeft, phase, baseRev, base, forced }) => `${savesLeft}/${phase}/${baseRev}/${base.join('.')}/${forced ? 'F' : ''}`),
      ...s.recorded.map((launch) => `${launchKey(launch)}/${launch.status}`),
    ].join('|'),
    actions: (s) => {
      const steps: ModelStep<PatchLaunchGcModelState, string>[] = [];

      for (const side of [0, 1] as const) {
        const writer = s.writers[side];
        const { savesLeft, phase, baseRev, base, forced } = writer;
        if (savesLeft === 0) continue;
        const id = side === 0 ? 'left' : 'right';
        const puts = saves[side][saves[side].length - savesLeft]!;
        const next = withSide(base, side, puts);
        const launch = { side, base, puts };
        const step = (action: string, to: PatchLaunchGcModelState, changes: Partial<LaunchingWriter>): void => {
          steps.push({ action: `${id}:${action}`, next: { ...to, writers: withSide(to.writers, side, { ...writer, ...changes }) }, fairness: [id] });
        };

        if (phase === 'idle') {
          step('read', s, { phase: 'read', baseRev: s.rev, base: s.ref });
        } else if (phase === 'read' && !forced && s.recorded.some((held) => held.status === 'success' && launchKey(held) === launchKey(launch))) {
          step('served', s, { phase: 'served' });
        } else if (phase === 'read') {
          // The unit reads the base's manifest and the segment its operations
          // land in, and not the segment it carries
          if ([manifest(base), segment(side, base[side])].every((read) => s.objects.includes(read))) step('launch', recorded ? recording(s, launch, 'running') : s, { phase: 'launched' });
          else step('launch-fails(its base is collected)', s, resting(savesLeft));
        } else if (recorded && phase === 'named') {
          // What it made is looked for, and is there, as it was just stored;
          // what it carries is not
          step('record-success', recording(s, launch, 'success'), { phase: 'made' });
        } else if (phase === 'made' || (phase === 'served' && !servedUnlooked)) {
          // What the ref names is not looked for: the swap is refused once it
          // names another state
          const adds = objectsOf(next).filter((made) => !objectsOf(base).includes(made));
          if (adds.every((made) => s.objects.includes(made))) step(`look(${adds.join(',')})`, storing(s, adds), { phase: 'looked' });
          else step('look-finds-one-gone', s, { phase: 'read', forced: true });
        } else if (phase === 'launched' && !swapBeforeStored) {
          const made = segment(side, puts);
          step(`store-segment(${made})`, storeSkipsHeld && s.objects.includes(made) ? s : storing(s, [made]), { phase: 'stored' });
        } else if (phase === 'launched' || phase === 'stored') {
          step(`name(${manifest(next)})`, storing(s, [manifest(next)]), { phase: 'named' });
        } else if (s.rev === baseRev || swapUnchecked) {
          step('swap', { ...s, ref: next, rev: s.rev + 1, landed: withSide(s.landed, side, puts) }, resting(savesLeft - 1));
        } else if (composite && s.ref[side] === base[side]) {
          const over = withSide(s.ref, side, puts);
          step(`swap-lost-name-again(${manifest(over)})`, storing(s, [manifest(over)]), { baseRev: s.rev, base: s.ref });
        } else {
          step('swap-lost-launch-again', s, resting(savesLeft));
        }

        if (s.crashesLeft > 0 && phase !== 'idle' && phase !== 'read') {
          steps.push({
            action: `${id}:killed(${phase})`,
            next: { ...s, crashesLeft: s.crashesLeft - 1, writers: withSide(s.writers, side, resting(savesLeft)) },
          });
        }
      }

      // A gc run begins with its prune of the history, whatever the records are
      // of but a launch at work: one left running by a launch that was killed is
      // pruned as any that ended
      if (s.gcPhase === 'idle') {
        for (const launch of s.recorded) {
          const { phase, base } = s.writers[launch.side];
          const atWork = launch.status === 'running' && (phase === 'launched' || phase === 'stored' || phase === 'named') && launch.base.join() === base.join();
          if (!atWork) steps.push({ action: `gc:prune(${launchKey(launch)})`, next: recording(s, launch, null), fairness: ['prune'] });
        }
      }
      const live = kept(s);
      steps.push(...retentionGcSteps(s, {
        live,
        // Once every Save has landed, a run with nothing to note or delete is
        // not begun, so that the model ends
        begins: !allLanded(s) || s.objects.some((id) => !live.includes(id) && s.notes[id] !== 'fresh'),
        writing: s.writers.some(({ phase }) => phase === 'stored' || phase === 'named' || phase === 'made' || phase === 'looked'),
      }));
      return steps;
    },
    invariants: [
      {
        name: 'a-success-lacks-nothing-it-made',
        check: (s) => {
          for (const launch of s.recorded) {
            if (launch.status !== 'success') continue;
            const missing = objectsOf(outputOf(launch)).filter((id) => !objectsOf(launch.base).includes(id) && !s.objects.includes(id));
            if (missing.length > 0) return `the success of ${launchKey(launch)} made ${missing.join(', ')}, which the store does not hold`;
          }
          return true;
        },
      },
      {
        name: 'no-dangling-ref',
        check: (s) => {
          const missing = objectsOf(s.ref).filter((id) => !s.objects.includes(id));
          return missing.length === 0 ? true : `the live state ${manifest(s.ref)} names ${missing.join(', ')}, which the store does not hold`;
        },
      },
      {
        name: 'writes-kept',
        check: (s) => s.ref[0] === s.landed[0] && s.ref[1] === s.landed[1]
          ? true
          : `the record holds (${s.ref.join(', ')}) where the Saves that landed left (${s.landed.join(', ')})`,
      },
    ],
    liveness: [
      {
        name: 'every-save-lands',
        goal: allLanded,
        fairLabels: ['left', 'right'],
      },
      {
        name: 'what-no-state-names-is-collected',
        goal: (s) => allLanded(s) && leftOver(s).length === 0,
        fairLabels: ['left', 'right', 'gc', 'clock', 'prune'],
      },
    ],
  };
}

/** Options for {@link deployBesideMutationsModel}. */
export interface DeployBesideMutationsModelOptions {
  /**
   * When `false` (default), the deploy migrates the record's rows. When `true`,
   * it resets the record to its package's first state, which drops what it held.
   */
  readonly resets?: boolean;
  /**
   * Negative control: the deploy writes the record's ref whatever it has come
   * to name since the deploy read it (-> `answered-is-kept`).
   */
  readonly deployWritesUnchecked?: boolean;
  /**
   * Negative control: a mutation does not ask which migrations the state it is
   * to run over has had (-> `rows-of-its-own-package`).
   */
  readonly migrationsUnasked?: boolean;
  /** How many times the deploy may be killed, each at any step (default 1). */
  readonly maxCrashes?: number;
  /** Maximum states allowed (default 500,000). */
  readonly maxStates?: number;
}

/** The commits of the record: a mutation, by its place, and the deploy's own. */
type DeployedCommit = 0 | 1 | 'deploy';

/**
 * How far a write of the record has got, a deploy's or a mutation's: at work,
 * the package it runs read; the ref read; and the state it made of it stored.
 */
type DeployWritePhase = 'working' | 'read' | 'stored';

interface DeployedWriter {
  /** Whether the workspace's lock is still its own. It is not told where it is not. */
  readonly holds: boolean;
  /** The ref it read: its revision, and the commits it was made by. */
  readonly baseRev: number;
  readonly base: readonly DeployedCommit[];
}

interface MutationBesideDeploy extends DeployedWriter {
  /** `resting` until it is sent, and again once it was refused. */
  readonly phase: 'resting' | DeployWritePhase | 'committed';
  /** The package it runs, or was last refused as one of. Null before it is sent. */
  readonly program: 'old' | 'new' | null;
}

interface DeployBesideMutations extends DeployedWriter {
  /** `resting` until it begins, and again once it stopped; `written` once the record's ref is. */
  readonly phase: 'resting' | DeployWritePhase | 'written' | 'done';
}

interface DeployBesideMutationsModelState extends SweptStoreState {
  /** The record's ref: its revision, and the commits its state was made by, the latest last. */
  readonly rev: number;
  readonly head: readonly DeployedCommit[];
  /** The package the workspace names. */
  readonly names: 'old' | 'new';
  readonly mutations: readonly [MutationBesideDeploy, MutationBesideDeploy];
  readonly deploy: DeployBesideMutations;
  /** The mutations a reset read, and dropped. */
  readonly dropped: readonly DeployedCommit[];
  /** The mutations whose program ran over rows of the other package. */
  readonly mixed: readonly DeployedCommit[];
  readonly crashesLeft: number;
}

/**
 * Exhaustive formal model of a deploy that changes a record's rows, beside two
 * mutations of the record and two-sweep retention gc.
 *
 * A deploy takes the workspace's lock and a mutation shares it, and any of them
 * may lose its hold at any step and go on, not knowing: a lock is a lease, which
 * a holder that is frozen outlives. The deploy may also be killed at any step,
 * between the record's ref and the workspace's naming of its package among them.
 * What is left to hold the record is what each write says of itself:
 * - a write of the ref, the deploy's too, lands only over the state it was made
 *   from;
 * - and a mutation runs its program only over a state that has had the
 *   migrations of its own package, asked of every state it reads.
 *
 * A mutation that was refused is sent again once the workspace names another
 * package, and a deploy that stopped is deployed again.
 *
 * @param options - Whether the deploy migrates or resets, how often it may be killed, and the negative controls
 * @returns Model specification ready for {@link modelCheck} / {@link assertModelHolds}
 *
 * @example
 * ```ts
 * assertModelHolds(deployBesideMutationsModel());
 * assertModelHolds(deployBesideMutationsModel({ resets: true }));
 * ```
 */
export function deployBesideMutationsModel(
  options: DeployBesideMutationsModelOptions = {},
): ModelSpec<DeployBesideMutationsModelState, string> {
  const resets = options.resets ?? false;
  const deployWritesUnchecked = options.deployWritesUnchecked ?? false;
  const migrationsUnasked = options.migrationsUnasked ?? false;

  const sides = [0, 1] as const;
  const labels = ['first', 'second'] as const;
  const packageOf = (commits: readonly DeployedCommit[]): 'old' | 'new' => (commits.includes('deploy') ? 'new' : 'old');
  /** The object that is a state, and the commit it was made by: one of its own for each history. */
  const objectOf = (commits: readonly DeployedCommit[]): number =>
    commits.reduce<number>((id, commit) => id * 4 + (commit === 'deploy' ? 3 : commit + 1), 0);

  const resting = { holds: false, baseRev: -1, base: [] } as const;
  const initial: DeployBesideMutationsModelState = {
    rev: 0,
    head: [],
    names: 'old',
    mutations: [{ ...resting, phase: 'resting', program: null }, { ...resting, phase: 'resting', program: null }],
    deploy: { ...resting, phase: 'resting' },
    dropped: [],
    mixed: [],
    crashesLeft: options.maxCrashes ?? 1,
    objects: [objectOf([])],
    freshInRun: [],
    notes: {},
    gcPhase: 'idle',
    gcMarked: [],
  };

  const allDone = (s: DeployBesideMutationsModelState): boolean =>
    s.deploy.phase === 'done' && s.mutations.every(({ phase }) => phase === 'committed');
  const writerKey = ({ holds, baseRev, base }: DeployedWriter): string => `${holds ? 'H' : ''}/${baseRev}/${objectOf(base)}`;

  return {
    name: `deploy-beside-mutations(resets=${String(resets)},deployWritesUnchecked=${String(deployWritesUnchecked)},migrationsUnasked=${String(migrationsUnasked)})`,
    initial: [initial],
    maxStates: options.maxStates ?? 500_000,
    stateKey: (s) => [
      s.rev, objectOf(s.head), s.names, s.dropped.join('.'), s.mixed.join('.'), s.crashesLeft, sweptStoreKey(s),
      `${s.deploy.phase}/${writerKey(s.deploy)}`,
      ...s.mutations.map((mutation) => `${mutation.phase}/${mutation.program}/${writerKey(mutation)}`),
    ].join('|'),
    actions: (s) => {
      const steps: ModelStep<DeployBesideMutationsModelState, string>[] = [];

      for (const side of sides) {
        const mutation = s.mutations[side];
        const { phase, program, base, baseRev } = mutation;
        const id = labels[side];
        const step = (action: string, to: DeployBesideMutationsModelState, changes: Partial<MutationBesideDeploy>, fair = true): void => {
          const next = { ...mutation, ...changes };
          steps.push({
            action: `${id}:${action}`,
            next: { ...to, mutations: side === 0 ? [next, to.mutations[1]] : [to.mutations[0], next] },
            ...(fair && { fairness: [id] }),
          });
        };
        // Its holder is not told, so a hold that has run out changes nothing
        // until another begins: it runs out while one waits to
        if (mutation.holds && s.deploy.phase === 'resting') step('lease-runs-out', s, { holds: false }, false);

        if (phase === 'resting') {
          // The two are alike, so the one that is sent first is the first
          const turn = side === 0 || s.mutations[0].program !== null;
          if (turn && !s.deploy.holds && program !== s.names) step(`send(${s.names})`, s, { phase: 'working', program: s.names, holds: true });
        } else if (phase === 'working') {
          // Asked of the latest state whenever one is read, that of a patch laid
          // over another's write among them
          if (packageOf(s.head) === program || migrationsUnasked) step('read', s, { phase: 'read', baseRev: s.rev, base: s.head });
          else step('refused(other migrations)', s, { ...resting, phase: 'resting' });
        } else if (phase === 'read') {
          const made = objectOf([...base, side]);
          if (s.objects.includes(objectOf(base))) step(`store(${made})`, storing(s, [made]), { phase: 'stored' });
          else step('program-fails(its base is collected)', s, { phase: 'working', baseRev: -1, base: [] });
        } else if (phase === 'stored') {
          if (s.rev === baseRev) {
            const landed: DeployBesideMutationsModelState = {
              ...s, rev: s.rev + 1, head: [...base, side], mixed: packageOf(base) === program ? s.mixed : [...s.mixed, side],
            };
            step('commit', landed, { ...resting, phase: 'committed' });
          } else {
            step('commit-refused(the ref moved)', s, { phase: 'working', baseRev: -1, base: [] });
          }
        }
      }

      const { deploy } = s;
      const deploying = (action: string, to: DeployBesideMutationsModelState, changes: Partial<DeployBesideMutations>, fair = true): void => {
        steps.push({ action: `deploy:${action}`, next: { ...to, deploy: { ...deploy, ...changes } }, ...(fair && { fairness: ['deploy'] }) });
      };
      const under = deploy.phase !== 'resting' && deploy.phase !== 'done';
      if (deploy.holds && s.mutations.some(({ phase }) => phase === 'resting')) deploying('lease-runs-out', s, { holds: false }, false);
      if (under && s.crashesLeft > 0) deploying(`killed(${deploy.phase})`, { ...s, crashesLeft: s.crashesLeft - 1 }, { ...resting, phase: 'resting' }, false);

      if (deploy.phase === 'resting') {
        if (s.mutations.every(({ holds }) => !holds)) deploying('begin', s, { phase: 'working', holds: true });
      } else if (deploy.phase === 'working') {
        // One that stopped has written the record already, and it is carried
        if (packageOf(s.head) === 'new') deploying('read(carried)', s, { phase: 'written' });
        else deploying('read', s, { phase: 'read', baseRev: s.rev, base: s.head });
      } else if (deploy.phase === 'read') {
        const made = objectOf(resets ? ['deploy'] : [...deploy.base, 'deploy']);
        if (resets || s.objects.includes(objectOf(deploy.base))) deploying(`store(${made})`, storing(s, [made]), { phase: 'stored' });
        else deploying('stopped(its base is collected)', s, { ...resting, phase: 'resting' });
      } else if (deploy.phase === 'stored') {
        if (s.rev === deploy.baseRev || deployWritesUnchecked) {
          const landed: DeployBesideMutationsModelState = {
            ...s, rev: s.rev + 1, head: resets ? ['deploy'] : [...deploy.base, 'deploy'], dropped: resets ? deploy.base : [],
          };
          deploying('write-ref', landed, { phase: 'written', baseRev: -1, base: [] });
        } else {
          deploying('stopped(the ref moved)', s, { ...resting, phase: 'resting' });
        }
      } else if (deploy.phase === 'written') {
        deploying('name-package', { ...s, names: 'new' }, { ...resting, phase: 'done' });
      }

      const live = objectOf(s.head);
      steps.push(...retentionGcSteps(s, {
        live: [live],
        // Once everything is done, a run with nothing to note or delete is not
        // begun, so that the model ends
        begins: !allDone(s) || s.objects.some((id) => id !== live && s.notes[id] !== 'fresh'),
        writing: deploy.phase === 'stored' || s.mutations.some(({ phase }) => phase === 'stored'),
      }));
      return steps;
    },
    invariants: [
      {
        name: 'answered-is-kept',
        check: (s) => {
          const lost = sides.filter((side) => s.mutations[side].phase === 'committed' && !s.head.includes(side) && !s.dropped.includes(side));
          return lost.length === 0 ? true : `the ${labels[lost[0]!]} mutation was answered committed, and is neither in the record's history nor in what a reset read`;
        },
      },
      {
        name: 'rows-of-its-own-package',
        check: (s) => s.mixed.length === 0 ? true : 'a mutation ran its package\'s program over rows of the other\'s',
      },
      {
        name: 'names-the-package-of-its-rows',
        check: (s) => s.names === 'old' || packageOf(s.head) === 'new' || 'the workspace names the new package over rows of the old',
      },
      {
        name: 'no-dangling-ref',
        check: (s) => s.objects.includes(objectOf(s.head)) || `the live state ${objectOf(s.head)} is not in the store`,
      },
    ],
    liveness: [
      {
        name: 'the-deploy-finishes-and-every-mutation-lands',
        goal: allDone,
        fairLabels: [...labels, 'deploy'],
      },
    ],
  };
}

/** Options for {@link deployBesideDeployModel}. */
export interface DeployBesideDeployModelOptions {
  /**
   * Negative control: a deploy reads the workspace's record before the refs,
   * and not again after them (-> `answered-is-kept`).
   */
  readonly recordReadOnce?: boolean;
  /**
   * Negative control: a deploy names its package whatever the workspace's
   * record has come to name since it read it (-> `names-one-deploy-after-another`).
   */
  readonly namesUnchecked?: boolean;
  /** How many times a deploy may be killed, each at any step (default 1). */
  readonly maxCrashes?: number;
  /** Maximum states allowed (default 100,000). */
  readonly maxStates?: number;
}

/**
 * How far a deploy has got: the workspace's record read; the dataset's ref
 * read; the record found as it was; the ref written; and its package named.
 */
type AddingDeployPhase = 'resting' | 'record' | 'ref' | 'settled' | 'written' | 'done';

interface AddingDeploy {
  readonly phase: AddingDeployPhase;
  /** The workspace's record as it read it, by its writes. */
  readonly named: number;
  /** The ref it read: its revision, and the Saves its state holds. */
  readonly baseRev: number;
  readonly base: readonly (0 | 1)[];
}

interface SaveBesideDeploys {
  readonly phase: 'resting' | 'read' | 'committed';
  readonly baseRev: number;
  readonly base: readonly (0 | 1)[];
}

interface DeployBesideDeployModelState {
  /**
   * The workspace's record, by how many deploys have written it: while none
   * has, it names a package that does not declare the dataset, and after that
   * one that does.
   */
  readonly named: number;
  /** The dataset's ref: its revision, 0 for no ref, and the Saves its state holds. */
  readonly rev: number;
  readonly head: readonly (0 | 1)[];
  readonly deploys: readonly [AddingDeploy, AddingDeploy];
  readonly saves: readonly [SaveBesideDeploys, SaveBesideDeploys];
  /** A deploy named its package over a record it had not read. */
  readonly namedUnread: boolean;
  readonly crashesLeft: number;
}

/**
 * Exhaustive formal model of two deploys of packages that add a dataset to a
 * workspace, a record or an input, beside two Saves of it.
 *
 * What the workspace's record names says what a deploy does with the ref: it
 * gives a dataset the package before did not declare its first state, and
 * carries one it did. So a deploy that has read the record from before another
 * deploy, and the ref from after it, would give a dataset people have saved to
 * its first state, at a revision that stands. It reads the record again once it
 * has read the ref, and begins again where that has moved.
 *
 * No lock is in the model: every step of each may come between any two of
 * another's, as where every lock has run out. A deploy may be killed at any
 * step, and one that stopped is deployed again. What a deploy does to rows a
 * mutation is at work on is {@link deployBesideMutationsModel}'s.
 *
 * It asks whether a Save is kept, of one dataset, and not whose package the
 * dataset's state was made for: a deploy may name its own over another's
 * (#2144).
 *
 * @param options - How often a deploy may be killed, and the negative controls
 * @returns Model specification ready for {@link modelCheck} / {@link assertModelHolds}
 *
 * @example
 * ```ts
 * assertModelHolds(deployBesideDeployModel());
 * ```
 */
export function deployBesideDeployModel(
  options: DeployBesideDeployModelOptions = {},
): ModelSpec<DeployBesideDeployModelState, string> {
  const recordReadOnce = options.recordReadOnce ?? false;
  const namesUnchecked = options.namesUnchecked ?? false;

  const sides = [0, 1] as const;
  const deployLabels = ['deploy', 'other-deploy'] as const;
  const saveLabels = ['save', 'other-save'] as const;
  const withSide = <T>(pair: readonly [T, T], side: 0 | 1, value: T): readonly [T, T] => side === 0 ? [value, pair[1]] : [pair[0], value];

  const deployResting: AddingDeploy = { phase: 'resting', named: -1, baseRev: -1, base: [] };
  const saveResting: SaveBesideDeploys = { phase: 'resting', baseRev: -1, base: [] };
  const initial: DeployBesideDeployModelState = {
    named: 0,
    rev: 0,
    head: [],
    deploys: [deployResting, deployResting],
    saves: [saveResting, saveResting],
    namedUnread: false,
    crashesLeft: options.maxCrashes ?? 1,
  };

  return {
    name: `deploy-beside-deploy(recordReadOnce=${String(recordReadOnce)},namesUnchecked=${String(namesUnchecked)})`,
    initial: [initial],
    maxStates: options.maxStates ?? 100_000,
    stateKey: (s) => [
      s.named, s.rev, s.head.join('.'), s.namedUnread ? 1 : 0, s.crashesLeft,
      ...s.deploys.map(({ phase, named, baseRev, base }) => `${phase}/${named}/${baseRev}/${base.join('.')}`),
      ...s.saves.map(({ phase, baseRev, base }) => `${phase}/${baseRev}/${base.join('.')}`),
    ].join('|'),
    actions: (s) => {
      const steps: ModelStep<DeployBesideDeployModelState, string>[] = [];

      for (const side of sides) {
        const deploy = s.deploys[side];
        const id = deployLabels[side];
        const step = (action: string, to: DeployBesideDeployModelState, next: AddingDeploy): void => {
          steps.push({ action: `${id}:${action}`, next: { ...to, deploys: withSide(to.deploys, side, next) }, fairness: [id] });
        };

        if (deploy.phase === 'resting') {
          step(`read-record(${s.named})`, s, { ...deployResting, phase: 'record', named: s.named });
        } else if (deploy.phase === 'record') {
          step(`read-ref(${s.rev})`, s, { ...deploy, phase: recordReadOnce ? 'settled' : 'ref', baseRev: s.rev, base: s.head });
        } else if (deploy.phase === 'ref') {
          if (s.named === deploy.named) step('read-record-again', s, { ...deploy, phase: 'settled' });
          else step('read-again(the record moved)', s, deployResting);
        } else if (deploy.phase === 'settled') {
          const adds = deploy.named === 0;
          if (s.rev === deploy.baseRev) {
            step(adds ? 'write-ref(its first state)' : 'write-ref(carried)', { ...s, rev: s.rev + 1, head: adds ? [] : deploy.base }, { ...deploy, phase: 'written', baseRev: -1, base: [] });
          } else {
            step('stopped(the ref moved)', s, deployResting);
          }
        } else if (deploy.phase === 'written') {
          const read = s.named === deploy.named;
          if (read || namesUnchecked) step('name-package', { ...s, named: s.named + 1, namedUnread: s.namedUnread || !read }, { ...deployResting, phase: 'done' });
          else step('stopped(the record moved)', s, deployResting);
        }

        if (s.crashesLeft > 0 && deploy.phase !== 'resting' && deploy.phase !== 'done') {
          steps.push({
            action: `${id}:killed(${deploy.phase})`,
            next: { ...s, crashesLeft: s.crashesLeft - 1, deploys: withSide(s.deploys, side, deployResting) },
          });
        }
      }

      for (const side of sides) {
        const save = s.saves[side];
        const id = saveLabels[side];
        const step = (action: string, to: DeployBesideDeployModelState, next: SaveBesideDeploys): void => {
          steps.push({ action: `${id}:${action}`, next: { ...to, saves: withSide(to.saves, side, next) }, fairness: [id] });
        };
        // There is no such dataset until the workspace names a package that
        // declares it. The two are alike, so the one sent first is the first
        if (save.phase === 'resting' && s.named > 0 && (side === 0 || s.saves[0].phase !== 'resting')) {
          step(`read(${s.rev})`, s, { phase: 'read', baseRev: s.rev, base: s.head });
        } else if (save.phase === 'read') {
          if (s.rev === save.baseRev) step('commit', { ...s, rev: s.rev + 1, head: [...save.base, side] }, { ...saveResting, phase: 'committed' });
          else step('commit-refused(the ref moved)', s, saveResting);
        }
      }
      return steps;
    },
    invariants: [
      {
        name: 'answered-is-kept',
        check: (s) => {
          const lost = sides.filter((side) => s.saves[side].phase === 'committed' && !s.head.includes(side));
          return lost.length === 0 ? true : `the ${saveLabels[lost[0]!]} was answered committed, and the dataset does not hold it`;
        },
      },
      {
        name: 'names-one-deploy-after-another',
        check: (s) => !s.namedUnread || 'a deploy named its package over another deploy\'s, which it had not read',
      },
      {
        name: 'names-a-package-whose-datasets-are-there',
        check: (s) => s.named === 0 || s.rev > 0 || 'the workspace names a package whose dataset has no ref',
      },
    ],
    liveness: [
      {
        name: 'both-deploys-finish-and-both-saves-land',
        goal: (s) => s.deploys.every(({ phase }) => phase === 'done') && s.saves.every(({ phase }) => phase === 'committed'),
        fairLabels: [...deployLabels, ...saveLabels],
      },
    ],
  };
}

/** Options for {@link fedLoadDataflowModel}. */
export interface FedLoadDataflowModelOptions {
  /** Maximum user edits to `.inputs.erp_book` (ignored when `continuousEdits: true`; default 2). */
  readonly maxUserEdits?: number;
  /** When true, `.inputs.erp_book` cycles continuously (`0 -> 1 -> 2 -> 0 -> ...`) to test weak-fairness liveness of forward-only `alignBarrier`. */
  readonly continuousEdits?: boolean;
  /** Negative control: content-identical no-op load forgets to advance `loadFeeds`, causing `reconcile` to deadlock. */
  readonly skipNoopFeedAdvanceBug?: boolean;
  /** Negative control: `alignBarrier` allows the fed load node to run backwards against a pinned older feed instead of keeping fed loads strictly forward-only. */
  readonly runLoadBackwardsBug?: boolean;
  /** Maximum states allowed (default 60,000). */
  readonly maxStates?: number;
}

interface FedLoadDataflowState {
  /** Live `.inputs.erp_book` version (`0`, `1`, `2`). Version `1` is content-identical to `0` (tests no-op feed advance!). */
  readonly liveFeed: number;
  readonly editsLeft: number;
  /** Non-colliding composite record commit tag & the feed version committed in `$load.erp.feed` (`-1` = cold start / unloaded). */
  readonly recCommit: number;
  readonly recLoadedFeed: number;
  /** Orchestrator's snapshotted state. */
  readonly snapFeed: number;
  readonly snapRecCommit: number;
  readonly loadFeed: number;
  readonly loadStatus: 'pending' | 'in_progress' | 'completed';
  readonly loadLaunchedFeed: number;
  readonly reconcileStatus: 'pending' | 'deferred' | 'in_progress' | 'completed';
  readonly reconcileLaunchedRecFeed: number;
  readonly reconcileLaunchedDirectFeed: number;
  readonly reconcileOutRecFeed: number;
  readonly reconcileOutDirectFeed: number;
  readonly alignStalls: number;
  readonly barrierActive: boolean;
  readonly barrierRecCommit: number;
  readonly barrierRecFeed: number;
  readonly barrierFeed: number;
  /** Safety flag: tripped if a fed load ever executes against a feed version strictly behind live when barred. */
  readonly backwardsLoad: boolean;
}

/**
 * Exhaustive Layer 1 model of PR 4 fed composite record loads in a diamond
 * (`erp_book -> orders.erp -> orders`, `reconcile(orders, erp_book)`):
 * - Starts cold (`recLoadedFeed = -1`), proving `alignBarrier` refuses to pin
 *   an unloaded composite record until the initial forward-only load lands.
 * - Includes concurrent `user:mutate-own` commits advancing `recCommit`
 *   independently of `$load.erp.feed`.
 * - Forward-only fed loads (never run backwards under `alignBarrier`).
 * - Coordinated `alignBarrier` pinning `erp_book` strictly to `orders`'s
 *   already-committed `$load.erp.feed` (forward-consistent with `orders`).
 * - Content-identical no-op feed advance (`v0 -> v1` produces identical rows,
 *   advancing `loadFeeds` without creating a new commit).
 * - Recurring weak-fairness liveness across unbounded waves (no sticky latch!)
 *   under both bounded edits and continuous cyclic edits.
 */
export function fedLoadDataflowModel(
  options: FedLoadDataflowModelOptions = {},
): ModelSpec<FedLoadDataflowState, string> {
  const continuous = options.continuousEdits ?? false;
  const maxEdits = continuous ? 0 : (options.maxUserEdits ?? 2);
  const skipNoopFeedAdvanceBug = options.skipNoopFeedAdvanceBug ?? false;
  const runLoadBackwardsBug = options.runLoadBackwardsBug ?? false;

  // Cold start: composite record starts seeded (commit 0) with NO loaded external source yet (`recLoadedFeed = -1`).
  const init: FedLoadDataflowState = {
    liveFeed: 0,
    editsLeft: maxEdits,
    recCommit: 0,
    recLoadedFeed: -1,
    snapFeed: 0,
    snapRecCommit: 0,
    loadFeed: -1,
    loadStatus: 'pending',
    loadLaunchedFeed: -1,
    reconcileStatus: 'pending',
    reconcileLaunchedRecFeed: -1,
    reconcileLaunchedDirectFeed: -1,
    reconcileOutRecFeed: -1,
    reconcileOutDirectFeed: -1,
    alignStalls: 0,
    barrierActive: false,
    barrierRecCommit: -1,
    barrierRecFeed: -1,
    barrierFeed: -1,
    backwardsLoad: false,
  };

  // Version 1 produces content-identical rows to version 0 (tests no-op shortcut!)
  const contentOf = (ver: number): number => (ver === 1 ? 0 : ver);

  // Pick a fresh commit tag in continuous mode that NEVER collides with
  // `snapRecCommit` or `barrierRecCommit` (eliminating mod-3 ABA wrap).
  const bumpCommit = (s: FedLoadDataflowState): number => {
    if (!continuous) return s.recCommit + 1;
    for (const tag of [0, 1, 2]) {
      if (tag !== s.snapRecCommit && tag !== s.barrierRecCommit) return tag;
    }
    return s.recCommit;
  };

  return {
    name: `fed-load-dataflow(${continuous ? 'continuous' : `edits=${maxEdits}`}${skipNoopFeedAdvanceBug ? ',skip-noop-feed' : ''}${runLoadBackwardsBug ? ',backwards-load' : ''})`,
    maxStates: options.maxStates ?? 80_000,
    initial: [init],
    stateKey: (s) => [
      s.liveFeed, s.editsLeft, s.recCommit, s.recLoadedFeed,
      s.snapFeed, s.snapRecCommit, s.loadFeed,
      s.loadStatus, s.loadLaunchedFeed,
      s.reconcileStatus, s.reconcileLaunchedRecFeed, s.reconcileLaunchedDirectFeed,
      s.reconcileOutRecFeed, s.reconcileOutDirectFeed,
      s.alignStalls, s.barrierActive ? 1 : 0, s.barrierRecCommit, s.barrierRecFeed, s.barrierFeed,
      s.backwardsLoad ? 1 : 0,
    ].join('|'),
    actions: (s) => {
      const steps: ModelStep<FedLoadDataflowState, string>[] = [];

      // 1a. User edits `.inputs.erp_book`
      if (continuous) {
        const nextFeed = (s.liveFeed + 1) % 3;
        steps.push({
          action: `user:edit-feed(${s.liveFeed}->${nextFeed})`,
          next: { ...s, liveFeed: nextFeed },
        });
      } else if (s.editsLeft > 0) {
        const nextFeed = s.liveFeed + 1;
        steps.push({
          action: `user:edit-feed(${s.liveFeed}->${nextFeed})`,
          next: { ...s, liveFeed: nextFeed, editsLeft: s.editsLeft - 1 },
        });
      }

      // 1b. Concurrent `own` mutation on composite record (advances `recCommit`
      //     without changing `$load.erp.feed`). Bounded by `editsLeft` in
      //     bounded mode; always enabled in continuous mode.
      if (continuous) {
        const nextRecCommit = bumpCommit(s);
        if (nextRecCommit !== s.recCommit) {
          steps.push({
            action: `user:mutate-own(c=${s.recCommit}->${nextRecCommit})`,
            next: { ...s, recCommit: nextRecCommit },
          });
        }
      } else if (s.editsLeft > 0) {
        steps.push({
          action: `user:mutate-own(c=${s.recCommit}->${s.recCommit + 1})`,
          next: { ...s, recCommit: s.recCommit + 1, editsLeft: s.editsLeft - 1 },
        });
      }

      // 2. Orchestrator detects unbarred input changes & invalidates affected tasks
      //    (matching `LocalOrchestrator.handleInputChanges`: mid-wave invalidation
      //    while an affected regular task is unconverged bumps `alignStalls` and
      //    engages forward-only `alignBarrier` at threshold 2 — ONLY once
      //    `recLoadedFeed >= 0` so unloaded composites are never pinned!).
      if (!s.barrierActive && (s.snapFeed !== s.liveFeed || s.snapRecCommit !== s.recCommit || s.loadFeed !== s.recLoadedFeed)) {
        const feedChanged = s.snapFeed !== s.liveFeed;
        const recChanged = s.snapRecCommit !== s.recCommit;
        const nextLoadStatus = feedChanged && s.loadStatus === 'completed' ? 'pending' : s.loadStatus;
        const nextRecStatus = (feedChanged || recChanged) && (s.reconcileStatus === 'completed' || s.reconcileStatus === 'deferred')
          ? 'pending'
          : (s.loadFeed !== s.recLoadedFeed && s.reconcileStatus === 'deferred' ? 'pending' : s.reconcileStatus);
        const hadUnconverged = (feedChanged || recChanged) && s.reconcileStatus !== 'completed';
        const nextStalls = hadUnconverged ? Math.min(2, s.alignStalls + 1) : s.alignStalls;
        if (hadUnconverged && nextStalls >= 2 && s.recLoadedFeed >= 0) {
          steps.push({
            action: `orch:detect-and-engage-barrier(c=${s.recCommit},feed=${s.recLoadedFeed})`,
            next: {
              ...s,
              snapFeed: s.recLoadedFeed,
              snapRecCommit: s.recCommit,
              loadFeed: s.recLoadedFeed,
              loadStatus: nextLoadStatus,
              reconcileStatus: nextRecStatus === 'deferred' ? 'pending' : nextRecStatus,
              alignStalls: nextStalls,
              barrierActive: true,
              barrierRecCommit: s.recCommit,
              barrierRecFeed: s.recLoadedFeed,
              barrierFeed: s.recLoadedFeed,
            },
            fairness: ['orch'],
          });
        } else {
          steps.push({
            action: `orch:detect-changes(feed=${s.liveFeed},rec=${s.recCommit})`,
            next: {
              ...s,
              snapFeed: s.liveFeed,
              snapRecCommit: s.recCommit,
              loadFeed: s.recLoadedFeed,
              loadStatus: nextLoadStatus,
              reconcileStatus: nextRecStatus,
              alignStalls: nextStalls,
            },
            fairness: ['orch'],
          });
        }
      }

      // 3. Fed load node `orders.erp`: held back while alignBarrier is active
      //    (forward-only!), and adopts `liveFeed` directly on launch without
      //    bouncing on `root_moved` (preventing cold-start starvation).
      const loadAllowed = s.loadStatus === 'pending'
        && (!s.barrierActive || runLoadBackwardsBug);
      if (loadAllowed) {
        const targetFeed = s.barrierActive ? s.barrierFeed : s.liveFeed;
        const isBackwards = s.barrierActive && targetFeed !== s.liveFeed;
        const adoptedMove = !s.barrierActive && s.snapFeed !== targetFeed;
        const nextRecStatus = adoptedMove && (s.reconcileStatus === 'completed' || s.reconcileStatus === 'deferred')
          ? 'pending'
          : s.reconcileStatus;
        steps.push({
          action: `load:start(feed=${targetFeed})`,
          next: {
            ...s,
            snapFeed: s.barrierActive ? s.snapFeed : targetFeed,
            loadStatus: 'in_progress',
            loadLaunchedFeed: targetFeed,
            reconcileStatus: nextRecStatus,
            backwardsLoad: s.backwardsLoad || isBackwards,
          },
          fairness: ['orch', 'load'],
        });
      }

      if (s.loadStatus === 'in_progress') {
        const launched = s.loadLaunchedFeed;
        const isNoop = s.recLoadedFeed >= 0 && contentOf(launched) === contentOf(s.recLoadedFeed);
        const nextRecCommit = isNoop ? s.recCommit : bumpCommit(s);
        const nextRecLoadedFeed = isNoop && skipNoopFeedAdvanceBug ? s.recLoadedFeed : launched;
        const nextLoadFeed = s.barrierActive ? s.loadFeed : nextRecLoadedFeed;
        const nextSnapRec = s.barrierActive ? s.snapRecCommit : nextRecCommit;
        const stale = s.snapFeed !== launched;
        const nextReconcileStatus = !s.barrierActive && (s.reconcileStatus === 'deferred' || (!isNoop && s.reconcileStatus === 'completed'))
          ? 'pending'
          : s.reconcileStatus;
        steps.push({
          action: isNoop ? `load:finish-noop(feed=${launched})` : `load:finish-commit(feed=${launched},c=${nextRecCommit})`,
          next: {
            ...s,
            recCommit: nextRecCommit,
            recLoadedFeed: nextRecLoadedFeed,
            snapRecCommit: nextSnapRec,
            loadFeed: nextLoadFeed,
            loadStatus: stale ? 'pending' : 'completed',
            loadLaunchedFeed: -1,
            reconcileStatus: nextReconcileStatus,
          },
          fairness: ['load'],
        });
      }

      // 4. Diamond consumer `reconcile(orders, erp_book)`:
      // Soft-ordered behind `orders.erp` when unbarred; unblocked when `.records.orders` is pinned in alignBarrier!
      const softBlocked = !s.barrierActive && s.loadStatus !== 'completed';
      if (s.reconcileStatus === 'pending' && !softBlocked) {
        const effDirectFeed = s.barrierActive ? s.barrierFeed : s.snapFeed;
        const effRecFeed = s.barrierActive ? s.barrierRecFeed : s.loadFeed;
        if (effDirectFeed !== effRecFeed) {
          const nextStalls = Math.min(2, s.alignStalls + 1);
          if (nextStalls >= 2 && !s.barrierActive && s.recLoadedFeed >= 0) {
            steps.push({
              action: `reconcile:engage-barrier(c=${s.recCommit},feed=${s.recLoadedFeed})`,
              next: {
                ...s,
                reconcileStatus: 'pending',
                alignStalls: nextStalls,
                barrierActive: true,
                barrierRecCommit: s.recCommit,
                barrierRecFeed: s.recLoadedFeed,
                barrierFeed: s.recLoadedFeed,
                snapRecCommit: s.recCommit,
                snapFeed: s.recLoadedFeed,
                loadFeed: s.recLoadedFeed,
              },
              fairness: ['reconcile'],
            });
          } else {
            steps.push({
              action: `reconcile:defer(recFeed=${effRecFeed},directFeed=${effDirectFeed})`,
              next: {
                ...s,
                reconcileStatus: 'deferred',
                alignStalls: nextStalls,
              },
              fairness: ['reconcile'],
            });
          }
        } else {
          steps.push({
            action: `reconcile:start(feed=${effDirectFeed})`,
            next: {
              ...s,
              reconcileStatus: 'in_progress',
              reconcileLaunchedRecFeed: effRecFeed,
              reconcileLaunchedDirectFeed: effDirectFeed,
            },
            fairness: ['reconcile'],
          });
        }
      }

      if (s.reconcileStatus === 'in_progress') {
        const effDirectFeed = s.barrierActive ? s.barrierFeed : s.snapFeed;
        const effRecFeed = s.barrierActive ? s.barrierRecFeed : s.loadFeed;
        const stale = effDirectFeed !== s.reconcileLaunchedDirectFeed || effRecFeed !== s.reconcileLaunchedRecFeed;
        if (stale) {
          const nextStalls = Math.min(2, s.alignStalls + 1);
          if (nextStalls >= 2 && !s.barrierActive && s.recLoadedFeed >= 0) {
            steps.push({
              action: `reconcile:stale-engage-barrier(c=${s.recCommit},feed=${s.recLoadedFeed})`,
              next: {
                ...s,
                reconcileStatus: 'pending',
                reconcileLaunchedRecFeed: -1,
                reconcileLaunchedDirectFeed: -1,
                alignStalls: nextStalls,
                barrierActive: true,
                barrierRecCommit: s.recCommit,
                barrierRecFeed: s.recLoadedFeed,
                barrierFeed: s.recLoadedFeed,
                snapRecCommit: s.recCommit,
                snapFeed: s.recLoadedFeed,
                loadFeed: s.recLoadedFeed,
              },
              fairness: ['reconcile'],
            });
          } else {
            steps.push({
              action: 'reconcile:stale-requeue',
              next: {
                ...s,
                reconcileStatus: 'pending',
                reconcileLaunchedRecFeed: -1,
                reconcileLaunchedDirectFeed: -1,
                alignStalls: nextStalls,
              },
              fairness: ['reconcile'],
            });
          }
        } else {
          // Completed! Clear barrier if active so next wave runs forward on live feed.
          steps.push({
            action: `reconcile:complete(recFeed=${s.reconcileLaunchedRecFeed},directFeed=${s.reconcileLaunchedDirectFeed})`,
            next: {
              ...s,
              reconcileStatus: 'completed',
              reconcileOutRecFeed: s.reconcileLaunchedRecFeed,
              reconcileOutDirectFeed: s.reconcileLaunchedDirectFeed,
              reconcileLaunchedRecFeed: -1,
              reconcileLaunchedDirectFeed: -1,
              barrierActive: false,
              barrierRecCommit: -1,
              barrierRecFeed: -1,
              barrierFeed: -1,
              alignStalls: 0,
            },
            fairness: ['reconcile'],
          });
        }
      }

      return steps;
    },
    invariants: [
      {
        name: 'never-load-backwards',
        check: (s) => !s.backwardsLoad || 'fed load node executed backwards on a pinned older feed',
      },
      {
        name: 'never-reconcile-unloaded',
        check: (s) => (s.reconcileStatus !== 'completed' || s.reconcileOutRecFeed >= 0)
          ? true
          : 'reconcile completed against an unloaded composite record (recFeed=-1)',
      },
      {
        name: 'diamond-feed-consistency',
        check: (s) => (s.reconcileOutRecFeed === s.reconcileOutDirectFeed)
          ? true
          : `reconcile produced mismatched diamond output (recFeed=${s.reconcileOutRecFeed}, directFeed=${s.reconcileOutDirectFeed})`,
      },
    ],
    liveness: continuous
      ? [
        {
          name: 'fed-diamond-recurring-alignment-under-continuous-edits',
          when: (s) => s.reconcileStatus !== 'completed' || s.barrierActive,
          goal: (s) => s.reconcileStatus === 'completed' && !s.barrierActive && s.reconcileOutRecFeed >= 0,
          fairLabels: ['orch', 'load', 'reconcile'],
        },
      ]
      : [
        {
          name: 'fed-diamond-converges-to-latest-feed',
          goal: (s) =>
            s.editsLeft === 0
            && !s.barrierActive
            && s.loadStatus === 'completed'
            && s.reconcileStatus === 'completed'
            && s.reconcileOutRecFeed === s.liveFeed
            && s.reconcileOutDirectFeed === s.liveFeed,
          fairLabels: ['orch', 'load', 'reconcile'],
        },
      ],
  };
}

// =============================================================================
// Model 6: Manual Composite-Record Load Queue, Handover & GC Rooting
// =============================================================================

/** Configuration for {@link recordLoadQueueModel}. */
export interface RecordLoadQueueModelOptions {
  /** Negative control: a worker claims any queued load, not the first sent. */
  readonly skipFifoHeadCheckBug?: boolean;
  /** Negative control: loads run in the order of their ids, which their callers' clocks make. */
  readonly orderByIdBug?: boolean;
  /** Negative control: a load whose worker let its lease run out is never handed over. */
  readonly skipLeaseExpiryBug?: boolean;
  /** Negative control: such a load is ended `lost` as it is found, and its record never asked. */
  readonly lostWithoutAskingBug?: boolean;
  /** Negative control: the record is asked, and its ref not written before the load is ended `lost`. */
  readonly lostWithoutRefWriteBug?: boolean;
  /** Negative control: a worker commits without checking that it still holds the load. */
  readonly skipLeaseCheckBug?: boolean;
  /** Negative control: a worker ends a load it no longer holds. */
  readonly skipOwnerFencingBug?: boolean;
  /** Negative control: omit `gcScanLoadRoots` during honest two-sweep GC. */
  readonly skipGcLoadRootsBug?: boolean;
  /** How many times across the trace a worker is killed, stalls past its lease or loses the answer to its commit (default `2`). */
  readonly maxCrashes?: number;
  /** Hard state cap (default `200_000`). */
  readonly maxStates?: number;
}

type QueueJobStatus = 'not_sent' | 'queued' | 'running' | 'committed' | 'cancelled' | 'lost';

interface QueueJobState {
  readonly status: QueueJobStatus;
  readonly owner: 0 | 1 | 2;
  readonly leaseExpired: boolean;
  readonly cancelRequested: boolean;
  readonly deliveryAlive: boolean;
  readonly deliveryMarked: boolean;
}

/**
 * Where a worker is with the load it was given:
 *
 * - `running`: it runs the load, and has read no ref it would write over;
 * - `read`: it has read the ref, and checks next that it holds the load;
 * - `checked`: it held the load after that read, and writes the ref next;
 * - `asking`: it cannot say how the load ended, and reads the ref next;
 * - `asked`: the ref did not name the load, and it writes the ref next;
 * - `landed` and `gone`: the load landed, or never will; it ends it next.
 */
type QueueWorkerPhase = 'idle' | 'running' | 'read' | 'checked' | 'asking' | 'asked' | 'landed' | 'gone';

interface QueueWorkerState {
  readonly phase: QueueWorkerPhase;
  /** The load it believes it holds, by the order it was sent in; -1 when idle. */
  readonly job: -1 | 0 | 1;
  /** Whether the ref is as the worker read it: its write lands only then. */
  readonly fresh: boolean;
}

interface RecordLoadQueueState {
  /** The loads, in the order they were sent. */
  readonly jobs: readonly [QueueJobState, QueueJobState];
  /** Each load's id, as their order: a caller's clock may give the second sent the older. */
  readonly ids: readonly [number, number];
  readonly workers: readonly [QueueWorkerState, QueueWorkerState];
  /** The load the record's ref names (`$load.<source>.loadId`), -1 for none. */
  readonly named: -1 | 0 | 1;
  /** The loads whose commits landed, in the order they did. */
  readonly landed: readonly number[];
  readonly crashesLeft: number;
  readonly cancelsLeft: number;
  /** A worker ended a load it did not hold. */
  readonly staleFinish: boolean;
}

/**
 * Exhaustive safety & weak-fairness liveness model of a source's manual loads,
 * from their queue to their record (`RecordLoadStore` + `planFifoClaim` +
 * `recordLoad` + `recordLoadSettle` + `gcScanLoadRoots`). A commit is three
 * steps: the ref is read, the lease is checked, and the ref is written if no one
 * has written it since. The commit and the job's end are two writes. A worker
 * may be killed, or stall past its lease, before any of them, and may never
 * hear that its commit landed.
 *
 * - **Safety**:
 *   1. `single-active-holder`: at most one load is `running` per `(record, source)`.
 *   2. `lands-in-the-order-sent`: commits land in the order the loads were sent, whatever their ids.
 *   3. `lands-once`: no load's commit lands twice.
 *   4. `ends-as-the-record-says`: a load that landed is never reported `lost` or `cancelled`, and one reported so never lands.
 *   5. `only-its-holder-ends-a-load`: a worker whose load was handed over does not end it.
 *   6. `gc-preserves-queued-deliveries`: every `queued` or `running` load's delivery stays alive under honest two-sweep GC.
 * - **Liveness (Tarjan SCC under weak fairness)**:
 *   - `queue-drains-under-crashes`: every load sent eventually ends (`committed | cancelled | lost`).
 */
export function recordLoadQueueModel(options: RecordLoadQueueModelOptions = {}): ModelSpec<RecordLoadQueueState, string> {
  const idle: QueueWorkerState = { phase: 'idle', job: -1, fresh: false };
  const emptyJob: QueueJobState = {
    status: 'not_sent', owner: 0, leaseExpired: false, cancelRequested: false, deliveryAlive: false, deliveryMarked: false,
  };
  const initial = ([[0, 1], [1, 0]] as const).map((ids): RecordLoadQueueState => ({
    jobs: [emptyJob, emptyJob],
    ids,
    workers: [idle, idle],
    named: -1,
    landed: [],
    crashesLeft: options.maxCrashes ?? 2,
    cancelsLeft: 1,
    staleFinish: false,
  }));

  const withJob = (s: RecordLoadQueueState, job: 0 | 1, next: Partial<QueueJobState>): RecordLoadQueueState => {
    const changed = { ...s.jobs[job], ...next };
    return { ...s, jobs: job === 0 ? [changed, s.jobs[1]] : [s.jobs[0], changed] };
  };
  const withWorker = (s: RecordLoadQueueState, worker: 0 | 1, next: QueueWorkerState): RecordLoadQueueState =>
    ({ ...s, workers: worker === 0 ? [next, s.workers[1]] : [s.workers[0], next] });
  /** The ref, written: no worker's read of it is the latest any more. */
  const refWritten = (s: RecordLoadQueueState): RecordLoadQueueState =>
    ({ ...s, workers: [{ ...s.workers[0], fresh: false }, { ...s.workers[1], fresh: false }] });

  const isTerminal = (st: QueueJobStatus): boolean => st === 'committed' || st === 'cancelled' || st === 'lost';
  const isRooted = (job: QueueJobState): boolean =>
    job.status === 'committed' || (options.skipGcLoadRootsBug !== true && (job.status === 'queued' || job.status === 'running'));

  return {
    name: 'record-load-fifo-queue',
    maxStates: options.maxStates ?? 200_000,
    initial,
    stateKey: (s) =>
      `${s.jobs.map((j) => `${j.status}/${j.owner}/${j.leaseExpired ? 1 : 0}${j.cancelRequested ? 1 : 0}${j.deliveryAlive ? 1 : 0}${j.deliveryMarked ? 1 : 0}`).join('|')}` +
      `:i${s.ids.join('')}:w${s.workers.map((w) => `${w.phase}${w.job}${w.fresh ? 'F' : ''}`).join(',')}` +
      `:n${s.named}:l${s.landed.join(',')}:r${s.crashesLeft}:x${s.cancelsLeft}:s${s.staleFinish ? 1 : 0}`,
    actions(s) {
      const steps: ModelStep<RecordLoadQueueState, string>[] = [];

      // 1. The loads are sent one after the other, each touching its delivery's reachability.
      const next = s.jobs.findIndex((job) => job.status === 'not_sent');
      if (next !== -1) {
        steps.push({
          action: `send(${next})`,
          next: withJob(s, next as 0 | 1, { status: 'queued', deliveryAlive: true }),
          fairness: ['send'],
        });
      }

      // 2. Cancel a queued load at once, or ask a running one's worker to.
      if (s.cancelsLeft > 0) {
        for (const job of [0, 1] as const) {
          if (s.jobs[job].status === 'queued') {
            steps.push({ action: `cancel-queued(${job})`, next: { ...withJob(s, job, { status: 'cancelled' }), cancelsLeft: s.cancelsLeft - 1 } });
          } else if (s.jobs[job].status === 'running' && !s.jobs[job].cancelRequested) {
            steps.push({ action: `request-cancel(${job})`, next: { ...withJob(s, job, { cancelRequested: true }), cancelsLeft: s.cancelsLeft - 1 } });
          }
        }
      }

      for (const w of [0, 1] as const) {
        const owner = (w + 1) as 1 | 2;
        const worker = s.workers[w];
        const push = (action: string, to: RecordLoadQueueState): void => {
          steps.push({ action: `w${owner}:${action}`, next: to, fairness: [`worker${owner}`, 'worker'] });
        };

        // 3. An idle worker claims (`planFifoClaim`): the running load whose lease has run out, or the first sent of the queued.
        if (worker.phase === 'idle') {
          const running = ([0, 1] as const).find((job) => s.jobs[job].status === 'running');
          if (running !== undefined) {
            if (!s.jobs[running].leaseExpired || options.skipLeaseExpiryBug === true) continue;
            if (options.lostWithoutAskingBug === true) push(`reap-lost(${running})`, withJob(s, running, { status: 'lost', owner: 0, leaseExpired: false }));
            else push(`take-over(${running})`, withWorker(withJob(s, running, { owner, leaseExpired: false }), w, { phase: 'asking', job: running, fresh: false }));
            continue;
          }
          const queued = ([0, 1] as const).filter((job) => s.jobs[job].status === 'queued');
          if (options.orderByIdBug === true) queued.sort((a, b) => s.ids[a] - s.ids[b]);
          for (const job of options.skipFifoHeadCheckBug === true ? queued : queued.slice(0, 1)) {
            push(`claim(${job})`, withWorker(withJob(s, job, { status: 'running', owner }), w, { phase: 'running', job, fresh: false }));
          }
          continue;
        }

        const job = worker.job as 0 | 1;
        const held = s.jobs[job].status === 'running' && s.jobs[job].owner === owner;
        const at = (phase: QueueWorkerPhase, fresh = false): QueueWorkerState => ({ phase, job, fresh });
        /** The worker ends the load, if the store finds it holds it. */
        const end = (action: string, status: QueueJobStatus): void => {
          const ended = held || options.skipOwnerFencingBug === true
            ? { ...withJob(s, job, { status, owner: 0, leaseExpired: false }), staleFinish: s.staleFinish || !held }
            : s;
          push(ended === s ? `refused-${action}(${job})` : `${action}(${job})`, withWorker(ended, w, idle));
        };

        // 4. The worker is killed before its next step, or stalls past its lease and goes on.
        if (s.crashesLeft > 0) {
          const expired = held ? withJob(s, job, { leaseExpired: true }) : s;
          steps.push({ action: `w${owner}:killed(${worker.phase},${job})`, next: { ...withWorker(expired, w, idle), crashesLeft: s.crashesLeft - 1 } });
          if (held && !s.jobs[job].leaseExpired) {
            steps.push({ action: `w${owner}:stalls(${worker.phase},${job})`, next: { ...expired, crashesLeft: s.crashesLeft - 1 } });
          }
        }

        switch (worker.phase) {
          case 'running':
            push(`read-ref(${job})`, withWorker(s, w, at('read', true)));
            break;
          case 'read':
            // `beforeCommit`: a heartbeat, which renews the lease of a load the worker still holds
            if (!held && options.skipLeaseCheckBug !== true) push(`fenced(${job})`, withWorker(s, w, idle));
            else if (held && s.jobs[job].cancelRequested) end('finish-cancelled', 'cancelled');
            else push(`check-lease(${job})`, withWorker(held ? withJob(s, job, { leaseExpired: false }) : s, w, at('checked', worker.fresh)));
            break;
          case 'checked':
            if (!worker.fresh) {
              push(`commit-beaten(${job})`, withWorker(s, w, at('running')));
              break;
            }
            {
              const landed: RecordLoadQueueState = { ...refWritten(s), named: job, landed: [...s.landed, job] };
              push(`commit(${job})`, withWorker(landed, w, at('landed')));
              if (s.crashesLeft > 0) {
                steps.push({ action: `w${owner}:commit-unanswered(${job})`, next: { ...withWorker(landed, w, at('asking')), crashesLeft: s.crashesLeft - 1 } });
              }
            }
            break;
          case 'asking':
            push(`ask-record(${job})`, withWorker(s, w, s.named === job ? at('landed') : at('asked', true)));
            break;
          case 'asked':
            if (options.lostWithoutRefWriteBug === true) push(`skip-ref-write(${job})`, withWorker(s, w, at('gone')));
            else if (worker.fresh) push(`write-ref(${job})`, withWorker(refWritten(s), w, at('gone')));
            else push(`write-ref-beaten(${job})`, withWorker(s, w, at('asking')));
            break;
          case 'landed':
            end('finish-committed', 'committed');
            break;
          case 'gone':
            end('finish-lost', 'lost');
            break;
        }
      }

      // 5. Honest two-sweep GC: sweep 1 marks unrooted deliveries; sweep 2 deletes
      //    any marked delivery unconditionally (re-rooting clears `deliveryMarked`).
      const swept = (job: QueueJobState): QueueJobState => (job.deliveryAlive && job.deliveryMarked ? { ...job, deliveryAlive: false, deliveryMarked: false } : job);
      const marked = (job: QueueJobState): QueueJobState => (job.deliveryAlive && !isRooted(job) ? { ...job, deliveryMarked: true } : job);
      if (s.jobs.some((j) => j.deliveryAlive && !j.deliveryMarked && !isRooted(j))) {
        steps.push({ action: 'gc:mark-unreachable', next: { ...s, jobs: [marked(s.jobs[0]), marked(s.jobs[1])] } });
      }
      if (s.jobs.some((j) => j.deliveryAlive && j.deliveryMarked)) {
        steps.push({ action: 'gc:sweep-marked', next: { ...s, jobs: [swept(s.jobs[0]), swept(s.jobs[1])] } });
      }

      return steps;
    },
    invariants: [
      {
        name: 'single-active-holder',
        check: (s) => {
          const running = s.jobs.filter((j) => j.status === 'running').length;
          return running <= 1 ? true : `expected at most 1 running load, found ${running}`;
        },
      },
      {
        name: 'lands-in-the-order-sent',
        check: (s) => {
          if (s.landed.some((job, i) => i > 0 && job < s.landed[i - 1]!)) return `commits landed out of order: [${s.landed.join(', ')}]`;
          return s.landed.includes(1) && s.jobs[0].status === 'queued' ? 'load 1 landed while load 0, sent before it, was still queued' : true;
        },
      },
      {
        name: 'lands-once',
        check: (s) => s.landed.every((job, i) => s.landed.indexOf(job) === i) || `a load landed twice: [${s.landed.join(', ')}]`,
      },
      {
        name: 'ends-as-the-record-says',
        check: (s) => {
          for (const [i, { status }] of s.jobs.entries()) {
            const landed = s.landed.includes(i);
            if (landed && (status === 'lost' || status === 'cancelled')) return `load ${i} landed, and is reported ${status}`;
            if (!landed && status === 'committed') return `load ${i} is reported committed, and never landed`;
          }
          return true;
        },
      },
      {
        name: 'only-its-holder-ends-a-load',
        check: (s) => !s.staleFinish || 'a worker ended a load another had taken over',
      },
      {
        name: 'gc-preserves-queued-deliveries',
        check: (s) => {
          for (const [i, j] of s.jobs.entries()) {
            if ((j.status === 'queued' || j.status === 'running') && !j.deliveryAlive) return `GC collected live delivery of ${j.status} load ${i}`;
          }
          return true;
        },
      },
    ],
    liveness: [
      {
        name: 'queue-drains-under-crashes',
        goal: (s) => isTerminal(s.jobs[0].status) && isTerminal(s.jobs[1].status),
        fairLabels: ['send', 'worker'],
      },
    ],
  };
}
