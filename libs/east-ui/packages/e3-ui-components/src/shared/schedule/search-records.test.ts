/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Every builder's Search Records (`search-records.ts`, #1398, #1621): the one
 * engine that seeks, lists and picks for the Plan, the Calendar, the
 * Allocation, the Roster, the Flowchart, the Schematic and the Sheet, each
 * builder naming its sources, its lines and its pick, and rendering.
 *
 * - What a query finds among rows held whole, by their keys in East's order at
 *   their key type (`keyMatches`); the key type the box parses at, and a query
 *   as a source keyed by another type reads it (`boxKeyType`, `kindQuery`);
 *   the stretches a list reads, one run after another (`stretchesAt`); and the
 *   token that tells the box a source held whole was read again (`readToken`).
 * - The box over sources held whole (`useSearchRecords`): a find's count and
 *   its lines, in the builder's order; the latest find alone; the latest pick
 *   alone, a query asked again leaving it standing; what tells the builder its
 *   pick stands no more; what moves `requery` and `relist`; a pick whose row
 *   cannot be read again said on the console; and a box the builder names as
 *   another starting again, the last one's pick left behind.
 * - A host's paged source, as a Sheet draws it, sought by its own key search:
 *   asked the box's query as the key search's East value, its matches the one
 *   run it answers, a list reading them by their places there; a pick of one
 *   told by its place at once, with nothing read, to a builder that takes
 *   places; and the box asking its query again as the source moves to another
 *   snapshot.
 * - On e3 itself, a source sought through its record — the Schematic
 *   examples' racks, their source of the rail narrowed by owner: its matches
 *   placed in the record and listed in place, a gap kept; each row its
 *   narrowing hides said so, as e3 says which choices hide it; a narrowing that
 *   moved since the find the one a list asks under; a pick's place known with
 *   nothing read, whatever the narrowing hides (`pickPlace`), and a builder that
 *   takes places told every pick at once — a row the box listed as hidden under
 *   the narrowing as it stands as the list read it; and the box asking its
 *   query again as the record moves, and listing its lines again as the
 *   narrowing does.
 * - On a page whose sources hold a scope (#1621) — the scoped-page example's
 *   runs and crew, scoped to a press: the press's runs alone, sought through
 *   the index on exactly the press, a block of matches for each press of the
 *   page's and a list across the blocks, each row it reads carrying its place
 *   among the page's rows; rows a builder holds whole sought among those the
 *   scope holds; and the box asking its query again as the page's scope moves.
 * - Where a key is among a builder's rows (`useSeekPlace`, the Sheet's Go to
 *   issue): its first match's place, the latest ask alone answering, and none
 *   asked before what the matches are read from moved, or as the builder let
 *   it go.
 *
 * Each builder's lines and picks are its own DOM tests'.
 */

import { useMemo } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import {
    ArrayType, DateTimeType, DictType, East, EastTypeType, FloatType, IntegerType, NullType, OptionType, SetType, SortedMap, StringType, StructType, VariantType, compareFor, equalFor, none, printFor, some,
    toEastTypeValue, variant, type ValueTypeOf, type option,
} from "@elaraai/east";
import e3 from "@elaraai/e3";
import { SeekQueryType, type SeekRangeType } from "@elaraai/east-ui";
import { RecordSliceWhereType, bindRecord, toSeekQuery, type DatasetKeyQuery, type RecordSliceBindType, type RecordSliceEntry } from "@elaraai/east-ui/internal";
import { formatters, getRegisteredPlatformImplementations, registerReactiveTracker, type KeySearchSource, type ReactiveTracker } from "@elaraai/east-ui-components";
import { Data } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/schematic/schematic";
import * as scoped from "@elaraai/e3-ui/examples/calendar/calendar-scope";
import { act, e3Harness, settle } from "../../e3-web-mount.test-utils.js";
import { datasetPathToString } from "../../platform/dataset-store.js";
import { hiddenByText, hiddenLine, hiddenOf, useSourceHidden, type HiddenWords, type SourceHidden } from "./hidden.js";
import { STRING_KEYS, kindKeys, type KindKeys } from "./kind-keys.js";
import {
    boxKeyType, foundRange, hasNameCollision, keyMatches, kindQuery, listFound, namedBy, namedSetFields, pickPlace, readToken, readsRows, recordMatchBlocks, scopeHeld, searchBox,
    searchHeading, searchRuns, stretchesAt, useSearchRecords, useSeekPlace,
    type Found, type PagedSought, type PickTurn, type RecordSought, type SearchRecordsOptions, type SeekingSource, type WholeSought,
} from "./search-records.js";

/** A scoped record whose rail searches a name beside the page's scope, and also offers a Set field. */
const ScopedNamedRow = StructType({ press: StringType, name: StringType, tags: SetType(StringType) });
const scopedNamed = e3.record("search_records_scoped_named", DictType(StringType, ScopedNamedRow), {
    initial: new Map([
        ["r1", { press: "P-1", name: "Alpha", tags: new Set(["hot"]) }],
        ["r2", { press: "P-1", name: "Beta", tags: new Set(["cold"]) }],
        ["r3", { press: "P-2", name: "Alpha two", tags: new Set(["hot"]) }],
        ["r4", { press: "P-2", name: "Gamma", tags: new Set(["cold"]) }],
    ]),
    indexes: (index) => ({
        scoped_named_by_press: index.on(["press"]),
        scoped_named_by_press_name: index.on(["press", "name"]),
        scoped_named_by_press_tags: index.on(["press", "tags"]),
    }),
});

/** A record keyed by Integer whose rail searches its String name. */
const NumberedNamedRow = StructType({ name: StringType });
const numberedNamed = e3.record("search_records_numbered_named", DictType(IntegerType, NumberedNamedRow), {
    initial: new Map([
        [10n, { name: "Ten" }],
        [20n, { name: "Twenty" }],
        [30n, { name: "Thirty" }],
    ]),
    indexes: (index) => ({
        numbered_named_by_name: index.on(["name"]),
    }),
});

const h = e3Harness({
    "schematic/schematic": ex,
    "calendar/calendar-scope": scoped,
    "shared/search-records": { scopedNamed, numberedNamed },
}, { measure: false });

type Bind = ValueTypeOf<RecordSliceBindType>;
type Where = ValueTypeOf<typeof RecordSliceWhereType>;
const compareString = compareFor(StringType);
const stringEqual = equalFor(StringType);
const sameType = equalFor(EastTypeType);
const whereEqual = equalFor(RecordSliceWhereType);
const printString = printFor(StringType);
const printInteger = printFor(IntegerType);
const seekQueryEqual = equalFor(SeekQueryType);

/** Where a host's paged source says a query lands, as its key search answers it. */
type SeekRange = ValueTypeOf<SeekRangeType>;

/** The key types the tests key their rows by. */
const atString = STRING_KEYS.keyType;
const integers = kindKeys(toEastTypeValue(IntegerType));
const spots = kindKeys(toEastTypeValue(StructType({ row: IntegerType, col: StringType })));

describe("keyMatches", () => {
    const found = (query: DatasetKeyQuery) => keyMatches(["A03", "A01", "B02", "A02", "a04"], (key) => key, query);

    test("rows held whole are found by their keys in East's order, as the server finds a key in a record's: a key's start, a quoted key, a range", () => {
        expect(found({ prefix: "A0" })).toEqual(["A01", "A02", "A03"]);
        expect(found({ prefix: "a0" })).toEqual(["a04"]);
        expect(found({ prefix: "C" })).toEqual([]);
        expect(found({ prefix: "" })).toEqual(["A01", "A02", "A03", "B02", "a04"]);
        expect(found({ key: printString("A02") })).toEqual(["A02"]);
        expect(found({ key: printString("A09") })).toEqual([]);
        // A key's text unquoted is no String's literal: it finds none.
        expect(found({ key: "A02" })).toEqual([]);
        expect(found({ from: [printString("A02")], to: [printString("B")] })).toEqual(["A02", "A03"]);
        expect(found({ from: [printString("B")] })).toEqual(["B02", "a04"]);
    });

    test("at another key type, in its order — never its texts'", () => {
        const numbers = (query: DatasetKeyQuery) => keyMatches([10n, 2n, 9n].map((n) => printInteger(n)), (key) => key, query, integers);
        expect(numbers({ key: printInteger(10n) })).toEqual(["10"]);
        expect(numbers({ from: [printInteger(2n)] })).toEqual(["2", "9", "10"]);
        expect(numbers({ from: [printInteger(2n)], to: [printInteger(10n)] })).toEqual(["2", "9"]);
        expect(numbers({ prefix: "1" })).toEqual([]);
    });

    test("rows as the builder holds them, each by its key's text: a text no key prints as is no key a query finds, and of rows whose key's text repeats, the last stands for them", () => {
        const rows = [{ id: "7", n: 1 }, { id: "x", n: 2 }, { id: "3", n: 3 }, { id: "7", n: 4 }];
        expect(keyMatches(rows, (row) => row.id, { from: [printInteger(0n)] }, integers).map((row) => row.n)).toEqual([3, 4]);
    });
});

describe("kindQuery", () => {
    test("a query the box parsed at the source's key type is the source's as it is", () => {
        const start: DatasetKeyQuery = { prefix: "M" };
        expect(kindQuery(start, atString, STRING_KEYS)).toBe(start);
        const ten: DatasetKeyQuery = { key: printInteger(10n) };
        expect(kindQuery(ten, integers.keyType, integers)).toBe(ten);
    });

    test("parsed at String over sources keyed by several types, the text as typed, read at the source's own", () => {
        expect(kindQuery({ prefix: "10" }, atString, integers)).toEqual({ key: "10" });
        expect(kindQuery({ from: [printString("2")], to: [printString("9")] }, atString, integers)).toEqual({ from: ["2"], to: ["9"] });
        expect(kindQuery({ prefix: "1, M" }, atString, spots)).toEqual({ fields: ["1"], prefix: "M" });
    });

    test("text that reads as no key of the source's finds none of its rows", () => {
        expect(kindQuery({ prefix: "M1" }, atString, integers)).toBeUndefined();
        expect(kindQuery({ prefix: "" }, atString, integers)).toBeUndefined();
        expect(kindQuery({ key: printString("10") }, atString, integers)).toBeUndefined();
    });
});

