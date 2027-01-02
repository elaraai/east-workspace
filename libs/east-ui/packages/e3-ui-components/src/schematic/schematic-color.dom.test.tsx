/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Colour by on a Schematic (east-workspace#2172), over the data centre on e3
 * itself: the shared check every builder runs
 * (`../shared/color/color-by.test-utils.ts`) over its cards, its Index rows and
 * its Backlog cards — by values, by a number, by conditions and by a function
 * that fails for some. In it an item unsaved, in conflict, locked, selected,
 * warm and hot takes its colour as any other, and its marks stand; one of a
 * kind that lists no colouring is unset; a Backlog card chosen keeps its own
 * fill; and with no colourings listed there is no control, no legend, and no
 * item marked.
 *
 * And what is the Schematic's own: an alarm stays on a card's dot and edges
 * its Index row's; a rack drained by the filters is as with nothing on; what
 * the canvas paints moves with the colouring, with the legend's entry and with
 * an edit, and with nothing else; past the racks drawn one by one the legend
 * says what the density is, and to zoom in; the control comes straight after
 * the filters, and takes the keyboard back however short the row; a phone has
 * no legend. What a dot, a pin and a footprint are painted as is
 * `canvas/item-colors.test.ts`'s.
 *
 * jsdom lays nothing out: the canvas is given the box a page would give it,
 * 1080 × 540 px at the client origin, and each card the tests press answers at
 * its centre.
 */

import { beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { SortedMap, StringType, compareFor } from "@elaraai/east";
import { editingMessages } from "@elaraai/east-ui-components";
import * as ex from "@elaraai/e3-ui/examples/schematic/schematic";
import * as paged from "@elaraai/e3-ui/examples/schematic/schematic-color";
import * as stress from "@elaraai/e3-ui/examples/schematic/schematic-records";
import { e3Harness, settle, slot } from "../e3-web-mount.test-utils.js";
import { checkColorBy, colorControl, colorEntries, colorLegend, strengthOf, turnOn, type ColorByCheck, type ColoredItem } from "../shared/color/color-by.test-utils.js";
import { DESKTOP, FLOOR_ROW, ITEM, PHONE, box, layOut, phone } from "../shared/toolbar-layout.test-utils.js";
import { setSchematicCardRenderProbe } from "./canvas/card.js";
import { entityId } from "./canvas/drawn.js";
import { recorder } from "./canvas/paint.test-utils.js";
import { colorFloor, colorSchematic, type ColorSchematicOptions } from "./color.test-utils.js";
import { at, card, fitted, layOutCanvas, tap, unsaved, zoomInto } from "./schematic.test-utils.js";
import "./index.js";

const h = e3Harness({ "schematic/schematic": ex, "schematic/schematic-color": paged, "schematic/schematic-records": stress }, { main: "data-schematic-canvas" });

// jsdom lays nothing out: the canvas is given the box a page would give it, 1080 × 540 px.
const canvasLayout = layOutCanvas();
/** The camera the canvas fits the 28 × 14 m floor with. */
const CAM = fitted(28, 14);
const compareText = compareFor(StringType);

// ── The data centre ──────────────────────────────────────────────────────────

/** Where each rack drawn as a card stands, in metres across; each 2.9 m down. */
const PLACES: Readonly<{ [key: string]: number }> = { A01: 2.4, A02: 6.0, A03: 9.6, A04: 13.2, A05: 16.8 };
const PLACED = Object.keys(PLACES);

const rack = (c: HTMLElement, key: string): HTMLElement | null => card(c, "racks", key);

let boards = 0;
/** A data centre mounted, its drafts its own, once its racks are drawn. */
async function open(options: ColorSchematicOptions = {}): Promise<HTMLElement> {
    const { container } = await h.mount(colorSchematic(options), { storageKey: `schematic-color-${boards++}` });
    await settle();
    if (options.far !== true) await waitFor(() => expect(PLACED.filter((key) => rack(container, key) === null), "the racks with no card").toEqual([]));
    await settle();
    return container;
}

// ── What is done to it ───────────────────────────────────────────────────────

const press = async (el: Element | null) => { expect(el).not.toBeNull(); await act(async () => { fireEvent.click(el!); }); await settle(); };
const history = (c: HTMLElement, name: string) => within(slot(c, "toolbar")).getByRole("button", { name });

/** A rack tapped on the canvas, which selects it. */
async function select(c: HTMLElement, key: string): Promise<void> {
    canvasLayout.hits((px, py) => {
        const found = PLACED.find((one) => { const { clientX, clientY } = at(CAM, PLACES[one]!, 2.9); return Math.abs(px - clientX) < 20 && Math.abs(py - clientY) < 20; });
        return found === undefined ? null : rack(c, found);
    });
    await tap(c.querySelector("[data-schematic-canvas]")!, CAM, PLACES[key]!, 2.9);
    await waitFor(() => expect(rack(c, key)!.hasAttribute("data-selected"), `${key} is selected`).toBe(true));
}

/** A rack's text typed over in the inspector. */
async function type(c: HTMLElement, key: string, field: string, to: string): Promise<void> {
    await select(c, key);
    const fields = () => [...slot(c, "end").querySelectorAll<HTMLElement>("[data-field]")];
    await waitFor(() => expect(fields().map((one) => one.getAttribute("data-field"))).toContain(field));
    const input = within(fields().find((one) => one.getAttribute("data-field") === field)!).getByRole("textbox");
    await act(async () => { fireEvent.change(input, { target: { value: to } }); fireEvent.blur(input); });
    await settle();
}

/** Another person's change of some of the racks. */
async function patched(changes: { readonly [key: string]: Partial<{ name: string; owner: string; model: string }> }): Promise<void> {
    const rows = new SortedMap(await h.read(ex.schematicRacks), compareText);
    for (const [key, change] of Object.entries(changes)) rows.set(key, { ...rows.get(key)!, ...change });
    await h.patch(ex.schematicRacks, rows);
}

let others = 0;
/** A01 unsaved, A02 in conflict, its model typed here and by another person, and A04 selected; A05 locked as it is. */
async function inEveryState(c: HTMLElement): Promise<void> {
    await type(c, "A01", "model", "52U");
    await type(c, "A02", "model", "52U");
    await patched({ A02: { model: `Pass ${others++}` } });
    await select(c, "A04");
    await waitFor(() => expect([["A02", "conflict"], ["A04", "selected"], ["A05", "row-locked"]].filter(([key, state]) => !rack(c, key!)!.hasAttribute(`data-${state}`)), "the states it is drawn in").toEqual([]));
    expect(unsaved(c)).toBe(true);
}

/** Opens a tab of the library. */
const openTab = (c: HTMLElement, name: string) => press([...slot(c, "start").querySelectorAll('[role="tab"]')].find((tab) => tab.textContent?.startsWith(name) === true) ?? null);
const indexRow = (c: HTMLElement, kind: string, key: string): HTMLElement | null => c.querySelector(`[data-index-item][data-index-key=${JSON.stringify(entityId({ kind, key }))}]`);
const backlogCard = (c: HTMLElement, key: string): HTMLElement | null => c.querySelector(`[data-library-item=${JSON.stringify(entityId({ kind: "racks", key }))}]`);

const entries = (c: HTMLElement) => colorEntries(c).map((entry) => entry.textContent);
const markOf = (c: HTMLElement, key: string) => rack(c, key)!.getAttribute("data-item-color");

/** A rack's entry of each colouring's legend, by its key; none for one no entry holds. */
type Entries = Readonly<{ [key: string]: string | undefined }>;
/** The owners its app names, and the rest: A07's is none of them. */
const OWNERS = ["Elmway College", "Harbour Labs", "Northwind Media", "Others"];
const STEPS = ["< 4", "4–8", "8–12", "12–16", "≥ 16", "Unset"];
const COLORINGS: readonly { readonly key: string; readonly legend: readonly string[]; readonly of: Entries }[] = [
    { key: "owner", legend: OWNERS, of: { A01: "Harbour Labs", A02: "Harbour Labs", A03: "Northwind Media", A04: "Northwind Media", A05: "Elmway College", A06: "Elmway College", A07: "Others" } },
    { key: "across", legend: STEPS, of: { A01: "< 4", A02: "4–8", A03: "8–12", A04: "12–16", A05: "≥ 16", A06: "Unset", A07: "Unset" } },
    { key: "watch", legend: ["Large", "College"], of: { A04: "Large", A05: "College", A06: "College" } },
    { key: "asked", legend: ["Yes", "No"], of: { A01: "Yes", A02: "Yes", A03: "No", A04: "No", A05: "No" } },
];
/** Each colouring for the check, asked of some of what is drawn. */
const over = (items: (of: Entries) => readonly ColoredItem[]): ColorByCheck["colorings"] => COLORINGS.map(({ key, legend, of }) => ({ key, legend, items: items(of) }));

// ── The shared check ─────────────────────────────────────────────────────────

describe("the items take their colours", () => {
    test("the cards, in every state, and a frame, whose kind lists none", () => checkColorBy({
        draw: async (listed) => { const c = await open({ listed }); await inEveryState(c); return c; },
        colorings: over((of) => [
            ...PLACED.map((key): ColoredItem => ({ name: key, at: (c) => rack(c, key), entry: of[key] })),
            { name: "ODF-1", at: (c) => card(c, "frames", "ODF-1"), entry: undefined },
        ]),
    }), 60_000);

    test("the Index's rows", () => checkColorBy({
        draw: async (listed) => {
            const c = await open({ listed });
            await openTab(c, "Index");
            await press([...c.querySelectorAll("[data-index-zone]")].find((zone) => zone.textContent?.startsWith("Cage A") === true)?.querySelector("button") ?? null);
            await waitFor(() => expect(indexRow(c, "racks", "A05")).not.toBeNull());
            return c;
        },
        colorings: over((of) => PLACED.map((key) => ({ name: key, at: (c) => indexRow(c, "racks", key), entry: of[key], bare: true }))),
    }), 60_000);

    test("the Backlog's cards, the one chosen keeping its own fill", () => checkColorBy({
        draw: async (listed) => {
            await patched({ A07: { owner: "Quay House" } });
            const c = await open({ listed });
            await openTab(c, "Backlog");
            await press(backlogCard(c, "A06"));
            await waitFor(() => expect(backlogCard(c, "A06")!.hasAttribute("data-placed")).toBe(true));
            return c;
        },
        colorings: over((of) => ["A06", "A07"].map((key) => ({ name: key, at: (c) => backlogCard(c, key), entry: of[key], filled: key === "A06" }))),
    }), 60_000);
});

// ── The Schematic's own ──────────────────────────────────────────────────────

describe("an alarm stands, whatever an item is coloured by", () => {
    /** A card's dot, as it is drawn. */
    const dotOf = (c: HTMLElement, key: string) => rack(c, key)!.querySelector("[data-surface]")!.outerHTML;

    test("a card's dot and its meter are as with nothing on", async () => {
        const c = await open();
        const parts = () => PLACED.map((key) => [dotOf(c, key), rack(c, key)!.querySelector("[data-meter]")!.outerHTML]);
        const before = parts();
        expect(new Set(before.map(([dot]) => dot)).size, "an OK, a warm and a hot dot").toBe(3);
        for (const key of ["owner", "across", "watch"]) { await turnOn(c, key); expect(parts(), key).toEqual(before); }
    });

    test("an Index row's dot is edged in it: warm A02's and hot A04's, and no other's", async () => {
        const c = await open();
        await openTab(c, "Index");
        await press([...c.querySelectorAll("[data-index-zone]")].find((zone) => zone.textContent?.startsWith("Cage A") === true)?.querySelector("button") ?? null);
        await waitFor(() => expect(indexRow(c, "racks", "A05")).not.toBeNull());
        const alarms = () => PLACED.map((key) => indexRow(c, "racks", key)!.querySelector("[data-index-dot]")!.getAttribute("data-alarm"));
        expect(alarms()).toEqual([null, null, null, null, null]);
        for (const key of ["owner", "across", "watch"]) { await turnOn(c, key); expect(alarms(), key).toEqual([null, "warning", null, "danger", null]); }
    });
});

describe("an item's colour", () => {
    test("is in words on the last line of a card's hover, after why it is locked", async () => {
        const c = await open();
        const locked = rack(c, "A05")!.title;
        expect([locked.length > 0, rack(c, "A01")!.title]).toEqual([true, ""]);
        await turnOn(c, "owner");
        expect([rack(c, "A01")!.title, rack(c, "A05")!.title]).toEqual(["Owner · Harbour Labs", `${locked}\nOwner · Elmway College`]);
        await turnOn(c, "across");
        expect(rack(c, "A03")!.title).toBe("Across · 9.6");
    });

    test("follows an edit and its Undo", async () => {
        const c = await open({ initialColor: "owner" });
        await waitFor(() => expect(markOf(c, "A01")).toBe("value"));
        await type(c, "A01", "owner", "Northwind Media");
        expect(rack(c, "A01")!.title).toBe("Owner · Northwind Media");
        expect(rack(c, "A01")!.style.getPropertyValue("--item-hue")).toBe(rack(c, "A03")!.style.getPropertyValue("--item-hue"));
        await press(history(c, editingMessages.undo()));
        expect(rack(c, "A01")!.title).toBe("Owner · Harbour Labs");
    });

    test("by a function that fails for it once it is unplaced is none, every other keeping its own", async () => {
        const c = await open({ initialColor: "asked" });
        await waitFor(() => expect(markOf(c, "A03")).toBe("value"));
        const others = () => ["A01", "A02", "A04", "A05"].map((key) => [markOf(c, key), rack(c, key)!.title]), before = others();
        await select(c, "A03");
        await press(slot(c, "end").querySelector('[data-inspector-action="unplace"]'));
        await openTab(c, "Backlog");
        await waitFor(() => expect(backlogCard(c, "A03")).not.toBeNull());
        expect([backlogCard(c, "A03")!.getAttribute("data-item-color"), others()]).toEqual(["unset", before]);
    });

    test("is none on a rack the filters drain, which is as with nothing on", async () => {
        const c = await open({ dimmed: true });
        await waitFor(() => expect(rack(c, "A01")!.hasAttribute("data-desaturate")).toBe(true));
        const before = rack(c, "A01")!.outerHTML;
        await turnOn(c, "owner");
        expect([rack(c, "A01")!.outerHTML === before, markOf(c, "A01"), markOf(c, "A03")]).toEqual([true, null, "value"]);
        fireEvent.click(colorEntries(c)[1]!);
        expect([strengthOf(rack(c, "A03")!), rack(c, "A01")!.outerHTML === before]).toEqual(["0.22", true]);
    });
});

describe("the canvas", () => {
    /** Each frame the canvas paints, as what it drew. */
    let frames: ReturnType<typeof recorder>[] = [];
    beforeEach(() => {
        frames = [];
        vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
            // The canvas alone: what the page measures words and reads colours with is jsdom's none.
            if (this.closest("[data-schematic-canvas]") === null) return null;
            const frame = recorder();
            frames.push(frame);
            return frame.ctx;
        } as typeof HTMLCanvasElement.prototype.getContext);
    });
    const painted = async (does: () => unknown): Promise<number> => { const since = frames.length; await does(); await settle(); return frames.length - since; };

    test("draws the racks as dots in their colours, and marks that it draws one of Others", async () => {
        const c = await open({ far: true });
        const canvas = c.querySelector("canvas")!;
        const alphas = () => new Set(frames.at(-1)!.drawn.filter((d) => d.arcs.length > 0).map((d) => d.alpha));
        expect([frames.length > 0, alphas()]).toEqual([true, new Set([1])]);
        await turnOn(c, "owner");
        await waitFor(() => expect(entries(c)).toEqual(OWNERS));
        // None it draws is one of Others, until a rack it draws changes hands.
        expect(canvas.hasAttribute("data-item-others")).toBe(false);
        await patched({ A03: { owner: "Quay House" } });
        await waitFor(() => expect(canvas.hasAttribute("data-item-others")).toBe(true));
        // Pointing at an entry paints once, and leaving it once more, drawing no card and no React tree of the canvas.
        expect(await painted(() => { fireEvent.pointerEnter(colorEntries(c)[2]!); })).toBe(1);
        expect(alphas()).toEqual(new Set([1, 0.22]));
        expect(await painted(() => { fireEvent.pointerLeave(colorEntries(c)[2]!); })).toBe(1);
        expect(alphas()).toEqual(new Set([1]));
    });

    test("an entry held is let go as the frame narrows to a phone's, which has no legend to let it go by: every dot is back to its strength", async () => {
        const c = await open({ far: true, initialColor: "owner" });
        await waitFor(() => expect(entries(c)).toEqual(OWNERS));
        const alphas = () => new Set(frames.at(-1)!.drawn.filter((d) => d.arcs.length > 0).map((d) => d.alpha));
        await press(colorEntries(c)[2]!);
        expect(alphas()).toEqual(new Set([1, 0.22]));
        await layOut((el) => (el.matches("[data-schematic], [data-builder-frame]") ? box(PHONE) : undefined), PHONE);
        await settle();
        expect([phone(c), colorLegend(c), alphas()]).toEqual([true, null, new Set([1])]);
    });

    test("paints as often for another person's change as with nothing on", async () => {
        const count = async (initialColor: string | undefined, name: string) => {
            const c = await open({ far: true, initialColor });
            if (initialColor !== undefined) await waitFor(() => expect(entries(c)).toEqual(OWNERS));
            await settle();
            const painting = await painted(() => patched({ A06: { name } }));
            cleanup();
            return painting;
        };
        expect(await count("owner", "A06 again")).toBe(await count(undefined, "A06 once more"));
    });
});

