/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * Colour by on a Calendar (east-workspace#2172), over the operations examples'
 * jobs and maintenance on e3 itself: the shared check every builder runs
 * (`../shared/color/color-by.test-utils.ts`) over what each layout draws — a
 * block of the time grid and of the Resources day, a timeline's bar, a month's
 * chip, an agenda's card — and over the Backlog's cards, in hand and read a
 * page at a time. In it:
 *
 * - an unsaved event, one in conflict and a card chosen keep their own fill,
 *   their swatch alone showing the colour; an overlap's, a conflict's, a
 *   selection's and a lock's marks stand as they stood;
 * - an event of a kind that lists no such colouring, one with no value, and
 *   one whose own function fails have none;
 * - with no colourings listed there is no control, no legend, and no event or
 *   card marked.
 *
 * And what is the Calendar's own: a colour follows an event's edits, its
 * copies, its removal and its Undo, and what a run of the optimiser adds; the
 * last line of its hover text says it; a template has none; a refused edit's
 * mark stands on a coloured event; a phone has the control and no strip;
 * pointing at the legend draws no event again; and over a record read a page
 * at a time, values and ends neither of which the app names are read off its
 * indexes, where a Save and another planner's change each draw the event they
 * change alone.
 * Past the cap is `calendar-cap.dom.test.tsx`'s.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { East } from "@elaraai/east";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { editingMessages } from "@elaraai/east-ui-components";
import { clearRefusedEdit } from "@elaraai/east-ui-components/internal";
import { Calendar, Color, Data, Record } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/calendar/calendar";
import * as paged from "@elaraai/e3-ui/examples/calendar/calendar-color";
import * as opt from "@elaraai/e3-ui/examples/calendar/optimise";
import { act, e3Harness, settle, slot, width, type Example } from "../e3-web-mount.test-utils.js";
import { checkColorBy, colorControl, colorEntries, colorLegend, turnOn, type ColoredItem, type ColorByCheck } from "../shared/color/color-by.test-utils.js";
import { typeInInspector } from "../shared/func/optimise-cases.test-utils.js";
import { LOADED_REASON, LOCK_JOB_KEY, LOCK_JOB_TITLE, LockJob, lockFeed, lockHour, lockJobs, lockPresses, lockTemplates, refusedAt, type Whose } from "../shared/lock.test-utils.js";
import { PHONE, box, layOut, phone } from "../shared/toolbar-layout.test-utils.js";
import { CUSTOMERS, colorCalendar, type ColorCalendarOptions } from "./color.test-utils.js";
import { eventKey } from "./model.js";
import { setEventFaceRenderProbe } from "./views.js";
import "./index.js";

const h = e3Harness({ "calendar/calendar": ex, "calendar/calendar-color": paged, "calendar/optimise": opt, "calendar/lock": { lockFeed, lockJobs, lockPresses, lockTemplates } }, { main: "data-calendar-main" });

// ── What the Calendar draws ──────────────────────────────────────────────────

/** An event or a card on a Calendar; `null` where it draws none. */
type At = (c: HTMLElement, kind: string, key: string) => HTMLElement | null;
const named = (attribute: string): At => (c, kind, key) => c.querySelector<HTMLElement>(`[${attribute}=${JSON.stringify(eventKey({ kind, key }))}]`);
/** An event of a board's. */
const event = named("data-calendar-event");
/** An agenda's card. */
const card = named("data-calendar-card");
/** A card of the Backlog's. */
const backlogCard: At = (c, kind, key) =>
    slot(c, "start").querySelector<HTMLElement>(`[data-library$=".library.backlog"] [data-library-item=${JSON.stringify(eventKey({ kind, key }))}]`);
/** The colour an event wears, as the page paints it. */
const hueOf = (el: HTMLElement | null) => el!.style.getPropertyValue("--item-hue");
/** The lines of an event's hover text. */
const linesOf = (el: HTMLElement | null) => el!.title.split("\n");

async function press(node: Element | null | undefined) { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(); }
async function pressKey(node: HTMLElement, key: string) { await act(async () => { fireEvent.keyDown(node, { key }); }); await settle(); }
const history = (c: HTMLElement, name: string) => within(slot(c, "toolbar")).getByRole("button", { name });

// ── The boards ───────────────────────────────────────────────────────────────

let boards = 0;
/** A Calendar mounted, its choices and its drafts its own. */
async function open(options: ColorCalendarOptions = {}): Promise<HTMLElement> {
    const { container } = await h.mount(colorCalendar(options), { storageKey: `calendar-color-${boards++}` });
    await settle();
    return container;
}

let others = 0;
/**
 * One of each of an event's states: the pump housings unsaved; the mounting
 * plates in conflict, renamed here and by another planner; the event `select`
 * names selected; and the brackets and their press's maintenance overlapping,
 * as they are stored.
 */
async function inEveryState(c: HTMLElement, select: string): Promise<void> {
    await typeInInspector(c, event(c, "job", "job2"), "title", "Pump bodies");
    await typeInInspector(c, event(c, "job", "job3"), "title", "Plates");
    const jobs = new Map(await h.read(ex.calendarJobs));
    jobs.set("job3", { ...jobs.get("job3")!, title: `Plates, cut ${others++}` });
    await h.patch(ex.calendarJobs, jobs);
    await press(event(c, "job", select));
    expect([["job1", "overlap"], ["job2", "drafted"], ["job3", "conflict"], [select, "selected"]].filter(([key, state]) => !event(c, "job", key!)!.hasAttribute(`data-${state}`)), "the states the board is drawn in").toEqual([]);
}

/** A job's entry of each colouring's legend, by its key; `undefined` where it has none. */
type Entries = Readonly<Record<string, string | undefined>>;
const [FIRST, SECOND, THIRD] = CUSTOMERS;
const BY_CUSTOMER: Entries = { job1: FIRST, job2: SECOND, job3: THIRD, job4: FIRST, service1: undefined, backlog1: FIRST, backlog2: THIRD, backlog3: SECOND, backlog4: FIRST };
const BY_MACHINE: Entries = { job1: "press1", job2: "lathe1", job3: "press2", job4: "lathe2", service1: "press1", backlog1: "press1", backlog2: "Unset", backlog3: "Unset", backlog4: "Unset" };
const BY_HOURS: Entries = { job1: "≥ 4", job2: "≥ 4", job3: "< 1", job4: "3–4", service1: undefined, backlog1: "2–3", backlog2: "3–4", backlog3: "1–2", backlog4: "2–3" };
const BY_LIMITS: Entries = { job1: "Over 2 hours", job2: "Over 4 hours", job3: undefined, job4: "Over 2 hours", service1: undefined };
/** The day a job is due on, by a function that fails for one due on none: the brackets alone answer. */
const BY_DUE_DAY: Entries = { job1: "2", job2: undefined, job3: undefined, job4: undefined, service1: undefined };

/** A card's head, the one part of it a screen reader stops at: a phone has no hover to say its colour by. */
const head = (item: HTMLElement) => item.querySelector("button")!;
/** A colouring for the check: its legend, and the items it is asked of. */
const coloring = (key: string, legend: readonly string[], entries: Entries, at: At, keys: readonly string[], filled: readonly string[]): ColorByCheck["colorings"][number] => ({
    key, legend, items: keys.map((item): ColoredItem => ({ name: item, at: (c) => at(c, item.startsWith("service") ? "service" : "job", item), entry: entries[item], filled: filled.includes(item), spoken: at === card ? head : undefined })),
});
const byCustomer = (at: At, keys: readonly string[], filled: readonly string[]) => coloring("customer", CUSTOMERS, BY_CUSTOMER, at, keys, filled);
const byMachine = (at: At, keys: readonly string[], filled: readonly string[]) => coloring("machine", ["lathe1", "lathe2", "press1", "press2", "Unset"], BY_MACHINE, at, keys, filled);
const byHours = (at: At, keys: readonly string[], filled: readonly string[]) => coloring("hours", ["< 1", "1–2", "2–3", "3–4", "≥ 4"], BY_HOURS, at, keys, filled);

const WEEK = ["job1", "job2", "job3", "job4", "service1"];
/** What the states of {@link inEveryState} fill. */
const FILLED = ["job2", "job3"];

afterEach(() => { clearRefusedEdit(); });

describe("the events of each layout", () => {
    test("the time grid's blocks take their colours — by values, by a number, by conditions and by a function that fails for some — in every state", () => checkColorBy({
        draw: async (listed) => { const c = await open({ listed }); await inEveryState(c, "job4"); return c; },
        colorings: [
            byCustomer(event, WEEK, FILLED), byMachine(event, WEEK, FILLED), byHours(event, WEEK, FILLED),
            coloring("limits", ["Over 4 hours", "Over 2 hours"], BY_LIMITS, event, WEEK, FILLED),
            coloring("dueDay", ["2", "6", "20"], BY_DUE_DAY, event, WEEK, FILLED),
        ],
    }));

    // The Resources day shows Thursday alone: the collars, Friday's, are not on it.
    for (const [name, view, keys, select] of [
        ["the Resources day's blocks", { layout: "resources" }, ["job1", "job2", "job3", "service1"], "job1"],
        ["the timeline's bars", { layout: "timeline", period: "week" }, WEEK, "job4"],
        ["the month's chips", { period: "month" }, WEEK, "job4"],
    ] as const) test(`${name} take their colours, in every state`, async () => {
        // A month's day tall enough for its chips: jsdom lays none out.
        const tall = Object.getOwnPropertyDescriptor(Element.prototype, "clientHeight")!.get!;
        vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) {
            return this.querySelector("[data-calendar-day-number]") !== null && this.hasAttribute("data-calendar-cell") ? 200 : tall.call(this) as number;
        });
        await checkColorBy({
            draw: async (listed) => { const c = await open({ listed, view }); await inEveryState(c, select); return c; },
            colorings: [byCustomer(event, keys, FILLED), byHours(event, keys, FILLED)],
        });
    });

    test("the agenda's cards take their colours, in every state", () => checkColorBy({
        draw: async (listed) => { await width(900); const c = await open({ listed }); await inEveryState(c, "job4"); await width(390); return c; },
        colorings: [byCustomer(card, WEEK, FILLED), byMachine(card, WEEK, FILLED), byHours(card, WEEK, FILLED)],
    }));
});