describe("boxKeyType", () => {
    test("the sources' key type where they share one, compared as East compares types; else String, and String with no source", () => {
        expect(sameType(boxKeyType([integers, kindKeys(toEastTypeValue(IntegerType))]), integers.keyType)).toBe(true);
        expect(sameType(boxKeyType([spots]), spots.keyType)).toBe(true);
        expect(sameType(boxKeyType([integers, STRING_KEYS]), atString)).toBe(true);
        expect(sameType(boxKeyType([]), atString)).toBe(true);
    });
});

describe("stretchesAt", () => {
    const runs = [{ name: "racks", count: 3 }, { name: "pumps", count: 0 }, { name: "cooling", count: 2 }];
    const at = (row: number, limit: number) => stretchesAt(runs, row, limit).map(({ run, offset, n, at: from }) => `${run.name} ${offset}+${n}@${from}`);

    test("a list's rows are read one run after another, each block after the one before: a run with no match reads nothing", () => {
        expect(at(0, 20)).toEqual(["racks 0+3@0", "cooling 0+2@3"]);
        expect(at(2, 2)).toEqual(["racks 2+1@2", "cooling 0+1@3"]);
        expect(at(4, 1)).toEqual(["cooling 1+1@4"]);
        expect(at(5, 3)).toEqual([]);
        expect(at(1, 0)).toEqual([]);
    });
});

describe("foundRange", () => {
    test("a find answers the box its runs' matches together, the list from its first row; no match where no run holds one", () => {
        expect(foundRange([{ count: 3 }, { count: 0 }, { count: 2 }])).toEqual({ found: true, row: 0, count: 5 });
        expect(foundRange([{ count: 0 }])).toEqual({ found: false, row: 0, count: 0 });
        expect(foundRange([])).toEqual({ found: false, row: 0, count: 0 });
    });
});

describe("readsRows", () => {
    test("a row a list read no row of lists nothing, its place kept; any other is the builder's item, from its key's text and its row", () => {
        const read = readsRows((id, row) => `${id}:${printInteger(row as bigint)}`);
        const entry: RecordSliceEntry = { ik: variant("by_key", null) };
        expect(read({ id: "r1", key: "r1", row: 7n, entry, place: 0n })).toEqual(some(some("r1:7")));
        expect(read({ id: "r2", key: "r2", row: undefined, entry, place: 1n })).toEqual(some(none));
    });
});

describe("readToken", () => {
    test("moves as a read answers another value, never as it answers the value it answered before; and is `-` while the read is pending", () => {
        const rows = [1, 2];
        const first = readToken(some(rows));
        expect(readToken(some(rows))).toBe(first);
        expect(readToken(some([1, 2]))).not.toBe(first);
        expect(readToken(none)).toBe("-");
    });
});

/** What lets go of the trackers a test registered, as it ends. */
const cleanups: (() => void)[] = [];
afterEach(() => { while (cleanups.length > 0) cleanups.pop()!(); });

let cells = 0;

/**
 * A value read as a binding's is, tracked: `get` records the read, as a binding records a key it reads, and `set` holds
 * another value and tells whoever read it, as a write of the key does.
 *
 * @param initial - What it holds first
 * @returns Its read and its write
 */
function trackedCell<V>(initial: V) {
    const readers = new Set<() => void>();
    let value = initial;
    let version = 0;
    let recording: Map<string, number> | null = null;
    const tracker: ReactiveTracker = {
        id: `cell${cells++}`,
        enableTracking() { recording = new Map(); },
        disableTracking() {
            const read = recording ?? new Map<string, number>();
            recording = null;
            return read;
        },
        getStore: () => ({
            subscribe(_key, callback) {
                readers.add(callback);
                return () => { readers.delete(callback); };
            },
            getKeyVersion: () => version,
        }),
    };
    cleanups.push(registerReactiveTracker(tracker));
    return {
        get(): V {
            if (recording !== null && !recording.has("value")) recording.set("value", version);
            return value;
        },
        set(next: V): void {
            value = next;
            version++;
            for (const callback of [...readers]) callback();
        },
    };
}

/** A row a builder holds whole: its source's name, and its key's text. */
interface Item {
    readonly source: string;
    readonly id: string;
}
const items = (source: string, ids: readonly string[]): readonly Item[] => ids.map((id) => ({ source, id }));

/**
 * A source held whole.
 *
 * @param rows - Its rows, as the builder reads them
 * @param keys - Its keys; String's by default
 * @param token - What tells the box its rows were read again; none by default
 * @returns The source
 */
function held(rows: () => option<readonly Item[]>, keys: KindKeys = STRING_KEYS, token?: () => string): WholeSought<Item> {
    return { rows, idOf: (item) => item.id, keys, token };
}

/** What the builder has been told: each pick and its turn, and how many times its pick stood no more. */
interface Told {
    readonly picks: { readonly found: Found<Item>; readonly turn: PickTurn }[];
    cleared: number;
}

/** What the box is mounted with but its builder's words and pick, which the mount gives. */
type BoxProps = Pick<SearchRecordsOptions<Item>, "sources"> & Partial<Omit<SearchRecordsOptions<Item>, "sources">>;

/**
 * Mounts a builder's Search Records over its sources: each line its source's name and the row's key, `· hidden` where
 * something hides it; its picks and its clears told.
 *
 * @param initial - Its sources, and what else it is mounted with
 * @returns What it has told the builder, the box, and what mounts it again
 */
function mountBox(initial: BoxProps) {
    const told: Told = { picks: [], cleared: 0 };
    const view = renderHook((props: BoxProps) => useSearchRecords<Item>({
        name: "Spec", resetKey: "spec",
        line: ({ item, hidden }) => ({ label: `${item.source} ${item.id}${hidden === undefined ? "" : " · hidden"}`, text: item.id }),
        onPick: (found, turn) => { told.picks.push({ found, turn }); },
        onCleared: () => { told.cleared++; },
        ...props,
    }), { initialProps: initial });
    const box = (): KeySearchSource => {
        const source = view.result.current;
        if (source === undefined) throw new Error("the builder's Search Records has no source");
        return source;
    };
    return { told, box, rerender: view.rerender };
}

/**
 * The box's lines `[row, row + limit)`, each its place and its words.
 *
 * @param box - The box's source
 * @param row - The first line
 * @param limit - How many
 * @returns The lines
 */
async function lines(box: KeySearchSource, row: number, limit: number): Promise<[number, string][]> {
    return (await box.listRange(row, limit)).map((line): [number, string] => {
        if (typeof line === "string") throw new Error(`Search Records listed a line with no place: ${line}`);
        return [line.row, line.label];
    });
}

/** The picks handed to the builder: each row's place, its key and how the box asked it. */
const picked = (told: Told) => told.picks.map(({ found, turn }) => [found.at, found.item.id, turn.how]);

