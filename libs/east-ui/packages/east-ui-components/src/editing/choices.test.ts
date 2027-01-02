/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Choosing between mine and theirs (session.ts): what is chosen is one side's whole, and can be switched. Changed by hand
 * since, it is as it was typed: a choice for every card passes over it, and its own takes that side's whole. A choice for
 * a whole takes the place of those made before at its parts; one made at a part afterwards stands over the whole's.
 */
import { describe, expect, test } from "vitest";
import { ArrayType, DateTimeType, DictType, IntegerType, SortedMap, StringType, StructType, compareFor, equalFor, none, some, variant, type EastType, type ValueTypeOf } from "@elaraai/east";
import { Editing } from "@elaraai/east-ui/internal";
import { liftDraft } from "./draft.js";
import { EditSession, type ConflictChoice, type EditSessionBinding, type EntryVersion } from "./session.js";

const keyOrder = some(variant("keyOrder", null));
type Session = EditSession<undefined>;

// ── A choice for a whole, and those made at its parts ─────────────────────────

const Job = StructType({ task: StringType, qty: IntegerType });
const JobDraft = Editing.Types.Draft(Job);
type JobValue = ValueTypeOf<typeof Job>;
const job = (value: JobValue): EntryVersion<undefined> => ({ draft: liftDraft(JobDraft, value), wire: undefined, place: keyOrder });
const absentJob: EntryVersion<undefined> = { draft: undefined, wire: undefined, place: none };
const cut = { task: "Sanding", qty: 2n };
/** Whether a session holds J1 as the job given — `undefined` for none of it. */
const jobIs = (session: Session, id: string, value: JobValue | undefined): boolean => {
    const draft = session.entries.get(id)?.draft;
    return value === undefined ? draft === undefined : (equalFor(JobDraft) as (a: unknown, b: unknown) => boolean)(draft, liftDraft(JobDraft, value));
};

/** J1 as another write left it, both its parts changed. */
const theirs = { task: "Sanding, green", qty: 3n };
/**
 * A session whose J1 was changed in both its parts here and by another write, and then removed here: one conflict to
 * choose, the whole row's.
 *
 * @param typedBack - Whether its quantity was typed back before: the other side's stands there, settled so
 */
const removedRow = (typedBack: boolean) => {
    const mine = { task: "Sanding, white", qty: 5n };
    const session: Session = new EditSession<undefined>({
        sourceId: "jobs", entryType: Job, draftType: JobDraft, keyType: StringType,
        apply: () => variant("applied", { revision: some("r2") }), patch: undefined, refresh: undefined,
    });
    session.observeBase(variant("revision", "r1"));
    session.record([{ id: "J1", before: job(cut), after: job({ ...cut, qty: 5n }) }], "typed", "Set quantity");
    session.record([{ id: "J1", before: job({ ...cut, qty: 5n }), after: job(mine) }], "typed", "Set task");
    session.observeBase(variant("revision", "r2"));
    expect([session.merge(variant("revision", "r2"), () => some(theirs)), session.unsettled]).toEqual(["merged", 2]);
    if (typedBack) session.record([{ id: "J1", before: job(mine), after: job({ ...mine, qty: 2n }) }], "typed", "Set quantity");
    session.record([{ id: "J1", before: job(typedBack ? { ...mine, qty: 3n } : mine), after: absentJob }], "typed", "Remove a job");
    expect([session.unsettled, choices(session)]).toEqual([1, typedBack ? ["part source"] : []]);
    return session;
};
/** The row put back as given. */
const putBack = (session: Session, value: JobValue) => session.record([{ id: "J1", before: absentJob, after: job(value) }], "typed", "Add a job");
/** Each choice a session holds: the whole row's or a part's, and which side it is for. */
const choices = (session: Session) => session.settled.map((settled) => `${settled.point.at.length === 0 ? "whole" : "part"} ${settled.choice}`);

