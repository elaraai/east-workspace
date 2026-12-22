/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The lens over a record (#1349, B§8), a filtered spreadsheet: the Sheet's
 * `rows` source's narrowing drawn over its record's 50,000 work orders — only
 * the orders it keeps, one after another in the record's order, each at its
 * row number, nothing between them — and the count line, its matches; read
 * from where e3 places the narrowing's rows and the segments near the view
 * alone: never the record whole, never a row by its key, never a read of the
 * rows beside a match. A segment not read yet is one band of its matches at
 * the rows' pitch, and its rows land where it stood. A segment whose rows
 * disagree with where e3 placed the narrowing's is one failed run that says
 * so, the footer's line why, never a match the index does not hold. A key
 * search finds a row the narrowing hides and names the filters that hide it —
 * a pick of it clears them and goes to the row, at its number (the hidden
 * pick, `sheet-hidden-pick.dom.test.tsx`) — and starts afresh with each
 * narrowing of the rows; a saved view keeps every source's narrowing and opens
 * it again as it was. Over the example's record on e3 itself (#1376).
 */

import { afterEach, beforeEach, expect, test } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";
import { ArrayType, East, IntegerType, NullType, StringType, decodeBeast2For, encodeBeast2For, equalFor, none, printFor, variant, type ValueTypeOf } from "@elaraai/east";
import { DatasetPlaceAnswerType, DatasetWithinAnswerType } from "@elaraai/e3-types";
import { Data, Record, Sheet } from "@elaraai/e3-ui/internal";
import { RecordSlicesChromeType, RecordSliceWhereType, Reactive, Slice, State, UIComponentType, recordSlicesChrome } from "@elaraai/east-ui/internal";
import { StateImpl, getRegisteredPlatformImplementations } from "@elaraai/east-ui-components";
import { getStore, keptName } from "@elaraai/east-ui-components/internal";
import * as ex from "@elaraai/e3-ui/examples/sheet/sheet-records";
import { batchBodyOf, type E3Request } from "../e3-web.test-utils.js";
import { frameScrolls, offsetOf } from "./frame.test-utils.js";
import { act, searchRecords, settle, sheetHarness } from "./frame/harness.test-utils.js";
import { setSheetRowRenderProbe } from "./Rows.js";
import { LENS_BUDGET } from "./use-lens.js";

const h = sheetHarness({ modules: { "sheet/sheet-records": ex }, frame: 2000 });
/** The work orders' record, as its dataset's requests name it. */
const ORDERS = `records.${ex.indexedWorkOrders.name}`;
let restoreScroll = () => {};
beforeEach(() => { restoreScroll = frameScrolls(); });
afterEach(() => { restoreScroll(); });

const printInteger = printFor(IntegerType);
const printString = printFor(StringType);
type Where = ValueTypeOf<typeof RecordSliceWhereType>;

/** The example's rail, bound under its key as the sheet binds it: what a test writes a narrowing through. */
const rail = East.compile(East.function([], RecordSlicesChromeType, ($) => $.return(recordSlicesChrome({
    slice: Slice.bindRecords("ex.sheetRecordIndexes", {
        rows: {
            source: Data.bindPaged(ex.indexedWorkOrders, { indexes: ["by_status_due", "by_due", "by_job", "by_quantity", "by_urgent", "by_tag"] }),
            fields: { status: { label: "Status", hints: ["Ready", "Scheduled", "Done"] }, due: { label: "Due" }, job: { label: "Job" }, quantity: { label: "Quantity" }, urgent: { label: "Urgent" }, tags: { label: "Tag", hints: ["Production", "Dispatch"] } },
            range: "due", search: ["job"], initial: { status: ["Ready"] },
        },
    }, { presets: [{ id: "ready", name: "Ready", where: { rows: { status: ["Ready"] } } }, { id: "urgent", name: "Urgent", where: { rows: { urgent: [true] } } }] }),
}))), getRegisteredPlatformImplementations());

/** Writes the `rows` source's narrowing, as the rail's chips write it. */
async function narrow(where: Where): Promise<void> {
    const part = rail().slice.parts[0]!.slice;
    await act(async () => { part.write({ where, preset: none, resolution: none }); });
    await settle();
}
/** The orders of one quantity: every 24th, from the seventh. */
const QUANTITY_700: Where = new Map([["quantity", variant("values", [printInteger(700n)])]]);
/** The orders ready, as the example opens: every third, from the first. */
const READY: Where = new Map([["status", variant("values", [printString("Ready")])]]);
/** A membership read's entry keys, `(ik=…, k=…)`, as its body names them. */
const keysOf = (request: E3Request) => batchBodyOf(request).keys ?? [];
/** A placement's answer, as e3 sends it: beast2 of its answer type. */
const decodePlacement = decodeBeast2For(DatasetPlaceAnswerType);
/** A membership read's answer, as e3 sends it: beast2 of its answer type. */
const decodeWithin = decodeBeast2For(DatasetWithinAnswerType);
const encodeWithin = encodeBeast2For(DatasetWithinAnswerType);
/** How many of the narrowing's rows a placement's answer placed. */
const placedOf = (body: Uint8Array) => Number(decodePlacement(body).placed);
/** A record segment holds at most this many rows: the segments near the view start well short of three of them on. */
const SEGMENT_ROWS = 4_096;
/** Where the example keeps its saved views: a State bind handle, per viewer. */
const VIEWS_KEY = "ex.sheetRecordIndexes.views";
const decodeViews = decodeBeast2For(ArrayType(Sheet.Types.RecordView));
const whereEqual = equalFor(RecordSliceWhereType);

async function setup() {
    const ui = await h.mount(ex.sheetRecordIndexes, { storageKey: "sheet-lens-test" });
    const main = () => ui.container.querySelector<HTMLElement>('[data-frame-slot="main"]')!;
    const rows = () => [...main().querySelectorAll<HTMLElement>('[data-slot="row"][data-row-id]')];
    const row = (id: string) => main().querySelector<HTMLElement>(`[data-slot="row"][data-row-id="${id}"]`);
    const ids = () => rows().map((r) => r.dataset["rowId"]);
    const numbers = () => rows().map((r) => r.querySelector('[data-slot="gutterNumber"]')!.textContent);
    const hits = () => rows().map((r) => r.querySelector('[data-slot="gutterNumber"]')!.hasAttribute("data-hit"));
    /** Where each row drawn sits among the rows: its virtual row's place. */
    const tops = () => rows().map((r) => Number(/translateY\(([-\d.]+)px\)/.exec(r.closest<HTMLElement>("[data-index]")!.style.transform)![1]));
    const count = () => ui.container.querySelector('[data-slot="toolbarCount"]')?.textContent;
    const tab = (id: string) => ui.container.querySelector<HTMLElement>(`[data-slot="tab"][data-tab="${id}"]`)!;
    return { ...ui, main, rows, row, ids, numbers, hits, tops, count, tab };
}

/** The rows drawn stand one after another, at the rows' pitch, nothing between them. */
function oneAfterAnother(ui: Awaited<ReturnType<typeof setup>>): void {
    const tops = ui.tops();
    const pitch = parseFloat(ui.rows()[0]!.style.minHeight);
    expect(tops.length).toBeGreaterThan(10);
    expect(tops.slice(1).map((top, i) => top - tops[i]!)).toEqual(tops.slice(1).map(() => pitch));
    expect(ui.main().querySelectorAll('[data-slot="band"]')).toHaveLength(0);
}

test("it opens on its narrowing: only its matches, one after another at their row numbers, nothing between them, and the count line its matches — read from where e3 places the narrowing's rows and the segments near the view, never the record whole, a row by its key, nor the rows beside a match", async () => {
    const placements = h.e3.answers((request) => request.kind === "place" && request.dataset === ORDERS);
    const ui = await setup();
    await waitFor(() => expect(ui.ids().slice(0, 3)).toEqual(["JOB-10000", "JOB-10003", "JOB-10006"]));
    await settle();
    // Ready is every third order: the matches alone, each at its place in the record, marked a match.
    expect(ui.numbers().slice(0, 4)).toEqual(["1", "4", "7", "10"]);
    expect(ui.hits().every(Boolean)).toBe(true);
    expect(ui.ids()).not.toContain("JOB-10001");
    oneAfterAnother(ui);
    expect(ui.count()).toBe("16,667 matches");
    expect(ui.main().querySelector("[data-sheet]")!.hasAttribute("data-lens")).toBe(true);
    // No control over the lens beside the count line: the toolbar holds no choice of rows to show beside the matches.
    expect(ui.container.querySelector('[role="radiogroup"]')).toBeNull();
    // What it read: the narrowing's bounds in its index, its placement, and which of the segments' rows near the view
    // the narrowing holds — no row sought by its key.
    expect(h.requests("read", ORDERS)).toEqual([]);
    const finds = h.requests("find", ORDERS);
    expect(finds.flatMap((request) => request.searches)).toEqual([{ fields: ['"Ready"'] }]);
    // The placement a window at a time, each asked once: the windows' answers place the narrowing's 16,667 rows
    // between them.
    const place = h.requests("place", ORDERS).length;
    expect(place).toBeGreaterThan(0);
    expect(placements.length).toBe(place);
    expect(placements.reduce((sum, answer) => sum + placedOf(answer.body), 0)).toBe(16_667);
    // The segments near the view a page each — far short of the record's 25 — and one ask each of which of their
    // rows the narrowing holds: no row asked of twice.
    const pages = h.requests("page", ORDERS).length;
    const asked = h.requests("within", ORDERS).map(keysOf);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.length).toBeLessThanOrEqual(pages);
    expect(pages).toBeLessThanOrEqual(LENS_BUDGET);
    expect(new Set(asked.flat()).size).toBe(asked.flat().length);
    expect([h.requests("runs", ORDERS), h.requests("rows", ORDERS)]).toEqual([[], []]);
    // Only the segments near the view: every page well inside the record's first few segments of its 50,000 rows.
    expect(Math.max(...h.requests("page", ORDERS).map((request) => Number(request.query.get("offset") ?? 0)))).toBeLessThan(3 * SEGMENT_ROWS);
    // And no read of the rows near a match: nothing asks e3 for them.
    expect(h.requests(undefined, ORDERS).filter((request) => request.query.has("near"))).toEqual([]);
});

