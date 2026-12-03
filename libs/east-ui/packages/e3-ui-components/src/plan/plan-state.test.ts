/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { describe, it, expect } from 'vitest';
import { variant } from "@elaraai/east";
import {
    initialPlanState, planReducer, initialPlanStore, planStoreReducer,
    type PlanAction, type PlanEvent, type PlanUiState, type PlanStore,
} from './plan-state';

function run(s: PlanUiState, ...events: PlanEvent[]): { state: PlanUiState; effects: ReturnType<typeof planReducer>["effects"] } {
    let state = s;
    let effects: ReturnType<typeof planReducer>["effects"] = [];
    for (const e of events) {
        const out = planReducer(state, e);
        state = out.state;
        effects = out.effects;
    }
    return { state, effects };
}

const init = () => initialPlanState("resource", []);

describe('planReducer', () => {
    describe('esc ladder (strict, one rung per press)', () => {
        it('runs brush → focus → deselect, one rung at a time', () => {
            // Drag-cancel is the shared drag LAYER's escape; the machine's own
            // drag staging was dead code and is gone (#569).
            let s: PlanUiState = {
                ...init(),
                selected: "r1",
                brush: { active: true },
                focus: { kind: "links", key: "r1" },
            };
            s = run(s, { t: "key", key: "esc" }).state;
            expect(s.brush).toBeNull();
            expect(s.focus).not.toBeNull();

            s = run(s, { t: "key", key: "esc" }).state;
            expect(s.focus).toBeNull();
            expect(s.selected).toBe("r1");

            s = run(s, { t: "key", key: "esc" }).state;
            expect(s.selected).toBeNull();

            const idle = planReducer(s, { t: "key", key: "esc" });
            expect(idle.state).toBe(s);
            expect(idle.effects).toEqual([]);
        });
    });

    describe('selection', () => {
        it('first click selects and emits', () => {
            const { state, effects } = run(init(), { t: "row.select", key: "r1" });
            expect(state.selected).toBe("r1");
            expect(effects).toEqual([{ t: "emit.select", key: "r1" }]);
        });

        it('re-clicking the selected row is idempotent (no navigation)', () => {
            const before = run(init(), { t: "row.select", key: "r1" }).state;
            const { state, effects } = run(before, { t: "row.select", key: "r1" });
            expect(state).toBe(before);
            expect(effects).toEqual([]);
        });

        it('selecting another row moves the single selection', () => {
            const s1 = run(init(), { t: "row.select", key: "r1" }).state;
            const { state, effects } = run(s1, { t: "row.select", key: "r2" });
            expect(state.selected).toBe("r2");
            expect(effects).toEqual([{ t: "emit.select", key: "r2" }]);
        });

        it('a click on a row\'s plot names the bucket it fell in; the same row at another bucket moves only the bucket, and a click naming none keeps it (#1197)', () => {
            const at = variant("time", new Date("2026-10-14T00:00:00Z")) as never;
            const later = variant("time", new Date("2026-10-15T00:00:00Z")) as never;
            const a = run(init(), { t: "row.select", key: "r1", at });
            expect([a.state.selected, a.state.selectedAt]).toEqual(["r1", at]);
            expect(a.effects).toEqual([{ t: "emit.select", key: "r1" }]);
            // Another bucket of the same row: the row's callback does not fire again.
            const b = run(a.state, { t: "row.select", key: "r1", at: later });
            expect(b.state.selectedAt).toEqual(later);
            expect(b.effects).toEqual([]);
            // The same bucket again holds, and so does a click that names none —
            // what was clicked in the plot selects the row after the plot did.
            expect(planReducer(b.state, { t: "row.select", key: "r1", at: later }).state).toBe(b.state);
            expect(planReducer(b.state, { t: "row.select", key: "r1" }).state).toBe(b.state);
            // Another row by its gutter: no bucket.
            expect(run(b.state, { t: "row.select", key: "r2" }).state.selectedAt).toBeNull();
        });

        it('an event\'s click selects it and its row; Shift adds one and takes one out; a plain click selects the one (#1197, the Calendar\'s B15)', () => {
            const one = run(init(), { t: "element.select", key: "e1", row: "r1", additive: false });
            expect([one.state.selected, one.state.elements]).toEqual(["r1", ["e1"]]);
            expect(one.effects).toEqual([{ t: "emit.select", key: "r1" }]);
            const two = run(one.state, { t: "element.select", key: "e2", row: "r2", additive: true });
            expect([two.state.selected, two.state.elements]).toEqual(["r2", ["e1", "e2"]]);
            expect(run(two.state, { t: "element.select", key: "e1", row: "r1", additive: true }).state.elements).toEqual(["e2"]);
            const plain = run(two.state, { t: "element.select", key: "e2", row: "r2", additive: false });
            expect(plain.state.elements).toEqual(["e2"]);
            // The one selected event clicked again holds.
            expect(planReducer(plain.state, { t: "element.select", key: "e2", row: "r2", additive: false }).state).toBe(plain.state);
        });

        it('events selected from outside the canvas replace the selection whole, on their row; the same again holds; with no row, the events alone (#1198)', () => {
            const at = variant("time", new Date("2026-10-14T00:00:00Z")) as never;
            const before = run(init(),
                { t: "element.select", key: "e1", row: "r1", additive: false },
                { t: "row.select", key: "r9", at });
            // The overlaps chip's pair: both events, their row, no bucket.
            const pair = run(before.state, { t: "elements.select", keys: ["e2", "e3"], row: "r2" });
            expect([pair.state.selected, pair.state.elements, pair.state.selectedAt]).toEqual(["r2", ["e2", "e3"], null]);
            expect(pair.effects).toEqual([{ t: "emit.select", key: "r2" }]);
            // The same pair again: nothing moves.
            const again = planReducer(pair.state, { t: "elements.select", keys: ["e2", "e3"], row: "r2" });
            expect(again.state).toBe(pair.state);
            expect(again.effects).toEqual([]);
            // A banner's peer on the same row: the one event, and the row's callback does not fire again.
            const peer = run(pair.state, { t: "elements.select", keys: ["e3"], row: "r2" });
            expect([peer.state.selected, peer.state.elements]).toEqual(["r2", ["e3"]]);
            expect(peer.effects).toEqual([]);
            // No row draws them (the viewer hid the series): the events are selected, no row, and no row's callback.
            const hidden = run(pair.state, { t: "elements.select", keys: ["e4", "e5"], row: null });
            expect([hidden.state.selected, hidden.state.elements]).toEqual([null, ["e4", "e5"]]);
            expect(hidden.effects).toEqual([]);
        });

        it('selecting a row takes the events away; one esc clears the row, its bucket and the events', () => {
            const at = variant("time", new Date("2026-10-14T00:00:00Z")) as never;
            const events = run(init(),
                { t: "element.select", key: "e1", row: "r1", additive: false },
                { t: "element.select", key: "e2", row: "r1", additive: true });
            const row = run(events.state, { t: "row.select", key: "r1", at });
            expect([row.state.selected, row.state.elements, row.state.selectedAt]).toEqual(["r1", [], at]);
            // The row was selected already: its callback does not fire again.
            expect(row.effects).toEqual([]);
            const esc = run(events.state, { t: "key", key: "esc" });
            expect([esc.state.selected, esc.state.elements]).toEqual([null, []]);
            const escRow = run(row.state, { t: "key", key: "esc" });
            expect([escRow.state.selected, escRow.state.selectedAt]).toEqual([null, null]);
        });
    });

    describe('grain', () => {
        it('grain.set clears selection, keeps collapsed', () => {
            let s = initialPlanState("resource", ["g1"]);
            s = run(s, { t: "row.select", key: "r1" }).state;
            const { state, effects } = run(s, { t: "grain.set", grain: "group" });
            expect(state.grain).toBe("group");
            expect(state.selected).toBeNull();
            expect(state.collapsed.has("g1")).toBe(true);
            expect(effects).toEqual([{ t: "emit.grainChange", grain: "group" }]);
        });

        it('grain.set and g clear the events and the bucket too (#1197)', () => {
            const s = run(init(), { t: "element.select", key: "e1", row: "r1", additive: false }).state;
            for (const e of [{ t: "grain.set", grain: "group" }, { t: "key", key: "g" }] as const) {
                const { state } = run(s, e);
                expect([state.selected, state.elements, state.selectedAt]).toEqual([null, [], null]);
            }
        });

        it('grain.set to the current grain is a no-op', () => {
            const s = init();
            const out = planReducer(s, { t: "grain.set", grain: "resource" });
            expect(out.state).toBe(s);
            expect(out.effects).toEqual([]);
        });

        it('g cycles group → resource → group', () => {
            const g1 = run(init(), { t: "key", key: "g" });
            expect(g1.state.grain).toBe("group");
            const g2 = run(g1.state, { t: "key", key: "g" });
            expect(g2.state.grain).toBe("resource");
            expect(g2.effects).toEqual([{ t: "emit.grainChange", grain: "resource" }]);
        });
    });

    describe('groups', () => {
        it('toggle flips collapse and reports the new expansion', () => {
            const a = run(initialPlanState("resource", ["g1"]), { t: "group.toggle", key: "g1" });
            expect(a.state.collapsed.has("g1")).toBe(false);
            expect(a.effects).toEqual([{ t: "emit.groupToggle", key: "g1", expanded: true }]);
            const b = run(a.state, { t: "group.toggle", key: "g1" });
            expect(b.state.collapsed.has("g1")).toBe(true);
            expect(b.effects).toEqual([{ t: "emit.groupToggle", key: "g1", expanded: false }]);
        });
    });

    describe('brush / slice handoff', () => {
        it('commit emits slice.setRange and never stores a window', () => {
            // Windows are INSTANTS on the axis's arm (#631) — the component
            // writes them as the slice arm the axis speaks.
            const min = variant("time", new Date("2026-07-06T00:00:00Z"));
            const max = variant("time", new Date("2026-08-03T00:00:00Z"));
            const down = run(init(), { t: "brush.down" });
            expect(down.state.brush).toEqual({ active: true });
            const { state, effects } = run(down.state, { t: "brush.commit", min: min as never, max: max as never });
            expect(state.brush).toBeNull();
            expect(effects).toEqual([{ t: "slice.setRange", min, max }]);
        });

        // NO brush.preview event: mid-drag previews write the slice DIRECTLY
        // from the HorizonBrush, frame-coalesced — a store round-trip cost a
        // full canvas render per pointer step before the drain's write (#609).

        it('clear emits slice.clearRange', () => {
            const { state, effects } = run(init(), { t: "brush.clear" });
            expect(state.brush).toBeNull();
            expect(effects).toEqual([{ t: "slice.clearRange" }]);
        });

        it('brush.up disarms the esc rung with NO slice write; idle it is identity (#615)', () => {
            // The sub-threshold release emits neither commit nor clear — the
            // rung must still settle, or the next Escape is silently eaten.
            const down = run(init(), { t: "brush.down" });
            const { state, effects } = run(down.state, { t: "brush.up" });
            expect(state.brush).toBeNull();
            expect(effects).toEqual([]);
            const idle = planReducer(state, { t: "brush.up" });
            expect(idle.state).toBe(state);
        });

        it('resolution.set is a pure window write: the period\'s preset, or the window about a cell\'s middle (#1740)', () => {
            const { state, effects } = run(init(), { t: "resolution.set", resolution: "day" });
            expect(state).toEqual(init());
            expect(effects).toEqual([{ t: "window.preset", period: "day" }]);
            expect(run(init(), { t: "resolution.set", resolution: "week", about: 1_000 }).effects).toEqual([{ t: "window.preset", period: "week", about: 1_000 }]);
        });
    });

    describe('row focus (R1 links / R2 expand) — one per canvas', () => {
        it('links focus toggles on the same row and switches rows in one step', () => {
            const on = run(init(), { t: "focus.links", key: "p214" });
            expect(on.state.focus).toEqual({ kind: "links", key: "p214" });
            const moved = run(on.state, { t: "focus.links", key: "p208" });
            expect(moved.state.focus).toEqual({ kind: "links", key: "p208" });
            const off = run(moved.state, { t: "focus.links", key: "p208" });
            expect(off.state.focus).toBeNull();
        });

        it('invoking the other control returns the first (one active per canvas)', () => {
            const links = run(init(), { t: "focus.links", key: "p214" });
            const expand = run(links.state, { t: "focus.expand", key: "h4p13" });
            expect(expand.state.focus).toEqual({ kind: "expand", key: "h4p13" });
        });

        it('focus.expand focuses the row; focus.clear returns', () => {
            const focused = run(init(), { t: "focus.expand", key: "r1" });
            expect(focused.state.focus).toEqual({ kind: "expand", key: "r1" });
            expect(run(focused.state, { t: "focus.clear" }).state.focus).toBeNull();
        });

        it('grain.set returns any active focus (grain changes rows)', () => {
            const focused = run(init(), { t: "focus.links", key: "p214" }).state;
            const { state } = run(focused, { t: "grain.set", grain: "group" });
            expect(state.focus).toBeNull();
        });

        it('a links focus opens the band its other rows fold into, and folds it again; another row\'s focus starts it folded; under no links focus it does nothing (#1680\'s review)', () => {
            const on = run(init(), { t: "focus.links", key: "p214" }).state;
            const open = run(on, { t: "focus.others" }).state;
            expect(open.focus).toEqual({ kind: "links", key: "p214", others: true });
            expect(run(open, { t: "focus.others" }).state.focus).toEqual({ kind: "links", key: "p214", others: false });
            expect(run(open, { t: "focus.links", key: "p208" }).state.focus).toEqual({ kind: "links", key: "p208" });
            // Esc returns, whatever the band.
            expect(run(open, { t: "key", key: "esc" }).state.focus).toBeNull();
            const expand = run(init(), { t: "focus.expand", key: "r1" }).state;
            expect(planReducer(expand, { t: "focus.others" }).state).toBe(expand);
            const idle = init();
            expect(planReducer(idle, { t: "focus.others" }).state).toBe(idle);
        });
    });

    // NO cursor state: the hover hairline + ruler chip are DOM chrome written
    // by the canvas's cursor controller (#609) — a pointermove renders nothing.

    describe('charts', () => {
        it('toggle flips spark ↔ expanded per row', () => {
            const a = run(init(), { t: "chart.toggle", key: "ontime" });
            expect(a.state.chartsExpanded.has("ontime")).toBe(true);
            const b = run(a.state, { t: "chart.toggle", key: "ontime" });
            expect(b.state.chartsExpanded.has("ontime")).toBe(false);
        });
    });

    describe('keyboard pans', () => {
        it('n scrolls to now, [ and ] pan one bucket', () => {
            expect(run(init(), { t: "key", key: "n" }).effects).toEqual([{ t: "scroll.toNow" }]);
            expect(run(init(), { t: "key", key: "[" }).effects).toEqual([{ t: "pan", buckets: -1 }]);
            expect(run(init(), { t: "key", key: "]" }).effects).toEqual([{ t: "pan", buckets: 1 }]);
        });

        it('a pan event is a pure slice write of N periods; zero is identity (#570)', () => {
            const s = init();
            const out = run(s, { t: "pan", buckets: 3 });
            expect(out.state).toBe(s);
            expect(out.effects).toEqual([{ t: "pan", buckets: 3 }]);
            const idle = planReducer(s, { t: "pan", buckets: 0 });
            expect(idle.state).toBe(s);
            expect(idle.effects).toEqual([]);
        });
    });
});