test("a choice for a whole takes the place of one made before at a part: a row put back as both then began from is the other side's, and kept after all it is the row as it was put back — never with a part of theirs", () => {
    // The part's own choice, made before the row was removed, put its quantity back first: the row then read as changed
    // since its own choice, and was left with their task.
    const session = removedRow(true);
    putBack(session, { ...cut, qty: 3n });
    expect([session.unsettled, choices(session), jobIs(session, "J1", theirs)]).toEqual([0, ["whole source"], true]);
    expect([session.settleAll("draft"), jobIs(session, "J1", { ...cut, qty: 3n }), choices(session)]).toEqual([true, true, ["whole draft"]]);
});

test("a choice for a whole made by putting a row back as it was before any change is kept so: the part that went to the other side's comes back with it", () => {
    const session = removedRow(true);
    putBack(session, cut);
    // The quantity is a change of theirs by now, and stands; the task is as both began, and is theirs.
    expect([session.unsettled, choices(session), jobIs(session, "J1", { ...theirs, qty: 2n })]).toEqual([0, ["whole source"], true]);
    expect([session.settleAll("draft"), jobIs(session, "J1", cut)]).toEqual([true, true]);
    // And turned again, either way: theirs whole, and the row as it was put back.
    expect([session.settleAll("source"), jobIs(session, "J1", theirs)]).toEqual([true, true]);
    expect([session.settleAll("draft"), jobIs(session, "J1", cut)]).toEqual([true, true]);
});

test("a choice for a whole made by putting a row back with another value in a part is kept with that value", () => {
    const session = removedRow(true);
    putBack(session, { ...cut, qty: 7n });
    expect([session.unsettled, choices(session), jobIs(session, "J1", { ...theirs, qty: 7n })]).toEqual([0, ["whole source"], true]);
    expect([session.settleAll("draft"), jobIs(session, "J1", { ...cut, qty: 7n })]).toEqual([true, true]);
});

test("a choice for a whole gives way at a part chosen after it, until the whole is chosen again; one press for both settles the whole, and what is open at its parts", () => {
    const red = { task: "Sanding, red", qty: 2n };
    const put = () => {
        const session = removedRow(false);
        putBack(session, red);
        // The quantity as both began is theirs, the row's choice; the task, a third value, is to choose still.
        expect([session.unsettled, choices(session), jobIs(session, "J1", { ...red, qty: 3n })]).toEqual([1, ["whole source"], true]);
        return { session, task: session.conflicts.get("J1")!.points[0]!.path };
    };
    const { session, task } = put();
    expect([session.settleAll("draft"), session.unsettled, jobIs(session, "J1", red)]).toEqual([true, 0, true]);
    // The task chosen after it, for theirs: the row's choice stands beside it, and its quantity.
    expect([session.settle("J1", task, "source"), jobIs(session, "J1", { ...theirs, qty: 2n }), choices(session)]).toEqual([true, true, ["whole draft", "part source"]]);
    // The row chosen again: it takes the task's along.
    expect([session.settleAll("source"), jobIs(session, "J1", theirs), choices(session)]).toEqual([true, true, ["whole source"]]);

    // Their task chosen beside the row's own choice, which is still so all the same: kept, the row is as it was put back.
    const after = put();
    expect([after.session.settle("J1", after.task, "source"), jobIs(after.session, "J1", theirs), choices(after.session)]).toEqual([true, true, ["whole source", "part source"]]);
    expect([after.session.settleAll("draft"), jobIs(after.session, "J1", red), choices(after.session)]).toEqual([true, true, ["whole draft"]]);
});

test("a choice for a whole is one step with those it takes along: Undo brings them back, and Redo takes them again", () => {
    // By a gesture: the row put back.
    const session = removedRow(true);
    putBack(session, cut);
    session.settleAll("draft");
    const stands = () => [choices(session), session.unsettled, session.entries.get("J1")?.draft === undefined];
    session.undo();
    expect([stands(), jobIs(session, "J1", { ...theirs, qty: 2n })]).toEqual([[["whole source"], 0, false], true]);
    session.undo();
    expect(stands()).toEqual([["part source"], 1, true]);
    session.redo();
    expect([stands(), jobIs(session, "J1", { ...theirs, qty: 2n })]).toEqual([[["whole source"], 0, false], true]);
    session.redo();
    expect([stands(), jobIs(session, "J1", cut)]).toEqual([[["whole draft"], 0, false], true]);

    // By a press: the removal kept.
    const kept = removedRow(true);
    expect([kept.settleAll("draft"), choices(kept), jobIs(kept, "J1", undefined)]).toEqual([true, ["whole draft"], true]);
    kept.undo();
    expect([choices(kept), kept.unsettled]).toEqual([["part source"], 1]);
    kept.redo();
    expect([choices(kept), kept.unsettled]).toEqual([["whole draft"], 0]);
});

