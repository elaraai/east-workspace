/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Reduce Motion, as the theme's global styles honour it: a change is applied
 * where it is made. No element is given a transition — a duration above zero,
 * however small, makes one of every change of every element, since
 * `transition-property` is `all` unless an element says otherwise, and on iOS
 * a place written inline then arrives late: a scrolled window's rows were
 * drawn where the window had stood (found on an iPad, 1 Dec 2026). A delay
 * makes one by itself, its value held and then put where it goes, so there is
 * none either. A keyframe animation still runs to its end at once, so what
 * waits on its end hears it. The showcase's `reduced-motion.spec.ts` holds the
 * same in a browser, over what an element sets for itself.
 */

import { describe, expect, test } from "vitest";
import { globalCss } from "./global-css.js";

type Styles = Readonly<Record<string, unknown>>;

/** A rule of some styles, by its selector. */
function at(styles: unknown, selector: string): Styles {
    const rule = (styles as Styles)[selector];
    expect(rule, selector).toBeTypeOf("object");
    return rule as Styles;
}

const REDUCED = at(globalCss, "@media (prefers-reduced-motion: reduce)");
/** Every element, and each one's generated content. */
const EVERYTHING = ["*", "*::before", "*::after"];

describe("under Reduce Motion a change is applied where it is made", () => {
    test("no element is given a transition: its duration is none, never a short one, and its delay none", () => {
        for (const selector of EVERYTHING) {
            expect(at(REDUCED, selector).transitionDuration, selector).toBe("0s !important");
            expect(at(REDUCED, selector).transitionDelay, selector).toBe("0s !important");
        }
    });

    test("a keyframe animation runs to its end at once, once: its end is still heard", () => {
        for (const selector of EVERYTHING) {
            expect(at(REDUCED, selector).animationDuration, selector).toBe("0.001ms !important");
            expect(at(REDUCED, selector).animationIterationCount, selector).toBe("1 !important");
        }
    });

    test("nothing else of an element is touched: its transition's properties and its animation's delay are its own", () => {
        for (const selector of EVERYTHING) {
            expect(Object.keys(at(REDUCED, selector)).sort())
                .toEqual(["animationDuration", "animationIterationCount", "transitionDelay", "transitionDuration"]);
        }
    });
});
