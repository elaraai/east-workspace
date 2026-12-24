/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * The Library's cards (#1330, #1372), pure, over a small day of their own: the
 * Requests groups and their order, each card's ready line and place (A51), and the
 * Resources by the day's states, each its line (A52) — the loads e3-ui's
 * own, compiled.
 */
import { describe, expect, test } from "vitest";
import { IntegerType, NullType, SortedMap, StringType, compareFor, none, some, toEastTypeValue, variant } from "@elaraai/east";
import { STRING_KEYS, kindKeys } from "../shared/schedule/kind-keys.js";
import { requestCards, resourceCards, type LibraryWords } from "./library.js";
import { DEFAULT_NOUNS } from "./nouns.js";
import { allocationDomain, allocationWords, bookedElsewhere, type Booking, type Context, type Day, type ResourceRow } from "./model.js";

type RequestRow = Context["requests"] extends ReadonlyMap<string, infer R> ? R : never;
const byString = compareFor(StringType);
const DAY = new Date(Date.UTC(2027, 4, 11));
const on = (n: number, h = 0, m = 0) => new Date(Date.UTC(2027, 4, 11 + n, h, m));
const request = (key: string, quantity: number, due: Date | undefined, window: [Date, Date] | undefined): RequestRow => ({
    key, label: key, meta: some(`${key} meta`), quantity, hold: variant("days", 8), kind: none,
    due: due === undefined ? none : some(due), window: window === undefined ? none : some({ from: window[0], to: window[1] }), details: [],
}) as unknown as RequestRow;
const resource = (key: string, min: number, max: number, jobs: { label: string; start: Date; end: Date }[]): ResourceRow => ({
    key, label: key, group: some("Hall"), meta: none, note: none, min, max, hold: variant("days", 8), jobs,
}) as unknown as ResourceRow;
const booking = (lane: string, when: Date, of: string | undefined, quantity: number, allocations: [string, number][]): Booking => ({
    lane, at: when, request: of === undefined ? none : some(of), quantity, kind: none, hold: variant("days", 7), allocations: new SortedMap(allocations, byString), row: null,
}) as unknown as Booking;
const day = (bookings: [string, Booking][]): Day => ({ status: variant("draft", null), bookings: new SortedMap(bookings, byString) }) as unknown as Day;
const RESOURCES = [
    resource("R-1", 10, 20, []),
    resource("R-2", 10, 20, [{ label: "planned", start: on(3), end: on(9) }]),
    resource("R-3", 10, 40, [{ label: "J-1", start: on(-3), end: on(2) }]),
    resource("R-4", 10, 40, [{ label: "planned", start: on(6), end: on(12) }]),
    resource("R-5", 10, 40, [{ label: "planned", start: on(8), end: on(14) }]),
    resource("R-6", 10, 40, []),
];
const CONTEXT = {
    lanes: [{ key: "L-1", label: "L-1", offset: variant("minutes", 15) }, { key: "L-2", label: "L-2", offset: variant("minutes", 35) }],
    every: variant("hours", 1),
    requests: new SortedMap([
        ["E-1", request("E-1", 10, on(-2), [on(-3), on(1)])], ["E-2", request("E-2", 12, on(1), undefined)], ["E-3", request("E-3", 8, undefined, [on(0), on(3)])],
        ["E-4", request("E-4", 6, undefined, undefined)], ["E-5", request("E-5", 20, on(0), undefined)], ["E-6", request("E-6", 30, on(0), undefined)],
        ["E-7", request("E-7", 4, on(0), undefined)],
    ], byString),
    resources: new SortedMap(RESOURCES.map(r => [r.key, r] as const), byString),
    rules: { under: true }, unit: "m³",
} as unknown as Context;
const WORDS: LibraryWords = { nouns: DEFAULT_NOUNS, layout: "timeline", lane: key => key, quantity: v => `${v} m³`, number: v => `${v}` };

