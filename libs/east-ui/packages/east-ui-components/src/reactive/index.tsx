/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { createContext, useContext, useEffect, useLayoutEffect, useReducer, useRef, useMemo, useState, useSyncExternalStore, useCallback } from "react";
import { equivalentFor, FunctionType, type ValueTypeOf } from "@elaraai/east";
import { UIComponentType } from "@elaraai/east-ui/internal";
import { EastChakraComponent } from "../component.js";
import {
    getReactiveTrackers,
    subscribeTrackers,
    getTrackersVersion,
    type ReactiveTracker,
} from "./tracker.js";
import { EastErrorBoundary, EastErrorDisplay, toEastErrorInfo } from "./error-display.js";
import { ReadScope } from "./read-scope.js";

/**
 * Value type for ReactiveComponent variant.
 */
export interface ReactiveValue {
    render: () => ValueTypeOf<typeof UIComponentType>;
}

/** The outcome of one tracked evaluation — the value, or the error to display. */
export type TrackedResult<T> = { ok: true; value: T } | { ok: false; error: unknown };

/** The keys an evaluation read, by tracker id: each key with its version as the evaluation first read it. */
type Reads = ReadonlyMap<string, ReadonlyMap<string, number>>;

/** A tracker's keys where it read none. */
const NO_READS: ReadonlyMap<string, number> = new Map();

/** One tracked evaluation's outcome, dependency map, and whether a revisioned read was in flight. */
export interface TrackedEvaluation<T> {
    readonly result: TrackedResult<T>;
    readonly snapshot: string;
    readonly deps: Reads;
    readonly pending: boolean;
}

/**
 * Evaluates an East closure with dependency tracking and re-evaluates when the
 * State/Data keys it read change.
 *
 * @remarks
 * The shared engine behind {@link EastReactiveComponent} (evaluating a
 * `render()` subtree) and `EastChakraMatch` (evaluating the active-case
 * `tag()`). Trackers are pluggable — State registers at module load, Data
 * registers when ReactiveDatasetProvider mounts; the hook re-evaluates when
 * trackers are added/removed via useSyncExternalStore on the tracker registry.
 * Errors thrown by `fn` are captured (with the dependencies read up to the
 * throw, so the evaluation re-runs when they change) rather than propagated.
 *
 * An evaluation runs once a change of what it read: its result is held while
 * the keys it read stand at the versions it read them at — each tracker
 * reports each key with its version as the evaluation first read it — so the
 * render that re-keys the subscription after it reads a key it had not — a
 * paged reader walking on to its next window — evaluates nothing again. A key
 * that moved after it was read, while the evaluation still ran, holds nothing,
 * whether it had read the key before or reads it for the first time: a render
 * that writes a State key it has read moves the key in the UI store, and runs
 * again, drawing what the key holds now.
 *
 * @param fn - The closure to evaluate — memoise it (`useCallback`) so the
 *   evaluation is not redone every host render.
 * @returns The current {@link TrackedResult} plus the dependency-version
 *   `snapshot` string, tracked dependency map, and whether a revisioned read
 *   was still in flight.
 */
