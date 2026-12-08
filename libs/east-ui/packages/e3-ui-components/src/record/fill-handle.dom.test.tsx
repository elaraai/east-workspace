/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The fill handle (east-workspace#1915), over the presses on e3 itself (`recordActionDay`, its page's day the Monday it
 * opens at, which Press 3 has closed), each test a workspace of its own. A pressed cell keeps its ring and takes the
 * square on its corner; a range is one ring round the whole of it, the square on its corner; each row draws its share
 * (the shared selection layer, `sheet/selection-layer.ts`). Dragging the square down draws the dashed extent over the
 * rows it will fill — its sides one line down them all, each row's part of it placed by where the row stands in it —
 * each target cell showing its coming value — a locked one none — and nothing is written until it is
 * let go: then the rows it was dragged over take the source's, one step of the history, the selection grown over them
 * with the square on its new corner, and the status line names the source by its title and how many cells were left.
 * Dragged up, the square stands on the extent's top corner, and the part of it that reaches over that row's top is drawn
 * by the item over the row, on its own rule — a row, or the header over the first. Esc lets go of it, and so does
 * letting go over the source, each writing nothing. No square while an editor is open.
 *
 * The drag is its pointer's, by the rule every gesture is held to (east-ui-components' `followPointer`), and the gesture
 * is one, `sheet/use-input.ts`' — the Sheet's rows hand their square's press to it too — so its pointers are held here:
 * another pointer's moves, release and cancel are none of its; the browser taking its pointer back, a mouse moved with
 * no button held, the window losing the page and the page hidden each let go of it, writing nothing, and nothing after
 * moves it; and a new press lets go of it, landing nothing — a press on a cell, its source's own among them, or a second
 * press on the square, whose own drag then goes on. It takes no capture — the cells its pointer enters say where it is — so it has none to lose.
 * Each is a test of its own, proved to fail over a drag that heard only a release at the window.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, within } from "@testing-library/react";
import { editingMessages } from "@elaraai/east-ui-components";
import * as ex from "@elaraai/e3-ui/examples/record/record-action-day";
import { act, settle, sheetHarness, slot } from "../sheet/frame/harness.test-utils.js";
// The Record is an extension: its renderer registers as it loads.
import "./index.js";

const h = sheetHarness({ modules: { "record/record-action-day": ex }, frame: 2000 });

const PRESSES = ["P-01", "P-02", "P-03"] as const;

