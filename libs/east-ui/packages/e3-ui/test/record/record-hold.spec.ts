/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The columns a Record holds as its grid scrolls sideways (`<Record hold>`,
 * east-workspace#1915): the press plan (`recordHold`) evaluates, reads its
 * presses from e3 and declares the one record its Saves commit to; a Record's
 * payload carries each side's held columns by their keys, in the grid's order
 * — the title at the start whatever the page names, a column made from a
 * struct's fields as each of its columns — and a `hold` of another shape, or
 * naming what cannot be held, is refused, naming the side and the remedy.
 * Which holds are in force at a width, where they draw and what a viewer
 * holds is the renderer's, on e3 itself (e3-ui-components'
 * `record/held.dom.test.tsx`).
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { East, equalFor, printFor, type ValueTypeOf } from "@elaraai/east";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { pathToString } from "@elaraai/e3-types";
import { Data, Record, RecordPayloadType, deriveManifest } from "@elaraai/e3-ui/internal";
import { refusingPlatform } from "../refusing-platform.js";
import * as ex from "./record-hold.examples.js";
import * as units from "./record-member-units.examples.js";

describeEast("Record — columns held as the grid scrolls sideways (east-workspace#1915)", test => {
    Assert.examples(test, {
        recordHold: ex.recordHold,
    });
}, { platformFns: TestImpl });

const HoldType = RecordPayloadType.fields.hold;
const holdEqual = equalFor(HoldType);
const printHold = printFor(HoldType);
/** The columns a Record's payload says it holds, each side's by their keys. */
type Hold = ValueTypeOf<typeof HoldType>;

/** The press plan's columns but its status and its action, which need a register and nothing here reads: built without reading the record. */
const columns = {
    name:   Record.column.title(ex.PlannedPress, { header: "Press" }),
    hall:   Record.column.text(ex.PlannedPress, { header: "Hall" }),
    lead:   Record.column.text(ex.PlannedPress, { header: "Crew lead" }),
    inks:   Record.column.quantity(ex.PlannedPress, { each: { cyan: "Cyan", magenta: "Magenta", yellow: "Yellow", black: "Black" } }),
    shifts: Record.column.quantity(ex.PlannedPress, { each: { day: "Day", night: "Night" } }),
    notes:  Record.column.text(ex.PlannedPress, { header: "Notes" }),
};

describe("the columns a Record holds", () => {
    /** The press plan's payload, given a `hold` — or none. */
    const payloadWith = (given: unknown, over: object = columns): ValueTypeOf<typeof RecordPayloadType> =>
        East.compile(East.function([], RecordPayloadType, () => Record.Payload({
            record: Record.bind(ex.recordHoldPresses), window: Data.bindPaged(ex.recordHoldPresses), columns: over, edits: { insertRows: false },
            ...(given === undefined ? {} : { hold: given }),
        })), refusingPlatform)();

    test("its payload carries each side's by their keys, in the grid's order — the title at the start, a struct's column as each of its columns", () => {
        const inks = ["inks:cyan", "inks:magenta", "inks:yellow", "inks:black"];
        const carriedFor: readonly (readonly [string, unknown, Hold])[] = [
            ["left out", undefined, { start: ["name"], end: [] }],
            ["nothing named", {}, { start: ["name"], end: [] }],
            ["others at the start, out of order", { start: ["notes", "hall"] }, { start: ["name", "hall", "notes"], end: [] }],
            ["the title written out", { start: ["name", "lead"] }, { start: ["name", "lead"], end: [] }],
            ["one at the end", { end: ["notes"] }, { start: ["name"], end: ["notes"] }],
            ["a struct's column at each end", { start: ["inks"], end: ["notes", "shifts"] }, { start: ["name", ...inks], end: ["shifts:day", "shifts:night", "notes"] }],
            ["the title at the end", { end: ["name"] }, { start: [], end: ["name"] }],
        ];
        for (const [what, given, carried] of carriedFor) {
            const { hold } = payloadWith(given);
            assert.ok(holdEqual(hold, carried), `${what}: ${printHold(hold)}`);
        }
    });

    test("a Record with no title holds only what its page names", () => {
        const untitled = { hall: columns.hall, lead: columns.lead, notes: columns.notes };
        assert.ok(holdEqual(payloadWith(undefined, untitled).hold, { start: [], end: [] }));
        assert.ok(holdEqual(payloadWith({ start: ["lead"], end: ["notes"] }, untitled).hold, { start: ["lead"], end: ["notes"] }));
    });

    test("a `hold` that is not `{ start?, end? }` of column keys is refused, saying its shape", () => {
        for (const given of ["name", ["name"], null, { left: ["name"] }, { start: "name" }, { end: [1] }, { start: [East.value("name")] }]) {
            assert.throws(() => payloadWith(given), /^Error: Record: `hold` is `\{ start\?, end\? \}`, each a list of column keys — literals, never an expression$/);
        }
    });

    test("a key that is no column is refused, naming the side and the columns", () => {
        assert.throws(() => payloadWith({ start: ["crew"] }), /^Error: Record: `hold\.start` names "crew", which is not a column \(name, hall, lead, inks, shifts, notes\)$/);
        // A struct's column is held whole, by its own key: one of its columns' keys is no column of the page's.
        assert.throws(() => payloadWith({ end: ["inks:cyan"] }), /^Error: Record: `hold\.end` names "inks:cyan", which is not a column \(name, hall, lead, inks, shifts, notes\)$/);
    });

    test("a column named twice on a side, or at both ends, is refused", () => {
        assert.throws(() => payloadWith({ end: ["notes", "notes"] }), /^Error: Record: `hold\.end` names "notes" twice — a column is held once$/);
        assert.throws(() => payloadWith({ start: ["hall"], end: ["notes", "hall"] }), /^Error: Record: column "hall" is in `hold\.start` and `hold\.end` — a column is held at one end$/);
    });

    test("a column made from a register's members is refused: a viewer holds one of its columns", () => {
        assert.throws(() => Record.Payload({
            record: Record.bind(units.recordMemberUnitsJobs), window: Data.bindPaged(units.recordMemberUnitsJobs), edits: { insertRows: false },
            columns: { name: Record.column.title(units.Job, { header: "Job" }), used: Record.column.quantity(units.Job, { each: "materials" }) },
            hold: { end: ["used"] },
        }), /^Error: Record: `hold\.end` names "used", whose columns are the members of "materials", known only once the page runs — a viewer holds one of them in the Columns pane$/);
    });
});

describe("the example", () => {
    test("reads its presses from e3, and declares the one record its Saves commit to", () => {
        const manifest = deriveManifest(ex.recordHold.fn);
        assert.deepEqual(manifest.paths.map(pathToString).sort(), [pathToString(ex.recordHoldPresses.path)]);
        assert.deepEqual([...new Set(manifest.records)], [ex.recordHoldPresses.name]);
    });
});
