/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** @jsxImportSource @elaraai/e3-ui */

import {
    ArrayType,
    BooleanType,
    DateTimeType,
    DictType,
    East,
    FloatType,
    IntegerType,
    NullType,
    OptionType,
    RecursiveType,
    SortedMap,
    StringType,
    StructType,
    VariantType,
    compareFor,
    example,
    none,
    some,
    variant,
    type ExprType,
    type ValueTypeOf,
    type option,
} from "@elaraai/east";
import { Editing, EventStateType, State, StatusValueType, Style, UIComponentType } from "@elaraai/east-ui";
import { Badge, Box, Button, Chart, Configurator, Format, HStack, Progress, Reactive, SegmentGroup, Select, Slice, Sparkline, Text, VStack } from "@elaraai/east-ui";
import { Data, Plan, Record } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

// The corpus — every canvas is DEFINED the one way (`Plan Data Interface.md`
// §3.5): `data` (RAW domain rows — print jobs, sheets, lifecycle states; row
// series discriminated by a field; no factory-built values in the data) +
// `series` (one `Plan.series.*` value per row series, `$.const`-bound and typed
// by the `Plan.Types.Series(Row)` constructor — its accessors DERIVE the
// canvas vocabulary from the raw fields client-side: labels, quantity
// displays, element values via the `Plan.run`/`chip`/`event` expression
// builders) + the root RESOLVER functions (`popover` / `hover` /
// `expandRender`). The series list IS the layout — one block per series, top
// to bottom — and hierarchy comes only from the data's own nesting (#822): a
// series' `children` walk what an entry holds, and a flat source is grouped in
// a data step first (`groupToDicts`). A row's id is its series and the path of
// entry keys to it (`Plan.ref`). The kind factories are subtree vocabulary only
// — the one-off chrome a `Plan.series.rows` entry places (`planTargetState`'s
// planned works).
//
// Every canvas binds its data from e3, so each runs on e3-web in the showcase
// (#1178): the source is an `e3.input` or an `e3.record` declared beside the
// example, its small literal default the dataset's initial value, bound in the
// body with `Data.bind`; a record an editing session commits to is paged with
// `Data.bindPaged` and written through its patch door (the Plan's `record`). A
// fixture made by a rule rather than written out — a slice's horizon, a
// stress source — is made where data is made, by an `e3.task` over a count.
// `State` holds only what the viewer owns: a configurator's axes, a pick, a
// gesture log, the interaction state. Instants are stored as instants, and a
// measure as its readings from its first week, which the series turn into
// points and cells; lifecycle states are plain `EventStateType` variants (the
// shared contracts vocabulary a plan dataset stores). Everything else an
// example needs — its series, axis, resolvers, presets and policy tables — is
// an East value bound once in its body. The declarations an example reaches
// travel with it into its docs and the plugin index.

// ============================================================================
// planTargetState — the data flagship: series over ONE raw source, every row
// kind, every series option, on a bounded canvas
// ============================================================================

/** A delivery on the horizon — the rows the slice's `deliveries` source
 *  narrows: when, which hall, whether it is at risk of running late, and the
 *  sheets booked so far (0 = nothing yet). */
export const TargetHorizonRow = StructType({ key: StringType, at: DateTimeType, hall: StringType, risk: StringType, sheets: FloatType });

/**
 * The horizon's deliveries, generated from their count and spread over
 * the 27 weeks from W21: every third at risk of running late (the `Late
 * risk` preset narrows to 12 of 36), every seventh with no sheets booked yet.
 */
export const generateTargetHorizon = East.function([IntegerType], ArrayType(TargetHorizonRow), ($, count) => {
    // Monday of ISO week 1, 2026.
    const w1 = $.const(new Date("2025-12-29T00:00:00Z"), DateTimeType);
    return East.Array.generate(count, TargetHorizonRow, (_$, i) => ({
        key: East.str`h${East.print(i.add(1n))}`,
        at: w1.addWeeks(i.multiply(27n).divide(count).add(20n)),
        hall: i.remainder(2n).equal(0n).ifElse(() => "Hall 1", () => "Hall 2"),
        risk: i.remainder(3n).equal(0n).ifElse(() => "late", () => "on-time"),
        sheets: i.remainder(7n).equal(6n).ifElse(
            () => 0.0,
            () => i.multiply(11n).remainder(40n).toFloat().add(20.0)),
    }));
});

/**
 * The horizon's 36 deliveries, a record seeded from the generator: what the
 * flagship's Deliveries tab lists, the rail's `deliveries` source narrowing
 * them by hall and risk, its range the canvas's window (#1344).
 */
export const planTargetDeliveries = e3.record("plan_target_deliveries", DictType(StringType, TargetHorizonRow), {
    initial: () => East.compile(East.function([IntegerType], DictType(StringType, TargetHorizonRow), ($, count) => {
        const generate = $.const(generateTargetHorizon);
        return generate(count).toDict((_$2, delivery) => delivery.key, (_$2, delivery) => delivery);
    }), [])(36n),
    indexes: (index) => ({
        // The deliveries through their indexes, each ending at the delivery's instant, so every narrowing — a hall, a
        // risk, both — holds the window too.
        plan_target_deliveries_by_at: index.on(["at"]),
        plan_target_deliveries_by_risk_at: index.on(["risk", "at"]),
        plan_target_deliveries_by_hall_at: index.on(["hall", "at"]),
        plan_target_deliveries_by_hall_risk_at: index.on(["hall", "risk", "at"]),
        // The deliveries' totals a day, a week, a month, a quarter and a year (#1732), led as those are — by nothing, a risk, a hall and
        // both — so the horizon's bars read the deliveries the rail's narrowing holds, each an instant, never counting them.
        plan_target_deliveries_day_totals: index.totals({ from: "at", to: "at", tile: "day" }),
        plan_target_deliveries_week_totals: index.totals({ from: "at", to: "at", tile: "week" }),
        plan_target_deliveries_month_totals: index.totals({ from: "at", to: "at", tile: "month" }),
        plan_target_deliveries_quarter_totals: index.totals({ from: "at", to: "at", tile: "quarter" }),
        plan_target_deliveries_year_totals: index.totals({ from: "at", to: "at", tile: "year" }),
        plan_target_deliveries_by_risk_day_totals: index.totals({ on: ["risk"], from: "at", to: "at", tile: "day" }),
        plan_target_deliveries_by_risk_week_totals: index.totals({ on: ["risk"], from: "at", to: "at", tile: "week" }),
        plan_target_deliveries_by_risk_month_totals: index.totals({ on: ["risk"], from: "at", to: "at", tile: "month" }),
        plan_target_deliveries_by_risk_quarter_totals: index.totals({ on: ["risk"], from: "at", to: "at", tile: "quarter" }),
        plan_target_deliveries_by_risk_year_totals: index.totals({ on: ["risk"], from: "at", to: "at", tile: "year" }),
        plan_target_deliveries_by_hall_day_totals: index.totals({ on: ["hall"], from: "at", to: "at", tile: "day" }),
        plan_target_deliveries_by_hall_week_totals: index.totals({ on: ["hall"], from: "at", to: "at", tile: "week" }),
        plan_target_deliveries_by_hall_month_totals: index.totals({ on: ["hall"], from: "at", to: "at", tile: "month" }),
        plan_target_deliveries_by_hall_quarter_totals: index.totals({ on: ["hall"], from: "at", to: "at", tile: "quarter" }),
        plan_target_deliveries_by_hall_year_totals: index.totals({ on: ["hall"], from: "at", to: "at", tile: "year" }),
        plan_target_deliveries_by_hall_risk_day_totals: index.totals({ on: ["hall", "risk"], from: "at", to: "at", tile: "day" }),
        plan_target_deliveries_by_hall_risk_week_totals: index.totals({ on: ["hall", "risk"], from: "at", to: "at", tile: "week" }),
        plan_target_deliveries_by_hall_risk_month_totals: index.totals({ on: ["hall", "risk"], from: "at", to: "at", tile: "month" }),
        plan_target_deliveries_by_hall_risk_quarter_totals: index.totals({ on: ["hall", "risk"], from: "at", to: "at", tile: "quarter" }),
        plan_target_deliveries_by_hall_risk_year_totals: index.totals({ on: ["hall", "risk"], from: "at", to: "at", tile: "year" }),
    }),
});


/** A job on a press, under its id — the RAW record an ops dataset stores: its
 *  phase and optional job ticket, its window, optional sheets, lifecycle state
 *  and alert. */
export const TargetJob = StructType({
    phase: StringType, ticket: OptionType(StringType),
    start: DateTimeType, end: DateTimeType,
    sheets: OptionType(FloatType), state: EventStateType,
    alert: OptionType(StatusValueType),
});

/** A crew's shift, under its id — its window, its hours and its lifecycle state. */
export const TargetShift = StructType({ from: DateTimeType, to: DateTimeType, hours: FloatType, state: EventStateType });

/** A van drop, under its id — its week and its lifecycle state. */
export const TargetAlloc = StructType({ at: DateTimeType, state: EventStateType });

/** A decision on a run's transition, under its id — when, and whether it is applied. */
export const TargetDecision = StructType({ at: DateTimeType, applied: BooleanType });

/** Sheets moving in or out of a press, at their instant — the caption. */
export const TargetPort = StructType({ label: StringType });

/** A van's capacity alert, at its week — how bad, and what it says. */
export const TargetAlert = StructType({ status: StatusValueType, message: StringType });

/** A tile's look channels, as a bucket row's tile holds them. */
const TileLook = Plan.Types.BucketEvent.fields;

/** A tile stored as it draws, under its id: its week, its lane and every channel of its look. */
export const TargetTile = StructType({
    at: DateTimeType, lane: TileLook.lane, label: TileLook.label, icon: TileLook.icon, state: TileLook.state,
    status: TileLook.status, color: TileLook.color, colorPalette: TileLook.colorPalette, stretch: TileLook.stretch,
    content: TileLook.content, animation: TileLook.animation,
});

/** A chip stored as it draws, under its id: its window, its text, its state and its icon. */
export const TargetChip = StructType({ from: DateTimeType, to: DateTimeType, label: StringType, state: EventStateType, icon: Plan.Types.Chip.fields.icon });

/** A mark on a stream, under its id: its instant, its kind, its icon and its caption. */
export const TargetMark = StructType({ at: DateTimeType, kind: Plan.Types.EventMarkKind, icon: Plan.Types.EventMark.fields.icon, label: OptionType(StringType) });

/**
 * The ops row — every series' rows in ONE keyed source, discriminated by the
 * kind variant (the natural ops-dataset shape). The kind carries a row's own
 * facts; presence — a status, an expand declaration (`detail`) — is per-row
 * Option data the accessors pass through. A row's COLLECTIONS sit at its top,
 * each a Dict a series reads by name (#1436): the things people drag keyed by
 * their ids (`jobs`, `decisions`, `drops`, `tiles`, `shifts`, `chips`,
 * `marks`), a value a week keyed by the week (`ontime`, `load`, `util`,
 * `delivered`, `sheets`), and the rows nested under it. A row that stands in a
 * hall names it (`hall`), and a data step groups those rows into their hall's
 * entry (the `hall` arm, which the dataset itself never stores), its rows its
 * `members`. The row is recursive, so the hierarchy is the data's own (#822):
 * a hall holds its members, and a contract the presses it books (`presses`),
 * to whatever depth the data has. A press names the span series that draws it
 * (`series`): a hall's presses, the proposal flavours, the detail line, a
 * contract rolled up by union or by status, a delivery.
 */
export const TargetOpsRow = RecursiveType((self) => StructType({
    hall: OptionType(StringType),
    kind: VariantType({
        kpi: StructType({ name: StringType, headline: StringType, pinned: BooleanType, detail: OptionType(Plan.Types.Expand) }),
        press: StructType({ series: StringType, rate: OptionType(FloatType), sub: OptionType(StringType),
                            status: OptionType(StatusValueType), detail: OptionType(Plan.Types.Expand) }),
        load: StructType({ name: StringType, sub: StringType, detail: OptionType(Plan.Types.Expand) }),
        van: StructType({ name: StringType, region: StringType, sub: OptionType(StringType), detail: OptionType(Plan.Types.Expand),
                          lanes: ArrayType(Plan.Types.Lane) }),
        crew: StructType({ name: StringType, pool: BooleanType, sub: OptionType(StringType), value: OptionType(StringType),
                           detail: OptionType(Plan.Types.Expand) }),
        stream: StructType({ name: StringType, cadence: OptionType(StringType), detail: OptionType(Plan.Types.Expand) }),
        tally: StructType({ name: StringType, detail: OptionType(Plan.Types.Expand) }),
        finisher: StructType({ name: StringType }),
        hall: NullType,
    }),
    jobs: DictType(StringType, TargetJob),
    decisions: DictType(StringType, TargetDecision),
    ports: DictType(DateTimeType, TargetPort),
    drops: DictType(StringType, TargetAlloc),
    tiles: DictType(StringType, TargetTile),
    alerts: DictType(DateTimeType, TargetAlert),
    shifts: DictType(StringType, TargetShift),
    chips: DictType(StringType, TargetChip),
    marks: DictType(StringType, TargetMark),
    ontime: DictType(DateTimeType, FloatType),
    load: DictType(DateTimeType, OptionType(FloatType)),
    util: DictType(DateTimeType, FloatType),
    delivered: DictType(DateTimeType, OptionType(FloatType)),
    sheets: DictType(DateTimeType, FloatType),
    presses: DictType(StringType, self),
    members: DictType(StringType, self),
}));

/** Every collection an ops row holds, empty: a row names the few it fills. */
const TARGET_EMPTY = {
    jobs: new Map(), decisions: new Map(), ports: new Map(), drops: new Map(), tiles: new Map(), alerts: new Map(),
    shifts: new Map(), chips: new Map(), marks: new Map(), ontime: new Map(), load: new Map(), util: new Map(),
    delivered: new Map(), sheets: new Map(), presses: new Map(), members: new Map(),
};

/** Values keyed by their instants — East keeps a Dict keyed by DateTime as a `SortedMap` in its order. */
const atInstants = <V,>(entries: Iterable<[Date, V]>): SortedMap<Date, V> => new SortedMap(entries, compareFor(DateTimeType));

/** A value a week from W27 (Monday 29 June 2026), each keyed by its week's instant. */
const fromW27 = <V,>(weekly: V[]): SortedMap<Date, V> => atInstants(weekly.map((v, i) => [new Date(Date.UTC(2026, 5, 29 + 7 * i)), v]));

/**
 * The ONE ops source — every series' rows in one KEYED collection, RAW: no
 * display strings the accessors can derive, no built elements. A key is its
 * entry's identity, never its place: a row's id is the series that made it
 * and the path of keys to it (`Plan.ref("presses", "Hall 1", "H1-P03")`),
 * which is what `links`, `popover`, `ui` and `onSelect` speak — the layout is
 * the series list. Weeks W27–W38.
 */