test("a segment not read yet is one band of its matches at the rows' pitch, and its rows land where it stood: the sheet is as tall as e3's count of the matches before they land and after", async () => {
    // Which of the segments' rows the narrowing holds, held on the wire: the lens places them, and reads nothing it can draw.
    const asked = h.e3.hold((request) => request.kind === "within" && request.dataset === ORDERS);
    const ui = await setup();
    await waitFor(() => expect(asked.held).toBeGreaterThan(0), { timeout: 10_000 });
    await settle();
    const band = () => ui.main().querySelector<HTMLElement>('[data-slot="band"][data-band="reading"]');
    await waitFor(() => expect(band()).not.toBeNull());
    const frame = ui.main().querySelector<HTMLElement>('[data-virtual-rows="bounded"]')!;
    const extent = () => Number(frame.querySelector(":scope > [data-virtual-extent]")!.getAttribute("data-virtual-extent"));
    // The first segment's band stands for its matches — Ready, every third of its rows — at the rows' pitch.
    const elements = Number(band()!.dataset["elements"]);
    const px = parseFloat(band()!.querySelector<HTMLElement>("[data-unloaded-run]")!.style.height);
    const pitch = px / elements;
    expect(elements).toBeGreaterThan(0);
    expect(ui.rows()).toHaveLength(0);
    expect(extent()).toBe(16_667 * pitch);
    await act(async () => { asked.release(); });
    await waitFor(() => expect(ui.ids().slice(0, 3)).toEqual(["JOB-10000", "JOB-10003", "JOB-10006"]), { timeout: 10_000 });
    await settle();
    // Its rows at that pitch, from where it stood; the sheet as tall as before.
    expect(parseFloat(ui.row("JOB-10000")!.style.minHeight)).toBe(pitch);
    expect(ui.tops()[0]).toBe(0);
    oneAfterAnother(ui);
    expect(extent()).toBe(16_667 * pitch);
});

test("the hit check: a segment whose rows disagree with where e3 placed the narrowing's is one failed run that says so, with a Retry — never a match the index does not hold — until the record moves and it is read again", async () => {
    // e3's answer of which of the first segment's rows are Ready, altered once on its way back: JOB-10001, Scheduled, said Ready.
    const said = 'k="JOB-10001")';
    let altered = false;
    h.e3.fail((request) => !altered && request.kind === "within" && request.dataset === ORDERS && keysOf(request).some((key) => key.endsWith(said)), {
        alter: (body, request) => {
            altered = true;
            const answer = decodeWithin(body);
            answer[keysOf(request).findIndex((key) => key.endsWith(said))] = true;
            return encodeWithin(answer) as Uint8Array<ArrayBuffer>;
        },
    });
    const ui = await setup();
    const failed = () => ui.main().querySelector<HTMLElement>('[data-slot="band"][data-band="failed"]');
    await waitFor(() => expect(failed()).not.toBeNull(), { timeout: 10_000 });
    await settle();
    expect(altered).toBe(true);
    // The first segment, from the first row: one failed run, said once in its first row in view with a Retry, and the
    // footer's line with why — the record changed (#1398, CL11). None of its rows is drawn — the one said Ready least
    // of all — and the count line is e3's count.
    expect(failed()!.dataset["failed"]).toBe("0");
    expect([...failed()!.querySelectorAll("[data-loading-failed-message]")].map((said) => said.textContent)).toEqual(["Couldn't read rows 1–1,144"]);
    expect(failed()!.querySelector("[data-loading-retry]")).not.toBeNull();
    const line = ui.container.querySelector('[data-frame-slot="footer"] [data-footer-line]')!;
    expect([line.hasAttribute("data-failed"), line.getAttribute("title")]).toEqual([true, "the record changed while they were read"]);
    expect([ui.row("JOB-10000"), ui.row("JOB-10001")]).toEqual([null, null]);
    expect(ui.count()).toBe("16,667 matches");
    // Another session changes an order at the record's end — its quantity, a field the narrowing chooses nothing on: at
    // the new revision the segment is placed and read again, and drawn.
    const before = await h.read(ex.indexedWorkOrders);
    const next = new Map(before);
    const last = before.get("JOB-59999")!;
    next.set("JOB-59999", { ...last, quantity: last.quantity + 100n });
    await h.patch(ex.indexedWorkOrders, next);
    await waitFor(() => expect(ui.ids().slice(0, 3)).toEqual(["JOB-10000", "JOB-10003", "JOB-10006"]), { timeout: 10_000 });
    expect(failed()).toBeNull();
    expect(ui.numbers().slice(0, 3)).toEqual(["1", "4", "7"]);
    expect(ui.hits().slice(0, 3)).toEqual([true, true, true]);
    expect(ui.row("JOB-10001")).toBeNull();
});

