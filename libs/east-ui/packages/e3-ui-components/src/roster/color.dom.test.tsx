/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * The Roster's duties coloured by what its app lists (east-workspace#2172), on
 * e3 itself: the check every builder runs (`../shared/color/`), over a Shifts
 * day's chips, the People layout's tiles and month marks and a phone's cards,
 * each beside the same board whose app lists none; and what is the Roster's
 * own — a shift's colour, which a tile and a mark keep until the values are
 * known and never show after, and which stands back to slate wherever it names
 * the shift alone; a request, which nobody is on; and a draft, coloured by what
 * it now holds.
 *
 * What a colour looks like, and whether a duty's words hold on it, is a
 * browser's to measure.
 */
import { describe, expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { IntegerType, encodeBeast2For } from "@elaraai/east";
import { editingMessages } from "@elaraai/east-ui-components";
import { getStore } from "@elaraai/east-ui-components/internal";
import type { E3Match } from "../e3-web.test-utils.js";
import { OTHERS_WORDS, UNSET_WORDS, checkColorBy, colorControl, colorEntries, colorLegend, turnOn, type ColoredItem } from "../shared/color/color-by.test-utils.js";
import { DESKTOP, PHONE, box, layOut, phone } from "../shared/toolbar-layout.test-utils.js";
import * as fixture from "./color.test-utils.js";
import { COLOR_HOUR_KEY, colorDuties, colorRoster, type ColorRosterOptions } from "./color.test-utils.js";
import { START, act, assignment, card, cell, drop, history, hover, libraryCard, press, release, reveal, rosterHarness, settle, slot, width } from "./harness.test-utils.js";
import { weekKey } from "./model.js";

const h = rosterHarness({ "roster/color": fixture });

/** Draws the Roster with its colourings or with none, one board at a time, each as `then` leaves it. */
function drawing(options: Omit<ColorRosterOptions, "listed">, then: (board: HTMLElement) => Promise<unknown> = async () => undefined) {
    let before: (() => void) | undefined, boards = 0;
    return async (listed: boolean): Promise<HTMLElement> => {
        before?.();
        const mounted = await h.mount(colorRoster({ ...options, listed }), { storageKey: `roster-color-${boards++}` });
        before = mounted.unmount;
        await then(mounted.container);
        return mounted.container;
    };
}
/** The Roster with its colourings, as `then` leaves it. */
const open = (options: Omit<ColorRosterOptions, "listed"> = {}, then?: (board: HTMLElement) => Promise<unknown>) => drawing(options, then)(true);

/** A phone: the Roster's frame, and its main, at a phone's width. */
const atPhone = () => layOut((el) => (el.matches("[data-roster-frame], [data-builder-frame]") ? box(PHONE) : undefined), PHONE);

/** A duty on the board, in whichever layout, and the legend's entry it belongs to. */
const duty = (id: string, name: string, entry: string | undefined, more: Partial<ColoredItem> = {}): ColoredItem =>
    ({ name, at: (board) => board.querySelector(`[data-roster-assignment="${id}"]`), entry, ...more });
/** A tile of the People week: a fill, and never a swatch. */
const tile = (id: string, name: string, entry: string | undefined, more: Partial<ColoredItem> = {}) => duty(id, name, entry, { bare: true, ...more });
/** A day's mark in the month, in the week of the Roster's date. */
const mark = (row: string, day: number, name: string, entry: string | undefined): ColoredItem =>
    ({ name, at: (board) => markAt(board, row, day), entry, bare: true, unsaid: true });
const markAt = (board: HTMLElement, row: string, day: number): HTMLElement | null =>
    board.querySelector(`[data-roster-person-week="${row}.${weekKey(START)}"] [data-roster-mark="${day}"]`);
/** A duty's card on a phone, whose head is the one part of it a screen reader stops at: a phone has no hover to say its colour by. */
const phoneCard = (id: string, name: string, entry: string | undefined): ColoredItem =>
    ({ name, at: (board) => card(board, id), entry, spoken: (item) => item.querySelector("button")! });

/** How an item is marked, and whether it carries its shift's own colour. */
const marked = (el: Element | null) => [el!.getAttribute("data-item-color"), (el as HTMLElement).style.getPropertyValue("--roster-fill") !== ""];
/** The lines of an item's hover text. */
const linesOf = (el: HTMLElement | null) => el!.title.split("\n");
/** The colour an item wears, as the page paints it. */
const hueOf = (el: HTMLElement) => el.style.getPropertyValue("--item-hue");

const ACTIVITY = ["Unloading", "Put-away", "Reach truck", OTHERS_WORDS, UNSET_WORDS];
/** The groups the colouring names: Dispatch is one of the Others, which the legend names where a duty of its shows. */
const TEAM = ["Inbound", "Picking"];
const STARTS = ["≤ 4", "5–9", "10–14", "15–19", "≥ 20"];
const FLAGS = ["Leads", "Nights"];

/** Books H. Aspen on Thursday's late shift as well as the early, as another session does. */
async function doubleBooked(): Promise<void> {
    const duties = await h.read(colorDuties), early = duties.get("s5")!, late = duties.get("s97")!;
    duties.set("s5-late", { ...early, shift: late.shift, start: late.start, end: late.end });
    await h.patch(colorDuties, duties);
}
/** Leaves a Shifts day with a duty in each state: H. Aspen's booked twice and C. Clover's short of rest, as they are stored, and what a person's edits make of others, none saved. */
async function edited(board: HTMLElement): Promise<void> {
    // One of inbound's duties removed, one moved to the late shift, and one in the inspector.
    await press(within(assignment(board, "s10")).getByRole("button", { name: /^Remove / }));
    await drop(assignment(board, "s42"), cell(board, 4, "inbound", "late"));
    await press(assignment(board, "s23"));
    const states = ([["s10", "removed"], ["s42", "moved"], ["s5", "tone"], ["s37", "tone"], ["s226", "tone"], ["s274", "locked"], ["s217", "request"], ["s23", "selected"]] as const)
        .map(([id, state]) => `${id} ${state}=${assignment(board, id).getAttribute(`data-${state}`)}`);
    expect(states, "the states the day is drawn in").toEqual(["s10 removed=", "s42 moved=", "s5 tone=danger", "s37 tone=danger", "s226 tone=warning", "s274 locked=", "s217 request=", "s23 selected="]);
}
const FILLED = { filled: true };

describe("the Shifts layout", () => {
    test("a day's chips take their colours — by values, by a number and by conditions — in every state: a refused and a removed one keep their fill, the swatch alone coloured; a request takes none", async () => {
        await doubleBooked();
        await checkColorBy({ draw: drawing({}, edited), colorings: [
            { key: "activity", legend: ACTIVITY, items: [
                duty("s1", "saved", "Unloading"), duty("s23", "selected", "Reach truck"), duty("s42", "moved", "Put-away"), duty("s226", "warned", OTHERS_WORDS), duty("s274", "locked", OTHERS_WORDS),
                duty("s37", "short of rest", "Put-away", FILLED), duty("s5", "double booked", "Unloading", FILLED), duty("s10", "removed", "Unloading", FILLED),
                duty("s69", "an agency's, with no activity", UNSET_WORDS), duty("s217", "requested", undefined),
            ] },
            { key: "begins", legend: STARTS, items: [
                duty("s1", "saved", "5–9"), duty("s42", "moved", "10–14"), duty("s145", "at night", "≥ 20"), duty("s37", "short of rest", "5–9", FILLED), duty("s10", "removed", "5–9", FILLED), duty("s217", "requested", undefined),
            ] },
            { key: "flags", legend: FLAGS, items: [
                duty("s1", "a lead's", "Leads"), duty("s23", "none of them", undefined), duty("s145", "at night, a lead's", "Leads"), duty("s153", "at night", "Nights"), duty("s217", "requested", undefined),
            ] },
            // Its request's own row says Picking: nobody is on it, so it is not said to be.
            { key: "team", legend: [...TEAM, OTHERS_WORDS], items: [duty("s1", "Inbound's", "Inbound"), duty("s167", "Picking's", "Picking"), duty("s274", "locked, Dispatch's", OTHERS_WORDS), duty("s217", "requested", undefined)] },
        ] });
    });

    test("one added, unsaved, is dashed over its colour, and one a function fails for has none", async () => {
        const c = await open({ initialColor: "team" }, async (board) => { await drop(await libraryCard(board, "N. Ochre"), cell(board, 4, "inbound", "late")); });
        const [added, ...others] = c.querySelectorAll<HTMLElement>("[data-roster-assignment][data-added]");
        expect([added!.textContent!.includes("N. Ochre"), others]).toEqual([true, []]);
        expect([added!.getAttribute("data-item-color"), hueOf(added!), added!.querySelector("[data-item-swatch]") !== null]).toEqual(["value", hueOf(assignment(c, "s1")), true]);
        await turnOn(c, "strict");
        await waitFor(() => expect(marked(assignment(c, "s1"))[0]).toBe("value"));
        expect([marked(assignment(c, "s69")), marked(added!)]).toEqual([["unset", false], ["unset", false]]);
    });

    test("what no duty of a person's draws stays as it is: a model's proposal, an open position and the hours' bars", async () => {
        const c = await open();
        const others = () => {
            const main = slot(c, "main");
            return {
                proposals: [...main.querySelectorAll("[data-roster-proposal]")].map((el) => el.outerHTML),
                positions: [...main.querySelectorAll("*")].filter((el) => el.childElementCount === 0 && /^\d+ open positions?$/.test(el.textContent ?? "")).map((el) => el.outerHTML),
                bars: within(main).getAllByRole("img", { name: /hours rostered of/ }).map((el) => el.outerHTML),
            };
        };
        const before = others();
        expect(Object.values(before).every((found) => found.length > 0)).toBe(true);
        for (const key of ["activity", "begins"]) {
            await turnOn(c, key);
            await waitFor(() => expect(assignment(c, "s1").hasAttribute("data-item-color")).toBe(true));
            expect(others(), key).toEqual(before);
        }
    });

    test("a chip's swatch stands straight before its grip, whose room it takes", async () => {
        const c = await open({ initialColor: "activity" });
        const first = [...assignment(c, "s1").children].slice(0, 2).map((el) => [el.hasAttribute("data-item-swatch"), el.hasAttribute("data-roster-grip")]);
        expect(first).toEqual([[true, false], [false, true]]);
        // A locked one keeps the room of a grip, and the names of a cell their shared edge.
        await turnOn(c, "team");
        expect([...assignment(c, "s274").children].slice(0, 2).map((el) => [el.hasAttribute("data-item-swatch"), el.hasAttribute("data-roster-grip-room")])).toEqual([[true, false], [false, true]]);
    });
});

describe("the People layout", () => {
    test("a week's tiles take their colours and no swatch, in every state; one of no value is plain", () => checkColorBy({
        draw: drawing({ view: { layout: "people", period: "week" } }, async (board) => {
            await press(within(assignment(board, "s61")).getByRole("button", { name: /^Remove / }));
            await press(assignment(board, "s38"));
        }),
        colorings: [
            { key: "activity", legend: ACTIVITY, items: [
                tile("s1", "saved", "Unloading"), tile("s38", "selected", "Put-away"), tile("s37", "short of rest", "Put-away"), tile("s60", "of an activity not named", OTHERS_WORDS),
                tile("s61", "removed", OTHERS_WORDS, FILLED), tile("s63", "of no activity", UNSET_WORDS),
            ] },
            { key: "begins", legend: STARTS, items: [tile("s1", "saved", "5–9"), tile("s145", "at night", "≥ 20"), tile("s61", "removed", "5–9", FILLED)] },
            { key: "flags", legend: FLAGS, items: [tile("s1", "a lead's", "Leads"), tile("s38", "none of them", undefined)] },
        ],
    }));

    test("a requested tile, beside coloured ones, takes none", () => checkColorBy({
        draw: drawing({ view: { layout: "people", period: "week" } }, (board) => reveal(board, '[data-roster-person-row="requests:picking"]', 62)),
        colorings: [
            { key: "team", legend: TEAM, items: [tile("s212", "an agency person's", "Picking"), tile("s217", "requested", undefined)] },
            { key: "activity", legend: ACTIVITY, items: [tile("s212", "of no activity", UNSET_WORDS), tile("s217", "requested", undefined)] },
        ],
    }));

    test("a month's marks take their colours and no swatch", () => checkColorBy({
        draw: drawing({ view: { layout: "people", period: "month" } }),
        colorings: [
            { key: "activity", legend: ACTIVITY, items: [mark("aalder", 4, "saved", "Unloading"), mark("bfallow", 4, "of an activity not named", OTHERS_WORDS)] },
            { key: "begins", legend: STARTS, items: [mark("aalder", 4, "saved", "5–9"), mark("blupin", 4, "at night", "≥ 20")] },
        ],
    }));

    test("a requested duty's mark, beside coloured ones, takes none", () => checkColorBy({
        draw: drawing({ view: { layout: "people", period: "month" } }, (board) => reveal(board, '[data-roster-person-week^="requests:picking."]')),
        colorings: [
            { key: "team", legend: TEAM, items: [mark("tsorrel", 4, "an agency person's", "Picking"), mark("requests:picking", 4, "requested", undefined)] },
            { key: "activity", legend: ACTIVITY, items: [mark("tsorrel", 4, "of no activity", UNSET_WORDS), mark("requests:picking", 4, "requested", undefined)] },
        ],
    }));

    for (const period of ["week", "month"] as const) {
        test(`until a colouring's values are known every ${period === "week" ? "tile" : "mark"} keeps its shift's colour, and then none shows it`, async () => {
            // What the colouring asks the record's index by activity: its first values.
            const byTask: E3Match = (request) => request.query.get("index") === "roster_color_duties_by_task";
            const asked = h.e3.hold(byTask);
            const c = await open({ view: { layout: "people", period } });
            const items = () => [...slot(c, "main").querySelectorAll<HTMLElement>(period === "week" ? "[data-roster-tile]" : "[data-roster-mark][data-shift]")];
            // The work requirement's lanes name the shifts, and stand back to slate with the tiles.
            const lanes = () => new Set([...slot(c, "main").querySelectorAll("[data-roster-lane-head] > svg + span")].map((one) => one.hasAttribute("data-slate")));
            const before = items().map(marked), own = lanes();
            expect([before.length > 20, before.every(([color, shift]) => color === null && shift === true), own.has(true)]).toEqual([true, true, false]);
            await turnOn(c, "task");
            await asked.holding;
            expect([items().map(marked), colorEntries(c), lanes()]).toEqual([before, [], own]);
            await act(async () => { asked.release(); });
            await waitFor(() => expect(colorEntries(c).length).toBeGreaterThan(0));
            const after = items().map(marked);
            expect([after.length, after.filter(([color, shift]) => color === null || shift === true), lanes().has(false)]).toEqual([before.length, [], false]);
            // None again, and each has its shift's.
            await turnOn(c, undefined);
            expect(items().map(marked)).toEqual(before);
        });
    }

    test("from one colouring to another no tile shows its shift's colour while the values are read: each keeps the first's until it takes the second's", async () => {
        const asked = h.e3.hold((request) => request.query.get("index") === "roster_color_duties_by_task");
        const c = await open({ view: { layout: "people", period: "week" }, initialColor: "team" });
        const tiles = () => [...slot(c, "main").querySelectorAll<HTMLElement>("[data-roster-tile]")];
        const before = tiles().map((one) => [marked(one), hueOf(one)]), entries = colorEntries(c).map((entry) => entry.textContent);
        expect([before.length > 20, before.every(([mark]) => (mark as unknown[])[1] === false)]).toEqual([true, true]);
        await turnOn(c, "task");
        await asked.holding;
        expect([tiles().map((one) => [marked(one), hueOf(one)]), colorEntries(c).map((entry) => entry.textContent)]).toEqual([before, entries]);
        await act(async () => { asked.release(); });
        await waitFor(() => expect(colorLegend(c)!.getAttribute("aria-label")).toBe("Coloured by Task"));
        expect(tiles().map(marked).filter(([color, shift]) => color === null || shift === true)).toEqual([]);
    });

    test("opened with a colouring on, its tiles are plain until its values are known, and never in their shifts' colours", async () => {
        const asked = h.e3.hold((request) => request.query.get("index") === "roster_color_duties_by_task");
        const c = await open({ view: { layout: "people", period: "week" }, initialColor: "task" });
        await asked.holding;
        const tiles = () => [...slot(c, "main").querySelectorAll<HTMLElement>("[data-roster-tile]")].map(marked);
        expect([tiles().length > 20, tiles().filter(([color, shift]) => color !== "unset" || shift === true)]).toEqual([true, []]);
        await act(async () => { asked.release(); });
        await waitFor(() => expect(colorEntries(c).length).toBeGreaterThan(0));
        expect(tiles().some(([color]) => color === "value")).toBe(true);
    });

    test("a pattern over a month's week draws its dashed marks as with no colouring on, and the days it then writes take their colours", async () => {
        const c = await open({ view: { layout: "people", period: "month" }, initialColor: "team" });
        const week = () => slot(c, "main").querySelector<HTMLElement>(`[data-roster-person-week="aalder.${weekKey(START)}"]`)!;
        await press(within(slot(c, "start")).getByRole("tab", { name: /^Patterns/ }));
        await hover(slot(c, "start").querySelector('[data-library-item="e5s"]')!, week());
        const preview = [...week().querySelectorAll("[data-roster-mark]")];
        expect([preview.length, preview.every((one) => one.hasAttribute("data-preview") && !one.hasAttribute("data-item-color"))]).toEqual([7, true]);
        await release();
        const live = [...week().querySelectorAll<HTMLElement>("[data-roster-mark][data-shift]:not([data-removed])")];
        expect(live.map((one) => [marked(one), linesOf(one)])).toEqual(Array.from({ length: 5 }, () => [["value", false], ["Early", "Group · Inbound"]]));
    });
});

describe("a shift's colour where it names the shift alone", () => {
    test("stands back to slate while a colouring is on — a pattern's strip, the Assign menu, a requirement's lanes — and comes back with None", async () => {
        const c = await open({ view: { layout: "people", period: "week" } });
        await press(within(slot(c, "start")).getByRole("tab", { name: /^Patterns/ }));
        /** Each swatch and strip mark of a shift, by where it is: whether it is slate, and whether it carries its shift's colour. */
        const shifts = async () => {
            const assign = slot(c, "main").querySelector<HTMLElement>("[data-roster-assign]")!;
            await press(assign);
            const menu = await waitFor(() => {
                const items = [...document.querySelectorAll<HTMLElement>("[data-roster-assign-menu] [data-roster-assign-shift]")];
                if (items.length === 0) throw new Error("the Assign menu lists no shift");
                return items.map((item) => item.firstElementChild!);
            });
            const places = {
                strip: [...slot(c, "start").querySelectorAll("[data-roster-pattern-strip] [data-shift]")],
                lanes: [...slot(c, "main").querySelectorAll("[data-roster-lane-head] > svg + span")],
                menu,
            };
            const said = Object.fromEntries(Object.entries(places).map(([place, found]) => [place,
                [found.length > 0, ...new Set(found.map((one) => `${one.hasAttribute("data-slate") ? "slate" : "own"}${marked(one)[1] === true ? " colour" : ""}`))]]));
            await act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }); });
            await settle();
            return said;
        };
        const own = { strip: [true, "own colour"], lanes: [true, "own colour"], menu: [true, "own colour"] };
        expect(await shifts()).toEqual(own);
        await turnOn(c, "activity");
        expect(await shifts()).toEqual({ strip: [true, "slate"], lanes: [true, "slate"], menu: [true, "slate"] });
        await turnOn(c, undefined);
        expect(await shifts()).toEqual(own);
    });
});

