/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * @vitest-environment jsdom
 *
 * No DOM is under test: what it reads loads east-ui-components' entry, which needs one as it loads.
 *
 * What a colouring is drawn by (`scale.ts`) and each item's look (`look.ts`):
 * its fill, its swatch, its words and the legend's entry it belongs to, for a
 * value, a number, none, and an item a state fills; and the legend's entries.
 */

import { describe, expect, test } from "vitest";
import { none, some, variant } from "@elaraai/east";
import { formatters } from "@elaraai/east-ui-components";
import type { ItemColorChoice } from "./colors.js";
import { answers, category, colorSlice, named, range, text, type SourceGiven } from "./color-slice.test-utils.js";
import { joinColorings, type ColoringValue, type KindColorings } from "./join.js";
import { looksOf } from "./look.js";
import type { ChosenEnds } from "./range.js";
import { askSlice } from "./reads.js";
import { ENTRY, colorScale, fieldsOf, legendEntries } from "./scale.js";
import { sourcePart } from "../schedule/visibility.js";

const resolve = (token: string) => `<${token}>`;

interface Given { readonly sources?: Readonly<Record<string, SourceGiven>>; readonly chosen?: Readonly<Record<string, ItemColorChoice>>; readonly ends?: ChosenEnds }
/** What a builder's first colouring is drawn by, over a slice that has answered. */
function drawn(kinds: readonly KindColorings[], { sources = {}, chosen = {}, ends }: Given = {}) {
    const coloring = joinColorings(kinds)[0]!;
    const { chrome } = colorSlice(sources);
    const sliceOf = (kind: string) => sourcePart(chrome, kind);
    const scale = colorScale({
        coloring, fields: fieldsOf(coloring, sliceOf), ends, formatters: formatters("en-GB"), answers: askSlice(coloring, sliceOf)!,
        colors: new Map(Object.entries(chosen).map(([value, color]) => [text(value), color])),
    });
    return { coloring, scale, look: looksOf({ coloring, scale, resolve }), legend: (others = false) => legendEntries(coloring, scale, others).map(({ words, swatch }) => [words, swatch]) };
}
const jobs = (...colorings: readonly ColoringValue[]): KindColorings[] => [{ key: "job", colorings }];

describe("an item with a value", () => {
    const { look } = drawn(jobs(category("customer", { label: "Customer", values: named("Awl", ["B", "Bolt Ltd"]), unset: true })));
    test("has its colour's light fill and a swatch, and says both in words", () => {
        const awl = look("job", answers("Awl"));
        expect(awl.props).toMatchObject({ "data-item-color": "value", "data-item-line": "own", style: { "--item-hue": "<accent.purple>", "--item-line": "<accent.purple>" } });
        expect([awl.swatch, awl.said, awl.entry]).toEqual([{ "data-item-swatch": "", "aria-hidden": "true" }, "Customer · Awl", ENTRY.value(text("Awl"), 0).key]);
        expect(look("job", answers("B")).said).toBe("Customer · Bolt Ltd");
    });
    test("that a state fills keeps its fill, and shows the swatch", () => {
        const held = look("job", answers("Awl"), { filled: true });
        expect([held.props["data-item-color"], held.swatch, held.said]).toEqual(["held", { "data-item-swatch": "", "aria-hidden": "true" }, "Customer · Awl"]);
    });
    test("is one look for every item that shares it", () => {
        expect(look("job", answers("Awl"))).toBe(look("job", answers("Awl")));
        expect(look("job", answers("Awl"), { filled: true })).not.toBe(look("job", answers("Awl")));
        expect(look("job", answers(null))).toBe(look("job", answers(null)));
    });
    test("neither named nor found is Others, in its own words, and marked so for the legend, as a value in their grey is", () => {
        const { look: of, legend } = drawn(jobs(category("customer", { label: "Customer", values: named("Awl") })));
        const zelkova = of("job", answers("Zelkova")), held = of("job", answers("Zelkova"), { filled: true });
        expect([zelkova.props.style, zelkova.said, zelkova.entry]).toMatchObject([{ "--item-hue": "<accent.slate>" }, "Customer · Zelkova", "others"]);
        const marked = (one: typeof zelkova) => one.props["data-item-others"];
        const grey = drawn(jobs(category("customer", { values: named("Awl"), unset: true })), { chosen: { Awl: "others" } }).look;
        expect([zelkova, held, grey("job", answers("Awl")), of("job", answers("Awl")), grey("job", answers(null))].map(marked)).toEqual(["", "", "", undefined, undefined]);
        expect([legend(), legend(true)]).toEqual([[["Awl", "accent.purple"]], [["Awl", "accent.purple"], ["Others", "accent.slate"]]]);
    });
    test("is dimmed by every entry but its own", () => {
        const dim = (colors: ReturnType<typeof answers>) => (look("job", colors).props.style as Record<string, string>)["--item-dim"];
        expect([dim(answers("Awl")), dim(answers("B")), dim(answers("Zelkova")), dim(answers(null))]).toEqual([
            "var(--color-dim-v0, var(--color-dim, 1))", "var(--color-dim-v1, var(--color-dim, 1))", "var(--color-dim-others, var(--color-dim, 1))", "var(--color-dim-unset, var(--color-dim, 1))",
        ]);
    });
});