export const planTargetOps = e3.input("plan_target_ops", DictType(StringType, TargetOpsRow), variant("value", new Map([
    // ── The pinned KPI ──
    ["ontime", { ...TARGET_EMPTY, hall: none, kind: variant("kpi", { name: "On-time", headline: "94.2%", pinned: true,
      detail: some({ height: some("150px"), axis: variant("keep", null) }) }),
      ontime: fromW27([96.1, 96.4, 96.8, 97.0, 96.2, 95.1, 93.4, 91.0, 88.9, 91.4, 93.8, 94.2]) }],
    // ── Deliveries — Van 1's drops are raw, drawn as resting tiles; Van 2's
    // are tiles stored as they draw, in its AM/PM lanes. Van 1's Aug 24 cell
    // holds two drops, more than its room: a `+n` holds the rest. ──
    ["van1", { ...TARGET_EMPTY, hall: none, kind: variant("van", { name: "Van 1", region: "local", sub: some("drops/wk"), detail: none, lanes: [] }),
      drops: new Map([
          ["a0", { at: new Date("2026-06-29T00:00:00Z"), state: variant("confirmed", null) }],
          ["a1", { at: new Date("2026-07-06T00:00:00Z"), state: variant("confirmed", null) }],
          ["a2", { at: new Date("2026-07-13T00:00:00Z"), state: variant("proposed", variant("recommended", null)) }],
          ["a3", { at: new Date("2026-07-20T00:00:00Z"), state: variant("confirmed", null) }],
          ["a4", { at: new Date("2026-07-27T00:00:00Z"), state: variant("confirmed", null) }],
          ["a5", { at: new Date("2026-08-03T00:00:00Z"), state: variant("proposed", variant("recommended", null)) }],
          ["a6", { at: new Date("2026-08-10T00:00:00Z"), state: variant("proposed", variant("recommended", null)) }],
          ["a7", { at: new Date("2026-08-24T00:00:00Z"), state: variant("confirmed", null) }],
          ["a8", { at: new Date("2026-08-24T00:00:00Z"), state: variant("proposed", variant("recommended", null)) }],
      ]),
      alerts: atInstants([
          [new Date("2026-07-13T00:00:00Z"), { status: variant("warning", null), message: "capacity 90%" }],
          [new Date("2026-08-24T00:00:00Z"), { status: variant("warning", null), message: "capacity breach — 2 drops" }],
      ]) }],
    ["van2", { ...TARGET_EMPTY, hall: none, kind: variant("van", { name: "Van 2", region: "regional", sub: some("day · am/pm"),
      detail: some({ height: some("112px"), axis: variant("keep", null) }),
      lanes: [{ key: "am", label: some("AM") }, { key: "pm", label: some("PM") }] }),
      tiles: new Map([
          ["m1", { at: new Date("2026-06-29T00:00:00Z"), lane: some("am"), label: none, icon: none, state: variant("confirmed", null),
            status: none, color: none, colorPalette: none, stretch: none, content: none, animation: none }],
          ["m2", { at: new Date("2026-06-29T00:00:00Z"), lane: some("pm"), label: none, icon: none, state: variant("confirmed", null),
            status: some({ label: "Running late", tone: variant("warning", null), ring: false }), color: none, colorPalette: none, stretch: none, content: none, animation: none }],
          ["m3", { at: new Date("2026-07-06T00:00:00Z"), lane: some("am"), label: none, icon: none, state: variant("proposed", variant("recommended", null)),
            status: none, color: none, colorPalette: none, stretch: none, content: none, animation: some(variant("pulse", null)) }],
          ["m4", { at: new Date("2026-07-13T00:00:00Z"), lane: none, label: some("MIXED"), icon: none, state: variant("confirmed", null),
            status: none, color: none, colorPalette: none, stretch: some(variant("horizontal", null)),
            content: some({ horizontal: some(variant("center", null)), vertical: none }), animation: none }],
          ["m5", { at: new Date("2026-07-20T00:00:00Z"), lane: some("pm"), label: none,
            icon: some({ prefix: "fas", name: "truck", label: none, style: none }),
            state: variant("proposed", variant("recommended", null)),
            status: none, color: none, colorPalette: none, stretch: none, content: none, animation: none }],
          ["m6", { at: new Date("2026-07-27T00:00:00Z"), lane: some("am"), label: some("PROOF"), icon: none, state: variant("estimated", null),
            status: none, color: none, colorPalette: none, stretch: none, content: none, animation: none }],
          // The colour channels: `color` is a raw token override,
          // `colorPalette` recolours the whole lifecycle treatment.
          ["m7", { at: new Date("2026-08-03T00:00:00Z"), lane: some("am"), label: some("S-A"), icon: none, state: variant("confirmed", null),
            status: none, color: some("teal.solid"), colorPalette: none, stretch: none, content: none, animation: none }],
          ["m8", { at: new Date("2026-08-03T00:00:00Z"), lane: some("pm"), label: some("S-B"), icon: none, state: variant("confirmed", null),
            status: none, color: none, colorPalette: some(variant("brand", null)), stretch: none, content: none, animation: none }],
      ]),
      alerts: atInstants([[new Date("2026-07-13T00:00:00Z"), { status: variant("danger", null), message: "capacity breach" }]]) }],
    // ── The halls' presses and loads: each names its hall, and the data
    // step groups them under it. ──
    ["H1-P03", { ...TARGET_EMPTY, hall: some("Hall 1"), kind: variant("press", { series: "presses", rate: some(12.0), sub: none,
      status: some(variant("success", null)), detail: none }),
      jobs: new Map([
          ["mr", { phase: "MAKEREADY", ticket: none, start: new Date("2026-06-29T00:00:00Z"), end: new Date("2026-07-06T00:00:00Z"), sheets: none, state: variant("actual", null), alert: none }],
          ["j4642", { phase: "RUN", ticket: some("J-4642"), start: new Date("2026-07-06T00:00:00Z"), end: new Date("2026-07-27T00:00:00Z"), sheets: some(96.0), state: variant("in-progress", null), alert: none }],
          ["wash", { phase: "WASH-UP", ticket: none, start: new Date("2026-07-27T00:00:00Z"), end: new Date("2026-08-03T00:00:00Z"), sheets: none, state: variant("confirmed", null), alert: none }],
          ["j4663", { phase: "RUN", ticket: some("J-4663"), start: new Date("2026-08-03T00:00:00Z"), end: new Date("2026-08-24T00:00:00Z"), sheets: some(88.0), state: variant("proposed", variant("recommended", null)), alert: none }],
      ]),
      decisions: new Map([["d1", { at: new Date("2026-08-03T00:00:00Z"), applied: false }]]),
      ports: atInstants([[new Date("2026-07-27T00:00:00Z"), { label: "−24 k sheets" }]]) }],
    ["H1-P04", { ...TARGET_EMPTY, hall: some("Hall 1"), kind: variant("press", { series: "presses", rate: some(12.0), sub: none, status: none,
      // The expand declaration — a stored plain-data record; presence is a
      // per-row fact, and the ROOT's expandRender mounts the body.
      detail: some({ height: some("152px"), axis: variant("keep", null) }) }),
      jobs: new Map([
          ["j4624", { phase: "RUN", ticket: some("J-4624"), start: new Date("2026-06-29T00:00:00Z"), end: new Date("2026-07-20T00:00:00Z"), sheets: some(112.0), state: variant("actual", null), alert: none }],
          ["plates", { phase: "PLATES", ticket: none, start: new Date("2026-07-20T00:00:00Z"), end: new Date("2026-07-27T00:00:00Z"), sheets: none, state: variant("confirmed", null), alert: none }],
          ["proof", { phase: "PROOF", ticket: none, start: new Date("2026-07-27T00:00:00Z"), end: new Date("2026-08-10T00:00:00Z"), sheets: none, state: variant("confirmed", null), alert: none }],
          ["j4693", { phase: "RUN", ticket: some("J-4693"), start: new Date("2026-08-10T00:00:00Z"), end: new Date("2026-10-05T00:00:00Z"), sheets: some(104.0), state: variant("proposed", variant("recommended", null)), alert: none }],
      ]) }],
    ["H1-P05", { ...TARGET_EMPTY, hall: some("Hall 1"), kind: variant("press", { series: "presses", rate: some(8.0), sub: none,
      status: some(variant("warning", null)), detail: none }),
      jobs: new Map([
          ["j4591", { phase: "PLATES", ticket: some("J-4591"), start: new Date("2026-06-29T00:00:00Z"), end: new Date("2026-07-27T00:00:00Z"), sheets: none, state: variant("actual", null), alert: some(variant("warning", null)) }],
          ["wash", { phase: "WASH-UP", ticket: none, start: new Date("2026-08-17T00:00:00Z"), end: new Date("2026-08-31T00:00:00Z"), sheets: none, state: variant("proposed", variant("recommended", null)), alert: none }],
      ]) }],
    // A load reading nothing in the week of 17 August: its cell is no data.
    ["h1-load", { ...TARGET_EMPTY, hall: some("Hall 1"), kind: variant("load", { name: "H1 load", sub: "%/wk",
      detail: some({ height: some("132px"), axis: variant("keep", null) }) }),
      load: fromW27([some(46.0), some(58.0), some(66.0), some(72.0), some(84.0), some(90.0), some(96.0), none, some(92.0), some(88.0), some(81.0), some(77.0)]) }],
    ["H2-P11", { ...TARGET_EMPTY, hall: some("Hall 2"), kind: variant("press", { series: "presses", rate: some(10.0), sub: none, status: none, detail: none }),
      jobs: new Map([["j4723", { phase: "RUN", ticket: some("J-4723"), start: new Date("2026-07-13T00:00:00Z"), end: new Date("2026-08-10T00:00:00Z"), sheets: some(92.0), state: variant("confirmed", null), alert: none }]]) }],
    ["H2-P12", { ...TARGET_EMPTY, hall: some("Hall 2"), kind: variant("press", { series: "presses", rate: some(10.0), sub: none, status: none, detail: none }),
      jobs: new Map([["j4594", { phase: "RUN", ticket: some("J-4594"), start: new Date("2026-07-20T00:00:00Z"), end: new Date("2026-08-17T00:00:00Z"), sheets: some(64.0), state: variant("proposed", variant("recommended", null)), alert: none }]]) }],
    ["h2-load", { ...TARGET_EMPTY, hall: some("Hall 2"), kind: variant("load", { name: "H2 load", sub: "%/wk", detail: none }),
      load: fromW27([some(46.0), some(52.0), some(58.0), some(61.0), some(66.0), some(72.0), some(78.0), some(84.0), some(90.0), some(96.0), some(98.0), some(92.0)]) }],
    ["H3-P21", { ...TARGET_EMPTY, hall: some("Hall 3"), kind: variant("press", { series: "presses", rate: some(6.0), sub: none, status: none, detail: none }),
      jobs: new Map([["j4903", { phase: "RUN", ticket: some("J-4903"), start: new Date("2026-07-27T00:00:00Z"), end: new Date("2026-08-24T00:00:00Z"), sheets: some(48.0), state: variant("confirmed", null), alert: none }]]) }],
    ["H3-P22", { ...TARGET_EMPTY, hall: some("Hall 3"), kind: variant("press", { series: "presses", rate: some(6.0), sub: none, status: none, detail: none }),
      jobs: new Map([["j4906", { phase: "RUN", ticket: some("J-4906"), start: new Date("2026-08-10T00:00:00Z"), end: new Date("2026-09-07T00:00:00Z"), sheets: some(54.0), state: variant("proposed", variant("recommended", null)), alert: none }]]) }],
    ["h3-load", { ...TARGET_EMPTY, hall: some("Hall 3"), kind: variant("load", { name: "H3 load", sub: "%/wk", detail: none }),
      load: fromW27([some(38.0), some(42.0), some(47.0), some(51.0), some(55.0), some(61.0), some(66.0), some(70.0), some(75.0), some(80.0), some(83.0), some(78.0)]) }],
    // ── The span grammar: proposal flavours (a forecast ghost, a proposed
    // cut, a declined run) ──
    ["H1-P07", { ...TARGET_EMPTY, hall: none, kind: variant("press", { series: "flavours", rate: some(8.0), sub: none, status: none, detail: none }),
      jobs: new Map([
          ["run", { phase: "RUN", ticket: some("J-4580"), start: new Date("2026-06-29T00:00:00Z"), end: new Date("2026-07-20T00:00:00Z"), sheets: some(64.0), state: variant("in-progress", null), alert: none }],
          ["gho", { phase: "FORECAST", ticket: none, start: new Date("2026-07-20T00:00:00Z"), end: new Date("2026-08-03T00:00:00Z"), sheets: none, state: variant("estimated", null), alert: none }],
          ["rem", { phase: "CUT", ticket: none, start: new Date("2026-08-10T00:00:00Z"), end: new Date("2026-08-24T00:00:00Z"), sheets: none, state: variant("proposed", variant("removed", null)), alert: none }],
          ["rej", { phase: "DECLINED", ticket: none, start: new Date("2026-08-31T00:00:00Z"), end: new Date("2026-09-14T00:00:00Z"), sheets: none, state: variant("rejected", null), alert: none }],
      ]) }],
    // …sheets, an applied decision and a port on a two-line gutter — its
    // rate the value, as every press's is, and its hall the sub line — its
    // expand declaration dimming the axis behind the render…
    ["H1-P09", { ...TARGET_EMPTY, hall: none, kind: variant("press", { series: "detail", rate: some(12.0), sub: some("Hall 1"), status: none,
      detail: some({ height: some("152px"), axis: variant("dim", null) }) }),
      jobs: new Map([
          ["a", { phase: "RUN", ticket: some("J-4624"), start: new Date("2026-06-29T00:00:00Z"), end: new Date("2026-07-27T00:00:00Z"), sheets: some(112.0), state: variant("actual", null), alert: none }],
          ["b", { phase: "RUN", ticket: some("J-4693"), start: new Date("2026-07-27T00:00:00Z"), end: new Date("2026-08-17T00:00:00Z"), sheets: some(104.0), state: variant("proposed", variant("recommended", null)), alert: none }],
      ]),
      decisions: new Map([["d1", { at: new Date("2026-07-27T00:00:00Z"), applied: true }]]),
      ports: atInstants([[new Date("2026-07-27T00:00:00Z"), { label: "−24 k sheets" }]]) }],
    // …a contract and the presses it books — its row rolls their runs up
    // into union bands (renderer-derived)…
    ["Contract A", { ...TARGET_EMPTY, hall: none, kind: variant("press", { series: "rollup", rate: none, sub: none, status: none, detail: none }),
      presses: new Map([
          ["H1-P03", { ...TARGET_EMPTY, hall: none, kind: variant("press", { series: "rollup", rate: none, sub: none, status: none, detail: none }),
            jobs: new Map([
                ["j4642", { phase: "RUN", ticket: some("J-4642"), start: new Date("2026-07-06T00:00:00Z"), end: new Date("2026-07-27T00:00:00Z"), sheets: some(96.0), state: variant("actual", null), alert: none }],
                ["j4663", { phase: "RUN", ticket: some("J-4663"), start: new Date("2026-08-03T00:00:00Z"), end: new Date("2026-08-24T00:00:00Z"), sheets: some(88.0), state: variant("proposed", variant("recommended", null)), alert: none }],
            ]) }],
          ["H2-P11", { ...TARGET_EMPTY, hall: none, kind: variant("press", { series: "rollup", rate: none, sub: none, status: none, detail: none }),
            jobs: new Map([["j4723", { phase: "RUN", ticket: some("J-4723"), start: new Date("2026-07-13T00:00:00Z"), end: new Date("2026-08-10T00:00:00Z"), sheets: some(92.0), state: variant("confirmed", null), alert: none }]]) }],
      ]) }],
    // …a linked delivery whose run starts BEYOND the window — in links focus
    // its landing is a slot on the plot's edge…
    ["dlv", { ...TARGET_EMPTY, hall: none, kind: variant("press", { series: "delivery", rate: none, sub: none, status: none, detail: none }),
      jobs: new Map([["d1", { phase: "DELIVER", ticket: none, start: new Date("2026-09-21T00:00:00Z"), end: new Date("2026-10-12T00:00:00Z"), sheets: some(91.0), state: variant("proposed", variant("recommended", null)), alert: none }]]) }],
    // …and a contract rolled up by status.
    ["Contract B", { ...TARGET_EMPTY, hall: none, kind: variant("press", { series: "contracts", rate: none, sub: none, status: none, detail: none }),
      presses: new Map([
          ["H2-P12", { ...TARGET_EMPTY, hall: none, kind: variant("press", { series: "contracts", rate: none, sub: none, status: none, detail: none }),
            jobs: new Map([
                ["r1", { phase: "RUN", ticket: some("J-4594"), start: new Date("2026-07-06T00:00:00Z"), end: new Date("2026-08-03T00:00:00Z"), sheets: some(64.0), state: variant("actual", null), alert: none }],
                ["r2", { phase: "RUN", ticket: some("J-4606"), start: new Date("2026-07-20T00:00:00Z"), end: new Date("2026-08-17T00:00:00Z"), sheets: some(40.0), state: variant("proposed", variant("recommended", null)), alert: none }],
            ]) }],
      ]) }],
    // ── A second heat series of the same kind, its own entry ──
    ["quality", { ...TARGET_EMPTY, hall: none, kind: variant("load", { name: "Quality index", sub: "%", detail: none }),
      load: fromW27([some(94.0), some(95.0), some(96.0), some(95.0), some(97.0), some(96.0), some(93.0), some(92.0), some(94.0), some(95.0), some(96.0), some(97.0)]) }],
    // ── Crews — Crew A's chips derive from raw shifts; the relief pool's are
    // chips stored as they draw. ──
    ["crewA", { ...TARGET_EMPTY, hall: none, kind: variant("crew", { name: "Crew A", pool: false, sub: some("152h → 168h"), value: none,
      detail: some({ height: some("120px"), axis: variant("keep", null) }) }),
      shifts: new Map([
          ["s1", { from: new Date("2026-06-29T00:00:00Z"), to: new Date("2026-07-13T00:00:00Z"), hours: 80.0, state: variant("confirmed", null) }],
          ["s2", { from: new Date("2026-07-13T00:00:00Z"), to: new Date("2026-07-27T00:00:00Z"), hours: 56.0, state: variant("proposed", variant("removed", null)) }],
          ["s3", { from: new Date("2026-07-27T00:00:00Z"), to: new Date("2026-08-10T00:00:00Z"), hours: 64.0, state: variant("proposed", variant("recommended", null)) }],
          ["s4", { from: new Date("2026-08-17T00:00:00Z"), to: new Date("2026-08-24T00:00:00Z"), hours: 48.0, state: variant("estimated", null) }],
          ["s5", { from: new Date("2026-08-31T00:00:00Z"), to: new Date("2026-09-14T00:00:00Z"), hours: 56.0, state: variant("proposed", variant("recommended", null)) }],
      ]) }],
    ["crewB", { ...TARGET_EMPTY, hall: none, kind: variant("crew", { name: "Crew B", pool: true, sub: none, value: some("128h"), detail: none }),
      chips: new Map([
          ["b1", { from: new Date("2026-07-06T00:00:00Z"), to: new Date("2026-07-27T00:00:00Z"), label: "96h", state: variant("confirmed", null),
            icon: some({ prefix: "fas", name: "user-group", label: none, style: none }) }],
          ["b2", { from: new Date("2026-08-10T00:00:00Z"), to: new Date("2026-08-31T00:00:00Z"), label: "+32h", state: variant("proposed", variant("recommended", null)), icon: none }],
      ]) }],
    // ── Instant marks — every kind: milestones, decisions applied and
    // pending, an exception, a custom icon; the releases on a cadence. ──
    ["milestones", { ...TARGET_EMPTY, hall: none, kind: variant("stream", { name: "Milestones", cadence: none,
      detail: some({ height: some("112px"), axis: variant("dim", null) }) }),
      marks: new Map([
          ["kick", { at: new Date("2026-07-06T00:00:00Z"), kind: variant("milestone", null), icon: none, label: some("KICKOFF") }],
          ["d1", { at: new Date("2026-07-27T00:00:00Z"), kind: variant("decision", { applied: true }), icon: none, label: none }],
          ["rel", { at: new Date("2026-08-10T00:00:00Z"), kind: variant("milestone", null),
            icon: some({ prefix: "fas", name: "rocket", label: none, style: none }), label: some("REL 2.4") }],
          ["audit", { at: new Date("2026-08-24T00:00:00Z"), kind: variant("exception", null), icon: none, label: some("AUDIT") }],
          ["d2", { at: new Date("2026-09-07T00:00:00Z"), kind: variant("decision", { applied: false }), icon: none, label: some("×3") }],
      ]) }],
    ["releases", { ...TARGET_EMPTY, hall: none, kind: variant("stream", { name: "Releases", cadence: some("6-wk cadence"), detail: none }),
      marks: new Map([
          ["r1", { at: new Date("2026-07-13T00:00:00Z"), kind: variant("milestone", null), icon: none, label: some("2.3") }],
          ["r2", { at: new Date("2026-08-31T00:00:00Z"), kind: variant("milestone", null), icon: none, label: some("2.4") }],
      ]) }],
    // ── Delivered sheets, a week apiece — negatives, and a week with none;
    // its render draws its own canvas, so the shared lines leave its row. ──
    ["delivered", { ...TARGET_EMPTY, hall: none, kind: variant("tally", { name: "Delivered · k",
      detail: some({ height: some("120px"), axis: variant("off", null) }) }),
      delivered: fromW27([some(128.0), some(134.0), some(119.0), some(-96.0), some(-88.0), none, some(151.0), some(162.0), some(144.0)]) }],
    // ── The finishing line's machines — each one shown three ways ──
    ["FN-1", { ...TARGET_EMPTY, hall: none, kind: variant("finisher", { name: "Folder FN-1" }),
      jobs: new Map([["f1", { phase: "FOLD", ticket: some("J-4642"), start: new Date("2026-07-27T00:00:00Z"), end: new Date("2026-08-10T00:00:00Z"), sheets: some(96.0), state: variant("confirmed", null), alert: none }]]),
      util: fromW27([46.0, 52.0, 58.0, 66.0, 72.0, 78.0, 84.0, 80.0, 74.0, 68.0, 62.0, 58.0]),
      sheets: atInstants([[new Date("2026-07-27T00:00:00Z"), 48.0], [new Date("2026-08-03T00:00:00Z"), -8.0]]) }],
    ["FN-2", { ...TARGET_EMPTY, hall: none, kind: variant("finisher", { name: "Cutter FN-2" }),
      jobs: new Map([["f2", { phase: "CUT", ticket: some("J-4663"), start: new Date("2026-08-24T00:00:00Z"), end: new Date("2026-09-07T00:00:00Z"), sheets: some(88.0), state: variant("proposed", variant("recommended", null)), alert: none }]]),
      util: fromW27([30.0, 34.0, 38.0, 42.0, 46.0, 50.0, 54.0, 58.0, 62.0, 66.0, 70.0, 74.0]),
      sheets: atInstants([[new Date("2026-08-24T00:00:00Z"), 44.0], [new Date("2026-08-31T00:00:00Z"), 44.0]]) }],
])));

/**
 * The data flagship: every row kind on one axis, from ONE raw ops source bound
 * from e3, laid out by a series list — the list IS the layout (#822), and a
 * row's id is its series and the path of keys to it.
 *
 * - **The data step.** The source is flat: a row standing in a hall names it.
 *   One `groupToDicts` makes each hall an entry holding its rows, and the
 *   halls join the rest of the source — hierarchy is the data's own.
 * - **Every row kind.** A pinned KPI chart (spark, breach, its value scale);
 *   bucket rows — tiles derived from raw drops with cell markers, and stored
 *   tile records in AM/PM lanes with tones, colours, stretch, content, a pulse
 *   and an icon; one group strip per hall, nesting its presses and its load,
 *   Hall 2 resting as its members' mean; span rows — proposal flavours, an
 *   applied decision and a port on a two-line gutter, contracts rolling the
 *   presses they book up by union and by status, a delivery past the window;
 *   a collapsed section of a second heat series; cards rows — chips derived
 *   from hours × lifecycle, and stored chips with an icon; event rows with
 *   every mark kind; a table row; a `views` series showing one machine three
 *   ways; and literal rows (`Plan.series.rows` + `Plan.span`, a planned
 *   shutdown rolling up two trades' runs).
 * - **Links** between runs (`Plan.ref`), each weighed by its quantity: the
 *   routing permutations — forward, a same-row seam feed, loopbacks, a rising
 *   loop, a landing past the window — and the W31 transfer between two
 *   presses.
 * - **Expand in place** on a row of every kind: each row declares it as data
 *   (`detail`), the root renders the plot (`expandRender`) and the gutter
 *   (`expandGutter`), and the unfocused rows collapse to strips.
 * - **The series are picked**: the library lists the Series tab
 *   (`Plan.library.series()`), which lists each with its eye — the finishers'
 *   three views each alone — and `hidden` names the one off to start.
 * - **A bound `ui` state** held by the host, its controls beside the frame: a
 *   picker brings a press into view, buttons fold and open the halls and
 *   expand the KPI, and a readout says what the state holds.
 * - **Popover, hover and every callback** over the element refs and row ids,
 *   a section's strip among them (`Plan.sectionRef`).
 * - **One rail** (`Slice.bindRecords`, #1344) over the horizon's deliveries, a
 *   record of their own: its `deliveries` source narrows the library's
 *   Deliveries tab by hall and risk, under two presets, and its range is the
 *   canvas's window — the toolbar's dates, the resolution and the horizon
 *   brush write it, and the summary counts the deliveries in it. The status
 *   footer.
 * - **A bounded host**: the Plan fills it (`style.height: "fill"`), and the
 *   canvas scrolls its own rows in main.
 * - **Its narrow layout**: below 480px of CONTAINER width — a phone, a pane, a
 *   box — the same definition reflows to three tabs over one slice (Groups ·
 *   Rows · Measures), the halls as hottest-first strip cards and the rows as
 *   cards; only the box changes.
 */
