/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 */
import { expect, test } from "vitest";
import { none, some, variant } from "@elaraai/east";
import { createPlanController } from "./controller/index.js";
import { initialPlanStore, planStoreReducer, type PlanAction, type PlanStore } from "./plan-state.js";
import { GROUP_H, ROW_H, restUi, skeletonHeight, type PlanRootValue, type PlanWireRow, type RowHeightFacts, type WindowSkeleton } from "./model.js";
import { persistedOf, type PlanPersisted } from "./persisted.js";
import { blocksSource, oneBlock, rowId, rowKey } from "./plan.test-utils.js";

test("bulk folds include nested parents, retain selection, leave standing with empty overrides, and survive reconciliation and page eviction (#1901)", () => {
    const keys = ["hall-a", "press-a1", "hall-b"];
    let store = initialPlanStore("group", ["hall-b"]);
    store = { ...store, ui: { ...store.ui, selected: "press-a1", elements: ["job-1"], chartsExpanded: new Set(["sheets"]) } };
    for (const collapsed of [false, true, false]) {
        store = planStoreReducer(store, { t: "event", e: { t: "groups.set", keys, collapsed } }).store;
        expect(store.ui.grain).toBe("resource");
        expect(keys.map(key => store.ui.collapsed.has(key))).toEqual(keys.map(() => collapsed));
        expect(store.standing).toBe(collapsed);
        expect(store.overrides.size).toBe(0);
        expect(store.ui.selected).toBe("press-a1");
        expect(store.ui.elements).toEqual(["job-1"]);
        expect([...store.ui.chartsExpanded]).toEqual(["sheets"]);
        store = planStoreReducer(store, { t: "reconcile", complete: false, alive: new Set(["hall-b"]),
            declaredCollapsed: new Set(["hall-b"]), declaredGrain: "group", parents: ["hall-b"] }).store;
        expect(store.standing).toBe(collapsed);
        expect(store.overrides.size).toBe(0);
        expect(store.ui.collapsed.has("hall-b")).toBe(collapsed);
    }
    const restored = initialPlanStore("resource", keys, { collapse: store.overrides, charts: store.ui.chartsExpanded, standing: store.standing });
    expect([...restored.ui.collapsed]).toEqual([]);
});

/** A store driven by actions, read as it goes. */
function driven(start: PlanStore) {
    let store = start;
    return {
        get store() { return store; },
        act(a: PlanAction) { store = planStoreReducer(store, a).store; },
        folded(...keys: string[]) { return keys.map((key) => store.ui.collapsed.has(key)); },
    };
}

test("Collapse all stands until Expand all: every parent read later arrives folded, but one opened by hand (#1777)", () => {
    const s = driven(initialPlanStore("resource", []));
    s.act({ t: "event", e: { t: "groups.set", keys: ["hall-a"], collapsed: true } });
    expect(s.store.standing).toBe(true);
    // A window lands holding a hall and a press group under it, never seen: both arrive folded.
    s.act({ t: "seed", declaredCollapsed: new Set(), parents: ["hall-b", "press-b1"] });
    expect(s.folded("hall-b", "press-b1")).toEqual([true, true]);
    // Opened by hand, the hall stays open as its window leaves and lands again.
    s.act({ t: "event", e: { t: "group.toggle", key: "hall-b" } });
    s.act({ t: "seed", declaredCollapsed: new Set(), parents: ["hall-b", "press-b1"] });
    expect(s.folded("hall-b", "press-b1")).toEqual([false, true]);
    // A data commit's rows take what stands too.
    s.act({ t: "reconcile", complete: false, alive: new Set(["hall-c"]), declaredCollapsed: new Set(), declaredGrain: "resource", parents: ["hall-c"] });
    expect(s.folded("hall-c")).toEqual([true]);
    // A landing that moves nothing leaves the store as it was.
    const before = s.store;
    s.act({ t: "seed", declaredCollapsed: new Set(), parents: ["hall-c"] });
    expect(s.store).toBe(before);
});

