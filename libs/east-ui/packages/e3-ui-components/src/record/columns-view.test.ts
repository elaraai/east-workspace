/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the Sheet's modules load east-ui-components' entry,
 * which needs one as it loads (#1179).
 *
 * The Record's Columns pane as a list (east-workspace#1844, A6): its order —
 * the title, each group with its columns, then the columns in no group; its
 * eyes, on, off and mixed, and what a press of each hides; the title never
 * hidden, and no press that would hide every column; its counts; its search,
 * as typed and ignoring case, a group's eye acting on its matches; a group of
 * more than twelve closed until opened; and the flags of what hidden columns
 * hold, a place counted once on its group however many of its columns it falls
 * on; and its folds (A7): the groups folded, the folds the grid is handed,
 * a press of Fold, the groups a column shown by name unfolds, a folded
 * group's row, and a group its page keeps unfolded; and its holds (east-workspace#1915, B1): the columns held at
 * each end — the page's, as the viewer changed them — what a press of Hold
 * keeps, the order the grid is asked for them in, and what a row says of its
 * column's hold. The pane itself is held on e3 (`columns-pane.dom.test.tsx`,
 * `fold.dom.test.tsx`, `held.dom.test.tsx`).
 */

import { describe, expect, test } from "vitest";
import { none, variant } from "@elaraai/east";
import { indexColumns, type SheetColumnIndex } from "../sheet/model.js";
import { NO_OUT_OF_SIGHT, type SheetOutOfSight } from "../sheet/places.js";
import {
    COLUMNS_OPEN_MOST, columnsLayout, columnsView, foldGroupOf, foldedAmong, foldsOf, heldAmong, hiddenAmong, holdsAsked, pressEye, pressFold, pressHold,
    showAgain, unfoldFor, type ColumnsHeld, type ColumnsLayout, type ColumnsRow, type ColumnsViewInput,
} from "./columns-view.js";

const col = (key: string, header: string) => ({
    key, header, sub: none, width: none, kind: variant("text", null), dataType: null, payloadType: null, editable: true, fill: [], detailCell: none, from: none,
});

/** Fourteen members of a family from data: more than the pane opens at first. */
const MEMBERS = Array.from({ length: 14 }, (_, i) => `t${String(i + 1).padStart(2, "0")}`);

const COLUMNS: SheetColumnIndex = indexColumns([
    col("press", "Press"), col("hall", "Hall"), col("lead", "Crew lead"), col("status", "Status"),
    col("cyan", "Cyan"), col("magenta", "Magenta"), col("yellow", "Yellow"), col("black", "Black"),
    ...MEMBERS.map((key, i) => col(key, `Sensor ${i + 1}`)),
    col("notes", "Notes"),
] as never);

const GROUPS = [
    { label: "Setup", columnKeys: ["hall", "lead", "status"], foldable: true },
    // A group with no label draws none in the grid: its column is in no group.
    { label: "", columnKeys: ["notes"], foldable: true },
    { label: "Process inks", columnKeys: ["cyan", "magenta", "yellow", "black"], foldable: true },
    { label: "Climate", columnKeys: MEMBERS, foldable: true },
];

const layout = columnsLayout(COLUMNS, GROUPS, COLUMNS.byKey.get("press"));

/** No column held. */
const NONE_HELD: ColumnsHeld = { start: [], end: [] };

/** The pane as it stands: nothing hidden, folded or held, no search, no group turned over and nothing out of sight, but as given. */
function view(over: Partial<ColumnsViewInput> = {}, on: ColumnsLayout = layout) {
    return columnsView(on, { hidden: new Set(), folded: new Set(), query: "", turned: new Set(), outOfSight: NO_OUT_OF_SIGHT, held: NONE_HELD, waiting: [], ...over });
}

/** A row as a line: the title's and a column's by key, a group's by its label. */
function line(row: ColumnsRow): string {
    return row.role === "group" ? `[${row.group.label}]` : row.meta.key;
}

