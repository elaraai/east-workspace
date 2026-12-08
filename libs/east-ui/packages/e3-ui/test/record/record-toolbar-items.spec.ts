/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Items of the app's own in a Record's toolbar (`<Record toolbarItems>`,
 * east-workspace#1844): the press plan with two items (`recordToolbarItems`)
 * and with six, one of each kind (`recordToolbarItemsMany`), each evaluates,
 * pages its presses from e3 and declares the one record its Saves commit to; a
 * Record's payload carries the items as declared, in the order given — each
 * one's key, side, rank and what its kind takes, a component's forms among
 * them — and none where the option is
 * left out; and a list that is no list of declared items, an empty key, a key
 * given twice, a button for a phone's row with no icon and a component with no
 * form are refused, each naming the remedy. How the items draw, fold and
 * gather in More is the renderer's, on e3 itself (e3-ui-components'
 * `record/toolbar-items.dom.test.tsx`).
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { ArrayType, East, IntegerType, NullType, OptionType, StringType, equalFor, none, printFor, some, variant, type ValueTypeOf } from "@elaraai/east";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { pathToString } from "@elaraai/e3-types";
import { Text } from "@elaraai/east-ui/internal";
import { Data, Record, RecordPayloadType, Toolbar, ToolbarOptionType, ToolbarSideType, deriveManifest } from "@elaraai/e3-ui/internal";
import { refusingPlatform } from "../refusing-platform.js";
import * as ex from "./record-toolbar-items.examples.js";

describeEast("Record — items of the app's own in its toolbar (east-workspace#1844)", test => {
    Assert.examples(test, {
        recordToolbarItems: ex.recordToolbarItems,
        recordToolbarItemsMany: ex.recordToolbarItemsMany,
    });
}, { platformFns: TestImpl });

const rankEqual = equalFor(OptionType(IntegerType));
const textEqual = equalFor(OptionType(StringType));
const sideEqual = equalFor(ToolbarSideType);
const printSide = printFor(ToolbarSideType);
const optionsEqual = equalFor(ArrayType(ToolbarOptionType));

/** The press plan's columns: built without reading the record. */
const columns = {
    name: Record.column.title(ex.ShiftPress, { header: "Press" }),
    hall: Record.column.text(ex.ShiftPress, { header: "Hall" }),
};

/** What a press does, and what a pick does: nothing here calls either. */
const press = East.function([], NullType, (_$) => {});
const pick = East.function([StringType], NullType, (_$, _next) => {});