describe("an item with a number", () => {
    const { look } = drawn(jobs(range("hours", { label: "Hours", min: 0, max: 10, unset: true })));
    test("has its step's fill and its ink, no swatch, and a brand line", () => {
        const low = look("job", answers(1)), high = look("job", answers(9));
        expect(low.props).toMatchObject({ "data-item-color": "step", "data-item-line": "brand", style: { "--item-fill": "<heat.1>", "--item-ink": "<fg>", "--item-line": "<brandPressed>" } });
        expect(high.props.style).toMatchObject({ "--item-fill": "<heat.5>", "--item-ink": "<bg.surface>" });
        expect([low.swatch, low.said, low.entry]).toEqual([undefined, "Hours · 1", ENTRY.step(0).key]);
    });
    test("that a state fills shows its step as an edged swatch", () => {
        expect(look("job", answers(1), { filled: true })).toMatchObject({ props: { "data-item-color": "held" }, swatch: { "data-item-swatch": "", "data-step": "" } });
    });
    test("in an app's own colours has its line in them", () => {
        const { look: of } = drawn(jobs(range("hours", { min: 0, max: 10, colors: ["teal"] })));
        expect(of("job", answers(9)).props).toMatchObject({ "data-item-line": "own", style: { "--item-line": "<accent.teal>" } });
    });
    test("that is NaN or infinite is unset, as no number is", () => {
        for (const none of [NaN, Infinity, -Infinity, null]) {
            expect(look("job", answers(none))).toMatchObject({ props: { "data-item-color": "unset" }, swatch: undefined, said: "Hours · Unset", entry: "unset", paint: undefined });
        }
    });
    test("over rows that hold none is drawn as it is, and not called unset", () => {
        const { look: of, legend } = drawn(jobs(range("hours", { label: "Hours", field: "hours", unset: true })), { sources: { job: { ends: {} } } });
        expect(of("job", answers(4))).toMatchObject({ props: { "data-item-color": "unset" }, said: undefined });
        expect(legend()).toEqual([]);
    });
});

describe("an item with no value", () => {
    test("says Unset only where the colouring has it: no condition holding says nothing", () => {
        const of = (unset: boolean) => drawn(jobs(category("late", { label: "Late", values: named("Over a day"), unset }))).look("job", answers(null));
        expect([of(true).said, of(true).entry, of(false).said, of(false).entry]).toEqual(["Late · Unset", "unset", undefined, undefined]);
    });
    test("nor has an item of a kind that lists no such colouring", () => {
        const { look } = drawn([{ key: "job", colorings: [category("customer", { values: named("Awl"), unset: true })] }, { key: "shift", colorings: [] }]);
        expect(look("shift", [])).toMatchObject({ props: { "data-item-color": "unset" }, said: undefined, entry: undefined });
    });
    test("each kind's answer is at its own place", () => {
        const { look } = drawn([{ key: "job", colorings: [category("customer", { values: named("Awl", "Bolt") })] }, { key: "service", colorings: [range("cost"), category("customer")] }]);
        expect([look("job", answers("Bolt")).said, look("service", answers(4, "Awl")).said]).toEqual(["customer · Bolt", "customer · Awl"]);
    });
});

