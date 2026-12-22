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
 * ghost saying why. Such a row names its source in its first cell, a group on
 * its band alone, never again on its lines, and an edit tried on one of its
 * cells says why at the cell; its Details say the same, with no padlock
 * (east-workspace#2079). Where the Sheet names such a row by its key, it is
 * the key inside its source, which the tag says.
 */

import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { fireEvent, within } from "@testing-library/react";
import { ArrayType, DictType, East, StringType, StructType, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import e3 from "@elaraai/e3";
import { clearRefusedEdit } from "@elaraai/east-ui-components/internal";
import { layOut, pointAt } from "@elaraai/east-ui-components/testing";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Record, Sheet } from "@elaraai/e3-ui/internal";
import { act, e3Harness, settle, slot, type Example } from "../e3-web-mount.test-utils.js";
import { LEFT_ONE, LOADED, LOADED_REASON, LOCK_JOB_KEY, LOCK_JOB_TITLE, LockJob, dragCaption, heldLocked, lockFeed, lockJobs, refusedAt, type Whose } from "../shared/lock.test-utils.js";
import { boundFrame, touchFrame } from "./frame.test-utils.js";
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

/** The source of a batch longer than the frame, whose band sticks under the header as its steps scroll. */
const longFeed = e3.input("sheet_lock_long_feed", Batches, variant("value", new Map([["L", { name: "Long batch", steps: Array.from({ length: 40 }, (_, i) => ({ task: `Long step ${i + 1}` })) }]])));
const longBatches = e3.recordComposite("sheet_lock_long_batches", Batch, {
    sources: (source) => ({ erp: source.loadDiff(StringType, longFeed, East.function([Batches], Batches, (_$, rows) => rows)), own: source.mutations(StringType) }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

const h = e3Harness({ "sheet/lock": { lockFeed, lockJobs, batchFeed, batches, longFeed, longBatches } }, { measure: false });
let restore: () => void;
beforeEach(() => { restore = boundFrame(600); });
afterEach(() => { clearRefusedEdit(); restore(); });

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
/** What the app's own rule says of the row it locks. */
const APP_REASON = "Being checked";
/** The jobs, read only; and with one's own job locked by the app's own rule. */
const readOnly: Example = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const jobs = $.let(Record.bind(lockJobs));
    return Sheet({ record: jobs, name: "lock-read-only", columns, readOnly: true });
}))) };
const appLocked: Example = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const jobs = $.let(Record.bind(lockJobs));
    return Sheet({ record: jobs, name: "lock-app", columns, locked: (row) => East.equal(row.title, LOCK_JOB_TITLE.own).ifElse((_$2) => some(APP_REASON), (_$2) => none), inspector: true });
}))) };
/** One's own job owned upstream: the one row whose Details carry a padlock. */
const ownedJob: Example = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const jobs = $.let(Record.bind(lockJobs));
    return Sheet({ record: jobs, name: "lock-owned", columns, owned: (row) => East.equal(row.title, LOCK_JOB_TITLE.own), inspector: true });
}))) };
/** The batches, each a group of its steps; and one longer than the frame. */
const steps = { task: Sheet.column.text(Step, { header: "Step" }) };
const byBatch = Sheet.group(Batch, "steps", { title: "name", noun: { singular: "batch", plural: "batches" } });
const grouped: Example = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const rows = $.let(Record.bind(batches));
    return Sheet({ record: rows, name: "lock-grouped", columns: steps, library: [Sheet.library.rows()], group: byBatch, inspector: true });
}))) };
const longGrouped: Example = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const rows = $.let(Record.bind(longBatches));
    return Sheet({ record: rows, name: "lock-long", columns: steps, group: byBatch });
}))) };

