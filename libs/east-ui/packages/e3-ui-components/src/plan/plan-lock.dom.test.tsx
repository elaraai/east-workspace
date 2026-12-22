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
 * under the open page moves the lock with it. Every row of a press loads write
 * says which source it came from (east-workspace#2079): its head by the
 * source's tag, on the canvas and on a phone's card, and what it draws by its
 * own. A press the page holds no row of is named by its key inside its source,
 * never as East prints it.
 */

import { afterEach, describe, expect, test } from "vitest";
import { DateTimeType, DictType, East, IntegerType, OptionType, SortedMap, StringType, StructType, compareFor, none, variant, type ValueTypeOf } from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Plan, Record, Schedule } from "@elaraai/e3-ui/internal";
import { announced, layOut } from "@elaraai/east-ui-components/testing";
import { fireEvent } from "@testing-library/react";
import { act, e3Harness, settle, slot, type Example } from "../e3-web-mount.test-utils.js";
import { LOADED, LOADED_REASON, dragCaption, heldLocked, pressAndCarry, refusedAt, type Whose } from "../shared/lock.test-utils.js";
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

const Errand = StructType({ title: StringType, press: presses.type.key, start: OptionType(DateTimeType), end: OptionType(DateTimeType) });
/** One errand not scheduled yet, on a press the record holds no row of. */
const errands = e3.record("plan_lock_errands", DictType(StringType, Errand), {
    initial: new Map([["R1", { title: "Errand", press: variant("own", "O9"), start: none, end: none }]]),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

const h = e3Harness({ "plan/lock": { feed, presses, errands } }, { measure: false });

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
    Plan.series.events(Press, {
        key: "stops", title: "Stops", label: (press) => press.label,
        marks: Plan.items("slots", { at: "at" }, (slot) => ({ kind: "milestone", label: slot.label })), edit: true,
    }),
];

/** The presses' Plan, its rows read whole or a page at a time, with an inspector where a test asks one. */
const surface = (paged: boolean, inspector = false): Example => ({
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const record = $.let(Record.bind(presses));
        const axis = Plan.axis({ window: { min: W(27), max: W(39) }, resolution: "week" });
        if (!paged) return Plan({ id: "presses", axis, data: record, record, series: SERIES, inspector });
        const window = $.let(Data.bindPaged(presses));
        return Plan({ id: "presses", axis, data: window, record, series: SERIES, inspector });
    }))),
});

/** The presses' Plan of the record's pages, bound on the page and given to the Plan to read alone: nothing saves its rows. */
const readOnly: Example = {
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        $.let(Record.bind(presses));
        const window = $.let(Data.bindPaged(presses));
        return Plan({ id: "presses", axis: Plan.axis({ window: { min: W(27), max: W(39) }, resolution: "week" }), data: window, series: [SERIES[4]!] });
    }))),
};

/** The presses' Plan with the errands beside them, the backlog in its library. */
const withErrands: Example = {
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const record = $.let(Record.bind(presses));
        const jobs = $.let(Record.bind(errands));
        return Plan({
            id: "presses", axis: Plan.axis({ window: { min: W(27), max: W(39) }, resolution: "week" }), data: record, record,
            series: [Plan.series.resources(Press, { key: "presses", title: "Presses", keyType: presses.type.key, label: (press) => press.label })],
            events: { errands: Schedule.events(jobs, { name: "Errand", icon: "truck", title: "title", start: "start", end: "end", resource: { field: "press", of: "presses" } }) },
            library: [Plan.library.backlog()],
        });
    }))),
};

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