/** The flagged rows of the benchmark's record, drawn over it: a sheet whose rows source narrows them to the flag. */
const flaggedRows = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const slice = $.let(Slice.bindRecords("test.lens.turns", {
        rows: {
            source: Data.bindPaged(ex.lensBenchRows, { indexes: ["lens_bench_by_group", "lens_bench_by_flag"] }),
            fields: { group: { label: "Group" }, flag: { label: "Flag" } }, initial: { flag: [true] },
        },
    }));
    return Sheet({ slice: { slice }, columns: { group: Sheet.column.integer(ex.LensBenchRow, { header: "Group" }) } });
}))) };

test("a view meeting more segments of matches than one turn of reads takes reads them all, a turn at a time, and draws every match — no band left reading", async () => {
    // A hundred thousand rows, one flagged every five thousand: a record segment holds at most 4,096 rows, so each of
    // the twenty flagged rows is in a segment of its own, and the view, two thousand pixels tall, meets every one.
    const BENCH = `records.${ex.lensBenchRows.name}`;
    const stored = new Map<string, ValueTypeOf<typeof ex.LensBenchRow>>();
    for (let i = 0; i < 100_000; i++) stored.set(`R${String(i).padStart(6, "0")}`, { group: BigInt(i % 10), flag: i % 5_000 === 0 });
    await h.patch(ex.lensBenchRows, stored);
    const placements = h.e3.answers((request) => request.kind === "place" && request.dataset === BENCH);
    const ui = await h.mount(flaggedRows, { storageKey: "sheet-lens-turns" });
    const rows = () => [...ui.container.querySelectorAll<HTMLElement>('[data-frame-slot="main"] [data-slot="row"][data-row-id]')];
    const flagged = Array.from({ length: 20 }, (_x, i) => i * 5_000);
    await waitFor(() => expect(rows().map((r) => r.dataset["rowId"])).toEqual(flagged.map((p) => `R${String(p).padStart(6, "0")}`)), { timeout: 20_000 });
    await settle();
    // Every match at its number, marked, and no band left reading: the segments past the first turn were read in the next.
    expect(rows().map((r) => r.querySelector('[data-slot="gutterNumber"]')!.textContent)).toEqual(flagged.map((p) => String(p + 1)));
    expect(rows().every((r) => r.querySelector('[data-slot="gutterNumber"]')!.hasAttribute("data-hit"))).toBe(true);
    expect(ui.container.querySelector('[data-frame-slot="main"] [data-slot="band"][data-band="reading"]')).toBeNull();
    expect(ui.container.querySelector('[data-slot="toolbarCount"]')?.textContent).toBe("20 matches");
    // e3 placed the matches in twenty segments: more than one turn reads.
    const segments = placements.flatMap((answer) => decodePlacement(answer.body).segments)
        .filter((segment) => Number(segment.rows) > 0);
    expect(segments.length).toBe(20);
    expect(segments.length).toBeGreaterThan(LENS_BUDGET);
    // No row asked of twice, and never the record whole, a row by its key or the narrowing's runs.
    const asked = h.requests("within", BENCH).map(keysOf);
    expect(new Set(asked.flat()).size).toBe(asked.flat().length);
    expect([h.requests("read", BENCH), h.requests("rows", BENCH), h.requests("runs", BENCH)]).toEqual([[], [], []]);
});

test("its reads follow the view: scrolled to the record's end, it reads the segments there, a page and an ask each, and draws the last match at its number", async () => {
    const ui = await setup();
    await waitFor(() => expect(ui.ids()[0]).toBe("JOB-10000"));
    await settle();
    const before = { pages: h.requests("page", ORDERS).length, within: h.requests("within", ORDERS).length };
    const frame = ui.main().querySelector<HTMLElement>('[data-virtual-rows="bounded"]')!;
    await act(async () => {
        frame.scrollTop = frame.scrollHeight;
        frame.dispatchEvent(new Event("scroll"));
    });
    // The last Ready order is the 49,999th row.
    await waitFor(() => expect(ui.row("JOB-59998")).not.toBeNull(), { timeout: 10_000 });
    await settle();
    expect(ui.row("JOB-59998")!.querySelector('[data-slot="gutterNumber"]')!.textContent).toBe("49999");
    expect(ui.row("JOB-59998")!.querySelector('[data-slot="gutterNumber"]')!.hasAttribute("data-hit")).toBe(true);
    const pages = h.requests("page", ORDERS).length - before.pages;
    const within = h.requests("within", ORDERS).length - before.within;
    expect(pages).toBeGreaterThan(0);
    expect(pages).toBeLessThanOrEqual(LENS_BUDGET);
    expect(within).toBeLessThanOrEqual(pages);
    expect(h.requests("read", ORDERS)).toEqual([]);
});

/** A row's cell under a column — the Job column unless named — the ring's when it has it. */
const jobCell = (ui: Awaited<ReturnType<typeof setup>>, id: string, key = "job") => ui.row(id)?.querySelector<HTMLElement>(`[data-slot="cell"][data-key="${key}"]`) ?? null;
/** The grid: what the keys are pressed on. */
const gridOf = (ui: Awaited<ReturnType<typeof setup>>) => ui.main().querySelector<HTMLElement>("[data-sheet-card]")!;
/** A work order's key by its place in the record: `JOB-` and its place plus 10,000. */
const orderAt = (place: number) => `JOB-${place + 10_000}`;