export const planTargetState = example({
    keywords: [
        "Plan", "canvas", "data", "series", "match", "axis", "window", "resolution", "now", "data step",
        "span", "run", "group", "groups", "strip", "section", "heat", "buckets", "cards", "chip", "events", "mark", "chart",
        "table", "views", "rows", "layers", "rollup", "union", "byStatus", "bands", "footer", "milestone",
        "decision", "exception", "pinned", "port", "hovercard", "popover", "hover",
        "slice", "Slice.bindRecords", "source", "Data.bindPaged", "indexes", "presets", "brush", "horizon", "toolbar", "affordances", "summary", "#1344",
        "expand", "expandRender", "expandGutter", "keep", "dim", "off", "collapse", "context strip",
        "resolver", "data-driven", "accessor", "raw", "target state", "flagship",
        "layout", "row id", "Plan.ref", "Plan.sectionRef", "links", "link", "focus", "quantity", "Plan.quantity", "unit",
        "onSelect", "onElementClick", "onGroupToggle", "onGrainChange", "callback", "ElementRef",
        "estimated", "removed", "rejected", "proposal", "flavours", "stacked", "gutter", "two-line",
        "children", "Plan.children", "nested", "recursive", "RecursiveType", "groupToDicts", "grouping",
        "summaryAggregate", "collapsed", "member count", "heterogeneous",
        "lane", "lanes", "AM", "PM", "tile", "marker", "status", "Plan.status", "color", "colorPalette", "stretch", "pulse", "icon",
        "lifecycle", "confirmed", "recommended", "same kind", "own entry", "duplicate",
        "one asset", "multiple views", "literal", "Plan.span", "series.rows", "kind factory", "chrome",
        "pick", "picked", "library", "Plan.library.series", "Series tab", "hidden", "eye", "views member",
        "ui", "UiState", "Plan.uiState", "State.bind", "controlled", "selected", "fold", "open", "charts",
        "scroll to row", "external", "write back", "Select", "Button",
        "fill", "height", "bounded", "Box", "scroll", "virtual", "virtualization", "id",
        "Reactive", "Data.bind", "bound", "e3.input", "e3.record", "generated", "dataset", "#822", "#824", "#590", "#320",
        "state", "event", "label", "format", "readings", "variant", "row", "sub", "spark", "expanded", "R2", "markKind", "applied",
        "Planner", "Roster", "mixed", "unbucketed", "sum per unit", "Series", "one source", "one-off", "subtree", "parent",
        "step down", "nesting", "Pick", "Panel", "panel", "pickItems", "kind icon", "toggle", "show", "hide", "choose",
        "persisted", "same entity", "adjacent", "seek", "order", "State", "bind", "selection", "deep link",
        "sizing", "maxHeight", "variable", "estimateSize", "interleave",
        "narrow", "mobile", "phone", "responsive", "compact", "container", "breakpoint", "tabs", "Groups", "Rows", "Measures",
        "hottest", "two-finger", "pan", "review", "§10", "totals", "summary with no key", "#1732",
    ],
    description: "The data flagship — every row kind on one axis from one raw ops source bound from e3, grouped by hall in one data step: a pinned KPI, bucket rows derived and stored in lanes, a group strip per hall, span rows with proposal flavours, decisions and ports, contracts rolling up by union and by status, links weighed by quantity, a collapsed section, cards and event rows, a table, a views series and literal rows; expand in place on a row of every kind, the series picked in the library's Series tab, a bound ui state the host drives beside the frame, popover, hover and every callback, one Slice.bindRecords rail whose deliveries source narrows the Deliveries tab and holds the window, and the Plan filling a bounded host; in a box under 480px the same canvas is its narrow layout (Groups · Rows · Measures)",
    fn: East.function([], UIComponentType, (_$) => {

        return (<Reactive>{$ => {
            // The ONE ops source, bound from e3 — every series reads it.
            const ops = $.let(Data.bind(planTargetOps));
            // The horizon's deliveries — a record of their own, which the
            // library's Deliveries tab lists, read whole beside the rail's
            // pages of them (the canvas rows are the ops source).
            const deliveries = $.let(Data.bind(planTargetDeliveries));
            // Monday of ISO week n, 2026 (W1 Monday = 2025-12-29). The
            // window is W27–W38 (half-open at W39); now = W31.
            const week = $.const(East.function([IntegerType], DateTimeType, ($2, n) => {
                const w1 = $2.const(new Date("2025-12-29T00:00:00Z"), DateTimeType);
                return w1.addWeeks(n.subtract(1n));
            }));

            // ── The data step ──────────────────────────────────────────
            // Hierarchy is the DATA's (#822): one `groupToDicts` makes each
            // hall an entry holding the rows that stand in it — its
            // `members`, keyed as the source keys them — and the halls join
            // the rest of the source.
            const raw = $.let(ops.read());
            const halls = $.let(raw.filter((_$2, r) => r.unwrap().hall.hasTag("some"))
                .groupToDicts((_$2, r) => r.unwrap().hall.unwrap("some"), (_$2, _r, k) => k));
            const rows = $.let(raw.filter((_$2, r) => r.unwrap().hall.hasTag("none"))
                .union(halls.map((_$2, members) => East.value({ ...TARGET_EMPTY, hall: none, kind: variant("hall", null), members }, TargetOpsRow))));

            // ── What the reads share ───────────────────────────────────
            // Each series reads its row's collections BY NAME (#1436): the
            // jobs as runs (`Plan.items`, an id and the times named), a week's
            // values as cells and points (`Plan.values`, each at its week).
            // `draw` builds only how an element looks.
            // A press's rate, a thousand sheets an hour, as its gutter value.
            const rateText = $.const(East.function([OptionType(FloatType)], OptionType(StringType), (_$2, rate) => rate.match({
                some: (_$3, k) => East.value(some(East.str`${East.Float.printFixed(k, 0n)}k/h`), OptionType(StringType)),
                none: (_$3) => East.value(none, OptionType(StringType)),
            })));
            // A job's look: the bar label and the quantity derive CLIENT-SIDE
            // from its raw phase, ticket and sheets. A quantity is ONE value —
            // the number, its unit and how it prints (#824) — so the bar's
            // caption and a rollup's sum can never disagree.
            const sheetsFormat = $.const(Format.Number({ maximumFractionDigits: 0n }));
            const jobLook = (job: ExprType<typeof TargetJob>) => ({
                label: job.ticket.match({ some: (_$2, t) => East.str`${job.phase} · ${t}`, none: () => job.phase }),
                state: job.state,
                quantity: job.sheets.match({
                    some: (_$2, t) => East.value(some(Plan.quantity(t, { unit: "k sheets", format: sheetsFormat })), OptionType(Plan.Types.Quantity)),
                    none: () => East.value(none, OptionType(Plan.Types.Quantity)),
                }),
                // Its status (#1541): the job's raw alert is a tone alone, and the map gives it its words.
                status: job.alert.match({
                    some: (_$2, tone) => East.value(some(Plan.status("Over dwell", tone)), OptionType(Plan.Types.Status)),
                    none: () => East.value(none, OptionType(Plan.Types.Status)),
                }),
            });
            // A shift's look: its hours print as the chip label, an ADDED
            // proposal wearing the `+` prefix — display derives from the
            // lifecycle, down to the proposal's flavour (a `removed` shift is
            // a proposal too, and `+` would read as its opposite).
            const shiftLook = (shift: ExprType<typeof TargetShift>) => ({
                label: shift.state.match({
                    proposed: (_$2, p) => p.hasTag("removed").ifElse(
                        () => East.str`${East.Float.printFixed(shift.hours, 0n)}h`,
                        () => East.str`+${East.Float.printFixed(shift.hours, 0n)}h`),
                }, () => East.str`${East.Float.printFixed(shift.hours, 0n)}h`),
                state: shift.state,
            });
            // A week's load: its value, printed as the cell's label — a week
            // reading none is the no-data cell.
            const loadLook = (pct: ExprType<OptionType<FloatType>>) => ({
                value: pct,
                label: pct.match({
                    some: (_$2, v) => East.value(some(East.Float.printFixed(v, 0n)), OptionType(StringType)),
                    none: () => East.value(none, OptionType(StringType)),
                }),
            });
            const whole = $.const(Format.Number({ maximumFractionDigits: 0n }));

            // ── The series — the list IS the layout (#822): one block per
            // series, top to bottom, a section titling the blocks beneath
            // it. Every one is picked (below), so the whole list is an East
            // value typed by the constructor. ──
            const all = [
                // The KPI, pinned under the ruler: its gutter opens the spark
                // to the expanded chart, and it declares expand-in-place too,
                // its plot keeping its value scale.
                Plan.series.chart(TargetOpsRow, {
                    key: "ontime", title: "On-time",
                    case: ["kind", "kpi"],
                    label: (_r, _k, kpi) => kpi.name, id: true,
                    pinned: (_r, _k, kpi) => kpi.pinned,
                    value: (_r, _k, kpi) => some(kpi.headline),
                    status: _r => some(variant("warning", null)),
                    expand: (_r, _k, kpi) => kpi.detail,
                    height: "spark", expandable: true,
                    left: { domain: [80, 110], tickValues: [80, 100] },
                    layers: [
                        Plan.line(Plan.values("ontime", (pct) => ({ y: pct })), { breach: { below: 92 } }),
                        Chart.refLine({ y: 100, label: "TARGET 100" }),
                    ],
                }),
                Plan.series.section(TargetOpsRow, { key: "vans-local", title: "Deliveries · Local", meta: "1 row", value: "9 drops", status: "warning" }, [
                    // Raw drops, each a resting tile at its week.
                    Plan.series.buckets(TargetOpsRow, {
                        key: "vans", title: "Vans",
                        case: ["kind", "van"],
                        match: (_r, _k, van) => van.region.equal("local"),
                        label: (_r, _k, van) => van.name,
                        sub: (_r, _k, van) => van.sub,
                        events: Plan.items("drops", { at: "at" }, (drop) => ({ state: drop.state })),
                        markers: Plan.values("alerts", (alert) => ({ message: alert.message, status: alert.status })),
                    }),
                ]),
                Plan.series.section(TargetOpsRow, { key: "vans-regional", title: "Deliveries · Regional", meta: "1 row" }, [
                    // Tiles stored as they draw pass straight through, in their lanes.
                    Plan.series.buckets(TargetOpsRow, {
                        key: "regional", title: "Regional",
                        case: ["kind", "van"],
                        match: (_r, _k, van) => van.region.equal("regional"),
                        label: (_r, _k, van) => van.name,
                        sub: (_r, _k, van) => van.sub,
                        expand: (_r, _k, van) => van.detail,
                        lanes: (_r, _k, van) => van.lanes,
                        events: Plan.items("tiles", { at: "at" }, (tile) => ({
                            state: tile.state, lane: tile.lane, label: tile.label, icon: tile.icon, status: tile.status, color: tile.color,
                            colorPalette: tile.colorPalette, stretch: tile.stretch, content: tile.content, animation: tile.animation,
                        })),
                        markers: Plan.values("alerts", (alert) => ({ message: alert.message, status: alert.status })),
                    }),
                ]),
                // One strip PER HALL — the data step's entries — its members
                // stepped down into by field (`Plan.children`) and laid out like
                // a top-level list: the hall's presses, then its load. Hall 2
                // rests folded, as its DECLARED mean strip with its member
                // count; the host's state folds Hall 3.
                Plan.series.group(TargetOpsRow, {
                    key: "halls", title: "Halls",
                    case: ["kind", "hall"],
                    label: (_r, hall) => hall,
                    collapsed: (_r, hall) => hall.equal("Hall 2"),
                    summaryAggregate: "mean",
                    children: Plan.children("members", [
                        Plan.series.span(TargetOpsRow, {
                            key: "presses", title: "Presses",
                            case: ["kind", "press"],
                            label: (_r, k) => k, id: true,
                            value: (_r, _k, press) => rateText(press.rate),
                            status: (_r, _k, press) => press.status,
                            expand: (_r, _k, press) => press.detail,
                            runs: Plan.items("jobs", { from: "start", to: "end" }, jobLook),
                            decisions: Plan.items("decisions", { at: "at" }, (decision) => ({ applied: decision.applied })),
                            ports: Plan.values("ports", (port) => ({ label: some(port.label) })),
                        }),
                        Plan.series.heat(TargetOpsRow, {
                            key: "hall-load", title: "Hall load",
                            case: ["kind", "load"],
                            label: (_r, _k, load) => load.name,
                            sub: (_r, _k, load) => some(load.sub),
                            expand: (_r, _k, load) => load.detail,
                            cells: Plan.heatCells(Plan.values("load", loadLook), { min: 0, max: 100, warnAt: 95 }),
                        }),
                    ]),
                }),
                // The span grammar — proposal flavours (a forecast ghost, a
                // proposed cut, a declined run)…
                Plan.series.span(TargetOpsRow, {
                    key: "flavours", title: "Flavours",
                    case: ["kind", "press"],
                    match: (_r, _k, press) => press.series.equal("flavours"),
                    label: (_r, k) => k, id: true,
                    value: (_r, _k, press) => rateText(press.rate),
                    runs: Plan.items("jobs", { from: "start", to: "end" }, jobLook),
                }),
                // …sheets, an applied decision and a port on a stacked two-line gutter…
                Plan.series.span(TargetOpsRow, {
                    key: "detail", title: "Detail",
                    case: ["kind", "press"],
                    match: (_r, _k, press) => press.series.equal("detail"),
                    label: (_r, k) => k, id: true, stacked: true,
                    value: (_r, _k, press) => rateText(press.rate),
                    sub: (_r, _k, press) => press.sub,
                    expand: (_r, _k, press) => press.detail,
                    runs: Plan.items("jobs", { from: "start", to: "end" }, jobLook),
                    decisions: Plan.items("decisions", { at: "at" }, (decision) => ({ applied: decision.applied })),
                    ports: Plan.values("ports", (port) => ({ label: some(port.label) })),
                }),
                // …a contract's presses nest under it (`children: "presses"` —
                // more of this series, to any depth), and its row rolls their
                // runs up…
                Plan.series.span(TargetOpsRow, {
                    key: "rollup", title: "Rollup",
                    case: ["kind", "press"],
                    match: (_r, _k, press) => press.series.equal("rollup"),
                    label: (_r, k) => k, id: true,
                    runs: Plan.items("jobs", { from: "start", to: "end" }, jobLook),
                    children: "presses", rollup: "union",
                }),
                // …a delivery whose run lands past the window…
                Plan.series.span(TargetOpsRow, {
                    key: "delivery", title: "Deliveries",
                    case: ["kind", "press"],
                    match: (_r, _k, press) => press.series.equal("delivery"),
                    label: (_r, k) => k, id: true,
                    runs: Plan.items("jobs", { from: "start", to: "end" }, jobLook),
                }),
                // …and a contract rolled up by status, under a section.
                Plan.series.section(TargetOpsRow, { key: "contract-block", title: "Contracts", meta: "1 row" }, [
                    Plan.series.span(TargetOpsRow, {
                        key: "contracts", title: "Contracts",
                        case: ["kind", "press"],
                        match: (_r, _k, press) => press.series.equal("contracts"),
                        label: (_r, k) => k, id: true,
                        runs: Plan.items("jobs", { from: "start", to: "end" }, jobLook),
                        children: "presses", rollup: "byStatus",
                    }),
                ]),
                // A section folded to start, resting as its strip — its
                // members' mean — with its value and status; a second heat
                // series of the same KIND, its own entry.
                Plan.series.section(TargetOpsRow, { key: "quality-block", title: "Quality", meta: "1 row", value: "95%", status: "warning", collapsed: true, summaryAggregate: "mean" }, [
                    Plan.series.heat(TargetOpsRow, {
                        key: "quality", title: "Quality index", subtitle: "same kind, own entry",
                        case: ["kind", "load"],
                        label: (_r, _k, load) => load.name,
                        sub: (_r, _k, load) => some(load.sub),
                        cells: Plan.heatCells(Plan.values("load", loadLook), { min: 0, max: 100 }),
                    }),
                ]),
                // Chips derived from raw shifts on a two-line gutter…
                Plan.series.cards(TargetOpsRow, {
                    key: "crews", title: "Crews",
                    case: ["kind", "crew"],
                    match: (_r, _k, crew) => crew.pool.not(),
                    label: (_r, _k, crew) => crew.name, stacked: true,
                    sub: (_r, _k, crew) => crew.sub,
                    expand: (_r, _k, crew) => crew.detail,
                    chips: Plan.items("shifts", { from: "from", to: "to" }, shiftLook),
                }),
                // …and chips stored as they draw, one with an icon.
                Plan.series.section(TargetOpsRow, { key: "relief", title: "Relief pool", meta: "1 row" }, [
                    Plan.series.cards(TargetOpsRow, {
                        key: "pool", title: "Pool",
                        case: ["kind", "crew"],
                        match: (_r, _k, crew) => crew.pool,
                        label: (_r, _k, crew) => crew.name,
                        value: (_r, _k, crew) => crew.value,
                        chips: Plan.items("chips", { from: "from", to: "to" }, (chip) => ({ label: chip.label, state: chip.state, icon: chip.icon })),
                    }),
                ]),
                Plan.series.events(TargetOpsRow, {
                    key: "milestones", title: "Milestones",
                    case: ["kind", "stream"],
                    match: (_r, _k, stream) => stream.cadence.hasTag("none"),
                    label: (_r, _k, stream) => stream.name, id: true,
                    value: r => some(East.print(r.marks.size())),
                    expand: (_r, _k, stream) => stream.detail,
                    marks: Plan.items("marks", { at: "at" }, (mark) => ({ kind: mark.kind, icon: mark.icon, label: mark.label })),
                }),
                Plan.series.section(TargetOpsRow, { key: "programs", title: "Programs", meta: "1 row" }, [
                    Plan.series.events(TargetOpsRow, {
                        key: "releases", title: "Releases",
                        case: ["kind", "stream"],
                        match: (_r, _k, stream) => stream.cadence.hasTag("some"),
                        label: (_r, _k, stream) => stream.name, id: true, stacked: true,
                        sub: (_r, _k, stream) => stream.cadence,
                        marks: Plan.items("marks", { at: "at" }, (mark) => ({ kind: mark.kind, icon: mark.icon, label: mark.label })),
                    }),
                ]),
                Plan.series.table(TargetOpsRow, {
                    key: "delivered", title: "Delivered sheets",
                    case: ["kind", "tally"],
                    label: (_r, _k, tally) => tally.name,
                    expand: (_r, _k, tally) => tally.detail,
                    cells: Plan.tableCells(Plan.values("delivered", (sheets) => ({ value: sheets }))),
                    format: whole,
                }),
                // ONE machine, THREE views — a `views` series gives each
                // machine one row per member series, adjacent and in this
                // order: its jobs, its utilisation, its sheets. The label stays
                // the machine; the gutter's sub-line names the view.
                Plan.series.views(TargetOpsRow, {
                    key: "finishers", title: "Finishing", subtitle: "one machine, three views",
                    case: ["kind", "finisher"],
                }, [
                    Plan.series.span(TargetOpsRow, {
                        key: "finisher-jobs", title: "Finisher jobs",
                        case: ["kind", "finisher"], label: (_r, _k, finisher) => finisher.name, id: true,
                        runs: Plan.items("jobs", { from: "start", to: "end" }, jobLook),
                    }),
                    Plan.series.chart(TargetOpsRow, {
                        key: "finisher-util", title: "Finisher · utilisation",
                        case: ["kind", "finisher"], label: (_r, _k, finisher) => finisher.name, stacked: true, sub: _r => some("utilisation %"), height: "spark",
                        layers: [Plan.line(Plan.values("util", (pct) => ({ y: pct })))],
                    }),
                    Plan.series.table(TargetOpsRow, {
                        key: "finisher-sheets", title: "Finisher · sheets",
                        case: ["kind", "finisher"], label: (_r, _k, finisher) => finisher.name, stacked: true, sub: _r => some("sheets · plan Δ"),
                        cells: Plan.tableCells(Plan.values("sheets", (sheets) => ({ value: some(sheets) }))),
                        format: whole,
                    }),
                ]),
                // Rows no dataset holds — the planned shutdown, written out
                // once. `Plan.span` nests: the parent DECLARES its rollup and
                // the canvas derives the band from its two rows' runs.
                Plan.series.rows(TargetOpsRow, { key: "works", title: "Planned works", subtitle: "literal rows" }, [
                    Plan.span({
                        key: "shutdown", label: "Shutdown", rollup: "union", rows: [
                            Plan.span({ key: "elec", label: "Electrical", runs: [
                                Plan.run({ key: "iso", start: week(33n), end: week(34n), label: "ISOLATE", state: "confirmed" }),
                            ] }),
                            Plan.span({ key: "mech", label: "Mechanical", runs: [
                                Plan.run({ key: "rollers", start: week(34n), end: week(36n), label: "ROLLERS", state: "recommended" }),
                            ] }),
                        ],
                    }),
                ]),
            ];
            const axis = $.const(Plan.axis({
                window: { min: week(27n), max: week(39n) },
                resolution: "week", resolutions: ["month", "week", "day"], now: week(31n),
            }));
            // One rail (#1344): its `deliveries` source narrows the
            // Deliveries tab by hall and risk, each through the record's
            // index, and its range — the delivery's instant — is the canvas's
            // window, W27 to W39 (half-open) as the axis states it. The two
            // presets narrow the deliveries and keep the window.
            // Its totals, led as its indexes are, are what the horizon's bars read under each narrowing (#1732).
            const slice = $.let(Slice.bindRecords("ex.plan.target", {
                deliveries: {
                    source: Data.bindPaged(planTargetDeliveries, {
                        indexes: ["plan_target_deliveries_by_at", "plan_target_deliveries_by_risk_at", "plan_target_deliveries_by_hall_at", "plan_target_deliveries_by_hall_risk_at"],
                        totals: [
                            "plan_target_deliveries_day_totals", "plan_target_deliveries_week_totals", "plan_target_deliveries_month_totals", "plan_target_deliveries_quarter_totals", "plan_target_deliveries_year_totals",
                            "plan_target_deliveries_by_risk_day_totals", "plan_target_deliveries_by_risk_week_totals", "plan_target_deliveries_by_risk_month_totals", "plan_target_deliveries_by_risk_quarter_totals", "plan_target_deliveries_by_risk_year_totals",
                            "plan_target_deliveries_by_hall_day_totals", "plan_target_deliveries_by_hall_week_totals", "plan_target_deliveries_by_hall_month_totals", "plan_target_deliveries_by_hall_quarter_totals", "plan_target_deliveries_by_hall_year_totals",
                            "plan_target_deliveries_by_hall_risk_day_totals", "plan_target_deliveries_by_hall_risk_week_totals", "plan_target_deliveries_by_hall_risk_month_totals", "plan_target_deliveries_by_hall_risk_quarter_totals", "plan_target_deliveries_by_hall_risk_year_totals",
                        ],
                    }),
                    label: "Deliveries", icon: { prefix: "fas", name: "truck" },
                    fields: {
                        hall: { label: "Hall", hints: ["Hall 1", "Hall 2"] },
                        risk: { label: "Risk", hints: ["late", "on-time"] },
                        at: { label: "Delivered", format: { date: "MMM D" } },
                    },
                    range: "at", search: [],
                },
            }, {
                presets: [
                    { id: "late", name: "Late risk", where: { deliveries: { risk: ["late"] } } },
                    { id: "hall2", name: "Hall 2", where: { deliveries: { hall: ["Hall 2"] } } },
                ],
            }));

            // ── Expand in place ────────────────────────────────────────
            // ONE resolver serves every declaring row, called with the row's
            // id at interaction time. The canvas hands it the PLOT column with
            // the shared grid and now line drawn behind it, so `Sparkline` —
            // the axis-free chart — fills that column edge to edge and lines up
            // with the buckets above.
            const util = $.let(East.Array.generate(12n, FloatType, (_$2, i) =>
                i.multiply(19n).remainder(48n).toFloat().add(50.0)));
            const expandRender = $.const(East.function([Plan.Types.RowId], UIComponentType, (_$2, _id) => (
                <Sparkline data={util} type="area" color="link" width="100%" height="100%" />
            )));
            // The GUTTER half: an expanded row's gutter grows with it, and what
            // fills the room is the author's — identity lines, then a fill
            // meter (the shared Progress at its smallest size).
            const GutterFacts = StructType({ a: StringType, b: StringType, fill: FloatType });
            const expandGutter = $.const(East.function([Plan.Types.RowId], UIComponentType, ($2, id) => {
                const facts = $2.const(new Map([
                    ["ontime", { a: "TARGET 100 · MIN 92", b: "BREACH W34–W36 · 3 wk", fill: 0.94 }],
                    ["van2", { a: "8 TILES · 2 LANES", b: "BREACH W29", fill: 0.6 }],
                    ["H1-P04", { a: "12k/h · FILL", b: "J-4624 · 112 k sheets · 74%", fill: 0.74 }],
                    ["h1-load", { a: "MEAN 73 · PEAK 96", b: "BREACH W33 · 1 wk", fill: 0.96 }],
                    ["H1-P09", { a: "12k/h · FILL", b: "J-4693 · 104 k sheets · 81%", fill: 0.81 }],
                    ["crewA", { a: "152h → 168h", b: "1 CUT · 2 PROPOSED", fill: 0.9 }],
                    ["milestones", { a: "5 MARKS", b: "1 EXCEPTION · W34", fill: 0.2 }],
                    ["delivered", { a: "NET 754 k sheets", b: "2 SHORT WEEKS", fill: 0.55 }],
                ]), DictType(StringType, GutterFacts));
                const blank = $2.const({ a: "", b: "", fill: 0.0 }, GutterFacts);
                // A row's id is its series and the path of keys to it — its
                // last key is its entry's, which the facts are keyed by.
                const path = $2.let(id.unwrap("entry").path);
                const f = $2.let(facts.get(path.get(path.size().subtract(1n)), () => blank));
                return (
                    <Box>
                        <Text>{f.a}</Text>
                        <Text>{f.b}</Text>
                        <Box width="108px">
                            <Progress value={f.fill.multiply(100.0)} size="xs" tone="brand" />
                        </Box>
                    </Box>
                );
            }));

            // ── Popover and hover ──────────────────────────────────────
            // ONE stored function each over Plan.Types.ElementRef — every arm
            // carries the row's id; rich bodies build lazily at interaction
            // time, and a none result opens no surface.
            const popover = $.const(East.function([Plan.Types.ElementRef], OptionType(UIComponentType), ($2, ref) => {
                const noBody = $2.const(none, OptionType(UIComponentType));
                const p03 = $2.const(Plan.ref("presses", "Hall 1", "H1-P03"));
                const p09 = $2.const(Plan.ref("detail", "H1-P09"));
                // A section's header is a row too: its strip's cells name it.
                const quality = $2.const(Plan.sectionRef("quality-block"));
                return ref.match({
                    run: (_$3, ev) => ev.run.equal("j4663").ifElse(
                        () => some(<Text>Proposed by run 412 — fills the W32 idle window.</Text>),
                        () => noBody),
                    mark: (_$3, ev) => East.equal(ev.row, p03).and(() => ev.mark.equal("d1")).ifElse(
                        () => some(<Text>Schedule J-4663</Text>),
                        () => East.equal(ev.row, p09).and(() => ev.mark.equal("d1")).ifElse(
                            () => some(<Text>Approved by run 411.</Text>),
                            () => ev.mark.equal("rel").ifElse(
                                () => some(<Text>Go/no-go review.</Text>),
                                () => noBody))),
                    event: (_$3, ev) => ev.event.equal("m5").ifElse(
                        () => some(<Text>Load 41 · 8 pallets</Text>),
                        () => noBody),
                    chip: (_$3, ev) => ev.chip.equal("s3").ifElse(
                        () => some(<Text>Overtime proposal.</Text>),
                        () => noBody),
                    cell: (_$3, ev) => East.equal(ev.row, quality).ifElse(
                        () => some(<Text>Quality held above 92 all quarter.</Text>),
                        () => noBody),
                }, _$3 => noBody);
            }));
            const hover = $.const(East.function([Plan.Types.ElementRef], OptionType(UIComponentType), ($2, ref) => {
                const noBody = $2.const(none, OptionType(UIComponentType));
                return ref.match({
                    run: (_$3, ev) => ev.run.equal("j4591").ifElse(
                        () => some(<Text>Waiting on proof 4 — 2.6× median dwell.</Text>),
                        () => noBody),
                    event: (_$3, ev) => ev.event.equal("m3").ifElse(
                        () => some(<Text>Urgent — overtime window</Text>),
                        () => noBody),
                }, _$3 => noBody);
            }));
            // Behavior props — bound once so memoized renderers keep identity.
            const onRow = $.const(East.function([Plan.Types.RowId], NullType, (_$2, _id) => null));
            // ONE element callback (#824) — a run, tile, mark, chip, cell or
            // link ribbon, by the same ref the popover resolver receives.
            const onElementClick = $.const(East.function([Plan.Types.ElementRef], NullType, (_$2, _ref) => null));
            const onGroupToggle = $.const(East.function([Plan.Types.GroupToggleEvent], NullType, (_$2, _e) => null));
            const onGrainChange = $.const(East.function([Plan.Types.Grain], NullType, (_$2, _g) => null));

            // ── The bound ui state, held by the host ───────────────────
            // The canvas's selection, the rows folded or opened against what
            // they declare, the expanded charts, and a row to bring into view
            // — in `State.bind` at `Plan.Types.UiState`, seeded by
            // `Plan.uiState(…)`. The canvas reads it and writes the user's
            // actions back; the host's controls write it too. Every row is
            // named by its id: a hall is `Plan.ref("halls", hall)`, a press
            // `Plan.ref("presses", hall, press)`. Hall 3 starts folded.
            const ui = $.let(State.bind([Plan.Types.UiState], "ex.plan.target.ui",
                Plan.uiState({ collapsed: [Plan.ref("halls", "Hall 3")] })));
            const now = $.let(ui.read());
            const hallIds = $.let(halls.toArray((_$2, _g, hall) => Plan.ref("halls", hall)));
            const fleet = $.let(raw.filter((_$2, r) => r.unwrap().kind.hasTag("press").and(() => r.unwrap().hall.hasTag("some"))));
            const kpi = $.const(Plan.ref("ontime", "ontime"));
            // Bring a press into view: select it, and REQUEST its focus — the
            // canvas opens its hall if it is folded, scrolls to it, and clears
            // the request once it has.
            const goTo = $.const(East.function([StringType], NullType, ($2, key) => {
                const s = $2.let(ui.read());
                const id = $2.let(Plan.ref("presses", fleet.get(key).unwrap().hall.unwrap("some"), key));
                $2(ui.write(East.value({
                    selected: some(id), collapsed: s.collapsed, expanded: s.expanded, charts: s.charts, focus: some(id),
                }, Plan.Types.UiState)));
            }));
            const foldAll = $.const(East.function([], NullType, ($2) => {
                const s = $2.let(ui.read());
                $2(ui.write(East.value({
                    selected: s.selected, collapsed: hallIds, expanded: [], charts: s.charts, focus: s.focus,
                }, Plan.Types.UiState)));
            }));
            const openAll = $.const(East.function([], NullType, ($2) => {
                const s = $2.let(ui.read());
                $2(ui.write(East.value({
                    selected: s.selected, collapsed: [], expanded: hallIds, charts: s.charts, focus: s.focus,
                }, Plan.Types.UiState)));
            }));
            const noCharts = $.const([], ArrayType(Plan.Types.RowId));
            const kpiChart = $.const([kpi], ArrayType(Plan.Types.RowId));
            const chart = $.const(East.function([], NullType, ($2) => {
                const s = $2.let(ui.read());
                const charts = $2.let(s.charts.size().greater(0n).ifElse(() => noCharts, () => kpiChart));
                $2(ui.write(East.value({
                    selected: s.selected, collapsed: s.collapsed, expanded: s.expanded, charts, focus: s.focus,
                }, Plan.Types.UiState)));
            }));
            // The picker's presses are the source's own keys.
            const keys = $.let(fleet.toArray((_$2, _r, k) => k));
            const picked = $.let(now.selected.match({
                some: (_$2, id) => East.print(id),
                none: (_$2) => "nothing",
            }), StringType);
            return (
                <VStack gap="2" align="stretch">
                    <HStack gap="2">
                        <Select value="H3-P22" onChange={goTo} size="sm"
                            items={keys.map((_$2, k) => Select.Item(k, East.str`Go to ${k}`))} />
                        <Button size="xs" onClick={foldAll}>Fold halls</Button>
                        <Button size="xs" onClick={openAll}>Open halls</Button>
                        <Button size="xs" onClick={chart}>On-time chart</Button>
                    </HStack>
                    {/* A bounded host: the Plan fills it, and the canvas
                        scrolls its own rows in main. */}
                    <Box height="720px">
                        <Plan
                            id="target"
                            slice={{ slice }}
                            axis={axis}
                            // The link graph (R1) — the edges cover the routing
                            // permutations: forward, a same-row seam feed,
                            // loopbacks, a rising loop and a landing past the
                            // window; then the W31 transfer between two presses,
                            // its `text` the author's way of saying it. Each moves
                            // a QUANTITY (#824): its value weighs the ribbon and its
                            // caption prints on it. Hover a linked row for its
                            // links-focus control.
                            links={[
                                Plan.link({ key: "l1", from: Plan.ref("flavours", "H1-P07"), fromRun: "run", to: Plan.ref("detail", "H1-P09"), toRun: "a", quantity: Plan.quantity(24, { unit: "k sheets" }) }),
                                Plan.link({ key: "l2", from: Plan.ref("detail", "H1-P09"), fromRun: "a", to: Plan.ref("detail", "H1-P09"), toRun: "b", quantity: Plan.quantity(40, { unit: "k sheets" }) }),
                                Plan.link({ key: "l3", from: Plan.ref("detail", "H1-P09"), fromRun: "b", to: Plan.ref("rollup", "Contract A", "H1-P03"), toRun: "j4663", quantity: Plan.quantity(88, { unit: "k sheets" }) }),
                                Plan.link({ key: "l4", from: Plan.ref("rollup", "Contract A", "H1-P03"), fromRun: "j4642", to: Plan.ref("rollup", "Contract A", "H2-P11"), toRun: "j4723", quantity: Plan.quantity(32, { unit: "k sheets" }) }),
                                Plan.link({ key: "l5", from: Plan.ref("rollup", "Contract A", "H2-P11"), fromRun: "j4723", to: Plan.ref("detail", "H1-P09"), toRun: "b", quantity: Plan.quantity(18, { unit: "k sheets" }) }),
                                Plan.link({ key: "l6", from: Plan.ref("detail", "H1-P09"), fromRun: "b", to: Plan.ref("delivery", "dlv"), toRun: "d1", quantity: Plan.quantity(91, { unit: "k sheets" }) }),
                                Plan.link({
                                    key: "t-w31",
                                    from: Plan.ref("presses", "Hall 1", "H1-P03"), fromRun: "j4642",
                                    to: Plan.ref("presses", "Hall 1", "H1-P04"), toRun: "proof",
                                    quantity: Plan.quantity(24, { unit: "k sheets", text: "−24 k sheets" }),
                                }),
                            ]}
                            data={rows}
                            // The series are PICKED, since the library lists the Series tab: it lists every one
                            // by title, subtitle and kind, each with its eye — the finishers' three views each
                            // alone — and the canvas shows those switched on, in this order. Which are off is the
                            // viewer's own state, kept under the Plan's id; Programs starts off.
                            series={all}
                            hidden={["programs"]}
                            // The series, and the deliveries in the window: the
                            // tab follows the rail's `deliveries` source.
                            library={[
                                Plan.library.series(),
                                Plan.library.tab(deliveries.read(), {
                                    name: "Deliveries", icon: "truck",
                                    label: d => East.str`Delivery ${d.key}`,
                                    meta: d => some(East.str`${d.hall} · ${d.risk}`),
                                    group: d => d.hall,
                                    source: "deliveries",
                                }),
                            ]}
                            ui={ui}
                            expandRender={expandRender}
                            expandGutter={expandGutter}
                            popover={popover}
                            hover={hover}
                            onSelect={onRow}
                            onElementClick={onElementClick}
                            onGroupToggle={onGroupToggle}
                            onGrainChange={onGrainChange}
                            footer={[
                                { text: "512 RESOURCES · 12 GROUPS · 3 IN VIEW" },
                                { text: "318 OBSERVED · 966 PLANNED" },
                                { text: "3 EXCEPTIONS", tone: "warning" },
                                { text: "RUN 412 · W27–W38", end: true },
                            ]}
                            style={{ height: "fill" }}
                        />
                    </Box>
                    <Text.MonoLabel>{East.str`SELECTED · ${picked} · ${East.print(now.collapsed.size())} FOLDED · ${East.print(now.expanded.size())} OPENED`}</Text.MonoLabel>
                </VStack>
            );
        }}</Reactive>);
    }),
    inputs: [],
});

