/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Colour by on a Flowchart (east-workspace#2172): over a record held by hand
 * (`record-handles.ts`), every state answers each colouring its kind lists,
 * the same stored, read by key and as a draft, a function that throws costing
 * its one state its one answer; what a category's values and a range's ends
 * are, of a record read whole and of one read through its source of the rail,
 * where they are left to the slice; the payload's `initialColor`; and every
 * refusal, in the Flowchart's words. Then the example over a paged record: it
 * runs, and its steps are paged, never read whole.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType, DictType, East, FloatType, NullType, OptionType, SortedMap, StringType, StructType, VariantType, compareFor, encodeBeast2For, equalFor, none,
    printFor, some, variant, type BlockBuilder, type EastType, type ExprType, type ValueTypeOf,
} from "@elaraai/east";
import { Slice, UIComponentType } from "@elaraai/east-ui";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import e3 from "@elaraai/e3";
import { Color, Data, Flowchart, FlowchartPayloadType, ItemColorsType, Record, deriveManifest } from "@elaraai/e3-ui/internal";
import * as ex from "./flowchart-color.examples.js";
import { dataHandle, recordHandle } from "../record-handles.js";
import { refusingPlatform } from "../refusing-platform.js";

describeEast("Flowchart — coloured over states read through their source (east-workspace#2172)", (it) => {
    Assert.examples(it, { flowchartColorRecords: ex.flowchartColorRecords });
}, { platformFns: TestImpl });

test("the steps are paged, never read whole, and saved through their one record", () => {
    const manifest = deriveManifest(ex.flowchartColorRecords.fn);
    assert.deepEqual(manifest.pages, [ex.flowchartColorSteps.path]);
    // The stages and the moves are small records, read whole.
    assert.deepEqual(manifest.paths, [ex.flowchartColorStages.path, ex.flowchartColorMoves.path]);
    assert.deepEqual([...new Set(manifest.records)].sort(), [ex.flowchartColorMoves.name, ex.flowchartColorSteps.name].sort());
});

// ============================================================================
// Three steps
// ============================================================================

const byText = compareFor(StringType);
const Kind = Flowchart.Types.StateKind;
type Kind = ValueTypeOf<typeof Kind>;

/** A step: where it stands, and what it is coloured by. */
const Step = StructType({
    name: StringType, lane: StringType, crew: StringType, minutes: FloatType, code: StringType, backup: OptionType(StringType),
    mode: VariantType({ belt: NullType, hand: NullType }),
});
type Step = ValueTypeOf<typeof Step>;
const Steps = DictType(StringType, Step);
const Lane = StructType({ name: StringType });
const Move = StructType({ from: StringType, to: StringType });

const STEP: Step = { name: "Arrived", lane: "intake", crew: "Dock", minutes: 4.0, code: "12", backup: none, mode: variant("hand", null) };
/** Three steps, the second's `code` no number. */
const STEPS = new SortedMap<string, Step>([
    ["ARR", STEP],
    ["SRT", { ...STEP, name: "Sorted", crew: "Belts", minutes: 9.0, code: "twelve", backup: some("Dock"), mode: variant("belt", null) }],
    ["DSP", { ...STEP, name: "Dispatched", crew: "Drivers", minutes: 2.0, code: "30" }],
], byText);
const steps = recordHandle(Steps, STEPS, "spec_color_steps");
const stepsData = dataHandle(Steps, STEPS, "spec_color_steps");
const lanes = dataHandle(DictType(StringType, Lane), new SortedMap([["intake", { name: "Intake" }]], byText), "spec_color_lanes");

/** Four colourings, one of which throws for a step whose `code` is no number. */
const COLOR = () => ({
    crew: Color.category(Step, "crew"),
    code: Color.range(Step, (step) => step.code.parse(FloatType), { min: 0, max: 40 }),
    minutes: Color.range(Step, "minutes"),
    limits: Color.when(Step, [{ label: "Over 7 minutes", color: "danger", if: (step) => step.minutes.greater(7.0) }]),
});
type Colors = ValueTypeOf<typeof ItemColorsType>;
const said = (text: string) => variant("String", text);
const named = (text: string) => said(printFor(StringType)(text));
const number = (n: number) => variant("Float", n);
const NOTHING = variant("Null", null);
/** What each step answers, stored and drafted: the second all but the one that throws. */
const ANSWERS = new SortedMap<string, Colors>([
    ["ARR", [named("Dock"), number(12), number(4), NOTHING]],
    ["SRT", [named("Belts"), NOTHING, number(9), said("Over 7 minutes")]],
    ["DSP", [named("Drivers"), number(30), number(2), NOTHING]],
], byText);

