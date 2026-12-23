/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { ArrayType, BooleanType, DateTimeType, DictType, East, EastTypeType, FloatType, IntegerType, NullType, OptionType, RecursiveType, SortedMap, StringType, StructType, VariantType, compareFor, isTypeEqual, none, printFor, some, toEastTypeValue, variant, type ValueTypeOf } from "@elaraai/east";
import { describeEast, Assert, TestImpl } from "@elaraai/east-node-std";
import { CellRefType, Chart, Editing, Text } from "@elaraai/east-ui/internal";
import { EventStateType, Format, Paged, StatusValueType, UIComponentType } from "@elaraai/east-ui";
import { Plan, type PlanSeriesValue } from "@elaraai/e3-ui/internal";
import * as ex from "./plan.examples.js";

const W27 = new Date("2026-06-29T00:00:00Z");
const W28 = new Date("2026-07-06T00:00:00Z");
const W29 = new Date("2026-07-13T00:00:00Z");
const W30 = new Date("2026-07-20T00:00:00Z");
const W31 = new Date("2026-07-27T00:00:00Z");
const END = new Date("2026-09-21T00:00:00Z");

// A paged source, built by hand to the row-source contract — paged data is
// bound (`Data.bindPaged`), so no package produces one: three keyed entries,
// served a window at a time in key order.
const LoadRow = StructType({ v: FloatType });
const Loads = DictType(StringType, LoadRow);
const LOADS = new Map([["a", { v: 1.0 }], ["b", { v: 2.0 }], ["c", { v: 3.0 }]]);
const LOADS_PAGE = East.function([IntegerType, IntegerType], OptionType(Loads), ($, offset, limit) => {
    const all = $.const(LOADS, Loads);
    const keys = $.let(all.toArray((_$, _v, k) => k));
    const n = $.let(keys.size());
    const start = $.let(offset.less(n).ifElse(() => offset, () => n));
    const end = $.let(start.add(limit).less(n).ifElse(() => start.add(limit), () => n));
    return some(all.getKeys(keys.slice(start, end).toSet()));
});
const LOADS_TOTAL = East.function([], OptionType(IntegerType), ($) => {
    const all = $.const(LOADS, Loads);
    return some(all.size());
});
const LOADS_SOURCE = { id: "ops", page: LOADS_PAGE, total: LOADS_TOTAL, seek: none };

