/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The lock on a Sheet's rows (east-workspace#2063), over composite records on
 * e3 itself, read whole and a page at a time, and in each form a Sheet names
 * its record in: a row loads write says why it is locked as the pointer rests
 * on it, and takes no gesture — typed, pasted, deleted alone or among others —
 * each saying why; and a group loads write takes no line dropped into it, the
 * ghost saying why.
 */

import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { fireEvent } from "@testing-library/react";
import { ArrayType, DictType, East, StringType, StructType, variant, type ValueTypeOf } from "@elaraai/east";
import e3 from "@elaraai/e3";
import { layOut, pointAt } from "@elaraai/east-ui-components/testing";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Record, Sheet } from "@elaraai/e3-ui/internal";
import { act, e3Harness, settle, slot, type Example } from "../e3-web-mount.test-utils.js";
import { LEFT_ONE, LOADED_REASON, LOCK_JOB_KEY, LOCK_JOB_TITLE, LockJob, dragCaption, heldLocked, lockFeed, lockJobs, type Whose } from "../shared/lock.test-utils.js";
import { boundFrame } from "./frame.test-utils.js";
import "./frame/index.js";

const Step = StructType({ task: StringType });
const Batch = StructType({ name: StringType, steps: ArrayType(Step) });
const Batches = DictType(StringType, Batch);
const batchFeed = e3.input("sheet_lock_batches_feed", Batches, variant("value", new Map([["E", { name: "Loaded batch", steps: [{ task: "Loaded step" }] }]])));
/** Batches of steps: one loads write, and one of one's own. */
const batches = e3.recordComposite("sheet_lock_batches", Batch, {
    sources: (source) => ({ erp: source.loadDiff(StringType, batchFeed, East.function([Batches], Batches, (_$, rows) => rows)), own: source.mutations(StringType) }),
    initial: { own: new Map<string, ValueTypeOf<typeof Batch>>([["O", { name: "Own batch", steps: [{ task: "First step" }, { task: "Second step" }] }]]) },
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

const h = e3Harness({ "sheet/lock": { lockFeed, lockJobs, batchFeed, batches } }, { measure: false });
let restore: () => void;
beforeEach(() => { restore = boundFrame(600); });
afterEach(() => { restore(); });

const columns = { title: Sheet.column.text(LockJob, { header: "Title" }), press: Sheet.column.text(LockJob, { header: "Press" }) };
/** The jobs' Sheet, in each form that names its record. */
const FORMS: { readonly [name: string]: Example } = {
    "a record read whole": { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const jobs = $.let(Record.bind(lockJobs));
        return Sheet({ record: jobs, name: "lock-whole", columns, inspector: true });
    }))) },
    "a record read a page at a time": { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const jobs = $.let(Record.bind(lockJobs));
        const pages = $.let(Data.bindPaged(lockJobs));
        return Sheet({ record: jobs, window: pages, name: "lock-paged", columns, inspector: true });
    }))) },
    "its rows as `data`, saved by `Record.onApply`": { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const jobs = $.let(Record.bind(lockJobs));
        const pages = $.let(Data.bindPaged(lockJobs));
        // `data`'s props name a record keyed by String; a composite's keys, each a variant of its source, are read as well.
        return Sheet({ data: pages as never, name: "lock-data", columns, onApply: Record.onApply(jobs) as never, edits: { insertRows: false }, inspector: true });
    }))) },
};
const grouped: Example = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const rows = $.let(Record.bind(batches));
    return Sheet({
        record: rows, name: "lock-grouped", columns: { task: Sheet.column.text(Step, { header: "Step" }) }, library: [Sheet.library.rows()],
        group: Sheet.group(Batch, "steps", { title: "name", noun: { singular: "batch", plural: "batches" } }), inspector: true,
    });
}))) };

