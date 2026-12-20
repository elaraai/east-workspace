/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The button's sizes follow the design system's Button card
 * (`app_design_system/guidelines/cards/parts-button.html`), which draws two:
 * the button, 32 tall with 12px of inline padding, and the small one, 24 tall
 * with 8, both in the body face at `--fs-body-sm`; an icon button is a square
 * of each. The theme draws the card's small button as its `xs` — its `sm`,
 * 28, is a toolbar row's (`theme/toolbar-row.ts`) — and the small one once
 * stood 26 tall in 11.5px, a size of the theme's own that nothing checked.
 * This reads the card's own rules and holds both recipes to them, naming the
 * size on any drift, and a card an export redraws fails here until the
 * recipes follow it.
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
    const card = { md: rule(".btn"), sm: rule(".btn.sm"), square: rule(".btn.ib"), smallSquare: rule(".btn.sm.ib") };

    test("the card draws what this reads it for: a button, a small one, and a square of each", () => {
        expect([card.md.get("height"), inline(card.md.get("padding")), card.md.get("font-size")]).toEqual(["32px", "12px", "var(--fs-body-sm)"]);
        expect([card.sm.get("height"), inline(card.sm.get("padding"))]).toEqual(["24px", "8px"]);
        // The small one sets no face of its own: the button's.
        expect(card.sm.has("font-size")).toBe(false);
        expect([card.square.get("width"), card.smallSquare.get("width")]).toEqual(["32px", "24px"]);
    });

    test("the theme's button, `md`, is the card's: its height, its inline padding, its face's size", () => {
        expect(px(buttons["md"]!["height"])).toBe(card.md.get("height"));
        expect(px(buttons["md"]!["paddingX"])).toBe(inline(card.md.get("padding")));
        expect(px(buttons["md"]!["fontSize"])).toBe(px("{fontSizes.body.sm}"));
    });

    test("the theme's small button, `xs`, is the card's small one: 24 tall, 8 of inline padding, the button's face", () => {
        expect(px(buttons["xs"]!["height"])).toBe(card.sm.get("height"));
        expect(px(buttons["xs"]!["paddingX"])).toBe(inline(card.sm.get("padding")));
        // The design system's `--fs-body-sm`, which the token guard holds this token to.
        expect(buttons["xs"]!["fontSize"]).toBe("{fontSizes.body.sm}");
        expect(px(buttons["xs"]!["fontSize"])).toBe(px(buttons["md"]!["fontSize"]));
    });

    test("an icon button is a square of each: 32, and the small one 24 — `xs`, and `2xs` at the button's radius", () => {
        expect([px(squares["md"]!["width"]), px(squares["md"]!["height"])]).toEqual([card.square.get("width"), card.md.get("height")]);
        for (const small of ["xs", "2xs"]) {
            expect([px(squares[small]!["width"]), px(squares[small]!["height"])], small).toEqual([card.smallSquare.get("width"), card.sm.get("height")]);
        }
    });

    test("a label and an icon button of one size stand as tall as each other, at every size both have", () => {
        for (const size of Object.keys(buttons).filter((name) => name in squares)) {
            expect(px(squares[size]!["height"]), size).toBe(px(buttons[size]!["height"]));
        }
    });
});
