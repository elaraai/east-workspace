/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Tier 1 deterministic work-budget gate for `<Sheet>` with editable action
 * columns (east-workspace#1946): asserts hardware-independent structural
 * counters — zero `actionStore.bump()` notifications during scroll, zero gate
 * re-evaluations over already-visited rows, entry-local O(checked) gate batches
 * independent of record/segment size, and bounded segment reads — across
 * `sheetRecordIndexes` (50,000 flat rows), `sheetRecordNestedIndexes` (12,000
 * grouped batches / ~48,000 lines spanning many segments), and a 200 vs 2,000
 * flat-row scale-invariance check.
 */

import { afterEach, beforeEach, describe, expect, onTestFinished, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import {
    ArrayType, DictType, East, IntegerType, NullType, OptionType, StringType, StructType, VariantType, none, some,
} from "@elaraai/east";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { Record, Sheet } from "@elaraai/e3-ui/internal";
import e3 from "@elaraai/e3";
import * as ex from "@elaraai/e3-ui/examples/sheet/sheet-records";
import { setSheetActionPerfProbe } from "../use-actions.js";
import { frameScrolls } from "../frame.test-utils.js";
import { act, settle, sheetHarness, slot } from "./harness.test-utils.js";

// ── Scale-invariance fixture (200 vs 2,000 rows, mirroring issue #1946) ──

const ScaleAction = VariantType({ done: NullType });
const ScaleJob = StructType({ id: StringType, title: StringType, action: OptionType(ScaleAction) });
const ScaleJobs = DictType(StringType, ScaleJob);

const generateScaleJobs = East.function([IntegerType], ScaleJobs, ($, count) => {
    const out = $.let(new Map(), ScaleJobs);
    const i = $.let(0n);
    $.while(i.less(count), ($2) => {
        const id = $2.const(East.str`J-${i.add(10000n)}`);
        $2(out.insert(id, { id, title: East.str`Job ${i.add(1n)}`, action: East.value(none, OptionType(ScaleAction)) }));
        $2.assign(i, i.add(1n));
    });
    return out;
});

const scaleJobs200 = e3.record("sheet_perf_scale_200", ScaleJobs, {
    initial: () => East.compile(generateScaleJobs, [])(200n),
    mutations: (m) => ({ patch: m.patch() }),
});

const scaleJobs2000 = e3.record("sheet_perf_scale_2000", ScaleJobs, {
    initial: () => East.compile(generateScaleJobs, [])(2000n),
    mutations: (m) => ({ patch: m.patch() }),
});

const makeScaleExample = (name: string, rec: typeof scaleJobs200 | typeof scaleJobs2000) => ({
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const bound = $.let(Record.bind(rec));
        return Sheet({
            name,
            record: bound,
            edits: { insertRows: false },
            columns: {
                id: Sheet.column.text(ScaleJob, { header: "Id", width: "120px" }),
                title: Sheet.column.text(ScaleJob, { header: "Title", width: "220px" }),
                action: Sheet.column.action(ScaleJob, ScaleAction, {
                    header: "Action", width: "220px",
                    start: ["done"],
                    cases: { done: { label: "Done", state: "Done", tone: "success" } },
                }),
            },
        });
    }))),
});

const scaleEditable200 = makeScaleExample("scaleEditable200", scaleJobs200);
const scaleEditable2000 = makeScaleExample("scaleEditable2000", scaleJobs2000);

// Grouped `blocked` scale-invariance fixture (200 vs 2,000 groups): exercises real `column.gate` evaluations on scroll.
const ScaleStep = StructType({ step: StringType, action: OptionType(ScaleAction) });
const ScaleGroup = StructType({ id: StringType, name: StringType, steps: ArrayType(ScaleStep) });
const ScaleGroups = DictType(StringType, ScaleGroup);

