/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the board's modules load east-ui-components' entry, which needs one as it loads.
 *
 * What a fit says over a panel's rows, pure: the runs of rows that refuse for one reason and what each run's label says
 * (A27), and the marker of a best fit out of view (A31).
 */
import { describe, expect, test } from "vitest";
import { none, variant } from "@elaraai/east";
import { fitsMarker, refusalRuns } from "./fit-marks.js";
import type { Fit } from "./model.js";
import type { Noun } from "./nouns.js";
import { ROW_H } from "./timeline-layout.js";

const NOUN: Noun = { one: "Kiln", other: "Kilns", article: "a" };
const day = (d: number) => new Date(Date.UTC(2027, 4, d));
const fits = variant("fits", { score: 1, why: "room for it", warn: none }) as Fit;
const over = (by: number, group = "Over max") => variant("refused", { group, reason: `${by} over`, measure: variant("amount", { lead: "by", value: by }) }) as Fit;
const next = (d: number) => variant("refused", { group: "Next job too soon", reason: `next job ${d}`, measure: variant("day", { lead: "next job", at: day(d) }) }) as Fit;
const busy = variant("refused", { group: "Busy", reason: "busy", measure: none }) as Fit;

describe("the runs of rows that refuse for one reason (A27)", () => {
    test("rows beside one another of one group are one run, over the range of what they say", () => {
        expect(refusalRuns([over(4), over(13), over(7)], NOUN, "m³")).toEqual([{ from: 0, to: 2, label: "Over max", meta: "3 kilns · by 4–13 m³", tip: "4 over · 13 over · 7 over" }]);
    });
    test("a run ends at a row that fits, one with no verdict, and one of another group", () => {
        expect(refusalRuns([over(4), fits, over(4), undefined, over(4), busy], NOUN, "m³").map(({ from, to, label }) => [from, to, label]))
            .toEqual([[0, 0, "Over max"], [2, 2, "Over max"], [4, 4, "Over max"], [5, 5, "Busy"]]);
    });
    test("one row says no count; one amount, or one day, no range; nothing measured, nothing", () => {
        expect([[over(4)], [over(4), over(4)], [next(19)], [next(20), next(19), next(20)], [busy], [busy, busy]].map(run => refusalRuns(run, NOUN, "m³")[0]!.meta))
            .toEqual(["by 4 m³", "2 kilns · by 4 m³", "next job Wed 19", "3 kilns · next job Wed 19 – Thu 20", "", "2 kilns"]);
    });
    test("none with nothing refused", () => {
        expect(refusalRuns([], NOUN, "m³")).toEqual([]);
        expect(refusalRuns([fits, undefined, fits], NOUN, "m³")).toEqual([]);
    });
});

describe("the marker of a best fit out of view (A31)", () => {
    const rows = new Map([["a", 0], ["b", 4], ["c", 9], ["d", 12]]);
    /** Five rows in view, from a row down. */
    const marker = (ranks: readonly string[], from: number, why?: "page" | "filters") =>
        fitsMarker({ ranks, row: key => rows.get(key), top: from * ROW_H, view: 5 * ROW_H, nameOf: key => `K-${key}`, why });
    test("none with the best in view, whatever of the others is; none with no fit, nor before the panel is measured", () => {
        expect(marker(["b", "d"], 0)).toBeUndefined();
        expect(marker([], 0)).toBeUndefined();
        expect(fitsMarker({ ranks: ["d"], row: key => rows.get(key), top: 0, view: 0, nameOf: key => key, why: undefined })).toBeUndefined();
    });
    test("it says which side the best is on, and how many of the best are on that side", () => {
        expect(marker(["d", "c", "a"], 0)).toEqual({ side: "below", resource: "d", label: "2 fits below · #1 K-d · drop here" });
        expect(marker(["a", "d"], 5)).toEqual({ side: "above", resource: "a", label: "1 fit above · #1 K-a · drop here" });
    });
    test("a row cut by the panel's edge is not in view", () => {
        expect(marker(["b"], -0.5)?.side).toBe("below");
        expect(marker(["b"], 4.5)?.side).toBe("above");
    });
    test("one with no row says why, as far as that is known", () => {
        expect([undefined, "filters", "page"].map(why => marker(["z", "a"], 0, why as "page" | "filters" | undefined))).toEqual([
            { side: "hidden", resource: "z", label: "#1 K-z · drop here" },
            { side: "hidden", resource: "z", label: "#1 K-z is hidden by Filters · drop here" },
            { side: "hidden", resource: "z", label: "#1 K-z is not on this page · drop here" },
        ]);
    });
});
