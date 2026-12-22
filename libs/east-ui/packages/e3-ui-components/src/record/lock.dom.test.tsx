/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The lock on a Record's rows (east-workspace#2063), over a composite record
 * of jobs on e3 itself, read whole and a page at a time: a row loads write
 * says why it is locked as the pointer rests on it, and takes no gesture —
 * typed, cleared, pasted — each saying why.
 */

import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { fireEvent, within } from "@testing-library/react";
import { East } from "@elaraai/east";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Record } from "@elaraai/e3-ui/internal";
import { act, e3Harness, settle, slot, type Example } from "../e3-web-mount.test-utils.js";
import { LEFT_ONE, LOADED_REASON, LOCK_JOB_KEY, LOCK_JOB_TITLE, LockJob, heldLocked, lockFeed, lockJobs, type Whose } from "../shared/lock.test-utils.js";
import { boundFrame } from "../sheet/frame.test-utils.js";
import "./index.js";

const h = e3Harness({ "record/lock": { lockFeed, lockJobs } }, { measure: false });
let restore: () => void;
beforeEach(() => { restore = boundFrame(600); });
afterEach(() => { restore(); });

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

const rowOf = (c: HTMLElement, whose: Whose) => c.querySelector<HTMLElement>(`[data-record] [data-slot="row"][data-row-id=${JSON.stringify(LOCK_JOB_KEY[whose])}]`)!;
const grid = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-record] [role="grid"]')!;
const status = (c: HTMLElement) => slot(c, "toolbar").querySelector('[data-slot="status"]')?.textContent ?? "";
/** Puts the ring on a row's cell. */
async function press(c: HTMLElement, whose: Whose, key: string) {
    const cell = rowOf(c, whose).querySelector(`[data-slot="cell"][data-key="${key}"]`)!;
    await act(async () => { fireEvent.mouseDown(cell, { button: 0 }); fireEvent.mouseUp(cell, { button: 0 }); });
    await settle();
}

describe("a Record's rows of a source loads write", () => {
    for (const [form, surface] of Object.entries(FORMS)) test(`say they are locked and take no gesture, each saying why; one's own take every one — read ${form}`, async () => {
        const { container: c } = await h.mount(surface, { storageKey: `record-lock-${form}` });
        await settle();
        expect([rowOf(c, "loaded").title, rowOf(c, "own").title]).toEqual([LOADED_REASON, ""]);
        await heldLocked({
            container: c, mark: (whose) => rowOf(c, whose),
            gestures: {
                edit: async (whose) => {
                    await press(c, whose, "title");
                    const title = [...slot(c, "end").querySelectorAll<HTMLInputElement>("input")].find((input) => input.value === LOCK_JOB_TITLE[whose]);
                    if (title === undefined || title.readOnly || title.disabled) return c.querySelector("[data-inspector-lock]")?.getAttribute("aria-label") ?? "";
                    await act(async () => { fireEvent.change(title, { target: { value: "Renamed" } }); fireEvent.blur(title); });
                    return "";
                },
                clear: async (whose) => {
                    await press(c, whose, "press");
                    await act(async () => { fireEvent.keyDown(grid(c), { key: "Backspace" }); });
                    await settle();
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