describe("the cards drawn again", () => {
    /** The items' cards drawn while something is done, each as often as it is. */
    async function drawnOver(does: () => unknown): Promise<string[]> {
        const drawn: string[] = [];
        setSchematicCardRenderProbe((key) => { drawn.push(key); });
        try { await does(); await settle(); } finally { setSchematicCardRenderProbe(undefined); }
        return drawn.sort(compareText);
    }
    const id = (key: string) => entityId({ kind: "racks", key });

    test("a colouring chosen draws each once, and pointing at an entry, and holding it, none", async () => {
        const c = await open({ initialColor: "owner" });
        await waitFor(() => expect(markOf(c, "A01")).toBe("value"));
        const all = [...c.querySelectorAll("[data-card-key]")].map((one) => one.getAttribute("data-card-key")!).sort(compareText);
        expect(all.length).toBeGreaterThan(PLACED.length);
        expect(await drawnOver(async () => { await turnOn(c, "across"); await waitFor(() => expect(markOf(c, "A01")).toBe("step")); })).toEqual(all);
        const [entry] = colorEntries(c);
        expect(await drawnOver(() => { fireEvent.pointerEnter(entry!); fireEvent.click(entry!); fireEvent.pointerLeave(entry!); })).toEqual([]);
        expect(["A01", "A02"].map((key) => strengthOf(rack(c, key)!))).toEqual(["1", "0.22"]);
    });

    // The record read whole hands the page every row anew as it changes, so every card draws again, coloured or not.
    test("another person's change, and a Save, draw as many as with nothing on", async () => {
        const drawnBy = async (initialColor: string | undefined, name: string) => {
            const c = await open({ initialColor });
            if (initialColor !== undefined) await waitFor(() => expect(markOf(c, "A01")).toBe("value"));
            const changed = await drawnOver(async () => { await patched({ A03: { name } }); await waitFor(() => expect(rack(c, "A03")!.textContent).toContain(name)); });
            await type(c, "A01", "model", name);
            const saved = await drawnOver(async () => {
                await press(history(c, editingMessages.apply()));
                await waitFor(() => expect(unsaved(c), "nothing is left to save").toBe(false), { timeout: 8_000 });
            });
            cleanup();
            return { changed, saved };
        };
        expect(await drawnBy("owner", "A3b")).toEqual(await drawnBy(undefined, "A3c"));
    });
});