describe("useSearchRecords", () => {
    test("no source, no box; it parses typed text at the sources' key type where they share one, else at String, and lists the first matches of an empty box where it parses at String", () => {
        const of = (keys: readonly KindKeys[]) => renderHook(() => useSearchRecords<Item>({
            name: "Spec", resetKey: "spec", sources: keys.map((k) => held(() => some([]), k)), line: () => ({ label: "", text: "" }), onPick: () => {},
        })).result.current;
        expect(of([])).toBeUndefined();
        const text = of([STRING_KEYS, STRING_KEYS])!;
        expect(sameType(text.keyType, atString)).toBe(true);
        expect(text.browseQuery).toEqual({ prefix: "" });
        const numbers = of([integers, kindKeys(toEastTypeValue(IntegerType))])!;
        expect(sameType(numbers.keyType, integers.keyType)).toBe(true);
        expect(numbers.browseQuery).toBeUndefined();
        const mixed = of([integers, STRING_KEYS])!;
        expect(sameType(mixed.keyType, atString)).toBe(true);
        expect(mixed.browseQuery).toEqual({ prefix: "" });
    });

    test("a find counts every source's matches, and its lines hold them in the builder's order, each source's in its keys' order at its key type — one keyed otherwise reading the text as typed", async () => {
        const texts = held(() => some(items("text", ["2", "10", "1"])));
        const numbers = held(() => some(items("number", [10n, 2n, 1n].map((n) => printInteger(n)))), integers);
        const { box } = mountBox({ sources: [texts, numbers] });
        expect(sameType(box().keyType, atString)).toBe(true);
        // `1`: the texts that start so, and the number 1.
        expect(await box().find({ prefix: "1" })).toEqual({ found: true, row: 0, count: 3 });
        expect(await lines(box(), 0, 10)).toEqual([[0, "text 1"], [1, "text 10"], [2, "number 1"]]);
        // `"1".."3"`: the texts between, in their texts' order, then the numbers between, in theirs.
        expect(await box().find({ from: [printString("1")], to: [printString("3")] })).toEqual({ found: true, row: 0, count: 5 });
        expect(await lines(box(), 0, 10)).toEqual([[0, "text 1"], [1, "text 10"], [2, "text 2"], [3, "number 1"], [4, "number 2"]]);
        // A list from the middle: its rows from there, at their places.
        expect(await lines(box(), 2, 2)).toEqual([[2, "text 2"], [3, "number 1"]]);
        // Text no key starts with, and no number is: nothing.
        expect(await box().find({ prefix: "1a" })).toEqual({ found: false, row: 0, count: 0 });
        expect(await lines(box(), 0, 10)).toEqual([]);
    });

    test("the latest find alone is listed: one answered after a newer one was asked, or after a clear, leaves the list as it is", async () => {
        const slow = trackedCell<option<readonly Item[]>>(none);
        const { box, rerender } = mountBox({ sources: [held(() => slow.get())] });
        const first = box().find({ prefix: "" });
        rerender({ sources: [held(() => some(items("rack", ["A01", "A02"])))] });
        expect(await box().find({ prefix: "A02" })).toEqual({ found: true, row: 0, count: 1 });
        await act(async () => { slow.set(some(items("late", ["A01", "A02", "A03"]))); });
        // The first answers its own count, and the list holds the newer find's matches.
        expect(await first).toEqual({ found: true, row: 0, count: 3 });
        expect(await lines(box(), 0, 10)).toEqual([[0, "rack A02"]]);
        const gate = trackedCell<option<readonly Item[]>>(none);
        rerender({ sources: [held(() => gate.get())] });
        const cleared = box().find({ prefix: "" });
        act(() => { box().clear(); });
        await act(async () => { gate.set(some(items("rack", ["A01"]))); });
        expect(await cleared).toEqual({ found: true, row: 0, count: 1 });
        expect(await lines(box(), 0, 10)).toEqual([]);
    });

    test("a pick reads its row again and hands it to the builder, the latest pick alone: a newer pick, a new query or a clear leaves one on its way behind, and a query asked again leaves it standing", async () => {
        const { box, told } = mountBox({ sources: [held(() => some(items("rack", ["A01", "A02", "A03"])))] });
        await box().find({ prefix: "A" });
        // A pick, then a step before it lands: the step's row alone is handed over, as a step.
        act(() => { box().jump(0, "pick"); box().jump(1, "step"); });
        await settle();
        expect(picked(told)).toEqual([[1, "A02", "step"]]);
        // A pick, then a clear: nothing.
        act(() => { box().jump(0, "pick"); box().clear(); });
        await settle();
        expect(picked(told)).toEqual([[1, "A02", "step"]]);
        // A pick, then its query asked again, as what its matches are read from moved: it lands.
        await box().find({ prefix: "A" });
        act(() => { box().jump(2, "pick"); void box().find({ prefix: "A" }, true); });
        await settle();
        expect(picked(told)).toEqual([[1, "A02", "step"], [2, "A03", "pick"]]);
        // It is the box's latest pick until another is made.
        const turn = told.picks[1]!.turn;
        expect(turn.current()).toBe(true);
        act(() => { box().jump(0, "pick"); });
        expect(turn.current()).toBe(false);
        await settle();
        expect(picked(told)).toEqual([[1, "A02", "step"], [2, "A03", "pick"], [0, "A01", "pick"]]);
        // A pick, then a new query: nothing.
        act(() => { box().jump(1, "pick"); void box().find({ prefix: "A0" }); });
        await settle();
        expect(picked(told)).toHaveLength(3);
    });

    test("the browse an empty box lists as it opens is no new query: a pick on its way lands, and the builder is not told its pick stands no more", async () => {
        const { box, told } = mountBox({ sources: [held(() => some(items("rack", ["A01", "A02"])))] });
        await box().find({ prefix: "A" });
        expect(told.cleared).toBe(1);
        // A pick, then the box opened again empty before its row lands — a phone's view of it — browsing the first matches.
        act(() => { box().jump(1, "pick"); void box().find(box().browseQuery!); });
        await settle();
        expect(picked(told)).toEqual([[1, "A02", "pick"]]);
        expect(told.cleared).toBe(1);
    });

    test("the builder is told its pick stands no more as the search is cleared, or a new query is asked in its place — never as one is asked again", async () => {
        const { box, told } = mountBox({ sources: [held(() => some(items("rack", ["A01"])))] });
        await box().find({ prefix: "A" });
        expect(told.cleared).toBe(1);
        await box().find({ prefix: "A" }, true);
        expect(told.cleared).toBe(1);
        act(() => { box().clear(); });
        expect(told.cleared).toBe(2);
        await box().find({ prefix: "A0" });
        expect(told.cleared).toBe(3);
    });

    test("it asks its query again as a source held whole is read again, or as what else the builder says its matches are read from moves — never as it renders again, nor as a read answers the rows it answered before — and lists its lines again as what else they read moves", async () => {
        const shown = items("rack", ["A01"]);
        const cell = trackedCell<option<readonly Item[]>>(some(shown));
        const racks = held(() => cell.get(), STRING_KEYS, () => readToken(cell.get()));
        const layout = {};
        const { box, rerender } = mountBox({ sources: [racks], requeryBy: [layout], relistBy: [layout] });
        const requery = box().requery!;
        const relist = box().relist!;
        rerender({ sources: [racks], requeryBy: [layout], relistBy: [layout] });
        expect([box().requery, box().relist]).toEqual([requery, relist]);
        // Read again, the same rows: nothing moves.
        await act(async () => { cell.set(some(shown)); });
        expect(box().requery).toBe(requery);
        // Read again, other rows: the query is asked again, and that lists nothing again.
        await act(async () => { cell.set(some(items("rack", ["A01", "A02"]))); });
        await waitFor(() => expect(box().requery).toBe(requery + 1));
        expect(box().relist).toBe(relist);
        // What else its matches are read from moves.
        const moved = {};
        rerender({ sources: [racks], requeryBy: [moved], relistBy: [layout] });
        expect([box().requery, box().relist]).toEqual([requery + 2, relist]);
        // What else its lines read moves: they are listed again, the query not asked again.
        rerender({ sources: [racks], requeryBy: [moved], relistBy: [moved] });
        expect([box().requery, box().relist]).toEqual([requery + 2, relist + 1]);
    });

    test("a pick whose row cannot be read again is said on the console, naming who seeks, and nothing is handed over", async () => {
        const said = vi.spyOn(console, "error").mockImplementation(() => {});
        const refused = new Error("the lanes could not be read");
        const { box, told } = mountBox({ sources: [held(() => some(items("rack", ["A01"])))], hidings: () => { throw refused; } });
        await box().find({ prefix: "A" });
        act(() => { box().jump(0, "pick"); });
        await waitFor(() => expect(said).toHaveBeenCalledWith("[Spec] Search Records could not read the row it found:", refused));
        expect(told.picks).toEqual([]);
    });

    test("a box the builder names as another starts again: what the last one found is let go, a pick of its on its way is left behind, and the builder is told its pick stands no more — never as it renders again under the same name", async () => {
        const gate = trackedCell(false);
        const orders = pagedOrders(["A01", "A02"], () => some({ found: true, row: 0n, count: 2n }));
        // Its rows' page answers once the gate opens: a pick that reads its row is on its way until then.
        const slow: PagedSought<Item> = { ...orders.source, page: (from, count) => (gate.get() ? orders.source.page(from, count) : none) };
        const { box, told, rerender } = mountBox({ sources: [slow], resetKey: "rev-1" });
        await box().find({ prefix: "A" });
        expect(told.cleared).toBe(1);
        rerender({ sources: [slow], resetKey: "rev-1" });
        expect(told.cleared).toBe(1);
        act(() => { box().jump(1, "pick"); });
        rerender({ sources: [slow], resetKey: "rev-2" });
        expect(told.cleared).toBe(2);
        await act(async () => { gate.set(true); });
        await settle();
        expect(told.picks).toEqual([]);
        expect(await lines(box(), 0, 10)).toEqual([]);
        // The new box finds and picks as any does.
        await box().find({ prefix: "A" });
        act(() => { box().jump(1, "pick"); });
        await settle();
        expect(picked(told)).toEqual([[1, "A02", "pick"]]);
    });
});

/**
 * A host's paged source of orders, as a Sheet draws it: `ids` in their keys' order, read by their places, and its key
 * search answering `answer` — each query it is asked, and each page it reads, kept.
 *
 * @param ids - Its rows' keys, in their order
 * @param answer - What its key search answers, tracked
 * @param snapshot - Its id — `orders` by default — and the snapshot it serves, where it names one
 * @returns The source, the queries its key search was asked, and the pages read
 */
function pagedOrders(ids: readonly string[], answer: () => option<SeekRange>, snapshot: Partial<Pick<SeekingSource, "id" | "revision" | "query">> = {}) {
    const asked: ValueTypeOf<SeekQueryType>[] = [];
    const pages: [bigint, bigint][] = [];
    const source: PagedSought<Item> = {
        keys: STRING_KEYS,
        paged: {
            id: snapshot.id ?? "orders", revision: snapshot.revision, query: snapshot.query,
            seek: (query) => {
                asked.push(query);
                return answer();
            },
        },
        page: (from, count) => {
            pages.push([from, count]);
            return some(items("orders", ids.slice(Number(from), Number(from + count))));
        },
    };
    return { source, asked, pages };
}

/** Whether every query a key search was asked is the box's, as the key search's East value. */
const askedAs = (asked: readonly ValueTypeOf<SeekQueryType>[], query: DatasetKeyQuery) =>
    asked.length > 0 && asked.every((seek) => seekQueryEqual(seek, toSeekQuery(query)));