describe("the pane's order (A6-2)", () => {
    test("the title, each group in the grid's order with its columns under it, then the columns in no group", () => {
        expect(view().rows.map(line)).toEqual([
            "press", "[Setup]", "hall", "lead", "status", "[Process inks]", "cyan", "magenta", "yellow", "black", "[Climate]", "notes",
        ]);
        expect(layout.groups.map((group) => [group.id, group.columns.length])).toEqual([["hall", 3], ["cyan", 4], ["t01", 14]]);
        expect(layout.hideable.has("press")).toBe(false);
        expect(layout.total).toBe(23);
    });

    test("a group whose label is spaces alone is in no group, as the grid draws its run with no label", () => {
        const spaced = columnsLayout(COLUMNS, [{ label: "  ", columnKeys: ["hall", "lead", "status"], foldable: true }, ...GROUPS.slice(2)], COLUMNS.byKey.get("press"));
        expect(spaced.groups.map((group) => group.label)).toEqual(["Process inks", "Climate"]);
        expect(spaced.loose.map((meta) => meta.key)).toEqual(["hall", "lead", "status", "notes"]);
    });

    test("a column two groups name stands under the last, as the grid's group row draws it — in none where that one has no label", () => {
        const counts = (on: ColumnsLayout) => on.groups.map((group) => [group.label, group.columns.length]);
        const keyed = columnsLayout(COLUMNS, [...GROUPS, { label: "Key", columnKeys: ["black"], foldable: true }], COLUMNS.byKey.get("press"));
        expect(counts(keyed)).toEqual([["Setup", 3], ["Process inks", 3], ["Key", 1], ["Climate", 14]]);
        const unlabelled = columnsLayout(COLUMNS, [...GROUPS, { label: "", columnKeys: ["black"], foldable: true }], COLUMNS.byKey.get("press"));
        expect(counts(unlabelled)).toEqual([["Setup", 3], ["Process inks", 3], ["Climate", 14]]);
        expect(unlabelled.loose.map((meta) => meta.key)).toEqual(["black", "notes"]);
    });
});

describe("open and closed (A6-8)", () => {
    test(`a group of more than ${COLUMNS_OPEN_MOST} columns starts closed, one of ${COLUMNS_OPEN_MOST} open, and the viewer turns either over`, () => {
        const keys = Array.from({ length: 25 }, (_, i) => `c${String(i + 1).padStart(2, "0")}`);
        const many = indexColumns(keys.map((key) => col(key, key)) as never);
        const twelve = columnsLayout(many, [{ label: "Twelve", columnKeys: keys.slice(0, 12), foldable: true }, { label: "Thirteen", columnKeys: keys.slice(12), foldable: true }], undefined);
        const groups = (rows: readonly ColumnsRow[]) => rows.flatMap((row) => (row.role === "group" ? [[row.group.label, row.group.columns.length, row.open]] : []));
        expect(groups(view({}, twelve).rows)).toEqual([["Twelve", 12, true], ["Thirteen", 13, false]]);
        expect(groups(view({ turned: new Set(["c01", "c13"]) }, twelve).rows)).toEqual([["Twelve", 12, false], ["Thirteen", 13, true]]);
        // Turned open, the big group lists its columns.
        expect(view({ turned: new Set(["t01"]) }).rows.map(line)).toContain("t14");
    });
});