describe("the legend, the control and a phone", () => {
    test("past the racks drawn one by one the legend says what the density is, and to zoom in, with no count of racks in it; a phone has none", async () => {
        const { container: c } = await h.mount(colorFloor, { storageKey: "schematic-color-floor" });
        await waitFor(() => expect(slot(c, "footer").querySelector("[data-density-cell]")).not.toBeNull(), { timeout: 15_000 });
        await waitFor(() => expect(colorLegend(c)?.textContent).toContain("Density, of the fullest area — zoom in for Hall"));
        // Each step of it, none of them a button: no item is drawn to dim.
        expect(entries(c)).toEqual(["≤ 6%", "6–13%", "13–25%", "25–50%", "> 50%"]);
        expect(colorLegend(c)!.querySelector("button[data-color-entry]")).toBeNull();
        await layOut((el) => (el.matches("[data-schematic], [data-builder-frame]") ? box(PHONE) : undefined), PHONE);
        expect([phone(c), colorLegend(c), colorControl(c)!.getAttribute("data-form")]).toEqual([true, null, "phone"]);
    }, 60_000);

    test("the strip stands over the footer's rail, in its slot; a phone has none, its control in the toolbar", async () => {
        const c = await open({ initialColor: "owner" });
        await waitFor(() => expect(entries(c)).toEqual(OWNERS));
        expect([...slot(c, "footer").children].map((one) => one.hasAttribute("data-color-legend") || one.querySelector("[data-color-legend]") !== null)[0]).toBe(true);
        await layOut((el) => (el.matches("[data-schematic], [data-builder-frame]") ? box(PHONE) : undefined), PHONE);
        expect([phone(c), colorLegend(c), colorControl(c)!.getAttribute("data-form")]).toEqual([true, null, "phone"]);
    });

    test("the control comes straight after the filters, or first with none", async () => {
        const itemsOf = (c: HTMLElement) => [...slot(c, "toolbar").querySelectorAll("[data-toolbar-item]")].map((one) => one.getAttribute("data-toolbar-item")!);
        const filtered = itemsOf(await open({ dimmed: true }));
        expect(filtered.slice(0, 2)).toEqual(["record-slices", "color-by"]);
        const plain = itemsOf(await open()), none = itemsOf(await open({ listed: false }));
        expect([plain[0], plain.slice(1)]).toEqual(["color-by", none]);
    });

    test.each([["as wide as it needs", 2000], ["folded as far as it goes", FLOOR_ROW]])("the keyboard is the control's again after a pick, the row %s", async (_row, px) => {
        const c = await open();
        await layOut((el) => (el.hasAttribute("data-toolbar") ? box(px) : el.hasAttribute("data-toolbar-item") ? box(ITEM) : undefined), DESKTOP);
        colorControl(c)!.focus();
        fireEvent.click(colorControl(c)!);
        const choice = await waitFor(() => { const one = document.querySelector<HTMLElement>('[data-color-choice="owner"]'); expect(one).not.toBeNull(); return one!; });
        choice.focus();
        await press(choice);
        await act(async () => { fireEvent.keyDown(document.activeElement!, { key: "Escape" }); });
        await waitFor(() => expect(document.activeElement).toBe(colorControl(c)));
        expect([colorControl(c)!.getAttribute("aria-label"), colorControl(c)!.getAttribute("data-form")]).toEqual(["Colour by: Owner", px === FLOOR_ROW ? "key" : "name"]);
    });
});

