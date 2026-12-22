/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The lock on the Plan's own rows (east-workspace#2063), over a composite
 * record of presses on e3 itself: the presses loads write, read whole and a
 * page at a time. Their runs, chips, tiles and typed cells are marked locked and say
 * why, a drag of one is never picked up, and one of a press of one's own is
 * refused over a press loads write with the reason in its caption. A redeploy
 * under the open page moves the lock with it.
 */

import { describe, expect, test } from "vitest";
import { DateTimeType, DictType, East, IntegerType, SortedMap, StringType, StructType, compareFor, variant, type ValueTypeOf } from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Plan, Record } from "@elaraai/e3-ui/internal";
import { announced, layOut } from "@elaraai/east-ui-components/testing";
import { e3Harness, settle, type Example } from "../e3-web-mount.test-utils.js";
import { LOADED_REASON, dragCaption, heldLocked, type Whose } from "../shared/lock.test-utils.js";
import { PLOT_LEFT, W, WEEK_PX, carry, carrySaid, keyOn, xAt } from "./plan-move.test-utils.js";
import "./index.js";

const Job = StructType({ label: StringType, start: DateTimeType, end: DateTimeType });
const Shift = StructType({ label: StringType, from: DateTimeType, to: DateTimeType });
const Slot = StructType({ label: StringType, at: DateTimeType });
const Press = StructType({
    label: StringType, jobs: DictType(StringType, Job), shifts: DictType(StringType, Shift), slots: DictType(StringType, Slot),
    orders: DictType(DateTimeType, IntegerType),
});
type PressValue = ValueTypeOf<typeof Press>;

/** A press holding one of everything, its items named for it. */
const pressOf = (name: string): PressValue => ({
    label: name,
    jobs: new Map([[`${name}-job`, { label: `${name} job`, start: W(28), end: W(30) }]]),
    shifts: new Map([[`${name}-shift`, { label: `${name} shift`, from: W(28), to: W(30) }]]),
    slots: new Map([[`${name}-slot`, { label: `${name} slot`, at: W(28) }]]),
    orders: new SortedMap([[W(28), 12n]], compareFor(DateTimeType)),
});

const FeedType = DictType(StringType, Press);
const feed = e3.input("plan_lock_feed", FeedType, variant("value", new Map([["E1", pressOf("Loaded")]])));
const presses = e3.recordComposite("plan_lock_presses", Press, {
    sources: (source) => ({
        erp: source.loadDiff(StringType, feed, East.function([FeedType], FeedType, (_$, rows) => rows)),
        own: source.mutations(StringType),
    }),
    initial: { own: new Map([["O1", pressOf("Own")]]) },
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

const h = e3Harness({ "plan/lock": { feed, presses } }, { measure: false });

const SERIES = [
    Plan.series.span(Press, {
        key: "jobs", title: "Jobs", label: (press) => press.label,
        runs: Plan.items("jobs", { from: "start", to: "end" }, (job) => ({ label: job.label, state: "confirmed" })), edit: true,
    }),
    Plan.series.cards(Press, {
        key: "shifts", title: "Shifts", label: (press) => press.label,
        chips: Plan.items("shifts", { from: "from", to: "to" }, (shift) => ({ label: shift.label, state: "confirmed" })), edit: true,
    }),
    Plan.series.buckets(Press, {
        key: "slots", title: "Slots", label: (press) => press.label,
        events: Plan.items("slots", { at: "at" }, (slot) => ({ label: slot.label, state: "confirmed" })), edit: true,
    }),
    Plan.series.table(Press, {
        key: "orders", title: "Orders", label: (press) => press.label, cells: Plan.tableCells(Plan.values("orders", (sheets) => ({ value: sheets.toFloat() }))), edit: true,
    }),
    // One that takes no edit: its runs are nobody's to move, so none says it is locked.
    Plan.series.span(Press, {
        key: "seen", title: "Seen", label: (press) => press.label,
        runs: Plan.items("jobs", { from: "start", to: "end" }, (job) => ({ label: job.label, state: "confirmed" })),
    }),
];

/** The presses' Plan, its rows read whole or a page at a time. */
const surface = (paged: boolean): Example => ({
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const record = $.let(Record.bind(presses));
        const axis = Plan.axis({ window: { min: W(27), max: W(39) }, resolution: "week" });
        if (!paged) return Plan({ id: "presses", axis, data: record, record, series: SERIES });
        const window = $.let(Data.bindPaged(presses));
        return Plan({ id: "presses", axis, data: window, record, series: SERIES });
    }))),
});