const Answers = DictType(StringType, ItemColorsType);
/** Every step's answers, by its key, the same as expected. */
function same(actual: Iterable<readonly [string, Colors]>, expected: ValueTypeOf<typeof Answers>, what: string): void {
    const held = new SortedMap<string, Colors>([...actual] as [string, Colors][], byText);
    assert.ok(equalFor(Answers)(held, expected), `${what}\n  is       ${printFor(Answers)(held)}\n  expected ${printFor(Answers)(expected)}`);
}

/** The states' kind as the payload carries it, over the handle given. */
const kindOf = (make: ($: BlockBuilder<EastType>) => ExprType<EastType>): Kind =>
    East.compile(East.function([], Kind, ($) => make($ as never) as never), refusingPlatform)() as Kind;
/** The states over their record read whole, coloured as given, built. */
const whole = (color: object | undefined, handle = steps): Kind =>
    kindOf(($) => Flowchart.states($.let(handle()) as never, { label: "name", lane: "lane", ...(color === undefined ? {} : { color }) } as never).build(undefined, false) as never);

const stepBytes = encodeBeast2For(Step);

// ============================================================================
// What each state answers
// ============================================================================

describe("every state answers its kind's colourings, stored and as a draft, one that throws costing its state that answer alone", () => {
    for (const [what, handle] of [["Record.bind", steps], ["Data.bind", stepsData]] as const) {
        test(`over ${what}`, () => {
            const kind = whole(COLOR(), handle as typeof steps);
            assert.deepEqual(kind.colorings.map(({ key }) => key), ["crew", "code", "minutes", "limits"], "in the app's order");
            const rows = kind.rows();
            if (rows.type !== "some") assert.fail("expected the states read");
            same([...rows.value].map(([key, { roles }]) => [key, roles.colors] as const), ANSWERS, "stored");
            same([...STEPS].map(([key, row]) => [key, kind.read(stepBytes(row), key).colors] as const), ANSWERS, "drafted");
            const read = kind.rowsOf(encodeBeast2For(ArrayType(StructType({ key: StringType, row: Step })))([...STEPS].map(([key, row]) => ({ key, row }))));
            same([...read].map(([key, { roles }]) => [key, roles.colors] as const), ANSWERS, "read by key");
        });
    }

    test("a draft answers for what it holds, its other roles as they were", () => {
        const kind = whole(COLOR());
        const drafted = kind.read(stepBytes({ ...STEP, crew: "Belts", minutes: 8.0 }), "ARR");
        same([["ARR", drafted.colors]], new SortedMap<string, Colors>([["ARR", [named("Belts"), number(12), number(8), said("Over 7 minutes")]]], byText), "changed");
        assert.equal(drafted.label, "Arrived");
        assert.ok(equalFor(OptionType(StringType))(drafted.lane, some("intake")));
    });

    test("a kind that lists none has none, and its states carry none", () => {
        for (const color of [undefined, {}]) {
            const kind = whole(color);
            assert.deepEqual(kind.colorings, []);
            const rows = kind.rows();
            if (rows.type !== "some") assert.fail("expected the states read");
            same([...rows.value].map(([key, { roles }]) => [key, roles.colors] as const), new SortedMap<string, Colors>([...STEPS.keys()].map((key) => [key, []]), byText), "none");
        }
    });
});

// ============================================================================
// Where its values and its ends come from
// ============================================================================

const pagedSteps = e3.record("spec_color_paged_steps", Steps, {
    initial: new Map([["ARR", STEP]]),
    mutations: (mutation) => ({ patch: mutation.patch() }),
    indexes: (index) => ({
        spec_color_steps_by_lane: index.on(["lane"]), spec_color_steps_by_crew: index.on(["crew"]), spec_color_steps_by_minutes: index.on(["minutes"]),
        spec_color_steps_by_lane_crew: index.on(["lane", "crew"]),
    }),
});
/** The states read through their source of the rail, its indexes and its scope as given, coloured as given. */
const paged = (color: object, indexes: readonly string[], scope?: object): Kind =>
    payloadOf({ color, entries: true }, ($) => $.let(Slice.bindRecords("spec.flowchart.color", {
        states: { source: Data.bindPaged(pagedSteps, { indexes: indexes as never }), ...(scope === undefined ? {} : { scope }) },
    } as never))).states;