describe("a paged source, sought by its own key search", () => {
    test("is asked the box's query as the key search's East value: its matches are the one run it answers, and a list reads them by their places there", async () => {
        const orders = pagedOrders(["A01", "A02", "A03", "B01", "B02", "C01"], () => some({ found: true, row: 3n, count: 2n }));
        const { box } = mountBox({ sources: [orders.source] });
        expect(await box().find({ prefix: "B" })).toEqual({ found: true, row: 0, count: 2 });
        expect(askedAs(orders.asked, { prefix: "B" })).toBe(true);
        expect(await lines(box(), 0, 10)).toEqual([[0, "orders B01"], [1, "orders B02"]]);
        // A list from the middle of the run: its rows from there, at their places among the source's.
        expect(await lines(box(), 1, 1)).toEqual([[1, "orders B02"]]);
        expect(orders.pages).toEqual([[3n, 2n], [4n, 1n]]);
    });

    test("finds nothing where its key search finds nothing, or answers a run of none; and a find waits on a key search still pending", async () => {
        const missing = pagedOrders(["A01"], () => some({ found: false, row: 1n, count: 0n }));
        expect(await mountBox({ sources: [missing.source] }).box().find({ key: printString("Z01") })).toEqual({ found: false, row: 0, count: 0 });
        const empty = pagedOrders(["A01"], () => some({ found: true, row: 0n, count: 0n }));
        expect(await mountBox({ sources: [empty.source] }).box().find({ prefix: "A" })).toEqual({ found: false, row: 0, count: 0 });
        // Neither is a run of the list's: a run of none would hold a place no row fills.
        expect(await searchRuns([missing.source], { key: printString("Z01") }, atString)).toEqual([]);
        expect(await searchRuns([empty.source], { prefix: "A" }, atString)).toEqual([]);
        const answer = trackedCell<option<SeekRange>>(none);
        const slow = pagedOrders(["A01", "A02"], () => answer.get());
        const { box } = mountBox({ sources: [slow.source] });
        const finding = box().find({ prefix: "A" });
        await act(async () => { answer.set(some({ found: true, row: 0n, count: 2n })); });
        expect(await finding).toEqual({ found: true, row: 0, count: 2 });
        expect(await lines(box(), 0, 10)).toEqual([[0, "orders A01"], [1, "orders A02"]]);
    });

    test("the box asks its query again as the source moves to another snapshot — its revision, a live source's narrowing, another source — never as the builder renders again, nor as the snapshot it serves is read again unmoved", async () => {
        const revision = trackedCell<option<string>>(some("rev-1"));
        const narrowing = trackedCell("status: Open");
        const answer = () => some({ found: true, row: 0n, count: 1n });
        const live = pagedOrders(["A01"], answer, { revision: () => revision.get(), query: () => narrowing.get() });
        const { box, rerender } = mountBox({ sources: [live.source] });
        await settle();
        const requery = box().requery!;
        rerender({ sources: [live.source] });
        expect(box().requery).toBe(requery);
        await act(async () => { revision.set(some("rev-1")); });
        expect(box().requery).toBe(requery);
        await act(async () => { revision.set(some("rev-2")); });
        await waitFor(() => expect(box().requery).toBe(requery + 1));
        await act(async () => { narrowing.set("status: Closed"); });
        await waitFor(() => expect(box().requery).toBe(requery + 2));
        const returns = pagedOrders(["A01"], answer, { id: "returns", revision: () => revision.get(), query: () => narrowing.get() });
        rerender({ sources: [returns.source] });
        await waitFor(() => expect(box().requery).toBe(requery + 3));
    });

    test("a pick of its match goes to a builder that takes places by its place at once, with nothing read — its row's page still on its way — the latest pick alone current; a builder that takes none, or names a source as hiding a row, has its row read again", async () => {
        const gate = trackedCell(false);
        const reads: [bigint, bigint][] = [];
        const orders = pagedOrders(["A01", "A02", "A03", "B01", "B02", "C01"], () => some({ found: true, row: 3n, count: 2n }));
        // Its rows' page answers once the gate opens: a pick that read its row would wait on it.
        const slow: PagedSought<Item> = {
            ...orders.source,
            page: (from, count) => {
                reads.push([from, count]);
                return gate.get() ? orders.source.page(from, count) : none;
            },
        };
        const places: { readonly place: bigint; readonly turn: PickTurn }[] = [];
        const onPickPlace = (place: bigint, turn: PickTurn) => { places.push({ place, turn }); };
        const { box, told, rerender } = mountBox({ sources: [slow], onPickPlace });
        await box().find({ prefix: "B" });
        // B02, the run's second match: the source's fifth row.
        act(() => { box().jump(1, "pick"); });
        expect(places.map(({ place, turn }) => [place, turn.how, turn.current()])).toEqual([[4n, "pick", true]]);
        act(() => { box().jump(0, "step"); });
        expect(places.map(({ place, turn }) => [place, turn.how, turn.current()])).toEqual([[4n, "pick", false], [3n, "step", true]]);
        // A row the find did not find is no pick's.
        act(() => { box().jump(2, "pick"); });
        await settle();
        expect(places).toHaveLength(2);
        expect(reads).toEqual([]);
        expect(told.picks).toEqual([]);
        // A builder that takes no place: its row is read again, and handed over once it is.
        rerender({ sources: [slow] });
        act(() => { box().jump(1, "pick"); });
        await settle();
        expect(reads).toEqual([[4n, 1n]]);
        expect(told.picks).toEqual([]);
        await act(async () => { gate.set(true); });
        await waitFor(() => expect(picked(told)).toEqual([[1, "B02", "pick"]]));
        // One that names a source as hiding a row: the row is read, since what hides it is asked of it.
        rerender({ sources: [slow], onPickPlace, hidings: (rows) => rows.map(() => []) });
        act(() => { box().jump(0, "pick"); });
        await waitFor(() => expect(picked(told)).toEqual([[1, "B02", "pick"], [0, "B01", "pick"]]));
        expect(places).toHaveLength(2);
    });
});

/** The racks as a builder's source of the rail: by owner, through their index. */
const racksProgram = East.function([], undefined, ($) => {
    const racks = $.let(Data.bindPaged(ex.schematicRacks, { indexes: ["schematic_racks_by_owner"] }));
    return bindRecord("search-records.racks", racks, { fields: { owner: { label: "Owner" } } });
});

/**
 * The racks' source of the rail, bound over the test's workspace as a mounted page binds it.
 *
 * @returns Its part of the slice
 */
async function racks(): Promise<Bind> {
    await h.install({ fn: racksProgram });
    return East.compile(racksProgram, getRegisteredPlatformImplementations())() as unknown as Bind;
}

/** The racks, as the request log names them. */
const RACKS = datasetPathToString(ex.schematicRacks.path);

/** Harbour Labs' racks, A01 and A02 — never Northwind Media's A03 and A04, Elmway College's A05 and A06, nor A07, let to no one. */
const HARBOUR: Where = new SortedMap([["owner", variant("values", [printString("Harbour Labs")])]], compareString);
/** Northwind Media's racks, A03 and A04. */
const NORTHWIND: Where = new SortedMap([["owner", variant("values", [printString("Northwind Media")])]], compareString);

/**
 * Writes the source's narrowing, as the rail's chips write it.
 *
 * @param part - The source's part of the slice
 * @param to - Its narrowing
 */
async function narrow(part: Bind, to: Where): Promise<void> {
    await act(async () => { part.write({ ...part.read(), where: to, preset: none }); });
    await settle();
}

/**
 * The racks as Search Records seeks them through e3.
 *
 * @param part - Their part of the slice
 * @param pick - Their hidden pick
 * @param read - A row as the builder reads it; by default, its key's text
 * @returns The source
 */
function sought(part: Bind, pick: SourceHidden, read: RecordSought<string>["read"] = ({ id }) => some(some(id))): RecordSought<string> {
    return { part, keys: STRING_KEYS, pick, read };
}

/** The rows a list says something hides. */
const hiddenRows = (listed: readonly Found<string>[]) => listed.flatMap(({ item, hidden }) => (hidden === undefined ? [] : [item]));
/** Whether e3 has said which choices hide a row of a source. */
const said = (pick: SourceHidden, id: string) => hiddenOf([{ pick, id }])?.[0]?.answer !== undefined;

/** The app's formatters, and a builder's words for a row the rail hides, in English. */
const format = formatters("en-US");
const WORDS: HiddenWords = { hiddenByFilters: () => "hidden by the filters", hiddenBy: ({ filters, also }) => hiddenByText(filters, also) };

