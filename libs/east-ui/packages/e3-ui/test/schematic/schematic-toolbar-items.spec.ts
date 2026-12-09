/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Items of the app's own in a Schematic's toolbar (`<Schematic toolbarItems>`,
 * east-workspace#1844): the floor's racks under their rail
 * (`schematicToolbarItems`) and one hall's racks read only
 * (`schematicToolbarItemsReadOnly`) evaluate, and declare what they read of e3;
 * a Schematic's payload carries the items as declared, in the order given, and
 * none where the option is left out — read here from a Schematic over a
 * handle made by hand (`../record-handles.ts`), whose payload reads no e3; and
 * a list that is no list of declared items, an empty key and a key given twice
 * are refused in the Schematic's name, each naming the remedy, before its
 * extent or a kind is read. How the items draw, fold and gather in More is the
 * renderer's, on e3 itself (e3-ui-components'
 * `schematic/toolbar-items.dom.test.tsx`, over the racks under their rail and
 * over the hall's racks read only). What an item's declaration takes and
 * refuses is the Record's spec's (`record/record-toolbar-items.spec.ts`).
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { DictType, East, NullType, StringType, type ValueTypeOf } from "@elaraai/east";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { pathToString, type TreePath } from "@elaraai/e3-types";
import { Schematic, SchematicPayloadType, Toolbar, createSchematicPayload, deriveManifest } from "@elaraai/e3-ui/internal";
import { dataHandle } from "../record-handles.js";
import * as floor from "./schematic.examples.js";
import * as ex from "./schematic-toolbar-items.examples.js";

describeEast("Schematic — items of the app's own in its toolbar (east-workspace#1844)", test => {
    Assert.examples(test, {
        schematicToolbarItems: ex.schematicToolbarItems,
        schematicToolbarItemsReadOnly: ex.schematicToolbarItemsReadOnly,
    });
}, { platformFns: TestImpl });

/** A dataset's path, as e3 prints it. */
const printed = (dataset: { path: TreePath }): string => pathToString(dataset.path);

describe("what the examples read of e3", () => {
    test("the floor's racks under their rail are bound for editing and read a page at a time, never whole", () => {
        const { paths, pages, records } = deriveManifest(ex.schematicToolbarItems.fn as never);
        assert.deepEqual(new Set(records), new Set([floor.schematicRacks.name]));
        assert.deepEqual(new Set(pages.map(pathToString)), new Set([printed(floor.schematicRacks)]));
        assert.deepEqual(paths, []);
    });

    test("one hall's racks are read whole, read only", () => {
        const { paths, pages, records } = deriveManifest(ex.schematicToolbarItemsReadOnly.fn as never);
        assert.deepEqual(records, []);
        assert.deepEqual(pages, []);
        assert.deepEqual(paths.map(pathToString), [printed(floor.schematicFloorRacks)]);
    });
});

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

/** One hall's racks, read only: a `Data.bind` handle over a value the spec holds, so the payload reads no e3. */
const hallRacks = dataHandle(DictType(StringType, floor.FloorRack), new Map(), "floor_racks");

describe("the items a Schematic's toolbar is given", () => {
    /**
     * A Schematic of one hall's racks, read only — given `toolbarItems`, or none, and whatever else the test gives in
     * place of its props: its payload, or what its build refuses.
     */
    const payloadWith = (given: unknown, others: Readonly<{ [prop: string]: unknown }> = {}): ValueTypeOf<typeof SchematicPayloadType> =>
        East.compile(East.function([], SchematicPayloadType, ($) => {
            const racks = $.let(hallRacks());
            return createSchematicPayload({
                extent: { width: 18, height: 12 },
                items: { racks: Schematic.items(racks, { name: "Rack", icon: "server", x: "x", y: "y", label: "name" }) },
                ...(given === undefined ? {} : { toolbarItems: given }),
                ...others,
            });
        }), [])();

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
        const refused = /^Error: Schematic: `toolbarItems` is a list of items, each declared with `Toolbar\.button`, `Toolbar\.segment` or `Toolbar\.component` — a literal list, never an expression$/;
        const print = Toolbar.button({ key: "print", label: "Print", onClick: press });
        for (const given of ["print", null, print, { print }, [print, "print"], [{ key: "print" }]]) {
            assert.throws(() => payloadWith(given), refused);
        }
    });

    test("an item with an empty key, and two with one key, are refused", () => {
        assert.throws(() => payloadWith([Toolbar.button({ key: " ", label: "Print", onClick: press })]),
            /^Error: Schematic: a `toolbarItems` item has an empty `key` — give each item a key of its own$/);
        assert.throws(() => payloadWith([
            Toolbar.button({ key: "print", label: "Print", onClick: press }),
            Toolbar.segment({ key: "print", label: "Paper", value: "a4", options: [{ value: "a4", label: "A4" }], onChange: pick }),
        ]), /^Error: Schematic: two `toolbarItems` items share the key `print` — give each item a key of its own$/);
    });

    test("the items are refused before the extent or a kind is read: a list that is none is named, whatever else the Schematic is given", () => {
        // A Schematic with no item kind is refused too, and one whose extent is no box: each after the items.
        assert.throws(() => payloadWith(declared(), { items: {} }), /^Error: Schematic: needs its items — /);
        assert.throws(() => payloadWith(declared(), { extent: { width: 0, height: 12 } }), /^Error: Schematic: `extent` is the drawing's world bounds, /);
        assert.throws(() => payloadWith("print", { items: {}, extent: { width: 0, height: 12 } }), /^Error: Schematic: `toolbarItems` is a list of items, each declared with /);
    });
});