/** A Flowchart's payload, read back: its states over the record read whole, or through the slice given. */
function payloadOf(states: { readonly color?: object; readonly entries?: boolean }, slice?: ($: BlockBuilder<EastType>) => unknown, props: object = {}): ValueTypeOf<typeof FlowchartPayloadType> {
    return East.compile(East.function([], FlowchartPayloadType, ($) => {
        const through = slice === undefined ? undefined : slice($ as never);
        const handle = states.entries === true ? $.let(Record.bind(pagedSteps)) : $.let(steps());
        const entries = states.entries === true ? { entries: $.let(Data.bindPaged(pagedSteps)) } : {};
        return Flowchart.Payload({
            states: Flowchart.states(handle as never, { label: "name", lane: "lane", ...entries, ...(states.color === undefined ? {} : { color: states.color }) } as never),
            lanes: Flowchart.lanes($.let(lanes()) as never, { label: "name" } as never),
            ...(through === undefined ? {} : { slice: { slice: through } }),
            ...props,
        });
    }), refusingPlatform)();
}

/** A colouring's wire: its field, and by what. */
const wireOf = (kind: Kind, key: string) => {
    const held = kind.colorings.find((coloring) => coloring.key === key);
    if (held === undefined) assert.fail(`no colouring ${key}`);
    return held;
};
const text = OptionType(StringType);
const ends = OptionType(FloatType);

describe("a category's values and a range's ends", () => {
    test("of a record read whole are what every state holds", () => {
        const kind = whole({ ...COLOR(), mode: Color.category(Step, "mode"), backup: Color.category(Step, "backup") });
        const crew = wireOf(kind, "crew"), minutes = wireOf(kind, "minutes"), mode = wireOf(kind, "mode"), backup = wireOf(kind, "backup");
        if (crew.by.type !== "category" || minutes.by.type !== "range" || mode.by.type !== "category" || backup.by.type !== "category") assert.fail("another helper's");
        assert.deepEqual(crew.by.value.values.map(({ value }) => value), ["Belts", "Dock", "Drivers"].map((crew) => printFor(StringType)(crew)));
        assert.equal(crew.by.value.more, false);
        assert.ok(equalFor(ends)(minutes.by.value.min, some(2)) && equalFor(ends)(minutes.by.value.max, some(9)));
        assert.deepEqual(mode.by.value.values.map(({ value }) => value), [".belt", ".hand"]);
        assert.deepEqual([backup.by.value.unset, backup.by.value.values.map(({ value }) => value)], [true, [printFor(StringType)("Dock")]]);
    });

    test("of one read through its source are left to the slice, by the index that starts with the field", () => {
        const kind = paged({ crew: Color.category(Step, "crew"), minutes: Color.range(Step, "minutes") }, ["spec_color_steps_by_crew", "spec_color_steps_by_minutes"]);
        const crew = wireOf(kind, "crew"), minutes = wireOf(kind, "minutes");
        if (crew.by.type !== "category" || minutes.by.type !== "range") assert.fail("another helper's");
        assert.ok(equalFor(text)(crew.field, some("crew")) && equalFor(text)(minutes.field, some("minutes")), "each names the field asked");
        assert.deepEqual([crew.by.value.values, crew.by.value.more], [[], false]);
        assert.ok(equalFor(ends)(minutes.by.value.min, none) && equalFor(ends)(minutes.by.value.max, none));
    });

    test("under narrowed=\"dim\", whose every row is read, are left to the slice as well", () => {
        const payload = payloadOf({ color: { crew: Color.category(Step, "crew") }, entries: true }, ($) => $.let(Slice.bindRecords("spec.flowchart.color.dim", {
            states: { source: Data.bindPaged(pagedSteps, { indexes: ["spec_color_steps_by_crew"] as never }) },
        } as never)), { narrowed: "dim" });
        const crew = wireOf(payload.states, "crew");
        if (crew.by.type !== "category") assert.fail("another helper's");
        assert.ok(equalFor(text)(crew.field, some("crew")));
        assert.deepEqual(crew.by.value.values, []);
    });
});

// ============================================================================
// The payload's, and its refusals
// ============================================================================

describe("the payload's initialColor", () => {
    test("names one of its states' colourings, or none", () => {
        assert.ok(equalFor(text)(payloadOf({ color: COLOR() }, undefined, { initialColor: "minutes" }).initialColor, some("minutes")));
        assert.ok(equalFor(text)(payloadOf({ color: COLOR() }).initialColor, none));
        assert.ok(equalFor(text)(payloadOf({}).initialColor, none));
    });

    test("naming none of them is refused, naming them", () => {
        assert.throws(() => payloadOf({ color: COLOR() }, undefined, { initialColor: "shift" }),
            { message: "Flowchart: initialColor 'shift' is none of its colourings (crew, code, minutes, limits)" });
        assert.throws(() => payloadOf({}, undefined, { initialColor: "crew" }), { message: "Flowchart: initialColor 'crew' is none of its colourings (none)" });
    });
});