test("Expand all stands too: a parent read later arrives open, what it declares and what Collapse all folded alike (#1777)", () => {
    const s = driven(initialPlanStore("resource", []));
    s.act({ t: "event", e: { t: "groups.set", keys: ["hall-a"], collapsed: true } });
    // Folded by what stood, then evicted: the controller's Expand all does not name it.
    s.act({ t: "seed", declaredCollapsed: new Set(), parents: ["press-b1"] });
    s.act({ t: "event", e: { t: "groups.set", keys: ["hall-a"], collapsed: false } });
    expect(s.store.standing).toBe(false);
    expect(s.folded("hall-a", "press-b1")).toEqual([false, false]);
    // Its window lands again, open; and a hall that declares itself folded lands open.
    s.act({ t: "seed", declaredCollapsed: new Set(["hall-e"]), parents: ["press-b1", "hall-e"] });
    expect(s.folded("press-b1", "hall-e")).toEqual([false, false]);
    // Folded by hand, a hall stays folded as it lands again.
    s.act({ t: "event", e: { t: "group.toggle", key: "hall-e" } });
    s.act({ t: "seed", declaredCollapsed: new Set(["hall-e"]), parents: ["hall-e"] });
    expect(s.folded("hall-e")).toEqual([true]);
});

test("a host's folds replace what stands; a write that leaves them leaves every row as it is (#1777)", () => {
    const s = driven(initialPlanStore("resource", []));
    s.act({ t: "event", e: { t: "groups.set", keys: ["hall-a"], collapsed: true } });
    s.act({ t: "seed", declaredCollapsed: new Set(), parents: ["hall-b"] });
    // The host selects a row and leaves the folds: the hall folded by what stands stays folded, and it still stands.
    s.act({ t: "external", selected: "press-a1", charts: new Set() });
    expect(s.folded("hall-a", "hall-b")).toEqual([true, true]);
    expect(s.store.standing).toBe(true);
    // The host clears every fold: what stood goes, and the rows fall back to what they declare.
    s.act({ t: "external", selected: null, collapse: new Map(), charts: new Set() });
    expect(s.store.standing).toBeUndefined();
    expect(s.folded("hall-a", "hall-b")).toEqual([false, false]);
    s.act({ t: "seed", declaredCollapsed: new Set(), parents: ["hall-c"] });
    expect(s.folded("hall-c")).toEqual([false]);
});

test("what stands outlives a remount: storage keeps it, and a restored Expand all opens what a row declares (#1777)", () => {
    expect(persistedOf({ collapse: [], charts: [], anchor: null, standing: true }).standing).toBe(true);
    expect(persistedOf({ collapse: [], charts: [], anchor: null, standing: "yes" })).not.toHaveProperty("standing");
    const opened = initialPlanStore("resource", ["hall-a"], { collapse: [], charts: [], standing: false });
    expect(opened.standing).toBe(false);
    expect(opened.ui.collapsed.has("hall-a")).toBe(false);
    const s = driven(initialPlanStore("resource", [], { collapse: [], charts: [], standing: true }));
    s.act({ t: "seed", declaredCollapsed: new Set(), parents: ["hall-b"] });
    expect(s.folded("hall-b")).toEqual([true]);
});

test("a window's height asks whether each of its rows has rows under it, for what stands to fold it (#1777)", () => {
    const facts = (kind: RowHeightFacts["kind"]): RowHeightFacts => ({ explicit: undefined, diagnostic: false, twoLine: false, kind });
    const sk: WindowSkeleton = {
        keys: ["hall", "press"], parents: [-1, 0], top: [true, false], pinned: [false, false], declared: [false, false],
        parent: [true, false], facts: [facts({ t: "group", strip: false }), facts({ t: "row" })],
    };
    const chartsExpanded = new Set<string>();
    // Folded as a parent, its press is hidden; open, the press draws under it.
    expect(skeletonHeight(sk, { grain: "resource", collapsed: (_key, _declared, parent) => parent, chartsExpanded }, false)).toBe(GROUP_H);
    expect(skeletonHeight(sk, { grain: "resource", collapsed: () => false, chartsExpanded }, false)).toBe(GROUP_H + ROW_H);
});

test("at rest is what stands: a window read under Collapse all lands folded, under Expand all open, its declaration aside (#1777)", () => {
    const facts = (kind: RowHeightFacts["kind"]): RowHeightFacts => ({ explicit: undefined, diagnostic: false, twoLine: false, kind });
    // A hall declaring itself folded, a press under it.
    const sk: WindowSkeleton = {
        keys: ["hall", "press"], parents: [-1, 0], top: [true, false], pinned: [false, false], declared: [true, false],
        parent: [true, false], facts: [facts({ t: "group", strip: false }), facts({ t: "row" })],
    };
    expect([undefined, true, false].map((standing) => skeletonHeight(sk, restUi("resource", standing), false)))
        .toEqual([GROUP_H, GROUP_H, GROUP_H + ROW_H]);
});

