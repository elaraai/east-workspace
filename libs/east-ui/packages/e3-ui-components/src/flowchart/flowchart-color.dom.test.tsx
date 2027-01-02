/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Colour by on a Flowchart (east-workspace#2172), over the depot on e3 itself:
 * the shared check every builder runs (`../shared/color/color-by.test-utils.ts`)
 * over its states — compact, with their details, and drawn as context under a
 * narrowing — by values, by a number, by conditions, by a field some lack and
 * by a function that fails for some. In it:
 *
 * - a state unsaved, in conflict, locked, holding an in-place transition or a
 *   class of states takes its colour as any other, and its marks stand;
 * - a compact state selected is filled inside its brand line; one with details
 *   selected keeps its own fill, its swatch alone showing the colour;
 * - with no colourings listed there is no control, no legend, and no state
 *   marked.
 *
 * And what is the Flowchart's own: nothing but the states moves — not an end no
 * state exists for, a port, a line, a diamond, a lane or the canvas's legend;
 * a card with details is coloured by its head; its colour's words end its hover
 * text; the dim ladder and a drag fade it, and the clone a drag carries wears
 * it; it follows an edit, an Undo and a copy; a refusal stands on it; the strip
 * stands over the footer, and a phone has none; the control comes straight
 * after the filters, and takes the keyboard back however short the row. Over a
 * record read through its source, values and ends neither of which the app
 * names are read off its indexes, and a colouring chosen, a Save and another
 * person's change each draw the states they change alone.
 */

import { afterEach, describe, expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { SortedMap, StringType, compareFor } from "@elaraai/east";
import { editingMessages } from "@elaraai/east-ui-components";
import { clearRefusedEdit } from "@elaraai/east-ui-components/internal";
import { layOut as placed, pointAt, stubScrollIntoView } from "@elaraai/east-ui-components/testing";
import * as ex from "@elaraai/e3-ui/examples/flowchart/flowchart";
import * as paged from "@elaraai/e3-ui/examples/flowchart/flowchart-color";
import { slot } from "../e3-web-mount.test-utils.js";
import { checkColorBy, colorControl, colorEntries, colorLegend, strengthOf, turnOn, type ColorByCheck } from "../shared/color/color-by.test-utils.js";
import { typeInInspector } from "../shared/func/optimise-cases.test-utils.js";
import { refusedAt } from "../shared/lock.test-utils.js";
import { DESKTOP, FLOOR_ROW, ITEM, PHONE, box, layOut, phone } from "../shared/toolbar-layout.test-utils.js";
import { colorFlowchart, type ColorFlowchartOptions } from "./color.test-utils.js";
import { act, flowchartHarness, settle } from "./flowchart.test-utils.js";
import { centreOf, node, stateKeys } from "./drawn.test-utils.js";
import { measureLibrary } from "./library-measure.test-utils.js";
import { setStateCardRenderProbe } from "./state-card.js";

const h = flowchartHarness({ "flowchart/flowchart-color": paged });
measureLibrary();
stubScrollIntoView();

const compareText = compareFor(StringType);

// ── The depot ────────────────────────────────────────────────────────────────

let boards = 0;
/** A depot mounted, its drafts its own, once its states are drawn. */
async function open(options: ColorFlowchartOptions = {}): Promise<HTMLElement> {
    const { container } = await h.mountExample(colorFlowchart(options), { drag: options.desks === true, storageKey: `flowchart-color-${boards++}` });
    await waitFor(() => expect(stateKeys(container)).toContain("ARV"));
    if (options.dimmed === true) await waitFor(() => expect(node(container, "RCV").hasAttribute("data-context")).toBe(true));
    return container;
}

// ── What is done to it ───────────────────────────────────────────────────────

/** Fires a gesture's events, and lets the sessions and the renders settle. */
async function gesture(fire: () => void): Promise<void> { await act(async () => { fire(); }); await settle(); }
const press = (el: Element | null) => { expect(el).not.toBeNull(); return gesture(() => { fireEvent.click(el!); }); };
const history = (c: HTMLElement, name: string) => within(slot(c, "toolbar")).getByRole("button", { name });
const save = async (c: HTMLElement) => {
    await press(history(c, editingMessages.apply()));
    await waitFor(() => expect(history(c, editingMessages.discard()).hasAttribute("disabled"), "nothing is left to save").toBe(true), { timeout: 8_000 });
};

/** A state double-clicked into its editor, a label typed, and ⏎. */
async function rename(c: HTMLElement, key: string, label: string): Promise<void> {
    await gesture(() => { fireEvent.doubleClick(node(c, key)); });
    const input = c.querySelector<HTMLInputElement>("[data-flowchart-stateeditor] [data-flowchart-label]")!;
    await gesture(() => { fireEvent.change(input, { target: { value: label } }); });
    await gesture(() => { fireEvent.keyDown(input, { key: "Enter" }); });
}

/** Another person's change of some of the depot's states. */
async function patched(changes: { readonly [key: string]: Partial<{ name: string; phase: string; flow: string }> }): Promise<void> {
    const rows = new SortedMap(await h.read(ex.depotStates), compareText);
    for (const [key, change] of Object.entries(changes)) rows.set(key, { ...rows.get(key)!, ...change });
    await h.patch(ex.depotStates, rows);
}

let others = 0;
/** One of each of a state's states: Arrived unsaved, Scanned in conflict, renamed here and by another person, and Loaded selected; Cleared locked as it is. */
async function inEveryState(c: HTMLElement): Promise<void> {
    await rename(c, "ARV", "Arrived at the dock");
    await rename(c, "SCN", "Scanned in");
    await patched({ SCN: { name: `Scanned, pass ${others++}` } });
    await press(node(c, "LDD"));
    await waitFor(() => expect([["SCN", "conflict"], ["LDD", "selected"], ["CLR", "locked"]].filter(([key, state]) => !node(c, key!).hasAttribute(`data-${state}`)), "the states it is drawn in").toEqual([]));
    expect([node(c, "ARV").textContent, c.querySelector("[data-flowchart-pending]")?.textContent]).toEqual([expect.stringContaining("Arrived at the dock"), expect.stringContaining("2")]);
}

/** What a state shows its colour by: its hue, as the page paints it. */
const hueOf = (c: HTMLElement, key: string) => node(c, key).style.getPropertyValue("--item-hue");
const markOf = (c: HTMLElement, key: string) => node(c, key).getAttribute("data-item-color");
const entries = (c: HTMLElement) => colorEntries(c).map((entry) => entry.textContent);

/** A state's entry of each colouring's legend, by its key; none for one no entry holds. */
type Entries = Readonly<{ [key: string]: string }>;
const LANES = ["dispatch", "hold", "induct", "intake", "sort"];
const PLACES = ["< 1", "1–2", "2–3", "3–4", "≥ 4"];
const BY_LANE: Entries = { ARV: "intake", SCN: "intake", IND: "induct", "CH*": "sort", CLR: "hold", LDD: "dispatch", RCV: "intake" };
const BY_PLACE: Entries = { ARV: "1–2", SCN: "2–3", IND: "1–2", "CH*": "1–2", CLR: "2–3", LDD: "1–2", RCV: "3–4" };
/** A colouring for the check: its legend, and the states it is asked of. */
const coloring = (key: string, legend: readonly string[], of: Entries, keys: readonly string[], filled: readonly string[] = []): ColorByCheck["colorings"][number] =>
    ({ key, legend, items: keys.map((state) => ({ name: state, at: (c) => c.querySelector<HTMLElement>(`[data-flowchart-node="${state}"]`), entry: of[state], filled: filled.includes(state) })) });

const ALL = ["ARV", "SCN", "IND", "CH*", "CLR", "LDD", "RCV"];

afterEach(() => { clearRefusedEdit(); });

describe("the states take their colours", () => {
    test("compact — by values, by a number, by a field most lack, by conditions and by a function that fails for some — in every state, the selected one filled inside its line", () => checkColorBy({
        draw: async (listed) => { const c = await open({ listed }); await inEveryState(c); return c; },
        colorings: [
            coloring("lane", LANES, BY_LANE, ALL), coloring("place", PLACES, BY_PLACE, ALL),
            coloring("chutes", ["14", "Unset"], { ...Object.fromEntries(ALL.map((key) => [key, "Unset"])), "CH*": "14" }, ALL),
            coloring("watch", ["On hold", "Returns"], { CLR: "On hold", RCV: "Returns" }, ALL),
            coloring("counted", ["14"], { "CH*": "14" }, ALL),
        ],
    }), 60_000);

    test("with their details, the selected one keeping its own fill", () => checkColorBy({
        draw: async (listed) => {
            const c = await open({ listed, details: true });
            await waitFor(() => expect(node(c, "ARV").querySelector("[data-card-value]")).not.toBeNull());
            await inEveryState(c);
            return c;
        },
        colorings: [coloring("lane", LANES, BY_LANE, ALL, ["LDD"]), coloring("place", PLACES, BY_PLACE, ALL, ["LDD"])],
    }), 60_000);

    test("those a narrowing leaves out too, drawn as context", () => checkColorBy({
        draw: async (listed) => { const c = await open({ listed, dimmed: true }); await rename(c, "ARV", "Arrived at the dock"); return c; },
        colorings: [coloring("lane", LANES, BY_LANE, ALL), coloring("place", PLACES, BY_PLACE, ALL)],
    }), 60_000);
});

describe("nothing else of the canvas moves", () => {
    /** All the canvas draws but its states: its drawing, its ports, the end no state exists for, each lane's ×, "+ LANE" and its legend. */
    const rest = (c: HTMLElement) => ["svg[data-flowchart-canvas]", "[data-flowchart-canvas] ~ svg", '[data-flowchart-node="DLV"]', "[data-flowchart-lane-delete]", "[data-flowchart-addlane]", "[data-flowchart-legend]"]
        .map((of) => { const found = [...c.querySelectorAll(of)]; expect(found.length, of).toBeGreaterThan(0); return found.map((el) => el.outerHTML); });

    test("an end no state exists for, the ports, the lines, the diamonds, the lanes and the canvas's legend, whatever is on and whatever the legend holds", async () => {
        const c = await open({ details: true });
        await waitFor(() => expect(node(c, "ARV").querySelector("[data-card-value]")).not.toBeNull());
        const before = rest(c);
        for (const key of ["lane", "place"]) {
            await turnOn(c, key);
            await waitFor(() => expect(colorEntries(c)).toHaveLength(5));
            expect(rest(c), key).toEqual(before);
            fireEvent.click(colorEntries(c)[0]!);
            expect([c.querySelector("[data-color-lit]") !== null, rest(c)], `${key}, an entry held`).toEqual([true, before]);
            fireEvent.click(colorEntries(c)[0]!);
        }
    });
});

describe("a state's colour", () => {
    test("is in words on the last line of its hover text, after why it is locked; an end no state exists for says nothing of it", async () => {
        const c = await open();
        const locked = node(c, "CLR").title;
        expect([locked.length > 0, node(c, "ARV").title]).toEqual([true, ""]);
        await turnOn(c, "lane");
        expect([node(c, "ARV").title, node(c, "CLR").title, node(c, "DLV").title, markOf(c, "DLV")]).toEqual(["Lane · intake", `${locked}\nLane · hold`, "", null]);
        await turnOn(c, "place");
        expect(node(c, "RCV").title).toBe("Place · 3");
        await turnOn(c, "watch");
        expect([node(c, "ARV").title, node(c, "RCV").title]).toEqual(["", "Watch · Returns"]);
    });

    test("stands before a compact state's key and, with details, before its name, whose own hover text says it; a badge with a ground of its own keeps its ink", async () => {
        const before = (c: HTMLElement, key: string) => node(c, key).querySelector("[data-item-swatch]")?.nextElementSibling;
        const compact = await open({ initialColor: "lane" });
        await waitFor(() => expect(before(compact, "ARV")?.textContent).toBe("ARV"));
        // Its in-place transition selected, the badge stands on paper of its own; the ×n, which has no ground, does not.
        const grounds = () => ["[data-flowchart-inplace]", "[data-flowchart-members]"].map((of) => compact.querySelector(of)!.hasAttribute("data-item-ground"));
        expect(grounds()).toEqual([false, false]);
        await press(compact.querySelector("[data-flowchart-inplace='IND']"));
        expect(grounds()).toEqual([true, false]);
        const detailed = await open({ details: true, initialColor: "lane" });
        await waitFor(() => expect(before(detailed, "ARV")?.textContent).toBe("Arrived"));
        expect([(before(detailed, "ARV") as HTMLElement).title, detailed.querySelector("[data-flowchart-members]")!.hasAttribute("data-item-ground")]).toEqual(["Arrived\nLane · intake", true]);
    });

    test("follows its edits, its copy and its Undo; a flow no stored state has is one of the Others", async () => {
        const c = await open({ initialColor: "lane" });
        await waitFor(() => expect(markOf(c, "ARV")).toBe("value"));
        const [intake, sort] = [hueOf(c, "ARV"), hueOf(c, "SRD")];
        // Moved to another lane, by its card.
        const from = centreOf(c, "ARV"), to = centreOf(c, "SRD"), at = { pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons: 1 };
        await gesture(() => { fireEvent.pointerDown(node(c, "ARV"), { ...at, clientX: from.x, clientY: from.y }); });
        await gesture(() => { fireEvent.pointerMove(window, { ...at, clientX: to.x, clientY: to.y }); });
        // As it is carried: faint where it stood, and its clone in its colour.
        const clone = c.querySelector<HTMLElement>("[data-flowchart-clone]")!;
        expect([node(c, "ARV").style.getPropertyValue("--item-rest"), node(c, "ARV").style.opacity, clone.getAttribute("data-item-color"), clone.style.getPropertyValue("--item-hue") === intake, clone.querySelector("[data-item-swatch]") !== null])
            .toEqual(["0.3", "", "value", true, true]);
        await gesture(() => { fireEvent.pointerUp(window, { pointerId: 1, pointerType: "mouse", clientX: to.x, clientY: to.y }); });
        // The click a browser ends the drag's press with, which selects nothing.
        await press(node(c, "ARV"));
        expect([hueOf(c, "ARV"), node(c, "ARV").title]).toEqual([sort, "Lane · sort"]);
        await press(history(c, editingMessages.undo()));
        expect(hueOf(c, "ARV")).toBe(intake);

        await turnOn(c, "flow");
        await waitFor(() => expect(entries(c)).toEqual(["Parcels", "Returns"]));
        await typeInInspector(c, node(c, "RSD"), "flow", "Exports");
        await waitFor(() => expect(entries(c)).toEqual(["Parcels", "Returns", "Others"]));
        expect([node(c, "RSD").title, node(c, "RSD").hasAttribute("data-item-others")]).toEqual(["Flow · Exports", true]);
        // Its copy, unsaved, has its colour.
        const held = new Set(stateKeys(c));
        await press(within(slot(c, "end")).getByRole("button", { name: "Duplicate" }));
        const copies = stateKeys(c).filter((key) => !held.has(key));
        expect(copies.map((key) => [markOf(c, key!), node(c, key!).title])).toEqual([["value", "Flow · Exports"]]);
        await press(history(c, editingMessages.undo()));
        await press(history(c, editingMessages.undo()));
        await waitFor(() => expect(entries(c)).toEqual(["Parcels", "Returns"]));
    });

    test("is its swatch alone while a library card rests on it, which fills it, compact or with details; dropped, the card's value colours it", async () => {
        const mouse = { pointerId: 1, pointerType: "mouse" };
        for (const details of [false, true]) {
            const c = await open({ desks: true, details, initialColor: "flow" });
            await waitFor(() => expect(markOf(c, "SRD")).toBe("value"));
            const card = slot(c, "start").querySelector<HTMLElement>("[data-library-item='ns']")!;
            const parcels = hueOf(c, "SRD"), at = { ...mouse, clientX: centreOf(c, "SRD").x, clientY: centreOf(c, "SRD").y };
            pointAt(null);
            await gesture(() => { fireEvent.pointerDown(card, { ...mouse, button: 0, clientX: 0, clientY: 0 }); });
            await gesture(() => { fireEvent.pointerMove(document, { ...mouse, clientX: 0, clientY: 6 }); });
            placed(new Map([[slot(c, "main").querySelector<HTMLElement>("[data-drag-cell]")!, { left: 0, top: 0, width: 4000, height: 4000 }]]));
            await gesture(() => { fireEvent.pointerMove(document, at); });
            expect([node(c, "SRD").hasAttribute("data-drop-target"), markOf(c, "SRD"), hueOf(c, "SRD"), node(c, "SRD").querySelector("[data-item-swatch]") !== null, markOf(c, "LDD")])
                .toEqual([true, "held", parcels, true, "value"]);
            await gesture(() => { fireEvent.pointerUp(document, at); });
            expect([node(c, "SRD").hasAttribute("data-drop-target"), hueOf(c, "SRD") === parcels, node(c, "SRD").hasAttribute("data-item-others")]).toEqual([false, false, true]);
            pointAt(null);
        }
    });

    test("fades with the dim ladder, as strong as it is at rest what the legend's dimming is taken of; with none on the card's own opacity says it", async () => {
        const c = await open();
        const rested = (key: string) => [node(c, key).style.opacity, node(c, key).style.getPropertyValue("--item-rest")];
        expect(rested("DSP")).toEqual(["1", ""]);
        await turnOn(c, "lane");
        expect(rested("DSP")).toEqual(["", "1"]);
        await gesture(() => { fireEvent.pointerEnter(node(c, "ARV")); });
        expect([rested("ARV"), rested("SCN"), rested("DSP")]).toEqual([["", "1"], ["", "1"], ["", "0.45"]]);
        await gesture(() => { fireEvent.pointerLeave(node(c, "ARV")); });
        const dimmed = await open({ dimmed: true, initialColor: "lane" });
        await waitFor(() => expect(markOf(dimmed, "RCV")).toBe("value"));
        expect(node(dimmed, "RCV").style.getPropertyValue("--item-rest")).toBe("0.15");
    });

    test("stands while an edit is refused on it", async () => {
        const c = await open({ initialColor: "lane" });
        await waitFor(() => expect(markOf(c, "CLR")).toBe("value"));
        await press(node(c, "CLR"));
        await gesture(() => { fireEvent.keyDown(c.querySelector("[data-flowchart-scroll]")!, { key: "Delete" }); });
        expect([refusedAt(node(c, "CLR")), markOf(c, "CLR")]).toEqual(["Locked", "value"]);
    });
});

describe("the legend, the control and a phone", () => {
    /** The states' cards drawn while something is done, each as often as it is. */
    async function drawnOver(does: () => unknown): Promise<string[]> {
        const drawn: string[] = [];
        setStateCardRenderProbe((key) => { drawn.push(key); });
        try { await does(); await settle(); } finally { setStateCardRenderProbe(undefined); }
        return drawn.sort(compareText);
    }

    test("pointing at an entry, and holding it, draws no state again, and dims every other state", async () => {
        const c = await open({ initialColor: "lane" });
        await waitFor(() => expect(entries(c)).toEqual(LANES));
        const entry = colorEntries(c)[3]!;
        expect(await drawnOver(() => { fireEvent.pointerEnter(entry); fireEvent.click(entry); fireEvent.pointerLeave(entry); })).toEqual([]);
        expect(["ARV", "DSP"].map((key) => strengthOf(node(c, key)))).toEqual(["1", "0.22"]);
    });

    test("the strip stands over the footer's rail, in its slot; a phone has none, its control in the toolbar and its states coloured", async () => {
        const c = await open({ initialColor: "lane" });
        await waitFor(() => expect(entries(c)).toEqual(LANES));
        expect([...slot(c, "footer").children].map((one) => one.hasAttribute("data-color-legend") || one.querySelector("[data-color-legend]") !== null)).toEqual([true, false]);
        await layOut((el) => (el.matches("[data-flowchart-root], [data-builder-frame]") ? box(PHONE) : undefined), PHONE);
        expect([phone(c), colorLegend(c), colorControl(c)!.getAttribute("data-form"), markOf(c, "ARV")]).toEqual([true, null, "phone", "value"]);
    });

    test("the control comes straight after the filters, their count and the history at the row's end; with no filters, after the Flowchart's own controls", async () => {
        const itemsOf = (c: HTMLElement) => [...slot(c, "toolbar").querySelectorAll("[data-toolbar-item]")].map((one) => one.getAttribute("data-toolbar-item")!);
        expect(itemsOf(await open({ dimmed: true }))).toEqual(["seek", "orientation", "zoom", "record-slices", "color-by", "record-summary", "history"]);
        expect(itemsOf(await open())).toEqual(["seek", "orientation", "zoom", "color-by", "history"]);
    });

    test.each([["as wide as it needs", 2000], ["folded as far as it goes", FLOOR_ROW]])("the keyboard is the control's again after a pick, the row %s", async (_row, px) => {
        const c = await open();
        await layOut((el) => (el.hasAttribute("data-toolbar") ? box(px) : el.hasAttribute("data-toolbar-item") ? box(ITEM) : undefined), DESKTOP);
        colorControl(c)!.focus();
        fireEvent.click(colorControl(c)!);
        const choice = await waitFor(() => { const one = document.querySelector<HTMLElement>('[data-color-choice="lane"]'); expect(one).not.toBeNull(); return one!; });
        choice.focus();
        await gesture(() => { fireEvent.click(choice); });
        await gesture(() => { fireEvent.keyDown(document.activeElement!, { key: "Escape" }); });
        await waitFor(() => expect(document.activeElement).toBe(colorControl(c)));
        expect([colorControl(c)!.getAttribute("aria-label"), colorControl(c)!.getAttribute("data-form")]).toEqual(["Colour by: Lane", px === FLOOR_ROW ? "key" : "name"]);
    });

    describe("over a record read through its source, its values and its ends named nowhere", () => {
        const STEPS = ["ARR", "DSP", "HLD", "LDD", "RLB", "SCN", "SRT"];
        const CREWS = ["Belts", "Checks", "Dock", "Drivers", "Repairs"];
        /** The example, its steps by crew. */
        async function byCrew(): Promise<HTMLElement> {
            const { container: c } = await h.mountExample(paged.flowchartColorRecords, { storageKey: `flowchart-color-${boards++}` });
            await waitFor(() => expect(entries(c)).toEqual(CREWS));
            await waitFor(() => expect(STEPS.map((key) => markOf(c, key))).toEqual(STEPS.map(() => "value")));
            return c;
        }
        /** Another person's change of a step. */
        async function changed(key: string, change: Partial<{ name: string; crew: string; minutes: number }>): Promise<void> {
            const rows = new SortedMap(await h.read(paged.flowchartColorSteps), compareText);
            rows.set(key, { ...rows.get(key)!, ...change });
            await h.patch(paged.flowchartColorSteps, rows);
        }

        test("the legend and every state take them off the record's indexes, and a colouring chosen draws each state once", async () => {
            const c = await byCrew();
            expect([hueOf(c, "ARR") === hueOf(c, "LDD"), new Set(STEPS.map((key) => hueOf(c, key))).size]).toEqual([true, 5]);
            expect(await drawnOver(async () => {
                await turnOn(c, "minutes");
                // From the shortest step to the longest: 2.5 to 45.
                await waitFor(() => expect(entries(c)).toEqual(["< 11", "11–19.5", "19.5–28", "28–36.5", "≥ 36.5"]));
            })).toEqual(STEPS);
            expect(["SCN", "RLB", "HLD"].map((key) => [markOf(c, key), node(c, key).title])).toEqual([["step", "Minutes · 2.5"], ["step", "Minutes · 12"], ["step", "Minutes · 45"]]);
        });

        test("another person's rename draws the state it names alone; a crew they add moves the colours", async () => {
            const c = await byCrew();
            expect(await drawnOver(() => changed("RLB", { name: "Labelled again" }))).toEqual(["RLB"]);
            expect(node(c, "RLB").textContent).toContain("Labelled again");
            await changed("RLB", { crew: "Audit" });
            await waitFor(() => expect(entries(c)).toEqual(["Audit", "Belts", "Checks", "Dock", "Drivers"]));
            expect(node(c, "RLB").title).toBe("Crew · Audit");
        });

        test("a Save draws the state it writes alone, its index read again", async () => {
            const c = await byCrew();
            await rename(c, "RLB", "Labelled again");
            const since = h.requests().length;
            const drawn = await drawnOver(() => save(c));
            expect([(await h.read(paged.flowchartColorSteps)).get("RLB")!.name, drawn.filter((key) => key !== "RLB")]).toEqual(["Labelled again", []]);
            expect(h.requests().slice(since).filter(({ query }) => query.get("index") === "flowchart_color_steps_by_crew").length, "its crews are read again").toBeGreaterThan(0);
        });
    });

    test("with the details on the cards, a draft draws its own state alone", async () => {
        const c = await open({ details: true, initialColor: "lane" });
        await waitFor(() => expect(node(c, "ARV").querySelector("[data-card-value]")).not.toBeNull());
        await waitFor(() => expect(markOf(c, "ARV")).toBe("value"));
        expect([...new Set(await drawnOver(() => rename(c, "ARV", "Arrived at the dock")))]).toEqual(["ARV"]);
    });
});
