/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * An edit refused where it was tried (`refused-edit.ts`): what the item and its
 * reason show, what takes them away, and which presses are a drag. Where the
 * reason stands on the page, and the edge and the wash, are the showcase's
 * responsive suite's to measure: jsdom lays nothing out.
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { clearRefusedEdit, refuseEdit, useRefusedDrag } from "./refused-edit.js";

const reason = (): string | undefined => document.querySelector("[data-edit-refusal]")?.textContent ?? undefined;
const refused = (): string[] => [...document.querySelectorAll("[data-edit-refused]")].map((el) => el.id);

/** An item that never moves, for `words`, beside one that does. */
function Items({ words }: { words: string | undefined }) {
    const drag = useRefusedDrag(words);
    const card = useRefusedDrag(words, (pressed) => pressed.closest("[data-card]"));
    return (
        <div>
            <div id="item" {...drag} onClick={() => { clicks += 1; }}><span id="inside">ERP run</span></div>
            <div id="card" data-card=""><span id="face" {...card}>ERP run</span></div>
        </div>
    );
}
let clicks = 0;
const el = (id: string): HTMLElement => document.getElementById(id)!;
const press = (id: string, pointerType = "mouse"): void => { fireEvent.pointerDown(el(id), { button: 0, pointerId: 1, pointerType, clientX: 10, clientY: 10 }); };
const move = (x: number, pointerId = 1): void => { fireEvent.pointerMove(document, { pointerId, clientX: x, clientY: 10 }); };

beforeEach(() => {
    vi.useFakeTimers();
    clicks = 0;
    render(<Items words="Managed by the ERP" />);
});
afterEach(() => {
    clearRefusedEdit();
    cleanup();
    vi.useRealTimers();
});

describe("a refusal said at its item", () => {
    test("marks the item and says why, as an alert, for four seconds", () => {
        refuseEdit(el("item"), "Managed by the ERP");
        expect(refused()).toEqual(["item"]);
        expect(screen.getByRole("alert").textContent).toBe("Managed by the ERP");
        vi.advanceTimersByTime(3900);
        expect(reason()).toBe("Managed by the ERP");
        vi.advanceTimersByTime(200);
        expect([refused(), reason()]).toEqual([[], undefined]);
    });

    test("the next takes the last one's place; the same again keeps it and starts its time over", () => {
        refuseEdit(el("item"), "one");
        const first = screen.getByRole("alert");
        vi.advanceTimersByTime(3000);
        refuseEdit(el("item"), "one");
        expect(screen.getByRole("alert")).toBe(first);
        vi.advanceTimersByTime(3000);
        expect(reason()).toBe("one");
        refuseEdit(el("card"), "two");
        expect([refused(), reason(), document.querySelectorAll("[data-edit-refusal]").length]).toEqual([["card"], "two", 1]);
    });

    test.each<[string, () => void]>([
        ["the next press", () => { fireEvent.pointerDown(document.body); }],
        ["Escape", () => { fireEvent.keyDown(document.body, { key: "Escape" }); }],
        ["an arrow", () => { fireEvent.keyDown(document.body, { key: "ArrowDown" }); }],
        ["a scroll", () => { fireEvent.scroll(document.body); }],
        ["a resize", () => { fireEvent(window, new Event("resize")); }],
        ["the item itself", () => { el("item").remove(); vi.advanceTimersByTime(50); }],
    ])("goes with %s", (_what, make) => {
        refuseEdit(el("item"), "one");
        make();
        expect([refused(), reason()]).toEqual([[], undefined]);
    });

    test("stays through another letter typed, and through what it was not told to go with", () => {
        refuseEdit(el("item"), "one");
        fireEvent.keyDown(document.body, { key: "a" });
        fireEvent.pointerMove(document.body);
        expect(reason()).toBe("one");
    });

    test("keeps to an item the page moves", () => {
        const at = vi.spyOn(el("item"), "getBoundingClientRect").mockReturnValue(new DOMRect(40, 100, 200, 20));
        refuseEdit(el("item"), "one");
        const label = document.querySelector<HTMLElement>("[data-edit-refusal]")!;
        expect([label.style.left, label.style.top]).toEqual(["40px", "124px"]);
        at.mockReturnValue(new DOMRect(40, 148, 200, 20));
        vi.advanceTimersByTime(50);
        expect([label.style.left, label.style.top]).toEqual(["40px", "172px"]);
    });

    test("says nothing of an item that is not drawn", () => {
        refuseEdit(null, "one");
        refuseEdit(document.createElement("div"), "one");
        expect(reason()).toBeUndefined();
    });
});

describe("a drag of an item that never moves", () => {
    test("is refused once the press has travelled as far as a drag's, and never before", () => {
        press("inside");
        move(12);
        expect(reason()).toBeUndefined();
        move(15);
        expect([refused(), reason()]).toEqual([["item"], "Managed by the ERP"]);
        fireEvent.pointerUp(document, { pointerId: 1 });
        expect(reason()).toBe("Managed by the ERP");
    });

    test("ends in no click, and a press that did not travel does", () => {
        press("item");
        move(20);
        fireEvent.pointerUp(document, { pointerId: 1 });
        fireEvent.click(el("inside"));
        expect(clicks).toBe(0);
        act(() => { vi.advanceTimersByTime(10); });
        press("item");
        fireEvent.pointerUp(document, { pointerId: 1 });
        fireEvent.click(el("inside"));
        expect([clicks, reason()]).toEqual([1, undefined]);
    });

    test("selects none of the page's words", () => {
        press("item");
        move(20);
        document.getSelection()!.selectAllChildren(el("item"));
        fireEvent(document, new Event("selectionchange"));
        expect(document.getSelection()!.rangeCount).toBe(0);
    });

    test("a touch is refused as it holds; one that moves first is a scroll", () => {
        press("item", "touch");
        move(30);
        vi.advanceTimersByTime(400);
        expect(reason()).toBeUndefined();
        fireEvent.pointerUp(document, { pointerId: 1 });
        press("item", "touch");
        vi.advanceTimersByTime(300);
        expect(reason()).toBe("Managed by the ERP");
    });

    test("is another pointer's to make, and another button's never", () => {
        press("item");
        move(40, 2);
        fireEvent.pointerDown(el("card"), { button: 2, pointerId: 1, clientX: 10, clientY: 10 });
        expect(reason()).toBeUndefined();
    });

    test("is said at the item the handle names, where the handle is on a part of it", () => {
        press("face");
        move(20);
        expect(refused()).toEqual(["card"]);
    });
});

describe("Space on an item that never moves, which picks up one that does", () => {
    test("is refused, and scrolls nothing", () => {
        expect(fireEvent.keyDown(el("item"), { key: " " })).toBe(false);
        expect([refused(), reason()]).toEqual([["item"], "Managed by the ERP"]);
    });

    test("is a part's own inside it, and Enter is the item's", () => {
        fireEvent.keyDown(el("inside"), { key: " " });
        fireEvent.keyDown(el("item"), { key: "Enter" });
        expect([refused(), reason()]).toEqual([[], undefined]);
    });

    test("is refused no more than a press is, in content kept from the view before", () => {
        el("item").parentElement!.setAttribute("aria-disabled", "true");
        fireEvent.keyDown(el("item"), { key: " " });
        press("item");
        move(30);
        expect(reason()).toBeUndefined();
    });
});

test("an item with no reason to refuse takes no handle", () => {
    cleanup();
    render(<Items words={undefined} />);
    press("item");
    move(40);
    expect(reason()).toBeUndefined();
});
