/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * Colour by on a grouped Sheet (east-workspace#2172), over a record on e3
 * itself: batches, each with its steps, and steps in no batch between them.
 * The shared check every builder runs (`../shared/color/color-by.test-utils.ts`)
 * over a batch's own row, its steps and the loose ones, read whole and a page
 * at a time; a batch's colour in the cell of its row that shows its field, and
 * beside its number where none does; a folded batch; a phone; a colouring both a batch
 * and its steps have under one name, and what pointing at one of its values
 * dims; and a draft's colours through a line added, moved, removed and not yet
 * whole, a line another session adds, and its other changes to a batch not
 * whole, read back with the page too.
 */

import { afterEach, describe, expect, test } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";
import { layOut, pointAt, stubScrollIntoView } from "@elaraai/east-ui-components/testing";
import { reloadPage } from "../e3-web-mount.test-utils.js";
import { checkColorBy, colorControl, colorEntries, strengthOf, turnOn, type ColoredItem } from "../shared/color/color-by.test-utils.js";
import { PHONE } from "../shared/toolbar-layout.test-utils.js";
import { COLOR_BATCHES, colorBatchSheet, colorBatches, colorWork, type ColorBatchesOptions } from "./color.test-utils.js";
import { frameScrolls, touchFrame } from "./frame.test-utils.js";
import { act, settle, sheetHarness } from "./frame/harness.test-utils.js";
import { setSheetRowRenderProbe } from "./Rows.js";

const h = sheetHarness({ modules: { "sheet/color": { colorBatches, colorWork } }, frame: 2000 });
stubScrollIntoView();
afterEach(() => { setSheetRowRenderProbe(undefined); });

// ── The board ────────────────────────────────────────────────────────────────

let boards = 0;
async function open(options: ColorBatchesOptions = {}, drag = false): Promise<HTMLElement> {
    const { container } = await h.mount(colorBatchSheet(options), { drag, storageKey: `sheet-color-batches-${boards++}` });
    await waitFor(() => expect(band(container, "Shelves")).not.toBeUndefined());
    await settle();
    return container;
}
/** A batch's own row, and a step's, by its name. */
const band = (c: HTMLElement, name: string) => [...c.querySelectorAll<HTMLElement>('[data-slot="row"][data-band-row]')].find((row) => row.textContent!.includes(name));
const line = (c: HTMLElement, name: string) => [...c.querySelectorAll<HTMLElement>('[data-slot="row"]:not([data-band-row])')].find((row) => row.querySelector('[data-key="step"]')?.textContent === name);
const cellOf = (row: HTMLElement | undefined, key: string) => row!.querySelector<HTMLElement>(`[data-slot="cell"][data-key="${key}"]`)!;
const gutterOf = (row: HTMLElement | undefined) => row!.querySelector<HTMLElement>('[data-slot="gutter"]')!;
const linesOf = (el: HTMLElement) => el.title.split("\n");
/** A cell's own words, without the issue that describes it. */
const wordsOf = (cell: HTMLElement) => [...cell.children].filter((part) => !/-\d+$/.test(part.id)).map((part) => part.textContent).join("");
/** What a row is coloured: its mark, its colour, the cells filled and where a swatch stands. */
function wears(row: HTMLElement | undefined) {
    const at = row!.querySelector("[data-item-swatch]")?.closest<HTMLElement>('[data-slot="cell"], [data-slot="gutter"]');
    return {
        mark: row!.getAttribute("data-item-color"), hue: row!.style.getPropertyValue("--item-hue"),
        filled: [...row!.querySelectorAll<HTMLElement>('[data-slot="cell"][data-item-color]')].map((cell) => cell.dataset.key),
        swatch: at == null ? undefined : at.dataset.key ?? "number",
    };
}

/** Types into a cell, and takes it. */
async function type(cell: HTMLElement, value: string): Promise<void> {
    const card = cell.closest<HTMLElement>("[data-sheet-card]")!;
    await act(async () => { fireEvent.doubleClick(cell); });
    const input = await waitFor(() => {
        const found = card.querySelector<HTMLInputElement>('[data-slot="editorInput"]');
        expect(found).not.toBeNull();
        return found!;
    });
    fireEvent.input(input, { target: { value } });
    await settle();
    fireEvent.keyDown(input, { key: "Enter" });
    await settle();
}

const BATCHES = ["Benches", "Shelves"], STEPS = ["Cut", "Drill", "Sand"];
type Entries = Readonly<Record<string, string | undefined>>;
/** A colouring's check over the batches and the steps named in `entries`. */
function coloring(key: string, legend: readonly string[], entries: Entries, spoken: (row: HTMLElement) => HTMLElement) {
    return {
        key, legend, items: Object.entries(entries).map(([name, entry]): ColoredItem => ({
            name, entry, spoken, at: (c) => (BATCHES.includes(name) ? band(c, name) : line(c, name)) ?? null,
        })),
    };
}
const inCell = (key: string) => (row: HTMLElement) => cellOf(row, key);
/** The steps in no batch, under a colouring of a batch's alone. */
const NO_BATCH: Entries = { Check: undefined, Sweep: undefined };
const COLORINGS = [
    // One name, a batch's and a step's: each by its own.
    coloring("crew", ["Red", "Blue"], { Benches: "Red", Shelves: "Blue", Cut: "Red", Drill: "Blue", Sand: "Blue" }, inCell("crew")),
    // A batch's alone: the number in its hours' cell, one no cell shows, and one of its steps. Its steps go with it, below.
    coloring("load", ["< 2", "2–4", "4–6", "6–8", "≥ 8"], { Benches: "4–6", Shelves: "≥ 8" }, inCell("hours")),
    coloring("status", ["Open", "Held"], { Benches: "Open", Shelves: "Held" }, gutterOf),
    coloring("size", ["1", "2", "3"], { Benches: "2", Shelves: "1" }, gutterOf),
    // A step's alone.
    coloring("hours", ["< 1.0", "1.0–2.0", "2.0–3.0", "3.0–4.0", "≥ 4.0", "Unset"], { Cut: "1.0–2.0", Drill: "3.0–4.0", Sand: "≥ 4.0" }, inCell("hours")),
    coloring("first", ["C", "D", "S"], { Cut: "C", Drill: "D", Sand: "S" }, gutterOf),
];

describe("the batches' own rows and their steps take their colours", () => {
    test("read whole", () => checkColorBy({ draw: (listed) => open({ listed }), colorings: COLORINGS }));
    test("read a page at a time", () => checkColorBy({ draw: (listed) => open({ listed, paged: true }), colorings: COLORINGS }));
    test("between steps in no batch, which take a step's", () => checkColorBy({
        draw: (listed) => open({ listed, loose: true }),
        colorings: [
            coloring("crew", ["Red", "Blue"], { Benches: "Red", Shelves: "Blue", Cut: "Red", Drill: "Blue", Sand: "Blue", Check: "Blue", Sweep: "Red" }, inCell("crew")),
            coloring("load", ["< 2", "2–4", "4–6", "6–8", "≥ 8"], { Benches: "4–6", Shelves: "≥ 8", ...NO_BATCH }, inCell("hours")),
            coloring("hours", ["< 1.0", "1.0–2.0", "2.0–3.0", "3.0–4.0", "≥ 4.0", "Unset"], { Cut: "1.0–2.0", Drill: "3.0–4.0", Sand: "≥ 4.0", Check: "2.0–3.0", Sweep: "Unset" }, inCell("hours")),
            coloring("first", ["C", "D", "S"], { Cut: "C", Drill: "D", Sand: "S", Check: "C", Sweep: "S" }, gutterOf),
        ],
    }));
});

describe("a batch's own row", () => {
    test("shows its colour in the cell that shows its field, else beside its number; folded, it keeps it", async () => {
        const c = await open();
        for (const [key, shows] of [
            ["crew", { mark: "value", filled: [], swatch: "crew" }],
            ["load", { mark: "step", filled: ["hours"], swatch: undefined }],
            ["status", { mark: "value", filled: [], swatch: "number" }],
        ] as const) {
            await turnOn(c, key);
            expect(wears(band(c, "Benches")), key).toMatchObject(shows);
            if (key !== "crew") expect(wears(line(c, "Cut")), `a step, by its batch's ${key}`).toEqual({ mark: "unset", hue: "", filled: [], swatch: undefined });
        }
        const before = wears(band(c, "Benches"));
        await act(async () => { fireEvent.click(band(c, "Benches")!.querySelector('button[aria-expanded="true"]')!); });
        await settle();
        expect([line(c, "Cut"), wears(band(c, "Benches"))]).toEqual([undefined, before]);
        expect(linesOf(gutterOf(band(c, "Benches"))).at(-1)).toBe("Status · Open");
    });

    test("on a phone, stands across the view as it is, its steps' colours going with the columns in view", async () => {
        const restores = [touchFrame(PHONE, { builder: true }), frameScrolls()];
        try {
            const c = await open({ initialColor: "crew" });
            // By its key: a colour shown before its name is said there too, out of sight.
            const cut = line(c, "Cut")!.dataset.line!, row = () => c.querySelector<HTMLElement>(`[data-slot="row"][data-line="${cut}"]`)!;
            const shows = () => [wears(band(c, "Benches")).swatch, wears(row()).swatch];
            expect(shows()).toEqual(["crew", "crew"]);
            await turnOn(c, "hours");
            expect(shows()).toEqual([undefined, "step"]);
            await act(async () => { fireEvent.click(c.querySelector<HTMLElement>('[data-slot="pagerNext"]')!); });
            await settle();
            expect([wears(row()).filled, shows()]).toEqual([["hours"], [undefined, undefined]]);
            await turnOn(c, "first");
            expect(shows()).toEqual([undefined, "crew"]);
            await turnOn(c, "status");
            // Nothing on the band shows its status: before its title, which stays.
            expect(shows()).toEqual(["$title", undefined]);
        } finally {
            for (const restore of restores.reverse()) restore();
        }
    });

    test("its colourings come first in the menu, one both have once", async () => {
        const c = await open();
        fireEvent.click(colorControl(c)!);
        await settle();
        expect([...document.querySelectorAll("[data-color-choice]")].map((choice) => choice.textContent)).toEqual(["None", "Crew", "Load", "Status", "Steps", "Hours", "Initial"]);
    });
});

describe("pointing at a value", () => {
    /** The rows that step back as an entry of the legend is pointed at, by name. */
    function dimmed(c: HTMLElement, entry: string): string[] {
        const at = colorEntries(c).find((one) => one.textContent === entry)!;
        fireEvent.pointerEnter(at);
        const names = [...BATCHES, ...STEPS, "Check", "Sweep"].filter((name) => {
            const row = (band(c, name) ?? line(c, name))!;
            // A row no colouring of its own is on, nor steps back with another's, is no part of it.
            return row.hasAttribute("data-item-color") && strengthOf(row) !== "1";
        });
        fireEvent.pointerLeave(at);
        return names;
    }

    test("of a batch's dims the other batches with their steps, and the steps in none; of a step's, the other steps alone; of both's, each by its own", async () => {
        const c = await open({ loose: true });
        await turnOn(c, "status");
        expect(dimmed(c, "Open")).toEqual(["Shelves", "Sand", "Check", "Sweep"]);
        await turnOn(c, "first");
        expect(dimmed(c, "C")).toEqual(["Drill", "Sand", "Sweep"]);
        await turnOn(c, "crew");
        expect(dimmed(c, "Red")).toEqual(["Shelves", "Drill", "Sand", "Check"]);
    });
});

describe("a draft's colours", () => {
    const hues = (c: HTMLElement) => ({ red: wears(line(c, "Cut")).hue, blue: wears(line(c, "Drill")).hue });

    test("follow a batch's field and a step's, each alone", async () => {
        const c = await open({ initialColor: "crew" });
        const { red, blue } = hues(c);
        await type(cellOf(band(c, "Benches"), "crew"), "Blue");
        expect([wears(band(c, "Benches")), wears(line(c, "Cut"))]).toMatchObject([{ mark: "held", hue: blue, swatch: "crew" }, { hue: red }]);
        await type(cellOf(line(c, "Cut"), "crew"), "Blue");
        expect([wears(line(c, "Cut")).hue, wears(line(c, "Drill")).hue]).toEqual([blue, blue]);
        expect(linesOf(cellOf(line(c, "Cut"), "crew")).at(-1)).toBe("Crew · Blue");
    });

    test("are a batch's own while a step of it is not whole: by a field at once, by a function the last one it had", async () => {
        const c = await open({ initialColor: "size" });
        const two = wears(band(c, "Benches")).hue;
        await type(cellOf(line(c, "Cut"), "hours"), "soon");
        expect([line(c, "Cut")!.hasAttribute("data-invalid"), wears(band(c, "Benches"))]).toMatchObject([true, { mark: "value", hue: two, swatch: "number" }]);
        await turnOn(c, "first");
        const d = wears(line(c, "Drill")).hue;
        await turnOn(c, "crew");
        const { red, blue } = hues(c);
        await type(cellOf(band(c, "Benches"), "crew"), "Blue");
        expect([wears(band(c, "Benches")).hue, wears(line(c, "Cut")).hue]).toEqual([blue, red]);
        await turnOn(c, "first");
        expect(wears(line(c, "Drill")).hue).toBe(d);
    });

    /** Carries a step by its grip to the seam above another. */
    async function move(c: HTMLElement, name: string, above: string) {
        const at = (clientY: number) => ({ pointerId: 1, pointerType: "mouse", clientX: 400, clientY });
        pointAt(null);
        act(() => { fireEvent.pointerDown(line(c, name)!.querySelector('[data-slot="rowGrip"]')!, { ...at(0), clientX: 0, button: 0 }); });
        act(() => { fireEvent.pointerMove(document, { ...at(6), clientX: 0 }); });
        layOut(new Map([[line(c, above)!, { left: 0, top: 100, width: 900, height: 40 }]]));
        act(() => { fireEvent.pointerMove(document, at(105)); });
        act(() => { fireEvent.pointerUp(document, at(105)); });
        await settle();
    }

    test("keep with each step as another is added, moved — to another batch too — and removed", async () => {
        const c = await open({ initialColor: "crew", loose: true }, true);
        const { red, blue } = hues(c);
        /** The steps drawn, in order, and the colour each wears. */
        const worn = () => [...c.querySelectorAll<HTMLElement>('[data-slot="row"][data-line]:not([data-blank])')]
            .map((row) => [wordsOf(cellOf(row, "step")), wears(row).hue, linesOf(cellOf(row, "crew")).at(-1)]);
        const [cut, drill, sand] = [["Cut", red, "Crew · Red"], ["Drill", blue, "Crew · Blue"], ["Sand", blue, "Crew · Blue"]];
        expect(worn()).toEqual([cut, drill, sand]);
        // Added: the blank step under the first batch's last, its crew typed before the rest of it.
        await type(cellOf(c.querySelector<HTMLElement>('[data-slot="row"][data-blank][data-line]')!, "crew"), "Red");
        const added = () => c.querySelector<HTMLElement>('[data-slot="row"][data-line][data-incomplete]') ?? undefined;
        expect([worn(), added() !== undefined]).toEqual([[cut, drill, ["", red, "Crew · Red"], sand], true]);
        // By a function, a step not yet whole has none, and the others keep theirs.
        await turnOn(c, "first");
        expect([wears(added()).mark, wears(line(c, "Cut")).mark, wears(line(c, "Drill")).mark]).toEqual(["unset", "value", "value"]);
        await type(cellOf(added(), "step"), "Edge");
        await turnOn(c, "crew");
        const edge = ["Edge", red, "Crew · Red"];
        expect(worn()).toEqual([cut, drill, edge, sand]);
        // Moved: in its batch, then to the other.
        await move(c, "Drill", "Cut");
        expect(worn()).toEqual([drill, cut, edge, sand]);
        await move(c, "Cut", "Sand");
        expect(worn()).toEqual([drill, edge, cut, sand]);
        // Removed.
        await act(async () => { fireEvent.mouseDown(gutterOf(line(c, "Drill")), { button: 0 }); });
        await settle();
        await act(async () => { fireEvent.keyDown(c.querySelector("[data-sheet-card]")!, { key: "Delete" }); });
        await settle();
        expect(worn()).toEqual([edge, cut, sand]);
    });

    test("take in a step another session adds, once the batch is whole", async () => {
        const c = await open({ initialColor: "crew" });
        const { red, blue } = hues(c);
        await type(cellOf(line(c, "Cut"), "hours"), "2");
        const benches = COLOR_BATCHES.get("B-1")!;
        await h.patch(colorBatches, new Map([...COLOR_BATCHES, ["B-1", { ...benches, steps: [...benches.steps, { ...benches.steps[0]!, id: "glue", step: "Glue", crew: "Blue" }] }]]));
        await waitFor(() => expect(line(c, "Glue")).not.toBeUndefined());
        expect([wears(line(c, "Glue")).hue, wears(line(c, "Cut")).hue, wears(band(c, "Benches")).mark]).toEqual([blue, red, "held"]);
    });

    test("are of the words the batch shows, not of those another session saved since a step of it was left not whole, whenever the colouring is chosen; loaded again with the page, they contradict none", async () => {
        const board = colorBatchSheet(), storageKey = `sheet-color-batches-${boards++}`;
        const load = async () => {
            const { container } = await h.mount(board, { storageKey });
            await waitFor(() => expect(band(container, "Shelves")).not.toBeUndefined());
            await settle();
            return container;
        };
        /** What the batch's own row says by each of these, and its two steps. */
        const said = async (c: HTMLElement) => {
            const by = async (key: string, row: () => HTMLElement | undefined, cell?: string) => {
                await turnOn(c, key);
                return linesOf(cell === undefined ? gutterOf(row()) : cellOf(row(), cell)).at(-1);
            };
            return {
                batch: [await by("crew", () => band(c, "Benches"), "crew"), await by("size", () => band(c, "Benches"))],
                cut: [await by("crew", () => line(c, "Cut"), "crew"), await by("first", () => line(c, "Cut"))],
                drill: [await by("crew", () => line(c, "Drill"), "crew"), await by("first", () => line(c, "Drill"))],
            };
        };
        let c = await load();
        await type(cellOf(line(c, "Cut"), "hours"), "soon");
        const benches = COLOR_BATCHES.get("B-1")!, [cut, drill] = benches.steps;
        await h.patch(colorBatches, new Map([...COLOR_BATCHES, ["B-1", { ...benches, crew: "Blue", steps: [cut!, { ...drill!, step: "Saw", crew: "Red" }] }]]));
        await settle();
        const shown = { batch: ["Crew · Red", "Steps · 2"], cut: ["Crew · Red", "Initial · C"], drill: ["Crew · Blue", "Initial · D"] };
        expect(await said(c)).toEqual(shown);
        reloadPage();
        c = await load();
        const after = await said(c);
        // What can't be told of a batch and a step not whole says nothing of it: its number's own title is then the last.
        expect({ ...after, batch: after.batch.slice(0, 1), cut: after.cut.slice(0, 1) }).toEqual({ ...shown, batch: ["Crew · Red"], cut: ["Crew · Red"] });
        for (const row of [band(c, "Benches"), line(c, "Cut")]) expect(linesOf(gutterOf(row)).some((one) => /^(Steps|Initial) · /.test(one))).toBe(false);
    });
});

test("a step's colour changed draws the rows its change does with none on, and no other", async () => {
    const c = await open();
    const shelves = COLOR_BATCHES.get("B-2")!;
    /** The rows drawn again as another session gives the last step a crew. */
    const drawnBy = async (crew: string) => {
        const drawn = new Set<number>();
        setSheetRowRenderProbe((r) => { drawn.add(r); });
        await h.patch(colorBatches, new Map([...COLOR_BATCHES, ["B-2", { ...shelves, steps: [{ ...shelves.steps[0]!, crew }] }]]));
        await waitFor(() => expect(cellOf(line(c, "Sand"), "crew").textContent).toBe(crew));
        setSheetRowRenderProbe(undefined);
        return [...drawn].sort((a, b) => a - b);
    };
    const without = await drawnBy("Red");
    await turnOn(c, "crew");
    const on = await drawnBy("Blue");
    expect([on, linesOf(cellOf(line(c, "Sand"), "crew")).at(-1)]).toEqual([without, "Crew · Blue"]);
});