describe("the library's cards", () => {
    const BACKLOG = ["backlog1", "backlog2", "backlog3", "backlog4"];
    test("a Backlog card takes its event's colour; the card chosen keeps its own fill", () => checkColorBy({
        draw: async (listed) => { const c = await open({ listed }); await press(backlogCard(c, "job", "backlog3")); return c; },
        colorings: [byCustomer(backlogCard, BACKLOG, ["backlog3"]), byMachine(backlogCard, BACKLOG, ["backlog3"]), byHours(backlogCard, BACKLOG, ["backlog3"])],
    }));

    test("so does one of a Backlog read a page at a time", () => checkColorBy({
        draw: async (listed) => { const c = await open({ listed, paged: true }); await waitFor(() => expect(backlogCard(c, "job", "backlog3")).not.toBeNull()); await press(backlogCard(c, "job", "backlog3")); return c; },
        colorings: [byCustomer(backlogCard, BACKLOG, ["backlog3"]), byHours(backlogCard, BACKLOG, ["backlog3"])],
    }));

    test("a template has none, and stays as it is", async () => {
        const c = await open();
        await press(within(slot(c, "start")).getByRole("tab", { name: /Templates/ }));
        const templates = () => [...slot(c, "start").querySelectorAll<HTMLElement>('[data-library$=".library.templates"] [data-library-item]')].map((one) => one.outerHTML);
        const before = templates();
        expect(before).toHaveLength(2);
        for (const key of ["customer", "hours"]) {
            await turnOn(c, key);
            expect(templates(), key).toEqual(before);
        }
    });
});