/** A press's row. */
const row = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-record] [data-slot="row"][data-row-id="${id}"]`)!;
/** A press's cell, by its key and the column's. */
const cell = (c: HTMLElement, id: string, key: string) => row(c, id).querySelector<HTMLElement>(`[data-slot="cell"][data-key="${key}"]`)!;
/** The grid: what takes the keys. */
const grid = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [role="grid"]')!;
/** What an element shows of a value: its text, less a lock's words and a note's. */
const shown = (el: Element) => {
    const copy = el.cloneNode(true) as HTMLElement;
    for (const said of copy.querySelectorAll('[data-slot="lock"], [data-slot="note"]')) said.remove();
    return copy.textContent;
};
/** Each press's good sheets on the page's day, as its cell shows them. */
const good = (c: HTMLElement) => PRESSES.map((id) => shown(cell(c, id, "good:sheets")));
/** Which presses' rows hold a draft. */
const drafted = (c: HTMLElement) => PRESSES.map((id) => row(c, id).hasAttribute("data-draft"));
/** The status line's words. */
const status = (c: HTMLElement) => slot(c, "toolbar")!.querySelector('[data-slot="status"]')?.textContent;
/** The ring's cell, by its row's key and its column's, and how many cells stand in the range. */
const ringOf = (c: HTMLElement) => {
    const active = c.querySelector<HTMLElement>("[data-record] [data-active]");
    return {
        ring: active === null ? undefined : [active.closest('[data-slot="row"]')?.getAttribute("data-row-id"), active.getAttribute("data-key")],
        cells: c.querySelectorAll('[data-record] [data-slot="cell"][data-in-range]').length,
    };
};
/** The sides of its box a piece holds, as its attributes say them. */
const sides = (piece: Element | null) => (piece === null ? undefined
    : ["top", "bottom", "start", "end"].filter((side) => piece.hasAttribute(`data-${side}`)).join(" "));
/** What a piece is, by its slot. */
const KINDS: { readonly [slot: string]: string } = { selectionBox: "box", fillExtent: "extent", selectionAnchor: "anchor" };
/**
 * What a layer draws of the selection: the sides of the range's outline it holds, the sides of the drag's extent, what
 * it draws on its own rule — the lid over the row under it: what it is and the sides it holds, where it holds any — the
 * square it carries — on its corner, on its top corner, the part of the row above's that reaches onto it, or the part of
 * the row under's that reaches over it — and each coming value it shows, by its column; `undefined` where it draws
 * nothing.
 */
const drawn = (layer: HTMLElement | null) => {
    if (layer === null) return undefined;
    const square = layer.querySelector<HTMLElement>('[data-slot="fillHandle"]');
    const lid = layer.querySelector('[data-lid]');
    return {
        box: sides(layer.querySelector('[data-slot="selectionBox"]:not([data-lid])')),
        extent: sides(layer.querySelector('[data-slot="fillExtent"]:not([data-lid])')),
        lid: lid === null ? undefined : `${KINDS[lid.getAttribute("data-slot") ?? ""]} ${sides(lid)}`.trim(),
        square: square === null ? undefined : square.hasAttribute("data-spill") ? "spill" : square.hasAttribute("data-up") ? "up"
            : square.hasAttribute("data-over") ? "over" : "corner",
        previews: [...layer.querySelectorAll('[data-slot="fillPreview"]')].map((preview) =>
            [preview.querySelector('[data-slot="previewCell"]')?.getAttribute("data-key"), shown(preview)]),
    };
};
/** What a press's row draws of the selection (see `drawn`). */
const share = (c: HTMLElement, id: string) => drawn(row(c, id).querySelector<HTMLElement>('[data-slot="gridSelection"]'));
/** What the header draws of it: what lies on the rule over the first row (see `drawn`). */
const head = (c: HTMLElement) => drawn(c.querySelector<HTMLElement>('[data-record] [data-slot="gridSelection"][data-head]'));
/** Every press's share, in order. */
const shares = (c: HTMLElement) => PRESSES.map((id) => share(c, id));
/**
 * Where a press's row's part of the extent's sides stands in the one line they are: the sides it draws, its row's top
 * below the extent's first row's and how far the extent's rows reach, px; `undefined` where it draws none.
 */
const along = (c: HTMLElement, id: string) => {
    const el = row(c, id).querySelector<HTMLElement>('[data-slot="fillExtentSides"]');
    return el === null ? undefined : {
        sides: sides(el),
        from: Number.parseFloat(el.style.getPropertyValue("--grid-selection-from")),
        reach: Number.parseFloat(el.style.getPropertyValue("--grid-selection-reach")),
    };
};

/** A press on a press's cell — a ⇧-press, given so, which grows the range from the ring — and what it leads to settled. */
async function click(c: HTMLElement, id: string, key: string, init: { shiftKey?: boolean } = {}) {
    fireEvent.mouseDown(cell(c, id, key), { button: 0, ...init });
    fireEvent.click(cell(c, id, key), init);
    await settle();
}

/** The mouse, pointer 1. */
const MOUSE = { pointerId: 1, pointerType: "mouse", isPrimary: true } as const;
/** A pen beside it, pointer 2. */
const PEN = { pointerId: 2, pointerType: "pen", isPrimary: false } as const;

/** A press on the square on a press's row — the mouse's, unless told, its button held — and what it leads to settled. */
async function grab(c: HTMLElement, id: string, by: PointerEventInit = MOUSE) {
    const square = row(c, id).querySelector<HTMLElement>('[data-slot="fillHandle"]:not([data-spill])');
    expect(square, `the square on ${id}'s row`).not.toBeNull();
    fireEvent.pointerDown(square!, { ...by, button: 0, buttons: 1 });
    await settle();
}

/** What Press 2's row draws while the square is dragged from Press 1's good sheets over it: the extent, the square, and Press 1's value coming. */
const dragging = (before: readonly (string | null)[]) =>
    ({ box: undefined, extent: "top bottom start end", square: "corner", previews: [["good:sheets", before[0]]] });

/** The pointer entering a press's cell, as the drag passes over it, and what it leads to settled. */
async function over(c: HTMLElement, id: string, key = "good:sheets") {
    fireEvent.mouseEnter(cell(c, id, key));
    await settle();
}

