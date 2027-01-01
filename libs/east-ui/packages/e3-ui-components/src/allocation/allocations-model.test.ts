/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the board's modules load east-ui-components' entry, which needs one as it loads.
 *
 * What the Inspector of the board says of an allocation (#2095): its card, every sentence an amount is refused in,
 * when it may land, what its choosers ask and offer, a resource's day, and how `Divide…` shares a booking — over the stock
 * e3-ui works out.
 */
import { describe, expect, test } from "vitest";
import { DateTimeType, SortedMap, compareFor, none, some, toEastTypeValue, variant } from "@elaraai/east";
import type { ChooserSection } from "@elaraai/east-ui-components/internal";
import { Ruled, ruled } from "../shared/functions.test-utils.js";
import {
    acrossHelp, acrossLengthHelp, acrossSteps, allocationCard, amountOver, amountRange, amountRefusal, bookingLine, bookingPlacements, bookingSections, bookingsToMove, canDivide, dayStats, divideBounds, divideCut, divideEdges, divideHelp, divideRest, landingChoices, landingNeeds,
    lengthHelp, lengthLabel, mostBins, mostOf, movedOf, movesToday, panelIssueGroups, panelStatus, quantityBounds, resourcePlacements, resourceSections, resourceStats, spanText, startHelp, startSteps, type DivideKind,
} from "./allocations-model.js";
import { DAY, booking, fits, landing, on, refuses, world, type Rows, type WorldOptions } from "./allocations.test-utils.js";
import { allocationDomain, parseDay, type Booking, type Issue } from "./model.js";
import type { BoardIssue, KindBoard } from "./panels-board.js";

const HALF = 30 * 60_000, HOUR = 60 * 60_000;
/** The plan day, a day in view; and a kind of half-hour bins, with no amount in each. */
const TUESDAY = { period: "day", day: DAY } as const, HALVES = { value: { booking: { amounts: false } }, bin: HALF, across: false } as unknown as DivideKind;
/** A board over some bookings. */
const over = (plan: Rows, options: Omit<WorldOptions, "plan"> = {}) => world({ plan, ...options });
/** A card of a booking of `over`'s. */
const card = (made: ReturnType<typeof world>, slot: "ins" | "outs", id: string, resource: string, day = DAY) =>
    allocationCard({ kind: made[slot], holder: made.holder, id, booking: made[slot].plan.bookings.get(id)!, resource, day });
/** A Chooser's sections as text: each option its label, its state, its line and its end. */
const said = (sections: readonly ChooserSection[]) => sections.map(({ label, options }) => [label, ...options.map(o => [o.label, o.state, o.line, ...(o.range === undefined ? [] : [o.range])].join(" | "))]);

describe("an allocation's card", () => {
    test("one that lands: what its resource then has of its most, and its meter what else is there, then its own", () => {
        expect(card(over({ ins: [["a", booking("d1", on(0, 9, 30), 90, "D-1", [["t2", 24]])]] }), "ins", "a", "t2")).toEqual({
            there: undefined, figure: { text: "34 of 60 t", tone: undefined, quiet: false }, meter: { rest: 16.7, own: 40, danger: false, says: "Rack B then has 34 t, 24 of them from D-1, and takes up to 60" },
        });
    });
    test("over its most, as it lands or later that day: by how much", () => {
        const alone = card(over({ ins: [["a", booking("d1", on(0, 9), 30, "D-3", [["t3", 8]])]] }), "ins", "a", "t3");
        expect([alone.figure, alone.meter?.rest, alone.meter?.own, alone.meter?.danger]).toEqual([{ text: "over max by 3 t", tone: "danger", quiet: false }, 75, 25, true]);
        const made = over({ ins: [["a", booking("d1", on(0, 9), 30, "D-3", [["t3", 3]])], ["b", booking("d2", on(0, 15), 30, "D-4", [["t3", 9]])]] });
        expect([card(made, "ins", "a", "t3").figure.text, card(made, "ins", "b", "t3").figure.text]).toEqual(["over max by 7 t", "over max by 7 t"]);
        // Drawn down before the next lands, it is in no trouble; nor is it for what lands the day after.
        const eased = over({ ins: [["a", booking("d1", on(0, 9), 30, "D-3", [["t3", 3]])], ["b", booking("d2", on(1, 9), 30, "D-4", [["t3", 9]])]] });
        expect(card(eased, "ins", "a", "t3").figure.text).toBe("18 of 20 t");
    });
    test("one that is drawn: what is there, and what it leaves", () => {
        const made = over({ ins: [["a", booking("d1", on(0, 9, 30), 90, "D-1", [["t2", 24]])]], outs: [["x", booking("g1", on(0, 12), 120, "P-1", [["t2", 12]])]] });
        expect(card(made, "outs", "x", "t2")).toEqual({
            there: { text: "34 t there at 12:00", tone: undefined, quiet: false }, figure: { text: "leaves 22 t", tone: undefined, quiet: false },
            meter: { rest: 36.7, own: 20, danger: false, says: "Rack B has 34 t at 12:00, and P-1 takes 12" },
        });
    });
    test("a draw that finds too little, and one that finds nothing", () => {
        const some = card(over({ ins: [["a", booking("d1", on(0, 9), 30, "D-3", [["t1", 8]])]], outs: [["x", booking("g1", on(0, 12), 60, "P-1", [["t1", 30]])]] }), "outs", "x", "t1");
        expect([some.there, some.figure]).toEqual([{ text: "Only 8 t there at 12:00", tone: "danger", quiet: false }, { text: "22 t short", tone: "danger", quiet: false }]);
        expect([some.meter?.rest, some.meter?.own, some.meter?.danger]).toEqual([0, 20, true]);
        const nothing = card(over({ outs: [["x", booking("g1", on(0, 12), 60, "P-1", [["t1", 12]])]] }), "outs", "x", "t1");
        expect([nothing.there?.text, nothing.figure.text]).toEqual(["Nothing there at 12:00", "12 t short"]);
    });
    test("an allocation of nothing finds what stands there, and one landing on a day not read says so", () => {
        expect(card(over({ ins: [["a", booking("d1", on(0, 9), 30, "D-1", [["t2", 0]], 24)]] }), "ins", "a", "t2").figure.text).toBe("10 of 60 t");
        const later = card(over({ ins: [["a", landing(booking("d1", on(0, 9), 30, "D-1", [["t2", 24]]), [["t2", on(1)]])]] }), "ins", "a", "t2");
        expect(later).toEqual({ there: undefined, figure: { text: "not in view", tone: undefined, quiet: true }, meter: undefined });
    });
    test("where the resources keep no stock, the day's load", () => {
        const made = over({ ins: [["a", booking("d1", on(0, 9), 30, "D-1", [["t1", 24]])], ["b", booking("d2", on(0, 11), 30, "D-3", [["t1", 12]])]] }, { stocked: false });
        expect([card(made, "ins", "a", "t1").figure.text, card(made, "ins", "a", "t1").meter?.rest, card(made, "ins", "a", "t1").meter?.own]).toEqual(["36 of 40 t", 30, 60]);
    });
});

describe("why an amount is not taken", () => {
    const rack = { one: "Rack", other: "Racks", article: "a" };
    const refusal = (of: Booking, amount: number) => amountRefusal({ booking: of, resource: "t1", amount, code: "D-1", noun: rack, unit: "t" });
    test("more than its own and what is unallocated", () => {
        const partly = booking("d1", on(0, 9), 30, "D-1", [["t1", 16]], 24);
        expect(mostOf(partly, "t1")).toBe(24);
        expect([refusal(partly, 25), refusal(partly, 24), refusal(partly, 0)]).toEqual(["At most 24 t: the 16 here and 8 unallocated.", undefined, undefined]);
    });
    test("more than its own, where the others have the rest", () => {
        const split = booking("d1", on(0, 9), 30, "D-1", [["t1", 16], ["t2", 8]]);
        expect([refusal(split, 17), refusal(split, 16)]).toEqual(["At most 16 t. The other racks have the rest.", undefined]);
    });
    test("more than the whole booking; and less than nothing", () => {
        const whole = booking("d1", on(0, 9), 30, "D-1", [["t1", 24]]);
        expect([refusal(whole, 30), refusal(whole, -1)]).toEqual(["At most 24 t, all of D-1.", "At least 0 t."]);
    });
});

describe("when an allocation may land", () => {
    const ins = [["a", booking("d1", on(0, 9, 30), 90, "D-1", [["t1", 24]])]] as const;
    const needs = (made: ReturnType<typeof world>, at: Date) => landingNeeds({ kind: made.ins, holder: made.holder, id: "a", booking: made.ins.plan.bookings.get("a")!, resource: "t1", at });
    const choices = (made: ReturnType<typeof world>, period: "day" | "week" | "month" = "day", day = DAY) =>
        landingChoices({ kind: made.ins, holder: made.holder, id: "a", booking: made.ins.plan.bookings.get("a")!, resource: "t1", day, period });

    test("a draw it would leave short, and does not now: whose, and when", () => {
        const made = over({ ins, outs: [["x", booking("g1", on(0, 12), 60, "P-1", [["t1", 12]])], ["y", booking("g1", on(0, 16), 60, "P-2", [["t1", 7]])]] });
        expect(needs(made, on(0, 14))).toEqual({ label: "P-1", at: on(0, 12) });
        // What lands as a draw is made is there for it.
        expect([needs(made, on(0, 12)), needs(made, on(0, 9, 30))]).toEqual([undefined, undefined]);
    });
    test("not a draw that is short already, nor one its landing never fed; but the next one it would", () => {
        const made = over({ ins, outs: [["x", booking("g1", on(0, 8), 60, "P-1", [["t1", 5]])], ["y", booking("g1", on(0, 13), 60, "P-2", [["t1", 7]])]] });
        expect(needs(made, on(0, 11))).toBeUndefined();
        expect(needs(made, on(0, 14))).toEqual({ label: "P-2", at: on(0, 13) });
    });
    test("a draw on a day between: every day it would be late for", () => {
        const made = over({ ins, outs: [["x", booking("g1", on(1, 8), 60, "P-1", [["t1", 12]])]] });
        expect([needs(made, on(1)), needs(made, on(3))]).toEqual([undefined, { label: "P-1", at: on(1, 8) }]);
    });
    test("a day: as its booking starts, then the bins after it, each how much later; the bin it is in is current", () => {
        const made = over({ ins, outs: [["x", booking("g1", on(0, 15), 60, "P-1", [["t1", 12]])]] });
        expect(said(choices(made))).toEqual([["Tue 11 · 4 h bins", "06:00–10:00 | current | it arrives 09:30", "10:00–14:00 | enabled | 4 h later", "14:00–18:00 | enabled | 8 h later", "18:00–22:00 | refused | P-1 needs it at 15:00"]]);
        expect(choices(made)[0]!.options.map(({ key }) => { const at = parseDay(key); return at.success ? at.value : undefined; })).toEqual([on(0, 9, 30), on(0, 10), on(0, 14), on(0, 18)]);
    });
    test("one set to land later is current there, whoever it leaves short", () => {
        const made = over({ ins: [["a", landing(ins[0][1], [["t1", on(0, 14)]])]], outs: [["x", booking("g1", on(0, 12), 60, "P-1", [["t1", 12]])]] });
        expect(said(choices(made))[0]!.slice(1)).toEqual(["06:00–10:00 | enabled | it arrives 09:30", "10:00–14:00 | enabled | 4 h later", "14:00–18:00 | current | 8 h later", "18:00–22:00 | enabled | 12 h later"]);
    });
    test("a booking before the hours the panel draws lands as it starts; one that lands another day says that day", () => {
        const early = over({ ins: [["a", booking("d1", on(0, 5), 60, "D-1", [["t1", 24]])]] });
        expect(said(choices(early))[0]!.slice(1, 3)).toEqual(["05:00 | current | it arrives 05:00", "06:00–10:00 | enabled | 1 h later"]);
        const late = over({ ins: [["a", landing(ins[0][1], [["t1", on(2)]])]] });
        expect(said(choices(late))[0]!.at(-1)).toBe("Thu 13 | current | current");
    });
    test("a week, a month, or a booking of another day: its day, then up to six days later; the day it is needed on is said", () => {
        const made = over({ ins, outs: [["x", booking("g1", on(2, 12), 60, "P-1", [["t1", 12]])]] }, { period: "week" });
        const week = ["Tue 11 | current | it arrives 09:30", "Wed 12 | enabled | 1 day later", "Thu 13 | enabled | 2 days later", "Fri 14 | refused | P-1 needs it on Thu 13", "Sat 15 | refused | P-1 needs it on Thu 13",
            "Sun 16 | refused | P-1 needs it on Thu 13", "Mon 17 | refused | P-1 needs it on Thu 13"];
        expect(said(choices(made, "week"))).toEqual([["Days", ...week]]);
        expect(said(choices(made, "month"))).toEqual([["Days", ...week]]);
        expect(said(choices(made, "day", on(1)))).toEqual([["Days", ...week]]);
    });
});

describe("a resource's Chooser", () => {
    const split = booking("d1", on(0, 9, 30), 90, "D-1", [["t2", 16]], 24);
    const ask = (made: ReturnType<typeof world>, slot: "ins" | "outs", id: string, from: string | undefined) => {
        const kind = made[slot], of = kind.plan.bookings.get(id)!, moved = movedOf(of, from)!, placements = resourcePlacements({ kind, holder: made.holder, id, booking: of, moved });
        return { moved, placements, sections: said(resourceSections({ kind, holder: made.holder, moved, placements, reply: kind.fit.reply(placements), day: DAY })) };
    };
    test("what moves: an allocation, which keeps its landing, or what is unallocated, as the booking starts", () => {
        const late = landing(split, [["t2", on(0, 14)]]);
        expect(movedOf(late, "t2")).toEqual({ from: "t2", quantity: 16, at: on(0, 14) });
        expect(movedOf(late, undefined)).toEqual({ from: undefined, quantity: 8, at: on(0, 9, 30) });
        expect([movedOf(late, "t1"), movedOf(booking("d1", on(0, 9), 30, "D-1", [["t1", 24]]), undefined)]).toEqual([undefined, undefined]);
        expect(movedOf(booking("d1", on(0, 9), 30, "D-1", [], 24), undefined)).toEqual({ from: undefined, quantity: 24, at: on(0, 9) });
    });
    test("every resource it is not on is asked; the one it is on first, then those that fit, best first, then those that do not, each in the fit's words", () => {
        const made = over({ ins: [["a", booking("d1", on(0, 9, 30), 90, "D-1", [["t2", 24]])]] }, { judge: ({ resource }) => resource === "t1" ? fits(5, "has 0 t at 09:30") : refuses("over max by 19 t") });
        const { placements, sections } = ask(made, "ins", "a", "t2");
        expect(placements).toEqual(["t1", "t3"].map(resource => ({ booking: "a", request: "D-1", label: "D-1", resource, quantity: 24, at: on(0, 9, 30), from: "t2" })));
        expect(sections).toEqual([["Current", "Rack B | current | current | 24 t"], ["Racks that fit", "Rack A | enabled | has 0 t at 09:30 | max 40 t"], ["Doesn’t fit", "Rack C | refused | over max by 19 t | max 20 t"]]);
    });
    test("ranked by score, a warning said; one the fit gives no verdict for, and one the narrowing hides, are not offered", () => {
        const plan = { ins: [["a", booking("d1", on(0, 9), 30, "D-1", [], 9)]] } as const;
        const judge = ({ resource }: { resource: string }) => resource === "t1" ? fits(1, "low") : resource === "t2" ? variant("fits", { score: 7, why: "best", warn: some("tight") }) as never : undefined;
        expect(ask(over(plan, { judge }), "ins", "a", undefined).sections).toEqual([["Racks that fit", "Rack B | enabled | best · tight | max 60 t", "Rack A | enabled | low | max 40 t"]]);
        expect(ask(over(plan, { judge, shows: ["t1"] }), "ins", "a", undefined).sections).toEqual([["Racks that fit", "Rack A | enabled | low | max 40 t"]]);
    });
    test("for a draw, an option's end is what is there then", () => {
        const made = over({ ins: [["a", booking("d1", on(0, 9), 30, "D-1", [["t2", 24]])]], outs: [["x", booking("g1", on(0, 12), 60, "P-1", [["t3", 12]])]] }, { judge: () => fits(1, "enough") });
        expect(ask(made, "outs", "x", "t3").sections).toEqual([["Current", "Rack C | current | current | 12 t"], ["Racks that fit", "Rack A | enabled | enough | 0 t", "Rack B | enabled | enough | 34 t"]]);
    });
    test("while the answer is on its way, and where none is coming, nothing can be chosen", () => {
        const plan = { ins: [["a", booking("d1", on(0, 9), 30, "D-1", [], 9)]] } as const;
        expect(ask(over(plan, { reply: { state: "pending" } }), "ins", "a", undefined).sections[0]!.slice(1)).toEqual(["Rack A | disabled | checking fits… | max 40 t", "Rack B | disabled | checking fits… | max 60 t", "Rack C | disabled | checking fits… | max 20 t"]);
        expect(ask(over(plan, { reply: { state: "unavailable", why: "it timed out" } }), "ins", "a", undefined).sections[0]![1]).toMatch(/^Rack A \| disabled \| fits unavailable · it timed out/);
    });
});

describe("a resource's bookings", () => {
    const plan = {
        ins: [["on", booking("d1", on(0, 8), 30, "D-9", [["t1", 5]])], ["loose", booking("d1", on(0, 9), 30, "D-1", [["t2", 16]], 24)], ["whole", landing(booking("d1", on(0, 10), 30, "D-3", [["t2", 9], ["t3", 3]]), [["t2", on(0, 14)]])],
            ["kept", booking("d1", on(0, 11), 30, undefined, [["t2", 0]])], ["next", booking("d1", on(1, 9), 30, "D-2", [["t2", 6]])]],
        outs: [["x", booking("g1", on(0, 12), 60, "P-1", [["t2", 12]])]],
    } as const satisfies Rows;
    test("those of the day that it may take: what is unallocated of each, else its largest allocation, which keeps its landing", () => {
        const { ins } = over(plan), moves = bookingsToMove(ins, "t1");
        expect(moves.map(({ id, moved }) => [id, moved])).toEqual([["loose", { quantity: 8, from: undefined, at: on(0, 9) }], ["whole", { quantity: 9, from: "t2", at: on(0, 14) }]]);
        expect(bookingPlacements(ins, "t1", moves)[1]).toEqual({ booking: "whole", request: "D-3", label: "D-3", resource: "t1", quantity: 9, at: on(0, 14), from: "t2" });
    });
    test("in their sections, a locked one saying why; what lands moves, what is drawn draws from here instead", () => {
        const made = over(plan, { judge: ({ booking: id }) => id === "whole" ? refuses("over max by 4 t") : fits(1, "fits") });
        const offered = (kind: KindBoard, resource: string, locked: (id: string) => string | undefined = () => undefined) => {
            const moves = bookingsToMove(kind, resource);
            return said(bookingSections({ kind, holder: made.holder, moves, reply: kind.fit.reply(bookingPlacements(kind, resource, moves)), locked }));
        };
        expect(offered(made.ins, "t1")).toEqual([["Unallocated", "D-1 | enabled | 8 t unallocated | 8 t"], ["Doesn’t fit", "D-3 | refused | over max by 4 t | 9 t"]]);
        expect(offered(made.ins, "t3")).toEqual([["Unallocated", "D-1 | enabled | 8 t unallocated | 8 t"], ["Move here", "D-9 | enabled | 5 t, now on Rack A | 5 t"]]);
        expect(offered(made.outs, "t1")).toEqual([["Draw from here instead", "P-1 | enabled | 12 t, now on Rack B | 12 t"]]);
        expect(offered(made.outs, "t1", () => "from the depot")).toEqual([["Draw from here instead", "P-1 | disabled | from the depot | 12 t"]]);
    });
    test("its day: what it has as it starts, what lands, what is drawn, and as it ends; moves in time order", () => {
        const made = over(plan), words = { name: "Stock", before: "On hand", in: "Lands", out: "Drawn", left: "Left" };
        expect(resourceStats(made.holder, made.kinds, "t2", words)).toEqual([
            { key: "before", label: "On hand", value: "10 t", sub: "at the day’s start" }, { key: "in", label: "Lands", value: "25 t", sub: "2 loads" },
            { key: "out", label: "Drawn", value: "12 t", sub: "1 pull" }, { key: "left", label: "Left", value: "23 t", sub: "at the day’s end" },
        ]);
        expect([movesToday(made.holder, "t2", "in").map(({ booking: id }) => id), movesToday(made.holder, "t2", "out").map(({ booking: id }) => id)]).toEqual([["loose", "whole"], ["x"]]);
        expect(resourceStats(over({ outs: [["x", booking("g1", on(0, 12), 60, "P-1", [["t1", 12]])]] }).holder, made.kinds, "t1", words).at(-1)?.value).toBe("−12 t");
        expect(resourceStats(over(plan, { stocked: false }).holder, made.kinds, "t2", words)).toEqual([]);
    });
    test("nothing selected: each kind's bookings, the resources in use, and what is not saved", () => {
        const same = over(plan), changed = over(plan, { held: { ins: [plan.ins[0], plan.ins[1], ["gone", booking("d2", on(0, 9), 30, "D-4", [])]], outs: plan.outs } });
        expect(dayStats(same.kinds, [same.holder], TUESDAY)).toEqual([
            { key: "ins", label: "Loads", value: "3", sub: "41 t" }, { key: "outs", label: "Pulls", value: "1", sub: "12 t" },
            { key: "racks", label: "Racks", value: "3 of 3", sub: "in use today" }, { key: "changes", label: "Changes", value: "0", sub: "all saved" },
        ]);
        // Three added, and one removed.
        expect(dayStats(changed.kinds, [changed.holder], TUESDAY).at(-1)).toEqual({ key: "changes", label: "Changes", value: "4", sub: "not saved", tone: "brand" });
    });
});

describe("a booking's own section", () => {
    const steps = (of: Booking, bin = HALF, offset = 0) => startSteps({ booking: of, bin, offset, hours: { from: 6, to: 15 } });
    test("its start steps a bin at a time, and stops where it would not all fit", () => {
        const of = booking("d1", on(0, 9, 30), 90, "D-1", []);
        expect(steps(of)).toEqual({ earlier: on(0, 9), later: on(0, 10), first: on(0, 6), last: on(0, 13, 30) });
        expect(startHelp(steps(of), HALF)).toBe("± 30 min · 06:00–13:30 on Tue 11");
        expect([steps(booking("d1", on(0, 6), 90, "D-1", [])).earlier, steps(booking("d1", on(0, 13, 30), 90, "D-1", [])).later]).toEqual([undefined, undefined]);
    });
    test("one between two bins steps onto each; one of no end from its own bin; one before the hours, or after them, back into them", () => {
        expect(steps(booking("d1", on(0, 9, 40), 60, "D-1", []))).toMatchObject({ earlier: on(0, 9, 30), later: on(0, 10) });
        expect(steps(booking("d1", on(0, 9, 32), undefined, "D-1", []))).toMatchObject({ earlier: on(0, 9), later: on(0, 10), last: on(0, 14, 30) });
        expect(steps(booking("d1", on(0, 4), 60, "D-1", []))).toMatchObject({ earlier: undefined, later: on(0, 6) });
        expect(steps(booking("d1", on(0, 18), 60, "D-1", []))).toMatchObject({ earlier: on(0, 14), later: undefined });
        expect(steps(booking("d1", on(0, 9, 15), 60, "D-1", []), HOUR, 15 * 60_000)).toMatchObject({ earlier: on(0, 8, 15), later: on(0, 10, 15), first: on(0, 6, 15) });
    });
    test("its length counts bins, or hours where a bin is one", () => {
        expect([lengthLabel(HALF), lengthLabel(HOUR), lengthHelp(3, HALF), lengthHelp(2, HOUR)]).toEqual(["Bins", "Hours", "1.5 h · 30 min a bin", "2 h · 1 h a bin"]);
    });
    test("its quantity holds what its allocations take, but one wholly on one resource; and the form's own bounds", () => {
        const value = (min?: number, max?: number) => ({ booking: { kind: { schedule: { quantity: some("tonnes") }, fields: [{ path: ["tonnes"], editor: variant("number", { min: min === undefined ? none : some(min), max: max === undefined ? none : some(max) }) }] } } }) as unknown as KindBoard["value"];
        const whole = booking("d1", on(0, 9), 30, "D-1", [["t1", 24]]), split = booking("d1", on(0, 9), 30, "D-1", [["t1", 10], ["t2", 6]], 20);
        expect(quantityBounds(value(), whole)).toEqual({ taken: 0, least: 0, most: undefined });
        expect(quantityBounds(value(2, 40), whole)).toEqual({ taken: 0, least: 2, most: 40 });
        expect(quantityBounds(value(2, 40), split)).toEqual({ taken: 16, least: 16, most: 40 });
        expect(quantityBounds(value(undefined, 12), split)).toEqual({ taken: 16, least: 12, most: 12 });
    });
    test("its line: what its request says, how long, and its way", () => {
        const made = over({ ins: [["a", booking("d1", on(0, 9, 30), 90, "D-1", [["t1", 8], ["t2", 16]])], ["b", booking("d2", on(0, 9), undefined, "D-3", [], 12)]], outs: [["x", booking("g1", on(0, 12), 120, "P-1", [["t2", 12]])]] });
        const line = (slot: "ins" | "outs", id: string) => bookingLine(made[slot], made.holder, made[slot].plan.bookings.get(id)!);
        expect([line("ins", "a"), line("ins", "b"), line("outs", "x")]).toEqual(["Bulk · 1.5 h · Dock 1 to Rack A, Rack B", "Bulk · 09:00 · Dock 2", "Bulk · 2 h · Rack B to Gate 1"]);
    });
    test("its status: today's words, and Check with one of its allocations in trouble", () => {
        const { ins } = over({ ins: [["a", booking("d1", on(0, 9), 30, "D-1", [["t1", 24]])]] }), of = ins.plan.bookings.get("a")!, same = ins.domain.sameBooking, nouns = ins.value.labels;
        expect([panelStatus(of, of, same, nouns, false).word, panelStatus(of, of, same, nouns, true).word, panelStatus(of, undefined, same, nouns, true).word]).toEqual(["Committed", "Check", "Added · unsaved"]);
        const moved = { ...of, at: on(0, 10) };
        expect(panelStatus(moved, of, same, nouns, true).word).toBe("Moved · unsaved");
    });
    test("its status with another function in its row, and with the same one made again (#2165)", () => {
        const { sameBooking } = allocationDomain(toEastTypeValue(Ruled)), nouns = over({ ins: [] }).ins.value.labels;
        const of = (n: bigint): Booking => ({ ...booking("d1", on(0, 9), 30, "D-1", [["t1", 24]]), row: ruled(n) });
        expect([panelStatus(of(2n), of(1n), sameBooking, nouns, false).word, panelStatus(of(1n), of(1n), sameBooking, nouns, false).word]).toEqual(["Edited · unsaved", "Committed"]);
    });
});

describe("Divide…", () => {
    test("cuts after just over half its bins, the part after taking its share of them", () => {
        const three = booking("d1", on(0, 9, 30), 90, "D-1", [["t1", 24]]);
        expect(divideCut(HALVES, three)).toEqual({ after: 2, at: on(0, 10, 30), quantity: 8 });
        expect(divideCut(HALVES, three, 1)).toEqual({ after: 1, at: on(0, 10), quantity: 16 });
        expect(divideCut(HALVES, booking("d1", on(0, 9), 60, "D-1", [["t1", 9]]))).toEqual({ after: 1, at: on(0, 9, 30), quantity: 5 });
        expect(divideCut(HALVES, booking("d1", on(0, 9), 150, "D-1", [], 24))).toEqual({ after: 3, at: on(0, 10, 30), quantity: 10 });
    });
    test("never past an end, and never all of it or none", () => {
        const three = booking("d1", on(0, 9, 30), 90, "D-1", [["t1", 2]]);
        expect([divideCut(HALVES, three, 0).after, divideCut(HALVES, three, 9).after]).toEqual([1, 2]);
        expect([divideCut(HALVES, three, 1).quantity, divideCut(HALVES, three, 2).quantity]).toEqual([1, 1]);
        expect([divideBounds(24), divideBounds(2), divideBounds(1)]).toEqual([{ least: 1, most: 23 }, { least: 1, most: 1 }, { least: 0.5, most: 0.5 }]);
    });
    test("its help line, and what it leaves", () => {
        const two = booking("d1", on(0, 9, 30), 60, "D-1", [["t1", 24]]), four = booking("d1", on(0, 9, 30), 120, "D-1", [["t1", 24]]);
        expect([divideHelp(HALVES, two), divideHelp(HALVES, four)]).toEqual(["the one bin edge inside it", "± 30 min · 10:00–11:00"]);
        expect(divideRest(HALVES, two, { at: on(0, 10), quantity: 8 }, "t", { one: "Booking", other: "Bookings", article: "a" })).toBe("Leaves 16 t · 09:30–10:00 in this booking");
        expect([spanText(on(0, 22), on(1)), spanText(on(0, 22), on(1, 1))]).toEqual(["22:00–24:00", "22:00–01:00"]);
    });
    test("only a booking of a kind with an end, two bins long or more, with something booked", () => {
        const { ins } = over({ ins: [] }), instant = { bin: HALF, value: { ...ins.value, booking: { ...ins.value.booking, span: false } } };
        const long = booking("d1", on(0, 9), 60, "D-1", [], 24);
        expect([canDivide(ins, long), canDivide(ins, booking("d1", on(0, 9), 30, "D-1", [], 24)), canDivide(ins, booking("d1", on(0, 9), 60, undefined, [])), canDivide(ins, booking("d1", on(0, 9), 60, "D-1", [])), canDivide(instant, long)])
            .toEqual([true, false, false, false, false]);
    });
});

test("the issues' groups: what a resource lacks has one, and two bookings over one another in a lane one of their own", () => {
    const issue = (kind: "short" | "overlap" | "unlinked", resource: string | undefined, title: string): BoardIssue => ({ kind: "ins", issue: {
        kind: variant(kind, null), tone: variant(kind === "short" ? "danger" : "warning", null), title, detail: "", booking: some("a"), resource: resource === undefined ? none : some(resource), flag: none, fix: none,
    } as unknown as Issue });
    const all = [issue("short", "t1", "Rack A"), issue("overlap", undefined, "D-3"), issue("overlap", "t2", "Rack B"), issue("unlinked", undefined, "D-4")];
    expect(panelIssueGroups(all).map(({ key, label, tone, issues }) => [key, label, tone, issues.map(({ issue: { title } }) => title)])).toEqual([
        ["unlinked", "Not linked", "warning", ["D-4"]], ["overlap", "Overlaps the next job", "warning", ["Rack B"]], ["lane", "Overlapping", "warning", ["D-3"]], ["short", "Not enough there", "danger", ["Rack A"]],
    ]);
    expect(panelIssueGroups([])).toEqual([]);
});

describe("a booking of a panel run across, an amount in each bin", () => {
    const DAY_MS = 86_400_000, WINDOWS = { value: { booking: { amounts: true, kind: { schedule: { quantity: none }, fields: [] } } }, bin: DAY_MS, across: true } as unknown as DivideKind & Pick<KindBoard, "value" | "context">;
    const WEEK = { from: on(-1), to: on(6) };
    /** A window over whole days, the plan day the first unless said, with an amount in each. */
    const window = (amounts: readonly number[], quantity = amounts.reduce((n, amount) => n + amount, 0), from = 0): Booking => ({ ...booking("t1", on(from), amounts.length * 1440, "D-1", [], quantity),
        amounts: new SortedMap<Date, number>(amounts.map((amount, i): [Date, number] => [on(from + i), amount]), compareFor(DateTimeType)) });
    const noun = { one: "Window", other: "Windows", article: "a" };

    test("a bin's field: what it takes, and why it takes no more", () => {
        expect([amountRange(160, 10, "t"), amountRange(12, 1, "pal")]).toEqual(["0–160 t · step 10", "0–12 pal"]);
        expect([amountOver(120, 100, 300, "t"), amountOver(100, 100, 300, "t"), amountOver(0, 100, 300, "t"), amountOver(-1, 100, 300, "t")]).toEqual(["At most 100 t: 300 t in all", undefined, undefined, "At least 0 t"]);
    });
    test("its start steps a bin at a time through the period", () => {
        expect(acrossSteps(window([1, 1]), DAY_MS, WEEK)).toEqual({ earlier: on(-1), later: on(1), first: on(-1), last: on(5) });
        expect([acrossSteps(window([1], 1, -1), DAY_MS, WEEK).earlier, acrossSteps(window([1], 1, 5), DAY_MS, WEEK).later]).toEqual([undefined, undefined]);
        expect([acrossHelp(DAY_MS, "week", DAY), acrossHelp(DAY_MS / 2, "week", DAY), acrossHelp(DAY_MS, "month", DAY)]).toEqual(["± 1 day · in W19", "± 12 h · in W19", "± 1 day · in May"]);
    });
    test("its length: as many bins as the period has, a week's at the least, or as many as it has", () => {
        expect([mostBins(window([1]), DAY_MS, 7), mostBins(window([1]), DAY_MS, 1), mostBins(window([1]), DAY_MS / 2, 14), mostBins(window(Array<number>(9).fill(1)), DAY_MS, 7)]).toEqual([7, 7, 14, 9]);
        expect([lengthLabel(DAY_MS), lengthLabel(DAY_MS / 2), acrossLengthHelp(7, DAY_MS, "QTY")]).toEqual(["Days", "Half days", "1–7 days · splits QTY again"]);
    });
    test("its quantity is held to none of its amounts: fewer are shared again", () => {
        expect(quantityBounds(WINDOWS.value, window([60, 40], 120))).toMatchObject({ taken: 0, least: 0 });
    });
    test("cut where there is something on both sides, with what is there", () => {
        const three = window([140, 80, 60], 300);
        expect([divideCut(WINDOWS, three), divideCut(WINDOWS, three, 1)]).toEqual([{ after: 2, at: on(2), quantity: 60 }, { after: 1, at: on(1), quantity: 140 }]);
        expect([divideEdges(WINDOWS, three), divideEdges(WINDOWS, window([50, 0, 0, 50])), divideEdges(WINDOWS, window([50, 50, 0])), divideEdges(WINDOWS, window([0, 0, 50]))]).toEqual([[1, 2], [1, 2, 3], [1], []]);
        // Asked past the last edge with something after it, the nearest that has.
        expect(divideCut(WINDOWS, window([50, 50, 0]), 2)).toEqual({ after: 1, at: on(1), quantity: 50 });
        const spans = { ...WINDOWS, value: { booking: { ...WINDOWS.value.booking, span: true } } } as unknown as DivideKind;
        expect([canDivide(spans, three), canDivide(spans, window([100, 0]))]).toEqual([true, false]);
    });
    test("its help line and what it leaves, by the day", () => {
        const three = window([140, 80, 60], 300, -1);
        expect([divideHelp(WINDOWS, three), divideHelp(WINDOWS, window([50, 50]))]).toEqual(["± 1 day · Tue 11–Wed 12", "the one place it can be cut"]);
        expect([divideRest(WINDOWS, three, { at: on(1), quantity: 60 }, "t", noun), divideRest(WINDOWS, three, { at: on(0), quantity: 140 }, "t", noun)]).toEqual(["Leaves 240 t · Mon 10–Tue 11 in this window", "Leaves 160 t · Mon 10 in this window"]);
    });
    test("its line, and the period's figures: a request in two bookings counted once", () => {
        const made = over({ ins: [["a", { ...window([8, 8]), lane: "d1" }], ["b", { ...window([8], 8, 3), lane: "d1" }]] }), across = { ...made.ins, across: true, bin: DAY_MS };
        expect(bookingLine(across, { byKey: new Map([["d1", { label: "Dock 1" }]]) } as never, made.ins.plan.bookings.get("a")!)).toBe("Bulk · 2 days · Dock 1");
        expect(dayStats([{ ...across, today: { plan: made.ins.plan, held: made.ins.held } }], [made.holder], { period: "week", day: DAY }).slice(0, 2)).toEqual([
            { key: "ins", label: "Loads", value: "1", sub: "24 t" }, { key: "racks", label: "Racks", value: "0 of 3", sub: "in use in W19" },
        ]);
    });
});
