/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Optimise on a board of panels (#1409, #2093), pure, over the hand-made board of loads that land on racks and pulls drawn
 * from them, whose bookings here share a key: an answer over both kinds landed as one step, each kind's marks, ghosts and
 * links kept by its own keys; refused whole for one booking of either — locked, outside the periods the board has read, or
 * in one that takes no edit, each by its own day; one kind's answer, for a board of one kind; what the panels read of it;
 * and every command locked while a run is out.
 */
import { describe, expect, test, vi } from "vitest";
import { IntegerType, SortedMap, StringType, compareFor, diffFor, some, type EastType, type option } from "@elaraai/east";
import { ScheduleAllocationBookingType } from "@elaraai/e3-ui/internal";
import type { Origin } from "@elaraai/east-ui-components";
import type { ScheduleChange } from "../shared/schedule/editing.js";
import { allocationCommands, type AllocationCommands } from "./actions.js";
import { booking, on, world, type Rows } from "./allocations.test-utils.js";
import type { AllocationEditing } from "./editing.js";
import { allocationMessages } from "./messages.js";
import { NO_PERIOD, rolesOf, type Booking, type Roles } from "./model.js";
import { landPanelsOptimise, lockAllocationCommands, panelsMarksUnder, panelsOptimiseTypes, type AllocationOptimised, type PanelsLanding, type PanelsOptimised } from "./optimise.js";
import { opOf, panelRun, periodWords, resourceRun, runMark, runTitle, type KindBoard } from "./panels-board.js";

type Slot = "ins" | "outs";
const byKey = { ins: StringType, outs: IntegerType } as const satisfies Record<Slot, EastType>;
/** Booking 7 of either kind: a load landed on Rack B, and a pull drawn from it. */
const LOAD = booking("d1", on(0, 9, 30), 90, "D-1", [["t2", 24]]), PULL = booking("g1", on(0, 12), 120, "P-1", [["t2", 12]]);
const PLAN: Rows = { ins: [["7", LOAD], ["8", booking("d2", on(0, 11), 60, "D-3", [["t1", 12]])]], outs: [["7", PULL], ["9", booking("g1", on(1, 8), 60, "P-2", [["t2", 7]])]] };
const TYPES = panelsOptimiseTypes((["ins", "outs"] as const).map(slot => ({ slot, keyType: byKey[slot], rowType: ScheduleAllocationBookingType })));

/** A kind's record as a function reads it, at its own key type: number keys as numbers. */
const recordOf = (slot: Slot, rows: readonly (readonly [string, Booking])[]) => slot === "ins"
    ? new SortedMap<unknown, Roles>(rows.map(([id, b]) => [id, rolesOf(b)]), compareFor(StringType) as (a: unknown, b: unknown) => -1 | 0 | 1)
    : new SortedMap<unknown, Roles>(rows.map(([id, b]) => [BigInt(id), rolesOf(b)]), compareFor(IntegerType) as (a: unknown, b: unknown) => -1 | 0 | 1);
/** The answer's patch of a kind: from its bookings as the board holds them to those the function answers. */
const patchOf = (slot: Slot, was: Rows, now: Rows) => (diffFor(TYPES.records.get(slot)!) as (a: unknown, b: unknown) => unknown)(recordOf(slot, was[slot] ?? []), recordOf(slot, now[slot] ?? was[slot] ?? []));

interface Landing { readonly answered: Rows; readonly plan?: Rows; readonly before?: PanelsOptimised; readonly closed?: (at: Date) => boolean; readonly locked?: readonly string[]; readonly loaded?: readonly string[]; readonly moves?: Readonly<Record<string, string>>; readonly without?: readonly string[]; readonly result?: PanelsLanding["result"] }
/** An answer landed on the board: what it came to, and the session's one `record`. */
function land({ answered, plan = PLAN, before, closed = () => false, locked = [], loaded = [], moves = {}, without = [], result }: Landing) {
    const record = vi.fn((_changes: readonly ScheduleChange[], _origin: Origin, _label: string) => true), kinds = world({ plan }).kinds, at = (kind: string, id: string) => `${kind}:${id}`;
    const editing = { schedule: {
        record, keyRefusal: () => undefined, under: (kind: string, id: string) => moves[at(kind, id)] ?? id,
        locked: (kind: string, id: string) => locked.includes(at(kind, id)) ? "Locked" : undefined, externalLock: (kind: string, id: string) => loaded.includes(at(kind, id)) ? "From a load" : undefined,
    } } as unknown as AllocationEditing;
    const held = (kind: string, id: string): option<unknown> | undefined => {
        const row = without.includes(at(kind, id)) ? undefined : kinds.find(({ slot }) => slot === kind)!.plan.bookings.get(id)?.row;
        return row === undefined ? undefined : some(row);
    };
    const landed = landPanelsOptimise({
        kinds, types: TYPES, editing, held, before, label: "Elara run #1", runText: "1", period: "Tue 11 May", unit: "day", m: allocationMessages,
        result: result ?? { events: { ins: patchOf("ins", plan, answered), outs: patchOf("outs", plan, answered) } },
        // The board has read Tue 11 and Wed 12.
        periods: { from: on(0), to: on(2) }, editableAt: when => !closed(when),
    });
    return { landed, record, kinds };
}
/** What a landing left, by kind. */
function leftOf({ landed }: ReturnType<typeof land>): { readonly counts: object; readonly ins: AllocationOptimised; readonly outs: AllocationOptimised; readonly all: PanelsOptimised } {
    if (landed === undefined || !("counts" in landed) || landed.optimised === undefined) throw new Error(`nothing landed: ${JSON.stringify(landed)}`);
    return { counts: landed.counts, ins: landed.optimised.get("ins")!, outs: landed.optimised.get("outs")!, all: landed.optimised };
}
const MOVED = booking("d2", on(0, 14), 90, "D-1", [["t2", 24]]), RELINKED = booking("g1", on(0, 12), 120, "P-1", [["t1", 12]]);
/** The answer most tests land: load 7 moved to Dock 2, load 8 dropped, pull 7 put on another rack, and a pull added. */
const ANSWER: Rows = { ins: [["7", MOVED]], outs: [["7", RELINKED], ["9", PLAN.outs![1]![1]], ["10", booking("g1", on(0, 16), 60, "P-2", [["t3", 7]])]] };

describe("an answer over several kinds", () => {
    test("lands as one step across every kind's record, each change under its own kind, and counts them all", () => {
        const got = land({ answered: ANSWER });
        expect(leftOf(got).counts).toEqual({ added: 1, changed: 2, removed: 1 });
        expect(got.record).toHaveBeenCalledTimes(1);
        const [changes, origin, label] = got.record.mock.calls[0]!;
        expect([origin, label, changes.map(change => [change.kind, change.id, "remove" in change ? "removed" : "created" in change && change.created === true ? "created" : "changed"])]).toEqual(["optimise", "Elara run #1", [
            ["ins", "7", "changed"], ["ins", "8", "removed"], ["outs", "7", "changed"], ["outs", "10", "created"],
        ]]);
    });

    test("keeps its marks by kind and key: two bookings of one key have each their own operation, ghost and links", () => {
        const { ins, outs } = leftOf(land({ answered: ANSWER }));
        expect([...ins.ops].map(([id, op]) => [id, op.op, op.provenance])).toEqual([["7", "chg", "Was Dock 1 09:30 on Rack B · Elara run #1"]]);
        // A pull is drawn from its rack.
        expect([...outs.ops].map(([id, op]) => [id, op.op, op.provenance])).toEqual([["7", "chg", "Was Gate 1 12:00 from Rack B · Elara run #1"], ["10", "add", "Added by Elara · run #1"]]);
        // The load moved, so it has a ghost in its own panel's lane; the pull of the same key only changed racks, and has none.
        expect(ins.ghosts.map(({ id, op, lane, label, where }) => [id, op, lane, label, where])).toEqual([["7", "from", "d1", "D-1", "Dock 1 09:30 on Rack B"], ["8", "del", "d2", "D-3", "Dock 2 11:00 on Rack A"]]);
        expect(outs.ghosts).toEqual([]);
        expect([[...ins.links], [...outs.links].map(([id, on]) => [id, [...on]])]).toEqual([[], [["7", ["t1"]], ["10", ["t3"]]]]);
        expect([[...ins.lanes].sort(), [...outs.lanes], ins.requestsChanged, outs.requestsChanged]).toEqual([["d1", "d2"], ["g1"], true, true]);
    });

    test("one locked booking of either kind refuses it whole, and so does one a load holds; nothing is recorded", () => {
        const pull = land({ answered: ANSWER, locked: ["outs:7"] }), loaded = land({ answered: ANSWER, loaded: ["ins:8"] });
        expect([pull.landed, pull.record.mock.calls.length]).toEqual([{ refused: "Elara's answer changes P-1, which is locked." }, 0]);
        expect([loaded.landed, loaded.record.mock.calls.length]).toEqual([{ refused: "Elara's answer changes D-3, which is locked." }, 0]);
        // The same key locked in the other kind alone holds nothing of this one.
        expect(land({ answered: { ins: PLAN.ins!, outs: ANSWER.outs! }, locked: ["ins:7"] }).record).toHaveBeenCalledTimes(1);
    });

    test("each booking is held to its own day: one that stood, or would stand, where no edit is taken refuses the answer; the plan day's being open is not enough", () => {
        const wednesday = (at: Date) => at.getTime() >= on(1).getTime(), later = booking("g1", on(1, 10), 60, "P-2", [["t2", 7]]);
        const answered: Rows = { ins: [["7", MOVED], PLAN.ins![1]!], outs: [PLAN.outs![0]!, ["9", later]] };
        expect(land({ answered }).record).toHaveBeenCalledTimes(1);
        const closed = land({ answered, closed: wednesday });
        expect([closed.landed, closed.record.mock.calls.length]).toEqual([{ refused: "Elara's answer changes P-2, on a day not available to edit." }, 0]);
        const onto = land({ answered: { ins: [["7", booking("d1", on(1, 9), 90, "D-1", [["t2", 24]])], PLAN.ins![1]!] }, closed: wednesday });
        expect(onto.landed).toEqual({ refused: "Elara's answer changes D-1, on a day not available to edit." });
        // A day the board has not read says nothing of its status: outside what the answer may change.
        const beyond = land({ answered: { ins: [["7", booking("d1", on(2, 9), 90, "D-1", [["t2", 24]])], PLAN.ins![1]!] } });
        expect([beyond.landed, beyond.record.mock.calls.length]).toEqual([{ refused: "Elara's answer changes D-1, outside Tue 11 May." }, 0]);
    });

    test("a booking the board does not hold is named with its kind, to be read first; an answer with no patch for a kind does not fit", () => {
        const waiting = land({ answered: ANSWER, without: ["outs:7"] });
        expect([waiting.landed, waiting.record.mock.calls.length]).toEqual([{ missing: [{ kind: "outs", id: "7" }] }, 0]);
        expect(land({ answered: ANSWER, result: { events: { ins: patchOf("ins", PLAN, ANSWER) } } }).landed).toBeUndefined();
    });

    test("a later run lays its marks over the earlier's kind by kind: a kind it leaves as it was keeps its marks, none of its lanes changed by it", () => {
        const first = leftOf(land({ answered: ANSWER })), plan: Rows = { ins: ANSWER.ins!, outs: ANSWER.outs! };
        const second = leftOf(land({ plan, before: first.all, answered: { ins: [["7", booking("d1", on(0, 7), 90, "D-1", [["t2", 24]])]] } }));
        expect([[...second.outs.ops.keys()], [...second.outs.links.keys()], second.outs.lanes.size, second.outs.requestsChanged]).toEqual([["7", "10"], ["7", "10"], 0, false]);
        // The load's earlier ghost gave way to where it stood before this run; the one removed keeps its own.
        expect(second.ins.ghosts.map(({ id, op, lane, at }) => [id, op, lane, at])).toEqual([["8", "del", "d2", on(0, 11)], ["7", "from", "d2", on(0, 14)]]);
    });

    test("a booking moved to another day says the day it was on; a change of nothing records nothing", () => {
        const { ins } = leftOf(land({ answered: { ins: [["7", booking("d1", on(1, 9), 90, "D-1", [["t2", 24]])], PLAN.ins![1]!] } }));
        expect(ins.ops.get("7")!.provenance).toBe("Was Dock 1 Tue 11 09:30 on Rack B · Elara run #1");
        const none = land({ answered: PLAN });
        expect([none.landed, none.record.mock.calls.length]).toEqual([{ counts: { added: 0, changed: 0, removed: 0 }, optimised: undefined }, 0]);
    });

    test("the marks follow a booking that goes on under another key in its own kind, and leave the other kind's of that key where they are", () => {
        const { all } = leftOf(land({ answered: ANSWER })), moved = panelsMarksUnder(all, (kind, id) => kind === "ins" && id === "7" ? "7b" : id);
        expect([[...moved.get("ins")!.ops.keys()], moved.get("ins")!.ghosts.map(({ id }) => id), [...moved.get("outs")!.ops.keys()]]).toEqual([["7b"], ["7b", "8"], ["7", "10"]]);
        const keyed = leftOf(land({ answered: ANSWER, moves: { "outs:7": "70" } }));
        expect([[...keyed.ins.ops.keys()], [...keyed.outs.ops.keys()]]).toEqual([["7"], ["70", "10"]]);
    });
});

test("a board of one kind takes the one kind's answer: a patch of its bookings", () => {
    const types = panelsOptimiseTypes([{ slot: "ins", keyType: StringType, rowType: ScheduleAllocationBookingType }]), plan: Rows = { ins: PLAN.ins! };
    const { kinds } = world({ plan }), record = vi.fn(() => true), only = kinds.filter(({ slot }) => slot === "ins");
    const landed = landPanelsOptimise({
        kinds: only, types, result: { bookings: patchOf("ins", plan, { ins: ANSWER.ins! }) }, before: undefined, label: "Elara run #1", runText: "1", period: "Tue 11 May", unit: "day", m: allocationMessages,
        editing: { schedule: { record, keyRefusal: () => undefined, under: (_: string, id: string) => id, locked: () => undefined, externalLock: () => undefined } } as unknown as AllocationEditing,
        held: (_, id) => { const row = only[0]!.plan.bookings.get(id)?.row; return row === undefined ? undefined : some(row); }, periods: { from: on(0), to: on(1) }, editableAt: () => true,
    });
    expect(landed).toMatchObject({ counts: { added: 0, changed: 1, removed: 1 } });
    expect([record.mock.calls.length, types.records.size]).toEqual([1, 1]);
});

describe("what the panels read of the runs", () => {
    const got = land({ answered: ANSWER }), { all } = leftOf(got);
    /** The board as the answer leaves it. */
    const after = world({ plan: { ins: ANSWER.ins!, outs: ANSWER.outs! }, held: PLAN }), day = on(0);

    test("a booking's mark is its own kind's, its title what the run did before its own; none once it is back as the record holds it", () => {
        const board = { optimised: all };
        expect([runMark(opOf(board, after.ins, "7")), runMark(opOf(board, after.outs, "10")), runMark(opOf(board, after.outs, "9"))]).toEqual([{ "data-op": "chg", "data-fill": "own" }, { "data-op": "add", "data-fill": "own" }, {}]);
        expect([runTitle(opOf(board, after.outs, "10"), "P-2"), runTitle(undefined, "P-2")]).toEqual(["Added by Elara · run #1 · P-2", "P-2"]);
        const back = world({ plan: PLAN });
        expect([opOf(board, back.ins, "7"), opOf({ optimised: undefined }, after.ins, "7")]).toEqual([undefined, undefined]);
    });

    test("for the highlight, a kind's own ghosts and lanes, of the plan day alone, and the racks either kind's links land on; nothing once it ends", () => {
        const board = { optimised: all, lit: true, day, range: { from: day, to: on(1) } }, run = panelRun(board, after.ins);
        expect([run.ghosts.map(({ id }) => id), [...run.lanes].sort(), [...panelRun(board, after.outs).lanes]]).toEqual([["7", "8"], ["d1", "d2"], ["g1"]]);
        expect(["t1", "t2", "t3"].map(key => resourceRun(board, after.holder, key))).toEqual([true, false, true]);
        expect([panelRun({ ...board, lit: false }, after.ins), resourceRun({ ...board, lit: false }, after.holder, "t1")]).toEqual([{ ghosts: [], lanes: new Set() }, false]);
        // Seen from Wednesday, Tuesday's changes are not that day's.
        const wednesday: Pick<KindBoard, "slot" | "today" | "across" | "bin"> = { ...after.ins, today: world({ plan: { ins: ANSWER.ins! }, day: on(1) }).ins.today }, seen = panelRun({ ...board, day: on(1) }, wednesday);
        expect([seen.ghosts, seen.lanes.size]).toEqual([[], 0]);
    });

    test("a refusal names the period in view: the day, the week's days, or the month", () => {
        const format = { weekdayDate: () => "day", monthYear: () => "month", range: (from: Date, to: Date) => `${from.getUTCDate()}–${to.getUTCDate()}` }, week = { from: on(-1), to: on(6) };
        expect([periodWords(format, "day", day, week), periodWords(format, "week", day, week), periodWords(format, "month", day, week)]).toEqual(["day", "10–16", "month"]);
    });
});

test("R2 — while a run is out no kind takes a gesture: every command that writes is refused, `land`, `divide` and `resize` among them, and nothing is recorded", () => {
    const { ins } = world({ plan: PLAN }), record = vi.fn(() => true);
    const schedule = { record, available: () => true, locked: () => undefined, movedFrom: () => new Map(), keyRefusal: () => undefined, drawnKey: (_: string, id: string) => id, mint: () => "new", sessions: [] };
    const commands = (): AllocationCommands => allocationCommands({ value: ins.value, domain: ins.domain, day: on(0), plan: ins.plan, held: ins.held, period: NO_PERIOD, heldPeriod: NO_PERIOD, read: ins.stored,
        editing: { schedule } as unknown as AllocationEditing, ready: true }, () => undefined, () => { record(); });
    const gestures = (c: AllocationCommands) => [
        c.land("7", "t2", on(0, 12)), c.divide("7", on(0, 10), 8), c.resize("7", 2), c.move("7", "d2", on(0, 14)), c.link("7", "t1", undefined), c.setAllocation("7", "t2", 4), c.setQuantity("7", 30), c.split("7", "t1", 4),
        c.book("D-5", "d1", on(0, 13), undefined), c.replace("7", "D-5"), c.reserve("d1", on(0, 13), "t1"),
    ];
    const free = commands();
    expect([free.canEdit("7"), free.land("7", "t2", on(0, 12)), free.divide("7", on(0, 10), 8), free.resize("7", 2)]).toEqual([true, true, true, true]);
    record.mockClear();
    const locked = lockAllocationCommands(free);
    expect([locked.available, locked.canEdit(), locked.canEdit("7"), ...gestures(locked)].every(taken => taken === false)).toBe(true);
    locked.remove("7"); locked.revert("7"); locked.unlink("7"); locked.unbook("D-1"); locked.publish();
    expect(record).not.toHaveBeenCalled();
});