test("⌘End under the lens goes past the stretches it has not read to the narrowing's last match, the rows shown drawn and the ring where it was while it reads there; ⌘Home goes back to its first (#1398, CL10)", async () => {
    const ui = await setup();
    await waitFor(() => expect(ui.ids()[0]).toBe("JOB-10000"));
    await settle();
    fireEvent.mouseDown(jobCell(ui, "JOB-10000")!, { button: 0 });
    // The record's far segments held on their way: what the lens reads there waits.
    const far = h.e3.hold((request) => request.kind === "page" && request.dataset === ORDERS && Number(request.query.get("offset") ?? 0) >= 40_000);
    await act(async () => { fireEvent.keyDown(gridOf(ui), { key: "End", ctrlKey: true }); });
    await settle();
    // It reads where the narrowing ends — the rows shown drawn, the ring on its cell, meanwhile.
    expect(far.held).toBeGreaterThan(0);
    expect(jobCell(ui, "JOB-10000")?.hasAttribute("data-selected")).toBe(true);
    await act(async () => { far.release(); });
    // The last Ready order, the 49,999th row, at its number: the ring on its last cell, the grid's active cell.
    await waitFor(() => expect(jobCell(ui, "JOB-59998", "action")?.hasAttribute("data-selected")).toBe(true), { timeout: 10_000 });
    expect(ui.row("JOB-59998")!.querySelector('[data-slot="gutterNumber"]')!.textContent).toBe("49999");
    expect(document.getElementById(gridOf(ui).getAttribute("aria-activedescendant")!)).toBe(jobCell(ui, "JOB-59998", "action"));
    // ⌘Home: back to the narrowing's first match, its first cell.
    await act(async () => { fireEvent.keyDown(gridOf(ui), { key: "Home", ctrlKey: true }); });
    await waitFor(() => expect(jobCell(ui, "JOB-10000", "reference")?.hasAttribute("data-selected")).toBe(true), { timeout: 10_000 });
    expect(h.requests("read", ORDERS)).toEqual([]);
});

/**
 * The ring on the last row the lens has read near the top, the stretch past it held on its way: the view brought down
 * to that row — the lens reading on past it, held — and a press on its cell.
 *
 * @returns The hold, and the last Ready order read and the first past it, by their places in the record
 */
async function onTheLastRowRead(ui: Awaited<ReturnType<typeof setup>>) {
    // Where the segments the lens read end: the last row of its pages.
    const end = Math.max(...h.requests("page", ORDERS).map((request) => Number(request.query.get("offset") ?? 0) + Number(request.query.get("limit") ?? 0)));
    const past = h.e3.hold((request) => request.kind === "page" && request.dataset === ORDERS && Number(request.query.get("offset") ?? 0) >= end);
    // Ready is every third order from the first: the last read, and the first past them.
    const last = end - 1 - ((end - 1) % 3);
    const next = end + ((3 - (end % 3)) % 3);
    const frame = ui.main().querySelector<HTMLElement>('[data-virtual-rows="bounded"]')!;
    const pitch = parseFloat(ui.rows()[0]!.style.minHeight);
    // Its row, the (last / 3)-th the lens draws, at the foot of the view.
    await act(async () => { frame.scrollTop = (last / 3 + 1) * pitch - 2000; frame.dispatchEvent(new Event("scroll")); });
    await waitFor(() => expect(ui.row(orderAt(last))).not.toBeNull(), { timeout: 10_000 });
    await settle();
    fireEvent.mouseDown(jobCell(ui, orderAt(last))!, { button: 0 });
    return { past, last, next };
}

test("↓ from the last row the lens has read goes on into the stretch past it once it is read — never stopping at the rows read (#1398, CL10)", async () => {
    const ui = await setup();
    await waitFor(() => expect(ui.ids()[0]).toBe("JOB-10000"));
    await settle();
    const { past, last, next } = await onTheLastRowRead(ui);
    await act(async () => { fireEvent.keyDown(gridOf(ui), { key: "ArrowDown" }); });
    await settle();
    // The stretch past it on its way: the ring where it was.
    expect(jobCell(ui, orderAt(last))?.hasAttribute("data-selected")).toBe(true);
    await act(async () => { past.release(); });
    // Read: the ring on its first Ready order.
    await waitFor(() => expect(jobCell(ui, orderAt(next))?.hasAttribute("data-selected")).toBe(true), { timeout: 10_000 });
    expect(document.getElementById(gridOf(ui).getAttribute("aria-activedescendant")!)).toBe(jobCell(ui, orderAt(next)));
});

test("PageDown from the last row the lens has read crosses into the stretch past it at its edge once it is read — never clamped to the rows read (#1398, CL10)", async () => {
    const ui = await setup();
    await waitFor(() => expect(ui.ids()[0]).toBe("JOB-10000"));
    await settle();
    const { past, last, next } = await onTheLastRowRead(ui);
    await act(async () => { fireEvent.keyDown(gridOf(ui), { key: "PageDown" }); });
    await settle();
    expect(jobCell(ui, orderAt(last))?.hasAttribute("data-selected")).toBe(true);
    await act(async () => { past.release(); });
    await waitFor(() => expect(jobCell(ui, orderAt(next))?.hasAttribute("data-selected")).toBe(true), { timeout: 10_000 });
});

test("the fill handle's square on the last row the lens has read is whole while the stretch past it is read: the part of it past the row falls on that stretch's band, directly under it (east-workspace#1915)", async () => {
    const ui = await setup();
    await waitFor(() => expect(ui.ids()[0]).toBe("JOB-10000"));
    await settle();
    const { past, last } = await onTheLastRowRead(ui);
    fireEvent.mouseUp(window);
    // A few rows further down: the band of the stretch past the row in view under it.
    const frame = ui.main().querySelector<HTMLElement>('[data-virtual-rows="bounded"]')!;
    const pitch = parseFloat(ui.rows()[0]!.style.minHeight);
    await act(async () => { frame.scrollTop += 4 * pitch; frame.dispatchEvent(new Event("scroll")); });
    await settle();
    const row = ui.row(orderAt(last))!;
    const band = ui.main().querySelector<HTMLElement>('[data-slot="band"]');
    expect(band, "the band of the stretch past the row").not.toBeNull();
    expect(offsetOf(band!), "directly under the row").toBe(offsetOf(row) + pitch);
    expect(row.querySelector('[data-slot="fillHandle"]:not([data-spill])'), "the square on the ring's corner").not.toBeNull();
    const feet = [...ui.main().querySelectorAll('[data-slot="fillHandle"][data-spill]')];
    expect(feet).toHaveLength(1);
    expect(feet[0]!.closest('[data-slot="row"], [data-slot="band"]')).toBe(band);
    await act(async () => { past.release(); });
    await settle();
});

test("another narrowing: its matches alone, one after another at their numbers, nothing between them, and the count line its matches", async () => {
    const ui = await setup();
    await waitFor(() => expect(ui.ids()[0]).toBe("JOB-10000"));
    await narrow(QUANTITY_700);
    // Quantity 700 is every 24th order, from the seventh: 2,084 of them.
    await waitFor(() => expect(ui.ids().slice(0, 3)).toEqual(["JOB-10006", "JOB-10030", "JOB-10054"]));
    await settle();
    expect(ui.numbers().slice(0, 3)).toEqual(["7", "31", "55"]);
    expect(ui.hits().every(Boolean)).toBe(true);
    expect(ui.ids()).not.toContain("JOB-10005");
    oneAfterAnother(ui);
    expect(ui.count()).toBe("2,084 matches");
});

/** The orders scheduled: every third, from the second. */
const SCHEDULED: Where = new Map([["status", variant("values", [printString("Scheduled")])]]);