// ============================================================================
// planVariants — THE Plan configurator (#571): axis presets × style sweeps
// ============================================================================

/** A press job, under its id — its label already composed. */
export const VariantsJob = StructType({
    label: StringType,
    start: DateTimeType, end: DateTimeType, state: EventStateType,
});
/** A van drop, under its id. */
export const VariantsAlloc = StructType({ at: DateTimeType, state: EventStateType });
/** A crew shift, under its id — its label already composed. */
export const VariantsShift = StructType({
    from: DateTimeType, to: DateTimeType, label: StringType, state: EventStateType,
});
/** A milestone or an exception on a stream, under its id. */
export const VariantsMark = StructType({ at: DateTimeType, kind: Plan.Types.EventMarkKind, label: OptionType(StringType) });
/**
 * ONE flat source: `series` names the series that claims the row, and every
 * collection a row's kind does not read stays empty. The collections are Dicts
 * each series reads by name (#1436): the things people drag by their ids, and
 * a reading a fortnight keyed by its week.
 */
export const VariantsOpsRow = StructType({
    series: StringType, label: StringType,
    sub: OptionType(StringType),
    jobs: DictType(StringType, VariantsJob),
    util: DictType(DateTimeType, FloatType),
    load: DictType(DateTimeType, FloatType),
    allocs: DictType(StringType, VariantsAlloc),
    act: DictType(DateTimeType, FloatType),
    plan: DictType(DateTimeType, FloatType),
    shifts: DictType(StringType, VariantsShift),
    marks: DictType(StringType, VariantsMark),
});

/** Every collection a row holds, empty: a row names the few it fills. */
const VARIANTS_EMPTY = {
    jobs: new Map(), util: new Map(), load: new Map(), allocs: new Map(), act: new Map(), plan: new Map(), shifts: new Map(), marks: new Map(),
};

/** A reading a fortnight from W27 (Monday 29 June 2026), each keyed by its week's instant. */
const fortnightsFromW27 = (readings: number[]): SortedMap<Date, number> => atInstants(readings.map((v, i) => [new Date(Date.UTC(2026, 5, 29 + 14 * i)), v]));

/**
 * Every row kind on purpose: the density sweep re-rhythms them all at once —
 * compact tightens the shared row and the bars in it, while a two-line gutter
 * keeps its floor and a stacked table a line per position — and the gutter
 * sweep re-widths every label. The readings are fortnightly from W27.
 */
export const planVariantsOps = e3.input("plan_variants_ops", DictType(StringType, VariantsOpsRow), variant("value", new Map([
    ["util", { ...VARIANTS_EMPTY, series: "util", label: "Util %", sub: none, util: fortnightsFromW27([46.0, 58.0, 66.0, 72.0, 84.0, 96.0]) }],
    ["p03", { ...VARIANTS_EMPTY, series: "press", label: "H1-P03", sub: some("Hall 1"),
      jobs: new Map([
          ["j4642", { label: "RUN · J-4642", start: new Date("2026-07-06T00:00:00Z"), end: new Date("2026-07-27T00:00:00Z"), state: variant("in-progress", null) }],
          ["j4663", { label: "RUN · J-4663", start: new Date("2026-08-03T00:00:00Z"), end: new Date("2026-08-24T00:00:00Z"), state: variant("proposed", variant("recommended", null)) }],
      ]) }],
    ["p04", { ...VARIANTS_EMPTY, series: "press", label: "H1-P04", sub: none,
      jobs: new Map([
          ["j4624", { label: "RUN · J-4624", start: new Date("2026-06-29T00:00:00Z"), end: new Date("2026-07-20T00:00:00Z"), state: variant("actual", null) }],
      ]) }],
    ["load", { ...VARIANTS_EMPTY, series: "load", label: "H2 load", sub: some("%/wk"), load: fortnightsFromW27([46.0, 58.0, 66.0, 72.0, 84.0, 96.0]) }],
    ["van1", { ...VARIANTS_EMPTY, series: "van", label: "Van 1", sub: none,
      allocs: new Map([
          ["a1", { at: new Date("2026-07-06T00:00:00Z"), state: variant("confirmed", null) }],
          ["a2", { at: new Date("2026-07-27T00:00:00Z"), state: variant("proposed", variant("recommended", null)) }],
          ["a3", { at: new Date("2026-08-10T00:00:00Z"), state: variant("confirmed", null) }],
      ]) }],
    // Delivered sheets and their signed Δ against plan — the table row's
    // two positions.
    ["desp", { ...VARIANTS_EMPTY, series: "desp", label: "Delivered · k", sub: none,
      act: fortnightsFromW27([69.0, 87.0, 99.0, 108.0, 126.0, 144.0]),
      plan: fortnightsFromW27([-24.0, -12.0, -4.0, 2.0, 14.0, 26.0]) }],
    ["crewA", { ...VARIANTS_EMPTY, series: "crew", label: "Crew A", sub: none,
      shifts: new Map([
          ["s1", { from: new Date("2026-06-29T00:00:00Z"), to: new Date("2026-07-13T00:00:00Z"), label: "80h", state: variant("confirmed", null) }],
          ["s2", { from: new Date("2026-07-27T00:00:00Z"), to: new Date("2026-08-10T00:00:00Z"), label: "+64h", state: variant("proposed", variant("recommended", null)) }],
      ]) }],
    ["ms", { ...VARIANTS_EMPTY, series: "ms", label: "Milestones", sub: none,
      marks: new Map([
          ["k", { at: new Date("2026-07-13T00:00:00Z"), kind: variant("milestone", null), label: some("KICKOFF") }],
          ["a", { at: new Date("2026-08-17T00:00:00Z"), kind: variant("exception", null), label: some("AUDIT") }],
      ]) }],
    ["p11", { ...VARIANTS_EMPTY, series: "gpress", label: "H3-P11", sub: none,
      jobs: new Map([
          ["j4903", { label: "RUN · J-4903", start: new Date("2026-07-13T00:00:00Z"), end: new Date("2026-08-10T00:00:00Z"), state: variant("confirmed", null) }],
      ]) }],
])));

/**
 * THE Plan configurator — the slot-2 variant-space surface the retired Gantt /
 * Planner configurators held (#571). ONE live canvas; every axis feeds it as
 * an expression. The window presets are whole `Plan.axis` VALUES riding a
 * typed preset struct: the ops week window, the year roadmap at month
 * resolution, and the 14-day sprint at day resolution with `ddd DD` labels
 * (the #309 pinned-day-columns contract the Planner's `day` preset and the
 * AlignedStack date-axis panel guarded). The style sweeps ride `style` —
 * density rhythm and gutter width — over a canvas holding every row kind, so
 * one click re-rhythms them all; every callback (select / element click /
 * group toggle / grain change) logs to the aside, the retired configurators'
 * pattern. The canvas reads a source bound from e3; the configurator's axes
 * are the viewer's own state. Fill sizing, and each kind's whole grammar, are
 * `planTargetState`'s — the measure rows' `planMeasures`'.
 */
export const planVariants = example({
    keywords: [
        "Plan", "configurator", "Configurator", "variants", "preset", "axis", "window",
        "resolution", "month", "week", "day", "roadmap", "sprint", "ops", "format",
        "ddd", "#309", "density", "condensed", "compact", "comfortable", "gutterWidth",
        "gutter", "style", "onSelect", "onElementClick", "ElementRef", "onGroupToggle", "onGrainChange",
        "callback", "aside", "Reactive", "State", "SegmentGroup", "Select", "getTag",
        "every row kind", "span", "chart", "expandable", "heat", "buckets", "table",
        "tableSeries", "vertical", "cards", "events", "group", "section", "row id", "print",
        "Data.bind", "bound", "e3.input",
    ],
    description: "Plan configurator — axis window presets (ops week / year roadmap / 14-day sprint) with density and gutter-width sweeps over every row kind on one live canvas bound from e3; every callback logs to the aside",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            // The source, bound from e3 — every row kind, one flat dataset.
            const ops = $.let(Data.bind(planVariantsOps));
            // Monday of ISO week n, 2026 — the ops window is W27–W38
            // (half-open at W39), now = W31; the roadmap preset walks the
            // whole ISO year and the sprint preset a 14-day slice of it.
            const week = $.const(East.function([IntegerType], DateTimeType, ($, n) => {
                const w1 = $.const(new Date("2025-12-29T00:00:00Z"), DateTimeType);
                return w1.addWeeks(n.subtract(1n));
            }));
            const series = $.const([
                // The spark's gutter opens it to the expanded chart, at any density.
                Plan.series.chart(VariantsOpsRow, {
                    key: "util", title: "Utilisation",
                    match: r => r.series.equal("util"),
                    label: r => r.label, id: true, height: "spark", expandable: true,
                    layers: [Plan.line(Plan.values("util", (pct) => ({ y: pct })))],
                }),
                Plan.series.span(VariantsOpsRow, {
                    key: "press", title: "Press jobs",
                    match: r => r.series.equal("press"),
                    label: r => r.label, id: true, sub: r => r.sub,
                    runs: Plan.items("jobs", { from: "start", to: "end" }, (job) => ({ label: job.label, state: job.state })),
                }),
                Plan.series.heat(VariantsOpsRow, {
                    key: "load", title: "Hall load",
                    match: r => r.series.equal("load"),
                    label: r => r.label, sub: r => r.sub,
                    cells: Plan.heatCells(Plan.values("load", (pct) => ({ value: pct, label: some(East.Float.printFixed(pct, 0n)) })), { min: 0, max: 100 }),
                }),
                Plan.series.buckets(VariantsOpsRow, {
                    key: "van", title: "Van drops",
                    match: r => r.series.equal("van"),
                    label: r => r.label,
                    events: Plan.items("allocs", { at: "at" }, (alloc) => ({ state: alloc.state })),
                }),
                // The positions STACKED — the row grows a line per position.
                Plan.series.table(VariantsOpsRow, {
                    key: "desp", title: "Deliveries",
                    match: r => r.series.equal("desp"),
                    label: r => r.label, split: "vertical",
                    series: [
                        Plan.tableSeries({ strong: true, cells: Plan.tableCells(Plan.values("act", (n) => ({ value: n }))) }),
                        Plan.tableSeries({
                            tone: "muted",
                            format: Format.Number({ maximumFractionDigits: 0n, signDisplay: "always" }),
                            cells: Plan.tableCells(Plan.values("plan", (n) => ({ value: n }))),
                        }),
                    ],
                    format: Format.Number({ maximumFractionDigits: 0n }),
                }),
                Plan.series.cards(VariantsOpsRow, {
                    key: "crew", title: "Crew shifts",
                    match: r => r.series.equal("crew"),
                    label: r => r.label,
                    chips: Plan.items("shifts", { from: "from", to: "to" }, (shift) => ({ label: shift.label, state: shift.state })),
                }),
                Plan.series.events(VariantsOpsRow, {
                    key: "ms", title: "Milestones",
                    match: r => r.series.equal("ms"),
                    label: r => r.label, id: true,
                    marks: Plan.items("marks", { at: "at" }, (mark) => ({ kind: mark.kind, label: mark.label })),
                }),
                // A section header, so the group-toggle callback has something to fire on.
                Plan.series.section(VariantsOpsRow, { key: "hall3", title: "Hall 3", meta: "1 row" }, [
                    Plan.series.span(VariantsOpsRow, {
                        key: "gpress", title: "Grouped jobs",
                        match: r => r.series.equal("gpress"),
                        label: r => r.label, id: true,
                        runs: Plan.items("jobs", { from: "start", to: "end" }, (job) => ({ label: job.label, state: job.state })),
                    }),
                ]),
            ], ArrayType(Plan.Types.Series(VariantsOpsRow)));
            // Every preset is DATA — a whole axis value in a typed struct, so
            // switching presets swaps window, resolution, format and now
            // through ONE expression-fed prop.
            const presets = $.const([
                { key: "ops", axis: Plan.axis({
                    window: { min: week(27n), max: week(39n) },
                    resolution: "week", resolutions: ["month", "week", "day"], now: week(31n),
                }) },
                { key: "roadmap", axis: Plan.axis({
                    window: { min: week(1n), max: week(53n) },
                    resolution: "month", format: "MMM", now: week(31n),
                }) },
                { key: "sprint", axis: Plan.axis({
                    window: { min: week(30n), max: week(32n) },
                    resolution: "day", format: "ddd DD", now: week(31n),
                }) },
            ], ArrayType(StructType({ key: StringType, axis: Plan.Types.Axis })));
            const presetKeys = $.const(["ops", "roadmap", "sprint"], ArrayType(StringType));
            const densities = $.const([
                variant("condensed", null), variant("compact", null), variant("comfortable", null),
            ], ArrayType(Style.Types.Density));
            const gutters = $.const(["168px", "200px", "240px"], ArrayType(StringType));

            const presetBind = $.let(State.bind([StringType], "plan_variants_preset", "ops"));
            const densityBind = $.let(State.bind([StringType], "plan_variants_density", "compact"));
            const gutterBind = $.let(State.bind([StringType], "plan_variants_gutter", "168px"));
            const lastEventBind = $.let(State.bind([StringType], "plan_variants_last_event", ""));
            const pKey = $.let(presetBind.read());
            const dKey = $.let(densityBind.read());
            const gKey = $.let(gutterBind.read());
            const lastEvent = $.let(lastEventBind.read());
            const onPreset = $.const(East.function([StringType], NullType, ($, next) => { $(presetBind.write(next)); }));
            const onDensity = $.const(East.function([StringType], NullType, ($, next) => { $(densityBind.write(next)); }));
            const onGutter = $.const(East.function([StringType], NullType, ($, next) => { $(gutterBind.write(next)); }));

            // The interactive surface — every callback writes the aside line,
            // naming the row by its id (the series that made it and the path
            // of keys to it) in its `.east` text.
            const onSelect = $.const(East.function([Plan.Types.RowId], NullType, ($, id) => {
                $(lastEventBind.write(East.str`onSelect · ${East.print(id)}`));
            }));
            // ONE callback for every element (#824) — the ref's arm says which
            // kind was clicked, and each arm names its row and element.
            const onElementClick = $.const(East.function([Plan.Types.ElementRef], NullType, ($, ref) => {
                $(lastEventBind.write(East.str`onElementClick · ${ref.getTag()} · ${East.print(ref)}`));
            }));
            const onGroupToggle = $.const(East.function([Plan.Types.GroupToggleEvent], NullType, ($, ev) => {
                const state = $.let(ev.expanded.ifElse(() => "expanded", () => "collapsed"), StringType);
                $(lastEventBind.write(East.str`onGroupToggle · ${East.print(ev.row)} → ${state}`));
            }));
            const onGrainChange = $.const(East.function([Plan.Types.Grain], NullType, ($, grain) => {
                $(lastEventBind.write(East.str`onGrainChange · ${grain.getTag()}`));
            }));

            const sel = $.let(presets.filter((_$, o) => o.key.equal(pKey)).get(0n, _$ => presets.get(0n)));
            const densitySel = $.let(densities.filter((_$, v) => v.getTag().equal(dKey)).get(0n));
            return (
                <Configurator
                    controls={[
                        Configurator.Control("Preset", pKey,
                            <Select value={pKey} onChange={onPreset} size="sm"
                                items={presetKeys.map((_$, s) => Select.Item(s, s))} />),
                        Configurator.Control("Density", dKey,
                            <SegmentGroup value={dKey} onChange={onDensity} size="sm"
                                items={densities.map((_$, v) => SegmentGroup.Item(v.getTag(), <Text>{v.getTag().upperCase()}</Text>))} />),
                        Configurator.Control("Gutter", gKey,
                            <SegmentGroup value={gKey} onChange={onGutter} size="sm"
                                items={gutters.map((_$, g) => SegmentGroup.Item(g, <Text>{g}</Text>))} />),
                    ]}
                    preview={
                        <Plan
                            axis={sel.axis}
                            data={ops}
                            series={series}
                            onSelect={onSelect}
                            onElementClick={onElementClick}
                            onGroupToggle={onGroupToggle}
                            onGrainChange={onGrainChange}
                            style={{ density: densitySel, gutterWidth: gKey }}
                        />
                    }
                    live
                    aside={{
                        label: "Events · Reactive",
                        body: (
                            <Badge colorPalette="brand" variant="outline">
                                {East.equal(lastEvent.length(), 0n).ifElse(_$ => "Interact with the canvas", _$ => lastEvent)}
                            </Badge>
                        ),
                    }}
                    spec={[
                        Configurator.Spec("Resolution", sel.axis.unwrap("time").mode.unwrap("resolution").resolution.getTag()),
                        Configurator.Spec("Rows", East.print(ops.read().size())),
                    ]}
                />
            );
        }}</Reactive>
    )),
    inputs: [],
});

