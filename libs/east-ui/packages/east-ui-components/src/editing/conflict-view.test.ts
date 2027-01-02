/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A conflict in words (conflict-view.ts): which entry, the steps down to the
 * part and its own label, and each side's value there as a person reads it —
 * over real conflicts the merge finds in real drafts of a works row with a
 * number, text, a flag, a choice, an optional date, a list, and crews each
 * holding hours by week.
 */

import { describe, expect, test } from "vitest";
import {
    ArrayType, BooleanType, DateTimeType, DictType, FloatType, IntegerType, NullType, OptionType, SortedMap, StringType, StructType, VariantType,
    compareFor, none, some, variant, type ValueTypeOf, type option,
} from "@elaraai/east";
import { Editing, EditingDraftTypeFor } from "@elaraai/east-ui/internal";
import { formatters } from "../format/index.js";
import { conflictViewOf, rangeViewOf, valueViewOf, type ConflictValueWords } from "./conflict-view.js";
import { sentenceOf } from "./messages.js";
import { liftDraft } from "./draft.js";
import { EntryMerger } from "./merge.js";
import { editingMessages, type EditingWords } from "./messages.js";

const Crew = StructType({ lead: StringType, hours: DictType(DateTimeType, FloatType) });
const Row = StructType({
    name: StringType,
    hours: FloatType,
    note: StringType,
    done: BooleanType,
    status: VariantType({ running: NullType, down: StringType }),
    due: OptionType(DateTimeType),
    lines: ArrayType(IntegerType),
    crews: DictType(StringType, Crew),
});
const Draft = EditingDraftTypeFor(Row);
type RowValue = ValueTypeOf<typeof Row>;
const WORDS: EditingWords = { ...formatters("en-US"), m: editingMessages };
const merger = new EntryMerger(Draft);

const week = new Date(Date.UTC(2026, 10, 9));
const hoursOf = (hours: number) => new SortedMap([[week, hours]], compareFor(DateTimeType));
const crewsOf = (hours: number) => new SortedMap([["Crew 1", { lead: "North", hours: hoursOf(hours) }]], compareFor(StringType));
const row = (patch: Partial<RowValue> = {}): RowValue => ({
    name: "Works 10012", hours: 442, note: "On track", done: false, status: variant("running", null), due: none,
    lines: [1n, 2n, 3n], crews: crewsOf(40), ...patch,
});
const draft = (value: RowValue): option<unknown> => some(liftDraft(Draft, value));
/** A draft with one field cleared: missing, as a cell emptied leaves it. */
const cleared = (value: RowValue, field: keyof RowValue): option<unknown> =>
    some({ ...(liftDraft(Draft, value) as Record<string, unknown>), [field]: variant("missing", null) });

/** The one conflict of an entry keyed `Works 10012`, in words; `all` as Show all opens it. */
function viewOf(was: option<unknown>, mine: option<unknown>, theirs: option<unknown>, all = false) {
    const points = merger.conflicts(was, mine, theirs);
    expect(points).toHaveLength(1);
    return conflictViewOf(Draft, { id: "Works 10012", key: "Works 10012", keyType: StringType, at: points[0]!.at, was, draft: mine, source: theirs }, WORDS, undefined, all);
}

