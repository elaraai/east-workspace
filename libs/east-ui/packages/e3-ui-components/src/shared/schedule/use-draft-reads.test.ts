/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A builder's drafts as its kinds read them (`use-draft-reads.ts`,
 * east-workspace#2172): while nothing is read beside them a gesture reads only
 * the drafts it made, however many there are; what one read of the page's state
 * is heard, gesture after gesture, and after an Undo; a payload built again
 * reads each again; and a draft is the same object while it reads the same.
 */
import { describe, expect, test } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { East, BlobType, SortedMap, StringType, StructType, compareFor, encodeBeast2For, equalFor, none, toEastTypeValue, variant, type ValueTypeOf } from "@elaraai/east";
import { State } from "@elaraai/east-ui/internal";
import { getRegisteredPlatformImplementations, type EntryVersion } from "@elaraai/east-ui-components";
import { getStore } from "@elaraai/east-ui-components/internal";
import type { ScheduleEditing, ScheduleEntryRef } from "./editing.js";
import { useDraftReads, type DraftReadsKind } from "./use-draft-reads.js";

/** A bench of a joinery shop: what it is, and whether its colour is the page's to say. */
const Bench = StructType({ label: StringType, color: StringType });
/** What is read of one. */
const BenchRead = StructType({ label: StringType, color: StringType });
type Read = ValueTypeOf<typeof BenchRead>;
/** Where the page holds the colour of a bench whose own says `page`. */
const PAGE_COLOR = "draft-reads-color";
const writePage = (color: string) => act(async () => { getStore().write(PAGE_COLOR, encodeBeast2For(StringType)(color)); });

/** Reads a bench: its own colour, or the page's. */
const readBench = East.function([BlobType, StringType], BenchRead, ($, bytes, _id) => {
    const bench = $.const(bytes.decodeBeast(Bench, "v2"));
    const color = $.let(bench.color);
    $.if(color.equal("page"), ($2) => { $2.assign(color, State.bind([StringType], PAGE_COLOR, "grey").read()); });
    return { label: bench.label, color };
});

/** The benches' kind, read by a function of its own as a payload carries one, and the keys it read since last asked. */
function benches(key = "benches") {
    const read = East.compile(readBench, getRegisteredPlatformImplementations()), asked: string[] = [];
    const kind: DraftReadsKind<Read> = { key, rowType: toEastTypeValue(Bench), same: equalFor(BenchRead), read: (bytes, id) => { asked.push(id); return read(bytes, id); } };
    return { kind, asked: () => asked.splice(0) };
}

type Version = EntryVersion<ScheduleEntryRef>;
/** A version of a bench as its session holds it; `undefined` removes it. */
const version = (id: string, row: ValueTypeOf<typeof Bench> | undefined): Version =>
    row === undefined ? { draft: undefined, wire: undefined, place: none } : { draft: variant("value", row), wire: { id }, place: none };

/** The editing after a gesture: each kind's versions, its drafts moved. */
function editing(held: Readonly<Record<string, ReadonlyMap<string, Version>>>): Pick<ScheduleEditing, "drafts" | "sessions" | "draftsOf"> {
    const drafts = new SortedMap(Object.entries(held).map(([kind, entries]) => [kind, new SortedMap([...entries.keys()].map((id) => [id, new Uint8Array()] as const), compareFor(StringType))] as const), compareFor(StringType));
    return {
        drafts, draftsOf: (kind) => drafts.get(kind)!,
        sessions: Object.entries(held).map(([kind, entries]) => ({ kind, key: kind, fields: [], session: { entries } })) as unknown as ScheduleEditing["sessions"],
    };
}
/** The benches' drafts read over an editing, and the next: `go` is a gesture, its kinds the same unless given. */
function reading(first: ReadonlyMap<string, Version>, kind: DraftReadsKind<Read>) {
    const hook = renderHook((props: { schedule: ReturnType<typeof editing>; kinds: readonly DraftReadsKind<Read>[] }) => useDraftReads(props.schedule, props.kinds),
        { initialProps: { schedule: editing({ [kind.key]: first }), kinds: [kind] } });
    let kinds = [kind];
    return {
        now: () => hook.result.current.get(kind.key)!,
        color: (id: string) => hook.result.current.get(kind.key)!.get(id)?.color,
        go: (entries: ReadonlyMap<string, Version>, again: DraftReadsKind<Read> = kinds[0]!) => {
            if (!Object.is(again, kinds[0])) kinds = [again];
            hook.rerender({ schedule: editing({ [kind.key]: entries }), kinds });
        },
    };
}