test("a key search finds a row the narrowing hides and names the filter that hides it; a pick of it clears that filter and puts the ring on the row at its number — and another narrowing of the rows starts the search afresh", async () => {
    const ui = await setup();
    await waitFor(() => expect(ui.ids()[0]).toBe("JOB-10000"));
    await narrow(QUANTITY_700);
    await waitFor(() => expect(ui.ids()[0]).toBe("JOB-10006"));
    await settle();
    const search = searchRecords(ui.container);
    await search.type("JOB-10001");
    await waitFor(() => expect(search.box().textContent).toMatch(/1 match/), { timeout: 5_000 });
    // Its quantity is 200: the choice of 700 hides it, and its line names that choice as the rail words it.
    await waitFor(() => expect(search.lines()).toEqual(["JOB-10001 · hidden by Quantity: 700 — picking it clears that filter"]), { timeout: 5_000 });
    fireEvent.keyDown(search.input(), { key: "Enter" });
    // The choice cleared, nothing left narrowing the rows: the record's own rows, the ring on the order at its number,
    // JOB-10000 and JOB-10002 — of other quantities — drawn either side of it.
    await waitFor(() => expect(ui.row("JOB-10001")?.querySelector('[data-slot="cell"][data-selected]') ?? null).not.toBeNull(), { timeout: 10_000 });
    expect(rail().slice.parts[0]!.slice.read().where.size).toBe(0);
    expect(ui.row("JOB-10001")!.querySelector('[data-slot="gutterNumber"]')!.textContent).toBe("2");
    const at = ui.ids().indexOf("JOB-10001");
    expect(ui.ids().slice(at - 1, at + 2)).toEqual(["JOB-10000", "JOB-10001", "JOB-10002"]);
    // It sought the record's own order: the key, as the record's keys sort.
    expect(h.requests("find", ORDERS).some((request) => request.searches.some((s) => "prefix" in s || "key" in s))).toBe(true);
    // The orders ready again: the rows' narrowing moved, and the search starts afresh — no key, no match it stood on —
    // as it did over a narrowed source's own rows (#1345), though the record's rows are the same rows.
    await narrow(READY);
    await waitFor(() => expect(ui.ids().slice(0, 3)).toEqual(["JOB-10000", "JOB-10003", "JOB-10006"]));
    expect(search.input().value).toBe("");
    expect(search.box().textContent).not.toMatch(/\d+ of \d+/);
});

/** A listed order the example's narrowing — the orders ready — hides, as Search Records lists it once e3 has said why. */
const notReady = (key: string) => `${key} · hidden by Status: Ready — picking it clears that filter`;

test("Search Records lists the rows its key finds wherever they are — on screen, far off, and those the narrowing hides, marked by the filter that hides them — and takes the ring to a far one the narrowing holds (#1398, CL10)", async () => {
    const ui = await setup();
    await waitFor(() => expect(ui.ids().slice(0, 3)).toEqual(["JOB-10000", "JOB-10003", "JOB-10006"]));
    await settle();
    const search = searchRecords(ui.container);
    // On screen: the head of the thousand orders it finds, each a line — the ones Ready drawn, the others marked.
    await search.type("JOB-10");
    await waitFor(() => expect(search.box().textContent).toMatch(/1,000 matches/), { timeout: 5_000 });
    await waitFor(() => expect(search.lines().slice(0, 4)).toEqual(["JOB-10000", notReady("JOB-10001"), notReady("JOB-10002"), "JOB-10003"]), { timeout: 5_000 });
    expect(search.lines()).toHaveLength(20);
    // Far off, where the lens has read nothing: its lines all the same.
    await search.clear();
    await search.type("JOB-2");
    await waitFor(() => expect(search.box().textContent).toMatch(/10,000 matches/), { timeout: 5_000 });
    await waitFor(() => expect(search.lines().slice(0, 3)).toEqual([notReady("JOB-20000"), notReady("JOB-20001"), "JOB-20002"]), { timeout: 5_000 });
    // A far one the narrowing holds: the ring lands on it, at its number.
    await search.clear();
    await search.type("JOB-20002");
    await waitFor(() => expect(search.lines()).toEqual(["JOB-20002"]), { timeout: 5_000 });
    fireEvent.keyDown(search.input(), { key: "Enter" });
    await waitFor(() => expect(ui.row("JOB-20002")?.querySelector('[data-slot="cell"][data-selected]') ?? null).not.toBeNull(), { timeout: 10_000 });
    expect(ui.row("JOB-20002")!.querySelector('[data-slot="gutterNumber"]')!.textContent).toBe("10003");
    // Never the record whole.
    expect(h.requests("read", ORDERS)).toEqual([]);
});

test("a pick in Search Records goes to its row's place at once, nothing read for it first: where e3 cannot read the stretch the row lies in, the sheet shows that stretch's failed run there, with its Retry, which reads it again (#854)", async () => {
    const ui = await setup();
    await waitFor(() => expect(ui.ids().slice(0, 3)).toEqual(["JOB-10000", "JOB-10003", "JOB-10006"]));
    await settle();
    // The record's rows from its tenth segment on cannot be read: JOB-50002, Ready, lies there, its 40,003rd row.
    const stop = h.e3.fail((request) => request.kind === "page" && request.dataset === ORDERS && Number(request.query.get("offset") ?? 0) >= 9 * SEGMENT_ROWS);
    const search = searchRecords(ui.container);
    await search.type("JOB-50002");
    await waitFor(() => expect(search.box().textContent).toMatch(/1 match/), { timeout: 5_000 });
    // Its line cannot be read either: Enter picks the first match, as it does with no line highlighted.
    fireEvent.keyDown(search.input(), { key: "Enter" });
    // The view on the failed run the row lies in, which says its rows with a Retry — the runs beside it failed too, each
    // said where it is in view.
    const RUN = "Couldn't read rows 39,280–41,125";
    const failed = () => [...ui.main().querySelectorAll<HTMLElement>('[data-slot="band"][data-band="failed"]')];
    const said = (band: HTMLElement) => band.querySelector("[data-loading-failed-message]")?.textContent;
    await waitFor(() => expect(failed().map(said)).toContain(RUN), { timeout: 10_000 });
    const holding = failed().find((band) => said(band) === RUN)!;
    expect(holding.querySelector("[data-loading-retry]")).not.toBeNull();
    expect(ui.row("JOB-50002")).toBeNull();
    // e3 reads them again: the Retry reads the run, and its rows are drawn where it stood, at their numbers.
    stop();
    fireEvent.click(holding.querySelector("[data-loading-retry]")!);
    await waitFor(() => expect(failed().map(said)).not.toContain(RUN), { timeout: 10_000 });
    await waitFor(() => expect(ui.numbers().map(Number).some((n) => n >= 39_280 && n <= 41_125)).toBe(true), { timeout: 10_000 });
});

