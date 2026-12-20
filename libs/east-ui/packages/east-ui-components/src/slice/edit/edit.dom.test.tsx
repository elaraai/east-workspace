/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 *
 * @vitest-environment jsdom
 *
 * The edit popover drawn again (#1398, CL9): its trigger's words moving — as a
 * timeline's date navigator's do with each day its view crosses — it draws with
 * its styles made once for the theme and its size, never its recipe's slots
 * worked out again. And Esc closes it from the moment it opens, a layer open
 * over it keeping its own — and a control in its body that takes Esc itself
 * and says so (`data-escape-layer`, a Chooser laid in it: #1673) keeping its
 * own too, the popover staying. Its head draws its close × unless its host
 * says its foot holds what closes it — a filter's editor's Cancel — and then
 * the focus goes to its body's first control, else its foot's first action,
 * never the link at its foot's start. It is called what its host names it,
 * and given no name it has none: its head's words are drawn, not its name.
 */

import { useState, type ReactElement } from "react";
import { describe, test, expect, afterEach, beforeEach, vi } from "vitest";
import { render, cleanup, fireEvent, screen, act } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { system } from "../../theme/index.js";
import { SliceEditPopover, editorFocus } from "./index.js";

afterEach(cleanup);

/** A closed popover whose trigger says the words it is given. */
function Drawn({ words }: { words: string }) {
    return <ChakraProvider value={system}>
        <SliceEditPopover open={false} onOpenChange={() => undefined} label="Choose date" trigger={<button type="button">{words}</button>}>
            <div>Days</div>
        </SliceEditPopover>
    </ChakraProvider>;
}

describe("the edit popover drawn again (#1398, CL9)", () => {
    test("as its trigger's words move, works out none of its recipe's slots again", () => {
        // Each slot's styles of the popover's recipe at its size, as a recipe works them out.
        const slots = new Set(Object.values(system.sva(structuredClone(system.getSlotRecipe("sliceEdit")))({ size: "sm" }) as Record<string, unknown>)
            .map((style) => JSON.stringify((style as Record<string, unknown>)["@layer recipes"])));
        const { rerender } = render(<Drawn words="1–18 Oct" />);
        // A recipe working a slot's styles out wraps them in the recipes' layer.
        const wrap = vi.spyOn(system.layers, "wrap");
        try {
            for (const words of ["2–19 Oct", "3–20 Oct", "4–21 Oct"]) rerender(<Drawn words={words} />);
            expect(wrap.mock.calls.filter(([, styles]) => slots.has(JSON.stringify(styles))).length).toBe(0);
        } finally {
            wrap.mockRestore();
        }
    });
});

/** A popover its trigger opens, as an app's is: it says each time it is asked to close. */
function Opening({ onClose }: { onClose: () => void }) {
    const [open, setOpen] = useState(false);
    return <ChakraProvider value={system}>
        <SliceEditPopover open={open} onOpenChange={(next) => { if (!next) onClose(); setOpen(next); }} label="Autosave" trigger={<button type="button">Choose</button>}>
            <div data-testid="body">Autosave</div>
        </SliceEditPopover>
    </ChakraProvider>;
}

/**
 * A popover whose body lays a picker in it, as a filter's condition rows do: its search takes Esc itself, closing the
 * list alone, and says so (`data-escape-layer`).
 */
function PickerInside({ onClose, onPicker }: { onClose: () => void; onPicker: () => void }) {
    const [open, setOpen] = useState(false);
    return (
        <SliceEditPopover open={open} onOpenChange={(next) => { if (!next) onClose(); setOpen(next); }} label="Add filter" trigger={<button type="button">Choose</button>}>
            <button type="button">Field</button>
            <div data-escape-layer="">
                <input aria-label="Find" onKeyDown={(e) => {
                    if (e.key !== "Escape") return;
                    e.preventDefault();
                    e.stopPropagation();
                    onPicker();
                }} />
            </div>
        </SliceEditPopover>
    );
}

/** The popover's positioner observes sizes; jsdom has no ResizeObserver. */
class ResizeObserverStub {
    observe(): void { /* noop */ }
    unobserve(): void { /* noop */ }
    disconnect(): void { /* noop */ }
}

describe("the edit popover's close ×", () => {
    beforeEach(() => { vi.stubGlobal("ResizeObserver", ResizeObserverStub); });
    afterEach(() => { vi.unstubAllGlobals(); });

    /** An editor as a filter's is: Remove filter at its foot's start, then Cancel and Apply; its body's controls as given. */
    function Editor({ headClose, fields }: { headClose?: boolean; fields: readonly string[] }) {
        const [open, setOpen] = useState(false);
        return <ChakraProvider value={system}>
            <SliceEditPopover open={open} onOpenChange={setOpen} label="Filter · Orders" trigger={<button type="button">Choose</button>}
                {...(headClose === undefined ? {} : { headClose })}
                footLeft={<button type="button">Remove filter</button>}
                footActions={<><button type="button">Cancel</button><button type="button" disabled>Apply</button></>}>
                {fields.map((field) => <button key={field} type="button">{field}</button>)}
                <span>its rows</span>
            </SliceEditPopover>
        </ChakraProvider>;
    }
    /** The popover opened, and what it draws: its head's words, whether its head holds a ×, and where its focus goes. */
    const opened = async (ui: ReactElement) => {
        render(ui);
        await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Choose" })); await Promise.resolve(); });
        const content = document.querySelector<HTMLElement>("[data-scope='popover'][data-part='content'][data-state='open']")!;
        return {
            head: content.querySelector("[data-slice-edit-label]")?.textContent,
            close: content.querySelector("[data-slice-edit-head] button[aria-label='Close']") !== null,
            focus: editorFocus(content)?.textContent,
        };
    };

    test("is drawn in its head, unless its host says its foot holds what closes it: then its head is its words alone", async () => {
        expect(await opened(<Editor fields={["Field"]} />)).toMatchObject({ head: "Filter · Orders", close: true });
        cleanup();
        expect(await opened(<Editor headClose={false} fields={["Field"]} />)).toMatchObject({ head: "Filter · Orders", close: false });
    });

    test("with none, the focus goes to its body's first control — else its foot's first action, never the link at its foot's start", async () => {
        expect((await opened(<Editor headClose={false} fields={["Field", "Comparison"]} />)).focus).toBe("Field");
        cleanup();
        // No control in its body: Cancel, the first of its actions the focus can go to — not Remove filter, before it.
        expect((await opened(<Editor headClose={false} fields={[]} />)).focus).toBe("Cancel");
    });

    test("with a close × too, opening focuses the body's first control rather than the Close button (#1963)", async () => {
        render(<Editor fields={["Field", "Comparison"]} />);
        const trigger = screen.getByRole("button", { name: "Choose" });
        await act(async () => { fireEvent.click(trigger); await Promise.resolve(); });
        expect(document.activeElement?.textContent).toBe("Field");
    });

    test("closing with Esc returns focus to the trigger and recipes disable exit animations to avoid Presence deadlocks (#1963)", async () => {
        const sliceRecipe = system.getSlotRecipe("sliceEdit") as { base: { content: { _closed?: { animation?: string } } } };
        const popoverRecipe = system.getSlotRecipe("popover") as { base: { content: { _closed?: { animation?: string } } } };
        expect(sliceRecipe.base.content._closed?.animation).toBe("none");
        expect(popoverRecipe.base.content._closed?.animation).toBe("none");

        render(<Editor fields={["Field"]} />);
        const trigger = screen.getByRole("button", { name: "Choose" });
        trigger.focus();
        await act(async () => { fireEvent.click(trigger); await Promise.resolve(); });
        expect(document.activeElement?.textContent).toBe("Field");
        await act(async () => {
            fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
            await new Promise<void>((resolve) => { requestAnimationFrame(() => resolve()); });
        });
        expect(document.activeElement).toBe(trigger);
    });
});

describe("the edit popover's name", () => {
    beforeEach(() => { vi.stubGlobal("ResizeObserver", ResizeObserverStub); });
    afterEach(() => { vi.unstubAllGlobals(); });

    /** A cell's editor, as a Sheet's is: its head says its column and case, and its host may name it. */
    function Named({ ariaLabel }: { ariaLabel?: string }) {
        const [open, setOpen] = useState(false);
        return <ChakraProvider value={system}>
            <SliceEditPopover open={open} onOpenChange={setOpen} label="Lead time: Custom" trigger={<button type="button">Choose</button>}
                {...(ariaLabel === undefined ? {} : { ariaLabel })}>
                <button type="button">Min days</button>
            </SliceEditPopover>
        </ChakraProvider>;
    }
    /** The popover opened: its box. */
    const opened = async (ui: ReactElement): Promise<HTMLElement> => {
        render(ui);
        await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Choose" })); await Promise.resolve(); });
        return document.querySelector<HTMLElement>("[data-scope='popover'][data-part='content'][data-state='open']")!;
    };

    test("is the one its host gives it: a dialog found by that name", async () => {
        const content = await opened(<Named ariaLabel="Lead time, Custom" />);
        expect(content.getAttribute("aria-label")).toBe("Lead time, Custom");
        expect(screen.getByRole("dialog", { name: "Lead time, Custom" })).toBe(content);
    });

    test("given none, it has none: its head's words are drawn, never read as its name", async () => {
        const content = await opened(<Named />);
        expect(content.querySelector("[data-slice-edit-label]")?.textContent).toBe("Lead time: Custom");
        expect(content.hasAttribute("aria-label")).toBe(false);
        expect(screen.queryByRole("dialog", { name: "Lead time: Custom" })).toBeNull();
    });
});

describe("Esc from the moment the edit popover opens", () => {
    // The page's frames, held: none passes until a test lets one, so "before its own dismissal listens" is no race.
    beforeEach(() => {
        vi.stubGlobal("ResizeObserver", ResizeObserverStub);
        vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    /** An Esc where the focus is, as the keyboard sends one. */
    const escape = (): Promise<void> => act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }); await Promise.resolve(); });
    /** The popover opened by a press of its trigger, the focus on the trigger as a press leaves it, and no frame passed. */
    const opened = async (onClose: () => void): Promise<HTMLElement> => {
        render(<Opening onClose={onClose} />);
        const trigger = screen.getByRole("button", { name: "Choose" });
        trigger.focus();
        await act(async () => { fireEvent.click(trigger); await Promise.resolve(); });
        expect(trigger.getAttribute("aria-expanded")).toBe("true");
        expect(screen.getByTestId("body")).toBeTruthy();
        return trigger;
    };

    test("pressed in the frame it opens in, before its own dismissal listens, closes it — once", async () => {
        const onClose = vi.fn();
        const trigger = await opened(onClose);
        // No frame has passed: the popover's own dismissal, which begins a frame after it opens, hears nothing yet.
        await escape();
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(trigger.getAttribute("aria-expanded")).toBe("false");
    });

    test("is a layer's own while one is open over it, and the popover's again once that has closed", async () => {
        const onClose = vi.fn();
        const trigger = await opened(onClose);
        // A field's list open over it, portaled to the page as a Select's is.
        const list = document.createElement("div");
        list.setAttribute("data-scope", "select");
        list.setAttribute("data-part", "content");
        list.setAttribute("data-state", "open");
        document.body.append(list);
        try {
            await escape();
            expect(onClose).not.toHaveBeenCalled();
            expect(trigger.getAttribute("aria-expanded")).toBe("true");
        } finally {
            list.remove();
        }
        await escape();
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    test("is a control's own that takes it itself and says so, laid in its body — before and after its own dismissal listens — and the popover's again from elsewhere in it", async () => {
        const onClose = vi.fn();
        const onPicker = vi.fn();
        render(<ChakraProvider value={system}>
            <PickerInside onClose={onClose} onPicker={onPicker} />
        </ChakraProvider>);
        const trigger = screen.getByRole("button", { name: "Choose" });
        trigger.focus();
        await act(async () => { fireEvent.click(trigger); await Promise.resolve(); });
        const find = screen.getByRole("textbox", { name: "Find" });
        for (const frames of [0, 4]) {
            for (let frame = 0; frame < frames; frame++) await act(async () => { vi.advanceTimersToNextFrame(); await Promise.resolve(); });
            find.focus();
            await escape();
            expect([onPicker.mock.calls.length, onClose.mock.calls.length, trigger.getAttribute("aria-expanded")], `${frames} frames on`).toEqual([frames === 0 ? 1 : 2, 0, "true"]);
        }
        screen.getByRole("button", { name: "Field" }).focus();
        await escape();
        expect([onClose.mock.calls.length, trigger.getAttribute("aria-expanded")]).toEqual([1, "false"]);
    });

    test("heard once its own dismissal listens too, still closes it once", async () => {
        const onClose = vi.fn();
        const trigger = await opened(onClose);
        // Frames on, its own dismissal listens beside this one.
        for (let frame = 0; frame < 4; frame++) await act(async () => { vi.advanceTimersToNextFrame(); await Promise.resolve(); });
        await escape();
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(trigger.getAttribute("aria-expanded")).toBe("false");
    });
});