test("allGroupsFolded is true only when every visible and offscreen parent is folded (#1817, agreed 29 Nov 2026)", () => {
    const gutter = (label: string) => ({ label, id: false, sub: none, value: none, meta: none, stacked: false, swatches: [] });
    const row = (key: string, parent?: string, collapsed = false): PlanWireRow => ({
        id: rowId(key),
        parent: parent === undefined ? none : some(rowId(parent)),
        gutter: gutter(key),
        kind: parent === undefined
            ? variant("group", { summary: none })
            : variant("span", { runs: [], decisions: [], ports: [], rollup: none }),
        collapsed,
        pinned: false, height: none, status: none, expand: none,
    } as unknown as PlanWireRow);
    const rootOf = (rows: PlanWireRow[]): PlanRootValue => ({
        rows: variant("inline", oneBlock(rows)),
        links: [],
        axis: variant("number", { window: some({ min: 0, max: 10 }), step: 1, format: none }),
        grain: none, popover: none, hover: none, expandRender: none, pick: none, slice: none, nested: none,
        footer: [], id: none, sources: [], editing: none, canDrop: none, onSelect: none, onElementClick: none,
        onGroupToggle: none, onGrainChange: none, ui: none, style: none,
    } as unknown as PlanRootValue);

    // Two halls; Hall 1 holds a nested parent (m1 -> job1), Hall 2 holds leaf m2.
    const root = rootOf([row("h1"), row("m1", "h1"), row("job1", "m1"), row("h2"), row("m2", "h2")]);
    const ctrl = createPlanController({ grain: "resource", collapsed: [] });
    ctrl.setValue(root, root);
    expect(ctrl.allGroupsFolded()).toBe(false);
    // Folding only nested parent m1 leaves h1 and h2 open.
    ctrl.dispatch({ t: "group.toggle", key: rowKey("m1") });
    expect(ctrl.allGroupsFolded()).toBe(false);
    // Folding h1 still leaves h2 open.
    ctrl.dispatch({ t: "group.toggle", key: rowKey("h1") });
    expect(ctrl.allGroupsFolded()).toBe(false);
    // Opening m1 inside folded h1, then folding h2: every top-level group is folded so nothing nested is visible.
    ctrl.dispatch({ t: "group.toggle", key: rowKey("m1") });
    ctrl.dispatch({ t: "group.toggle", key: rowKey("h2") });
    expect(ctrl.allGroupsFolded()).toBe(true);
    // Collapse all sets standing and keeps allGroupsFolded true; opening h1 flips it false even while standing is true.
    ctrl.setGroupsCollapsed(true);
    expect(ctrl.allGroupsFolded()).toBe(true);
    ctrl.dispatch({ t: "group.toggle", key: rowKey("h1") });
    expect(ctrl.allGroupsFolded()).toBe(false);
    // Closing h1 back restores allGroupsFolded to true.
    ctrl.dispatch({ t: "group.toggle", key: rowKey("h1") });
    expect(ctrl.allGroupsFolded()).toBe(true);
    // Expand all flips allGroupsFolded false.
    ctrl.setGroupsCollapsed(false);
    expect(ctrl.allGroupsFolded()).toBe(false);
    // Group grain folds every top group to its strip -> allGroupsFolded is true.
    ctrl.dispatch({ t: "grain.set", grain: "group" });
    expect(ctrl.allGroupsFolded()).toBe(true);
    // Paged source with unloaded windows: offscreen open override, standing=false, and standing=true.
    const pagedRoot = {
        ...root,
        windowEntries: 1n,
        rows: variant("paged", blocksSource({
            id: "paged-fold-all",
            total: () => some(3n),
            page: (offset: bigint) => some(offset === 0n ? [row("h1"), row("m1", "h1"), row("job1", "m1")] : [row("h2"), row("m2", "h2")]),
            seek: none,
        })),
    } as unknown as PlanRootValue;
    const withEvictedOpen = createPlanController({
        grain: "resource",
        collapsed: [],
        restored: { collapse: [[rowKey("h1"), true], [rowKey("h2"), true], [rowKey("h3"), false]], charts: [], anchor: null, standing: true },
    });
    withEvictedOpen.setValue(pagedRoot, pagedRoot);
    // h3 is an offscreen evicted parent opened by the user -> not everything is folded.
    expect(withEvictedOpen.allGroupsFolded()).toBe(false);
    // Collapse all sets h3 to collapsed too -> now everything resident and offscreen is folded.
    withEvictedOpen.setGroupsCollapsed(true);
    expect(withEvictedOpen.allGroupsFolded()).toBe(true);
    // Opening resident h1 while standing=true flips allGroupsFolded to false; folding h1 back restores true.
    withEvictedOpen.dispatch({ t: "group.toggle", key: rowKey("h1") });
    expect(withEvictedOpen.allGroupsFolded()).toBe(false);
    withEvictedOpen.dispatch({ t: "group.toggle", key: rowKey("h1") });
    expect(withEvictedOpen.allGroupsFolded()).toBe(true);
    // Expand all sets standing=false; even if h1 is folded manually, unloaded windows arrive open -> false.
    withEvictedOpen.setGroupsCollapsed(false);
    withEvictedOpen.dispatch({ t: "group.toggle", key: rowKey("h1") });
    expect(withEvictedOpen.allGroupsFolded()).toBe(false);
});