/** A pointer's event as the page hears it wherever the pointer is — pointer 1, the mouse, unless told — and what it leads to settled. */
async function pointer(type: "pointermove" | "pointerup" | "pointercancel", init: PointerEventInit = {}) {
    await act(async () => {
        document.body.dispatchEvent(new PointerEvent(type, { ...MOUSE, buttons: type === "pointermove" ? 1 : 0, bubbles: true, ...init }));
    });
    await settle();
}

/** A key on the grid, and what it leads to settled. */
async function key(c: HTMLElement, name: string) {
    await act(async () => { fireEvent.keyDown(grid(c), { key: name }); });
    await settle();
}

/** Each way a drag is let go of where no release of its may ever be heard, and how a test makes it so: each test's workspace its own. */
const LOSSES: { how: string; storageKey: string; lose: () => Promise<void> }[] = [
    { how: "the browser taking its pointer back", storageKey: "record-fill-handle-cancel-pointer", lose: () => pointer("pointercancel") },
    { how: "a mouse moved with no button held", storageKey: "record-fill-handle-buttonless", lose: () => pointer("pointermove", { buttons: 0 }) },
    {
        how: "the window losing the page", storageKey: "record-fill-handle-blur",
        lose: async () => { await act(async () => { window.dispatchEvent(new Event("blur")); }); await settle(); },
    },
    {
        how: "the page hidden", storageKey: "record-fill-handle-hidden",
        lose: async () => {
            Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
            await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
            delete (document as unknown as { visibilityState?: unknown }).visibilityState;
            await settle();
        },
    },
];