describe("the eyes and the counts (A6-3, A6-6)", () => {
    test("a column's eye is on while it shows; a group's on, mixed or off, its count how many of its columns show", () => {
        const seen = view({ hidden: new Set(["lead", "cyan", "magenta", "yellow", "black"]) });
        expect(seen.shown).toBe(18);
        expect(seen.hidden).toBe(5);
        expect(seen.total).toBe(23);
        const group = (label: string) => seen.rows.find((row) => row.role === "group" && row.group.label === label);
        expect(group("Setup")).toMatchObject({ shown: 2, eye: "mixed", matches: undefined });
        expect(group("Process inks")).toMatchObject({ shown: 0, eye: "off" });
        expect(group("Climate")).toMatchObject({ shown: 14, eye: "on" });
        expect(seen.rows.find((row) => row.role === "column" && row.meta.key === "lead")).toMatchObject({ on: false, locked: false, grouped: true });
        expect(seen.rows.find((row) => row.role === "column" && row.meta.key === "notes")).toMatchObject({ on: true, grouped: false });
    });

    test("a group's eye pressed while on hides its columns, and while mixed or off shows them, in the grid's order", () => {
        const setup = ["hall", "lead", "status"];
        expect(pressEye(layout, new Set(["notes"]), setup)).toEqual(["hall", "lead", "status", "notes"]);
        expect(pressEye(layout, new Set(["lead", "notes"]), setup)).toEqual(["notes"]);
        expect(pressEye(layout, new Set(["hall", "lead", "status"]), setup)).toEqual([]);
        // A column's turns it.
        expect(pressEye(layout, new Set(), ["cyan"])).toEqual(["cyan"]);
        expect(pressEye(layout, new Set(["cyan"]), ["cyan"])).toEqual([]);
    });

    test("the title is never hidden (A6-4): a key kept for it, or for no column, is dropped, and its eye hides nothing", () => {
        expect([...hiddenAmong(layout, ["press", "gone", "lead"])]).toEqual(["lead"]);
        expect(pressEye(layout, new Set(), ["press"])).toEqual([]);
        // Every column but the title hidden: the title still shows, and nothing is locked.
        const all = view({ hidden: hiddenAmong(layout, [...layout.hideable]) });
        expect(all.shown).toBe(1);
        expect(all.rows.filter((row) => row.role !== "title").every((row) => !row.locked)).toBe(true);
    });

    test("with no title, hiding every column hides none: the last column shown and a group holding every one shown are locked, and their press refused", () => {
        const untitled = columnsLayout(COLUMNS, GROUPS, undefined);
        expect(hiddenAmong(untitled, [...untitled.hideable]).size).toBe(0);
        expect(hiddenAmong(untitled, [])).toBe(hiddenAmong(untitled, []));
        const allBut = (...keys: string[]) => new Set([...untitled.hideable].filter((key) => !keys.includes(key)));
        // One column shown: its eye is locked, and pressing it hides nothing more.
        const one = view({ hidden: allBut("status") }, untitled);
        expect(one.rows.find((row) => row.role === "column" && row.meta.key === "status")).toMatchObject({ on: true, locked: true });
        expect(pressEye(untitled, allBut("status"), ["status"])).toEqual([...allBut("status")]);
        // Only Setup's columns shown: its eye is locked, and pressing it hides nothing more; a mixed group's eye is not.
        const setupOnly = view({ hidden: allBut("hall", "lead", "status") }, untitled);
        expect(setupOnly.rows.find((row) => row.role === "group" && row.group.label === "Setup")).toMatchObject({ eye: "on", locked: true });
        expect(pressEye(untitled, allBut("hall", "lead", "status"), ["hall", "lead", "status"])).toEqual([...allBut("hall", "lead", "status")]);
        const mixed = view({ hidden: allBut("hall", "cyan") }, untitled);
        expect(mixed.rows.find((row) => row.role === "group" && row.group.label === "Setup")).toMatchObject({ eye: "mixed", locked: false });
    });
});