describe("a conflict in words", () => {
    test("a number both changed: the entry by its key, the field as its label, each side and what both began from in the reader's locale", () => {
        const view = viewOf(draft(row()), draft(row({ hours: 1500 })), draft(row({ hours: 450 })));
        expect(view).toEqual({ name: "Works 10012", path: [], label: ["Hours"], yours: "1,500", theirs: "450", yoursForm: "mono", theirsForm: "mono", was: "442" });
    });

    test("a value deep in a map of maps: the key above the label says which, and the label runs down to the week", () => {
        const view = viewOf(draft(row()), draft(row({ crews: crewsOf(50) })), draft(row({ crews: crewsOf(45) })));
        expect(view.path).toEqual(["Crew 1"]);
        expect(view.label).toEqual(["Hours", WORDS.date(week)]);
        expect([view.yours, view.theirs, view.was]).toEqual(["50", "45", "40"]);
    });

    test("two values that read alike in the locale's form are written in full, and so is what both began from", () => {
        const view = viewOf(draft(row({ hours: 1.2 })), draft(row({ hours: 1.2341 })), draft(row({ hours: 1.2342 })));
        expect(WORDS.number(1.2341)).toBe(WORDS.number(1.2342));
        expect([view.yours, view.theirs, view.was]).toEqual([WORDS.float(1.2341), WORDS.float(1.2342), WORDS.float(1.2)]);
    });

    test("one side reading alike to what both began from writes all three in full, so it reads apart from it", () => {
        const view = viewOf(draft(row({ hours: 1.2341 })), draft(row({ hours: 1.5 })), draft(row({ hours: 1.2342 })));
        expect(WORDS.number(1.2342)).toBe(WORDS.number(1.2341));
        expect([view.yours, view.theirs, view.was]).toEqual([WORDS.float(1.5), WORDS.float(1.2342), WORDS.float(1.2341)]);
    });

    test("text as it is, empty text in words; a flag as Yes or No; a field emptied reads Cleared", () => {
        const note = viewOf(draft(row()), draft(row({ note: "" })), draft(row({ note: "Waiting on parts" })));
        expect([note.label, note.yours, note.theirs, note.was]).toEqual([["Note"], "Empty", "Waiting on parts", "On track"]);
        const done = viewOf(draft(row()), cleared(row(), "done"), draft(row({ done: true })));
        expect([done.label, done.yours, done.theirs, done.was]).toEqual([["Done"], "Cleared", "Yes", "No"]);
    });

    test("a choice by its name, then its details; a change inside one choice is labelled with it", () => {
        const view = viewOf(draft(row()), draft(row({ status: variant("down", "pump") })), draft(row({ status: variant("down", "valve") })));
        expect([view.label, view.yours, view.theirs, view.was]).toEqual([["Status"], "Down · pump", "Down · valve", "Running"]);
        const inside = viewOf(draft(row({ status: variant("down", "pump") })), draft(row({ status: variant("down", "valve") })), draft(row({ status: variant("down", "seal") })));
        expect([inside.label, inside.yours, inside.theirs, inside.was]).toEqual([["Status", "Down"], "valve", "seal", "pump"]);
        const choice = viewOf(draft(row({ status: variant("down", "pump") })), draft(row({ status: variant("running", null) })), draft(row({ status: variant("down", "valve") })));
        expect([choice.label, choice.yours, choice.theirs, choice.was]).toEqual([["Status"], "Running", "Down · valve", "Down · pump"]);
    });

    test("an optional date cleared on one side reads Cleared; set, it reads as a date", () => {
        const view = viewOf(draft(row({ due: some(week) })), draft(row({ due: none })), draft(row({ due: some(new Date(Date.UTC(2026, 10, 16))) })));
        expect(view.label).toEqual(["Due"]);
        expect([view.yours, view.theirs, view.was]).toEqual(["Cleared", WORDS.date(new Date(Date.UTC(2026, 10, 16))), WORDS.date(week)]);
    });

    test("an optional date both set otherwise is labelled by its field alone — an option's value is no step a person reads", () => {
        const later = new Date(Date.UTC(2026, 10, 16)), latest = new Date(Date.UTC(2026, 10, 23));
        const view = viewOf(draft(row({ due: some(week) })), draft(row({ due: some(later) })), draft(row({ due: some(latest) })));
        expect([view.label, view.yours, view.theirs, view.yoursForm]).toEqual([["Due"], WORDS.date(later), WORDS.date(latest), "mono"]);
    });

    test("a date with a time of day is written with it, beside one that has none", () => {
        const noon = new Date(Date.UTC(2026, 10, 16, 12));
        const view = viewOf(draft(row()), draft(row({ due: some(noon) })), draft(row({ due: some(week) })));
        expect([view.yours, view.theirs]).toEqual([WORDS.dateTime(noon), WORDS.date(week)]);
    });

    test("a part both added where the entry held none reads as it began: Empty", () => {
        const next = new Date(Date.UTC(2026, 10, 16));
        const withWeek = (hours: number) => new SortedMap([["Crew 1", { lead: "North", hours: new SortedMap([[week, 40], [next, hours]], compareFor(DateTimeType)) }]], compareFor(StringType));
        const view = viewOf(draft(row()), draft(row({ crews: withWeek(50) })), draft(row({ crews: withWeek(45) })));
        expect([view.yours, view.theirs, view.was]).toEqual(["50", "45", "Empty"]);
    });

    test("a list's item by its place, counting from one", () => {
        const view = viewOf(draft(row()), draft(row({ lines: [1n, 2n, 7n] })), draft(row({ lines: [1n, 2n, 9n] })));
        expect([view.label, view.yours, view.theirs, view.was]).toEqual([["Lines", "Item 3"], "7", "9", "3"]);
    });

    test("an entry one side removed while the other changed it reads Removed on that side, with no label — and on the other what that side changed: each field it changed, and as each began", () => {
        const view = viewOf(draft(row()), none, draft(row({ hours: 450 })));
        expect(view).toEqual({ name: "Works 10012", path: [], label: [], yours: "Removed", theirs: "Hours: 450", yoursForm: "absent", theirsForm: "text", was: "Hours: 442" });
        // Changed here and removed there: the same, the other way about — every field changed, in the entry's order.
        const mine = viewOf(draft(row()), draft(row({ note: "Late", hours: 1500 })), none);
        expect([mine.label, mine.yours, mine.theirs, mine.was]).toEqual([[], "Hours: 1,500 · Note: Late", "Removed", "Hours: 442 · Note: On track"]);
        expect([mine.yoursForm, mine.theirsForm]).toEqual(["text", "absent"]);
    });

    test("an entry changed in more than three fields before the other side removed it reads its first three, then how many more there are; whole, every one", () => {
        const [short, whole] = [false, true].map((all) => viewOf(draft(row()), draft(row({ hours: 1, note: "Late", done: true, due: some(week) })), none, all));
        expect([short!.yours, short!.was]).toEqual(["Hours: 1 · Note: Late · Done: Yes · … and 1 more", "Hours: 442 · Note: On track · Done: No · … and 1 more"]);
        expect([whole!.yours, whole!.was]).toEqual([`Hours: 1 · Note: Late · Done: Yes · Due: ${WORDS.date(week)}`, "Hours: 442 · Note: On track · Done: No · Due: Cleared"]);
    });

    test("a field changed to a value that reads as it began is written in full on every side, so the two read apart", () => {
        const view = viewOf(draft(row({ hours: 1.2341 })), draft(row({ hours: 1.2342 })), none);
        expect(WORDS.number(1.2341)).toBe(WORDS.number(1.2342));
        expect([view.yours, view.was]).toEqual([`Hours: ${WORDS.float(1.2342)}`, `Hours: ${WORDS.float(1.2341)}`]);
    });

    test("an entry both sides added reads on each the fields the two hold otherwise, and nothing both began from", () => {
        const view = viewOf(none, draft(row({ hours: 1500 })), draft(row({ hours: 450, note: "Theirs" })));
        expect(view).toEqual({ name: "Works 10012", path: [], label: [], yours: "Hours: 1,500 · Note: On track", theirs: "Hours: 450 · Note: Theirs", yoursForm: "text", theirsForm: "text", was: undefined });
    });

    test("an entry drafted whole reads the same: its fields under its draft's own case", () => {
        const Whole = Editing.Types.DraftField(Row);
        const whole = (value: RowValue): option<unknown> => some(liftDraft(Whole, value));
        const points = new EntryMerger(Whole).conflicts(whole(row()), whole(row({ hours: 1500 })), none);
        expect(points).toHaveLength(1);
        const view = conflictViewOf(Whole, { id: "Works 10012", key: "Works 10012", keyType: StringType, at: points[0]!.at, was: whole(row()), draft: whole(row({ hours: 1500 })), source: none }, WORDS);
        expect([view.label, view.yours, view.theirs, view.was]).toEqual([[], "Hours: 1,500", "Removed", "Hours: 442"]);
        // Its collection's own words are asked at the field under that case, over the field's value.
        const asked: string[] = [];
        const worded = conflictViewOf(Whole, { id: "Works 10012", key: "Works 10012", keyType: StringType, at: points[0]!.at, was: whole(row()), draft: whole(row({ hours: 1500 })), source: none }, WORDS,
            (at, value, type) => { asked.push(`${at.map((step) => (step.kind === "field" ? step.name : step.kind)).join("/")}: ${type?.type} ${typeof value}`); return `${String(value)} h`; });
        expect([worded.yours, worded.was, [...new Set(asked)]]).toEqual(["Hours: 1500 h", "Hours: 442 h", ["variant/hours: Float number"]]);
    });

    test("a collection's own words for a value are asked for each field changed, at the field's place, over the field's own value and type — never its draft's wrapper", () => {
        const points = merger.conflicts(draft(row()), draft(row({ hours: 1500, note: "Late" })), none);
        const asked: string[] = [];
        const view = conflictViewOf(Draft, { id: "Works 10012", key: "Works 10012", keyType: StringType, at: points[0]!.at, was: draft(row()), draft: draft(row({ hours: 1500, note: "Late" })), source: none }, WORDS,
            (at, value, type) => {
                asked.push(`${at.map((step) => (step.kind === "field" ? step.name : step.kind)).join("/")}: ${type?.type} ${typeof value}`);
                // The collection has words for its numbers alone: the rest read as the card reads them.
                return typeof value === "number" ? `${value} h` : undefined;
            });
        expect([view.yours, view.was]).toEqual(["Hours: 1500 h · Note: Late", "Hours: 442 h · Note: On track"]);
        // The place is the one a conflict of the field alone is at: the field, then its draft's own case.
        expect([...new Set(asked)]).toEqual(["hours/variant: Float number", "note/variant: String string"]);
    });

    test("a field of a whole entry whose two sides read alike is written in full on both, the fields beside it as they read", () => {
        const view = viewOf(draft(row({ hours: 1.2341 })), draft(row({ hours: 1.2342, note: "Late" })), none);
        expect(WORDS.number(1.2341)).toBe(WORDS.number(1.2342));
        expect([view.yours, view.was]).toEqual([`Hours: ${WORDS.float(1.2342)} · Note: Late`, `Hours: ${WORDS.float(1.2341)} · Note: On track`]);
    });

    test("values that read alike in their collection's own words are written in full as the card reads them, so they read apart", () => {
        // A collection that writes its hours to the hour: 1,500.2 and 1,500.4 both read 1500 h.
        const hours = (_at: unknown, value: unknown) => (typeof value === "number" ? `${Math.round(value)} h` : undefined);
        const [was, mine, theirs] = [draft(row()), draft(row({ hours: 1500.2 })), draft(row({ hours: 1500.4 }))];
        const points = merger.conflicts(was, mine, theirs);
        const part = conflictViewOf(Draft, { id: "Works 10012", key: "Works 10012", keyType: StringType, at: points[0]!.at, was, draft: mine, source: theirs }, WORDS, hours);
        expect([part.yours, part.theirs, part.was]).toEqual([WORDS.float(1500.2), WORDS.float(1500.4), WORDS.float(442)]);
        // Apart in the collection's words, they read in them.
        const apart = conflictViewOf(Draft, { id: "Works 10012", key: "Works 10012", keyType: StringType, at: points[0]!.at, was, draft: mine, source: draft(row({ hours: 450 })) }, WORDS, hours);
        expect([apart.yours, apart.theirs, apart.was]).toEqual(["1500 h", "450 h", "442 h"]);
        // A whole entry's field alike: that field in full on both sides.
        const whole = conflictViewOf(Draft, { id: "Works 10012", key: "Works 10012", keyType: StringType, at: [], was: mine, draft: theirs, source: none }, WORDS, hours);
        expect([whole.yours, whole.was]).toEqual([`Hours: ${WORDS.float(1500.4)}`, `Hours: ${WORDS.float(1500.2)}`]);
    });

    test("a field cleared reads Cleared, whatever words its collection has for a value", () => {
        const view = conflictViewOf(Draft, { id: "Works 10012", key: "Works 10012", keyType: StringType, at: [], was: draft(row()), draft: cleared(row(), "hours"), source: none }, WORDS, () => "never asked");
        expect([view.yours, view.was]).toEqual(["Hours: Cleared", "Hours: never asked"]);
    });

    test("an entry of a source with no key is named by its id", () => {
        const points = merger.conflicts(draft(row()), draft(row({ hours: 1 })), draft(row({ hours: 2 })));
        const view = conflictViewOf(Draft, { id: "row-7", key: undefined, keyType: undefined, at: points[0]!.at, was: draft(row()), draft: draft(row({ hours: 1 })), source: draft(row({ hours: 2 })) }, WORDS);
        expect(view.name).toBe("row-7");
    });

    test("a name reads as a sentence", () => {
        expect(["maxWeeklyHours", "max_weekly_hours", "hours", "crewID"].map(sentenceOf)).toEqual(["Max weekly hours", "Max weekly hours", "Hours", "Crew id"]);
    });
});