test("a choice for a whole is turned with every other only while the draft is as it left it: a part changed since by hand is its person's, also where it is the other side's value they typed; its own choice takes the whole", () => {
    for (const since of [{ ...theirs, qty: 9n }, { task: "Sanding, red", qty: 2n }, theirs]) {
        const session = removedRow(true);
        putBack(session, cut);
        session.record([{ id: "J1", before: job({ ...theirs, qty: 2n }), after: job(since) }], "typed", "Edit jobs");
        expect([session.settleAll("draft"), jobIs(session, "J1", since), choices(session)]).toEqual([false, true, ["whole source"]]);
        expect([session.settle("J1", session.settled[0]!.point.path, "draft"), jobIs(session, "J1", cut)]).toEqual([true, true]);
        session.undo();
        expect(jobIs(session, "J1", since)).toBe(true);
        // Typed back to what the choice left, it is still so.
        session.record([{ id: "J1", before: job(since), after: job({ ...theirs, qty: 2n }) }], "typed", "Edit jobs");
        expect([session.settleAll("draft"), jobIs(session, "J1", cut)]).toEqual([true, true]);
    }
});

// ── A card of several fields, which is one value ──────────────────────────────

const Duty = StructType({ start: IntegerType, end: IntegerType, shift: StringType, person: StringType });
const Booking = StructType({ start: DateTimeType, end: DateTimeType, bay: StringType, person: StringType });
const Bin = StructType({ qty: IntegerType, split: DictType(StringType, IntegerType), person: StringType });
const at = (day: number) => new Date(Date.UTC(2026, 10, day, 6)), splitOf = (...parts: [string, bigint][]) => new SortedMap(parts, compareFor(StringType));
const duty = (start: bigint, end: bigint, shift: string) => ({ start, end, shift, person: "w1" }), booking = (start: number, end: number, bay: string) => ({ start: at(start), end: at(end), bay, person: "w1" });
const bin = (qty: bigint, ...split: [string, bigint][]) => ({ qty, split: splitOf(...split), person: "w1" });

/** Rows of a type: a session whose row `r` was changed here and by another write, from what both began with; what it draws of it, and a change by hand. */
function rowsOf(type: EastType, binding: Pick<EditSessionBinding<undefined>, "ranges" | "together"> = {}) {
    const draftType = Editing.Types.Draft(type as typeof Duty), equal = equalFor(type as typeof Duty) as (a: unknown, b: unknown) => boolean;
    const version = (row: object): EntryVersion<undefined> => ({ draft: liftDraft(draftType, row), wire: undefined, place: keyOrder });
    const rows = (row: object) => variant("snapshot", new SortedMap([["r", row]], compareFor(StringType)));
    const drawn = (session: Session): object => (session.applied() as ReadonlyMap<string, object>).get("r")!;
    return {
        drawn,
        holds: (session: Session, row: object): boolean => equal(drawn(session), row),
        change: (session: Session, to: object): void => {
            expect(session.record([{ id: "r", before: version(drawn(session)), after: version({ ...drawn(session), ...to }) }], "typed", "Change")).toBe(true);
        },
        waiting: (was: object, mine: object, theirs: object): Session => {
            const session: Session = new EditSession<undefined>({
                sourceId: "rows", entryType: type, draftType, keyType: StringType, patch: undefined, refresh: undefined, apply: () => variant("applied", { revision: some("2") }), ...binding,
            });
            session.observeBase(rows(was));
            session.record([{ id: "r", before: version(was), after: version(mine) }], "typed", "Change");
            session.observeBase(rows(theirs));
            return session;
        },
    };
}