const NAMES: { readonly [W in Whose]: string } = { loaded: "Loaded", own: "Own" };
/** Each kind of element a series that takes edits draws, by its attribute, and what its item is. */
const ELEMENTS = [["data-run", "job"], ["data-chip", "shift"], ["data-event", "slot"]] as const;
/** A press's element of a kind, on the first row that draws it: the series taking edits. */
const elementOf = (c: HTMLElement, attr: string, item: string, whose: Whose) => c.querySelector<HTMLElement>(`[${attr}="${NAMES[whose]}-${item}"]`)!;
/** A press's table row's first cell holding a number. */
const cellOf = (c: HTMLElement, whose: Whose) => [...c.querySelectorAll<HTMLElement>("[data-cell]")]
    .filter((cell) => cell.textContent?.includes("12"))
    .find((cell) => rowWhose(c, cell) === whose)!;
const rowWhose = (_c: HTMLElement, el: Element): Whose => (el.closest("[data-plan-row]")!.getAttribute("data-plan-row")!.includes("E1") ? "loaded" : "own");

/** Stacks the plots 40px apart, and gives an element's row's middle. */
function plotsLaidOut(c: HTMLElement): (el: Element) => number {
    const plots = [...c.querySelectorAll<HTMLElement>("[data-plan-plot]")];
    layOut(new Map(plots.map((plot, i) => [plot, { left: PLOT_LEFT, top: i * 40, width: 12 * WEEK_PX, height: 32 }])));
    return (el) => plots.findIndex((plot) => plot.contains(el)) * 40 + 16;
}

for (const paged of [false, true]) {
    describe(`the Plan's own rows of a source loads write, ${paged ? "read a page at a time" : "read whole"}`, () => {
        test("say they are locked and take no gesture, each saying why; one's own take every one", async () => {
            const { container: c } = await h.mount(surface(paged), { storageKey: `plan-lock-${paged}` });
            await settle();
            const yOf = plotsLaidOut(c);
            for (const [attr, item] of ELEMENTS) {
                const el = (whose: Whose) => elementOf(c, attr, item, whose);
                expect([el("loaded").hasAttribute("data-draggable"), el("own").hasAttribute("data-draggable")]).toEqual([false, true]);
                expect(el("loaded").getAttribute("aria-label")).toContain(LOADED_REASON);
                await heldLocked({
                    container: c, mark: el,
                    gestures: {
                        drag: async (whose) => {
                            const y = yOf(el(whose));
                            const letGo = await carry(el(whose), { x: xAt(28, 3), y }, { x: xAt(31, 3), y });
                            await letGo();
                            return el(whose).getAttribute("data-plan-note") ?? "";
                        },
                    },
                });
            }
        });

        test("one of a press of one's own is refused over a press loads write, its caption saying why, by pointer and by keyboard", async () => {
            const { container: c } = await h.mount(surface(paged), { storageKey: `plan-lock-over-${paged}` });
            await settle();
            const yOf = plotsLaidOut(c);
            const own = elementOf(c, "data-run", "job", "own");
            const letGo = await carry(own, { x: xAt(28, 3), y: yOf(own) }, { x: xAt(31, 3), y: yOf(elementOf(c, "data-run", "job", "loaded")) });
            expect(dragCaption()).toBe(`refused: ${LOADED_REASON}`);
            await letGo();
            expect(announced()).toContain("not dropped");
            expect(rowWhose(c, elementOf(c, "data-run", "job", "own"))).toBe("own");
            elementOf(c, "data-run", "job", "own").focus();
            await keyOn({ key: " " });
            await keyOn({ key: "ArrowUp" });
            expect(carrySaid(c)).toContain(LOADED_REASON);
            await keyOn({ key: "Escape" });
        });

        test("a table cell of one takes no typing and says why; one's own does", async () => {
            const { container: c } = await h.mount(surface(paged), { storageKey: `plan-lock-cell-${paged}` });
            await settle();
            const [loaded, own] = [cellOf(c, "loaded"), cellOf(c, "own")];
            expect([loaded.hasAttribute("data-typed"), own.hasAttribute("data-typed")]).toEqual([false, true]);
            expect([loaded.hasAttribute("data-locked"), own.hasAttribute("data-locked")]).toEqual([true, false]);
            expect([loaded.getAttribute("data-plan-note"), own.getAttribute("data-plan-note")]).toEqual([LOADED_REASON, null]);
            expect(loaded.getAttribute("aria-label")).toContain(LOADED_REASON);
        });

        test("a series that takes no edit says nothing of a lock", async () => {
            const { container: c } = await h.mount(surface(paged), { storageKey: `plan-lock-seen-${paged}` });
            await settle();
            const seen = [...c.querySelectorAll<HTMLElement>('[data-run="Loaded-job"]')];
            expect(seen.map((run) => run.hasAttribute("data-locked"))).toEqual([true, false]);
        });
    });
}