describe("the search (A6-7)", () => {
    test("matches headers and group labels, ignoring case, as typed; a group with a match keeps its row and opens, its count its matches", () => {
        const cyan = view({ query: "  CYAN " });
        expect(cyan.searching).toBe(true);
        expect(cyan.rows.map(line)).toEqual(["[Process inks]", "cyan"]);
        expect(cyan.rows[0]).toMatchObject({ matches: 1, shown: 4, open: true, acts: ["cyan"] });
        // A group's label matching lists every column of its.
        expect(view({ query: "process" }).rows.map(line)).toEqual(["[Process inks]", "cyan", "magenta", "yellow", "black"]);
        // A closed group opens on a match, and the viewer may close it while the search stands.
        expect(view({ query: "sensor 1" }).rows.map(line)).toEqual(["[Climate]", "t01", "t10", "t11", "t12", "t13", "t14"]);
        expect(view({ query: "sensor 1", turned: new Set(["t01"]) }).rows.map(line)).toEqual(["[Climate]"]);
        // The title matches by its header.
        expect(view({ query: "pre" }).rows.map(line)).toEqual(["press"]);
        expect(view({ query: "cyann" }).rows).toEqual([]);
    });

    test("while a search is on, a group's eye acts on its matches alone", () => {
        const matched = view({ query: "a", hidden: new Set(["hall"]) });
        const setup = matched.rows.find((row) => row.role === "group" && row.group.label === "Setup");
        // Hall and Crew lead match `a`; Status too — Hall hidden, the eye over the three is mixed.
        expect(setup).toMatchObject({ acts: ["hall", "lead", "status"], eye: "mixed" });
        const inks = matched.rows.find((row) => row.role === "group" && row.group.label === "Process inks");
        expect(inks).toMatchObject({ acts: ["cyan", "magenta", "black"], matches: 3, shown: 4, eye: "on" });
        expect(pressEye(layout, new Set(["hall"]), ["cyan", "magenta", "black"])).toEqual(["hall", "cyan", "magenta", "black"]);
    });
});

describe("flags (A6-13)", () => {
    test("a hidden column carries what it holds, and its group each place once, however many of its columns the place falls on", () => {
        const outOfSight: SheetOutOfSight = {
            conflicts: 1, issues: 1,
            columns: new Map([["t01", { conflicts: 1, issues: 0 }], ["t02", { conflicts: 1, issues: 0 }], ["notes", { conflicts: 0, issues: 1 }]]),
            places: [{ columns: ["t01", "t02"], conflict: true }, { columns: ["notes"], conflict: false }],
        };
        const seen = view({ hidden: new Set(["t01", "t02", "notes"]), outOfSight, turned: new Set(["t01"]) });
        expect(seen.rows.find((row) => row.role === "group" && row.group.label === "Climate")).toMatchObject({ flag: { conflicts: 1, issues: 0 } });
        expect(seen.rows.find((row) => row.role === "group" && row.group.label === "Setup")).toMatchObject({ flag: undefined });
        expect(seen.rows.find((row) => row.role === "column" && row.meta.key === "t02")).toMatchObject({ flag: { conflicts: 1, issues: 0 } });
        expect(seen.rows.find((row) => row.role === "column" && row.meta.key === "notes")).toMatchObject({ flag: { conflicts: 0, issues: 1 } });
        expect(seen.rows.find((row) => row.role === "column" && row.meta.key === "t03")).toMatchObject({ flag: undefined });
    });
});