/** A card of several fields: its row's type, how its fields go together, what both began with, mine and theirs, and one change by hand of each field. */
const TIMES = { ranges: [{ start: "start", end: "end", with: ["shift"] }] }, DATES = { ranges: [{ start: "start", end: "end", with: ["bay"] }] }, SPLIT = { together: [{ lead: "qty", with: ["split"] }] };
const HOURS = [{ start: 13n }, { end: 23n }, { shift: "day" }];
for (const [name, type, card, was, mine, theirs, hands] of [
    ["a duty's times and shift, changed by both", Duty, TIMES, duty(14n, 22n, "late"), duty(6n, 14n, "early"), duty(20n, 28n, "night"), HOURS],
    ["a duty's times, its shift changed by me alone", Duty, TIMES, duty(14n, 22n, "late"), duty(6n, 14n, "early"), duty(22n, 30n, "late"), HOURS],
    ["a duty moved by me, one end of it by the other", Duty, TIMES, duty(6n, 14n, "day"), duty(14n, 22n, "late"), duty(7n, 14n, "day"), [{ start: 13n }, { end: 23n }, { shift: "night" }]],
    ["a duty's start moved by one and its end by the other", Duty, TIMES, duty(6n, 14n, "day"), duty(6n, 15n, "day"), duty(7n, 14n, "day"), [{ start: 5n }, { end: 16n }, { shift: "night" }]],
    ["a duty's shift changed by both", Duty, TIMES, duty(14n, 22n, "late"), duty(14n, 22n, "early"), duty(14n, 22n, "night"), HOURS],
    ["a booking's dates and its bay", Booking, DATES, booking(16, 20, "A"), booking(17, 21, "B"), booking(23, 27, "C"), [{ start: at(15) }, { end: at(22) }, { bay: "D" }]],
    ["a booking's bay changed by me, its day by the other", Booking, DATES, booking(16, 20, "A"), booking(16, 20, "B"), booking(17, 21, "A"), [{ start: at(15) }, { end: at(22) }, { bay: "D" }]],
    ["a quantity and its split", Bin, SPLIT, bin(20n, ["K1", 20n]), bin(30n, ["K1", 30n]), bin(20n, ["K1", 10n], ["K2", 10n]), [{ qty: 31n }, { split: splitOf(["K1", 15n], ["K2", 15n]) }]],
] as unknown as [string, EastType, Pick<EditSessionBinding<undefined>, "ranges" | "together">, object, object, object, object[]][]) describe(`a card of several fields (${name})`, () => {
    const { holds, change, waiting, drawn } = rowsOf(type, card), sameRow = equalFor(type as typeof Duty) as (a: unknown, b: unknown) => boolean;
    /** The one conflict that waits, of the whole card. */
    const waits = (session: Session): string => {
        expect([session.unsettled, session.conflicts.get("r")?.points.length, session.canApply]).toEqual([1, 1, false]);
        return session.conflicts.get("r")!.points[0]!.path;
    };
    /** The card's own buttons, and the ones that choose every card. */
    const ways: [string, (session: Session, path: string, choice: ConflictChoice) => boolean][] = [
        ["by its own buttons", (session, path, choice) => session.settle("r", path, choice)], ["with every other", (session, _path, choice) => session.settleAll(choice)],
    ];
    /** One field of it typed back to what both began with. */
    const backs = hands.flatMap(Object.keys).map((field) => ({ [field]: (was as Record<string, unknown>)[field] })).filter((back) => !sameRow({ ...mine, ...back }, mine));

    test("waits still where one gesture takes back a field of it and another card's, until all of it is as both began: then theirs stands whole, and kept after all it is as it was typed", () => {
        for (const back of backs) {
            const session = waiting(was, { ...mine, person: "w2" }, { ...theirs, person: "w3" });
            expect(session.unsettled).toBe(2);
            change(session, { ...back, person: "w1" });
            const left = sameRow({ ...mine, ...back }, was);
            expect([session.unsettled, session.settled.length, session.settled.every((one) => one.choice === "source")]).toEqual(left ? [0, 2, true] : [1, 1, true]);
            expect(holds(session, { ...(left ? theirs : { ...mine, ...back }), person: "w3" })).toBe(true);
            if (!left) change(session, { ...was, person: "w3" });
            expect([session.unsettled, holds(session, { ...theirs, person: "w3" })]).toEqual([0, true]);
            expect([session.settleAll("draft"), holds(session, { ...was, person: "w1" })]).toEqual([true, true]);
        }
    });

    test("changed by hand after it was chosen, it stays as typed whatever is then chosen for every card, while another card of its row waits and once that is chosen", () => {
        for (const hand of hands) for (const first of ["draft", "source"] as const) for (const all of ["draft", "source"] as const) for (const other of [undefined, "draft", "source"] as const) {
            const session = waiting(was, { ...mine, person: "w2" }, { ...theirs, person: "w3" }), { points } = session.conflicts.get("r")!;
            const path = points.find(({ places }) => places.length > 1)!.path, person = points.find(({ places }) => places.length === 1)!.path;
            session.settle("r", path, first);
            if (other !== undefined) session.settle("r", person, other);
            change(session, hand);
            const now = drawn(session);
            expect([session.settleAll(all), session.unsettled, holds(session, { ...now, person: all === "draft" ? "w2" : "w3" })]).toEqual([other !== all, 0, true]);
        }
    });

    for (const [way, choose] of ways) for (const [first, other] of [["draft", "source"], ["source", "draft"]] as const) {
        const side = (choice: ConflictChoice) => (choice === "draft" ? mine : theirs);

        test(`is one side's whole, however often it is switched, ${way}, ${first} first`, () => {
            const session = waiting(was, mine, theirs), path = waits(session);
            expect(holds(session, mine)).toBe(true);
            for (const choice of [first, other, first, other]) {
                expect([choose(session, path, choice), holds(session, side(choice))]).toEqual([true, true]);
                expect([session.settled.map((one) => one.choice), session.turns("r", path)]).toEqual([[choice], true]);
            }
        });

        test(`changed by hand in any field of it since, it is as typed, until that is undone, or one side is chosen for it alone, ${way}, ${first} first`, () => {
            for (const hand of hands) {
                const session = waiting(was, mine, theirs), path = waits(session);
                choose(session, path, first);
                change(session, hand);
                const now = drawn(session), typed = () => [session.byHand("r", path), session.turns("r", path), holds(session, now)];
                expect(typed()).toEqual([true, true, true]);
                for (const choice of [other, first]) {
                    // One for every card passes over it.
                    expect([session.settleAll(choice), typed()]).toEqual([false, [true, true, true]]);
                    // Its own takes that side's whole — mine as it was before I chose — and Undo returns what was typed.
                    expect([session.settle("r", path, choice), holds(session, side(choice)), session.byHand("r", path)]).toEqual([true, true, false]);
                    session.undo();
                    expect(typed()).toEqual([true, true, true]);
                }
                session.undo();
                expect([session.byHand("r", path), choose(session, path, other), holds(session, side(other))]).toEqual([false, true, true]);
            }
        });

        test(`waits as one while any field of it is changed by hand or typed back, and is chosen whole, ${way}, ${first} first`, () => {
            for (const hand of [...hands, ...backs]) {
                const own = { ...mine, ...hand };
                // (All of it as both began, it is asked no more.)
                if (sameRow(own, was)) continue;
                const session = waiting(was, mine, theirs);
                change(session, hand);
                const path = waits(session);
                expect(holds(session, own)).toBe(true);
                for (const choice of [first, other, first]) expect([choose(session, path, choice), holds(session, choice === "draft" ? own : theirs)]).toEqual([true, true]);
            }
        });
    }
});

