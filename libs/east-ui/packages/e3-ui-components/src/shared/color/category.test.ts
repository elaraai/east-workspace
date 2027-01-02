/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * @vitest-environment jsdom
 *
 * No DOM is under test: what it reads loads east-ui-components' entry, which needs one as it loads.
 *
 * The colours a category's values take (`category.ts`): handed out in order,
 * skipping what the app and the person used, into Others; the first six alone
 * of an index's; and each value's words.
 */

import { describe, expect, test } from "vitest";
import { IntegerType, StringType, StructType, VariantType, NullType, BooleanType, printFor, variant } from "@elaraai/east";
import { categoryScale, ownWords, shownColors, startingColors, type CategoryScale } from "./category.js";
import { category, named, text, type CategoryGiven } from "./color-slice.test-utils.js";
import { ITEM_COLORS } from "@elaraai/e3-ui/internal";
import type { ItemColorChoice } from "./colors.js";
import { joinColorings, type CategoryBy, type NamedValue } from "./join.js";

const byOf = (...kinds: readonly CategoryGiven[]): CategoryBy =>
    joinColorings(kinds.map((given, i) => ({ key: `kind${i}`, colorings: [category("by", given)] })))[0]!.by as CategoryBy;

/** What an index answers: its first values, labelled with their own words. */
const indexed = (...values: readonly string[]): NamedValue[] => values.map((value) => ({ value: text(value), label: value }));

interface Given { readonly found?: readonly (readonly NamedValue[] | undefined)[]; readonly chosen?: Readonly<Record<string, ItemColorChoice>>; readonly hints?: Readonly<Record<string, string>> }
const scaleOf = (by: CategoryBy, { found = by.parts.map(() => undefined), chosen = {}, hints = {} }: Given = {}): CategoryScale => categoryScale({
    by, found, chosen: new Map(Object.entries(chosen).map(([value, color]) => [text(value), color])),
    hint: (value) => Object.entries(hints).find(([key]) => text(key) === value)?.[1],
});
/** Each value's words and its colour. */
const colorsOf = (scale: CategoryScale) => scale.values.map(({ words, token }) => [words, token.replace("accent.", "")]);
const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];

describe("values the app names", () => {
    test("take the six colours in their order, and the rest are Others", () => {
        const scale = scaleOf(byOf({ values: named(...LETTERS) }));
        expect(colorsOf(scale)).toEqual([["A", "purple"], ["B", "orange"], ["C", "teal"], ["D", "yellow"], ["E", "pink"], ["F", "blue"], ["G", "slate"], ["H", "slate"]]);
        expect(scale.values.map(({ others }) => others)).toEqual([false, false, false, false, false, false, true, true]);
    });
    test("one the app gave a colour keeps it, however many, and the six skip those the app used", () => {
        const scale = scaleOf(byOf({ values: named("A", "B", "C", "D"), colors: { B: "purple", D: "danger" } }));
        expect(colorsOf(scale)).toEqual([["A", "orange"], ["B", "purple"], ["C", "teal"], ["D", "status.neg"]]);
        expect(scale.values.map(({ choice }) => choice)).toEqual(["orange", "purple", "teal", undefined]);
    });
    test("two values may share a colour the app gave both", () => {
        expect(colorsOf(scaleOf(byOf({ values: named("A", "B", "C"), colors: { A: "teal", B: "teal" } })))).toEqual([["A", "teal"], ["B", "teal"], ["C", "purple"]]);
    });
    test("those only its colours name are listed after the rest", () => {
        expect(colorsOf(scaleOf(byOf({ values: named("B"), colors: { Z: "pink" } })))).toEqual([["B", "purple"], ["Z", "pink"]]);
    });
    test("with no values and no colours there are none", () => {
        expect(scaleOf(byOf({}))).toMatchObject({ values: [], more: false });
    });
});