describe("the items a Record's toolbar is given", () => {
    /** The press plan's payload, given `toolbarItems` — or none. */
    const payloadWith = (given: unknown): ValueTypeOf<typeof RecordPayloadType> =>
        East.compile(East.function([], RecordPayloadType, () => Record.Payload({
            record: Record.bind(ex.recordToolbarPresses), window: Data.bindPaged(ex.recordToolbarPresses), columns, edits: { insertRows: false },
            ...(given === undefined ? {} : { toolbarItems: given }),
        })), refusingPlatform)();

    test("left out, its payload carries none", () => {
        assert.equal(payloadWith(undefined).toolbarItems.length, 0);
        assert.equal(payloadWith([]).toolbarItems.length, 0);
    });

    test("its payload carries each as declared, in the order given", () => {
        const { toolbarItems } = payloadWith([
            Toolbar.segment({
                key: "shift", label: "Shift", value: "late", onChange: pick,
                options: [{ value: "early", label: "Early" }, { value: "late", label: "Late" }],
            }),
            Toolbar.button({ key: "publish", side: "end", label: "Publish plan", icon: "paper-plane", tooltip: "To the floor", rank: 5n, phone: true, onClick: press }),
            Toolbar.button({ key: "print", label: "Print", onClick: press, disabled: true }),
        ]);
        assert.deepEqual(toolbarItems.map((item) => `${item.type}:${item.value.key}`), ["segment:shift", "button:publish", "button:print"]);
        const [shift, publish, print] = toolbarItems;
        assert.ok(shift?.type === "segment" && publish?.type === "button" && print?.type === "button");
        // A side left out is the start; a rank left out is none, the renderer's default.
        assert.ok(sideEqual(shift.value.side, variant("start", null)), printSide(shift.value.side));
        assert.ok(sideEqual(publish.value.side, variant("end", null)), printSide(publish.value.side));
        assert.ok(rankEqual(shift.value.rank, none) && rankEqual(publish.value.rank, some(5n)) && rankEqual(print.value.rank, none));
        // The choice: its name, its options in order, the chosen one, on unless said off.
        assert.equal(shift.value.label, "Shift");
        assert.equal(shift.value.value, "late");
        assert.ok(optionsEqual(shift.value.options, [{ value: "early", label: "Early" }, { value: "late", label: "Late" }]));
        assert.equal(shift.value.disabled, false);
        // The buttons: their words, icon and tooltip, whether each is off, and whether its icon stands in a phone's row.
        assert.equal(publish.value.label, "Publish plan");
        assert.ok(textEqual(publish.value.icon, some("paper-plane")) && textEqual(publish.value.tooltip, some("To the floor")));
        assert.deepEqual([publish.value.disabled, publish.value.phone], [false, true]);
        assert.ok(textEqual(print.value.icon, none) && textEqual(print.value.tooltip, none));
        assert.deepEqual([print.value.disabled, print.value.phone], [true, false]);
    });

    test("its payload carries a component of the app's own: its forms, as many as given, and its phone form where it gives one", () => {
        const { toolbarItems } = payloadWith([
            Toolbar.component({ key: "state", forms: [Text.Root("Not published"), Text.Root("Draft")] }),
            Toolbar.component({ key: "site", side: "end", rank: 3n, forms: [Text.Root("Northern works")], phone: Text.Root("NW") }),
        ]);
        assert.deepEqual(toolbarItems.map((item) => `${item.type}:${item.value.key}`), ["component:state", "component:site"]);
        const [state, site] = toolbarItems;
        assert.ok(state?.type === "component" && site?.type === "component");
        assert.ok(sideEqual(state.value.side, variant("start", null)), printSide(state.value.side));
        assert.ok(sideEqual(site.value.side, variant("end", null)), printSide(site.value.side));
        assert.ok(rankEqual(state.value.rank, none) && rankEqual(site.value.rank, some(3n)));
        assert.deepEqual([state.value.forms.length, site.value.forms.length], [2, 1]);
        // A phone form left out is none: a phone's row then draws nothing of the component.
        assert.deepEqual([state.value.phone.type, site.value.phone.type], ["none", "some"]);
    });

    test("a `toolbarItems` that is no list of declared items is refused, saying how one is declared", () => {
        const refused = /^Error: Record: `toolbarItems` is a list of items, each declared with `Toolbar\.button`, `Toolbar\.segment` or `Toolbar\.component` — a literal list, never an expression$/;
        const declared = Toolbar.button({ key: "print", label: "Print", onClick: press });
        for (const given of ["print", null, declared, { print: declared }, [declared, "print"], [{ key: "print" }], [{ item: declared.item }]]) {
            assert.throws(() => payloadWith(given), refused);
        }
    });

    test("an item with an empty key, and two with one key, are refused", () => {
        assert.throws(() => payloadWith([Toolbar.button({ key: " ", label: "Print", onClick: press })]),
            /^Error: Record: a `toolbarItems` item has an empty `key` — give each item a key of its own$/);
        assert.throws(() => payloadWith([
            Toolbar.button({ key: "print", label: "Print", onClick: press }),
            Toolbar.segment({ key: "print", label: "Paper", value: "a4", options: [{ value: "a4", label: "A4" }], onChange: pick }),
        ]), /^Error: Record: two `toolbarItems` items share the key `print` — give each item a key of its own$/);
    });
});

describe("an item's declaration", () => {
    test("a button for a phone's row with no icon is refused", () => {
        assert.throws(() => Toolbar.button({ key: "print", label: "Print", phone: true, onClick: press }),
            /^Error: Toolbar\.button: `print` sets `phone` and gives no `icon` — a phone's row draws the button as its icon$/);
    });

    test("a component with no form is refused", () => {
        assert.throws(() => Toolbar.component({ key: "site", forms: [] }),
            /^Error: Toolbar\.component: `site` gives no form — list what it draws, widest first$/);
    });
});

describe("each example", () => {
    for (const [name, given] of [["recordToolbarItems", ex.recordToolbarItems], ["recordToolbarItemsMany", ex.recordToolbarItemsMany]] as const) {
        test(`${name} pages its presses through the rail's source, reading none whole, and declares the one record its Saves commit to`, () => {
            const manifest = deriveManifest(given.fn);
            assert.deepEqual(manifest.paths.map(pathToString), []);
            assert.deepEqual([...new Set(manifest.records)], [ex.recordToolbarPresses.name]);
        });
    }
});