describe("an event's colour", () => {
    test("is the last line of its hover text, in words; an event of a kind without it says nothing of it", async () => {
        const c = await open();
        const before = linesOf(event(c, "job", "job1"));
        await turnOn(c, "customer");
        expect([linesOf(event(c, "job", "job1")), linesOf(event(c, "service", "service1")).length, backlogCard(c, "job", "backlog2")!.title])
            .toEqual([[...before, `Customer · ${FIRST}`], 1, `Customer · ${THIRD}`]);
        await turnOn(c, "machine");
        expect([linesOf(event(c, "service", "service1")).at(-1), backlogCard(c, "job", "backlog2")!.title]).toEqual(["Machine · press1", "Machine · Unset"]);
        await turnOn(c, "hours");
        expect(linesOf(event(c, "job", "job3")).at(-1)).toBe("Hours · 0.5");
        await width(390);
        expect(card(c, "job", "job3")!.title).toBe("Hours · 0.5");
    });

    test("follows its edits, its copy, its removal and its Undo; a customer no stored job has is one of the Others", async () => {
        const c = await open({ initialColor: "customer" });
        const [first, third] = [hueOf(event(c, "job", "job1")), hueOf(event(c, "job", "job3"))];
        await typeInInspector(c, event(c, "job", "job1"), "customer", THIRD);
        expect([hueOf(event(c, "job", "job1")), linesOf(event(c, "job", "job1")).at(-1)]).toEqual([third, `Customer · ${THIRD}`]);
        expect(colorEntries(c).map((entry) => entry.textContent)).toEqual([...CUSTOMERS]);
        await typeInInspector(c, event(c, "job", "job1"), "customer", "Dogwood Press");
        await waitFor(() => expect(colorEntries(c).map((entry) => entry.textContent)).toEqual([...CUSTOMERS, "Others"]));
        expect(linesOf(event(c, "job", "job1")).at(-1)).toBe("Customer · Dogwood Press");
        await press(history(c, editingMessages.undo()));
        await press(history(c, editingMessages.undo()));
        expect([hueOf(event(c, "job", "job1")), event(c, "job", "job1")!.getAttribute("data-item-color")]).toEqual([first, "value"]);
        // Its copy, unsaved, and what is left once it is deleted.
        await press(event(c, "job", "job1"));
        await press(within(slot(c, "end")).getByRole("button", { name: "Duplicate" }));
        const copies = [...c.querySelectorAll<HTMLElement>("[data-calendar-event][data-drafted]")];
        expect(copies.map((copy) => [hueOf(copy), copy.getAttribute("data-item-color")])).toEqual([[first, "held"]]);
        await pressKey(event(c, "job", "job4")!, "Enter");
        await pressKey(event(c, "job", "job4")!, "Delete");
        expect(event(c, "job", "job4")).toBeNull();
        await press(history(c, editingMessages.undo()));
        expect(hueOf(event(c, "job", "job4"))).toBe(first);
    });

    test("is on what a run of the optimiser adds, unsaved, its hover text saying the run first and the colour last", async () => {
        const c = await open({ initialColor: "customer", optimised: true });
        const waiting = ["backlog1", "backlog2", "backlog3", "backlog4"].map((key) => hueOf(backlogCard(c, "job", key)));
        await press(c.querySelector("[data-optimise-button]"));
        await waitFor(() => expect(c.querySelectorAll('[data-calendar-event][data-op="add"]')).toHaveLength(4), { timeout: 10_000 });
        const added = ["backlog1", "backlog2", "backlog3", "backlog4"].map((key) => event(c, "job", key)!);
        expect(added.map(hueOf)).toEqual(waiting);
        for (const one of added) {
            expect([one.getAttribute("data-item-color"), one.querySelector("[data-item-swatch]") !== null, linesOf(one)[0]!.startsWith("Added by Elara"), linesOf(one).at(-1)!.startsWith("Customer · ")]).toEqual(["held", true, true, true]);
        }
    });

    test("is on a locked event, its source's tag keeping its own ink, and on one an edit is refused on, whose mark stands", async () => {
        const locked = (listed: boolean): Example => ({
            fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
                const jobs = $.let(Record.bind(lockJobs));
                return Calendar({
                    id: "color-lock", inspector: true, view: { period: "week", date: lockHour(0) }, now: lockHour(7),
                    events: { job: Calendar.events(jobs, {
                        name: "Job", icon: "industry", title: "title", start: "start", end: "end",
                        ...(listed ? { color: { title: Color.category(LockJob, "title", { label: "Title" }) } } : {}),
                    }) },
                });
            }))),
        });
        const at = (whose: Whose) => (c: HTMLElement) => event(c, "job", LOCK_JOB_KEY[whose]);
        let board!: HTMLElement;
        await checkColorBy({
            draw: async (listed) => {
                ({ container: board } = await h.mount(locked(listed), { storageKey: `calendar-color-lock-${listed}` }));
                await settle();
                expect(at("loaded")(board)!.hasAttribute("data-locked")).toBe(true);
                return board;
            },
            colorings: [{ key: "title", legend: [LOCK_JOB_TITLE.loaded, LOCK_JOB_TITLE.own], items: [
                { name: "loaded", at: at("loaded"), entry: LOCK_JOB_TITLE.loaded }, { name: "own", at: at("own"), entry: LOCK_JOB_TITLE.own },
            ] }],
        });
        await turnOn(board, "title");
        const loaded = at("loaded")(board)!;
        expect(loaded.querySelector('[data-slot="sourceTag"]')!.hasAttribute("data-item-ground")).toBe(true);
        await pressKey(loaded, "Enter");
        await pressKey(loaded, "Delete");
        expect([refusedAt(loaded), loaded.getAttribute("data-item-color")]).toEqual([LOADED_REASON, "value"]);
    });
});