describe("an item's start and end, read as one range", () => {
    const Run = StructType({ name: StringType, start: DateTimeType, end: DateTimeType });
    const RunDraft = EditingDraftTypeFor(Run);
    const Job = StructType({ name: StringType, start: OptionType(DateTimeType), end: OptionType(DateTimeType) });
    const JobDraft = EditingDraftTypeFor(Job);
    const DATES = { start: "start", end: "end" };
    const at = (day: number, hour = 0) => new Date(Date.UTC(2026, 10, day, hour));
    const run = (start: Date, end: Date) => some(liftDraft(RunDraft, { name: "Press 1", start, end }));
    /** A range's card over the merge's own conflict, which is one: its start and its end are one value. */
    const viewOf = (draftType: typeof RunDraft | typeof JobDraft, was: option<unknown>, draft: option<unknown>, source: option<unknown>) => {
        const merged = new EntryMerger(draftType, () => [["start", "end"]]).merge(was, draft, source);
        expect(merged.points).toHaveLength(1);
        return rangeViewOf(draftType, DATES, { id: "R1", key: undefined, keyType: undefined, at: merged.points[0]!.at, was: merged.ancestor!, draft: merged.draft, source }, WORDS);
    };

    test("a run moved both ways reads as one range on each side, and as it began", () => {
        const view = viewOf(RunDraft, run(at(16), at(20)), run(at(17), at(21)), run(at(23), at(27)));
        expect([view.label, view.yours, view.theirs, view.was]).toEqual([["Dates"], WORDS.range(at(17), at(21)), WORDS.range(at(23), at(27)), WORDS.range(at(16), at(20))]);
    });

    test("only its end changed here and all of it there, or its start here and its end there: each side reads its own range whole", () => {
        const all = viewOf(RunDraft, run(at(16), at(20)), run(at(16), at(22)), run(at(23), at(27)));
        expect([all.yours, all.theirs]).toEqual([WORDS.range(at(16), at(22)), WORDS.range(at(23), at(27))]);
        const apart = viewOf(RunDraft, run(at(16), at(20)), run(at(17), at(20)), run(at(16), at(21)));
        expect([apart.yours, apart.theirs]).toEqual([WORDS.range(at(17), at(20)), WORDS.range(at(16), at(21))]);
    });

    describe("with other fields of its value, as all a choice takes", () => {
        const Booking = StructType({
            start: DateTimeType, end: DateTimeType, bay: StringType, crew: OptionType(StringType), quantity: FloatType, split: DictType(StringType, FloatType), lands: DictType(StringType, DateTimeType),
        });
        const BookingDraft = EditingDraftTypeFor(Booking);
        type BookingValue = ValueTypeOf<typeof Booking>;
        const WHOLE = { start: "start", end: "end", with: ["bay", "crew", "quantity", "split", "lands"] }, AMOUNT = { lead: "quantity", with: ["split"], label: "Tonnes" };
        const splitOf = (parts: Record<string, number>) => new SortedMap(Object.entries(parts), compareFor(StringType));
        const landsOf = (...lands: [string, Date][]) => new SortedMap(lands, compareFor(StringType));
        const BASE: BookingValue = { start: at(16), end: at(20), bay: "A", crew: none, quantity: 30, split: splitOf({ "K-109": 30 }), lands: landsOf() };
        /** The card of two changes of one booking; `all` as Show all opens it. */
        const cardOf = (mine: Partial<BookingValue>, theirs: Partial<BookingValue>, value: typeof WHOLE | typeof AMOUNT = WHOLE, words?: ConflictValueWords, all = false) => {
            const draft = (changed: Partial<BookingValue>) => some(liftDraft(BookingDraft, { ...BASE, ...changed }));
            const fields = "start" in value ? [value.start, value.end, ...value.with] : [value.lead, ...value.with];
            const { points, ancestor } = new EntryMerger(BookingDraft, () => [fields]).merge(draft({}), draft(mine), draft(theirs));
            expect(points).toHaveLength(1);
            return valueViewOf(BookingDraft, { id: "B1", key: undefined, keyType: undefined, at: points[0]!.at, was: ancestor!, draft: draft(mine), source: draft(theirs) }, value, WORDS, words, all);
        };

        test("the dates, then each other field the two hold otherwise, after its name, however many; one the two hold alike is not said", () => {
            const two = cardOf({ start: at(17), bay: "B" }, { start: at(18), bay: "C" });
            expect(two).toEqual({ name: "B1", path: [], label: ["Dates"], yours: `${WORDS.range(at(17), at(20))} · Bay: B`, theirs: `${WORDS.range(at(18), at(20))} · Bay: C`,
                was: `${WORDS.range(at(16), at(20))} · Bay: A`, yoursForm: "text", theirsForm: "text" });
            const all = cardOf({ start: at(17), bay: "B", crew: some("2"), quantity: 24, split: splitOf({ "K-110": 24 }) }, { start: at(18) });
            expect(all.yours).toBe(`${WORDS.range(at(17), at(20))} · Bay: B · Crew: 2 · Quantity: 24 · K-110 24`);
            expect(all.theirs).toBe(`${WORDS.range(at(18), at(20))} · Bay: A · Crew: Cleared · Quantity: 30 · K-109 30`);
        });

        test("the dates alike, the first field that differs is the card's own, under its label; and in the collection's words for a value", () => {
            const bay = cardOf({ bay: "B" }, { bay: "C" }, WHOLE, (_at, value) => (typeof value === "string" ? `Bay ${value}` : undefined));
            expect([bay.label, bay.yours, bay.theirs, bay.was]).toEqual([["Bay"], "Bay B", "Bay C", "Bay A"]);
        });

        test("a side that left the dates as they were reads them as they were, and not in full", () => {
            const view = cardOf({ start: at(17) }, { bay: "C" });
            expect([view.yours, view.theirs]).toEqual([`${WORDS.range(at(17), at(20))} · Bay: A`, `${WORDS.range(at(16), at(20))} · Bay: C`]);
        });

        test("a quantity under the collection's word for one, with its split by its entries: never how many there are, nor that one side's are removed", () => {
            const view = cardOf({ quantity: 24, split: splitOf({ "K-110": 24 }) }, { quantity: 36, split: splitOf({ "K-109": 30, "K-101": 6 }) }, AMOUNT);
            expect([view.label, view.yours, view.theirs, view.was]).toEqual([["Tonnes"], "24 · K-110 24", "36 · K-101 6 · K-109 30", "30 · K-109 30"]);
        });

        test("a split alone: each side's own, the entries the two hold otherwise first, the first three, then how many more — whole, every one in its own order; an empty one reads None", () => {
            const theirs = { split: splitOf({ "K-101": 6, "K-102": 6, "K-109": 30, "K-110": 1, "K-210": 12 }) }, mine = { split: splitOf({ "K-109": 30, "K-210": 18 }) };
            const view = cardOf(mine, theirs, AMOUNT), whole = cardOf(mine, theirs, AMOUNT, undefined, true);
            expect([view.label, view.yours, view.theirs]).toEqual([["Split"], "K-210 18 · K-109 30", "K-101 6 · K-102 6 · K-110 1 · … and 2 more"]);
            expect([whole.label, whole.yours, whole.theirs]).toEqual([["Split"], "K-109 30 · K-210 18", "K-101 6 · K-102 6 · K-109 30 · K-110 1 · K-210 12"]);
            expect(cardOf({ split: splitOf({}) }, theirs, AMOUNT).yours).toBe("None");
        });

        test("a map's keys are in the collection's words for the rows they name, asked at the map's own place; one it has no words for reads as it is", () => {
            const asked: string[] = [];
            const view = cardOf({ split: splitOf({ "K-110": 24 }) }, { split: splitOf({ "K-109": 24 }) }, AMOUNT, (place, value, type) => {
                asked.push(`${place.map((step) => (step.kind === "field" ? step.name : step.kind)).join("/")}: ${type?.type}`);
                return value === "K-110" ? "Kiln 110" : undefined;
            });
            expect([view.yours, view.theirs, [...new Set(asked)]]).toEqual(["Kiln 110 24", "K-109 24", ["split/variant: Dict", "split/variant: String"]]);
        });

        test("a map one side holds nothing of is said by its name on every side, an entry of a time with its hour", () => {
            const view = cardOf({ bay: "B" }, { lands: landsOf(["S-A4", at(17, 13)]) });
            expect([view.label, view.yours, view.theirs, view.was]).toEqual([["Bay"], "B · Lands: None", `A · Lands: S-A4 ${WORDS.dateTime(at(17, 13))}`, "A · Lands: None"]);
            // Both hold one, where neither did: what it began as still says none of what.
            const both = cardOf({ bay: "B", lands: landsOf(["S-A3", at(17)]) }, { lands: landsOf(["S-A4", at(17, 13)]) });
            expect([both.yours, both.was]).toEqual([`B · Lands: S-A3 ${WORDS.date(at(17))}`, "A · Lands: None"]);
        });
    });

    test("a range with a time of day is written with it, and then so are all three, one at midnight too", () => {
        const view = viewOf(RunDraft, run(at(16), at(20)), run(at(17, 9), at(20)), run(at(18), at(21)));
        expect([view.yours, view.theirs, view.was]).toEqual([
            `${WORDS.dateTime(at(17, 9))} – ${WORDS.dateTime(at(20))}`, `${WORDS.dateTime(at(18))} – ${WORDS.dateTime(at(21))}`, `${WORDS.dateTime(at(16))} – ${WORDS.dateTime(at(20))}`,
        ]);
    });

    test("a range within one day is written with its date once", () => {
        // There the run moved within its day; here, to another day.
        const view = viewOf(RunDraft, run(at(16), at(16, 14)), run(at(18), at(18, 14)), run(at(16, 7), at(16, 15)));
        expect([view.yours, view.theirs, view.was]).toEqual([
            `${WORDS.dateTime(at(18))} – ${WORDS.time(at(18, 14))}`, `${WORDS.dateTime(at(16, 7))} – ${WORDS.time(at(16, 15))}`, `${WORDS.dateTime(at(16))} – ${WORDS.time(at(16, 14))}`,
        ]);
    });

    test("a moment, its start and end the same, reads once", () => {
        const view = viewOf(RunDraft, run(at(16), at(16)), run(at(16, 9), at(16, 9)), run(at(16, 10), at(16, 10)));
        expect([view.yours, view.theirs, view.was]).toEqual([WORDS.dateTime(at(16, 9)), WORDS.dateTime(at(16, 10)), WORDS.dateTime(at(16))]);
    });

    test("an item unscheduled reads cleared once; one the source removed reads removed", () => {
        const job = (start: option<Date>, end: option<Date>) => some(liftDraft(JobDraft, { name: "Batch 42", start, end }));
        const view = viewOf(JobDraft, job(some(at(16)), some(at(20))), job(some(at(17)), some(at(21))), job(none, none));
        expect([view.yours, view.theirs]).toEqual([WORDS.range(at(17), at(21)), editingMessages.conflictCleared()]);
        const gone = rangeViewOf(RunDraft, DATES, {
            id: "R1", key: undefined, keyType: undefined, at: [{ kind: "field", name: "start" }], was: run(at(16), at(20)), draft: run(at(17), at(21)), source: none,
        }, WORDS);
        expect(gone.theirs).toBe(editingMessages.conflictRemoved());
    });
});