/** Where the view rests as the sheet saved it, under its storage key: the row at its top, by its key, and the px into it. */
const restedAt = (): { key: string; offset: number } | undefined => {
    for (const key of Object.keys(localStorage)) {
        if (!key.startsWith(keptName("sheet-lens-test"))) continue;
        const stored = JSON.parse(localStorage.getItem(key)!) as { anchor?: { key: string; offset: number } | null };
        if (stored.anchor !== undefined && stored.anchor !== null) return { key: stored.anchor.key, offset: stored.anchor.offset };
    }
    return undefined;
};
/** The frame the rows scroll in. */
const frameOf = (ui: Awaited<ReturnType<typeof setup>>) => ui.main().querySelector<HTMLElement>('[data-virtual-rows="bounded"]')!;
/** Where a row is drawn among the rows: its virtual row's place. */
const topOf = (ui: Awaited<ReturnType<typeof setup>>, id: string) => Number(/translateY\(([-\d.]+)px\)/.exec((ui.row(id)!.closest<HTMLElement>("[data-index]")!).style.transform)![1]);
/** The view brought to rest with a row at its top, `px` into it. */
async function rest(ui: Awaited<ReturnType<typeof setup>>, id: string, px: number): Promise<void> {
    await act(async () => { frameOf(ui).scrollTop = topOf(ui, id) + px; frameOf(ui).dispatchEvent(new Event("scroll")); });
    await waitFor(() => expect(restedAt()).toEqual({ key: `row:${id}`, offset: px }), { timeout: 5_000 });
    await settle();
}

test("a narrowing keeps the row at the top of the view where it was, by its key — drawn already, or read where it is — when the narrowing holds it, and else starts at the top (#1398, CL8)", async () => {
    const ui = await setup();
    await waitFor(() => expect(ui.ids().slice(0, 3)).toEqual(["JOB-10000", "JOB-10003", "JOB-10006"]));
    await settle();
    // JOB-10054 is Ready and of quantity 700: at the top, 5 px into it.
    await rest(ui, "JOB-10054", 5);
    await narrow(QUANTITY_700);
    await waitFor(() => expect(ui.ids().slice(0, 3)).toEqual(["JOB-10006", "JOB-10030", "JOB-10054"]));
    await settle();
    // Drawn already under the new narrowing: where it was, the px into it kept.
    await waitFor(() => expect(frameOf(ui).scrollTop - topOf(ui, "JOB-10054")).toBe(5), { timeout: 5_000 });
    expect(restedAt()).toEqual({ key: "row:JOB-10054", offset: 5 });
    // Ready again holds it too: it stays where it was, the Ready row after it — of another quantity — drawn below it.
    await narrow(READY);
    await waitFor(() => expect(ui.ids()).toContain("JOB-10057"));
    await settle();
    await waitFor(() => expect(frameOf(ui).scrollTop - topOf(ui, "JOB-10054")).toBe(5), { timeout: 5_000 });
    // Far down, where a new narrowing's lens reads nothing at first: JOB-35014 — Ready, of quantity 700 — sought and put
    // at the top, 7 px into it.
    const search = searchRecords(ui.container);
    await search.type("JOB-35014");
    await waitFor(() => expect(search.lines()).toEqual(["JOB-35014"]), { timeout: 5_000 });
    fireEvent.keyDown(search.input(), { key: "Enter" });
    await waitFor(() => expect(ui.row("JOB-35014")).not.toBeNull(), { timeout: 10_000 });
    await settle();
    await search.clear();
    await rest(ui, "JOB-35014", 7);
    const pages = h.requests("page", ORDERS).length;
    await narrow(QUANTITY_700);
    // The lens reads where the row is, and puts it back where it was.
    await waitFor(() => expect(ui.row("JOB-35014")).not.toBeNull(), { timeout: 10_000 });
    await settle();
    await waitFor(() => expect(frameOf(ui).scrollTop - topOf(ui, "JOB-35014")).toBe(7), { timeout: 5_000 });
    expect(restedAt()).toEqual({ key: "row:JOB-35014", offset: 7 });
    expect(h.requests("page", ORDERS).length).toBeGreaterThan(pages);
    // A narrowing that does not hold it — the orders scheduled — starts at the top.
    await narrow(SCHEDULED);
    await waitFor(() => expect(ui.ids().slice(0, 2)).toEqual(["JOB-10001", "JOB-10004"]));
    await settle();
    await waitFor(() => expect(frameOf(ui).scrollTop).toBe(0));
    expect(h.requests("read", ORDERS)).toEqual([]);
});