describe("the fill handle (east-workspace#1915)", () => {
    test("a pressed cell keeps its ring and takes the square on its corner, which the row under it draws the rest of; a range is one outline round the whole of it, each row holding its own sides, the square on its corner; an open editor draws no square", async () => {
        const { container: c } = await h.mount(ex.recordActionDay, { storageKey: "record-fill-handle-look" });
        // No ring placed: nothing drawn.
        expect(shares(c)).toEqual([undefined, undefined, undefined]);
        await click(c, "P-01", "good:sheets");
        expect(ringOf(c)).toEqual({ ring: ["P-01", "good:sheets"], cells: 0 });
        expect(shares(c)).toEqual([
            { box: undefined, extent: undefined, square: "corner", previews: [] },
            { box: undefined, extent: undefined, square: "spill", previews: [] },
            undefined,
        ]);
        // ⇧ on the ring's own cell: a range of that one cell, which is no range — the cell keeps its own ring.
        await click(c, "P-01", "good:sheets", { shiftKey: true });
        expect(ringOf(c)).toEqual({ ring: ["P-01", "good:sheets"], cells: 0 });
        expect(share(c, "P-01")).toEqual({ box: undefined, extent: undefined, square: "corner", previews: [] });
        await click(c, "P-02", "waste:sheets", { shiftKey: true });
        expect(ringOf(c)).toEqual({ ring: ["P-01", "good:sheets"], cells: 4 });
        expect(shares(c)).toEqual([
            { box: "top start end", extent: undefined, square: undefined, previews: [] },
            { box: "bottom start end", extent: undefined, square: "corner", previews: [] },
            { box: undefined, extent: undefined, square: "spill", previews: [] },
        ]);
        // A key typed opens the ring's cell's editor: no square while it is open, and back as it closes.
        await click(c, "P-02", "good:sheets");
        await key(c, "7");
        const editor = cell(c, "P-02", "good:sheets").querySelector("input");
        expect(editor).not.toBeNull();
        expect(c.querySelector('[data-record] [data-slot="fillHandle"]')).toBeNull();
        // Esc in the editor, which has the keyboard, closes it.
        await act(async () => { fireEvent.keyDown(editor!, { key: "Escape" }); });
        await settle();
        expect(cell(c, "P-02", "good:sheets").querySelector("input")).toBeNull();
        expect(share(c, "P-02")?.square).toBe("corner");
    });

    test("dragged down, the square draws the dashed extent over the rows it will fill and each target cell's coming value, muted — none on Press 3's, locked on the day it has closed — writing nothing; let go, those rows take Press 1's, one step of the history, the selection grown over them with the square on its corner", async () => {
        const { container: c } = await h.mount(ex.recordActionDay, { storageKey: "record-fill-handle-drag" });
        const before = good(c);
        await click(c, "P-01", "good:sheets");
        const said = status(c);
        await grab(c, "P-01");
        await over(c, "P-02");
        expect(shares(c)).toEqual([
            undefined,
            { box: undefined, extent: "top bottom start end", square: "corner", previews: [["good:sheets", before[0]]] },
            { box: undefined, extent: undefined, square: "spill", previews: [] },
        ]);
        await over(c, "P-03", "waste:sheets");
        expect(shares(c)).toEqual([
            undefined,
            { box: undefined, extent: "top start end", square: undefined, previews: [["good:sheets", before[0]]] },
            { box: undefined, extent: "bottom start end", square: "corner", previews: [] },
        ]);
        // The extent's sides are one line down both its rows: Press 2's part of it from the extent's top, Press 3's from
        // a row lower, each placed in a line as long as the two rows.
        const [two, three] = [along(c, "P-02"), along(c, "P-03")];
        expect([along(c, "P-01"), two?.sides, three?.sides]).toEqual([undefined, "top start end", "start end"]);
        expect(two!.reach).toBeGreaterThan(0);
        expect([two!.from, three!.from * 2, three!.reach]).toEqual([0, two!.reach, two!.reach]);
        // Nothing written while it is dragged.
        expect([good(c), drafted(c), status(c)]).toEqual([before, [false, false, false], said]);
        await pointer("pointerup");
        expect(status(c)).toBe("Filled down 2×1 from Press 1 · 1 skipped — locked: Day closed");
        expect([good(c), drafted(c)]).toEqual([[before[0], before[0], before[2]], [false, true, false]]);
        expect(ringOf(c)).toEqual({ ring: ["P-01", "good:sheets"], cells: 3 });
        expect(shares(c)).toEqual([
            { box: "top start end", extent: undefined, square: undefined, previews: [] },
            { box: "start end", extent: undefined, square: undefined, previews: [] },
            { box: "bottom start end", extent: undefined, square: "corner", previews: [] },
        ]);
        await act(async () => { fireEvent.click(within(slot(c, "toolbar")!).getByRole("button", { name: editingMessages.undo() })); });
        await settle();
        expect([good(c), drafted(c)]).toEqual([before, [false, false, false]]);
    });

    test("dragged up, the square stands on the extent's top corner, and the part of it that reaches over that row's top is drawn on the rule over it, by the item over it — Press 1's row over Press 2, the header over Press 1 — and nothing of it by the row it was pressed on; Esc lets go of it, writing nothing", async () => {
        const { container: c } = await h.mount(ex.recordActionDay, { storageKey: "record-fill-handle-up" });
        const before = good(c);
        await click(c, "P-03", "good:sheets");
        const said = status(c);
        const rest = shares(c);
        expect(head(c)).toBeUndefined();
        await grab(c, "P-03");
        await over(c, "P-02");
        expect([...shares(c), head(c)]).toEqual([
            { box: undefined, extent: undefined, lid: "anchor", square: "over", previews: [] },
            { box: undefined, extent: "top bottom start end", lid: undefined, square: "up", previews: [["good:sheets", before[2]]] },
            undefined,
            undefined,
        ]);
        await over(c, "P-01");
        expect([...shares(c), head(c)]).toEqual([
            { box: undefined, extent: "top start end", lid: undefined, square: "up", previews: [["good:sheets", before[2]]] },
            { box: undefined, extent: "bottom start end", lid: undefined, square: undefined, previews: [["good:sheets", before[2]]] },
            undefined,
            { box: undefined, extent: undefined, lid: "anchor", square: "over", previews: [] },
        ]);
        expect([good(c), drafted(c), status(c)]).toEqual([before, [false, false, false], said]);
        await key(c, "Escape");
        expect([shares(c), head(c), good(c), drafted(c), status(c)]).toEqual([rest, undefined, before, [false, false, false], said]);
    });

    test("Esc lets go of the drag, and so does letting go over the source: each writes nothing, and the square is back on the ring's cell", async () => {
        const { container: c } = await h.mount(ex.recordActionDay, { storageKey: "record-fill-handle-cancel" });
        const before = good(c);
        await click(c, "P-01", "good:sheets");
        const said = status(c);
        const rest = shares(c);
        await grab(c, "P-01");
        await over(c, "P-02");
        await key(c, "Escape");
        expect([shares(c), good(c), drafted(c), status(c)]).toEqual([rest, before, [false, false, false], said]);
        // Its release, after: nothing.
        await pointer("pointerup");
        expect([shares(c), good(c), drafted(c), status(c)]).toEqual([rest, before, [false, false, false], said]);
        // Dragged down and back over the source, then let go: nothing.
        await grab(c, "P-01");
        await over(c, "P-02");
        await over(c, "P-01");
        await pointer("pointerup");
        expect([shares(c), good(c), drafted(c), status(c)]).toEqual([rest, before, [false, false, false], said]);
    });

    test.each(LOSSES)("let go by $how, the drag writes nothing, and nothing after moves it", async ({ storageKey, lose }) => {
        const { container: c } = await h.mount(ex.recordActionDay, { storageKey });
        const before = good(c);
        await click(c, "P-01", "good:sheets");
        const said = status(c);
        const rest = shares(c);
        await grab(c, "P-01");
        await over(c, "P-02");
        expect(share(c, "P-02")).toEqual(dragging(before));
        await lose();
        expect([shares(c), good(c), drafted(c), status(c)]).toEqual([rest, before, [false, false, false], said]);
        // The pointer comes back over the rows and lets go: a hover, filling nothing.
        await over(c, "P-03");
        await pointer("pointerup");
        expect([shares(c), good(c), drafted(c), status(c)]).toEqual([rest, before, [false, false, false], said]);
    });

    test("another pointer's moves, release and cancel are none of the drag's: it goes on, and its own pointer's release lands it", async () => {
        const { container: c } = await h.mount(ex.recordActionDay, { storageKey: "record-fill-handle-other" });
        const before = good(c);
        await click(c, "P-01", "good:sheets");
        await grab(c, "P-01");
        await over(c, "P-02");
        await pointer("pointermove", { pointerId: 9, pointerType: "touch", buttons: 0 });
        await pointer("pointerup", { pointerId: 9, pointerType: "touch" });
        await pointer("pointercancel", { pointerId: 9, pointerType: "touch" });
        expect([share(c, "P-02"), good(c), drafted(c)]).toEqual([dragging(before), before, [false, false, false]]);
        await pointer("pointerup");
        expect([good(c), drafted(c)]).toEqual([[before[0], before[0], before[2]], [false, true, false]]);
    });

    test("a new press lets go of the drag in hand, landing nothing: a press on a cell, which is the cell's — the source's own too, which leaves the selection as it was; a second press on the square, whose own drag goes on from the selection, the first pointer's release none of its", async () => {
        const { container: c } = await h.mount(ex.recordActionDay, { storageKey: "record-fill-handle-press" });
        const before = good(c);
        await click(c, "P-01", "good:sheets");
        await grab(c, "P-01");
        await over(c, "P-02");
        // A press on Press 2's waste sheets — the pen's, beside the mouse still held: the ring goes there, and the drag is over.
        await click(c, "P-02", "waste:sheets");
        await over(c, "P-03");
        await pointer("pointerup");
        expect(ringOf(c)).toEqual({ ring: ["P-02", "waste:sheets"], cells: 0 });
        expect([shares(c), good(c), drafted(c)]).toEqual([[
            undefined,
            { box: undefined, extent: undefined, square: "corner", previews: [] },
            { box: undefined, extent: undefined, square: "spill", previews: [] },
        ], before, [false, false, false]]);
        // A press on the source itself, Press 1's good sheets — the ring's own cell, so the selection stands as it was: the
        // drag is over all the same, and the pointer back over Press 2 and let go lands nothing.
        await click(c, "P-01", "good:sheets");
        const rest = shares(c);
        await grab(c, "P-01");
        await over(c, "P-02");
        await click(c, "P-01", "good:sheets");
        expect([ringOf(c), shares(c)]).toEqual([{ ring: ["P-01", "good:sheets"], cells: 0 }, rest]);
        await over(c, "P-02");
        await pointer("pointerup");
        expect([shares(c), good(c), drafted(c)]).toEqual([rest, before, [false, false, false]]);
        // The square pressed again while it is dragged — the pen's, on the square where the drag has it: the drag is back
        // at its source, the pen's now, and the mouse's release lands nothing.
        await grab(c, "P-01");
        await over(c, "P-02");
        await grab(c, "P-02", PEN);
        expect(shares(c)).toEqual(rest);
        await pointer("pointerup");
        expect([shares(c), good(c), drafted(c)]).toEqual([rest, before, [false, false, false]]);
        // The pen's drag over Press 2, let go: Press 2 takes Press 1's.
        await over(c, "P-02");
        expect(share(c, "P-02")).toEqual(dragging(before));
        await pointer("pointerup", PEN);
        expect([good(c), drafted(c)]).toEqual([[before[0], before[0], before[2]], [false, true, false]]);
    });
});
