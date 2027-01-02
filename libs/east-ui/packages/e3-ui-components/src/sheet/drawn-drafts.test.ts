/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 */

/**
 * The draft each row is drawn from (east-workspace#2172): its entry's own, but
 * for a row kept under a draft that is not whole, which shows the draft before
 * — through a gesture over it, which changes what it writes and nothing else,
 * through an edit of a field no column shows, and under another key — until a
 * whole draft draws the entry again. And the row each part of one not whole was
 * last whole in: itself, and each of its lines, whatever its source has come to
 * hold since. Each gesture is laid once, but over a row kept so.
 */

import { describe, expect, test, vi } from "vitest";
import { ArrayType, FloatType, OptionType, StringType, StructType, decodeBeast2For, encodeBeast2For, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import { Sheet } from "@elaraai/e3-ui/internal";
import { drawnRows, storedRow, type Lay } from "./drawn-drafts.js";
import type { EntryVersion } from "./transactions.js";
import type { SheetRowValue } from "./values.js";

const Step = StructType({ crew: StringType });
const Job = StructType({ customer: StringType, hours: FloatType, note: OptionType(StringType), steps: ArrayType(Step) });
const JobDraft = Sheet.Types.DraftGroup(Job, "steps");
type Draft = ValueTypeOf<typeof JobDraft>;
/** What a job's fields hold, `undefined` for one missing; its steps by their crews. */
interface Fields { readonly customer?: string | undefined; readonly hours?: number | undefined; readonly note?: string | undefined; readonly steps?: readonly (string | undefined)[] | undefined }

const missing = variant("missing", null);
/** A draft with these fields set. */
const draftOf = (fields: Fields, from?: Draft): Draft => ({
    customer: "customer" in fields ? fields.customer === undefined ? missing : variant("value", fields.customer) : from?.customer ?? missing,
    hours: "hours" in fields ? fields.hours === undefined ? missing : variant("value", fields.hours) : from?.hours ?? missing,
    note: "note" in fields ? fields.note === undefined ? missing : variant("value", some(fields.note)) : from?.note ?? missing,
    steps: fields.steps?.map((crew) => ({ crew: crew === undefined ? missing : variant("value", crew) })) ?? from?.steps ?? [],
});
const drawn = drawnRows(JobDraft);

const row = (id = "J-1", steps: readonly string[] = []): SheetRowValue =>
    ({ id, owned: false, locked: none, cells: new Map(), lines: steps.map((key) => ({ key, cells: new Map(), subRows: [] })), band: none, subRows: [] });
const version = (fields: Fields, wire: SheetRowValue, from?: Draft): EntryVersion => ({ draft: draftOf(fields, from), wire, place: none });
/** A gesture that writes a field: a row of its own, and the draft with it. */
const writes = (fields: Fields, wire = row()): Lay => (from) => version(fields, { ...wire }, from.draft as Draft | undefined);
/** An edit of a field no column shows, beside the row it had. */
const edits = (fields: Fields): Lay => (from) => ({ ...from, draft: draftOf(fields, from.draft as Draft) });
const [encode, decode] = [encodeBeast2For(JobDraft), decodeBeast2For(JobDraft)];
/** A version as the session records it: with a copy of its draft, and the row it has. */
const recorded = (of: EntryVersion): EntryVersion => ({ ...of, draft: decode(encode(of.draft as Draft)) });
/** A gesture of these writes, as the session records it; over an entry drawn as its source's row where `stored`. */
function gesture(from: EntryVersion, lays: readonly Lay[], stored = false): EntryVersion {
    const made = drawn.gesture();
    let to = from;
    for (const lay of lays) {
        const next = lay(to);
        made.laid("J-1", to, next, lay);
        to = next;
    }
    const updates = new Map([["J-1", { before: from, after: to }]]);
    made.left(updates, () => !stored);
    return recorded(updates.get("J-1")!.after);
}
const rowOf = (of: EntryVersion) => drawn.of(of, () => true);
/** The fields a version's row shows. */
const shown = (of: EntryVersion) => rowOf(of)?.draft;
/** The draft of the last row before it that was whole. */
const was = (of: EntryVersion) => rowOf(of)?.was?.draft;
const STORED = draftOf({ customer: "Awl", hours: 2 });
const stored = () => version({ customer: "Awl", hours: 2 }, row());
/** A row typed here with no hours yet, whose customer another session's write then changed: kept as it was drawn. */
function carriedOver(): EntryVersion {
    const held = gesture(stored(), [writes({ hours: undefined })], true), merged = version({ customer: "Bolt" }, held.wire!, held.draft as Draft);
    drawn.kept(held.wire!, merged.draft);
    return merged;
}

describe("the draft a row is drawn from", () => {
    test("is its entry's own: as it is stored, and as a gesture leaves it", () => {
        const typed = gesture(stored(), [writes({ hours: 5 })], true);
        expect([shown(typed), rowOf(typed)!.own]).toEqual([draftOf({ customer: "Awl", hours: 5 }), true]);
        const from = stored();
        expect(drawn.of(from, () => false)).toBe(storedRow(from));
        expect(rowOf({ draft: undefined, wire: undefined, place: none })).toBeUndefined();
    });

    test("kept under a draft that is not whole, it is the one before, however often it is kept; under one that is the same, its own", () => {
        const carried = carriedOver(), again = version({ customer: "Chuck" }, carried.wire!);
        drawn.kept(carried.wire!, again.draft);
        expect([carried, again].map((one) => [shown(one), rowOf(one)!.own])).toEqual([[draftOf({ customer: "Awl" }), false], [draftOf({ customer: "Awl" }), false]]);
        const held = gesture(stored(), [writes({ hours: undefined })], true);
        drawn.kept(held.wire!, recorded(held).draft);
        expect(rowOf(held)!.own).toBe(true);
    });

    test("a gesture over it changes what it writes, and nothing else it shows", () => {
        const next = gesture(carriedOver(), [writes({ note: "Call first" })]);
        expect([shown(next), next.draft]).toEqual([draftOf({ customer: "Awl", note: "Call first" }), draftOf({ customer: "Bolt", note: "Call first" })]);
    });

    test("an edit of a field no column shows is over it too, in a row of its own: the one before shows what it did", () => {
        for (const from of [carriedOver(), gesture(stored(), [writes({ hours: undefined })], true)]) {
            const next = gesture(from, [edits({ note: "Call first" })]);
            expect(shown(next)).toEqual(draftOf({ customer: "Awl", note: "Call first" }));
            expect(next.wire).not.toBe(from.wire);
            expect(shown(from)).toEqual(draftOf({ customer: "Awl" }));
        }
    });

    test("an edit that leaves the draft as it is draws the entry again only where it is whole; one that moves it keeps its row", () => {
        const again: Lay = (from) => ({ ...from, wire: row() });
        expect(shown(gesture(carriedOver(), [again]))).toEqual(draftOf({ customer: "Awl" }));
        expect(shown(gesture(carriedOver(), [writes({ hours: 3 }), again]))).toEqual(draftOf({ customer: "Bolt", hours: 3 }));
        const held = gesture(stored(), [writes({ hours: 3 })], true);
        expect(gesture(held, [(from) => ({ ...from, place: some(variant("keyOrder", null)) })]).wire).toBe(held.wire);
    });

    test("under another key it is what it was, and a row that showed its own still does", () => {
        const carried = carriedOver(), moved = version({ customer: "Bolt", note: "J-2" }, row("J-2"));
        drawn.moved(carried, moved);
        expect(shown(moved)).toEqual(draftOf({ customer: "Awl" }));
        const typed = gesture(stored(), [writes({ hours: undefined })], true), under = version({ customer: "Awl", note: "J-3" }, row("J-3"));
        drawn.moved(typed, under);
        expect(shown(under)).toBe(under.draft);
    });

    test("once its source's row is drawn in its place, it is its entry's, and so is what the next gesture leaves, in a row of its own; the row it was kept under still shows what it did", () => {
        const kept = gesture(carriedOver(), [writes({ hours: 4 })]);
        expect([drawn.of(kept, () => false)!.draft, shown(kept)]).toEqual([draftOf({ customer: "Bolt", hours: 4 }), draftOf({ customer: "Awl", hours: 4 })]);
        expect(shown(gesture(kept, [writes({ note: "Call first" })], true))).toEqual(draftOf({ customer: "Bolt", hours: 4, note: "Call first" }));
        const placed = gesture(kept, [(from) => ({ ...from, place: some(variant("keyOrder", null)) })], true);
        expect([shown(placed), shown(kept)]).toEqual([draftOf({ customer: "Bolt", hours: 4 }), draftOf({ customer: "Awl", hours: 4 })]);
    });

    test("read back with its page it is not known, nor is what a gesture over it leaves, whole or not, under another key too; once its words are worked out it is what they say", () => {
        const back = version({ customer: "Bolt" }, row()), typed = gesture(back, [writes({ note: "Call first" })]), whole = gesture(typed, [writes({ hours: 4 })]);
        const edited = gesture(whole, [edits({ note: "Call" })]), moved = version({ customer: "Bolt", hours: 4 }, row("J-2"));
        drawn.moved(edited, moved);
        expect([back, typed, whole, edited, moved].map(rowOf)).toEqual([undefined, undefined, undefined, undefined, undefined]);
        expect(edited.wire, "in a row of its own, as one before may be worked out").not.toBe(whole.wire);
        const before = storedRow(stored());
        const read = drawn.readBack({ ...back, wire: back.wire! }, draftOf({ customer: "Awl" }), before);
        expect([read.own, rowOf(back)]).toEqual([false, read]);
        const next = gesture(back, [writes({ note: "Call first" })]);
        expect([shown(next), was(next)]).toEqual([draftOf({ customer: "Awl", note: "Call first" }), STORED]);
    });
});

describe("the row a row was last whole in", () => {
    test("is the one before the gesture that left it not whole: what was stored, or what was typed since", () => {
        expect(was(gesture(stored(), [writes({ hours: undefined })], true))).toEqual(STORED);
        const typed = gesture(stored(), [writes({ customer: "Chuck" })], true), part = gesture(typed, [writes({ hours: undefined })]);
        expect(was(part)).toEqual(typed.draft);
        expect(was(gesture(part, [writes({ note: "Call first" })])), "through the gestures after").toEqual(typed.draft);
        expect(was(typed), "a whole one needs none").toBeUndefined();
    });

    test("is so kept under another session's change, through a gesture over it, an edit of a field no column shows, and under another key", () => {
        const carried = carriedOver(), next = gesture(carried, [writes({ note: "Call first" })]), edited = gesture(next, [edits({ note: "Call" })]);
        const moved = version({ customer: "Bolt", note: "Call" }, row("J-2"));
        drawn.moved(edited, moved);
        expect([carried, next, edited, moved].map(was)).toEqual([STORED, STORED, STORED, STORED]);
    });

    test("of a new one is none until it was whole; of one given whole, that", () => {
        const added = gesture({ draft: undefined, wire: undefined, place: none }, [writes({ customer: "Easel" })]);
        expect([shown(added), was(added)]).toEqual([draftOf({ customer: "Easel" }), undefined]);
        const whole = gesture(added, [writes({ hours: 1 })]);
        expect(was(gesture(whole, [writes({ customer: undefined })]))).toEqual(whole.draft);
        const answered = stored();
        drawn.made(answered.wire!, answered.draft);
        expect(was(gesture(recorded(answered), [writes({ hours: undefined })]))).toEqual(STORED);
    });

    test("is each line's own, by its key, as others are left, added and taken away", () => {
        const at = (...keys: readonly string[]) => row("J-1", keys);
        const wasOf = (of: EntryVersion, key: string) => (rowOf(of)?.lines.get(key)?.draft as Draft | undefined)?.steps;
        const steps = (...crews: readonly (string | undefined)[]) => draftOf({ steps: crews }).steps;
        const from = version({ customer: "Awl", hours: 2, steps: ["Red", "Blue"] }, at("a", "b"));
        const first = gesture(from, [writes({ steps: [undefined, "Blue"] }, at("a", "b"))], true);
        // The second changed while the first is not whole, then left so too.
        const second = gesture(first, [writes({ steps: [undefined, "Green"] }, at("a", "b"))]);
        const both = gesture(second, [writes({ steps: [undefined, undefined] }, at("a", "b"))]);
        expect([wasOf(both, "a"), wasOf(both, "b")]).toEqual([steps("Red", "Blue"), steps(undefined, "Green")]);
        // One before them gone, and one not known before added.
        const other = gesture(both, [writes({ steps: [undefined, undefined] }, at("b", "c"))]);
        expect([...rowOf(other)!.lines.keys()]).toEqual(["b", "c"]);
        expect([wasOf(other, "b"), wasOf(other, "c")]).toEqual([steps(undefined, "Green"), undefined]);
        expect(was(other), "the group itself").toEqual(from.draft);
    });

    test("is the one before the gesture, however many lines that leaves not whole, one write at a time", () => {
        const at = () => row("J-1", ["a", "b", "c"]), from = version({ customer: "Awl", hours: 2, steps: ["Red", "Blue", "Green"] }, at());
        const pasted = gesture(from, [writes({ steps: [undefined, "Blue", "Green"] }, at()), writes({ steps: [undefined, undefined, "Green"] }, at()), writes({ steps: [undefined, undefined, undefined] }, at())], true);
        const before = storedRow(from);
        expect(["a", "b", "c"].map((key) => Object.is(rowOf(pasted)!.lines.get(key), before))).toEqual([true, true, true]);
    });
});

test("a gesture is laid once over a row of its entry's own draft, however often it was drafted, and once more over what one kept shows", () => {
    const lay = (fields: Fields) => vi.fn(writes(fields));
    const [first, second, over, after] = [lay({ hours: 3 }), lay({ hours: undefined }), lay({ note: "Call first" }), lay({ note: "Call" })];
    const drafted = gesture(gesture(stored(), [first], true), [second]);
    const merged = version({ customer: "Bolt" }, drafted.wire!, drafted.draft as Draft);
    drawn.kept(drafted.wire!, merged.draft);
    gesture(merged, [over]);
    gesture(drafted.wire === undefined ? drafted : gesture(stored(), [writes({ hours: 4 })], true), [after]);
    // Each is called once to make the version the session records.
    expect([first, second, over, after].map((one) => one.mock.calls.length)).toEqual([1, 1, 2, 1]);
});
