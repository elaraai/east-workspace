/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * Colour by on a Record (east-workspace#2172), over a record on e3 itself: the
 * shared check every builder runs (`../shared/color/color-by.test-utils.ts`)
 * over its rows — saved and unsaved, read whole and a page at a time —
 * each coloured where its colouring's column says: a swatch before a cell's
 * words or its checkbox, a number's step or a value as the fill of a number's
 * cell, and a swatch before the row's first words where no cell shows it. And
 * what is the Record's own: a chip keeps its register's tone; a phone shows
 * each colour in view, whichever of its columns are; its control and its strip; a Record with a colouring
 * alone has no day picker; and a colour draws again the rows it changes.
 */

import { afterEach, describe, expect, test } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";
import { checkColorBy, colorControl, colorEntries, colorLegend, turnOn, type ColoredItem } from "../shared/color/color-by.test-utils.js";
import { PHONE, phone, shownOf } from "../shared/toolbar-layout.test-utils.js";
import { COLOR_JOBS, colorJobs, colorRecord, type ColorJobsOptions } from "../sheet/color.test-utils.js";
import { frameScrolls, touchFrame } from "../sheet/frame.test-utils.js";
import { act, settle, sheetHarness, slot } from "../sheet/frame/harness.test-utils.js";
import { setSheetRowRenderProbe } from "../sheet/Rows.js";
// The Record is an extension: its renderer registers as it loads.
import "./index.js";

const h = sheetHarness({ modules: { "sheet/color": { colorJobs } }, frame: 2000 });
afterEach(() => { setSheetRowRenderProbe(undefined); });

let boards = 0;
/** The jobs' Record mounted, its choices and its drafts its own. */
async function open(options: ColorJobsOptions = {}): Promise<HTMLElement> {
    const { container } = await h.mount(colorRecord(options), { storageKey: `record-color-${boards++}` });
    await waitFor(() => expect(rowOf(container, "J-4")).not.toBeNull());
    await settle();
    return container;
}
const rowOf = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-slot="row"][data-row-id=${JSON.stringify(id)}]`);
const cellOf = (row: HTMLElement | null, key: string) => row!.querySelector<HTMLElement>(`[data-slot="cell"][data-key="${key}"]`)!;
const linesOf = (el: HTMLElement) => el.title.split("\n");
/** What a row is coloured: its mark, its colour, the cells filled and the cell a swatch stands in. */
function wears(row: HTMLElement | null) {
    return {
        mark: row!.getAttribute("data-item-color"), hue: row!.style.getPropertyValue("--item-hue"),
        filled: [...row!.querySelectorAll<HTMLElement>('[data-slot="cell"][data-item-color]')].map((cell) => cell.dataset.key),
        swatch: row!.querySelector("[data-item-swatch]")?.closest<HTMLElement>('[data-slot="cell"]')?.dataset.key,
    };
}
/** Types into a cell, and takes it. */
async function type(cell: HTMLElement, value: string): Promise<void> {
    const record = cell.closest<HTMLElement>("[data-record]")!;
    await act(async () => { fireEvent.mouseDown(cell, { button: 0 }); fireEvent.click(cell); });
    await settle();
    fireEvent.keyDown(record.querySelector('[role="grid"]')!, { key: "Enter" });
    const input = await waitFor(() => {
        const found = record.querySelector<HTMLInputElement>('[data-slot="editorInput"]');
        expect(found).not.toBeNull();
        return found!;
    });
    fireEvent.input(input, { target: { value } });
    await settle();
    fireEvent.keyDown(input, { key: "Enter" });
    await settle();
}

const JOBS = ["J-1", "J-2", "J-3", "J-4"];
/** A colouring's check over the four jobs: its legend, each job's entry, and the cell a screen reader hears it at. */
const coloring = (key: string, legend: readonly string[], entries: readonly (string | undefined)[], spoken: string,
    { filled = [], bare = false }: { filled?: readonly string[]; bare?: boolean } = {}) => ({
    key, legend, items: JOBS.map((id, i): ColoredItem => ({ name: id, at: (c) => rowOf(c, id), entry: entries[i], filled: filled.includes(id), bare: bare && !filled.includes(id), spoken: (row) => cellOf(row, spoken) })),
});
const STEPS = ["< 2.0", "2.0–4.0", "4.0–6.0", "6.0–8.0", "≥ 8.0"];

describe("the rows take their colours", () => {
    /** What fills a cell of its own: an unsaved row, and the one the ring then rests on. */
    const FILLED = ["J-2", "J-3"];
    test("by values, by a number, by functions — one that fails for a row — and by conditions, one row unsaved", () => checkColorBy({
        draw: async (listed) => {
            const c = await open({ listed });
            await type(cellOf(rowOf(c, "J-2"), "hours"), "8");
            return c;
        },
        colorings: [
            coloring("customer", ["Awl", "Bolt", "Chuck"], ["Awl", "Bolt", "Chuck", "Awl"], "customer", { filled: FILLED }),
            coloring("hours", [...STEPS, "Unset"], ["< 2.0", "≥ 8.0", "4.0–6.0", "Unset"], "hours", { filled: FILLED }),
            coloring("load", ["Light", "Heavy"], ["Light", "Heavy", "Heavy", "Light"], "hours", { filled: FILLED, bare: true }),
            coloring("zone", ["North", "South", "Unset"], ["North", "South", "Unset", "North"], "code"),
            coloring("stage", ["Planned", "Active", "Done"], ["Planned", "Active", "Planned", "Done"], "code"),
            coloring("limits", ["Over 6 hours", "Over 3 hours"], [undefined, "Over 6 hours", "Over 3 hours", undefined], "code"),
            coloring("code", ["1", "2", "4"], ["1", "2", undefined, "4"], "code"),
        ],
    }));

    test("read a page at a time, and read only, they take the same", async () => {
        for (const readOnly of [false, true]) await checkColorBy({
            draw: (listed) => open({ paged: true, readOnly, listed }),
            colorings: [
                coloring("customer", ["Awl", "Bolt", "Chuck"], ["Awl", "Bolt", "Chuck", "Awl"], "customer"),
                coloring("hours", [...STEPS, "Unset"], ["< 2.0", "6.0–8.0", "4.0–6.0", "Unset"], "hours"),
                coloring("code", ["1", "2", "4"], ["1", "2", undefined, "4"], "code"),
            ],
        });
    }, 60_000);
});

describe("where a row shows its colour", () => {
    test("in its colouring's column — a checkbox's swatch before it — and before its first words where no cell shows it, a chip keeping its tone; on a phone, in view whichever columns are", async () => {
        const shows = async (c: HTMLElement) => {
            const at: Record<string, object> = {};
            for (const key of ["customer", "hours", "load", "urgent", "stage", "zone"]) {
                await turnOn(c, key);
                const { mark, filled, swatch } = wears(rowOf(c, "J-1"));
                at[key] = { mark, filled, swatch };
            }
            return at;
        };
        const everywhere = {
            customer: { mark: "value", filled: [], swatch: "customer" },
            hours: { mark: "step", filled: ["hours"], swatch: undefined },
            load: { mark: "value", filled: ["hours"], swatch: undefined },
            urgent: { mark: "value", filled: [], swatch: "urgent" },
            stage: { mark: "value", filled: [], swatch: "code" },
            zone: { mark: "value", filled: [], swatch: "code" },
        };
        const c = await open();
        expect(await shows(c)).toEqual(everywhere);
        // The stage's own chip, as it is with nothing on.
        const chip = () => cellOf(rowOf(c, "J-1"), "stage").innerHTML;
        await turnOn(c, "stage");
        const on = chip();
        await turnOn(c, undefined);
        expect(chip()).toBe(on);
        const restores = [touchFrame(PHONE, { builder: true }), frameScrolls()];
        try {
            const held = await open();
            expect([phone(held), colorControl(held) !== null]).toEqual([true, true]);
            // Two columns at a time beside the pinned title, which holds the colour of one out of view: a number's step as its square's.
            const readout = () => held.querySelector('[data-slot="pagerReadout"] b')!.textContent;
            const alone = (mark: string, swatch: string) => ({ mark, filled: [], swatch });
            expect([readout(), await shows(held)]).toEqual(["1–2", { ...everywhere, urgent: alone("value", "code") }]);
            for (let i = 0; i < 2; i++) await act(async () => { fireEvent.click(held.querySelector<HTMLElement>('[data-slot="pagerNext"]')!); });
            await settle();
            expect([readout(), await shows(held)]).toEqual(["3–4", {
                ...everywhere, customer: alone("value", "code"), hours: alone("held", "code"), load: alone("value", "code"),
            }]);
            expect(linesOf(cellOf(rowOf(held, "J-1"), "code")).at(-1)).toBe("Zone · North");
            expect(colorLegend(held)).toBeNull();
        } finally {
            for (const restore of restores.reverse()) restore();
        }
    });

    test("is the last line of the hover text of what shows it", async () => {
        const c = await open({ initialColor: "zone" });
        expect(linesOf(cellOf(rowOf(c, "J-1"), "code")).at(-1)).toBe("Zone · North");
        await turnOn(c, "urgent");
        expect(linesOf(cellOf(rowOf(c, "J-1"), "urgent")).at(-1)).toBe("Urgent · No");
    });
});

describe("a row's colour as it is edited", () => {
    test("follows its draft: a checkbox pressed, a word typed, a number not read", async () => {
        const c = await open({ initialColor: "customer" });
        const bolt = wears(rowOf(c, "J-2")).hue;
        await type(cellOf(rowOf(c, "J-1"), "customer"), "Bolt");
        expect(wears(rowOf(c, "J-1"))).toMatchObject({ mark: "held", hue: bolt, swatch: "customer" });
        await turnOn(c, "load");
        const heavy = wears(rowOf(c, "J-2")).hue;
        await type(cellOf(rowOf(c, "J-2"), "hours"), "soon");
        expect(wears(rowOf(c, "J-2"))).toMatchObject({ mark: "held", hue: heavy });
    });

    test("draws the rows its change does with none on, and pointing at an entry none", async () => {
        const c = await open();
        /** The rows drawn again while something is done. */
        const drawnOver = async (does: () => Promise<unknown>) => {
            const drawn = new Set<number>();
            setSheetRowRenderProbe((r) => { drawn.add(r); });
            await does();
            await settle();
            setSheetRowRenderProbe(undefined);
            return [...drawn].sort((a, b) => a - b);
        };
        const changes = async (customer: string) => [
            await drawnOver(() => type(cellOf(rowOf(c, "J-4"), "customer"), customer)),
            await drawnOver(() => h.patch(colorJobs, new Map([...COLOR_JOBS, ["J-3", { ...COLOR_JOBS.get("J-3")!, customer }]]))),
        ];
        const without = await changes("Bolt");
        await turnOn(c, "customer");
        expect([await changes("Awl"), linesOf(cellOf(rowOf(c, "J-4"), "customer")).at(-1)], JSON.stringify(without)).toEqual([without, "Customer · Awl"]);
        expect(await drawnOver(async () => { fireEvent.pointerEnter(colorEntries(c)[0]!); fireEvent.click(colorEntries(c)[0]!); })).toEqual([]);
    });
});

test("its control stands after the rail's place, before what the Record adds; the strip over its footer; and no day picker, though its page would take a day: nothing of it is read at one", async () => {
    const c = await open({ initialColor: "customer" });
    const items = shownOf(c);
    expect(items, items.join(" ")).toContain("color-by");
    expect(items.filter((key) => /day/.test(key))).toEqual([]);
    expect([...slot(c, "footer")!.children].map((one) => one.matches("[data-color-legend]") || one.querySelector("[data-color-legend]") !== null)).toEqual([true, false]);
    expect(colorEntries(c).map((entry) => entry.textContent)).toEqual(["Awl", "Bolt", "Chuck"]);
});