/** The source's tags inside some elements, each what it reads and what hovering it says. */
const tagsIn = (els: Iterable<Element>) => [...els].map((el) => [...el.querySelectorAll('[data-slot="sourceTag"]')].map((tag) => [tag.textContent, tag.getAttribute("title")]));
/** One tag, the loaded source's. */
const TAGGED = [[LOADED, LOADED_REASON]];
/** The heads of a press's rows, one for each series. */
const headsOf = (c: HTMLElement, whose: Whose) => [...c.querySelectorAll<HTMLElement>('[data-plan-row] [role="rowheader"]')].filter((head) => rowWhose(c, head) === whose);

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
                    container: c, mark: el, drags: el,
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

        test("every row of it says its source at the end of its head, a table's and one that takes no edit among them; one's own say none", async () => {
            const { container: c } = await h.mount(surface(paged), { storageKey: `plan-lock-heads-${paged}` });
            await settle();
            expect(tagsIn(headsOf(c, "loaded"))).toEqual(SERIES.map(() => TAGGED));
            expect(tagsIn(headsOf(c, "own"))).toEqual(SERIES.map(() => []));
        });

        test("a mark of it says its source beside its glyph, and a drag of it is refused at the glyph; one's own says none", async () => {
            const { container: c } = await h.mount(surface(paged), { storageKey: `plan-lock-marks-${paged}` });
            await settle();
            const glyph = (whose: Whose) => elementOf(c, "data-mark", "slot", whose);
            expect(tagsIn([glyph("loaded").parentElement!, glyph("own").parentElement!])).toEqual([TAGGED, []]);
            await pressAndCarry(glyph("loaded"));
            expect(refusedAt(glyph("loaded"))).toBe(LOADED_REASON);
        });

        test("a series that takes no edit says nothing of a lock", async () => {
            const { container: c } = await h.mount(surface(paged), { storageKey: `plan-lock-seen-${paged}` });
            await settle();
            const seen = [...c.querySelectorAll<HTMLElement>('[data-run="Loaded-job"]')];
            expect(seen.map((run) => run.hasAttribute("data-locked"))).toEqual([true, false]);
        });
    });
}

describe("beside the canvas's rows", () => {
    test("read only, given nothing to save through, each row of it and what it draws still say its source, and a drag refuses nothing", async () => {
        const { container: c } = await h.mount(readOnly, { storageKey: "plan-lock-read-only" });
        await settle();
        expect([tagsIn(headsOf(c, "loaded")), tagsIn(headsOf(c, "own"))]).toEqual([[TAGGED], [[]]]);
        const run = elementOf(c, "data-run", "job", "loaded");
        expect([tagsIn([run]), tagsIn([elementOf(c, "data-run", "job", "own")])]).toEqual([[TAGGED], [[]]]);
        await pressAndCarry(run);
        expect(refusedAt(run)).toBeUndefined();
    });

    test("a row of it selected, the inspector says why it takes no edit, in its neutral notice with no padlock; one's own says nothing", async () => {
        const { container: c } = await h.mount(surface(false, true), { storageKey: "plan-lock-inspector" });
        await settle();
        const notice = async (whose: Whose) => {
            await act(async () => { fireEvent.click(headsOf(c, whose)[0]!); });
            await settle();
            return slot(c, "end").querySelector("[data-inspector-locked]");
        };
        const loaded = await notice("loaded");
        expect([loaded?.textContent, loaded?.querySelector("svg")]).toEqual([`${LOADED_REASON}It can't be moved, changed or deleted.`, null]);
        expect(await notice("own")).toBeNull();
    });

    test("an unscheduled event on a press the page holds no row of names it by its key inside its source", async () => {
        const { container: c } = await h.mount(withErrands, { storageKey: "plan-lock-backlog" });
        await settle();
        const said = slot(c, "start").textContent ?? "";
        expect([said.includes("Errand"), said.includes("O9"), said.includes('.own "O9"')], said).toEqual([true, true, false]);
    });

    describe("on a phone", () => {
        const realRect = Element.prototype.getBoundingClientRect;
        afterEach(() => { Element.prototype.getBoundingClientRect = realRect; });

        test("each card of it says its source beside its title, and what the card draws says its own; one's own say none", async () => {
            Element.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 360, 600);
            const { container: c } = await h.mount(surface(false), { storageKey: "plan-lock-phone" });
            await settle();
            const tab = c.querySelector<HTMLElement>('[data-plan-tab="rows"]')!;
            await act(async () => { fireEvent.click(tab); });
            await settle();
            const cards = (key: string) => [...c.querySelectorAll<HTMLElement>("[data-plan-card]")].filter((card) => card.getAttribute("data-plan-card")!.includes(key));
            expect(cards("E1").length).toBeGreaterThan(0);
            expect(cards("O1").length).toBeGreaterThan(0);
            const heads = (key: string) => cards(key).map((card) => card.firstElementChild!);
            expect(tagsIn(heads("E1"))).toEqual(heads("E1").map(() => TAGGED));
            expect(tagsIn(cards("O1"))).toEqual(cards("O1").map(() => []));
            expect(tagsIn(c.querySelectorAll('[data-run="Loaded-job"]'))[0]).toEqual(TAGGED);
        });
    });
});