test("mine is the last that I typed: a part typed over while its card waited is kept so with its whole", () => {
    const session = removedRow(false), [red, blue] = ["red", "blue"].map((colour) => `Sanding, ${colour}`);
    putBack(session, { task: red!, qty: 2n });
    session.record([{ id: "J1", before: session.entries.get("J1")!, after: job({ task: blue!, qty: 3n }) }], "typed", "Set task");
    const [task] = session.conflicts.get("J1")!.points.map((point) => point.path);
    expect([session.settle("J1", task!, "source"), jobIs(session, "J1", theirs)]).toEqual([true, true]);
    for (let n = 0; n < 2; n++) {
        expect([session.settleAll("draft"), jobIs(session, "J1", { task: blue!, qty: 2n })]).toEqual([true, true]);
        expect([session.settleAll("source"), jobIs(session, "J1", theirs)]).toEqual([true, true]);
    }
});

// ── A value changed by hand after it was chosen ───────────────────────────────

const Level = StructType({ worker: StringType, level: IntegerType });

test("a value typed after mine was kept is dropped by no choice for every card: only by its own, which Undo takes back", () => {
    const { holds, change, waiting } = rowsOf(Level);
    const session = waiting({ worker: "w1", level: 0n }, { worker: "w2", level: 0n }, { worker: "w3", level: 0n });
    const [path] = session.conflicts.get("r")!.points.map((point) => point.path);
    expect(session.settleAll("draft")).toBe(true);
    change(session, { worker: "w4" });
    for (const [choice, worker] of [["source", "w3"], ["draft", "w2"]] as const) {
        expect([session.byHand("r", path!), session.settleAll(choice), holds(session, { worker: "w4", level: 0n })]).toEqual([true, false, true]);
        expect([session.settle("r", path!, choice), holds(session, { worker, level: 0n })]).toEqual([true, true]);
        session.undo();
    }
    expect(holds(session, { worker: "w4", level: 0n })).toBe(true);
    session.undo();
    expect([session.byHand("r", path!), session.settleAll("source"), holds(session, { worker: "w3", level: 0n })]).toEqual([false, true, true]);
    expect([session.settleAll("draft"), holds(session, { worker: "w2", level: 0n })]).toEqual([true, true]);
});

