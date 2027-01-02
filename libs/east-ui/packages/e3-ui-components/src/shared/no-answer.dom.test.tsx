/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A popover that waits for its own write's answer (`no-answer.tsx`, east-workspace#2176), over the two that do, which name
 * something and ask before a delete: nothing closes it for ten seconds; then it says that there is no answer yet and, in a
 * library, each of its ways out closes it. What refuses the write once it is gone is said by the library.
 */

import { useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { system } from "@elaraai/east-ui-components";
import { LATE_MS } from "@elaraai/east-ui-components/internal";
import { ConfirmPopover } from "./library-frame.js";
import { NamePopover } from "./name-popover.js";
import { LeaveContext } from "./no-answer.js";

class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
beforeEach(() => {
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const NO_ANSWER = "No answer yet.";
/** What Cancel reads once the popover may be left: its write is out, and is not called off. */
const LEAVE = "Leave it";
const NONE: ReadonlySet<string> = new Set();
/** Each popover: what its commit is called, its ways out, and what it calls its write in the library's notice. */
const FORMS = {
    name: { commit: "Create", ways: ["Cancel", "Escape", "Close"], of: "Night shift: " },
    confirm: { commit: "Delete", ways: ["Cancel", "Escape"], of: "Delete Overview? " },
} as const;
type Form = keyof typeof FORMS;
const EACH = (Object.keys(FORMS) as Form[]).flatMap((form) => FORMS[form].ways.map((way) => [form, way] as const));

function Asking({ form, write }: { form: Form; write: () => Promise<string | undefined> }) {
    const [open, setOpen] = useState(true);
    const held = { open, onOpenChange: setOpen, anchor: <button type="button">More</button>, cancel: "Cancel", confirm: FORMS[form].commit, noAnswer: NO_ANSWER, onConfirm: write };
    return form === "name"
        ? <NamePopover {...held} label="New page" placeholder="Page name" initial="Night shift" taken={NONE} missing="Name it" nameTaken={(name) => name} />
        : <ConfirmPopover {...held} head="Can't be undone" title="Delete Overview?" />;
}

const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const shows = () => screen.queryByRole("dialog") !== null;
const button = (name: string) => screen.queryByRole("button", { name });
async function leave(way: string) {
    await act(async () => {
        if (way === "Escape") fireEvent.keyDown(document.body, { key: way });
        else fireEvent.click(button(way) ?? button(LEAVE)!);
    });
    await pass(50);
}
/** A popover whose write is out, in a library or in none: what the library said, and what ends the write. */
async function waiting(form: Form, library: boolean) {
    const said: string[] = [];
    let end!: { resolve: (why: string | undefined) => void; reject: (why: Error) => void };
    const write = () => new Promise<string | undefined>((resolve, reject) => { end = { resolve, reject }; });
    const { unmount } = render(
        <ChakraProvider value={system}>
            <LeaveContext.Provider value={library ? { close: LEAVE, refusedLate: (why) => { said.push(why); } } : undefined}><Asking form={form} write={write} /></LeaveContext.Provider>
        </ChakraProvider>,
    );
    await pass(50);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: FORMS[form].commit })); });
    return { said, unmount, end: (how: (by: typeof end) => void) => act(async () => { how(end); }) };
}

describe("a popover that waits for its own write's answer (#2176)", () => {
    test.each(EACH)("%s, by %s: nothing closes it for ten seconds, and then it closes; what refuses the write afterwards is said in the library", async (form, way) => {
        const { said, end } = await waiting(form, true);
        await pass(LATE_MS - 1_000);
        await leave(way);
        expect([shows(), screen.queryByText(NO_ANSWER), button("Cancel") !== null, button(LEAVE)]).toEqual([true, null, true, null]);
        await pass(1_000);
        expect([screen.queryByText(NO_ANSWER) !== null, button("Cancel"), button(LEAVE) !== null]).toEqual([true, null, true]);
        await leave(way);
        expect([shows(), said]).toEqual([false, []]);
        await end(({ resolve }) => resolve("Not known whether it is in."));
        expect([shows(), said]).toEqual([false, [`${FORMS[form].of}Not known whether it is in.`]]);
    });

    test.each(EACH)("%s, by %s: where no library can say it, nothing closes it until the answer, which it says itself", async (form, way) => {
        const { end } = await waiting(form, false);
        await pass(LATE_MS);
        await leave(way);
        expect([shows(), screen.queryByText(NO_ANSWER) !== null]).toEqual([true, true]);
        await end(({ resolve }) => resolve("Not known whether it is in."));
        expect(screen.getByRole("alert").textContent).toBe("Not known whether it is in.");
        await leave(way);
        expect(shows()).toBe(false);
    });

    test.each(["name", "confirm"] as const)("%s: a write that is in once the popover was left says nothing; one that throws is said; and so is a refusal once the popover went with what it hung from", async (form) => {
        const made = await waiting(form, true);
        await pass(LATE_MS);
        await leave("Cancel");
        await made.end(({ resolve }) => resolve(undefined));
        expect(made.said).toEqual([]);
        cleanup();
        const threw = await waiting(form, true);
        await pass(LATE_MS);
        await leave("Cancel");
        await threw.end(({ reject }) => reject(new Error("It broke.")));
        expect(threw.said).toEqual([`${FORMS[form].of}It broke.`]);
        cleanup();
        const gone = await waiting(form, true);
        gone.unmount();
        await gone.end(({ resolve }) => resolve("No connection."));
        expect(gone.said).toEqual([`${FORMS[form].of}No connection.`]);
    });
});