describe("a source sought through e3", () => {
    test("its matches are placed in its record and listed in place, and each row its narrowing hides is said so: e3 is asked which choices hide it, and its line names them as the rail words them", async () => {
        const part = await racks();
        await narrow(part, HARBOUR);
        const { result } = renderHook(() => useSourceHidden("Spec", part));
        await waitFor(() => expect(result.current.ready).toBe(true));
        const runs = await searchRuns([sought(part, result.current)], { prefix: "A0" }, atString);
        expect(runs.map(({ start, count }) => [start, count])).toEqual([[0n, 7]]);
        // A query that finds no row places no block.
        expect(await searchRuns([sought(part, result.current)], { prefix: "B" }, atString)).toEqual([]);
        const listed = await listFound(runs, 0, 7);
        expect(listed.map(({ at, item }) => [at, item])).toEqual([[0, "A01"], [1, "A02"], [2, "A03"], [3, "A04"], [4, "A05"], [5, "A06"], [6, "A07"]]);
        // Harbour Labs' racks the narrowing holds, and it hides every other. What a line says before e3 has said which
        // choices hide a row is the hidden pick's (`hidden-pick.dom.test.tsx`).
        expect(hiddenRows(listed)).toEqual(["A03", "A04", "A05", "A06", "A07"]);
        await settle();
        await waitFor(() => expect(said(result.current, "A03")).toBe(true));
        const again = await listFound(runs, 2, 1, { sources: [sought(part, result.current)] });
        expect(hiddenLine(again[0]!.hidden!, format, WORDS)).toBe("hidden by Owner: Harbour Labs — picking it clears that filter");
    });

    test("a list reads each source as the builder names it now — a narrowing that moved since the find is the one asked — and a row the builder lists nothing of keeps its place", async () => {
        const part = await racks();
        await narrow(part, HARBOUR);
        const { result } = renderHook(() => useSourceHidden("Spec", part));
        await waitFor(() => expect(result.current.ready).toBe(true));
        const runs = await searchRuns([sought(part, result.current)], { prefix: "A0" }, atString);
        await narrow(part, NORTHWIND);
        await waitFor(() => expect(whereEqual(result.current.where!, NORTHWIND)).toBe(true));
        // Northwind Media's racks the narrowing holds now, and it hides every other.
        expect(hiddenRows(await listFound(runs, 0, 7, { sources: [sought(part, result.current)] }))).toEqual(["A01", "A02", "A05", "A06", "A07"]);
        // A row the builder lists nothing of: the rows after it keep their places.
        const gap = await listFound(runs, 0, 7, { sources: [sought(part, result.current, ({ id }) => some(stringEqual(id, "A04") ? none : some(id)))] });
        expect(gap.map(({ at, item }) => [at, item])).toEqual([[0, "A01"], [1, "A02"], [2, "A03"], [4, "A05"], [5, "A06"], [6, "A07"]]);
    });

    test("the box asks its query again as the record moves to another revision — never as the narrowing moves, which lists its lines again", async () => {
        const part = await racks();
        const { result } = renderHook(() => {
            const pick = useSourceHidden("Spec", part);
            const sources = useMemo(() => [sought(part, pick)], [pick]);
            return { pick, box: useSearchRecords<string>({ name: "Spec", resetKey: "spec", sources, line: ({ item }) => ({ label: item, text: item }), onPick: () => {} }) };
        });
        await waitFor(() => expect(result.current.pick.ready).toBe(true));
        const box = (): KeySearchSource => result.current.box!;
        expect(await box().find({ prefix: "A0" })).toEqual({ found: true, row: 0, count: 7 });
        const requery = box().requery!;
        const relist = box().relist!;
        await narrow(part, HARBOUR);
        await waitFor(() => expect(box().relist).toBeGreaterThan(relist));
        expect(box().requery).toBe(requery);
        // Another session takes A07 off the floor.
        const floor = await h.read(ex.schematicRacks);
        await h.patch(ex.schematicRacks, new SortedMap([...floor].filter(([key]) => !stringEqual(key, "A07")), compareString));
        await waitFor(() => expect(box().requery).toBeGreaterThan(requery));
        expect(await box().find({ prefix: "A0" }, true)).toEqual({ found: true, row: 0, count: 6 });
    });

    test("a pick's place is known with nothing read for each match its source places, whatever its narrowing hides — never for a row held whole, nor one the find did not find", async () => {
        const part = await racks();
        const { result } = renderHook(() => useSourceHidden("Spec", part));
        await waitFor(() => expect(result.current.ready).toBe(true));
        const plain: RecordSought<string> = { part, keys: STRING_KEYS, read: ({ id }) => some(some(id)) };
        const runs = await searchRuns([plain], { prefix: "A0" }, atString);
        expect([pickPlace(runs, 0), pickPlace(runs, 6)]).toEqual([0n, 6n]);
        expect(pickPlace(runs, 7)).toBeUndefined();
        // Harbour Labs' racks alone, which hides A03: its place is the record's still.
        await narrow(part, HARBOUR);
        await waitFor(() => expect(whereEqual(result.current.where!, HARBOUR)).toBe(true));
        const narrowed = await searchRuns([sought(part, result.current)], { prefix: "A0" }, atString);
        expect(pickPlace(narrowed, 2)).toBe(2n);
        // Rows held whole have no place.
        const whole = await searchRuns([held(() => some(items("rack", ["A01", "A02"])))], { prefix: "A" }, atString);
        expect(whole.map(({ count }) => count)).toEqual([2]);
        expect(pickPlace(whole, 0)).toBeUndefined();
    });

    test("a builder that takes places is told every pick at once, with nothing read: a row the box listed as hidden, under the narrowing as it stands, as the list read it, what hides it with it — any other by its place: one never listed, one listed shown, one listed under a narrowing since moved", async () => {
        const part = await racks();
        const hidden = renderHook(() => useSourceHidden("Spec", part));
        await waitFor(() => expect(hidden.result.current.ready).toBe(true));
        const places: bigint[] = [];
        const picks: Found<string>[] = [];
        const { result, rerender } = renderHook(({ pick }: { pick: SourceHidden | undefined }) => {
            const sources = useMemo((): RecordSought<string>[] => [{ part, keys: STRING_KEYS, pick, read: ({ id }) => some(some(id)) }], [pick]);
            return useSearchRecords<string>({
                name: "Spec", resetKey: "spec", sources, line: ({ item }) => ({ label: item, text: item }),
                onPick: (found) => { picks.push(found); }, onPickPlace: (place) => { places.push(place); },
            });
        }, { initialProps: { pick: undefined as SourceHidden | undefined } });
        const box = (): KeySearchSource => result.current!;
        expect(await box().find({ prefix: "A0" })).toEqual({ found: true, row: 0, count: 7 });
        /** Picks a match: what it read of the racks on its way. */
        const pick = async (row: number) => {
            const before = h.requests(undefined, RACKS).length;
            act(() => { box().jump(row, "pick"); });
            await settle();
            return h.requests(undefined, RACKS).slice(before);
        };
        expect(await pick(2)).toEqual([]);
        expect(places).toEqual([2n]);
        // Harbour Labs' racks alone, which hides A03: never listed, it goes by its place still.
        const harbour = async () => {
            await narrow(part, HARBOUR);
            await waitFor(() => expect(whereEqual(hidden.result.current.where!, HARBOUR)).toBe(true));
            rerender({ pick: hidden.result.current });
        };
        await harbour();
        expect(await pick(2)).toEqual([]);
        expect(places).toEqual([2n, 2n]);
        // Listed, A03 is said hidden: a pick of it goes as the list read it, and of A02, listed shown, by its place.
        await act(async () => { await box().listRange(0, 7); });
        await settle();
        expect(await pick(2)).toEqual([]);
        expect(picks.map(({ at, item, hidden: by }) => [at, item, by !== undefined])).toEqual([[2, "A03", true]]);
        expect(await pick(1)).toEqual([]);
        expect(places).toEqual([2n, 2n, 1n]);
        // Northwind Media's racks now, which A03 is one of: listed hidden under the narrowing before, it goes by its place.
        await narrow(part, NORTHWIND);
        await waitFor(() => expect(whereEqual(hidden.result.current.where!, NORTHWIND)).toBe(true));
        rerender({ pick: hidden.result.current });
        expect(await pick(2)).toEqual([]);
        expect(places).toEqual([2n, 2n, 1n, 2n]);
        expect(picks).toHaveLength(1);
    });
});

/**
 * A page for some presses: its runs and its crew, each scoped to them, and its run templates, which every press offers,
 * unscoped. The runs are P-1's r1, r2, r3, r6 and r7, and P-2's r4, r5 and r8; the crew P-1's c1 and c2, and P-2's c3 and
 * c4.
 */
const pressPage = East.function([ArrayType(StringType)], undefined, ($, presses) => {
    const runs = $.let(Data.bindPaged(scoped.pressRuns, { indexes: ["press_runs_by_press"] }));
    const crew = $.let(Data.bindPaged(scoped.pressCrew, { indexes: ["press_crew_by_press"] }));
    const templates = $.let(Data.bindPaged(scoped.pressRunTemplates, { indexes: ["press_run_templates_by_group"] }));
    return {
        runs: bindRecord("search-records.runs", runs, { scope: { press: presses } }),
        crew: bindRecord("search-records.crew", crew, { scope: { press: presses } }),
        templates: bindRecord("search-records.templates", templates, {}),
    };
});

/** A page's sources of the rail. */
interface PressPage {
    readonly runs: Bind;
    readonly crew: Bind;
    readonly templates: Bind;
}

/**
 * The pages for presses, bound over the test's workspace as a mounted page binds them, one page's parameter changing.
 *
 * @returns A page's sources, by its presses
 */
async function pressPages(): Promise<(presses: readonly string[]) => PressPage> {
    await h.install({ fn: pressPage });
    const page = East.compile(pressPage, getRegisteredPlatformImplementations()) as unknown as (presses: string[]) => PressPage;
    return (presses) => page([...presses]);
}

/** The runs, as the request log names them. */
const RUNS = datasetPathToString(scoped.pressRuns.path);

