/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the board's modules load east-ui-components' entry, which needs one as it loads.
 *
 * The drops of a board of panels (#2095): what each grip asks its kind's fit, and what every grip gets on every target — the
 * command it runs, or why it is refused, in the words the board says it.
 */
import { beforeEach, describe, expect, test, vi } from "vitest";
import { DateTimeType, SortedMap, StringType, compareFor, none, some, variant } from "@elaraai/east";
import type { Booking, Fit } from "./model.js";
import { DEFAULT_NOUNS } from "./nouns.js";
import type { Placement } from "./panel-fit.js";
import { askedOf, binsOfRequest, firstFree, panelGripCoord, panelGripKey, panelGripOf, panelLaneCoord, panelTargetKey, panelTargetOf, panelVerdict, type DragBoard, type PanelGrip, type PanelTarget } from "./panels-drag.js";
import type { HolderBoard, KindBoard } from "./panels-board.js";

const byString = compareFor(StringType), byDate = compareFor(DateTimeType), DAY = new Date("2027-05-11T00:00:00Z"), HALF = 30 * 60_000;
const at = (hour: number) => new Date(DAY.getTime() + hour * 3_600_000);
const booking = (lane: string, from: number, to: number | undefined, request: string | undefined, quantity: number, allocations: [string, number][] = [], lands: [string, Date][] = []): Booking => ({
    lane, at: at(from), end: to === undefined ? none : some(at(to)), request: request === undefined ? none : some(request), quantity, kind: none, hold: variant("days", 1),
    allocations: new SortedMap(allocations, byString), lands: new SortedMap(lands, byString), amounts: new SortedMap<Date, number>([], byDate), row: null,
}) as unknown as Booking;
const noun = (one: string, article = "a") => ({ one, other: `${one}s`, article });
const fits = (score: number, warn?: string): Fit => variant("fits", { score, why: `room for ${score}`, warn: warn === undefined ? none : some(warn) }) as Fit;
const no = (reason: string): Fit => variant("refused", { group: "Over max", reason, measure: none }) as unknown as Fit;

/** What a kind's fit answers, by resource; `undefined` while its answer is on its way. */
let answers: ReadonlyMap<string, Fit> | undefined;
let failed: string | undefined;
const locked = new Map<string, string>();
const kindOf = (slot: string, lanes: string, nouns: { lane: ReturnType<typeof noun>; booking: ReturnType<typeof noun> }, bookings: [string, Booking][], held: [string, Booking][] = bookings, span = true): KindBoard => {
    const commands = Object.fromEntries(["book", "move", "link", "restore", "restoreInto", "fill", "fillWith", "land"].map(name => [name, vi.fn(() => true)]));
    const plan = { bookings: new SortedMap(bookings, byString) };
    return {
        slot, lanes, source: `${slot}-requests`, holder: "shelves", flow: "in", bin: HALF, plan, held: { bookings: new SortedMap(held, byString) }, today: { plan, held: { bookings: new SortedMap(held, byString) } },
        lanesShown: { keys: none },
        context: { unit: "pal", resources: new SortedMap([], byString), requests: new SortedMap([["r1", { label: "D-1", quantity: 12 }], ["r2", { label: "D-2", quantity: 20 }], ["r9", { label: "D-9", quantity: 5 }]] as never, byString) },
        value: { lanes: [{ key: "1", label: "Bay 1", offset: variant("minutes", 0) }, { key: "2", label: "Bay 2", offset: variant("minutes", 0) }], booking: { span, landing: true }, stocks: none, durations: new Map([["r2", variant("minutes", 90)]]),
            labels: { ...DEFAULT_NOUNS, ...nouns, resource: noun("Shelf") } },
        commands: { ...commands, bookingLocked: (id: string) => locked.get(id) },
        fit: { ask: vi.fn(), reply: (placements: readonly Placement[]) => failed !== undefined ? { state: "unavailable", why: failed } : answers === undefined ? { state: "pending" } : { state: "judged", verdicts: placements.map(p => answers!.get(p.resource)) } },
    } as unknown as KindBoard;
};
let ins: KindBoard, outs: KindBoard, board: DragBoard;
beforeEach(() => {
    answers = new Map([["A", fits(9)], ["B", no("over max by 6 pal")], ["C", fits(3, "tight")]]);
    failed = undefined;
    locked.clear();
    ins = kindOf("ins", "bays", { lane: noun("Bay"), booking: noun("Delivery") }, [
        ["a", booking("1", 9.5, 11, "r1", 24, [["A", 16], ["B", 8]])], ["b", booking("2", 8, 9, "r2", 20)], ["r", booking("2", 12, 12.5, undefined, 0)]],
    [["a", booking("1", 9.5, 11, "r1", 24, [["A", 24]])], ["gone", booking("1", 7, 8, "r9", 5)]]);
    outs = kindOf("outs", "lines", { lane: noun("Line"), booking: noun("Run") }, [["x", booking("1", 10, 11, "r1", 6, [["A", 6]])]]);
    const resources = [["A", "S-A"], ["B", "S-B"], ["C", "S-C"]].map(([key, label]) => ({ key, label }));
    const holder = { slot: "shelves", noun: noun("Shelf"), resources, byKey: new Map(resources.map(r => [r.key, r])), moves: () => [], kinds: [ins, outs], bins: Array.from({ length: 6 }, (_, i) => ({ from: at(i * 4), to: at(i * 4 + 4) })) } as unknown as HolderBoard;
    board = { day: DAY, kinds: [ins, outs], kindOf: (slot: string) => [ins, outs].find(k => k.slot === slot), holderOf: (slot: string) => slot === "shelves" ? holder : undefined,
        payload: { stock: { in: "Lands" }, panels: [{ slot: "bays", hours: { from: 6, to: 15 } }, { slot: "lines", hours: { from: 6, to: 15 } }] } } as unknown as DragBoard;
});
const drop = (grip: PanelGrip, target: PanelTarget) => panelVerdict(board, askedOf(board, grip), grip, target);
const run = (grip: PanelGrip, target: PanelTarget) => { const verdict = drop(grip, target); expect(verdict).toMatchObject({ allowed: true, refusal: undefined }); return verdict.run!(); };
const why = (grip: PanelGrip, target: PanelTarget) => { const { allowed, caption, refusal } = drop(grip, target); expect(allowed).toBe(false); return [caption, refusal?.word, refusal?.text]; };
const shelf = (resource: string): PanelTarget => ({ type: "resource", slot: "shelves", resource });
const bin = (lane: string, hour: number, kind = "ins"): PanelTarget => ({ type: "lane", kind, lane, at: at(hour) });
const on = (id: string, kind = "ins"): PanelTarget => ({ type: "booking", kind, booking: id });
const body: PanelGrip = { type: "body", kind: "ins", booking: "a" }, port: PanelGrip = { type: "port", kind: "ins", booking: "b" }, link: PanelGrip = { type: "link", kind: "ins", booking: "a", resource: "A" };
const land: PanelGrip = { type: "land", kind: "ins", booking: "a", resource: "A" }, request: PanelGrip = { type: "request", kind: "ins", request: "r2" }, removed: PanelGrip = { type: "removed", kind: "ins", booking: "gone" };
const resource: PanelGrip = { type: "resource", slot: "shelves", resource: "C" };

test("a grip and a target are read back from their text, whatever their keys hold; no other text is one", () => {
    const odd = 'a|"b"\n,c';
    for (const grip of [body, port, link, land, request, removed, resource, { ...link, booking: odd, resource: odd }]) expect(panelGripOf(panelGripKey(grip))).toEqual(grip);
    for (const target of [bin("1", 9.5), on(odd), shelf(odd), { type: "bin", slot: "shelves", resource: "A", at: at(4) } as const]) expect(panelTargetOf(panelTargetKey(target))).toEqual(target);
    expect([panelGripOf("body"), panelGripOf('["body"]'), panelGripOf('["link", "ins", "a"]'), panelGripOf('["else", "a", "b"]'), panelTargetOf('["lane", "ins", "1", "noon"]')]).toEqual([undefined, undefined, undefined, undefined, undefined]);
});

describe("what each fit is asked", () => {
    test("a request on every resource, at the first bin with room for it; a card or a landing nothing", () => {
        const [asked, ...rest] = askedOf(board, request);
        expect(rest).toEqual([]);
        // An hour and a half fits Bay 1 from 06:00.
        expect(asked!.placements.map(p => [p.request, p.resource, p.quantity, p.at])).toEqual([["r2", "A", 20, at(6)], ["r2", "B", 20, at(6)], ["r2", "C", 20, at(6)]]);
        expect([askedOf(board, body), askedOf(board, land)]).toEqual([[], []]);
        expect(askedOf(board, { ...request, request: "nobody" })).toEqual([]);
    });
    test("a link's quantity, off what it is on, on each resource its booking is not on, when it lands there", () => {
        expect(askedOf(board, link)[0]!.placements).toMatchObject([{ booking: "a", resource: "C", quantity: 16, from: "A", at: at(9.5) }]);
        expect(askedOf(board, port)[0]!.placements.map(p => [p.resource, p.quantity, p.from])).toEqual([["A", 20, undefined], ["B", 20, undefined], ["C", 20, undefined]]);
    });
    test("a resource asks each kind that books it, for each booking of the day not on it, and none for one of no request", () => {
        expect(askedOf(board, resource).map(({ kind, placements }) => [kind.slot, placements.map(p => p.booking)])).toEqual([["ins", ["a", "b"]], ["outs", ["x"]]]);
    });
});

describe("onto a resource", () => {
    test("a connector or a link allocates there by the fit's verdict, a warning said", () => {
        expect(drop(port, shelf("A"))).toMatchObject({ caption: "to S-A", warn: false, reason: "room for 9" });
        run(port, shelf("A"));
        expect(ins.commands.link).toHaveBeenCalledWith("b", "A", undefined);
        expect(drop(link, shelf("C"))).toMatchObject({ caption: "to S-C · tight", warn: true });
        run(link, shelf("C"));
        expect(ins.commands.link).toHaveBeenCalledWith("a", "C", "A");
        expect(run(link, shelf("B"))).toBe(false);
        expect(why(port, shelf("B"))).toEqual(["over max by 6 pal", "Not allocated", "D-2 can’t go into S-B: over max by 6 pal."]);
    });
    test("a request, or a booking removed, books the first bin with room and allocates there", () => {
        expect(drop(request, shelf("A")).caption).toBe("to S-A · Bay 1 06:00");
        run(request, shelf("A"));
        expect(ins.commands.book).toHaveBeenCalledWith("r2", "1", at(6), "A");
        run(removed, shelf("A"));
        expect(ins.commands.restore).toHaveBeenCalledWith("gone", "1", at(6), "A");
        Object.assign(ins, { lanesShown: { keys: some(new Set()) } });
        expect(why(request, shelf("A"))).toEqual(["no free bay", "Not booked", "No bay has room for D-2 that day."]);
    });
    test("a card's body moves between lanes only", () => {
        expect(why(body, shelf("A"))).toEqual(["bay bins only · drag its connector to change the shelf", "Not moved", "D-1 moves between bay bins only. To change its shelf, drag its connector."]);
    });
    test("while the answer is on its way the drop waits; one that never comes refuses, and says why", () => {
        answers = undefined;
        expect(drop(port, shelf("A"))).toMatchObject({ allowed: true, pending: true, caption: "checking fits…", run: undefined });
        failed = "it failed";
        expect(why(port, shelf("A"))).toEqual(["fits unavailable", "Not allocated", "Fits couldn't be checked: it failed."]);
        failed = undefined;
        answers = new Map();
        expect(why(port, shelf("A"))).toEqual(["no verdict from the fit", "Not allocated", "The fit gave no verdict for S-A."]);
    });
    test("a bin of its row stands for the resource, for all but a landing", () => {
        expect(drop(port, { type: "bin", slot: "shelves", resource: "A", at: at(4) }).caption).toBe("to S-A");
    });
});

describe("onto a lane", () => {
    test("a card moves to a free bin for all its bins, itself never in its way; on its own bin nothing changes", () => {
        run(body, bin("2", 9));
        expect(ins.commands.move).toHaveBeenCalledWith("a", "2", at(9));
        expect(drop(body, bin("1", 10))).toMatchObject({ allowed: true, caption: "to Bay 1 10:00" });
        expect(run(body, bin("1", 9.5))).toBe(false);
        // Three bins from 07:30 run into the booking at 08:00.
        expect(why(body, bin("2", 7.5))).toEqual(["D-2 is there until 09:00", "Not moved", "D-1 can’t go in Bay 2 07:30: D-2 is there until 09:00."]);
    });
    test("a request takes its duration's bins, one without one bin; a booking removed its own", () => {
        expect([binsOfRequest(ins, "r2"), binsOfRequest(ins, "r1"), binsOfRequest(ins, undefined)]).toEqual([3, 1, 1]);
        expect(firstFree(board, ins, 3)).toEqual({ lane: "1", at: at(6) });
        run(request, bin("1", 7));
        expect(ins.commands.book).toHaveBeenCalledWith("r2", "1", at(7), undefined);
        expect(why(request, bin("1", 8.5))[0]).toBe("D-1 is there until 11:00");
        run({ ...request, request: "r1" }, bin("1", 9));
        run(removed, bin("1", 8.5));
        expect(ins.commands.restore).toHaveBeenCalledWith("gone", "1", at(8.5), undefined);
    });
    test("of a kind with no end, a booking joins the batch in its bin, a minute after the last", () => {
        ins = kindOf("ins", "bays", { lane: noun("Bay"), booking: noun("Delivery") }, [["a", booking("1", 9, undefined, "r1", 24)], ["b", booking("1", 9 + 1 / 60, undefined, "r2", 20)]], undefined, false);
        run(request, bin("1", 9));
        expect(ins.commands.book).toHaveBeenCalledWith("r2", "1", at(9 + 2 / 60), undefined);
        run({ type: "body", kind: "ins", booking: "b" }, bin("1", 9));
        expect(ins.commands.move).not.toHaveBeenCalled();
    });
    test("another kind's lanes take none of this one's, by its bins or its cards; a link goes to a resource", () => {
        const says = ["goes in a bay", "Not moved", "D-1 goes in a bay, not a line."];
        expect([why(body, bin("1", 7, "outs")), why(body, on("x", "outs"))]).toEqual([says, says]);
        expect(why(link, bin("1", 7))).toEqual(["drop on a shelf", "Not allocated", "To allocate D-1, drop its link on a shelf."]);
    });
});

describe("onto a booking", () => {
    test("one kept for no request is filled: by a request, a booking of the plan, or one removed", () => {
        expect(drop(request, on("r")).caption).toBe("into the reservation at Bay 2 12:00");
        run(request, on("r")); run(body, on("r")); run(removed, on("r"));
        expect(ins.commands.fillWith).toHaveBeenCalledWith("r", "r2");
        expect(ins.commands.fill).toHaveBeenCalledWith("a", "r");
        expect(ins.commands.restoreInto).toHaveBeenCalledWith("gone", "r");
        locked.set("r", "From the dock system");
        expect(why(request, on("r"))).toEqual(["From the dock system", "Locked", "From the dock system"]);
    });
    test("one with a request is in the way; a card on itself changes nothing", () => {
        expect(why(request, on("b"))[0]).toBe("D-2 is there until 09:00");
        expect(run(body, on("a"))).toBe(false);
        expect(drop(request, on("nobody"))).toMatchObject({ allowed: false, caption: "", refusal: undefined });
    });
    test("a resource's card allocates the booking there by the fit's verdict, off nothing", () => {
        run(resource, on("a"));
        expect(ins.commands.link).toHaveBeenCalledWith("a", "C", undefined);
        expect(why({ ...resource, resource: "B" }, on("b"))).toEqual(["over max by 6 pal", "Not allocated", "D-2 can’t go into S-B: over max by 6 pal."]);
        expect(run({ ...resource, resource: "A" }, on("a"))).toBe(false);
        expect(drop(resource, shelf("A")).allowed).toBe(false);
    });
});

describe("a landing", () => {
    const to = (hour: number, on = "A"): PanelTarget => ({ type: "bin", slot: "shelves", resource: on, at: at(hour) });
    test("moves along its own row, a bin at a time; the bin its booking starts in is that start", () => {
        expect(drop(land, to(12)).caption).toBe("lands 12:00");
        run(land, to(12));
        expect(ins.commands.land).toHaveBeenLastCalledWith("a", "A", at(12));
        expect(drop(land, to(8)).caption).toBe("lands 09:30");
        run(land, to(8));
        expect(ins.commands.land).toHaveBeenLastCalledWith("a", "A", at(9.5));
    });
    test("one that would leave a draw short is refused, naming whose, as its chooser says it; back at its start it is not", () => {
        const move = (id: string, hour: number, quantity: number, flow: "in" | "out") => ({ resource: "A", at: at(hour), quantity, flow: variant(flow, null), kind: flow === "in" ? "ins" : "outs", booking: id, label: id === "a" ? "D-1" : "U-7" });
        Object.assign(ins.value, { stocks: some(new SortedMap([["A", { at: at(0), quantity: 2 }]], byString)) });
        Object.assign(board.holderOf("shelves")!, { moves: () => [move("a", 9.5, 16, "in"), move("x", 13, 6, "out")] });
        expect(drop(land, to(12)).allowed).toBe(true);
        expect(why(land, to(16))).toEqual(["U-7 needs it at 13:00", "Not moved", "D-1 can’t land at 16:00: U-7 needs it at 13:00."]);
        expect(drop(land, to(8)).allowed).toBe(true);
    });
    test("never to before its booking starts, and to no other row, nor a lane", () => {
        expect(why(land, to(4))).toEqual(["lands once it starts", "Not moved", "D-1 starts at 09:30: it can’t land before that."]);
        for (const target of [to(12, "B"), shelf("A"), bin("1", 12), on("b")]) expect(drop(land, target)).toMatchObject({ allowed: false, refusal: undefined });
    });
});

test("a locked booking goes nowhere, by any grip of its, nor takes a resource; one gone says so", () => {
    locked.set("a", "From the dock system");
    for (const grip of [body, link, land]) for (const target of [bin("2", 9), shelf("C"), { type: "bin", slot: "shelves", resource: "A", at: at(12) } as const]) expect(why(grip, target)).toEqual(["From the dock system", "Locked", "From the dock system"]);
    expect(why(resource, on("a"))[1]).toBe("Locked");
    expect(why({ ...body, booking: "nobody" }, bin("1", 7))).toEqual(["not on the board", "Not moved", "The delivery is no longer on the board."]);
});

describe("a panel that runs across, an amount in each bin", () => {
    const D = 24, DAY_MS = D * 3_600_000;
    let wins: KindBoard, across: DragBoard;
    beforeEach(() => {
        const windows: [string, Booking][] = [["a", { ...booking("1", 0, 3 * D, "r1", 12), amounts: new SortedMap([[at(0), 12]], byDate) }], ["b", booking("1", D, 2 * D, "r2", 20)]];
        const base = kindOf("wins", "bays", { lane: noun("Bay"), booking: noun("Window") }, windows);
        wins = { ...base, across: true, holder: "bays", bin: DAY_MS, commands: { ...base.commands, resize: vi.fn(() => true) },
            value: { ...base.value, durations: new Map([["r2", variant("days", 2)]]), booking: { span: true, landing: false, amounts: true, split: none, kind: { schedule: { quantity: none }, fields: [] } } } } as unknown as KindBoard;
        const resources = [{ key: "1", label: "Bay 1" }, { key: "2", label: "Bay 2" }];
        const holder = { slot: "bays", noun: noun("Bay"), resources, byKey: new Map(resources.map(r => [r.key, r])), moves: () => [], kinds: [wins], bins: Array.from({ length: 7 }, (_, i) => ({ from: at((i - 1) * D), to: at(i * D) })) } as unknown as HolderBoard;
        across = { day: DAY, kinds: [wins], kindOf: (slot: string) => slot === "wins" ? wins : undefined, holderOf: (slot: string) => slot === "bays" ? holder : undefined,
            payload: { stock: { in: "Lands" }, panels: [{ slot: "bays", hours: { from: 0, to: 24 } }] } } as unknown as DragBoard;
    });
    const over = (grip: PanelGrip, target: PanelTarget) => panelVerdict(across, askedOf(across, grip), grip, target);
    const day = (lane: string, days: number): PanelTarget => ({ type: "lane", kind: "wins", lane, at: at(days * D) });
    const card: PanelGrip = { type: "body", kind: "wins", booking: "a" }, delivery: PanelGrip = { type: "request", kind: "wins", request: "r2" };
    const end = (edge: "start" | "end"): PanelGrip => ({ type: "stretch", kind: "wins", booking: "a", lane: "1", edge });

    test("no fit is asked of any of its grips: a lane is held to what it takes", () => {
        expect([card, delivery, end("end"), { type: "resource", slot: "bays", resource: "2" } as const].map(grip => askedOf(across, grip))).toEqual([[], [], [], []]);
    });
    test("a card or a delivery goes in any bin, by its day, over what is there", () => {
        const moved = over(card, day("2", 1)), booked = over(delivery, day("1", 0));
        expect([moved.allowed, moved.caption, booked.allowed, booked.caption]).toEqual([true, "to Bay 2 Wed 12", true, "to Bay 1 Tue 11"]);
        moved.run!(); booked.run!();
        expect(wins.commands.move).toHaveBeenCalledWith("a", "2", at(D));
        expect(wins.commands.book).toHaveBeenCalledWith("r2", "1", at(0), undefined);
        // Back where it was, nothing is written.
        expect([over(card, day("1", 0)).run!(), vi.mocked(wins.commands.move).mock.calls.length]).toEqual([false, 1]);
    });
    test("on a lane's whole row a delivery starts on the plan day; a lane's own card dropped on a booking takes it there", () => {
        over(delivery, { type: "resource", slot: "bays", resource: "2" }).run!();
        expect(wins.commands.book).toHaveBeenCalledWith("r2", "2", at(0), undefined);
        const onto = over({ type: "resource", slot: "bays", resource: "2" }, { type: "booking", kind: "wins", booking: "a" });
        expect(onto.caption).toBe("D-1 to Bay 2");
        onto.run!();
        expect(wins.commands.move).toHaveBeenCalledWith("a", "2", at(0));
    });
    test("an end dragged says where it would stand, and is written with its start and its bins; where it was already, nothing is", () => {
        const longer = over(end("end"), day("1", 3)), earlier = over(end("start"), day("1", -1));
        expect([longer.caption, earlier.caption, over(end("end"), day("1", 0)).caption]).toEqual(["Tue 11 – Fri 14 · 4 days", "Mon 10 – Thu 13 · 4 days", "Tue 11 · 1 day"]);
        longer.run!(); earlier.run!();
        expect(vi.mocked(wins.commands.resize).mock.calls).toEqual([["a", 4, at(0)], ["a", 4, at(-D)]]);
        expect([over(end("end"), day("1", 2)).run!(), vi.mocked(wins.commands.resize).mock.calls.length]).toEqual([false, 2]);
    });
    test("an end goes along its own lane alone; one the app shares nothing over is refused in its words", () => {
        for (const target of [day("2", 3), { type: "resource", slot: "bays", resource: "1" } as const, { type: "booking", kind: "wins", booking: "b" } as const]) expect(over(end("end"), target)).toMatchObject({ allowed: false, refusal: undefined });
        Object.assign(wins.value.booking, { split: some(() => { throw new Error("no crew that day"); }) });
        const refusal = over(end("end"), day("1", 3));
        expect([refusal.allowed, refusal.caption, refusal.refusal]).toEqual([false, "can’t be shared out", { word: "Not changed", text: "The app couldn’t share it out: no crew that day." }]);
        locked.set("a", "From the dock system");
        expect(over(end("end"), day("1", 3)).refusal).toEqual({ word: "Locked", text: "From the dock system" });
    });
    test("an end's coordinate is on its lane's own row, which the drag grammar holds it to; a lane's is read back as its bin", () => {
        const grip = end("start"), from = panelGripCoord("s", grip), lane = panelLaneCoord("s", "wins", "1", at(D)), other = panelLaneCoord("s", "wins", "2", at(D));
        expect([panelGripOf(panelGripKey(grip)), panelGripOf(from.event), from.row === lane.row, from.row === other.row]).toEqual([grip, grip, true, false]);
        expect([panelTargetOf(lane.row, lane.slot), panelTargetOf(lane.row, "noon")]).toEqual([day("1", 1), undefined]);
    });
});
