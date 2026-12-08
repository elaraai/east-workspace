/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Items of the app's own in a Calendar's toolbar (`<Calendar toolbarItems>`,
 * east-workspace#1844): the press runs under their rail
 * (`calendarToolbarItems`) and the same runs read only
 * (`calendarToolbarItemsReadOnly`) evaluate, and declare what they read of e3;
 * a Calendar's payload carries the items as declared, in the order given, and
 * none where the option is left out — read here from a Calendar under a rail,
 * whose payload reads nothing of e3 as it is evaluated (a kind over a record
 * read whole reads it then); and a list that is no list of declared items, an
 * empty key and a key given twice are refused in the Calendar's name, each
 * naming the remedy, before a kind is built. How the items draw,
 * fold and gather in More is the renderer's, on e3 itself (e3-ui-components'
 * `calendar/toolbar-items.dom.test.tsx`, over the runs under their rail and
 * over the runs read only). What an item's declaration takes and refuses is
 * the Record's spec's (`record/record-toolbar-items.spec.ts`).
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { East, NullType, StringType, type ValueTypeOf } from "@elaraai/east";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { pathToString } from "@elaraai/e3-types";
import { Slice } from "@elaraai/east-ui";
import { Calendar, CalendarPayloadType, Data, Record, Toolbar, createCalendarPayload, deriveManifest } from "@elaraai/e3-ui/internal";
import { refusingPlatform } from "../refusing-platform.js";
import * as ex from "./calendar-toolbar-items.examples.js";

describeEast("Calendar — items of the app's own in its toolbar (east-workspace#1844)", test => {
    Assert.examples(test, {
        calendarToolbarItems: ex.calendarToolbarItems,
        calendarToolbarItemsReadOnly: ex.calendarToolbarItemsReadOnly,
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

describe("the items a Calendar's toolbar is given", () => {
    /**
     * A Calendar of the press runs under a rail — its one event kind read through its source's interval index, its record
     * read by no part of the payload's evaluation — given `toolbarItems`, or none.
     */
    const payloadWith = (given: unknown): ValueTypeOf<typeof CalendarPayloadType> =>
        East.compile(East.function([], CalendarPayloadType, ($) => {
            const runs = $.let(Record.bind(ex.calendarToolbarRuns));
            const index = $.let(Data.bindPaged(ex.calendarToolbarRuns, { indexes: ["calendar_toolbar_runs_by_time"] }));
            const entries = $.let(Data.bindPaged(ex.calendarToolbarRuns));
            return createCalendarPayload({
                slice: { slice: Slice.bindRecords("spec.calendarToolbarItems", { run: { source: index, range: "start" } }) },
                events: { run: Calendar.events(runs, { name: "Press runs", icon: "print", title: "job", start: "start", end: "end", entries }) },
                ...(given === undefined ? {} : { toolbarItems: given }),
            } as never);
        }), refusingPlatform)();

    test("left out, its payload carries none", () => {
        assert.equal(payloadWith(undefined).toolbarItems.length, 0);
        assert.equal(payloadWith([]).toolbarItems.length, 0);
    });

    test("its payload carries each as declared, in the order given", () => {
        const { toolbarItems } = payloadWith(declared());
        assert.deepEqual(toolbarItems.map((item) => `${item.type}:${item.value.key}:${item.value.side.type}`), ["segment:shift:start", "button:publish:end"]);
        const [shift, publish] = toolbarItems;
        assert.ok(shift?.type === "segment" && publish?.type === "button");
        assert.deepEqual([shift.value.label, shift.value.value, shift.value.options.map((option) => option.label)], ["Shift", "late", ["Early", "Late"]]);
        assert.deepEqual([publish.value.label, publish.value.disabled], ["Publish plan", false]);
    });

    test("a `toolbarItems` that is no list of declared items is refused, saying how one is declared", () => {
        const refused = /^Error: Calendar: `toolbarItems` is a list of items, each declared with `Toolbar\.button`, `Toolbar\.segment` or `Toolbar\.component` — a literal list, never an expression$/;
        const print = Toolbar.button({ key: "print", label: "Print", onClick: press });
        for (const given of ["print", null, print, { print }, [print, "print"], [{ key: "print" }]]) {
            assert.throws(() => payloadWith(given), refused);
        }
    });

    test("an item with an empty key, and two with one key, are refused", () => {
        assert.throws(() => payloadWith([Toolbar.button({ key: " ", label: "Print", onClick: press })]),
            /^Error: Calendar: a `toolbarItems` item has an empty `key` — give each item a key of its own$/);
        assert.throws(() => payloadWith([
            Toolbar.button({ key: "print", label: "Print", onClick: press }),
            Toolbar.segment({ key: "print", label: "Paper", value: "a4", options: [{ value: "a4", label: "A4" }], onChange: pick }),
        ]), /^Error: Calendar: two `toolbarItems` items share the key `print` — give each item a key of its own$/);
    });

    test("the items are refused before a kind is built: a list that is none is named, whatever else the Calendar is given", () => {
        // Working hours that end before they start are refused too, after the items.
        assert.throws(() => East.function([], CalendarPayloadType, ($) => {
            const runs = $.let(Record.bind(ex.calendarToolbarRuns));
            return createCalendarPayload({
                events: { run: Calendar.events(runs, { name: "Press runs", icon: "print", title: "job", start: "start", end: "end" }) },
                hours: { from: 22n, to: 6n }, toolbarItems: "print",
            } as never);
        }), /^Error: Calendar: `toolbarItems` is a list of items, each declared with /);
    });
});

describe("the examples", () => {
    test("the runs under their rail read their presses whole and page the runs, reading them never whole, and declare the one record their Saves commit to", () => {
        const manifest = deriveManifest(ex.calendarToolbarItems.fn);
        assert.deepEqual(manifest.paths.map(pathToString), [`.records.${ex.calendarToolbarPresses.name}`]);
        assert.deepEqual([...new Set(manifest.records)], [ex.calendarToolbarRuns.name]);
    });

    test("the runs read only, with no rail, read the presses and the runs whole", () => {
        const manifest = deriveManifest(ex.calendarToolbarItemsReadOnly.fn);
        assert.deepEqual(manifest.paths.map(pathToString), [`.records.${ex.calendarToolbarPresses.name}`, `.records.${ex.calendarToolbarRuns.name}`]);
        assert.deepEqual([...new Set(manifest.records)], [ex.calendarToolbarRuns.name]);
    });
});
