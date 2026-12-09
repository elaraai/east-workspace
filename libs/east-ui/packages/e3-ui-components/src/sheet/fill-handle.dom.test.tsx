/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The fill handle in the Sheet's own rows (east-workspace#1915), on e3 itself: the one selection layer the Record's
 * rows draw (`selection-layer.ts`), in the design system's sheet look, on the gridlines. A pressed cell takes the square
 * on its corner, which the row under it draws the rest of; a range is one edge round the whole of it, each item drawing
 * what lies on its own rule — the edge's top, on the rule over the range's first row, is the item over that row's, the
 * header's over the first — the square on its corner, and each piece over the first column saying so. Dragged down, the
 * square draws the dashed extent over the rows it will fill, its top the row over it's, and each target cell's coming
 * value, writing nothing; let go, those rows take the source's. Dragged up, the square stands on the extent's top
 * corner, and the part of it that reaches over that row's top is drawn by the item over it, with the extent's top — the
 * header, over the first row. The drag is one gesture, the Sheet's and the Record's (`use-input.ts`), and its pointers —
 * another's, and one lost — are held in the Record's test (`record/fill-handle.dom.test.tsx`).
 */

import { expect, test } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";
import { East } from "@elaraai/east";
import { Data, Record, Sheet, SheetPayloadType } from "@elaraai/e3-ui/internal";
import * as fx from "@elaraai/e3-ui/fixtures/sheet/sheet-keys";
import { act, settle, sheetHarness } from "./frame/harness.test-utils.js";

const h = sheetHarness({ modules: { "sheet/sheet-keys.fixtures": fx }, frame: 2000 });

/** The jobs a window at a time: `Data.bindPaged` over the record. */
const rangedJobs = East.function([], SheetPayloadType, ($) => {
    const jobs = $.let(Record.bind(fx.numberedJobs, ["patch"]));
    const page = $.let(Data.bindPaged(fx.numberedJobs));
    return Sheet.Payload({
        record: jobs, window: page, name: "fillHandleJobs",
        columns: { task: Sheet.column.text(fx.NumberedJob, { header: "Task" }), qty: Sheet.column.integer(fx.NumberedJob, { header: "Qty" }) },
    });
});

const JOBS = ["9", "10"] as const;

/** The sheet's rows, the blank one left out. */
const rowEls = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[data-slot="row"][data-row-id]')];
/** The jobs the grid draws, by their keys. */
const ids = (c: HTMLElement) => rowEls(c).map((row) => row.getAttribute("data-row-id"));
/** A job's row. */
const row = (c: HTMLElement, id: string) => rowEls(c).find((el) => el.getAttribute("data-row-id") === id)!;
/** A job's cell, by its key and its column. */
const cell = (c: HTMLElement, id: string, key: string) => row(c, id).querySelector<HTMLElement>(`[data-slot="cell"][data-key="${key}"]`)!;
/** Each job's quantity, as its cell shows it. */
const qty = (c: HTMLElement) => JOBS.map((id) => cell(c, id, "qty").textContent);
/** The sides of its box a piece holds, as its attributes say them, and whether it stands over the first column (`first`). */
const sides = (piece: Element | null) => (piece === null ? undefined
    : ["top", "bottom", "start", "end", "first"].filter((side) => piece.hasAttribute(`data-${side}`)).join(" "));
/** What a piece is, by its slot. */
const KINDS: { readonly [slot: string]: string } = { selectionBox: "box", fillExtent: "extent", selectionAnchor: "anchor" };
/**
 * What a layer draws of the selection: its look, the sides of the range's edge it holds, the sides of the drag's extent,
 * what it draws on its own rule — the lid over the row under it: what it is and the sides it holds — the square it
 * carries — on its corner, on its top corner, the part of the row above's that reaches onto it, or the part of the row
 * under's that reaches over it — and each coming value it shows, by its column; `undefined` where it draws nothing.
 */
const drawn = (layer: HTMLElement | null) => {
    if (layer === null) return undefined;
    const square = layer.querySelector<HTMLElement>('[data-slot="fillHandle"]');
    const lid = layer.querySelector('[data-lid]');
    return {
        look: layer.getAttribute("data-look"),
        box: sides(layer.querySelector('[data-slot="selectionBox"]:not([data-lid])')),
        extent: sides(layer.querySelector('[data-slot="fillExtent"]:not([data-lid])')),
        lid: lid === null ? undefined : `${KINDS[lid.getAttribute("data-slot") ?? ""]} ${sides(lid)}`.trim(),
        square: square === null ? undefined : square.hasAttribute("data-spill") ? "spill" : square.hasAttribute("data-up") ? "up"
            : square.hasAttribute("data-over") ? "over" : "corner",
        previews: [...layer.querySelectorAll('[data-slot="fillPreview"]')].map((preview) =>
            [preview.querySelector('[data-slot="previewCell"]')?.getAttribute("data-key"), preview.textContent]),
    };
};
/** What a job's row draws of the selection (see `drawn`). */
const share = (c: HTMLElement, id: string) => drawn(row(c, id).querySelector<HTMLElement>('[data-slot="gridSelection"]'));
/** What the header draws of it: the lid over the body's first row (see `drawn`). */
const head = (c: HTMLElement) => drawn(c.querySelector<HTMLElement>('[data-slot="gridSelection"][data-head]'));
/** Every job's share, in order, then the header's. */
const shares = (c: HTMLElement) => [...JOBS.map((id) => share(c, id)), head(c)];
/**
 * Where a job's row's part of the extent's sides stands in the one line they are: the sides it draws, its row's top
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

/** A press on a job's cell — ⇧, given so — released at once, and what it leads to settled. */
async function click(c: HTMLElement, id: string, key: string, init: { shiftKey?: boolean } = {}) {
    fireEvent.mouseDown(cell(c, id, key), { button: 0, ...init });
    fireEvent.mouseUp(window);
    await settle();
}