describe("a duty's colour", () => {
    test("is the last line of its hover text, in words; one with no value says so, and a request says nothing of it", async () => {
        const c = await open();
        const before = linesOf(assignment(c, "s1"));
        await turnOn(c, "activity");
        expect([linesOf(assignment(c, "s1")), linesOf(assignment(c, "s69")).at(-1), linesOf(assignment(c, "s217")).length]).toEqual([[...before, "Activity · Unloading"], "Activity · Unset", 1]);
        await turnOn(c, "begins");
        expect(linesOf(assignment(c, "s89")).at(-1)).toBe("Starts at · 14");
        await turnOn(c, "flags");
        expect([linesOf(assignment(c, "s1")).at(-1), linesOf(assignment(c, "s23"))]).toEqual(["Flags · Leads", ["W. Brook · 06:00–14:00"]]);
    });

    test("follows its edits, its Undo and its Save", async () => {
        const c = await open({ initialColor: "activity" });
        const [unloading, reach] = [hueOf(assignment(c, "s1")), hueOf(assignment(c, "s18"))];
        expect(unloading).not.toBe(reach);
        await press(within(slot(c, "start")).getByRole("tab", { name: /^Activities/ }));
        await drop(await libraryCard(c, "Reach truck"), assignment(c, "s1"));
        expect([hueOf(assignment(c, "s1")), linesOf(assignment(c, "s1")).at(-1)]).toEqual([reach, "Activity · Reach truck"]);
        await press(history(c, editingMessages.undo()));
        expect(hueOf(assignment(c, "s1"))).toBe(unloading);
        await press(history(c, editingMessages.redo()));
        await press(history(c, editingMessages.apply()));
        await waitFor(() => expect(assignment(c, "s1").hasAttribute("data-drafted")).toBe(false));
        expect([(await h.read(colorDuties)).get("s1")!.task, hueOf(assignment(c, "s1"))]).toEqual([(await h.read(colorDuties)).get("s18")!.task, reach]);
    });

    test("follows another session's change of it", async () => {
        const c = await open({ initialColor: "activity" });
        const reach = hueOf(assignment(c, "s18"));
        const duties = await h.read(colorDuties);
        duties.set("s1", { ...duties.get("s1")!, task: duties.get("s18")!.task });
        await h.patch(colorDuties, duties);
        await settle();
        await waitFor(() => expect(hueOf(assignment(c, "s1"))).toBe(reach));
    });

    test("that the page works out anew — no row changed — is on every duty at once, saved and unsaved", async () => {
        const c = await open({ initialColor: "half" });
        await press(within(slot(c, "start")).getByRole("tab", { name: /^Activities/ }));
        await drop(await libraryCard(c, "Reach truck"), assignment(c, "s1"));
        const said = () => ["s1", "s18", "s89"].map((id) => [linesOf(assignment(c, id)).at(-1), assignment(c, id).hasAttribute("data-drafted")]);
        expect(said()).toEqual([["Half · Before", true], ["Half · Before", false], ["Half · After", false]]);
        await act(async () => { getStore().write(COLOR_HOUR_KEY, encodeBeast2For(IntegerType)(5n)); });
        await settle();
        expect(said()).toEqual([["Half · After", true], ["Half · After", false], ["Half · After", false]]);
    });
});