describe("on a page whose sources hold a scope (#1621)", () => {
    /** The runs as Search Records seeks them through e3: each listed as its key, or as `read` reads it. */
    const runsOf = (part: Bind, read: RecordSought<string>["read"] = ({ id }) => some(some(id))): RecordSought<string> => ({ part, keys: STRING_KEYS, read });
    /** What a query finds: each block, where it starts among the page's rows and how many it holds, and every run they hold, by their places. */
    async function found(part: Bind, query: DatasetKeyQuery) {
        const runs = await searchRuns([runsOf(part)], query, atString);
        const listed = await listFound(runs, 0, runs.reduce((sum, run) => sum + run.count, 0));
        return { blocks: runs.map(({ start, count }) => [start, count]), keys: listed.map(({ item }) => item) };
    }
    /** Every read of the runs after the first `from`: a search, a page, or a read of runs, rows or the record whole. */
    const runReads = (from: number) => h.requests(undefined, RUNS).slice(from).filter((request) => ["find", "page", "runs", "rows", "read"].includes(request.kind));

    test("a key's start finds the press's runs alone, in their keys' order, through the index on exactly the press — each search bounding the press and the key together, and the runs never read whole", async () => {
        const { runs } = (await pressPages())(["P-1"]);
        const before = h.requests(undefined, RUNS).length;
        expect(await found(runs, { prefix: "r" })).toEqual({ blocks: [[0n, 5]], keys: ["r1", "r2", "r3", "r6", "r7"] });
        const reads = runReads(before);
        expect([...new Set(reads.flatMap((request) => { const index = request.query.get("index"); return index === null ? [] : [index]; }))]).toEqual(["press_runs_by_press"]);
        const ranges = reads.flatMap((request) => request.searches.flatMap((search) => ("from" in search ? [search.from] : [])));
        expect(ranges.length).toBeGreaterThan(0);
        expect(ranges.every((from) => from[0] !== undefined && stringEqual(from[0], printString("P-1")))).toBe(true);
        expect(reads.filter((request) => request.kind === "read")).toEqual([]);
    });

    test("a key finds its run among the press's, at its place there, and another press's run is no match", async () => {
        const { runs } = (await pressPages())(["P-1"]);
        expect(await found(runs, { key: printString("r6") })).toEqual({ blocks: [[3n, 1]], keys: ["r6"] });
        expect(await found(runs, { key: printString("r4") })).toEqual({ blocks: [], keys: [] });
        expect(await found(runs, { prefix: "x" })).toEqual({ blocks: [], keys: [] });
    });

    test("on a page of two presses, a block of matches each, in the order the index files the presses — however the scope lists them — and a list across the blocks reads each from where it starts, a run the builder lists nothing of leaving its place", async () => {
        const { runs } = (await pressPages())(["P-2", "P-1"]);
        expect(await found(runs, { prefix: "r" })).toEqual({ blocks: [[0n, 5], [5n, 3]], keys: ["r1", "r2", "r3", "r6", "r7", "r4", "r5", "r8"] });
        expect(await found(runs, { prefix: "r5" })).toEqual({ blocks: [[6n, 1]], keys: ["r5"] });
        const blocks = await searchRuns([runsOf(runs)], { prefix: "r" }, atString);
        const placed = (listed: readonly Found<string>[]) => listed.map(({ at, item }) => [at, item]);
        expect(placed(await listFound(blocks, 3, 4))).toEqual([[3, "r6"], [4, "r7"], [5, "r4"], [6, "r5"]]);
        const gap = await listFound(blocks, 3, 4, { sources: [runsOf(runs, ({ id }) => some(stringEqual(id, "r7") ? none : some(id)))] });
        expect(placed(gap)).toEqual([[3, "r6"], [5, "r4"], [6, "r5"]]);
    });

    test("a record source's blocks of matches are its key search's, none empty — what every builder's search of it, the Calendar's Chooser among them, lists", async () => {
        const { runs } = (await pressPages())(["P-2", "P-1"]);
        const blocks = await recordMatchBlocks(runs, { prefix: "r" });
        expect(blocks.map(({ start, count }) => [start, count])).toEqual([[0n, 5], [5n, 3]]);
        expect(foundRange(blocks)).toEqual({ found: true, row: 0, count: 8 });
        expect(await recordMatchBlocks(runs, { prefix: "x" })).toEqual([]);
    });

    test("each row a list reads carries its place among the page's rows — what a builder whose rows are those rows goes to it by, the Sheet's — however far apart the blocks it reads them from", async () => {
        const { runs } = (await pressPages())(["P-2", "P-1"]);
        const atPlace = runsOf(runs, ({ id, place }) => some(some(`${id}@${printInteger(place)}`)));
        // `"r3".."r6"`: P-1's r3, then P-2's r4 and r5 — a block of each press's, with P-1's r6 and r7 between them.
        const blocks = await searchRuns([atPlace], { from: [printString("r3")], to: [printString("r6")] }, atString);
        expect(blocks.map(({ start, count }) => [start, count])).toEqual([[2n, 1], [5n, 2]]);
        const placed = (listed: readonly Found<string>[]) => listed.map(({ at, item }) => [at, item]);
        expect(placed(await listFound(blocks, 0, 3))).toEqual([[0, "r3@2"], [1, "r4@5"], [2, "r5@6"]]);
        // A list from inside a block: the row at its own place still.
        expect(placed(await listFound(blocks, 2, 1))).toEqual([[2, "r5@6"]]);
        // A pick that reads nothing goes to the place a list reads the row at.
        expect([0, 1, 2].map((row) => pickPlace(blocks, row))).toEqual([2n, 5n, 6n]);
    });

    test("rows a builder holds whole — the Roster's people — are sought among those the scope holds, asked of e3: a key of no row is held by none, and a source with no scope holds every row", async () => {
        const { crew, templates } = (await pressPages())(["P-1"]);
        const kept = await scopeHeld(crew, ["c1", "c2", "c3", "c4", "c9"]);
        expect([...kept!].sort(compareString)).toEqual(["c1", "c2"]);
        const people: WholeSought<Item> = { ...held(() => some(items("crew", ["c3", "c1", "c4", "c2"]))), scope: crew };
        const runs = await searchRuns([people], { prefix: "c" }, atString);
        expect(runs.map(({ start, count, rows }) => [start, count, rows?.map((person) => person.id)])).toEqual([[0n, 2, ["c1", "c2"]]]);
        expect(await scopeHeld(templates, ["flyers"])).toBeUndefined();
        expect(await scopeHeld(undefined, ["c1"])).toBeUndefined();
    });

    test("the box asks its query again as the page's scope moves — another press's page over the same record", async () => {
        const page = await pressPages();
        const { result, rerender } = renderHook(({ part }: { part: Bind }) => {
            const sources = useMemo(() => [runsOf(part)], [part]);
            return useSearchRecords<string>({ name: "Spec", resetKey: "spec", sources, line: ({ item }) => ({ label: item, text: item }), onPick: () => {} });
        }, { initialProps: { part: page(["P-1"]).runs } });
        const box = (): KeySearchSource => result.current!;
        expect(await box().find({ prefix: "r" })).toEqual({ found: true, row: 0, count: 5 });
        // The record's revision known, so only the scope moves what tells the box to ask again.
        await settle();
        const requery = box().requery!;
        rerender({ part: page(["P-2"]).runs });
        await waitFor(() => expect(box().requery).toBeGreaterThan(requery));
        expect(await box().find({ prefix: "r" }, true)).toEqual({ found: true, row: 0, count: 3 });
    });
});

describe("useSeekPlace", () => {
    test("where a key is among a builder's rows, as the box seeks it: its first match's place — on a scoped page among the scope's rows, of a paged source among its own — none for a key no row holds, and no seek with no source", async () => {
        const { runs } = (await pressPages())(["P-2", "P-1"]);
        const scopedSeek = renderHook(() => useSeekPlace([{ part: runs, keys: STRING_KEYS, read: () => some(none) }])).result.current!;
        // Asked as the page mounts, before the record has said its revision: what it then says is no move of its rows.
        expect(await scopedSeek({ key: printString("r5") })).toBe(6n);
        expect(await scopedSeek({ prefix: "r" })).toBe(0n);
        expect(await scopedSeek({ key: printString("r9") })).toBeUndefined();
        const orders = pagedOrders(["A01", "A02", "B01"], () => some({ found: true, row: 2n, count: 1n }));
        const pagedSeek = renderHook(() => useSeekPlace([orders.source])).result.current!;
        expect(await pagedSeek({ key: printString("B01") })).toBe(2n);
        expect(askedAs(orders.asked, { key: printString("B01") })).toBe(true);
        expect(renderHook(() => useSeekPlace<Item>([])).result.current).toBeUndefined();
    });

    test("the latest ask alone answers: an older one, one whose source moved between the ask and the answer, and one the builder let go of as it unmounted answer none", async () => {
        const revision = trackedCell<option<string>>(some("rev-1"));
        const answer = trackedCell<option<SeekRange>>(none);
        const orders = pagedOrders(["A01", "A02", "A03"], () => answer.get(), { revision: () => revision.get() });
        const { result, unmount } = renderHook(() => {
            const sources = [orders.source];
            // The box beside it, whose `requery` says the source moved.
            const box = useSearchRecords<Item>({ name: "Spec", resetKey: "spec", sources, line: ({ item }) => ({ label: item.id, text: item.id }), onPick: () => {} });
            return { seek: useSeekPlace(sources)!, box: box! };
        });
        // Two asks before the source answers: the later alone is answered.
        const older = result.current.seek({ key: printString("A01") });
        const newer = result.current.seek({ key: printString("A02") });
        await act(async () => { answer.set(some({ found: true, row: 1n, count: 1n })); });
        expect(await older).toBeUndefined();
        expect(await newer).toBe(1n);
        // Asked, and the source moves to another revision before it answers: the place is its old rows', and it answers none.
        await act(async () => { answer.set(none); });
        const before = result.current.seek({ key: printString("A03") });
        const requery = result.current.box.requery!;
        await act(async () => { revision.set(some("rev-2")); });
        await waitFor(() => expect(result.current.box.requery).toBe(requery + 1));
        await settle();
        await act(async () => { answer.set(some({ found: true, row: 2n, count: 1n })); });
        expect(await before).toBeUndefined();
        expect(await result.current.seek({ key: printString("A03") })).toBe(2n);
        // Asked, and let go of as the builder unmounts: none.
        await act(async () => { answer.set(none); });
        const dropped = result.current.seek({ key: printString("A03") });
        unmount();
        await act(async () => { answer.set(some({ found: true, row: 2n, count: 1n })); });
        expect(await dropped).toBeUndefined();
    });
});

/** The scoped named record bound over the page's presses: `name` indexed beside `press`, `tags` a Set field. */
const scopedNamedProgram = East.function([ArrayType(StringType)], undefined, ($, presses) => {
    const rows = $.let(Data.bindPaged(scopedNamed, { indexes: ["scoped_named_by_press", "scoped_named_by_press_name", "scoped_named_by_press_tags"] }));
    return bindRecord("search-records.scoped-named", rows, {
        scope: { press: presses },
        fields: { name: { label: "Name" }, tags: { label: "Tags", hints: ["hot", "cold"] } },
        search: ["name"],
    });
});

/** The scoped named record with ONLY its Set `tags` field declared in `search` (#1904). */
const scopedSetOnlyProgram = East.function([ArrayType(StringType)], undefined, ($, presses) => {
    const rows = $.let(Data.bindPaged(scopedNamed, { indexes: ["scoped_named_by_press", "scoped_named_by_press_name", "scoped_named_by_press_tags"] }));
    return bindRecord("search-records.scoped-set-only", rows, {
        scope: { press: presses },
        fields: { name: { label: "Name", hints: ["Alpha", "Beta", "Gamma"] }, tags: { label: "Tags", hints: ["hot", "cold"] } },
        search: ["tags"],
    });
});

/** The Integer-keyed record bound over its `name` index. */
const numberedNamedProgram = East.function([], undefined, ($) => {
    const rows = $.let(Data.bindPaged(numberedNamed, { indexes: ["numbered_named_by_name"] }));
    return bindRecord("search-records.numbered-named", rows, { fields: { name: { label: "Name" } } });
});

