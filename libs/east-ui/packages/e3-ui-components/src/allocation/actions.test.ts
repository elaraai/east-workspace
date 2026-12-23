/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * What `Split…` takes of a booking (A71, #1362), pure: with some of it
 * unallocated, that; with none, a quantity off an allocation — its largest, or
 * the one named — half of it by default, both allocations keeping some.
 *
 * And the commands of a board of panels (#2095), over the hand-made board of
 * loads that land on racks and pulls drawn from them: when an allocation
 * lands, a booking cut in two, how many bins it takes, and a revert that takes
 * off what was cut from it — each one step of the history.
 */
import { describe, expect, test } from "vitest";
import { SortedMap, StringType, compareFor, decodeBeast2For, none, some, variant } from "@elaraai/east";
import { ScheduleAllocationBookingType } from "@elaraai/e3-ui/internal";
import type { ScheduleChange } from "../shared/schedule/editing.js";
import { allocationCommands, divideAllocations, splitOf, type AllocationCommands } from "./actions.js";
import { booking as loadOf, landing, on, world, type Rows, type Slot } from "./allocations.test-utils.js";
import type { AllocationEditing } from "./editing.js";
import { NO_PERIOD, type Booking } from "./model.js";

const byString = compareFor(StringType);
const booking = (request: string | undefined, quantity: number, allocations: [string, number][]): Booking => ({
    lane: "B-1", at: new Date(Date.UTC(2027, 4, 11, 6, 15)), request: request === undefined ? none : some(request), quantity, kind: none, hold: variant("days", 8),
    allocations: new SortedMap(allocations, byString), row: null,
}) as unknown as Booking;

describe("what Split… takes (A71, #1362)", () => {
    test("A71 — with some unallocated, that: all of it by default and at most, at least 1 of it, all of it under 1; an allocation named changes nothing", () => {
        expect(splitOf(booking("LD-1", 30, [["K-601", 20], ["K-208", 6]]))).toEqual({ from: undefined, held: 4, least: 1, most: 4, initial: 4 });
        expect(splitOf(booking("LD-1", 30, []))).toEqual({ from: undefined, held: 30, least: 1, most: 30, initial: 30 });
        expect(splitOf(booking("LD-1", 10.5, [["K-1", 10]]))).toEqual({ from: undefined, held: 0.5, least: 0.5, most: 0.5, initial: 0.5 });
        expect(splitOf(booking("LD-1", 30, [["K-601", 20], ["K-208", 6]]), "K-208")).toEqual({ from: undefined, held: 4, least: 1, most: 4, initial: 4 });
    });

    test("#1362 — with none, off its largest allocation, or the one named: half by default, at least 1 and at most the allocation less that; an allocation under 2, half each way", () => {
        expect(splitOf(booking("LD-1", 32, [["K-108", 32]]))).toEqual({ from: "K-108", held: 32, least: 1, most: 31, initial: 16 });
        expect(splitOf(booking("LD-1", 35, [["K-108", 35]]))).toEqual({ from: "K-108", held: 35, least: 1, most: 34, initial: 17.5 });
        // Two allocations: the largest; of two alike, the first in key order.
        expect(splitOf(booking("LD-1", 18, [["K-110", 6], ["K-107", 12]]))?.from).toBe("K-107");
        expect(splitOf(booking("LD-1", 12, [["K-2", 6], ["K-1", 6]]))?.from).toBe("K-1");
        expect(splitOf(booking("LD-1", 18, [["K-110", 6], ["K-107", 12]]), "K-110")).toEqual({ from: "K-110", held: 6, least: 1, most: 5, initial: 3 });
        expect(splitOf(booking("LD-1", 1.5, [["K-1", 1.5]]))).toEqual({ from: "K-1", held: 1.5, least: 0.75, most: 0.75, initial: 0.75 });
    });

    test("#1362 — nothing to split: a reservation, an allocation the booking does not have, a booking of nothing", () => {
        expect(splitOf(booking(undefined, 0, [["K-305", 0]]))).toBeUndefined();
        expect(splitOf(booking("LD-1", 32, [["K-108", 32]]), "K-999")).toBeUndefined();
        expect(splitOf(booking("LD-1", 0, []))).toBeUndefined();
    });
});

const decodeRoles = decodeBeast2For(ScheduleAllocationBookingType);

/** The board's commands over a session kept in memory: its bookings as each step leaves them, the steps, and what was refused. */
function session(held: Rows, { locked = [], open = () => true }: { readonly locked?: readonly string[]; readonly open?: (at: Date) => boolean } = {}) {
    let plan = held, minted = 0;
    const steps: string[] = [], said: string[] = [];
    const schedule = {
        available: () => true, keyRefusal: () => undefined, movedFrom: () => new Map<string, string>(), locked: (_: string, id: string) => locked.includes(id) ? "Locked" : undefined, mint: () => `new-${++minted}`,
        record: (changes: readonly ScheduleChange[], _origin: string, label: string) => {
            const next = { ins: new Map(plan.ins), outs: new Map(plan.outs) };
            for (const change of changes) { if ("row" in change && change.row !== undefined) next[change.kind as Slot].set(change.id, decodeRoles(change.row) as unknown as Booking); else next[change.kind as Slot].delete(change.id); }
            plan = { ins: [...next.ins], outs: [...next.outs] };
            steps.push(label);
            return true;
        },
    };
    const commands = (slot: Slot): AllocationCommands => {
        const kind = world({ plan, held })[slot];
        return allocationCommands({ value: kind.value, domain: kind.domain, day: on(0), plan: kind.plan, held: kind.held, period: NO_PERIOD, heldPeriod: NO_PERIOD, read: kind.stored,
            editing: { schedule } as unknown as AllocationEditing, ready: true, editableAt: open }, () => undefined, () => undefined, why => { said.push(why); });
    };
    /** A booking as it stands: its lane, its hours, its quantity, its allocations, and the landings later than its start. */
    const at = (id: string, slot: Slot = "ins") => {
        const found = plan[slot]?.find(([key]) => key === id)?.[1];
        const clock = (when: Date) => when.toISOString().slice(8, 16).replace("T", " ");
        return found === undefined ? undefined : [found.lane, clock(found.at), found.end.type === "some" ? clock(found.end.value) : "", found.quantity, [...found.allocations], [...found.lands].map(([key, when]) => [key, clock(when)])];
    };
    return { commands, at, steps, said, keys: (slot: Slot = "ins") => (plan[slot] ?? []).map(([id]) => id) };
}
/** A load of 24 over three bins from 09:30, on Rack B. */
const LOAD = loadOf("d1", on(0, 9, 30), 90, "D-1", [["t2", 24]]);
/** The same on two racks, 16 and 8, the second landing at 14:00. */
const SHARED = landing(loadOf("d1", on(0, 9, 30), 90, "D-1", [["t1", 16], ["t2", 8]]), [["t2", on(0, 14)]]);

describe("when an allocation lands (#2095)", () => {
    test("later, one step; back as its booking starts, its row holds no landing again", () => {
        const s = session({ ins: [["a", LOAD]] });
        expect([s.commands("ins").land("a", "t2", on(0, 12)), s.at("a")![5]]).toEqual([true, [["t2", "11 12:00"]]]);
        expect([s.commands("ins").land("a", "t2", on(0, 9, 30)), s.at("a")![5], s.steps]).toEqual([true, [], ["Land", "Land"]]);
    });

    test("never before its booking starts, nor on a resource it is not on, nor for a kind that is drawn, nor of a locked booking", () => {
        const s = session({ ins: [["a", LOAD], ["b", loadOf("d2", on(0, 9, 30), 60, "D-3", [["t1", 9]])]], outs: [["p", loadOf("g1", on(0, 12), 60, "P-1", [["t2", 6]])]] }, { locked: ["b"] }), ins = s.commands("ins");
        expect([ins.land("a", "t2", on(0, 9)), ins.land("a", "t1", on(0, 12)), s.commands("outs").land("p", "t2", on(0, 14)), ins.land("b", "t1", on(0, 12))]).toEqual([false, false, false, false]);
        expect([s.steps, s.said]).toEqual([[], ["Locked"]]);
    });

    test("a booking moved keeps a landing still after its start, its length with it; one its new start has passed lands as it starts", () => {
        const s = session({ ins: [["a", SHARED]] });
        s.commands("ins").move("a", "d2", on(0, 11));
        expect(s.at("a")).toEqual(["d2", "11 11:00", "11 12:30", 24, [["t1", 16], ["t2", 8]], [["t2", "11 14:00"]]]);
        s.commands("ins").move("a", "d2", on(0, 14));
        expect(s.at("a")).toEqual(["d2", "11 14:00", "11 15:30", 24, [["t1", 16], ["t2", 8]], []]);
    });
});

describe("a booking cut in two (#2095)", () => {
    test("one step: what is before the cut keeps the key, what is after is a new booking of the request, its allocations in proportion", () => {
        const s = session({ ins: [["a", LOAD]] });
        expect(s.commands("ins").divide("a", on(0, 10, 30), 8)).toBe(true);
        expect([s.at("a"), s.at("new-1"), s.steps]).toEqual([["d1", "11 09:30", "11 10:30", 16, [["t2", 16]], []], ["d1", "11 10:30", "11 11:00", 8, [["t2", 8]], []], ["Divide"]]);
    });

    test("one on two resources: both parts stay wholly allocated, the last taking what is left; a later landing stays, one the cut has passed is the new start", () => {
        const s = session({ ins: [["a", SHARED]] });
        s.commands("ins").divide("a", on(0, 10), 9);
        expect([s.at("a"), s.at("new-1")]).toEqual([["d1", "11 09:30", "11 10:00", 15, [["t1", 10], ["t2", 5]], [["t2", "11 14:00"]]], ["d1", "11 10:00", "11 11:00", 9, [["t1", 6], ["t2", 3]], [["t2", "11 14:00"]]]]);
        const early = session({ ins: [["a", landing(LOAD, [["t2", on(0, 10)]])]] });
        early.commands("ins").divide("a", on(0, 10, 30), 8);
        expect([early.at("a")![5], early.at("new-1")![5]]).toEqual([[["t2", "11 10:00"]], []]);
    });

    test("what is unallocated is shared out with it; whole quantities stay whole, and others are cut as they are", () => {
        const parts = (allocations: [string, number][], quantity: number, goes: number) => { const cut = divideAllocations(booking("D", quantity, allocations), goes); return [[...cut.stays], [...cut.goes]]; };
        expect(parts([["t1", 12]], 24, 8)).toEqual([[["t1", 8]], [["t1", 4]]]);
        expect(parts([["t1", 5], ["t2", 5]], 10, 3)).toEqual([[["t1", 3], ["t2", 4]], [["t1", 2], ["t2", 1]]]);
        expect(parts([["t1", 2.5]], 2.5, 0.5)).toEqual([[["t1", 2]], [["t1", 0.5]]]);
        // An allocation all of which goes stays with neither at nothing.
        expect(parts([["t1", 1], ["t2", 1]], 2, 1)).toEqual([[["t2", 1]], [["t1", 1]]]);
    });

    test("refused at its start, at its end, of nothing, of all of it, and of a locked booking", () => {
        const s = session({ ins: [["a", LOAD]] }), c = s.commands("ins");
        expect([c.divide("a", on(0, 9, 30), 8), c.divide("a", on(0, 11), 8), c.divide("a", on(0, 10), 0), c.divide("a", on(0, 10), 24)]).toEqual([false, false, false, false]);
        expect(session({ ins: [["a", LOAD]] }, { locked: ["a"] }).commands("ins").divide("a", on(0, 10), 8)).toBe(false);
        expect(s.steps).toEqual([]);
    });

    test("a revert puts it back whole and takes off what was cut from it, in one step; reverting the part alone leaves the first as it is", () => {
        const s = session({ ins: [["a", LOAD]] });
        s.commands("ins").divide("a", on(0, 10, 30), 8);
        s.commands("ins").divide("a", on(0, 10), 5);
        expect(s.keys()).toEqual(["a", "new-1", "new-2"]);
        s.commands("ins").revert("a");
        expect([s.keys(), s.at("a"), s.steps]).toEqual([["a"], ["d1", "11 09:30", "11 11:00", 24, [["t2", 24]], []], ["Divide", "Divide", "Revert"]]);
        s.commands("ins").divide("a", on(0, 10, 30), 8);
        s.commands("ins").revert("new-3");
        expect([s.keys(), s.at("a")![3]]).toEqual([["a"], 16]);
    });

    test("a revert takes off no booking of another request, nor one the record holds", () => {
        const s = session({ ins: [["a", LOAD], ["b", loadOf("d2", on(0, 13), 60, "D-1", [["t1", 6]])]] });
        s.commands("ins").book("D-3", "d2", on(0, 9), undefined);
        s.commands("ins").divide("a", on(0, 10, 30), 8);
        s.commands("ins").revert("a");
        expect(s.keys()).toEqual(["a", "b", "new-1"]);
    });
});

describe("how many bins a booking takes (#2095)", () => {
    test("more or fewer from its start, one step; its quantity and its allocations as they were", () => {
        const s = session({ ins: [["a", LOAD]] });
        expect([s.commands("ins").resize("a", 5), s.at("a"), s.steps.length]).toEqual([true, ["d1", "11 09:30", "11 12:00", 24, [["t2", 24]], []], 1]);
        expect([s.commands("ins").resize("a", 1), s.at("a")![2]]).toEqual([true, "11 10:00"]);
    });

    test("refused where its lane is not free for all of them, saying who has it; and for none, half a one, and as many as it has", () => {
        const s = session({ ins: [["a", LOAD], ["b", loadOf("d1", on(0, 12), 60, "D-3", [])]] }), c = s.commands("ins");
        expect([c.resize("a", 5), c.resize("a", 6), c.resize("a", 0), c.resize("a", 1.5), c.resize("a", 3)]).toEqual([true, false, false, false, false]);
        expect([s.steps.length, s.said]).toEqual([1, ["D-3 is there until 13:00"]]);
    });

    test("no gesture on a day closed to edits, nor onto one: each booking is held to its own day (#2095)", () => {
        const wednesday = (at: Date) => at.getTime() < on(1).getTime(), s = session({ ins: [["a", LOAD], ["b", loadOf("d1", on(1, 9), 60, "D-3", [["t1", 9]])]] }, { open: wednesday }), c = s.commands("ins");
        expect([c.canEdit("a"), c.canEdit("b"), c.move("a", "d1", on(1, 12)), c.resize("b", 1), c.land("b", "t1", on(1, 12)), c.divide("b", on(1, 9, 30), 4)]).toEqual([true, false, false, false, false, false]);
        expect(s.steps).toEqual([]);
    });
});