test("saved state after bulk folds stays a few hundred bytes and does not grow with rows held (#1901)", () => {
    const gutter = (label: string) => ({ label, id: false, sub: none, value: none, meta: none, stacked: false, swatches: [] });
    const row = (key: string, parent?: string): PlanWireRow => ({
        id: rowId(key),
        parent: parent === undefined ? none : some(rowId(parent)),
        gutter: gutter(key),
        kind: parent === undefined
            ? variant("group", { summary: none })
            : variant("span", { runs: [], decisions: [], ports: [], rollup: none }),
        collapsed: false,
        pinned: false, height: none, status: none, expand: none,
    } as unknown as PlanWireRow);
    const makeTree = (halls: number): PlanWireRow[] => {
        const out: PlanWireRow[] = [];
        for (let h = 0; h < halls; h++) {
            out.push(row(`h${h}`));
            out.push(row(`l${h}`, `h${h}`));
            out.push(row(`p${h}`, `l${h}`));
            out.push(row(`s${h}`, `p${h}`));
        }
        return out;
    };
    const rootOf = (rows: PlanWireRow[]): PlanRootValue => ({
        rows: variant("inline", oneBlock(rows)),
        links: [],
        axis: variant("number", { window: some({ min: 0, max: 10 }), step: 1, format: none }),
        grain: none, popover: none, hover: none, expandRender: none, pick: none, slice: none, nested: none,
        footer: [], id: none, sources: [], editing: none, canDrop: none, onSelect: none, onElementClick: none,
        onGroupToggle: none, onGrainChange: none, ui: none, style: none,
    } as unknown as PlanRootValue);

    const measure = (halls: number) => {
        const writes: PlanPersisted[] = [];
        const root = rootOf(makeTree(halls));
        const ctrl = createPlanController({ grain: "resource", collapsed: [], persist: (p) => writes.push(p) });
        ctrl.setValue(root, root);
        ctrl.setGroupsCollapsed(true);
        ctrl.setOpenLevels(1);
        ctrl.setOpenLevels(2);
        ctrl.setGroupsCollapsed(false);
        ctrl.setGroupsCollapsed(true);
        const latest = writes.at(-1)!;
        expect(latest.collapse).toEqual([]);
        expect(latest.standing).toBe(true);
        expect(ctrl.folds().overrides.size).toBe(0);
        // One hand toggle adds 1 override; toggling it back removes it again.
        ctrl.dispatch({ t: "group.toggle", key: rowKey("h0") });
        expect(writes.at(-1)!.collapse).toEqual([[rowKey("h0"), false]]);
        ctrl.dispatch({ t: "group.toggle", key: rowKey("h0") });
        expect(writes.at(-1)!.collapse).toEqual([]);
        return JSON.stringify(writes.at(-1)!).length;
    };

    const smallBytes = measure(5);
    const largeBytes = measure(500);
    expect(largeBytes).toBe(smallBytes);
    expect(largeBytes).toBeLessThan(200);
});
