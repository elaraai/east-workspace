/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Items of the app's own in a Roster's toolbar (`<Roster toolbarItems>`,
 * east-workspace#1844): the press crew under its rail (`rosterToolbarItems`)
 * and the same crew read only (`rosterToolbarItemsReadOnly`) evaluate, and
 * declare what they read of e3; a Roster given none, an empty list or
 * declared items builds; and a list that is no list of declared items, an
 * empty key and a key given twice are refused in the Roster's name, each
 * naming the remedy, before a kind is built. A Roster's payload reads the
 * app's records as it is evaluated — the duty kind's session, the people from
 * their accessors — so what it carries of the items is held on e3 itself, by
 * the renderer's test (e3-ui-components' `roster/toolbar-items.dom.test.tsx`,
 * over the crew under its rail and over the crew read only), with how the
 * items draw, fold and gather in More. What an item's declaration takes and
 * refuses is the Record's spec's (`record/record-toolbar-items.spec.ts`).
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { East, NullType, StringType } from "@elaraai/east";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { pathToString } from "@elaraai/e3-types";
import { Data, Record, Roster, RosterPayloadType, Schedule, Toolbar, createRosterPayload, deriveManifest } from "@elaraai/e3-ui/internal";
import * as ex from "./roster-toolbar-items.examples.js";

describeEast("Roster — items of the app's own in its toolbar (east-workspace#1844)", test => {
    Assert.examples(test, {
        rosterToolbarItems: ex.rosterToolbarItems,
        rosterToolbarItemsReadOnly: ex.rosterToolbarItemsReadOnly,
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

describe("the items a Roster's toolbar is given", () => {
    /**
     * Builds the payload of a Roster of the press crew — its duties, its crew, its shifts and its halls, each read whole —
     * given `toolbarItems`, or none, and whatever else the test gives in place of its props: refused, if it is, as it is built.
     */
    const payloadWith = (given: unknown, others: Readonly<{ [prop: string]: unknown }> = {}): void => {
        East.function([], RosterPayloadType, ($) => {
            const rota = $.let(Record.bind(ex.rosterToolbarDuties));
            const crew = $.let(Data.bind(ex.rosterToolbarCrew));
            const times = $.let(Data.bind(ex.rosterToolbarShiftTimes));
            const halls = $.let(Data.bind(ex.rosterToolbarHalls));
            return createRosterPayload({
                events: { duty: Schedule.events(rota, {
                    name: "Duty", icon: "user-clock", start: "start", end: "end", resource: { field: "operator", of: "people" }, shift: "shift", group: "hall",
                }) },
                resources: { people: Schedule.resources(crew.read(), { name: "Crew", icon: "user", label: row => row.name, group: row => row.hall }) },
                shifts: Roster.shifts(times.read(), { label: row => row.name, code: row => row.code, start: row => row.starts, hours: row => row.hours }),
                groups: Roster.groups(halls.read(), { label: row => row.name }),
                ...(given === undefined ? {} : { toolbarItems: given }),
                ...others,
            } as never);
        });
    };

    test("left out, given none, or given items each declared, the Roster builds", () => {
        assert.doesNotThrow(() => payloadWith(undefined));
        assert.doesNotThrow(() => payloadWith([]));
        assert.doesNotThrow(() => payloadWith(declared()));
    });

    test("a `toolbarItems` that is no list of declared items is refused, saying how one is declared", () => {
        const refused = /^Error: Roster: `toolbarItems` is a list of items, each declared with `Toolbar\.button`, `Toolbar\.segment` or `Toolbar\.component` — a literal list, never an expression$/;
        const print = Toolbar.button({ key: "print", label: "Print", onClick: press });
        for (const given of ["print", null, print, { print }, [print, "print"], [{ key: "print" }]]) {
            assert.throws(() => payloadWith(given), refused);
        }
    });

    test("an item with an empty key, and two with one key, are refused", () => {
        assert.throws(() => payloadWith([Toolbar.button({ key: " ", label: "Print", onClick: press })]),
            /^Error: Roster: a `toolbarItems` item has an empty `key` — give each item a key of its own$/);
        assert.throws(() => payloadWith([
            Toolbar.button({ key: "print", label: "Print", onClick: press }),
            Toolbar.segment({ key: "print", label: "Paper", value: "a4", options: [{ value: "a4", label: "A4" }], onChange: pick }),
        ]), /^Error: Roster: two `toolbarItems` items share the key `print` — give each item a key of its own$/);
    });

    test("the items are refused before a kind is built: a list that is none is named, whatever else the Roster is given", () => {
        // A Roster with no duty kind is refused too, after the items.
        assert.throws(() => payloadWith(declared(), { events: {} }), /^Error: Roster: `events` holds the duties — /);
        assert.throws(() => payloadWith("print", { events: {} }), /^Error: Roster: `toolbarItems` is a list of items, each declared with /);
    });
});

describe("the examples", () => {
    test("the crew under its rail reads its crew, its shifts and its halls whole and pages the duties and the weeks, reading them never whole, and declares the two records its Saves commit to", () => {
        const manifest = deriveManifest(ex.rosterToolbarItems.fn);
        assert.deepEqual(manifest.paths.map(pathToString),
            [`.records.${ex.rosterToolbarCrew.name}`, `.records.${ex.rosterToolbarShiftTimes.name}`, `.records.${ex.rosterToolbarHalls.name}`]);
        assert.deepEqual([...new Set(manifest.records)], [ex.rosterToolbarDuties.name, ex.rosterToolbarWeeks.name]);
    });

    test("the crew read only, with no rail and no weeks, reads the crew, the shifts, the halls and the duties whole", () => {
        const manifest = deriveManifest(ex.rosterToolbarItemsReadOnly.fn);
        assert.deepEqual(manifest.paths.map(pathToString), [
            `.records.${ex.rosterToolbarCrew.name}`, `.records.${ex.rosterToolbarShiftTimes.name}`, `.records.${ex.rosterToolbarHalls.name}`,
            `.records.${ex.rosterToolbarDuties.name}`,
        ]);
        assert.deepEqual([...new Set(manifest.records)], [ex.rosterToolbarDuties.name]);
    });
});
