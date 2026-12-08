/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Items of the app's own in a Flowchart's toolbar (`<Flowchart toolbarItems>`,
 * east-workspace#1844): the depot under its rail (`flowchartToolbarItems`) and
 * a support desk's flowchart read only (`flowchartToolbarItemsReadOnly`)
 * evaluate, and declare what they read of e3; a Flowchart's payload carries
 * the items as declared, in the order given, and none where the option is left
 * out — read here from a Flowchart over a handle made by hand
 * (`../record-handles.ts`), whose payload reads no e3; and a list that is no
 * list of declared items, an empty key and a key given twice are refused in
 * the Flowchart's name, each naming the remedy, before a kind or its narrowing
 * is read. How the items draw, fold and gather in More is the renderer's, on
 * e3 itself (e3-ui-components' `flowchart/toolbar-items.dom.test.tsx`, over
 * the depot under its rail and over the desk read only). What an item's
 * declaration takes and refuses is the Record's spec's
 * (`record/record-toolbar-items.spec.ts`).
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { DictType, East, NullType, StringType, type ValueTypeOf } from "@elaraai/east";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { pathToString, type TreePath } from "@elaraai/e3-types";
import { Flowchart, FlowchartPayloadType, Toolbar, createFlowchartPayload, deriveManifest } from "@elaraai/e3-ui/internal";
import { dataHandle } from "../record-handles.js";
import * as depot from "./flowchart.examples.js";
import * as ex from "./flowchart-toolbar-items.examples.js";

describeEast("Flowchart — items of the app's own in its toolbar (east-workspace#1844)", test => {
    Assert.examples(test, {
        flowchartToolbarItems: ex.flowchartToolbarItems,
        flowchartToolbarItemsReadOnly: ex.flowchartToolbarItemsReadOnly,
    });
}, { platformFns: TestImpl });

/** A dataset's path, as e3 prints it. */
const printed = (dataset: { path: TreePath }): string => pathToString(dataset.path);

describe("what the examples read of e3", () => {
    test("the depot under its rail binds its states and its transitions for editing and reads them a page at a time, never whole, and its lanes whole", () => {
        const { paths, pages, records } = deriveManifest(ex.flowchartToolbarItems.fn as never);
        assert.deepEqual(new Set(records), new Set([depot.depotStates, depot.depotTransitions].map((record) => record.name)));
        assert.deepEqual(new Set(pages.map(pathToString)), new Set([depot.depotStates, depot.depotTransitions].map(printed)));
        assert.deepEqual(paths.map(pathToString), [printed(depot.depotLanes)]);
    });

    test("the desk reads its states, its transitions and its stages whole, read only", () => {
        const { paths, pages, records } = deriveManifest(ex.flowchartToolbarItemsReadOnly.fn as never);
        assert.deepEqual(records, []);
        assert.deepEqual(pages, []);
        assert.deepEqual(new Set(paths.map(pathToString)), new Set([depot.deskStates, depot.deskTransitions, depot.deskStages].map(printed)));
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

/** The desk's states, read only: a `Data.bind` handle over a value the spec holds, so the payload reads no e3. */
const deskStates = dataHandle(DictType(StringType, depot.DeskState), new Map(), "desk_states");

describe("the items a Flowchart's toolbar is given", () => {
    /**
     * A Flowchart of the desk's states, read only — given `toolbarItems`, or none, and whatever else the test gives in
     * place of its props: its payload, or what its build refuses.
     */
    const payloadWith = (given: unknown, others: Readonly<{ [prop: string]: unknown }> = {}): ValueTypeOf<typeof FlowchartPayloadType> =>
        East.compile(East.function([], FlowchartPayloadType, ($) => {
            const states = $.let(deskStates());
            return createFlowchartPayload({
                states: Flowchart.states(states, { label: "name" }),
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
        const refused = /^Error: Flowchart: `toolbarItems` is a list of items, each declared with `Toolbar\.button`, `Toolbar\.segment` or `Toolbar\.component` — a literal list, never an expression$/;
        const print = Toolbar.button({ key: "print", label: "Print", onClick: press });
        for (const given of ["print", null, print, { print }, [print, "print"], [{ key: "print" }]]) {
            assert.throws(() => payloadWith(given), refused);
        }
    });

    test("an item with an empty key, and two with one key, are refused", () => {
        assert.throws(() => payloadWith([Toolbar.button({ key: " ", label: "Print", onClick: press })]),
            /^Error: Flowchart: a `toolbarItems` item has an empty `key` — give each item a key of its own$/);
        assert.throws(() => payloadWith([
            Toolbar.button({ key: "print", label: "Print", onClick: press }),
            Toolbar.segment({ key: "print", label: "Paper", value: "a4", options: [{ value: "a4", label: "A4" }], onChange: pick }),
        ]), /^Error: Flowchart: two `toolbarItems` items share the key `print` — give each item a key of its own$/);
    });

    test("the items are refused before a kind or the narrowing's look is read: a list that is none is named, whatever else the Flowchart is given", () => {
        // A Flowchart with no states is refused too, and one whose `narrowed` is neither of its forms: each after the items.
        assert.throws(() => payloadWith(declared(), { states: undefined }), /^Error: Flowchart: needs its states — /);
        assert.throws(() => payloadWith(declared(), { narrowed: "fade" }), /^Error: Flowchart: `narrowed` is "hide" \(the default\), /);
        assert.throws(() => payloadWith("print", { states: undefined, narrowed: "fade" }), /^Error: Flowchart: `toolbarItems` is a list of items, each declared with /);
    });
});
