/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Where the keyboard goes as a form opens in the Sheet (`form-focus.ts`, K5):
 * two frames on, its first field, the value there selected — never a stepper
 * or a button before it; a date's segment or a choice's radio where that is
 * its first control. Closed it takes none, and it takes it again as what it
 * is open on changes. Gone before its frames pass, it takes none.
 */

import { useRef, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { useFirstControlFocus } from "./form-focus.js";

/** A form's body, as a popover's is: the hook given its element and whether it is open. */
function Form({ open, children }: { open: boolean | string; children: ReactNode }) {
    const body = useRef<HTMLDivElement | null>(null);
    useFirstControlFocus(body, open);
    return <div ref={body}>{children}</div>;
}

/** A struct's fields as a form draws them: a stepper's buttons before each number's box. */
const FIELDS = (
    <>
        <button type="button">Raise Min days</button>
        <input aria-label="Min days" defaultValue="14" />
        <button type="button">Raise Max days</button>
        <input aria-label="Max days" defaultValue="21" />
    </>
);

/** The page's next frames, passed. */
const frames = async (count: number): Promise<void> => {
    for (let frame = 0; frame < count; frame++) await act(async () => { vi.advanceTimersToNextFrame(); await Promise.resolve(); });
};

/** What holds the focus: its accessible name, or its words where it has none. */
const focused = (): string => {
    const at = document.activeElement;
    return at?.getAttribute("aria-label") ?? at?.textContent ?? "";
};

describe("the focus into a form's first field as it opens (K5)", () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] }); });
    afterEach(() => {
        cleanup();
        vi.useRealTimers();
    });

    test("two frames on, the first field holds it, its value selected — never the stepper before it", async () => {
        render(<Form open>{FIELDS}</Form>);
        expect(document.activeElement).toBe(document.body);
        await frames(1);
        // The control that opened it still has the frame.
        expect(document.activeElement).toBe(document.body);
        await frames(1);
        expect(focused()).toBe("Min days");
        const min = document.activeElement as HTMLInputElement;
        expect([min.selectionStart, min.selectionEnd]).toEqual([0, 2]);
    });

    test("a date's first segment, and a choice's first radio, is its first control", async () => {
        render(<Form open><div role="spinbutton" tabIndex={0} aria-label="Day" /><input aria-label="Note" /></Form>);
        await frames(2);
        expect(focused()).toBe("Day");
        cleanup();
        render(<Form open><button type="button">Help</button><div role="radio" tabIndex={0} aria-label="Air" /><div role="radio" tabIndex={-1} aria-label="Sea" /></Form>);
        await frames(2);
        expect(focused()).toBe("Air");
    });

    test("closed it takes none; opened, it takes it; and again as what it is open on changes", async () => {
        const { rerender } = render(<Form open={false}>{FIELDS}</Form>);
        await frames(3);
        expect(document.activeElement).toBe(document.body);

        rerender(<Form open="custom">{FIELDS}</Form>);
        await frames(2);
        expect(focused()).toBe("Min days");

        // The keyboard moved on in the form: drawn again on the same case, it stays where it is.
        (document.querySelector('[aria-label="Max days"]') as HTMLInputElement).focus();
        rerender(<Form open="custom">{FIELDS}</Form>);
        await frames(3);
        expect(focused()).toBe("Max days");

        // Another case's form: the first field again.
        rerender(<Form open="tiered">{FIELDS}</Form>);
        await frames(2);
        expect(focused()).toBe("Min days");
    });

    test("gone before its frames pass, it takes none", async () => {
        const { unmount } = render(<><Form open>{FIELDS}</Form></>);
        await frames(1);
        unmount();
        await frames(3);
        expect(document.activeElement).toBe(document.body);
    });
});
