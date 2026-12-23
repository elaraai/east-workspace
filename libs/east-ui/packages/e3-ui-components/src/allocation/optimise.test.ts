/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * Optimise in the Allocation (#1409, #1420, east-workspace#1622), pure: the
 * run's request — the day, the run's number and the rail's narrowing, and no
 * row; the answer's patch landed on the bookings the page holds — key by key,
 * recorded as one step, and what it leaves on the bookings told by what each one
 * did (§9.5): a booking added, one moved with a ghost where it stood, one removed
 * with its ghost, the lanes the run changed, whether a request left or came
 * back, and the links the runs added or changed with their kilns, for the
 * highlight; a run that changes nothing records nothing; a booking the page does
 * not hold is named to be read by its key first (rule 8), and an answer that
 * changes a booking outside the day it was asked of, or any booking of a day that
 * takes no edit, is refused whole, naming the booking (rule 11); a booking the step
 * moves under the key its fields build keeps what the runs left on it there
 * (east-workspace#1709, ruling 14); the lock while a run is out; and a ghost's
 * place in the lane grid, a row of its slot's band after the slot's cards.
 */
import { describe, expect, test, vi } from "vitest";
import {
    DateTimeType, DictType, FloatType, IntegerType, OptionType, SortedMap, StringType, StructType, compareFor, decodeBeast2For, diffFor, encodeBeast2For, equalFor, none, some, variant,
    type ValueTypeOf, type option,
} from "@elaraai/east";
import type { Origin } from "@elaraai/east-ui-components";
import type { ScheduleChange } from "../shared/schedule/editing.js";
import type { AllocationCommands } from "./actions.js";
import type { AllocationEditing } from "./editing.js";
import { allocationMessages } from "./messages.js";
import type { AllocationDomain, AllocationValue, Booking, Context, Day, Roles } from "./model.js";
import type { OptimiseSlice } from "../shared/func/optimise-slice.js";
import {
    allocationOptimiseRequest, allocationOptimiseTypes, allocationPlaceWords, landAllocationOptimise, lockAllocationCommands, type AllocationOptimised,
} from "./optimise.js";
import { laneGrid } from "./timeline-layout.js";

/** The app's own booking row, as a test's board holds it: its bay, its time, its load, its m³ and its kilns. */
const Row = StructType({ bay: StringType, at: DateTimeType, load: OptionType(StringType), m3: FloatType, kilns: DictType(StringType, FloatType) });
type Row = ValueTypeOf<typeof Row>;
const byString = compareFor(StringType);
const sameRow = equalFor(Row);
const encodeRow = encodeBeast2For(Row), decodeRow = decodeBeast2For(Row);
const at = (h: number, m: number) => new Date(Date.UTC(2027, 4, 11, h, m));
const DAY = new Date(Date.UTC(2027, 4, 11));
const row = (bay: string, when: Date, load: string | undefined, m3: number, kilns: [string, number][]): Row =>
    ({ bay, at: when, load: load === undefined ? none : some(load), m3, kilns: new SortedMap(kilns, byString) });
/** A booking as the board reads it from its row: its roles beside the row. */
const bookingOf = (of: Row): Booking => ({
    lane: of.bay, at: of.at, request: of.load, quantity: of.m3, kind: none, hold: variant("days", 8n), allocations: new SortedMap([...of.kilns], byString), row: of,
}) as unknown as Booking;
const day = (bookings: [string, Row][]): Day => ({ status: variant("draft", null), bookings: new SortedMap(bookings.map(([id, of]) => [id, bookingOf(of)] as const), byString) }) as unknown as Day;
/** The board's words: the lanes by label, the loads by code and the kilns by name. */
const VALUE = {
    lanes: [{ key: "B-1", label: "Bay 1" }, { key: "B-2", label: "Bay 2" }, { key: "B-3", label: "Bay 3" }],
    labels: { reserved: "Reserved" },
    booking: { kind: { key: "booking" }, read: (bytes: Uint8Array): Roles => { const of = decodeRow(bytes); return { ...bookingOf(of), row: undefined } as unknown as Roles; } },
} as unknown as AllocationValue;
const DOMAIN = { rowType: Row, encodeRow: encodeRow as (row: unknown) => Uint8Array, decodeRow } as unknown as AllocationDomain;
const CONTEXT = {
    requests: new SortedMap([["LD-1", { key: "LD-1", label: "LD-1" }], ["LD-2", { key: "LD-2", label: "LD-2" }], ["LD-3", { key: "LD-3", label: "LD-3" }]], byString),
    resources: new SortedMap([["K-1", { key: "K-1", label: "Kiln 1" }], ["K-2", { key: "K-2", label: "Kiln 2" }]], byString),
} as unknown as Context;
const A = row("B-1", at(1, 15), "LD-1", 30, [["K-1", 30]]);
const B = row("B-2", at(2, 35), "LD-2", 12, []);
const R = row("B-3", at(3, 55), undefined, 0, [["K-2", 0]]);
const PLAN = day([["a", A], ["b", B], ["r", R]]);
const TYPES = allocationOptimiseTypes(StringType, Row);
const diff = diffFor(TYPES.record);
/** No rail: nothing narrowed. */
const SLICE: OptimiseSlice = new SortedMap([], byString);
const rows = (entries: [string, Row][]) => new SortedMap<string, Row>(entries, byString);
/** The day's bookings as their record holds them: each booking's own row, by key. */
const recordOf = (plan: Day) => rows([...plan.bookings].map(([id, booking]) => [id, booking.row as Row]));
/**
 * The editing a landing records through: its one `record`, which takes the step or refuses it — for no booking's key — and
 * where each booking stands once the step is recorded: under the key it had, or the one `moves` names (east-workspace#1709).
 */
function editing(takes = true, moves: Readonly<Record<string, string>> = {}) {
    const record = vi.fn((_changes: readonly ScheduleChange[], _origin: Origin, _label: string) => takes);
    const schedule = {
        record,
        keyRefusal: () => undefined,
        under: (_kind: string, id: string) => moves[id] ?? id,
        locked: () => undefined,
        externalLock: () => undefined,
    };
    return { editing: { schedule } as unknown as AllocationEditing, record };
}
/** The bookings the page holds, as a landing asks them: the day's, and any read by its key beside them. */
const holding = (plan: Day, read: [string, Row][] = []) => (_kind: string, id: string): option<unknown> | undefined => {
    const row = plan.bookings.get(id)?.row ?? read.find(([key]) => key === id)?.[1];
    return row === undefined ? undefined : some(row);
};
/**
 * A run's answer landed: the patch from the bookings the function read to the bookings it answers.
 *
 * @param n - The run's number
 * @param plan - The day as the page holds it
 * @param answered - The bookings the function answers
 * @param before - What earlier runs left
 * @param more - Whether the session takes the step, the bookings the function read where they are not the page's, the
 *   bookings read by their keys beside the page's, whether the day takes edits as the answer lands and what it publishes by,
 *   and the bookings the step moves under another key
 * @returns What the landing answered, and the session's `record`
 */
const land = (n: number, plan: Day, answered: [string, Row][], before: AllocationOptimised | undefined,
    more: { takes?: boolean; read?: SortedMap<string, Row>; byKey?: [string, Row][]; open?: boolean; unit?: "day" | "week"; moves?: Readonly<Record<string, string>> } = {}) => {
    const { editing: held, record } = editing(more.takes ?? true, more.moves);
    const request = allocationOptimiseRequest(DAY, SLICE, n);
    const landed = landAllocationOptimise({
        value: VALUE, domain: DOMAIN, types: TYPES, editing: held, held: holding(plan, more.byKey), request,
        result: { bookings: diff(more.read ?? recordOf(plan), rows(answered)) }, label: `Elara run #${n}`, runText: String(n), period: "Tue 11 May", plan, context: CONTEXT, before,
        open: more.open ?? true, unit: more.unit ?? "day", m: allocationMessages,
    });
    return { landed, record };
};
/** A landing that landed: its counts and what the runs left. */
function landedOf(got: ReturnType<typeof land>["landed"]): { optimised: AllocationOptimised | undefined; counts: { added: number; changed: number; removed: number } } {
    if (got === undefined || !("counts" in got)) throw new Error(`no landing: ${JSON.stringify(got)}`);
    return got;
}

describe("the request (R1, R26)", () => {
    test("the day, the run's number and the rail's narrowing, and no row", () => {
        const request = allocationOptimiseRequest(DAY, SLICE, 3);
        expect(Object.keys(request).sort()).toEqual(["day", "run", "slice"]);
        expect([request.day, request.run, Object.is(request.slice, SLICE)]).toEqual([DAY, 3n, true]);
    });

    test("where a booking stands, as its provenance and its ghost say it: its lane's label, its time and its first resource, or not linked", () => {
        expect([allocationPlaceWords(VALUE, CONTEXT, bookingOf(A)), allocationPlaceWords(VALUE, CONTEXT, bookingOf(B))]).toEqual(["Bay 1 01:15 on Kiln 1", "Bay 2 02:35 · not linked"]);
    });
});

describe("the landing (R7, R8, R10, §9.5)", () => {
    test("one step: a booking added is an add, one moved a change with a ghost where it stood, one dropped a remove with its ghost; the lanes the run changed, and the requests moved", () => {
        const moved = row("B-3", at(3, 55), "LD-1", 30, [["K-1", 30]]);
        const added = row("B-1", at(5, 15), "LD-3", 9, []);
        const { landed, record } = land(1, PLAN, [["a", moved], ["elara-1-LD-3", added], ["r", R]], undefined);
        expect(landedOf(landed).counts).toEqual({ added: 1, changed: 1, removed: 1 });
        // The one record, in the patch's order: the changed row whole, the dropped one removed, the new one created — origin `optimise`.
        expect(record).toHaveBeenCalledTimes(1);
        const [changes, origin, label] = record.mock.calls[0]!;
        expect([origin, label]).toEqual(["optimise", "Elara run #1"]);
        expect(changes.map(change => [change.kind, change.id, "created" in change ? change.created : undefined, "remove" in change])).toEqual([
            ["booking", "a", undefined, false], ["booking", "b", undefined, true], ["booking", "elara-1-LD-3", true, false],
        ]);
        expect(changes.flatMap(change => "row" in change ? [sameRow(decodeRow(change.row), change.id === "a" ? moved : added)] : [])).toEqual([true, true]);
        // Each change of a booking the page held carries the row it landed on.
        expect(changes.flatMap(change => "was" in change && change.was !== undefined ? [[change.id, sameRow(decodeRow(change.was), change.id === "a" ? A : B)]] : []))
            .toEqual([["a", true], ["b", true]]);
        const optimised = landedOf(landed).optimised!;
        expect([...optimised.ops].map(([id, op]) => [id, op.op, op.run, op.provenance])).toEqual([
            ["a", "chg", "1", "Was Bay 1 01:15 on Kiln 1 · Elara run #1"], ["elara-1-LD-3", "add", "1", "Added by Elara · run #1"],
        ]);
        expect(optimised.ghosts.map(ghost => [ghost.id, ghost.op, ghost.lane, ghost.at, ghost.label, ghost.where, ghost.title])).toEqual([
            ["a", "from", "B-1", at(1, 15), "LD-1", "Bay 1 01:15 on Kiln 1", "Moved by Elara · run #1"],
            ["b", "del", "B-2", at(2, 35), "LD-2", "Bay 2 02:35 · not linked", "Removed by Elara · run #1"],
        ]);
        expect([[...optimised.lanes].sort(), optimised.requestsChanged]).toEqual([["B-1", "B-2", "B-3"], true]);
        // A booking moved with its allocations as they were, and one added on no kiln: no link for the highlight to draw.
        expect([optimised.links.size, optimised.resources.size]).toEqual([0, 0]);
    });

    test("the links the runs added or changed, for the highlight: a new booking's allocations, a relinked booking's new or changed allocations, and their kilns; a later run keeps an earlier's while the booking has the allocation, and drops one it took away", () => {
        const split = row("B-1", at(1, 15), "LD-1", 30, [["K-1", 26], ["K-2", 4]]);
        const added = row("B-2", at(5, 35), "LD-3", 9, [["K-2", 9]]);
        const first = landedOf(land(1, PLAN, [["a", split], ["b", B], ["elara-1-LD-3", added], ["r", R]], undefined).landed).optimised!;
        const linksOf = (optimised: AllocationOptimised) => [...optimised.links].map(([id, kilns]) => [id, [...kilns].sort()] as const).sort(([a], [b]) => a.localeCompare(b));
        expect([linksOf(first), [...first.resources].sort()]).toEqual([[["a", ["K-1", "K-2"]], ["elara-1-LD-3", ["K-2"]]], ["K-1", "K-2"]]);
        // The next run takes a's allocation off K-2 and puts the 4 m³ back on K-1, and moves b, which has no allocation: a keeps K-1's link alone.
        const plan = day([["a", split], ["b", B], ["elara-1-LD-3", added], ["r", R]]);
        const back = row("B-1", at(1, 15), "LD-1", 30, [["K-1", 30]]);
        const second = landedOf(land(2, plan, [["a", back], ["b", row("B-3", at(2, 55), "LD-2", 12, [])], ["elara-1-LD-3", added], ["r", R]], first).landed).optimised!;
        expect([linksOf(second), [...second.resources].sort()]).toEqual([[["a", ["K-1"]], ["elara-1-LD-3", ["K-2"]]], ["K-1", "K-2"]]);
    });

    test("a later run's operations over an earlier's: a booking touched again is the later run's, its earlier ghost gone, the others kept; relinked in place, no ghost and no request moved", () => {
        const moved = row("B-3", at(3, 55), "LD-1", 30, [["K-1", 30]]);
        const first = landedOf(land(1, PLAN, [["a", moved], ["b", B], ["r", R]], undefined).landed).optimised!;
        const plan = day([["a", moved], ["b", B], ["r", R]]);
        const relinked = row("B-3", at(3, 55), "LD-1", 30, [["K-2", 30]]);
        const optimised = landedOf(land(2, plan, [["a", relinked], ["b", B], ["r", R]], first).landed).optimised!;
        expect([...optimised.ops].map(([id, op]) => [id, op.op, op.provenance])).toEqual([["a", "chg", "Was Bay 3 03:55 on Kiln 1 · Elara run #2"]]);
        expect([optimised.ghosts, [...optimised.lanes], optimised.requestsChanged]).toEqual([[], ["B-3"], false]);
        expect([[...optimised.links].map(([id, kilns]) => [id, [...kilns]]), [...optimised.resources]]).toEqual([[["a", ["K-2"]]], ["K-2"]]);
        // The first run's ghost of `a` gave way; a booking it did not touch keeps its ghost.
        const other = landedOf(land(2, plan, [["a", moved], ["r", R]], first).landed).optimised!;
        expect(other.ghosts.map(ghost => [ghost.id, ghost.op])).toEqual([["a", "from"], ["b", "del"]]);
        expect([...other.ops.keys()]).toEqual(["a"]);
    });

    test("ruling 14 of east-workspace#1709 — a booking the step moves under the key its fields build keeps what the runs left on it there: its operation, its ghost and its links, an earlier run's ghost of it giving way", () => {
        // The first run moves `a` to Bay 2, a part of it onto the second kiln: its ghost, its operation and its links under `a`.
        const second = row("B-2", at(1, 15), "LD-1", 30, [["K-1", 26], ["K-2", 4]]);
        const first = landedOf(land(1, PLAN, [["a", second], ["b", B], ["r", R]], undefined).landed).optimised!;
        expect([first.ghosts.map(ghost => ghost.id), [...first.ops.keys()], [...first.links.keys()]]).toEqual([["a"], ["a"], ["a"]]);
        // The next moves it on to Bay 3, and the step moves it under the key its fields build there.
        const plan = day([["a", second], ["b", B], ["r", R]]);
        const third = row("B-3", at(3, 55), "LD-1", 30, [["K-1", 26], ["K-2", 4]]);
        const optimised = landedOf(land(2, plan, [["a", third], ["b", B], ["r", R]], first, { moves: { a: "B-3/LD-1" } }).landed).optimised!;
        expect([...optimised.ops].map(([id, op]) => [id, op.op, op.provenance])).toEqual([["B-3/LD-1", "chg", "Was Bay 2 01:15 on Kiln 1 · Elara run #2"]]);
        expect(optimised.ghosts.map(ghost => [ghost.id, ghost.op, ghost.lane])).toEqual([["B-3/LD-1", "from", "B-2"]]);
        expect([...optimised.links].map(([id, kilns]) => [id, [...kilns].sort()])).toEqual([["B-3/LD-1", ["K-1", "K-2"]]]);
    });

    test("R10 — a result that changes nothing records nothing and leaves what earlier runs left; a step the session refuses lands nothing", () => {
        const same = land(1, PLAN, [["a", A], ["b", B], ["r", R]], undefined);
        expect([same.landed, same.record.mock.calls.length]).toEqual([{ counts: { added: 0, changed: 0, removed: 0 }, optimised: undefined }, 0]);
        const refused = land(1, PLAN, [["a", A], ["r", R]], undefined, { takes: false });
        expect([refused.landed, refused.record.mock.calls.length]).toEqual([undefined, 1]);
    });

    test("rule 8 — an answer that changes a booking the page does not hold names it, to be read by its key, and records nothing; once it is read the answer lands on it, one step", () => {
        // The function read a booking of the day the page's window has not paged in, and relinks it.
        const far = row("B-2", at(22, 35), "LD-3", 9, []);
        const linked = row("B-2", at(22, 35), "LD-3", 9, [["K-2", 9]]);
        const read = rows([...recordOf(PLAN), ["z", far]]);
        const answered: [string, Row][] = [["a", A], ["b", B], ["r", R], ["z", linked]];
        const waiting = land(1, PLAN, answered, undefined, { read });
        expect([waiting.landed, waiting.record.mock.calls.length]).toEqual([{ missing: [{ kind: "booking", id: "z" }] }, 0]);
        const { landed, record } = land(1, PLAN, answered, undefined, { read, byKey: [["z", far]] });
        expect([landedOf(landed).counts, record.mock.calls.length]).toEqual([{ added: 0, changed: 1, removed: 0 }, 1]);
        const [changes] = record.mock.calls[0]!;
        // The row it landed on goes with the change: the session holds none of a booking read by its key.
        expect(changes.map(change => [change.id, "row" in change && sameRow(decodeRow(change.row), linked), "was" in change && change.was !== undefined && sameRow(decodeRow(change.was), far)]))
            .toEqual([["z", true, true]]);
    });

    test("rule 11 — an answer that changes a booking outside the day it was asked of — where it stood, or where the answer puts it — is refused whole, naming the booking, and records nothing", () => {
        // Moved to the next day: where the answer puts it.
        const tomorrow = row("B-1", new Date(Date.UTC(2027, 4, 12, 1, 15)), "LD-1", 30, [["K-1", 30]]);
        const out = land(1, PLAN, [["a", tomorrow], ["b", B], ["r", R]], undefined);
        expect([out.landed, out.record.mock.calls.length]).toEqual([{ refused: "Elara's answer changes LD-1, outside Tue 11 May." }, 0]);
        // A booking of the day before, read by its key, relinked: where it stood. A reservation is named as the board names one.
        const before = row("B-3", new Date(Date.UTC(2027, 4, 10, 23, 55)), undefined, 0, []);
        const read = rows([...recordOf(PLAN), ["y", before]]);
        const was = land(1, PLAN, [["a", A], ["b", B], ["r", R], ["y", row("B-3", new Date(Date.UTC(2027, 4, 10, 23, 55)), undefined, 0, [["K-1", 0]])]], undefined, { read, byKey: [["y", before]] });
        expect([was.landed, was.record.mock.calls.length]).toEqual([{ refused: "Elara's answer changes Reserved, outside Tue 11 May." }, 0]);
        // One inside the day beside it lands nothing either: the answer is refused whole.
        const mixed = land(1, PLAN, [["a", tomorrow], ["b", row("B-3", at(2, 55), "LD-2", 12, [])], ["r", R]], undefined);
        expect([mixed.landed, mixed.record.mock.calls.length]).toEqual([{ refused: "Elara's answer changes LD-1, outside Tue 11 May." }, 0]);
    });

    test("rule 11 — over a day that takes no edit as the answer lands — published, or closed — an answer that changes a booking of it, or removes one, is refused whole, naming the booking and what the board publishes by, and records nothing; one that changes nothing is nothing to refuse", () => {
        const relinked = row("B-1", at(1, 15), "LD-1", 30, [["K-2", 30]]);
        const changed = land(1, PLAN, [["a", relinked], ["b", B], ["r", R]], undefined, { open: false });
        expect([changed.landed, changed.record.mock.calls.length]).toEqual([{ refused: "Elara's answer changes LD-1, on a day not available to edit." }, 0]);
        // A reservation removed, on a board that publishes by the week.
        const removed = land(1, PLAN, [["a", A], ["b", B]], undefined, { open: false, unit: "week" });
        expect([removed.landed, removed.record.mock.calls.length]).toEqual([{ refused: "Elara's answer removes Reserved, in a week not available to edit." }, 0]);
        // A booking moved off the day is refused as outside it first: the reason the person can act on.
        const tomorrow = row("B-1", new Date(Date.UTC(2027, 4, 12, 1, 15)), "LD-1", 30, [["K-1", 30]]);
        const out = land(1, PLAN, [["a", tomorrow], ["b", B], ["r", R]], undefined, { open: false });
        expect(out.landed).toEqual({ refused: "Elara's answer changes LD-1, outside Tue 11 May." });
        const same = land(1, PLAN, [["a", A], ["b", B], ["r", R]], undefined, { open: false });
        expect([same.landed, same.record.mock.calls.length]).toEqual([{ counts: { added: 0, changed: 0, removed: 0 }, optimised: undefined }, 0]);
    });

    test("ruling 10 — over bookings keyed by number, the answer's patch is read at the bookings' own key type: a booking it changes lands on the booking the page holds under that number, and one it adds under its number's text", () => {
        const types = allocationOptimiseTypes(IntegerType, Row);
        const byNumber = compareFor(IntegerType);
        const numbered = (entries: [bigint, Row][]) => new SortedMap<bigint, Row>(entries, byNumber);
        const plan = day([["3", A], ["7", B]]);
        const moved = row("B-3", at(3, 55), "LD-1", 30, [["K-1", 30]]);
        const added = row("B-1", at(5, 15), "LD-3", 9, []);
        const { editing: held, record } = editing();
        const landed = landAllocationOptimise({
            value: VALUE, domain: DOMAIN, types, editing: held, held: holding(plan), request: allocationOptimiseRequest(DAY, SLICE, 1),
            result: { bookings: diffFor(types.record)(numbered([[3n, A], [7n, B]]), numbered([[3n, moved], [7n, B], [12n, added]])) },
            label: "Elara run #1", runText: "1", period: "Tue 11 May", plan, context: CONTEXT, before: undefined, open: true, unit: "day", m: allocationMessages,
        });
        expect(landedOf(landed).counts).toEqual({ added: 1, changed: 1, removed: 0 });
        const [changes] = record.mock.calls[0]!;
        expect(changes.map(change => [change.id, "created" in change ? change.created : undefined])).toEqual([["3", undefined], ["12", true]]);
    });

    test("R2 — the commands locked while a run is out: no gesture taken, nothing recorded, Publish off", () => {
        const book = vi.fn(() => true), remove = vi.fn(), publish = vi.fn();
        const locked = lockAllocationCommands({ available: true, canEdit: () => true, book, remove, publish } as unknown as AllocationCommands);
        expect([locked.available, locked.canEdit(), locked.book("LD-1", "B-1", at(1, 15), undefined), locked.remove("a"), locked.publish()]).toEqual([false, false, false, undefined, undefined]);
        expect([book.mock.calls.length, remove.mock.calls.length, publish.mock.calls.length]).toEqual([0, 0, 0]);
    });
});

describe("a ghost's place in the lane grid (R15)", () => {
    test("a row of its slot's band after the slot's cards — the lane's slot at or before where it stood — the band grown for it; none of a lane the grid has not", () => {
        const slots = [
            { lane: "B-1", at: at(1, 15), status: variant("booked", null), bookings: ["a"] },
            { lane: "B-2", at: at(1, 35), status: variant("free", null), bookings: [] },
            { lane: "B-1", at: at(2, 15), status: variant("free", null), bookings: [] },
            { lane: "B-2", at: at(2, 35), status: variant("booked", null), bookings: ["b"] },
        ] as never;
        const plan = day([["a", A], ["b", row("B-2", at(2, 35), "LD-2", 12, [])]]);
        const grid = laneGrid(["B-1", "B-2"], slots, plan, () => true, [{ lane: "B-1", at: at(1, 16) }, { lane: "B-2", at: at(1, 35) }, { lane: "B-1", at: at(1, 15) }, { lane: "B-9", at: at(1, 15) }]);
        expect(grid.bands.map(band => [band.row, band.span])).toEqual([[0, 3], [3, 1]]);
        expect(grid.ghosts).toEqual([{ ghost: 0, lane: 0, slot: 0, row: 1 }, { ghost: 1, lane: 1, slot: 0, row: 0 }, { ghost: 2, lane: 0, slot: 0, row: 2 }]);
        expect(grid.cards.map(card => [card.id, card.row])).toEqual([["a", 0], ["b", 3]]);
        expect(laneGrid(["B-1", "B-2"], slots, plan).ghosts).toEqual([]);
    });
});
