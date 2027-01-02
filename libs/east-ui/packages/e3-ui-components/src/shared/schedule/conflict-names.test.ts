/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What of a conflict's value is a row's key, and of which kind
 * (conflict-names.ts): asked of a builder by the field and the key's text —
 * and, for the resource an event is on, by the slot of the kind of resource it
 * is — and named by what it answers.
 */
import { describe, expect, test } from "vitest";
import { DateTimeType, DictType, FloatType, IntegerType, NullType, OptionType, StringType, VariantType, none, printFor, some, variant, type EastType, type PatchPath } from "@elaraai/east";
import { scheduleConflictValue } from "./conflict-names.js";

type Names = Readonly<Record<string, string>>;
type Kind = Parameters<typeof scheduleConflictValue>[1][number];
const field = (name: string): PatchPath[number] => ({ kind: "field", name });
const inCase = (tag: string): PatchPath[number] => ({ kind: "variant", tag });
const VALUE = inCase("value");
const ISSUE = { entry: "S-1" } as Parameters<ReturnType<typeof scheduleConflictValue>>[0];

/** A kind whose events are on no resource: none of its fields is given a slot. */
const kind = (key: string): Kind => ({
    key, takes: [], seriesKey: () => none,
    schedule: { title: "title", start: "start", end: "end", resource: none, status: none, quantity: none, parts: [], withTimes: [] },
});

/** A kind whose events are on a press or a crew, held by its field `on`, of a type, as the value `held` makes of a key. */
const kindOn = <T extends EastType>(type: T, held: (slot: string, key: string) => unknown): Kind => {
    const plain = kind("job"), print = printFor(type);
    return {
        ...plain, takes: ["presses", "crews"], schedule: { ...plain.schedule, resource: some("on") },
        seriesKey: (ref) => (ref.type === "none" ? none : some(print(held(ref.value.kind, ref.value.key) as never))),
    };
};

/**
 * What the cards say of a value, over one session of each of some kinds' slots — every one the conflict's own — whose
 * builder names `<kind>.<field>.<key>`, and a resource by its slot, `<kind>.<slot>.<key>`, as `names` holds it; and what it
 * was asked. The conflict's row is of every kind, unless `reads` says what each kind's read of it gives, as its drafts
 * leave it and as the record held it.
 */
function saying(names: Names, kinds: readonly Kind[] = [kind("job")], sourceOf: () => string | undefined = () => "jobs",
    reads: { readonly now: (kind: string) => unknown; readonly held: (kind: string) => unknown } = { now: () => ISSUE, held: () => ISSUE }) {
    const asked: string[] = [];
    const ofRow = (read: (kind: string) => unknown) => (of: string, entry: string) => (entry === ISSUE.entry ? read(of) : undefined);
    const editing = {
        history: { sourceOf }, sessions: kinds.map(({ key }) => ({ key: "jobs", kind: key })), read: ofRow(reads.now), heldEvent: ofRow(reads.held),
    } as unknown as Parameters<typeof scheduleConflictValue>[0];
    const say = scheduleConflictValue(editing, kinds, ({ key: of }, name, key, slot) => {
        const one = `${of}.${slot ?? name}.${key}`;
        asked.push(one);
        return names[one];
    });
    return { asked, say: (at: PatchPath, value: unknown, type: EastType | undefined) => say(ISSUE, at, value, type) };
}