// The record holds E-5 (two bookings, one of them since removed) and E-6; the drafts book E-7 twice, and a second booking of E-6.
const HELD = day([
    ["c1", booking("L-1", on(0, 2, 15), "E-5", 12, [["R-1", 12]])],
    ["c2", booking("L-2", on(0, 1, 35), "E-5", 8, [["R-1", 8]])],
    ["c3", booking("L-1", on(0, 5, 15), "E-6", 30, [["R-4", 20], ["R-1", 10]])],
]);
const PLAN = day([
    ["c1", booking("L-1", on(0, 2, 15), "E-5", 12, [["R-1", 12]])],
    ["c3", booking("L-1", on(0, 5, 15), "E-6", 30, [["R-4", 20], ["R-1", 10]])],
    ["n1", booking("L-2", on(0, 9, 35), "E-7", 2, [])],
    ["n2", booking("L-1", on(0, 8, 15), "E-7", 2, [["R-1", 2]])],
    ["n3", booking("L-2", on(0, 4, 35), "E-6", 5, [])],
    ["v1", booking("L-2", on(0, 0, 35), undefined, 0, [["R-2", 0]])],
]);

describe("requestCards (A51)", () => {
    const cards = requestCards({ context: CONTEXT, day: DAY, plan: PLAN, held: HELD, words: WORDS, keys: STRING_KEYS });
    test("the groups in order: Overdue, Ready around now, Removed from plan, Allocated — draft bookings first, then by their first booking's time", () => {
        expect(cards.map(c => [c.group, c.key])).toEqual([
            ["Overdue", "request:E-1"],
            ["Ready around now", "request:E-2"], ["Ready around now", "request:E-3"], ["Ready around now", "request:E-4"],
            ["Removed from plan", "removed:c2"],
            ["Allocated", "request:E-7"], ["Allocated", "request:E-5"], ["Allocated", "request:E-6"],
        ]);
    });

    test("a request still to book: its ready line from its due date and its window, or none; overdue in warn", () => {
        const ready = (key: string) => cards.find(c => c.key === key)!.ready;
        expect(ready("request:E-1")).toEqual({ text: "was due Sun 9 · overdue", tone: "warning" });
        expect(ready("request:E-2")).toEqual({ text: "due Wed 12" });
        expect(ready("request:E-3")).toEqual({ text: "window Tue–Thu" });
        expect(ready("request:E-4")).toBeUndefined();
        expect(cards.find(c => c.key === "request:E-1")!.sub).toBe("E-1 meta · 8 d");
    });

    test("a removed booking is booked again with its own booking; its request, with another booking the day holds, is Allocated too", () => {
        const removed = cards.find(c => c.key === "removed:c2")!;
        expect([removed.grip, removed.figure, removed.ready, removed.sub]).toEqual([{ kind: "removed", booking: "c2" }, "8 m³", { text: "was L-2 01:35 on R-1" }, "E-5 meta · 7 d"]);
        const allocated = cards.find(c => c.key === "request:E-5")!;
        expect([allocated.grip, allocated.bookings, allocated.ready, allocated.draft]).toEqual([undefined, ["c1"], { text: "in L-1 02:15 on R-1" }, false]);
    });

    test("a draft request's bookings by time, not linked in warn; a request with a committed booking is no draft; a split booking's place names its largest allocation `+ 1`", () => {
        const draft = cards.find(c => c.key === "request:E-7")!;
        expect([draft.draft, draft.bookings, draft.figure, draft.ready, draft.tip]).toEqual([true, ["n2", "n1"], "4 m³",
            { text: "2 bookings · L-1 08:15 on R-1 · L-2 09:35 · not linked", tone: "warning" }, "Allocated · click to show its booking"]);
        const mixed = cards.find(c => c.key === "request:E-6")!;
        expect([mixed.draft, mixed.bookings, mixed.ready!.text, mixed.tip]).toEqual([false, ["n3", "c3"], "2 bookings · L-2 04:35 · not linked · L-1 05:15 on R-4 + 1",
            "In the plan · click to highlight its 2 bookings"]);
    });

    test("the Table's words: a request drags onto a free row", () => {
        const table = requestCards({ context: CONTEXT, day: DAY, plan: PLAN, held: HELD, words: { ...WORDS, layout: "table" }, keys: STRING_KEYS });
        expect(table.find(c => c.key === "request:E-2")!.tip).toBe("Click to see where E-2 fits · drag it onto a free row");
    });

    test("#1696 — over bookings keyed by number, a request's bookings at one time go by their keys as numbers: 9 before 10, never by their text", () => {
        const at = on(0, 9, 35);
        const numbered = day([["9", booking("L-2", at, "E-7", 2, [])], ["10", booking("L-2", at, "E-7", 2, [["R-1", 2]])]]);
        const keyed = requestCards({ context: CONTEXT, day: DAY, plan: numbered, held: undefined, words: WORDS, keys: kindKeys(toEastTypeValue(IntegerType)) });
        expect(keyed.find(c => c.key === "request:E-7")!.bookings).toEqual(["9", "10"]);
    });
});

