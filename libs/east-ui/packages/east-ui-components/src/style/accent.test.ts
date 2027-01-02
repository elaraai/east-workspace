/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { describe, expect, test } from "vitest";
import { system } from "../theme/index.js";
import { accentOf } from "./accent.js";

/** The CSS a wash is drawn as, through the theme's own system. */
const drawn = (color: string): unknown => system.css({ background: accentOf(color)!.wash });

describe("an author's accent", () => {
    test("is its whole edge, as it was given, and a 6% wash of it, whatever opacity a token carries", () => {
        expect(["status.warn", "brand.solid/40", "{colors.brand.solid}", "{colors.brand.solid/40}", "#cc3300", " status.neg "].map(accentOf)).toEqual([
            { edge: "status.warn", wash: "status.warn/6" },
            { edge: "brand.solid/40", wash: "brand.solid/6" },
            { edge: "{colors.brand.solid}", wash: "{colors.brand.solid}/6" },
            { edge: "{colors.brand.solid/40}", wash: "{colors.brand.solid}/6" },
            { edge: "#cc3300", wash: "#cc3300/6" },
            { edge: "status.neg", wash: "status.neg/6" },
        ]);
    });

    test("is mixed as it stands where it is a CSS function, a slash of its own in it", () => {
        expect(accentOf("rgb(200 50 0 / 50%)")?.wash).toBe("color-mix(in srgb, rgb(200 50 0 / 50%) 6%, transparent)");
        expect(accentOf("var(--tone)")?.wash).toBe("color-mix(in srgb, var(--tone) 6%, transparent)");
    });

    test("is drawn at 6% of the colour by the theme", () => {
        for (const color of ["status.warn", "brand.solid/40", "{colors.brand.solid}", "{colors.brand.solid/40}", "#cc3300", "rgb(200 50 0 / 50%)"]) {
            expect([color, JSON.stringify(drawn(color))]).toEqual([color, expect.stringMatching(/color-mix\(in srgb, .+ 6%, transparent\)/)]);
        }
    });

    test("is none where none is given, or a transparent one is: a part keeps its own edge and ground", () => {
        expect([undefined, "", " ", "transparent"].map(accentOf)).toEqual([undefined, undefined, undefined, undefined]);
    });
});
