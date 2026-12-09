/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Items of the app's own in a Plan's toolbar (`<Plan toolbarItems>`,
 * east-workspace#1844): the week of jobs (`planToolbarItems`) evaluates and
 * declares the records it reads and saves to, and the week's milestones
 * (`planToolbarItemsRows`) evaluates and reads nothing; a Plan's payload carries the
 * items as declared, in the order given, and none where the option is left
 * out; and a list that is no list of declared items, an empty key and a key
 * given twice are refused in the Plan's name, each naming the remedy — by a
 * Plan of event kinds too, before a kind is built. A Plan of event kinds reads
 * their records as its payload is evaluated, which a spec reads from no e3:
 * that its payload carries the items is held where they are drawn, on e3
 * itself, with how they draw, fold and gather in More (e3-ui-components'
 * `plan/frame/plan-toolbar-items.dom.test.tsx`, over the week of jobs, an
 * event kind's, and over the milestones, rows of the page's own). What an
 * item's declaration takes and refuses is the Record's
 * spec's (`record/record-toolbar-items.spec.ts`).
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { DateTimeType, DictType, East, NullType, StringType, StructType, type ValueTypeOf } from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { pathToString } from "@elaraai/e3-types";
import { Plan, PlanPayloadType, Record, Schedule, Toolbar, deriveManifest } from "@elaraai/e3-ui/internal";
import * as ex from "./plan-toolbar-items.examples.js";

/** A press, as a Plan of event kinds lays its rows out. */
const SpecPress = StructType({ name: StringType });

/** A stop on a press: an event kind's record, which a Plan's payload reads as it is evaluated and its build does not. */
const planToolbarSpecStops = e3.record("plan_toolbar_spec_stops", DictType(StringType, StructType({ title: StringType, at: DateTimeType, press: StringType })), {
    initial: new Map(),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

describeEast("Plan — items of the app's own in its toolbar (east-workspace#1844)", test => {
    Assert.examples(test, {
        planToolbarItems: ex.planToolbarItems,
        planToolbarItemsRows: ex.planToolbarItemsRows,
    });
}, { platformFns: TestImpl });

/** What a press does, and what a pick does: nothing here calls either. */
const press = East.function([], NullType, (_$) => {});
const pick = East.function([StringType], NullType, (_$, _next) => {});

describe("the items a Plan's toolbar is given", () => {
    /** A Plan of one hand-built row, which reads nothing of e3, given `toolbarItems` — or none. */
    const payloadWith = (given: unknown): ValueTypeOf<typeof PlanPayloadType> =>
        East.compile(East.function([], PlanPayloadType, () => Plan.Payload({
            axis: Plan.axis({ window: { min: new Date("2026-10-05T00:00:00Z"), max: new Date("2026-10-10T00:00:00Z") }, resolution: "day" }),
            rows: [Plan.events({ key: "ms", label: "Milestones", marks: [Plan.mark({ key: "go", at: new Date("2026-10-06T00:00:00Z"), kind: "milestone" })] })],
            ...(given === undefined ? {} : { toolbarItems: given }),
        } as never)), [])();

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
            Toolbar.button({ key: "publish", side: "end", label: "Publish plan", icon: "paper-plane", onClick: press }),
        ]);
        assert.deepEqual(toolbarItems.map((item) => `${item.type}:${item.value.key}:${item.value.side.type}`), ["segment:shift:start", "button:publish:end"]);
        const [shift, publish] = toolbarItems;
        assert.ok(shift?.type === "segment" && publish?.type === "button");
        assert.deepEqual([shift.value.label, shift.value.value, shift.value.options.map((option) => option.label)], ["Shift", "late", ["Early", "Late"]]);
        assert.deepEqual([publish.value.label, publish.value.disabled], ["Publish plan", false]);
    });

    test("a `toolbarItems` that is no list of declared items is refused, saying how one is declared", () => {
        const refused = /^Error: Plan: `toolbarItems` is a list of items, each declared with `Toolbar\.button`, `Toolbar\.segment` or `Toolbar\.component` — a literal list, never an expression$/;
        const declared = Toolbar.button({ key: "print", label: "Print", onClick: press });
        for (const given of ["print", null, declared, { print: declared }, [declared, "print"], [{ key: "print" }]]) {
            assert.throws(() => payloadWith(given), refused);
        }
    });

    test("a Plan of event kinds refuses the same, before a kind is built", () => {
        // Presses held in the page and one event kind over a record of its own: built, never evaluated.
        const built = (given: unknown): void => {
            East.function([], PlanPayloadType, ($) => {
                const stops = $.let(Record.bind(planToolbarSpecStops));
                return Plan.Payload({
                    axis: Plan.axis({ window: { min: new Date("2026-10-05T00:00:00Z"), max: new Date("2026-10-10T00:00:00Z") }, resolution: "day" }),
                    data: new Map([["P-01", { name: "Press 1" }]]),
                    series: [Plan.series.resources(SpecPress, { key: "presses", title: "Presses", label: (row) => row.name })],
                    events: { stop: Schedule.events(stops, { name: "Stop", icon: "screwdriver-wrench", title: "title", at: "at", resource: { field: "press", of: "presses" } }) },
                    toolbarItems: given,
                } as never);
            });
        };
        const declared = Toolbar.button({ key: "print", label: "Print", onClick: press });
        built([declared]);
        assert.throws(() => built("print"), /^Error: Plan: `toolbarItems` is a list of items, each declared with /);
        assert.throws(() => built([declared, declared]), /^Error: Plan: two `toolbarItems` items share the key `print` — give each item a key of its own$/);
    });

    test("an item with an empty key, and two with one key, are refused", () => {
        assert.throws(() => payloadWith([Toolbar.button({ key: " ", label: "Print", onClick: press })]),
            /^Error: Plan: a `toolbarItems` item has an empty `key` — give each item a key of its own$/);
        assert.throws(() => payloadWith([
            Toolbar.button({ key: "print", label: "Print", onClick: press }),
            Toolbar.segment({ key: "print", label: "Paper", value: "a4", options: [{ value: "a4", label: "A4" }], onChange: pick }),
        ]), /^Error: Plan: two `toolbarItems` items share the key `print` — give each item a key of its own$/);
    });
});

describe("the examples", () => {
    test("the milestones read nothing of e3: no dataset, and no record", () => {
        const manifest = deriveManifest(ex.planToolbarItemsRows.fn);
        assert.deepEqual([manifest.paths.length, manifest.records.length], [0, 0]);
    });

    test("the week of jobs reads its presses whole, its rows, and declares the two records it reads: the presses, and the jobs its Saves commit to", () => {
        const manifest = deriveManifest(ex.planToolbarItems.fn);
        assert.deepEqual(manifest.paths.map(pathToString), [`.records.${ex.planToolbarPresses.name}`]);
        assert.deepEqual([...new Set(manifest.records)].sort(), [ex.planToolbarJobs.name, ex.planToolbarPresses.name]);
    });
});