describe("values an index gives", () => {
    const by = (colors: CategoryGiven["colors"] = {}) => byOf({ field: "customer", colors });
    test("the first six take a colour, and a seventh says there are Others, unnamed", () => {
        const scale = scaleOf(by(), { found: [indexed(...LETTERS.slice(0, 7))] });
        expect([scale.values.length, scale.more, scale.byValue.has(text("G"))]).toEqual([6, true, false]);
        expect(scaleOf(by(), { found: [indexed(...LETTERS.slice(0, 6))] }).more).toBe(false);
    });
    test("one past the six that the app's colours name has its colour, after the rest", () => {
        const scale = scaleOf(by({ H: "blue" }), { found: [indexed(...LETTERS.slice(0, 7))] });
        expect(colorsOf(scale)).toEqual([["A", "purple"], ["B", "orange"], ["C", "teal"], ["D", "yellow"], ["E", "pink"], ["F", "slate"], ["H", "blue"]]);
        expect(scale.more).toBe(true);
    });
    test("one past the six with a colour of its own — the app's, or a person's — is none of the Others", () => {
        const seven = { found: [indexed(...LETTERS.slice(0, 7))] };
        expect([scaleOf(by({ G: "danger" }), seven).more, scaleOf(by(), { ...seven, chosen: { G: "pink" } }).more, scaleOf(by(), { ...seven, chosen: { H: "pink" } }).more]).toEqual([false, false, true]);
        // Named by a later kind, it is listed with the rest.
        const both = byOf({ field: "customer" }, { field: "customer", values: named(["G", "Gauge Ltd"]) });
        const scale = scaleOf(both, { found: [indexed(...LETTERS.slice(0, 7)), undefined] });
        expect([scale.more, scale.values.at(-1)]).toMatchObject([false, { words: "Gauge Ltd", others: true }]);
    });
    test("across two kinds the six are the joined list's, the first kind's first, one both hold counted once", () => {
        const both = byOf({ field: "customer" }, { field: "customer" });
        const scale = scaleOf(both, { found: [indexed("M", "N", "O", "P"), indexed("A", "N", "Q", "R")] });
        expect([scale.values.map(({ words }) => words), scale.more]).toEqual([["M", "N", "O", "P", "A", "Q"], true]);
    });
    test("one kind's own names beside another's index keep their place and their words", () => {
        const both = byOf({ field: "customer", values: [...named(["A", "Awl Ltd"])] }, { field: "customer" });
        expect(scaleOf(both, { found: [undefined, indexed("A", "B")] }).values.map(({ words }) => words)).toEqual(["Awl Ltd", "B"]);
    });
});

describe("what a person gave", () => {
    const by = byOf({ values: named("A", "B", "C"), colors: { C: "pink" } });
    test("stands over the app's, and no other value is handed it", () => {
        expect(colorsOf(scaleOf(by, { chosen: { B: "purple", C: "blue" } }))).toEqual([["A", "orange"], ["B", "purple"], ["C", "blue"]]);
    });
    test("Others is its grey, and uses up none of the six", () => {
        const scale = scaleOf(by, { chosen: { A: "others" } });
        expect(colorsOf(scale)).toEqual([["A", "slate"], ["B", "purple"], ["C", "pink"]]);
        expect(scale.values[0]).toMatchObject({ others: true, choice: "others" });
    });
    test("a colour given to a value that is there no more is free again", () => {
        expect(colorsOf(scaleOf(by, { chosen: { Gone: "purple" } }))[0]).toEqual(["A", "purple"]);
        // An index that gave fewer than it was asked for gave every one.
        expect(colorsOf(scaleOf(byOf({ field: "customer" }), { found: [indexed("A", "B")], chosen: { Gone: "purple" } }))).toEqual([["A", "purple"], ["B", "orange"]]);
    });
    describe("to a value the record may hold past those read", () => {
        const index = byOf({ field: "customer", colors: { Z: "danger" } });
        const seven = (values: readonly string[], chosen: NonNullable<Given["chosen"]>) => colorsOf(scaleOf(index, { found: [indexed(...values)], chosen }));
        test("stands, in its place after the app's own, as a new value pushes it past the sixth, past the seventh, or as another is found before them", () => {
            const before = seven(["B", "C", "D", "E", "F", "G"], { G: "purple" });
            expect(before).toEqual([["B", "orange"], ["C", "teal"], ["D", "yellow"], ["E", "pink"], ["F", "blue"], ["G", "purple"], ["Z", "status.neg"]]);
            const pushed = [["A", "orange"], ["B", "teal"], ["C", "yellow"], ["D", "pink"], ["E", "blue"], ["F", "slate"], ["Z", "status.neg"], ["G", "purple"]];
            expect(seven(["A", "B", "C", "D", "E", "F", "G"], { G: "purple" })).toEqual(pushed);
            expect(seven(["A", "B", "C", "D", "E", "F", "FF"], { G: "purple" })).toEqual(pushed);
        });
        test("is no other value's meanwhile; Others given to one stands too", () => {
            expect(seven(LETTERS.slice(0, 7), { H: "orange", Q: "others" }).slice(-4)).toEqual([["F", "slate"], ["Z", "status.neg"], ["H", "orange"], ["Q", "slate"]]);
        });
        test("stands where one kind's index may hold more, or a second kind's gave it past the six, and goes once every kind's gave all", () => {
            const both = byOf({ field: "customer" }, { field: "customer" });
            const last = (first: readonly string[], second: readonly string[], chosen: string) => colorsOf(scaleOf(both, { found: [indexed(...first), indexed(...second)], chosen: { [chosen]: "pink" } })).at(-1);
            expect([last(["A"], LETTERS.slice(0, 7), "Y"), last(["M", "N", "O", "P"], ["A", "B", "C"], "C"), last(["A"], ["B"], "Y")]).toEqual([["Y", "pink"], ["C", "pink"], ["B", "orange"]]);
        });
        test("stands where a record read whole says it holds more than the six it sends, which are Others but for one shown past them", () => {
            const six = { field: "customer", values: named(...LETTERS.slice(0, 6)) };
            const sent = byOf(six), first = byOf({ ...six, more: true });
            const of = (by: CategoryBy, chosen: Given["chosen"] = {}) => { const scale = scaleOf(by, { chosen }); return [scale.values.length, scale.values.at(-1)!.words, scale.more]; };
            expect([of(sent, { G: "pink" }), of(first), of(first, { G: "pink" }), of({ ...first, colors: new Map([[text("Z"), "danger"]]) })]).toEqual([[6, "F", false], [6, "F", true], [7, "G", false], [7, "Z", false]]);
        });
    });
});