// ============================================================================
// planMeasures — measure rows over weekly readings, folded to the resolution
// the slice states (#824)
// ============================================================================

/** A band's bounds at a week: its low and high edges. */
export const MeasureBand = StructType({ lo: FloatType, hi: FloatType });

/**
 * A measure — its values a week apiece, each keyed by its week's instant (#1436),
 * each collection read by name: `readings`, the cells a heat or table row
 * draws, a week reading none its no-data cell; `second`, the position a table
 * row pairs with them (a Δ against plan, what left); `points`, the readings a
 * chart row draws, and `paired`, the series it pairs with them (the stacked
 * columns' second hall, the dual chart's on-time line); `band`, a band's
 * bounds; and `segments`, a finishing line's capacity compositions. A measure
 * nests (`children`): a hall holds its presses, a top its contracts, a contract
 * its orders — the hierarchy is the data's own (#822), to whatever depth it has.
 */
export const Measure = RecursiveType((self) => StructType({
    series: StringType, label: StringType,
    sub: OptionType(StringType), value: OptionType(StringType),
    readings: DictType(DateTimeType, OptionType(FloatType)),
    second: DictType(DateTimeType, OptionType(FloatType)),
    points: DictType(DateTimeType, FloatType),
    paired: DictType(DateTimeType, FloatType),
    band: DictType(DateTimeType, MeasureBand),
    segments: DictType(DateTimeType, ArrayType(Plan.Types.Segment)),
    children: DictType(StringType, self),
}));

/** Every collection a measure holds, empty: a measure names the few it fills. */
const MEASURE_EMPTY = {
    readings: new Map(), second: new Map(), points: new Map(), paired: new Map(), band: new Map(), segments: new Map(), children: new Map(),
};

/** A value a week from W23 (Monday 1 June 2026), each keyed by its week's instant. */
const fromW23 = <V,>(weekly: V[]): SortedMap<Date, V> => atInstants(weekly.map((v, i) => [new Date(Date.UTC(2026, 5, 1 + 7 * i)), v]));

/** On-time %, a week apiece from W23: July's weeks run under the 92 breach. */
const MEASURE_ON_TIME = [96.1, 96.4, 96.8, 97.0, 96.2, 91.0, 89.4, 88.9, 90.6, 93.8, 94.0, 94.2];

/** Sheets printed, thousands a week — Hall 1's, then Hall 2's. */
const MEASURE_PRINTED_H1 = [28.0, 34.0, 40.0, 29.0, 35.0, 41.0, 30.0, 36.0, 42.0, 31.0, 37.0, 43.0];
const MEASURE_PRINTED_H2 = [14.0, 19.0, 24.0, 16.0, 21.0, 26.0, 18.0, 23.0, 15.0, 20.0, 25.0, 17.0];

/** An order's delivered sheets, thousands a week — the week of 3 August none. */
const MEASURE_ACT = [some(40.0), some(47.0), some(54.0), some(61.0), some(68.0), some(75.0), some(82.0), some(89.0), some(96.0), none, some(110.0), some(117.0)];

/** The Δ against plan beside them — some weeks none. */
const MEASURE_DELTA = [some(-8.0), some(-6.5), some(-5.0), none, some(-2.0), some(-0.5), some(1.0), none, some(4.0), some(5.5), some(7.0), none];

/** What left as the sheets came in. */
const MEASURE_OUT = [some(-12.0), some(-15.0), some(-18.0), some(-21.0), some(-24.0), some(-27.0), some(-30.0), some(-33.0), some(-36.0), some(-39.0), some(-42.0), some(-45.0)];

/** A measure's value. */
type MeasureValue = ValueTypeOf<typeof Measure>;

/** An order: its delivered sheets, and the position beside them. */
const order = (series: string, label: string, second: (typeof MEASURE_DELTA)[number][] = []): MeasureValue =>
    ({ ...MEASURE_EMPTY, series, label, sub: none, value: none, readings: fromW23(MEASURE_ACT), second: fromW23(second) });

/** A parent measure: no readings of its own, its children's subtotal. */
const parent = (series: string, label: string, children: [string, MeasureValue][]): MeasureValue =>
    ({ ...MEASURE_EMPTY, series, label, sub: none, value: none, children: new Map(children) });

/**
 * Twelve weeks of every measure, W23–W34 — from the first Monday of June, so
 * the first month's column starts with the first week; the weeks after now
 * (W27) read ahead.
 */
export const planMeasureReadings = e3.input("plan_measure_readings", DictType(StringType, Measure), variant("value", new Map<string, MeasureValue>([
    // ── Output ──
    ["spark", { ...MEASURE_EMPTY, series: "spark", label: "On-time", sub: none, value: some("94.2%"), points: fromW23(MEASURE_ON_TIME) }],
    // A running total: each week the sheets printed so far.
    ["cum", { ...MEASURE_EMPTY, series: "cum", label: "Cumulative · k", sub: none, value: some("194 k sheets"),
      points: fromW23([40.0, 54.0, 68.0, 82.0, 96.0, 110.0, 124.0, 138.0, 152.0, 166.0, 180.0, 194.0]) }],
    ["stacked", { ...MEASURE_EMPTY, series: "stacked", label: "Printed · k", sub: some("k/wk"), value: none,
      points: fromW23(MEASURE_PRINTED_H1), paired: fromW23(MEASURE_PRINTED_H2) }],
    ["ppm", { ...MEASURE_EMPTY, series: "ppm", label: "Defects · ppm", sub: none, value: some("161"),
      points: fromW23([120.0, 157.0, 134.0, 171.0, 148.0, 125.0, 162.0, 139.0, 176.0, 153.0, 130.0, 167.0]) }],
    ["refs", { ...MEASURE_EMPTY, series: "refs", label: "On-time + refs", sub: none, value: none, points: fromW23(MEASURE_ON_TIME) }],
    // Output columns on the left axis; the on-time line and its ±3 band on the right.
    ["dual", { ...MEASURE_EMPTY, series: "dual", label: "Out + on-time", sub: none, value: none,
      points: fromW23(MEASURE_PRINTED_H1), paired: fromW23(MEASURE_ON_TIME),
      band: fromW23([
          { lo: 93.1, hi: 99.1 }, { lo: 93.4, hi: 99.4 }, { lo: 93.8, hi: 99.8 }, { lo: 94.0, hi: 100.0 }, { lo: 93.2, hi: 99.2 }, { lo: 88.0, hi: 94.0 },
          { lo: 86.4, hi: 92.4 }, { lo: 85.9, hi: 91.9 }, { lo: 87.6, hi: 93.6 }, { lo: 90.8, hi: 96.8 }, { lo: 91.0, hi: 97.0 }, { lo: 91.2, hi: 97.2 },
      ]) }],
    // ── Load ──
    // A hall with no readings of its own: its row is its presses' per-bucket
    // mean. H1-P03 read nothing in the week of 29 June; H1-P04 nothing in
    // August, which folds to a month with no data.
    ["hall1", parent("depth", "Hall 1", [
        ["p03h", { ...MEASURE_EMPTY, series: "depth", label: "H1-P03", sub: none, value: none,
          readings: fromW23([some(46.0), some(52.0), some(58.0), some(61.0), none, some(72.0), some(78.0), some(84.0), some(90.0), some(96.0), some(98.0), some(92.0)]) }],
        ["p04h", { ...MEASURE_EMPTY, series: "depth", label: "H1-P04", sub: none, value: none,
          readings: fromW23([some(44.0), some(50.0), some(55.0), some(60.0), some(63.0), some(70.0), some(74.0), some(80.0), some(86.0), none, none, none]) }],
    ])],
    ["peak", { ...MEASURE_EMPTY, series: "peak", label: "Hall 2 peak %", sub: none, value: none,
      readings: fromW23([some(45.0), some(62.0), some(79.0), some(46.0), some(63.0), some(80.0), some(47.0), some(64.0), some(81.0), some(48.0), some(65.0), some(82.0)]) }],
    // Crew A's booked fraction of its hours, a week apiece.
    ["booked", { ...MEASURE_EMPTY, series: "booked", label: "Crew A", sub: some("booked h"), value: none,
      points: fromW23([0.9, 0.84, 0.79, 0.74, 0.68, 0.62, 0.57, 0.52, 0.46, 0.41, 0.35, 0.3]) }],
    // ── Finishing ──
    // Capacity compositions — plain `{ fill, weight, label }` records, a
    // week's at its week. June's and August's are their month's only one, so
    // they keep their labels.
    ["finishing", { ...MEASURE_EMPTY, series: "segments", label: "Finishing line", sub: some("capacity"), value: none,
      segments: atInstants([
          [new Date("2026-06-29T00:00:00Z"), [
              { fill: variant("success", null), weight: 60.0, label: some("60%") },
              { fill: variant("warning", null), weight: 25.0, label: some("25%") },
              { fill: variant("slack", null), weight: 15.0, label: none },
          ]],
          [new Date("2026-07-06T00:00:00Z"), [
              { fill: variant("success", null), weight: 70.0, label: some("70%") },
              { fill: variant("slack", null), weight: 30.0, label: none },
          ]],
          [new Date("2026-07-13T00:00:00Z"), [
              { fill: variant("danger", null), weight: 40.0, label: some("40%") },
              { fill: variant("free", null), weight: 60.0, label: none },
          ]],
          [new Date("2026-08-10T00:00:00Z"), [
              { fill: variant("success", null), weight: 55.0, label: some("55%") },
              { fill: variant("warning", null), weight: 30.0, label: some("30%") },
              { fill: variant("slack", null), weight: 15.0, label: none },
          ]],
      ]) }],
    // ── Deliveries ──
    // Two levels of nesting — a top holds its contracts, a contract its
    // orders; every level with no readings of its own is a subtotal.
    ["deliveries", parent("orders", "Deliveries", [
        ["contract-a", parent("orders", "Contract A", [["j6188", order("orders", "J-6188")], ["j6204", order("orders", "J-6204")]])],
        ["contract-b", parent("orders", "Contract B", [["j6219", order("orders", "J-6219")]])],
    ])],
    ["reprints", parent("orders", "Reprints", [
        ["contract-b", parent("orders", "Contract B", [["rp-0031", order("orders", "RP-0031")]])],
    ])],
    // Footer emphasis, a negative and the em-dash: July read nothing at all.
    ["net", { ...MEASURE_EMPTY, series: "net", label: "Net flow", sub: none, value: none,
      readings: fromW23([some(22.0), some(-26.0), some(8.0), some(-4.0), some(12.0), none, none, none, none, some(-30.0), some(12.0), some(6.0)]) }],
    // Multi-value rows — the actuals and the Δ per row. The SPLIT (how the
    // positions sit against each other) and the GUTTER (one line or two) are
    // independent choices, so all four combinations are here: the pair that
    // reads well depends on the numbers, not on the split.
    ["actplan", { ...order("actplan", "Act · Δ plan", MEASURE_DELTA), sub: some("k/wk") }],
    ["inout", order("inout", "In / out", MEASURE_OUT)],
    // Horizontal, on a ONE-line gutter — the pair reads as a single fact
    // ("booked beside free"), so a sub label would only repeat it.
    ["sidebyside", order("sidebyside", "Booked · free", MEASURE_OUT)],
    // Vertical, on a TWO-line gutter — the stack needs the unit spelled out,
    // because the positions are the same measure at two times.
    ["overunder", { ...order("overunder", "Act / plan", MEASURE_DELTA), sub: some("k/wk") }],
    // NESTED and multi-value: the subtotal parent mirrors its members, an act
    // subtotal beside a Δ subtotal.
    ["lots", parent("lot", "Lots", [["lt-1", order("lot", "LT-2201", MEASURE_DELTA)], ["lt-2", order("lot", "LT-2202", MEASURE_DELTA)]])],
    // The same, STACKED: members and their subtotal both put the two positions
    // on their own lines, so the parent has to grow too.
    ["stacks", parent("stack", "Stacks", [["st-1", order("stack", "ST-3301", MEASURE_OUT)], ["st-2", order("stack", "ST-3302", MEASURE_OUT)]])],
    // A balance: the paper in stock, thousands of sheets, each week's close.
    ["stock", { ...MEASURE_EMPTY, series: "stock", label: "Paper stock · k", sub: none, value: none,
      readings: fromW23([some(420.0), some(398.0), some(376.0), some(354.0), some(332.0), some(310.0), some(288.0), some(266.0), some(244.0), some(222.0), some(200.0), some(178.0)]) }],
])));

/** A week the readings cover: its first instant, and its name. */
export const MeasureWeek = StructType({ week: DateTimeType, label: StringType });

/**
 * The twelve weeks the readings cover, W23–W34 — a record of their own, which
 * the library's Weeks tab lists, the rail's `weeks` source holding the
 * canvas's window in its range (#1344).
 */
export const planMeasureWeeks = e3.record("plan_measure_weeks", DictType(StringType, MeasureWeek), {
    initial: new Map([
        ["W23", { week: new Date("2026-06-01T00:00:00Z"), label: "W23 · 1 Jun" }],
        ["W24", { week: new Date("2026-06-08T00:00:00Z"), label: "W24 · 8 Jun" }],
        ["W25", { week: new Date("2026-06-15T00:00:00Z"), label: "W25 · 15 Jun" }],
        ["W26", { week: new Date("2026-06-22T00:00:00Z"), label: "W26 · 22 Jun" }],
        ["W27", { week: new Date("2026-06-29T00:00:00Z"), label: "W27 · 29 Jun" }],
        ["W28", { week: new Date("2026-07-06T00:00:00Z"), label: "W28 · 6 Jul" }],
        ["W29", { week: new Date("2026-07-13T00:00:00Z"), label: "W29 · 13 Jul" }],
        ["W30", { week: new Date("2026-07-20T00:00:00Z"), label: "W30 · 20 Jul" }],
        ["W31", { week: new Date("2026-07-27T00:00:00Z"), label: "W31 · 27 Jul" }],
        ["W32", { week: new Date("2026-08-03T00:00:00Z"), label: "W32 · 3 Aug" }],
        ["W33", { week: new Date("2026-08-10T00:00:00Z"), label: "W33 · 10 Aug" }],
        ["W34", { week: new Date("2026-08-17T00:00:00Z"), label: "W34 · 17 Aug" }],
    ]),
    indexes: (index) => ({
        // The weeks by their first instant: what the window narrows them through.
        plan_measure_weeks_by_week: index.on(["week"]),
        // The weeks' totals a month, a quarter and a year (#1732), each week an instant: what the horizon's bars read.
        plan_measure_weeks_month_totals: index.totals({ from: "week", to: "week", tile: "month" }),
        plan_measure_weeks_quarter_totals: index.totals({ from: "week", to: "week", tile: "quarter" }),
        plan_measure_weeks_year_totals: index.totals({ from: "week", to: "week", tile: "year" }),
    }),
});


/**
 * Measure rows — the chart, heat and table grammars over weekly readings, and
 * the temporal fold (#824) that shows them at whatever resolution the slice
 * states. At MONTH, where it opens, every row shows ONE value per month — the
 * fold of its weeks there — where it would stack four or five on top of each
 * other. Each cell builder and chart layer declares its fold, defaulting to
 * what its values mean: a heat level, a weight fraction and a line by `mean`,
 * a table numeral and a column by `sum`. A row overrides it where the meaning
 * differs — peak load by `max`; a running total and a closing stock by
 * `last`; and the dual chart's output columns by `mean`, so its fixed scale
 * holds at every resolution. A bucket with ONE week keeps it as it is, and a
 * month with no reading is no data.
 *
 * - **Chart rows**: a line with its breach (July's mean falls under 92), an
 *   area, two halls' columns on one stack on a two-line gutter, a scatter that
 *   draws every reading, every annotation (`refLine`, `refBand`, `refDot`) at
 *   expanded density, and a fixed-height dual-axis composition — columns
 *   left, a line and its band right, swatches, domains and ticks.
 * - **Heat rows**: colour depth under a hall averaging its presses on its
 *   `scale`, with the no-data hatch — a week, and a whole month, with no
 *   reading — weight bars whose planned tail is pale, and status segments.
 * - **Table rows**: subtotals at every depth of the data's nesting, footer
 *   emphasis with a negative and the em-dash, and multi-value positions —
 *   strong and muted, signed, `rollup` — in every split × gutter combination.
 *
 * The switch is the toolbar's (#1258): the axis declares the resolutions it
 * offers, so the toolbar's segment switches MONTH and WEEK, folding the
 * window's weeks again. The window is one rail's (`Slice.bindRecords`,
 * #1344): its `weeks` source — the weeks the readings cover, a record of
 * their own, which the library's Weeks tab lists — holds it in its range, so
 * the horizon brush moves it across the twelve, and holds the resolution.
 */