describe("over a record read a window at a time, its values and its ends named nowhere", () => {
    /** The example, its racks by owner. */
    async function example(): Promise<HTMLElement> {
        const { container: c } = await h.mount(paged.schematicColorRecords, { storageKey: `schematic-color-${boards++}` });
        await waitFor(() => expect(entries(c)).toEqual(["Elmway College", "Granite Mill", "Harbour Labs", "Quay House"]), { timeout: 10_000 });
        return c;
    }

    test("from None, from one to another and to a third, no card shows a colour of neither, nor none between", async () => {
        const c = await example();
        await turnOn(c, undefined);
        await openTab(c, "Backlog");
        await waitFor(() => expect(backlogCard(c, "C02")).not.toBeNull());
        // What a card wears after each change of the page.
        const worn: (string | null)[] = [];
        const see = () => {
            const at = backlogCard(c, "C02")!, mark = at.getAttribute("data-item-color"), seen = mark === null ? null : `${mark}: ${at.title.split("\n").at(-1)}`;
            if (worn.at(-1) !== seen || worn.length === 0) worn.push(seen);
        };
        const watch = new MutationObserver(see);
        watch.observe(c, { subtree: true, childList: true, attributes: true });
        see();
        await turnOn(c, "power");
        await waitFor(() => expect(backlogCard(c, "C02")!.getAttribute("data-item-color")).toBe("step"));
        // The third is chosen before the second's values land.
        fireEvent.click(colorControl(c)!);
        const choice = async (key: string) => waitFor(() => { const one = document.querySelector<HTMLElement>(`[data-color-choice="${key}"]`); expect(one).not.toBeNull(); return one!; });
        fireEvent.click(await choice("owner"));
        fireEvent.click(await choice("limits"));
        await waitFor(() => expect(entries(c)).toEqual(["Over 8 kW", "Over 6 kW"]));
        await settle();
        watch.disconnect();
        expect(worn.filter((one) => one !== "value: Owner · Elmway College")).toEqual([null, "step: Power, kW · 9", "value: Power, limits · Over 8 kW"]);
    });

    test("another person's rename draws the rack it names alone; a rack given to a new owner moves the legend", async () => {
        const c = await example();
        // Zoomed in to where the first two draw as cards.
        await zoomInto(c.querySelector("[data-schematic-canvas]")!, fitted(14, 11.5), { minX: 0.8, minY: 1.4, maxX: 5.8, maxY: 3.6 });
        await waitFor(() => expect([rack(c, "A01"), rack(c, "A02")].map((one) => one?.getAttribute("data-item-color"))).toEqual(["value", "value"]), { timeout: 10_000 });
        await settle();
        const change = async (key: string, to: Partial<{ name: string; owner: string }>) => {
            const rows = new SortedMap(await h.read(paged.schematicColorRacks), compareText);
            rows.set(key, { ...rows.get(key)!, ...to });
            await h.patch(paged.schematicColorRacks, rows);
        };
        const drawn: string[] = [];
        setSchematicCardRenderProbe((key) => { drawn.push(key); });
        await change("A02", { name: "A2b" });
        await waitFor(() => expect(rack(c, "A02")!.textContent).toContain("A2b"));
        await settle();
        setSchematicCardRenderProbe(undefined);
        expect([...new Set(drawn)]).toEqual([entityId({ kind: "racks", key: "A02" })]);
        await change("A02", { owner: "Adze Works" });
        await waitFor(() => expect(entries(c)).toEqual(["Adze Works", "Elmway College", "Granite Mill", "Harbour Labs", "Quay House"]));
        await waitFor(() => expect(rack(c, "A02")!.title).toBe("Owner · Adze Works"));
    });

    test("the legend takes them off the record's indexes, those of a rack no window draws too", async () => {
        const c = await example();
        await turnOn(c, "power");
        // From the least a rack draws to the most: 1.2 to 9.6 kW.
        await waitFor(() => expect(entries(c)).toHaveLength(5));
        expect([entries(c)[0], entries(c).at(-1)]).toEqual(["< 2.88", "≥ 7.92"]);
        await openTab(c, "Backlog");
        await waitFor(() => expect(["C01", "C02"].map((key) => backlogCard(c, key)?.title)).toEqual(["Power, kW · 3", "Power, kW · 9"]));
        expect(["C01", "C02"].map((key) => backlogCard(c, key)!.getAttribute("data-item-color"))).toEqual(["step", "step"]);
    });
});