test("a level put back to what both began with is theirs, and put there again is mine: no card says that theirs was used", () => {
    const { holds, change, waiting } = rowsOf(Level);
    const session = waiting({ worker: "w1", level: 0n }, { worker: "w1", level: 1n }, { worker: "w1", level: 2n });
    change(session, { level: 0n });
    const [settled] = session.settled;
    expect([settled!.choice, session.byHand("r", settled!.point.path), holds(session, { worker: "w1", level: 2n })]).toEqual(["source", false, true]);
    change(session, { level: 0n });
    expect([session.byHand("r", settled!.point.path), session.settleAll("source"), holds(session, { worker: "w1", level: 0n })]).toEqual([true, false, true]);
});

test("a row taken out after a field of it was chosen stays out, whichever side is then chosen", () => {
    for (const first of ["draft", "source"] as const) {
        const session = removedRow(false);
        session.undo();
        session.settleAll(first);
        session.record([{ id: "J1", before: session.entries.get("J1")!, after: absentJob }], "typed", "Remove a job");
        for (const choice of ["source", "draft"] as const) expect([session.settleAll(choice), jobIs(session, "J1", undefined)]).toEqual([false, true]);
    }
});

// ── A line of a list ──────────────────────────────────────────────────────────

const Line = StructType({ item: StringType, qty: IntegerType }), Order = StructType({ lines: ArrayType(Line) });
/** An order's lines, `nails 2` one of nails with a quantity of 2. */
const order = (...text: string[]) => ({ lines: text.map((one) => { const [item, qty] = one.split(" "); return { item: item!, qty: BigInt(qty!) }; }) });

test("a choice at a line of a list is switched while its list reads as the choices left it: a line put in above it puts another line in its place", () => {
    const { holds, change, waiting } = rowsOf(Order);
    for (const [first, other] of [["draft", "source"], ["source", "draft"]] as const) {
        const session = waiting(order("bolts 1", "nails 1"), order("bolts 2", "nails 2"), order("bolts 3", "nails 3")), [mine, theirs] = first === "draft" ? [2, 3] : [3, 2];
        const [bolts, nails] = session.conflicts.get("r")!.points.map((point) => point.path);
        session.settleAll(first);
        // One alone, then the other: the first's own choice counts as no change by hand.
        expect([session.settle("r", bolts!, other), holds(session, order(`bolts ${theirs}`, `nails ${mine}`))]).toEqual([true, true]);
        expect([session.settle("r", nails!, other), holds(session, order(`bolts ${theirs}`, `nails ${theirs}`))]).toEqual([true, true]);
        session.settleAll(first);
        change(session, order("tape 1", `bolts ${mine}`, `nails ${mine}`));
        expect([session.turns("r", bolts!), session.settle("r", bolts!, other), session.settleAll(other), holds(session, order("tape 1", `bolts ${mine}`, `nails ${mine}`))]).toEqual([false, false, false, true]);
        session.undo();
        expect([session.settleAll(other), holds(session, order(`bolts ${theirs}`, `nails ${theirs}`))]).toEqual([true, true]);
    }
});