describe("over a record read a page at a time, its values and its ends named nowhere", () => {
    const visit = (c: HTMLElement, key: string) => event(c, "visit", key);
    const entries = (c: HTMLElement) => colorEntries(c).map((entry) => entry.textContent);

    test("the legend and every event take them off the record's indexes", async () => {
        const { container: c } = await h.mount(paged.calendarColorRecords, { storageKey: `calendar-color-${boards++}` });
        // From the fewest hours of any visit to the most: 1 to 9.
        await waitFor(() => expect(entries(c)).toEqual(["< 2.6", "2.6–4.2", "4.2–5.8", "5.8–7.4", "≥ 7.4"]));
        expect(["V-1", "V-2", "V-3"].map((key) => [visit(c, key)!.getAttribute("data-item-color"), linesOf(visit(c, key)).at(-1)])).toEqual([["step", "Hours · 2"], ["step", "Hours · 4.5"], ["step", "Hours · 9"]]);
        await turnOn(c, "customer");
        await waitFor(() => expect(entries(c)).toEqual(["Elmway College", "Granite Mill", "Quay House"]));
        expect([hueOf(visit(c, "V-1")) === hueOf(visit(c, "V-4")), new Set(["V-1", "V-2", "V-3"].map((key) => hueOf(visit(c, key)))).size]).toEqual([true, 3]);
    });

    /** Thirty visits in the week: four more a day, each an hour, before the first. */
    async function thirty() {
        const visits = new Map(await h.read(paged.calendarColorVisits));
        for (let i = 0; i < 24; i++) {
            const start = Date.UTC(2026, 9, 5 + (i % 6), Math.floor(i / 6));
            visits.set(`W-${i}`, { title: `Meter ${i}`, customer: "Quay House", hours: 1, start: new Date(start), end: new Date(start + 3_600_000) });
        }
        await h.patch(paged.calendarColorVisits, visits);
        return visits;
    }
    /** The Calendar coloured by customer, every visit in its colour. */
    async function byCustomer(shown: Example) {
        const { container: c } = await h.mount(shown, { storageKey: `calendar-color-${boards++}` });
        await turnOn(c, "customer");
        await waitFor(() => expect(c.querySelectorAll('[data-calendar-event][data-item-color="value"]')).toHaveLength(30));
        return c;
    }
    /** The visits whose events are drawn again while something is done, each as often as it is. */
    async function drawnOver(does: () => Promise<void>): Promise<string[]> {
        const drawn: string[] = [];
        setEventFaceRenderProbe((id) => { drawn.push(id); });
        try { await does(); await settle(); } finally { setEventFaceRenderProbe(undefined); }
        return drawn;
    }
    const V1 = eventKey({ kind: "visit", key: "V-1" });

    test("another planner's rename draws the event it names alone; a customer it adds moves the colours", async () => {
        const visits = await thirty(), c = await byCustomer(paged.calendarColorRecords);
        visits.set("V-1", { ...visits.get("V-1")!, title: "Boiler check" });
        expect(await drawnOver(() => h.patch(paged.calendarColorVisits, visits))).toEqual([V1]);
        expect(visit(c, "V-1")!.textContent).toContain("Boiler check");
        const was = hueOf(visit(c, "V-2"));
        visits.set("V-1", { ...visits.get("V-1")!, customer: "Ashdown Farm" });
        await h.patch(paged.calendarColorVisits, visits);
        await waitFor(() => expect(entries(c)).toEqual(["Ashdown Farm", "Elmway College", "Granite Mill", "Quay House"]));
        expect([hueOf(visit(c, "V-1")), hueOf(visit(c, "V-2")) === was]).toEqual([was, false]);
    });

    test("a Save draws the event it writes alone, its index read again", async () => {
        await thirty();
        // The example's Calendar, with the pane a visit is renamed in.
        const c = await byCustomer({ fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const visits = $.let(Record.bind(paged.calendarColorVisits));
            const entries = $.let(Data.bindPaged(paged.calendarColorVisits));
            const slice = $.let(Slice.bindRecords("calendar-color-save", { visit: {
                source: Data.bindPaged(paged.calendarColorVisits, { indexes: ["calendar_color_visits_by_time", "calendar_color_visits_by_customer"] }), fields: { start: { label: "Dates" } }, range: "start",
            } }));
            return Calendar({
                id: "save", inspector: true, view: { period: "week", date: new Date("2026-10-05T00:00:00Z") }, slice: { slice },
                events: { visit: Calendar.events(visits, {
                    name: "Visit", icon: "screwdriver-wrench", title: "title", start: "start", end: "end", entries, color: { customer: Color.category(paged.CalendarColorVisit, "customer", { label: "Customer" }) },
                }) },
            });
        }))) });
        await typeInInspector(c, visit(c, "V-1"), "title", "Boiler check");
        const since = h.requests().length;
        const drawn = await drawnOver(async () => {
            await act(async () => { fireEvent.click(history(c, editingMessages.apply())); });
            await waitFor(() => expect(history(c, editingMessages.discard()).hasAttribute("disabled"), "nothing is left to save").toBe(true), { timeout: 8_000 });
        });
        expect([(await h.read(paged.calendarColorVisits)).get("V-1")!.title, [...new Set(drawn)]]).toEqual(["Boiler check", [V1]]);
        expect(h.requests().slice(since).filter(({ query }) => query.get("index") === "calendar_color_visits_by_customer").length, "its customers are read again").toBeGreaterThan(0);
    });
});