describe("a conflict's value that is a row's key", () => {
    test("is that row's name: held by the field, by an option of it, or by a case of one, its key alone asked about", () => {
        const { say, asked } = saying({ "job.press.a1": "Press A1" });
        const Ref = VariantType({ presses: StringType, crews: StringType });
        expect([
            say([field("press"), VALUE], "a1", StringType),
            say([VALUE, field("press")], "a1", StringType),
            say([field("press"), VALUE], some("a1"), OptionType(StringType)),
            say([field("press"), VALUE], variant("presses", "a1"), Ref),
            say([field("press"), VALUE], some(variant("presses", "a1")), OptionType(Ref)),
        ]).toEqual(Array.from({ length: 5 }, () => "Press A1"));
        expect(new Set(asked)).toEqual(new Set(["job.press.a1"]));
    });

    test("of another type is asked about by its text, as East prints it", () => {
        const day = new Date("2027-05-12T00:00:00Z"), text = printFor(DateTimeType)(day);
        const { say } = saying({ "job.bay.7": "Bay 7", [`job.day.${text}`]: "Wednesday" });
        expect([say([field("bay")], 7n, IntegerType), say([field("day")], day, DateTimeType)]).toEqual(["Bay 7", "Wednesday"]);
    });

    test("of a map is asked about at the map's own place; the map whole, and a value under one of its keys, never", () => {
        const { say, asked } = saying({ "job.split.K-1": "Kiln 1" });
        expect(say([field("split"), VALUE], "K-1", StringType)).toBe("Kiln 1");
        asked.splice(0);
        expect([
            say([field("split"), VALUE], new Map([["K-1", 6]]), DictType(StringType, FloatType)),
            say([field("split"), VALUE, { kind: "key", key: '"K-1"' }], "K-1", StringType),
            asked,
        ]).toEqual([undefined, undefined, []]);
    });

    test("is named by the one of two kinds over one record that holds the row, whatever the other calls a row of that key", () => {
        const BOTH: Names = { "run.on.1": "Press One", "shift.on.1": "Night crew" };
        /** What the card says, and which kinds it asked, where each read of the row finds it of one kind, or fails for every one. */
        const said = (now: string | undefined, held: string | undefined, failing = false) => {
            const of = (found: string | undefined) => (one: string) => {
                if (failing) throw new Error("the kind's read failed");
                return one === found ? ISSUE : undefined;
            };
            const { say, asked } = saying(BOTH, [kind("run"), kind("shift")], undefined, { now: of(now), held: of(held) });
            return [say([field("on")], "1", StringType), asked];
        };
        expect([said("run", "run"), said("shift", "shift")]).toEqual([["Press One", ["run.on.1"]], ["Night crew", ["shift.on.1"]]]);
        // As its drafts leave it: one they made a shift is a shift, and one they removed is what the record held.
        expect([said("shift", "run"), said(undefined, "shift")]).toEqual([["Night crew", ["shift.on.1"]], ["Night crew", ["shift.on.1"]]]);
        // Of neither, or not to be read: its key stands.
        expect([said(undefined, undefined), said("run", "run", true)]).toEqual([[undefined, []], [undefined, []]]);
    });

    test("has no name for a field that holds none, and nothing is asked of none, of a case with no value, of the entry whole or of another record's conflict", () => {
        const { say, asked } = saying({ "job.press.a1": "Press A1" });
        expect([say([field("customer")], "a1", StringType), asked.splice(0)]).toEqual([undefined, ["job.customer.a1"]]);
        expect([
            say([field("press")], none, OptionType(StringType)),
            say([field("press")], variant("idle", null), VariantType({ idle: NullType, press: StringType })),
            say([field("press")], "a1", undefined),
            say([], "a1", StringType),
            asked,
        ]).toEqual([undefined, undefined, undefined, undefined, []]);
        for (const sourceOf of [() => "stops", () => undefined]) {
            const other = saying({ "job.press.a1": "Press A1" }, [kind("job")], sourceOf);
            expect([other.say([field("press")], "a1", StringType), other.asked]).toEqual([undefined, []]);
        }
    });
});

describe("the resource an event is on, where a press and a crew may have one key", () => {
    const On = VariantType({ press: StringType, crew: StringType }), OnSome = OptionType(On);
    const on = (slot: string, key: string) => (slot === "presses" ? variant("press", key) : variant("crew", key));
    const byCase = kindOn(On, on), byOption = kindOn(OnSome, (slot, key) => some(on(slot, key)));
    const BOTH: Names = { "job.presses.x": "Press X", "job.crews.x": "Crew X" };

    test("is named by the slot of its own case, and has no name where that slot holds no row of the key, whatever the other holds", () => {
        const { say } = saying(BOTH, [byCase]);
        expect([
            say([field("on"), VALUE], variant("press", "x"), On),
            say([field("on"), VALUE], variant("crew", "x"), On),
            // Where both sides are on a crew, the conflict is inside the case.
            say([field("on"), VALUE, inCase("crew")], "x", StringType),
            say([VALUE, field("on"), inCase("crew")], "x", StringType),
        ]).toEqual(["Press X", "Crew X", "Crew X", "Crew X"]);
        const one = saying({ "job.presses.x": "Press X" }, [byCase]);
        expect([one.say([field("on"), VALUE], variant("crew", "x"), On), one.asked]).toEqual([undefined, ["job.crews.x"]]);
    });

    test("is named so through an option", () => {
        const { say } = saying(BOTH, [byOption]);
        expect([
            say([field("on"), VALUE], some(variant("press", "x")), OnSome),
            say([field("on"), VALUE], some(variant("crew", "x")), OnSome),
            say([VALUE, field("on"), inCase("some")], variant("crew", "x"), On),
            say([VALUE, field("on"), inCase("some"), inCase("crew")], "x", StringType),
        ]).toEqual(["Press X", "Crew X", "Crew X", "Crew X"]);
        const one = saying({ "job.presses.x": "Press X" }, [byOption]);
        expect([one.say([field("on"), VALUE], some(variant("crew", "x")), OnSome), one.asked]).toEqual([undefined, ["job.crews.x"]]);
    });

    test("is its own field's alone: another field holding the same value is given no slot", () => {
        const { say, asked } = saying(BOTH, [byCase]);
        expect([say([field("before"), VALUE], variant("crew", "x"), On), asked]).toEqual([undefined, ["job.before.x"]]);
    });
});
