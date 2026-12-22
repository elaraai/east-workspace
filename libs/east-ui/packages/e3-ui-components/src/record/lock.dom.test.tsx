/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The lock on a Record's rows (east-workspace#2063), over a composite record
 * of jobs on e3 itself, read whole and a page at a time: a row loads write
 * says why it is locked as the pointer rests on it, and takes no gesture —
 * typed, cleared, pasted — each saying why. Such a row names its source in its
 * first cell, and an edit tried on one of its cells says why at the cell; its
 * Details say the same, with no padlock (east-workspace#2079). Where the
 * Record names such a row by its key, it is the key inside its source, which
 * the tag says.
 */

import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { fireEvent, within } from "@testing-library/react";
import { East, none, some } from "@elaraai/east";
import { clearRefusedEdit } from "@elaraai/east-ui-components/internal";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Record } from "@elaraai/e3-ui/internal";
import { act, e3Harness, settle, slot, type Example } from "../e3-web-mount.test-utils.js";
import { LEFT_ONE, LOADED, LOADED_REASON, LOCK_JOB_KEY, LOCK_JOB_TITLE, LockJob, heldLocked, lockFeed, lockJobs, refusedAt, type Whose } from "../shared/lock.test-utils.js";
import { boundFrame, touchFrame } from "../sheet/frame.test-utils.js";
import "./index.js";

const h = e3Harness({ "record/lock": { lockFeed, lockJobs } }, { measure: false });
let restore: () => void;
beforeEach(() => { restore = boundFrame(600); });
afterEach(() => { clearRefusedEdit(); restore(); });

const columns = { title: Record.column.title(LockJob, { header: "Title" }), press: Record.column.text(LockJob, { header: "Press" }) };
const noun = { singular: "job", plural: "jobs" };
const FORMS: { readonly [name: string]: Example } = {
    whole: { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const jobs = $.let(Record.bind(lockJobs));
        return Record({ record: jobs, title: "Jobs", noun, name: "lock-whole", columns, inspector: true });
    }))) },
    "a page at a time": { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const jobs = $.let(Record.bind(lockJobs));
        const pages = $.let(Data.bindPaged(lockJobs));
        return Record({ record: jobs, window: pages, title: "Jobs", noun, name: "lock-paged", columns, inspector: true });
    }))) },
};
/** What the app's own rule says of the row it locks. */
const APP_REASON = "Being checked";
/** The jobs, read only; with one's own job locked by the app's own rule; and with it owned upstream. */
const readOnly: Example = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const jobs = $.let(Record.bind(lockJobs));
    return Record({ record: jobs, title: "Jobs", noun, name: "lock-read-only", columns, readOnly: true });
}))) };
const appLocked: Example = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const jobs = $.let(Record.bind(lockJobs));
    return Record({ record: jobs, title: "Jobs", noun, name: "lock-app", columns, locked: (row) => East.equal(row.title, LOCK_JOB_TITLE.own).ifElse((_$2) => some(APP_REASON), (_$2) => none), inspector: true });
}))) };
const ownedJob: Example = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const jobs = $.let(Record.bind(lockJobs));
    return Record({ record: jobs, title: "Jobs", noun, name: "lock-owned", columns, owned: (row) => East.equal(row.title, LOCK_JOB_TITLE.own), inspector: true });
}))) };

const rowOf = (c: HTMLElement, whose: Whose) => c.querySelector<HTMLElement>(`[data-record] [data-slot="row"][data-row-id=${JSON.stringify(LOCK_JOB_KEY[whose])}]`)!;
const grid = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [role="grid"]')!;
const status = (c: HTMLElement) => slot(c, "toolbar").querySelector('[data-slot="status"]')?.textContent ?? "";
const cellOf = (c: HTMLElement, whose: Whose, key: string) => rowOf(c, whose).querySelector(`[data-slot="cell"][data-key="${key}"]`)!;
/** What a row's tags read, and the column of the cell that holds each. */
const tagsOf = (row: Element) => [...row.querySelectorAll('[data-slot="sourceTag"]')].map((tag) => [tag.textContent, tag.closest('[data-slot="cell"]')!.getAttribute("data-key")]);
/** Details' notice that the row takes no edit, and its padlock. */
const notice = (c: HTMLElement) => c.querySelector("[data-inspector-locked]")?.textContent ?? undefined;
const padlock = (c: HTMLElement) => c.querySelector("[data-inspector-lock]");
const LOCK_NOTICE = `${LOADED_REASON}It can't be moved, changed or deleted.`;
/** Puts the ring on a row's cell. */
async function press(c: HTMLElement, whose: Whose, key: string) {
    const cell = cellOf(c, whose, key);
    await act(async () => { fireEvent.mouseDown(cell, { button: 0 }); fireEvent.mouseUp(cell, { button: 0 }); });
    await settle();
}
/** Presses a key on the grid. */
async function strike(c: HTMLElement, name: string) {
    await act(async () => { fireEvent.keyDown(grid(c), { key: name }); });
    await settle();
}
/** Each gesture that opens a cell's editor, the ring on it. */
const OPENS: { readonly [gesture: string]: (c: HTMLElement, cell: Element) => Promise<void> } = {
    "a letter": (c) => strike(c, "p"),
    F2: (c) => strike(c, "F2"),
    Enter: (c) => strike(c, "Enter"),
    "a double click": async (_c, cell) => {
        await act(async () => { fireEvent.doubleClick(cell); });
        await settle();
    },
};
/** Opens the editor of a row's press and writes in it; where none opens, what the status line says of it. */
const editing = (c: HTMLElement, open: (c: HTMLElement, cell: Element) => Promise<void>) => async (whose: Whose): Promise<string> => {
    await press(c, whose, "press");
    await open(c, cellOf(c, whose, "press"));
    const input = cellOf(c, whose, "press").querySelector<HTMLInputElement>('[data-slot="editorInput"]');
    if (input === null) return status(c);
    await act(async () => { fireEvent.change(input, { target: { value: "p2" } }); fireEvent.keyDown(input, { key: "Enter" }); });
    await settle();
    return "";
};

