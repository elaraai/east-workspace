/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The one field a number is typed into where it is drawn (`cell-field.tsx`): what each key writes and where it goes, what is
 * refused and in whose words, and what a blur and an unmounting do. What a Plan's cells and an Allocation's bars do with it is
 * their own suites'.
 */
import { useState, type ComponentProps } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { system } from "@elaraai/east-ui-components";
import { act } from "../e3-web-mount.test-utils.js";
import { CellField } from "./cell-field.js";

const WORDS = { locale: "en", notNumber: "Type a number", notWhole: "Type a whole number" };
const read = (text: string) => { const plain = text.trim(); return plain === "" ? undefined : /^-?\d*\.?\d+$/.test(plain) ? Number(plain) : null; };

type Given = Partial<ComponentProps<typeof CellField>>;
/** The field, drawn until it is left; what it wrote and whether it was cancelled. */
function open(given: Given = {}) {
    const onWrite = vi.fn(), onCancel = vi.fn();
    function Host() {
        const [shown, show] = useState(true);
        return <ChakraProvider value={system}><button type="button" onClick={() => show(false)}>hide</button>
            {shown && <CellField words={WORDS} text="80" seed={undefined} whole={false} name="Tue 11" read={read} {...given} onWrite={onWrite} onCancel={onCancel} />}</ChakraProvider>;
    }
    const { container } = render(<Host />);
    const input = () => screen.getByRole<HTMLInputElement>("spinbutton", { name: "Tue 11" });
    const type = (text: string) => act(async () => { fireEvent.input(input(), { target: { value: text } }); });
    const press = (key: string, more: object = {}) => act(async () => { fireEvent.keyDown(input(), { key, ...more }); });
    const wrote = () => onWrite.mock.calls.map(([value, move]) => [value, move]);
    return { input, type, press, wrote, onCancel, field: () => container.querySelector("[data-cell-field]")! };
}
afterEach(cleanup);

describe("what a key does", () => {
    test("Enter writes and stays, Tab goes on, Shift+Tab goes back, Esc writes nothing", async () => {
        for (const [key, more, move] of [["Enter", {}, "stay"], ["Tab", {}, "next"], ["Tab", { shiftKey: true }, "previous"]] as const) {
            const { type, press, wrote } = open();
            await type("60");
            await press(key, more);
            expect(wrote()).toEqual([[60, move]]);
            cleanup();
        }
        const left = open();
        await left.type("60");
        await left.press("Escape");
        expect([left.wrote(), left.onCancel.mock.calls.length]).toEqual([[], 1]);
    });
    test("it opens on the cell's text, or on the digit that opened it; cleared, it writes none", async () => {
        expect(open().input().value).toBe("80");
        cleanup();
        const { input, type, press, wrote } = open({ seed: "7" });
        expect(input().value).toBe("7");
        await type("");
        await press("Enter");
        expect(wrote()).toEqual([[undefined, "stay"]]);
    });
});

test("it is a ground of its own over a cell Colour by fills: its text and its refusal keep their ink", async () => {
    const { input, type, press, field } = open();
    await type("x");
    await press("Enter");
    expect([field().hasAttribute("data-item-ground"), input().closest("[data-item-ground]") === field(), screen.getByRole("alert").closest("[data-item-ground]") === field()]).toEqual([true, true, true]);
});

describe("what is refused", () => {
    const refuse = (value: number) => value > 100 ? "At most 100 t: 300 t in all" : undefined;
    test("a number its host takes no such of, in the host's words, until it is typed over; nothing is written", async () => {
        const { type, press, wrote, field } = open({ refuse });
        await type("500");
        await press("Enter");
        expect([screen.getByRole("alert").textContent, field().hasAttribute("data-invalid"), wrote()]).toEqual(["At most 100 t: 300 t in all", true, []]);
        await type("100");
        expect([screen.queryByRole("alert"), field().hasAttribute("data-invalid")]).toEqual([null, false]);
        await press("Tab");
        expect(wrote()).toEqual([[100, "next"]]);
    });
    test("text that is no number, and a fraction over whole numbers, before the host is asked", async () => {
        const host = vi.fn(refuse), some = open({ refuse: host, whole: true });
        await some.type("1.5");
        await some.press("Enter");
        expect([screen.getByRole("alert").textContent, host.mock.calls.length, some.wrote()]).toEqual(["Type a whole number", 0, []]);
    });
    test("left with one, it is as it was: nothing is written", async () => {
        const { input, type, wrote, onCancel } = open({ refuse });
        await type("500");
        await act(async () => { fireEvent.blur(input()); });
        expect([wrote(), onCancel.mock.calls.length]).toEqual([[], 1]);
    });
    test("it is said over the field, and back from its end, where its host says what is under it, or after it, is out of sight", () => {
        const plain = open().field();
        expect([plain.hasAttribute("data-above"), plain.hasAttribute("data-end")]).toEqual([false, false]);
        cleanup();
        const last = open({ above: true, end: true }).field();
        expect([last.hasAttribute("data-above"), last.hasAttribute("data-end")]).toEqual([true, true]);
    });
});

test("a blur writes it, and so does its going with a number unwritten; a refused one is not written then either", async () => {
    const blurred = open();
    await blurred.type("60");
    await act(async () => { fireEvent.blur(blurred.input()); });
    expect(blurred.wrote()).toEqual([[60, "leave"]]);
    cleanup();
    for (const [text, wrote] of [["60", [[60, "leave"]]], ["500", []]] as const) {
        const gone = open({ refuse: value => value > 100 ? "At most 100 t" : undefined });
        await gone.type(text);
        await act(async () => { fireEvent.click(screen.getByText("hide")); });
        expect(gone.wrote()).toEqual(wrote);
        cleanup();
    }
});

test("↑ and ↓ step it by what its host says, one where it says none", async () => {
    const tens = open({ step: 10 });
    await tens.press("ArrowUp");
    await waitFor(() => expect(tens.input().value).toBe("90"));
    cleanup();
    const ones = open();
    await ones.press("ArrowDown");
    await waitFor(() => expect(ones.input().value).toBe("79"));
});