describe("the legend, and a phone", () => {
    test("pointing at an entry, and holding it, draws no event again", async () => {
        const c = await open({ initialColor: "customer" });
        const drawn = vi.fn();
        setEventFaceRenderProbe(drawn);
        try {
            const [entry] = colorEntries(c);
            fireEvent.pointerEnter(entry!);
            fireEvent.click(entry!);
            fireEvent.pointerLeave(entry!);
            expect([c.querySelector("[data-color-lit]") !== null, drawn.mock.calls.length]).toEqual([true, 0]);
        } finally {
            setEventFaceRenderProbe(undefined);
        }
    });

    test("the strip stands over the footer's rail, in its slot; a phone has none, its control in the toolbar and its cards coloured", async () => {
        const c = await open({ initialColor: "customer" });
        expect([...slot(c, "footer").children].map((one) => [one.hasAttribute("data-color-legend") || one.querySelector("[data-color-legend]") !== null, one.hasAttribute("data-calendar-footer")])).toEqual([[true, false], [false, true]]);
        // A phone's width, of the Calendar and of the frame in it.
        await layOut((el) => (el.matches("[data-calendar-frame], [data-builder-frame]") ? box(PHONE) : undefined), PHONE);
        expect([phone(c), colorLegend(c), colorControl(c) !== null]).toEqual([true, null, true]);
        expect([card(c, "job", "job1")!.getAttribute("data-item-color"), card(c, "job", "job1")!.querySelector("[data-item-swatch]") !== null]).toEqual(["value", true]);
    });

    test("its control stands straight after the filters, before the Calendar's own layouts", async () => {
        const c = await open();
        const items = [...slot(c, "toolbar").querySelectorAll("[data-toolbar-item]")].map((one) => one.getAttribute("data-toolbar-item")!);
        const at = items.indexOf(colorControl(c)!.closest("[data-toolbar-item]")!.getAttribute("data-toolbar-item")!);
        expect([items.slice(0, at).every((key) => key.startsWith("record-")), items[at + 1]!.startsWith("calendar.")]).toEqual([true, true]);
    });
});