describe("drafts that read nothing beside their row", () => {
    test("a gesture reads the drafts it made and no other: of 2,000, the one; each other is the same object", () => {
        const { kind, asked } = benches();
        const entries = new Map(Array.from({ length: 2_000 }, (_, i) => [`B${i}`, version(`B${i}`, { label: `Bench ${i}`, color: "blue" })] as const));
        const at = reading(entries, kind);
        expect(asked()).toHaveLength(2_000);
        const before = at.now();
        at.go(new Map([...entries, ["B7", version("B7", { label: "Bench 7", color: "red" })]]));
        expect(asked()).toEqual(["B7"]);
        expect([...at.now()].filter(([id, draft]) => !Object.is(draft, before.get(id))).map(([id, draft]) => [id, draft!.color])).toEqual([["B7", "red"]]);
        // Taken back, it is the version it was.
        at.go(entries);
        expect([asked(), Object.is(at.now().get("B7"), before.get("B7"))]).toEqual([[], true]);
    });

    test("one its draft removes is none, and one no longer drafted is gone", () => {
        const { kind } = benches();
        const kept = version("B1", { label: "Planing", color: "blue" });
        const at = reading(new Map([["B1", kept], ["B2", version("B2", undefined)]]), kind);
        expect([...at.now()].map(([id, draft]) => [id, draft?.label])).toEqual([["B1", "Planing"], ["B2", undefined]]);
        at.go(new Map([["B1", kept]]));
        expect([...at.now().keys()]).toEqual(["B1"]);
    });

    test("a draft holds its row and its bytes", () => {
        const { kind } = benches(), row = { label: "Planing", color: "blue" };
        expect(reading(new Map([["B1", version("B1", row)]]), kind).now().get("B1")).toEqual({ ...row, row, bytes: encodeBeast2For(Bench)(row) });
    });
});

describe("drafts that read the page's state", () => {
    test("follow it with no gesture made, and after gestures of other drafts; one that reads the same is the same object", async () => {
        await writePage("grey");
        const { kind, asked } = benches();
        const entries = new Map([["B1", version("B1", { label: "Planing", color: "page" })], ["B2", version("B2", { label: "Sanding", color: "blue" })]]);
        const at = reading(entries, kind);
        const own = at.now().get("B2");
        expect(at.color("B1")).toBe("grey");
        await writePage("green");
        expect([at.color("B1"), Object.is(at.now().get("B2"), own)]).toEqual(["green", true]);
        // Two gestures on, neither of which touched it, it is still heard.
        for (const color of ["red", "teal"]) at.go(new Map([...entries, ["B3", version("B3", { label: "Glue-up", color })]]));
        asked();
        await writePage("gold");
        expect([at.color("B1"), at.color("B3"), Object.is(at.now().get("B2"), own)]).toEqual(["gold", "teal", true]);
    });

    test("one a gesture makes is heard from then, the drafts read before it never read again", async () => {
        await writePage("grey");
        const { kind, asked } = benches();
        const before = new Map([["B1", version("B1", { label: "Planing", color: "blue" })]]);
        const at = reading(before, kind);
        at.go(new Map([...before, ["B2", version("B2", { label: "Sanding", color: "page" })]]));
        expect(asked()).toEqual(["B1", "B2"]);
        await writePage("green");
        expect([asked(), at.color("B2")]).toEqual([["B2"], "green"]);
    });

    test("one brought back by Undo says what the page says now, not what it said when it was drafted", async () => {
        await writePage("grey");
        const { kind } = benches();
        const drafted = new Map([["B1", version("B1", { label: "Planing", color: "page" })]]);
        const at = reading(drafted, kind);
        at.go(new Map([["B1", version("B1", { label: "Planing", color: "blue" })]]));
        at.go(new Map([["B1", version("B1", { label: "Planing", color: "red" })]]));
        await writePage("green");
        at.go(drafted);
        expect(at.color("B1")).toBe("green");
    });
});

test("a payload built again reads every draft again, by its own function: one that reads the same is the same object", () => {
    const first = benches(), again = benches();
    const entries = new Map([["B1", version("B1", { label: "Planing", color: "blue" })], ["B2", version("B2", { label: "Sanding", color: "red" })]]);
    const at = reading(entries, first.kind);
    const before = at.now();
    at.go(entries, { ...again.kind, read: (bytes, id) => { const read = again.kind.read(bytes, id); return id === "B2" ? { ...read, color: "teal" } : read; } });
    expect([again.asked(), Object.is(at.now().get("B1"), before.get("B1")), at.color("B2")]).toEqual([["B1", "B2"], true, "teal"]);
});

test("each kind's drafts are read by its own function, and one with none has an empty map", () => {
    const planes = benches("planes"), saws = benches("saws"), clamps = benches("clamps");
    const schedule = editing({ planes: new Map([["A", version("A", { label: "Jack", color: "blue" })]]), saws: new Map([["A", version("A", { label: "Rip", color: "red" })]]), clamps: new Map() });
    const kinds = [planes.kind, saws.kind, clamps.kind];
    const { result } = renderHook(() => useDraftReads(schedule, kinds));
    expect([...result.current].map(([kind, drafts]) => [kind, [...drafts].map(([id, draft]) => [id, draft!.label])])).toEqual([["planes", [["A", "Jack"]]], ["saws", [["A", "Rip"]]], ["clamps", []]]);
});
