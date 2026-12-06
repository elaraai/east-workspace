/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Layer 1 formal verification: exhaustive explicit-state BFS safety and
 * Tarjan SCC weak-fairness liveness model checker, plus reusable state-machine
 * models of e3's core concurrency protocols (record CAS + GC + idempotency,
 * global 4-level lock hierarchy, and forward-only reactive dataflow).
 *
 * @remarks
 * Every verification run explores the full reachable state graph up to
 * `maxStates`. Hitting `maxStates` is an explicit verification failure
 * (`kind: 'state_cap'`), never a silent pass.
 *
 * @packageDocumentation
 */

import { compareFor, StringType } from '@elaraai/east';

const compareStrings = compareFor(StringType);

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
 * A temporal liveness property (`when ~> goal`) checked under weak fairness.
 *
 * @remarks
 * Holds iff from every reachable state where `when(state)` holds (or from all
 * initial states when `when` is omitted), every weakly-fair maximal execution
 * eventually reaches a state where `goal(state)` holds.
 */
export interface ModelLiveness<S> {
  /** Short name shown in counterexample reports. */
  readonly name: string;
  /** Trigger predicate; defaults to `() => true` (every reachable state). */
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
  /** Initial states to seed BFS exploration. */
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

/**
 * Deterministic canonical string serialization for plain JSON-like state
 * tuples, maps, sets, bigints, and objects with sorted keys.
 *
 * @param value - Value to serialize canonically
 * @returns Deterministic canonical key string
 */
export function canonicalStateKey(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  const t = typeof value;
  if (t === 'boolean' || t === 'number') return String(value);
  if (t === 'bigint') return `${value.toString()}n`;
  if (t === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalStateKey(item)).join(',')}]`;
  }
  if (value instanceof Set) {
    const items = [...value].map((item) => canonicalStateKey(item)).sort(compareStrings);
    return `Set{${items.join(',')}}`;
  }
  if (value instanceof Map) {
    const entries = [...value.entries()]
      .map(([k, v]) => [canonicalStateKey(k), canonicalStateKey(v)] as const)
      .sort(([a], [b]) => compareStrings(a, b));
    return `Map{${entries.map(([k, v]) => `${k}=>${v}`).join(',')}}`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort(compareStrings);
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStateKey(record[k])}`).join(',')}}`;
}

/**
 * Fast 128-bit FNV-1a digest of a canonical UTF-8 string, formatted as 32
 * lowercase hex digits. Useful for compact state keys on large state models.
 *
 * @param text - Canonical string representation
 * @returns 32-character lowercase hex digest
 */
export function fnv1a128Hex(text: string): string {
  const bytes = new TextEncoder().encode(text);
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

/**
 * Exhaustively verifies safety invariants (via BFS) and optional weak-fairness
 * liveness properties (via iterative Tarjan SCC decomposition) over a model.
 *
 * @param spec - Finite-state model specification
 * @returns Verification result including state/transition counts and any minimal counterexample
 */
export function modelCheck<S, A>(spec: ModelSpec<S, A>): ModelCheckResult<S, A> {
  const maxStates = spec.maxStates ?? DEFAULT_MAX_STATES;
  const needGraph = (spec.liveness?.length ?? 0) > 0;

  const states: S[] = [];
  const stateIds = new Map<string, number>();
  const parentIndex: number[] = [];
  const parentAction: Array<A | undefined> = [];
  const initialIndex: number[] = [];
  const adjacency: Array<InternalEdge<A>[]> = [];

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
    initialIndex.push(id);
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
        initialIndex.push(initialIndex[from]!);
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
      const violation = checkLiveness(prop, states, adjacency, observedLabels, traceTo);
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
 * Checks one weak-fairness liveness property `when ~> goal` using BFS
 * reachability in `!goal` followed by iterative Tarjan SCC decomposition.
 */
function checkLiveness<S, A>(
  prop: ModelLiveness<S>,
  states: readonly S[],
  adjacency: readonly (readonly InternalEdge<A>[])[],
  observedLabels: ReadonlySet<string>,
  traceTo: (idx: number) => { initial: S; trace: TraceStep<S, A>[] },
): ModelViolation<S, A> | null {
  const n = states.length;
  const isGoal = new Uint8Array(n);
  const triggerNodes: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = states[i]!;
    if (prop.goal(s)) {
      isGoal[i] = 1;
    } else if (prop.when === undefined || prop.when(s)) {
      triggerNodes.push(i);
    }
  }
  if (triggerNodes.length === 0) return null;

  // BFS strictly inside `!goal` from every trigger node to build shortest
  // trigger -> u paths while staying inside `!goal`.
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
    const mustTraverse: Array<{ from: number; edge: InternalEdge<A> }> = [];
    for (const label of fairLabels) {
      const enabledEverywhere = scc.every((u) => isEnabled(u, label));
      if (!enabledEverywhere) continue;
      if (!internalLabels.has(label)) {
        isFair = false;
        break;
      }
      mustTraverse.push(witnessingEdges.get(label)!);
    }

    if (!isFair) continue;

    // Construct an explicit weakly-fair lasso:
    // prefix: initial -> ... -> trigger -> ... -> cycleStart
    // cycle:  closed walk in `scc` traversing every required fair edge (and >= 1 edge).
    const start = scc[0]!;
    const { initial, trace: prefix, triggerIndex } = buildPrefixTo(start, states, subParent, subAction, subTriggerRoot, traceTo);
    const cycle = buildWitnessCycle(start, members, mustTraverse, states, adjacency);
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

      let pushedChild = false;
      while (frame.edgePos < out.length) {
        const edge = out[frame.edgePos++]!;
        const v = edge.to;
        if (inSubgraph[v] === 0) continue;
        if (index[v]! < 0) {
          index[v] = nextIndex;
          lowlink[v] = nextIndex;
          nextIndex++;
          tarjanStack.push(v);
          onStack[v] = 1;
          callStack.push({ node: v, edgePos: 0 });
          pushedChild = true;
          break;
        }
        if (onStack[v] === 1 && index[v]! < lowlink[u]!) {
          lowlink[u] = index[v]!;
        }
      }

      if (pushedChild) continue;
      callStack.pop();
      if (callStack.length > 0) {
        const parent = callStack[callStack.length - 1]!.node;
        if (lowlink[u]! < lowlink[parent]!) lowlink[parent] = lowlink[u]!;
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

  return result;
}

/** Builds a shortest prefix `initial -> ... -> trigger -> ... -> target` staying in `!goal` after `trigger`. */
function buildPrefixTo<S, A>(
  target: number,
  states: readonly S[],
  subParent: Int32Array,
  subAction: readonly (A | undefined)[],
  subTriggerRoot: Int32Array,
  traceTo: (idx: number) => { initial: S; trace: TraceStep<S, A>[] },
): { initial: S; trace: TraceStep<S, A>[]; triggerIndex: number } {
  const trigger = subTriggerRoot[target]!;
  const { initial, trace: toTrigger } = traceTo(trigger);
  const triggerIndex = toTrigger.length;
  const suffix: TraceStep<S, A>[] = [];
  let cur = target;
  while (cur !== trigger && subParent[cur]! >= 0) {
    suffix.push({ action: subAction[cur]!, state: states[cur]! });
    cur = subParent[cur]!;
  }
  suffix.reverse();
  return { initial, trace: [...toTrigger, ...suffix], triggerIndex };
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

/** Shortest path inside `members` from `from` to `to` (allowing empty path when `from === to` and `nonEmpty === false`). */
function shortestPathIn<S, A>(
  from: number,
  to: number,
  members: ReadonlySet<number>,
  states: readonly S[],
  adjacency: readonly (readonly InternalEdge<A>[])[],
  nonEmpty: boolean,
): TraceStep<S, A>[] {
  if (!nonEmpty && from === to) return [];
  const prevNode = new Map<number, number>();
  const prevAction = new Map<number, A>();
  const queue: number[] = [];

  for (const edge of adjacency[from]!) {
    if (!members.has(edge.to)) continue;
    if (edge.to === to) {
      return [{ action: edge.action, state: states[to]! }];
    }
    if (!prevNode.has(edge.to)) {
      prevNode.set(edge.to, from);
      prevAction.set(edge.to, edge.action);
      queue.push(edge.to);
    }
  }

  for (let head = 0; head < queue.length; head++) {
    const u = queue[head]!;
    for (const edge of adjacency[u]!) {
      if (!members.has(edge.to)) continue;
      if (edge.to === to) {
        const steps: TraceStep<S, A>[] = [{ action: edge.action, state: states[to]! }];
        let cur = u;
        while (cur !== from) {
          steps.push({ action: prevAction.get(cur)!, state: states[cur]! });
          cur = prevNode.get(cur)!;
        }
        steps.reverse();
        return steps;
      }
      if (!prevNode.has(edge.to)) {
        prevNode.set(edge.to, u);
        prevAction.set(edge.to, edge.action);
        queue.push(edge.to);
      }
    }
  }
  throw new Error('SCC internal path unreachable');
}

/** Constructs a closed walk inside `members` starting and ending at `start` traversing all `mustTraverse` edges. */
function buildWitnessCycle<S, A>(
  start: number,
  members: ReadonlySet<number>,
  mustTraverse: readonly { readonly from: number; readonly edge: InternalEdge<A> }[],
  states: readonly S[],
  adjacency: readonly (readonly InternalEdge<A>[])[],
): TraceStep<S, A>[] {
  if (mustTraverse.length === 0) {
    return shortestPathIn(start, start, members, states, adjacency, true);
  }
  const cycle: TraceStep<S, A>[] = [];
  let cur = start;
  for (const req of mustTraverse) {
    cycle.push(...shortestPathIn(cur, req.from, members, states, adjacency, false));
    cycle.push({ action: req.edge.action, state: states[req.edge.to]! });
    cur = req.edge.to;
  }
  cycle.push(...shortestPathIn(cur, start, members, states, adjacency, false));
  if (cycle.length === 0) {
    return shortestPathIn(start, start, members, states, adjacency, true);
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
 * Runs {@link modelCheck} and throws an Error with the formatted minimal
 * counterexample if any invariant, liveness property, or state cap fails.
 *
 * @param spec - Finite-state model specification
 * @returns Passing {@link ModelCheckResult}
 * @throws {Error} With formatted minimal counterexample on failure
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

/** Options for {@link lockHierarchyModel}. */
export interface LockHierarchyModelOptions {
  /**
   * Lock acquisition discipline to verify:
   * - `'strict-4-level'`: L1 (`TASKS_LOCK`) -> L2 (sorted workspace locks) -> L3 (`ws#dataflow`) -> L4 (`ws~state`)
   * - `'legacy-l2-before-l1'`: reproduces the pre-fix L2->L1 inversion where an operation takes a workspace lock before `TASKS_LOCK`
   * - `'legacy-unsorted-copy'`: reproduces unsorted two-workspace locking in `workspaceCopy(a, b)` vs `workspaceCopy(b, a)`
   */
  readonly discipline: 'strict-4-level' | 'legacy-l2-before-l1' | 'legacy-unsorted-copy';
  /** Maximum states allowed (default 50,000). */
  readonly maxStates?: number;
}