const generateScaleGroups = East.function([IntegerType], ScaleGroups, ($, count) => {
    const out = $.let(new Map(), ScaleGroups);
    const i = $.let(0n);
    $.while(i.less(count), ($2) => {
        const id = $2.const(East.str`G-${i.add(10000n)}`);
        $2(out.insert(id, {
            id,
            name: East.str`Group ${i.add(1n)}`,
            steps: [
                { step: "Step 1", action: East.value(none, OptionType(ScaleAction)) },
                { step: "Step 2", action: East.value(none, OptionType(ScaleAction)) },
            ],
        }));
        $2.assign(i, i.add(1n));
    });
    return out;
});

const scaleGroups200 = e3.record("sheet_perf_scale_groups_200", ScaleGroups, {
    initial: () => East.compile(generateScaleGroups, [])(200n),
    mutations: (m) => ({ patch: m.patch() }),
});

const scaleGroups2000 = e3.record("sheet_perf_scale_groups_2000", ScaleGroups, {
    initial: () => East.compile(generateScaleGroups, [])(2000n),
    mutations: (m) => ({ patch: m.patch() }),
});

const makeGroupedScaleExample = (name: string, rec: typeof scaleGroups200 | typeof scaleGroups2000) => ({
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const bound = $.let(Record.bind(rec));
        return Sheet({
            name,
            record: bound,
            edits: { insertRows: false, insertGroups: false },
            group: Sheet.group(ScaleGroup, "steps", { title: "name" }),
            columns: {
                step: Sheet.column.text(ScaleStep, { header: "Step", width: "160px" }),
                action: Sheet.column.action(ScaleStep, ScaleAction, {
                    header: "Action", width: "220px",
                    start: ["done"],
                    blocked: (c) => c.index.equal(0n).ifElse(
                        () => East.value(none, OptionType(StringType)),
                        () => c.rows.get(c.index.subtract(1n)).match({
                            none: () => East.value(some("Finish previous step"), OptionType(StringType)),
                            some: (_$2, prev) => prev.action.match({
                                none: () => East.value(some("Finish previous step"), OptionType(StringType)),
                                some: () => East.value(none, OptionType(StringType)),
                            }),
                        }),
                    ),
                    cases: { done: { label: "Done", state: "Done", tone: "success" } },
                }),
            },
        });
    }))),
});

const scaleGrouped200 = makeGroupedScaleExample("scaleGrouped200", scaleGroups200);
const scaleGrouped2000 = makeGroupedScaleExample("scaleGrouped2000", scaleGroups2000);

const scaleModule = { scaleJobs200, scaleJobs2000, scaleGroups200, scaleGroups2000 };

const h = sheetHarness({
    modules: { "sheet/sheet-records": ex, "sheet/perf-scale": scaleModule },
    frame: 850,
});

const ORDERS = `records.${ex.indexedWorkOrders.name}`;
const BATCHES = `records.${ex.indexedBatches.name}`;

let restoreScroll = () => {};
beforeEach(() => { restoreScroll = frameScrolls(); });
afterEach(() => {
    setSheetActionPerfProbe(undefined);
    restoreScroll();
});

interface GateBatchSample {
    readonly columnKey: string;
    readonly checkedCount: number;
    readonly rowsSent: number;
    readonly draftsSent: number;
}

/** Installs the action perf probe for the current test and returns resettable counters. */
function installProbe() {
    let bumps = 0;
    const batches: GateBatchSample[] = [];
    setSheetActionPerfProbe({
        bump() { bumps += 1; },
        gateBatch(columnKey, checkedCount, rowsSent, draftsSent) {
            batches.push({ columnKey, checkedCount, rowsSent, draftsSent });
        },
    });
    onTestFinished(() => setSheetActionPerfProbe(undefined));
    return {
        get bumps() { return bumps; },
        get batches(): readonly GateBatchSample[] { return batches; },
        reset() { bumps = 0; batches.length = 0; },
    };
}