/** A row, by its key; a line, by its step. */
const rowOf = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-slot="row"][data-row-id=${JSON.stringify(id)}]`)!;
const lineOf = (c: HTMLElement, task: string) => [...c.querySelectorAll<HTMLElement>('[data-slot="row"][data-line]')].find((row) => row.textContent?.includes(task))!;
const titleOf = (c: HTMLElement, whose: Whose) => rowOf(c, LOCK_JOB_KEY[whose]).querySelector('[data-key="title"]')!;
const card = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-sheet-card]')!;
/** What a row's tags read, and which part of the row holds each: its cell's column, or a band's line. */
const tagsOf = (row: Element) => [...row.querySelectorAll('[data-slot="sourceTag"]')].map((tag) => {
    const part = tag.closest('[data-slot="cell"], [data-slot="groupSummary"]')!;
    return [tag.textContent, part.getAttribute("data-key") ?? part.getAttribute("data-slot")];
});
/** What a cell draws before its tag, and whether anything of the cell's own is drawn after it. */
const beside = (cell: Element) => {
    const room = cell.querySelector('[data-slot="tagRoom"]')!;
    return [room.previousElementSibling?.textContent, room.nextElementSibling];
};
/** Details' notice that the row takes no edit, and its padlock. */
const notice = (c: HTMLElement) => c.querySelector("[data-inspector-locked]")?.textContent ?? undefined;
const padlock = (c: HTMLElement) => c.querySelector("[data-inspector-lock]");
const LOCK_NOTICE = `${LOADED_REASON}It can't be moved, changed or deleted.`;
/** What Details' head names its row by; and, on a phone, the line over it. */
const headOf = (c: Element) => c.querySelector("[data-inspector-id]")?.textContent;
const eyebrowOf = (c: Element) => c.querySelector("[data-inspector-what]")?.textContent;
/** Opens the inspector's Issues, and reads where each is. */
async function issuesOf(c: HTMLElement) {
    await act(async () => { fireEvent.click(within(slot(c, "end")).getByRole("tab", { name: /^Issues/ })); });
    await settle();
    return [...slot(c, "end").querySelectorAll("[data-inspector-issue]")].map((issue) => issue.firstElementChild?.textContent);
}
const footer = (c: HTMLElement) => c.querySelector('[data-slot="footerMessage"]')?.textContent ?? "";
/** Presses a cell, and with Shift the range up to it. */
async function press(cell: Element, shiftKey = false) {
    await act(async () => { fireEvent.mouseDown(cell, { button: 0, shiftKey }); });
    await settle();
}

/** The frame's rows where a browser would lay them under its header as it scrolls: what sticks is found by where they lie. */
function rowsUnderHeader(): () => void {
    const HEADER_PX = 40;
    const measured = Element.prototype.getBoundingClientRect;
    const box = (top: number, height: number) => ({ x: 0, y: top, top, left: 0, right: 1024, bottom: top + height, width: 1024, height, toJSON: () => ({}) }) as DOMRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
        if (this instanceof HTMLElement && this.dataset["slot"] === "virtualRow") {
            const offset = Number(/translateY\((-?[\d.]+)px\)/.exec(this.style.transform)?.[1] ?? 0);
            return box(HEADER_PX + offset - (this.closest('[data-virtual-rows="bounded"]')?.scrollTop ?? 0), measured.call(this).height);
        }
        return this.querySelector(':scope > [data-slot="header"]') !== null ? box(0, HEADER_PX) : measured.call(this);
    };
    return () => { Element.prototype.getBoundingClientRect = measured; };
}
/** Presses a key on the grid. */
async function key(c: HTMLElement, name: string) {
    await act(async () => { fireEvent.keyDown(card(c), { key: name }); });
    await settle();
}
/** Each gesture that opens a title's editor, the ring on it. */
const OPENS: { readonly [gesture: string]: (c: HTMLElement, cell: Element) => Promise<void> } = {
    "a letter": (c) => key(c, "R"),
    F2: (c) => key(c, "F2"),
    Enter: (c) => key(c, "Enter"),
    "a double click": async (_c, cell) => {
        await act(async () => { fireEvent.doubleClick(cell); });
        await settle();
    },
};
/** Opens a title's editor and writes in it; where none opens, what the footer says of it. */
const editing = (c: HTMLElement, open: (c: HTMLElement, cell: Element) => Promise<void>) => async (whose: Whose): Promise<string> => {
    await press(titleOf(c, whose));
    await open(c, titleOf(c, whose));
    const input = titleOf(c, whose).querySelector<HTMLInputElement>('[data-slot="editorInput"]');
    if (input === null) return footer(c);
    await act(async () => { fireEvent.change(input, { target: { value: "Renamed" } }); fireEvent.keyDown(input, { key: "Enter" }); });
    await settle();
    return "";
};