type LockResource = 'TASKS' | 'wsA' | 'wsB' | 'wsA#df';
type LockMode = 'shared' | 'exclusive';

interface LockRequirement {
  readonly resource: LockResource;
  readonly mode: LockMode;
}

interface LockOpDef {
  readonly id: string;
  readonly steps: readonly LockRequirement[];
}

interface LockModelState {
  /** Program counter per operation: 0..steps.length = acquiring step `pc`, steps.length = running/releasing, steps.length + 1 = done. */
  readonly pc: readonly number[];
  /** Exclusive owner op index per resource, or -1 if none. */
  readonly exclusive: Readonly<Record<LockResource, number>>;
  /** Shared holder op indices per resource (sorted). */
  readonly shared: Readonly<Record<LockResource, readonly number[]>>;
}

/**
 * Exhaustive formal model of e3's multi-level lock acquisition protocol across
 * `gc`, `deploy`, `copy`, `dataflow`, and `mutate`.
 *
 * @remarks
 * Verifies mutual exclusion (safety), deadlock freedom, and weak-fairness
 * progress (every operation eventually completes) under `'strict-4-level'`,
 * and reproduces real pre-existing lock-inversion deadlocks under the legacy
 * modes.
 *
 * @param options - Lock acquisition discipline to check
 * @returns Model specification ready for {@link modelCheck} / {@link assertModelHolds}
 */
