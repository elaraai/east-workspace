/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Items of the app's own in a Sheet's toolbar (`<Sheet toolbarItems>`,
 * east-workspace#1844): the press runs (`sheetToolbarItems`) evaluates, pages
 * its runs from e3 and declares the one record its Saves commit to, and the
 * day's runs read only (`sheetToolbarItemsReadOnly`) evaluates and reads
 * nothing; a Sheet's payload carries the items as declared, in the order
 * given, and none where the option is left out — over a record and over rows
 * of the page's own alike; and a list that is no list of declared items, an
 * empty key and a key given twice are refused in the Sheet's name, each naming
 * the remedy. How the items draw, fold and gather in More is the renderer's,
 * on e3 itself (e3-ui-components' `sheet/toolbar-items.dom.test.tsx`, over the
 * rail's rows and over the page's own). What an item's declaration takes and
 * refuses is the Record's spec's (`record/record-toolbar-items.spec.ts`).
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { ArrayType, East, NullType, StringType, type ValueTypeOf } from "@elaraai/east";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { pathToString } from "@elaraai/e3-types";
import { Data, Record, Sheet, SheetPayloadType, Toolbar, deriveManifest } from "@elaraai/e3-ui/internal";
import { refusingPlatform } from "../refusing-platform.js";
import * as ex from "./sheet-toolbar-items.examples.js";

describeEast("Sheet — items of the app's own in its toolbar (east-workspace#1844)", test => {
    Assert.examples(test, {
        sheetToolbarItems: ex.sheetToolbarItems,
        sheetToolbarItemsReadOnly: ex.sheetToolbarItemsReadOnly,
    });
}, { platformFns: TestImpl });

/** What a press does, and what a pick does: nothing here calls either. */
const press = East.function([], NullType, (_$) => {});
const pick = East.function([StringType], NullType, (_$, _next) => {});

/** The shift's choice and the plan's button, as a page declares them. */
const declared = () => [
    Toolbar.segment({
        key: "shift", label: "Shift", value: "late", onChange: pick,
        options: [{ value: "early", label: "Early" }, { value: "late", label: "Late" }],
    }),
    Toolbar.button({ key: "publish", side: "end", label: "Publish plan", icon: "paper-plane", onClick: press }),
];

/** What a payload's items read as: each one's kind, key and side. */
const read = (payload: ValueTypeOf<typeof SheetPayloadType>) => payload.toolbarItems.map((item) => `${item.type}:${item.value.key}:${item.value.side.type}`);

describe("the items a Sheet's toolbar is given", () => {
    /** The press runs' payload over their record, read a window at a time and built without reading it, given `toolbarItems` — or none. */
    const overRecord = (given: unknown): ValueTypeOf<typeof SheetPayloadType> =>
        East.compile(East.function([], SheetPayloadType, () => Sheet.Payload({
            record: Record.bind(ex.sheetToolbarRuns), window: Data.bindPaged(ex.sheetToolbarRuns), edits: { insertRows: false },
            columns: { job: Sheet.column.text(ex.ToolbarRun, { header: "Job" }), hall: Sheet.column.text(ex.ToolbarRun, { header: "Hall" }) },
            ...(given === undefined ? {} : { toolbarItems: given }),
        })), refusingPlatform)();

    /** A read-only sheet's payload over rows of the page's own, given `toolbarItems` — or none. */
    const overData = (given: unknown): ValueTypeOf<typeof SheetPayloadType> =>
        East.compile(East.function([], SheetPayloadType, ($) => {
            const rows = $.const([{ id: "R-01", job: "Catalogue", press: "Press 1", hours: 8.0 }], ArrayType(ex.ToolbarRunRow));
            return Sheet.Payload({
                data: rows, id: "id", readOnly: true,
                columns: { job: Sheet.column.text(ex.ToolbarRunRow, { header: "Job" }) },
                ...(given === undefined ? {} : { toolbarItems: given }),
            });
        }), refusingPlatform)();

    test("left out, its payload carries none", () => {
        for (const payloadWith of [overRecord, overData]) {
            assert.equal(payloadWith(undefined).toolbarItems.length, 0);
            assert.equal(payloadWith([]).toolbarItems.length, 0);
        }
    });

    test("over a record, its payload carries each as declared, in the order given", () => {
        const payload = overRecord(declared());
        assert.deepEqual(read(payload), ["segment:shift:start", "button:publish:end"]);
        const [shift, publish] = payload.toolbarItems;
        assert.ok(shift?.type === "segment" && publish?.type === "button");
        assert.deepEqual([shift.value.label, shift.value.value, shift.value.options.map((option) => option.label)], ["Shift", "late", ["Early", "Late"]]);
        assert.deepEqual([publish.value.label, publish.value.disabled], ["Publish plan", false]);
    });

    test("over rows of the page's own, read only, its payload carries them the same", () => {
        assert.deepEqual(read(overData(declared())), ["segment:shift:start", "button:publish:end"]);
    });

    test("a `toolbarItems` that is no list of declared items is refused, saying how one is declared", () => {
        const refused = /^Error: Sheet: `toolbarItems` is a list of items, each declared with `Toolbar\.button`, `Toolbar\.segment` or `Toolbar\.component` — a literal list, never an expression$/;
        const print = Toolbar.button({ key: "print", label: "Print", onClick: press });
        for (const given of ["print", null, print, { print }, [print, "print"], [{ key: "print" }]]) {
            assert.throws(() => overRecord(given), refused);
            assert.throws(() => overData(given), refused);
        }
    });

    test("an item with an empty key, and two with one key, are refused", () => {
        assert.throws(() => overRecord([Toolbar.button({ key: " ", label: "Print", onClick: press })]),
            /^Error: Sheet: a `toolbarItems` item has an empty `key` — give each item a key of its own$/);
        assert.throws(() => overRecord([
            Toolbar.button({ key: "print", label: "Print", onClick: press }),
            Toolbar.segment({ key: "print", label: "Paper", value: "a4", options: [{ value: "a4", label: "A4" }], onChange: pick }),
        ]), /^Error: Sheet: two `toolbarItems` items share the key `print` — give each item a key of its own$/);
    });
});

describe("the examples", () => {
    test("the press runs page through the rail's source, reading none whole, and declare the one record their Saves commit to", () => {
        const manifest = deriveManifest(ex.sheetToolbarItems.fn);
        assert.deepEqual(manifest.paths.map(pathToString), []);
        assert.deepEqual([...new Set(manifest.records)], [ex.sheetToolbarRuns.name]);
    });

    test("the day's runs, read only, read nothing of e3: no dataset, and no record", () => {
        const manifest = deriveManifest(ex.sheetToolbarItemsReadOnly.fn);
        assert.deepEqual([manifest.paths.length, manifest.records.length], [0, 0]);
    });
});