describe("a colouring that cannot be drawn is refused as the surface is built, in the Flowchart's words", () => {
    /** Refused with the message given, exactly. */
    const refused = (build: () => unknown, message: string) => assert.throws(build, { message });

    test("one with no values or ends, where no listed index starts with its field", () => {
        refused(() => paged({ crew: Color.category(Step, "crew") }, ["spec_color_steps_by_lane"]),
            "Flowchart: color 'crew' has no values — list an index that starts with 'crew' in Data.bindPaged's indexes, or give it values");
        refused(() => paged({ minutes: Color.range(Step, "minutes") }, ["spec_color_steps_by_lane"]),
            "Flowchart: color 'minutes' has no ends — list an index that starts with 'minutes' in Data.bindPaged's indexes, or give it min and max");
    });

    test("one a scoped page's indexes do not answer, its index written out — and one they do", () => {
        refused(() => paged({ minutes: Color.range(Step, "minutes") }, ["spec_color_steps_by_lane", "spec_color_steps_by_lane_crew"], { lane: ["intake"] }),
            "Flowchart: color 'minutes' has no ends — beside the scope ('lane') it needs one index led by the scope's fields, then 'minutes' — " +
            "by_lane_minutes: index.on([\"lane\", \"minutes\"]) among the record's indexes, listed in Data.bindPaged's indexes, or give it min and max");
        const crew = wireOf(paged({ crew: Color.category(Step, "crew") }, ["spec_color_steps_by_lane", "spec_color_steps_by_lane_crew"], { lane: ["intake"] }), "crew");
        assert.ok(equalFor(text)(crew.field, some("crew")));
    });

    test("one by a function that names no values, and no ends, however the record is read", () => {
        refused(() => whole({ crew: Color.category(Step, (step) => step.crew) }), "Flowchart: color 'crew' has no values — give it values");
        refused(() => whole({ late: Color.range(Step, (step) => step.minutes.multiply(2.0)) }), "Flowchart: color 'late' has no ends — give it min and max");
    });

    test("ends, and a middle, that draw no scale", () => {
        refused(() => whole({ minutes: Color.range(Step, "minutes", { min: 4, max: 0 }) }), "Flowchart: color 'minutes' runs from 4 to 0 — min is below max, both finite");
        refused(() => whole({ minutes: Color.range(Step, "minutes", { min: 0, max: 4, middle: 9 }) }),
            "Flowchart: color 'minutes' runs from 0 to 4, and its middle is 9 — middle is between min and max");
    });

    test("a list of no conditions, and two with the same words", () => {
        refused(() => whole({ limits: Color.when(Step, []) }), "Flowchart: color 'limits' has no conditions");
        const late = { label: "Late", color: "danger" as const, if: (step: ExprType<typeof Step>) => step.minutes.greater(7.0) };
        refused(() => whole({ limits: Color.when(Step, [late, { ...late, color: "warning" }]) }), "Flowchart: color 'limits' has two conditions with the words 'Late' — give each its own");
    });

    test("a name that is a whole number, one no Color helper made, and one over other rows", () => {
        refused(() => whole({ 3: Color.category(Step, "crew") }), "Flowchart: color '3' is named with a whole number — name it in words");
        refused(() => whole({ crew: "crew" }), "Flowchart: color 'crew' is made by no Color helper — give it Color.category, Color.range or Color.when");
        assert.throws(() => whole({ name: Color.category(Lane, "name") }), { message: /^Flowchart: color 'name' is over rows of .* — give the helper the kind's row type$/ });
    });
});

/** What the types refuse, which no test runs. */
function typeChecks($: BlockBuilder<UIComponentType>): void {
    const rows = $.let(Record.bind(pagedSteps));
    Flowchart.states(rows, { label: "name", color: { crew: Color.category(Step, "crew"), minutes: Color.range(Step, "minutes") } });
    // @ts-expect-error — a colouring over a lane's rows is none of a step's
    Flowchart.states(rows, { label: "name", color: { name: Color.category(Lane, "name") } });
    // @ts-expect-error — `minutes` is a Float: a category colours by text, whole numbers, yes and no, or a variant
    Color.category(Step, "minutes");
    // @ts-expect-error — a field's name is no colouring
    Flowchart.states(rows, { label: "name", color: { crew: "crew" } });
    const moves = $.let(recordHandle(DictType(StringType, Move), new Map(), "spec_color_moves")()) as never;
    // @ts-expect-error — a transition takes no colouring
    Flowchart.transitions(moves, { from: "from", to: "to", color: {} });
}

test("a colouring over other rows, by a field it cannot take, or of another kind is a type error", () => {
    assert.equal(typeof typeChecks, "function");
});
