/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Record's Columns pane (`<Record columnsPane>`, east-workspace#1844): the
 * stations (`recordColumns`, `recordColumnsNone`, `recordColumnsMobile`)
 * evaluate, read their banks, channels and stations from e3, and declare the
 * one record their Saves commit to; a Record's payload carries where its
 * Columns pane stands — the frame's start, unless the page says `"none"` —
 * and a `columnsPane` other than those is refused, naming both. Each column
 * group carries whether a viewer may fold it (`recordColumnsUnfoldable`):
 * `true` unless the page says `false`, a literal, anything else refused,
 * naming the group. What the pane lists, hides, shows and folds is the
 * renderer's, on e3 itself (e3-ui-components' `record/columns-pane.dom.test.tsx`
 * and `record/fold.dom.test.tsx`).
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { East, equalFor, printFor, variant, type ValueTypeOf } from "@elaraai/east";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { pathToString } from "@elaraai/e3-types";
import { Data, Record, RecordPayloadType, deriveManifest } from "@elaraai/e3-ui/internal";
import { refusingPlatform } from "../refusing-platform.js";
import * as ex from "./record-columns.examples.js";

describeEast("Record — the Columns pane (east-workspace#1844)", test => {
    Assert.examples(test, {
        recordColumns: ex.recordColumns,
        recordColumnsNone: ex.recordColumnsNone,
        recordColumnsUnfoldable: ex.recordColumnsUnfoldable,
        recordColumnsMobile: ex.recordColumnsMobile,
    });
}, { platformFns: TestImpl });

const PaneType = RecordPayloadType.fields.columnsPane;
const paneEqual = equalFor(PaneType);
const printPane = printFor(PaneType);
/** Where a Record's payload says its Columns pane stands: the frame's start, or none. */
type Pane = ValueTypeOf<typeof PaneType>;

describe("where the Columns pane stands", () => {
    // The stations' Record over a window, their names alone: built without reading the record.
    const columns = { name: Record.column.title(ex.Station, { header: "Station" }) };

    test("its payload carries the frame's start, unless the page says \"none\" — no pane", () => {
        // What the page gives — left out, or a literal — and where its payload then says the pane stands.
        const carriedFor: readonly (readonly ["start" | "none" | undefined, Pane])[] = [
            [undefined, variant("start", null)],
            ["start", variant("start", null)],
            ["none", variant("none", null)],
        ];
        for (const [given, carried] of carriedFor) {
            const payload = East.compile(East.function([], RecordPayloadType, () => Record.Payload({
                record: Record.bind(ex.recordColumnsStations), window: Data.bindPaged(ex.recordColumnsStations), columns, edits: { insertRows: false },
                ...(given === undefined ? {} : { columnsPane: given }),
            })), refusingPlatform)();
            assert.ok(paneEqual(payload.columnsPane, carried), `${given ?? "left out"}: ${printPane(payload.columnsPane)}`);
        }
    });

    test("a `columnsPane` other than \"start\" or \"none\" is refused, naming the two", () => {
        for (const given of ["end", "", East.value("none")]) {
            assert.throws(() => Record.Payload({
                record: Record.bind(ex.recordColumnsStations), window: Data.bindPaged(ex.recordColumnsStations), columns, edits: { insertRows: false }, columnsPane: given,
            }), /^Error: Record: `columnsPane` is "start", the Columns pane at the frame's start, or "none", no pane — a literal, never an expression$/);
        }
    });
});

describe("whether a viewer may fold a column group", () => {
    // The stations' Record over a window, where they stand and when they were serviced: built without reading the record.
    const columns = {
        name: Record.column.title(ex.Station, { header: "Station" }),
        site: Record.column.text(ex.Station, { header: "Site" }),
        region: Record.column.text(ex.Station, { header: "Region" }),
        serviced: Record.column.date(ex.Station, { header: "Serviced" }),
    };

    test("its payload carries each group's: `true` unless the page says `false`", () => {
        const payload = East.compile(East.function([], RecordPayloadType, () => Record.Payload({
            record: Record.bind(ex.recordColumnsStations), window: Data.bindPaged(ex.recordColumnsStations), columns, edits: { insertRows: false },
            columnGroups: [{ label: "Where", columnKeys: ["site", "region"], foldable: false }, { label: "When", columnKeys: ["serviced"] }],
        })), refusingPlatform)();
        assert.deepEqual(payload.columnGroups.map((group) => [group.label, [...group.columnKeys], group.foldable]),
            [["Where", ["site", "region"], false], ["When", ["serviced"], true]]);
    });

    test("a `foldable` other than `true` or `false` is refused, naming the group", () => {
        for (const given of ["no", 0, East.value(false)]) {
            assert.throws(() => Record.Payload({
                record: Record.bind(ex.recordColumnsStations), window: Data.bindPaged(ex.recordColumnsStations), columns, edits: { insertRows: false },
                columnGroups: [{ label: "Where", columnKeys: ["site", "region"], foldable: given as unknown as boolean }],
            }), /^Error: Record: column group "Where" takes `foldable` true or false — a literal, never an expression$/);
        }
    });
});

describe("the examples", () => {
    test("read their banks, channels and stations from e3 — the pages with no pane or no channels their stations alone — and declare the one record their Saves commit to", () => {
        const all = [ex.recordColumnsBanks, ex.recordColumnsChannels, ex.recordColumnsStations].map((record) => pathToString(record.path)).sort();
        const stations = [pathToString(ex.recordColumnsStations.path)];
        for (const [{ fn }, read] of [[ex.recordColumns, all], [ex.recordColumnsNone, stations], [ex.recordColumnsUnfoldable, stations], [ex.recordColumnsMobile, all]] as const) {
            const manifest = deriveManifest(fn);
            assert.deepEqual(manifest.paths.map(pathToString).sort(), read);
            assert.deepEqual([...new Set(manifest.records)], [ex.recordColumnsStations.name]);
        }
    });
});