describe("the legend, and a phone", () => {
    test("the control stands straight after the filters, before the Roster's own layouts, and the strip over the footer's rail", async () => {
        const c = await open({ initialColor: "activity" });
        const items = [...slot(c, "toolbar").querySelectorAll("[data-toolbar-item]")].map((one) => one.getAttribute("data-toolbar-item")!);
        const at = items.indexOf(colorControl(c)!.closest("[data-toolbar-item]")!.getAttribute("data-toolbar-item")!);
        expect([items.slice(0, at), items[at + 1]]).toEqual([["record-slices"], "roster.layout"]);
        const [legend, ...rest] = slot(c, "footer").children;
        expect([legend!.matches("[data-color-legend]") || legend!.querySelector("[data-color-legend]") !== null, rest.length]).toEqual([true, 1]);
    });

    test("a phone's cards take their colours, each card's actions keeping their own ground, and a phone has no strip", async () => {
        const c = await open({ initialColor: "activity" });
        const entries = colorEntries(c).map((entry) => entry.textContent);
        await atPhone();
        expect([phone(c), colorLegend(c), colorControl(c) !== null, entries]).toEqual([true, null, true, ACTIVITY]);
        const look = (id: string) => [card(c, id).getAttribute("data-item-color"), card(c, id).querySelector("[data-item-swatch]") !== null, card(c, id).title];
        expect([look("s1"), look("s69")]).toEqual([["value", true, "Activity · Unloading"], ["unset", false, "Activity · Unset"]]);
        expect(card(c, "s1").querySelector("[data-roster-assignment-actions]")!.hasAttribute("data-item-ground")).toBe(true);
    });

    const inCards = drawing({}, async (board) => {
        await edited(board);
        await width(PHONE);
    });
    test("main narrow in a wide frame, the cards are coloured beside the strip, in every state", async () => {
        await doubleBooked();
        await checkColorBy({
            draw: async (listed) => {
                await width(DESKTOP);
                return inCards(listed);
            },
            colorings: [
                { key: "activity", legend: ACTIVITY, items: [
                    phoneCard("s1", "saved", "Unloading"), phoneCard("s23", "selected", "Reach truck"), phoneCard("s37", "short of rest", "Put-away"), phoneCard("s10", "removed", "Unloading"), phoneCard("s69", "of no activity", UNSET_WORDS),
                ] },
                { key: "begins", legend: STARTS, items: [phoneCard("s1", "saved", "5–9"), phoneCard("s42", "moved", "10–14")] },
            ],
        });
    });
});