describe("a value's words", () => {
    test("the app's, else the slice's hint, else its own — an index's label is its own", () => {
        const by = byOf({ field: "customer", values: named(["A", "Awl Ltd"], "B", "C") });
        expect(scaleOf(by, { hints: { A: "unused", B: "Bolt Ltd" } }).values.map(({ words }) => words)).toEqual(["Awl Ltd", "Bolt Ltd", "C"]);
        expect(scaleOf(byOf({ field: "customer" }), { found: [indexed("A", "B")], hints: { B: "Bolt Ltd" } }).values.map(({ words }) => words)).toEqual(["A", "Bolt Ltd"]);
    });
    test("one that is none of them says its hint or its own too", () => {
        const scale = scaleOf(byOf({ values: named("A") }), { hints: { Z: "Zelkova" } });
        expect([scale.wordsOf(text("Z")), scale.wordsOf(text("Y"))]).toEqual(["Zelkova", "Y"]);
    });
    test("its own, from its text: a text as it is, a case spelled out, yes and no, a whole number", () => {
        const Stage = VariantType({ in_progress: NullType, "on hold": NullType, Done: NullType });
        const printStage = printFor(Stage);
        expect([printFor(StringType)('say "hi"\n'), printStage(variant("in_progress", null)), printStage(variant("on hold", null)), printStage(variant("Done", null)),
            printFor(BooleanType)(true), printFor(BooleanType)(false), printFor(IntegerType)(-12n), "Over four hours"].map(ownWords))
            .toEqual(['say "hi"\n', "In progress", "On hold", "Done", "Yes", "No", "-12", "Over four hours"]);
    });
    test("a text with nothing to read is Empty, unless the app or the slice has words for it", () => {
        expect(["", "  "].map((value) => ownWords(text(value)))).toEqual(["Empty", "Empty"]);
        const scale = scaleOf(byOf({ field: "customer" }), { found: [indexed("", "A")] });
        expect([scale.values.map(({ words }) => words), scale.byValue.get(text(""))?.token]).toEqual([["Empty", "A"], "accent.purple"]);
        expect(scaleOf(byOf({ field: "customer" }), { found: [indexed("")], hints: { "": "No customer" } }).values[0]!.words).toBe("No customer");
    });
    test("anything else is as East prints it", () => {
        const print = printFor(StructType({ a: IntegerType }));
        expect(ownWords(print({ a: 1n }))).toBe(print({ a: 1n }));
    });
});

describe("the colours a category starts with", () => {
    test("the app's first, then the six it did not use", () => {
        expect(startingColors(byOf({ field: "customer" }), 3)).toEqual(["accent.purple", "accent.orange", "accent.teal"]);
        expect(startingColors(byOf({ field: "customer", colors: { A: "danger", B: "purple", C: "danger" } }), 3)).toEqual(["status.neg", "accent.purple", "accent.orange"]);
    });
    test("no more than the values it is known to have", () => {
        expect(startingColors(byOf({ values: named("A", "B") }), 3)).toEqual(["accent.purple", "accent.orange"]);
        expect(startingColors(byOf({ values: named("A"), colors: { A: "info" } }), 3)).toEqual(["status.info"]);
        expect(startingColors(byOf({}), 3)).toEqual([]);
    });
    test("in the order the app names its values, as once it is on, and never their colours' by text: a list of conditions, the first first", () => {
        const limits = byOf({ values: named("Over 4 hours", "Over 2 hours"), colors: { "Over 4 hours": "danger", "Over 2 hours": "warning" } });
        expect(startingColors(limits, 3)).toEqual(["status.neg", "status.warn"]);
        expect(shownColors(scaleOf(limits), 3)).toEqual(["status.neg", "status.warn"]);
        expect(startingColors(byOf({ values: named("A", "B"), colors: { B: "danger" } }), 3)).toEqual(["accent.purple", "status.neg"]);
    });
    test("a colour two values share counts once, there and once they are known", () => {
        const by = byOf({ values: named("A", "B", "C", "D"), colors: { A: "teal", B: "teal" } });
        expect(startingColors(by, 3)).toEqual(["accent.teal", "accent.purple", "accent.orange"]);
        expect(shownColors(scaleOf(by), 3)).toEqual(["accent.teal", "accent.purple", "accent.orange"]);
        expect(shownColors(scaleOf(by, { chosen: { A: "others", C: "others" } }), 3)).toEqual(["accent.teal", "accent.purple"]);
    });
    test("never one past the six", () => {
        expect(startingColors(byOf({ field: "customer" }), 9)).toHaveLength(ITEM_COLORS.length);
    });
});
