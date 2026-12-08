/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * The status line's words for an Apply and for the issues holding one
 * (`Record - DX Proposal.md` AD3, AD4), each wording the Record's messages
 * give — those the DOM tests' examples never reach among them — a row's
 * word with its article, by its first sound, a meter's hover for each
 * reason it draws no share (east-workspace#1730), and a cycle's keys in the
 * strip: ⌫ its first member, or — on a cycle whose value is optional — that it
 * clears (east-workspace#1844); the Columns pane's counts, flags and
 * names, one and many (east-workspace#1844, A6); and a folded column group's
 * (A7): its stand-in's count, header, strip and hover, and what the cells
 * behind it hold; and the held columns' (east-workspace#1915, B1): the Hold
 * control's names, its menu, the holds that wait, and a range's words with the
 * columns of it under the held ones.
 */

import { describe, expect, test } from "vitest";
import { recordMessages as m } from "./messages.js";

describe("the status line's words", () => {
    test("an Apply says what it sent, each part only where there is one, the first there leading (AD4)", () => {
        const applied = (changes: number, changed: number, added: number, deleted: number) =>
            m.applied({ tally: { changes, changed, added, deleted }, count: (n) => `${n}`, noun: "person", nouns: "people" });
        expect(applied(3, 2, 1, 1)).toBe("Applied 3 changes to 2 people · added 1 · deleted 1");
        expect(applied(1, 1, 0, 0)).toBe("Applied 1 change to 1 person");
        expect(applied(0, 0, 2, 0)).toBe("Applied 2 new people");
        expect(applied(0, 0, 1, 1)).toBe("Applied 1 new person · deleted 1");
        expect(applied(0, 0, 0, 1)).toBe("Applied the deletion of 1 person");
        expect(applied(0, 0, 0, 0)).toBe("Applied");
    });

    test("Issues counts the empty fields, or every issue once the app's refusals are among them (AD3)", () => {
        expect(m.issues({ n: 1, count: "1", refused: false })).toBe("1 required field empty");
        expect(m.issues({ n: 3, count: "3", refused: false })).toBe("3 required fields empty");
        expect(m.issues({ n: 1, count: "1", refused: true })).toBe("1 issue holds Apply");
        expect(m.issues({ n: 2, count: "2", refused: true })).toBe("2 issues hold Apply");
    });

    test("a row's word takes its article by its first sound, not its first letter (AD1)", () => {
        const added = (noun: string) => m.added({ noun });
        expect(["person", "operator", "user", "unit", "uniform", "umbrella stand", "usher", "euro account", "one-off", "hour entry", "honest broker", "hire"].map(added)).toEqual([
            "Added a person", "Added an operator", "Added a user", "Added a unit", "Added a uniform", "Added an umbrella stand", "Added an usher",
            "Added a euro account", "Added a one-off", "Added an hour entry", "Added an honest broker", "Added a hire",
        ]);
    });
});

describe("a meter's hover", () => {
    test("says the value, the max and the share — or, drawing no share, why: the max where it is a number, after the value (east-workspace#1730)", () => {
        expect(m.meterTitle({ value: "31.5", max: "40", percent: "79%" })).toBe("31.5 of 40 · 79%");
        expect(m.meterNoShare({ value: "20", max: "0", why: "low" })).toBe("20 of 0 · no share: its max is 0 or below");
        expect(m.meterNoShare({ value: "NaN", max: "40", why: "value" })).toBe("NaN of 40 · no share: its value is not a finite number");
        expect(m.meterNoShare({ value: "30", max: undefined, why: "max" })).toBe("30 · no share: its max is not a finite number");
        expect(m.meterNoShare({ value: "31.5", max: undefined, why: "unread" })).toBe("31.5 · no share: its max is not read");
        expect(m.meterNoShare({ value: "20", max: undefined, why: "failed" })).toBe("20 · no share: its max or tone could not be read");
    });
});

describe("the Columns pane's words (east-workspace#1844, A6)", () => {
    test("its counts, a group's three, and what hidden columns hold, one and many", () => {
        expect(m.columnsShown({ shown: "15", total: "17" })).toBe("15 of 17");
        expect(m.columnsRailDetail({ shown: "12", total: "17" })).toBe("12 of 17 shown");
        expect(m.columnsGroupCount({ shown: "2", total: "4" })).toBe("2 of 4");
        expect(m.columnsGroupHidden({ total: "4" })).toBe("hidden · 4");
        expect(m.columnsGroupMatches({ matches: "6", total: "40" })).toBe("6 match of 40");
        expect(m.columnsHiddenChip({ count: "5" })).toBe("5 hidden");
        expect(m.columnsHiddenConflicts({ n: 1, count: "1" })).toBe("1 conflict");
        expect(m.columnsHiddenConflicts({ n: 2, count: "2" })).toBe("2 conflicts");
        expect(m.columnsHiddenIssues({ n: 1, count: "1" })).toBe("1 issue");
        expect(m.columnsHiddenIssues({ n: 3, count: "3" })).toBe("3 issues");
        expect(m.columnsNoMatch({ query: "cyann" })).toBe("No columns match \"cyann\"");
        expect(m.columnsEye({ label: "Process inks" })).toBe("Show Process inks");
    });

    test("the chip's name says its flag in words, the collapsed pane's mark where it falls, and a phone's title eye why it stays", () => {
        expect(m.columnsHiddenChipName({ n: 2, count: "2", flag: undefined })).toBe("2 columns hidden, open the Columns pane");
        expect(m.columnsHiddenChipName({ n: 1, count: "1", flag: undefined })).toBe("1 column hidden, open the Columns pane");
        expect(m.columnsHiddenChipName({ n: 5, count: "5", flag: "1 conflict" })).toBe("5 columns hidden, 1 conflict, open the Columns pane");
        expect(m.columnsHiddenMark({ n: 1, count: "1", conflict: true })).toBe("1 conflict in a hidden column");
        expect(m.columnsHiddenMark({ n: 2, count: "2", conflict: true })).toBe("2 conflicts in hidden columns");
        expect(m.columnsHiddenMark({ n: 1, count: "1", conflict: false })).toBe("1 issue in a hidden column");
        expect(m.columnsHiddenMark({ n: 3, count: "3", conflict: false })).toBe("3 issues in hidden columns");
        expect(m.columnsPinStays({ label: "Press" })).toBe("Press stays: the column a phone pins");
    });
});

describe("a folded column group's words (east-workspace#1844, A7)", () => {
    test("its count in the pane, its stand-in's cell and header, and what a press of its label or its Fold does", () => {
        expect(m.columnsGroupFolded({ total: "4" })).toBe("folded · 4");
        expect(m.foldCount({ filled: "3", total: "4" })).toBe("3 of 4");
        expect(m.foldHeader({ group: "Process inks", n: 4, total: "4" })).toBe("Process inks · 4 columns folded — unfold");
        expect(m.foldHeader({ group: "Setup", n: 1, total: "1" })).toBe("Setup · 1 column folded — unfold");
        expect(m.foldToggle({ group: "Process inks", folded: false })).toBe("Fold Process inks");
        expect(m.foldToggle({ group: "Process inks", folded: true })).toBe("Unfold Process inks");
        expect(m.foldKind({ n: 4, total: "4" })).toBe("4 columns folded");
        expect(m.foldKind({ n: 1, total: "1" })).toBe("1 column folded");
    });

    test("the strip over a stand-in's cell names the group, its count, the row and the columns folded, and the key that unfolds", () => {
        expect(m.foldStripLabel({ group: "Process inks", filled: "3", total: "4" })).toBe("Process inks · 3 of 4");
        expect(m.foldStripText({ row: "Press 1", columns: ["Cyan", "Magenta", "Yellow", "Black"] })).toBe("Press 1 · folded: Cyan, Magenta, Yellow, Black");
        expect(m.foldStripKeys()).toBe("⏎ unfold");
    });

    test("a stand-in's hover says its count — or, where the cells behind it hold any, each thing they hold, one and many", () => {
        expect(m.foldTitle({ group: "Process inks", count: "3 of 4", holds: [] })).toBe("Process inks · 3 of 4");
        expect(m.foldTitle({ group: "Process inks", count: "3 of 4", holds: ["2 unsaved", "Cyan is required"] })).toBe("Process inks · 2 unsaved · Cyan is required");
        expect(m.foldUnsaved({ count: "2" })).toBe("2 unsaved");
        expect(m.foldOutside({ headers: ["Cyan"] })).toBe("Cyan is outside its bounds");
        expect(m.foldOutside({ headers: ["Cyan", "Black"] })).toBe("Cyan, Black are outside their bounds");
        expect(m.foldRequired({ headers: ["Cyan"] })).toBe("Cyan is required");
        expect(m.foldRequired({ headers: ["Cyan", "Black"] })).toBe("Cyan, Black are required");
        expect(m.foldConflicts({ n: 1, count: "1" })).toBe("1 conflict");
        expect(m.foldConflicts({ n: 2, count: "2" })).toBe("2 conflicts");
    });
});

describe("the held columns' words (east-workspace#1915, B1)", () => {
    test("the Hold control is named by what its column is: free, held at an end, or held and waiting (B1-9, B1-25)", () => {
        expect(m.holdColumn({ name: "Cyan" })).toBe("Hold Cyan");
        expect(m.heldColumn({ name: "Status", side: "start" })).toBe("Status · held at the left");
        expect(m.heldColumn({ name: "Day plan", side: "end" })).toBe("Day plan · held at the right");
        expect(m.heldWaiting({ name: "Day plan", side: "end" })).toBe("Day plan · held at the right · waiting for a wider frame");
        expect(m.heldWaiting({ name: "Status", side: "start" })).toBe("Status · held at the left · waiting for a wider frame");
        expect([m.holdAtLeft(), m.holdAtRight(), m.holdLetGo()]).toEqual(["Hold at the left", "Hold at the right", "Let go"]);
    });

    test("the holds that wait are counted in the pane's foot and its rail, one and many, alone or after the hidden columns (B1-25)", () => {
        expect(m.holdWaits()).toBe("waits");
        expect(m.holdsWait({ n: 1, count: "1" })).toBe("1 hold waits for a wider frame");
        expect(m.holdsWait({ n: 2, count: "2" })).toBe("2 holds wait for a wider frame");
        expect(m.holdsWaitRail({ n: 1, count: "1" })).toBe("1 hold waits");
        expect(m.holdsWaitRail({ n: 3, count: "3" })).toBe("3 holds wait");
        expect(m.columnsAndHolds({ columns: m.columnsHiddenChip({ count: "5" }), holds: m.holdsWaitRail({ n: 2, count: "2" }) })).toBe("5 hidden · 2 holds wait");
    });

    test("a range says its rows by its columns, and the columns of it under the held ones: by header up to three, by their count past that (B1-8)", () => {
        expect(m.rangeSelected({ rows: "3", cols: "6" })).toBe("3 × 6 selected");
        const under = (columns: string[]) => m.rangeUnder({ rows: "3", cols: "9", columns, count: `${columns.length}` });
        expect(under(["Hall"])).toBe("3 × 9 selected · Hall is under the held columns");
        expect(under(["Hall", "Status"])).toBe("3 × 9 selected · Hall and Status are under the held columns");
        expect(under(["Hall", "Crew lead", "Status"])).toBe("3 × 9 selected · Hall, Crew lead and Status are under the held columns");
        expect(under(["Hall", "Crew lead", "Status", "Cyan"])).toBe("3 × 9 selected · 4 columns are under the held columns");
        expect(under(["a", "b", "c", "d", "e", "f"])).toBe("3 × 9 selected · 6 columns are under the held columns");
    });
});

describe("a cycle's keys in the strip", () => {
    test("Space steps, the members' one-key labels set, and ⌫ sets the first — or clears, on a cycle whose value is optional (east-workspace#1844)", () => {
        expect(m.stripCycleKeys({ set: "0–2", first: "0" })).toBe("space next · 0–2 set · ⌫ 0");
        expect(m.stripCycleKeys({ set: undefined, first: "coated" })).toBe("space next · ⌫ coated");
        expect(m.stripCycleKeys({ set: "1–3", first: undefined })).toBe("space next · 1–3 set · ⌫ clears");
        expect(m.stripCycleKeys({ set: undefined, first: undefined })).toBe("space next · ⌫ clears");
    });
});