describe("folds (A7)", () => {
    /** What a stand-in for so many columns is, as the Record's words would say it. */
    const kind = (columns: number) => `${columns} folded`;
    const INKS = ["cyan", "magenta", "yellow", "black"];

    test("the groups folded are those kept that name a group now: one set while none is, and none where a store kept none (A7-8)", () => {
        // `notes` is a column in no group and `gone` names nothing: neither is a group to fold.
        expect([...foldedAmong(layout, ["cyan", "gone", "notes", "hall"])]).toEqual(["cyan", "hall"]);
        expect(foldedAmong(layout, undefined)).toBe(foldedAmong(layout, []));
        expect(foldedAmong(layout, ["gone"])).toBe(foldedAmong(layout, undefined));
    });

    test("each folded group with a column shown is one fold of the columns shown, in the grid's order, under its label (A7-1)", () => {
        expect(foldsOf(layout, new Set(["cyan", "hall"]), new Set(["lead"]), 140, kind)).toEqual([
            { id: "hall", header: "Setup", columns: ["hall", "status"], width: 140, kind: "2 folded" },
            { id: "cyan", header: "Process inks", columns: INKS, width: 140, kind: "4 folded" },
        ]);
        // A group keeps its id — its first column's key — while that column is hidden.
        expect(foldsOf(layout, new Set(["hall"]), new Set(["hall"]), 140, kind)).toEqual([
            { id: "hall", header: "Setup", columns: ["lead", "status"], width: 140, kind: "2 folded" },
        ]);
    });

    test("a folded group none of whose columns shows makes no fold: it is hidden — and no fold at all is one list", () => {
        const unfolded = foldsOf(layout, new Set(), new Set(), 140, kind);
        expect(unfolded).toEqual([]);
        expect(foldsOf(layout, new Set(["cyan"]), new Set(INKS), 140, kind)).toBe(unfolded);
        // Shown again, it is folded still.
        expect(foldsOf(layout, new Set(["cyan"]), new Set(["cyan"]), 140, kind).map((fold) => fold.columns)).toEqual([["magenta", "yellow", "black"]]);
    });

    test("a column's group, by its key: the title's and a column in no group's is none", () => {
        const groupOf = foldGroupOf(layout);
        expect(groupOf.get("magenta")).toBe("cyan");
        expect(groupOf.get("t14")).toBe("t01");
        expect(groupOf.has("press")).toBe(false);
        expect(groupOf.has("notes")).toBe(false);
    });

    test("a press folds or unfolds one group, the ids kept in the pane's order (A7-3)", () => {
        expect(pressFold(layout, new Set(["t01"]), "hall", true)).toEqual(["hall", "t01"]);
        expect(pressFold(layout, new Set(["hall", "t01"]), "hall", false)).toEqual(["t01"]);
        expect(pressFold(layout, new Set(["hall"]), "hall", true)).toEqual(["hall"]);
        // An id that names no group folds nothing.
        expect(pressFold(layout, new Set(), "gone", true)).toEqual([]);
    });

    test("columns shown by name unfold the groups holding any of them, and no other (A7-4, A7-7)", () => {
        expect(unfoldFor(layout, ["hall", "cyan", "t01"], ["magenta"])).toEqual(["hall", "t01"]);
        expect(unfoldFor(layout, ["hall", "cyan"], ["lead", "t03"])).toEqual(["cyan"]);
        // The title and a column in no group are in none.
        expect(unfoldFor(layout, ["hall"], ["notes", "press"])).toEqual(["hall"]);
    });

    test("a folded group's row says so, and its eye, its count of columns shown and its columns' rows are as they were (A7-9)", () => {
        const hidden = new Set(["lead"]);
        const seen = view({ folded: new Set(["hall"]), hidden });
        const group = (label: string) => seen.rows.find((row) => row.role === "group" && row.group.label === label);
        expect(group("Setup")).toMatchObject({ folded: true, shown: 2, eye: "mixed", open: true });
        expect(group("Process inks")).toMatchObject({ folded: false, shown: 4, eye: "on" });
        expect(seen.rows.map(line)).toEqual(view({ hidden }).rows.map(line));
        // Folding hides nothing: the pane's counts are the unfolded pane's.
        expect([seen.shown, seen.hidden, seen.total]).toEqual([22, 1, 23]);
    });

    test("a group its page keeps unfolded never folds: a fold kept of it is passed over, a press folds nothing, it makes no fold and its columns name no group to fold — its row any group's", () => {
        const fixed = columnsLayout(COLUMNS, GROUPS.map((group) => (group.label === "Setup" ? { ...group, foldable: false } : group)), COLUMNS.byKey.get("press"));
        expect(fixed.groups.map((group) => [group.label, group.foldable])).toEqual([["Setup", false], ["Process inks", true], ["Climate", true]]);
        // Kept before its page kept it unfolded: passed over, as an id that names no group is.
        expect([...foldedAmong(fixed, ["hall", "cyan"])]).toEqual(["cyan"]);
        expect(foldedAmong(fixed, ["hall"])).toBe(foldedAmong(fixed, undefined));
        expect(pressFold(fixed, new Set(["cyan"]), "hall", true)).toEqual(["cyan"]);
        // Whatever the folded set holds, it makes no fold; its columns name no group, so its label in the grid folds nothing.
        expect(foldsOf(fixed, new Set(["hall", "cyan"]), new Set(), 140, kind).map((fold) => fold.id)).toEqual(["cyan"]);
        const groupOf = foldGroupOf(fixed);
        expect([groupOf.has("hall"), groupOf.has("status"), groupOf.get("magenta")]).toEqual([false, false, "cyan"]);
        // Its row in the pane is any group's: its eye, its count and its columns under it.
        expect(view({}, fixed).rows.map(line)).toEqual(view().rows.map(line));
        expect(view({}, fixed).rows.find((row) => row.role === "group" && row.group.label === "Setup")).toMatchObject({ folded: false, shown: 3, eye: "on" });
    });
});

