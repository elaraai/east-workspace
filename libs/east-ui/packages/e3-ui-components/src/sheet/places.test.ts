/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the Sheet's modules load east-ui-components' entry,
 * which needs one as it loads (#1179).
 *
 * The batch's places among the columns (east-workspace#1844, A6-13): an issue
 * falls on its field's column, and on none for its row whole; of what falls
 * only in columns the grid leaves out, nothing while every column is drawn,
 * each issue in hidden columns counted there once, and none with a column
 * drawn — nor one in a column a drawn stand-in stands for (A7-5), whose cell
 * shows it. A conflict's place is held on e3, where another session's write
 * makes one (`record/columns-pane.dom.test.tsx`): only an editing session's
 * merge makes a conflict. How many of a row's conflicts a cell standing for
 * several columns counts is held here over the marks a merge leaves, each
 * conflict once.
 */

import { describe, test, expect } from "vitest";
import { StringType, StructType, none, printFor, some, variant } from "@elaraai/east";
import { Editing } from "@elaraai/east-ui/internal";
import type { EditIssue } from "@elaraai/east-ui-components";
import type { ConflictMarks } from "@elaraai/east-ui-components/internal";
import { foldColumns, foldKey, indexColumns } from "./model.js";
import { NO_OUT_OF_SIGHT, conflicted, conflictsAmong, issueColumns, outOfSightOf } from "./places.js";

/** A station's draft: what a conflict's steps would be read over. */
const Draft = Editing.Types.Draft(StructType({ name: StringType, bank: StringType, channel: StringType, notes: StringType }));

const col = (key: string) => ({
    key, header: key, sub: none, width: none, kind: variant("text", null), dataType: null, payloadType: null, editable: true, fill: [], detailCell: none, from: none,
});
const all = indexColumns([col("name"), col("bank"), col("channel"), col("notes")] as never);

/** The columns the grid draws with these left out, as the Sheet's decode leaves out those its viewer hides. */
function drawnWithout(...hidden: string[]) {
    const hide = new Set(hidden);
    return indexColumns(all.list.filter((meta) => !hide.has(meta.key)).map((meta) => meta.raw));
}

const issue = (entry: string, field: string | undefined): EditIssue => ({
    entry, row: none, field: field === undefined ? none : some(field), message: "Refused upstream",
});

/** No conflict waits to be chosen. */
const NO_CONFLICTS = { conflicts: new Map() };

describe("an issue's place", () => {
    test("its field's column — none for its row whole, nor for a field no column shows", () => {
        expect(issueColumns(issue("s1", "bank"), all).map((meta) => meta.key)).toEqual(["bank"]);
        expect(issueColumns(issue("s1", undefined), all)).toEqual([]);
        expect(issueColumns(issue("s1", "serial"), all)).toEqual([]);
    });
});

describe("what falls out of sight", () => {
    test("nothing while every column is drawn", () => {
        const issues = [issue("s1", "bank"), issue("s2", "channel")];
        expect(outOfSightOf(NO_CONFLICTS, issues, all, all, Draft, undefined)).toBe(NO_OUT_OF_SIGHT);
    });

    test("each issue in a hidden column, counted there once; none in a column drawn, nor one of its row whole", () => {
        const issues = [issue("s1", "bank"), issue("s2", "bank"), issue("s3", "channel"), issue("s4", "name"), issue("s5", undefined)];
        const seen = outOfSightOf(NO_CONFLICTS, issues, all, drawnWithout("bank", "notes"), Draft, undefined);
        expect(seen.issues).toBe(2);
        expect(seen.conflicts).toBe(0);
        expect([...seen.columns]).toEqual([["bank", { conflicts: 0, issues: 2 }]]);
        expect(seen.places).toEqual([{ columns: ["bank"], conflict: false }, { columns: ["bank"], conflict: false }]);
    });

    test("nothing where the hidden columns hold no issue", () => {
        expect(outOfSightOf(NO_CONFLICTS, [issue("s1", "name")], all, drawnWithout("notes"), Draft, undefined)).toBe(NO_OUT_OF_SIGHT);
    });

    test("an issue in a column folded away behind a drawn stand-in is in sight there; one in a hidden column beside it is not (A7-5)", () => {
        // Bank and Channel folded behind one stand-in, Notes hidden: the grid draws Name and the stand-in.
        const shown = all.list.filter((meta) => meta.key !== "notes").map((meta) => meta.raw);
        const folded = foldColumns(shown, [{ id: "wiring", header: "Wiring", columns: ["bank", "channel"], width: 140, kind: "2 columns folded" }], all)!;
        const drawn = indexColumns(folded.columns, folded.stands);
        expect(drawn.list.map((meta) => meta.key)).toEqual(["name", foldKey("wiring")]);
        const seen = outOfSightOf(NO_CONFLICTS, [issue("s1", "bank"), issue("s2", "channel"), issue("s3", "notes")], all, drawn, Draft, undefined);
        expect(seen.issues).toBe(1);
        expect([...seen.columns]).toEqual([["notes", { conflicts: 0, issues: 1 }]]);
        // Folded alone, nothing is out of sight.
        const foldedAlone = foldColumns(all.list.map((meta) => meta.raw), [{ id: "wiring", header: "Wiring", columns: ["bank", "channel"], width: 140, kind: "2 columns folded" }], all)!;
        expect(outOfSightOf(NO_CONFLICTS, [issue("s1", "bank")], all, indexColumns(foldedAlone.columns, foldedAlone.stands), Draft, undefined)).toBe(NO_OUT_OF_SIGHT);
    });
});

describe("the conflicts a cell standing for several columns counts (A7-5)", () => {
    /** A column made from one member of the `levels` field, as a column from data crosses. */
    const member = (name: string) => ({ ...col(`levels:${name}`), from: some({ column: "levels", field: "levels", member: name, clears: true }) });
    const columns = indexColumns([col("name"), col("bank"), member("a"), member("b"), member("c")] as never);
    const among = (...keys: string[]) => keys.map((key) => columns.byKey.get(key)!);
    /** A conflict's step at a `Dict`'s entry: its key as East prints it. */
    const at = (name: string) => ({ kind: "key" as const, key: printFor(StringType)(name) });

    test("each conflict once: a field's own column's, and a member's column's at its member's place — none among columns it does not fall on", () => {
        // Bank changed on both sides, and the levels of members a and c.
        const marks: ConflictMarks = { fields: new Set(["bank", "levels"]), within: new Map([["bank", [[]]], ["levels", [[at("a")], [at("c")]]]]), whole: false };
        expect(conflictsAmong(among("name"), marks)).toBe(0);
        expect(conflictsAmong(among("name", "bank"), marks)).toBe(1);
        expect(conflictsAmong(among("levels:a", "levels:b"), marks)).toBe(1);
        expect(conflictsAmong(among("levels:b"), marks)).toBe(0);
        expect(conflictsAmong(among("bank", "levels:a", "levels:b", "levels:c"), marks)).toBe(3);
        expect(conflictsAmong(among("bank", "levels:a"), undefined)).toBe(0);
    });

    test("one at a field whole falls on every one of its members' columns, and is one conflict", () => {
        const whole: ConflictMarks = { fields: new Set(["levels"]), within: new Map([["levels", [[]]]]), whole: false };
        const levels = among("levels:a", "levels:b", "levels:c");
        expect(levels.filter((meta) => conflicted(meta, whole))).toHaveLength(3);
        expect(conflictsAmong(levels, whole)).toBe(1);
    });

    test("a struct's field of the member's name is its place too, and two conflicts inside one field's own column are two", () => {
        const struct: ConflictMarks = { fields: new Set(["levels"]), within: new Map([["levels", [[{ kind: "field", name: "b" }]]]]), whole: false };
        expect(conflictsAmong(among("levels:a", "levels:c"), struct)).toBe(0);
        expect(conflictsAmong(among("levels:a", "levels:b"), struct)).toBe(1);
        const twice: ConflictMarks = { fields: new Set(["bank"]), within: new Map([["bank", [[{ kind: "field", name: "row" }], [{ kind: "field", name: "slot" }]]]]), whole: false };
        expect(conflictsAmong(among("bank"), twice)).toBe(2);
    });
});