export function lockHierarchyModel(options: LockHierarchyModelOptions): ModelSpec<LockModelState, string> {
  const ops: readonly LockOpDef[] = (() => {
    if (options.discipline === 'legacy-l2-before-l1') {
      return [
        // GC holds TASKS_LOCK (L1 exclusive), then touches workspace lock (L2 exclusive)
        { id: 'gc', steps: [{ resource: 'TASKS', mode: 'exclusive' }, { resource: 'wsA', mode: 'exclusive' }] },
        // Legacy deploy/dataflow taking wsA (L2) before TASKS (L1)
        { id: 'deployA', steps: [{ resource: 'wsA', mode: 'exclusive' }, { resource: 'TASKS', mode: 'shared' }] },
      ];
    }
    if (options.discipline === 'legacy-unsorted-copy') {
      return [
        // Copy A -> B takes wsA then wsB
        { id: 'copyAB', steps: [{ resource: 'TASKS', mode: 'shared' }, { resource: 'wsA', mode: 'shared' }, { resource: 'wsB', mode: 'exclusive' }] },
        // Copy B -> A takes wsB then wsA (unsorted!)
        { id: 'copyBA', steps: [{ resource: 'TASKS', mode: 'shared' }, { resource: 'wsB', mode: 'shared' }, { resource: 'wsA', mode: 'exclusive' }] },
      ];
    }
    // Strict 4-level hierarchy:
    // L1: TASKS -> L2: compareFor(StringType)-sorted workspaces (wsA before wsB) -> L3: ws#df
    return [
      { id: 'gc', steps: [{ resource: 'TASKS', mode: 'exclusive' }] },
      { id: 'copyAB', steps: [{ resource: 'TASKS', mode: 'shared' }, { resource: 'wsA', mode: 'shared' }, { resource: 'wsB', mode: 'exclusive' }] },
      { id: 'copyBA', steps: [{ resource: 'TASKS', mode: 'shared' }, { resource: 'wsA', mode: 'exclusive' }, { resource: 'wsB', mode: 'shared' }] },
      { id: 'dataflowA', steps: [{ resource: 'TASKS', mode: 'shared' }, { resource: 'wsA', mode: 'shared' }, { resource: 'wsA#df', mode: 'exclusive' }] },
      { id: 'mutateA', steps: [{ resource: 'TASKS', mode: 'shared' }, { resource: 'wsA', mode: 'shared' }] },
    ];
  })();

  const resources: readonly LockResource[] = ['TASKS', 'wsA', 'wsB', 'wsA#df'];

  const canAcquire = (s: LockModelState, req: LockRequirement): boolean => {
    if (s.exclusive[req.resource] !== -1) return false;
    if (req.mode === 'exclusive' && s.shared[req.resource].length > 0) return false;
    return true;
  };

  const acquire = (s: LockModelState, opIdx: number, req: LockRequirement): LockModelState => {
    const nextPc = [...s.pc];
    nextPc[opIdx] = nextPc[opIdx]! + 1;
    if (req.mode === 'exclusive') {
      return {
        pc: nextPc,
        exclusive: { ...s.exclusive, [req.resource]: opIdx },
        shared: s.shared,
      };
    }
    const nextShared = [...s.shared[req.resource], opIdx].sort((a, b) => a - b);
    return {
      pc: nextPc,
      exclusive: s.exclusive,
      shared: { ...s.shared, [req.resource]: nextShared },
    };
  };

  const releaseAll = (s: LockModelState, opIdx: number): LockModelState => {
    const nextPc = [...s.pc];
    nextPc[opIdx] = ops[opIdx]!.steps.length + 1;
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
    exclusive: { TASKS: -1, wsA: -1, wsB: -1, 'wsA#df': -1 },
    shared: { TASKS: [], wsA: [], wsB: [], 'wsA#df': [] },
  };

  const allDone = (s: LockModelState): boolean => s.pc.every((p, i) => p === ops[i]!.steps.length + 1);

  return {
    name: `lock-hierarchy(${options.discipline})`,
    initial: [initial],
    maxStates: options.maxStates ?? 50_000,
    stateKey: (s) => `${s.pc.join(',')}|${resources.map((r) => `${s.exclusive[r]}:${s.shared[r].join('.')}`).join(';')}`,
    actions: (s) => {
      const steps: ModelStep<LockModelState, string>[] = [];
      for (let i = 0; i < ops.length; i++) {
        const op = ops[i]!;
        const pc = s.pc[i]!;
        if (pc < op.steps.length) {
          const req = op.steps[pc]!;
          if (canAcquire(s, req)) {
            steps.push({
              action: `${op.id}:acq(${req.resource},${req.mode})`,
              next: acquire(s, i, req),
              fairness: [op.id],
            });
          }
        } else if (pc === op.steps.length) {
          steps.push({
            action: `${op.id}:release`,
            next: releaseAll(s, i),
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
        name: 'no-deadlock',
        check: (s) => {
          if (allDone(s)) return true;
          for (let i = 0; i < ops.length; i++) {
            const pc = s.pc[i]!;
            if (pc === ops[i]!.steps.length) return true;
            if (pc < ops[i]!.steps.length && canAcquire(s, ops[i]!.steps[pc]!)) return true;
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
   * When `true` (default), `$restore` runs `touchReachable` before swinging the
   * ref (matching production `records.ts`). When `false`, simulates omitting
   * `touchReachable` so the model checker proves concurrent retention-window GC
   * can leave a dangling object reference.
   */
  readonly touchOnRestore?: boolean;
  /** Maximum states allowed (default 60,000). */
  readonly maxStates?: number;
}

type WriterPhase = 'idle' | 'read' | 'wrote_obj' | 'done';
type RestorePhase = 'idle' | 'touched' | 'done';
type GcPhase = 'idle' | 'marked' | 'noted';

type UnreachableNote = 'fresh' | 'expired';

interface RecordGcModelState {
  /** Current ref state object id (0 = genesis, 1 = w1, 2 = w2). */
  readonly refObj: number;
  /** Monotonic ref revision counter for CAS. */
  readonly rev: number;
  /** Set of committed idempotency keys remembered on the ref. */
  readonly idemKeys: readonly string[];
  /** Count of times key `'K1'` actually mutated the logical record value. */
  readonly k1AppliedCount: number;
  /** Set of object ids currently alive in the object store. */
  readonly objects: readonly number[];
  /** Unreachable notes per object id (`'fresh'` inside retention window, `'expired'` eligible for conditional delete). */
  readonly notes: Readonly<Record<number, UnreachableNote>>;
  /** Writer 1 (keyed `'K1'` — may retry after ambiguous timeout). */
  readonly w1Phase: WriterPhase;
  readonly w1BaseRev: number;
  readonly w1Obj: number;
  readonly w1RetriesLeft: number;
  /** Writer 2 (independent writer, unkeyed). */
  readonly w2Phase: WriterPhase;
  readonly w2BaseRev: number;
  readonly w2Obj: number;
  /** Restore of archived backup object `0` (genesis) after it became unreachable via compaction. */
  readonly restorePhase: RestorePhase;
  /** Concurrent GC sweep phase + snapshot of marked reachable set. */
  readonly gcPhase: GcPhase;
  readonly gcMarked: readonly number[];
}

/**
 * Exhaustive formal model of record CAS mutation, keyed idempotency under
 * ambiguous-write retries, `$compact`, `$restore`, and concurrent two-sweep
 * retention-window GC (`mark -> note -> retention window -> sweep`).
 *
 * @param options - Toggle `touchOnRestore` to verify safety vs negative control
 * @returns Model specification ready for {@link modelCheck} / {@link assertModelHolds}
 */
export function recordCommitGcModel(options: RecordCommitGcModelOptions = {}): ModelSpec<RecordGcModelState, string> {
  const touchOnRestore = options.touchOnRestore ?? true;

  const sortedUnique = (arr: readonly number[]): readonly number[] => [...new Set(arr)].sort((a, b) => a - b);
  const withoutNote = (notes: Readonly<Record<number, UnreachableNote>>, id: number): Readonly<Record<number, UnreachableNote>> => {
    if (!(id in notes)) return notes;
    const next = { ...notes };
    delete next[id];
    return next;
  };
  const notesKey = (notes: Readonly<Record<number, UnreachableNote>>): string =>
    Object.keys(notes).map(Number).sort((a, b) => a - b).map((id) => `${id}:${notes[id]}`).join('.');

  const initial: RecordGcModelState = {
    refObj: 0,
    rev: 0,
    idemKeys: [],
    k1AppliedCount: 0,
    objects: [0],
    notes: {},
    w1Phase: 'idle',
    w1BaseRev: 0,
    w1Obj: 1,
    w1RetriesLeft: 1,
    w2Phase: 'idle',
    w2BaseRev: 0,
    w2Obj: 2,
    restorePhase: 'idle',
    gcPhase: 'idle',
    gcMarked: [],
  };

  return {
    name: `record-commit-gc(touchOnRestore=${String(touchOnRestore)})`,
    initial: [initial],
    maxStates: options.maxStates ?? 60_000,
    stateKey: (s) => [
      s.refObj, s.rev, s.idemKeys.join('.'), s.k1AppliedCount,
      s.objects.join('.'), notesKey(s.notes),
      s.w1Phase, s.w1BaseRev, s.w1RetriesLeft,
      s.w2Phase, s.w2BaseRev,
      s.restorePhase, s.gcPhase, s.gcMarked.join('.'),
    ].join('|'),
    actions: (s) => {
      const steps: ModelStep<RecordGcModelState, string>[] = [];

      // Writer 1 (idempotency key 'K1'): read -> writeObj -> writeIf (or ambiguous timeout + retry)
      if (s.w1Phase === 'idle') {
        if (s.idemKeys.includes('K1')) {
          steps.push({
            action: 'w1:idem-hit',
            next: { ...s, w1Phase: 'done' },
            fairness: ['w1'],
          });
        } else {
          steps.push({
            action: 'w1:read',
            next: { ...s, w1Phase: 'read', w1BaseRev: s.rev },
            fairness: ['w1'],
          });
        }
      } else if (s.w1Phase === 'read') {
        // Writing object 1 clears any unreachable note on 1
        steps.push({
          action: 'w1:write-obj',
          next: {
            ...s,
            w1Phase: 'wrote_obj',
            objects: sortedUnique([...s.objects, s.w1Obj]),
            notes: withoutNote(s.notes, s.w1Obj),
          },
          fairness: ['w1'],
        });
      } else if (s.w1Phase === 'wrote_obj') {
        if (s.rev === s.w1BaseRev) {
          const committed: RecordGcModelState = {
            ...s,
            refObj: s.w1Obj,
            rev: s.rev + 1,
            idemKeys: [...new Set([...s.idemKeys, 'K1'])].sort(compareStrings),
            k1AppliedCount: s.k1AppliedCount + 1,
            w1Phase: 'done',
          };
          steps.push({ action: 'w1:cas-commit', next: committed, fairness: ['w1'] });
          if (s.w1RetriesLeft > 0) {
            steps.push({
              action: 'w1:ambiguous-timeout-retry',
              next: { ...committed, w1Phase: 'idle', w1RetriesLeft: s.w1RetriesLeft - 1 },
              fairness: ['w1'],
            });
          }
        } else {
          steps.push({
            action: 'w1:cas-conflict-retry',
            next: { ...s, w1Phase: 'idle' },
            fairness: ['w1'],
          });
        }
      }

      // Writer 2 (unkeyed): read -> writeObj -> writeIf
      if (s.w2Phase === 'idle') {
        steps.push({
          action: 'w2:read',
          next: { ...s, w2Phase: 'read', w2BaseRev: s.rev },
          fairness: ['w2'],
        });
      } else if (s.w2Phase === 'read') {
        steps.push({
          action: 'w2:write-obj',
          next: {
            ...s,
            w2Phase: 'wrote_obj',
            objects: sortedUnique([...s.objects, s.w2Obj]),
            notes: withoutNote(s.notes, s.w2Obj),
          },
          fairness: ['w2'],
        });
      } else if (s.w2Phase === 'wrote_obj') {
        if (s.rev === s.w2BaseRev) {
          steps.push({
            action: 'w2:cas-commit',
            next: {
              ...s,
              refObj: s.w2Obj,
              rev: s.rev + 1,
              w2Phase: 'done',
            },
            fairness: ['w2'],
          });
        } else {
          steps.push({
            action: 'w2:cas-conflict-retry',
            next: { ...s, w2Phase: 'idle' },
            fairness: ['w2'],
          });
        }
      }

      // $restore of archived object 0 (once object 0 is no longer the live ref)
      if (s.restorePhase === 'idle' && s.refObj !== 0 && s.objects.includes(0)) {
        if (touchOnRestore) {
          // Production: touchReachable clears unreachable note before committing ref
          steps.push({
            action: 'restore:touch-reachable',
            next: {
              ...s,
              restorePhase: 'touched',
              notes: withoutNote(s.notes, 0),
            },
            fairness: ['restore'],
          });
        } else {
          // Negative control: swings ref directly without touchReachable, leaving any
          // expired unreachable note intact for a racing conditional GC delete!
          steps.push({
            action: 'restore:commit-no-touch',
            next: {
              ...s,
              refObj: 0,
              rev: s.rev + 1,
              restorePhase: 'done',
            },
            fairness: ['restore'],
          });
        }
      } else if (s.restorePhase === 'touched') {
        if (s.objects.includes(0)) {
          steps.push({
            action: 'restore:commit',
            next: {
              ...s,
              refObj: 0,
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
      }

      // Concurrent two-sweep retention-window GC (models e3's repoGcStep):
      // - gc:mark reads current roots and clears unreachable notes on marked objects
      // - gc:note notes unreached objects as 'fresh' (existing 'fresh' notes from a
      //   prior sweep whose retention window has elapsed mature to 'expired' if not
      //   protected by an active in-flight write/restore within windowMs)
      // - gc:sweep conditionally deletes ONLY objects whose note still stands as 'expired'
      if (s.gcPhase === 'idle' && (s.w1Phase !== 'done' || s.w2Phase !== 'done' || s.restorePhase !== 'done')) {
        steps.push({
          action: 'gc:mark',
          next: {
            ...s,
            gcPhase: 'marked',
            gcMarked: [s.refObj],
            notes: withoutNote(s.notes, s.refObj),
          },
          fairness: ['gc'],
        });
      } else if (s.gcPhase === 'marked') {
        // Retention window protects objects freshly written or touched by an in-flight
        // operation (windowMs > max single write duration) as well as any live ref!
        const protectedInWindow = new Set<number>([s.refObj]);
        if (s.w1Phase === 'wrote_obj') protectedInWindow.add(s.w1Obj);
        if (s.w2Phase === 'wrote_obj') protectedInWindow.add(s.w2Obj);
        if (s.restorePhase === 'touched') protectedInWindow.add(0);

        const nextNotes: Record<number, UnreachableNote> = { ...s.notes };
        for (const id of s.objects) {
          if (s.gcMarked.includes(id)) continue;
          const prev = nextNotes[id];
          if (prev === undefined) {
            // First sweep seeing it unreachable: mark 'fresh' (never deleted on same sweep!)
            nextNotes[id] = 'fresh';
          } else if (prev === 'fresh' && !protectedInWindow.has(id)) {
            // Second sweep after retention window elapsed without write/touch/mark: eligible!
            nextNotes[id] = 'expired';
          }
        }
        steps.push({
          action: 'gc:note',
          next: { ...s, gcPhase: 'noted', notes: nextNotes },
          fairness: ['gc'],
        });
      } else if (s.gcPhase === 'noted') {
        // Conditional delete (`gcDeleteUnreachable`): deletes ONLY objects whose
        // unreachable note STILL stands as 'expired' (a racing write or touchReachable
        // clears the note and makes conditional delete return false).
        const toDelete = s.objects.filter((id) => s.notes[id] === 'expired');
        const remaining = s.objects.filter((id) => !toDelete.includes(id));
        const nextNotes: Record<number, UnreachableNote> = { ...s.notes };
        for (const id of toDelete) delete nextNotes[id];
        steps.push({
          action: `gc:sweep(${toDelete.join(',')})`,
          next: {
            ...s,
            gcPhase: 'idle',
            gcMarked: [],
            objects: remaining,
            notes: nextNotes,
          },
          fairness: ['gc'],
        });
      }

      return steps;
    },
    invariants: [
      {
        name: 'no-dangling-ref',
        check: (s) => s.objects.includes(s.refObj)
          ? true
          : `live ref points to deleted object ${s.refObj} (existing: [${s.objects.join(',')}])`,
      },
      {
        name: 'idempotency-at-most-once',
        check: (s) => s.k1AppliedCount <= 1
          ? true
          : `keyed mutation 'K1' applied ${s.k1AppliedCount} times`,
      },
    ],
    liveness: [
      {
        name: 'writers-eventually-commit',
        goal: (s) => s.w1Phase === 'done' && s.w2Phase === 'done',
        fairLabels: ['w1', 'w2'],
      },
    ],
  };
}

/** Options for {@link reactiveDataflowModel}. */
export interface ReactiveDataflowModelOptions {
  /**
   * When `false` (default), models durable `wake` + `TransactWriteItems`
   * finalize guard (`'wake_changed'` prevents silent dropped wakes).
   * When `true`, omits the finalize wake check to prove the model checker
   * catches the lost-wake bug!
   */
  readonly lostWakeBug?: boolean;
  /** Maximum number of user edits injected during the run (default 2). */
  readonly maxUserEdits?: number;
  /** Maximum states allowed (default 60,000). */
  readonly maxStates?: number;
}

type TaskPhase = 'pending' | 'running' | 'completed';

interface DataflowModelState {
  /** Current workspace input version of root input X (0..maxUserEdits). */
  readonly inputVer: number;
  /** Monotonic wake counter on the durable WAKE item. */
  readonly wakeToken: number;
  /** Wake token observed by the orchestrator when it last read inputs. */
  readonly runWakeSeen: number;
  /** Whether the run is active or finalized. */
  readonly runStatus: 'running' | 'completed';
  /** Diamond DAG: X -> B, X -> C, (B, C) -> D. */
  readonly bPhase: TaskPhase;
  readonly bLaunchedVer: number;
  readonly bOutVer: number;
  readonly cPhase: TaskPhase;
  readonly cLaunchedVer: number;
  readonly cOutVer: number;
  readonly dPhase: TaskPhase;
  readonly dLaunchedB: number;
  readonly dLaunchedC: number;
  readonly dOutVer: number;
  /** Remaining edits the user may still perform. */
  readonly editsLeft: number;
}

/**
 * Exhaustive formal model of forward-only reactive diamond dataflow execution
 * (`X -> B`, `X -> C`, `(B, C) -> D`) with concurrent user input edits,
 * version-vector consistency checking, and durable `wake` + atomic finalize.
 *
 * @param options - Configure edit budget and optional lost-wake negative control
 * @returns Model specification ready for {@link modelCheck} / {@link assertModelHolds}
 */
export function reactiveDataflowModel(options: ReactiveDataflowModelOptions = {}): ModelSpec<DataflowModelState, string> {
  const lostWakeBug = options.lostWakeBug ?? false;
  const maxUserEdits = options.maxUserEdits ?? 2;

  const initial: DataflowModelState = {
    inputVer: 0,
    wakeToken: 0,
    runWakeSeen: 0,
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
    editsLeft: maxUserEdits,
  };

  const allCompleted = (s: DataflowModelState): boolean =>
    s.bPhase === 'completed' && s.cPhase === 'completed' && s.dPhase === 'completed';

  return {
    name: `reactive-dataflow(lostWakeBug=${String(lostWakeBug)},edits=${maxUserEdits})`,
    initial: [initial],
    maxStates: options.maxStates ?? 60_000,
    stateKey: (s) => [
      s.inputVer, s.wakeToken, s.runWakeSeen, s.runStatus,
      s.bPhase, s.bLaunchedVer, s.bOutVer,
      s.cPhase, s.cLaunchedVer, s.cOutVer,
      s.dPhase, s.dLaunchedB, s.dLaunchedC, s.dOutVer,
      s.editsLeft,
    ].join('|'),
    actions: (s) => {
      const steps: ModelStep<DataflowModelState, string>[] = [];

      // User mutates input X and bumps durable WAKE token (forward-only)
      if (s.editsLeft > 0) {
        steps.push({
          action: `user:edit(v${s.inputVer + 1})`,
          next: {
            ...s,
            inputVer: s.inputVer + 1,
            wakeToken: s.wakeToken + 1,
            editsLeft: s.editsLeft - 1,
            // If a prior run already completed, wake-then-inspect starts a fresh run for the new input
            ...(s.runStatus === 'completed'
              ? {
                runStatus: 'running' as const,
                runWakeSeen: s.wakeToken + 1,
                bPhase: 'pending' as const,
                cPhase: 'pending' as const,
                dPhase: 'pending' as const,
              }
              : {}),
          },
        });
      }

      if (s.runStatus === 'completed') return steps;

      // Orchestrator notices newer wake/input and invalidates downstream tasks forward-only
      if (s.runWakeSeen < s.wakeToken) {
        steps.push({
          action: `orch:invalidate(v${s.inputVer})`,
          next: {
            ...s,
            runWakeSeen: s.wakeToken,
            bPhase: s.bPhase === 'running' ? 'running' : 'pending',
            cPhase: s.cPhase === 'running' ? 'running' : 'pending',
            dPhase: s.dPhase === 'running' ? 'running' : 'pending',
          },
          fairness: ['orch'],
        });
      }

      // Launch B over current observed inputVer
      if (s.bPhase === 'pending' && s.runWakeSeen === s.wakeToken) {
        steps.push({
          action: `orch:start-B(v${s.inputVer})`,
          next: { ...s, bPhase: 'running', bLaunchedVer: s.inputVer },
          fairness: ['orch'],
        });
      }
      if (s.bPhase === 'running') {
        // Stale completion discarded forward-only if input already advanced
        const stale = s.bLaunchedVer < s.inputVer;
        steps.push({
          action: stale ? `B:finish-stale(v${s.bLaunchedVer})` : `B:finish(v${s.bLaunchedVer})`,
          next: stale
            ? { ...s, bPhase: 'pending' }
            : {
              ...s,
              bPhase: 'completed',
              bOutVer: s.bLaunchedVer,
              // Invalidate D if D completed against an older B output
              dPhase: s.dPhase === 'completed' && s.dOutVer !== s.bLaunchedVer ? 'pending' : s.dPhase,
            },
          fairness: ['B'],
        });
      }

      // Launch C over current observed inputVer
      if (s.cPhase === 'pending' && s.runWakeSeen === s.wakeToken) {
        steps.push({
          action: `orch:start-C(v${s.inputVer})`,
          next: { ...s, cPhase: 'running', cLaunchedVer: s.inputVer },
          fairness: ['orch'],
        });
      }
      if (s.cPhase === 'running') {
        const stale = s.cLaunchedVer < s.inputVer;
        steps.push({
          action: stale ? `C:finish-stale(v${s.cLaunchedVer})` : `C:finish(v${s.cLaunchedVer})`,
          next: stale
            ? { ...s, cPhase: 'pending' }
            : {
              ...s,
              cPhase: 'completed',
              cOutVer: s.cLaunchedVer,
              dPhase: s.dPhase === 'completed' && s.dOutVer !== s.cLaunchedVer ? 'pending' : s.dPhase,
            },
          fairness: ['C'],
        });
      }

      // Launch D ONLY when wake is drained AND both B and C are completed AND VV-consistent
      if (
        s.dPhase === 'pending'
        && s.runWakeSeen === s.wakeToken
        && s.bPhase === 'completed'
        && s.cPhase === 'completed'
        && s.bOutVer === s.cOutVer
        && s.bOutVer >= 0
      ) {
        steps.push({
          action: `orch:start-D(v${s.bOutVer})`,
          next: { ...s, dPhase: 'running', dLaunchedB: s.bOutVer, dLaunchedC: s.cOutVer },
          fairness: ['orch'],
        });
      }
      if (s.dPhase === 'running') {
        const stale = s.dLaunchedB < s.inputVer || s.bOutVer !== s.dLaunchedB || s.cOutVer !== s.dLaunchedC;
        steps.push({
          action: stale ? `D:finish-stale(v${s.dLaunchedB})` : `D:finish(v${s.dLaunchedB})`,
          next: stale
            ? { ...s, dPhase: 'pending' }
            : { ...s, dPhase: 'completed', dOutVer: s.dLaunchedB },
          fairness: ['D'],
        });
      }

      // Finalize: checks durable WAKE token atomically (unless lostWakeBug is enabled)
      if (allCompleted(s)) {
        if (lostWakeBug) {
          // Buggy finalize ignores unseen wakeToken!
          steps.push({
            action: 'orch:finalize-unchecked',
            next: { ...s, runStatus: 'completed' },
            fairness: ['orch'],
          });
        } else if (s.runWakeSeen === s.wakeToken) {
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
        check: (s) => (s.runStatus === 'completed' && (s.bOutVer !== s.inputVer || s.cOutVer !== s.inputVer || s.dOutVer !== s.inputVer))
          ? `finalized run stale: input=${s.inputVer} but outputs B=${s.bOutVer}, C=${s.cOutVer}, D=${s.dOutVer}`
          : true,
      },
    ],
    liveness: [
      {
        name: 'converges-once-edits-cease',
        when: (s) => s.editsLeft === 0,
        goal: (s) => s.runStatus === 'completed' && s.dOutVer === s.inputVer,
        fairLabels: ['orch', 'B', 'C', 'D'],
      },
    ],
  };
}