describe("holds (east-workspace#1915, B1)", () => {
    /** What the page asks: its title at the left, its notes at the right. */
    const PAGE: ColumnsHeld = { start: ["press"], end: ["notes"] };

    test("a column is held where its viewer chose — an end, or let go — else where the page asks, each side in the grid's order (B1-2, B1-12)", () => {
        expect(heldAmong(COLUMNS, PAGE, undefined)).toEqual({ start: ["press"], end: ["notes"] });
        // The viewer holds Status at the left and Cyan at the right, and lets the title go.
        expect(heldAmong(COLUMNS, PAGE, { start: ["status"], end: ["cyan"], free: ["press"] })).toEqual({ start: ["status"], end: ["cyan", "notes"] });
        // A viewer's end stands over the page's: the column the page holds at the right, held at the left.
        expect(heldAmong(COLUMNS, PAGE, { start: ["notes"], end: [], free: [] })).toEqual({ start: ["press", "notes"], end: [] });
        // Each side in the grid's order, whatever order was kept.
        expect(heldAmong(COLUMNS, NONE_HELD, { start: ["status", "hall"], end: ["black", "cyan"], free: [] })).toEqual({ start: ["hall", "status"], end: ["cyan", "black"] });
        // A key that names no column now holds nothing — and no column held is one value.
        expect(heldAmong(COLUMNS, { start: ["gone"], end: [] }, { start: ["nope"], end: [], free: ["neither"] })).toBe(heldAmong(COLUMNS, NONE_HELD, undefined));
    });

    test("a press keeps a choice only where it is not the page's own, each list in the grid's order (B1-9, B1-10, B1-17)", () => {
        expect(pressHold(COLUMNS, PAGE, undefined, "status", "start")).toEqual({ start: ["status"], end: [], free: [] });
        // A column the page holds, let go: kept as let go — and held again where the page holds it, nothing is kept.
        expect(pressHold(COLUMNS, PAGE, undefined, "press", undefined)).toEqual({ start: [], end: [], free: ["press"] });
        expect(pressHold(COLUMNS, PAGE, { start: [], end: [], free: ["press"] }, "press", "start")).toBeUndefined();
        // A viewer's hold moved to the other end, and let go.
        expect(pressHold(COLUMNS, PAGE, { start: ["status"], end: [], free: [] }, "status", "end")).toEqual({ start: [], end: ["status"], free: [] });
        expect(pressHold(COLUMNS, PAGE, { start: ["status"], end: [], free: [] }, "status", undefined)).toBeUndefined();
        // The column the page holds at the right, held at the left.
        expect(pressHold(COLUMNS, PAGE, undefined, "notes", "start")).toEqual({ start: ["notes"], end: [], free: [] });
        // A second hold stands beside the first, in the grid's order; a key kept that names no column goes.
        expect(pressHold(COLUMNS, PAGE, { start: ["status"], end: [], free: [] }, "hall", "start")).toEqual({ start: ["hall", "status"], end: [], free: [] });
        expect(pressHold(COLUMNS, PAGE, { start: ["gone"], end: [], free: [] }, "hall", "end")).toEqual({ start: [], end: ["hall"], free: [] });
        // What a press keeps is what the next reads: a hold set, then let go, is the page's again.
        const set = pressHold(COLUMNS, PAGE, undefined, "cyan", "end");
        expect(heldAmong(COLUMNS, PAGE, set)).toEqual({ start: ["press"], end: ["cyan", "notes"] });
        expect(heldAmong(COLUMNS, PAGE, pressHold(COLUMNS, PAGE, set, "cyan", undefined))).toEqual(PAGE);
    });

    test("the grid is asked for them in the order they are kept as the frame narrows: the title first at the start, the frame's edge first at the end (B1-22)", () => {
        const title = COLUMNS.byKey.get("press");
        expect(holdsAsked({ start: ["press", "hall", "status"], end: ["black", "notes"] }, title, 240))
            .toEqual({ start: ["press", "hall", "status"], end: ["notes", "black"], minScroll: 240 });
        // A title that is not the first held column in the grid's order is still let go last.
        expect(holdsAsked({ start: ["hall", "status"], end: [] }, COLUMNS.byKey.get("status"), 240)).toEqual({ start: ["status", "hall"], end: [], minScroll: 240 });
        // A title its viewer let go, and a Record with none: the others, in the grid's order.
        expect(holdsAsked({ start: ["hall", "status"], end: [] }, title, 240)).toEqual({ start: ["hall", "status"], end: [], minScroll: 240 });
        expect(holdsAsked({ start: ["hall"], end: ["notes"] }, undefined, 240)).toEqual({ start: ["hall"], end: ["notes"], minScroll: 240 });
        // No column held asks the grid nothing.
        expect(holdsAsked(NONE_HELD, title, 240)).toBeUndefined();
    });

    test("a row says the end its column is held at and whether its hold waits, and the pane counts the holds that wait whatever a search lists (B1-25)", () => {
        const held: ColumnsHeld = { start: ["press", "status"], end: ["notes"] };
        const seen = view({ held, waiting: ["status", "notes"] });
        const column = (key: string) => seen.rows.find((row) => row.role === "column" && row.meta.key === key);
        expect(seen.rows.find((row) => row.role === "title")).toMatchObject({ held: "start", waiting: false });
        expect(column("status")).toMatchObject({ held: "start", waiting: true });
        expect(column("notes")).toMatchObject({ held: "end", waiting: true });
        expect(column("hall")).toMatchObject({ held: undefined, waiting: false });
        expect(seen.waiting).toBe(2);
        expect(view().waiting).toBe(0);
        const searched = view({ query: "cyan", held, waiting: ["status", "notes"] });
        expect(searched.rows.map(line)).toEqual(["[Process inks]", "cyan"]);
        expect(searched.waiting).toBe(2);
        // The title its viewer let go is held at neither end.
        expect(view().rows.find((row) => row.role === "title")).toMatchObject({ held: undefined, waiting: false });
    });
});

describe("showing again (A6-10, A6-14)", () => {
    test("every hidden column, or those named", () => {
        expect(showAgain(["lead", "cyan", "notes"], undefined)).toEqual([]);
        expect(showAgain(["lead", "cyan", "notes"], ["cyan"])).toEqual(["lead", "notes"]);
        expect(showAgain(["lead"], ["gone"])).toEqual(["lead"]);
    });
});