describe("the legend's entries", () => {
    test("the values that have a colour, then Others where some share it, then Unset", () => {
        expect(drawn(jobs(category("customer", { values: named(..."ABCDEFG"), unset: true }))).legend().map(([words]) => words)).toEqual(["A", "B", "C", "D", "E", "F", "Others", "Unset"]);
        expect(drawn(jobs(category("customer", { field: "customer" })), { sources: { job: { values: { customer: [..."ABCDEFG"] } } } }).legend().map(([words]) => words))
            .toEqual(["A", "B", "C", "D", "E", "F", "Others"]);
    });
    test("a value a person made Others is not named", () => {
        expect(drawn(jobs(category("customer", { values: named("Awl", "Bolt") })), { chosen: { Awl: "others" } }).legend()).toEqual([["Bolt", "accent.purple"], ["Others", "accent.slate"]]);
    });
    test("a range's steps, in the app's format, else its field's, at the ends the person changed", () => {
        const source = { ends: { hours: { min: 0, max: 100 } }, fields: [{ fieldId: "hours", kind: "float", format: some(variant("percent", null)) }] } as SourceGiven;
        const hours = jobs(range("hours", { field: "hours", unset: true }));
        expect(drawn(hours, { sources: { job: source }, ends: { to: 1 } }).legend().map(([words]) => words)).toEqual(["< 20%", "20%–40%", "40%–60%", "60%–80%", "≥ 80%", "Unset"]);
        const plain = jobs(range("hours", { field: "hours", format: variant("number", { minimumFractionDigits: none, maximumFractionDigits: none, signDisplay: none }) }));
        expect(drawn(plain, { sources: { job: source }, ends: { to: 1 } }).legend()[0]![0]).toBe("< 0.2");
    });
    test("nothing where there is nothing to name, though items may be unset — and Others where one drawn is", () => {
        const { legend } = drawn(jobs(category("customer", { field: "customer", unset: true })), { sources: { job: { values: {} } } });
        expect([legend(), legend(true)]).toEqual([[], [["Others", "accent.slate"], ["Unset", undefined]]]);
    });
});

describe("the slice's hints", () => {
    const hint = (value: string, label: string) => ({ value, label });
    test("name a value neither the app nor a status did, by its field, an optional one's by what it holds", () => {
        const of = (optional: boolean) => drawn(jobs(category("customer", { field: "customer" })), { sources: { job: {
            values: { customer: ["awl", "bolt"] }, fields: [{ fieldId: "customer", optional, values: [hint(optional ? `.some ${text("awl")}` : text("awl"), "Awl Ltd")] }],
        } } }).legend().map(([words]) => words);
        expect([of(false), of(true)]).toEqual([["Awl Ltd", "bolt"], ["Awl Ltd", "bolt"]]);
    });
});

describe("what is asked", () => {
    test("every part that leaves something out, at once, and no other", () => {
        const coloring = joinColorings([
            { key: "job", colorings: [category("customer", { field: "customer" })] }, { key: "service", colorings: [category("customer", { values: named("Awl") })] },
            { key: "request", colorings: [category("customer", { field: "buyer" })] },
        ])[0]!;
        const slice = colorSlice({ job: { values: { customer: ["Awl"] } }, service: {}, request: { values: { buyer: ["Bolt"] } } }, { state: "pending" });
        expect(askSlice(coloring, (kind) => sourcePart(slice.chrome, kind))).toBeUndefined();
        expect(slice.asked).toEqual(["job.firstValues(customer, 7)", "request.firstValues(buyer, 7)"]);
    });
    test("a part whose source the slice lacks is an error that names it", () => {
        const coloring = joinColorings(jobs(range("hours", { field: "hours" })))[0]!;
        expect(() => askSlice(coloring, () => undefined)).toThrow("no source for 'job', whose colouring by 'hours'");
    });
});
