/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * THE Plan state machine (`Plan Spec.md` §6.1) — every piece of interaction
 * state in one pure reducer: no React, no DOM, no East values.
 * {@link planReducer} answers one event, and the store around it carries the
 * declared-collapse bookkeeping that lets a host data commit RECONCILE the UI
 * state instead of resetting it (#610). Side effects are returned as data
 * (`PlanEffect[]`) and run by the canvas controller INSIDE the action that
 * produced them, right after the transition (#815) — no reducer ever performs
 * them, and no batch waits for a later drain.
 *
 * The slice is the single source of truth for window / filters — the machine
 * holds only ephemeral UI state and emits `slice.*` effects for the component
 * to write through the bind handle, and a period pressed is a range of the
 * window's (`window.preset`, #1740). Brush pixel geometry lives
 * in the shared `slice/brush-strip.tsx` gesture machine; the reducer tracks
 * only whether a brush drag is in flight (the esc-ladder rung) and receives
 * the committed window as instants.
 *
 * Non-negotiable transition rules (unit-tested as a table in
 * `plan-state.test.ts`):
 *
 * - **Esc ladder**, strict precedence, exactly one rung per press:
 *   brush-cancel → focus-return (links / expand) → deselect. (Drag-cancel
 *   belongs to the shared drag layer, which owns the drag lifecycle — the
 *   machine's own drag staging was deleted as dead code, #569.)
 * - **Windows are instants** (#631): a committed brush window and the
 *   `slice.setRange` effect carry `PlanInstantValue`s on the axis's arm;
 *   the component writes them as the slice arm the axis speaks.
 * - **One row focus per canvas** (R1 links / R2 expand): invoking a second
 *   focus control returns the first; invoking the active row's own control
 *   returns it. A links focus's other rows' band opens and folds within it.
 * - **Grain changes rows, never the axis**: `grain.set` clears `selected`,
 *   keeps `expanded` / the window.
 * - **One selection** (#1197, the Calendar's B15): a row — at the bucket a
 *   click on its plot named — or events on the canvas. An event's click
 *   selects it and its row, Shift / ⌘ / Ctrl adding or removing it; selecting
 *   a row takes the events away; the esc ladder's deselect rung clears all of
 *   it at once. Events selected from outside the canvas — the overlaps chip's
 *   pair, a peer the inspector's banner names (#1198) — replace the selection
 *   whole, on their row.
 *
 * The hover CURSOR (hairline + ruler chip) is NOT machine state: it is
 * display-only chrome written straight to the DOM by the canvas's cursor
 * controller (#609) — routing a pointermove through a reducer re-rendered
 * every mounted row once per event.
 *
 * @packageDocumentation
 */

import { instantKey, type PlanInstantValue } from "./instant.js";

/** A row's stable key (never an index — the flat row array reorders). */
export type RowKey = string;

/** The §5 grains. */
export type PlanGrain = "group" | "resource";

/** All ephemeral UI state — one object, one reducer. */
export interface PlanUiState {
    /** The active grain (initial from the IR; explicit fold-all actions use resource). */
    grain: PlanGrain;
    /** Collapsed rows — any row with children (#822; keys present = COLLAPSED —
     *  rows carry the initial set). */
    collapsed: ReadonlySet<RowKey>;
    /** The selected row, if any (`--brand-tint`, the one selection colour). */
    selected: RowKey | null;
    /** The bucket a click on the selected row's plot named — its start instant — or `null`: what an inspector reads the row's measures at (#1197). */
    selectedAt: PlanInstantValue | null;
    /** The selected events, by their elements' keys (#1197, the Calendar's B15): a click selects one, Shift, ⌘ or Ctrl adds or removes one. */
    elements: readonly string[];
    /** Chart rows toggled from spark to expanded. */
    chartsExpanded: ReadonlySet<RowKey>;
    /** Whether a horizon-brush drag is in flight (esc-ladder rung). */
    brush: { active: true } | null;
    /** The row-scoped focus (R1 links / R2 expand) — at most one per canvas. A links focus's `others` says whether the
     *  band its other rows fold into is open (#1680's review); absent, it is folded. */
    focus: { kind: "links" | "expand"; key: RowKey; others?: boolean } | null;
}

/** Every interaction the surface can report. */
export type PlanEvent =
    | { t: "grain.set"; grain: PlanGrain }
    /** Flip one parent's fold; `depth`, when known, lets the store drop a toggle that returns to what stands (#1901). */
    | { t: "group.toggle"; key: RowKey; depth?: number | undefined }
    /** One atomic fold of every parent, including nested parents. */
    | { t: "groups.set"; keys: readonly RowKey[]; collapsed: boolean }
    /**
     * One atomic fold of every parent to a number of open levels: a parent at a depth under `open` opens, every deeper
     * one folds. `depths` holds the depth of each of `keys`.
     */
    | { t: "groups.levels"; keys: readonly RowKey[]; depths: ReadonlyMap<RowKey, number>; open: number }
    /** A row selected — `at`, the bucket a click on its plot named (#1197). */
    | { t: "row.select"; key: RowKey; at?: PlanInstantValue | undefined }
    /** An event's element selected on its row (#1197) — `additive` adds or removes it (Shift, ⌘ or Ctrl). */
    | { t: "element.select"; key: string; row: RowKey; additive: boolean }
    /**
     * Events selected from outside the canvas (#1198) — the overlaps chip's
     * pair, a peer the inspector's banner names — by their elements' keys: the
     * selection replaced by them, on the row that draws them, or on none when
     * none does (the viewer hid the series).
     */
    | { t: "elements.select"; keys: readonly string[]; row: RowKey | null }
    | { t: "chart.toggle"; key: RowKey }
    | { t: "brush.down" }
    | { t: "brush.commit"; min: PlanInstantValue; max: PlanInstantValue }
    | { t: "brush.clear" }
    | { t: "brush.up" }
    | { t: "focus.links"; key: RowKey }
    | { t: "focus.expand"; key: RowKey }
    | { t: "focus.clear" }
    /** A links focus's other rows' band opened, or folded again (#1680's review). */
    | { t: "focus.others" }
    /** A period pressed (#1740): the range it fills on the plot — about the middle given, in the axis's numbers: a coarser
     *  table cell's period, where a double click on it zooms to edit it (#1438) — else whole periods from the one holding
     *  the window's start, inside the time the canvas knows (ruled 29 Nov 2026). */
    | { t: "resolution.set"; resolution: string; about?: number | undefined }
    /** A window pan of N whole periods — the date navigator's arrows, a screenful; the narrow layout's two-finger
     *  horizontal drag (§10); the `[` / `]` keys are the one-period case. It steps no further than the time the canvas
     *  knows (ruled 29 Nov 2026). */
    | { t: "pan"; buckets: number }
    | { t: "key"; key: "esc" | "n" | "[" | "]" | "g" };

/** Side effects, returned as data — never performed in the reducer. */
export type PlanEffect =
    | { t: "slice.setRange"; min: PlanInstantValue; max: PlanInstantValue }
    | { t: "slice.clearRange" }
    /** A period's preset: the range the period fills on the plot, written as every window is; nothing keeps the period. */
    | { t: "window.preset"; period: string; about?: number | undefined }
    | { t: "emit.select"; key: RowKey }
    | { t: "emit.groupToggle"; key: RowKey; expanded: boolean }
    | { t: "emit.grainChange"; grain: PlanGrain }
    | { t: "scroll.toNow" }
    | { t: "pan"; buckets: number };

/** The §5 grains, in the order the `g` key cycles them and the toolbar's
 *  grain segment lists them (#632) — one list, so the two cannot drift. */
export const PLAN_GRAINS: readonly PlanGrain[] = ["group", "resource"];

/** The initial UI state for a decoded root. */
export function initialPlanState(
    grain: PlanGrain,
    collapsedKeys: Iterable<RowKey>,
): PlanUiState {
    return {
        grain,
        collapsed: new Set(collapsedKeys),
        selected: null,
        selectedAt: null,
        elements: NO_ELEMENTS,
        chartsExpanded: new Set(),
        brush: null,
        focus: null,
    };
}

function toggled(set: ReadonlySet<RowKey>, key: RowKey): ReadonlySet<RowKey> {
    const next = new Set(set);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
}

/** No event selected — one shared list. */
const NO_ELEMENTS: readonly string[] = [];

/** Whether two bucket instants are the same — `null` for none. */
function sameAt(a: PlanInstantValue | null, b: PlanInstantValue | null): boolean {
    return a === null || b === null ? a === b : instantKey(a) === instantKey(b);
}

/** Nothing selected: no row, no bucket, no event. */
function deselected(s: PlanUiState): PlanUiState {
    return { ...s, selected: null, selectedAt: null, elements: NO_ELEMENTS };
}

/**
 * The pure transition function: `(state, event, ctx) → { state, effects }`.
 *
 * @param s - The current UI state
 * @param e - The interaction event
 * @returns The next state plus the effects the component must run
 */
export function planReducer(
    s: PlanUiState,
    e: PlanEvent,
): { state: PlanUiState; effects: PlanEffect[] } {
    switch (e.t) {
        case "grain.set": {
            if (e.grain === s.grain) return { state: s, effects: [] };
            // Grain changes rows, never the axis: selection resets,
            // collapsed / window survive.
            return {
                state: { ...deselected(s), grain: e.grain, focus: null },
                effects: [{ t: "emit.grainChange", grain: e.grain }],
            };
        }
        case "group.toggle": {
            const collapsed = toggled(s.collapsed, e.key);
            return {
                state: { ...s, collapsed },
                effects: [{ t: "emit.groupToggle", key: e.key, expanded: !collapsed.has(e.key) }],
            };
        }
        case "groups.set":
            return groupsFolded(s, e.keys, () => e.collapsed);
        case "groups.levels":
            return groupsFolded(s, e.keys, (key) => (e.depths.get(key) ?? 0) >= e.open);
        case "row.select": {
            // Selection is idempotent — re-clicking the selected row holds. A
            // row selected is the selection: the events selected on it go. A
            // click that names no bucket keeps the one its row has: the plot
            // names it first, and what was clicked in it selects the row after.
            const at = e.at ?? (s.selected === e.key ? s.selectedAt : null);
            if (s.selected === e.key && s.elements.length === 0 && sameAt(s.selectedAt, at)) return { state: s, effects: [] };
            return {
                state: { ...s, selected: e.key, selectedAt: at, elements: NO_ELEMENTS },
                effects: s.selected === e.key ? [] : [{ t: "emit.select", key: e.key }],
            };
        }
        case "element.select": {
            // The Calendar's B15 (#1197): a click selects the one event, and
            // Shift, ⌘ or Ctrl adds it to the selection or takes it out. Its
            // row is the selected row, as an element's click always made it.
            const has = s.elements.includes(e.key);
            const elements = e.additive
                ? (has ? s.elements.filter((k) => k !== e.key) : [...s.elements, e.key])
                : (has && s.elements.length === 1 ? s.elements : [e.key]);
            if (s.selected === e.row && s.selectedAt === null && elements === s.elements) return { state: s, effects: [] };
            return {
                state: { ...s, selected: e.row, selectedAt: null, elements },
                effects: s.selected === e.row ? [] : [{ t: "emit.select", key: e.row }],
            };
        }
        case "elements.select": {
            // The overlaps chip's pair, a banner's peer (#1198): the selection
            // replaced whole, the same list kept when it already is the one.
            const same = e.keys.length === s.elements.length && e.keys.every((k, i) => k === s.elements[i]);
            const elements = same ? s.elements : e.keys.length === 0 ? NO_ELEMENTS : [...e.keys];
            if (s.selected === e.row && s.selectedAt === null && elements === s.elements) return { state: s, effects: [] };
            return {
                state: { ...s, selected: e.row, selectedAt: null, elements },
                effects: e.row === null || s.selected === e.row ? [] : [{ t: "emit.select", key: e.row }],
            };
        }
        case "chart.toggle":
            return { state: { ...s, chartsExpanded: toggled(s.chartsExpanded, e.key) }, effects: [] };
        case "brush.down":
            return { state: { ...s, brush: { active: true } }, effects: [] };
        // NO brush.preview event: a mid-drag preview changes no machine state,
        // and routing it through the store cost a full canvas render per
        // pointer step with the OLD window, before the write rendered it again
        // with the new one (#609). The HorizonBrush
        // applies previews directly to the slice, coalesced per animation
        // frame; only the state-bearing gesture events (down / commit /
        // clear / up — the esc rung) belong to the machine.
        case "brush.commit":
            // The machine never stores a window — the slice is the single
            // source of truth; the committed range goes straight through.
            return { state: { ...s, brush: null }, effects: [{ t: "slice.setRange", min: e.min, max: e.max }] };
        case "brush.clear":
            return { state: { ...s, brush: null }, effects: [{ t: "slice.clearRange" }] };
        case "brush.up":
            // The gesture ended, however it ended — INCLUDING the
            // sub-threshold release that emits neither a commit nor a clear.
            // Disarm the esc rung; never a slice write (#615). The rung
            // exists only while a pointer is actually down on the strip.
            if (s.brush === null) return { state: s, effects: [] };
            return { state: { ...s, brush: null }, effects: [] };
        case "focus.links":
            // Toggle on the focused row; switching rows (or from expand)
            // returns the first and focuses the new one — one per canvas.
            if (s.focus !== null && s.focus.kind === "links" && s.focus.key === e.key) {
                return { state: { ...s, focus: null }, effects: [] };
            }
            return { state: { ...s, focus: { kind: "links", key: e.key } }, effects: [] };
        case "focus.expand":
            if (s.focus !== null && s.focus.kind === "expand" && s.focus.key === e.key) {
                return { state: { ...s, focus: null }, effects: [] };
            }
            return { state: { ...s, focus: { kind: "expand", key: e.key } }, effects: [] };
        case "focus.clear":
            if (s.focus === null) return { state: s, effects: [] };
            return { state: { ...s, focus: null }, effects: [] };
        case "focus.others":
            // The band a links focus folds its other rows into opens in place, and folds again; the focus holds.
            if (s.focus === null || s.focus.kind !== "links") return { state: s, effects: [] };
            return { state: { ...s, focus: { ...s.focus, others: s.focus.others !== true } }, effects: [] };
        case "resolution.set":
            return { state: s, effects: [{ t: "window.preset", period: e.resolution, about: e.about }] };
        case "pan":
            // A pure slice write, like the keys — a zero pan is identity so a
            // gesture that never crossed a period edge commits nothing.
            if (e.buckets === 0) return { state: s, effects: [] };
            return { state: s, effects: [{ t: "pan", buckets: e.buckets }] };
        case "key":
            return keyEvent(s, e.key);
    }
}

/**
 * Fold or open each of `keys` at once — Collapse all, Expand all, or a number of open levels.
 *
 * @param s - The current UI state
 * @param keys - The parents to fold or open
 * @param folds - Whether a parent folds
 * @returns The next state plus the effects the component must run
 */
function groupsFolded(s: PlanUiState, keys: readonly RowKey[], folds: (key: RowKey) => boolean): { state: PlanUiState; effects: PlanEffect[] } {
    const collapsed = new Set(s.collapsed);
    const effects: PlanEffect[] = [];
    for (const key of keys) {
        const fold = folds(key);
        if (collapsed.has(key) !== fold) effects.push({ t: "emit.groupToggle", key, expanded: !fold });
        if (fold) collapsed.add(key); else collapsed.delete(key);
    }
    // The old grain can hide an otherwise opened parent. Bulk folding
    // uses the real row folds, preserving selection, drafts and charts.
    if (s.grain !== "resource") effects.push({ t: "emit.grainChange", grain: "resource" });
    return { state: { ...s, grain: "resource", collapsed, focus: null }, effects };
}

/** The keyboard map (§11) — esc runs the strict one-rung ladder. */
function keyEvent(s: PlanUiState, key: "esc" | "n" | "[" | "]" | "g"): { state: PlanUiState; effects: PlanEffect[] } {
    switch (key) {
        case "esc": {
            // Exactly one rung per press, strict precedence. (A drag in
            // flight is the shared drag LAYER's escape, not the machine's.)
            if (s.brush !== null) return { state: { ...s, brush: null }, effects: [] };
            if (s.focus !== null) return { state: { ...s, focus: null }, effects: [] };
            // One rung clears the selection whole: the row, its bucket and the events.
            if (s.selected !== null || s.elements.length > 0) return { state: deselected(s), effects: [] };
            return { state: s, effects: [] };
        }
        case "n":
            return { state: s, effects: [{ t: "scroll.toNow" }] };
        case "[":
            return { state: s, effects: [{ t: "pan", buckets: -1 }] };
        case "]":
            return { state: s, effects: [{ t: "pan", buckets: 1 }] };
        case "g": {
            const next = PLAN_GRAINS[(PLAN_GRAINS.indexOf(s.grain) + 1) % PLAN_GRAINS.length]!;
            return {
                state: { ...deselected(s), grain: next, focus: null },
                effects: [{ t: "emit.grainChange", grain: next }],
            };
        }
    }
}

// ── The controller-facing store (#610) ─────────────────────────────────────
//
// `planReducer` answers one event. The STORE reducer is what the canvas
// controller runs (#815): it adds the bookkeeping that lets a host data commit
// RECONCILE the ephemeral UI state instead of resetting it, and hands each
// transition's effects back to the controller, which runs them in the same
// action. A Save, or any other Reactive write the series read, is "the data
// changed"; open groups, expanded charts, selection
// and focus must all survive it, dropping only the entries whose rows are
// actually gone. The user's own collapse toggles and expanded charts also
// outlive the component: the canvas persists them under its `storageKey`, and
// a remount restores them over the declaration (#813).

/** The UI store: UI state + collapse seeding + the user's toggles. */
export interface PlanStore {
    /** The ephemeral UI state. */
    ui: PlanUiState;
    /**
     * Declared-collapse keys already applied once. A declared key seeds
     * `collapsed` the FIRST time its row appears and never again, so a group
     * the user has since opened stays open across value changes and paged
     * window landings alike. A key that vanishes is pruned; if it later
     * returns it is a NEW row and re-seeds.
     */
    seeded: ReadonlySet<RowKey>;
    /**
     * The collapse of every row the USER toggled against what stands (`true` =
     * collapsed) — what a remount restores (#813, #1901), and what the lazy row
     * walk is handed beside `standing` (#1847). A bulk fold leaves `standing`
     * and clears these overrides; toggling a row back to what stands removes
     * its entry. The declaration only seeds rows the user never touched; a
     * toggle outranks both `standing` and the declaration, for rows resident or
     * not. Kept apart from `collapsed` because a restored toggle must outlive
     * the rows being absent (a paged window not yet landed).
     */
    overrides: ReadonlyMap<RowKey, boolean>;
    /**
     * What Collapse all or Expand all left standing (#1777): `true`, every row
     * with rows under it that the canvas reads from then on arrives folded;
     * `false`, it arrives open, whatever it declares; `undefined` until either
     * is pressed. A number of open levels left standing is a number `n` (at
     * least 1): such a row at a depth under `n` arrives open, a deeper one
     * folded ({@link standingFolds}). A row the user toggled keeps its toggle,
     * and the next of these actions replaces what stands. A host's folds,
     * written to a bound `ui` state, replace it too.
     */
    standing: PlanStanding;
    /** The declared initial grain, as of the last reconcile — a CHANGED
     *  declaration is adopted (it re-derives the rows, like `grain.set`);
     *  an unchanged one leaves the user's grain alone. */
    declaredGrain: PlanGrain;
}

/**
 * What a fold of every parent left standing (#1777): Collapse all (`true`), Expand all (`false`), a number of open
 * levels (at least 1), or nothing (`undefined`).
 */
export type PlanStanding = boolean | number | undefined;

/**
 * Whether what stands folds a parent at a depth — a top-level parent's is 0.
 *
 * @param standing - What stands
 * @param depth - The parent's depth
 * @returns Whether it folds; `undefined` while nothing stands
 */
export function standingFolds(standing: PlanStanding, depth: number): boolean | undefined {
    return typeof standing === "number" ? depth >= standing : standing;
}

/** One store transition: the next store, and the effects its action must run. */
export interface PlanStoreStep {
    /** The next store — the same object when nothing changed. */
    store: PlanStore;
    /** The effects to run, in order, after the transition. */
    effects: readonly PlanEffect[];
}

/** No effects — one shared list. */
const NO_EFFECTS: readonly PlanEffect[] = [];

/** No overrides — one shared map so clearing empty overrides keeps identity (#1901). */
const NO_OVERRIDES: ReadonlyMap<RowKey, boolean> = new Map();

/** No collapsed rows — one shared set for bulk expands (#1901). */
const NO_COLLAPSED: ReadonlySet<RowKey> = new Set();

/** Everything the store reducer handles. */
export type PlanAction =
    /** An interaction event — the machine transition plus its effects. */
    | { t: "event"; e: PlanEvent }
    /**
     * The host's data changed (a new decoded value): drop per-row state whose
     * rows vanished, seed never-seen declared collapse, keep everything else.
     */
    | {
        t: "reconcile";
        /** Every row key the new value holds. */
        alive: ReadonlySet<RowKey>;
        /**
         * Whether `alive` is EVERY row the canvas has (#813). An inline
         * collection's keys are all here; a paged source's resident rows are
         * not all its rows — a key missing from them may simply not have
         * landed — so an incomplete set prunes nothing.
         */
        complete: boolean;
        /** The new value's declared-collapsed row keys. */
        declaredCollapsed: ReadonlySet<RowKey>;
        /** The new value's declared initial grain. */
        declaredGrain: PlanGrain;
        /** The keys of the rows among `alive` that have rows under them: what
         *  a fold left standing folds or opens (#1777). None, where absent. */
        parents?: readonly RowKey[];
        /** The depth of each of `parents`: what a number of open levels left standing folds them by. */
        depths?: ReadonlyMap<RowKey, number>;
    }
    /**
     * Rows arrived WITHOUT a data change (a paged window landed): seed
     * never-seen declared collapse, give the rows with rows under them what a
     * fold left standing (#1777), and drop nothing — eviction must not erase
     * state the user still owns.
     */
    | { t: "seed"; declaredCollapsed: ReadonlySet<RowKey>; parents?: readonly RowKey[]; depths?: ReadonlyMap<RowKey, number> }
    /**
     * The host wrote the canvas's bound `ui` state (#824): its selection, the
     * rows it folds or opens against their declaration, and its expanded
     * charts replace the canvas's own. A row in neither fold list follows its
     * declaration again. No callback fires — the host made the change, and
     * echoing it back to the host would loop.
     */
    | {
        t: "external";
        /** The selected row, if any. */
        selected: RowKey | null;
        /** Each overridden row's collapse (`true` = folded, `false` = opened). Omit (`undefined`) when the host left folds untouched (#1901). */
        collapse?: ReadonlyMap<RowKey, boolean>;
        /** The expanded chart rows. */
        charts: ReadonlySet<RowKey>;
    };

/** What a remount restores (#813) — the user's own toggles, nothing else. */
export interface PlanRestored {
    /** The collapse of each row the user toggled (`true` = collapsed). */
    collapse: Iterable<readonly [RowKey, boolean]>;
    /** The chart rows the user expanded. */
    charts: Iterable<RowKey>;
    /** What Collapse all, Expand all or a number of open levels left standing (#1777), when one was. */
    standing?: PlanStanding;
}

/** Whether a row starts collapsed: the user's toggle if there is one, else
 *  the declaration. */
function collapsedBy(overrides: ReadonlyMap<RowKey, boolean>, key: RowKey, declared: boolean): boolean {
    return overrides.get(key) ?? declared;
}

/**
 * The initial store for a decoded root (declared collapse counts as seeded).
 *
 * @param grain - The declared grain
 * @param collapsedKeys - The declared-collapsed row keys
 * @param restored - The user's persisted toggles, when a remount restores them
 *   (#813): a toggled row keeps its toggle, and only the rows the user never
 *   touched take the declaration — or what Collapse all or Expand all left
 *   standing, which the rows take as they are read (#1777)
 * @returns The store
 */
export function initialPlanStore(grain: PlanGrain, collapsedKeys: Iterable<RowKey>, restored?: PlanRestored): PlanStore {
    const seeded = new Set(collapsedKeys);
    const overrides = new Map<RowKey, boolean>(restored?.collapse ?? []);
    const standing = restored?.standing;
    const collapsed = new Set<RowKey>();
    // Expand all, standing, opens what a row declares too.
    for (const key of seeded) if (collapsedBy(overrides, key, standing !== false)) collapsed.add(key);
    for (const [key, isCollapsed] of overrides) if (isCollapsed) collapsed.add(key);
    return {
        ui: { ...initialPlanState(grain, collapsed), chartsExpanded: new Set(restored?.charts ?? []) },
        seeded,
        overrides,
        standing,
        declaredGrain: grain,
    };
}

/** `map` minus the keys `alive` lacks — the same identity when nothing drops. */
function prunedMap<V>(map: ReadonlyMap<RowKey, V>, alive: ReadonlySet<RowKey>): ReadonlyMap<RowKey, V> {
    let changed = false;
    const next = new Map<RowKey, V>();
    for (const [key, value] of map) {
        if (alive.has(key)) next.set(key, value);
        else changed = true;
    }
    return changed ? next : map;
}

/** `set` minus the keys `alive` lacks — the same identity when nothing drops. */
function pruned(set: ReadonlySet<RowKey>, alive: ReadonlySet<RowKey>): ReadonlySet<RowKey> {
    let changed = false;
    const next = new Set<RowKey>();
    for (const key of set) {
        if (alive.has(key)) next.add(key);
        else changed = true;
    }
    return changed ? next : set;
}

/** `set` plus `keys` — the same identity when every key is already present. */
function grown(set: ReadonlySet<RowKey>, keys: readonly RowKey[]): ReadonlySet<RowKey> {
    const missing = keys.filter((key) => !set.has(key));
    if (missing.length === 0) return set;
    const next = new Set(set);
    for (const key of missing) next.add(key);
    return next;
}

/**
 * The collapsed rows with what Collapse all, Expand all or a number of open
 * levels left standing given to each of `parents` the user never toggled
 * (#1777): folded, or opened.
 *
 * @param set - The collapsed rows
 * @param parents - The rows with rows under them that the canvas has just read; none, where absent
 * @param overrides - The user's toggles, which outrank what stands
 * @param standing - What stands; nothing moves while nothing does
 * @param depths - Each parent's depth, which a number of open levels folds it by; a parent of no depth known is left as it is
 * @returns The collapsed rows — the same identity when no row moved
 */
function withStanding(
    set: ReadonlySet<RowKey>,
    parents: readonly RowKey[] | undefined,
    overrides: ReadonlyMap<RowKey, boolean>,
    standing: PlanStanding,
    depths: ReadonlyMap<RowKey, number> | undefined,
): ReadonlySet<RowKey> {
    if (standing === undefined || parents === undefined) return set;
    const foldsOf = (key: RowKey): boolean | undefined => {
        if (typeof standing === "boolean") return standing;
        const depth = depths?.get(key);
        return depth === undefined ? undefined : standingFolds(standing, depth);
    };
    const moved = parents.filter((key) => {
        const folds = foldsOf(key);
        return folds !== undefined && !overrides.has(key) && set.has(key) !== folds;
    });
    if (moved.length === 0) return set;
    const next = new Set(set);
    for (const key of moved) {
        if (foldsOf(key) === true) next.add(key);
        else next.delete(key);
    }
    return next;
}

/**
 * The store transition — pure, like everything here. The effects come back
 * with the next store and the caller runs them; nothing waits in the store.
 *
 * @param store - The current store
 * @param a - The action
 * @returns The next store — `store` itself when nothing changed — and the
 *   effects the action must run
 */
export function planStoreReducer(store: PlanStore, a: PlanAction): PlanStoreStep {
    switch (a.t) {
        case "event": {
            const { state, effects } = planReducer(store.ui, a.e);
            if (state === store.ui && effects.length === 0) return { store, effects: NO_EFFECTS };
            // A toggle is the user's word on that row from now on (#813), kept only where it differs from what stands (#1901).
            let ui = state;
            let overrides = store.overrides;
            let standing = store.standing;
            if (a.e.t === "group.toggle") {
                const folded = ui.collapsed.has(a.e.key);
                const stands = typeof standing === "boolean"
                    ? standing
                    : typeof standing === "number" && a.e.depth !== undefined
                        ? standingFolds(standing, a.e.depth)
                        : undefined;
                if (stands !== undefined && folded === stands) {
                    if (overrides.has(a.e.key)) {
                        const next = new Map(overrides);
                        next.delete(a.e.key);
                        overrides = next.size === 0 ? NO_OVERRIDES : next;
                    }
                } else {
                    overrides = new Map(overrides).set(a.e.key, folded);
                }
            } else if (a.e.t === "groups.levels") {
                // The standing rule covers every parent by its depth; drop all per-row overrides (#1901) and any stale
                // evicted rows from `collapsed` whose depth is not in `a.e.keys` (they land under `standing` on arrival).
                overrides = overrides.size === 0 ? overrides : NO_OVERRIDES;
                standing = a.e.open;
                if (ui.collapsed.size > 0) {
                    const named = new Set(a.e.keys);
                    let extra = false;
                    for (const key of ui.collapsed) if (!named.has(key)) { extra = true; break; }
                    if (extra) {
                        const collapsed = new Set<RowKey>();
                        for (const key of ui.collapsed) if (named.has(key)) collapsed.add(key);
                        ui = { ...ui, collapsed };
                    }
                }
            } else if (a.e.t === "groups.set") {
                // Collapse all / Expand all stands for every parent read now and later (#1777); leave no per-row toggles (#1901).
                overrides = overrides.size === 0 ? overrides : NO_OVERRIDES;
                standing = a.e.collapsed;
                // Expanding all clears evicted parents that were folded without an override too.
                if (!a.e.collapsed && ui.collapsed.size > 0) ui = { ...ui, collapsed: NO_COLLAPSED };
            }
            const next = ui === store.ui && overrides === store.overrides && standing === store.standing
                ? store
                : { ...store, ui, overrides, standing };
            return { store: next, effects };
        }
        case "reconcile": {
            // Only a COMPLETE key set says a row is gone. A paged source's
            // resident rows are not all its rows, so it prunes nothing: a toggle
            // on a row in an unlanded window is kept for when it lands (#813).
            const alive = a.alive;
            const overrides = a.complete ? prunedMap(store.overrides, alive) : store.overrides;
            const fresh = [...a.declaredCollapsed].filter((key) => !store.seeded.has(key));
            // Expand all, standing, opens what a row declares too (#1777).
            const seedCollapsed = store.standing === false ? [] : fresh.filter((key) => collapsedBy(store.overrides, key, true));
            const collapsed = withStanding(
                grown(a.complete ? pruned(store.ui.collapsed, alive) : store.ui.collapsed, seedCollapsed),
                a.parents, overrides, store.standing, a.depths);
            const chartsExpanded = a.complete ? pruned(store.ui.chartsExpanded, alive) : store.ui.chartsExpanded;
            const grainChanged = a.declaredGrain !== store.declaredGrain;
            // Selection / focus follow their row out; a changed declared grain
            // clears both (grain changes rows — the `grain.set` rule), with no
            // `emit.grainChange`: the HOST changed it, echoing it back loops.
            const lives = (key: RowKey) => !a.complete || alive.has(key);
            const selected = !grainChanged && store.ui.selected !== null && lives(store.ui.selected)
                ? store.ui.selected : null;
            const focus = !grainChanged && store.ui.focus !== null && lives(store.ui.focus.key)
                ? store.ui.focus : null;
            const grain = grainChanged ? a.declaredGrain : store.ui.grain;
            // The bucket a click named goes with its row; a changed grain takes
            // the selected events too. Otherwise they stay: an event's element
            // may sit on a row not resident yet, and what is gone is the
            // inspector's to leave out (#1197).
            const selectedAt = selected === null ? null : store.ui.selectedAt;
            const elements = grainChanged ? NO_ELEMENTS : store.ui.elements;
            const seeded = grown(a.complete ? pruned(store.seeded, alive) : store.seeded, fresh);
            const uiSame = collapsed === store.ui.collapsed && chartsExpanded === store.ui.chartsExpanded
                && selected === store.ui.selected && selectedAt === store.ui.selectedAt && elements === store.ui.elements
                && focus === store.ui.focus && grain === store.ui.grain;
            if (uiSame && seeded === store.seeded && overrides === store.overrides && !grainChanged) {
                return { store, effects: NO_EFFECTS };
            }
            return {
                store: {
                    ...store,
                    seeded,
                    overrides,
                    declaredGrain: a.declaredGrain,
                    ui: uiSame ? store.ui : { ...store.ui, collapsed, chartsExpanded, selected, selectedAt, elements, focus, grain },
                },
                effects: NO_EFFECTS,
            };
        }
        case "seed": {
            const fresh = [...a.declaredCollapsed].filter((key) => !store.seeded.has(key));
            // A landed row the user already toggled keeps the toggle (#813), and Expand all, standing, opens what a row
            // declares too (#1777).
            const seedCollapsed = store.standing === false ? [] : fresh.filter((key) => collapsedBy(store.overrides, key, true));
            // What Collapse all or Expand all left standing, on each landed row with rows under it (#1777).
            const collapsed = withStanding(grown(store.ui.collapsed, seedCollapsed), a.parents, store.overrides, store.standing, a.depths);
            const seeded = grown(store.seeded, fresh);
            if (collapsed === store.ui.collapsed && seeded === store.seeded) return { store, effects: NO_EFFECTS };
            return {
                store: {
                    ...store,
                    seeded,
                    ui: collapsed === store.ui.collapsed ? store.ui : { ...store.ui, collapsed },
                },
                effects: NO_EFFECTS,
            };
        }
        case "external": {
            // When `a.collapse` is omitted, the host left folds untouched: keep overrides, standing, and collapsed as they are (#1901).
            // Otherwise the host's folds replace both overrides and any standing rule (#1777).
            const overrides = a.collapse === undefined || sameToggles(store.overrides, a.collapse) ? store.overrides : a.collapse;
            const standing = a.collapse === undefined ? store.standing : undefined;
            const foldsMoved = a.collapse !== undefined && (overrides !== store.overrides || store.standing !== undefined);
            let collapsed = store.ui.collapsed;
            if (foldsMoved) {
                // Every row whose collapse could have moved: the ones overridden
                // before or now, and the declared ones (a row no longer overridden
                // falls back to its declaration — `seeded` holds the declared
                // collapse already applied).
                const candidates = new Set<RowKey>([...store.ui.collapsed, ...store.seeded, ...overrides.keys()]);
                const nextCollapsed = new Set<RowKey>();
                for (const key of candidates) if (collapsedBy(overrides, key, store.seeded.has(key))) nextCollapsed.add(key);
                if (!sameKeys(store.ui.collapsed, nextCollapsed)) collapsed = nextCollapsed;
            }
            const chartsExpanded = sameKeys(store.ui.chartsExpanded, a.charts) ? store.ui.chartsExpanded : a.charts;
            const selected = a.selected;
            if (overrides === store.overrides && standing === store.standing && collapsed === store.ui.collapsed
                && chartsExpanded === store.ui.chartsExpanded && selected === store.ui.selected) {
                return { store, effects: NO_EFFECTS };
            }
            // The host selecting another row selects the row: no bucket, no events (#1197).
            const moved = selected !== store.ui.selected;
            const ui = moved
                ? { ...store.ui, collapsed, chartsExpanded, selected, selectedAt: null, elements: NO_ELEMENTS }
                : { ...store.ui, collapsed, chartsExpanded };
            return {
                store: { ...store, overrides, standing, ui },
                effects: NO_EFFECTS,
            };
        }
    }
}

/** Whether two sets hold the same keys. */
function sameKeys(a: ReadonlySet<RowKey>, b: ReadonlySet<RowKey>): boolean {
    if (a.size !== b.size) return false;
    for (const key of a) if (!b.has(key)) return false;
    return true;
}

/**
 * Whether two toggle maps say the same of the same rows (in any order).
 *
 * @param a - First toggle map
 * @param b - Second toggle map
 * @returns Whether both maps contain identical key/boolean pairs
 */
export function sameToggles(a: ReadonlyMap<RowKey, boolean>, b: ReadonlyMap<RowKey, boolean>): boolean {
    if (a.size !== b.size) return false;
    for (const [key, v] of a) if (b.get(key) !== v) return false;
    return true;
}