/** The mouse, pointer 1. */
const MOUSE = { pointerId: 1, pointerType: "mouse", isPrimary: true } as const;

/** A press on the square on a job's row, the mouse's button held, and what it leads to settled. */
async function grab(c: HTMLElement, id: string) {
    const square = row(c, id).querySelector<HTMLElement>('[data-slot="fillHandle"]:not([data-spill])');
    expect(square, `the square on job ${id}'s row`).not.toBeNull();
    fireEvent.pointerDown(square!, { ...MOUSE, button: 0, buttons: 1 });
    await settle();
}

/** The pointer entering a job's cell, as the drag passes over it, and what it leads to settled. */
async function over(c: HTMLElement, id: string, key = "qty") {
    fireEvent.mouseEnter(cell(c, id, key));
    await settle();
}

/** The mouse's release as the page hears it wherever the pointer is, and what it leads to settled. */
async function release() {
    await act(async () => {
        document.body.dispatchEvent(new PointerEvent("pointerup", { ...MOUSE, buttons: 0, bubbles: true }));
    });
    await settle();
}

test("the Sheet's rows draw the selection in the sheet look, on the gridlines: the square on a pressed cell's corner, the row under it drawing the rest of it; a range one edge round the whole of it — its top on the rule over job 9, which the header draws as its own — each piece over the first column saying so, the square on its corner", async () => {
    const { container: c } = await h.mountPayload(rangedJobs, { storageKey: "sheet-fill-handle-look" });
    await waitFor(() => expect(ids(c)).toEqual(["9", "10"]));
    expect(shares(c)).toEqual([undefined, undefined, undefined]);
    await click(c, "9", "qty");
    expect(shares(c)).toEqual([
        { look: "sheet", box: undefined, extent: undefined, lid: undefined, square: "corner", previews: [] },
        { look: "sheet", box: undefined, extent: undefined, lid: undefined, square: "spill", previews: [] },
        undefined,
    ]);
    await click(c, "10", "task", { shiftKey: true });
    expect(shares(c)).toEqual([
        { look: "sheet", box: "start end first", extent: undefined, lid: undefined, square: undefined, previews: [] },
        { look: "sheet", box: "bottom start end first", extent: undefined, lid: undefined, square: "corner", previews: [] },
        { look: "sheet", box: undefined, extent: undefined, lid: "box top start end first", square: undefined, previews: [] },
    ]);
});

test("dragged down, the square draws the dashed extent over job 10 — its top on job 9's own rule, which job 9 draws — and its coming quantity, job 9's, writing nothing; let go, job 10 takes job 9's quantity", async () => {
    const { container: c } = await h.mountPayload(rangedJobs, { storageKey: "sheet-fill-handle-drag" });
    await waitFor(() => expect(ids(c)).toEqual(["9", "10"]));
    const before = qty(c);
    await click(c, "9", "qty");
    await grab(c, "9");
    await over(c, "10");
    expect(shares(c)).toEqual([
        { look: "sheet", box: undefined, extent: undefined, lid: "extent top start end", square: undefined, previews: [] },
        { look: "sheet", box: undefined, extent: "bottom start end", lid: undefined, square: "corner", previews: [["qty", before[0]]] },
        undefined,
    ]);
    // Its sides, one line the extent's length, from the extent's top: job 10 its one row. The lid draws none.
    expect([along(c, "9"), along(c, "10")?.sides, along(c, "10")?.from]).toEqual([undefined, "start end", 0]);
    expect(along(c, "10")!.reach).toBeGreaterThan(0);
    expect(qty(c)).toEqual(before);
    await release();
    expect(qty(c)).toEqual([before[0], before[0]]);
    expect(shares(c)).toEqual([
        { look: "sheet", box: "start end", extent: undefined, lid: undefined, square: undefined, previews: [] },
        { look: "sheet", box: "bottom start end", extent: undefined, lid: undefined, square: "corner", previews: [] },
        { look: "sheet", box: undefined, extent: undefined, lid: "box top start end", square: undefined, previews: [] },
    ]);
});

test("dragged up, the square stands on the extent's top corner over job 9, and what lies on the rule over job 9 — the extent's top, and the part of the square that reaches over the row — the header draws; let go, job 9 takes job 10's quantity", async () => {
    const { container: c } = await h.mountPayload(rangedJobs, { storageKey: "sheet-fill-handle-up" });
    await waitFor(() => expect(ids(c)).toEqual(["9", "10"]));
    const before = qty(c);
    await click(c, "10", "qty");
    await grab(c, "10");
    await over(c, "9");
    expect(shares(c)).toEqual([
        { look: "sheet", box: undefined, extent: "bottom start end", lid: undefined, square: "up", previews: [["qty", before[1]]] },
        undefined,
        { look: "sheet", box: undefined, extent: undefined, lid: "extent top start end", square: "over", previews: [] },
    ]);
    expect(qty(c)).toEqual(before);
    await release();
    expect(qty(c)).toEqual([before[1], before[1]]);
    expect(shares(c)).toEqual([
        { look: "sheet", box: "start end", extent: undefined, lid: undefined, square: undefined, previews: [] },
        { look: "sheet", box: "bottom start end", extent: undefined, lid: undefined, square: "corner", previews: [] },
        { look: "sheet", box: undefined, extent: undefined, lid: "box top start end", square: undefined, previews: [] },
    ]);
});