export const planMeasures = example({
    keywords: [
        "Plan", "measures", "data", "series", "chart", "layers", "spark", "expanded", "fixed", "refLine",
        "refBand", "refDot", "breach", "stacked", "dual-axis", "swatches", "Area", "Band", "Scatter", "Column",
        "Line", "domain", "tickValues", "heat", "Matrix", "cells", "depth", "aggregate", "mean", "children",
        "nested", "recursive", "RecursiveType", "scale", "warnAt", "heatCells", "weightCells", "segmentCells",
        "segment", "no-data", "hatch", "table", "tableCells", "subtotal", "sum", "format", "emphasis", "footer",
        "em-dash", "neg", "tableSeries", "split", "horizontal", "vertical", "multi-value", "multi-cell", "two-line",
        "strong", "muted", "rollup", "mirror", "position", "fold", "temporal fold", "resolution", "week", "month",
        "rebucket", "bucket", "max", "last", "count", "default", "override", "layer", "Plan.layer", "column",
        "line", "Slice", "Slice.bindRecords", "source", "Data.bindPaged", "indexes", "toolbar", "range", "brush", "section", "match", "gutter",
        "raw", "readings", "Reactive", "Data.bind", "bound", "e3.input", "e3.record", "library", "Plan.library.tab", "horizon", "totals",
        "#824", "#1258", "#1344", "#1732",
    ],
    description: "Measure rows over weekly readings bound from e3, at MONTH to start — chart rows (a line with its breach, an area, stacked columns, a scatter, every annotation, and a fixed dual-axis composition with its band and swatches), heat rows (colour depth under a hall averaging its presses on its scale with the no-data hatch, weight bars with a planned tail, status segments) and table rows (subtotals at every depth, footer emphasis with a negative and the em-dash, multi-value positions in every split × gutter combination); each row folds a month's weeks by what its values mean, or by its override (peak load by max, a running total and the paper stock by last, the dual chart's columns by mean), the toolbar's resolution segment switches MONTH and WEEK, and one Slice.bindRecords rail's weeks source, which the Weeks tab lists, holds the window the horizon brush moves",
    fn: East.function([], UIComponentType, (_$) => {
        return (<Reactive>{$ => {
            const measures = $.let(Data.bind(planMeasureReadings));
            // The weeks the readings cover, which the Weeks tab lists, read whole beside the rail's pages of them.
            const weeks = $.let(Data.bind(planMeasureWeeks));
            // Monday of ISO week n, 2026 — twelve weeks, W23–W34.
            const week = $.const(East.function([IntegerType], DateTimeType, ($, n) => {
                const w1 = $.const(new Date("2025-12-29T00:00:00Z"), DateTimeType);
                return w1.addWeeks(n.subtract(1n));
            }));
            // Each row reads its measure's values BY NAME, each at its week
            // (#1436): a chart's points, heat cells printing their values (a
            // week with none the no-data hatch), booked fractions (the weeks
            // after now the planned, pale tail), and table cells (a week with
            // none the em-dash).
            const printed = (v: ExprType<OptionType<FloatType>>) => v.match({
                some: (_$2, x) => East.value(some(East.Float.printFixed(x, 0n)), OptionType(StringType)),
                none: () => East.value(none, OptionType(StringType)),
            });
            const now = $.const(week(27n));
            const whole = $.const(Format.Number({ maximumFractionDigits: 0n }));
            const signed = $.const(Format.Number({ maximumFractionDigits: 0n, signDisplay: "always" }));
            const series = $.const([
                Plan.series.section(Measure, { key: "output", title: "Output", meta: "5 rows" }, [
                    // A level: the on-time line folds a month's weeks by their
                    // MEAN, a line's default — and July's falls through the
                    // breach. Its caret opens it to a custom 120px
                    // (expandedHeight, default 88).
                    Plan.series.chart(Measure, {
                        key: "spark", title: "On-time",
                        match: r => r.series.equal("spark"),
                        label: r => r.label, id: true,
                        value: r => r.value, status: _r => some(variant("warning", null)),
                        height: "spark", expandable: true, expandedHeight: "120px",
                        layers: [Plan.line(Plan.values("points", (v) => ({ y: v })), { breach: { below: 92 } })],
                    }),
                    // A running total — a month shows where it CLOSED.
                    Plan.series.chart(Measure, {
                        key: "cum", title: "Cumulative",
                        match: r => r.series.equal("cum"),
                        label: r => r.label, id: true, value: r => r.value,
                        layers: [Plan.area(Plan.values("points", (v) => ({ y: v })), { fold: "last" })],
                    }),
                    // Amounts — the two halls' columns piled on one stack, each
                    // named for its hall and so drawn in a series colour of its
                    // own, each month their weeks' SUM, on a two-line gutter
                    // (label over sub).
                    Plan.series.chart(Measure, {
                        key: "stacked", title: "Stacked",
                        match: r => r.series.equal("stacked"),
                        label: r => r.label, id: true, stacked: true, sub: r => r.sub,
                        layers: [
                            Plan.column(Plan.values("points", (v) => ({ y: v })), { label: "Hall 1", stack: "halls" }),
                            Plan.column(Plan.values("paired", (v) => ({ y: v })), { label: "Hall 2", stack: "halls" }),
                        ],
                    }),
                    // A scatter draws every reading, folded or not.
                    Plan.series.chart(Measure, {
                        key: "ppm", title: "Ppm",
                        match: r => r.series.equal("ppm"),
                        label: r => r.label, id: true, value: r => r.value,
                        layers: [Plan.scatter(Plan.values("points", (v) => ({ y: v })))],
                    }),
                    // A line and every annotation kind, at expanded density.
                    Plan.series.chart(Measure, {
                        key: "refs", title: "Refs",
                        match: r => r.series.equal("refs"),
                        label: r => r.label, id: true,
                        height: "expanded",
                        layers: [
                            Plan.line(Plan.values("points", (v) => ({ y: v })), { breach: { below: 92 } }),
                            Chart.refLine({ y: 100, label: "TARGET 100" }),
                            Chart.refBand({ x: [week(29n), week(31n)], label: "CRUNCH" }),
                            Chart.refDot({ x: week(30n), y: 88.9, label: "LOW" }),
                        ],
                    }),
                ]),
                // The composed dual-axis chart; its axes take Chart.Root's
                // vocabulary — domain / tickValues. Output columns scale left,
                // folded by their MEAN, a week's average, so the fixed 0–60
                // scale holds at every resolution; the on-time line and its
                // band scale right. The right axis reads its own value at the
                // left's ticks — one set of gridlines for both — so its 80–104
                // reads 80, 90 and 100 beside the left's 0, 25 and 50.
                Plan.series.section(Measure, { key: "quality", title: "Quality", meta: "1 row" }, [
                    Plan.series.chart(Measure, {
                        key: "dual", title: "Dual",
                        match: r => r.series.equal("dual"),
                        label: r => r.label, id: true,
                        height: Plan.fixed("120px"),
                        left: { domain: [0, 60], tickValues: [0, 25, 50] },
                        right: { domain: [80, 104] },
                        swatches: [{ color: "ink.3", label: "out" }, { color: "brand.d", label: "on-time · rh" }],
                        layers: [
                            Plan.column(Plan.values("points", (v) => ({ y: v })), { fold: "mean" }),
                            Plan.line(Plan.values("paired", (v) => ({ y: v })), { axis: "right" }),
                            Plan.band(Plan.values("band", (b) => ({ lo: b.lo, hi: b.hi })), { axis: "right" }),
                        ],
                    }),
                ]),
                Plan.series.section(Measure, { key: "load", title: "Load", meta: "5 rows" }, [
                    // A hall's presses nest under it, and its row is their
                    // per-bucket MEAN — painted on `scale`, the scale a parent's
                    // DERIVED cells take (#824).
                    Plan.series.heat(Measure, {
                        key: "depth", title: "Depth",
                        match: r => r.series.equal("depth"),
                        label: r => r.label, id: true,
                        cells: Plan.heatCells(Plan.values("readings", (v) => ({ value: v, label: printed(v) })), { min: 0, max: 100, warnAt: 95 }),
                        children: "children", aggregate: "mean",
                        scale: { min: 0, max: 100, warnAt: 95 },
                    }),
                    // The same kind of reading, folded by its MAX — the peak a
                    // month hit, printed through the declared format.
                    Plan.series.heat(Measure, {
                        key: "peak", title: "Peak load",
                        match: r => r.series.equal("peak"),
                        label: r => r.label,
                        cells: Plan.heatCells(Plan.values("readings", (v) => ({ value: v, label: printed(v) })), { min: 0, max: 100, fold: "max", format: whole }),
                    }),
                    // A fraction of each week booked — a month's is its weeks'
                    // mean, pale only when every one of them is planned.
                    Plan.series.heat(Measure, {
                        key: "booked", title: "Booked",
                        match: r => r.series.equal("booked"),
                        label: r => r.label, sub: r => r.sub,
                        cells: Plan.weightCells(Plan.values("points", (fraction, at) => ({ fraction, planned: at.greater(now) }))),
                    }),
                ]),
                Plan.series.section(Measure, { key: "finishing", title: "Finishing", meta: "1 row" }, [
                    // A month of several weeks sums each fill, and draws no
                    // in-bar label: a label described one week.
                    Plan.series.heat(Measure, {
                        key: "segments", title: "Segments",
                        match: r => r.series.equal("segments"),
                        label: r => r.label, sub: r => r.sub,
                        cells: Plan.segmentCells(Plan.values("segments", (segments) => ({ segments }))),
                    }),
                ]),
                Plan.series.section(Measure, { key: "deliveries", title: "Deliveries", meta: "21 rows" }, [
                    // Each order nests under its contract, each contract under its
                    // top (`children`, to any depth), and every parent sums its
                    // children.
                    Plan.series.table(Measure, {
                        key: "orders", title: "Orders",
                        match: r => r.series.equal("orders"),
                        label: r => r.label,
                        cells: Plan.tableCells(Plan.values("readings", (v) => ({ value: v }))),
                        children: "children", aggregate: "sum",
                        format: whole,
                    }),
                    Plan.series.table(Measure, {
                        key: "net", title: "Net",
                        match: r => r.series.equal("net"),
                        label: r => r.label, emphasis: "footer",
                        cells: Plan.tableCells(Plan.values("readings", (v) => ({ value: v }))),
                        format: whole,
                    }),
                    // Per-POSITION style declared ONCE, in the CONFIG — a strong
                    // rolled-up actual beside its muted, always-signed plan Δ.
                    Plan.series.table(Measure, {
                        key: "actplan", title: "Actual vs plan",
                        match: r => r.series.equal("actplan"),
                        label: r => r.label, stacked: true, sub: r => r.sub,
                        series: [
                            Plan.tableSeries({ strong: true, rollup: true, cells: Plan.tableCells(Plan.values("readings", (v) => ({ value: v }))) }),
                            Plan.tableSeries({ tone: "muted", format: signed, cells: Plan.tableCells(Plan.values("second", (v) => ({ value: v }))) }),
                        ],
                        format: whole,
                    }),
                    // The VERTICAL split stacks the positions; the row grows.
                    Plan.series.table(Measure, {
                        key: "inout", title: "Inout",
                        match: r => r.series.equal("inout"),
                        label: r => r.label, split: "vertical",
                        series: [
                            Plan.tableSeries({ cells: Plan.tableCells(Plan.values("readings", (v) => ({ value: v }))) }),
                            Plan.tableSeries({ tone: "muted", cells: Plan.tableCells(Plan.values("second", (v) => ({ value: v }))) }),
                        ],
                        format: whole,
                    }),
                    // HORIZONTAL on a ONE-line gutter — the other half of the pair
                    // above: the split is a cell-layout choice and the gutter a
                    // label choice, so neither implies the other.
                    Plan.series.table(Measure, {
                        key: "sidebyside", title: "Side by side",
                        match: r => r.series.equal("sidebyside"),
                        label: r => r.label, split: "horizontal",
                        series: [
                            Plan.tableSeries({ strong: true, cells: Plan.tableCells(Plan.values("readings", (v) => ({ value: v }))) }),
                            Plan.tableSeries({ tone: "muted", cells: Plan.tableCells(Plan.values("second", (v) => ({ value: v }))) }),
                        ],
                        format: whole,
                    }),
                    // A MULTI-VALUE series under a subtotal parent — every position
                    // rolls up, so the parent shows an act subtotal beside a Δ
                    // subtotal instead of collapsing to one number and looking
                    // complete. Flag a position `rollup: true` to narrow it back to
                    // that one.
                    Plan.series.table(Measure, {
                        key: "lot", title: "Lot",
                        match: r => r.series.equal("lot"),
                        label: r => r.label,
                        series: [
                            Plan.tableSeries({ strong: true, cells: Plan.tableCells(Plan.values("readings", (v) => ({ value: v }))) }),
                            Plan.tableSeries({ tone: "muted", format: signed, cells: Plan.tableCells(Plan.values("second", (v) => ({ value: v }))) }),
                        ],
                        children: "children", aggregate: "sum",
                        format: whole,
                    }),
                    // NESTED and VERTICAL — the subtotal stacks its positions the
                    // way its members do. The parent's positions carry no values
                    // of their own (they are derived), so its height comes from
                    // its members' count: a parent that read its own empty cells
                    // as one line would render as two.
                    Plan.series.table(Measure, {
                        key: "stack", title: "Stack",
                        match: r => r.series.equal("stack"),
                        label: r => r.label, split: "vertical",
                        series: [
                            Plan.tableSeries({ strong: true, cells: Plan.tableCells(Plan.values("readings", (v) => ({ value: v }))) }),
                            Plan.tableSeries({ tone: "muted", cells: Plan.tableCells(Plan.values("second", (v) => ({ value: v }))) }),
                        ],
                        children: "children", aggregate: "sum",
                        format: whole,
                    }),
                    // VERTICAL on a TWO-line gutter — the remaining combination,
                    // and the one that grows the row in BOTH directions at once.
                    Plan.series.table(Measure, {
                        key: "overunder", title: "Over / under",
                        match: r => r.series.equal("overunder"),
                        label: r => r.label, split: "vertical", stacked: true, sub: r => r.sub,
                        series: [
                            Plan.tableSeries({ strong: true, rollup: true, cells: Plan.tableCells(Plan.values("readings", (v) => ({ value: v }))) }),
                            Plan.tableSeries({ tone: "muted", format: signed, cells: Plan.tableCells(Plan.values("second", (v) => ({ value: v }))) }),
                        ],
                        format: whole,
                    }),
                    // A balance — a month shows where it CLOSED, its last week.
                    Plan.series.table(Measure, {
                        key: "stock", title: "Paper stock",
                        match: r => r.series.equal("stock"),
                        label: r => r.label,
                        cells: Plan.tableCells(Plan.values("readings", (v) => ({ value: v }))), fold: "last",
                        format: whole,
                    }),
                ]),
            ], ArrayType(Plan.Types.Series(Measure)));
            // One rail (#1344): its `weeks` source holds the window, W23 to
            // W35 (half-open) as the axis states it, in its range, and the
            // resolution, MONTH to start; the Weeks tab lists the weeks in it.
            const slice = $.let(Slice.bindRecords("ex.plan.measures", {
                weeks: {
                    source: Data.bindPaged(planMeasureWeeks, {
                        indexes: ["plan_measure_weeks_by_week"],
                        // The weeks' totals, which the horizon's bars read (#1732).
                        totals: ["plan_measure_weeks_month_totals", "plan_measure_weeks_quarter_totals", "plan_measure_weeks_year_totals"],
                    }),
                    label: "Weeks", fields: { week: { label: "Week", format: { date: "MMM D" } } }, range: "week",
                },
            }));
            const axis = $.const(Plan.axis({
                window: { min: week(23n), max: week(35n) },
                resolution: "month", resolutions: ["month", "week"], now: week(27n),
            }));
            return (
                <Plan
                    axis={axis}
                    data={measures}
                    series={series}
                    slice={{ slice }}
                    library={[Plan.library.tab(weeks.read(), { name: "Weeks", icon: "calendar-week", label: w => w.label, source: "weeks" })]}
                />
            );
        }}</Reactive>);
    }),
    inputs: [],
});

// ============================================================================
// planRowDrop — `data`'s rows edited in place: cards dropped from the Plan's
// library panel, runs moved and resized, one checked Save (#880, #825, #1259)
// ============================================================================

/** A job, under its id — its label already composed. */
export const DropJob = StructType({
    label: StringType,
    start: DateTimeType, end: DateTimeType, state: EventStateType,
});
/** A van drop, under its id. */
export const DropAlloc = StructType({ at: DateTimeType, state: EventStateType });
/** A crew shift, under its id — its label already composed. */
export const DropShift = StructType({
    from: DateTimeType, to: DateTimeType, label: StringType, state: EventStateType,
});
/** A milestone on a stream, under its id. */
export const DropMark = StructType({ at: DateTimeType, kind: Plan.Types.EventMarkKind, label: OptionType(StringType) });
/** A press a hall holds — its jobs; its name is its key. */
export const DropPress = StructType({ jobs: DictType(StringType, DropJob) });
/** One row of the ops record — `series` names the series that claims it; its
 *  collections are Dicts a series reads by name (#1436): the things people
 *  drag by their ids, `readings` and `nums` a value a fortnight keyed by its
 *  week; a hall holds its presses (`presses`), the hierarchy the data's own. */
export const DropOpsRow = StructType({
    series: StringType, label: StringType,
    jobs: DictType(StringType, DropJob),
    readings: DictType(DateTimeType, FloatType),
    allocs: DictType(StringType, DropAlloc),
    nums: DictType(DateTimeType, FloatType),
    shifts: DictType(StringType, DropShift),
    marks: DictType(StringType, DropMark),
    presses: DictType(StringType, DropPress),
});

/** Every collection an ops row holds, empty: a row names the few it fills. */
const DROP_EMPTY = {
    jobs: new Map(), readings: new Map(), allocs: new Map(), nums: new Map(), shifts: new Map(), marks: new Map(), presses: new Map(),
};

/** A value a fortnight from W27 (Monday 29 June 2026), each keyed by its week's instant. */
const fortnightly = (readings: number[]): SortedMap<Date, number> => atInstants(readings.map((v, i) => [new Date(Date.UTC(2026, 5, 29 + 14 * i)), v]));

/**
 * The ops RECORD every gesture drafts and Save commits to — its initial state
 * the genesis commit. The droppable and inert kinds interleave, and Hall 3 is
 * an entry holding its two presses, H3-P11 already running four jobs, so one
 * more is refused.
 */
export const planDropOps = e3.record("plan_drop_ops", DictType(StringType, DropOpsRow), {
    initial: new Map([
        ["util",  { ...DROP_EMPTY, series: "util", label: "Util %", readings: fortnightly([46.0, 58.0, 66.0, 72.0, 84.0, 96.0]) }],
        ["p03",   { ...DROP_EMPTY, series: "press", label: "H1-P03",
                    jobs: new Map([["j4642", { label: "RUN · J-4642", start: new Date("2026-07-06T00:00:00Z"), end: new Date("2026-07-27T00:00:00Z"), state: variant("in-progress", null) }]]) }],
        ["p04",   { ...DROP_EMPTY, series: "press", label: "H1-P04",
                    jobs: new Map([["j4624", { label: "RUN · J-4624", start: new Date("2026-06-29T00:00:00Z"), end: new Date("2026-07-20T00:00:00Z"), state: variant("confirmed", null) }]]) }],
        ["load",  { ...DROP_EMPTY, series: "load", label: "H2 load", readings: fortnightly([46.0, 58.0, 66.0, 72.0, 84.0, 96.0]) }],
        ["van1",  { ...DROP_EMPTY, series: "van", label: "Van 1",
                    allocs: new Map([["a1", { at: new Date("2026-07-13T00:00:00Z"), state: variant("confirmed", null) }]]) }],
        ["desp",  { ...DROP_EMPTY, series: "table", label: "Delivered · k",
                    nums: atInstants([[new Date("2026-07-06T00:00:00Z"), 128.0], [new Date("2026-07-27T00:00:00Z"), -96.0]]) }],
        ["crewA", { ...DROP_EMPTY, series: "crew", label: "Crew A",
                    shifts: new Map([["s1", { from: new Date("2026-06-29T00:00:00Z"), to: new Date("2026-07-13T00:00:00Z"), label: "80h", state: variant("confirmed", null) }]]) }],
        ["ms",    { ...DROP_EMPTY, series: "strm", label: "Milestones",
                    marks: new Map([["k", { at: new Date("2026-07-13T00:00:00Z"), kind: variant("milestone", null), label: some("KICKOFF") }]]) }],
        // A HALL, holding its presses: a gesture on one of them drafts the hall,
        // the entry they ride in. H3-P11 already runs four jobs.
        ["hall3", { ...DROP_EMPTY, series: "hall", label: "Hall 3",
                    presses: new Map([
                        ["H3-P11", { jobs: new Map([
                            ["j4897", { label: "RUN · J-4897", start: new Date("2026-06-29T00:00:00Z"), end: new Date("2026-07-13T00:00:00Z"), state: variant("confirmed", null) }],
                            ["j4903", { label: "RUN · J-4903", start: new Date("2026-07-20T00:00:00Z"), end: new Date("2026-08-17T00:00:00Z"), state: variant("confirmed", null) }],
                            ["j4911", { label: "RUN · J-4911", start: new Date("2026-08-17T00:00:00Z"), end: new Date("2026-08-31T00:00:00Z"), state: variant("proposed", variant("recommended", null)) }],
                            ["j4918", { label: "RUN · J-4918", start: new Date("2026-08-31T00:00:00Z"), end: new Date("2026-09-14T00:00:00Z"), state: variant("proposed", variant("recommended", null)) }],
                        ]) }],
                        ["H3-P12", { jobs: new Map([
                            ["j4925", { label: "RUN · J-4925", start: new Date("2026-07-06T00:00:00Z"), end: new Date("2026-07-27T00:00:00Z"), state: variant("confirmed", null) }],
                        ]) }],
                    ]) }],
    ]),
    mutations: (mutation) => ({
        // The ops record's patch door — every Save commits through it.
        patch: mutation.patch(),
    }),
});


/** A card in the palette — a thing a row of its family takes. */
export const DropCard = StructType({ name: StringType, family: StringType, note: StringType });

/** The palette's cards, by key — a card's key is what a drop names it by. */
export const planDropCards = e3.input("plan_drop_cards", DictType(StringType, DropCard), variant("value", new Map([
    ["job-poster",  { name: "Poster run",  family: "job",       note: "job · presses" }],
    ["job-leaflet", { name: "Leaflet run", family: "job",       note: "job · presses" }],
    ["dlv-van",     { name: "Van 3",       family: "delivery",  note: "delivery · vans" }],
    ["shf-night",   { name: "Night shift", family: "shift",     note: "shift · crews" }],
    ["mst-check",   { name: "Press check", family: "milestone", note: "milestone · streams" }],
    // Of a family no row takes, so every row refuses it — the ⊘ stage
    // everywhere, which is what a card with nowhere to go looks like.
    ["pallet",      { name: "PALLET",      family: "other",     note: "fits nowhere" }],
])));

/**
 * `data`'s rows edited in place (#880) — the Plan as a drag TARGET, a
 * heterogeneous one, which is what makes it different from every other target
 * in the grammar, and its own runs moved and resized (#825).
 *
 * The palette is the Plan's own library panel (#1259): `Plan.library.tab`
 * lists the cards, grouped by family, and a card drags from it onto the rows
 * that take one — by the pointer, or from the keyboard: Space picks a card up,
 * the arrows carry it from row to row and along a row's buckets, Space drops
 * it and Escape cancels, and every step is said to a screen reader. The Plan
 * takes its own panel's cards with no `id` or `sources`.
 *
 * Roster, Board and Blend have ONE kind of cell, so "can you drop here" is a
 * question about the cell's contents. A Plan's rows are nine different things,
 * so the question is answered at three levels:
 *
 *  1. **Structurally, by series.** A card lands only on a row whose series
 *     declares `edit: { create }` — it lands in the collection the row's
 *     elements read (`Plan.items`, #1436), under an id the Plan mints, and
 *     `create` says what it becomes, from the drop: the card, the row and the
 *     bucket's instant. Only the kinds holding discrete scheduled objects can
 *     — `span` (runs), `buckets` (tiles), `events` (marks), `cards` (chips). A
 *     `chart` / `heat` / `table` row renders DERIVED values, and section
 *     headers and group strips are wayfinding: they register no cell and never
 *     light up during a drag.
 *  2. **By policy, with `canDrop`.** Of the rows that can receive, this canvas
 *     admits only the matching FAMILY: a job goes on a press, a delivery on
 *     a van, a shift on a crew, a milestone on a stream. The `PALLET` card
 *     is of a family no row takes and is therefore refused everywhere — the ⊘
 *     stage on every row, its ghost saying what the row takes, which is what
 *     a card with nowhere to go should look like.
 *  3. **As a draft.** A drop is a gesture of the editing session: the entry is
 *     drafted with the new item in its list and its rows derived again —
 *     drawn at once with the pending mark, undone with ⌘Z — and Save writes
 *     every draft as ONE checked batch, one commit through the patch door of
 *     the record the Plan is given (`record`).
 *
 * A press's run moves along its press or onto another press and resizes by
 * either end: its runs' read names the jobs and the times a move writes
 * (`Plan.items("jobs", { from: "start", to: "end" }, …)`), and the job keeps
 * its id wherever it goes. It moves in whole weeks, or in days with
 * Shift held; from the keyboard, Space on a focused run picks it up: ←/→ move
 * it a week, Shift+←/→ its end, Alt+←/→ its start, ↑/↓ carry it to another
 * press, and Space drops it.
 *
 * Hall 3 is an entry of its own, holding its presses (`Plan.children("presses", …)`): its
 * row rolls their runs up and takes no drop, and every gesture on one of its
 * presses lands on the press row, one level down, yet drafts the HALL — the
 * source's top-level entry, which the whole subtree rides in. A job moved
 * between a Hall 1 press and a Hall 3 one leaves one entry and joins the
 * other, as one gesture over both.
 *
 * `ready` is the author's check over a drafted entry: a press holding more
 * than four jobs — an entry of its own, or one a hall holds — is refused, by
 * name, and Save waits until it is fixed. H3-P11 already holds four, so a job
 * dropped or moved onto it holds Save until one leaves. `onPatch` hears each
 * gesture as it is made, and the footer says the last one.
 *
 * The Plan is bounded shorter than its rows, so the Hall 3 presses start below
 * the fold: a card held at the canvas's bottom edge scrolls them there (#608).
 */
