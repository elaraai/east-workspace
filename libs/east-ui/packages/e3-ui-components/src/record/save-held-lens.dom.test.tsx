/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The Record far down a narrowing through a Save whose placement comes back
 * late — the check every builder runs (`shared/save-held.test-utils.ts`), over
 * the example's 50,000 work orders on e3 itself, the rail's `rows` source
 * narrowing them to the orders not urgent through an index on one field. Such
 * an index lists its rows in the record's own order, so the new revision's
 * placement reaches a view far down the record last: its first window places
 * the record's first rows alone. The Record draws a narrowed source as the
 * Sheet's lens does, in the Sheet's own session: every order the view drew
 * stays drawn, the one saved as typed, from the press of Save until the
 * placement has reached the view and its segments are read again.
 */

import { afterEach, beforeEach, expect, test } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";
import { East } from "@elaraai/east";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Record } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/sheet/sheet-records";
import type { E3Request } from "../e3-web.test-utils.js";
import { savedThroughReload } from "../shared/save-held.test-utils.js";
import { frameScrolls } from "../sheet/frame.test-utils.js";
import { act, settle, sheetHarness } from "../sheet/frame/harness.test-utils.js";
// The Record is an extension: its renderer registers as it loads.
import "./index.js";

const h = sheetHarness({ modules: { "sheet/sheet-records": ex }, frame: 2000 });
/** The work orders' record, as its dataset's requests name it. */
const ORDERS = `records.${ex.indexedWorkOrders.name}`;
let restoreScroll = () => {};
beforeEach(() => { restoreScroll = frameScrolls(); });
afterEach(() => { restoreScroll(); });

/**
 * Every read the Record makes of the orders to draw them: where the narrowing's rows sit (`place`), its segments' pages
 * — all but a one-row page, a Save's own read of a row by its key — and which of their rows the narrowing holds (`within`).
 */
const reads = (request: E3Request) => request.dataset === ORDERS
    && (request.kind === "place" || request.kind === "within" || (request.kind === "page" && request.query.get("limit") !== "1"));
/** The placement, whose windows land one after another. */
const placements = (request: E3Request) => request.dataset === ORDERS && request.kind === "place";

/** The orders not urgent, four in five of the record's 50,000, through the index on that field alone. */
const notUrgent = East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const orders = $.let(Record.bind(ex.indexedWorkOrders));
    const slice = $.let(Slice.bindRecords("test.record.save.far", {
        rows: {
            source: Data.bindPaged(ex.indexedWorkOrders, { indexes: ["by_urgent"] }),
            label: "Orders",
            fields: { urgent: { label: "Urgent" } }, initial: { urgent: [false] },
        },
    }));
    return Record({
        record: orders,
        slice: { slice },
        title: "Work orders",
        noun: { singular: "order", plural: "orders" },
        columns: {
            reference: Record.column.title(ex.IndexedWork, { header: "Reference" }),
            job: Record.column.text(ex.IndexedWork, { header: "Job" }),
        },
        edits: { insertRows: false },
        name: "notUrgentOrders",
    });
})));

test("a Save made far down a narrowed Record takes no order out of the view: every order drawn there stays drawn, the one saved as typed, while the new revision's placement has not reached the view — its first window landed, its later windows landing last", async () => {
    const { container: c } = await h.mount({ fn: notUrgent }, { storageKey: "record-lens-save-far" });
    const drawn = () => [...c.querySelectorAll<HTMLElement>('[data-record] [data-slot="row"][data-row-id]')];
    const row = (id: string) => drawn().find((el) => el.dataset["rowId"] === id);
    const job = (id: string) => row(id)?.querySelector<HTMLElement>('[data-slot="cell"][data-key="job"]');
    await waitFor(() => expect(row("JOB-10001")).toBeDefined(), { timeout: 20_000 });
    await settle();
    expect(h.requests("place", ORDERS).length, "the narrowing's rows are placed: the lens draws them").toBeGreaterThan(0);
    // Nine tenths down the narrowing's 40,000 orders: past every segment the first window of a placement places.
    const frame = c.querySelector<HTMLElement>('[data-record] [data-virtual-rows="bounded"]')!;
    await act(async () => { frame.scrollTop = Math.round(frame.scrollHeight * 0.9); frame.dispatchEvent(new Event("scroll")); });
    await waitFor(() => expect(drawn().length, "the orders there are drawn").toBeGreaterThan(3), { timeout: 10_000 });
    await settle();
    const there = drawn().map((el) => el.dataset["rowId"]!);
    expect(there, "the view is far from the record's first orders").not.toContain("JOB-10001");
    /** Every order the view drew, and each one's job as its cell says it: an order taken off the grid reads `null`. */
    const look = () => there.map((id) => [id, job(id)?.textContent ?? null]);
    // The order in the middle of them is given another job, as a person types it: the cell pressed, a key, the word, ⇥.
    const saved = there[Math.floor(there.length / 2)]!;
    fireEvent.mouseDown(job(saved)!, { button: 0 });
    fireEvent.click(job(saved)!);
    await settle();
    fireEvent.keyDown(c.querySelector<HTMLElement>('[data-record] [role="grid"]')!, { key: "R" });
    await settle();
    const input = await waitFor(() => {
        const open = job(saved)!.querySelector<HTMLInputElement>('[data-slot="editorInput"]');
        expect(open).not.toBeNull();
        return open!;
    });
    fireEvent.input(input, { target: { value: "Repack" } });
    await settle();
    fireEvent.keyDown(input, { key: "Tab" });
    await settle();
    expect(look().find(([id]) => id === saved)).toEqual([saved, "Repack"]);
    await savedThroughReload({ e3: h.e3, container: c, reads, late: placements, look });
    expect((await h.read(ex.indexedWorkOrders)).get(saved)?.job).toBe("Repack");
});