/** Scrolls a Sheet's bounded virtual rows container in discrete steps and returns the deepest observed row/band ids. */
async function scrollSteps(container: HTMLElement, steps: readonly number[]): Promise<{ readonly maxTop: number; readonly idsAtDeepest: readonly string[] }> {
    const scroller = container.querySelector<HTMLElement>('[data-frame-slot="main"] [data-virtual-rows]')!;
    expect(scroller).not.toBeNull();
    let maxTop = 0;
    let idsAtDeepest: string[] = [];
    for (const top of steps) {
        await act(async () => {
            scroller.scrollTop = top;
            scroller.dispatchEvent(new Event("scroll"));
        });
        await settle();
        if (scroller.scrollTop >= maxTop && top > 0) {
            maxTop = scroller.scrollTop;
            idsAtDeepest = [...container.querySelectorAll<HTMLElement>("[data-row-id]")].map((el) => el.getAttribute("data-row-id") ?? "");
        }
    }
    return { maxTop, idsAtDeepest };
}

describe("Sheet action column scroll work budgets (east-workspace#1946)", () => {
    test("sheetRecordIndexes: scrolling fires zero actionStore bumps, zero re-evaluations on revisit, and O(checked) batches across 50,000 rows", async () => {
        const probe = installProbe();
        const ui = await h.mount(ex.sheetRecordIndexes, { storageKey: "perf-sheet-record-indexes" });
        await waitFor(() => expect(ui.container.querySelector('[data-row-id="JOB-10000"]')).not.toBeNull(), { timeout: 15_000 });
        await settle();
        expect(h.requests("read", ORDERS), "never reads the 50,000-row record whole").toEqual([]);

        // First scroll down and back: zero actionStore bumps, and zero gate calls for untouched stored rows (scope = "draft").
        probe.reset();
        const down = Array.from({ length: 10 }, (_x, i) => (i + 1) * 240);
        const firstPass = await scrollSteps(ui.container, [...down, 0]);
        expect(firstPass.maxTop, "scroller must advance into deeper rows").toBeGreaterThanOrEqual(2000);
        expect(firstPass.idsAtDeepest.includes("JOB-10000"), "deep scroll must move past initial top row").toBe(false);
        expect(probe.bumps, "scrolling Ready lens must not bump actionStore").toBe(0);
        expect(probe.batches, "scrolling untouched stored rows on a no-blocked action column evaluates zero gates").toEqual([]);

        // Second pass over the exact same visited rows: zero bumps AND zero gate evaluations.
        probe.reset();
        await scrollSteps(ui.container, [...down, 0]);
        expect(probe.bumps, "revisiting rows must not bump actionStore").toBe(0);
        expect(probe.batches, "revisiting already-evaluated rows must evaluate zero gates").toEqual([]);

        // Taking an action on one row DOES bump actionStore and re-evaluates at most that drafted row.
        probe.reset();
        const row = ui.container.querySelector<HTMLElement>('[data-row-id="JOB-10000"]')!;
        const btn = row.querySelector<HTMLButtonElement>('[data-key="action"] [data-slot="actionNext"]')!;
        expect(btn).not.toBeNull();
        await act(async () => { fireEvent.mouseDown(btn, { button: 0 }); fireEvent.click(btn); });
        await settle();
        expect(probe.bumps, "taking an action notifies action cells").toBeGreaterThan(0);
        expect(row.querySelector('[data-key="action"] [data-slot="actionState"]')?.getAttribute("data-case")).toBe("completed");
        for (const b of probe.batches) {
            expect(b.rowsSent, "action edit re-evaluates only the touched row").toBeLessThanOrEqual(1);
        }
        // Undo restores the prior state.
        const undo = within(slot(ui.container, "toolbar")!).getByRole("button", { name: "Undo" });
        await act(async () => { fireEvent.mouseDown(undo, { button: 0 }); fireEvent.click(undo); });
        await settle();
        expect(ui.container.querySelector('[data-row-id="JOB-10000"] [data-key="action"] [data-slot="actionState"]')?.getAttribute("data-case")).toBe("started");
    }, 30_000);

    test("sheetRecordNestedIndexes: grouped action sheet spans many segments, reads only near the view, zero bumps on scroll, and unblocks within one group alone", async () => {
        const probe = installProbe();
        const ui = await h.mount(ex.sheetRecordNestedIndexes, { storageKey: "perf-sheet-record-nested" });
        await waitFor(() => expect(ui.container.querySelector('[data-band-row][data-row-id="BAT-10000"]')).not.toBeNull(), { timeout: 15_000 });
        await settle();

        // Reads only segments near the view — never the whole 12,000-batch record.
        expect(h.requests("read", BATCHES), "never reads the batches record whole").toEqual([]);
        const initialPages = h.requests("page", BATCHES).length;
        expect(initialPages, "initial render reads only the segments near the view").toBeGreaterThan(0);
        expect(initialPages, "initial render reads far fewer segments than the full record").toBeLessThanOrEqual(8);
        // Group `sub` is drawn on the band.
        expect(ui.container.querySelector('[data-band-row][data-row-id="BAT-10000"]')?.textContent).toContain("BAT-10000 · North");

        // Scroll down and back: zero actionStore bumps, entry-local per-group batches only.
        probe.reset();
        const down = Array.from({ length: 10 }, (_x, i) => (i + 1) * 240);
        const firstPass = await scrollSteps(ui.container, [...down, 0]);
        expect(firstPass.maxTop, "scroller must advance into deeper groups").toBeGreaterThanOrEqual(2000);
        expect(firstPass.idsAtDeepest.includes("BAT-10000"), "deep scroll must move past initial top batch").toBe(false);
        expect(probe.bumps, "scrolling grouped action sheet must not bump actionStore").toBe(0);
        expect(probe.batches.length, "scrolling into unvisited groups with blocked gate must evaluate at least one batch").toBeGreaterThan(0);
        for (const b of probe.batches) {
            expect(b.rowsSent, "grouped blocked gate sends only checked groups, never the full segment").toBeLessThanOrEqual(48);
            expect(b.draftsSent, "grouped blocked gate sends only checked groups' drafts").toBeLessThanOrEqual(b.rowsSent);
        }

        // Re-scrolling the same stretch evaluates zero gates.
        probe.reset();
        await scrollSteps(ui.container, [...down, 0]);
        expect(probe.bumps).toBe(0);
        expect(probe.batches, "re-scrolling visited groups evaluates zero gates").toEqual([]);

        // Group-local `blocked` still reacts live: BAT-10000 opens with OP-10 completed, OP-20 unstarted (open), OP-30 blocked.
        const op20 = () => ui.container.querySelector<HTMLElement>('[data-slot="row"][data-group-id="BAT-10000"][data-line="1"] [data-key="action"]')!;
        const op30 = () => ui.container.querySelector<HTMLElement>('[data-slot="row"][data-group-id="BAT-10000"][data-line="2"] [data-key="action"]')!;
        expect(op20().querySelector<HTMLButtonElement>('[data-slot="actionNext"]')?.disabled).toBe(false);
        expect(op30().querySelector<HTMLButtonElement>('[data-slot="actionNext"]')?.disabled).toBe(true);

        // Start then Complete OP-20 -> OP-30 unblocks immediately, re-evaluating ONLY BAT-10000 (1 group!).
        probe.reset();
        const startBtn = op20().querySelector<HTMLButtonElement>('[data-slot="actionNext"]')!;
        await act(async () => { fireEvent.mouseDown(startBtn, { button: 0 }); fireEvent.click(startBtn); });
        await settle();
        const completeBtn = op20().querySelector<HTMLButtonElement>('[data-slot="actionNext"]')!;
        expect(completeBtn.textContent).toBe("Complete");
        probe.reset();
        await act(async () => { fireEvent.mouseDown(completeBtn, { button: 0 }); fireEvent.click(completeBtn); });
        await settle();
        expect(op30().querySelector<HTMLButtonElement>('[data-slot="actionNext"]')?.disabled, "completing OP-20 unblocks OP-30").toBe(false);
        expect(probe.batches.length).toBeGreaterThan(0);
        expect(Math.max(...probe.batches.map((b) => b.rowsSent)), "completing a step re-evaluates only its own group").toBe(1);

        // Undo re-blocks OP-30.
        const undo = within(slot(ui.container, "toolbar")!).getByRole("button", { name: "Undo" });
        await act(async () => { fireEvent.mouseDown(undo, { button: 0 }); fireEvent.click(undo); });
        await settle();
        expect(op30().querySelector<HTMLButtonElement>('[data-slot="actionNext"]')?.disabled, "Undo re-blocks OP-30").toBe(true);
    }, 30_000);

    test("scale invariance (200 vs 2,000 rows/groups, issue #1946 repro): zero bumps on scroll and O(1) gate work independent of record size", async () => {
        const probe = installProbe();
        const measureScale = async (example: typeof scaleEditable200 | typeof scaleGrouped200, key: string, firstRowId: string) => {
            const ui = await h.mount(example, { storageKey: key });
            await waitFor(() => expect(ui.container.querySelector(`[data-row-id="${firstRowId}"]`)).not.toBeNull(), { timeout: 15_000 });
            await settle();
            probe.reset();
            const steps = Array.from({ length: 10 }, (_x, i) => (i + 1) * 240);
            const pass = await scrollSteps(ui.container, [...steps, 0]);
            expect(pass.maxTop).toBeGreaterThanOrEqual(2000);
            expect(pass.idsAtDeepest.includes(firstRowId)).toBe(false);
            const bumps = probe.bumps;
            const batchCount = probe.batches.length;
            const maxRows = probe.batches.reduce((m, b) => Math.max(m, b.rowsSent), 0);
            const maxDrafts = probe.batches.reduce((m, b) => Math.max(m, b.draftsSent), 0);
            // Second pass over visited rows: zero gate calls.
            probe.reset();
            await scrollSteps(ui.container, [...steps, 0]);
            const revisitBatches = probe.batches.length;
            const revisitBumps = probe.bumps;
            ui.unmount();
            return { bumps, batchCount, maxRows, maxDrafts, revisitBatches, revisitBumps };
        };

        // 1. Flat no-blocked action sheet (scope = "draft"): zero bumps and zero gate evaluations at both 200 and 2,000 rows.
        const flat200 = await measureScale(scaleEditable200, "perf-scale-200", "J-10000");
        const flat2000 = await measureScale(scaleEditable2000, "perf-scale-2000", "J-10000");
        expect(flat200.bumps, "200 flat rows: zero bumps on scroll").toBe(0);
        expect(flat2000.bumps, "2,000 flat rows: zero bumps on scroll").toBe(0);
        expect(flat200.batchCount, "200 flat untouched rows: zero gate calls").toBe(0);
        expect(flat2000.batchCount, "2,000 flat untouched rows: zero gate calls").toBe(0);

        // 2. Grouped `blocked` action sheet (scope = "entry"): actually invokes `column.gate`, stays O(checked) at 10× scale.
        const grp200 = await measureScale(scaleGrouped200, "perf-scale-groups-200", "G-10000");
        const grp2000 = await measureScale(scaleGrouped2000, "perf-scale-groups-2000", "G-10000");
        expect(grp200.bumps, "200 groups: zero bumps on scroll").toBe(0);
        expect(grp2000.bumps, "2,000 groups: zero bumps on scroll").toBe(0);
        expect(grp200.batchCount, "200 groups: blocked gate actually ran on scroll").toBeGreaterThan(0);
        expect(grp2000.batchCount, "2,000 groups: blocked gate actually ran on scroll").toBeGreaterThan(0);
        expect(grp200.revisitBatches, "200 groups: zero gate evals on revisit").toBe(0);
        expect(grp2000.revisitBatches, "2,000 groups: zero gate evals on revisit").toBe(0);
        expect(grp2000.revisitBumps).toBe(0);
        expect(grp200.maxRows, "200 groups: bounded batch size").toBeLessThanOrEqual(48);
        expect(grp2000.maxRows, "2,000 groups: scale-invariant batch size (never O(N))").toBeLessThanOrEqual(48);
        expect(grp2000.maxDrafts, "2,000 groups: scale-invariant draft map size").toBeLessThanOrEqual(48);
    }, 30_000);
});
