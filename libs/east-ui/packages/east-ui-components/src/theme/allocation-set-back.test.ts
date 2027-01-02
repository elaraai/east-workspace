/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A booking outside the selection's focus (`data-dim`), as the Allocation's
 * recipe draws it (east-workspace#2172): on a number's step, whose ink is the
 * only one that holds there, its code and its amount are in the regular weight
 * and its fill stays; on anything else they keep their weight, and a quieter
 * ink sets them back.
 */

import { describe, expect, test } from "vitest";
import { allocationBuilderSlotRecipe } from "./slot-recipes/allocationBuilder.js";

/** A rule's styles, and a slot's: its own, and its rules by selector. */
type Rule = Readonly<Record<string, unknown>>;
const slot = (name: string): Rule => (allocationBuilderSlotRecipe.base as unknown as Readonly<Record<string, Rule>>)[name]!;
/** What a slot changes of a card outside the focus: each rule about one, by its selector. */
const setBack = (name: string): [string, Rule][] => Object.entries(slot(name)).filter(([selector]) => selector.includes("[data-dim]")) as [string, Rule][];

describe("a booking outside the selection's focus", () => {
    test.each([["cardCode", "semibold"], ["cardQty", "medium"]])("its %s is set back by its ink, and on a number's step by its weight, unless the pointer is on it", (name, own) => {
        expect(slot(name)["fontWeight"]).toBe(own);
        expect(setBack(name)).toEqual([
            ["[data-dim]:not(:hover) &", { color: "fg.subtle" }],
            ["[data-item-color=step][data-dim]:not(:hover) &", { fontWeight: "normal" }],
        ]);
    });

    test("what is left of it to allocate, a warning, is as it is in the focus", () => {
        expect([slot("cardLeft"), setBack("cardLeft")]).toEqual([{ color: "fg.warning", fontWeight: "semibold" }, []]);
    });

    test.each(["card", "rowCard"])("a %s filled by its colour stays filled: nothing but a drop's or a drag's refusal is drawn over it", (name) => {
        const grounds = setBack(name).filter(([, rule]) => "background" in rule).map(([selector]) => selector);
        expect(grounds).toEqual(["&[data-dim]:not(:hover, [data-item-color=value], [data-item-color=step])", "&[data-dim][data-drop-target=refused]", "&[data-dim][data-refuses]"]);
    });
});