async function bindScopedNamed(): Promise<(presses: readonly string[]) => Bind> {
    await h.install({ fn: scopedNamedProgram });
    const page = East.compile(scopedNamedProgram, getRegisteredPlatformImplementations()) as unknown as (presses: string[]) => Bind;
    return (presses) => page([...presses]);
}

async function bindScopedSetOnly(): Promise<(presses: readonly string[]) => Bind> {
    await h.install({ fn: scopedSetOnlyProgram });
    const page = East.compile(scopedSetOnlyProgram, getRegisteredPlatformImplementations()) as unknown as (presses: string[]) => Bind;
    return (presses) => page([...presses]);
}

async function bindNumberedNamed(): Promise<Bind> {
    await h.install({ fn: numberedNamedProgram });
    return East.compile(numberedNamedProgram, getRegisteredPlatformImplementations())() as unknown as Bind;
}

describe("a row found by its name (#1812)", () => {
    test("namedBy lists only String non-Set search fields answered by an index beside the page's scope, and never throws for one with none", async () => {
        const part = await racks();
        expect(namedBy(part, "Harbour").map(({ field }) => field)).toEqual(["owner"]);
        expect(whereEqual(namedBy(part, "Harbour")[0]!.where, new SortedMap([["owner", variant("prefix", "Harbour")]], compareString))).toBe(true);
        const scopedPage = (await bindScopedNamed())(["P-2", "P-1"]);
        expect(namedBy(scopedPage, "Alpha").map(({ field }) => field)).toEqual(["name"]);
        // A scoped source whose search fields have no supporting index beside its scope names nothing and never throws.
        const { runs } = (await pressPages())(["P-1"]);
        expect(namedBy(runs, "Cat")).toEqual([]);
    });

    test("Harbour finds A01 and A02 at places 0 and 1, Northwind finds A03 and A04 at places 2 and 3, A0 finds keys alone, and quoted names match while ranges and empty browse do not", async () => {
        const part = await racks();
        const atPlace: RecordSought<string> = { part, keys: STRING_KEYS, read: ({ id, place }) => some(some(`${id}@${printInteger(place)}`)) };
        // Harbour: no key matches, so owner names A01 and A02 at their record places 0 and 1.
        const harbour = await searchRuns([atPlace], { prefix: "Harbour" }, atString, true);
        expect(harbour.map(({ start, count, named }) => [start, count, named !== undefined])).toEqual([[0n, 2, true]]);
        expect((await listFound(harbour, 0, 10)).map(({ at, item }) => [at, item])).toEqual([[0, "A01@0"], [1, "A02@1"]]);
        // Northwind: A03 and A04 at places 2 and 3.
        const northwind = await searchRuns([atPlace], { prefix: "Northwind" }, atString, true);
        expect(northwind.map(({ start, count, named }) => [start, count, named !== undefined])).toEqual([[0n, 2, true]]);
        expect((await listFound(northwind, 0, 10)).map(({ at, item }) => [at, item])).toEqual([[0, "A03@2"], [1, "A04@3"]]);
        // Quoted name matches too.
        const quoted = await searchRuns([atPlace], { key: printString("Northwind") }, atString, true);
        expect((await listFound(quoted, 0, 10)).map(({ at, item }) => [at, item])).toEqual([[0, "A03@2"], [1, "A04@3"]]);
        // A0: keys match, so names are not asked and each row lists once by key.
        const byKey = await searchRuns([atPlace], { prefix: "A0" }, atString, true);
        expect(byKey.map(({ start, count, named }) => [start, count, named !== undefined])).toEqual([[0n, 7, false]]);
        // Ranges and empty browse never search names.
        expect(await searchRuns([atPlace], { from: [printString("H")], to: [printString("O")] }, atString, true)).toEqual([]);
        const browse = await searchRuns([atPlace], { prefix: "" }, atString, true);
        expect(browse.every((run) => run.named === undefined)).toBe(true);
    });

    test("rows a narrowing hides say so when found by name, and name the exact filter once e3 answers", async () => {
        const part = await racks();
        await narrow(part, HARBOUR);
        const { result } = renderHook(() => useSourceHidden("Spec", part));
        await waitFor(() => expect(result.current.ready).toBe(true));
        const runs = await searchRuns([sought(part, result.current)], { prefix: "Northwind" }, atString, true);
        expect(runs.map(({ count, named }) => [count, named !== undefined])).toEqual([[2, true]]);
        const listed = await listFound(runs, 0, 10);
        expect(listed.map(({ at, item }) => [at, item])).toEqual([[0, "A03"], [1, "A04"]]);
        expect(hiddenRows(listed)).toEqual(["A03", "A04"]);
        await settle();
        await waitFor(() => expect(said(result.current, "A03")).toBe(true));
        const again = await listFound(runs, 0, 1, { sources: [sought(part, result.current)] });
        expect(hiddenLine(again[0]!.hidden!, format, WORDS)).toBe("hidden by Owner: Harbour Labs — picking it clears that filter");
    });

    test("pickPlace returns undefined for a named run, so a builder with onPickPlace reads the row and gets its true place via onPick", async () => {
        const part = await racks();
        const places: bigint[] = [];
        const picks: Found<{ readonly id: string; readonly place: bigint }>[] = [];
        const { result } = renderHook(() => {
            const sources = useMemo((): RecordSought<{ readonly id: string; readonly place: bigint }>[] => [{
                part, keys: STRING_KEYS, read: ({ id, place }) => some(some({ id, place })),
            }], []);
            return useSearchRecords({
                name: "Spec", resetKey: "spec", sources,
                line: ({ item }) => ({ label: item.id, text: item.id }),
                onPick: (found) => { picks.push(found); },
                onPickPlace: (place) => { places.push(place); },
            });
        });
        const box = (): KeySearchSource => result.current!;
        const runs = await searchRuns([{ part, keys: STRING_KEYS, read: ({ id }) => some(some(id)) }], { prefix: "Northwind" }, atString, true);
        expect(pickPlace(runs, 0)).toBeUndefined();
        expect(await box().find({ prefix: "Northwind" })).toEqual({ found: true, row: 0, count: 2 });
        act(() => { box().jump(1, "pick"); });
        await waitFor(() => expect(picks).toHaveLength(1));
        expect(picks[0]!.item).toEqual({ id: "A04", place: 3n });
        expect(places).toEqual([]);
        // Key matches still go directly through onPickPlace.
        expect(await box().find({ prefix: "A03" })).toEqual({ found: true, row: 0, count: 1 });
        act(() => { box().jump(0, "pick"); });
        expect(places).toEqual([2n]);
    });

    test("on a scoped page, a match by name finds only the scope's rows and places each among the page's rows", async () => {
        const page = await bindScopedNamed();
        const both = page(["P-2", "P-1"]);
        const atPlace = (part: Bind): RecordSought<string> => ({ part, keys: STRING_KEYS, read: ({ id, place }) => some(some(`${id}@${printInteger(place)}`)) });
        // Base order is P-1: r1(0), r2(1), then P-2: r3(2), r4(3).
        const runs = await searchRuns([atPlace(both)], { prefix: "Alpha" }, atString, true);
        expect(runs.map(({ count, named }) => [count, named !== undefined])).toEqual([[2, true]]);
        expect((await listFound(runs, 0, 10)).map(({ at, item }) => [at, item])).toEqual([[0, "r1@0"], [1, "r3@2"]]);
        // On a page scoped to P-2 alone, only r3 matches at place 0.
        const second = page(["P-2"]);
        const onlySecond = await searchRuns([atPlace(second)], { prefix: "Alpha" }, atString, true);
        expect((await listFound(onlySecond, 0, 10)).map(({ at, item }) => [at, item])).toEqual([[0, "r3@0"]]);
    });

    test("useSeekPlace stays primary-key only and never searches names", async () => {
        const part = await racks();
        const seek = renderHook(() => useSeekPlace([{ part, keys: STRING_KEYS, read: () => some(none) }])).result.current!;
        expect(await seek({ prefix: "Harbour" })).toBeUndefined();
        expect(await seek({ prefix: "A0" })).toBe(0n);
    });

    test("the box parses at String when an e3 source names rows even if keyed by Integer, while browseQuery stays undefined unless the keys themselves are String", async () => {
        const part = await bindNumberedNamed();
        const source: RecordSought<string> = { part, keys: integers, read: ({ id, place }) => some(some(`${id}@${printInteger(place)}`)) };
        expect(sameType(searchBox([source]), atString)).toBe(true);
        const { result } = renderHook(() => {
            const sources = useMemo(() => [source], []);
            return useSearchRecords<string>({
                name: "Spec", resetKey: "spec", sources, line: ({ item }) => ({ label: item, text: item }), onPick: () => {},
            });
        });
        const box = (): KeySearchSource => result.current!;
        expect(sameType(box().keyType, atString)).toBe(true);
        expect(box().browseQuery).toBeUndefined();
        // Key match at Integer key type still works.
        expect(await box().find({ prefix: "10" })).toEqual({ found: true, row: 0, count: 1 });
        expect(await lines(box(), 0, 10)).toEqual([[0, "10@0"]]);
        // Name match falls back when no Integer key matches.
        expect(await box().find({ prefix: "Tw" })).toEqual({ found: true, row: 0, count: 1 });
        expect(await lines(box(), 0, 10)).toEqual([[0, "20@1"]]);
    });
});