describe("resourceCards (A52)", () => {
    const domain = allocationDomain(toEastTypeValue(NullType));
    const loads = domain.loads(DAY, PLAN, CONTEXT);
    const lines = new Map(RESOURCES.map(r => [r.key, allocationWords().line(DAY, r, loads.get(r.key)!, "m³", "reserved")] as const));
    const cards = resourceCards({ resources: RESOURCES, plan: PLAN, loads, lines, words: WORDS });

    test("free first, in key order, then loading by their first booking's time, then busy, each its line: over max in danger, into its next job in warn", () => {
        expect(cards.map(c => [c.group, c.key, c.line.text, c.line.tone ?? ""])).toEqual([
            ["Free today", "R-5", "free · next job Wed 19", ""],
            ["Free today", "R-6", "free · no next job", ""],
            // Holding only a reservation: its own hold, and none of its quantity.
            ["Loading today", "R-2", "0 m³ today · to Tue 18 · 5 d into next job", "warning"],
            ["Loading today", "R-1", "24 m³ today · to Mon 17 · 4 m³ over", "danger"],
            ["Loading today", "R-4", "20 m³ today · to Mon 17 · 1 d into next job", "warning"],
            ["Busy today", "R-3", "busy until Thu 13", ""],
        ]);
        const card = cards.find(c => c.key === "R-1")!;
        expect([card.figure, card.sub, card.tip]).toEqual(["10–20 m³", "Hall", "Click to highlight its bookings · drag R-1 onto a booking or an empty lane hour"]);
    });
});

describe("the requests booked where the board has not read (`booked`)", () => {
    const told = (booked: readonly string[], held: Day | undefined = HELD) => requestCards({ context: CONTEXT, day: DAY, plan: PLAN, held, words: WORDS, keys: STRING_KEYS, booked: new Set(booked) }).map(c => [c.group, c.key]);
    test("one is not offered again; one whose booking the board read is as it reads it, on the board or taken off it", () => {
        // E-2 is booked in another week; E-5 and E-6 here, one of E-5's bookings since removed.
        expect([...bookedElsewhere(new Set(["E-2", "E-5", "E-6"]), HELD)]).toEqual(["E-2"]);
        expect(told(["E-2", "E-5", "E-6"])).toEqual(told([]).filter(([, key]) => key !== "request:E-2"));
        expect(told(["E-2", "E-5", "E-6"])).toContainEqual(["Removed from plan", "removed:c2"]);
    });
    test("with nothing said, or nothing read yet, there is no more than what is said", () => {
        expect([bookedElsewhere(undefined, HELD).size, bookedElsewhere(new Set(), HELD).size, [...bookedElsewhere(new Set(["E-5"]), undefined)]]).toEqual([0, 0, ["E-5"]]);
    });
});