describe("a Record's rows of a source loads write", () => {
    for (const [form, surface] of Object.entries(FORMS)) test(`say they are locked and take no gesture, each saying why; one's own take every one — read ${form}`, async () => {
        const { container: c } = await h.mount(surface, { storageKey: `record-lock-${form}` });
        await settle();
        expect([rowOf(c, "loaded").title, rowOf(c, "own").title]).toEqual([LOADED_REASON, ""]);
        await heldLocked({
            container: c, mark: (whose) => rowOf(c, whose), atRow: [...Object.keys(OPENS), "clear", "delete"],
            gestures: {
                ...Object.fromEntries(Object.entries(OPENS).map(([gesture, open]) => [gesture, editing(c, open)])),
                edit: async (whose) => {
                    await press(c, whose, "title");
                    const title = [...slot(c, "end").querySelectorAll<HTMLInputElement>("input")].find((input) => input.value === LOCK_JOB_TITLE[whose]);
                    if (title === undefined || title.readOnly || title.disabled) return notice(c) ?? "";
                    await act(async () => { fireEvent.change(title, { target: { value: "Renamed" } }); fireEvent.blur(title); });
                    return "";
                },
                clear: async (whose) => {
                    await press(c, whose, "press");
                    await act(async () => { fireEvent.keyDown(grid(c), { key: "Backspace" }); });
                    await settle();
                    return status(c);
                },
                delete: async (whose) => {
                    await press(c, whose, "press");
                    await strike(c, "Delete");
                    return status(c);
                },
                paste: async (whose) => {
                    await press(c, whose, "press");
                    await act(async () => { fireEvent.paste(grid(c), { clipboardData: { getData: () => "p2" } }); });
                    await settle();
                    return status(c);
                },
            },
        });
    });

    test("name their source in their first cell, after what it holds; its other cells and one's own rows name none", async () => {
        const { container: c } = await h.mount(FORMS.whole!, { storageKey: "record-lock-tags" });
        await settle();
        expect([tagsOf(rowOf(c, "loaded")), tagsOf(rowOf(c, "own"))]).toEqual([[[LOADED, "title"]], []]);
        const room = cellOf(c, "loaded", "title").querySelector('[data-slot="tagRoom"]')!;
        expect([room.previousElementSibling?.textContent, room.nextElementSibling]).toEqual([LOCK_JOB_TITLE.loaded, null]);
    });

    test("an edit is refused at the cell it was tried on; a press only selects it, and a title still opens its Details", async () => {
        const { container: c } = await h.mount(FORMS.whole!, { storageKey: "record-lock-cell" });
        await settle();
        await press(c, "loaded", "press");
        expect(document.querySelector("[data-edit-refusal]")).toBeNull();
        await strike(c, "p");
        // The keyboard stays on the grid: the next key is the Record's.
        expect([[cellOf(c, "loaded", "press"), cellOf(c, "loaded", "title")].map((el) => el.hasAttribute("data-edit-refused")), document.activeElement])
            .toEqual([[true, false], grid(c)]);
        clearRefusedEdit();
        await press(c, "loaded", "title");
        for (const name of ["Enter", "F2"]) await strike(c, name);
        expect([document.querySelector("[data-edit-refusal]"), notice(c)]).toEqual([null, LOCK_NOTICE]);
    });

    test("their key is drawn inside its source, by the strip, by a title's hover, and by the box and an issue of one with no title left, and tells the row apart whole", async () => {
        const { container: c } = await h.mount(FORMS.whole!, { storageKey: "record-lock-keys" });
        await settle();
        const label = () => c.querySelector('[data-record-strip] [data-slot="stripLabel"]')?.textContent;
        await press(c, "loaded", "title");
        const loaded = label();
        await press(c, "own", "title");
        expect([loaded, label()]).toEqual(["job · E1", "job · O1"]);
        expect((["loaded", "own"] as const).map((whose) => cellOf(c, whose, "title").getAttribute("title")))
            .toEqual([`${LOCK_JOB_TITLE.loaded} · E1`, `${LOCK_JOB_TITLE.own} · O1`]);
        const title = [...slot(c, "end").querySelectorAll<HTMLInputElement>("input")].find((input) => input.value === LOCK_JOB_TITLE.own)!;
        await act(async () => { fireEvent.change(title, { target: { value: "" } }); fireEvent.blur(title); });
        await settle();
        expect(rowOf(c, "own").querySelector('[role="checkbox"]')?.getAttribute("aria-label")).toBe("Select O1");
        await act(async () => { fireEvent.click(within(slot(c, "end")).getByRole("tab", { name: /^Issues/ })); });
        await settle();
        expect([...slot(c, "end").querySelectorAll("[data-inspector-issue]")].map((issue) => issue.firstElementChild?.textContent)).toEqual(["O1 · Title"]);
    });

    test("on a Record read only they name their source, and an edit tried on one says nothing: no row there takes one", async () => {
        const { container: c } = await h.mount(readOnly, { storageKey: "record-lock-read-only" });
        await settle();
        expect(tagsOf(rowOf(c, "loaded"))).toEqual([[LOADED, "title"]]);
        const said = status(c);
        await press(c, "loaded", "press");
        for (const open of Object.values(OPENS)) await open(c, cellOf(c, "loaded", "press"));
        for (const name of ["Delete", "Backspace"]) await strike(c, name);
        expect([document.querySelector("[data-edit-refusal]"), status(c)]).toEqual([null, said]);
    });

    test("one the app's own rule locks names no source, and says the rule's words at the cell and in its Details", async () => {
        const { container: c } = await h.mount(appLocked, { storageKey: "record-lock-app" });
        await settle();
        expect([rowOf(c, "own").hasAttribute("data-locked"), tagsOf(rowOf(c, "own")), tagsOf(rowOf(c, "loaded"))]).toEqual([true, [], [[LOADED, "title"]]]);
        await press(c, "own", "title");
        expect([notice(c), padlock(c)]).toEqual([`${APP_REASON}It can't be moved, changed or deleted.`, null]);
        await press(c, "own", "press");
        await strike(c, "p");
        expect(refusedAt(rowOf(c, "own"))).toBe(APP_REASON);
    });

    test("their Details say why they take no edit, with no padlock; one's own say nothing, and a row owned upstream keeps its padlock", async () => {
        const { container: c, unmount } = await h.mount(FORMS.whole!, { storageKey: "record-lock-details" });
        await settle();
        await press(c, "loaded", "title");
        expect([notice(c), padlock(c)]).toEqual([LOCK_NOTICE, null]);
        await press(c, "own", "title");
        expect([notice(c), padlock(c)]).toEqual([undefined, null]);
        unmount();
        const { container: owned } = await h.mount(ownedJob, { storageKey: "record-lock-owned" });
        await settle();
        await press(owned, "own", "title");
        expect([notice(owned), padlock(owned) !== null, tagsOf(rowOf(owned, "own"))]).toEqual([undefined, true, []]);
    });

    test("on a phone they name their source beside the pinned title, and their Details say why they take no edit, with no padlock", async () => {
        const phone = touchFrame(390, { builder: true });
        try {
            const { container: c } = await h.mount(FORMS.whole!, { storageKey: "record-lock-phone" });
            await settle();
            expect(tagsOf(rowOf(c, "loaded"))).toEqual([[LOADED, "title"]]);
            await press(c, "loaded", "title");
            const details = c.querySelector<HTMLElement>('[data-frame-drawer][data-open] [data-record-details="row"][data-phone]')!;
            expect([notice(details), padlock(details)]).toEqual([LOCK_NOTICE, null]);
        } finally { phone(); }
    });

    test("a Delete of ticked rows says how many it left and why", async () => {
        const { container: c } = await h.mount(FORMS.whole!, { storageKey: "record-lock-bulk" });
        await settle();
        for (const whose of ["loaded", "own"] as const) {
            await act(async () => { fireEvent.click(rowOf(c, whose).querySelector('[role="checkbox"]')!); });
            await settle();
        }
        await act(async () => { fireEvent.click(within(slot(c, "toolbar")).getByRole("button", { name: "Delete" })); });
        await settle();
        expect([status(c), rowOf(c, "loaded") !== null, rowOf(c, "own")]).toEqual([`Deleted 1 job · Apply writes it, Undo restores · ${LEFT_ONE}`, true, null]);
    });
});