export function useTrackedEvaluation<T>(fn: () => T): TrackedEvaluation<T> {
    // Re-render when trackers are added/removed (e.g. DatasetProvider mounts)
    const trackersVersion = useSyncExternalStore(subscribeTrackers, getTrackersVersion);
    const trackers = getReactiveTrackers();
    const scope = useMemo(() => new ReadScope(), []);

    // Track which keys each tracker records, each with its version as it was read
    const depsRef = useRef<Reads>(new Map());
    // ...and a signature of that key SET. An evaluation can discover keys it did
    // not read last time — a paged reader walks one window further each time a
    // window lands — and `useSyncExternalStore` re-subscribes only when
    // `subscribe`'s identity changes. Keeping the keys in a ref alone therefore
    // pinned the subscription to the FIRST evaluation's keys, so the second
    // window's landing notified nobody and the reader stalled (#580). The
    // signature is what re-keys `subscribe` when the set actually moves.
    const depsSigRef = useRef<string>("");
    const [depsSig, setDepsSig] = useState("");
    // The last evaluation: the versions of the keys it read, as it read them, and the snapshot it ran at, which keys its
    // result while the keys stand at those versions.
    const ranRef = useRef<{ readonly read: string; readonly at: string } | undefined>(undefined);

    // A snapshot of the keys an evaluation read, across the trackers: each at its version now, or as it was read.
    const snapshotOf = useCallback((deps: Reads, asRead: boolean): string => {
        const parts: string[] = [];
        for (const t of trackers) {
            const store = t.getStore();
            if (!store) continue;
            const keys: string[] = [];
            for (const [key, read] of deps.get(t.id) ?? NO_READS) keys.push(`${t.id}:${key}:${asRead ? read : store.getKeyVersion(key)}`);
            parts.push(keys.join(","));
        }
        return parts.join("|");
    }, [trackers]);

    // Execute fn with dependency tracking for all registered trackers.
    // Returns either a successful result or an error to display, plus deps and pending flag.
    const executeWithTracking = useCallback((): { readonly result: TrackedResult<T>; readonly deps: Reads; readonly pending: boolean } => {
        for (const t of trackers) t.enableTracking();

        try {
            const value = scope.run(fn);
            const deps = new Map<string, ReadonlyMap<string, number>>();
            let pending = false;
            for (const t of trackers) {
                deps.set(t.id, t.disableTracking());
                if (t.hadPendingRead?.() === true) pending = true;
            }
            depsRef.current = deps;
            depsSigRef.current = depsSignature(deps);
            return { result: { ok: true, value }, deps, pending };
        } catch (e) {
            // Capture deps even on error so we re-render when they change
            const deps = new Map<string, ReadonlyMap<string, number>>();
            for (const t of trackers) {
                deps.set(t.id, t.disableTracking());
            }
            depsRef.current = deps;
            depsSigRef.current = depsSignature(deps);
            return { result: { ok: false, error: e }, deps, pending: false };
        }
    }, [fn, trackers, scope]);

    // Subscribe to the keys we depend on across all trackers
    const subscribe = useCallback((cb: () => void) => {
        const unsubs: (() => void)[] = [];
        for (const t of trackers) {
            const store = t.getStore();
            if (!store) continue;
            const keys = depsRef.current.get(t.id) ?? NO_READS;
            for (const key of keys.keys()) {
                unsubs.push(store.subscribe(key, cb));
            }
        }
        return () => unsubs.forEach(fn => fn());
        // Re-keyed on the dependency SET, not just `trackers`: a newly-discovered
        // key needs a subscription, and `useSyncExternalStore` only makes one
        // when `subscribe`'s identity changes (#580). `depsSig` is not read in
        // the body — the keys come from the ref, which is always current — so it
        // is a deliberate re-key trigger rather than a value dependency.
        // eslint-disable-next-line react-hooks/exhaustive-deps -- depsSig re-keys the subscription; the keys themselves come from depsRef
    }, [trackers, depsSig]);

    // Snapshot based on our dependencies' versions across all trackers
    const getSnapshot = useCallback(() => snapshotOf(depsRef.current, false), [snapshotOf]);

    const snapshot = useSyncExternalStore(subscribe, getSnapshot);

    // What the result is keyed on: the snapshot the last evaluation ran at, while the keys it read stand at the versions
    // it read them at — the render that re-keys the subscription reads them over a key set of its own, the same
    // versions — else the snapshot now: a key moved since it was read, while the evaluation ran or after it.
    const ran = ranRef.current;
    const at = ran !== undefined && ran.read === snapshot ? ran.at : snapshot;

    // trackersVersion forces re-evaluation when trackers change
    const evaluated = useMemo(() => {
        const next = executeWithTracking();
        ranRef.current = { read: snapshotOf(depsRef.current, true), at };
        return next;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [executeWithTracking, snapshotOf, at, trackersVersion]);

    // Publish the key set the evaluation just read, so `subscribe` re-keys and
    // covers a newly-discovered key. Set DURING RENDER (React's documented
    // adjust-state-while-rendering pattern) rather than from an effect: React
    // re-renders immediately without committing, so the subscription is in place
    // before the browser can paint — no window in which a landing notifies
    // nobody. The guard is what makes it converge: one extra render per
    // dependency-set change, none once the set settles.
    if (depsSigRef.current !== depsSig) setDepsSig(depsSigRef.current);

    return { result: evaluated.result, snapshot: at, deps: evaluated.deps, pending: evaluated.pending };
}

/**
 * Whether an enclosing `<Reactive>` is currently re-evaluating across a pure
 * paged-dataset revision move (stale-while-revalidate). Read-only visual leaves
 * such as `EastVisxChart` consume this to hold their last committed plot while
 * an incoming empty spec is only the in-flight `none` gap, while interactive
 * controls, editors, `<Match>`, and subscriptions stay completely live.
 *
 * @internal
 */
export const RevisionPendingContext = createContext(false);

interface SettledSnapshot {
    readonly render: ReactiveValue["render"];
    readonly revisions: ReadonlyMap<string, string>;
    readonly stateVersions: ReadonlyMap<string, number>;
}

const reactiveRenderEqual = equivalentFor(FunctionType([], UIComponentType));

/** Capture the revision stamps and State versions of a settled (non-pending) evaluation. */
function captureSettled(
    render: ReactiveValue["render"],
    deps: Reads,
    trackers: readonly ReactiveTracker[],
): SettledSnapshot | undefined {
    const revisions = new Map<string, string>();
    const stateVersions = new Map<string, number>();
    for (const t of trackers) {
        const keys = deps.get(t.id) ?? NO_READS;
        if (t.revisionStamp !== undefined) {
            for (const k of keys.keys()) {
                const stamp = t.revisionStamp(k);
                if (stamp !== undefined) revisions.set(k, stamp);
            }
        } else if (t.id === "s") {
            const store = t.getStore();
            for (const [k, ver] of keys) {
                stateVersions.set(k, store !== null ? store.getKeyVersion(k) : ver);
            }
        }
    }
    return revisions.size > 0 ? { render, revisions, stateVersions } : undefined;
}

/**
 * Whether an in-flight evaluation is a pure revision advance from the last
 * settled render: same render closure, no UI state (`"s"`, i.e. State/Slice
 * filters) key changed, every previously settled revisioned source still
 * exists in the same runtime reset epoch (not deleted or workspace-switched),
 * and at least one moved to a new revision string. Non-state trackers such as
 * `record-bind` are excluded so a Save settling its mutation status does not
 * shatter a chart hold mid-fetch.
 */
function isPureRevisionAdvance(
    settled: SettledSnapshot | undefined,
    render: ReactiveValue["render"],
    trackers: readonly ReactiveTracker[],
): boolean {
    if (settled === undefined || !reactiveRenderEqual(settled.render, render)) return false;
    const stateStore = trackers.find((t) => t.id === "s")?.getStore() ?? null;
    if (stateStore !== null) {
        for (const [k, prevVer] of settled.stateVersions) {
            if (stateStore.getKeyVersion(k) !== prevVer) return false;
        }
    }
    let moved = false;
    for (const [k, prevStamp] of settled.revisions) {
        let currStamp: string | undefined;
        for (const t of trackers) {
            if (t.revisionStamp === undefined) continue;
            currStamp = t.revisionStamp(k);
            if (currStamp !== undefined) break;
        }
        if (currStamp === undefined) return false;
        const prevSep = prevStamp.indexOf(":");
        const currSep = currStamp.indexOf(":");
        if (prevStamp.slice(0, prevSep) !== currStamp.slice(0, currSep)) return false;
        if (currStamp !== prevStamp) moved = true;
    }
    return moved;
}

/** A stable signature of the key set an evaluation read, per tracker. Order is
 *  the tracker registration order, which `executeWithTracking` also walks. */
function depsSignature(deps: Reads): string {
    const parts: string[] = [];
    for (const [id, keys] of deps) parts.push(`${id}:${[...keys.keys()].join(",")}`);
    return parts.join("|");
}

/**
 * Renders a reactive component that re-renders independently when its dependencies change.
 *
 * @remarks
 * This component executes the render function with dependency tracking enabled.
 * It subscribes only to the state and dataset keys that were accessed during rendering,
 * enabling selective re-rendering when those specific keys change.
 */
export function EastReactiveComponent({ value, storageKey }: { value: ReactiveValue; storageKey: string }) {
    const render = useCallback(() => value.render(), [value]);
    const { result, snapshot, deps, pending } = useTrackedEvaluation(render);
    const parentRevisionPending = useContext(RevisionPendingContext);
    const trackers = getReactiveTrackers();
    const settledRef = useRef<SettledSnapshot | undefined>(undefined);
    const [, bumpHold] = useReducer((n: number) => n + 1, 0);

    const revisionPending = result.ok && pending && isPureRevisionAdvance(settledRef.current, value.render, trackers);

    // Keep settled State/Slice keys subscribed even if the in-flight `none` branch
    // skipped reading them, so a filter change clears held charts immediately.
    useEffect(() => {
        if (!revisionPending || settledRef.current === undefined) return undefined;
        const stateStore = trackers.find((t) => t.id === "s")?.getStore() ?? null;
        if (stateStore === null || settledRef.current.stateVersions.size === 0) return undefined;
        const unsubs: Array<() => void> = [];
        for (const [k, prevVer] of settledRef.current.stateVersions) {
            if (stateStore.getKeyVersion(k) !== prevVer) {
                bumpHold();
                break;
            }
            unsubs.push(stateStore.subscribe(k, bumpHold));
        }
        return () => { unsubs.forEach((unsub) => unsub()); };
    }, [revisionPending, trackers, snapshot]);

    // Commit settled snapshots only after render commits (React concurrent-mode safe).
    useLayoutEffect(() => {
        if (!result.ok) {
            settledRef.current = undefined;
            return;
        }
        if (!pending) {
            settledRef.current = captureSettled(value.render, deps, trackers);
        } else if (!revisionPending) {
            settledRef.current = undefined;
        }
    });

    if (!result.ok) {
        const info = toEastErrorInfo(result.error);
        return <EastErrorDisplay title="East Render Error" message={info.message} stack={info.stack} context={storageKey} />;
    }

    if (result.value === undefined || result.value === null) {
        return null;
    }

    return (
        <RevisionPendingContext.Provider value={parentRevisionPending || revisionPending}>
            <EastErrorBoundary title="East Render Error" resetKey={snapshot} context={storageKey}>
                <EastChakraComponent value={result.value} storageKey={storageKey} />
            </EastErrorBoundary>
        </RevisionPendingContext.Provider>
    );
}