/** A row, by its key; a line, by its step. */
const rowOf = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-slot="row"][data-row-id=${JSON.stringify(id)}]`)!;
const lineOf = (c: HTMLElement, task: string) => [...c.querySelectorAll<HTMLElement>('[data-slot="row"][data-line]')].find((row) => row.textContent?.includes(task))!;
const titleOf = (c: HTMLElement, whose: Whose) => rowOf(c, LOCK_JOB_KEY[whose]).querySelector('[data-key="title"]')!;
const card = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-sheet-card]')!;
const footer = (c: HTMLElement) => c.querySelector('[data-slot="footerMessage"]')?.textContent ?? "";
/** Presses a cell, and with Shift the range up to it. */
async function press(cell: Element, shiftKey = false) {
    await act(async () => { fireEvent.mouseDown(cell, { button: 0, shiftKey }); });
    await settle();
}

describe("a Sheet's rows of a source loads write", () => {
    for (const [form, surface] of Object.entries(FORMS)) test(`say they are locked and take no gesture, each saying why; one's own take every one — ${form}`, async () => {
        const { container: c } = await h.mount(surface, { storageKey: `sheet-lock-${form}` });
        await settle();
        expect([rowOf(c, LOCK_JOB_KEY.loaded).title, rowOf(c, LOCK_JOB_KEY.own).title]).toEqual([LOADED_REASON, ""]);
        await heldLocked({
            container: c, mark: (whose) => rowOf(c, LOCK_JOB_KEY[whose]),
            gestures: {
                edit: async (whose) => {
                    await press(titleOf(c, whose));
                    const title = [...slot(c, "end").querySelectorAll<HTMLInputElement>("input")].find((input) => input.value === LOCK_JOB_TITLE[whose]);
                    if (title === undefined || title.readOnly || title.disabled) return c.querySelector("[data-inspector-lock]")?.getAttribute("aria-label") ?? "";
                    await act(async () => { fireEvent.change(title, { target: { value: "Renamed" } }); fireEvent.blur(title); });
                    return "";
                },
                clear: async (whose) => {
                    await press(titleOf(c, whose));
                    await act(async () => { fireEvent.keyDown(card(c), { key: "Delete" }); });
                    await settle();
                    return footer(c);
                },
                paste: async (whose) => {
                    await press(titleOf(c, whose));
                    await act(async () => { fireEvent.paste(card(c), { clipboardData: { getData: () => "Pasted" } }); });
                    await settle();
                    return footer(c);
                },
            },
        });
    });

    test("a Delete of rows says how many it left and why, and one of locked rows alone why", async () => {
        const { container: c } = await h.mount(FORMS["a record read whole"]!, { storageKey: "sheet-lock-bulk" });
        await settle();
        const remove = async (...ids: readonly string[]) => {
            for (const [i, id] of ids.entries()) await press(rowOf(c, id).querySelector('[data-slot="gutter"]')!, i > 0);
            await act(async () => { fireEvent.keyDown(card(c), { key: "Backspace" }); });
            await settle();
        };
        await remove(LOCK_JOB_KEY.loaded);
        expect([footer(c), rowOf(c, LOCK_JOB_KEY.loaded) !== null]).toEqual([LOADED_REASON, true]);
        await remove(LOCK_JOB_KEY.loaded, LOCK_JOB_KEY.own);
        expect([footer(c), rowOf(c, LOCK_JOB_KEY.loaded) !== null, rowOf(c, LOCK_JOB_KEY.own)]).toEqual([`Deleted 1 row · ${LEFT_ONE}`, true, null]);
    });

    test("a Delete of lines says how many of a group loads write it left and why, and one of its band and lines alone why", async () => {
        const { container: c } = await h.mount(grouped, { storageKey: "sheet-lock-bulk-lines" });
        await settle();
        const remove = async (...rows: readonly HTMLElement[]) => {
            for (const [i, row] of rows.entries()) await press(row.querySelector('[data-slot="gutter"]')!, i > 0);
            await act(async () => { fireEvent.keyDown(card(c), { key: "Backspace" }); });
            await settle();
        };
        await remove(lineOf(c, "Loaded step"));
        expect([footer(c), lineOf(c, "Loaded step") !== undefined]).toEqual([LOADED_REASON, true]);
        // The range runs over the band of one's own batch, which holds lines still, and so stays.
        await remove(lineOf(c, "Loaded step"), lineOf(c, "First step"));
        expect([footer(c), lineOf(c, "First step"), lineOf(c, "Loaded step") !== undefined, lineOf(c, "Second step") !== undefined])
            .toEqual([`Deleted 1 line · ${LEFT_ONE}`, undefined, true, true]);
    });

    test("a group of them takes no line dropped into it, and the ghost says why; one's own takes its own back", async () => {
        const { container: c } = await h.mount(grouped, { storageKey: "sheet-lock-grouped", drag: true });
        await settle();
        const carry = (from: string, to: string) => {
            pointAt(null);
            act(() => { fireEvent.pointerDown(lineOf(c, from).querySelector('[data-slot="rowGrip"]')!, { pointerId: 1, pointerType: "mouse", button: 0, clientX: 0, clientY: 0 }); });
            act(() => { fireEvent.pointerMove(document, { pointerId: 1, pointerType: "mouse", clientX: 0, clientY: 6 }); });
            layOut(new Map([[lineOf(c, to), { left: 0, top: 100, width: 900, height: 40 }]]));
            act(() => { fireEvent.pointerMove(document, { pointerId: 1, pointerType: "mouse", clientX: 400, clientY: 135 }); });
        };
        const drop = async () => {
            act(() => { fireEvent.pointerUp(document, { pointerId: 1, pointerType: "mouse", clientX: 400, clientY: 135 }); });
            await settle();
        };
        const drafted = () => c.querySelectorAll('[data-slot="row"][data-draft]').length;
        expect(lineOf(c, "Loaded step").querySelector('[data-slot="rowGrip"]')).toBeNull();
        carry("First step", "Loaded step");
        expect(dragCaption()).toBe(`refused: ${LOADED_REASON}`);
        await drop();
        expect(drafted()).toBe(0);
        carry("First step", "Second step");
        expect(dragCaption()).toBe("after line 2 of Own batch");
        await drop();
        expect(drafted()).toBeGreaterThan(0);
    });
});