export const planRowDrop = example({
    keywords: [
        "Plan", "library", "panel", "Plan.library.tab", "palette", "DnD", "drag", "drop", "canDrop",
        "edit", "items", "Plan.items", "Plan.values", "create", "minted id", "add", "target", "surface", "cell", "slot", "row kind", "selective", "veto",
        "invalid", "span", "buckets", "events", "cards", "chart", "heat", "table", "section", "row id", "row text",
        "droppable", "inert", "bucket instant", "editing", "session", "record", "save door", "onPatch", "ready",
        "Readiness", "Editing.Types.Readiness", "draft", "drafts", "transaction", "Save", "undo", "redo",
        "discard", "history", "pending", "Plan.Types.PatchEvent", "Reactive", "State", "re-derive", "#880",
        "move", "resize", "run", "key", "start", "end", "Shift", "snap", "cross-row", "Plan.Types.Move", "#825",
        "nested", "children", "Plan.children", "top-level entry", "rollup",
        "auto-scroll", "keyboard", "Space", "screen reader", "announcements", "#608", "footer", "#1259",
        "Record", "Record.bind", "e3.record", "patch", "commit", "Data.bindPaged", "Data.bind",
    ],
    description: "The Plan's editing session over an e3 record — cards dragged from the Plan's library panel land only on a series that declares `edit`, `canDrop` admits only the matching family, runs move and resize, a gesture on a hall's press drafts the hall, `ready` refuses a crowded press, and every gesture is a draft saved as one checked batch, one commit through the record's patch door",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            // The source is a RECORD: the canvas pages it, and each Save is
            // one commit through its patch door.
            const ops = $.let(Data.bindPaged(planDropOps));
            const record = $.let(Record.bind(planDropOps));
            // The palette the cards come from, by key.
            const cards = $.let(Data.bind(planDropCards));
            const palette = $.let(cards.read());
            // Monday of ISO week n, 2026 — window W27–W38 (half-open), now W31.
            const week = $.const(East.function([IntegerType], DateTimeType, ($, n) => {
                const w1 = $.const(new Date("2025-12-29T00:00:00Z"), DateTimeType);
                return w1.addWeeks(n.subtract(1n));
            }));
            // Everything a drop creates is a PROPOSAL — it is a suggestion the
            // host has not committed, and the lifecycle is how the canvas says so.
            const ADDED = variant("proposed", variant("added", null));

            // ── The policy table the host owns ───────────────────────────
            // Which FAMILY of card each row will take. A drop cell names its
            // row by the canonical TEXT of the row's id — the series that made
            // it and the path of keys to it — so the table is keyed by that
            // text. A row absent from this map takes nothing — which is how
            // the inert kinds would behave even if they did register a cell.
            const rowAccepts = $.const(new Map([
                [East.print(Plan.ref("press", "p03")), "job"],
                [East.print(Plan.ref("press", "p04")), "job"],
                [East.print(Plan.ref("gpress", "hall3", "H3-P11")), "job"],
                [East.print(Plan.ref("gpress", "hall3", "H3-P12")), "job"],
                [East.print(Plan.ref("van", "van1")), "delivery"],
                [East.print(Plan.ref("crew", "crewA")), "shift"],
                [East.print(Plan.ref("strm", "ms")), "milestone"],
            ]), DictType(StringType, StringType));

            // ── The drop veto ────────────────────────────────────────────
            // Asked what a drop would do (`Plan.Types.Candidate`) where the
            // pointer's CURRENT bucket would put it, so the refusal shows on
            // the ghost while dragging rather than after, and once more before
            // the drop becomes a draft. A card is vetted by its family; a run
            // moved or resized is the canvas's own, which lands only on a row
            // of its item type, so the veto lets it through.
            const canDrop = $.const(East.function([Plan.Types.Candidate], OptionType(StringType), ($, candidate) => {
                const refusal = $.let(none, OptionType(StringType));
                $.match(candidate.from, { card: ($, card) => {
                    $.match(candidate.row, { some: ($, row) => {
                        // The policy table is keyed by the text of a row's id.
                        const at = $.let(East.print(row));
                        const takes = $.let(rowAccepts.has(at)
                            .and(_$ => palette.has(card.key))
                            .and(_$ => rowAccepts.get(at).equal(palette.get(card.key).family)));
                        $.if(takes.not(), ($) => {
                            $.assign(refusal, some(rowAccepts.has(at).ifElse(
                                _$ => East.str`This row takes a ${rowAccepts.get(at)}`,
                                _$ => East.value("This row takes no card", StringType))));
                        });
                    } });
                } });
                return refusal;
            }));

            // ── The session ──────────────────────────────────────────────
            // Every gesture is a DRAFT of the entry it touched — a hall's
            // press drafts the hall — drawn at once, marked pending, and the
            // history item undoes, redoes, discards and saves it. `ready`
            // checks each drafted entry: a press holding more than four jobs
            // — the entry itself, or one of a hall's presses — is refused, by
            // name.
            const ready = $.const(East.function([DropOpsRow, StringType], Editing.Types.Readiness, ($, row, _key) => {
                const crowded = $.let(row.presses.filter((_$, p) => p.jobs.size().greater(4n)).toArray((_$, p, name) => ({
                    field: "jobs", message: East.str`${name} holds ${East.print(p.jobs.size())} jobs — at most 4`,
                })));
                $.if(row.jobs.size().greater(4n), ($) => {
                    $(crowded.pushLast({
                        field: "jobs", message: East.str`${row.label} holds ${East.print(row.jobs.size())} jobs — at most 4`,
                    }));
                });
                $.if(crowded.size().greater(0n), ($) => {
                    $.return(East.value(variant("invalid", crowded), Editing.Types.Readiness));
                });
                return East.value(variant("ready", null), Editing.Types.Readiness);
            }));
            // Every gesture, as it is made — a drop, a move, an undo — into a
            // log the viewer keeps, which the footer says.
            const lastBind = $.let(State.bind([StringType], "ex.plan.lastdrop", "none yet"));
            const onPatch = $.const(East.function([Plan.Types.PatchEvent(DropOpsRow)], NullType, ($, event) => {
                $(lastBind.write(East.str`${event.origin.getTag()} · ${event.label}`));
            }));
            const last = $.let(lastBind.read());

            const axis = $.const(Plan.axis({
                window: { min: week(27n), max: week(39n) }, resolution: "week", now: week(31n),
            }));
            return (
                <Plan
                    axis={axis}
                    data={ops}
                    // The palette — the Plan's own library panel, its cards
                    // grouped by family. A card drags onto the rows that take
                    // one; `canDrop` is the policy. A drop becomes a draft of
                    // the session — without `record` no card lands, since
                    // nothing could hold it.
                    library={[Plan.library.tab(palette, {
                        name: "Palette", icon: "palette",
                        label: c => c.name, meta: c => some(c.note), group: c => c.family,
                    })]}
                    canDrop={canDrop}
                    // The rows' save door: the record they are read from.
                    // Save writes every draft through its patch mutation.
                    record={record}
                    onPatch={onPatch}
                    ready={ready}
                    series={[
                        // INERT — a chart plots a derived series, so there
                        // is nothing a card could become here.
                        Plan.series.chart(DropOpsRow, {
                            key: "util", title: "Utilisation",
                            match: r => r.series.equal("util"),
                            label: r => r.label, id: true, height: "spark",
                            layers: [Plan.line(Plan.values("readings", (pct) => ({ y: pct })))],
                        }),
                        // RECEIVES and MOVES — runs are discrete scheduled
                        // objects, read by name (#1436). A dropped job joins
                        // the press's `jobs` under the id the Plan mints, a
                        // fortnight long from the bucket the pointer named; a
                        // run moves and resizes — the job found by its id, the
                        // run's own key, and a move writing the `start` and
                        // `end` the read names. A job keeps its id wherever it
                        // goes: a move onto a press already holding it is refused.
                        Plan.series.span(DropOpsRow, {
                            key: "press", title: "Press jobs",
                            match: r => r.series.equal("press"),
                            label: r => r.label, id: true,
                            runs: Plan.items("jobs", { from: "start", to: "end" }, (job) => ({ label: job.label, state: job.state })),
                            edit: {
                                create: (drop) => ({
                                    label: palette.get(drop.from.key).name,
                                    start: drop.at.unwrap("time"), end: drop.at.unwrap("time").addWeeks(2n),
                                    state: ADDED,
                                }),
                            },
                        }),
                        // INERT — an intensity field has no object to add to.
                        Plan.series.heat(DropOpsRow, {
                            key: "load", title: "Hall load",
                            match: r => r.series.equal("load"),
                            label: r => r.label,
                            cells: Plan.heatCells(Plan.values("readings", (pct) => ({ value: some(pct), label: some(East.Float.printFixed(pct, 0n)) })), { min: 0, max: 100 }),
                        }),
                        // RECEIVES — a dropped delivery becomes a tile in
                        // the bucket under the pointer.
                        Plan.series.buckets(DropOpsRow, {
                            key: "van", title: "Van drops",
                            match: r => r.series.equal("van"),
                            label: r => r.label,
                            events: Plan.items("allocs", { at: "at" }, (alloc) => ({ state: alloc.state })),
                            edit: { create: (drop) => ({ at: drop.at.unwrap("time"), state: ADDED }) },
                        }),
                        // INERT — the cells are computed numbers.
                        Plan.series.table(DropOpsRow, {
                            key: "table", title: "Delivered sheets",
                            match: r => r.series.equal("table"),
                            label: r => r.label,
                            cells: Plan.tableCells(Plan.values("nums", (n) => ({ value: some(n) }))),
                            format: Format.Number({ maximumFractionDigits: 0n }),
                        }),
                        // RECEIVES — a dropped shift becomes a chip.
                        Plan.series.cards(DropOpsRow, {
                            key: "crew", title: "Crew shifts",
                            match: r => r.series.equal("crew"),
                            label: r => r.label,
                            chips: Plan.items("shifts", { from: "from", to: "to" }, (shift) => ({ label: shift.label, state: shift.state })),
                            edit: {
                                create: (drop) => ({
                                    from: drop.at.unwrap("time"), to: drop.at.unwrap("time").addWeeks(2n),
                                    label: palette.get(drop.from.key).name, state: ADDED,
                                }),
                            },
                        }),
                        // RECEIVES — a dropped milestone becomes a mark at
                        // the instant, the one kind with no duration.
                        Plan.series.events(DropOpsRow, {
                            key: "strm", title: "Milestones",
                            match: r => r.series.equal("strm"),
                            label: r => r.label, id: true,
                            marks: Plan.items("marks", { at: "at" }, (mark) => ({ kind: mark.kind, label: mark.label })),
                            edit: {
                                create: (drop) => ({
                                    at: drop.at.unwrap("time"), kind: variant("milestone", null),
                                    label: some(palette.get(drop.from.key).name),
                                }),
                            },
                        }),
                        // A SECTION's header is inert. Under it, a HALL: an
                        // entry holding its presses, stepped down into by
                        // field — which is what lets a gesture on a press
                        // write back into its hall. The
                        // hall's row rolls their runs up and takes no drop; a
                        // press of it receives, and its runs move — onto the
                        // Hall 1 presses too.
                        Plan.series.section(DropOpsRow, { key: "hall-block", title: "Halls", meta: "nested" }, [
                            Plan.series.span(DropOpsRow, {
                                key: "halls", title: "Halls",
                                match: r => r.series.equal("hall"),
                                label: r => r.label,
                                runs: _r => [], rollup: "union",
                                children: Plan.children("presses", [
                                    Plan.series.span(DropPress, {
                                        key: "gpress", title: "Hall presses",
                                        label: (_p, k) => k, id: true,
                                        runs: Plan.items("jobs", { from: "start", to: "end" }, (job) => ({ label: job.label, state: job.state })),
                                        edit: {
                                            create: (drop) => ({
                                                label: palette.get(drop.from.key).name,
                                                start: drop.at.unwrap("time"), end: drop.at.unwrap("time").addWeeks(2n),
                                                state: ADDED,
                                            }),
                                        },
                                    }),
                                ]),
                            }),
                        ]),
                    ]}
                    footer={[{ text: East.str`LAST GESTURE · ${last}`, end: true }]}
                    // Shorter than its rows: the last ones start below the
                    // fold, and a card held at the bottom edge scrolls there.
                    style={{ height: "360px" }}
                />
            );
        }}</Reactive>
    )),
    inputs: [],
});

// ============================================================================
// planNumberAxis — the `number` axis (#631): day 1..8 with AM/PM lanes
// ============================================================================

/** An order on the horizon — its day (an integer day index) and its hall. */
export const NumberHorizonRow = StructType({ key: StringType, day: IntegerType, hall: StringType });

/** The horizon's orders, generated from their count — two a day from day 1,
 *  the halls in turn: twelve days behind an eight-day window. */
export const generateNumberHorizon = East.function([IntegerType], ArrayType(NumberHorizonRow), (_$, count) =>
    East.Array.generate(count, NumberHorizonRow, (_$2, i) => ({
        key: East.str`o${East.print(i.add(1n))}`,
        day: i.divide(2n).add(1n),
        hall: i.remainder(2n).equal(0n).ifElse(() => "Hall 1", () => "Hall 2"),
    })));

/**
 * The horizon's 24 orders, a record seeded from the generator: what the
 * number axis's Orders tab lists, the rail's `orders` source narrowing them by
 * hall, its integer range the canvas's window (#1344).
 */
export const planNumberOrders = e3.record("plan_number_orders", DictType(StringType, NumberHorizonRow), {
    initial: () => East.compile(East.function([IntegerType], DictType(StringType, NumberHorizonRow), ($, count) => {
        const generate = $.const(generateNumberHorizon);
        return generate(count).toDict((_$2, order) => order.key, (_$2, order) => order);
    }), [])(24n),
    indexes: (index) => ({
        // The orders by their day, alone and after their hall: a hall's narrowing holds the window too.
        plan_number_orders_by_day: index.on(["day"]),
        plan_number_orders_by_hall_day: index.on(["hall", "day"]),
    }),
});


/** A van drop, under its id — its day (a plain number), lane and lifecycle state. */
export const NumberAlloc = StructType({ day: FloatType, lane: StringType, state: EventStateType });
/** A job, under its id — its days. */
export const NumberJob = StructType({ label: StringType, start: FloatType, end: FloatType, state: EventStateType });
/** A crew shift, under its id — its days and hours. */
export const NumberShift = StructType({ from: FloatType, to: FloatType, hours: FloatType, state: EventStateType });
/** A milestone, under its id — its day. */
export const NumberMark = StructType({ day: FloatType, label: StringType });
/** RAW rows — every instant is a plain number (a day index): the things people drag by their ids, their days fields
 *  of them, and a value a day keyed by its day, each a Dict a series reads by name (#1436). */
export const NumberOpsRow = StructType({
    series: StringType, label: StringType, value: OptionType(StringType), sub: OptionType(StringType),
    allocations: DictType(StringType, NumberAlloc), jobs: DictType(StringType, NumberJob), shifts: DictType(StringType, NumberShift),
    marks: DictType(StringType, NumberMark), output: DictType(FloatType, FloatType), delivered: DictType(FloatType, FloatType),
    load: DictType(FloatType, FloatType),
});

/** Every collection a row holds, empty: a row names the few it fills. */
const NUMBER_EMPTY = {
    allocations: new Map(), jobs: new Map(), shifts: new Map(), marks: new Map(), output: new Map(), delivered: new Map(), load: new Map(),
};

/** A value a day from day 1, each keyed by its day. */
const daily = (values: number[]): Map<number, number> => new Map(values.map((v, i) => [i + 1, v]));

/** The rows — the keys are the entries' identities; the series list is the layout. */
export const planNumberOps = e3.input("plan_number_ops", DictType(StringType, NumberOpsRow), variant("value", new Map([
    ["van1", { ...NUMBER_EMPTY, series: "van", label: "Van 1", value: none, sub: some("drops/day"),
      allocations: new Map([
          ["a1", { day: 1.0, lane: "am", state: variant("confirmed", null) }],
          ["a2", { day: 1.0, lane: "pm", state: variant("confirmed", null) }],
          ["a3", { day: 2.0, lane: "am", state: variant("confirmed", null) }],
          ["a4", { day: 3.0, lane: "pm", state: variant("proposed", variant("recommended", null)) }],
          ["a5", { day: 5.0, lane: "am", state: variant("proposed", variant("recommended", null)) }],
          ["a6", { day: 6.0, lane: "pm", state: variant("confirmed", null) }],
          ["a7", { day: 8.0, lane: "am", state: variant("proposed", variant("recommended", null)) }],
      ]) }],
    ["van2", { ...NUMBER_EMPTY, series: "van", label: "Van 2", value: none, sub: some("drops/day"),
      allocations: new Map([
          ["b1", { day: 2.0, lane: "pm", state: variant("confirmed", null) }],
          ["b2", { day: 4.0, lane: "am", state: variant("confirmed", null) }],
          ["b3", { day: 4.0, lane: "pm", state: variant("proposed", variant("recommended", null)) }],
          ["b4", { day: 7.0, lane: "am", state: variant("proposed", variant("recommended", null)) }],
      ]) }],
    ["p03", { ...NUMBER_EMPTY, series: "press", label: "H1-P03", value: some("12k/h"), sub: none,
      jobs: new Map([
          ["mr", { label: "MAKEREADY", start: 1.0, end: 2.0, state: variant("actual", null) }],
          ["j4642", { label: "RUN · J-4642", start: 2.0, end: 5.0, state: variant("in-progress", null) }],
          ["j4663", { label: "RUN · J-4663", start: 6.0, end: 8.0, state: variant("proposed", variant("recommended", null)) }],
      ]) }],
    ["p04", { ...NUMBER_EMPTY, series: "press", label: "H1-P04", value: some("8k/h"), sub: none,
      jobs: new Map([
          ["j4624", { label: "RUN · J-4624", start: 1.0, end: 4.0, state: variant("actual", null) }],
          ["proof", { label: "PROOF", start: 4.0, end: 5.0, state: variant("confirmed", null) }],
          ["j4693", { label: "RUN · J-4693", start: 5.0, end: 9.0, state: variant("proposed", variant("recommended", null)) }],
      ]) }],
    ["load", { ...NUMBER_EMPTY, series: "load", label: "Hall load", value: none, sub: none, load: daily([40.0, 69.0, 43.0, 72.0, 46.0, 75.0, 49.0, 78.0]) }],
    ["out", { ...NUMBER_EMPTY, series: "out", label: "Printed · k", value: some("612 k sheets"), sub: none,
      output: daily([60.0, 77.0, 94.0, 71.0, 88.0, 65.0, 82.0, 99.0]) }],
    ["desp", { ...NUMBER_EMPTY, series: "table", label: "Delivered · k", value: none, sub: none,
      delivered: daily([80.0, 103.0, 126.0, 149.0, 102.0, 125.0, 148.0, 101.0]) }],
    ["crewA", { ...NUMBER_EMPTY, series: "crew", label: "Crew A", value: none, sub: none,
      shifts: new Map([
          ["s1", { from: 1.0, to: 3.0, hours: 24.0, state: variant("confirmed", null) }],
          ["s2", { from: 3.0, to: 6.0, hours: 36.0, state: variant("confirmed", null) }],
          ["s3", { from: 6.0, to: 8.0, hours: 24.0, state: variant("proposed", variant("recommended", null)) }],
      ]) }],
    ["ms", { ...NUMBER_EMPTY, series: "ms", label: "Milestones", value: none, sub: none,
      marks: new Map([
          ["kick", { day: 2.0, label: "KICKOFF" }],
          ["rel", { day: 6.0, label: "REL" }],
      ]) }],
])));

/**
 * The `number` axis — the retired Planner's `plannerPoint` canvas on the
 * Plan: eight days at step 1, AM/PM lanes in the bucket rows, `now` at day
 * 5. Every kind positions on the one numeric scale, and every instant in the
 * raw data is a plain number, read by name (#1436): a Float time field of the
 * things people drag (`Plan.items("jobs", { from: "start", to: "end" }, …)`),
 * and the Float key of a value a day (`Plan.values("load", …)`), each lands on
 * the `number` arm. One rail (`Slice.bindRecords`, #1344): its `orders`
 * source — twelve days of orders behind the eight-day window, a record of
 * their own — narrows the library's Orders tab by hall, and its range field is
 * an integer day, so the horizon brush and the range chip ride its `integer`
 * arm exactly as they ride `datetime` on a time axis — a half-open range, the
 * eight days `[1, 9)`; there is no resolution segment — `step` is the
 * declaration.
 */
export const planNumberAxis = example({
    keywords: [
        "Plan", "axis", "number", "numeric", "step", "Plan.axis.number", "Plan.items", "Plan.values", "instant",
        "day", "AM", "PM", "lanes", "buckets", "Planner", "plannerPoint", "brush", "integer", "range", "half-open",
        "format", "now", "typed axis", "#631", "raw", "Data.bind", "bound", "e3.input", "e3.record",
        "Slice.bindRecords", "source", "Data.bindPaged", "indexes", "library", "Plan.library.tab", "#1344",
    ],
    description: "The number axis over rows bound from e3 — day 1..8 at step 1 with AM/PM lanes (the retired Planner's plannerPoint), every row kind on the numeric scale; one Slice.bindRecords rail whose orders source narrows the Orders tab by hall and holds the window, the horizon brush over its integer range",
    fn: East.function([], UIComponentType, (_$) => {
        return (<Reactive>{$ => {
            const ops = $.let(Data.bind(planNumberOps));
            // The horizon's orders — twelve days of them behind an eight-day
            // window, a record of their own, which the Orders tab lists.
            const orders = $.let(Data.bind(planNumberOrders));
            const series = $.const([
                Plan.series.section(NumberOpsRow, { key: "vans-local", title: "Deliveries · Local", meta: "2 rows" }, [
                    Plan.series.buckets(NumberOpsRow, {
                        key: "van", title: "Vans",
                        match: r => r.series.equal("van"),
                        label: r => r.label, sub: r => r.sub,
                        // The Planner's AM/PM lanes — sub-slots of each day column.
                        lanes: _r => [Plan.lane({ key: "am", label: "AM" }), Plan.lane({ key: "pm", label: "PM" })],
                        // `day` is a Float field of each drop — the read places it on the number arm.
                        events: Plan.items("allocations", { at: "day" }, (alloc) => ({ lane: alloc.lane, state: alloc.state })),
                    }),
                ]),
                Plan.series.span(NumberOpsRow, {
                    key: "press", title: "Presses",
                    match: r => r.series.equal("press"),
                    label: r => r.label, id: true, value: r => r.value,
                    runs: Plan.items("jobs", { from: "start", to: "end" }, (job) => ({ label: job.label, state: job.state })),
                }),
                Plan.series.heat(NumberOpsRow, {
                    key: "load", title: "Hall load",
                    match: r => r.series.equal("load"),
                    label: r => r.label,
                    // A value a day, keyed by its Float day — each cell on the number arm.
                    cells: Plan.heatCells(Plan.values("load", (pct) => ({ value: pct, label: some(East.Float.printFixed(pct, 0n)) })), { min: 0, max: 100, warnAt: 90 }),
                }),
                Plan.series.chart(NumberOpsRow, {
                    key: "out", title: "Output",
                    match: r => r.series.equal("out"),
                    label: r => r.label, id: true, value: r => r.value, height: "expanded",
                    layers: [Plan.column(Plan.values("output", (sheets) => ({ y: sheets })))],
                }),
                Plan.series.table(NumberOpsRow, {
                    key: "table", title: "Deliveries",
                    match: r => r.series.equal("table"),
                    label: r => r.label,
                    cells: Plan.tableCells(Plan.values("delivered", (sheets) => ({ value: sheets }))),
                    format: Format.Number({ maximumFractionDigits: 0n }),
                }),
                Plan.series.cards(NumberOpsRow, {
                    key: "crew", title: "Crews",
                    match: r => r.series.equal("crew"),
                    label: r => r.label,
                    chips: Plan.items("shifts", { from: "from", to: "to" }, (shift) => ({
                        label: East.str`${East.Float.printFixed(shift.hours, 0n)}h`, state: shift.state,
                    })),
                }),
                Plan.series.events(NumberOpsRow, {
                    key: "ms", title: "Milestones",
                    match: r => r.series.equal("ms"),
                    label: r => r.label, id: true,
                    marks: Plan.items("marks", { at: "day" }, (mark) => ({ kind: "milestone", label: mark.label })),
                }),
            ], ArrayType(Plan.Types.Series(NumberOpsRow)));
            // The orders' range field is an INTEGER day, so the brush, the
            // range chip and the window keys write its `integer` arm: a
            // half-open range — the eight days `[1, 9)`.
            const slice = $.let(Slice.bindRecords("ex.plan.number", {
                orders: {
                    source: Data.bindPaged(planNumberOrders, { indexes: ["plan_number_orders_by_day", "plan_number_orders_by_hall_day"] }),
                    label: "Orders", icon: { prefix: "fas", name: "box" },
                    fields: { hall: { label: "Hall", hints: ["Hall 1", "Hall 2"] }, day: { label: "Day" } },
                    range: "day", search: [],
                },
            }));
            // The declaration: `[1, 9)` ÷ 1 = eight day columns, the divider at 5.
            const axis = $.const(Plan.axis.number({
                window: { min: 1, max: 9 }, step: 1, now: 5, format: Chart.format.number(),
            }));
            return (
                <Plan
                    axis={axis}
                    data={ops}
                    series={series}
                    slice={{ slice }}
                    // The orders in the window: the tab follows the rail's `orders` source.
                    library={[Plan.library.tab(orders.read(), {
                        name: "Orders", icon: "box",
                        label: o => East.str`Order ${o.key}`,
                        meta: o => some(East.str`Day ${East.print(o.day)} · ${o.hall}`),
                        group: o => o.hall,
                        source: "orders",
                    })]}
                    footer={[{ text: "8 STEPS · NOW 5" }]}
                />
            );
        }}</Reactive>);
    }),
    inputs: [],
});

// ============================================================================
// planOrdinalAxis — the `ordinal` axis (#631): workflow phases
// ============================================================================

/** A job, under its id — the phases it spans, by name. */
export const OrdinalJob = StructType({ label: StringType, start: StringType, end: StringType, state: EventStateType });
/** A bindery slot, under its id — the phase it sits in. */
export const OrdinalAlloc = StructType({ phase: StringType, state: EventStateType });
/** A crew shift, under its id — the phases it covers. */
export const OrdinalShift = StructType({ from: StringType, to: StringType, label: StringType, state: EventStateType });
/** A gate, under its id — its phase, and whether it holds the work. */
export const OrdinalMark = StructType({ phase: StringType, label: StringType, exception: BooleanType });
/** RAW rows — every instant is a phase NAME: the things people drag by their ids, their phases fields of them, and a
 *  value a phase keyed by the phase, each a Dict a series reads by name (#1436). */