test("theirs taken at one line of a list while another waits leaves the others at their places: theirs for every card is then their whole list", () => {
    const { holds, waiting } = rowsOf(Order), theirs = order("nails 1", "tape 0");
    const session = waiting(order("bolts 1", "nails 2", "tape 0"), order("nails 2", "bolts 1", "tape 0"), theirs);
    const second = session.conflicts.get("r")!.points.find(({ path }) => path.endsWith("[1]"))!.path;
    expect([session.settle("r", second, "source"), session.unsettled, session.settleAll("source"), holds(session, theirs)]).toEqual([true, 1, true, true]);
});

// ── A Save with no answer ─────────────────────────────────────────────────────

test("after a Save with no answer, refused or not known when it is sent again, no change goes without being asked of: every Save, what was put there since, and what the source holds, of a value of two fields", async () => {
    const Two = StructType({ a: IntegerType, b: IntegerType }), TwoDraft = Editing.Types.Draft(Two), FIELDS = ["a", "b"] as const;
    type Pair = ValueTypeOf<typeof Two>;
    const pairs = [0n, 1n, 2n].flatMap((a) => [0n, 1n, 2n].map((b): Pair => ({ a, b }))), same = equalFor(Two), sameNumber = equalFor(IntegerType);
    const version = (pair: Pair): EntryVersion<undefined> => ({ draft: liftDraft(TwoDraft, pair), wire: undefined, place: keyOrder });
    const holds = (draft: unknown, pair: Pair) => (equalFor(TwoDraft) as (a: unknown, b: unknown) => boolean)(draft, version(pair).draft);
    const gone: string[] = [];
    let tried = 0, asked = 0;
    for (const answer of ["rejected", "unknown"] as const) for (const before of pairs) for (const sent of pairs) for (const mine of pairs) for (const now of pairs) {
        if (same(sent, before)) continue;
        tried++;
        const answers = [() => { throw new Error("no answer"); }, () => variant(answer, [])];
        const session: Session = new EditSession<undefined>({
            sourceId: "rows", entryType: Two, draftType: TwoDraft, keyType: StringType, together: [{ lead: "a", with: ["b"] }],
            apply: (() => answers.shift()!()) as unknown as NonNullable<EditSessionBinding<undefined>["apply"]>, patch: undefined, refresh: undefined,
        });
        session.observeBase(variant("revision", "r1"));
        session.record([{ id: "r", before: version(before), after: version(sent) }], "typed", "Set");
        await session.apply();
        if (!same(mine, sent)) session.record([{ id: "r", before: version(sent), after: version(mine) }], "typed", "Set");
        session.retry();
        for (let i = 0; i < 4; i++) await Promise.resolve();
        session.observeBase(variant("revision", "r2"));
        session.merge(variant("revision", "r2"), () => some(now));
        if (session.unsettled > 0) { asked++; continue; }
        // Unasked, one side's whole stands: mine, or theirs where it holds every change of mine. (Not known, and there as it was sent: saved.)
        const held = session.entries.get("r")?.draft ?? version(now).draft, from = answer === "unknown" && same(now, sent) ? sent : before;
        const kept = holds(held, mine) || (holds(held, now) && FIELDS.every((field) => sameNumber(mine[field], from[field]) || sameNumber(mine[field], now[field])));
        if (!kept) gone.push([answer, ...[before, sent, mine, now].map(({ a, b }) => `${a},${b}`)].join(" "));
    }
    expect([tried, gone, asked > 1_000]).toEqual([2 * 5832, [], true]);
});
