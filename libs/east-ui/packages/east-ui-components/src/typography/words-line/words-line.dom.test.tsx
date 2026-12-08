/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * One line of words cut at a whole word (`WordsLine`): where it is cut — at the end of the last whole word that leaves
 * room for the ellipsis, the ellipsis alone where none does, nowhere where every word fits — measured from the line as
 * the page lays it out, in its own type; its words whole in the page, once, whatever it shows; and the recipe that draws
 * a cut as a clip at the word's end with the ellipsis after it, neither taking room.
 */
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { system } from "../../theme/index.js";
import { WordsLine, wordsCut } from "./index.js";
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

test("a line is cut at the end of the last whole word that leaves room for the ellipsis; nowhere where every word fits", () => {
    expect([wordsCut([30, 70, 100], 100, 8), wordsCut([30, 70, 100.4], 100, 8), wordsCut([], 100, 8)]).toEqual([undefined, undefined, undefined]);
    // The last word runs past the room: the word before it ends the line, with room for the ellipsis after it.
    expect(wordsCut([30, 70, 120], 100, 8)).toBe(70);
    // The word before it leaves no room for the ellipsis: the one before that.
    expect(wordsCut([30, 95, 120], 100, 8)).toBe(30);
    // No whole word leaves room: the ellipsis alone.
    expect([wordsCut([150, 200], 100, 8), wordsCut([95, 200], 100, 8)]).toEqual([0, 0]);
});

test("its words stay whole in the page, once, and uncut where the page lays nothing out", () => {
    const { container } = render(<ChakraProvider value={system}><WordsLine text="Tray ute 1" data-inspector-what="" /></ChakraProvider>);
    const line = container.querySelector<HTMLElement>("[data-words-line]")!;
    expect([line.textContent, line.hasAttribute("data-cut"), line.title, line.hasAttribute("data-inspector-what")]).toEqual(["Tray ute 1", false, "", true]);
});

test("too narrow for its words, it is cut where the page lays its words out — the words still whole in the page, the whole its hover", () => {
    // The page's geometry: a box 100 wide; the line's words ten pixels a character — `Tray` ends at 40, `ute` at 80,
    // `heavy` at 140 — and the ellipsis 8.
    vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(function (this: Element) { return this.hasAttribute("data-words-line") ? 100 : 0; });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        const inLine = this.parentElement?.hasAttribute("data-words-line") === true;
        const width = !inLine ? 0 : this.textContent === "…" ? 8 : 140;
        return { left: 0, top: 0, right: width, bottom: 0, width, height: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    const createRange = document.createRange.bind(document);
    vi.spyOn(document, "createRange").mockImplementation(() => {
        const range = createRange();
        let end = 0;
        range.setEnd = (_node, offset) => { end = offset; };
        range.getBoundingClientRect = () => ({ left: 0, top: 0, right: end * 10, bottom: 0, width: end * 10, height: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
        return range;
    });
    const { container } = render(<ChakraProvider value={system}><WordsLine text="Tray ute heavy" /></ChakraProvider>);
    const line = container.querySelector<HTMLElement>("[data-words-line]")!;
    expect([line.hasAttribute("data-cut"), line.style.getPropertyValue("--words-cut"), line.title, line.textContent]).toEqual([true, "80px", "Tray ute heavy", "Tray ute heavy"]);
    // The probe that measured the ellipsis is gone.
    expect(line.children.length).toBe(1);
});

test("the recipe draws a cut as a clip at the word's end with the ellipsis right after it, neither taking room", () => {
    const base = (system.getSlotRecipe("wordsLine") as { base: Record<string, Record<string, unknown>> }).base;
    expect([base.root!.overflow, base.root!.whiteSpace, base.root!["&[data-cut]::after"]]).toEqual([
        "hidden", "nowrap", { content: '"…"', position: "absolute", top: "0", insetInlineStart: "var(--words-cut)" },
    ]);
    expect([base.words!.display, base.words!["[data-cut] > &"]]).toEqual(["inline-block", { clipPath: "inset(0 calc(100% - var(--words-cut)) 0 0)" }]);
});