describe("searchHeading and hasNameCollision (#1903)", () => {
    const HallKey = VariantType({ finishing: NullType, hall: OptionType(StringType), shared: StringType });
    const halls = kindKeys(toEastTypeValue(HallKey));

    test("scalar keys preserve Name · Key / Key · Name order and canonical box text", () => {
        expect(searchHeading({ keys: STRING_KEYS, id: "H23", keyLabel: "H23", name: "Hall 23", nameFirst: true }))
            .toEqual({ parts: ["Hall 23", "H23"], text: "H23" });
        expect(searchHeading({ keys: STRING_KEYS, id: "H23", keyLabel: "H23", name: "Hall 23" }))
            .toEqual({ parts: ["H23", "Hall 23"], text: "H23" });
        expect(searchHeading({ keys: STRING_KEYS, id: "H99", keyLabel: "H99", name: "H99", nameFirst: true }))
            .toEqual({ parts: ["H99"], text: "H99" });
        expect(searchHeading({ keys: STRING_KEYS, id: "H00", keyLabel: "H00", name: undefined, nameFirst: true }))
            .toEqual({ parts: ["H00"], text: "H00" });
        expect(searchHeading({ keys: STRING_KEYS, id: "W-1", keyLabel: "W-1", name: "Works 1", nameFirst: true, boxText: "Works 1" }))
            .toEqual({ parts: ["Works 1", "W-1"], text: "Works 1" });
        expect(searchHeading({ keys: integers, id: "10", keyLabel: "10", name: "Ten" }))
            .toEqual({ parts: ["10", "Ten"], text: "10" });
        // Non-String scalar keys (DateTime, Float, Null) display formatted keyLabel while keeping canonical id in box text.
        const dates = kindKeys(toEastTypeValue(DateTimeType));
        const dText = printFor(DateTimeType)(new Date("2026-10-01T00:00:00.000Z"));
        expect(searchHeading({ keys: dates, id: dText, keyLabel: dates.labelOfText(dText), name: "Launch" }))
            .toEqual({ parts: ["2026-10-01", "Launch"], text: dText });
        const floats = kindKeys(toEastTypeValue(FloatType));
        expect(searchHeading({ keys: floats, id: "3.0", keyLabel: floats.labelOfText("3.0"), name: undefined }))
            .toEqual({ parts: ["3"], text: "3.0" });
        const nulls = kindKeys(toEastTypeValue(NullType));
        expect(searchHeading({ keys: nulls, id: "null", keyLabel: nulls.labelOfText("null"), name: undefined }))
            .toEqual({ parts: ["—"], text: "null" });
    });

    test("complex keys show name alone when unambiguous, disambiguate with formatted key on collision, and show formatted key when unnamed", () => {
        const h100 = halls.textOf(variant("hall", some("H100")));
        expect(searchHeading({ keys: halls, id: h100, keyLabel: "Hall: H100", name: "H100", nameFirst: true }))
            .toEqual({ parts: ["H100"], text: "H100" });
        // Collision keeps text stable ("North") while appending the formatted key to the dropdown label.
        expect(searchHeading({ keys: halls, id: h100, keyLabel: "Hall: H100", name: "North", nameFirst: true, collides: true }))
            .toEqual({ parts: ["North", "Hall: H100"], text: "North" });
        // Collision where name already equals keyLabel does not duplicate the label.
        expect(searchHeading({ keys: halls, id: h100, keyLabel: "Hall: H100", name: "Hall: H100", collides: true }))
            .toEqual({ parts: ["Hall: H100"], text: "Hall: H100" });
        // Unnamed rows show the formatted key instead of raw .east syntax.
        expect(searchHeading({ keys: halls, id: ".finishing", keyLabel: "Finishing", name: undefined, nameFirst: true }))
            .toEqual({ parts: ["Finishing"], text: "Finishing" });
        expect(searchHeading({ keys: halls, id: ".hall .none", keyLabel: "Hall", name: "", nameFirst: true }))
            .toEqual({ parts: ["Hall"], text: "Hall" });
        expect(searchHeading({ keys: spots, id: '(row=1, col="A")', keyLabel: "1, A", name: undefined }))
            .toEqual({ parts: ["1, A"], text: "1, A" });
    });

    test("hasNameCollision scopes by sameGroup and detects unnamed-keyLabel vs named-row collisions", () => {
        const multi: Found<{ id: string; kind: string; name: string | undefined; keyLabel: string }>[] = [
            { at: 0, item: { id: ".finishing", kind: "racks", name: undefined, keyLabel: "Finishing" }, hidden: undefined },
            { at: 1, item: { id: '.hall .some "H5"', kind: "racks", name: "Finishing", keyLabel: "Hall: H5" }, hidden: undefined },
            { at: 2, item: { id: '.hall .some "H9"', kind: "ovens", name: "Finishing", keyLabel: "Hall: H9" }, hidden: undefined },
        ];
        const headingOf = (r: Found<typeof multi[number]["item"]>) => r.item.name ?? r.item.keyLabel;
        const sameKind = (a: Found<typeof multi[number]["item"]>, b: Found<typeof multi[number]["item"]>) => a.item.kind === b.item.kind;
        // Row 0 (unnamed "Finishing") collides with Row 1 (named "Finishing") in same kind "racks";
        // Row 2 in kind "ovens" does NOT trigger a false cross-kind collision.
        expect(multi.map((f) => hasNameCollision(f, multi, headingOf, sameKind))).toEqual([true, true, false]);
    });

    test("hasNameCollision detects duplicate non-empty names across a listed page and useSearchRecords passes the page to line", async () => {
        const rows: { id: string; name: string | undefined }[] = [
            { id: halls.textOf(variant("hall", some("H1"))), name: "North" },
            { id: halls.textOf(variant("hall", some("H2"))), name: "East" },
            { id: halls.textOf(variant("shared", "S1")), name: "North" },
            { id: halls.textOf(variant("finishing", null)), name: undefined },
        ];
        const found: Found<typeof rows[number]>[] = rows.map((item, at) => ({ at, item, hidden: undefined }));
        expect(found.map((f) => hasNameCollision(f, found, (r) => r.item.name))).toEqual([true, false, true, false]);

        const { result } = renderHook(() => {
            const sources = useMemo((): WholeSought<typeof rows[number]>[] => [{
                rows: () => some(rows),
                idOf: (r) => r.id,
                keys: halls,
                matches: (all) => all,
            }], []);
            return useSearchRecords({
                name: "Spec", resetKey: "spec-complex", sources,
                line: (hit, page) => {
                    const collides = hasNameCollision(hit, page, (r) => r.item.name);
                    const heading = searchHeading({
                        keys: halls, id: hit.item.id, keyLabel: halls.labelOfText(hit.item.id), name: hit.item.name, collides,
                    });
                    return { label: heading.parts.join(" · "), text: heading.text };
                },
                onPick: () => {},
            });
        });
        const box = result.current!;
        expect(await box.find({ prefix: "" })).toEqual({ found: true, row: 0, count: 4 });
        expect(await box.listRange(0, 10)).toEqual([
            { row: 0, label: "North · Hall: H1", text: "North" },
            { row: 1, label: "East", text: "East" },
            { row: 2, label: "North · Shared: S1", text: "North" },
            { row: 3, label: "Finishing", text: "Finishing" },
        ]);
    });
});

describe("Set String search fields (`searchSets`, #1904)", () => {
    test("namedSetFields, searchBox, searchRuns, listFound, pickPlace, and hidden status work over scoped Set indexes while opting out by default", async () => {
        const part = (await bindScopedSetOnly())(["P-1", "P-2"]);
        expect(namedBy(part, "ho")).toEqual([]);
        expect(namedSetFields(part)).toEqual(["tags"]);

        const optedOut: RecordSought<string> = {
            part, keys: kindKeys(toEastTypeValue(IntegerType)),
            read: ({ id, setMatch }) => some(some(`${id}:${setMatch?.field ?? "-"}:${setMatch?.value ?? "-"}`)),
        };
        const optedIn: RecordSought<string> = {
            part, keys: STRING_KEYS, searchSets: true,
            read: ({ id, place, setMatch }) => some(some(`${id}@${printInteger(place)}:${setMatch?.field ?? "-"}:${setMatch?.value ?? "-"}`)),
        };

        // Without `searchSets`, a Set-only source does not force String box parsing or run Set searches.
        expect(sameType(searchBox([optedOut]), toEastTypeValue(IntegerType))).toBe(true);
        expect(sameType(searchBox([{ ...optedOut, searchSets: true }]), atString)).toBe(true);
        expect(await searchRuns([{ ...optedIn, searchSets: false }], { prefix: "ho" }, atString, true)).toEqual([]);

        // With `searchSets: true`: prefix "ho" finds "hot" on r1 (P-1) and r3 (P-2), scoped cleanly to P-1 & P-2.
        const runs = await searchRuns([optedIn], { prefix: "ho" }, atString, true);
        expect(runs.map((r) => [r.count, r.setField])).toEqual([[2, { field: "tags", text: "ho" }]]);
        expect(pickPlace(runs, 0)).toBeUndefined();
        expect((await listFound(runs, 0, 10)).map(({ at, item }) => [at, item])).toEqual([
            [0, "r1@0:tags:hot"],
            [1, "r3@2:tags:hot"],
        ]);

        // Empty browse never emits Set fan-out runs.
        const browse = await searchRuns([optedIn], { prefix: "" }, atString, true);
        expect(browse.every((r) => r.setField === undefined)).toBe(true);

        // Rail choice hiding r2 and r4 (name prefix "Alpha") still finds "cold" rows (r2, r4) and names what hides them once e3 answers.
        const { result: pick } = renderHook(() => useSourceHidden("Spec", part));
        await act(async () => { part.prefix("name", "Alpha"); });
        await waitFor(() => expect(pick.current.ready && pick.current.where?.has("name") === true).toBe(true));
        const coldRuns = await searchRuns([{ ...optedIn, pick: pick.current }], { prefix: "co" }, atString, true);
        await listFound(coldRuns, 0, 10, { sources: [{ ...optedIn, pick: pick.current }] });
        await settle();
        await waitFor(() => expect(said(pick.current, "r2") && said(pick.current, "r4")).toBe(true));
        const listed = await listFound(coldRuns, 0, 10, { sources: [{ ...optedIn, pick: pick.current }] });
        expect(listed.map((f) => [f.item, f.hidden === undefined ? undefined : hiddenLine(f.hidden, format, WORDS)])).toEqual([
            ["r2@1:tags:cold", "hidden by Name: Alpha… — picking it clears that filter"],
            ["r4@3:tags:cold", "hidden by Name: Alpha… — picking it clears that filter"],
        ]);
    });
});