test("a narrowing keeps the row at the top of the view where it was when its rows are drawn as a scroll comes to rest: the place the frame rests at in them is never taken for the viewer's", async () => {
    const ui = await setup();
    await waitFor(() => expect(ui.ids().slice(0, 3)).toEqual(["JOB-10000", "JOB-10003", "JOB-10006"]));
    await settle();
    await rest(ui, "JOB-10054", 5);
    await narrow(QUANTITY_700);
    await waitFor(() => expect(ui.ids().slice(0, 3)).toEqual(["JOB-10006", "JOB-10030", "JOB-10054"]));
    await waitFor(() => expect(frameOf(ui).scrollTop - topOf(ui, "JOB-10054")).toBe(5), { timeout: 5_000 });
    await settle();
    // The view scrolled a pixel on and back, and once that scroll has come to rest, Ready again, its rows read already:
    // React draws the two at once, as the act ends.
    const part = rail().slice.parts[0]!.slice;
    await act(async () => {
        for (const px of [1, -1]) {
            frameOf(ui).scrollTop += px;
            frameOf(ui).dispatchEvent(new Event("scroll"));
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
        part.write({ where: READY, preset: none, resolution: none });
    });
    await settle();
    await waitFor(() => expect(ui.row("JOB-10054")).not.toBeNull(), { timeout: 5_000 });
    expect(ui.ids()).toContain("JOB-10057");
    await waitFor(() => expect(frameOf(ui).scrollTop - topOf(ui, "JOB-10054")).toBe(5), { timeout: 5_000 });
    expect(restedAt()).toEqual({ key: "row:JOB-10054", offset: 5 });
});

test("a window landing beside the rows in view draws none of them again: a landing draws only the rows it brings (#1398, CL9)", async () => {
    // The record's own rows, its All tab, read a segment at a time: every segment past the first held on the wire.
    const isLater = (request: E3Request) => request.kind === "page" && request.dataset === ORDERS && Number(request.query.get("offset") ?? 0) > 0;
    const later = h.e3.hold(isLater);
    const ui = await setup();
    fireEvent.mouseDown(ui.tab("all"), { button: 0 });
    await settle();
    await waitFor(() => expect(ui.ids().slice(0, 3)).toEqual(["JOB-10000", "JOB-10001", "JOB-10002"]));
    // Down to the first segment's last whole window — elements 800–999 — the window after it, which the second segment
    // holds, on the wire below them.
    const frame = ui.main().querySelector<HTMLElement>('[data-virtual-rows="bounded"]')!;
    const rowPx = parseFloat(ui.row("JOB-10000")!.style.minHeight);
    await act(async () => { frame.scrollTop = 1000 * rowPx - 2000 + 3 * rowPx; frame.dispatchEvent(new Event("scroll")); });
    await waitFor(() => expect(ui.row("JOB-10999")).not.toBeNull(), { timeout: 10_000 });
    await later.holding;
    await settle();
    expect(ui.row("JOB-11000")).toBeNull();
    const drawn = new Set(ui.rows().map((row) => Number(row.getAttribute("data-row"))));
    const rendered: number[] = [];
    setSheetRowRenderProbe((r, copy) => { if (!copy) rendered.push(r); });
    try {
        const landed = h.e3.answers(isLater);
        await act(async () => { later.release(); });
        // The second segment lands, and the window below the rows in view with it: its rows join below them.
        await waitFor(() => expect(landed.length).toBeGreaterThan(0), { timeout: 10_000 });
        await waitFor(() => expect(ui.row("JOB-11000")).not.toBeNull(), { timeout: 10_000 });
        await settle();
        // None of the rows that were drawn is drawn again: the landing drew only the rows it brought.
        expect(drawn.size).toBeGreaterThan(0);
        expect(rendered.length).toBeGreaterThan(0);
        expect(rendered.filter((r) => drawn.has(r))).toEqual([]);
    } finally {
        setSheetRowRenderProbe(undefined);
    }
});

test("a window landing beside the rows in view draws none of them again with a range of them selected: each holds its share of the selection, and the part of the square past the last row read moves onto the row the landing brings under it (#1398, CL9; east-workspace#1915)", async () => {
    const isLater = (request: E3Request) => request.kind === "page" && request.dataset === ORDERS && Number(request.query.get("offset") ?? 0) > 0;
    const later = h.e3.hold(isLater);
    const ui = await setup();
    fireEvent.mouseDown(ui.tab("all"), { button: 0 });
    await settle();
    await waitFor(() => expect(ui.ids().slice(0, 3)).toEqual(["JOB-10000", "JOB-10001", "JOB-10002"]));
    // Down to the first segment's last rows, the window after them on the wire below.
    const frame = ui.main().querySelector<HTMLElement>('[data-virtual-rows="bounded"]')!;
    const rowPx = parseFloat(ui.row("JOB-10000")!.style.minHeight);
    await act(async () => { frame.scrollTop = 1000 * rowPx - 2000 + 3 * rowPx; frame.dispatchEvent(new Event("scroll")); });
    await waitFor(() => expect(ui.row("JOB-10999")).not.toBeNull(), { timeout: 10_000 });
    await later.holding;
    await settle();
    // A range down the Job column to the last row read: its edge, the square on its corner, and the part of the square
    // past that row on the band of the run under it.
    fireEvent.mouseDown(jobCell(ui, "JOB-10990")!, { button: 0 });
    fireEvent.mouseMove(window, { buttons: 1 });
    fireEvent.mouseEnter(jobCell(ui, "JOB-10999")!);
    fireEvent.mouseUp(window);
    await settle();
    const square = () => ui.main().querySelector('[data-slot="fillHandle"]:not([data-spill])');
    const feet = () => [...ui.main().querySelectorAll('[data-slot="fillHandle"][data-spill]')].map((foot) => foot.closest('[data-slot="row"], [data-slot="band"]'));
    expect(ui.row("JOB-10995")!.querySelector('[data-slot="selectionBox"]'), "the range's edge").not.toBeNull();
    expect(square()?.closest('[data-slot="row"]'), "the square on the range's corner").toBe(ui.row("JOB-10999"));
    expect(feet().map((item) => item?.getAttribute("data-slot")), "its foot on the run's band").toEqual(["band"]);
    expect(ui.row("JOB-11000")).toBeNull();
    const drawn = new Set(ui.rows().map((row) => Number(row.getAttribute("data-row"))));
    const rendered: number[] = [];
    setSheetRowRenderProbe((r, copy) => { if (!copy) rendered.push(r); });
    try {
        const landed = h.e3.answers(isLater);
        await act(async () => { later.release(); });
        await waitFor(() => expect(landed.length).toBeGreaterThan(0), { timeout: 10_000 });
        await waitFor(() => expect(ui.row("JOB-11000")).not.toBeNull(), { timeout: 10_000 });
        await settle();
        // None of the rows that were drawn is drawn again, the range's among them.
        expect(rendered.length).toBeGreaterThan(0);
        expect(rendered.filter((r) => drawn.has(r))).toEqual([]);
        // The square where it was, and its foot on the row the landing brought under it.
        expect(square()?.closest('[data-slot="row"]'), "the square on the range's corner").toBe(ui.row("JOB-10999"));
        expect(feet(), "its foot on the row under it").toEqual([ui.row("JOB-11000")]);
    } finally {
        setSheetRowRenderProbe(undefined);
    }
});

test("a saved view round-trips: + TAB keeps every source's narrowing and nothing else of the lens, and opens it again as it was — its matches at their numbers, the count line theirs", async () => {
    const ui = await setup();
    await waitFor(() => expect(ui.ids()[0]).toBe("JOB-10000"));
    await narrow(QUANTITY_700);
    await waitFor(() => expect(ui.ids().slice(0, 3)).toEqual(["JOB-10006", "JOB-10030", "JOB-10054"]));
    fireEvent.mouseDown(ui.container.querySelector('[data-slot="tabAdd"]')!, { button: 0 });
    await settle();
    expect(ui.tab("view-1").hasAttribute("data-active")).toBe(true);
    await waitFor(() => expect(ui.tab("view-1").querySelector('[data-slot="tabCount"]')?.textContent).toBe("2,084"));
    // What the view keeps, as the page's store holds it: the narrowing by its source's name, and no fold.
    const views = decodeViews(getStore().read(VIEWS_KEY)!);
    expect(views.map((view) => [view.id, view.name, view.folds.size, [...view.narrowing.keys()]])).toEqual([["view-1", "view 1", 0, ["rows"]]]);
    expect(whereEqual(views[0]!.narrowing.get("rows")!.where, QUANTITY_700)).toBe(true);
    // The whole sheet: every order, no lens.
    fireEvent.mouseDown(ui.tab("all"), { button: 0 });
    await settle();
    await waitFor(() => expect(ui.ids().slice(0, 3)).toEqual(["JOB-10000", "JOB-10001", "JOB-10002"]));
    expect(ui.count()).toBeUndefined();
    // The view again: its narrowing comes back, and its rows with it.
    fireEvent.mouseDown(ui.tab("view-1"), { button: 0 });
    await settle();
    await waitFor(() => expect(ui.ids().slice(0, 3)).toEqual(["JOB-10006", "JOB-10030", "JOB-10054"]));
    expect(ui.numbers().slice(0, 3)).toEqual(["7", "31", "55"]);
    expect(ui.count()).toBe("2,084 matches");
    expect(ui.tab("view-1").hasAttribute("data-dirty")).toBe(false);
});

test("the loading line names the stretch the lens reads near the view — never a band it is not reading, far above the view (#1398, CL3)", async () => {
    const ui = await setup();
    await waitFor(() => expect(ui.ids()[0]).toBe("JOB-10000"));
    await settle();
    // The record's end held on its way: scrolled down there, the lens reads its last segments, and waits.
    const end = h.e3.hold((request) => request.kind === "page" && request.dataset === ORDERS && Number(request.query.get("offset") ?? 0) >= 45_000);
    const frame = ui.main().querySelector<HTMLElement>('[data-virtual-rows="bounded"]')!;
    await act(async () => {
        frame.scrollTop = frame.scrollHeight;
        frame.dispatchEvent(new Event("scroll"));
    });
    await end.holding;
    await settle();
    const line = () => ui.container.querySelector('[data-frame-slot="footer"] [data-footer-line] [data-line-text]')?.textContent ?? "";
    // It names the rows read down there — never the record's first, whose segments the lens let go as the view left them.
    await waitFor(() => expect(line()).toMatch(/^Loading rows /));
    const first = Number((/\d[\d,]*/.exec(line())?.[0] ?? "0").replace(/,/g, ""));
    expect(first).toBeGreaterThan(45_000);
    await act(async () => { end.release(); });
    await settle();
});

test("the view sent far over stretches the lens has not read waits for them from the scroll itself — main busy, the footer's line on its reveal clock, before the lens has heard where the view rests or asked a page there — and the line names them once asked, and goes as they land (#1398, CL3)", async () => {
    const ui = await setup();
    await waitFor(() => expect(ui.ids()[0]).toBe("JOB-10000"));
    await settle();
    const footerLine = () => ui.container.querySelector<HTMLElement>('[data-frame-slot="footer"] [data-footer-line]')!;
    const line = () => footerLine().querySelector("[data-line-text]")?.textContent ?? "";
    expect(ui.main().getAttribute("aria-busy")).not.toBe("true");
    // The record's far segments held on their way; the view goes three fifths down the narrowing's matches.
    const far = h.e3.hold((request) => request.kind === "page" && request.dataset === ORDERS && Number(request.query.get("offset") ?? 0) >= 10_000);
    const sent = h.requests("page", ORDERS).length;
    const frame = ui.main().querySelector<HTMLElement>('[data-virtual-rows="bounded"]')!;
    // The scroll and what it draws flushed at once, in one synchronous scope — no timer runs in it, so the view has not
    // dwelt yet and the lens has not heard it.
    act(() => {
        frame.scrollTop = Math.round(frame.scrollHeight * 0.6);
        frame.dispatchEvent(new Event("scroll"));
    });
    // The scroll's own report: the view over the band of the stretch there, no page of it asked yet — it waits for it
    // already, main busy and the line's clock running from here, never once the lens has heard the view at rest.
    expect(ui.main().querySelector('[data-slot="band"][data-band="reading"]')).not.toBeNull();
    expect(h.requests("page", ORDERS).slice(sent)).toEqual([]);
    expect(ui.main().getAttribute("aria-busy")).toBe("true");
    // At rest: the lens reads there, and the line names the rows it reads.
    await far.holding;
    await settle();
    expect(ui.main().getAttribute("aria-busy")).toBe("true");
    await waitFor(() => expect(line()).toMatch(/^Loading rows \d/));
    const first = Number((/\d[\d,]*/.exec(line())?.[0] ?? "0").replace(/,/g, ""));
    expect(first).toBeGreaterThan(10_000);
    // Landed: their rows drawn, the line idle and main no longer busy.
    await act(async () => { far.release(); });
    await settle();
    await waitFor(() => expect(footerLine().hasAttribute("data-idle")).toBe(true), { timeout: 10_000 });
    expect(ui.rows().length).toBeGreaterThan(0);
    expect(ui.main().getAttribute("aria-busy")).not.toBe("true");
});

/** Where the app keeps the word its Reference column's detail begins with. */
const NOTE = "sheet-lens-note";

/**
 * The work orders ready, each reference's detail beginning with a word the app's State holds — read as its block is
 * evaluated, so a write to it reads every row another way.
 */
const notedOrders = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const record = $.let(Record.bind(ex.indexedWorkOrders));
    const slice = $.let(Slice.bindRecords("test.lens.noted", {
        rows: {
            source: Data.bindPaged(ex.indexedWorkOrders, { indexes: ["by_status_due", "by_due", "by_job", "by_quantity", "by_urgent", "by_tag"] }),
            fields: { status: { label: "Status", hints: ["Ready", "Scheduled", "Done"] } }, initial: { status: ["Ready"] },
        },
    }));
    const note = $.let(State.bind([StringType], NOTE, "ref"));
    const word = $.let(note.read());
    return Sheet({
        name: "notedOrders", slice: { slice },
        columns: {
            reference: Sheet.column.text(ex.IndexedWork, { header: "Reference", detail: (order) => East.str`${word} ${order.reference}` }),
            job: Sheet.column.text(ex.IndexedWork, { header: "Job" }),
        },
        record, edits: { insertRows: false },
    });
}))) };

