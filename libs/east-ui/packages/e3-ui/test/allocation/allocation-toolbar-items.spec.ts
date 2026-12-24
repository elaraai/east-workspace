/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Items of the app's own in an Allocation's toolbar (`<Allocation
 * toolbarItems>`, east-workspace#1844): the kiln yard's board under its rail
 * (`allocationToolbarItems`) and the smallest board read only
 * (`allocationToolbarItemsReadOnly`) evaluate, and declare what they read of
 * e3; an Allocation given none, an empty list or declared items builds; and a
 * list that is no list of declared items, an empty key and a key given twice
 * are refused in the Allocation's name, each naming the remedy, before a kind
 * is built. An Allocation's payload reads the app's records as it is
 * evaluated — the booking kind's session, the lanes and the resources from their
 * accessors — so what it carries of the items is held on e3 itself, by the
 * renderer's test (e3-ui-components' `allocation/toolbar-items.dom.test.tsx`,
 * over the yard's board under its rail and over the smallest board read
 * only), with how the items draw, fold and gather in More. What an item's
 * declaration takes and refuses is the Record's spec's
 * (`record/record-toolbar-items.spec.ts`).
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { East, NullType, StringType, variant } from "@elaraai/east";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { pathToString } from "@elaraai/e3-types";
import { Allocation, Data, Schedule, Toolbar } from "@elaraai/e3-ui";
import { AllocationPayloadType, Func, Record, createAllocationPayload, deriveManifest } from "@elaraai/e3-ui/internal";
import * as yard from "./allocation.examples.js";
import * as ex from "./allocation-toolbar-items.examples.js";

describeEast("Allocation — items of the app's own in its toolbar (east-workspace#1844)", test => {
    Assert.examples(test, {
        allocationToolbarItems: ex.allocationToolbarItems,
        allocationToolbarItemsReadOnly: ex.allocationToolbarItemsReadOnly,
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

describe("the items an Allocation's toolbar is given", () => {
    /**
     * Builds the payload of the smallest board over the kiln yard's records — its bookings, its bays, its kilns and its loads,
     * each read whole, and its fit — given `toolbarItems`, or none, and whatever else the test gives in place of its props:
     * refused, if it is, as it is built.
     */
    const payloadWith = (given: unknown, others: Readonly<{ [prop: string]: unknown }> = {}): void => {
        East.function([], AllocationPayloadType, ($) => {
            const bookings = $.let(Record.bind(yard.minimalBookings));
            const loads = $.let(Data.bind(yard.requests));
            const kilns = $.let(Data.bind(yard.kilns));
            const bays = $.let(Data.bind(yard.yardBays));
            const fit = $.let(Func.bind(yard.minimalFit));
            return createAllocationPayload({
                fit,
                events: { booking: Schedule.events(bookings, {
                    name: "Booking", icon: "box", at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                    quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor",
                }) },
                resources: {
                    bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: row => row.name, offset: row => row.offset }),
                    kilns: Schedule.resources(kilns.read(), { name: "Kilns", icon: "fire", label: row => row.name, min: row => row.min, max: row => row.max }),
                },
                requests: Allocation.requests(loads.read(), { label: row => row.code, quantity: row => row.m3, hold: row => variant("days", row.dryingDays) }),
                ...(given === undefined ? {} : { toolbarItems: given }),
                ...others,
            } as never);
        });
    };

    test("left out, given none, or given items each declared, the Allocation builds", () => {
        assert.doesNotThrow(() => payloadWith(undefined));
        assert.doesNotThrow(() => payloadWith([]));
        assert.doesNotThrow(() => payloadWith(declared()));
    });

    test("a `toolbarItems` that is no list of declared items is refused, saying how one is declared", () => {
        const refused = /^Error: Allocation: `toolbarItems` is a list of items, each declared with `Toolbar\.button`, `Toolbar\.segment` or `Toolbar\.component` — a literal list, never an expression$/;
        const print = Toolbar.button({ key: "print", label: "Print", onClick: press });
        for (const given of ["print", null, print, { print }, [print, "print"], [{ key: "print" }]]) {
            assert.throws(() => payloadWith(given), refused);
        }
    });

    test("an item with an empty key, and two with one key, are refused", () => {
        assert.throws(() => payloadWith([Toolbar.button({ key: " ", label: "Print", onClick: press })]),
            /^Error: Allocation: a `toolbarItems` item has an empty `key` — give each item a key of its own$/);
        assert.throws(() => payloadWith([
            Toolbar.button({ key: "print", label: "Print", onClick: press }),
            Toolbar.segment({ key: "print", label: "Paper", value: "a4", options: [{ value: "a4", label: "A4" }], onChange: pick }),
        ]), /^Error: Allocation: two `toolbarItems` items share the key `print` — give each item a key of its own$/);
    });

    test("the items are refused before a kind is built: a list that is none is named, whatever else the Allocation is given", () => {
        // An Allocation with no booking kind is refused too, after the items.
        assert.throws(() => payloadWith(declared(), { events: {} }), /^Error: Allocation: `events` holds the bookings — /);
        assert.throws(() => payloadWith("print", { events: {} }), /^Error: Allocation: `toolbarItems` is a list of items, each declared with /);
    });
});

describe("the examples", () => {
    test("the yard's board under its rail reads its kilns, its loads, its bays and its days whole and pages the bookings, the bays and the kilns — the bookings never read whole — and declares the two records its Saves commit to and the fit it asks", () => {
        const manifest = deriveManifest(ex.allocationToolbarItems.fn);
        assert.deepEqual(manifest.paths.map(pathToString),
            [`.records.${yard.kilns.name}`, `.records.${yard.requests.name}`, `.records.${yard.yardBays.name}`, `.records.${yard.yardDays.name}`]);
        assert.deepEqual(manifest.pages.map(pathToString), [`.records.${yard.kilnBookings.name}`, `.records.${yard.yardBays.name}`, `.records.${yard.kilns.name}`]);
        assert.deepEqual([...new Set(manifest.records)], [yard.kilnBookings.name, yard.yardDays.name]);
        assert.deepEqual([...new Set(manifest.functions)], [yard.yardFit.name]);
    });

    test("the smallest board read only, with no rail and no days, reads the loads, the kilns, the bays and the bookings whole, pages nothing, and declares the bookings' record and the fit it asks", () => {
        const manifest = deriveManifest(ex.allocationToolbarItemsReadOnly.fn);
        assert.deepEqual(manifest.paths.map(pathToString),
            [`.records.${yard.requests.name}`, `.records.${yard.kilns.name}`, `.records.${yard.yardBays.name}`, `.records.${yard.minimalBookings.name}`]);
        assert.deepEqual(manifest.pages.map(pathToString), []);
        assert.deepEqual([...new Set(manifest.records)], [yard.minimalBookings.name]);
        assert.deepEqual([...new Set(manifest.functions)], [yard.minimalFit.name]);
    });
});