describe("a Sheet's rows of a source loads write", () => {
    for (const [form, surface] of Object.entries(FORMS)) test(`say they are locked and take no gesture, each saying why; one's own take every one — ${form}`, async () => {
        const { container: c } = await h.mount(surface, { storageKey: `sheet-lock-${form}` });
        await settle();
        expect([rowOf(c, LOCK_JOB_KEY.loaded).title, rowOf(c, LOCK_JOB_KEY.own).title]).toEqual([LOADED_REASON, ""]);
        await heldLocked({
            container: c, mark: (whose) => rowOf(c, LOCK_JOB_KEY[whose]), atRow: [...Object.keys(OPENS), "clear", "backspace"],
            gestures: {
                ...Object.fromEntries(Object.entries(OPENS).map(([gesture, open]) => [gesture, editing(c, open)])),
                edit: async (whose) => {
                    await press(titleOf(c, whose));
                    const title = [...slot(c, "end").querySelectorAll<HTMLInputElement>("input")].find((input) => input.value === LOCK_JOB_TITLE[whose]);
                    if (title === undefined || title.readOnly || title.disabled) return notice(c) ?? "";
                    await act(async () => { fireEvent.change(title, { target: { value: "Renamed" } }); fireEvent.blur(title); });
                    return "";
                },
                clear: async (whose) => {
                    await press(titleOf(c, whose));
                    await act(async () => { fireEvent.keyDown(card(c), { key: "Delete" }); });
                    await settle();
                    return footer(c);
                },
                backspace: async (whose) => {
                    await press(titleOf(c, whose));
                    await key(c, "Backspace");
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

    test("name their source in their first cell, after what it holds; its other cells, one's own rows and the blank ones name none", async () => {
        const { container: c } = await h.mount(FORMS["a record read whole"]!, { storageKey: "sheet-lock-tags" });
        await settle();
        expect([tagsOf(rowOf(c, LOCK_JOB_KEY.loaded)), tagsOf(rowOf(c, LOCK_JOB_KEY.own))]).toEqual([[[LOADED, "title"]], []]);
        expect(c.querySelectorAll('[data-slot="sourceTag"]')).toHaveLength(1);
        expect(beside(titleOf(c, "loaded"))).toEqual([LOCK_JOB_TITLE.loaded, null]);
    });

    test("an edit is refused at the cell it was tried on, which a press alone only selects; the next cell's refusal takes its place", async () => {
        const { container: c } = await h.mount(FORMS["a record read whole"]!, { storageKey: "sheet-lock-cell" });
        await settle();
        const cell = (name: string) => rowOf(c, LOCK_JOB_KEY.loaded).querySelector(`[data-key="${name}"]`)!;
        const said = footer(c);
        await press(cell("title"));
        await act(async () => { fireEvent.mouseUp(cell("title"), { button: 0 }); });
        await settle();
        expect([refusedAt(rowOf(c, LOCK_JOB_KEY.loaded)), footer(c)]).toEqual([undefined, said]);
        await key(c, "R");
        // The keyboard stays on the grid: the next key is the sheet's.
        expect([[cell("title"), cell("press")].map((el) => el.hasAttribute("data-edit-refused")), document.activeElement]).toEqual([[true, false], card(c)]);
        await press(cell("press"));
        await key(c, "F2");
        expect([cell("title"), cell("press")].map((el) => el.hasAttribute("data-edit-refused"))).toEqual([false, true]);
        expect(document.querySelectorAll("[data-edit-refusal]")).toHaveLength(1);
        expect(c.querySelector('[data-slot="editorInput"]')).toBeNull();
    });

    test("on a sheet read only they name their source, and an edit tried on one says nothing: no row there takes one", async () => {
        const { container: c } = await h.mount(readOnly, { storageKey: "sheet-lock-read-only" });
        await settle();
        expect(tagsOf(rowOf(c, LOCK_JOB_KEY.loaded))).toEqual([[LOADED, "title"]]);
        const said = footer(c);
        await press(titleOf(c, "loaded"));
        for (const open of Object.values(OPENS)) await open(c, titleOf(c, "loaded"));
        for (const name of ["Delete", "Backspace"]) await key(c, name);
        expect([refusedAt(rowOf(c, LOCK_JOB_KEY.loaded)), document.querySelector("[data-edit-refusal]"), footer(c)]).toEqual([undefined, null, said]);
    });

    test("one the app's own rule locks names no source, and says the rule's words at the cell and in its Details", async () => {
        const { container: c } = await h.mount(appLocked, { storageKey: "sheet-lock-app" });
        await settle();
        const own = () => rowOf(c, LOCK_JOB_KEY.own);
        expect([own().hasAttribute("data-locked"), tagsOf(own()), tagsOf(rowOf(c, LOCK_JOB_KEY.loaded))]).toEqual([true, [], [[LOADED, "title"]]]);
        await press(titleOf(c, "own"));
        await key(c, "R");
        expect([refusedAt(own()), notice(c), padlock(c)]).toEqual([APP_REASON, `${APP_REASON}It can't be moved, changed or deleted.`, null]);
    });

    test("their Details say why they take no edit, with no padlock; one's own say nothing, and a row owned upstream keeps its padlock", async () => {
        const { container: c, unmount } = await h.mount(FORMS["a record read whole"]!, { storageKey: "sheet-lock-details" });
        await settle();
        await press(titleOf(c, "loaded"));
        expect([notice(c), padlock(c)]).toEqual([LOCK_NOTICE, null]);
        await press(titleOf(c, "own"));
        expect([notice(c), padlock(c)]).toEqual([undefined, null]);
        unmount();
        const { container: owned } = await h.mount(ownedJob, { storageKey: "sheet-lock-owned" });
        await settle();
        await press(titleOf(owned, "own"));
        expect([notice(owned), padlock(owned) !== null, tagsOf(rowOf(owned, LOCK_JOB_KEY.own))]).toEqual([undefined, true, []]);
        await press(titleOf(owned, "loaded"));
        expect([notice(owned), padlock(owned)]).toEqual([LOCK_NOTICE, null]);
    });

    test("their key is drawn inside its source, by Details' head and by an issue of one with no title left, and tells the row apart whole", async () => {
        const { container: c } = await h.mount(FORMS["a record read whole"]!, { storageKey: "sheet-lock-keys" });
        await settle();
        await press(titleOf(c, "loaded"));
        const loaded = headOf(c);
        await press(titleOf(c, "own"));
        expect([loaded, headOf(c)]).toEqual(["E1", "O1"]);
        await key(c, "Delete");
        expect([await issuesOf(c), rowOf(c, LOCK_JOB_KEY.own) !== null]).toEqual([["O1 · Title"], true]);
    });

    test("on a phone they name their source, and their Details say why they take no edit, with no padlock", async () => {
        const phone = touchFrame(390, { builder: true });
        try {
            const { container: c } = await h.mount(FORMS["a record read whole"]!, { storageKey: "sheet-lock-phone" });
            await settle();
            expect(tagsOf(rowOf(c, LOCK_JOB_KEY.loaded))).toEqual([[LOADED, "title"]]);
            await press(titleOf(c, "loaded"));
            await act(async () => { fireEvent.click(c.querySelector('[data-pane-tab="end"]')!); });
            await settle();
            const details = c.querySelector<HTMLElement>('[data-frame-drawer][data-open] [data-sheet-inspector="row"][data-phone]')!;
            expect([notice(details), padlock(details)]).toEqual([LOCK_NOTICE, null]);
            expect([headOf(details), eyebrowOf(details)]).toEqual(["E1", "row 1 · E1"]);
        } finally { phone(); }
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
        // Nothing went, so the row says why itself: the whole of it, not one of its cells.
        expect([rowOf(c, LOCK_JOB_KEY.loaded).hasAttribute("data-edit-refused"), refusedAt(rowOf(c, LOCK_JOB_KEY.loaded))]).toEqual([true, LOADED_REASON]);
        clearRefusedEdit();
        await remove(LOCK_JOB_KEY.loaded, LOCK_JOB_KEY.own);
        expect([footer(c), rowOf(c, LOCK_JOB_KEY.loaded) !== null, rowOf(c, LOCK_JOB_KEY.own)]).toEqual([`Deleted 1 row · ${LEFT_ONE}`, true, null]);
        // One went: the footer counts what it left.
        expect(document.querySelector("[data-edit-refusal]")).toBeNull();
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
        expect([lineOf(c, "Loaded step").hasAttribute("data-edit-refused"), refusedAt(lineOf(c, "Loaded step"))]).toEqual([true, LOADED_REASON]);
        clearRefusedEdit();
        // The range runs over the band of one's own batch, which holds lines still, and so stays.
        await remove(lineOf(c, "Loaded step"), lineOf(c, "First step"));
        expect([footer(c), lineOf(c, "First step"), lineOf(c, "Loaded step") !== undefined, lineOf(c, "Second step") !== undefined])
            .toEqual([`Deleted 1 line · ${LEFT_ONE}`, undefined, true, true]);
    });

    test("a group of them names its source on its band, after its title, and on none of its lines, which are locked all the same; an edit is refused where it is tried", async () => {
        const { container: c } = await h.mount(grouped, { storageKey: "sheet-lock-grouped-tags" });
        await settle();
        const band = (id: string) => rowOf(c, id);
        expect([tagsOf(band('.erp "E"')), tagsOf(lineOf(c, "Loaded step"))]).toEqual([[[LOADED, "groupSummary"]], []]);
        expect([lineOf(c, "Loaded step").hasAttribute("data-locked"), lineOf(c, "Loaded step").title]).toEqual([true, LOADED_REASON]);
        expect([tagsOf(band('.own "O"')), tagsOf(lineOf(c, "First step"))]).toEqual([[], []]);
        const title = band('.erp "E"').querySelector('[data-slot="groupSummary"] > [data-slot="cell"]')!;
        expect(title.nextElementSibling?.querySelector('[data-slot="sourceTag"]')?.textContent).toBe(LOADED);
        await press(title);
        await key(c, "R");
        expect([title.hasAttribute("data-edit-refused"), refusedAt(band('.erp "E"')), notice(c), padlock(c)]).toEqual([true, LOADED_REASON, LOCK_NOTICE, null]);
        await press(lineOf(c, "Loaded step").querySelector('[data-key="task"]')!);
        await key(c, "F2");
        expect([refusedAt(lineOf(c, "Loaded step")), notice(c)]).toEqual([LOADED_REASON, LOCK_NOTICE]);
    });

    test("a group of them is named by its key inside its source: by its Details and its lines', and by a line of one with no title left", async () => {
        const { container: c } = await h.mount(grouped, { storageKey: "sheet-lock-grouped-keys" });
        await settle();
        const title = (id: string) => rowOf(c, id).querySelector('[data-slot="groupSummary"] > [data-slot="cell"]')!;
        await press(title('.erp "E"'));
        const band = headOf(c);
        await press(lineOf(c, "Loaded step").querySelector('[data-key="task"]')!);
        expect([band, headOf(c)]).toEqual(["E", "E"]);
        await press(title('.own "O"'));
        await key(c, "Delete");
        expect(lineOf(c, "First step").querySelector('[data-slot="gutter"]')?.getAttribute("aria-label")).toBe("Line 1 of O");
        expect(lineOf(c, "First step").getAttribute("data-group-id")).toBe('.own "O"');
    });

    test("the copy of its band that sticks under the header names it too", async () => {
        const { container: c } = await h.mount(longGrouped, { storageKey: "sheet-lock-sticky" });
        await settle();
        const frame = c.querySelector('[data-virtual-rows="bounded"]')!;
        const unstick = rowsUnderHeader();
        try {
            await act(async () => { frame.scrollTop = 100; fireEvent.scroll(frame); });
            await settle();
            expect(tagsOf(c.querySelector('[data-slot="stickyBand"]')!)).toEqual([[LOADED, "groupSummary"]]);
            expect(c.querySelectorAll('[data-line] [data-slot="sourceTag"]')).toHaveLength(0);
        } finally { unstick(); }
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