/** The app changes the word. */
const renote = East.function([StringType], NullType, ($, to) => {
    const note = $.const(State.bind([StringType], NOTE, "ref"));
    $(note.write(to));
}).toIR().compile(StateImpl);

test("the narrowing's rows read another way while they are read again stand in, retained, until they land: the app's block evaluated again takes no row off the sheet, and the rows of the last reading take no gesture (#1599)", async () => {
    const ui = await h.mount(notedOrders, { storageKey: "sheet-lens-noted" });
    const main = () => ui.container.querySelector<HTMLElement>('[data-frame-slot="main"]')!;
    const ids = () => [...main().querySelectorAll<HTMLElement>('[data-slot="row"][data-row-id]')].map((row) => row.dataset["rowId"]);
    const grid = () => main().querySelector<HTMLElement>('[role="grid"]')!;
    const said = (id: string) => main().querySelector<HTMLElement>(`[data-slot="row"][data-row-id="${id}"] [data-key="reference"]`)?.getAttribute("title");
    await waitFor(() => expect(ids().slice(0, 3)).toEqual(["JOB-10000", "JOB-10003", "JOB-10006"]));
    await settle();
    const shown = ids();
    expect(said("JOB-10000")).toContain("ref ");
    // Another session changes an order at the record's end — a field the narrowing chooses nothing on.
    const before = await h.read(ex.indexedWorkOrders);
    const next = new Map(before);
    const last = before.get("JOB-59999")!;
    next.set("JOB-59999", { ...last, quantity: last.quantity + 100n });
    // The rows are read again at its revision, and held on their way.
    const held = h.e3.hold((request) => request.dataset === ORDERS && request.kind === "page");
    try {
        await h.patch(ex.indexedWorkOrders, next);
        await waitFor(() => expect(held.held, "the lens reads its rows again").toBeGreaterThan(0), { timeout: 10_000 });
        await settle();
        // The last layout stands in, live: the same rows, read again.
        expect(ids()).toEqual(shown);
        expect(grid().getAttribute("aria-disabled")).toBeNull();
        // The app's word changes meanwhile: every row is read another way, and none has landed so.
        await act(async () => { renote("order"); });
        await settle();
        // The rows stand as the last reading drew them — retained, until they are read again.
        expect(ids()).toEqual(shown);
        expect(said("JOB-10000")).toContain("ref ");
        expect(grid().getAttribute("aria-disabled")).toBe("true");
    } finally {
        await act(async () => { held.release(); });
    }
    await settle();
    // Read again: the same rows, the new way, and live.
    await waitFor(() => expect(said("JOB-10000")).toContain("order "), { timeout: 10_000 });
    expect(ids()).toEqual(shown);
    expect(grid().getAttribute("aria-disabled")).toBeNull();
});
