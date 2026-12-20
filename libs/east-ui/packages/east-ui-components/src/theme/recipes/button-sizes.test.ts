/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The button's sizes and the design system's Button card
 * (`app_design_system/guidelines/cards/parts-button.html`) say the same thing.
 * The card draws three: the button, 32 tall with 12px of inline padding in the
 * body face at `--fs-body-sm`; the small one, 26 tall with 8 in 11.5px; and a
 * toolbar row's, 28 tall, the button otherwise. An icon button is a square: 32,
 * a toolbar row's 28, the small one 24 on its own and 26 beside a small
 * button; and an icon beside a button's words is the words' size. The theme
 * draws the buttons as its `md`, `xs` and `sm`, the squares as its `md`, `sm`,
 * `2xs` and `xs`.
 *
 * This reads the card's own rules and holds both recipes to them, naming the
 * size on any drift, so neither moves without the other. Which one follows is
 * a decision, not this test's: on 20 Dec 2026 the theme's small button was
 * moved to the card's 24 at 12.5, an icon beside its words then stood a pixel
 * lower against them, and it was put back and the card corrected to the theme.
 */

import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { system } from "../index.js";
import { buttonRecipe } from "./button.js";
import { iconButtonRecipe } from "./icon-button.js";

const CARD = readFileSync(fileURLToPath(new URL("../../../../../app_design_system/guidelines/cards/parts-button.html", import.meta.url)), "utf8");

/** A rule of the card's own stylesheet, by its selector: its declarations, by property. */
function rule(selector: string): ReadonlyMap<string, string> {
    const sheet = /<style>([\s\S]*?)<\/style>/u.exec(CARD)?.[1] ?? "";
    for (const block of sheet.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
        if (block[1]!.trim() !== selector) continue;
        return new Map(block[2]!.split(";").map((line) => line.trim()).filter((line) => line !== "").map((line) => {
            const colon = line.indexOf(":");
            return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()] as const;
        }));
    }
    throw new Error(`the Button card has no rule for ${selector}`);
}

/** A recipe's value as the page gets it, in px: a token's value where it names one, a rem at the page's 16px. */
function px(value: unknown): string {
    const named = typeof value === "string" ? /^\{(.+)\}$/u.exec(value)?.[1] : undefined;
    const raw = named === undefined ? String(value) : String(system.token(named));
    const rem = /^([\d.]+)rem$/u.exec(raw);
    return rem === null ? raw : `${Number(rem[1]) * 16}px`;
}

/** The card's inline padding: the second of `0 12px`. */
const inline = (padding: string | undefined): string | undefined => padding?.split(/\s+/u)[1];

type Size = Record<string, unknown>;
const buttons = buttonRecipe.variants!.size as Record<string, Size>;
const squares = iconButtonRecipe.variants!.size as Record<string, Size>;

describe("the button's sizes are the design system's (the Button card)", () => {
    const card = {
        md: rule(".btn"), sm: rule(".btn.sm"), row: rule(".btn.row"),
        square: rule(".btn.ib"), smallSquare: rule(".btn.sm.ib"), pairSquare: rule(".btn.sm.ib.pair"), rowSquare: rule(".btn.row.ib"),
        icon: rule(".btn i"), smallIconAlone: rule(".btn.sm.ib i"), rowIconAlone: rule(".btn.row.ib i"),
    };

    test("the card draws what this reads it for: a button, a small one, a toolbar row's, and their squares", () => {
        expect([card.md.get("height"), inline(card.md.get("padding")), card.md.get("font-size")]).toEqual(["32px", "12px", "var(--fs-body-sm)"]);
        expect([card.sm.get("height"), inline(card.sm.get("padding")), card.sm.get("font-size")]).toEqual(["26px", "8px", "11.5px"]);
        // A toolbar row's button sets its height alone: the button's padding and face.
        expect([...card.row]).toEqual([["height", "28px"]]);
        expect([card.square.get("width"), card.rowSquare.get("width")]).toEqual(["32px", "28px"]);
        // The small square is 24 on its own, and 26 beside a small button, as tall as it.
        expect([card.smallSquare.get("width"), card.smallSquare.get("height")]).toEqual(["24px", "24px"]);
        expect([card.pairSquare.get("width"), card.pairSquare.get("height")]).toEqual(["26px", card.sm.get("height")]);
        // An icon beside words is the words' size; alone in a small square or a toolbar row's, 14.
        expect([card.icon.get("font-size"), card.smallIconAlone.get("font-size"), card.rowIconAlone.get("font-size")]).toEqual(["1em", "14px", "14px"]);
    });

    test("the theme's button, `md`, is the card's: its height, its inline padding, its face's size", () => {
        expect(px(buttons["md"]!["height"])).toBe(card.md.get("height"));
        expect(px(buttons["md"]!["paddingX"])).toBe(inline(card.md.get("padding")));
        expect(px(buttons["md"]!["fontSize"])).toBe(px("{fontSizes.body.sm}"));
    });

    test("the theme's small button, `xs`, is the card's small one: 26 tall, 8 of inline padding, its words 11.5", () => {
        expect(px(buttons["xs"]!["height"])).toBe(card.sm.get("height"));
        expect(px(buttons["xs"]!["paddingX"])).toBe(inline(card.sm.get("padding")));
        expect(px(buttons["xs"]!["fontSize"])).toBe(card.sm.get("font-size"));
    });

    test("the theme's toolbar row button, `sm`, is the card's: 28 tall, the button's inline padding and face", () => {
        expect(px(buttons["sm"]!["height"])).toBe(card.row.get("height"));
        expect(px(buttons["sm"]!["paddingX"])).toBe(inline(card.md.get("padding")));
        expect(px(buttons["sm"]!["fontSize"])).toBe(px(buttons["md"]!["fontSize"]));
    });

    test("an icon button is the card's square — 32, a toolbar row's 28, the small 24, the 26 beside a small button — and under 32 its icon the card's 14", () => {
        const drawn = [
            ["md", card.square.get("width"), card.md.get("height"), undefined],
            ["sm", card.rowSquare.get("width"), card.row.get("height"), card.rowIconAlone.get("font-size")],
            ["2xs", card.smallSquare.get("width"), card.smallSquare.get("height"), card.smallIconAlone.get("font-size")],
            ["xs", card.pairSquare.get("width"), card.pairSquare.get("height"), card.smallIconAlone.get("font-size")],
        ] as const;
        for (const [size, width, height, icon] of drawn) {
            expect([px(squares[size]!["width"]), px(squares[size]!["height"])], size).toEqual([width, height]);
            // The 32 square's icon is not held: the card draws 16 there and the theme 14, as each did before this test.
            if (icon !== undefined) expect(px(squares[size]!["fontSize"]), size).toBe(icon);
        }
    });

    test("a label and an icon button of one size stand as tall as each other, at every size both have", () => {
        for (const size of Object.keys(buttons).filter((name) => name in squares)) {
            expect(px(squares[size]!["height"]), size).toBe(px(buttons[size]!["height"]));
        }
    });
});