describe('planStoreReducer (#610)', () => {
    const store0 = () => initialPlanStore("resource", ["g1"]);
    const step = (s: PlanStore, e: PlanEvent) => planStoreReducer(s, { t: "event", e });
    const event = (s: PlanStore, e: PlanEvent) => step(s, e).store;
    const act = (s: PlanStore, a: PlanAction) => planStoreReducer(s, a).store;
    const keys = (...k: string[]) => new Set(k);

    describe('event actions', () => {
        it('a no-op event returns the store identity and no effects', () => {
            const s = store0();
            const out = step(s, { t: "key", key: "esc" });
            expect(out.store).toBe(s);
            expect(out.effects).toEqual([]);
        });

        it('an effectless transition changes ui and returns no effects', () => {
            const s = store0();
            const out = step(s, { t: "chart.toggle", key: "c1" });
            expect(out.store.ui.chartsExpanded.has("c1")).toBe(true);
            expect(out.effects).toEqual([]);
        });

        it('an effectful event returns its effects with the transition — the store identity when ui is unchanged (#815)', () => {
            const s = store0();
            const selected = step(s, { t: "row.select", key: "r1" });
            expect(selected.store.ui.selected).toBe("r1");
            expect(selected.effects).toEqual([{ t: "emit.select", key: "r1" }]);
            // resolution.set transitions to the SAME ui but still delivers its
            // window write — as data the caller runs, never a batch held in the
            // store for a later drain to find (where a second effectful event
            // in one handler replaced the first).
            const res = step(selected.store, { t: "resolution.set", resolution: "day" });
            expect(res.store).toBe(selected.store);
            expect(res.effects).toEqual([{ t: "window.preset", period: "day" }]);
        });
    });

    describe('reconcile (a host data commit)', () => {
        it('keeps every entry whose row survives — the whole store by identity', () => {
            let s = store0();
            s = event(s, { t: "row.select", key: "r1" });
            s = event(s, { t: "chart.toggle", key: "c1" });
            s = event(s, { t: "focus.expand", key: "r1" });
            const out = act(s, {
                t: "reconcile", complete: true, alive: keys("g1", "r1", "c1"),
                declaredCollapsed: keys("g1"), declaredGrain: "resource",
            });
            expect(out).toBe(s);
            expect(out.ui.selected).toBe("r1");
            expect(out.ui.focus).toEqual({ kind: "expand", key: "r1" });
            expect(out.ui.chartsExpanded.has("c1")).toBe(true);
            expect(out.ui.collapsed.has("g1")).toBe(true);
        });

        it('a links focus keeps the band its other rows fold into open across a data commit (#1680\'s review)', () => {
            let s = store0();
            s = event(s, { t: "focus.links", key: "r1" });
            s = event(s, { t: "focus.others" });
            const out = act(s, {
                t: "reconcile", complete: true, alive: keys("g1", "r1"),
                declaredCollapsed: keys("g1"), declaredGrain: "resource",
            });
            expect(out.ui.focus).toEqual({ kind: "links", key: "r1", others: true });
        });

        it('drops selection / focus / collapse / chart entries for vanished rows', () => {
            let s = store0();
            s = event(s, { t: "row.select", key: "r1" });
            s = event(s, { t: "chart.toggle", key: "c1" });
            s = event(s, { t: "focus.links", key: "r2" });
            const out = act(s, {
                t: "reconcile", complete: true, alive: keys("r3"),
                declaredCollapsed: keys(), declaredGrain: "resource",
            });
            expect(out.ui.selected).toBeNull();
            expect(out.ui.focus).toBeNull();
            expect(out.ui.chartsExpanded.size).toBe(0);
            expect(out.ui.collapsed.size).toBe(0);
            // The positional state has no row to lose.
            expect(out.ui.grain).toBe("resource");
        });

        it('a declared-collapsed group the user opened is NOT re-collapsed', () => {
            let s = store0();                                          // g1 declared + seeded
            s = event(s, { t: "group.toggle", key: "g1" });            // user opens it
            expect(s.ui.collapsed.has("g1")).toBe(false);
            const out = act(s, {
                t: "reconcile", complete: true, alive: keys("g1", "r1"),
                declaredCollapsed: keys("g1"), declaredGrain: "resource",
            });
            expect(out.ui.collapsed.has("g1")).toBe(false);
        });

        it('a NEVER-SEEN declared key seeds collapsed once', () => {
            const s = store0();
            const out = act(s, {
                t: "reconcile", complete: true, alive: keys("g1", "g2"),
                declaredCollapsed: keys("g1", "g2"), declaredGrain: "resource",
            });
            expect(out.ui.collapsed.has("g2")).toBe(true);
            // ... and only once: opening it survives the next reconcile.
            const opened = event(out, { t: "group.toggle", key: "g2" });
            const again = act(opened, {
                t: "reconcile", complete: true, alive: keys("g1", "g2"),
                declaredCollapsed: keys("g1", "g2"), declaredGrain: "resource",
            });
            expect(again.ui.collapsed.has("g2")).toBe(false);
        });

        it('a vanished-then-returning declared key is a NEW row and re-seeds', () => {
            let s = store0();
            s = event(s, { t: "group.toggle", key: "g1" });            // user opens g1
            const gone = act(s, {
                t: "reconcile", complete: true, alive: keys("r1"),
                declaredCollapsed: keys(), declaredGrain: "resource",
            });
            const back = act(gone, {
                t: "reconcile", complete: true, alive: keys("g1", "r1"),
                declaredCollapsed: keys("g1"), declaredGrain: "resource",
            });
            expect(back.ui.collapsed.has("g1")).toBe(true);
        });

        it('a changed declared grain adopts and clears selection + focus', () => {
            let s = store0();
            s = event(s, { t: "row.select", key: "r1" });
            s = event(s, { t: "focus.links", key: "r1" });
            const out = planStoreReducer(s, {
                t: "reconcile", complete: true, alive: keys("r1"),
                declaredCollapsed: keys(), declaredGrain: "group",
            });
            expect(out.store.ui.grain).toBe("group");
            expect(out.store.ui.selected).toBeNull();
            expect(out.store.ui.focus).toBeNull();
            // No emit.grainChange: the HOST changed it; echoing it back loops.
            expect(out.effects).toEqual([]);
        });

        it('the bucket goes with its row; the events stay unless the declared grain changed (#1197)', () => {
            const at = variant("time", new Date("2026-10-14T00:00:00Z")) as never;
            const row = event(store0(), { t: "row.select", key: "r1", at });
            const gone = act(row, { t: "reconcile", complete: true, alive: keys("r2"), declaredCollapsed: keys(), declaredGrain: "resource" });
            expect([gone.ui.selected, gone.ui.selectedAt]).toEqual([null, null]);
            const events = event(store0(), { t: "element.select", key: "e1", row: "r1", additive: false });
            // An event's element may sit on a row not resident yet: what is gone is the inspector's to leave out.
            const kept = act(events, { t: "reconcile", complete: true, alive: keys("r2"), declaredCollapsed: keys(), declaredGrain: "resource" });
            expect(kept.ui.elements).toEqual(["e1"]);
            const regrained = act(events, { t: "reconcile", complete: true, alive: keys("r1"), declaredCollapsed: keys(), declaredGrain: "group" });
            expect(regrained.ui.elements).toEqual([]);
        });
    });

    describe('seed (rows arrived without a data change)', () => {
        it('applies never-seen declared collapse and drops nothing', () => {
            let s = store0();
            s = event(s, { t: "row.select", key: "r1" });
            const out = act(s, { t: "seed", declaredCollapsed: keys("g1", "late") });
            expect(out.ui.collapsed.has("late")).toBe(true);
            expect(out.ui.collapsed.has("g1")).toBe(true);
            expect(out.ui.selected).toBe("r1");
        });

        it('is the store identity when every declared key is seeded — and an opened group stays open', () => {
            let s = store0();
            expect(act(s, { t: "seed", declaredCollapsed: keys("g1") })).toBe(s);
            s = event(s, { t: "group.toggle", key: "g1" });            // user opens it
            const out = act(s, { t: "seed", declaredCollapsed: keys("g1") });
            expect(out).toBe(s);
            expect(out.ui.collapsed.has("g1")).toBe(false);
        });
    });

    describe('the user\'s toggles outlive the component (#813)', () => {
        it('a toggle records the user\'s word on that row; nothing else does', () => {
            let s = store0();
            s = event(s, { t: "group.toggle", key: "g1" });            // opens the declared-collapsed g1
            s = event(s, { t: "group.toggle", key: "g2" });            // collapses the undeclared g2
            s = event(s, { t: "row.select", key: "r1" });
            s = event(s, { t: "chart.toggle", key: "c1" });
            expect([...s.overrides]).toEqual([["g1", false], ["g2", true]]);
        });

        it('a restored store keeps each toggle; only rows never touched take the declaration', () => {
            const s = initialPlanStore("resource", ["g1", "g3"], {
                collapse: [["g1", false], ["g2", true]],
                charts: ["c1"],
            });
            expect(s.ui.collapsed.has("g1")).toBe(false);           // declared, but the user opened it
            expect(s.ui.collapsed.has("g2")).toBe(true);            // the user collapsed it
            expect(s.ui.collapsed.has("g3")).toBe(true);            // declared, untouched
            expect(s.ui.chartsExpanded.has("c1")).toBe(true);
            expect(s.ui.selected).toBeNull();                       // selection is never restored
        });

        it('a row that lands later keeps its restored toggle — seeded or reconciled', () => {
            const s = initialPlanStore("resource", [], { collapse: [["late", false]], charts: [] });
            const seeded = act(s, { t: "seed", declaredCollapsed: keys("late", "other") });
            expect(seeded.ui.collapsed.has("late")).toBe(false);
            expect(seeded.ui.collapsed.has("other")).toBe(true);
            const reconciled = act(s, {
                t: "reconcile", complete: true, alive: keys("late"),
                declaredCollapsed: keys("late"), declaredGrain: "resource",
            });
            expect(reconciled.ui.collapsed.has("late")).toBe(false);
        });

        it('an INCOMPLETE key set (a paged source\'s resident rows) prunes nothing', () => {
            let s = initialPlanStore("resource", [], { collapse: [["g9", true]], charts: ["c9"] });
            s = event(s, { t: "row.select", key: "r9" });
            // Nothing resident yet — the window holding g9, c9 and r9 has not landed.
            const out = act(s, {
                t: "reconcile", complete: false, alive: keys(),
                declaredCollapsed: keys(), declaredGrain: "resource",
            });
            expect(out).toBe(s);
            // A complete one drops what is gone — overrides included.
            const pruned = act(s, {
                t: "reconcile", complete: true, alive: keys(),
                declaredCollapsed: keys(), declaredGrain: "resource",
            });
            expect(pruned.overrides.size).toBe(0);
            expect(pruned.ui.collapsed.size).toBe(0);
            expect(pruned.ui.chartsExpanded.size).toBe(0);
            expect(pruned.ui.selected).toBeNull();
        });
    });

    describe('external (the host wrote a bound ui state, #824)', () => {
        const external = (selected: string | null, collapse: [string, boolean][], charts: string[]): PlanAction =>
            ({ t: "external", selected, collapse: new Map(collapse), charts: new Set(charts) });

        it('replaces the selection, the overrides and the charts — and fires no callback', () => {
            const out = planStoreReducer(store0(), external("r1", [["g2", true]], ["c1"]));
            expect(out.store.ui.selected).toBe("r1");
            expect([...out.store.overrides]).toEqual([["g2", true]]);
            expect(out.store.ui.collapsed.has("g2")).toBe(true);
            expect(out.store.ui.chartsExpanded.has("c1")).toBe(true);
            // The host made the change: nothing is echoed back to it.
            expect(out.effects).toEqual([]);
        });

        it('a row in neither list follows its declaration — an opened declared fold closes again', () => {
            const opened = act(store0(), external(null, [["g1", false]], []));   // g1 is declared collapsed
            expect(opened.ui.collapsed.has("g1")).toBe(false);
            const back = act(opened, external(null, [], []));
            expect(back.ui.collapsed.has("g1")).toBe(true);
            // A row the user folded that is not declared opens when the host drops it.
            const folded = act(store0(), external(null, [["g2", true]], []));
            expect(act(folded, external(null, [], [])).ui.collapsed.has("g2")).toBe(false);
        });

        it('the same state again is the store identity — the canvas renders nothing for a write that moved nothing', () => {
            const s = act(store0(), external("r1", [["g2", true]], ["c1"]));
            expect(act(s, external("r1", [["g2", true]], ["c1"]))).toBe(s);
            // Order does not matter to a set.
            const two = act(store0(), external(null, [["a", true], ["b", false]], ["x", "y"]));
            expect(act(two, external(null, [["b", false], ["a", true]], ["y", "x"]))).toBe(two);
        });

        it('the host selecting another row takes the events and the bucket away; the same row keeps them (#1197)', () => {
            const s = event(store0(), { t: "element.select", key: "e1", row: "r1", additive: false });
            const moved = act(s, external("r2", [], []));
            expect([moved.ui.selected, moved.ui.elements]).toEqual(["r2", []]);
            expect(act(s, external("r1", [["g2", true]], [])).ui.elements).toEqual(["e1"]);
        });

        it('keeps the row focus, the grain and the brush — the bound state names none of them', () => {
            let s = store0();
            s = event(s, { t: "focus.links", key: "r1" });
            s = event(s, { t: "grain.set", grain: "group" });
            s = event(s, { t: "focus.expand", key: "r2" });
            const out = act(s, external("r3", [], []));
            expect(out.ui.focus).toEqual({ kind: "expand", key: "r2" });
            expect(out.ui.grain).toBe("group");
        });

        it('omitting collapse keeps standing, overrides and collapsed untouched while passing an empty map clears standing (#1901)', () => {
            let s = store0();
            s = event(s, { t: "groups.set", keys: ["g1", "g2"], collapsed: true });
            expect([s.standing, s.overrides.size]).toEqual([true, 0]);
            const kept = act(s, { t: "external", selected: "r1", charts: new Set(["c1"]) });
            expect(kept.standing).toBe(true);
            expect(kept.ui.selected).toBe("r1");
            expect(kept.ui.collapsed.has("g1")).toBe(true);
            expect(kept.ui.collapsed.has("g2")).toBe(true);
            // Passing an explicit empty map replaces folds and clears standing, returning rows to their declarations.
            const cleared = act(kept, external("r1", [], ["c1"]));
            expect(cleared.standing).toBeUndefined();
            expect(cleared.ui.collapsed.has("g1")).toBe(true);   // g1 declared collapsed
            expect(cleared.ui.collapsed.has("g2")).toBe(false);  // g2 not declared collapsed
        });
    });

    describe('standing folds keep overrides minimal (#1901)', () => {
        it('bulk folds leave standing and empty overrides regardless of how many parents exist', () => {
            const parents = Array.from({ length: 500 }, (_u, i) => `h${i}`);
            const depths = new Map(parents.map((k, i) => [k, i % 3] as const));
            let s = initialPlanStore("resource", ["h0"]);
            // Prior hand toggles are replaced when a bulk fold runs.
            s = event(s, { t: "group.toggle", key: "h0" });
            s = event(s, { t: "group.toggle", key: "h1" });
            expect(s.overrides.size).toBe(2);

            s = event(s, { t: "groups.set", keys: parents, collapsed: true });
            expect(s.standing).toBe(true);
            expect(s.overrides.size).toBe(0);
            expect(s.ui.collapsed.size).toBe(500);

            s = event(s, { t: "groups.levels", keys: parents, depths, open: 2 });
            expect(s.standing).toBe(2);
            expect(s.overrides.size).toBe(0);
            expect(s.ui.collapsed.has("h0")).toBe(false); // depth 0 < 2
            expect(s.ui.collapsed.has("h1")).toBe(false); // depth 1 < 2
            expect(s.ui.collapsed.has("h2")).toBe(true);  // depth 2 >= 2

            s = event(s, { t: "groups.set", keys: parents, collapsed: false });
            expect(s.standing).toBe(false);
            expect(s.overrides.size).toBe(0);
            expect(s.ui.collapsed.size).toBe(0);
        });

        it('toggling a row away from standing records 1 override and toggling it back removes it (boolean and numeric standing)', () => {
            let s = initialPlanStore("resource", []);
            // Boolean standing: Collapse all (true).
            s = event(s, { t: "groups.set", keys: ["h1", "h2"], collapsed: true });
            s = event(s, { t: "group.toggle", key: "h1" });
            expect([...s.overrides]).toEqual([["h1", false]]);
            s = event(s, { t: "group.toggle", key: "h1" });
            expect(s.overrides.size).toBe(0);

            // Boolean standing: Expand all (false).
            s = event(s, { t: "groups.set", keys: ["h1", "h2"], collapsed: false });
            s = event(s, { t: "group.toggle", key: "h2" });
            expect([...s.overrides]).toEqual([["h2", true]]);
            s = event(s, { t: "group.toggle", key: "h2" });
            expect(s.overrides.size).toBe(0);

            // Numeric standing: 2 levels open (depth 0,1 open; depth 2 folded).
            const depths = new Map([["h1", 0], ["l1", 1], ["p1", 2]]);
            s = event(s, { t: "groups.levels", keys: ["h1", "l1", "p1"], depths, open: 2 });
            expect(s.overrides.size).toBe(0);
            // Fold l1 (depth 1 -> differs from open) then reopen it -> override removed.
            s = event(s, { t: "group.toggle", key: "l1", depth: 1 });
            expect([...s.overrides]).toEqual([["l1", true]]);
            s = event(s, { t: "group.toggle", key: "l1", depth: 1 });
            expect(s.overrides.size).toBe(0);
            // Open p1 (depth 2 -> differs from folded) then refold it -> override removed.
            s = event(s, { t: "group.toggle", key: "p1", depth: 2 });
            expect([...s.overrides]).toEqual([["p1", false]]);
            s = event(s, { t: "group.toggle", key: "p1", depth: 2 });
            expect(s.overrides.size).toBe(0);
            // Without depth passed, numeric standing safely retains the override.
            s = event(s, { t: "group.toggle", key: "p1" });
            expect([...s.overrides]).toEqual([["p1", false]]);
            s = event(s, { t: "group.toggle", key: "p1" });
            expect([...s.overrides]).toEqual([["p1", true]]);
        });

        it('groups.levels prunes evicted keys outside its named keys from collapsed so stale folds do not linger', () => {
            let s = initialPlanStore("resource", []);
            s = event(s, { t: "groups.set", keys: ["h1"], collapsed: true });
            s = act(s, { t: "seed", declaredCollapsed: keys(), parents: ["evicted-h2"] });
            expect(s.ui.collapsed.has("evicted-h2")).toBe(true);
            // Level 1 over resident h1 drops evicted-h2 from collapsed; it will take its depth rule when its window lands.
            s = event(s, { t: "groups.levels", keys: ["h1", "l1"], depths: new Map([["h1", 0], ["l1", 1]]), open: 1 });
            expect(s.ui.collapsed.has("evicted-h2")).toBe(false);
            expect(s.ui.collapsed.has("h1")).toBe(false);
            expect(s.ui.collapsed.has("l1")).toBe(true);
            // When evicted-h2 lands at depth 0 it stays open; an evicted press at depth 2 lands folded.
            s = act(s, { t: "seed", declaredCollapsed: keys(), parents: ["evicted-h2", "evicted-p2"], depths: new Map([["evicted-h2", 0], ["evicted-p2", 2]]) });
            expect(s.ui.collapsed.has("evicted-h2")).toBe(false);
            expect(s.ui.collapsed.has("evicted-p2")).toBe(true);
        });
    });
});