export const OrdinalOrderRow = StructType({
    series: StringType, label: StringType, value: OptionType(StringType), sub: OptionType(StringType),
    jobs: DictType(StringType, OrdinalJob), allocations: DictType(StringType, OrdinalAlloc), shifts: DictType(StringType, OrdinalShift),
    marks: DictType(StringType, OrdinalMark), wip: DictType(StringType, FloatType), counts: DictType(StringType, OptionType(FloatType)),
    load: DictType(StringType, FloatType),
});

/** Every collection a row holds, empty: a row names the few it fills. */
const ORDINAL_EMPTY = {
    jobs: new Map(), allocations: new Map(), shifts: new Map(), marks: new Map(), wip: new Map(), counts: new Map(), load: new Map(),
};

/** The jobs, bindery slots, loads and gates of a six-phase workflow. */
export const planOrdinalOrders = e3.input("plan_ordinal_orders", DictType(StringType, OrdinalOrderRow), variant("value", new Map([
    ["j6188", { ...ORDINAL_EMPTY, series: "job", label: "J-6188", value: some("96 k sheets"), sub: none,
      jobs: new Map([
          ["plates", { label: "PLATES", start: "PREPRESS", end: "PLATES", state: variant("actual", null) }],
          ["print", { label: "PRINT · J-4642", start: "PRINT", end: "FINISH", state: variant("in-progress", null) }],
          ["deliver", { label: "BIND + DELIVER", start: "BIND", end: "DELIVER", state: variant("proposed", variant("recommended", null)) }],
      ]) }],
    ["j6204", { ...ORDINAL_EMPTY, series: "job", label: "J-6204", value: some("54 k sheets"), sub: none,
      jobs: new Map([
          ["prepress", { label: "PREPRESS", start: "PREPRESS", end: "PREPRESS", state: variant("actual", null) }],
          ["print", { label: "PRINT · J-4663", start: "PLATES", end: "BIND", state: variant("proposed", variant("recommended", null)) }],
      ]) }],
    ["bindery", { ...ORDINAL_EMPTY, series: "bindery", label: "Bindery 2", value: none, sub: some("slots"),
      allocations: new Map([
          ["a1", { phase: "PLATES", state: variant("confirmed", null) }], ["a2", { phase: "PRINT", state: variant("confirmed", null) }],
          ["a3", { phase: "PRINT", state: variant("proposed", variant("recommended", null)) }], ["a4", { phase: "BIND", state: variant("proposed", variant("recommended", null)) }],
      ]) }],
    ["load", { ...ORDINAL_EMPTY, series: "load", label: "Phase load", value: none, sub: none,
      load: new Map([["PREPRESS", 35.0], ["PLATES", 66.0], ["PRINT", 37.0], ["FINISH", 68.0], ["BIND", 39.0], ["DELIVER", 70.0]]) }],
    ["wip", { ...ORDINAL_EMPTY, series: "wip", label: "WIP · jobs", value: some("31"), sub: none,
      wip: new Map([["PREPRESS", 4.0], ["PLATES", 11.0], ["PRINT", 18.0], ["FINISH", 5.0], ["BIND", 12.0], ["DELIVER", 19.0]]) }],
    ["count", { ...ORDINAL_EMPTY, series: "count", label: "Jobs in phase", value: none, sub: none,
      counts: new Map<string, option<number>>([["PREPRESS", some(12.0)], ["PLATES", some(23.0)], ["PRINT", some(34.0)], ["FINISH", some(15.0)], ["BIND", none], ["DELIVER", some(37.0)]]) }],
    ["crew", { ...ORDINAL_EMPTY, series: "crew", label: "Crew B", value: none, sub: none,
      shifts: new Map([
          ["s1", { from: "PREPRESS", to: "PLATES", label: "prepress crew", state: variant("confirmed", null) }],
          ["s2", { from: "PRINT", to: "DELIVER", label: "+ bindery crew", state: variant("proposed", variant("recommended", null)) }],
      ]) }],
    ["gates", { ...ORDINAL_EMPTY, series: "gates", label: "Gates", value: none, sub: none,
      marks: new Map([
          ["g1", { phase: "FINISH", label: "HOLD", exception: true }],
          ["g2", { phase: "DELIVER", label: "RELEASE", exception: false }],
      ]) }],
])));

/**
 * The `ordinal` axis — a workflow of six phases, each a bucket, in declared
 * order. Instants are the phase VALUES, read by name (#1436): a run's `start`
 * / `end` are phase names (an interval covers `[start, end]` in phase order —
 * on an ordinal axis the end names the LAST bucket covered, since values are
 * buckets, not edges), a tile and a gate sit in a phase, and a value a phase is
 * keyed by the phase's name — a load cell, a column, a count. There is no
 * slice range for an ordinal axis — the list IS the window, so the horizon
 * brush does not mount and the window keys idle; `now` names a phase.
 */
export const planOrdinalAxis = example({
    keywords: [
        "Plan", "axis", "ordinal", "phase", "phases", "workflow", "stage", "Plan.axis.ordinal",
        "Plan.items", "Plan.values", "instant", "values", "list", "span", "buckets", "heat", "chart", "table",
        "cards", "events", "Planner", "typed axis", "#631", "raw", "Data.bind", "bound", "e3.input",
    ],
    description: "The ordinal axis over rows bound from e3 — six workflow phases as the buckets, in declared order; jobs span phases, tiles and gates sit in them, and a value a phase, keyed by the phase, lands a heat cell, a column and a count in each",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const orders = $.let(Data.bind(planOrdinalOrders));
            const PHASES = $.const(["PREPRESS", "PLATES", "PRINT", "FINISH", "BIND", "DELIVER"], ArrayType(StringType));
            const EXCEPTION = $.const(variant("exception", null), Plan.Types.EventMarkKind);
            const MILESTONE = $.const(variant("milestone", null), Plan.Types.EventMarkKind);
            const series = $.const([
                Plan.series.section(OrdinalOrderRow, { key: "job-block", title: "Jobs", meta: "2 rows" }, [
                    Plan.series.span(OrdinalOrderRow, {
                        key: "job", title: "Jobs",
                        match: r => r.series.equal("job"),
                        label: r => r.label, id: true, value: r => r.value,
                        // `start` / `end` are String fields of each job — the read places them on the ordinal arm.
                        runs: Plan.items("jobs", { from: "start", to: "end" }, (job) => ({ label: job.label, state: job.state })),
                    }),
                ]),
                Plan.series.buckets(OrdinalOrderRow, {
                    key: "bindery", title: "Bindery",
                    match: r => r.series.equal("bindery"),
                    label: r => r.label, sub: r => r.sub,
                    events: Plan.items("allocations", { at: "phase" }, (alloc) => ({ state: alloc.state })),
                }),
                Plan.series.heat(OrdinalOrderRow, {
                    key: "load", title: "Phase load",
                    match: r => r.series.equal("load"),
                    label: r => r.label,
                    // A value a phase, keyed by the phase's name — each cell in its phase.
                    cells: Plan.heatCells(Plan.values("load", (pct) => ({ value: pct, label: some(East.Float.printFixed(pct, 0n)) })), { min: 0, max: 100, warnAt: 90 }),
                }),
                Plan.series.chart(OrdinalOrderRow, {
                    key: "wip", title: "WIP",
                    match: r => r.series.equal("wip"),
                    label: r => r.label, id: true, value: r => r.value, height: "expanded",
                    layers: [Plan.column(Plan.values("wip", (n) => ({ y: n })))],
                }),
                Plan.series.table(OrdinalOrderRow, {
                    key: "count", title: "Counts",
                    match: r => r.series.equal("count"),
                    label: r => r.label,
                    cells: Plan.tableCells(Plan.values("counts", (n) => ({ value: n }))),
                    format: Format.Number({ maximumFractionDigits: 0n }),
                }),
                Plan.series.cards(OrdinalOrderRow, {
                    key: "crew", title: "Crews",
                    match: r => r.series.equal("crew"),
                    label: r => r.label,
                    chips: Plan.items("shifts", { from: "from", to: "to" }, (shift) => ({ label: shift.label, state: shift.state })),
                }),
                Plan.series.events(OrdinalOrderRow, {
                    key: "gates", title: "Gates",
                    match: r => r.series.equal("gates"),
                    label: r => r.label, id: true,
                    marks: Plan.items("marks", { at: "phase" }, (gate) => ({
                        label: gate.label, kind: gate.exception.ifElse(() => EXCEPTION, () => MILESTONE),
                    })),
                }),
            ], ArrayType(Plan.Types.Series(OrdinalOrderRow)));
            // The declaration: the list IS the axis — one bucket per phase, `now` at PRINT.
            const axis = $.const(Plan.axis.ordinal({ values: PHASES, now: "PRINT" }));
            return (
                <Plan
                    axis={axis}
                    data={orders}
                    series={series}
                    footer={[{ text: "6 PHASES · NOW PRINT" }]}
                />
            );
        }}</Reactive>
    )),
    inputs: [],
});

// ============================================================================
// slicePlanChrome — a Plan narrowed through its one rail
//    Exercises: the rail on the timeline canvas — its `rows` source the
//    canvas's rows, by owner and by their dates, over the tasks' interval
//    index — plus the horizon brush over the canvas's own window, which
//    never narrows the rows.
// ============================================================================

/** A task on the plan — its owner and its window. */
export const SliceJob = StructType({ task: StringType, owner: StringType, start: DateTimeType, end: DateTimeType });

/** The plan's tasks, by name — a record of their own, the rows the slice's `rows` source narrows (#1344). */
export const planSliceJobs = e3.record("plan_slice_jobs", DictType(StringType, SliceJob), {
    initial: new Map([
        ["Planning",    { task: "Planning",    owner: "Team A", start: new Date("2024-01-01T00:00:00Z"), end: new Date("2024-01-15T00:00:00Z") }],
        ["Design",      { task: "Design",      owner: "Team B", start: new Date("2024-01-10T00:00:00Z"), end: new Date("2024-02-01T00:00:00Z") }],
        ["Development", { task: "Development", owner: "Team C", start: new Date("2024-01-20T00:00:00Z"), end: new Date("2024-03-15T00:00:00Z") }],
        ["Testing",     { task: "Testing",     owner: "Team A", start: new Date("2024-03-01T00:00:00Z"), end: new Date("2024-03-30T00:00:00Z") }],
    ]),
    indexes: (index) => ({
        // The tasks over the interval each runs, alone and after its owner: a range of dates the rail chooses reads every task
        // overlapping it once, an owner's beside it too.
        plan_slice_jobs_by_time: index.interval({ from: "start", to: "end" }),
        plan_slice_jobs_by_owner_time: index.interval({ on: ["owner"], from: "start", to: "end" }),
    }),
});


export const slicePlanChrome = example({
    keywords: ["Slice", "Slice.bindRecords", "rows", "Plan", "slice", "rail", "filter", "range", "brush", "timeline", "Data.bindPaged", "indexes", "interval", "e3.record", "#1344"],
    description: "Ops plan — a Plan narrowed through one Slice.bindRecords rail over tasks bound from e3: its `rows` source gives the canvas its rows, paged through the tasks' interval index and narrowed by owner and by their dates — fields of the rail the viewer sets — while the window is the canvas's own: the toolbar's dates and the horizon brush move it, and never decide which tasks are listed",
    fn: East.function([], UIComponentType, (_$) => {
        return (
            <Reactive>{$ => {
                // One rail: its `rows` source pages the tasks onto the canvas, each task once. Their dates are a field of
                // the rail, the viewer's to set: the dates on screen never narrow the tasks.
                const slice = $.let(Slice.bindRecords("ex.slice.plan.chrome", {
                    rows: {
                        source: Data.bindPaged(planSliceJobs, { indexes: ["plan_slice_jobs_by_time", "plan_slice_jobs_by_owner_time"] }),
                        label: "Tasks",
                        fields: { owner: { label: "Owner", hints: ["Team A", "Team B", "Team C"] }, start: { label: "Start" } },
                        search: [],
                        initial: { owner: ["Team A"] },
                    },
                }));
                const series = $.const([
                    Plan.series.span(SliceJob, {
                        key: "jobs", title: "Jobs",
                        label: r => r.task, id: true,
                        sub: r => some(r.owner),
                        runs: (r, k) => [Plan.run({
                            key: k, start: r.start, end: r.end,
                            label: r.task, state: variant("confirmed", null),
                        })],
                    }),
                ], ArrayType(Plan.Types.Series(SliceJob)));
                const axis = $.const(Plan.axis({
                    window: { min: new Date("2024-01-01"), max: new Date("2024-04-01") },
                    resolution: "week", now: new Date("2024-01-20"),
                }));
                return (
                    <Plan
                        axis={axis}
                        series={series}
                        slice={{ slice, affordances: ["fields", "brush"] }}
                    />
                );
            }}</Reactive>
        );
    }),
    inputs: [],
});

// ============================================================================
// planStatuses — an item's status from its map (#1541, U8)
// ============================================================================

/** How a piece of work stands, as the works record it: the app's own status, which each series' map turns into the
 *  words, the tone and the ring the Plan draws. */
export const StatusStanding = VariantType({
    blocked: NullType, done: NullType, late: NullType, noted: NullType, parked: NullType, tentative: NullType,
});
/** A job on the press, under its id: its window, its lifecycle and how it stands, where anything is to be said. */
export const StatusJob = StructType({
    title: StringType, start: DateTimeType, end: DateTimeType, state: EventStateType, standing: OptionType(StatusStanding),
});
/** A delivery slot, under its id: its week. */
export const StatusDrop = StructType({ at: DateTimeType, title: StringType, state: EventStateType, standing: OptionType(StatusStanding) });
/** A crew's shift, under its id: the weeks it covers, and its hours as they print. */
export const StatusShift = StructType({
    from: DateTimeType, to: DateTimeType, hours: StringType, state: EventStateType, standing: OptionType(StatusStanding),
});
/** A check on the press, under its id: its instant. */
export const StatusCheck = StructType({ at: DateTimeType, title: StringType, standing: OptionType(StatusStanding) });
/** A press and what is planned on it: its jobs, its deliveries, its crew's shifts and its checks. */
export const StatusPressRow = StructType({
    name: StringType,
    jobs: DictType(StringType, StatusJob), drops: DictType(StringType, StatusDrop),
    shifts: DictType(StringType, StatusShift), checks: DictType(StringType, StatusCheck),
});

/** One press over seven weeks: in each week a job, a delivery, a shift and a check that stand the same way — the
 *  first week's with nothing to say, then one of each standing. */
export const planStatusPresses = e3.record("plan_status_presses", DictType(StringType, StatusPressRow), {
    initial: new Map([
        ["P03", {
            name: "Press 3",
            jobs: new Map([
                ["j1", { title: "J-5101", start: new Date("2026-06-29T00:00:00Z"), end: new Date("2026-07-06T00:00:00Z"), state: variant("actual", null), standing: none }],
                ["j2", { title: "J-5102", start: new Date("2026-07-06T00:00:00Z"), end: new Date("2026-07-13T00:00:00Z"), state: variant("actual", null), standing: some(variant("late", null)) }],
                ["j3", { title: "J-5103", start: new Date("2026-07-13T00:00:00Z"), end: new Date("2026-07-20T00:00:00Z"), state: variant("confirmed", null), standing: some(variant("blocked", null)) }],
                ["j4", { title: "J-5104", start: new Date("2026-07-20T00:00:00Z"), end: new Date("2026-07-27T00:00:00Z"), state: variant("confirmed", null), standing: some(variant("done", null)) }],
                ["j5", { title: "J-5105", start: new Date("2026-07-27T00:00:00Z"), end: new Date("2026-08-03T00:00:00Z"), state: variant("confirmed", null), standing: some(variant("noted", null)) }],
                ["j6", { title: "J-5106", start: new Date("2026-08-03T00:00:00Z"), end: new Date("2026-08-10T00:00:00Z"), state: variant("proposed", variant("recommended", null)), standing: some(variant("parked", null)) }],
                ["j7", { title: "J-5107", start: new Date("2026-08-10T00:00:00Z"), end: new Date("2026-08-17T00:00:00Z"), state: variant("confirmed", null), standing: some(variant("tentative", null)) }],
            ]),
            drops: new Map([
                ["d1", { at: new Date("2026-06-29T00:00:00Z"), title: "D-1", state: variant("actual", null), standing: none }],
                ["d2", { at: new Date("2026-07-06T00:00:00Z"), title: "D-2", state: variant("actual", null), standing: some(variant("late", null)) }],
                ["d3", { at: new Date("2026-07-13T00:00:00Z"), title: "D-3", state: variant("confirmed", null), standing: some(variant("blocked", null)) }],
                ["d4", { at: new Date("2026-07-20T00:00:00Z"), title: "D-4", state: variant("confirmed", null), standing: some(variant("done", null)) }],
                ["d5", { at: new Date("2026-07-27T00:00:00Z"), title: "D-5", state: variant("confirmed", null), standing: some(variant("noted", null)) }],
                ["d6", { at: new Date("2026-08-03T00:00:00Z"), title: "D-6", state: variant("proposed", variant("recommended", null)), standing: some(variant("parked", null)) }],
                ["d7", { at: new Date("2026-08-10T00:00:00Z"), title: "D-7", state: variant("confirmed", null), standing: some(variant("tentative", null)) }],
            ]),
            shifts: new Map([
                ["s1", { from: new Date("2026-06-29T00:00:00Z"), to: new Date("2026-07-06T00:00:00Z"), hours: "80h", state: variant("confirmed", null), standing: none }],
                ["s2", { from: new Date("2026-07-06T00:00:00Z"), to: new Date("2026-07-13T00:00:00Z"), hours: "64h", state: variant("confirmed", null), standing: some(variant("late", null)) }],
                ["s3", { from: new Date("2026-07-13T00:00:00Z"), to: new Date("2026-07-20T00:00:00Z"), hours: "48h", state: variant("confirmed", null), standing: some(variant("blocked", null)) }],
                ["s4", { from: new Date("2026-07-20T00:00:00Z"), to: new Date("2026-07-27T00:00:00Z"), hours: "80h", state: variant("confirmed", null), standing: some(variant("done", null)) }],
                ["s5", { from: new Date("2026-07-27T00:00:00Z"), to: new Date("2026-08-03T00:00:00Z"), hours: "72h", state: variant("confirmed", null), standing: some(variant("noted", null)) }],
                ["s6", { from: new Date("2026-08-03T00:00:00Z"), to: new Date("2026-08-10T00:00:00Z"), hours: "40h", state: variant("proposed", variant("recommended", null)), standing: some(variant("parked", null)) }],
                ["s7", { from: new Date("2026-08-10T00:00:00Z"), to: new Date("2026-08-17T00:00:00Z"), hours: "80h", state: variant("confirmed", null), standing: some(variant("tentative", null)) }],
            ]),
            checks: new Map([
                ["c1", { at: new Date("2026-06-29T00:00:00Z"), title: "PLATES", standing: none }],
                ["c2", { at: new Date("2026-07-06T00:00:00Z"), title: "INK", standing: some(variant("late", null)) }],
                ["c3", { at: new Date("2026-07-13T00:00:00Z"), title: "ROLLERS", standing: some(variant("blocked", null)) }],
                ["c4", { at: new Date("2026-07-20T00:00:00Z"), title: "PROOF", standing: some(variant("done", null)) }],
                ["c5", { at: new Date("2026-07-27T00:00:00Z"), title: "WASH", standing: some(variant("noted", null)) }],
                ["c6", { at: new Date("2026-08-03T00:00:00Z"), title: "BLANKET", standing: some(variant("parked", null)) }],
                ["c7", { at: new Date("2026-08-10T00:00:00Z"), title: "SERVICE", standing: some(variant("tentative", null)) }],
            ]),
        }],
    ]),
});

/**
 * An item's status from its map (#1541): `Plan.status(words, tone, { ring? })`,
 * returned as `status` by the map of a run, a tile, a chip and a mark. The
 * works record how each piece of work stands in their own words, and one
 * function turns that into what the Plan draws: a ring in the tone's colour
 * round a bar, a tile and a chip, a mark's dot in it, and a tentative one
 * drawn open. An item with no status draws as its lifecycle alone.
 */
export const planStatuses = example({
    keywords: [
        "Plan", "Plan.status", "status", "tone", "ring", "open ring", "tentative", "success", "warning", "danger", "info",
        "neutral", "run", "tile", "chip", "mark", "Plan.items", "span", "buckets", "cards", "events", "Data.bind", "bound",
        "e3.record", "#1541",
    ],
    description: "An item's status from its map — a job, a delivery, a shift and a check each stand in the works' own words, and each series' map returns Plan.status(words, tone, { ring }) for it: a ring in the tone's colour round a bar, a tile and a chip, a mark's dot in it, and a tentative one drawn open",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const presses = $.let(Data.bind(planStatusPresses));
            // How the works' own standing shows: its words, its tone, and the open ring a tentative one draws as.
            const shown = $.const(East.function([OptionType(StatusStanding)], OptionType(Plan.Types.Status), (_$2, standing) => standing.match({
                some: (_$3, stands) => East.value(some(stands.match({
                    blocked: () => Plan.status("Blocked", "danger"),
                    done: () => Plan.status("Done", "success"),
                    late: () => Plan.status("Late", "warning"),
                    noted: () => Plan.status("Noted", "info"),
                    parked: () => Plan.status("Parked", "neutral"),
                    tentative: () => Plan.status("Tentative", "warning", { ring: true }),
                })), OptionType(Plan.Types.Status)),
                none: () => East.value(none, OptionType(Plan.Types.Status)),
            })));
            return (
                <Plan
                    axis={Plan.axis({
                        window: { min: new Date("2026-06-29T00:00:00Z"), max: new Date("2026-08-24T00:00:00Z") },
                        resolution: "week", resolutions: ["week", "day"], now: new Date("2026-07-27T00:00:00Z"),
                    })}
                    data={presses}
                    series={[
                        Plan.series.span(StatusPressRow, {
                            key: "jobs", title: "Jobs", label: (press) => press.name, sub: () => some("jobs"),
                            runs: Plan.items("jobs", { from: "start", to: "end" }, (job) => ({
                                label: job.title, state: job.state, status: shown(job.standing),
                            })),
                        }),
                        Plan.series.buckets(StatusPressRow, {
                            key: "drops", title: "Deliveries", label: () => "Deliveries",
                            events: Plan.items("drops", { at: "at" }, (drop) => ({
                                label: drop.title, state: drop.state, status: shown(drop.standing),
                            })),
                        }),
                        Plan.series.cards(StatusPressRow, {
                            key: "shifts", title: "Shifts", label: () => "Shifts",
                            chips: Plan.items("shifts", { from: "from", to: "to" }, (shift) => ({
                                label: shift.hours, state: shift.state, status: shown(shift.standing),
                            })),
                        }),
                        Plan.series.events(StatusPressRow, {
                            key: "checks", title: "Checks", label: () => "Checks",
                            marks: Plan.items("checks", { at: "at" }, (check) => ({
                                kind: "milestone", label: check.title, status: shown(check.standing),
                            })),
                        }),
                    ]}
                    footer={[{ text: "1 PRESS · 6 STATUSES" }]}
                />
            );
        }}</Reactive>
    )),
    inputs: [],
});
