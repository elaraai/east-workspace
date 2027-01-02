/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * @vitest-environment jsdom
 *
 * No DOM is under test: what it reads loads east-ui-components' entry, which needs one as it loads.
 *
 * A builder's kinds' colourings as one list (`join.ts`): in the kinds' order,
 * a name two share one line, the first kind's words and colours standing, and
 * which parts ask the slice.
 */

import { describe, expect, test } from "vitest";
import { category, named, range, text } from "./color-slice.test-utils.js";
import { joinColorings, type JoinedColoring } from "./join.js";

const keys = (all: readonly JoinedColoring[]) => all.map(({ key }) => key);
const asks = ({ by }: JoinedColoring) => by.parts.map(({ kind, asks: does }) => [kind, does]);

describe("a builder's colourings", () => {
    test("each once, in the order the kinds list them, with where each kind holds its items' answers", () => {
        const all = joinColorings([
            { key: "job", colorings: [category("customer"), range("hours")] },
            { key: "service", colorings: [category("crew"), range("hours"), category("customer")] },
        ]);
        expect(keys(all)).toEqual(["customer", "hours", "crew"]);
        expect(all.map(({ at }) => [...at])).toEqual([[["job", 0], ["service", 2]], [["job", 1], ["service", 1]], [["service", 0]]]);
    });
    test("a shared name takes the first kind's words, column, middle, format and colours", () => {
        const [spare] = joinColorings([
            { key: "job", colorings: [range("spare", { label: "Spare", column: "spare", min: -4, max: 4, middle: 0, colors: ["pink", "teal"] })] },
            { key: "service", colorings: [range("spare", { label: "Slack", column: "slack", min: -9, max: 2, middle: 1, colors: ["blue"], unset: true })] },
        ]);
        expect([spare!.label, spare!.column]).toEqual(["Spare", "spare"]);
        expect(spare!.by).toMatchObject({ type: "range", middle: 0, colors: ["pink", "teal"], unset: true });
        expect(spare!.by.parts).toMatchObject([{ kind: "job", min: -4, max: 4 }, { kind: "service", min: -9, max: 2 }]);
    });
    test("two categories join their values in order, and the first kind's colour of a value stands", () => {
        const [stage] = joinColorings([
            { key: "job", colorings: [category("stage", { values: named("Cut"), colors: { Cut: "danger" } })] },
            { key: "service", colorings: [category("stage", { values: named("Cut", "Test"), colors: { Cut: "info", Test: "success" }, unset: true })] },
        ]);
        expect(stage!.by).toMatchObject({ type: "category", unset: true });
        expect(stage!.by.type === "category" && [...stage!.by.colors]).toEqual([[text("Cut"), "danger"], [text("Test"), "success"]]);
    });
    test("a part asks for what it leaves out, by a field alone", () => {
        const all = joinColorings([{ key: "job", colorings: [
            category("indexed", { field: "customer" }), category("named", { field: "customer", values: named("Awl") }), category("empty"),
            range("both", { field: "hours" }), range("low", { field: "hours", max: 9 }), range("given", { field: "hours", min: 0, max: 9 }), range("none"),
        ] }]);
        expect(all.map((one) => asks(one)[0]![1])).toEqual([true, false, false, true, true, false, false]);
    });
    test("one kind may ask while another names its own", () => {
        const [customer] = joinColorings([
            { key: "job", colorings: [category("customer", { field: "customer" })] }, { key: "request", colorings: [category("customer", { field: "customer", values: named("Awl") })] },
        ]);
        expect(asks(customer!)).toEqual([["job", true], ["request", false]]);
    });
    test("each part says whether its rows hold more values than it carries", () => {
        const [customer] = joinColorings([
            { key: "job", colorings: [category("customer", { field: "customer", values: named("Awl"), more: true })] },
            { key: "request", colorings: [category("customer", { field: "customer", values: named("Bolt") })] },
        ]);
        expect(customer!.by.parts).toMatchObject([{ kind: "job", more: true, asks: false }, { kind: "request", more: false, asks: false }]);
    });
    test("one name that is a category and a range is refused, as the page's factory does", () => {
        expect(() => joinColorings([{ key: "job", colorings: [category("size")] }, { key: "service", colorings: [range("size")] }]))
            .toThrow("color 'size' is a category on 'job' and a range on 'service'");
    });
    test("no kinds, or none that lists one, is no colourings", () => {
        expect(joinColorings([])).toEqual([]);
        expect(joinColorings([{ key: "job", colorings: [] }])).toEqual([]);
    });
});