describeEast("Plan", (test) => {
    Assert.examples(test, {
        planTargetState: ex.planTargetState,
        planVariants: ex.planVariants,
        planMeasures: ex.planMeasures,
        planRowDrop: ex.planRowDrop,
        planNumberAxis: ex.planNumberAxis,
        planOrdinalAxis: ex.planOrdinalAxis,
        planStatuses: ex.planStatuses,
        // From east-ui's Slice examples, which drove a Plan (#1177).
        slicePlanChrome: ex.slicePlanChrome,
    });

    // =========================================================================
    // Root + axis
    // =========================================================================

    test("root carries axis, grain, footer, dnd identity and style; data + series is the definition", $ => {
        const Row = StructType({ id: StringType });
        const data = $.const(new Map(), DictType(StringType, Row));
        const p = $.let(Plan.Root({
            axis: Plan.axis({ window: { min: W27, max: END }, resolution: "week", resolutions: ["week", "day"], now: W31, format: "W" }),
            data,
            series: [],
            grain: "group",
            id: "plan", sources: ["lib"],
            footer: [{ text: "3 EXCEPTIONS", tone: "warning", end: true }],
            style: { height: "fill", density: "compact", gutterWidth: "168px" },
        }));
        const root = $.let(p);
        // `Plan.axis({ … })` is the TIME shorthand — the arm IS the declaration (#631).
        $(Assert.equal(root.axis.getTag(), "time"));
        const axis = $.let(root.axis.unwrap("time"));
        const mode = $.let(axis.mode.unwrap("resolution"));
        $(Assert.equal(mode.window.unwrap("some").min, W27));
        $(Assert.equal(mode.window.unwrap("some").max, END));
        $(Assert.equal(mode.resolution.hasTag("week"), true));
        $(Assert.equal(mode.resolutions.length(), 2n));
        $(Assert.equal(mode.resolutions.get(1n).hasTag("day"), true));
        $(Assert.equal(axis.now.unwrap("some"), W31));
        $(Assert.equal(axis.format.unwrap("some"), "W"));
        $(Assert.equal(root.grain.unwrap("some").hasTag("group"), true));
        $(Assert.equal(root.id.unwrap("some"), "plan"));
        $(Assert.equal(root.sources.get(0n), "lib"));
        $(Assert.equal(root.footer.get(0n).tone.unwrap("some").hasTag("warning"), true));
        $(Assert.equal(root.footer.get(0n).end, true));
        $(Assert.equal(root.style.unwrap("some").height.unwrap("some"), "fill"));
        $(Assert.equal(root.style.unwrap("some").density.unwrap("some").hasTag("compact"), true));
        $(Assert.equal(root.style.unwrap("some").gutterWidth.unwrap("some"), "168px"));
        // Empty data × no series ⇒ an empty inline canvas: no blocks (#823).
        $(Assert.equal(root.rows.unwrap("inline").size(), 0n));
        // Nothing declared, nothing carried: no element callback, no bound state.
        $(Assert.equal(root.onElementClick.hasTag("none"), true));
        $(Assert.equal(root.ui.hasTag("none"), true));
    });

    test("a root with no `id` is no drop target — `none`, not an empty-string sentinel (#824)", $ => {
        const Row = StructType({ id: StringType });
        const data = $.const(new Map(), DictType(StringType, Row));
        const p = $.let(Plan.Root({
            axis: Plan.axis({ window: { min: W27, max: END }, resolution: "week" }),
            data,
            series: [],
            footer: [{ text: "RUN 412" }],
        }));
        const root = $.let(p);
        $(Assert.equal(root.id.hasTag("none"), true));
        // A footer item not pushed to the end is `false`, never `none`.
        $(Assert.equal(root.footer.get(0n).end, false));
    });

    test("a canvas states its axis window or binds a slice — there is no fit to the data (#822)", $ => {
        const Row = StructType({ id: StringType });
        const data = $.const(new Map(), DictType(StringType, Row));
        // No window and no slice: refused at BUILD time, naming the fix — the
        // same for a time axis and a number axis. An ordinal axis's list IS
        // its window.
        const refusal = (() => {
            try { Plan.Root({ axis: Plan.axis({ resolution: "week" }), data, series: [] }); return ""; }
            catch (e) { return e instanceof Error ? e.message : String(e); }
        })();
        $(Assert.equal(East.value(refusal.includes("the axis states no `window` and no `slice` is bound")), true));
        const numberRefused = (() => {
            try { Plan.Root({ axis: Plan.axis.number({ step: 1 }), data, series: [] }); return false; }
            catch { return true; }
        })();
        $(Assert.equal(East.value(numberRefused), true));
        const ordinal = $.let(Plan.Root({ axis: Plan.axis.ordinal({ values: ["P1", "P2"] }), data, series: [] }));
        $(Assert.equal(ordinal.axis.getTag(), "ordinal"));
        // A stated window builds, inline or paged alike.
        const stated = $.let(Plan.Root({ axis: Plan.axis({ window: { min: W27, max: END }, resolution: "week" }), data, series: [] }));
        $(Assert.equal(stated.axis.unwrap("time").mode.unwrap("resolution").window.hasTag("some"), true));
    });

    test("the root carries the link graph (R1); Plan.link maps over data — a key, two run refs and a quantity (#824)", $ => {
        const Row = StructType({ id: StringType });
        const TransferRow = StructType({ id: StringType, src: StringType, srcRun: StringType, dst: StringType, dstRun: StringType, sheets: FloatType });
        const transfers = $.const([
            { id: "t1", src: "p03", srcRun: "j4642", dst: "p04", dstRun: "j4624", sheets: 24.0 },
            { id: "t2", src: "p04", srcRun: "j4624", dst: "van1", dstRun: "d1", sheets: 18.0 },
        ], ArrayType(TransferRow));
        const data = $.const(new Map(), DictType(StringType, Row));
        const p = $.let(Plan.Root({
            axis: Plan.axis({ window: { min: W27, max: END }, resolution: "week" }),
            data,
            series: [],
            links: transfers.map((_$, tr) => Plan.link({
                key: tr.id,
                from: Plan.ref("presses", tr.src), fromRun: tr.srcRun,
                to: Plan.ref("presses", tr.dst), toRun: tr.dstRun,
                quantity: Plan.quantity(tr.sheets, { unit: "k sheets", format: Format.Number({ maximumFractionDigits: 0n }) }),
            })),
        }));
        const links = $.let(p.links);
        $(Assert.equal(links.length(), 2n));
        $(Assert.equal(links.get(0n).key, "t1"));
        // The ends are RUN refs — a row's id and a run's key.
        $(Assert.equal(links.get(0n).from.row, Plan.ref("presses", "p03")));
        $(Assert.equal(links.get(0n).from.run, "j4642"));
        $(Assert.equal(links.get(0n).to.row, Plan.ref("presses", "p04")));
        $(Assert.equal(links.get(0n).to.run, "j4624"));
        // ONE quantity: the value weighs the link, the unit and format print
        // its caption — there is no second, display-only string to disagree.
        const q = $.let(links.get(0n).quantity.unwrap("some"));
        $(Assert.equal(q.value, 24.0));
        $(Assert.equal(q.unit.unwrap("some"), "k sheets"));
        $(Assert.equal(q.format.unwrap("some").unwrap("number").maximumFractionDigits.unwrap("some"), 0n));
        $(Assert.equal(q.text.hasTag("none"), true));
        // A link may carry no quantity at all — it then draws at the thinnest weight, with no caption.
        const bare = $.let(Plan.link({ key: "x", from: Plan.ref("a", "1"), fromRun: "r", to: Plan.ref("a", "2"), toRun: "r" }));
        $(Assert.equal(bare.quantity.hasTag("none"), true));
    });

    test("rows DECLARE expand-in-place as pure data (R2); the render is the root's expandRender resolver", $ => {
        const rows = $.let(Plan.span({
            key: "p13", label: "H4-P13",
            expand: { height: "152px", axis: "dim" },
        }));
        const declared = $.let(rows.get(0n).expand.unwrap("some"));
        $(Assert.equal(declared.height.unwrap("some"), "152px"));
        $(Assert.equal(declared.axis.hasTag("dim"), true));
        // Defaults: axis keep, height none (the renderer's default) — the
        // empty declaration just marks the row expandable.
        const dflt = $.let(Plan.span({ key: "d", label: "D", expand: {} }));
        $(Assert.equal(dflt.get(0n).expand.unwrap("some").axis.hasTag("keep"), true));
        $(Assert.equal(dflt.get(0n).expand.unwrap("some").height.hasTag("none"), true));
        // Rows without a declaration carry none — no expand control renders.
        const bare = $.let(Plan.span({ key: "b", label: "B" }));
        $(Assert.equal(bare.get(0n).expand.hasTag("none"), true));
    });

    test("the root carries the generalized popover/hover resolvers over element refs and the expandRender", $ => {
        // ONE stored function per surface — every ref carries the row's id, so
        // one resolver covers every element kind; returning none opens no surface.
        const Row = StructType({ id: StringType });
        const popover = $.const(East.function([Plan.Types.ElementRef], OptionType(UIComponentType), ($, ref) => {
            const noBody = $.const(none, OptionType(UIComponentType));
            return ref.match({
                run: (_$, ev) => ev.run.equal("j4642").ifElse(
                    () => some(Text.Root("RUN DETAIL")),
                    () => noBody),
            }, _$ => noBody);
        }));
        const expandRender = $.const(East.function([Plan.Types.RowId], UIComponentType, (_$, _id) =>
            Text.Root("UTIL RENDER")));
        const data = $.const(new Map(), DictType(StringType, Row));
        const p = $.let(Plan.Root({
            axis: Plan.axis({ window: { min: W27, max: END }, resolution: "week" }),
            data,
            series: [],
            popover,
            expandRender,
        }));
        const root = $.let(p);
        // The stored popover resolves per ref: the named run opens, any other
        // element (a chip here) resolves none — presence is lazy, per ref.
        const runRef = $.const(variant("run", { row: Plan.ref("presses", "p03"), run: "j4642" }), Plan.Types.ElementRef);
        const chipRef = $.const(variant("chip", { row: Plan.ref("crews", "crew"), chip: "s1" }), Plan.Types.ElementRef);
        $(Assert.equal(root.popover.unwrap("some")(runRef).hasTag("some"), true));
        $(Assert.equal(root.popover.unwrap("some")(chipRef).hasTag("none"), true));
        // Hover is independent and absent here; expandRender builds the body.
        $(Assert.equal(root.hover.hasTag("none"), true));
        const body = $.let(root.expandRender.unwrap("some")(Plan.ref("presses", "p13")), UIComponentType);
        $(Assert.equal(body.unwrap().hasTag("Text"), true));
    });

    // =========================================================================
    // The row id (#822) — every payload that names a row carries it
    // =========================================================================

    test("a row id is its series and the path of entry keys — Plan.ref / Plan.sectionRef build one", $ => {
        const press = $.let(Plan.ref("press-jobs", "H1", "p03"));
        $(Assert.equal(press.getTag(), "entry"));
        $(Assert.equal(press.unwrap("entry").series, "press-jobs"));
        $(Assert.equal(press.unwrap("entry").path, ["H1", "p03"]));
        const header = $.let(Plan.sectionRef("crew-block", "H1"));
        $(Assert.equal(header.getTag(), "section"));
        $(Assert.equal(header.unwrap("section").path, ["H1"]));
        // A top-level section sits at the empty path.
        $(Assert.equal(Plan.sectionRef("vans").unwrap("section").path.size(), 0n));
    });

    test("select carries the row id", $ => {
        $(Assert.equal(East.value(isTypeEqual(Plan.Types.Root.fields.onSelect.cases.some.inputs[0], Plan.Types.RowId)), true));
    });

    test("ONE element callback over the element ref, whose every row-bound arm carries the row id (#824)", $ => {
        const Id = Plan.Types.RowId;
        const cases = Plan.Types.ElementRef.cases;
        // `onElementClick` takes the SAME ref the popover / hover resolvers do.
        $(Assert.equal(East.value(isTypeEqual(Plan.Types.Root.fields.onElementClick.cases.some.inputs[0], Plan.Types.ElementRef)), true));
        $(Assert.equal(East.value(isTypeEqual(Plan.Types.Root.fields.popover.cases.some.inputs[0], Plan.Types.ElementRef)), true));
        // The five per-kind callbacks are gone — one function, one variant.
        $(Assert.equal(East.value(["onRunClick", "onEventClick", "onMarkClick", "onChipClick", "onCellClick"]
            .some((f) => f in Plan.Types.Root.fields)), false));
        for (const arm of ["run", "event", "chip", "mark", "cell"] as const) {
            $(Assert.equal(East.value(isTypeEqual(cases[arm].fields.row, Id)), true));
        }
        // A link belongs to no one row: it names itself by key, and its two
        // ends are run refs.
        $(Assert.equal(East.value(isTypeEqual(cases.link.fields.key, StringType)), true));
        $(Assert.equal(East.value(isTypeEqual(cases.link.fields.from, Plan.Types.RunRef)), true));
        $(Assert.equal(East.value(isTypeEqual(cases.link.fields.to, Plan.Types.RunRef)), true));
        $(Assert.equal(East.value(isTypeEqual(cases.run, Plan.Types.RunRef)), true));
        $(Assert.equal(East.value(isTypeEqual(Plan.Types.GroupToggleEvent.fields.row, Id)), true));
        // The root carries it, and it runs over any arm.
        const Row = StructType({ id: StringType });
        const data = $.const(new Map(), DictType(StringType, Row));
        const onElementClick = $.const(East.function([Plan.Types.ElementRef], NullType, (_$, _ref) => null));
        const p = $.let(Plan.Root({
            axis: Plan.axis({ window: { min: W27, max: END }, resolution: "week" }),
            data, series: [], onElementClick,
        }));
        const link = $.const(variant("link", {
            key: "t1",
            from: { row: Plan.ref("presses", "p03"), run: "j4642" },
            to: { row: Plan.ref("presses", "p04"), run: "j4624" },
        }), Plan.Types.ElementRef);
        $(Assert.equal(p.onElementClick.unwrap("some")(link), null));
    });

    test("links name their ends by run ref — a row id and a run key", $ => {
        $(Assert.equal(East.value(isTypeEqual(Plan.Types.Link.fields.from, Plan.Types.RunRef)), true));
        $(Assert.equal(East.value(isTypeEqual(Plan.Types.Link.fields.to, Plan.Types.RunRef)), true));
        $(Assert.equal(East.value(isTypeEqual(Plan.Types.RunRef.fields.row, Plan.Types.RowId)), true));
    });

    test("Plan.uiState seeds a bound interaction state; the root carries the host's handle as is (#824)", $ => {
        // Omitted, every field is empty: nothing selected, every row as it
        // declares, no chart expanded, nothing to bring into view.
        const empty = $.let(Plan.uiState());
        $(Assert.equal(empty.selected.hasTag("none"), true));
        $(Assert.equal(empty.collapsed.size(), 0n));
        $(Assert.equal(empty.expanded.size(), 0n));
        $(Assert.equal(empty.charts.size(), 0n));
        $(Assert.equal(empty.focus.hasTag("none"), true));
        const seeded = $.let(Plan.uiState({
            selected: Plan.ref("presses", "H1", "p03"),
            collapsed: [Plan.ref("halls", "H2")],
            expanded: [Plan.ref("halls", "H3")],
            charts: [Plan.ref("kpi", "ontime")],
            focus: Plan.ref("presses", "H3", "p07"),
        }));
        $(Assert.equal(seeded.selected.unwrap("some"), Plan.ref("presses", "H1", "p03")));
        $(Assert.equal(seeded.collapsed, [Plan.ref("halls", "H2")]));
        $(Assert.equal(seeded.expanded, [Plan.ref("halls", "H3")]));
        $(Assert.equal(seeded.charts, [Plan.ref("kpi", "ontime")]));
        $(Assert.equal(seeded.focus.unwrap("some"), Plan.ref("presses", "H3", "p07")));
        // The lists hold the canvas's typed ids; an id's path is an Array, so
        // they are Arrays — an East Set's element must be immutable.
        $(Assert.equal(East.value(isTypeEqual(Plan.Types.UiState.fields.collapsed, ArrayType(Plan.Types.RowId))), true));
        // Folded AND opened are both overrides of the declaration — a row in
        // neither follows what it declares.
        $(Assert.equal(East.value(isTypeEqual(Plan.Types.UiState.fields.expanded, ArrayType(Plan.Types.RowId))), true));
        // A handle of State.bind's shape — here a hermetic one over a captured
        // store — rides the root unchanged: what the canvas writes through it,
        // it reads back through it.
        const store = $.let(new Map([["ui", Plan.uiState()]]), DictType(StringType, Plan.Types.UiState));
        const handle = $.const({
            read: East.function([], Plan.Types.UiState, (_$) => store.get("ui")),
            write: East.function([Plan.Types.UiState], NullType, ($, s) => { $(store.update("ui", s)); }),
            has: East.function([], BooleanType, (_$) => true),
        }, Plan.Types.UiBind);
        const Row = StructType({ id: StringType });
        const data = $.const(new Map(), DictType(StringType, Row));
        const p = $.let(Plan.Root({
            axis: Plan.axis({ window: { min: W27, max: END }, resolution: "week" }),
            data, series: [], ui: handle,
        }));
        const ui = $.let(p.ui.unwrap("some"));
        $(ui.write(seeded));
        $(Assert.equal(ui.read(), seeded));
        $(Assert.equal(ui.has(), true));
    });

    test("the root has no review and no onDrag, and a row no verdict — a drop and a move are drafts of `editing` (#880, #1260)", $ => {
        $(Assert.equal(East.value("review" in Plan.Types.Root.fields), false));
        $(Assert.equal(East.value("onDrag" in Plan.Types.Root.fields), false));
        $(Assert.equal(East.value(isTypeEqual(Plan.Types.Root.fields.editing, OptionType(Plan.Types.Editing))), true));
        // Every gesture reaches a row through the row's own flags: a drop, a move and a typed number (#1436).
        $(Assert.equal(East.value(isTypeEqual(Plan.Types.Row.fields.edits, Plan.Types.RowEdits)), true));
        $(Assert.equal(East.value(Object.keys(Plan.Types.RowEdits.fields)), ["drop", "move", "values"]));
        $(Assert.equal(East.value("approval" in Plan.Types.Row.fields), false));
    });

    test("expand renders receive the row id", $ => {
        $(Assert.equal(East.value(isTypeEqual(Plan.Types.Root.fields.expandRender.cases.some.inputs[0], Plan.Types.RowId)), true));
        $(Assert.equal(East.value(isTypeEqual(Plan.Types.Root.fields.expandGutter.cases.some.inputs[0], Plan.Types.RowId)), true));
    });

    test("a drag names its row by the id's canonical text, which parses back", $ => {
        // The shared drag grammar stays string-based: `CellRef.row` is text,
        // and a Plan writes the id's `.east` text there.
        $(Assert.equal(East.value(isTypeEqual(CellRefType.fields.row, StringType)), true));
        const id = $.let(Plan.ref("presses", "H1", "p03"));
        const text = $.let(East.print(id));
        $(Assert.equal(text.parse(Plan.Types.RowId), id));
    });

    // =========================================================================
    // Editing (#880) — every change a draft of the session; the wire itself is
    // driven from the host in plan-editing.spec.ts
    // =========================================================================

    test("every row says which gestures it takes: a series declaring `edit: { create }` takes cards and moves, `edit: true` moves only (#880, #1436)", $ => {
        const Mark = StructType({ at: DateTimeType, label: OptionType(StringType) });
        const Row = StructType({ marks: DictType(StringType, Mark) });
        const data = $.const(new Map([["a", { marks: new Map() }]]), DictType(StringType, Row));
        // A read is written where its series takes it: the series gives it its row type.
        const p = $.let(Plan.Root({
            axis: Plan.axis({ window: { min: W27, max: END }, resolution: "week" }),
            data,
            series: [
                Plan.series.events(Row, {
                    key: "plain", title: "Plain", label: (_r, k) => k,
                    marks: Plan.items("marks", { at: "at" }, (mark) => ({ kind: "milestone", label: mark.label })),
                }),
                Plan.series.events(Row, {
                    key: "dropped", title: "Dropped", label: (_r, k) => k,
                    marks: Plan.items("marks", { at: "at" }, (mark) => ({ kind: "milestone", label: mark.label })),
                    edit: { create: (drop) => ({ at: drop.at.unwrap("time"), label: none }) },
                }),
                Plan.series.events(Row, {
                    key: "moved", title: "Moved", label: (_r, k) => k, edit: true,
                    marks: Plan.items("marks", { at: "at" }, (mark) => ({ kind: "milestone", label: mark.label })),
                }),
                Plan.series.rows(Row, { key: "chrome", title: "Chrome" }, [Plan.events({ key: "ms", label: "MS" })]),
            ],
        }));
        const rows = $.let(p.rows.unwrap("inline").flatMap((_$, b) => b.rows));
        const moves = some({ items: printFor(EastTypeType)(toEastTypeValue(Mark)), resize: false });
        $(Assert.equal(rows.get(0n).edits, { drop: false, move: none, values: [] }));
        $(Assert.equal(rows.get(1n).edits, { drop: true, move: moves, values: [] }));
        $(Assert.equal(rows.get(2n).edits, { drop: false, move: moves, values: [] }));
        // A hand-built row belongs to no entry, so it takes no gesture either.
        $(Assert.equal(rows.get(3n).edits, { drop: false, move: none, values: [] }));
    });

    test("a series' edit flags its rows with the item type its read names, and whether its elements resize (#825, #1436)", $ => {
        const Job = StructType({ start: DateTimeType, end: DateTimeType });
        const Alloc = StructType({ at: DateTimeType });
        const Row = StructType({ jobs: DictType(StringType, Job), shifts: DictType(StringType, Job), allocs: DictType(StringType, Alloc) });
        const data = $.const(new Map([["a", { jobs: new Map(), shifts: new Map(), allocs: new Map() }]]), DictType(StringType, Row));
        const p = $.let(Plan.Root({
            axis: Plan.axis({ window: { min: W27, max: END }, resolution: "week" }),
            data,
            series: [
                Plan.series.span(Row, {
                    key: "jobs", title: "Jobs", label: (_r, k) => k, edit: true,
                    runs: Plan.items("jobs", { from: "start", to: "end" }, (_job, id) => ({ label: id, state: "confirmed" })),
                }),
                Plan.series.cards(Row, {
                    key: "shifts", title: "Shifts", label: (_r, k) => k, edit: true,
                    chips: Plan.items("shifts", { from: "start", to: "end" }, (_shift, id) => ({ label: id, state: "confirmed" })),
                }),
                Plan.series.buckets(Row, {
                    key: "allocs", title: "Allocs", label: (_r, k) => k, edit: true,
                    events: Plan.items("allocs", { at: "at" }, () => ({ state: "confirmed" })),
                }),
            ],
        }));
        const rows = $.let(p.rows.unwrap("inline").flatMap((_$, b) => b.rows));
        // The item type as East prints it — no `create`, so no card lands.
        const jobs = printFor(EastTypeType)(toEastTypeValue(Job));
        $(Assert.equal(rows.get(0n).edits, { drop: false, move: some({ items: jobs, resize: true }), values: [] }));
        // Two series over one item type say so alike: a job moves between their rows.
        $(Assert.equal(rows.get(1n).edits.move, some({ items: jobs, resize: true })));
        // A tile has one instant, and its items are another type.
        const allocs = $.let(rows.get(2n).edits.move.unwrap("some"));
        $(Assert.equal(allocs.resize, false));
        $(Assert.equal(allocs.items, printFor(EastTypeType)(toEastTypeValue(Alloc))));
    });

    test("a read of items is checked at build — its times fields of its items, each an instant, two for a run and one for a tile (#1436)", $ => {
        const Job = StructType({ code: IntegerType, start: DateTimeType, end: DateTimeType, notes: ArrayType(StringType) });
        const Row = StructType({ jobs: DictType(StringType, Job), names: DictType(StringType, StringType) });
        const refusal = (build: () => unknown): string => {
            try { build(); return ""; } catch (e) { return e instanceof Error ? e.message : String(e); }
        };
        const runs = (field: string, times: object) => refusal(() => Plan.series.span(Row, {
            key: "s", title: "S", label: (_r, k) => k,
            runs: Plan.items(field as never, times as never, () => ({ label: "", state: "confirmed" })),
        }));
        const tiles = (times: object) => refusal(() => Plan.series.buckets(Row, {
            key: "b", title: "B", label: (_r, k) => k,
            events: Plan.items("jobs", times as never, () => ({ state: "confirmed" })),
        }));
        $(Assert.equal(East.value(runs("jobs", { from: "begin", to: "end" })),
            'Plan.items: "jobs" names its times by "begin", which is no field of its items — name a time field of the item'));
        $(Assert.equal(East.value(runs("jobs", { from: "notes", to: "end" })),
            'Plan.items: "jobs" names "notes", an Array field of its items, as a time — a time is a DateTime or an Option of one, a Float, an Integer, a String, or a Plan.Types.Instant'));
        $(Assert.equal(East.value(runs("jobs", { from: "start", to: "start" })),
            'Plan.items: "jobs" names "start" as both its from and its to — a run\'s start and end are two fields of its items'));
        $(Assert.equal(East.value(runs("names", { from: "start", to: "end" })),
            'Plan.items: "names" holds a String, not an item — things people drag are structs, their times fields of them: read values with Plan.values("names", draw)'));
        $(Assert.equal(East.value(runs("jobs", { at: "start" })),
            'Plan.series.span "s": its runs run from a start to an end — read them with Plan.items("jobs", { from, to }, draw)'));
        $(Assert.equal(East.value(tiles({ from: "start", to: "end" })),
            'Plan.series.buckets "b": its events sit at an instant — read them with Plan.items("jobs", { at }, draw)'));
        // The right fields build.
        $(Assert.equal(East.value(runs("jobs", { from: "start", to: "end" })), ""));
        $(Assert.equal(East.value(tiles({ at: "start" })), ""));
    });

    test("edit names nothing — what it writes is its elements' read; another declaration fails the build naming the series (#1436)", $ => {
        const Job = StructType({ start: DateTimeType, end: DateTimeType });
        const Row = StructType({ jobs: DictType(StringType, Job), note: StringType });
        const refusal = (build: () => unknown): string => {
            try { build(); return ""; } catch (e) { return e instanceof Error ? e.message : String(e); }
        };
        const old = refusal(() => Plan.series.span(Row, {
            key: "c", title: "C", label: (_r, k) => k, edit: { items: "jobs", key: "key", start: "start", end: "end" } as never,
            runs: Plan.items("jobs", { from: "start", to: "end" }, (_job, id) => ({ label: id, state: "confirmed" })),
        }));
        $(Assert.equal(East.value(old),
            'Plan.series.span "c": edit names nothing — its runs\' read names the collection and its times: give edit: true, or edit: { create } to take dropped cards too'));
        // A read of a field the row lacks names the series.
        const missing = refusal(() => Plan.series.span(Row, {
            key: "d", title: "D", label: (_r, k) => k,
            runs: Plan.items("crews" as never, { from: "start", to: "end" } as never, () => ({ label: "", state: "confirmed" })),
        }));
        $(Assert.equal(East.value(missing), 'Plan.series.span "d": Plan.items reads "crews", which is no field of its rows — name a Dict field of the row'));
    });

    test("a series given `review` or `approval` fails the build: a Plan approves and rejects nothing (#1260)", $ => {
        const Row = StructType({ jobs: ArrayType(StringType) });
        const refusal = (removed: "review" | "approval", value: unknown): string => {
            try {
                (Plan.series.span as (...args: unknown[]) => unknown)(Row, {
                    key: "s", title: "S", label: () => "S", runs: () => [], [removed]: value,
                });
                return "";
            } catch (e) { return e instanceof Error ? e.message : String(e); }
        };
        const removed = (prop: string) => `Plan.series.span "s": \`${prop}\` is removed (#1260) — a Plan approves and rejects nothing: ` +
            "its changes are drafts, saved through the Plan's `record`";
        $(Assert.equal(East.value(refusal("review", { verdict: "approval" })), removed("review")));
        $(Assert.equal(East.value(refusal("approval", () => none)), removed("approval")));
    });

    test("a gesture below an entry is written back through the field its children are named by — a step-down's and a tree's (#880, #1436)", $ => {
        const Job = StructType({ start: DateTimeType, end: DateTimeType });
        const Press = StructType({ jobs: DictType(StringType, Job), runs: IntegerType });
        const Hall = StructType({ presses: DictType(StringType, Press) });
        const refusal = (build: () => unknown): string => {
            try { build(); return ""; } catch (e) { return e instanceof Error ? e.message : String(e); }
        };
        const editable = () => Plan.series.span(Press, {
            key: "presses", title: "Presses", label: (_m, k) => k, edit: true,
            runs: Plan.items("jobs", { from: "start", to: "end" }, (_job, id) => ({ label: id, state: "confirmed" })),
        });
        $(Assert.equal(East.value(refusal(() => Plan.series.span(Hall, {
            key: "halls", title: "Halls", label: (_h, k) => k, runs: _l => [],
            children: Plan.children("presses", [editable()]),
        }))), ""));
        // A recursive series walks its own children, through the field it names.
        const Tree = RecursiveType((self) => StructType({ jobs: DictType(StringType, Job), kids: DictType(StringType, self) }));
        $(Assert.equal(East.value(refusal(() => Plan.series.span(Tree, {
            key: "tree", title: "Tree", label: (_t, k) => k, children: "kids", edit: true,
            runs: Plan.items("jobs", { from: "start", to: "end" }, (_job, id) => ({ label: id, state: "confirmed" })),
        }))), ""));
        // A step-down to a field holding no child rows is refused, in its words.
        $(Assert.equal(East.value(refusal(() => Plan.series.span(Press, {
            key: "p", title: "P", label: (_m, k) => k, runs: _m => [],
            children: Plan.children("runs" as never, []),
        }))), 'Plan.children: "runs" is an Integer — child rows are a Dict, keyed by an id'));
    });

    test("the canvas's session is checked at build — a revision for a paged apply, and every callback's signature (#880); the inline `onUpdate` adapter is gone (#1541)", $ => {
        const Job = StructType({ start: DateTimeType, end: DateTimeType });
        const Row = StructType({ jobs: DictType(StringType, Job) });
        const Rows = DictType(StringType, Row);
        const data = $.const(new Map([["a", { jobs: new Map() }]]), Rows);
        const series = [Plan.series.span(Row, {
            key: "rows", title: "Rows", label: (_r, k) => k,
            runs: Plan.items("jobs", { from: "start", to: "end" }, (_job, id) => ({ label: id, state: "confirmed" })),
            edit: { create: (drop) => ({ start: drop.at.unwrap("time"), end: drop.at.unwrap("time") }) },
        })];
        const axis = Plan.axis({ window: { min: W27, max: END }, resolution: "week" });
        type Config = Parameters<typeof Plan.Root>[0];
        const refusal = (editing: NonNullable<Config["editing"]>, source: Config["data"] = data): string => {
            try { Plan.Root({ axis, data: source, series, editing }); return ""; } catch (e) { return e instanceof Error ? e.message : String(e); }
        };
        const onApply = East.function([Editing.Types.ChangeSet(Row, StringType)], Editing.Types.ApplyResult, () => variant("applied", { revision: none }));
        // A Plan saves through a record's patch door alone: the adapter that wrote a whole collection back is refused by name.
        const onUpdate = East.function([Rows], NullType, () => null);
        $(Assert.equal(East.value(refusal({ onUpdate } as never)), "Plan: `editing.onUpdate` is removed (#1541) — a Plan saves through a record's patch door alone, so one over " +
            "data that is no record does not edit: bind the record the rows are read from and give it as `record` (Record.bind(record), " +
            "its record declaring patch: mutation.patch())"));
        // A paged source without revision and refresh — the shape that
        // predates them — cannot check a batch.
        const paged = East.value({
            id: "rows",
            page: East.function([IntegerType, IntegerType], OptionType(Rows), () => none),
            total: East.function([], OptionType(IntegerType), () => none),
            seek: none,
        }, Paged.Types.Source(Rows));
        $(Assert.equal(East.value(refusal({ onApply }, paged).includes("needs its revision and refresh")), true));
        // A callback over another entry or key type is named with the signature it must have.
        const Other = StructType({ jobs: ArrayType(StringType), extra: StringType });
        const wrongApply = East.function([Editing.Types.ChangeSet(Other, StringType)], Editing.Types.ApplyResult, () => variant("applied", { revision: none }));
        $(Assert.equal(East.value(refusal({ onApply: wrongApply }).includes("editing.onApply must be an East sync or async function over Editing.Types.ChangeSet(R, K)")), true));
        const wrongPatch = East.function([Plan.Types.PatchEvent(Other)], NullType, () => null);
        $(Assert.equal(East.value(refusal({ onPatch: wrongPatch }).includes("editing.onPatch must be an East function over Plan.Types.PatchEvent(R)")), true));
        const wrongReady = East.function([Row, IntegerType], Editing.Types.Readiness, () => variant("ready", null));
        $(Assert.equal(East.value(refusal({ ready: wrongReady }).includes("editing.ready must be an East function over this canvas's entry and key (R, K)")), true));
        // The right signatures build, and the wire carries them.
        const onPatch = East.function([Plan.Types.PatchEvent(Row)], NullType, () => null);
        const ready = East.function([Row, StringType], Editing.Types.Readiness, () => variant("ready", null));
        const p = $.let(Plan.Root({ axis, data, series, editing: { onApply, onPatch, ready } }));
        const wire = $.let(p.editing.unwrap("some"));
        $(Assert.equal(wire.onApply.unwrap("some").hasTag("sync"), true));
        $(Assert.equal(wire.onPatch.hasTag("some"), true));
        $(Assert.equal(wire.ready.hasTag("some"), true));
        $(Assert.equal(wire.snapshot.unwrap("some").decodeBeast(Rows, "v2"), data));
    });

    test("the removed onDrag and review fail with the migration named (#880, #1260)", $ => {
        const Row = StructType({ v: FloatType });
        const data = $.const(new Map(), DictType(StringType, Row));
        const axis = Plan.axis({ window: { min: W27, max: END }, resolution: "week" });
        const refusal = (config: Record<string, unknown>): string => {
            try { Plan.Root({ axis, data, series: [], ...config } as Parameters<typeof Plan.Root>[0]); return ""; }
            catch (e) { return e instanceof Error ? e.message : String(e); }
        };
        const noop = East.function([], NullType, () => null);
        const drag = refusal({ onDrag: noop });
        $(Assert.equal(East.value(drag.includes("`onDrag` is removed (#880)") && drag.includes("`edit: { create }`")), true));
        const review = refusal({ review: { columnLabel: "Decision", onRerun: noop } });
        $(Assert.equal(East.value(review), "Plan: `review` is removed (#1260) — a Plan approves and rejects nothing: its changes are drafts of the " +
            "editing session, undone, redone, discarded or saved together"));
    });

    test("the removed applyMode and editing.mode fail by name: every edit waits for Save (#1536, #1584)", $ => {
        const Row = StructType({ v: FloatType });
        const data = $.const(new Map(), DictType(StringType, Row));
        const axis = Plan.axis({ window: { min: W27, max: END }, resolution: "week" });
        const refusal = (build: () => unknown): string => {
            try { build(); return ""; } catch (e) { return e instanceof Error ? e.message : String(e); }
        };
        // `applyMode` was `<Plan>`'s; `editing.mode` the canvas's session's.
        $(Assert.equal(East.value(refusal(() => Plan.Payload({ axis, data, series: [], applyMode: "auto" } as Parameters<typeof Plan.Payload>[0]))),
            "Plan: `applyMode` is removed (#1536) — every edit waits for Save: the Plan's changes are drafts, undone, redone, discarded or saved together"));
        $(Assert.equal(East.value(refusal(() => Plan.Root({ axis, data, series: [], editing: { mode: "batch" } as never }))),
            "Plan: `editing.mode` is removed (#1536) — every edit waits for Save: the session's drafts are undone, redone, discarded or saved together"));
    });

    test("Plan.Types.PatchEvent(R) is the shared patch event over whole-entry drafts (#880)", $ => {
        const Row = StructType({ v: FloatType, note: StringType });
        const event = Plan.Types.PatchEvent(Row);
        $(Assert.equal(East.value(isTypeEqual(event.fields.draftChanges, ArrayType(Editing.Types.Change(Editing.Types.DraftField(Row))))), true));
        $(Assert.equal(East.value(isTypeEqual(event.fields.domainChanges, OptionType(ArrayType(Editing.Types.Change(Row))))), true));
        $(Assert.equal(East.value(isTypeEqual(event.fields.origin, Editing.Types.Origin)), true));
        // A gesture is a drop, a move or a typed number (#1260: no verdict; #1436).
        $(Assert.equal(East.value(Object.keys(Plan.Types.Gesture.cases)), ["drop", "move", "value"]));
        $(Assert.equal(East.value(isTypeEqual(Plan.Types.Drop.fields.row, Plan.Types.RowId)), true));
        $(Assert.equal(East.value(isTypeEqual(Plan.Types.Drop.fields.at, Plan.Types.Instant)), true));
        // A move or a resize (#825) names its element, the rows it leaves and
        // joins, and the instants it takes there.
        $(Assert.equal(East.value(isTypeEqual(Plan.Types.Gesture.cases.move, Plan.Types.Move)), true));
        $(Assert.equal(East.value(Object.keys(Plan.Types.Move.fields)), ["key", "from", "to", "start", "end"]));
        $(Assert.equal(East.value(isTypeEqual(Plan.Types.Move.fields.from, Plan.Types.RowId)), true));
        $(Assert.equal(East.value(isTypeEqual(Plan.Types.Move.fields.start, Plan.Types.Instant)), true));
        $(Assert.equal(East.value(isTypeEqual(Plan.Types.RowEdits.fields.move, OptionType(Plan.Types.MoveEdits))), true));
    });

    // =========================================================================
    // Run-state truth table (the lifecycle shorthands)
    // =========================================================================

    test("run state shorthands resolve the full lifecycle ladder", $ => {
        const runs = $.let([
            Plan.run({ key: "a", start: W27, end: W28, label: "A", state: "estimated" }),
            Plan.run({ key: "b", start: W27, end: W28, label: "B", state: "added" }),
            Plan.run({ key: "c", start: W27, end: W28, label: "C", state: "recommended" }),
            Plan.run({ key: "d", start: W27, end: W28, label: "D", state: "removed" }),
            Plan.run({ key: "e", start: W27, end: W28, label: "E", state: "confirmed" }),
            Plan.run({ key: "f", start: W27, end: W28, label: "F", state: "in-progress" }),
            Plan.run({ key: "g", start: W27, end: W28, label: "G", state: "actual" }),
            Plan.run({ key: "h", start: W27, end: W28, label: "H", state: "rejected" }),
        ], ArrayType(Plan.Types.Run));
        $(Assert.equal(runs.get(0n).state.hasTag("estimated"), true));
        $(Assert.equal(runs.get(1n).state.unwrap("proposed").hasTag("added"), true));
        $(Assert.equal(runs.get(2n).state.unwrap("proposed").hasTag("recommended"), true));
        $(Assert.equal(runs.get(3n).state.unwrap("proposed").hasTag("removed"), true));
        $(Assert.equal(runs.get(4n).state.hasTag("confirmed"), true));
        $(Assert.equal(runs.get(5n).state.hasTag("in-progress"), true));
        $(Assert.equal(runs.get(6n).state.hasTag("actual"), true));
        $(Assert.equal(runs.get(7n).state.hasTag("rejected"), true));
    });

    test("run carries ONE quantity (value, unit, format, caption override), status ring, moved and a bare-name icon (#824)", $ => {
        const r = $.let(Plan.run({
            key: "r", start: W27, end: W28, label: "RUN",
            quantity: Plan.quantity(96, { unit: "k sheets", format: Format.Number({ maximumFractionDigits: 0n }) }),
            state: "actual", status: Plan.status("Over dwell", "warning"), moved: 3, icon: "truck",
        }));
        const q = $.let(r.quantity.unwrap("some"));
        $(Assert.equal(q.value, 96.0));
        $(Assert.equal(q.unit.unwrap("some"), "k sheets"));
        $(Assert.equal(q.format.unwrap("some").hasTag("number"), true));
        $(Assert.equal(q.text.hasTag("none"), true));
        $(Assert.equal(r.status.unwrap("some").tone.hasTag("warning"), true));
        $(Assert.equal(r.status.unwrap("some").label, "Over dwell"));
        $(Assert.equal(r.moved.unwrap("some"), 3n));
        $(Assert.equal(r.icon.unwrap("some").prefix, "fas"));
        $(Assert.equal(r.icon.unwrap("some").name, "truck"));
        // The display string and its numeric twin are gone — one value.
        $(Assert.equal(East.value("qty" in Plan.Types.Run.fields), false));
        // A caption override keeps the number: it still sums and weighs.
        const told = $.let(Plan.quantity(24, { unit: "k sheets", text: "−24 k sheets" }));
        $(Assert.equal(told.value, 24.0));
        $(Assert.equal(told.text.unwrap("some"), "−24 k sheets"));
        // A bare quantity is a number with nothing else declared.
        const bare = $.let(Plan.quantity(3.5));
        $(Assert.equal(bare.unit.hasTag("none"), true));
        $(Assert.equal(bare.format.hasTag("none"), true));
        // A run without one carries none.
        $(Assert.equal(Plan.run({ key: "n", start: W27, end: W28, label: "N", state: "actual" }).quantity.hasTag("none"), true));
    });

    test("an element's icon is a Font Awesome solid icon — another set is refused at build, naming the builder (#1263)", $ => {
        const refusal = (build: () => unknown): string => {
            try { build(); return ""; } catch (e) { return e instanceof Error ? e.message : String(e); }
        };
        const refused = (where: string) => `${where}: \`far bookmark\` is not a Font Awesome solid icon (#1263) — East UI draws solid icons only: ` +
            "use a solid one, as `{ prefix: \"fas\", name: \"bookmark\" }`";
        // A `{ prefix, name }` pair, which the types hold to "fas" — and an
        // Icon value, whose prefix they leave a string: the refusal holds both.
        const pair = { prefix: "far", name: "bookmark" } as never;
        const value = { prefix: "far", name: "bookmark", label: none, style: none };
        $(Assert.equal(East.value(refusal(() => Plan.run({ key: "r", start: W27, end: W28, label: "R", state: "actual", icon: pair }))), refused("Plan.run icon")));
        $(Assert.equal(East.value(refusal(() => Plan.event({ key: "e", at: W27, state: "confirmed", icon: value }))), refused("Plan.event icon")));
        $(Assert.equal(East.value(refusal(() => Plan.chip({ key: "c", from: W27, to: W28, label: "C", state: "confirmed", icon: pair }))), refused("Plan.chip icon")));
        $(Assert.equal(East.value(refusal(() => Plan.mark({ key: "m", at: W27, kind: "milestone", icon: value }))), refused("Plan.mark icon")));
        // A series' card icon is refused as a Plan's icon.
        const Row = StructType({ v: FloatType });
        $(Assert.equal(East.value(refusal(() => Plan.series.events(Row, { key: "marks", title: "Marks", icon: pair, label: (_r, k) => k, marks: _r => [] }))),
            refused("Plan icon")));
        // A solid pair, a solid Icon value and a bare name build as they did.
        const chip = $.let(Plan.chip({ key: "c", from: W27, to: W28, label: "C", state: "confirmed", icon: { prefix: "fas", name: "bookmark" } }));
        $(Assert.equal(chip.icon.unwrap("some").prefix, "fas"));
        $(Assert.equal(chip.icon.unwrap("some").name, "bookmark"));
        const mark = $.let(Plan.mark({ key: "m", at: W27, kind: "milestone", icon: { prefix: "fas", name: "flag", label: none, style: none } }));
        $(Assert.equal(mark.icon.unwrap("some").name, "flag"));
        $(Assert.equal(Plan.event({ key: "e", at: W27, state: "confirmed", icon: "truck" }).icon.unwrap("some").prefix, "fas"));
    });

    // =========================================================================
    // Composition — the kind factories' row streams (hand-built rows)
    // =========================================================================

    test("span nesting composes into ONE stream — each parent followed by its subtree, ids carrying the path", $ => {
        const rows = $.let(Plan.span({
            key: "contract", label: "Contract", rows: [
                Plan.span({ key: "m1", label: "M1", runs: [
                    Plan.run({ key: "r1", start: W27, end: W28, label: "R1", state: "actual" }),
                ] }),
                Plan.span({ key: "m2", label: "M2", rows: [
                    Plan.span({ key: "m2a", label: "M2A", runs: [
                        Plan.run({ key: "r2", start: W28, end: W29, label: "R2", state: "confirmed" }),
                    ] }),
                ] }),
            ],
        }));
        // Pre-order: the parent, then its subtree, in authored order.
        $(Assert.equal(rows.map((_$, r) => r.gutter.label), ["Contract", "M1", "M2", "M2A"]));
        // A hand-built row's id is provisional — no series yet (a
        // `Plan.series.rows` names it) — and its path is the keys that lead to it.
        $(Assert.equal(rows.get(0n).id, Plan.ref("", "contract")));
        $(Assert.equal(rows.get(1n).id, Plan.ref("", "contract", "m1")));
        $(Assert.equal(rows.get(3n).id, Plan.ref("", "contract", "m2", "m2a")));
        $(Assert.equal(rows.get(0n).parent.hasTag("none"), true));
        $(Assert.equal(rows.get(1n).parent.unwrap("some"), Plan.ref("", "contract")));
        $(Assert.equal(rows.get(2n).parent.unwrap("some"), Plan.ref("", "contract")));
        // A nested parent keeps its own children.
        $(Assert.equal(rows.get(3n).parent.unwrap("some"), Plan.ref("", "contract", "m2")));
    });

    test("two hand-built rows under ONE key both stay in the stream — never a silent drop", $ => {
        // The stream keeps every row; the two share an id, which the renderer
        // draws as a row diagnostic (#811) rather than losing one.
        const merged = $.let(Plan.group({
            key: "g", label: "G", rows: [
                Plan.span({ key: "dup", label: "first" }),
                Plan.span({ key: "dup", label: "second" }),
            ],
        }));
        $(Assert.equal(merged.size(), 3n));
        $(Assert.equal(merged.get(1n).gutter.label, "first"));
        $(Assert.equal(merged.get(2n).gutter.label, "second"));
        $(Assert.equal(merged.get(1n).id, merged.get(2n).id));
    });

    test("gutter and row envelope fields round-trip", $ => {
        const MeasureRow = StructType({ week: DateTimeType, pct: FloatType });
        const series = $.const([
            { week: W27, pct: 10.0 }, { week: W28, pct: 20.0 }, { week: W29, pct: 30.0 },
        ], ArrayType(MeasureRow));
        const rows = $.let(Plan.chart({
            key: "ontime", label: "ON-TIME", id: true, sub: "demand", value: "94.2%",
            meta: "8 rs", stacked: true, pinned: true, status: "warning",
            swatches: [{ color: "teal.solid", label: "col" }],
            expand: { height: "152px", axis: "dim" },
            layers: Chart.Line(series, { x: r => r.week, y: r => r.pct }),
        }));
        const row = $.let(rows.get(0n));
        $(Assert.equal(row.gutter.label, "ON-TIME"));
        $(Assert.equal(row.gutter.id, true));
        $(Assert.equal(row.gutter.sub.unwrap("some"), "demand"));
        $(Assert.equal(row.gutter.value.unwrap("some"), "94.2%"));
        $(Assert.equal(row.gutter.meta.unwrap("some"), "8 rs"));
        $(Assert.equal(row.gutter.stacked, true));
        $(Assert.equal(row.gutter.swatches.get(0n).color, "teal.solid"));
        $(Assert.equal(row.pinned, true));
        $(Assert.equal(row.status.unwrap("some").hasTag("warning"), true));
        const expand = $.let(row.expand.unwrap("some"));
        $(Assert.equal(expand.height.unwrap("some"), "152px"));
        $(Assert.equal(expand.axis.hasTag("dim"), true));
        // The flags are Booleans (#824): an undeclared one is `false` — `none`
        // used to mean false too, a third state nothing distinguished.
        const plain = $.let(Plan.span({ key: "p", label: "P" }).get(0n));
        $(Assert.equal(plain.gutter.id, false));
        $(Assert.equal(plain.gutter.stacked, false));
        $(Assert.equal(plain.pinned, false));
        $(Assert.equal(plain.collapsed, false));
    });

    test("a hand-built row given `approval` fails the build: a Plan approves and rejects nothing (#1260)", $ => {
        const refusal = (() => {
            try { Plan.span({ key: "p", label: "P", approval: "pending" } as Parameters<typeof Plan.span>[0]); return ""; }
            catch (e) { return e instanceof Error ? e.message : String(e); }
        })();
        $(Assert.equal(East.value(refusal), "Plan: a hand-built row gives `approval`, which is removed (#1260) — a Plan approves and rejects nothing"));
    });

    // =========================================================================
    // Rollup band math
    // =========================================================================

    test("nesting parents DECLARE their rollup; bands are renderer-derived, their sums per the runs' units", $ => {
        // The IR carries the declaration (Table's column-aggregate idiom on
        // the span channel); the renderer derives the ×k band values from the
        // subtree's runs — never precomputed expressions. A quantity carries
        // its own unit (#824), so the parent declares none.
        const rows = $.let(Plan.span({
            key: "p", label: "P", rollup: "union", rows: [
                Plan.span({ key: "a", label: "A", runs: [
                    Plan.run({ key: "ra", start: W27, end: W29, label: "RA", quantity: Plan.quantity(96, { unit: "k sheets" }), state: "actual" }),
                ] }),
            ],
        }));
        const kind = $.let(rows.get(0n).kind.unwrap("span"));
        $(Assert.equal(kind.rollup.unwrap("some").hasTag("union"), true));
        $(Assert.equal(East.value("unit" in Plan.Types.RowKind.cases.span.fields), false));
        $(Assert.equal(kind.runs.length(), 0n));
        $(Assert.equal(rows.get(1n).kind.unwrap("span").runs.get(0n).quantity.unwrap("some").unit.unwrap("some"), "k sheets"));
        // Leaves declare no rollup.
        $(Assert.equal(rows.get(1n).kind.unwrap("span").rollup.hasTag("none"), true));
        const byStatus = $.let(Plan.span({
            key: "q", label: "Q", rollup: "byStatus", rows: [
                Plan.span({ key: "b", label: "B", runs: [
                    Plan.run({ key: "r1", start: W27, end: W29, label: "R1", state: "actual" }),
                ] }),
            ],
        }));
        $(Assert.equal(byStatus.get(0n).kind.unwrap("span").rollup.unwrap("some").hasTag("byStatus"), true));
    });

    // =========================================================================
    // Heat aggregation + table subtotals
    // =========================================================================

    test("heat parents DECLARE their aggregate and the scale their derived cells paint on — the ROW's (#824)", $ => {
        // The renderer derives the per-bucket values from the children — the
        // parent's IR carries the mode and, on the KIND, the scale; its cells
        // arm is empty and carries none (it used to carry the scale).
        const rows = $.let(Plan.heat({
            key: "hall", label: "Hall", aggregate: "mean", scale: { min: 0, max: 100 }, rows: [
                Plan.heat({ key: "a", label: "A", cells: Plan.heatCells([
                    { at: Plan.at.time(W27), value: some(40.0), label: none }, { at: Plan.at.time(W28), value: some(60.0), label: none },
                ], { min: 0, max: 100, warnAt: 90 }) }),
            ],
        }));
        const kind = $.let(rows.get(0n).kind.unwrap("heat"));
        $(Assert.equal(kind.aggregate.unwrap("some").hasTag("mean"), true));
        $(Assert.equal(kind.scale.unwrap("some").min.unwrap("some"), 0.0));
        $(Assert.equal(kind.scale.unwrap("some").max.unwrap("some"), 100.0));
        $(Assert.equal(kind.scale.unwrap("some").warnAt.hasTag("none"), true));
        const cells = $.let(kind.cells.unwrap("heat"));
        $(Assert.equal(cells.cells.length(), 0n));
        $(Assert.equal(cells.scale.min.hasTag("none"), true));
        // The child keeps its real cells, on the scale its arm declares.
        const child = $.let(rows.get(1n).kind.unwrap("heat"));
        $(Assert.equal(child.cells.unwrap("heat").cells.length(), 2n));
        $(Assert.equal(child.cells.unwrap("heat").scale.warnAt.unwrap("some"), 90.0));
        // A leaf declares no parent scale.
        $(Assert.equal(child.scale.hasTag("none"), true));
    });

    test("table parents DECLARE their subtotal mode + shared Format spec; cells carry raw values", $ => {
        const rows = $.let(Plan.table({
            key: "dlv", label: "Deliveries", aggregate: "sum",
            format: Format.Number({ maximumFractionDigits: 0n }),
            rows: [
                Plan.table({ key: "a", label: "A", cells: Plan.tableCells([
                    { at: W27, value: some(96.0) }, { at: W28, value: some(-4.0) },
                ]) }),
                Plan.table({ key: "b", label: "B", cells: Plan.tableCells([
                    { at: W27, value: some(54.0) }, { at: W28, value: none },
                ]) }),
            ],
        }));
        const kind = $.let(rows.get(0n).kind.unwrap("table"));
        // The parent carries the declaration; the renderer derives the cells
        // and prints every numeral through the shared `TickFormatType` spec.
        $(Assert.equal(kind.series.length(), 0n));
        $(Assert.equal(kind.split.hasTag("horizontal"), true));
        $(Assert.equal(kind.aggregate.unwrap("some").hasTag("sum"), true));
        const format = $.let(kind.format.unwrap("some").unwrap("number"));
        $(Assert.equal(format.maximumFractionDigits.unwrap("some"), 0n));
        // The `cells` sugar wraps into ONE unstyled series; leaf cells carry
        // raw values — text and tone are renderer-derived (explicit
        // overrides stay `none` from the builder).
        const leafA = $.let(rows.get(1n).kind.unwrap("table").series.get(0n).cells);
        $(Assert.equal(leafA.get(1n).value.unwrap("some"), -4.0));
        $(Assert.equal(leafA.get(1n).text.hasTag("none"), true));
        $(Assert.equal(leafA.get(1n).tone.hasTag("none"), true));
        $(Assert.equal(rows.get(1n).kind.unwrap("table").series.get(0n).tone.hasTag("none"), true));
        const leafB = $.let(rows.get(2n).kind.unwrap("table").series.get(0n).cells);
        $(Assert.equal(leafB.get(1n).value.hasTag("none"), true));
    });

    test("multi-series table rows declare per-position style ONCE; cells stay raw", $ => {
        const rows = $.let(Plan.table({
            key: "lot", label: "Lot", split: "vertical",
            format: Format.Number({ maximumFractionDigits: 0n }),
            series: [
                Plan.tableSeries({ strong: true, rollup: true,
                    cells: Plan.tableCells([{ at: W27, value: some(96.0) }]) }),
                Plan.tableSeries({ tone: "muted",
                    format: Format.Number({ signDisplay: "always" }),
                    cells: Plan.tableCells([{ at: W27, value: some(-8.0) }]) }),
            ],
        }));
        const kind = $.let(rows.get(0n).kind.unwrap("table"));
        $(Assert.equal(kind.split.hasTag("vertical"), true));
        $(Assert.equal(kind.series.length(), 2n));
        const s0 = $.let(kind.series.get(0n));
        $(Assert.equal(s0.strong, true));
        $(Assert.equal(s0.rollup, true));
        $(Assert.equal(s0.format.hasTag("none"), true));
        $(Assert.equal(s0.cells.get(0n).value.unwrap("some"), 96.0));
        const s1 = $.let(kind.series.get(1n));
        $(Assert.equal(s1.tone.unwrap("some").hasTag("muted"), true));
        $(Assert.equal(s1.format.unwrap("some").unwrap("number").signDisplay.unwrap("some").hasTag("always"), true));
        $(Assert.equal(s1.cells.get(0n).value.unwrap("some"), -8.0));
        // Undeclared flags are `false` (#824), and a numeral folds by `sum`.
        $(Assert.equal(s1.strong, false));
        $(Assert.equal(s1.rollup, false));
        $(Assert.equal(s1.fold.hasTag("sum"), true));
    });

    test("tableCells carries raw values with renderer-owned text and tone", $ => {
        const cells = $.let(Plan.tableCells([{ at: W27, value: some(1.5) }]));
        $(Assert.equal(cells.get(0n).value.unwrap("some"), 1.5));
        $(Assert.equal(cells.get(0n).text.hasTag("none"), true));
        $(Assert.equal(cells.get(0n).tone.hasTag("none"), true));
    });

    // =========================================================================
    // Buckets, cards, events
    // =========================================================================

    test("bucket rows carry lanes and the full event grammar", $ => {
        const rows = $.let(Plan.buckets({
            key: "van", label: "Van",
            lanes: [Plan.lane({ key: "am", label: "AM" }), Plan.lane({ key: "pm" })],
            events: [Plan.event({
                key: "e1", at: W27, lane: "am", label: "X", state: "recommended",
                status: Plan.status("Late", "warning"), color: "teal.solid", colorPalette: "teal",
                stretch: "horizontal", content: { horizontal: "center", vertical: "end" },
                animation: "pulse",
            })],
            markers: [Plan.marker({ at: W28, lane: "pm", message: "breach" })],
        }));
        const b = $.let(rows.get(0n).kind.unwrap("buckets"));
        $(Assert.equal(b.lanes.length(), 2n));
        $(Assert.equal(b.lanes.get(0n).label.unwrap("some"), "AM"));
        $(Assert.equal(b.lanes.get(1n).label.hasTag("none"), true));
        const e = $.let(b.events.get(0n));
        $(Assert.equal(e.lane.unwrap("some"), "am"));
        $(Assert.equal(e.state.unwrap("proposed").hasTag("recommended"), true));
        $(Assert.equal(e.status.unwrap("some").tone.hasTag("warning"), true));
        $(Assert.equal(e.color.unwrap("some"), "teal.solid"));
        $(Assert.equal(e.colorPalette.unwrap("some").hasTag("teal"), true));
        $(Assert.equal(e.stretch.unwrap("some").hasTag("horizontal"), true));
        $(Assert.equal(e.content.unwrap("some").horizontal.unwrap("some").hasTag("center"), true));
        $(Assert.equal(e.content.unwrap("some").vertical.unwrap("some").hasTag("end"), true));
        $(Assert.equal(e.animation.unwrap("some").hasTag("pulse"), true));
        const m = $.let(b.markers.get(0n));
        $(Assert.equal(m.lane.unwrap("some"), "pm"));
        $(Assert.equal(m.status.hasTag("danger"), true));
        $(Assert.equal(m.message, "breach"));
    });

    test("cards chips and event marks round-trip; markKind.decision carries applied", $ => {
        const cardRows = $.let(Plan.cards({
            key: "crew", label: "Crew", chips: [
                Plan.chip({ key: "c1", from: W27, to: W29, label: "80h", state: "removed" }),
            ],
        }));
        const chip = $.let(cardRows.get(0n).kind.unwrap("cards").chips.get(0n));
        $(Assert.equal(chip.from.unwrap("time"), W27));
        $(Assert.equal(chip.to.unwrap("time"), W29));
        $(Assert.equal(chip.state.unwrap("proposed").hasTag("removed"), true));
        const eventRows = $.let(Plan.events({
            key: "ms", label: "MS", marks: [
                Plan.mark({ key: "m1", at: W28, kind: "milestone", label: "GO" }),
                Plan.mark({ key: "m2", at: W29, kind: Plan.markKind.decision(true) }),
                Plan.mark({ key: "m3", at: W30, kind: "exception" }),
            ],
        }));
        const marks = $.let(eventRows.get(0n).kind.unwrap("events").marks);
        $(Assert.equal(marks.get(0n).kind.hasTag("milestone"), true));
        $(Assert.equal(marks.get(0n).label.unwrap("some"), "GO"));
        $(Assert.equal(marks.get(1n).kind.unwrap("decision").applied, true));
        $(Assert.equal(marks.get(2n).kind.hasTag("exception"), true));
    });

    // =========================================================================
    // Chart consumption
    // =========================================================================

    test("chart rows consume Chart layers as {t, y} data with axes and channels", $ => {
        const MeasureRow = StructType({ week: DateTimeType, pct: FloatType });
        const series = $.const([
            { week: W27, pct: 10.0 }, { week: W28, pct: 20.0 }, { week: W29, pct: 30.0 },
        ], ArrayType(MeasureRow));
        const rows = $.let(Plan.chart({
            key: "c", label: "C", height: Plan.fixed("120px"), expandedHeight: "96px", expandable: true,
            // The Chart.Root y-axis vocabulary, verbatim (domain / tickValues / format).
            left: { domain: [0, 160], tickValues: [0, 80, 160], format: Chart.format.number() },
            right: { tickValues: [0, 20, 40] },
            layers: [
                Plan.layer(Chart.Line(series, { x: r => r.week, y: r => r.pct }), { breach: { below: 15 } }),
                Plan.layer(Chart.Scatter(series, { x: r => r.week, y: r => r.pct }), { axis: "right" }),
                Chart.refLine({ y: 100, label: "TARGET" }),
                Chart.refBand({ x: [W27, W28], label: "CRUNCH" }),
                Chart.refDot({ x: W28, y: 20, label: "LOW" }),
            ],
        }));
        const chart = $.let(rows.get(0n).kind.unwrap("chart"));
        $(Assert.equal(chart.height.unwrap("fixed"), "120px"));
        // The expanded state's pixel override (default 88 when `none`).
        $(Assert.equal(chart.expandedHeight.unwrap("some"), "96px"));
        $(Assert.equal(chart.expandable, true));
        // The IR carries the Chart axis types — ChartTickValuesType /
        // ChartDomainType number arms — never a hand-rolled twin.
        $(Assert.equal(chart.left.unwrap("some").tickValues.unwrap("some").unwrap("number").length(), 3n));
        $(Assert.equal(chart.left.unwrap("some").domain.unwrap("some").unwrap("number").min, 0.0));
        $(Assert.equal(chart.left.unwrap("some").domain.unwrap("some").unwrap("number").max, 160.0));
        $(Assert.equal(chart.right.unwrap("some").domain.hasTag("none"), true));
        // Axis format is the CHART contract (`Chart.format.*` — ValueFormatType).
        $(Assert.equal(chart.left.unwrap("some").format.unwrap("some").hasTag("number"), true));
        $(Assert.equal(chart.layers.length(), 5n));
        const line = $.let(chart.layers.get(0n).unwrap("line"));
        $(Assert.equal(line.points.length(), 3n));
        $(Assert.equal(line.points.get(0n).t.unwrap("time"), W27));
        $(Assert.equal(line.points.get(0n).y, 10.0));
        $(Assert.equal(line.axis.hasTag("left"), true));
        $(Assert.equal(line.breach.unwrap("some").unwrap("below"), 15.0));
        // A line is a level: a bucket folds its points by their mean (#824).
        $(Assert.equal(line.fold.hasTag("mean"), true));
        const scatter = $.let(chart.layers.get(1n).unwrap("scatter"));
        $(Assert.equal(scatter.axis.hasTag("right"), true));
        const refLine = $.let(chart.layers.get(2n).unwrap("refLine"));
        $(Assert.equal(refLine.y, 100.0));
        $(Assert.equal(refLine.label.unwrap("some"), "TARGET"));
        const refBand = $.let(chart.layers.get(3n).unwrap("refBand"));
        $(Assert.equal(refBand.x.unwrap("some").from.unwrap("time"), W27));
        $(Assert.equal(refBand.x.unwrap("some").to.unwrap("time"), W28));
        const refDot = $.let(chart.layers.get(4n).unwrap("refDot"));
        $(Assert.equal(refDot.t.unwrap("time"), W28));
        $(Assert.equal(refDot.y, 20.0));
    });

    test("stacked columns carry their names and their stack; spark is the default height", $ => {
        const MeasureRow = StructType({ week: DateTimeType, pct: FloatType });
        const series = $.const([
            { week: W27, pct: 10.0 }, { week: W28, pct: 20.0 }, { week: W29, pct: 30.0 },
        ], ArrayType(MeasureRow));
        const rows = $.let(Plan.chart({
            key: "out", label: "OUT",
            layers: [
                Chart.Column(series, { x: r => r.week, y: r => r.pct }, { stack: "out", key: "H1" }),
                Chart.Column(series, { x: r => r.week, y: r => r.pct }, { stack: "out", key: "H2" }),
                Chart.Column(series, { x: r => r.week, y: r => r.pct }),
            ],
        }));
        const chart = $.let(rows.get(0n).kind.unwrap("chart"));
        $(Assert.equal(chart.height.hasTag("spark"), true));
        $(Assert.equal(chart.expandedHeight.hasTag("none"), true));
        // No toggle unless declared (#824 — a Boolean, `false` by default).
        $(Assert.equal(chart.expandable, false));
        // A column keeps its layer's name and its stack (#1753): the columns sharing one pile up.
        $(Assert.equal(chart.layers.get(0n).unwrap("column").style.label.unwrap("some"), "H1"));
        $(Assert.equal(chart.layers.get(0n).unwrap("column").style.stack.unwrap("some"), "out"));
        $(Assert.equal(chart.layers.get(1n).unwrap("column").style.label.unwrap("some"), "H2"));
        $(Assert.equal(chart.layers.get(1n).unwrap("column").style.stack.unwrap("some"), "out"));
        // One given no key is unnamed, and one given no stack piles on none.
        $(Assert.equal(chart.layers.get(2n).unwrap("column").style.label.hasTag("none"), true));
        $(Assert.equal(chart.layers.get(2n).unwrap("column").style.stack.hasTag("none"), true));
        // A column is an amount: a bucket folds its points by their sum.
        $(Assert.equal(chart.layers.get(0n).unwrap("column").fold.hasTag("sum"), true));
    });

    test("a chart layer keeps how it draws — its own styling, which a Plan.layer channel overrides; a split names each series and keeps the colours chosen for them (#1753)", $ => {
        const PressWeek = StructType({ week: DateTimeType, press: StringType, out: FloatType, planned: FloatType });
        const weeks = $.const([
            { week: W27, press: "P1", out: 10.0, planned: 12.0 }, { week: W27, press: "P2", out: 20.0, planned: 18.0 },
            { week: W28, press: "P1", out: 12.0, planned: 14.0 }, { week: W28, press: "P2", out: 18.0, planned: 16.0 },
        ], ArrayType(PressWeek));
        const layers = $.let(Plan.chart({ key: "c", label: "C", layers: [
            // Every part of a line's styling, as Chart.Root takes it.
            Chart.Line(weeks, { x: r => r.week, y: r => r.out }, {
                key: "Output", color: "teal.solid", curve: "monotoneX", width: 2, dash: "6 4", dots: true,
                opacity: 0.6, legend: false, tooltip: false, order: 2,
            }),
            // A wrap's channels win over the layer's own; what it leaves unsaid, the layer keeps.
            Plan.layer(Chart.Area(weeks, { x: r => r.week, y: r => r.out }, { key: "Area", color: "teal.solid", fillOpacity: 0.3, curve: "step" }),
                { label: "Planned", color: "orange.solid", stack: "out", order: 1 }),
            // A split names each series by its value, and keeps the colour chosen for one.
            Chart.Line(weeks, { x: r => r.week, y: r => r.out, by: r => r.press, colors: { P2: "purple.solid" } }),
            // A wide split names each series by its column.
            Chart.Column(weeks, { x: r => r.week, columns: { Printed: r => r.out, Planned: r => r.planned } }, { stack: "sheets" }),
            Chart.Scatter(weeks, { x: r => r.week, y: r => r.out }, { size: 4 }),
            Chart.Band(weeks, { x: r => r.week, low: r => r.out, high: r => r.planned }, { key: "Range", fillOpacity: 0.15 }),
        ] }).get(0n).kind.unwrap("chart").layers);
        $(Assert.equal(layers.get(0n).unwrap("line").style, {
            label: some("Output"), color: some("teal.solid"), curve: some(variant("monotoneX", null)), width: some(2.0),
            dash: some("6 4"), dots: true, fillOpacity: none, opacity: some(0.6), size: none, stack: none,
            legend: false, tooltip: false, order: some(2.0),
        }));
        $(Assert.equal(layers.get(1n).unwrap("area").style, {
            label: some("Planned"), color: some("orange.solid"), curve: some(variant("step", null)), width: none,
            dash: none, dots: false, fillOpacity: some(0.3), opacity: none, size: none, stack: some("out"),
            legend: true, tooltip: true, order: some(1.0),
        }));
        // P1 has no colour of its own: the canvas gives it the next series colour.
        $(Assert.equal(layers.get(2n).unwrap("line").style.label, some("P1")));
        $(Assert.equal(layers.get(2n).unwrap("line").style.color, none));
        $(Assert.equal(layers.get(3n).unwrap("line").style.label, some("P2")));
        $(Assert.equal(layers.get(3n).unwrap("line").style.color, some("purple.solid")));
        $(Assert.equal(layers.get(4n).unwrap("column").style.label, some("Printed")));
        $(Assert.equal(layers.get(5n).unwrap("column").style.label, some("Planned")));
        $(Assert.equal(layers.get(5n).unwrap("column").style.stack, some("sheets")));
        // A scatter keeps its dots' radius; a layer given no key is unnamed, drawn in its mark's own ink.
        $(Assert.equal(layers.get(6n).unwrap("scatter").style.size, some(4.0)));
        $(Assert.equal(layers.get(6n).unwrap("scatter").style.label, none));
        $(Assert.equal(layers.get(7n).unwrap("band").style.label, some("Range")));
        $(Assert.equal(layers.get(7n).unwrap("band").style.fillOpacity, some(0.15)));
        // A layer that says nothing of how it draws keeps nothing: its mark's own look.
        $(Assert.equal(Plan.chart({ key: "p", label: "P", layers: Chart.Line(weeks, { x: r => r.week, y: r => r.out }) })
            .get(0n).kind.unwrap("chart").layers.get(0n).unwrap("line").style, {
            label: none, color: none, curve: none, width: none, dash: none, dots: false, fillOpacity: none,
            opacity: none, size: none, stack: none, legend: true, tooltip: true, order: none,
        }));
    });

    test("a scatter's points keep the size its `size` encoding gives each — a bubble's; given none, and over a row's values, each draws the layer's dot (#1753)", $ => {
        const Lot = StructType({ week: DateTimeType, out: FloatType, sheets: FloatType });
        const lots = $.const([
            { week: W27, out: 10.0, sheets: 400.0 }, { week: W28, out: 12.0, sheets: 100.0 },
        ], ArrayType(Lot));
        const layers = $.let(Plan.chart({ key: "c", label: "C", layers: [
            Chart.Scatter(lots, { x: r => r.week, y: r => r.out, size: r => r.sheets }),
            Chart.Scatter(lots, { x: r => r.week, y: r => r.out }, { size: 4 }),
        ] }).get(0n).kind.unwrap("chart").layers);
        $(Assert.equal(layers.get(0n).unwrap("scatter").points.map((_$, p) => p.size), [some(400.0), some(100.0)]));
        $(Assert.equal(layers.get(1n).unwrap("scatter").points.map((_$, p) => p.size), [none, none]));
        $(Assert.equal(layers.get(1n).unwrap("scatter").style.size, some(4.0)));
        // A row's values give each point its value alone: the layer's one dot size draws them all.
        const Row = StructType({ out: DictType(StringType, FloatType) });
        const data = $.const(new Map([["p1", { out: new Map([["A", 1.0], ["B", 2.0]]) }]]), DictType(StringType, Row));
        const p = $.let(Plan.Root({
            axis: Plan.axis.ordinal({ values: ["A", "B"] }), data,
            series: [Plan.series.chart(Row, {
                key: "dots", title: "Dots", label: (_r, k) => k,
                layers: [Plan.scatter(Plan.values("out", (v) => ({ y: v })), { size: 3 })],
            })],
        }));
        const scatter = $.let(p.rows.unwrap("inline").flatMap((_$, b) => b.rows).get(0n).kind.unwrap("chart").layers.get(0n).unwrap("scatter"));
        $(Assert.equal(scatter.points.map((_$, q) => q.y), [1.0, 2.0]));
        $(Assert.equal(scatter.points.map((_$, q) => q.size), [none, none]));
        $(Assert.equal(scatter.style.size, some(3.0)));
    });

    test("a reference line keeps its dash and takes its colour and caption through Plan.layer; a reference band spans instants, values on its axis — a target zone — or both, in its colour (#1753)", $ => {
        const layers = $.let(Plan.chart({ key: "c", label: "C", layers: [
            Chart.refLine({ y: 100, label: "TARGET", dash: "6 4" }),
            // A wrap's channels win over the line's own.
            Plan.layer(Chart.refLine({ y: 90, label: "FLOOR" }), { color: "red.solid", dash: "2 2", label: "MIN", axis: "right" }),
            Plan.layer(Chart.refBand({ y: [80, 95], label: "ON TARGET" }), { axis: "right", color: "green.solid" }),
            Chart.refBand({ x: [W27, W28], y: [10, 20] }),
            Chart.refBand({ x: [W28, W29], label: "CRUNCH" }),
        ] }).get(0n).kind.unwrap("chart").layers);
        $(Assert.equal(layers.get(0n).unwrap("refLine"), { y: 100.0, axis: variant("left", null), label: some("TARGET"), dash: some("6 4"), color: none }));
        $(Assert.equal(layers.get(1n).unwrap("refLine"), { y: 90.0, axis: variant("right", null), label: some("MIN"), dash: some("2 2"), color: some("red.solid") }));
        // A target zone: a range of values on the axis its wrap names, across the plot.
        $(Assert.equal(layers.get(2n).unwrap("refBand"),
            { x: none, y: some({ lo: 80.0, hi: 95.0 }), axis: variant("right", null), label: some("ON TARGET"), color: some("green.solid") }));
        // Both, the rectangle where they meet; a span of instants alone, as ever.
        const both = $.let(layers.get(3n).unwrap("refBand"));
        $(Assert.equal(both.x.unwrap("some").from.unwrap("time"), W27));
        $(Assert.equal(both.x.unwrap("some").to.unwrap("time"), W28));
        $(Assert.equal(both.y, some({ lo: 10.0, hi: 20.0 })));
        $(Assert.equal(layers.get(4n).unwrap("refBand").y, none));
        $(Assert.equal(layers.get(4n).unwrap("refBand").label, some("CRUNCH")));
        // A rule at an instant stays refused: an instant is an event row's, or the now-line.
        const vertical = (() => {
            try { Plan.chart({ key: "v", label: "V", layers: Chart.refLine({ x: W27 }) }); return ""; }
            catch (e) { return e instanceof Error ? e.message : String(e); }
        })();
        $(Assert.equal(East.value(vertical.includes("vertical (x) refLines are not supported")), true));
    });

    test("a chart row draws its gridlines, a legend and a tooltip unless switched off, and each axis may ask for about how many numbers it prints and name its unit (#1753)", $ => {
        const MeasureRow = StructType({ week: DateTimeType, pct: FloatType });
        const points = $.const([{ week: W27, pct: 10.0 }, { week: W28, pct: 20.0 }], ArrayType(MeasureRow));
        // Nothing said: every switch on, and an axis asks for no count and names no unit.
        const plain = $.let(Plan.chart({
            key: "p", label: "P", left: { domain: [0, 40] },
            layers: Chart.Line(points, { x: r => r.week, y: r => r.pct }),
        }).get(0n).kind.unwrap("chart"));
        $(Assert.equal(plain.grid, true));
        $(Assert.equal(plain.legend, true));
        $(Assert.equal(plain.tooltip, true));
        $(Assert.equal(plain.left.unwrap("some").numTicks, none));
        $(Assert.equal(plain.left.unwrap("some").label, none));
        // Each switched off; a count and a unit on each axis, the right's beside the tick list that places its numbers.
        const bare = $.let(Plan.chart({
            key: "b", label: "B", grid: false, legend: false, tooltip: false,
            left: { numTicks: 4, label: "k sheets" },
            right: { tickValues: [0, 50, 100], numTicks: 3, label: "%" },
            layers: Chart.Line(points, { x: r => r.week, y: r => r.pct }),
        }).get(0n).kind.unwrap("chart"));
        $(Assert.equal(bare.grid, false));
        $(Assert.equal(bare.legend, false));
        $(Assert.equal(bare.tooltip, false));
        $(Assert.equal(bare.left.unwrap("some").numTicks, some(4.0)));
        $(Assert.equal(bare.left.unwrap("some").label, some("k sheets")));
        $(Assert.equal(bare.right.unwrap("some").tickValues.unwrap("some").unwrap("number"), [0.0, 50.0, 100.0]));
        $(Assert.equal(bare.right.unwrap("some").numTicks, some(3.0)));
        $(Assert.equal(bare.right.unwrap("some").label, some("%")));
        // A series' chart rows take the same switches.
        const Row = StructType({ out: DictType(StringType, FloatType) });
        const data = $.const(new Map([["p1", { out: new Map([["A", 1.0]]) }]]), DictType(StringType, Row));
        const on = $.let(Plan.Root({
            axis: Plan.axis.ordinal({ values: ["A"] }), data,
            series: [Plan.series.chart(Row, {
                key: "out", title: "Out", label: (_r, k) => k,
                layers: [Plan.line(Plan.values("out", (v) => ({ y: v })))],
            })],
        }).rows.unwrap("inline").flatMap((_$, b) => b.rows).get(0n).kind.unwrap("chart"));
        $(Assert.equal(on.grid, true));
        $(Assert.equal(on.legend, true));
        $(Assert.equal(on.tooltip, true));
        const off = $.let(Plan.Root({
            axis: Plan.axis.ordinal({ values: ["A"] }), data,
            series: [Plan.series.chart(Row, {
                key: "out", title: "Out", label: (_r, k) => k, grid: false, tooltip: false,
                layers: [Plan.line(Plan.values("out", (v) => ({ y: v })))],
            })],
        }).rows.unwrap("inline").flatMap((_$, b) => b.rows).get(0n).kind.unwrap("chart"));
        $(Assert.equal(off.grid, false));
        $(Assert.equal(off.legend, true));
        $(Assert.equal(off.tooltip, false));
    });

    test("temporal fold: every cell builder and data layer declares how a bucket folds — defaults by meaning, overrides honoured (#824)", $ => {
        const MeasureRow = StructType({ week: DateTimeType, pct: FloatType });
        const points = $.const([{ week: W27, pct: 10.0 }, { week: W28, pct: 20.0 }], ArrayType(MeasureRow));
        // Heat is a level (mean), weight a fraction (mean), segments amounts (sum).
        $(Assert.equal(Plan.heatCells([]).unwrap("heat").fold.hasTag("mean"), true));
        $(Assert.equal(Plan.weightCells([]).unwrap("weight").fold.hasTag("mean"), true));
        $(Assert.equal(Plan.segmentCells([]).unwrap("segments").fold.hasTag("sum"), true));
        // A table numeral is an amount (sum) — on the series, the `cells`
        // sugar's included.
        $(Assert.equal(Plan.tableSeries({ cells: Plan.tableCells([]) }).fold.hasTag("sum"), true));
        const sugar = $.let(Plan.table({ key: "t", label: "T", cells: Plan.tableCells([]) }).get(0n).kind.unwrap("table"));
        $(Assert.equal(sugar.series.get(0n).fold.hasTag("sum"), true));
        // Overrides — every builder takes one, as a literal or a value.
        $(Assert.equal(Plan.heatCells([], { fold: "max" }).unwrap("heat").fold.hasTag("max"), true));
        $(Assert.equal(Plan.weightCells([], { fold: "last" }).unwrap("weight").fold.hasTag("last"), true));
        $(Assert.equal(Plan.segmentCells([], { fold: variant("mean", null) }).unwrap("segments").fold.hasTag("mean"), true));
        $(Assert.equal(Plan.tableSeries({ cells: Plan.tableCells([]), fold: "count" }).fold.hasTag("count"), true));
        const lastStock = $.let(Plan.table({ key: "s", label: "S", cells: Plan.tableCells([]), fold: "last" }).get(0n).kind.unwrap("table"));
        $(Assert.equal(lastStock.series.get(0n).fold.hasTag("last"), true));
        // The cell arms' `format` prints their values.
        const fmt = $.let(Plan.heatCells([], { format: Format.Number({ maximumFractionDigits: 0n }) }).unwrap("heat").format);
        $(Assert.equal(fmt.unwrap("some").hasTag("number"), true));
        $(Assert.equal(Plan.weightCells([]).unwrap("weight").format.hasTag("none"), true));
        // Data layers — a line and an area are levels (mean), a column an amount (sum).
        const layers = $.let(Plan.chart({ key: "c", label: "C", layers: [
            Chart.Line(points, { x: r => r.week, y: r => r.pct }),
            Chart.Area(points, { x: r => r.week, y: r => r.pct }),
            Chart.Column(points, { x: r => r.week, y: r => r.pct }),
            Plan.layer(Chart.Column(points, { x: r => r.week, y: r => r.pct }), { fold: "max" }),
            Plan.layer(Chart.Line(points, { x: r => r.week, y: r => r.pct }), { fold: "last" }),
        ] }).get(0n).kind.unwrap("chart").layers);
        $(Assert.equal(layers.get(0n).unwrap("line").fold.hasTag("mean"), true));
        $(Assert.equal(layers.get(1n).unwrap("area").fold.hasTag("mean"), true));
        $(Assert.equal(layers.get(2n).unwrap("column").fold.hasTag("sum"), true));
        $(Assert.equal(layers.get(3n).unwrap("column").fold.hasTag("max"), true));
        $(Assert.equal(layers.get(4n).unwrap("line").fold.hasTag("last"), true));
        // A `fold` beside `series` would be a second word on the same
        // positions — each `Plan.tableSeries` says its own.
        const both = (() => {
            try {
                Plan.table({ key: "x", label: "X", fold: "sum", series: [Plan.tableSeries({ cells: Plan.tableCells([]) })] });
                return "";
            } catch (e) { return e instanceof Error ? e.message : String(e); }
        })();
        $(Assert.equal(East.value(both.includes("each `Plan.tableSeries` declares its own fold")), true));
    });

    test("Chart.Bar and temporal value-axis domains are build-time errors; a numeric x is a number-arm layer", $ => {
        const NumericRow = StructType({ x: FloatType, y: FloatType });
        const CategoryRow = StructType({ site: StringType, v: FloatType });
        const MeasureRow = StructType({ week: DateTimeType, pct: FloatType });
        const numeric = $.const([{ x: 1.0, y: 10.0 }, { x: 2.0, y: 20.0 }], ArrayType(NumericRow));
        const category = $.const([{ site: "A", v: 1.0 }, { site: "B", v: 2.0 }], ArrayType(CategoryRow));
        const measures = $.const([{ week: W27, pct: 10.0 }, { week: W28, pct: 20.0 }], ArrayType(MeasureRow));
        // The guards throw at AUTHORING time — probe them in place.
        $(Assert.equal(East.value((() => {
            try {
                Plan.chart({ key: "x", label: "X", layers: Chart.Bar(category, { x: r => r.v, y: r => r.site }) });
                return false;
            } catch { return true; }
        })()), true));
        // A numeric x accessor is no longer refused (#631): it lands the layer
        // on the `number` arm, for a `Plan.axis.number` canvas to position.
        const numRows = $.let(Plan.chart({ key: "x", label: "X", layers: Chart.Line(numeric, { x: r => r.x, y: r => r.y }) }));
        $(Assert.equal(numRows.get(0n).kind.unwrap("chart").layers.get(0n).unwrap("line").points.get(1n).t.unwrap("number"), 2.0));
        // A temporal extent on a VALUE axis mirrors Chart.Root's y-axis guard.
        $(Assert.equal(East.value((() => {
            try {
                Plan.chart({
                    key: "x", label: "X",
                    left: { domain: [W27, END] },
                    layers: Chart.Line(measures, { x: r => r.week, y: r => r.pct }),
                });
                return false;
            } catch { return true; }
        })()), true));
    });

    // =========================================================================
    // Groups, sections and nesting from the data (#822)
    // =========================================================================

    test("group strips DECLARE their summary aggregate; a row with children carries its collapse", $ => {
        const rows = $.let(Plan.group({
            key: "hall2", label: "Hall 2", collapsed: true, summaryAggregate: "mean", rows: [
                Plan.heat({ key: "a", label: "A", cells: Plan.heatCells([
                    { at: Plan.at.time(W27), value: some(40.0), label: none },
                ]) }),
                Plan.heat({ key: "b", label: "B", cells: Plan.heatCells([
                    { at: Plan.at.time(W27), value: some(60.0), label: none },
                ]) }),
            ],
        }));
        $(Assert.equal(rows.size(), 3n));
        const g = $.let(rows.get(0n).kind.unwrap("group"));
        // Collapse is the ROW's — every kind may have children.
        $(Assert.equal(rows.get(0n).collapsed, true));
        // ONE summary declaration (#824) — here the aggregate; the renderer
        // derives the strip cells.
        $(Assert.equal(g.summary.unwrap("aggregate").hasTag("mean"), true));
        $(Assert.equal(rows.get(1n).parent.unwrap("some"), rows.get(0n).id));
        // Explicit strip cells are the other arm; neither is a plain band.
        const cells = $.let(Plan.group({ key: "c", label: "C", summary: Plan.heatCells([
            { at: Plan.at.time(W27), value: some(50.0), label: none },
        ]) }).get(0n).kind.unwrap("group").summary);
        $(Assert.equal(cells.unwrap("cells").unwrap("heat").cells.length(), 1n));
        $(Assert.equal(Plan.group({ key: "p", label: "P" }).get(0n).kind.unwrap("group").summary.hasTag("none"), true));
        // Both at once is refused — a strip shows one or the other.
        const both = (() => {
            try {
                Plan.group({ key: "b", label: "B", summary: Plan.heatCells([]), summaryAggregate: "mean" });
                return "";
            } catch (e) { return e instanceof Error ? e.message : String(e); }
        })();
        $(Assert.equal(East.value(both.includes("a collapsed strip shows one or the other")), true));
    });

    test("series.group — one strip PER ENTRY, its members a Dict of the entry, stepped down into by field", $ => {
        // Grouping is a data step: each entry holds its group's rows
        // (`groupToDicts`, each group an entry), and each strip nests exactly
        // what its entry holds.
        const Row = StructType({ hall: StringType, v: FloatType });
        const Hall = StructType({ rows: DictType(StringType, Row) });
        const flat = $.const(new Map([
            ["a", { hall: "H1", v: 40.0 }],
            ["b", { hall: "H1", v: 60.0 }],
            ["c", { hall: "H2", v: 80.0 }],
        ]), DictType(StringType, Row));
        const halls = $.let(flat.groupToDicts(($, r) => r.hall, ($, _r, k) => k).map((_$, rows) => East.value({ rows }, Hall)));
        const p = $.let(Plan.Root({
            axis: Plan.axis({ window: { min: W27, max: END }, resolution: "week" }),
            data: halls,
            series: [
                Plan.series.group(Hall, {
                    key: "halls", title: "Halls",
                    label: (_g, hall) => hall,
                    collapsed: true, summaryAggregate: "mean",
                    children: Plan.children("rows", [
                        Plan.series.heat(Row, {
                            key: "load", title: "Load",
                            label: (_r, k) => k,
                            cells: r => Plan.heatCells([{ at: Plan.at.time(W27), value: some(r.v), label: none }]),
                        }),
                    ]),
                }),
            ],
        }));
        const rows = $.let(p.rows.unwrap("inline").flatMap((_$, b) => b.rows));
        // H1's strip + 2 members, then H2's strip + 1 member — pre-order.
        $(Assert.equal(rows.map((_$, r) => r.gutter.label), ["H1", "a", "b", "H2", "c"]));
        $(Assert.equal(rows.get(0n).id, Plan.ref("halls", "H1")));
        $(Assert.equal(rows.get(0n).kind.unwrap("group").summary.unwrap("aggregate").hasTag("mean"), true));
        $(Assert.equal(rows.get(0n).collapsed, true));
        // The member count is NOT baked in — it is derived renderer-side.
        $(Assert.equal(rows.get(0n).gutter.meta.hasTag("none"), true));
        // A member's path is its group's key, then its own.
        $(Assert.equal(rows.get(1n).id, Plan.ref("load", "H1", "a")));
        $(Assert.equal(rows.get(1n).parent.unwrap("some"), Plan.ref("halls", "H1")));
        $(Assert.equal(rows.get(4n).parent.unwrap("some"), Plan.ref("halls", "H2")));
    });

    test("a recursive table four deep — every level nests under its parent, which declares a subtotal (#822)", $ => {
        // Arbitrary depth is data: a statement's accounts hold accounts, by
        // id, and `children` names that field. The entry arrives at every
        // accessor as its NODE, so `a.name` reads the field directly at every
        // depth, and its values are read by name.
        const Account = RecursiveType((self) => StructType({
            name: StringType,
            values: DictType(DateTimeType, OptionType(FloatType)),
            children: DictType(StringType, self),
        }));
        const account = (name: string, values: [Date, number][], children: [string, unknown][] = []) =>
            ({ name, values: new SortedMap(values.map(([at, v]): [Date, unknown] => [at, some(v)]), compareFor(DateTimeType)), children: new Map(children) });
        const accounts = $.const(new Map([
            ["pnl", account("P&L", [], [
                ["a-revenue", account("Revenue", [], [
                    ["a-product", account("Product", [], [
                        ["a-widgets", account("Widgets", [[W27, 10.0]])],
                        ["b-gadgets", account("Gadgets", [[W27, 5.0]])],
                    ])],
                    ["b-services", account("Services", [[W27, 3.0]])],
                ])],
                ["b-costs", account("Costs", [[W27, -7.0]])],
            ])],
        ]) as never, DictType(StringType, Account));
        const p = $.let(Plan.Root({
            axis: Plan.axis({ window: { min: W27, max: END }, resolution: "week" }),
            data: accounts,
            series: [Plan.series.table(Account, {
                key: "accounts", title: "Accounts",
                label: (a) => a.name,
                cells: Plan.tableCells(Plan.values("values", (v) => ({ value: v }))),
                aggregate: "sum",
                children: "children",
            })],
        }));
        const rows = $.let(p.rows.unwrap("inline").flatMap((_$, b) => b.rows));
        // Pre-order to the fourth level: each parent, then its whole subtree.
        $(Assert.equal(rows.map((_$, r) => r.gutter.label),
            ["P&L", "Revenue", "Product", "Widgets", "Gadgets", "Services", "Costs"]));
        // A child's path segment is its key.
        $(Assert.equal(rows.get(3n).id, Plan.ref("accounts", "pnl", "a-revenue", "a-product", "a-widgets")));
        $(Assert.equal(rows.get(3n).parent.unwrap("some"), Plan.ref("accounts", "pnl", "a-revenue", "a-product")));
        $(Assert.equal(rows.get(5n).parent.unwrap("some"), Plan.ref("accounts", "pnl", "a-revenue")));
        $(Assert.equal(rows.get(6n).parent.unwrap("some"), Plan.ref("accounts", "pnl")));
        $(Assert.equal(rows.get(0n).parent.hasTag("none"), true));
        // Every parent declares the subtotal and carries no values of its own
        // — the renderer derives each level from the one below.
        $(Assert.equal(rows.get(0n).kind.unwrap("table").aggregate.unwrap("some").hasTag("sum"), true));
        $(Assert.equal(rows.get(2n).kind.unwrap("table").aggregate.unwrap("some").hasTag("sum"), true));
        $(Assert.equal(rows.get(2n).kind.unwrap("table").series.get(0n).cells.size(), 0n));
        $(Assert.equal(rows.get(3n).kind.unwrap("table").series.get(0n).cells.get(0n).value.unwrap("some"), 10.0));
    });

    test("a recursive span series rolls up only the rows that have children", $ => {
        const Press = RecursiveType((self) => StructType({
            start: DateTimeType, end: DateTimeType,
            presses: DictType(StringType, self),
        }));
        const data = $.const(new Map([
            ["A", { start: W27, end: W27, presses: new Map([
                ["m1", { start: W27, end: W29, presses: new Map() }],
                ["m2", { start: W28, end: W30, presses: new Map() }],
            ]) }],
            ["solo", { start: W27, end: W28, presses: new Map() }],
        ]), DictType(StringType, Press));
        const p = $.let(Plan.Root({
            axis: Plan.axis({ window: { min: W27, max: END }, resolution: "week" }),
            data,
            series: [Plan.series.span(Press, {
                key: "presses", title: "Presses",
                label: (_r, k) => k,
                runs: (r, k) => [Plan.run({ key: k, start: r.start, end: r.end, label: k, state: variant("confirmed", null) })],
                children: "presses", rollup: "union",
            })],
        }));
        const rows = $.let(p.rows.unwrap("inline").flatMap((_$, b) => b.rows));
        $(Assert.equal(rows.map((_$, r) => r.gutter.label), ["A", "m1", "m2", "solo"]));
        // A row with child rows declares the rollup; a leaf — even a top-level
        // one — does not (its bands would only repeat its own runs).
        $(Assert.equal(rows.get(0n).kind.unwrap("span").rollup.unwrap("some").hasTag("union"), true));
        $(Assert.equal(rows.get(1n).kind.unwrap("span").rollup.hasTag("none"), true));
        $(Assert.equal(rows.get(3n).kind.unwrap("span").rollup.hasTag("none"), true));
        // Dict children keep String keys, so `label: (_r, k) => k` reads at every depth.
        $(Assert.equal(rows.get(1n).id, Plan.ref("presses", "A", "m1")));
    });

    test("a step-down: a hall's presses as views and its crews as cards, each under a section header", $ => {
        // Hall → presses (views: jobs + load) and crews (cards), each child
        // collection under its own section — the ids name every level.
        const Job = StructType({ start: DateTimeType, end: DateTimeType });
        const Press = StructType({ jobs: DictType(StringType, Job), load: FloatType });
        const Crew = StructType({ hours: FloatType });
        const Hall = StructType({ presses: DictType(StringType, Press), crews: DictType(StringType, Crew) });
        const halls = $.const(new Map([
            ["H1", {
                presses: new Map([
                    ["p03", { jobs: new Map([["b1", { start: W27, end: W28 }]]), load: 40.0 }],
                    ["p04", { jobs: new Map(), load: 60.0 }],
                ]),
                crews: new Map([["crewA", { hours: 80.0 }]]),
            }],
        ]), DictType(StringType, Hall));
        const p = $.let(Plan.Root({
            axis: Plan.axis({ window: { min: W27, max: END }, resolution: "week" }),
            data: halls,
            series: [Plan.series.group(Hall, {
                key: "halls", title: "Halls", label: (_h, k) => k,
                children: [
                    Plan.children("presses", [
                        Plan.series.section(Press, { key: "press-block", title: "Presses" }, [
                            Plan.series.views(Press, { key: "presses", title: "Presses" }, [
                                Plan.series.span(Press, {
                                    key: "press-jobs", title: "Jobs", label: (_m, k) => k,
                                    runs: Plan.items("jobs", { from: "start", to: "end" }, (_job, id) => ({ label: id, state: "confirmed" })),
                                }),
                                Plan.series.heat(Press, {
                                    key: "press-load", title: "Load", label: (_m, k) => k,
                                    cells: (m) => Plan.heatCells([{ at: Plan.at.time(W27), value: some(m.load), label: none }]),
                                }),
                            ]),
                        ]),
                    ]),
                    Plan.children("crews", [
                        Plan.series.section(Crew, { key: "crew-block", title: "Crews" }, [
                            Plan.series.cards(Crew, { key: "crews", title: "Crews", label: (_c, k) => k, chips: _c => [] }),
                        ]),
                    ]),
                ],
            })],
        }));
        const rows = $.let(p.rows.unwrap("inline").flatMap((_$, b) => b.rows));
        $(Assert.equal(rows.map((_$, r) => r.id), [
            Plan.ref("halls", "H1"),
            Plan.sectionRef("press-block", "H1"),
            Plan.ref("press-jobs", "H1", "p03"),
            Plan.ref("press-load", "H1", "p03"),
            Plan.ref("press-jobs", "H1", "p04"),
            Plan.ref("press-load", "H1", "p04"),
            Plan.sectionRef("crew-block", "H1"),
            Plan.ref("crews", "H1", "crewA"),
        ]));
        // Each section header sits under the hall; its members under it.
        $(Assert.equal(rows.get(1n).parent.unwrap("some"), Plan.ref("halls", "H1")));
        $(Assert.equal(rows.get(2n).parent.unwrap("some"), Plan.sectionRef("press-block", "H1")));
        $(Assert.equal(rows.get(3n).parent.unwrap("some"), Plan.sectionRef("press-block", "H1")));
        $(Assert.equal(rows.get(7n).parent.unwrap("some"), Plan.sectionRef("crew-block", "H1")));
        $(Assert.equal(rows.get(1n).gutter.label, "Presses"));
        $(Assert.equal(rows.get(1n).kind.hasTag("group"), true));
        // A section below an entry is part of that entry's subtree, which a
        // window carries whole — so the canvas is still the ONE block of the
        // group series' entries (#823).
        $(Assert.equal(p.rows.unwrap("inline").size(), 1n));
    });

    test("views: one row per member per entry, adjacent and in declared order; children under the first view row", $ => {
        const Row = StructType({ v: FloatType, jobs: BooleanType, kids: DictType(StringType, StructType({ v: FloatType })) });
        const Kid = StructType({ v: FloatType });
        const data = $.const(new Map([
            ["p03", { v: 1.0, jobs: true, kids: new Map([["k1", { v: 5.0 }]]) }],
            ["p04", { v: 2.0, jobs: false, kids: new Map() }],
        ]), DictType(StringType, Row));
        const p = $.let(Plan.Root({
            axis: Plan.axis({ window: { min: W27, max: END }, resolution: "week" }),
            data,
            series: [Plan.series.views(Row, {
                key: "presses", title: "Presses",
                children: Plan.children("kids", [
                    Plan.series.heat(Kid, { key: "parts", title: "Parts", label: (_k, key) => key, cells: _k => Plan.heatCells([]) }),
                ]),
            }, [
                // A member's own `match` decides whether its row shows.
                Plan.series.span(Row, { key: "press-jobs", title: "Jobs", match: r => r.jobs, label: (_r, k) => k, runs: _r => [] }),
                Plan.series.heat(Row, { key: "press-load", title: "Load", label: (_r, k) => k,
                    cells: r => Plan.heatCells([{ at: Plan.at.time(W27), value: some(r.v), label: none }]) }),
                Plan.series.table(Row, { key: "press-sheets", title: "Sheets", label: (_r, k) => k,
                    cells: r => Plan.tableCells([{ at: W27, value: some(r.v) }]) }),
            ])],
        }));
        const rows = $.let(p.rows.unwrap("inline").flatMap((_$, b) => b.rows));
        // p03's three views adjacent, then its child; p04 has no jobs row, so
        // its first view row is the load row.
        $(Assert.equal(rows.map((_$, r) => r.id), [
            Plan.ref("press-jobs", "p03"),
            Plan.ref("press-load", "p03"),
            Plan.ref("press-sheets", "p03"),
            Plan.ref("parts", "p03", "k1"),
            Plan.ref("press-load", "p04"),
            Plan.ref("press-sheets", "p04"),
        ]));
        // The child nests under the entry's FIRST view row, though it follows
        // all three — a parent precedes its descendants, not always directly.
        $(Assert.equal(rows.get(3n).parent.unwrap("some"), Plan.ref("press-jobs", "p03")));
        $(Assert.equal(rows.get(1n).parent.hasTag("none"), true));
    });

    test("series.section heads its members at its parent's path; series.rows names its hand-built rows", $ => {
        const ShiftRow = StructType({ from: DateTimeType, to: DateTimeType, hours: FloatType, state: EventStateType });
        const OpsRow = StructType({ kind: VariantType({ crew: NullType }), shifts: DictType(StringType, ShiftRow) });
        const ops = $.const(new Map([
            ["crewA", { kind: variant("crew", null), shifts: new Map([["s1", { from: W27, to: W29, hours: 80.0, state: variant("confirmed", null) }]]) }],
        ]), DictType(StringType, OpsRow));
        const p = $.let(Plan.Root({
            axis: Plan.axis({ window: { min: W27, max: END }, resolution: "week" }),
            data: ops,
            series: [
                Plan.series.rows(OpsRow, { key: "chrome", title: "Milestones" },
                    [Plan.events({ key: "ms", label: "MILESTONES", id: true })]),
                Plan.series.section(OpsRow, { key: "crews", title: "Crews", meta: "1 rs", value: "80h", status: "warning", collapsed: true }, [
                    Plan.series.cards(OpsRow, {
                        key: "crew-shifts", title: "Crew shifts",
                        label: (_r, k) => k,
                        chips: Plan.items("shifts", { from: "from", to: "to" }, (shift) => ({
                            label: East.str`${East.Float.printFixed(shift.hours, 0n)}h`, state: shift.state,
                        })),
                    }),
                ]),
            ],
        }));
        const rows = $.let(p.rows.unwrap("inline").flatMap((_$, b) => b.rows));
        $(Assert.equal(rows.size(), 3n));
        // The hand-built row, named by its series.
        $(Assert.equal(rows.get(0n).id, Plan.ref("chrome", "ms")));
        $(Assert.equal(rows.get(0n).kind.hasTag("events"), true));
        // The section's header: its id, its declared chrome, and its collapse.
        $(Assert.equal(rows.get(1n).id, Plan.sectionRef("crews")));
        $(Assert.equal(rows.get(1n).kind.hasTag("group"), true));
        $(Assert.equal(rows.get(1n).gutter.meta.unwrap("some"), "1 rs"));
        $(Assert.equal(rows.get(1n).gutter.value.unwrap("some"), "80h"));
        $(Assert.equal(rows.get(1n).status.unwrap("some").hasTag("warning"), true));
        $(Assert.equal(rows.get(1n).collapsed, true));
        // A section with no strip declared is a plain band.
        $(Assert.equal(rows.get(1n).kind.unwrap("group").summary.hasTag("none"), true));
        // A section adds no path segment — its member keeps its own.
        $(Assert.equal(rows.get(2n).id, Plan.ref("crew-shifts", "crewA")));
        $(Assert.equal(rows.get(2n).parent.unwrap("some"), Plan.sectionRef("crews")));
        // The hand-built rows and the header are FIXED blocks; the member is a
        // block of its own, nested under the header (#823).
        const blocks = $.let(p.rows.unwrap("inline"));
        $(Assert.equal(blocks.map((_$, b) => b.fixed), [true, true, false]));
        $(Assert.equal(blocks.get(2n).parent.unwrap("some"), Plan.sectionRef("crews")));
    });

    test("a section is keyed as its members are — a variant, a struct or an Integer — read whole and a window at a time (#1715)", $ => {
        const axis = Plan.axis({ window: { min: W27, max: END }, resolution: "week" });
        // A press's kinds of task under a header: the rows a step down from each press, keyed by the kind, a variant.
        const TaskKind = VariantType({ fold: NullType, print: NullType, trim: NullType });
        const Task = StructType({ hours: FloatType });
        const Press = StructType({ name: StringType, tasks: DictType(TaskKind, Task) });
        type Kind = ValueTypeOf<typeof TaskKind>;
        type Hours = ValueTypeOf<typeof Task>;
        const presses = $.const(new Map([
            ["p1", { name: "Press 1", tasks: new SortedMap<Kind, Hours>([[variant("print", null), { hours: 2.0 }], [variant("trim", null), { hours: 1.0 }]], compareFor(TaskKind)) }],
            ["p2", { name: "Press 2", tasks: new SortedMap<Kind, Hours>([[variant("fold", null), { hours: 3.0 }]], compareFor(TaskKind)) }],
        ]), DictType(StringType, Press));
        const byPress = $.let(Plan.Root({
            axis, data: presses,
            series: [Plan.series.events(Press, {
                key: "presses", title: "Presses", label: (press) => press.name, marks: _p => [],
                children: Plan.children("tasks", [
                    Plan.series.section(Task, { key: "task-block", title: "Tasks" }, [
                        // Its label reads the key: the kind's name.
                        Plan.series.events(Task, { key: "tasks", title: "Tasks", keyType: TaskKind, label: (_task, kind) => kind.getTag(), marks: _t => [] }),
                    ]),
                ]),
            })],
        }).rows.unwrap("inline").flatMap((_$, b) => b.rows));
        $(Assert.equal(byPress.map((_$, r) => r.gutter.label), ["Press 1", "Tasks", "print", "trim", "Press 2", "Tasks", "fold"]));
        // The header sits at its press's path, and a row beneath it at the press's key and then its own, as East prints it.
        const print = $.const(variant("print", null), TaskKind);
        $(Assert.equal(byPress.get(1n).id, Plan.sectionRef("task-block", "p1")));
        $(Assert.equal(byPress.get(2n).id, Plan.ref("tasks", "p1", East.print(print))));
        $(Assert.equal(byPress.get(2n).parent.unwrap("some"), Plan.sectionRef("task-block", "p1")));

        // At the top of a canvas, over a source keyed by a struct: one member reads the key, the other reads none and
        // declares none.
        const Bin = StructType({ hall: StringType, bin: IntegerType });
        const Load = StructType({ v: FloatType });
        const bins = $.const(new SortedMap([[{ hall: "H1", bin: 1n }, { v: 1.0 }], [{ hall: "H1", bin: 2n }, { v: 2.0 }]], compareFor(Bin)), DictType(Bin, Load));
        const binSeries = [Plan.series.section(Load, { key: "bin-block", title: "Bins" }, [
            Plan.series.table(Load, {
                key: "bins", title: "Bins", keyType: Bin,
                label: (_r, k) => East.str`${k.hall} · ${East.print(k.bin)}`,
                cells: r => Plan.tableCells([{ at: W27, value: some(r.v) }]),
            }),
            Plan.series.events(Load, { key: "bin-marks", title: "Marks", label: _r => "M", marks: _r => [] }),
        ])];
        const byBin = $.let(Plan.Root({ axis, data: bins, series: binSeries }).rows.unwrap("inline").flatMap((_$, b) => b.rows));
        const first = $.const({ hall: "H1", bin: 1n }, Bin);
        $(Assert.equal(byBin.map((_$, r) => r.gutter.label), ["Bins", "H1 · 1", "H1 · 2", "M", "M"]));
        $(Assert.equal(byBin.get(1n).id, Plan.ref("bins", East.print(first))));
        $(Assert.equal(byBin.get(1n).parent.unwrap("some"), Plan.sectionRef("bin-block")));
        // The section's own value is a series over entries keyed as its members are: a list of it bound as an East value
        // is typed so, and lays out the same rows.
        const bound = $.const(binSeries, ArrayType(Plan.Types.Series(Load, Bin)));
        const viaValue = $.let(Plan.Root({ axis, data: bins, series: bound }).rows.unwrap("inline").flatMap((_$, b) => b.rows));
        $(Assert.equal(viaValue.map((_$, r) => r.id), byBin.map((_$, r) => r.id)));

        // Over rows read a window at a time, keyed by an Integer.
        const Counted = DictType(IntegerType, Load);
        const counted = $.const(new Map([[1n, { v: 1.0 }], [20n, { v: 2.0 }]]), Counted);
        const handle = $.const({
            id: "counted",
            page: East.function([IntegerType, IntegerType], OptionType(Counted), ($, o, _l) => {
                const noPage = $.const(none, OptionType(Counted));
                return o.equal(0n).ifElse(() => some(counted), () => noPage);
            }),
            total: East.function([], OptionType(IntegerType), (_$) => some(2n)),
            seek: none,
        }, Paged.Types.Source(Counted));
        const window = $.let(Plan.Root({
            axis, data: handle,
            series: [Plan.series.section(Load, { key: "count-block", title: "Counted" }, [
                Plan.series.heat(Load, {
                    key: "counted", title: "Counted", keyType: IntegerType, label: (_r, k) => East.print(k),
                    cells: r => Plan.heatCells([{ at: Plan.at.time(W27), value: some(r.v), label: none }]),
                }),
            ])],
        }).rows.unwrap("paged").page(0n, 100n).unwrap("some").rows);
        const twenty = $.const(20n, IntegerType);
        // The header's fixed block, then its member's share of the window.
        $(Assert.equal(window.map((_$, b) => b.fixed), [true, false]));
        $(Assert.equal(window.get(0n).rows.map((_$, r) => r.id), [Plan.sectionRef("count-block")]));
        $(Assert.equal(window.get(1n).rows.map((_$, r) => r.gutter.label), ["1", "20"]));
        $(Assert.equal(window.get(1n).rows.get(1n).id, Plan.ref("counted", East.print(twenty))));
        $(Assert.equal(window.get(1n).parent.unwrap("some"), Plan.sectionRef("count-block")));
    });

    test("a section's members that declare different key types are refused, naming each with its type (#1715)", $ => {
        const Row = StructType({ v: FloatType });
        const refusal = (build: () => unknown): string => {
            try { build(); return ""; } catch (e) { return e instanceof Error ? e.message : String(e); }
        };
        $(Assert.equal(East.value(refusal(() => Plan.series.section(Row, { key: "mixed", title: "Mixed" }, [
            Plan.series.events(Row, { key: "by-number", title: "By number", keyType: IntegerType, label: (_r, k) => East.print(k), marks: _r => [] }),
            Plan.series.events(Row, { key: "by-name", title: "By name", keyType: StringType, label: (_r, k) => k, marks: _r => [] }),
        ]))), 'Plan.series.section "mixed": its members draw one collection\'s entries, keyed by one type — and they give keyType ' +
            '.Integer (events "By number") and .String (events "By name")'));
        // A member that declares none reads no key, and is keyed as the others: the section builds.
        $(Assert.equal(East.value(refusal(() => Plan.series.section(Row, { key: "one", title: "One" }, [
            Plan.series.events(Row, { key: "by-number", title: "By number", keyType: IntegerType, label: (_r, k) => East.print(k), marks: _r => [] }),
            Plan.series.events(Row, { key: "unkeyed", title: "Unkeyed", label: _r => "M", marks: _r => [] }),
        ]))), ""));
        // A section among the members is keyed by its own, which the outer one holds its others to.
        $(Assert.equal(East.value(refusal(() => Plan.series.section(Row, { key: "outer", title: "Outer" }, [
            Plan.series.section(Row, { key: "inner", title: "Inner" }, [
                Plan.series.events(Row, { key: "by-number", title: "By number", keyType: IntegerType, label: (_r, k) => East.print(k), marks: _r => [] }),
            ]),
            Plan.series.events(Row, { key: "by-name", title: "By name", keyType: StringType, label: (_r, k) => k, marks: _r => [] }),
        ]))), 'Plan.series.section "outer": its members draw one collection\'s entries, keyed by one type — and they give keyType ' +
            '.Integer (section "Inner") and .String (events "By name")'));
    });

    // =========================================================================
    // The series list IS the layout (#822)
    // =========================================================================

    test("reordering the series list reorders the blocks", $ => {
        const Row = StructType({ v: FloatType });
        const data = $.const(new Map([["a", { v: 1.0 }], ["b", { v: 2.0 }]]), DictType(StringType, Row));
        const heat = Plan.series.heat(Row, {
            key: "load", title: "Load", label: (_r, k) => k,
            cells: r => Plan.heatCells([{ at: Plan.at.time(W27), value: some(r.v), label: none }]),
        });
        const table = Plan.series.table(Row, {
            key: "sheets", title: "Sheets", label: (_r, k) => k,
            cells: r => Plan.tableCells([{ at: W27, value: some(r.v) }]),
        });
        const axis = Plan.axis({ window: { min: W27, max: END }, resolution: "week" });
        const forward = $.let(Plan.Root({ axis, data, series: [heat, table] }).rows.unwrap("inline").flatMap((_$, b) => b.rows));
        const reverse = $.let(Plan.Root({ axis, data, series: [table, heat] }).rows.unwrap("inline").flatMap((_$, b) => b.rows));
        // Each series is ONE contiguous block, its rows in source order.
        $(Assert.equal(forward.map((_$, r) => r.id), [
            Plan.ref("load", "a"), Plan.ref("load", "b"), Plan.ref("sheets", "a"), Plan.ref("sheets", "b"),
        ]));
        $(Assert.equal(reverse.map((_$, r) => r.id), [
            Plan.ref("sheets", "a"), Plan.ref("sheets", "b"), Plan.ref("load", "a"), Plan.ref("load", "b"),
        ]));
        // The blocks travel apart (#823) — a data series is one block of its
        // entries' rows, in the list's order — so a paged canvas can page each
        // on its own.
        const blocks = $.let(Plan.Root({ axis, data, series: [table, heat] }).rows.unwrap("inline"));
        $(Assert.equal(blocks.size(), 2n));
        $(Assert.equal(blocks.get(0n).rows.map((_$, r) => r.id), [Plan.ref("sheets", "a"), Plan.ref("sheets", "b")]));
        $(Assert.equal(blocks.get(1n).rows.map((_$, r) => r.id), [Plan.ref("load", "a"), Plan.ref("load", "b")]));
        $(Assert.equal(blocks.map((_$, b) => b.fixed), [false, false]));
        $(Assert.equal(blocks.get(0n).parent.hasTag("none"), true));
        // The same holds for a list bound as an East value — a picked list is
        // one — whose order is its elements'.
        const bound = $.const([table, heat], ArrayType(Plan.Types.Series(Row)));
        const viaValue = $.let(Plan.Root({ axis, data, series: bound }).rows.unwrap("inline"));
        $(Assert.equal(viaValue.size(), 2n));
        $(Assert.equal(viaValue.flatMap((_$, b) => b.rows).map((_$, r) => r.id), [
            Plan.ref("sheets", "a"), Plan.ref("sheets", "b"), Plan.ref("load", "a"), Plan.ref("load", "b"),
        ]));
    });

    test("a section is its header's FIXED block, then its members' own blocks — so they page apart (#823)", $ => {
        const Row = StructType({ v: FloatType });
        const data = $.const(new Map([["a", { v: 1.0 }], ["b", { v: 2.0 }], ["c", { v: 3.0 }]]), DictType(StringType, Row));
        const heat = Plan.series.heat(Row, {
            key: "load", title: "Load", label: (_r, k) => k,
            cells: r => Plan.heatCells([{ at: Plan.at.time(W27), value: some(r.v), label: none }]),
        });
        const table = Plan.series.table(Row, {
            key: "sheets", title: "Sheets", label: (_r, k) => k,
            cells: r => Plan.tableCells([{ at: W27, value: some(r.v) }]),
        });
        const series = [
            Plan.series.section(Row, { key: "ops", title: "Operations" }, [heat, table]),
            Plan.series.rows(Row, { key: "chrome", title: "Milestones" }, [Plan.events({ key: "ms", label: "MS" })]),
        ];
        const axis = Plan.axis({ window: { min: W27, max: END }, resolution: "week" });
        const blocks = $.let(Plan.Root({ axis, data, series }).rows.unwrap("inline"));
        // The header, each member, then the hand-built rows — four blocks. No
        // entry produces the header or the hand-built rows: they are FIXED.
        $(Assert.equal(blocks.map((_$, b) => b.fixed), [true, false, false, true]));
        $(Assert.equal(blocks.get(0n).rows.map((_$, r) => r.id), [Plan.sectionRef("ops")]));
        $(Assert.equal(blocks.get(1n).rows.map((_$, r) => r.id), [Plan.ref("load", "a"), Plan.ref("load", "b"), Plan.ref("load", "c")]));
        $(Assert.equal(blocks.get(2n).rows.map((_$, r) => r.id), [Plan.ref("sheets", "a"), Plan.ref("sheets", "b"), Plan.ref("sheets", "c")]));
        $(Assert.equal(blocks.get(3n).rows.map((_$, r) => r.id), [Plan.ref("chrome", "ms")]));
        // A member's block nests under the header, which sits at the top.
        $(Assert.equal(blocks.get(0n).parent.hasTag("none"), true));
        $(Assert.equal(blocks.get(1n).parent.unwrap("some"), Plan.sectionRef("ops")));
        $(Assert.equal(blocks.get(2n).parent.unwrap("some"), Plan.sectionRef("ops")));
        $(Assert.equal(blocks.get(3n).parent.hasTag("none"), true));
        // Paged, a window holds each member's share of its entries and the
        // fixed blocks as ever — so each member pages on its own and the
        // header is one row, not one per window.
        const source = $.let(LOADS_SOURCE, Paged.Types.Source(Loads));
        const paged = $.let(Plan.Root({ axis, data: source, series }).rows.unwrap("paged"));
        const w1 = $.let(paged.page(1n, 1n).unwrap("some").rows);
        $(Assert.equal(w1.map((_$, b) => b.fixed), [true, false, false, true]));
        $(Assert.equal(w1.get(0n).rows.map((_$, r) => r.id), [Plan.sectionRef("ops")]));
        $(Assert.equal(w1.get(1n).rows.map((_$, r) => r.id), [Plan.ref("load", "b")]));
        $(Assert.equal(w1.get(2n).rows.map((_$, r) => r.id), [Plan.ref("sheets", "b")]));
        $(Assert.equal(w1.get(3n).rows.map((_$, r) => r.id), [Plan.ref("chrome", "ms")]));
        // A list bound as an East value lays out the same blocks.
        const bound = $.const(series, ArrayType(Plan.Types.Series(Row)));
        const viaValue = $.let(Plan.Root({ axis, data, series: bound }).rows.unwrap("inline"));
        $(Assert.equal(viaValue, blocks));
    });

    test("a block says how many chart rows each of its entries makes where every entry makes as many — none where that varies, and for a fixed block (#1398)", $ => {
        const Part = StructType({ v: FloatType });
        const Row = StructType({ v: FloatType, on: BooleanType, parts: DictType(StringType, Part) });
        const data = $.const(new Map([
            ["a", { v: 1.0, on: true, parts: new Map([["p1", { v: 1.0 }], ["p2", { v: 2.0 }]]) }],
            ["b", { v: 2.0, on: false, parts: new Map() }],
        ]), DictType(StringType, Row));
        const series = [
            // A chart series: one an entry.
            Plan.series.chart(Row, { key: "one", title: "One", label: (_r, k) => k, layers: () => [] }),
            // Its `match` decides by entry whether it makes one.
            Plan.series.chart(Row, { key: "some", title: "Some", match: (r) => r.on, label: (_r, k) => k, layers: () => [] }),
            // A `match` over no chart: none either way.
            Plan.series.heat(Row, {
                key: "heat", title: "Heat", match: (r) => r.on, label: (_r, k) => k,
                cells: (r) => Plan.heatCells([{ at: Plan.at.time(W27), value: some(r.v), label: none }]),
            }),
            // A views entry: a row a member, so one a chart member.
            Plan.series.views(Row, { key: "views", title: "Views" }, [
                Plan.series.chart(Row, { key: "view-a", title: "A", label: (_r, k) => k, layers: () => [] }),
                Plan.series.heat(Row, { key: "view-heat", title: "Heat", label: (_r, k) => k, cells: (r) => Plan.heatCells([{ at: Plan.at.time(W27), value: some(r.v), label: none }]) }),
                Plan.series.chart(Row, { key: "view-b", title: "B", label: (_r, k) => k, layers: () => [] }),
            ]),
            // Children whose rows hold a chart: as many as the entry's parts, which the data decides.
            Plan.series.span(Row, {
                key: "parts", title: "Parts", label: (_r, k) => k, runs: () => [],
                children: Plan.children("parts", [Plan.series.chart(Part, { key: "part-chart", title: "Part", label: (_p, k) => k, layers: () => [] })]),
            }),
            // Children whose rows hold none: none.
            Plan.series.span(Row, {
                key: "plain", title: "Plain", label: (_r, k) => k, runs: () => [],
                children: Plan.children("parts", [Plan.series.heat(Part, {
                    key: "part-heat", title: "Part heat", label: (_p, k) => k,
                    cells: (p) => Plan.heatCells([{ at: Plan.at.time(W27), value: some(p.v), label: none }]),
                })]),
            }),
            // A section's header is no entry's; its member says its own.
            Plan.series.section(Row, { key: "sec", title: "Section" }, [
                Plan.series.chart(Row, { key: "sec-chart", title: "In section", label: (_r, k) => k, layers: () => [] }),
            ]),
            // Hand-built rows are no entry's.
            Plan.series.rows(Row, { key: "chrome", title: "Chrome" }, [Plan.events({ key: "ms", label: "MS" })]),
        ];
        const axis = Plan.axis({ window: { min: W27, max: END }, resolution: "week" });
        const blocks = $.let(Plan.Root({ axis, data, series }).rows.unwrap("inline"));
        $(Assert.equal(blocks.map((_$, b) => b.charts), [some(1n), none, some(0n), some(2n), none, some(0n), none, some(1n), none]));
        // It is what each entry makes: the two entries draw two of the chart series' rows, and four of the views'.
        $(Assert.equal(blocks.get(0n).rows.filter((_$, r) => r.kind.hasTag("chart")).size(), 2n));
        $(Assert.equal(blocks.get(3n).rows.filter((_$, r) => r.kind.hasTag("chart")).size(), 4n));
        // A paged source's window says the same of its entries.
        const source = $.let(LOADS_SOURCE, Paged.Types.Source(Loads));
        const loads = [
            Plan.series.chart(LoadRow, { key: "load-chart", title: "Load", label: (_r, k) => k, layers: () => [] }),
            Plan.series.heat(LoadRow, { key: "load-heat", title: "Load heat", label: (_r, k) => k, cells: (r) => Plan.heatCells([{ at: Plan.at.time(W27), value: some(r.v), label: none }]) }),
        ];
        const w0 = $.let(Plan.Root({ axis, data: source, series: loads }).rows.unwrap("paged").page(0n, 2n).unwrap("some").rows);
        $(Assert.equal(w0.map((_$, b) => b.charts), [some(1n), some(0n)]));
    });

    test("two series over one source both keep every row — their ids differ by series", $ => {
        // The collision a keyed union used to resolve silently (last wins) is
        // gone: a row's id is its series and its path.
        const Row = StructType({ v: FloatType });
        const data = $.const(new Map([["m1", { v: 1.0 }], ["m2", { v: 2.0 }]]), DictType(StringType, Row));
        const p = $.let(Plan.Root({
            axis: Plan.axis({ window: { min: W27, max: END }, resolution: "week" }),
            data,
            series: [
                Plan.series.events(Row, { key: "marks", title: "Marks", label: (_r, k) => k, marks: _r => [] }),
                Plan.series.events(Row, { key: "alt-marks", title: "Marks", label: (_r, k) => k, marks: _r => [] }),
            ],
        }));
        const rows = $.let(p.rows.unwrap("inline").flatMap((_$, b) => b.rows));
        $(Assert.equal(rows.size(), 4n));
        $(Assert.equal(rows.get(0n).id, Plan.ref("marks", "m1")));
        $(Assert.equal(rows.get(2n).id, Plan.ref("alt-marks", "m1")));
    });

    test("duplicate series keys are a build-time error naming both sites", $ => {
        const Row = StructType({ v: FloatType });
        const data = $.const(new Map([["a", { v: 1.0 }]]), DictType(StringType, Row));
        const axis = Plan.axis({ window: { min: W27, max: END }, resolution: "week" });
        // At the root: two top-level series.
        const top = (() => {
            try {
                Plan.Root({ axis, data, series: [
                    Plan.series.events(Row, { key: "marks", title: "Marks", label: (_r, k) => k, marks: _r => [] }),
                    Plan.series.events(Row, { key: "marks", title: "More marks", label: (_r, k) => k, marks: _r => [] }),
                ] });
                return "";
            } catch (e) { return e instanceof Error ? e.message : String(e); }
        })();
        $(Assert.equal(East.value(top.includes('two series share the key "marks"')), true));
        $(Assert.equal(East.value(top.includes('events "Marks"') && top.includes('events "More marks"')), true));
        // Anywhere in the tree — here a section repeating its own member's key.
        const nested = (() => {
            try {
                Plan.series.section(Row, { key: "marks", title: "Section" }, [
                    Plan.series.events(Row, { key: "marks", title: "Marks", label: (_r, k) => k, marks: _r => [] }),
                ]);
                return "";
            } catch (e) { return e instanceof Error ? e.message : String(e); }
        })();
        $(Assert.equal(East.value(nested.includes('two series share the key "marks"')), true));
        // …and across a step-down.
        const Hall = StructType({ rows: DictType(StringType, Row) });
        const stepped = (() => {
            try {
                Plan.series.group(Hall, {
                    key: "rows", title: "Halls", label: (_g, k) => k,
                    children: Plan.children("rows", [
                        Plan.series.events(Row, { key: "rows", title: "Rows", label: (_r, k) => k, marks: _r => [] }),
                    ]),
                });
                return "";
            } catch (e) { return e instanceof Error ? e.message : String(e); }
        })();
        $(Assert.equal(East.value(stepped.includes('two series share the key "rows"')), true));
        // The series library holds the list to the same rule.
        const picked = (() => {
            try {
                Plan.pickItems([
                    Plan.series.events(Row, { key: "marks", title: "Marks", label: (_r, k) => k, marks: _r => [] }),
                    Plan.series.events(Row, { key: "marks", title: "More marks", label: (_r, k) => k, marks: _r => [] }),
                ]);
                return "";
            } catch (e) { return e instanceof Error ? e.message : String(e); }
        })();
        $(Assert.equal(East.value(picked.includes('two series share the key "marks"')), true));
        // A Plan whose library lists the Series tab says it in its own words, as one without the tab does — never under a
        // function its author never called.
        const tabbed = (() => {
            try {
                Plan.Payload({ axis, data, library: [Plan.library.series()], series: [
                    Plan.series.events(Row, { key: "marks", title: "Marks", label: (_r, k) => k, marks: _r => [] }),
                    Plan.series.events(Row, { key: "marks", title: "More marks", label: (_r, k) => k, marks: _r => [] }),
                ] });
                return "";
            } catch (e) { return e instanceof Error ? e.message : String(e); }
        })();
        $(Assert.equal(East.value(tabbed.startsWith('Plan: two series share the key "marks"')), true));
    });

    test("the removed group forms fail with the migration named", $ => {
        const Row = StructType({ v: FloatType });
        const staticForm = (() => {
            try {
                (Plan.series.group as unknown as (...args: unknown[]) => unknown)(Row, { key: "g", label: "G" }, []);
                return "";
            } catch (e) { return e instanceof Error ? e.message : String(e); }
        })();
        $(Assert.equal(East.value(staticForm.includes("Plan.series.section")), true));
        const byForm = (() => {
            try {
                (Plan.series.group as unknown as (...args: unknown[]) => unknown)(Row, { key: "g", title: "G", by: () => "H1" });
                return "";
            } catch (e) { return e instanceof Error ? e.message : String(e); }
        })();
        $(Assert.equal(East.value(byForm.includes("groupToDicts")), true));
    });

    // =========================================================================
    // Sources keyed by any type (#822)
    // =========================================================================

    test("a Dict<Integer, R> source: path segments are the keys' text, and a key-reading accessor declares keyType", $ => {
        const Row = StructType({ v: FloatType });
        const data = $.const(new Map([[1n, { v: 1.0 }], [20n, { v: 2.0 }]]), DictType(IntegerType, Row));
        const p = $.let(Plan.Root({
            axis: Plan.axis({ window: { min: W27, max: END }, resolution: "week" }),
            data,
            series: [
                Plan.series.heat(Row, {
                    key: "load", title: "Load", keyType: IntegerType,
                    label: (_r, k) => East.print(k),
                    cells: r => Plan.heatCells([{ at: Plan.at.time(W27), value: some(r.v), label: none }]),
                }),
                // A series whose accessors ignore the key needs no keyType.
                Plan.series.events(Row, { key: "marks", title: "Marks", label: _r => "M", marks: _r => [] }),
            ],
        }));
        const rows = $.let(p.rows.unwrap("inline").flatMap((_$, b) => b.rows));
        const one = $.const(1n, IntegerType);
        const twenty = $.const(20n, IntegerType);
        // Key ORDER is the source's (1 < 20 numerically), and the segment is
        // the key's `.east` text.
        $(Assert.equal(rows.get(0n).id, Plan.ref("load", East.print(one))));
        $(Assert.equal(rows.get(1n).id, Plan.ref("load", East.print(twenty))));
        $(Assert.equal(rows.get(0n).gutter.label, East.print(one)));
        $(Assert.equal(rows.get(2n).id, Plan.ref("marks", East.print(one))));
    });

    test("a Dict<{hall, bin}, R> source: a struct key's segment is its `.east` text", $ => {
        const Key = StructType({ hall: StringType, bin: IntegerType });
        const Row = StructType({ v: FloatType });
        const data = $.const(new Map([
            [{ hall: "H1", bin: 2n }, { v: 1.0 }],
            [{ hall: "H1", bin: 1n }, { v: 2.0 }],
        ]), DictType(Key, Row));
        const p = $.let(Plan.Root({
            axis: Plan.axis({ window: { min: W27, max: END }, resolution: "week" }),
            data,
            series: [Plan.series.table(Row, {
                key: "bins", title: "Bins", keyType: Key,
                label: (_r, k) => East.str`${k.hall} · ${East.print(k.bin)}`,
                cells: r => Plan.tableCells([{ at: W27, value: some(r.v) }]),
            })],
        }));
        const rows = $.let(p.rows.unwrap("inline").flatMap((_$, b) => b.rows));
        const first = $.const({ hall: "H1", bin: 1n }, Key);
        // Struct keys sort field by field — bin 1 before bin 2.
        $(Assert.equal(rows.get(0n).id, Plan.ref("bins", East.print(first))));
        $(Assert.equal(rows.get(0n).gutter.label, "H1 · 1"));
    });

    test("series accessor channel: value/status/expand Options flow per row from raw fields", $ => {
        const JobRow = StructType({ start: DateTimeType, end: DateTimeType, state: EventStateType });
        const PressRow = StructType({
            rate: FloatType, warn: BooleanType,
            expand: OptionType(Plan.Types.Expand),
            jobs: DictType(StringType, JobRow),
        });
        const data = $.const(new Map([
            // The expand declaration is a stored plain-data record (§3.2) —
            // presence is a per-row fact; no builders in the data.
            ["m1", { rate: 12.0, warn: true,
              expand: some({ height: some("152px"), axis: variant("keep", null) }),
              jobs: new Map([["J-1", { start: W27, end: W28, state: variant("actual", null) }]]) }],
            ["m2", { rate: 8.0, warn: false, expand: none,
              jobs: new Map([["J-2", { start: W28, end: W29, state: variant("confirmed", null) }]]) }],
        ]), DictType(StringType, PressRow));
        const p = $.let(Plan.Root({
            axis: Plan.axis({ window: { min: W27, max: END }, resolution: "week" }),
            data,
            series: [Plan.series.span(PressRow, {
                key: "presses", title: "Presses",
                label: (_r, k) => k, id: true,
                value: r => some(East.str`${East.Float.printFixed(r.rate, 0n)}k/h`),
                status: r => r.warn.ifElse(
                    () => East.value(some(variant("warning", null)), OptionType(StatusValueType)),
                    () => East.value(none, OptionType(StatusValueType))),
                expand: r => r.expand,
                runs: Plan.items("jobs", { from: "start", to: "end" }, (job, ticket) => ({ label: East.str`RUN · ${ticket}`, state: job.state })),
            })],
        }));
        // Per-row presence + display, derived from the raw fields in the
        // stored derive — nothing precomputed in the data.
        const rows = $.let(p.rows.unwrap("inline").flatMap((_$, b) => b.rows));
        $(Assert.equal(rows.get(0n).id, Plan.ref("presses", "m1")));
        $(Assert.equal(rows.get(0n).gutter.value.unwrap("some"), "12k/h"));
        $(Assert.equal(rows.get(0n).status.unwrap("some").hasTag("warning"), true));
        $(Assert.equal(rows.get(1n).status.hasTag("none"), true));
        $(Assert.equal(rows.get(0n).expand.hasTag("some"), true));
        $(Assert.equal(rows.get(0n).expand.unwrap("some").height.unwrap("some"), "152px"));
        $(Assert.equal(rows.get(0n).expand.unwrap("some").axis.hasTag("keep"), true));
        $(Assert.equal(rows.get(1n).expand.hasTag("none"), true));
        $(Assert.equal(rows.get(0n).kind.unwrap("span").runs.get(0n).label, "RUN · J-1"));
    });

    test("bucket lanes accept East arrays of PlanLaneType values", $ => {
        const lanes = $.const([{ key: "am", label: some("AM") }, { key: "pm", label: none }],
            ArrayType(Plan.Types.Lane));
        const rows = $.let(Plan.buckets({ key: "d", label: "D", lanes }));
        const b = $.let(rows.get(0n).kind.unwrap("buckets"));
        $(Assert.equal(b.lanes.length(), 2n));
        $(Assert.equal(b.lanes.get(0n).label.unwrap("some"), "AM"));
        $(Assert.equal(b.lanes.get(1n).label.hasTag("none"), true));
    });

    // =========================================================================
    // Series — the data + series canvas
    // =========================================================================

    test("data+series: each series is a block, match filters, accessors derive from raw fields", $ => {
        const JobRow = StructType({ start: DateTimeType, end: DateTimeType, state: EventStateType });
        const ShiftRow = StructType({ from: DateTimeType, to: DateTimeType, hours: FloatType, state: EventStateType });
        // The kind picks a row's series; its collections are Dicts at its top, each read by name (#1436).
        const OpsRow = StructType({
            kind: VariantType({ press: NullType, crew: NullType }),
            jobs: DictType(StringType, JobRow),
            shifts: DictType(StringType, ShiftRow),
        });
        const ops = $.const(new Map([
            ["c1", { kind: variant("crew", null), jobs: new Map(),
              shifts: new Map([["s1", { from: W27, to: W29, hours: 80.0, state: variant("confirmed", null) }]]) }],
            ["m1", { kind: variant("press", null), shifts: new Map(),
              jobs: new Map([["J-1", { start: W27, end: W29, state: variant("actual", null) }]]) }],
            ["m2", { kind: variant("press", null), shifts: new Map(),
              jobs: new Map([["J-2", { start: W28, end: W30, state: variant("confirmed", null) }]]) }],
        ]), DictType(StringType, OpsRow));
        const p = $.let(Plan.Root({
            axis: Plan.axis({ window: { min: W27, max: END }, resolution: "week" }),
            data: ops,
            series: [
                Plan.series.span(OpsRow, {
                    key: "presses", title: "Presses",
                    match: r => r.kind.hasTag("press"),
                    label: (_r, k) => k, id: true,
                    runs: Plan.items("jobs", { from: "start", to: "end" }, (job, ticket) => ({ label: East.str`RUN · ${ticket}`, state: job.state })),
                }),
                Plan.series.cards(OpsRow, {
                    key: "crews", title: "Crews",
                    match: r => r.kind.hasTag("crew"),
                    label: (_r, k) => k,
                    chips: Plan.items("shifts", { from: "from", to: "to" }, (shift) => ({
                        label: East.str`${East.Float.printFixed(shift.hours, 0n)}h`, state: shift.state,
                    })),
                }),
            ],
        }));
        const rows = $.let(p.rows.unwrap("inline").flatMap((_$, b) => b.rows));
        // The presses' block first (the crew filtered out by match), then the
        // crews' — though "c1" sorts before both presses in the source.
        $(Assert.equal(rows.map((_$, r) => r.id), [
            Plan.ref("presses", "m1"), Plan.ref("presses", "m2"), Plan.ref("crews", "c1"),
        ]));
        $(Assert.equal(rows.get(0n).kind.unwrap("span").runs.get(0n).label, "RUN · J-1"));
        $(Assert.equal(rows.get(2n).kind.unwrap("cards").chips.length(), 1n));
        $(Assert.equal(rows.get(2n).kind.unwrap("cards").chips.get(0n).label, "80h"));
    });

    test("a $.const-bound series expression applies via the East fold", $ => {
        const JobRow = StructType({ start: DateTimeType, end: DateTimeType, state: EventStateType });
        const OpsRow = StructType({ kind: VariantType({ press: NullType }), jobs: DictType(StringType, JobRow) });
        const ops = $.const(new Map([
            ["m1", { kind: variant("press", null), jobs: new Map([["J-1", { start: W27, end: W29, state: variant("actual", null) }]]) }],
        ]), DictType(StringType, OpsRow));
        // The series list is itself an East VALUE — typed by the constructor.
        const series = $.const([
            Plan.series.span(OpsRow, {
                key: "presses", title: "Presses",
                label: (_r, k) => k,
                runs: Plan.items("jobs", { from: "start", to: "end" }, (job, ticket) => ({ label: East.str`RUN · ${ticket}`, state: job.state })),
            }),
            Plan.series.rows(OpsRow, { key: "chrome", title: "Milestones" },
                [Plan.events({ key: "ms", label: "MS" })]),
        ], ArrayType(Plan.Types.Series(OpsRow)));
        const p = $.let(Plan.Root({ axis: Plan.axis({ window: { min: W27, max: END }, resolution: "week" }), data: ops, series }));
        const rows = $.let(p.rows.unwrap("inline").flatMap((_$, b) => b.rows));
        $(Assert.equal(rows.size(), 2n));
        $(Assert.equal(rows.get(0n).kind.unwrap("span").runs.length(), 1n));
        $(Assert.equal(rows.get(1n).id, Plan.ref("chrome", "ms")));
        $(Assert.equal(rows.get(1n).kind.hasTag("events"), true));
    });

    test("a bound series list read for another key type than `data` is refused, naming the fix", $ => {
        const Row = StructType({ v: FloatType });
        const data = $.const(new Map([[1n, { v: 1.0 }]]), DictType(IntegerType, Row));
        // Built for String keys (the default) — the source is keyed by Integer.
        const series = $.const([
            Plan.series.events(Row, { key: "marks", title: "Marks", label: _r => "M", marks: _r => [] }),
        ], ArrayType(Plan.Types.Series(Row)));
        const refusal = (() => {
            try { Plan.Root({ axis: Plan.axis({ window: { min: W27, max: END }, resolution: "week" }), data, series }); return ""; }
            catch (e) { return e instanceof Error ? e.message : String(e); }
        })();
        $(Assert.equal(East.value(refusal.includes("keyType")), true));
    });

    test("every series arm carries identity — a section, a group and literal rows are each a unit a person picks (#590)", $ => {
        const Row = StructType({ v: FloatType });
        const section = $.let(Plan.series.section(Row, { key: "presses", title: "Presses", subtitle: "8 rs" }, []));
        $(Assert.equal(section.getTag(), "section"));
        $(Assert.equal(section.unwrap("section").key, "presses"));
        $(Assert.equal(section.unwrap("section").title, "Presses"));
        $(Assert.equal(section.unwrap("section").subtitle.unwrap("some"), "8 rs"));
        // One strip per entry is ONE library entry, with its own identity.
        const Hall = StructType({ rows: DictType(StringType, Row) });
        const halls = $.let(Plan.series.group(Hall, {
            key: "halls", title: "Halls", label: (_g, k) => k,
            children: Plan.children("rows", [
                Plan.series.events(Row, { key: "marks", title: "Marks", label: (_r, k) => k, marks: _r => [] }),
            ]),
        }));
        $(Assert.equal(halls.getTag(), "group"));
        $(Assert.equal(halls.unwrap("group").key, "halls"));
        $(Assert.equal(halls.unwrap("group").subtitle.hasTag("none"), true));
        // Literal chrome names itself, so it can be switched off like anything
        // else rather than being the one row a user cannot turn off.
        const chrome = $.let(Plan.series.rows(Row, { key: "chrome", title: "Milestones" },
            [Plan.events({ key: "ms", label: "MS" })]));
        $(Assert.equal(chrome.getTag(), "rows"));
        $(Assert.equal(chrome.unwrap("rows").key, "chrome"));
        $(Assert.equal(chrome.unwrap("rows").title, "Milestones"));
    });

    test("Plan.pickItems reads identity and kind off every arm, in list order, with no counts (#822)", $ => {
        const Row = StructType({ hall: StringType, v: FloatType });
        const all = $.const([
            Plan.series.heat(Row, {
                key: "load", title: "Hall load", subtitle: "per hall",
                label: (_r, k) => k,
                cells: r => Plan.heatCells([{ at: Plan.at.time(W27), value: some(r.v), label: none }]),
            }),
            Plan.series.events(Row, {
                key: "marks", title: "Marks",
                label: (_r, k) => k, marks: _r => [],
            }),
            // A SECTION is listed as one entry — the block a person picks.
            Plan.series.section(Row, { key: "presses", title: "Presses", subtitle: "a section" }, [
                Plan.series.span(Row, { key: "inner", title: "Inner", label: (_r, k) => k, runs: _r => [] }),
            ]),
            Plan.series.views(Row, { key: "asset", title: "Asset" }, [
                Plan.series.span(Row, { key: "asset-jobs", title: "Jobs", label: (_r, k) => k, runs: _r => [] }),
            ]),
        ], ArrayType(Plan.Types.Series(Row)));
        // The DESCRIPTORS — the bound path builds `items` from these same
        // accessors, so proving these proves it (State.bind is not runnable here).
        const items = $.let(Plan.pickItems(all));
        $(Assert.equal(items.map((_$, i) => i.id), ["load", "marks", "presses", "asset"]));
        $(Assert.equal(items.get(0n).title, "Hall load"));
        $(Assert.equal(items.get(0n).subtitle.unwrap("some"), "per hall"));
        // The kind's documented glyph (#590 §4.3).
        $(Assert.equal(items.get(0n).icon.unwrap("some").name, "table-cells-large"));
        $(Assert.equal(items.get(1n).icon.unwrap("some").name, "flag"));
        $(Assert.equal(items.get(2n).icon.unwrap("some").name, "heading"));
        $(Assert.equal(items.get(3n).icon.unwrap("some").name, "clone"));
        // No counts: a count means something only when every entry is in hand,
        // and nothing on a Plan may differ between inline and paged data.
        $(Assert.equal(items.filter((_$, i) => i.count.hasTag("some")).size(), 0n));
        // TWO entries of the same KIND stay two entries — the library keys on `key`.
        const twoHeats = $.const([
            Plan.series.heat(Row, {
                key: "load", title: "Hall load", label: (_r, k) => k,
                cells: r => Plan.heatCells([{ at: Plan.at.time(W27), value: some(r.v), label: none }]),
            }),
            Plan.series.heat(Row, {
                key: "quality", title: "Quality index", label: (_r, k) => k,
                cells: r => Plan.heatCells([{ at: Plan.at.time(W27), value: some(r.v), label: none }]),
            }),
        ], ArrayType(Plan.Types.Series(Row)));
        const pair = $.let(Plan.pickItems(twoHeats));
        $(Assert.equal(pair.map((_$, i) => i.id), ["load", "quality"]));
        // Same glyph, because the glyph says what a row LOOKS like.
        $(Assert.equal(pair.get(1n).icon.unwrap("some").name, "table-cells-large"));
    });

    test("`data` is laid out by its `series`, and the removed `pick` is refused naming `hidden` (#1541)", $ => {
        const Row = StructType({ v: FloatType });
        const data = $.const(new Map([["a", { v: 1.0 }], ["b", { v: 2.0 }]]), DictType(StringType, Row));
        const all = $.const([
            Plan.series.heat(Row, {
                key: "load", title: "Load", label: (_r, k) => k,
                cells: r => Plan.heatCells([{ at: Plan.at.time(W27), value: some(r.v), label: none }]),
            }),
            Plan.series.events(Row, { key: "ms", title: "Marks", label: (_r, k) => k, marks: _r => [] }),
        ], ArrayType(Plan.Types.Series(Row)));
        const axis = Plan.axis({ window: { min: W27, max: END }, resolution: "week" });
        const refusal = (build: () => unknown): string => {
            try { build(); return ""; } catch (e) { return e instanceof Error ? e.message : String(e); }
        };
        $(Assert.equal(East.value(refusal(() => Plan.Root({ axis, data, series: all }))), ""));
        $(Assert.equal(East.value(refusal(() => Plan.Root({ axis, data }))),
            "Plan: `data` is laid out by its `series` — give the list, which is the layout: series={[Plan.series.span(…), …]}"));
        // The pick's own prop, whatever it holds: `series` with `hidden` replaces it.
        const removed = "Plan: `pick` is removed (#1541) — `series` is the list, its series picked where `library` lists " +
            "Plan.library.series(), kept under the Plan's `id`, and `hidden` names the ones off to start: give `series` the " +
            "list Plan.pick was given and `hidden` the keys it hid, series={[…]} hidden={[\"utilisation\"]}";
        $(Assert.equal(East.value(refusal(() => Plan.Root({ axis, data, pick: all } as never))), removed));
        $(Assert.equal(East.value(refusal(() => Plan.Payload({ axis, data, pick: all } as never))), removed));
    });

    test("a paged source keeps its handle's id — the derived source is the author's source (#822)", $ => {
        const Row = StructType({ v: FloatType });
        const Source = DictType(StringType, Row);
        const rows = $.const(new Map([["m1", { v: 1.0 }]]), Source);
        const handle = $.const({
            id: "ops",
            page: East.function([IntegerType, IntegerType], OptionType(Source), ($, o, _l) => {
                const noPage = $.const(none, OptionType(Source));
                return o.equal(0n).ifElse(() => some(rows), () => noPage);
            }),
            total: East.function([], OptionType(IntegerType), (_$) => some(1n)),
            seek: none,
        }, Paged.Types.Source(Source));
        const spanSeries = Plan.series.span(Row, { key: "span", title: "Span", label: (_r, k) => k, runs: _r => [] });
        const heatSeries = Plan.series.heat(Row, {
            key: "heat", title: "Heat", label: (_r, k) => k,
            cells: r => Plan.heatCells([{ at: Plan.at.time(W27), value: some(r.v), label: none }]),
        });
        // The helper's list is typed for the TIME canvas it builds: the
        // phantom axis kind makes "a series of any kind" a MIXED list, which a
        // `"time"` root refuses at compile time (see the last test).
        const build = (series: PlanSeriesValue<"time">[]) =>
            Plan.Root({ axis: Plan.axis({ window: { min: W27, max: END }, resolution: "week" }), data: handle, series });
        const both = $.let(build([spanSeries, heatSeries]).rows.unwrap("paged"));
        const one  = $.let(build([spanSeries]).rows.unwrap("paged"));
        // Equivalence (#809) and revisions keep a window cache honest — the id
        // is the author's, whichever series derive it.
        $(Assert.equal(both.id, "ops"));
        $(Assert.equal(one.id, "ops"));
    });

    test("a paged data handle derives the canvas-row source — page wraps the series, total passes through", $ => {
        const JobRow = StructType({ start: DateTimeType, end: DateTimeType, state: EventStateType });
        const OpsRow = StructType({ kind: VariantType({ press: NullType }), jobs: DictType(StringType, JobRow) });
        const OpsSource = DictType(StringType, OpsRow);
        const ops = $.const(new Map([
            ["m1", { kind: variant("press", null), jobs: new Map([["J-1", { start: W27, end: W29, state: variant("actual", null) }]]) }],
        ]), OpsSource);
        // A hermetic paged handle — pure East fns windowing the captured KEYED
        // collection, in the contract's shape without `revision` / `refresh`
        // (Data.bindPaged's handle over a Dict dataset carries those too; no
        // platform involved).
        const handle = $.const({
            id: "ops",
            page: East.function([IntegerType, IntegerType], OptionType(OpsSource), ($, o, _l) => {
                const noPage = $.const(none, OptionType(OpsSource));
                return o.equal(0n).ifElse(() => some(ops), () => noPage);
            }),
            total: East.function([], OptionType(IntegerType), (_$) => some(1n)),
            seek: none,
        }, Paged.Types.Source(OpsSource));
        const p = $.let(Plan.Root({
            axis: Plan.axis({ window: { min: W27, max: END }, resolution: "week" }),
            data: handle,
            series: [
                Plan.series.span(OpsRow, {
                    key: "presses", title: "Presses",
                    label: (_r, k) => k,
                    runs: Plan.items("jobs", { from: "start", to: "end" }, (job, ticket) => ({ label: East.str`RUN · ${ticket}`, state: job.state })),
                }),
                Plan.series.events(OpsRow, { key: "marks", title: "Marks", label: (_r, k) => k, marks: _r => [] }),
            ],
        }));
        // The stored source is the DERIVED handle at the canvas's blocks —
        // each window's RAW entries flow through the same accessor derivations.
        const src = $.let(p.rows.unwrap("paged"));
        $(Assert.equal(src.total().unwrap("some"), 1n));
        // A window is every block's share of its entries, from ONE read (#823):
        // one block per data series, each its entries' rows in order.
        const w0 = $.let(src.page(0n, 100n).unwrap("some").rows);
        $(Assert.equal(w0.size(), 2n));
        $(Assert.equal(w0.get(0n).rows.size(), 1n));
        $(Assert.equal(w0.get(0n).rows.get(0n).id, Plan.ref("presses", "m1")));
        $(Assert.equal(w0.get(0n).rows.get(0n).kind.unwrap("span").runs.get(0n).label, "RUN · J-1"));
        $(Assert.equal(w0.get(1n).rows.map((_$, r) => r.id), [Plan.ref("marks", "m1")]));
        // A window the author's handle can't serve stays none (loading).
        $(Assert.equal(src.page(1n, 100n).hasTag("none"), true));
    });

    // =========================================================================
    // The typed axis (#631) — { time | number | ordinal } on every row kind
    // =========================================================================

    test("Plan.axis.number / .ordinal declare the other two arms; Plan.axis stays the time shorthand", $ => {
        const t = $.let(Plan.axis({ window: { min: W27, max: END }, resolution: "week" }));
        $(Assert.equal(t.getTag(), "time"));
        $(Assert.equal(Plan.axis.time({ resolution: "day" }).getTag(), "time"));
        const n = $.let(Plan.axis.number({ window: { min: 1, max: 9 }, step: 1, now: 5, format: Chart.format.number() }));
        $(Assert.equal(n.getTag(), "number"));
        const num = $.let(n.unwrap("number"));
        $(Assert.equal(num.window.unwrap("some").min, 1.0));
        $(Assert.equal(num.window.unwrap("some").max, 9.0));
        $(Assert.equal(num.step, 1.0));
        $(Assert.equal(num.now.unwrap("some"), 5.0));
        // The tick format is the shared Chart vocabulary (ValueFormatType).
        $(Assert.equal(num.format.unwrap("some").hasTag("number"), true));
        // Window / now / format are optional on the declaration — a bound
        // slice's float range supplies an absent window; `step` is the one
        // declaration.
        const bare = $.let(Plan.axis.number({ step: 0.5 }).unwrap("number"));
        $(Assert.equal(bare.window.hasTag("none"), true));
        $(Assert.equal(bare.now.hasTag("none"), true));
        $(Assert.equal(bare.step, 0.5));
        const o = $.let(Plan.axis.ordinal({ values: ["PREPRESS", "PLATES", "PRINT"], now: "PLATES" }));
        $(Assert.equal(o.getTag(), "ordinal"));
        const ord = $.let(o.unwrap("ordinal"));
        $(Assert.equal(ord.values.length(), 3n));
        $(Assert.equal(ord.values.get(1n), "PLATES"));
        $(Assert.equal(ord.now.unwrap("some"), "PLATES"));
        // An expression list works too — the values ARE the buckets.
        const phases = $.const(["A", "B"], ArrayType(StringType));
        $(Assert.equal(Plan.axis.ordinal({ values: phases }).unwrap("ordinal").values.length(), 2n));
        // Guards: a non-positive literal step and an empty literal list are
        // authoring errors (there would be no buckets).
        $(Assert.equal(East.value((() => {
            try { Plan.axis.number({ step: 0 }); return false; } catch { return true; }
        })()), true));
        $(Assert.equal(East.value((() => {
            try { Plan.axis.ordinal({ values: [] }); return false; } catch { return true; }
        })()), true));
        // The root carries whichever arm it was given.
        const Row = StructType({ id: StringType });
        const data = $.const(new Map(), DictType(StringType, Row));
        const p = $.let(Plan.Root({ axis: Plan.axis.ordinal({ values: ["P1", "P2"] }), data, series: [] }));
        $(Assert.equal(p.axis.getTag(), "ordinal"));
    });

    test("element builders wrap an instant by its type — Date / number / string, and DateTime / Float / Integer / String expressions", $ => {
        // The JS sugar: a Date is a `time` instant, a number a `number` one, a string an `ordinal` one.
        const asDate = $.let(Plan.run({ key: "a", start: W27, end: W28, label: "A", state: "actual" }));
        $(Assert.equal(asDate.start.unwrap("time"), W27));
        $(Assert.equal(asDate.end.unwrap("time"), W28));
        const asNumber = $.let(Plan.run({ key: "b", start: 2, end: 5, label: "B", state: "actual" }));
        $(Assert.equal(asNumber.start.unwrap("number"), 2.0));
        $(Assert.equal(asNumber.end.unwrap("number"), 5.0));
        const asOrdinal = $.let(Plan.run({ key: "c", start: "PLATES", end: "FINISH", label: "C", state: "actual" }));
        $(Assert.equal(asOrdinal.start.unwrap("ordinal"), "PLATES"));
        $(Assert.equal(asOrdinal.end.unwrap("ordinal"), "FINISH"));
        // Expressions wrap by their STATIC type — the DateTime accessor every
        // existing canvas passes keeps compiling unchanged, and a Float /
        // Integer / String field lands on the other arms.
        const d = $.const(W29, DateTimeType);
        const f = $.const(3.5, FloatType);
        const i = $.const(4n, IntegerType);
        const str = $.const("PRINT", StringType);
        $(Assert.equal(Plan.event({ key: "e", at: d, state: "confirmed" }).at.unwrap("time"), W29));
        $(Assert.equal(Plan.mark({ key: "m", at: f, kind: "milestone" }).at.unwrap("number"), 3.5));
        $(Assert.equal(Plan.marker({ at: i, message: "x" }).at.unwrap("number"), 4.0));
        $(Assert.equal(Plan.chip({ key: "c", from: str, to: "DELIVER", label: "L", state: "confirmed" }).from.unwrap("ordinal"), "PRINT"));
        // An explicit instant passes straight through; `Plan.at.*` builds one.
        const explicit = $.const(Plan.at.number(7), Plan.Types.Instant);
        $(Assert.equal(Plan.decision({ key: "d", at: explicit, applied: true }).at.unwrap("number"), 7.0));
        $(Assert.equal(Plan.port({ at: Plan.at.time(W28) }).at.unwrap("time"), W28));
        $(Assert.equal(Plan.at.ordinal("FINISH").unwrap("ordinal"), "FINISH"));
        $(Assert.equal(Plan.at.number(f).unwrap("number"), 3.5));
        // A bare variant VALUE is an instant too.
        $(Assert.equal(Plan.port({ at: variant("ordinal", "BIND") }).at.unwrap("ordinal"), "BIND"));
    });

    test("tableCells wraps a raw cell's `at` by its field type — DateTime, Float, Integer, String, or an instant", $ => {
        // Literal records take the JS sugar…
        const asDate = $.let(Plan.tableCells([{ at: W27, value: some(1.0) }]));
        $(Assert.equal(asDate.get(0n).at.unwrap("time"), W27));
        const asNumber = $.let(Plan.tableCells([{ at: 3, value: some(1.0) }]));
        $(Assert.equal(asNumber.get(0n).at.unwrap("number"), 3.0));
        $(Assert.equal(Plan.tableCells([{ at: "FINISH", value: none }]).get(0n).at.unwrap("ordinal"), "FINISH"));
        // …and an East array wraps by its element's STATIC `at` type, so a
        // `{ at: DateTimeType, value }` dataset compiles unchanged and a
        // numeric / string one lands on its arm.
        const DateCell = StructType({ at: DateTimeType, value: OptionType(FloatType) });
        const dates = $.const([{ at: W28, value: some(9.0) }], ArrayType(DateCell));
        $(Assert.equal(Plan.tableCells(dates).get(0n).at.unwrap("time"), W28));
        const FloatCell = StructType({ at: FloatType, value: OptionType(FloatType) });
        const floats = $.const([{ at: 2.0, value: some(9.0) }], ArrayType(FloatCell));
        $(Assert.equal(Plan.tableCells(floats).get(0n).at.unwrap("number"), 2.0));
        const IntCell = StructType({ at: IntegerType, value: OptionType(FloatType) });
        const ints = $.const([{ at: 4n, value: none }], ArrayType(IntCell));
        $(Assert.equal(Plan.tableCells(ints).get(0n).at.unwrap("number"), 4.0));
        $(Assert.equal(Plan.tableCells(ints).get(0n).value.hasTag("none"), true));
        const StrCell = StructType({ at: StringType, value: OptionType(FloatType) });
        const strs = $.const([{ at: "FINISH", value: some(2.0) }], ArrayType(StrCell));
        $(Assert.equal(Plan.tableCells(strs).get(0n).at.unwrap("ordinal"), "FINISH"));
        const InstCell = StructType({ at: Plan.Types.Instant, value: OptionType(FloatType) });
        const insts = $.const([{ at: variant("ordinal", "BIND"), value: some(2.0) }], ArrayType(InstCell));
        $(Assert.equal(Plan.tableCells(insts).get(0n).at.unwrap("ordinal"), "BIND"));
    });

    test("chart layers carry the x accessor's arm — a numeric x lands number points, a string x ordinal ones; annotations follow", $ => {
        const DayRow = StructType({ day: FloatType, y: FloatType });
        const IdxRow = StructType({ idx: IntegerType, y: FloatType });
        const PhaseRow = StructType({ phase: StringType, y: FloatType });
        const days = $.const([{ day: 1.0, y: 10.0 }, { day: 2.0, y: 20.0 }], ArrayType(DayRow));
        const idxs = $.const([{ idx: 3n, y: 10.0 }], ArrayType(IdxRow));
        const phases = $.const([{ phase: "PLATES", y: 1.0 }, { phase: "FINISH", y: 2.0 }], ArrayType(PhaseRow));
        const numeric = $.let(Plan.chart({ key: "n", label: "N", layers: [
            Chart.Column(days, { x: r => r.day, y: r => r.y }),
            Chart.refDot({ x: 2, y: 20, label: "PEAK" }),
            Chart.refBand({ x: [1, 2], label: "RAMP" }),
            // An Integer x is a number too (the Chart builder already floats it).
            Chart.Scatter(idxs, { x: r => r.idx, y: r => r.y }),
        ] }));
        const nk = $.let(numeric.get(0n).kind.unwrap("chart"));
        $(Assert.equal(nk.layers.get(0n).unwrap("column").points.get(0n).t.unwrap("number"), 1.0));
        $(Assert.equal(nk.layers.get(0n).unwrap("column").points.get(1n).t.unwrap("number"), 2.0));
        $(Assert.equal(nk.layers.get(1n).unwrap("refDot").t.unwrap("number"), 2.0));
        $(Assert.equal(nk.layers.get(2n).unwrap("refBand").x.unwrap("some").from.unwrap("number"), 1.0));
        $(Assert.equal(nk.layers.get(2n).unwrap("refBand").x.unwrap("some").to.unwrap("number"), 2.0));
        $(Assert.equal(nk.layers.get(3n).unwrap("scatter").points.get(0n).t.unwrap("number"), 3.0));
        const ordinal = $.let(Plan.chart({ key: "o", label: "O", layers: [
            Chart.Line(phases, { x: r => r.phase, y: r => r.y }),
            Chart.refDot({ x: "FINISH", y: 2 }),
        ] }));
        const ok = $.let(ordinal.get(0n).kind.unwrap("chart"));
        $(Assert.equal(ok.layers.get(0n).unwrap("line").points.get(1n).t.unwrap("ordinal"), "FINISH"));
        $(Assert.equal(ok.layers.get(1n).unwrap("refDot").t.unwrap("ordinal"), "FINISH"));
    });

    test("every element instant is the shared variant — cell refs report it, and a data-driven series carries the arm through", $ => {
        // A cell ref's `at` is an instant, so a number-axis cell reports a
        // number and an ordinal-axis cell a value — never an index.
        const ev = $.const(variant("cell", { row: Plan.ref("span", "m1"), at: Plan.at.number(3) }), Plan.Types.ElementRef);
        $(Assert.equal(ev.unwrap("cell").at.unwrap("number"), 3.0));
        // A series over numeric raw rows: the FloatType `start` / `end` fields
        // wrap through `Plan.run` with nothing else written.
        const JobRow = StructType({ start: FloatType, end: FloatType, state: EventStateType });
        const data = $.const(new Map([
            ["m1", { start: 1.0, end: 4.0, state: variant("actual", null) }],
        ]), DictType(StringType, JobRow));
        const p = $.let(Plan.Root({
            axis: Plan.axis.number({ window: { min: 1, max: 9 }, step: 1 }),
            data,
            series: [Plan.series.span(JobRow, {
                key: "span", title: "Span", label: (_r, k) => k,
                runs: (r, k) => [Plan.run({ key: k, start: r.start, end: r.end, label: k, state: r.state })],
            })],
        }));
        const run = $.let(p.rows.unwrap("inline").flatMap((_$, b) => b.rows).get(0n).kind.unwrap("span").runs.get(0n));
        $(Assert.equal(run.start.unwrap("number"), 1.0));
        $(Assert.equal(run.end.unwrap("number"), 4.0));
    });

    test("the axis kind is a TYPE — a series on another arm is refused at compile time; erased values pass", $ => {
        const JobRow = StructType({ start: FloatType, end: FloatType, when: DateTimeType, state: EventStateType });
        const data = $.const(new Map([
            ["m1", { start: 1.0, end: 4.0, when: W27, state: variant("actual", null) }],
        ]), DictType(StringType, JobRow));
        // The runs' kind rides the series' TYPE: a Float accessor makes a
        // `"number"` series, a DateTime accessor a `"time"` one — nothing is
        // written, the brand is inferred from the accessors' static types.
        const numberRuns = Plan.series.span(JobRow, {
            key: "n", title: "N", label: (_r, k) => k,
            runs: (r, k) => [Plan.run({ key: k, start: r.start, end: r.end, label: k, state: r.state })],
        });
        const timeRuns = Plan.series.span(JobRow, {
            key: "t", title: "T", label: (_r, k) => k,
            runs: (r, k) => [Plan.run({ key: k, start: r.when, end: r.when, label: k, state: r.state })],
        });
        const ok = $.let(Plan.Root({ axis: Plan.axis.number({ window: { min: 1, max: 9 }, step: 1 }), data, series: [numberRuns] }));
        $(Assert.equal(ok.axis.getTag(), "number"));
        // A `"time"` series on a `"number"` axis, and a mixed list on a
        // `"time"` axis, fail to COMPILE — the directives fail the build if
        // the check ever stops firing. (They still evaluate: the RUNTIME holds
        // rows to the axis at render, not here.)
        // @ts-expect-error — a "time" series cannot mount on a "number" axis
        const bad = $.let(Plan.Root({ axis: Plan.axis.number({ window: { min: 1, max: 9 }, step: 1 }), data, series: [timeRuns] }));
        $(Assert.equal(bad.axis.getTag(), "number"));
        // @ts-expect-error — a mixed list cannot mount on a "time" axis
        const mixed = $.let(Plan.Root({ axis: Plan.axis.time({ window: { min: W27, max: END }, resolution: "week" }), data, series: [timeRuns, numberRuns] }));
        $(Assert.equal(mixed.axis.getTag(), "time"));
        // Kind-ERASED values constrain nothing — a `$.const`-bound series list
        // and a `$.let`-bound axis both mount; those stay the render-time
        // diagnostic's to hold.
        const erased = $.const([timeRuns], ArrayType(Plan.Types.Series(JobRow)));
        const viaConst = $.let(Plan.Root({ axis: Plan.axis.number({ window: { min: 1, max: 9 }, step: 1 }), data, series: erased }));
        $(Assert.equal(viaConst.axis.getTag(), "number"));
        const axis = $.let(Plan.axis.number({ window: { min: 1, max: 9 }, step: 1 }), Plan.Types.Axis);
        const viaLet = $.let(Plan.Root({ axis, data, series: [timeRuns] }));
        $(Assert.equal(viaLet.axis.getTag(), "number"));
        // Literal rows brand the same way — through `Plan.series.rows` and the
        // kind factories: Date chips refuse a number axis, `Plan.at.number`
        // heat cells mount on it.
        const chips = Plan.series.rows(JobRow, { key: "c", title: "C" }, [
            Plan.cards({ key: "crew", label: "Crew", chips: [Plan.chip({ key: "s", from: W27, to: W28, label: "80h", state: "confirmed" })] }),
        ]);
        // @ts-expect-error — literal "time" chips cannot mount on a "number" axis
        const badRows = $.let(Plan.Root({ axis: Plan.axis.number({ window: { min: 1, max: 9 }, step: 1 }), data, series: [chips] }));
        $(Assert.equal(badRows.axis.getTag(), "number"));
        const heat = Plan.series.rows(JobRow, { key: "h", title: "H" }, [
            Plan.heat({ key: "load", label: "Load", cells: Plan.heatCells([{ at: Plan.at.number(3), value: some(40.0), label: none }]) }),
        ]);
        const okRows = $.let(Plan.Root({ axis: Plan.axis.number({ window: { min: 1, max: 9 }, step: 1 }), data, series: [heat] }));
        $(Assert.equal(okRows.axis.getTag(), "number"));
    });

}, { platformFns: TestImpl });
