/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the Plan's modules load east-ui-components' entry,
 * which needs one as it loads (#1177).
 *
 * The canvas controller (#815), framework-free: events in, state and effects
 * out. Every action runs its own effects before it returns, and notifies once;
 * a data change reconciles the UI state exactly as the canvas's first render of
 * it already showed; the source's channels outlive a disconnect. A slice's
 * source is the Plan's dated rows on e3 itself (`rail.test-utils.ts`, #1376);
 * the canvas's rows' never holds the window, and the canvas then holds its
 * own (#1344).
 */

import { describe, test, expect, afterEach, vi } from "vitest";
import { DateTimeType, IntegerType, StringType, VariantType, equalFor, none, printFor, some, toEastTypeValue, variant, type ValueTypeOf } from "@elaraai/east";
import { SeekQueryType } from "@elaraai/east-ui";
import { Slice } from "@elaraai/east-ui/internal";
import { registerReactiveTracker, type ReactiveTracker } from "@elaraai/east-ui-components";
import { getStore, recordSliceDomain, recordSliceWindow } from "@elaraai/east-ui-components/internal";
import { Data } from "@elaraai/e3-ui/internal";
import * as records from "@elaraai/e3-ui/examples/plan/plan-records";
import { e3Harness } from "../../e3-web-mount.test-utils.js";
import { PLAN_COLUMN_WIDTHS, PLAN_UNLAID_PLOT } from "../geometry.js";
import { timeInstant } from "../instant.js";
import { GROUP_H, ROW_H, canvasRowsOf, restUi, rowItemKey, rowKeyOf, skeletonHeight, toCanvasRows, windowSkeleton, type PlanBodyItem, type PlanRootValue, type PlanRowId, type PlanWireRow } from "../model.js";
import { entry } from "../row-id.test-utils.js";
import { persistedOf, type PlanPersisted } from "../persisted.js";
import { createPlanWindowHold } from "../root/window.js";
import type { PlanResolution } from "../scale.js";
import { columnPeriod } from "../../shared/time/period.js";
import { PLAN_PAGE_SIZE } from "../use-plan-paging.js";
import { createPlanController, reconciledUi, type PlanController, type PlanUiBindValue, type PlanUiStateValue } from "./index.js";
import { blocksSource, oneBlock, rowId, rowIdEqual, rowItem, rowKey, testKeyOf } from "../plan.test-utils.js";
import { RAIL_MODULES, bindRail } from "../rail.test-utils.js";

// Each test a store of its own, and its own workspace of the Plan's records.
e3Harness(RAIL_MODULES, { measure: false });

const W27 = new Date("2026-06-29T00:00:00Z");           // Monday, ISO week 27
const W39 = new Date("2026-09-21T00:00:00Z");           // exclusive max → 12 weeks
const W40 = new Date("2026-09-28T00:00:00Z");           // the end of the week the dated rows' last date falls in
const DAY = 86_400_000;
const WEEK = 7 * DAY;
/** How many columns a period's preset shows on a plot not laid out, as a controller's with no canvas is (#1740). */
const PRESET = Math.floor(PLAN_UNLAID_PLOT / PLAN_COLUMN_WIDTHS.preset);

const span = () => variant("span", { runs: [], decisions: [], ports: [], rollup: none });
const group = (): PlanWireRow["kind"] => variant("group", { summary: variant("none", null) });

/** One WIRE row, as the source serves it — named by its test key (#822). */
function planRow(key: string, kind: unknown = span(), parent?: string, series?: string): PlanWireRow {
    return {
        id: rowId(key, series),
        parent: parent !== undefined ? some(rowId(parent, series)) : none,
        gutter: { label: key, id: false, sub: none, value: none, meta: none, stacked: false, swatches: [] },
        kind,
        collapsed: false, pinned: false, height: none, status: none, expand: none,
        edits: { drop: false, move: none, values: [] },
    } as unknown as PlanWireRow;
}

/** A decoded root — the inline stream unless a paged source is given, on the
 *  `pinned` arm when the source names its revision and the `paged` arm when it
 *  names none; callbacks as the decoder hands them over (plain functions
 *  inside `some`). Its rows are keyed by String, as `Plan.Root` says of data
 *  keyed so, unless a test gives another key type. */
function root(rows: PlanWireRow[], opts: Partial<Record<string, unknown>> = {}): PlanRootValue {
    const src = opts.source as object | undefined;
    return {
        rows: src !== undefined ? variant("revision" in src ? "pinned" : "paged", blocksSource(src)) : variant("inline", oneBlock(rows)),
        rowsKeyType: some(toEastTypeValue(StringType)),
        windowEntries: BigInt(PLAN_PAGE_SIZE),
        links: [],
        axis: variant("time", {
            mode: variant("resolution", {
                window: some({ min: W27, max: W39 }), resolution: variant("week", null),
                resolutions: [variant("week", null), variant("day", null)],
            }),
            now: none, format: none, bounds: none,
        }),
        grain: none, popover: none, hover: none, expandRender: none, expandGutter: none, editing: none, pick: none,
        slice: none, nested: none, footer: [], id: none, sources: [], canDrop: none,
        onSelect: none, onElementClick: none, onGroupToggle: none, onGrainChange: none, ui: none, style: none,
        ...opts,
    } as unknown as PlanRootValue;
}

const ROWS = [planRow("G", group()), planRow("g1", span(), "G"), planRow("r1"), planRow("r2"), planRow("r3")];
/** Rows keyed as a composite record keys them (east-workspace#1696): the ERP's numbered, the plant's own named. */
const Sourced = VariantType({ erp: IntegerType, own: StringType });
const printSourced = printFor(Sourced);
const sameQuery = equalFor(SeekQueryType);
/** {@link ROWS} without one row. */
const without = (key: string) => ROWS.filter((r) => !rowIdEqual(r.id, rowId(key)));
/** A row's test key from its id. */
const nameOf = (id: PlanRowId) => id.value.path.join("/");

/**
 * A source of a Plan's slice — the dated rows, holding the 12-week window, as an event kind's or a tab's does — or, as
 * `rows`, the canvas's rows', whose range holds none; and what an action writes into it (#1344).
 *
 * The dated rows' dates run from W27 to W39, the first and the last each a row's own: with the axis's stated window,
 * the time a canvas over them knows (#1740). `dates` waits for e3 to say so — until it has, nothing bounds a period's
 * preset or a pan.
 */
async function windowSlice(key: string, source: "dated" | "rows" = "dated") {
    const rail = await bindRail(() => Slice.bindRecords(key, {
        [source]: {
            source: Data.bindPaged(records.planDatedRows, { indexes: ["plan_dated_rows_by_at"] }),
            fields: { at: { label: "At" } }, range: "at", initial: { at: { from: W27, to: W39 } },
        },
    }), []);
    const part = rail.part(source);
    const window = (): [number, number] => {
        const held = recordSliceWindow(part)!;
        return [held.min, held.max];
    };
    const dates = async (): Promise<void> => {
        await vi.waitFor(() => { expect(recordSliceDomain(part)).toEqual({ kind: "datetime", min: W27.getTime(), max: W39.getTime() }); });
    };
    return { chrome: some(rail.chrome), writes: () => rail.writes(source), state: () => part.read(), window, dates };
}

/** A controller already showing `value`, with a count of its notifications. */
function show(value: PlanRootValue, persist?: (p: PlanPersisted) => void) {
    const c = createPlanController({ grain: "resource", collapsed: [], persist });
    c.setValue(value, value);
    let notified = 0;
    c.subscribe(() => { notified += 1; });
    return { c, notified: () => notified };
}

const microtasks = () => new Promise<void>((r) => queueMicrotask(r));

describe("actions run their own effects (#815)", () => {
    test("two effectful actions in ONE handler both run — `]` twice pans two periods", async () => {
        const s = await windowSlice("c815-pan");
        const { c } = show(root(ROWS, { slice: s.chrome }));
        const [from] = s.window();
        // One handler, two presses. The effect batch this replaces was
        // REPLACED by the second dispatch before it drained: one pan landed.
        // The rows' dates are not read yet, so nothing bounds the pans.
        c.dispatch({ t: "key", key: "]" });
        c.dispatch({ t: "key", key: "]" });
        expect(s.window()[0] - from).toBe(2 * WEEK);
        expect(s.writes()).toBe(2);
    });

    test("a pan steps no further than the time the canvas knows — the rows' dates, with the stated window: the keys and a pan of the window's length stop at its ends, and write nothing there (#1740, ruled 29 Nov 2026)", async () => {
        const s = await windowSlice("c1740-pan-known");
        const { c } = show(root(ROWS, { slice: s.chrome }));
        await s.dates();
        // The twelve weeks start where the rows' dates do, and the last row's date is the first day of the week after
        // them: one week on is the last there is.
        c.dispatch({ t: "key", key: "]" });
        expect(s.window()).toEqual([W27.getTime() + WEEK, W40.getTime()]);
        c.dispatch({ t: "key", key: "]" });
        expect(s.window()).toEqual([W27.getTime() + WEEK, W40.getTime()]);
        expect(s.writes()).toBe(1);
        c.dispatch({ t: "key", key: "[" });
        c.dispatch({ t: "key", key: "[" });
        expect(s.window()).toEqual([W27.getTime(), W39.getTime()]);
        expect(s.writes()).toBe(2);
        // A step of the window's own length, as the date navigator's arrow asks: as many weeks as are left — one — and
        // back; then none.
        c.dispatch({ t: "pan", buckets: 12 });
        expect(s.window()).toEqual([W27.getTime() + WEEK, W40.getTime()]);
        c.dispatch({ t: "pan", buckets: -12 });
        c.dispatch({ t: "pan", buckets: -12 });
        expect(s.window()).toEqual([W27.getTime(), W39.getTime()]);
        expect(s.writes()).toBe(4);
    });

    test("a window the viewer names is held to nothing — a brush drawn past the rows' dates lands — and from there a pan steps back toward them, never further on (#1740)", async () => {
        const s = await windowSlice("c1740-pan-outside");
        const { c } = show(root(ROWS, { slice: s.chrome }));
        await s.dates();
        const past = W40.getTime() + 4 * WEEK;
        c.dispatch({ t: "brush.commit", min: timeInstant(new Date(past)), max: timeInstant(new Date(past + 4 * WEEK)) });
        expect(s.window()).toEqual([past, past + 4 * WEEK]);
        // Four weeks are days on the plot: a day on is refused, a day back taken.
        c.dispatch({ t: "key", key: "]" });
        expect(s.window()).toEqual([past, past + 4 * WEEK]);
        c.dispatch({ t: "key", key: "[" });
        expect(s.window()).toEqual([past - DAY, past + 4 * WEEK - DAY]);
    });

    test("two different effects in one handler both reach the author — a select, then a grain cycle", async () => {
        const calls: string[] = [];
        const { c } = show(root(ROWS, {
            onSelect: some((id: PlanRowId) => { calls.push(`select ${nameOf(id)}`); }),
            onGrainChange: some((g: { type: string }) => { calls.push(`grain ${g.type}`); }),
        }));
        c.dispatch({ t: "row.select", key: rowKey("r1") });
        c.dispatch({ t: "key", key: "g" });
        // Callbacks fire after the handler, never inside it.
        expect(calls).toEqual([]);
        await microtasks();
        expect(calls).toEqual(["select r1", "grain group"]);
    });

    test("a period pressed is a range, and nothing of the period is written: twelve weeks come in to the days the plot holds at the preset width, and the columns follow; the weeks then are the whole of the time the canvas knows, where the plot holds more of them than it has — never weeks that hold nothing (#1344, #1740, ruled 29 Nov 2026)", async () => {
        const s = await windowSlice("c815-res");
        const { c, notified } = show(root(ROWS, { slice: s.chrome }));
        await s.dates();
        const store = c.getSnapshot().store;
        const resolution = s.state().resolution;
        c.dispatch({ t: "resolution.set", resolution: "day" });
        // One write, of the window: whole days from the one the twelve weeks start in. The source's own resolution is
        // as it was — the period is read from the range, and kept nowhere.
        expect(s.writes()).toBe(1);
        expect(s.state().resolution).toEqual(resolution);
        expect(s.window()).toEqual([W27.getTime(), W27.getTime() + PRESET * DAY]);
        // The machine's state did not move — the slice is the window's truth.
        // The one notification is the live region's (#819).
        expect(c.getSnapshot().store).toBe(store);
        expect(c.getSnapshot().announce?.text).toBe("Resolution: day");
        expect(notified()).toBe(1);
        // The week: the plot holds twenty, and the rows' dates thirteen, from W27 to the week their last falls in. The
        // window is those thirteen, where it was W27 and the twenty weeks after it, seven of them holding nothing.
        c.dispatch({ t: "resolution.set", resolution: "week" });
        expect(s.writes()).toBe(2);
        expect(PRESET).toBeGreaterThan(13);
        expect(s.window()).toEqual([W27.getTime(), W40.getTime()]);
        expect(c.getSnapshot().announce?.text).toBe("Resolution: week");
        // Pressed again, it is the window shown already: nothing is written, and nothing said.
        const said = c.getSnapshot().announce?.seq;
        c.dispatch({ t: "resolution.set", resolution: "week" });
        expect(s.writes()).toBe(2);
        expect(c.getSnapshot().announce?.seq).toBe(said);
    });

    test("a preset is whole periods, so the range written is the range its columns draw: the months run from 1 June, where a month's columns draw from, to the end of the month the rows' dates end in; and periods pressed one after another are pressed from one instant — the days after the months are W27's again, never 1 June's (#1740, ruled 29 Nov 2026)", async () => {
        const s = await windowSlice("c815-res-coarse");
        const hold = createPlanWindowHold();
        const c = createPlanController({ grain: "resource", collapsed: [], windowHold: hold });
        const offered: readonly PlanResolution[] = ["day", "week", "month"];
        const v = root(ROWS, {
            slice: s.chrome,
            axis: variant("time", {
                mode: variant("resolution", {
                    window: some({ min: W27, max: W39 }), resolution: variant("week", null),
                    resolutions: [variant("day", null), variant("week", null), variant("month", null)],
                }),
                now: none, format: none, bounds: none,
            }),
        });
        c.setValue(v, v);
        await s.dates();
        const june = Date.UTC(2026, 5, 1);
        const october = Date.UTC(2026, 9, 1);
        c.dispatch({ t: "resolution.set", resolution: "month" });
        // Four months hold the rows' dates, and the plot holds twenty: the whole of them, each whole. From a start left
        // on 29 June the window held two days of the June its columns drew, and ran on to 2028.
        expect(s.window()).toEqual([june, october]);
        expect(c.getSnapshot().announce?.text).toBe("Resolution: month");
        // Months are drawn, where the plot alone gives four months weeks: the period pressed stands.
        expect(columnPeriod(june, october, hold.plot, offered, PLAN_COLUMN_WIDTHS.floor)).toBe("week");
        expect(hold.periodFor(june, october, offered)).toBe("month");
        expect(hold.pressed).toEqual({ at: W27.getTime(), from: june, to: october });
        // Days, pressed on the months' window, are pressed from where the months were: W27, as Day pressed first is.
        c.dispatch({ t: "resolution.set", resolution: "day" });
        expect(s.window()).toEqual([W27.getTime(), W27.getTime() + PRESET * DAY]);
        c.dispatch({ t: "resolution.set", resolution: "month" });
        expect(s.window()).toEqual([june, october]);
        c.dispatch({ t: "resolution.set", resolution: "day" });
        expect(s.window()).toEqual([W27.getTime(), W27.getTime() + PRESET * DAY]);
        // A window moved by anything else is pressed from its own start: a brush over two weeks of August, then Day.
        const august = Date.UTC(2026, 7, 10);
        c.dispatch({ t: "brush.commit", min: timeInstant(new Date(august)), max: timeInstant(new Date(august + 2 * WEEK)) });
        c.dispatch({ t: "resolution.set", resolution: "day" });
        expect(s.window()).toEqual([august, august + PRESET * DAY]);
    });

    test("a period the axis does not offer sets nothing", async () => {
        const s = await windowSlice("c1740-unoffered");
        const { c } = show(root(ROWS, { slice: s.chrome }));
        c.dispatch({ t: "resolution.set", resolution: "month" });
        expect(s.writes()).toBe(0);
        expect(s.window()).toEqual([W27.getTime(), W39.getTime()]);
        expect(c.getSnapshot().announce).toBeNull();
    });
});

describe("the window a canvas holds itself (#1344)", () => {
    /**
     * A controller over a canvas whose slice's one source is its rows' — whose range holds no window — with its hold; the
     * root's other fields as given.
     */
    async function overRows(key: string, opts: Partial<Record<string, unknown>> = {}) {
        const s = await windowSlice(key, "rows");
        const hold = createPlanWindowHold();
        let moved = 0;
        hold.subscribe(() => { moved += 1; });
        const c = createPlanController({ grain: "resource", collapsed: [], windowHold: hold });
        const v = root(ROWS, { slice: s.chrome, ...opts });
        c.setValue(v, v);
        return { s, hold, c, moved: () => moved };
    }

    /** Days, weeks and months, finest first, as a canvas asks its hold for them; and an axis offering them, now in August. */
    const OFFERED: readonly PlanResolution[] = ["day", "week", "month"];
    const MONTHS_OFFERED = variant("time", {
        mode: variant("resolution", {
            window: some({ min: W27, max: W39 }), resolution: variant("week", null),
            resolutions: [variant("day", null), variant("week", null), variant("month", null)],
        }),
        now: some(new Date("2026-08-12T09:00:00Z")), format: none, bounds: none,
    });

    test("a fallback to a coarser period stands as the window moves along — a pan, a pan of the window's own length, the now rung — and a period pressed tries its own again, also where its preset is the range held (#1799)", async () => {
        const { hold, c, moved } = await overRows("c1799-fallback", { axis: MONTHS_OFFERED });
        /** The period the canvas's next render reads for the window the hold shows. */
        const period = () => hold.periodFor(hold.last![0], hold.last![1], OFFERED);
        // The canvas's first render: the twelve weeks are weeks on the plot. Its readers show nothing of them at weeks,
        // where a month's summary shades them: it falls back to months, the range as it is, and the render is told.
        expect(hold.periodFor(W27.getTime(), W39.getTime(), OFFERED)).toBe("week");
        hold.fallBack("month");
        expect(moved()).toBe(1);
        // `]`: the months on by one, whole — the columns stay months, where the plot alone gives the range weeks.
        const july = Date.UTC(2026, 6, 1);
        const november = Date.UTC(2026, 10, 1);
        c.dispatch({ t: "key", key: "]" });
        expect(hold.last).toEqual([july, november]);
        expect(columnPeriod(july, november, PLAN_UNLAID_PLOT, OFFERED, PLAN_COLUMN_WIDTHS.floor)).toBe("week");
        expect(period()).toBe("month");
        // A pan of the window's own length, as a step is: four months on, and months still.
        c.dispatch({ t: "pan", buckets: 4 });
        expect(hold.last).toEqual([november, Date.UTC(2027, 2, 1)]);
        expect(period()).toBe("month");
        // The now rung: as many months, the 12th of August's a third of the way in — months still.
        c.dispatch({ t: "key", key: "n" });
        expect(hold.last).toEqual([july, november]);
        expect(period()).toBe("month");
        // Weeks pressed: tried again — their preset whole weeks, from the one 1 July falls in, the columns weeks.
        c.dispatch({ t: "resolution.set", resolution: "week" });
        expect(hold.last).toEqual([W27.getTime(), W27.getTime() + PRESET * WEEK]);
        expect(period()).toBe("week");
        // Fallen back there too, weeks pressed again: their preset is the range held, which is written no more — and the
        // weeks are tried again all the same, the render told once.
        hold.fallBack("month");
        expect(period()).toBe("month");
        const held = hold.last;
        const told = moved();
        c.dispatch({ t: "resolution.set", resolution: "week" });
        expect(hold.last).toBe(held);
        expect(moved()).toBe(told + 1);
        expect(period()).toBe("week");
    });

    test("no source holding the window, the keys and the brush move the canvas's own — its hold, which tells its render — and write nothing into the rows", async () => {
        const { s, hold, c, moved } = await overRows("c1344-hold");
        const where = s.state().where;
        // Two presses in one handler pan two periods from the axis's window, each read back from the hold.
        c.dispatch({ t: "key", key: "]" });
        c.dispatch({ t: "key", key: "]" });
        expect(hold.last).toEqual([W27.getTime() + 2 * WEEK, W39.getTime() + 2 * WEEK]);
        expect(moved()).toBe(2);
        // A brush's window, and its clear: the axis's window again.
        c.dispatch({ t: "brush.commit", min: timeInstant(new Date(W27.getTime() + WEEK)), max: timeInstant(W39) });
        expect(hold.last).toEqual([W27.getTime() + WEEK, W39.getTime()]);
        c.dispatch({ t: "brush.clear" });
        expect(hold.last).toEqual([W27.getTime(), W39.getTime()]);
        expect(moved()).toBe(4);
        // The rows' narrowing — their range among it — is as it was: nothing of theirs is read again.
        expect(s.writes()).toBe(0);
        expect(s.state().where).toEqual(where);
    });

    test("no source holding the window, a period pressed moves the canvas's own: nothing is written into the rows, and their narrowing stands (#1740)", async () => {
        const { s, hold, c, moved } = await overRows("c1344-res");
        const state = s.state();
        c.dispatch({ t: "resolution.set", resolution: "day" });
        expect(s.writes()).toBe(0);
        expect(s.state().resolution).toEqual(state.resolution);
        expect(s.state().where).toEqual(state.where);
        // Its twelve weeks come in to the day's preset, and the columns are days. Nothing is known of what its series
        // read, so nothing bounds it.
        expect(moved()).toBe(1);
        expect(hold.last).toEqual([W27.getTime(), W27.getTime() + PRESET * DAY]);
        expect(c.getSnapshot().announce?.text).toBe("Resolution: day");
    });

    test("no source holding the window, the time the canvas knows is what its series read, with the stated window: a period's preset and a pan keep inside it (#1740, ruled 29 Nov 2026)", async () => {
        const { hold, c, moved } = await overRows("c1740-own-known");
        // Its series read sixteen weeks from W27, as the canvas tells its hold; the stated window is their first twelve.
        const last = W27.getTime() + 16 * WEEK;
        hold.span = [W27.getTime(), last];
        // The plot holds twenty weeks: the preset is the sixteen there are.
        c.dispatch({ t: "resolution.set", resolution: "week" });
        expect(hold.last).toEqual([W27.getTime(), last]);
        // Neither arrow has anywhere to go: nothing moves, and the render is told nothing.
        const told = moved();
        c.dispatch({ t: "pan", buckets: 16 });
        c.dispatch({ t: "key", key: "[" });
        expect(hold.last).toEqual([W27.getTime(), last]);
        expect(moved()).toBe(told);
        // Days: twenty from W27. A step of the window's length runs to the series' end in five, the last a step of the
        // twelve days left; then none.
        c.dispatch({ t: "resolution.set", resolution: "day" });
        expect(hold.last).toEqual([W27.getTime(), W27.getTime() + PRESET * DAY]);
        for (let step = 0; step < 4; step += 1) c.dispatch({ t: "pan", buckets: PRESET });
        expect(hold.last).toEqual([W27.getTime() + 4 * PRESET * DAY, W27.getTime() + 5 * PRESET * DAY]);
        c.dispatch({ t: "pan", buckets: PRESET });
        expect(hold.last).toEqual([last - PRESET * DAY, last]);
        const end = moved();
        c.dispatch({ t: "pan", buckets: PRESET });
        expect(moved()).toBe(end);
    });

    test("a zoom to a table cell's period is as many of it about the middle the cell names (#1438, #1740)", async () => {
        const { s, hold, c, moved } = await overRows("c1438-about");
        const about = W27.getTime() + 30 * DAY;
        c.dispatch({ t: "resolution.set", resolution: "day", about });
        expect(moved()).toBe(1);
        expect(hold.last).toEqual([about - (PRESET / 2) * DAY, about + (PRESET / 2) * DAY]);
        expect(s.writes()).toBe(0);
        expect(c.getSnapshot().announce?.text).toBe("Resolution: day");
    });

    test("the canvas's plot, laid out, is what a period's preset counts its columns on: half the width shows half the days", async () => {
        const { hold, c } = await overRows("c1740-plot");
        hold.layOut(PLAN_UNLAID_PLOT / 2);
        c.dispatch({ t: "resolution.set", resolution: "day" });
        expect(hold.last).toEqual([W27.getTime(), W27.getTime() + (PRESET / 2) * DAY]);
    });

    test("a canvas with no slice keeps the axis's stated window: the keys move nothing", () => {
        const hold = createPlanWindowHold();
        const c = createPlanController({ grain: "resource", collapsed: [], windowHold: hold });
        const v = root(ROWS);
        c.setValue(v, v);
        c.dispatch({ t: "key", key: "]" });
        c.dispatch({ t: "brush.clear" });
        expect(hold.version).toBe(0);
        expect(hold.last).toBeUndefined();
    });
});

describe("one notification per action", () => {
    test("an action that changes something notifies once; one that changes nothing, never", () => {
        const { c, notified } = show(root(ROWS));
        c.dispatch({ t: "row.select", key: rowKey("r1") });
        expect(notified()).toBe(1);
        // Re-selecting holds (selection is idempotent) — nothing moved.
        c.dispatch({ t: "row.select", key: rowKey("r1") });
        expect(notified()).toBe(1);
        // The same value again is no change at all.
        const same = c.getSnapshot();
        expect(c.getSnapshot()).toBe(same);
    });
});

describe("reconcile is the view the canvas already drew (#610, #815)", () => {
    test("a value without the selected, focused row drops both — and setValue commits exactly the render's view", () => {
        const v1 = root(ROWS);
        const { c } = show(v1);
        c.dispatch({ t: "row.select", key: rowKey("r2") });
        c.dispatch({ t: "focus.links", key: rowKey("r2") });
        const v2 = root(without("r2"));
        // What the canvas's first render of v2 draws — before anything commits.
        const view = reconciledUi(c.getSnapshot().store, {
            alive: new Set(["G", "g1", "r1", "r3"].map((k) => rowKey(k))), complete: true,
            declaredCollapsed: new Set(), declaredGrain: "resource",
        });
        expect(view.selected).toBeNull();
        expect(view.focus).toBeNull();
        c.setValue(v2, v2);
        expect(c.getSnapshot().store.ui).toEqual(view);
        // The row coming back is a NEW row: its old selection does not return.
        c.setValue(v1, v1);
        expect(c.getSnapshot().store.ui.selected).toBeNull();
    });

    test("the commit of a drawn reconcile notifies nobody — the value renders once", () => {
        const { c, notified } = show(root(ROWS));
        c.dispatch({ t: "row.select", key: rowKey("r2") });
        const n = notified();
        const v2 = root(without("r2"));
        c.setValue(v2, v2);
        // Pruned for real, and silently: the canvas drew exactly this.
        expect(c.getSnapshot().store.ui.selected).toBeNull();
        expect(notified()).toBe(n);
    });

    test("a changed DECLARED grain notifies — it clears the selection of a row that is still there", () => {
        const { c, notified } = show(root(ROWS));
        c.dispatch({ t: "row.select", key: rowKey("r1") });
        const n = notified();
        const regrained = root(ROWS, { grain: some(variant("group", null)) });
        c.setValue(regrained, regrained);
        expect(c.getSnapshot().store.ui.selected).toBeNull();
        expect(c.getSnapshot().store.ui.grain).toBe("group");
        expect(notified()).toBe(n + 1);
    });

    test("a closure-only change (same data identity) reconciles nothing", () => {
        const v = root(ROWS);
        const { c, notified } = show(v);
        c.dispatch({ t: "group.toggle", key: rowKey("G") });
        const n = notified();
        const before = c.getSnapshot().store;
        c.setValue(root(ROWS, { onSelect: some(() => undefined) }), v);
        expect(c.getSnapshot().store).toBe(before);
        expect(notified()).toBe(n);
    });
});

describe("the open element overlay", () => {
    const BODY = { body: "A" } as never;
    const runRef = (run: string) => variant("run", { row: rowId("r1"), run }) as never;

    test("the resolver runs first — only a `some` body opens; one element's surface at a time", () => {
        const resolved: string[] = [];
        const { c } = show(root(ROWS, {
            popover: some((ref: { value: { run: string } }) => {
                resolved.push(ref.value.run);
                return ref.value.run === "none" ? none : some(BODY);
            }),
        }));
        c.overlayIntent("popover", runRef("none"), true);
        expect(c.getSnapshot().overlay.popover).toBeNull();
        c.overlayIntent("popover", runRef("a"), true);
        expect(c.getSnapshot().overlay.popover).toMatchObject({ body: BODY });
        // Another element opening takes the surface; the first's late close
        // intent then closes nothing.
        c.overlayIntent("popover", runRef("b"), true);
        c.overlayIntent("popover", runRef("a"), false);
        expect(c.getSnapshot().overlay.popover?.ref).toEqual(runRef("b"));
        c.overlayIntent("popover", runRef("b"), false);
        expect(c.getSnapshot().overlay.popover).toBeNull();
        expect(resolved).toEqual(["none", "a", "b"]);
    });

    test("an element already open is not resolved again; a popover takes the surface from a hover card", () => {
        const resolved: string[] = [];
        const resolver = (kind: string) => (ref: { value: { run: string } }) => {
            resolved.push(`${kind}:${ref.value.run}`);
            return some(BODY);
        };
        const { c, notified } = show(root(ROWS, { popover: some(resolver("pop")), hover: some(resolver("hov")) }));
        c.overlayIntent("hover", runRef("a"), true);
        const n = notified();
        c.overlayIntent("hover", runRef("a"), true);
        expect(resolved).toEqual(["hov:a"]);
        expect(notified()).toBe(n);
        c.overlayIntent("popover", runRef("a"), true);
        expect(c.getSnapshot().overlay.popover).not.toBeNull();
        expect(c.getSnapshot().overlay.hover).toBeNull();
        expect(resolved).toEqual(["hov:a", "pop:a"]);
    });

    test("a tooltip opens with its mark's text and closes; the same mark again changes nothing", () => {
        const { c, notified } = show(root(ROWS));
        c.tooltipIntent({ key: "r1|port|0", text: "IN" });
        expect(c.getSnapshot().overlay.tooltip).toEqual({ key: "r1|port|0", text: "IN" });
        const n = notified();
        c.tooltipIntent({ key: "r1|port|0", text: "IN" });
        expect(notified()).toBe(n);
        // Another mark with the same text is another anchor.
        c.tooltipIntent({ key: "r2|port|0", text: "IN" });
        expect(c.getSnapshot().overlay.tooltip?.key).toBe("r2|port|0");
        c.tooltipIntent(null);
        expect(c.getSnapshot().overlay.tooltip).toBeNull();
    });

    test("a resolver that throws opens nothing, and says why", () => {
        const errors: unknown[] = [];
        const original = console.error;
        console.error = (...a: unknown[]) => { errors.push(a[0]); };
        try {
            const { c } = show(root(ROWS, { hover: some(() => { throw new Error("bad lookup"); }) }));
            c.overlayIntent("hover", runRef("a"), true);
            expect(c.getSnapshot().overlay.hover).toBeNull();
            expect(String(errors[0])).toMatch(/hover resolver failed/);
        } finally {
            console.error = original;
        }
    });
});

describe("the author's callbacks", () => {
    test("every element click reaches the ONE onElementClick with its ref — after the handler (#824)", async () => {
        const calls: string[] = [];
        const { c } = show(root(ROWS, {
            onElementClick: some((ref: { type: string; value: { key?: string } }) => { calls.push(`${ref.type}${ref.value.key !== undefined ? ` ${ref.value.key}` : ""}`); }),
        }));
        c.elementClick(variant("event", { row: rowId("r1"), event: "e1" }) as never);
        c.elementClick(variant("run", { row: rowId("r1"), run: "x1" }) as never);
        c.elementClick(variant("link", { key: "t1", from: { row: rowId("r1"), run: "x1" }, to: { row: rowId("r2"), run: "y1" } }) as never);
        expect(calls).toEqual([]);
        await microtasks();
        expect(calls).toEqual(["event", "run", "link t1"]);
    });

    test("a click reaches the LATEST root's onElementClick — a closure-only change swaps the callback", async () => {
        const calls: string[] = [];
        const clickOf = (tag: string) => some(() => { calls.push(tag); });
        const first = root(ROWS, { onElementClick: clickOf("first") });
        const { c } = show(first);
        c.setValue(root(ROWS, { onElementClick: clickOf("latest") }), first);
        c.elementClick(variant("run", { row: rowId("r1"), run: "x1" }) as never);
        expect(calls).toEqual([]);
        await microtasks();
        expect(calls).toEqual(["latest"]);
    });

    test("with no onElementClick declared, a click reports to no one", async () => {
        const { c } = show(root(ROWS));
        c.elementClick(variant("run", { row: rowId("r1"), run: "x1" }) as never);
        await microtasks();
        expect(c.getSnapshot().store.ui.selected).toBeNull();
    });
});

describe("payloads name rows by their typed id (#822)", () => {
    test("onSelect and onGroupToggle receive the row's id — never its key", async () => {
        const selected: PlanRowId[] = [];
        const toggled: { row: PlanRowId; expanded: boolean }[] = [];
        const { c } = show(root(ROWS, {
            onSelect: some((id: PlanRowId) => { selected.push(id); }),
            onGroupToggle: some((e: { row: PlanRowId; expanded: boolean }) => { toggled.push(e); }),
        }));
        c.dispatch({ t: "row.select", key: rowKey("r2") });
        c.dispatch({ t: "group.toggle", key: rowKey("G") });
        await microtasks();
        expect(selected).toHaveLength(1);
        expect(rowIdEqual(selected[0]!, rowId("r2"))).toBe(true);
        expect(nameOf(selected[0]!)).toBe("r2");
        expect(toggled).toHaveLength(1);
        expect(rowIdEqual(toggled[0]!.row, rowId("G"))).toBe(true);
        expect(toggled[0]!.expanded).toBe(false);
    });

    test("a repeated id's row still names the id it repeats", async () => {
        const selected: PlanRowId[] = [];
        const { c } = show(root([...ROWS, planRow("r1")], { onSelect: some((id: PlanRowId) => { selected.push(id); }) }));
        c.dispatch({ t: "row.select", key: `${rowKey("r1")}#1` });
        await microtasks();
        expect(selected).toHaveLength(1);
        expect(rowIdEqual(selected[0]!, rowId("r1"))).toBe(true);
    });
});

describe("keyboard navigation (#819)", () => {
    test("a move takes the tab stop, asks for focus once, and asks the frame to scroll only when told how", () => {
        const { c, notified } = show(root(ROWS));
        c.focusItem("r:r2", "auto");
        const moved = c.getSnapshot();
        expect(moved.nav.active).toBe("r:r2");
        expect(moved.nav.request).toEqual({ key: "r:r2", seq: 1 });
        expect(moved.scroll).toMatchObject({ owner: "nav", nav: { key: "r:r2", align: "auto", seq: 1 } });
        expect(notified()).toBe(1);
        // The row took focus: the request is spent — a remount will not take it again.
        c.focusDone(1);
        expect(c.getSnapshot().nav).toEqual({ active: "r:r2", request: null });
        // A move beside the focused row asks for no scroll: the scroll target stays.
        c.focusItem("r:r3");
        expect(c.getSnapshot().scroll.nav).toEqual({ key: "r:r2", align: "auto", seq: 1 });
        expect(c.getSnapshot().nav.request).toEqual({ key: "r:r3", seq: 2 });
        // A stale focusDone spends nothing.
        c.focusDone(1);
        expect(c.getSnapshot().nav.request).toEqual({ key: "r:r3", seq: 2 });
    });

    test("focus landing in an item (a click) moves the tab stop, and nothing else", () => {
        const { c, notified } = show(root(ROWS));
        c.itemFocused("r:r1");
        expect(c.getSnapshot().nav).toEqual({ active: "r:r1", request: null });
        expect(c.getSnapshot().scroll.owner).toBe("search");
        const n = notified();
        c.itemFocused("r:r1");
        expect(notified()).toBe(n);
    });
});

describe("events selected from outside the canvas (#1198)", () => {
    test("the selection is the events, on their row — its folded group and the group grain opened, scrolled to, the tab stop; one notification, the selection said", () => {
        const rows = [{ ...planRow("G", group()), collapsed: true } as PlanWireRow, planRow("g1", span(), "G"), planRow("r1")];
        const v = root(rows, { grain: some(variant("group", null)) });
        const c = createPlanController({ grain: "group", collapsed: [rowKey("G")] });
        c.setValue(v, v);
        let notified = 0;
        c.subscribe(() => { notified += 1; });
        c.selectEvents(["e1", "e2"], rowKey("g1"));
        const snap = c.getSnapshot();
        expect(snap.store.ui.collapsed.has(rowKey("G"))).toBe(false);
        expect(snap.store.ui.grain).toBe("resource");
        expect([snap.store.ui.selected, snap.store.ui.elements]).toEqual([rowKey("g1"), ["e1", "e2"]]);
        // Brought into view — the narrow layout told the row itself — and made
        // the tab stop; DOM focus stays on the control that asked.
        expect(snap.scroll).toMatchObject({ owner: "nav", nav: { key: rowItem("g1"), align: "auto", row: rowKey("g1") } });
        expect(snap.nav).toEqual({ active: rowItem("g1"), request: null });
        expect(snap.announce?.text).toBe("2 events selected");
        expect(notified).toBe(1);
    });

    test("with no row — the viewer hid the series that draws them — the events are selected and nothing scrolls", () => {
        const { c } = show(root(ROWS));
        const scroll = c.getSnapshot().scroll;
        c.selectEvents(["e1"], null);
        expect([c.getSnapshot().store.ui.selected, c.getSnapshot().store.ui.elements]).toEqual([null, ["e1"]]);
        expect(c.getSnapshot().scroll).toBe(scroll);
        expect(c.getSnapshot().nav.active).toBeNull();
    });
});

describe("the live region (#819)", () => {
    test("says what an interaction changed — and nothing for one that changed nothing", () => {
        const { c } = show(root(ROWS));
        const said = () => c.getSnapshot().announce?.text;
        c.dispatch({ t: "row.select", key: rowKey("r1") });
        expect(said()).toBe("Selected r1");
        const seq = c.getSnapshot().announce!.seq;
        c.dispatch({ t: "row.select", key: rowKey("r1") });
        expect(c.getSnapshot().announce!.seq).toBe(seq);
        c.dispatch({ t: "group.toggle", key: rowKey("G") });
        expect(said()).toBe("G collapsed");
        c.dispatch({ t: "group.toggle", key: rowKey("G") });
        expect(said()).toBe("G expanded");
        c.dispatch({ t: "chart.toggle", key: rowKey("r3") });
        expect(said()).toBe("r3 chart expanded");
        c.dispatch({ t: "focus.links", key: rowKey("r2") });
        expect(said()).toBe("Showing rows linked to r2");
        // The esc ladder, a rung at a time.
        c.dispatch({ t: "key", key: "esc" });
        expect(said()).toBe("Showing all rows");
        c.dispatch({ t: "key", key: "esc" });
        expect(said()).toBe("Selection cleared");
        c.dispatch({ t: "key", key: "g" });
        expect(said()).toBe("Grain: group");
    });

    test("a resolution the write could not change says nothing — an unbound canvas has nowhere to write it", () => {
        const { c } = show(root(ROWS));
        c.dispatch({ t: "resolution.set", resolution: "day" });
        expect(c.getSnapshot().announce).toBeNull();
    });
});

describe("what survives a remount (#813)", () => {
    test("a toggle is written once, when it moves; a selection is never written", () => {
        const writes: PlanPersisted[] = [];
        const { c } = show(root(ROWS), (p) => writes.push(p));
        c.dispatch({ t: "group.toggle", key: rowKey("G") });
        expect(writes).toHaveLength(1);
        expect(writes[0]!.collapse).toEqual([[rowKey("G"), true]]);
        c.dispatch({ t: "row.select", key: rowKey("r1") });
        c.dispatch({ t: "chart.toggle", key: rowKey("r3") });
        expect(writes).toHaveLength(2);
        expect(writes[1]!.charts).toEqual([rowKey("r3")]);
    });
});

describe("a bound ui state (#824)", () => {
    /** A host's bound state — a handle over one value, writes heard through
     *  `subscribe` as the state store's are — and what the canvas wrote to it. */
    function hostState(initial: Partial<PlanUiStateValue> = {}) {
        let state: PlanUiStateValue = { selected: none, collapsed: [], expanded: [], charts: [], focus: none, ...initial };
        const writes: PlanUiStateValue[] = [];
        const listeners = new Set<() => void>();
        const notify = () => { for (const l of [...listeners]) l(); };
        const handle = {
            read: () => state,
            write: (s: PlanUiStateValue) => { state = s; writes.push(s); notify(); return null; },
            has: () => true,
        } as unknown as PlanUiBindValue;
        return {
            handle, writes,
            subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
            state: () => state,
            /** The host writes it. */
            set: (s: Partial<PlanUiStateValue>) => { state = { ...state, ...s }; notify(); },
        };
    }
    /** A controller mounted over a bound root, listening. */
    function mount(rows: PlanWireRow[], host: ReturnType<typeof hostState>, opts: { grain?: "group" | "resource"; collapsed?: string[]; persist?: (p: PlanPersisted) => void; root?: Partial<Record<string, unknown>> } = {}) {
        const v = root(rows, { ui: some(host.handle), ...(opts.grain === "group" ? { grain: some(variant("group", null)) } : {}), ...opts.root });
        const c = createPlanController({
            grain: opts.grain ?? "resource", collapsed: (opts.collapsed ?? []).map((k) => rowKey(k)),
            ui: host.handle, subscribeUi: host.subscribe, persist: opts.persist,
        });
        c.setValue(v, v);
        c.connect();
        let notified = 0;
        c.subscribe(() => { notified += 1; });
        return { c, notified: () => notified };
    }
    const folded = (key: string) => ({ ...planRow(key, group()), collapsed: true }) as PlanWireRow;

    test("the host's state is the canvas's from its first frame — selection, folds, opened rows and charts", () => {
        const host = hostState({ selected: some(rowId("r1")), collapsed: [rowId("G")], charts: [rowId("r3")] });
        const c = createPlanController({ grain: "resource", collapsed: [], ui: host.handle });
        const ui = c.getSnapshot().store.ui;
        expect(ui.selected).toBe(rowKey("r1"));
        expect([...ui.collapsed]).toEqual([rowKey("G")]);
        expect([...ui.chartsExpanded]).toEqual([rowKey("r3")]);
        // Opened against its declaration: a declared fold the host opened is open.
        const opened = createPlanController({ grain: "resource", collapsed: [rowKey("G")], ui: hostState({ expanded: [rowId("G")] }).handle });
        expect(opened.getSnapshot().store.ui.collapsed.has(rowKey("G"))).toBe(false);
    });

    test("a host write is taken on the store's notification — and a row in neither list follows its declaration again", () => {
        const host = hostState({ expanded: [rowId("G")] });
        const { c, notified } = mount([folded("G"), planRow("g1", span(), "G"), planRow("r1"), planRow("r3")], host, { collapsed: ["G"] });
        expect(c.getSnapshot().store.ui.collapsed.has(rowKey("G"))).toBe(false);
        host.set({ selected: some(rowId("r1")), charts: [rowId("r3")] });
        expect(c.getSnapshot().store.ui.selected).toBe(rowKey("r1"));
        expect(c.getSnapshot().store.ui.chartsExpanded.has(rowKey("r3"))).toBe(true);
        expect(notified()).toBe(1);
        host.set({ expanded: [] });
        expect(c.getSnapshot().store.ui.collapsed.has(rowKey("G"))).toBe(true);
        // A write that moved nothing the canvas holds renders nothing.
        const n = notified();
        host.set({ collapsed: [] });
        expect(notified()).toBe(n);
    });

    test("the user's actions are written back once, after the handler — and a write that moves nothing, never", async () => {
        const host = hostState({ charts: [rowId("r3")] });
        const { c } = mount(ROWS, host);
        c.dispatch({ t: "group.toggle", key: rowKey("G") });
        c.dispatch({ t: "row.select", key: rowKey("r1") });
        expect(host.writes).toHaveLength(0);
        await microtasks();
        expect(host.writes).toHaveLength(1);
        expect(host.state()).toEqual({
            selected: some(rowId("r1")), collapsed: [rowId("G")], expanded: [], charts: [rowId("r3")], focus: none,
        });
        // Its own write, heard back through the store, is nothing new.
        expect(c.getSnapshot().store.ui.selected).toBe(rowKey("r1"));
        c.dispatch({ t: "row.select", key: rowKey("r1") });
        await microtasks();
        expect(host.writes).toHaveLength(1);
        // Reopened, G is no longer overridden against a declaration it does not
        // have — it leaves `collapsed` for `expanded`, keeping the lists' order.
        c.dispatch({ t: "group.toggle", key: rowKey("G") });
        await microtasks();
        expect(host.state().collapsed).toEqual([]);
        expect(host.state().expanded).toEqual([rowId("G")]);
    });

    test("a callback the action fires reads the action in the bound state, and what it writes stands — the write-back goes first", async () => {
        // The host's accordion: opening a group folds every other one.
        const host = hostState({ expanded: [rowId("G")] });
        const rows = [folded("G"), planRow("g1", span(), "G"), folded("H"), planRow("h1", span(), "H")];
        const { c } = mount(rows, host, {
            collapsed: ["G", "H"],
            root: {
                onGroupToggle: some((e: { row: PlanRowId; expanded: boolean }) => {
                    if (e.expanded) host.set({ expanded: [e.row] });
                }),
            },
        });
        expect(c.getSnapshot().store.ui.collapsed.has(rowKey("G"))).toBe(false);
        c.dispatch({ t: "group.toggle", key: rowKey("H") });
        await microtasks();
        // The host read H open and folded G — and its write is the state.
        expect(host.state().expanded).toEqual([rowId("H")]);
        expect(c.getSnapshot().store.ui.collapsed.has(rowKey("H"))).toBe(false);
        expect(c.getSnapshot().store.ui.collapsed.has(rowKey("G"))).toBe(true);
    });

    test("bound, the canvas persists no toggles of its own — the host holds them", () => {
        const writes: PlanPersisted[] = [];
        const { c } = mount(ROWS, hostState(), { persist: (p) => writes.push(p) });
        c.dispatch({ t: "group.toggle", key: rowKey("G") });
        c.dispatch({ t: "chart.toggle", key: rowKey("r3") });
        expect(writes).toEqual([]);
        // Nor are stored toggles restored over the host's state.
        const restored = createPlanController({
            grain: "resource", collapsed: [], ui: hostState().handle,
            restored: { collapse: [[rowKey("G"), true]], charts: [rowKey("r3")], anchor: null },
        });
        expect(restored.getSnapshot().store.ui.collapsed.size).toBe(0);
        expect(restored.getSnapshot().store.ui.chartsExpanded.size).toBe(0);
    });

    test("focus is a REQUEST: spent at once, then served — the folded ancestors open, the row scrolls to the top and holds the tab stop", async () => {
        const host = hostState();
        const { c } = mount([folded("G"), planRow("g1", span(), "G"), planRow("r1")], host, { collapsed: ["G"] });
        host.set({ selected: some(rowId("g1")), focus: some(rowId("g1")) });
        const snap = c.getSnapshot();
        expect(snap.store.ui.collapsed.has(rowKey("G"))).toBe(false);
        expect(snap.store.ui.selected).toBe(rowKey("g1"));
        expect(snap.scroll).toMatchObject({ owner: "nav", nav: { key: rowItem("g1"), align: "start" } });
        // The tab stop, not DOM focus: the host asked for the row to be shown.
        expect(snap.nav).toEqual({ active: rowItem("g1"), request: null });
        await microtasks();
        expect(host.state().focus).toEqual(none);
        // The ancestor it opened is the host's to hold, like any open.
        expect(host.state().expanded).toEqual([rowId("G")]);
        expect(host.state().selected).toEqual(some(rowId("g1")));
    });

    test("the group grain gives way to a request for a row inside a top group — keeping the host's selection", () => {
        const host = hostState();
        const { c } = mount(ROWS, host, { grain: "group" });
        host.set({ selected: some(rowId("g1")), focus: some(rowId("g1")) });
        expect(c.getSnapshot().store.ui.grain).toBe("resource");
        expect(c.getSnapshot().store.ui.selected).toBe(rowKey("g1"));
    });

    test("a request for a row the inline canvas does not hold is dropped — and still spent", async () => {
        const host = hostState();
        const { c } = mount(ROWS, host);
        const scroll = c.getSnapshot().scroll;
        host.set({ focus: some(rowId("nowhere")) });
        expect(c.getSnapshot().scroll).toBe(scroll);
        await microtasks();
        expect(host.state().focus).toEqual(none);
    });

    /** 50 windows of one group entry and ten members each; the key search
     *  answers with the window its key names (`g<w>c<i>`). */
    function pagedSource() {
        return {
            id: "c824-paged",
            page: (offset: bigint) => {
                const w = Number(offset) / PLAN_PAGE_SIZE;
                return some([planRow(`g${w}`, group()), ...Array.from({ length: 10 }, (_u, i) => planRow(`g${w}c${i}`, span(), `g${w}`))]);
            },
            total: () => some(BigInt(50 * PLAN_PAGE_SIZE)),
            seek: some((q: { type: string; value: string }) => {
                const w = Number(/g(\d+)/u.exec(q.value)?.[1] ?? "0");
                return some({ found: true, row: BigInt(w * PLAN_PAGE_SIZE), count: 1n });
            }),
        };
    }

    test("a paged row seen before has its window opened, then is scrolled to", () => {
        const host = hostState();
        const { c } = mount([], host, { root: { rows: variant("paged", blocksSource(pagedSource())) } });
        // Move away: window 1's rows leave the canvas.
        c.search.jump(30 * PLAN_PAGE_SIZE);
        c.committed(c.getSnapshot().paging);
        expect(c.getSnapshot().paging.rows.some((r) => r.key === rowKey("g1c3"))).toBe(false);
        host.set({ focus: some(rowId("g1c3")) });
        expect(c.getSnapshot().paging.rows.some((r) => r.key === rowKey("g1c3"))).toBe(true);
        expect(c.getSnapshot().scroll.nav).toMatchObject({ key: rowItem("g1c3"), align: "start" });
    });

    test("a paged row never seen is sought by its element's key, jumped to and scrolled to — leaving no search behind", async () => {
        const host = hostState();
        const { c } = mount([], host, { root: { rows: variant("paged", blocksSource(pagedSource())) } });
        host.set({ focus: some(rowId("g40c2")) });
        await microtasks();
        await microtasks();
        expect(c.getSnapshot().paging.rows.some((r) => r.key === rowKey("g40c2"))).toBe(true);
        expect(c.getSnapshot().scroll).toMatchObject({ owner: "nav", nav: { key: rowItem("g40c2"), align: "start" } });
        expect(c.getSnapshot().seek.sought).toBeNull();
    });

    test("#1696 — a paged row never seen, keyed by a variant, is sought by its key's text, which is its literal — never quoted as a String's is", async () => {
        const host = hostState();
        const tenth = printSourced(variant("erp", 10n));
        const asked: ValueTypeOf<typeof SeekQueryType>[] = [];
        mount([], host, {
            root: {
                rows: variant("paged", blocksSource({
                    id: "c1696-focus",
                    page: () => some([planRow(printSourced(variant("erp", 2n)))]),
                    total: () => some(1n),
                    seek: some((q: ValueTypeOf<typeof SeekQueryType>) => { asked.push(q); return some({ found: false, row: 1n, count: 0n }); }),
                })),
                rowsKeyType: some(toEastTypeValue(Sourced)),
            },
        });
        host.set({ focus: some(rowId(tenth)) });
        await microtasks();
        expect(asked.map((q) => sameQuery(q, variant("key", tenth)))).toEqual([true]);
    });
});

describe("the source's channels (#815)", () => {
    /** A tracker with explicit channels, and a source whose windows are in
     *  flight until `open` — each window's read registers its channel. */
    function heldSource(windows: number) {
        const subs = new Map<string, Set<() => void>>();
        let recording: string[] | null = null;
        const tracker: ReactiveTracker = {
            id: "c815-channels",
            enableTracking() { recording = []; },
            disableTracking() { const r = recording ?? []; recording = null; return new Map(r.map((key) => [key, 0])); },
            getStore: () => ({
                subscribe(key, cb) {
                    const set = subs.get(key) ?? new Set<() => void>();
                    set.add(cb);
                    subs.set(key, set);
                    return () => { set.delete(cb); };
                },
                getKeyVersion: () => 0,
            }),
        };
        const state = { open: false };
        const source = {
            id: "c815-held",
            page: (offset: bigint) => {
                const w = Number(offset) / PLAN_PAGE_SIZE;
                recording?.push(`w${w}`);
                if (!state.open) return none;
                return some([0, 1].map((i) => planRow(`w${w}r${i}`)));
            },
            total: () => some(BigInt(windows * PLAN_PAGE_SIZE)),
            seek: none,
        };
        const fire = (key: string) => { for (const cb of [...(subs.get(key) ?? [])]) cb(); };
        return { tracker, source, state, fire };
    }

    let unregister: (() => void) | undefined;
    afterEach(() => { unregister?.(); unregister = undefined; });

    test("a landing is ONE notification, however many windows it settles", () => {
        const h = heldSource(10);
        unregister = registerReactiveTracker(h.tracker);
        const { c, notified } = show(root([], { source: h.source }));
        expect(c.getSnapshot().paging.rows).toHaveLength(0);
        const n = notified();
        h.state.open = true;
        h.fire("w0");
        // Window 0 landed, the ledger learned it, the demand ring advanced and
        // its windows landed too — one settle, one notification.
        expect(c.getSnapshot().paging.rows.length).toBeGreaterThan(2);
        expect(notified()).toBe(n + 1);
        // A landing is no announcement of the canvas's own: a load is said once, by the footer's loading line (#1398, CL12).
        expect(c.getSnapshot().announce).toBeNull();
    });

    test("connect after a disconnect listens again — a rehearsed unmount does not deafen the canvas", () => {
        const h = heldSource(10);
        unregister = registerReactiveTracker(h.tracker);
        const { c } = show(root([], { source: h.source }));
        // StrictMode mounts, unmounts and mounts again.
        const disconnect = c.connect();
        disconnect();
        h.state.open = true;
        h.fire("w0");
        expect(c.getSnapshot().paging.rows).toHaveLength(0);
        const again = c.connect();
        // Reconnecting reads again — what landed meanwhile arrives.
        expect(c.getSnapshot().paging.rows.length).toBeGreaterThan(0);
        again();
    });

    test("once disconnected for good, a landing reaches nobody", () => {
        const h = heldSource(10);
        unregister = registerReactiveTracker(h.tracker);
        const { c, notified }: { c: PlanController; notified: () => number } = show(root([], { source: h.source }));
        c.connect()();
        const n = notified();
        h.state.open = true;
        h.fire("w0");
        expect(notified()).toBe(n);
    });
});

describe("a new source revision (#821)", () => {
    /** A source that answers a key search at once and names its revision;
     *  reading the revision registers the "rev" channel, as the runtime's
     *  source-level channel does. With `snapshot`, it names the snapshot of its
     *  data apart from its revision, as a source the canvas composes over
     *  another does (#1199). */
    function revisionedSource(opts: { snapshot?: boolean } = {}) {
        const subs = new Map<string, Set<() => void>>();
        let recording: string[] | null = null;
        const tracker: ReactiveTracker = {
            id: "c821-revision",
            enableTracking() { recording = []; },
            disableTracking() { const r = recording ?? []; recording = null; return new Map(r.map((key) => [key, 0])); },
            getStore: () => ({
                subscribe(key, cb) {
                    const set = subs.get(key) ?? new Set<() => void>();
                    set.add(cb);
                    subs.set(key, set);
                    return () => { set.delete(cb); };
                },
                getKeyVersion: () => 0,
            }),
        };
        const state: { revision: string | undefined; snapshot: string | undefined; snapshotFails: boolean } = { revision: undefined, snapshot: undefined, snapshotFails: false };
        const source = {
            id: "c821",
            page: (offset: bigint) => {
                const w = Number(offset) / PLAN_PAGE_SIZE;
                return some([0, 1].map((i) => planRow(`w${w}r${i}`)));
            },
            total: () => some(BigInt(2 * PLAN_PAGE_SIZE)),
            seek: some(() => some({ found: true, row: 0n, count: 1n })),
            revision: () => {
                recording?.push("rev");
                return state.revision === undefined ? none : some(state.revision);
            },
            refresh: () => null,
            ...(opts.snapshot === true
                ? {
                    snapshot: () => {
                        if (state.snapshotFails) throw new Error("the snapshot could not be read");
                        return state.snapshot === undefined ? none : some(state.snapshot);
                    },
                }
                : {}),
        };
        const fire = (key: string) => { for (const cb of [...(subs.get(key) ?? [])]) cb(); };
        return { tracker, source, state, fire };
    }

    let unregister: (() => void) | undefined;
    afterEach(() => { unregister?.(); unregister = undefined; });

    test("asks a standing search again — its matches index the previous snapshot — keeping the query, and the view where it is (#1199)", async () => {
        const h = revisionedSource();
        h.state.revision = "A";
        unregister = registerReactiveTracker(h.tracker);
        const { c } = show(root([], { source: h.source }));
        expect(await c.search.find({ prefix: "w0" })).toEqual({ found: true, row: 0, count: 1 });
        const sought = c.getSnapshot().seek.sought;
        expect(sought).not.toBeNull();
        expect(c.getSnapshot().seek.again).toBe(0);
        expect(c.getSnapshot().scroll.searchSeq).toBe(1);
        h.state.revision = "B";
        h.fire("rev");
        expect(c.getSnapshot().paging.revision).toBe("B");
        // The query stands, and the control is told to ask it again there.
        expect(c.getSnapshot().seek.sought).toBe(sought);
        expect(c.getSnapshot().seek.again).toBe(1);
        // Asked again, it answers at the new snapshot and takes the view nowhere.
        expect(await c.search.find({ prefix: "w0" }, true)).toEqual({ found: true, row: 0, count: 1 });
        await microtasks();
        expect(c.getSnapshot().scroll.searchSeq).toBe(1);
        // A query the reader types is a new search: it goes to its match.
        await c.search.find({ prefix: "w0" });
        await microtasks();
        expect(c.getSnapshot().scroll.searchSeq).toBe(2);
    });

    test("a new revision over the same data — its windows read again — leaves a standing search as it is (#1199)", async () => {
        const h = revisionedSource({ snapshot: true });
        h.state.revision = "A#1";
        h.state.snapshot = "A";
        unregister = registerReactiveTracker(h.tracker);
        const { c } = show(root([], { source: h.source }));
        await c.search.find({ prefix: "w0" });
        const sought = c.getSnapshot().seek.sought;
        h.state.revision = "A#2";
        h.fire("rev");
        expect(c.getSnapshot().paging.revision).toBe("A#2");
        expect(c.getSnapshot().paging.dataSnapshot).toBe("A");
        expect(c.getSnapshot().seek.sought).toBe(sought);
        expect(c.getSnapshot().seek.again).toBe(0);
        // The data itself moving is a new snapshot: the search is asked again.
        h.state.revision = "B#3";
        h.state.snapshot = "B";
        h.fire("rev");
        expect(c.getSnapshot().paging.dataSnapshot).toBe("B");
        expect(c.getSnapshot().seek.again).toBe(1);
    });

    test("a snapshot that could not be read is no new one: the last stands, and the search is asked nothing (#1199)", async () => {
        const errors = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
            const h = revisionedSource({ snapshot: true });
            h.state.revision = "A#1";
            h.state.snapshot = "A";
            unregister = registerReactiveTracker(h.tracker);
            const { c } = show(root([], { source: h.source }));
            await c.search.find({ prefix: "w0" });
            h.state.revision = "A#2";
            h.state.snapshotFails = true;
            h.fire("rev");
            expect(c.getSnapshot().paging.sourceError).toBe("the snapshot could not be read");
            expect(c.getSnapshot().paging.dataSnapshot).toBe("A");
            expect(c.getSnapshot().seek.again).toBe(0);
            // Read again, the same data: still nothing to ask.
            h.state.revision = "A#3";
            h.state.snapshotFails = false;
            h.fire("rev");
            expect(c.getSnapshot().paging.sourceError).toBeUndefined();
            expect(c.getSnapshot().seek.again).toBe(0);
            expect(String(errors.mock.calls[0]?.[0])).toMatch(/paged source snapshot failed/);
        } finally {
            errors.mockRestore();
        }
    });

    test("a new snapshot with no search standing asks nothing", () => {
        const h = revisionedSource();
        h.state.revision = "A";
        unregister = registerReactiveTracker(h.tracker);
        const { c } = show(root([], { source: h.source }));
        h.state.revision = "B";
        h.fire("rev");
        expect(c.getSnapshot().paging.revision).toBe("B");
        expect(c.getSnapshot().seek).toMatchObject({ sought: null, again: 0 });
    });

    test("a key search targets the first row its element placed — a `views` entry's first view row (#822)", async () => {
        // Each element places two view rows and a child under the first:
        // the stream is `jobs/e0, util/e0, jobs-child/e0/c, jobs/e1, …`.
        const elements = ["e0", "e1", "e2", "e3"];
        const viewRows = elements.flatMap((e) => [
            planRow(e, span(), undefined, "jobs"),
            planRow(e, span(), undefined, "util"),
            { ...planRow(`${e}-c`, span(), undefined, "jobs-child"),
                id: variant("entry", { series: "jobs-child", path: [e, "c"] }),
                parent: some(rowId(e, "jobs")) } as unknown as PlanWireRow,
        ]);
        const source = {
            id: "c822-seek",
            page: (offset: bigint, limit: bigint) => some(viewRows.slice(Number(offset) * 3, Number(offset + limit) * 3)),
            total: () => some(BigInt(elements.length)),
            seek: some(() => some({ found: true, row: 2n, count: 1n })),
        };
        const { c } = show(root([], { source }));
        await c.search.find({ key: '"e2"' });
        expect(c.getSnapshot().scroll.targetKey).toBe(rowKey("e2", "jobs"));
        // A prefix, or a key between two, lands on the next element's first row.
        await c.search.find({ prefix: "e1" });
        expect(c.getSnapshot().scroll.targetKey).toBe(rowKey("e1", "jobs"));
        await c.search.find({ key: '"e10"' });
        expect(c.getSnapshot().scroll.targetKey).toBe(rowKey("e2", "jobs"));
        // Source positions survive the multiple canvas rows each entry emits.
        expect(await c.search.listRange(2, 2)).toEqual([{ row: 2, label: "e2" }, { row: 3, label: "e3" }]);
        c.search.jump(3);
        expect(c.getSnapshot().scroll.targetKey).toBe(rowKey("e3", "jobs"));
    });

    test("refreshSource reads the windows again at the revision the source names NOW — no channel fired (#880)", () => {
        // A drafted canvas's source: its content moves with the drafts under
        // the same source, and says so only through its revision.
        const state = { revision: "A", tag: "a" };
        const source = {
            id: "c880-drafted",
            page: (offset: bigint) => some([planRow(`w${Number(offset) / PLAN_PAGE_SIZE}${state.tag}`)]),
            total: () => some(1n),
            seek: none,
            revision: () => some(state.revision),
            refresh: () => null,
        };
        const { c, notified } = show(root([], { source }));
        expect(c.getSnapshot().paging.rows.map((r) => r.key)).toEqual([rowKey("w0a")]);
        state.revision = "B";
        state.tag = "b";
        const n = notified();
        c.refreshSource();
        expect(c.getSnapshot().paging.revision).toBe("B");
        expect(c.getSnapshot().paging.rows.map((r) => r.key)).toEqual([rowKey("w0b")]);
        expect(notified()).toBe(n + 1);
    });

    test("the first revision a source names is not a move — a search asked before it survives", async () => {
        const h = revisionedSource();
        unregister = registerReactiveTracker(h.tracker);
        const { c } = show(root([], { source: h.source }));
        await c.search.find({ prefix: "w0" });
        h.state.revision = "A";
        h.fire("rev");
        expect(c.getSnapshot().paging.revision).toBe("A");
        expect(c.getSnapshot().seek.sought).not.toBeNull();
        expect(c.getSnapshot().seek.again).toBe(0);
    });
});

describe("a key search is a request, served once (#574)", () => {
    /** 50 windows of one group entry and ten members each; the key search
     *  answers with the window its key names (`g<w>`). */
    function searchedSource() {
        return {
            id: "c574-served",
            page: (offset: bigint) => {
                const w = Number(offset) / PLAN_PAGE_SIZE;
                return some([planRow(`g${w}`, group()), ...Array.from({ length: 10 }, (_u, i) => planRow(`g${w}c${i}`, span(), `g${w}`))]);
            },
            total: () => some(BigInt(50 * PLAN_PAGE_SIZE)),
            seek: some((q: { type: string; value: string }) => {
                const w = Number(/g(\d+)/u.exec(q.value)?.[1] ?? "0");
                return some({ found: true, row: BigInt(w * PLAN_PAGE_SIZE), count: 1n });
            }),
        };
    }

    test("a search whose element is not on the canvas waits for its window — it never lands on the first loaded row after its key", async () => {
        const { c } = show(root([], { source: searchedSource() }));
        // The canvas is at window 30; a search for g1 — window 1 — is typed.
        c.search.jump(30 * PLAN_PAGE_SIZE);
        c.committed(c.getSnapshot().paging);
        await c.search.find({ prefix: "g1" });
        // Every loaded row (g29 on) sorts after "g1": none of them is its row.
        expect(c.getSnapshot().scroll.targetKey).toBeUndefined();
        // Committed, its window lands, and the search is served — once.
        c.search.jump(1 * PLAN_PAGE_SIZE);
        expect(c.getSnapshot().scroll).toMatchObject({ owner: "search", targetKey: rowKey("g1"), searchSeq: 1 });
    });

    test("a search served is not served again — its window leaving as the reader moves on retargets nothing", async () => {
        const { c } = show(root([], { source: searchedSource() }));
        await c.search.find({ prefix: "g30" });
        c.search.jump(30 * PLAN_PAGE_SIZE);
        c.committed(c.getSnapshot().paging);
        expect(c.getSnapshot().scroll).toMatchObject({ targetKey: rowKey("g30"), searchSeq: 1 });
        // The reader moves far on: the run rebases, and window 30 leaves.
        c.reportViewport({ kind: "window", block: 0, w: 45 }, false);
        expect(c.getSnapshot().paging.rows.some((r) => r.key === rowKey("g30"))).toBe(false);
        // The first loaded row after the key is g44 now — the search is not retargeted there.
        expect(c.getSnapshot().scroll).toMatchObject({ targetKey: rowKey("g30"), searchSeq: 1 });
    });
});

describe("a key search looks among the source's elements (#1192)", () => {
    test("a fixed block's rows are no element's — the search's target and its labels pass over them, though their ids read like one", async () => {
        // A fixed block leads every window, as a Plan's event kinds' rows do,
        // its rows' paths starting with keys that sort after every element's.
        const lead = [planRow("zz", span(), undefined, "presses.span"), planRow("zy", span(), undefined, "presses.marks")];
        const elements = ["e0", "e1", "e2"].map((e) => planRow(e, span(), undefined, "jobs"));
        const source = {
            id: "c1192-seek",
            // A window is its blocks, and the entries it carries: none here, a source nothing edits.
            page: (offset: bigint, limit: bigint) => some({
                rows: [
                    { fixed: true, parent: none, charts: none, rows: lead },
                    { fixed: false, parent: none, charts: none, rows: elements.slice(Number(offset), Number(offset + limit)) },
                ],
                entries: [],
            }),
            total: () => some(3n),
            seek: some(() => some({ found: true, row: 2n, count: 1n })),
        };
        const { c } = show(root([], { rows: variant("paged", source) }));
        await c.search.find({ key: '"e10"' });
        expect(c.getSnapshot().scroll.targetKey).toBe(rowKey("e2", "jobs"));
        expect(await c.search.listRange(2, 1)).toEqual([{ row: 2, label: "e2" }]);
    });
});

describe("a key search over rows keyed by another type (east-workspace#1696)", () => {
    test("#1696 — a key between two lands on the first row whose key sorts after it in the key's own order — never its text's, whose first is the second", async () => {
        // The source's elements in their keys' order — the ERP's 2, 9 and 10, then the plant's own — none of them the
        // eleventh, which sorts before the plant's own.
        const texts = [variant("erp", 2n), variant("erp", 9n), variant("erp", 10n), variant("own", "Annex")].map((key) => printSourced(key));
        const source = {
            id: "c1696-sourced",
            page: (offset: bigint, limit: bigint) => some(texts.slice(Number(offset), Number(offset + limit)).map((text) => planRow(text))),
            total: () => some(BigInt(texts.length)),
            seek: some(() => some({ found: false, row: 3n, count: 0n })),
        };
        const { c } = show(root([], { source, rowsKeyType: some(toEastTypeValue(Sourced)) }));
        await c.search.find({ key: printSourced(variant("erp", 11n)) });
        expect(c.getSnapshot().scroll.targetKey).toBe(rowKey(printSourced(variant("own", "Annex"))));
        // Complex key listRange formats labels human-readably and puts the formatted label in text (#1903).
        expect(await c.search.listRange(0, 4)).toEqual([
            { row: 0, label: "Erp: 2", text: "Erp: 2" },
            { row: 1, label: "Erp: 9", text: "Erp: 9" },
            { row: 2, label: "Erp: 10", text: "Erp: 10" },
            { row: 3, label: "Own: Annex", text: "Own: Annex" },
        ]);
    });

    test("#1903 — scalar DateTime listRange shows human date label while keeping canonical East text for input-box round-trip", async () => {
        const d0 = printFor(DateTimeType)(new Date("2026-10-01T00:00:00.000Z"));
        const d1 = printFor(DateTimeType)(new Date("2026-10-01T14:30:00.000Z"));
        const source = {
            id: "c1903-dates",
            page: (offset: bigint, limit: bigint) => some([d0, d1].slice(Number(offset), Number(offset + limit)).map((text) => planRow(text))),
            total: () => some(2n),
            seek: some(() => some({ found: true, row: 0n, count: 2n })),
        };
        const { c } = show(root([], { source, rowsKeyType: some(toEastTypeValue(DateTimeType)) }));
        expect(await c.search.listRange(0, 2)).toEqual([
            { row: 0, label: "2026-10-01", text: d0 },
            { row: 1, label: "2026-10-01 14:30", text: d1 },
        ]);
    });
});

describe("paged heights follow the canvas (#823)", () => {
    /** 50 windows, each ONE group entry with ten members — 346px at rest (a
     *  26px band + 10 × 32px, above the ledger's 1px-per-element floor for its
     *  200 elements), 26px folded. */
    function groupedSource() {
        return {
            id: "c823-grouped",
            page: (offset: bigint) => {
                const w = Number(offset) / PLAN_PAGE_SIZE;
                return some([
                    planRow(`g${w}`, group()),
                    ...Array.from({ length: 10 }, (_u, i) => planRow(`g${w}c${i}`, span(), `g${w}`)),
                ]);
            },
            total: () => some(BigInt(50 * PLAN_PAGE_SIZE)),
            seek: none,
        };
    }
    const headOf = (c: PlanController) => c.getSnapshot().paging.blocks[0]!.head!;

    test("collapse all with rows in EVICTED windows moves the head band exactly — and back", () => {
        const { c } = show(root([], { source: groupedSource() }));
        // A jump to window 30 leaves windows 0–2 — seen at first paint —
        // evicted into the head band with the 26 never-seen windows before 29.
        c.search.jump(30 * PLAN_PAGE_SIZE);
        c.committed(c.getSnapshot().paging);
        expect(c.getSnapshot().paging.blocks[0]!.resident!.from).toBe(29 * PLAN_PAGE_SIZE);
        const before = headOf(c).px;
        expect(before).toBe(29 * 346);
        // Collapse all: the group grain folds every entry to its band. The
        // windows the canvas has seen draw at 26px now — exactly what their
        // rows would draw inline — and the never-seen ones stay estimates.
        c.dispatch({ t: "grain.set", grain: "group" });
        expect(headOf(c).px).toBe(before - 3 * (346 - 26));
        // And back.
        c.dispatch({ t: "grain.set", grain: "resource" });
        expect(headOf(c).px).toBe(before);
    });

    test("a collapse toggle re-measures the window its row sits in; a selection re-measures nothing", () => {
        const { c } = show(root([], { source: groupedSource() }));
        c.search.jump(30 * PLAN_PAGE_SIZE);
        c.committed(c.getSnapshot().paging);
        const before = c.getSnapshot().paging.blocks[0]!;
        c.dispatch({ t: "row.select", key: rowKey("g30c1") });
        expect(c.getSnapshot().paging.blocks[0]).toBe(before);
        // Folding a RESIDENT entry changes no band — only evicted windows are
        // bands — but it is measured, so the band follows once it leaves.
        c.dispatch({ t: "group.toggle", key: rowKey("g30") });
        expect(c.getSnapshot().paging.blocks[0]!.head).toBe(before.head);
        c.search.jump(45 * PLAN_PAGE_SIZE);
        c.committed(c.getSnapshot().paging);
        // Windows 0–2 and 29–33 are evicted now; window 30 draws 26px.
        const head = c.getSnapshot().paging.blocks[0]!.head!;
        expect(head.px).toBe(44 * 346 - (346 - 26));
    });
});

describe("one level at a time", () => {
    /** Each test key's series, by its first letter: halls, their lines, the lines' presses, the presses' steps. */
    const SERIES: Readonly<Record<string, string>> = { h: "halls", l: "lines", p: "presses", s: "steps", b: "bays" };
    /** A test row's canvas key, in its series. */
    const keyOf = (key: string) => rowKey(key, SERIES[key[0]!]);
    /** A row of its series nesting under `parent` — a row of another series. */
    const nestedRow = (key: string, parent?: string): PlanWireRow =>
        ({ ...planRow(key, parent === undefined ? group() : span(), undefined, SERIES[key[0]!]), parent: parent === undefined ? none : some(rowId(parent, SERIES[parent[0]!])) }) as PlanWireRow;
    /** Hall `n`'s rows: its line, the line's press, the press's step — parents at three depths, each its own series. */
    const hall = (n: string): PlanWireRow[] => [nestedRow(`h${n}`), nestedRow(`l${n}`, `h${n}`), nestedRow(`p${n}`, `l${n}`), nestedRow(`s${n}`, `p${n}`)];
    const DEEP = [...hall("1"), ...hall("2")];
    /** The rows a controller holds folded, by their test keys. */
    const folded = (c: PlanController) => [...c.getSnapshot().store.ui.collapsed].map(testKeyOf).sort();
    /** Whether each row is folded. */
    const foldedOf = (c: PlanController, ...keys: string[]) => keys.map((key) => c.getSnapshot().store.ui.collapsed.has(keyOf(key)));
    /** Fifty windows of a hall each, and the windows read, in order. */
    const halls = (read: number[]) => ({
        id: "levels-paged",
        page: (offset: bigint) => {
            const w = Number(offset) / PLAN_PAGE_SIZE;
            read.push(w);
            return some(hall(String(w)));
        },
        total: () => some(BigInt(50 * PLAN_PAGE_SIZE)),
        seek: none,
    });
    /** The view taken to window `w`, and its rows drawn. */
    const jump = (c: PlanController, w: number) => {
        c.search.jump(w * PLAN_PAGE_SIZE);
        c.committed(c.getSnapshot().paging);
    };
    /** The root's titles: each series by its key. */
    const TITLES = new Map([["halls", "Halls"], ["lines", "Lines"], ["presses", "Presses"], ["steps", "Steps"], ["bays", "Bays"]]);

    test("opening to one, two and three levels folds every parent at that depth and below, and opens every one above it; none open is Collapse all, every level Expand all", () => {
        const { c } = show(root(DEEP));
        expect([c.levelCount(), c.openLevels()]).toEqual([3, 3]);
        c.setOpenLevels(1);
        expect(folded(c)).toEqual(["l1", "l2", "p1", "p2"]);
        expect([c.openLevels(), c.getSnapshot().store.standing]).toEqual([1, 1]);
        c.setOpenLevels(2);
        expect(folded(c)).toEqual(["p1", "p2"]);
        expect([c.openLevels(), c.getSnapshot().store.standing]).toEqual([2, 2]);
        // Every level is Expand all, and none Collapse all: the folds, toggles and standing those actions leave.
        const asAll = (open: number, collapsed: boolean) => {
            c.setOpenLevels(open);
            const { c: other } = show(root(DEEP));
            other.setOpenLevels(2);
            other.setGroupsCollapsed(collapsed);
            const [a, b] = [c.getSnapshot().store, other.getSnapshot().store];
            expect([a.ui.collapsed, a.overrides, a.standing]).toEqual([b.ui.collapsed, b.overrides, b.standing]);
        };
        asAll(3, false);
        expect([folded(c), c.openLevels(), c.getSnapshot().store.standing]).toEqual([[], 3, false]);
        asAll(0, true);
        expect([folded(c), c.openLevels(), c.getSnapshot().store.standing]).toEqual([["h1", "h2", "l1", "l2", "p1", "p2"], 0, true]);
    });

    test("what a level leaves stands: a paged window read later arrives at it by its parents' depths, and nothing else is read for it", () => {
        const read: number[] = [];
        const { c } = show(root([], { source: halls(read) }));
        expect(c.levelCount()).toBe(3);
        const before = read.length;
        c.setOpenLevels(2);
        // The level is taken over the rows held: nothing is read for it.
        expect(read.length).toBe(before);
        expect(foldedOf(c, "h0", "l0", "p0")).toEqual([false, false, true]);
        // Window 30's hall and line arrive open, its press folded — and no window short of it is read to get there.
        jump(c, 30);
        expect(foldedOf(c, "h30", "l30", "p30")).toEqual([false, false, true]);
        expect(read.slice(before).every((w) => w >= 28)).toBe(true);
        expect(c.openLevels()).toBe(2);
    });

    test("a parent the user toggles keeps its toggle as its window leaves and lands again, until the next level action", () => {
        const { c } = show(root([], { source: halls([]) }));
        c.setOpenLevels(2);
        jump(c, 30);
        c.dispatch({ t: "group.toggle", key: keyOf("l30") });
        jump(c, 45);
        expect(c.getSnapshot().paging.rows.some((r) => r.key === keyOf("l30"))).toBe(false);
        jump(c, 30);
        expect(foldedOf(c, "h30", "l30")).toEqual([false, true]);
        // A level action while the line's window is away takes its toggle: it lands as its depth says.
        jump(c, 45);
        c.setOpenLevels(2);
        jump(c, 30);
        expect(foldedOf(c, "h30", "l30", "p30")).toEqual([false, false, true]);
    });

    test("a level action keeps overrides empty and relies on standing; a bound `ui` state still receives explicit lists for resident and evicted parents by seen depth (#1901)", async () => {
        // Unbound: overrides stay empty after setOpenLevels(2), and a remount restores via standing alone.
        const { c } = show(root([], { source: halls([]) }));
        c.dispatch({ t: "group.toggle", key: keyOf("l0") });
        c.dispatch({ t: "group.toggle", key: keyOf("p1") });
        jump(c, 30);
        expect(c.getSnapshot().paging.rows.some((r) => r.key === keyOf("l0") || r.key === keyOf("p1"))).toBe(false);
        c.setOpenLevels(2);
        expect(c.getSnapshot().store.overrides.size).toBe(0);
        const standing = c.getSnapshot().store.standing;
        expect(standing).toBe(2);
        const remount = createPlanController({
            grain: "resource", collapsed: [],
            restored: { collapse: [...c.getSnapshot().store.overrides], charts: [], anchor: null, ...(standing === undefined ? {} : { standing }) },
        });
        const v = root([], { source: halls([]) });
        remount.setValue(v, v);
        expect(foldedOf(remount, "h0", "l0", "p1")).toEqual([false, false, true]);

        // Bound `Plan.Types.UiState` has no standing field: it still receives explicit collapsed/expanded lists for evicted parents.
        let heldUi: PlanUiStateValue = { selected: none, collapsed: [], expanded: [], charts: [], focus: none };
        const listeners = new Set<() => void>();
        const uiHandle = {
            read: () => heldUi,
            write: (next: PlanUiStateValue) => { heldUi = next; for (const l of [...listeners]) l(); return null; },
            has: () => true,
        } as unknown as PlanUiBindValue;
        const boundCtrl = createPlanController({
            grain: "resource", collapsed: [],
            ui: uiHandle, subscribeUi: (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
        });
        const boundRoot = root([], { source: halls([]), ui: some(uiHandle) });
        boundCtrl.setValue(boundRoot, boundRoot);
        boundCtrl.connect();
        boundCtrl.dispatch({ t: "group.toggle", key: keyOf("l0") });
        boundCtrl.dispatch({ t: "group.toggle", key: keyOf("p1") });
        jump(boundCtrl, 30);
        boundCtrl.setOpenLevels(2);
        await microtasks();
        expect(boundCtrl.getSnapshot().store.overrides.size).toBe(0);
        expect(heldUi.expanded.map(rowKeyOf)).toContain(keyOf("l0"));
        expect(heldUi.collapsed.map(rowKeyOf)).toContain(keyOf("p1"));
        // A remount given only the bound ui state (no standing) still draws h0/l0/p1 identically.
        const boundRemount = createPlanController({ grain: "resource", collapsed: [], ui: uiHandle });
        boundRemount.setValue(boundRoot, boundRoot);
        expect(foldedOf(boundRemount, "h0", "l0", "p1")).toEqual([false, false, true]);
    });

    test("the open levels of a mixed state: one more than the deepest parent open with every parent above it open", () => {
        const { c } = show(root(DEEP));
        const toggle = (key: string) => c.dispatch({ t: "group.toggle", key: keyOf(key) });
        // Nothing stands, every parent open; then one hall folded, the other open to its press.
        expect(c.openLevels()).toBe(3);
        toggle("h1");
        expect(c.openLevels()).toBe(3);
        // Both halls folded: whatever is open under them is out of sight.
        toggle("h2");
        expect(c.openLevels()).toBe(0);
        // A hall open, its line folded: the press open under the line is out of sight.
        toggle("h1");
        toggle("l1");
        expect(c.openLevels()).toBe(1);
        // The group grain folds every top group to its band.
        c.dispatch({ t: "grain.set", grain: "group" });
        expect(c.openLevels()).toBe(0);
    });

    test("the levels are what the canvas can be open down to — one more than its parents' depths, growing as deeper ones are read — each named by the one series of the rows it shows", () => {
        const shallow = root(DEEP.filter((row) => /^[hl]/u.test(nameOf(row.id))), { seriesTitles: TITLES });
        const { c } = show(shallow);
        // Halls over lines: every hall folded shows the halls, and open, the lines.
        expect([c.levelCount(), c.levelNames()]).toEqual([1, ["Halls", "Lines"]]);
        const deep = root(DEEP, { seriesTitles: TITLES });
        c.setValue(deep, deep);
        expect([c.levelCount(), c.levelNames()]).toEqual([3, ["Halls", "Lines", "Presses", "Steps"]]);
        // A bay among the lines: the second level's parents belong to two series, and no one title names it. The bay's
        // step, beneath no deepest parent, names no level: the steps under the presses name the last.
        const mixed = root([...DEEP, nestedRow("b1", "h1"), nestedRow("s9", "b1")], { seriesTitles: TITLES });
        c.setValue(mixed, mixed);
        expect(c.levelNames()).toEqual(["Halls", undefined, "Presses", "Steps"]);
        // A bay beside a press's step: the rows beneath the deepest parents belong to two series.
        const ragged = root([...DEEP, nestedRow("b2", "p1")], { seriesTitles: TITLES });
        c.setValue(ragged, ragged);
        expect(c.levelNames()).toEqual(["Halls", "Lines", "Presses", undefined]);
        // A root naming no series names no level.
        const unnamed = root(DEEP);
        c.setValue(unnamed, unnamed);
        expect(c.levelNames()).toEqual([undefined, undefined, undefined, undefined]);
        // No parent, no level to open.
        const flat = root([nestedRow("h1"), nestedRow("h2")], { seriesTitles: TITLES });
        c.setValue(flat, flat);
        expect([c.levelCount(), c.levelNames()]).toEqual([0, []]);
    });

    const ALL = ["Halls", "Lines", "Presses", "Steps"];
    const SHALLOW = ["Halls", "Lines"];
    /**
     * Fifty windows: the first `deep()` — three, left out — a hall nesting three levels deep, its press declared folded
     * where `declared`, every other a hall over a line; a window not read while `held` says so, one that cannot be read
     * while `broken` does, and one whose hall holds nothing while `bare` does; and whatever else the source says of
     * itself (`more`).
     */
    const ragged = (id: string, opts: {
        deep?: () => number; declared?: boolean; held?: (w: number) => boolean; broken?: (w: number) => boolean; bare?: (w: number) => boolean; more?: object;
    } = {}) => ({
        id,
        page: (offset: bigint) => {
            const w = Number(offset) / PLAN_PAGE_SIZE;
            if (opts.broken?.(w) === true) throw new Error("the window could not be read");
            if (opts.held?.(w) === true) return none;
            if (opts.bare?.(w) === true) return some([nestedRow(`h${w}`)]);
            if (w >= (opts.deep?.() ?? 3)) return some([nestedRow(`h${w}`), nestedRow(`l${w}`, `h${w}`)]);
            return some(hall(String(w)).map((row) => (opts.declared === true && nameOf(row.id).startsWith("p") ? { ...row, collapsed: true } as PlanWireRow : row)));
        },
        total: () => some(BigInt(50 * PLAN_PAGE_SIZE)),
        seek: none,
        ...opts.more,
    });
    /** What the stepper reads of a controller: how many levels, their names, and how many are open. */
    const stepper = (c: PlanController) => [c.levelCount(), c.levelNames(), c.openLevels()];

    test("the levels a paged record has shown stay known as its windows leave — the count, the names and the level that stands — and through a new revision of it, whose windows away showed what they showed; a window read again shows what its rows have now", () => {
        const state = { revision: "A", bare: false };
        const source = ragged("levels-seen", { bare: (w) => state.bare && w < 3, more: { revision: () => some(state.revision), refresh: () => null } });
        const { c } = show(root([], { source, seriesTitles: TITLES }));
        expect(stepper(c)).toEqual([3, ALL, 3]);
        c.setOpenLevels(2);
        // Far on, the deep halls' windows leave: what they showed is known still, and the level picked still stands.
        jump(c, 30);
        expect(c.getSnapshot().paging.rows.some((r) => r.key === keyOf("p0"))).toBe(false);
        expect(stepper(c)).toEqual([3, ALL, 2]);
        // The record at another revision, the windows held read again — a source the canvas composes over another names
        // one at every read of its cells: the levels are the ones known, where a revision once started them again.
        state.revision = "B";
        c.refreshSource();
        expect(c.getSnapshot().paging.revision).toBe("B");
        expect(stepper(c)).toEqual([3, ALL, 2]);
        // A revision at which the deep halls hold nothing: said once their three windows are read again — each shows
        // no level then, where it showed three — and the one level left is the far halls', known by their windows.
        state.revision = "C";
        state.bare = true;
        c.refreshSource();
        expect(c.levelCount()).toBe(3);
        jump(c, 1);
        expect(c.getSnapshot().paging.rows.map((r) => testKeyOf(r.key))).toEqual(["h0", "h1", "h2"]);
        expect([c.levelCount(), c.levelNames()]).toEqual([1, SHALLOW]);
    });

    test("a window whose read fails shows nothing new: what it showed when it was last read is known still", () => {
        const errors = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
            // The second window alone nests three levels deep, between a hall that holds nothing and a hall over a line.
            const state = { broken: false };
            const source = ragged("levels-failed", { deep: () => 2, bare: (w) => w === 0, broken: (w) => state.broken && w === 1 });
            const { c } = show(root([], { source, seriesTitles: TITLES }));
            expect([c.levelCount(), c.levelNames()]).toEqual([3, ALL]);
            // Away, and back to it unreadable: its band says so, between the windows that landed.
            jump(c, 30);
            state.broken = true;
            jump(c, 1);
            expect(c.getSnapshot().paging.failures.map((failure) => failure.w)).toEqual([1]);
            expect(c.getSnapshot().paging.rows.map((r) => testKeyOf(r.key))).toEqual(["h0", "h2", "l2"]);
            expect([c.levelCount(), c.levelNames()]).toEqual([3, ALL]);
        } finally {
            errors.mockRestore();
        }
    });

    test("a new revision whose windows are still being read: the rows standing in are the last revision's, and the levels follow each window as it lands — never the stand-in's taken for the new one's", () => {
        const state = { revision: "A", deep: 3, ready: true };
        const source = ragged("levels-late", {
            deep: () => state.deep, held: () => !state.ready, more: { revision: () => some(state.revision), refresh: () => null },
        });
        const { c } = show(root([], { source, seriesTitles: TITLES }));
        expect(c.levelCount()).toBe(3);
        // Revision B, at which no hall nests deeper than its line, none of its windows read yet: A's rows stand in.
        state.revision = "B";
        state.deep = 0;
        state.ready = false;
        c.refreshSource();
        expect(c.getSnapshot().paging.rows.some((r) => r.key === keyOf("p0"))).toBe(true);
        expect([c.levelCount(), c.levelNames()]).toEqual([3, ALL]);
        // B's windows land: the levels are its rows'.
        state.ready = true;
        c.refreshSource();
        expect(c.getSnapshot().paging.rows.some((r) => r.key === keyOf("p0"))).toBe(false);
        expect([c.levelCount(), c.levelNames()]).toEqual([1, SHALLOW]);
    });

    test("the levels start again where the windows away may hold other rows — the same source deriving its rows another way, or another source — and stand where the same source is handed again", () => {
        const rows = variant("paged", blocksSource(ragged("levels-derived")));
        const { c } = show(root([], { rows, seriesTitles: TITLES }));
        jump(c, 30);
        expect([c.levelCount(), c.levelNames()]).toEqual([3, ALL]);
        // The root made again over the same source — a callback's closure moved: the levels are the ones known.
        const again = root([], { rows, seriesTitles: TITLES, onSelect: some(() => undefined) });
        c.setValue(again, again);
        expect([c.levelCount(), c.levelNames()]).toEqual([3, ALL]);
        // Its page deriving other rows under the same id and no revision (#809) — the deeper series gone from it: the
        // windows away are other rows now, and what they showed is no level of these.
        const flat = root([], { source: ragged("levels-derived", { deep: () => 0 }), seriesTitles: TITLES });
        c.setValue(flat, flat);
        expect(c.getSnapshot().paging.rows.length).toBeGreaterThan(0);
        expect([c.levelCount(), c.levelNames()]).toEqual([1, SHALLOW]);
        // And so are another source's.
        const { c: other } = show(root([], { source: ragged("levels-one"), seriesTitles: TITLES }));
        jump(other, 30);
        expect(other.levelCount()).toBe(3);
        const next = root([], { source: ragged("levels-another", { deep: () => 0 }), seriesTitles: TITLES });
        other.setValue(next, next);
        expect([other.levelCount(), other.levelNames()]).toEqual([1, SHALLOW]);
    });

    test("they start again as the Series tab shows other series (#590) — every window's rows are made under the pick, whose state's version says it moved — and as the record counts other entries, as the driver's own record of its windows does", () => {
        const PICK = "levels-pick";
        const { c } = show(root([], { source: ragged("levels-picked"), seriesTitles: TITLES, pick: some({ key: PICK }) }));
        jump(c, 30);
        expect([c.levelCount(), c.levelNames()]).toEqual([3, ALL]);
        // A series switched in the tab is a write of the pick's state.
        getStore().write(PICK, new Uint8Array([1]));
        expect([c.levelCount(), c.levelNames()]).toEqual([1, SHALLOW]);
        // A window read under the pick as it stands shows its levels again.
        jump(c, 0);
        expect([c.levelCount(), c.levelNames()]).toEqual([3, ALL]);
        // Another count of entries, at a new revision: the windows are other entries'.
        const state = { revision: "A", windows: 50 };
        const counted = ragged("levels-counted", {
            more: { total: () => some(BigInt(state.windows * PLAN_PAGE_SIZE)), revision: () => some(state.revision), refresh: () => null },
        });
        const { c: other } = show(root([], { source: counted, seriesTitles: TITLES }));
        jump(other, 30);
        expect(other.levelCount()).toBe(3);
        state.revision = "B";
        state.windows = 51;
        other.refreshSource();
        expect(other.getSnapshot().paging.total).toBe(51 * PLAN_PAGE_SIZE);
        expect([other.levelCount(), other.levelNames()]).toEqual([1, SHALLOW]);
    });

    /**
     * Fifty windows of sections, at the revision `state` names: each hall of `halls` heads one — a fixed block, which
     * every window serves — over four lines a window, a paged block under it; a hall among `deep` holds a press and a
     * step under each line of its first three windows.
     */
    const sections = (id: string, state: { revision: string; halls: readonly string[]; deep: readonly string[] }) => ({
        id,
        page: (offset: bigint) => {
            const w = Number(offset) / PLAN_PAGE_SIZE;
            return some({
                rows: state.halls.flatMap((h) => [
                    { fixed: true, parent: none, charts: none, rows: [nestedRow(`h${h}`)] },
                    {
                        fixed: false, parent: some(rowId(`h${h}`, SERIES.h)), charts: none,
                        rows: Array.from({ length: 4 }, (_u, i) => {
                            const line = `l${h}_${w}_${i}`;
                            return state.deep.includes(h) && w < 3
                                ? [nestedRow(line, `h${h}`), nestedRow(`p${h}_${w}_${i}`, line), nestedRow(`s${h}_${w}_${i}`, `p${h}_${w}_${i}`)]
                                : [nestedRow(line, `h${h}`)];
                        }).flat(),
                    },
                ]),
                entries: [],
            });
        },
        total: () => some(BigInt(50 * PLAN_PAGE_SIZE)),
        seek: none,
        revision: () => some(state.revision),
        refresh: () => null,
    });

    test("they start again as the result's blocks are laid out another way — a section gone at a new revision, or another in its place — a window being kept by its block's place: what a block's windows showed is no level of the block there now", () => {
        // Two sections, the second nesting three levels deep in its first windows; then the second gone, its windows
        // with it — where they were kept, a block no window brings never being read again, and Open a level opened nothing.
        const state = { revision: "A", halls: ["1", "2"], deep: ["2"] };
        const { c } = show(root([], { rows: variant("pinned", sections("levels-sections", state)), seriesTitles: TITLES }));
        expect(stepper(c)).toEqual([3, ALL, 3]);
        state.revision = "B";
        state.halls = ["1"];
        c.refreshSource();
        expect(c.getSnapshot().paging.blocks).toHaveLength(2);
        expect(stepper(c)).toEqual([1, SHALLOW, 1]);
        // Far on, the deep section's windows away; then another section in the first's place, no hall nesting deeper
        // than its lines: as many blocks, fixed and paged as they were, each under another hall.
        const moved = { revision: "A", halls: ["1", "2"], deep: ["2"] };
        const { c: other } = show(root([], { rows: variant("pinned", sections("levels-sections-moved", moved)), seriesTitles: TITLES }));
        jump(other, 30);
        expect(other.levelCount()).toBe(3);
        moved.revision = "B";
        moved.halls = ["2", "3"];
        moved.deep = [];
        other.refreshSource();
        expect(other.getSnapshot().paging.blocks).toHaveLength(4);
        expect([other.levelCount(), other.levelNames()]).toEqual([1, SHALLOW]);
    });

    test("a series switched in the tab reaches the rows at the next revision read, and the levels start again there: until then the rows held are the last pick's — each window shows its levels while it is drawn, and none is kept once it leaves — and a section the switch takes off the canvas takes its levels with it", () => {
        const PICK = "levels-pick-revision";
        // The deep halls' series switched off, as the sources a pick's rows are read through say it: a new revision, at
        // which no hall nests deeper than its line.
        const state = { revision: "A", deep: 3 };
        const source = ragged("levels-pick-revision", { deep: () => state.deep, more: { revision: () => some(state.revision), refresh: () => null } });
        const { c } = show(root([], { source, seriesTitles: TITLES, pick: some({ key: PICK }) }));
        expect([c.levelCount(), c.levelNames()]).toEqual([3, ALL]);
        // The write tells the toolbar first, which asks over the rows as they were: the last pick's, drawn still.
        getStore().write(PICK, new Uint8Array([1]));
        expect([c.levelCount(), c.levelNames()]).toEqual([3, ALL]);
        // Away from them before the rows are read again: the last pick's windows are kept by nothing — where, taken for
        // the new pick's as the toolbar asked, they were kept for good.
        jump(c, 30);
        expect([c.levelCount(), c.levelNames()]).toEqual([1, SHALLOW]);
        state.revision = "B";
        state.deep = 0;
        c.refreshSource();
        expect(c.getSnapshot().paging.revision).toBe("B");
        expect([c.levelCount(), c.levelNames()]).toEqual([1, SHALLOW]);
        // Read under the pick as it stands, the first windows show what their rows have now.
        jump(c, 0);
        expect(c.getSnapshot().paging.rows.some((r) => r.key === keyOf("l0"))).toBe(true);
        expect([c.levelCount(), c.levelNames()]).toEqual([1, SHALLOW]);
        // A section the switch takes off — its header and the rows under it, blocks of every window: asked between the
        // write and the rows made again, the levels are the rows' as they were; made again, the section's are gone.
        const SECTIONS = "levels-pick-sections";
        const laid = { revision: "A", halls: ["1", "2"], deep: ["2"] };
        const { c: sectioned } = show(root([], {
            rows: variant("pinned", sections("levels-pick-sections", laid)), seriesTitles: TITLES, pick: some({ key: SECTIONS }),
        }));
        expect(stepper(sectioned)).toEqual([3, ALL, 3]);
        getStore().write(SECTIONS, new Uint8Array([1]));
        expect(stepper(sectioned)).toEqual([3, ALL, 3]);
        laid.revision = "B";
        laid.halls = ["1"];
        sectioned.refreshSource();
        expect(stepper(sectioned)).toEqual([1, SHALLOW, 1]);
    });

    test("rows standing in as a pick's switch is read — the last pick's, their windows not read again yet — show their levels while they are drawn, and none once they leave unread", () => {
        const PICK = "levels-pick-late";
        const state = { revision: "A", deep: 3, ready: true };
        const source = ragged("levels-pick-late", {
            deep: () => state.deep, held: () => !state.ready, more: { revision: () => some(state.revision), refresh: () => null },
        });
        const { c } = show(root([], { source, seriesTitles: TITLES, pick: some({ key: PICK }) }));
        expect(c.levelCount()).toBe(3);
        // The switch and its revision, at which no hall nests deeper than its line, none of its windows read yet: the
        // last pick's rows stand in, and the levels are the ones drawn.
        getStore().write(PICK, new Uint8Array([1]));
        state.revision = "B";
        state.deep = 0;
        state.ready = false;
        c.refreshSource();
        expect(c.getSnapshot().paging.revision).toBe("B");
        expect(c.getSnapshot().paging.rows.some((r) => r.key === keyOf("p0"))).toBe(true);
        expect([c.levelCount(), c.levelNames()]).toEqual([3, ALL]);
        // Far on before any is read: the rows that stood in are gone, and no window of this pick's has shown a level.
        jump(c, 30);
        expect(c.getSnapshot().paging.rows).toHaveLength(0);
        expect(c.levelCount()).toBe(0);
        // Its windows land: the levels are their rows'.
        state.ready = true;
        c.refreshSource();
        expect(c.getSnapshot().paging.rows.some((r) => r.key === keyOf("l30"))).toBe(true);
        expect([c.levelCount(), c.levelNames()]).toEqual([1, SHALLOW]);
    });

    test("what the viewer hides, handed again as another reading that hides the same rows, moves nothing: the levels stand and nobody is told; other rows hidden start them again", () => {
        const { c, notified } = show(root([], { source: ragged("levels-hidden"), seriesTitles: TITLES }));
        // One of the Plan's own rows hidden: none of these.
        c.setRowsHidden({ rows: new Set(["own"]), series: new Set() });
        jump(c, 30);
        expect(stepper(c)).toEqual([3, ALL, 3]);
        const n = notified();
        // The tab's ids give another reading whenever any of them is switched — an event kind's, a measure's.
        c.setRowsHidden({ rows: new Set(["own"]), series: new Set() });
        expect(stepper(c)).toEqual([3, ALL, 3]);
        expect(notified()).toBe(n);
        // The presses hidden, their steps with them: the rows drawn are halls over lines, here and — once read again —
        // in the windows that showed the presses.
        c.setRowsHidden({ rows: new Set(), series: new Set(["presses", "steps"]) });
        expect(notified()).toBe(n + 1);
        expect(stepper(c)).toEqual([1, SHALLOW, 1]);
        jump(c, 0);
        expect(c.getSnapshot().paging.rows.some((r) => r.key === keyOf("p0"))).toBe(true);
        expect(stepper(c)).toEqual([1, SHALLOW, 1]);
    });

    test("with the deeper levels' windows away, the levels open are those their rows would draw at now — what stands, what the viewer toggled, what a row declares — never every level for want of a row held; and so over rows not read yet, which hold no parent", () => {
        const read = { far: true };
        const unreadFar = (w: number) => w >= 20 && !read.far;
        // Collapse all, then far on, every hall held opened by hand: the halls are open, and the deep halls' lines and
        // presses, their windows away, are folded as Collapse all left them. One level is open, and two more are there to open.
        const { c } = show(root([], { source: ragged("levels-standing-folded"), seriesTitles: TITLES }));
        c.setGroupsCollapsed(true);
        jump(c, 30);
        expect([c.levelCount(), c.openLevels()]).toEqual([3, 0]);
        for (const row of c.getSnapshot().paging.rows) if (testKeyOf(row.key).startsWith("h")) c.dispatch({ t: "group.toggle", key: row.key });
        expect([c.levelCount(), c.openLevels()]).toEqual([3, 1]);
        // Nothing standing, every press declaring a fold: two levels open with the deep halls held, and two with them
        // away — where every level was said open, and Open a level off, over presses folded still.
        const { c: declared } = show(root([], { source: ragged("levels-declared", { declared: true }), seriesTitles: TITLES }));
        expect(stepper(declared)).toEqual([3, ALL, 2]);
        jump(declared, 30);
        expect(declared.getSnapshot().paging.rows.some((r) => r.key === keyOf("p0"))).toBe(false);
        expect(stepper(declared)).toEqual([3, ALL, 2]);
        // Expand all opens what a row declares too: every level, away as held.
        declared.setGroupsCollapsed(false);
        expect(declared.openLevels()).toBe(3);
        // Nothing standing, the presses folded by hand: two open; one press left open among them, and its level is open.
        for (const [id, presses, open] of [["levels-by-hand", ["p0", "p1", "p2"], 2], ["levels-by-hand-but-one", ["p0", "p1"], 3]] as const) {
            const { c: byHand } = show(root([], { source: ragged(id), seriesTitles: TITLES }));
            for (const press of presses) byHand.dispatch({ t: "group.toggle", key: keyOf(press) });
            jump(byHand, 30);
            expect(byHand.getSnapshot().paging.rows.some((r) => r.key === keyOf("p0"))).toBe(false);
            expect([byHand.levelCount(), byHand.openLevels()]).toEqual([3, open]);
        }
        // A view over rows not read yet holds no parent. Under Collapse all none is open.
        read.far = false;
        const { c: collapsed } = show(root([], { source: ragged("levels-unread-folded", { held: unreadFar }), seriesTitles: TITLES }));
        collapsed.setGroupsCollapsed(true);
        jump(collapsed, 30);
        expect(collapsed.getSnapshot().paging.rows).toHaveLength(0);
        expect([collapsed.levelCount(), collapsed.openLevels()]).toEqual([3, 0]);
        // With nothing standing, the lines folded by hand: the one level open where the windows read showed it.
        const { c: lines } = show(root([], { source: ragged("levels-unread-by-hand", { held: unreadFar }), seriesTitles: TITLES }));
        for (const line of ["l0", "l1", "l2"]) lines.dispatch({ t: "group.toggle", key: keyOf(line) });
        expect(lines.openLevels()).toBe(1);
        jump(lines, 30);
        expect(lines.getSnapshot().paging.rows).toHaveLength(0);
        expect([lines.levelCount(), lines.openLevels()]).toEqual([3, 1]);
    });

    test("the windows away are read as the canvas would draw them: a row the viewer hides is no row under another, so a press whose steps are hidden opens no level; and rows under a section's header show only while it, and every row above it, is open", () => {
        // Hall 0 nests to a step, hall 1 to a bay under its press, every other hall holds a line. The steps hidden, the
        // presses that head a level are those with a bay: hall 1's, folded by hand. Two levels are open — where hall 0's
        // press, open over steps the canvas does not draw, was taken for a third.
        const source = {
            id: "levels-hidden-under",
            page: (offset: bigint) => {
                const w = Number(offset) / PLAN_PAGE_SIZE;
                if (w === 0) return some(hall("0"));
                if (w === 1) return some([...hall("1").slice(0, 3), nestedRow("b1", "p1")]);
                return some([nestedRow(`h${w}`), nestedRow(`l${w}`, `h${w}`)]);
            },
            total: () => some(BigInt(50 * PLAN_PAGE_SIZE)),
            seek: none,
        };
        const { c } = show(root([], { source, seriesTitles: TITLES }));
        c.setRowsHidden({ rows: new Set(), series: new Set(["steps"]) });
        expect([c.levelCount(), c.levelNames()]).toEqual([3, ["Halls", "Lines", "Presses", "Bays"]]);
        c.dispatch({ t: "group.toggle", key: keyOf("p1") });
        expect(c.openLevels()).toBe(2);
        jump(c, 30);
        expect(c.getSnapshot().paging.rows.some((r) => r.key === keyOf("p0") || r.key === keyOf("p1"))).toBe(false);
        expect([c.levelCount(), c.openLevels()]).toEqual([3, 2]);
        // A bay's hall heads every window, a fixed block; under the hall each window's ten lines, as their block says —
        // a press and a step each in the first three windows — and the windows from the twentieth on not read.
        const headers = [nestedRow("b1"), nestedRow("h1", "b1")];
        const lines = (w: number) => Array.from({ length: 10 }, (_u, i) => (w < 3
            ? [nestedRow(`l${w}_${i}`, "h1"), nestedRow(`p${w}_${i}`, `l${w}_${i}`), nestedRow(`s${w}_${i}`, `p${w}_${i}`)]
            : [nestedRow(`l${w}_${i}`, "h1")])).flat();
        const under = {
            id: "levels-away-under-header",
            page: (offset: bigint) => {
                const w = Number(offset) / PLAN_PAGE_SIZE;
                return w >= 20 ? none : some({
                    rows: [
                        { fixed: true, parent: none, charts: none, rows: headers },
                        { fixed: false, parent: some(rowId("h1", SERIES.h)), charts: none, rows: lines(w) },
                    ],
                    entries: [],
                });
            },
            total: () => some(BigInt(50 * PLAN_PAGE_SIZE)),
            seek: none,
        };
        const { c: headed } = show(root([], { rows: variant("paged", under), seriesTitles: TITLES }));
        expect([headed.levelCount(), headed.openLevels()]).toEqual([4, 4]);
        // Over rows not read, the bay and its hall alone are held: every level is open in the windows read.
        jump(headed, 30);
        expect(headed.getSnapshot().paging.rows.map((r) => testKeyOf(r.key))).toEqual(["b1", "h1"]);
        expect([headed.levelCount(), headed.openLevels()]).toEqual([4, 4]);
        // The hall folded: the lines under it, in whatever window, show nothing. One level — the bay's — is open.
        headed.dispatch({ t: "group.toggle", key: keyOf("h1") });
        expect([headed.levelCount(), headed.openLevels()]).toEqual([4, 1]);
        headed.dispatch({ t: "group.toggle", key: keyOf("h1") });
        expect(headed.openLevels()).toBe(4);
    });

    test("over rows not read yet, no parent held and none toggled, a level pressed still stands — for the windows that showed the levels, and for the rows read next", () => {
        const read = { far: false };
        const { c } = show(root([], { source: ragged("levels-unread-stands", { held: (w) => w >= 20 && !read.far }), seriesTitles: TITLES }));
        jump(c, 30);
        expect([c.getSnapshot().paging.rows.length, c.groupKeys().length, c.getSnapshot().store.overrides.size]).toEqual([0, 0, 0]);
        expect(stepper(c)).toEqual([3, ALL, 3]);
        c.setOpenLevels(2);
        expect([c.getSnapshot().store.standing, c.openLevels()]).toEqual([2, 2]);
        c.setGroupsCollapsed(true);
        expect([c.getSnapshot().store.standing, c.openLevels()]).toEqual([true, 0]);
        // The rows under the view land folded, as Collapse all left every parent.
        read.far = true;
        c.refreshSource();
        expect(foldedOf(c, "h30")).toEqual([true]);
        // The windows that showed the presses, read again, land at the level pressed next.
        c.setOpenLevels(2);
        jump(c, 0);
        expect(foldedOf(c, "h0", "l0", "p0")).toEqual([false, false, true]);
        expect(c.openLevels()).toBe(2);
    });

    test("a window's rows measure at the level that stands, by their depths — rows under a row outside the window a level under it", () => {
        const sk = windowSkeleton(toCanvasRows(hall("1")));
        expect(sk.depths).toEqual([0, 1, 2, 3]);
        // Two levels open: the hall, its line and its press drawn, the press folded on its step.
        expect(skeletonHeight(sk, restUi("resource", 2), false)).toBe(GROUP_H + 2 * ROW_H);
        expect(skeletonHeight(sk, restUi("resource", false), false)).toBe(GROUP_H + 3 * ROW_H);
        // A window whose top row nests under a section header at the top, outside it.
        expect(windowSkeleton(toCanvasRows(hall("1").slice(1))).depths).toEqual([1, 2, 3]);
        // And under a header that itself nests a level down: asked for that header alone, once.
        const asked: string[] = [];
        expect(windowSkeleton(toCanvasRows(hall("1").slice(1)), undefined, (parent) => { asked.push(testKeyOf(parent)); return 2; }).depths).toEqual([2, 3, 4]);
        expect(asked).toEqual(["h1"]);
    });

    test("the first windows to land, with the header their rows nest under a level down, measure those rows at their depths under it", () => {
        // A bay's hall heads every window, a fixed block; under it the window's ten lines, a press and a step each.
        const headers = [nestedRow("b1"), nestedRow("h1", "b1")];
        const lines = (w: number) => Array.from({ length: 10 }, (_u, i) => [
            nestedRow(`l${w}_${i}`, "h1"), nestedRow(`p${w}_${i}`, `l${w}_${i}`), nestedRow(`s${w}_${i}`, `p${w}_${i}`),
        ]).flat();
        const source = {
            id: "levels-under-header",
            page: (offset: bigint) => some({
                rows: [
                    { fixed: true, parent: none, charts: none, rows: headers },
                    { fixed: false, parent: none, charts: none, rows: lines(Number(offset) / PLAN_PAGE_SIZE) },
                ],
                entries: [],
            }),
            total: () => some(BigInt(50 * PLAN_PAGE_SIZE)),
            seek: none,
        };
        // Two levels open, as a remount restores them: the bay and the hall open, the lines folded.
        const c = createPlanController({ grain: "resource", collapsed: [], restored: { collapse: [], charts: [], anchor: null, standing: 2 } });
        const v = root([], { rows: variant("paged", source) });
        c.setValue(v, v);
        expect(foldedOf(c, "b1", "h1", "l0_0", "l1_0")).toEqual([false, false, true, true]);
        // Windows 0–2, read as the canvas opened, leave with windows 3–28 into the head band: each as tall as its rows
        // draw at that level, under the hall at its depth.
        jump(c, 30);
        const drawn = skeletonHeight(windowSkeleton(toCanvasRows(lines(0)), undefined, () => 2), restUi("resource", 2), false);
        expect(drawn).toBe(10 * ROW_H);
        expect(c.getSnapshot().paging.blocks[1]!.head!.px).toBe(29 * drawn);
    });

    test("what a level leaves is kept, and a remount opens its rows to it; Collapse all and Expand all, as the last release kept them, restore as they did", () => {
        const writes: PlanPersisted[] = [];
        const { c } = show(root(DEEP), (p) => writes.push(p));
        c.setOpenLevels(2);
        const stored = persistedOf(JSON.parse(JSON.stringify(writes.at(-1))));
        expect(stored.standing).toBe(2);
        /** A remount restoring what stands alone, its rows then read. */
        const remount = (standing: PlanPersisted["standing"]) => {
            const restored = createPlanController({ grain: "resource", collapsed: [], restored: { collapse: [], charts: [], anchor: null, ...(standing === undefined ? {} : { standing }) } });
            const v = root(DEEP);
            restored.setValue(v, v);
            return restored;
        };
        expect(folded(remount(stored.standing))).toEqual(["p1", "p2"]);
        for (const [standing, keys, open] of [[true, ["h1", "h2", "l1", "l2", "p1", "p2"], 0], [false, [], 3]] as const) {
            const old = persistedOf({ collapse: [], charts: [], anchor: null, standing });
            expect(old.standing).toBe(standing);
            const restored = remount(old.standing);
            expect([folded(restored), restored.openLevels()]).toEqual([keys, open]);
        }
        // Anything else is no number of levels.
        for (const standing of [0, -1, 1.5, "2"]) expect(persistedOf({ collapse: [], charts: [], anchor: null, standing })).not.toHaveProperty("standing");
    });
});

describe("lazy nested rows progressive opening & controller invariants (#1847 review fixes)", () => {
    const tick = () => new Promise<void>((r) => setTimeout(r, 0));

    /** Minimal lazy nested seam stub (levels: lines under halls). */
    const lazySeam = () => some({
        lazy: some({
            levels: () => [new Map([["lines", { under: "halls", whole: false, pins: false }]])],
        }),
    });

    /** Build a 2-entry-per-window lazy paged source whose `ahead` and revision/in-flight behavior tests can control. */
    function lazySource(opts: {
        id: string;
        windows?: number;
        entriesPerWindow?: number;
        onAhead?: (w: number, order: readonly string[], rows: number) => { made: ReadonlySet<string>; rest: number } | undefined;
        inFlight?: () => boolean;
        rev?: () => string;
    }) {
        const count = opts.windows ?? 2;
        const per = opts.entriesPerWindow ?? 2;
        const entryRows = (w: number, i: number): PlanWireRow[] => {
            const h = `h${w}_${i}`;
            const l = `l${w}_${i}`;
            return [
                { ...planRow(h, group(), undefined, "halls"), collapsed: true } as unknown as PlanWireRow,
                {
                    ...planRow(l, span(), undefined, "lines"),
                    id: variant("entry", { series: "lines", path: [h, l] }),
                    parent: some(rowId(h, "halls")),
                } as unknown as PlanWireRow,
            ];
        };
        return {
            id: opts.id,
            page: (offset: bigint) => {
                if (opts.inFlight?.()) return none;
                const w = Number(offset) / per;
                const rows = Array.from({ length: per }, (_u, i) => entryRows(w, i)).flat();
                return some({ rows: [{ fixed: false, parent: none, charts: none, rows }], entries: [] });
            },
            total: () => some(BigInt(count * per)),
            seek: none,
            revision: () => some(opts.rev?.() ?? "r0"),
            refresh: () => null,
            ahead: (offset: bigint, _limit: bigint, order: readonly string[], rows: number) =>
                opts.onAhead?.(Number(offset) / per, order, rows),
        };
    }

    test("finding 1 — a commit putting waiting windows in flight mid-opening pauses openStep instead of aborting and resumes once landed", async () => {
        const state = { rev: "r0", inFlight: false, aheadCalls: 0 };
        const madeByW = new Map<number, Set<string>>();
        const src = lazySource({
            id: "r1847-inflight",
            windows: 2,
            entriesPerWindow: 2,
            rev: () => state.rev,
            inFlight: () => state.inFlight,
            onAhead: (w, order, rows) => {
                state.aheadCalls += 1;
                const set = madeByW.get(w) ?? new Set<string>();
                madeByW.set(w, set);
                if (rows > 0 && order[0] !== undefined) set.add(order[0]);
                return { made: new Set(set), rest: 2 - set.size };
            },
        });
        const c = createPlanController({ grain: "resource", collapsed: [] });
        const v = root([], { rows: variant("pinned", src), windowEntries: 2n, nested: lazySeam() });
        c.setValue(v, v);
        // Load both windows so both wait under Expand all.
        c.reportViewport({ kind: "window", block: 0, w: 1 }, false);
        c.setGroupsCollapsed(false);
        expect(c.folds().waiting.size).toBe(2);
        // Simulate a data commit putting both windows in flight BEFORE the first openStep timer fires.
        state.rev = "r1";
        state.inFlight = true;
        c.refreshSource();
        await tick();
        // Opening must stay active (NOT aborted to empty waiting!) while windows are in flight.
        expect(c.folds().waiting.size).toBe(2);
        // Commit lands: opening resumes and finishes cleanly across subsequent ticks.
        state.inFlight = false;
        c.refreshSource();
        for (let i = 0; i < 10 && c.folds().waiting.size > 0; i++) await tick();
        expect(c.folds().waiting.size).toBe(0);
    });

    test("finding 2 — a throw inside ahead degrades that window to whole and completes opening without wedging", async () => {
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        try {
            let calls = 0;
            const src = lazySource({
                id: "r1847-throw",
                windows: 2,
                entriesPerWindow: 2,
                onAhead: (_w, _order, rows) => {
                    calls += 1;
                    if (rows === 0) return { made: new Set<string>(), rest: 2 };
                    throw new Error("ahead boom");
                },
            });
            const c = createPlanController({ grain: "resource", collapsed: [] });
            const v = root([], { rows: variant("pinned", src), windowEntries: 2n, nested: lazySeam() });
            c.setValue(v, v);
            c.reportViewport({ kind: "window", block: 0, w: 1 }, false);
            c.setGroupsCollapsed(false);
            expect(c.folds().waiting.size).toBe(2);
            for (let i = 0; i < 10 && c.folds().waiting.size > 0; i++) await tick();
            expect(c.folds().waiting.size).toBe(0);
            expect(calls).toBeGreaterThan(2);
            expect(errors).toHaveBeenCalled();
        } finally {
            errors.mockRestore();
        }
    });

    test("finding 4 — throughTo does not wedge when ancestor path is already in through, and superseding focus clears revealing", () => {
        const h0 = rowId("h0", "halls");
        const l0 = variant("entry", { series: "lines", path: ["h0", "l0"] }) as unknown as PlanRowId;
        const missing = variant("entry", { series: "presses", path: ["h0", "l0", "p9"] }) as unknown as PlanRowId;
        const other = variant("entry", { series: "presses", path: ["h0", "l0", "p8"] }) as unknown as PlanRowId;
        let uiState: PlanUiStateValue = {
            selected: some(l0), collapsed: [h0], expanded: [], charts: [], focus: none,
        };
        const uiBind: PlanUiBindValue = { read: () => uiState, write: (next) => { uiState = next; return null; }, has: () => true };
        const src = {
            id: "r1847-through",
            page: () => some({
                rows: [{
                    fixed: false, parent: none, charts: none,
                    rows: [
                        { ...planRow("h0", group(), undefined, "halls"), collapsed: true } as unknown as PlanWireRow,
                        { ...planRow("l0", span(), undefined, "lines"), id: l0, parent: some(h0) } as unknown as PlanWireRow,
                    ],
                }],
                entries: [],
            }),
            total: () => some(1n),
            seek: none,
            revision: () => some("r0"),
            refresh: () => null,
        };
        const c = createPlanController({ grain: "resource", collapsed: [], ui: uiBind });
        const v = root([], { rows: variant("pinned", src), windowEntries: 2n, nested: lazySeam(), ui: some(uiBind) });
        c.setValue(v, v);
        // Selected row l0 under collapsed h0 already puts ["h0"] in through; now request focus on missing child p9.
        uiState = { ...uiState, focus: some(missing) };
        c.setValue(v, v);
        // Supersede with another missing focus: the earlier request must not leak in through.
        uiState = { ...uiState, focus: some(other) };
        c.setValue(v, v);
        // Once settled without finding `other`, `through` only keeps ["h0"] (from selected l0), not ["h0", "l0"].
        expect([...c.folds().through.keys()]).toEqual(['["h0"]']);
    });

    test("finding 5 & 7 — external ui write, windowEntries resize, narrowing, and refreshSource cleanly end or reset opening", async () => {
        let wide = true;
        let uiState: PlanUiStateValue = { selected: none, collapsed: [], expanded: [], charts: [], focus: none };
        const uiBind: PlanUiBindValue = { read: () => uiState, write: (next) => { uiState = next; return null; }, has: () => true };
        let aheadCalls = 0;
        const src = lazySource({
            id: "r1847-lifecycle",
            windows: 2,
            entriesPerWindow: 2,
            onAhead: (_w, order, rows) => {
                aheadCalls += 1;
                if (rows === 0) return { made: new Set<string>(), rest: 2 };
                return { made: new Set(order.slice(0, 1)), rest: 1 };
            },
        });
        const c = createPlanController({ grain: "resource", collapsed: [], ui: uiBind, wide: () => wide });
        const v = root([], { rows: variant("pinned", src), windowEntries: 2n, nested: lazySeam(), ui: some(uiBind) });
        c.setValue(v, v);
        c.reportViewport({ kind: "window", block: 0, w: 1 }, false);

        // 1. External bound ui write clears standing -> must end opening immediately.
        c.setGroupsCollapsed(false);
        await microtasks();
        expect(c.folds().waiting.size).toBe(2);
        uiState = { selected: none, collapsed: [rowId("h0_0", "halls")], expanded: [], charts: [], focus: none };
        c.setValue(v, v);
        expect(c.folds().waiting.size).toBe(0);

        // 2. windowEntries resize mid-opening must end opening immediately.
        c.setGroupsCollapsed(false);
        expect(c.folds().waiting.size).toBe(2);
        const resized = root([], { rows: variant("pinned", src), windowEntries: 4n, nested: lazySeam(), ui: some(uiBind) });
        c.setValue(resized, resized);
        expect(c.folds().waiting.size).toBe(0);

        // 3. Layout narrowing (`wide = false` + `refreshSource()`) mid-opening ends opening immediately.
        c.setValue(v, v);
        c.setGroupsCollapsed(true);
        c.setGroupsCollapsed(false);
        expect(c.folds().waiting.size).toBeGreaterThan(0);
        wide = false;
        c.refreshSource();
        expect(c.folds().waiting.size).toBe(0);
        wide = true;
        c.refreshSource();

        // 4. Non-fold refreshSource mid-opening clears stale `opening.made` so openStep re-queries `ahead`.
        c.setGroupsCollapsed(true);
        c.setGroupsCollapsed(false);
        await tick();
        const before = aheadCalls;
        c.refreshSource();
        await tick();
        expect(aheadCalls).toBeGreaterThan(before);
    });

    test("finding 12 — allGroupsFolded checks per-block residency and top-level path length across multiple paged blocks", () => {
        const blockRow = (series: string, h: string, child?: string): PlanWireRow => (child === undefined
            ? { ...planRow(h, group(), undefined, series), collapsed: true } as unknown as PlanWireRow
            : {
                ...planRow(child, group(), undefined, `${series}_child`),
                id: variant("entry", { series: `${series}_child`, path: [h, child] }),
                parent: some(rowId(h, series)),
                collapsed: true,
            } as unknown as PlanWireRow);
        const src = {
            id: "r1847-multiblock",
            page: (offset: bigint) => {
                const w = Number(offset) / 1;
                const h = `h${w}`;
                return some({
                    rows: [
                        { fixed: false, parent: none, charts: none, rows: [blockRow("a", h), blockRow("a", h, "c")] },
                        { fixed: false, parent: none, charts: none, rows: [blockRow("b", h), blockRow("b", h, "c")] },
                    ],
                    entries: [],
                });
            },
            total: () => some(40n),
            seek: none,
            revision: () => some("r0"),
            refresh: () => null,
        };
        const c = createPlanController({ grain: "resource", collapsed: [], policy: { maxRows: 20, evictTo: 10, ahead: 1, behind: 1, rebaseGap: 3 } });
        const v = root([], { rows: variant("pinned", src), windowEntries: 1n, nested: lazySeam() });
        c.setValue(v, v);
        // Open top-level row `b/h0` in block 1, then move ONLY block 1 far away so block 1 evicts `h0` while block 0 still holds `h0`.
        const b0Key = rowKey("h0", "b");
        c.dispatch({ t: "group.toggle", key: b0Key });
        expect(c.allGroupsFolded()).toBe(false);
        c.reportViewport({ kind: "window", block: 1, w: 30 }, false);
        // Block 0 still holds `h0` (folded), block 1 evicted `h0` (which has open override `false`): NOT all groups folded!
        expect(c.getSnapshot().paging.rows.some((r) => r.key === rowKey("h0", "a"))).toBe(true);
        expect(c.getSnapshot().paging.rows.some((r) => r.key === b0Key)).toBe(false);
        expect(c.allGroupsFolded()).toBe(false);
    });

    test("finding 6 — fillView respects rowsHidden and ancestor collapse/depths when anchored on a child row", () => {
        // Entry h0 has 20 hidden rows under a folded line l0 plus a visible sibling h1 waiting unopened.
        // Without filtering rowsHidden and backing up to h0's root, fillsFrom would count l0's hidden/collapsed children
        // toward viewPx and stop before opening h1!
        const h0 = rowId("h0", "halls");
        const l0 = variant("entry", { series: "lines", path: ["h0", "l0"] }) as unknown as PlanRowId;
        const p0 = variant("entry", { series: "presses", path: ["h0", "l0", "p0"] }) as unknown as PlanRowId;
        const hiddenSteps = Array.from({ length: 20 }, (_u, i) => ({
            ...planRow(`s${i}`, span(), undefined, "steps"),
            id: variant("entry", { series: "steps", path: ["h0", "l0", "p0", `s${i}`] }),
            parent: some(p0),
        } as unknown as PlanWireRow));
        const src = {
            id: "r1847-fillview",
            page: () => some({
                rows: [{
                    fixed: false, parent: none, charts: none,
                    rows: [
                        { ...planRow("h0", group(), undefined, "halls"), collapsed: false } as unknown as PlanWireRow,
                        { ...planRow("l0", group(), undefined, "lines"), id: l0, parent: some(h0), collapsed: true } as unknown as PlanWireRow,
                        { ...planRow("p0", group(), undefined, "presses"), id: p0, parent: some(l0), collapsed: false } as unknown as PlanWireRow,
                        ...hiddenSteps,
                        { ...planRow("h1", group(), undefined, "halls"), collapsed: true } as unknown as PlanWireRow,
                    ],
                }],
                entries: [],
            }),
            total: () => some(2n),
            seek: none,
            revision: () => some("r0"),
            refresh: () => null,
            ahead: () => ({ made: new Set<string>(), rest: 2 }),
        };
        const deepSeam = some({
            lazy: some({
                levels: () => [
                    new Map([["lines", { under: "halls", whole: false, pins: false }]]),
                    new Map([["presses", { under: "lines", whole: false, pins: false }]]),
                    new Map([["steps", { under: "presses", whole: false, pins: false }]]),
                ],
            }),
        });
        const c = createPlanController({ grain: "resource", collapsed: [] });
        const v = root([], { rows: variant("pinned", src), windowEntries: 2n, nested: deepSeam });
        c.setValue(v, v);
        // Hide the "steps" series, set open levels to 1 (halls open, lines folded), anchored on child row l0!
        c.setRowsHidden({ rows: new Set(), series: new Set(["steps"]) });
        c.setFoldAnchorReader(() => ({ key: rowKey("h0", "halls"), viewPx: 400 }));
        c.setOpenLevels(1);
        // Now report viewport anchored on child row `l0` (depth 1, folded under standing=1) with tall viewPx:
        // l0's children are folded AND steps are hidden, so `h0` alone does NOT fill 400px -> fillView MUST open `h1`!
        const l0Key = c.getSnapshot().paging.rows.find((r) => r.id.type === "entry" && r.id.value.series === "lines")!.key;
        c.reportViewport({ kind: "row", key: l0Key, top: l0Key, viewPx: 400 }, false);
        // Both h0 and h1 are now opened -> window 0 is opened whole (waiting empty)!
        expect(c.folds().waiting.size).toBe(0);
    });
});

describe("saved folds and anchor return (#1901)", () => {
    const deepWire = (): PlanWireRow[] => {
        const h0 = entry("halls", "H0");
        const l0 = entry("lines", "H0", "L0");
        const p0 = entry("presses", "H0", "L0", "P0");
        const s0 = entry("steps", "H0", "L0", "P0", "S0");
        return [
            { ...planRow("H0", group(), undefined, "halls"), id: h0 } as unknown as PlanWireRow,
            { ...planRow("L0", group(), undefined, "lines"), id: l0, parent: some(h0) } as unknown as PlanWireRow,
            { ...planRow("P0", group(), undefined, "presses"), id: p0, parent: some(l0) } as unknown as PlanWireRow,
            { ...planRow("S0", span(), undefined, "steps"), id: s0, parent: some(p0) } as unknown as PlanWireRow,
        ];
    };

    test("hand toggles under numeric standing add an override when diverging and drop it when returning to standing", () => {
        const writes: PlanPersisted[] = [];
        const c = createPlanController({ grain: "resource", collapsed: [], persist: (p) => writes.push(p) });
        const v = root(deepWire());
        c.setValue(v, v);
        const l0 = rowKeyOf(entry("lines", "H0", "L0"));
        const p0 = rowKeyOf(entry("presses", "H0", "L0", "P0"));
        c.setOpenLevels(2);
        expect(writes.at(-1)!.collapse).toEqual([]);
        expect(writes.at(-1)!.standing).toBe(2);
        // Fold L0 (depth 1 -> diverges from standing 2), then reopen L0 -> override removed.
        c.dispatch({ t: "group.toggle", key: l0 });
        expect(writes.at(-1)!.collapse).toEqual([[l0, true]]);
        c.dispatch({ t: "group.toggle", key: l0 });
        expect(writes.at(-1)!.collapse).toEqual([]);
        // Open P0 (depth 2 -> diverges from standing 2), then refold P0 -> override removed.
        c.dispatch({ t: "group.toggle", key: p0 });
        expect(writes.at(-1)!.collapse).toEqual([[p0, false]]);
        c.dispatch({ t: "group.toggle", key: p0 });
        expect(writes.at(-1)!.collapse).toEqual([]);
    });

    test("bound ui state keeps standing across host selection-only writes and clears standing when host modifies folds", async () => {
        let heldUi: PlanUiStateValue = { selected: none, collapsed: [], expanded: [], charts: [], focus: none };
        const listeners = new Set<() => void>();
        const notify = () => { for (const l of [...listeners]) l(); };
        const handle = {
            read: () => heldUi,
            write: (next: PlanUiStateValue) => { heldUi = next; notify(); return null; },
            has: () => true,
        } as unknown as PlanUiBindValue;
        const c = createPlanController({
            grain: "resource", collapsed: [],
            ui: handle, subscribeUi: (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
        });
        const v = root(deepWire(), { ui: some(handle) });
        c.setValue(v, v);
        c.connect();
        const h0Id = entry("halls", "H0");
        const l0Id = entry("lines", "H0", "L0");
        const p0Id = entry("presses", "H0", "L0", "P0");
        const s0Id = entry("steps", "H0", "L0", "P0", "S0");

        c.setGroupsCollapsed(true);
        await microtasks();
        expect(c.getSnapshot().store.standing).toBe(true);
        expect(c.getSnapshot().store.overrides.size).toBe(0);
        expect(heldUi.collapsed.map(rowKeyOf)).toEqual([rowKeyOf(h0Id), rowKeyOf(l0Id), rowKeyOf(p0Id)]);
        expect(heldUi.expanded).toEqual([]);

        // Host changes only `selected`, leaving collapsed/expanded untouched -> standing survives!
        heldUi = { ...heldUi, selected: some(s0Id) };
        notify();
        expect(c.getSnapshot().store.standing).toBe(true);
        expect(c.getSnapshot().store.ui.selected).toBe(rowKeyOf(s0Id));
        expect(c.getSnapshot().store.ui.collapsed.has(rowKeyOf(h0Id))).toBe(true);

        // User toggles H0 open, then closed again -> bound ui tracks both flips cleanly.
        c.dispatch({ t: "group.toggle", key: rowKeyOf(h0Id) });
        await microtasks();
        expect(heldUi.expanded.map(rowKeyOf)).toEqual([rowKeyOf(h0Id)]);
        expect(c.getSnapshot().store.overrides.size).toBe(1);
        c.dispatch({ t: "group.toggle", key: rowKeyOf(h0Id) });
        await microtasks();
        expect(heldUi.expanded).toEqual([]);
        expect(heldUi.collapsed.map(rowKeyOf)).toContain(rowKeyOf(h0Id));
        expect(c.getSnapshot().store.overrides.size).toBe(0);

        // Host clears collapsed/expanded -> standing clears and rows return to declarations (open).
        heldUi = { ...heldUi, collapsed: [], expanded: [] };
        notify();
        expect(c.getSnapshot().store.standing).toBeUndefined();
        expect(c.getSnapshot().store.ui.collapsed.size).toBe(0);
    });

    test("anchorChanged records outermost-first ancestors for nested rows and omits them for top-level rows", () => {
        const writes: PlanPersisted[] = [];
        const c = createPlanController({ grain: "resource", collapsed: [], persist: (p) => writes.push(p) });
        const v = root(deepWire());
        c.setValue(v, v);
        const rows = canvasRowsOf(v.rows.type === "inline" ? v.rows.value : []);
        const items: PlanBodyItem[] = rows.map((row, i) => ({
            kind: "row",
            row: { row, depth: i, collapsed: false },
        }));
        c.anchorChanged({ index: 3, offset: 8 }, items);
        expect(writes.at(-1)!.anchor).toMatchObject({
            key: rowItemKey(rowKeyOf(entry("steps", "H0", "L0", "P0", "S0"))),
            offset: 8,
            ancestors: [
                rowKeyOf(entry("halls", "H0")),
                rowKeyOf(entry("lines", "H0", "L0")),
                rowKeyOf(entry("presses", "H0", "L0", "P0")),
            ],
        });
        c.anchorChanged({ index: 0, offset: 0 }, items);
        expect("ancestors" in writes.at(-1)!.anchor!).toBe(false);
    });

    test("placeAnchor materializes and reveals folded ancestors on lazy rows, ignores vanished rows, and settles without looping when series is hidden", () => {
        const h0 = entry("halls", "H0");
        const l0 = entry("lines", "H0", "L0");
        const p0 = entry("presses", "H0", "L0", "P0");
        const s0 = entry("steps", "H0", "L0", "P0", "S0");
        const h0Row = { ...planRow("H0", group(), undefined, "halls"), id: h0 } as unknown as PlanWireRow;
        const l0Row = { ...planRow("L0", group(), undefined, "lines"), id: l0, parent: some(h0) } as unknown as PlanWireRow;
        const p0Row = { ...planRow("P0", group(), undefined, "presses"), id: p0, parent: some(l0) } as unknown as PlanWireRow;
        const s0Row = { ...planRow("S0", span(), undefined, "steps"), id: s0, parent: some(p0) } as unknown as PlanWireRow;

        const makeLazy = (includeStep: boolean, restored: PlanPersisted) => {
            const writes: PlanPersisted[] = [];
            let ctrl!: ReturnType<typeof createPlanController>;
            const src = {
                id: "lazy-anchor-restore",
                page: () => {
                    const f = ctrl.folds();
                    const openH0 = f.overrides.get(rowKeyOf(h0)) === false || f.through.has('["H0"]');
                    const openL0 = f.overrides.get(rowKeyOf(l0)) === false || f.through.has('["H0", "L0"]');
                    const openP0 = f.overrides.get(rowKeyOf(p0)) === false || f.through.has('["H0", "L0", "P0"]');
                    const out: PlanWireRow[] = [h0Row, l0Row];
                    if (openH0) out.push(p0Row);
                    if (openH0 && openL0 && openP0 && includeStep) out.push(s0Row);
                    return some({ rows: [{ fixed: false, parent: none, charts: none, rows: out }], entries: [] });
                },
                total: () => some(1n),
                seek: none,
                revision: () => some(`r-${ctrl.folds().version}`),
                refresh: () => null,
            };
            const deepSeam = some({
                lazy: some({
                    levels: () => [
                        new Map([["lines", { under: "halls", whole: false, pins: false }]]),
                        new Map([["presses", { under: "lines", whole: false, pins: false }]]),
                        new Map([["steps", { under: "presses", whole: false, pins: false }]]),
                    ],
                }),
            });
            ctrl = createPlanController({ grain: "resource", collapsed: [], restored, persist: (p) => writes.push(p) });
            const v = root([], { rows: variant("pinned", src), windowEntries: 1n, nested: deepSeam });
            ctrl.setValue(v, v);
            const itemsNow = (): PlanBodyItem[] => {
                const all = ctrl.getSnapshot().paging.rows;
                const col = ctrl.getSnapshot().store.ui.collapsed;
                const visible: PlanBodyItem[] = [];
                for (const row of all) {
                    let hidden = false;
                    for (let up = row.parent; up.type === "some"; ) {
                        if (col.has(up.value)) { hidden = true; break; }
                        up = all.find((r) => r.key === up.value)?.parent ?? none;
                    }
                    if (!hidden) visible.push({ kind: "row", row: { row, depth: 0, collapsed: col.has(row.key) } });
                }
                return visible;
            };
            return { ctrl, writes, itemsNow };
        };

        const anchor = {
            key: rowItemKey(rowKeyOf(s0)), offset: 14, index: 3, window: 0, block: 0, entries: 1,
            ancestors: [rowKeyOf(h0), rowKeyOf(l0), rowKeyOf(p0)],
        };
        // 1. Saved anchor under standing=true with 0 toggles -> window 0's entry is already held (#1901), so
        // `placeAnchor` materializes via `throughTo` immediately, opens H0/L0/P0, and places S0.
        const live = makeLazy(true, { collapse: [], charts: [], standing: true, anchor });
        live.ctrl.placeAnchor(live.itemsNow(), true); // materializes via throughTo and reveals H0/L0/P0 directly
        expect(live.ctrl.getSnapshot().anchor.phase).toBe("seeking");
        expect(live.ctrl.getSnapshot().store.ui.collapsed.size).toBe(0);
        expect(live.ctrl.folds().through.size).toBe(0);
        live.ctrl.placeAnchor(live.itemsNow(), true); // finds S0 in items and settles
        expect(live.ctrl.getSnapshot().anchor.phase).toBe("settled");
        expect(live.ctrl.getSnapshot().anchor.restore).toEqual({ index: 3, offset: 14 });
        expect(live.writes.at(-1)!.collapse).toEqual([[rowKeyOf(p0), false], [rowKeyOf(l0), false], [rowKeyOf(h0), false]]);

        // 2. Vanished anchor row -> does NOT open collapsed ancestors and settles on clamped index.
        const gone = makeLazy(false, { collapse: [], charts: [], standing: true, anchor });
        gone.ctrl.placeAnchor(gone.itemsNow(), true);
        expect(gone.ctrl.getSnapshot().anchor.phase).toBe("settled");
        expect(gone.ctrl.getSnapshot().anchor.restore).toEqual({ index: 0, offset: 0 });
        expect(gone.ctrl.getSnapshot().store.ui.collapsed.has(rowKeyOf(h0))).toBe(true);
        expect(gone.ctrl.folds().through.size).toBe(0);

        // 3. Hidden-series anchor row (`setRowsHidden`, #1901) -> does NOT open collapsed ancestors or persist toggles.
        const hidden = makeLazy(true, { collapse: [], charts: [], standing: true, anchor });
        hidden.ctrl.setRowsHidden({ rows: new Set(), series: new Set(["steps"]) });
        hidden.ctrl.placeAnchor(hidden.itemsNow(), true);
        expect(hidden.ctrl.getSnapshot().anchor.phase).toBe("settled");
        expect(hidden.ctrl.getSnapshot().store.ui.collapsed.has(rowKeyOf(h0))).toBe(true);
        expect(hidden.writes).toEqual([]);

        // 4. Hidden ancestor series (`lines` hidden, #1901) -> row is undrawable, so ancestors stay collapsed.
        const hiddenAnc = makeLazy(true, { collapse: [], charts: [], standing: true, anchor });
        hiddenAnc.ctrl.setRowsHidden({ rows: new Set(), series: new Set(["lines"]) });
        hiddenAnc.ctrl.placeAnchor(hiddenAnc.itemsNow(), true);
        expect(hiddenAnc.ctrl.getSnapshot().anchor.phase).toBe("settled");
        expect(hiddenAnc.ctrl.getSnapshot().store.ui.collapsed.has(rowKeyOf(h0))).toBe(true);
        expect(hiddenAnc.writes).toEqual([]);
    });

    test("bound inline Plan preserves host-agreed hand toggles, selection, and expanded charts under standing across a row disappearing and returning (#1901)", async () => {
        const h0 = entry("halls", "H0");
        const r0 = entry("steps", "H0", "R0");
        const h1 = entry("halls", "H1");
        const r1 = entry("steps", "H1", "R1");
        const c1 = entry("charts", "C1");
        const rowH0 = { ...planRow("H0", group(), undefined, "halls"), id: h0 } as unknown as PlanWireRow;
        const rowR0 = { ...planRow("R0", span(), undefined, "steps"), id: r0, parent: some(h0) } as unknown as PlanWireRow;
        const rowH1 = { ...planRow("H1", group(), undefined, "halls"), id: h1 } as unknown as PlanWireRow;
        const rowR1 = { ...planRow("R1", span(), undefined, "steps"), id: r1, parent: some(h1) } as unknown as PlanWireRow;
        const rowC1 = { ...planRow("C1", span(), undefined, "charts"), id: c1 } as unknown as PlanWireRow;
        let heldUi: PlanUiStateValue = { selected: none, collapsed: [], expanded: [], charts: [], focus: none };
        const listeners = new Set<() => void>();
        const handle = {
            read: () => heldUi,
            write: (next: PlanUiStateValue) => { heldUi = next; for (const l of [...listeners]) l(); return null; },
            has: () => true,
        } as unknown as PlanUiBindValue;
        const c = createPlanController({
            grain: "resource", collapsed: [],
            ui: handle, subscribeUi: (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
        });
        const vBoth = root([rowH0, rowR0, rowH1, rowR1, rowC1], { ui: some(handle) });
        c.setValue(vBoth, vBoth);
        c.connect();
        c.setGroupsCollapsed(true);
        c.dispatch({ t: "group.toggle", key: rowKeyOf(h1) }); // hand-open H1 under standing=true
        c.dispatch({ t: "row.select", key: rowKeyOf(r1) });
        c.dispatch({ t: "chart.toggle", key: rowKeyOf(c1) });
        await microtasks();
        expect(heldUi.expanded.map(rowKeyOf)).toEqual([rowKeyOf(h1)]);
        expect(c.getSnapshot().store.ui.collapsed.has(rowKeyOf(h1))).toBe(false);
        expect(c.getSnapshot().store.ui.selected).toBe(rowKeyOf(r1));
        expect(c.getSnapshot().store.ui.chartsExpanded.has(rowKeyOf(c1))).toBe(true);

        // Data commit 1: H1, R1, and C1 temporarily vanish from inline data (with a fresh handle closure as East Reactive produces).
        const freshHandle = { read: handle.read, write: handle.write, has: handle.has } as unknown as PlanUiBindValue;
        const vWithoutH1 = root([rowH0, rowR0], { ui: some(freshHandle) });
        c.setValue(vWithoutH1, vWithoutH1);
        expect(c.getSnapshot().store.standing).toBe(true);
        expect(c.getSnapshot().store.overrides.get(rowKeyOf(h1))).toBe(false);
        expect(c.getSnapshot().store.ui.selected).toBe(rowKeyOf(r1));
        expect(c.getSnapshot().store.ui.chartsExpanded.has(rowKeyOf(c1))).toBe(true);

        // Data commit 2: H1, R1, and C1 return — H1 stays open, R1 stays selected, C1 stays expanded, and standing-matching rows stay out of overrides.
        const vBack = root([rowH0, rowR0, rowH1, rowR1, rowC1], { ui: some(freshHandle) });
        c.setValue(vBack, vBack);
        expect(c.getSnapshot().store.standing).toBe(true);
        expect(c.getSnapshot().store.ui.collapsed.has(rowKeyOf(h1))).toBe(false);
        expect(c.getSnapshot().store.ui.collapsed.has(rowKeyOf(h0))).toBe(true);
        expect(c.getSnapshot().store.overrides.has(rowKeyOf(h0))).toBe(false);
        expect(c.getSnapshot().store.ui.selected).toBe(rowKeyOf(r1));
        expect(c.getSnapshot().store.ui.chartsExpanded.has(rowKeyOf(c1))).toBe(true);
    });

    test("async lazy throughTo in placeAnchor completes on landing, settles cleanly on vanished rows, and never leaks revealing (#1901)", () => {
        const h0 = entry("halls", "H0");
        const l0 = entry("lines", "H0", "L0");
        const s0 = entry("steps", "H0", "L0", "S0");
        const h0Row = { ...planRow("H0", group(), undefined, "halls"), id: h0 } as unknown as PlanWireRow;
        const l0Row = { ...planRow("L0", group(), undefined, "lines"), id: l0, parent: some(h0) } as unknown as PlanWireRow;
        const s0Row = { ...planRow("S0", span(), undefined, "steps"), id: s0, parent: some(l0) } as unknown as PlanWireRow;
        const anchor = {
            key: rowItemKey(rowKeyOf(s0)), offset: 5, index: 2, window: 0, block: 0, entries: 1,
            ancestors: [rowKeyOf(h0), rowKeyOf(l0)],
        };
        const deepSeam = some({
            lazy: some({
                levels: () => [
                    new Map([["lines", { under: "halls", whole: false, pins: false }]]),
                    new Map([["steps", { under: "lines", whole: false, pins: false }]]),
                ],
            }),
        });
        const makeWaiting = () => {
            let ctrl!: ReturnType<typeof createPlanController>;
            let holdGraft = false;
            let includeStep = true;
            const src = {
                id: "lazy-async-anchor",
                page: () => {
                    if (holdGraft) return none;
                    const f = ctrl.folds();
                    const stepped = [...f.through.values()].some((p) => p.length === 2 && p[0] === "H0" && p[1] === "L0")
                        || (f.overrides.get(rowKeyOf(h0)) === false && f.overrides.get(rowKeyOf(l0)) === false);
                    return some({
                        rows: [{ fixed: false, parent: none, charts: none, rows: stepped && includeStep ? [h0Row, l0Row, s0Row] : [h0Row, l0Row] }],
                        entries: [],
                    });
                },
                total: () => some(1n),
                seek: none,
                revision: () => some(`r-${ctrl.folds().version}`),
                refresh: () => null,
            };
            ctrl = createPlanController({
                grain: "resource", collapsed: [],
                restored: { collapse: [], charts: [], standing: true, anchor },
            });
            const v = root([], { rows: variant("pinned", src), windowEntries: 1n, nested: deepSeam });
            ctrl.setValue(v, v);
            holdGraft = true;
            const itemsNow = (): PlanBodyItem[] => {
                const all = ctrl.getSnapshot().paging.rows;
                const col = ctrl.getSnapshot().store.ui.collapsed;
                return all.filter((row) => {
                    for (let up = row.parent; up.type === "some"; ) {
                        if (col.has(up.value)) return false;
                        up = all.find((r) => r.key === up.value)?.parent ?? none;
                    }
                    return true;
                }).map((row) => ({ kind: "row", row: { row, depth: 0, collapsed: col.has(row.key) } }));
            };
            const items = itemsNow();
            ctrl.placeAnchor(items, true); // triggers async throughTo -> "waiting"
            expect(ctrl.getSnapshot().anchor.phase).toBe("seeking");
            expect(ctrl.folds().through.size).toBeGreaterThan(0);
            return {
                ctrl, items, itemsNow,
                release(withStep: boolean) {
                    includeStep = withStep;
                    holdGraft = false;
                    ctrl.refreshSource();
                },
            };
        };

        // 1. Settle via `!bounded` (viewport narrowed below 480px) -> through cleared.
        const narrow = makeWaiting();
        narrow.ctrl.placeAnchor(narrow.items, false);
        expect(narrow.ctrl.getSnapshot().anchor.phase).toBe("settled");
        expect(narrow.ctrl.folds().through.size).toBe(0);

        // 2. Settle via `at >= 0` (row became visible before async read landed) -> through cleared.
        const appeared = makeWaiting();
        const s0Canvas = toCanvasRows([s0Row])[0]!;
        appeared.ctrl.placeAnchor([...appeared.items, { kind: "row", row: { row: s0Canvas, depth: 2, collapsed: false } }], true);
        expect(appeared.ctrl.getSnapshot().anchor.phase).toBe("settled");
        expect(appeared.ctrl.folds().through.size).toBe(0);

        // 3. Async happy path: lazy page lands with S0 -> reveals H0/L0, clears through, settles at S0.
        const landed = makeWaiting();
        landed.release(true);
        landed.ctrl.placeAnchor(landed.itemsNow(), true); // finds S0 in rows, opens H0/L0
        expect(landed.ctrl.getSnapshot().anchor.phase).toBe("seeking");
        expect(landed.ctrl.getSnapshot().store.ui.collapsed.size).toBe(0);
        expect(landed.ctrl.folds().through.size).toBe(0);
        landed.ctrl.placeAnchor(landed.itemsNow(), true); // S0 now in items -> settles
        expect(landed.ctrl.getSnapshot().anchor.phase).toBe("settled");
        expect(landed.ctrl.getSnapshot().anchor.restore).toEqual({ index: 2, offset: 5 });

        // 4. Async vanished path: lazy page lands without S0 -> settles cleanly without opening folds or leaking through.
        const missing = makeWaiting();
        missing.release(false);
        missing.ctrl.placeAnchor(missing.itemsNow(), true);
        expect(missing.ctrl.getSnapshot().anchor.phase).toBe("settled");
        expect(missing.ctrl.getSnapshot().store.ui.collapsed.has(rowKeyOf(h0))).toBe(true);
        expect(missing.ctrl.folds().through.size).toBe(0);
    });

    test("explicit fold re-anchors persisted.anchor (and active seeking anchor) onto outermost collapsed ancestor with exact fixed/paged coordinates (#1901)", () => {
        const writes: PlanPersisted[] = [];
        const c = createPlanController({ grain: "resource", collapsed: [], persist: (p) => writes.push(p) });
        const v = root(deepWire());
        c.setValue(v, v);
        const rows = canvasRowsOf(v.rows.type === "inline" ? v.rows.value : []);
        const items: PlanBodyItem[] = rows.map((row, i) => ({ kind: "row", row: { row, depth: i, collapsed: false } }));
        const h0 = rowKeyOf(entry("halls", "H0"));
        const l0 = rowKeyOf(entry("lines", "H0", "L0"));
        const p0 = rowKeyOf(entry("presses", "H0", "L0", "P0"));
        const s0 = rowKeyOf(entry("steps", "H0", "L0", "P0", "S0"));

        // Rest on S0 (depth 3), then Fold to 2 levels -> anchor moves synchronously to P0 (depth 2).
        c.anchorChanged({ index: 3, offset: 9 }, items);
        c.setOpenLevels(2);
        expect(writes.at(-1)!.anchor).toMatchObject({ key: rowItemKey(p0), offset: 0, ancestors: [h0, l0] });
        expect(writes.at(-1)!.collapse).toEqual([]);

        // Hand-fold L0 -> anchor moves synchronously to L0 (depth 1).
        c.dispatch({ t: "group.toggle", key: l0 });
        expect(writes.at(-1)!.anchor).toMatchObject({ key: rowItemKey(l0), offset: 0, ancestors: [h0] });

        // Collapse all -> anchor moves synchronously to H0 (depth 0, no ancestors).
        c.setGroupsCollapsed(true);
        expect(writes.at(-1)!.anchor).toMatchObject({ key: rowItemKey(h0), offset: 0 });
        expect("ancestors" in writes.at(-1)!.anchor!).toBe(false);
        expect(writes.at(-1)!.collapse).toEqual([]);

        // Folding while a remount anchor is still pending/seeking updates anchor.saved too so later placeAnchor does not undo it.
        const seeking = createPlanController({
            grain: "resource", collapsed: [],
            restored: {
                collapse: [], charts: [],
                anchor: { key: rowItemKey(s0), offset: 4, index: 3, window: null, block: null, ancestors: [h0, l0, p0] },
            },
        });
        seeking.setValue(v, v);
        seeking.setGroupsCollapsed(true);
        expect(seeking.getSnapshot().anchor.saved?.key).toBe(rowItemKey(h0));
        seeking.placeAnchor([items[0]!], true);
        expect(seeking.getSnapshot().anchor.phase).toBe("settled");
        expect(seeking.getSnapshot().store.ui.collapsed.has(h0)).toBe(true);

        // Fixed-block section header ancestor re-anchors with window: null, block: null (never inheriting paged child's window).
        const secId = entry("sections", "SEC");
        const secRow = { ...planRow("SEC", group(), undefined, "sections"), id: secId } as unknown as PlanWireRow;
        const childId = entry("halls", "H0");
        const childRow = { ...planRow("H0", span(), undefined, "halls"), id: childId, parent: some(secId) } as unknown as PlanWireRow;
        const multiSrc = {
            id: "multi-fixed-sec",
            page: () => some({
                rows: [
                    { fixed: true, parent: none, charts: none, rows: [secRow] },
                    { fixed: false, parent: some(secId), charts: none, rows: [childRow] },
                ],
                entries: [],
            }),
            total: () => some(1n),
            seek: none,
            revision: () => none,
            refresh: () => null,
        };
        const secWrites: PlanPersisted[] = [];
        const secCtrl = createPlanController({ grain: "resource", collapsed: [], persist: (p) => secWrites.push(p) });
        const secV = root([], { rows: variant("pinned", multiSrc), windowEntries: 1n });
        secCtrl.setValue(secV, secV);
        const secItems: PlanBodyItem[] = secCtrl.getSnapshot().paging.rows.map((row, i) => ({
            kind: "row", row: { row, depth: i, collapsed: false },
        }));
        secCtrl.anchorChanged({ index: 1, offset: 6 }, secItems);
        expect(secWrites.at(-1)!.anchor).toMatchObject({ key: rowItemKey(rowKeyOf(childId)), window: 0, block: 1, entries: 1 });
        secCtrl.setGroupsCollapsed(true);
        expect(secWrites.at(-1)!.anchor).toMatchObject({ key: rowItemKey(rowKeyOf(secId)), window: null, block: null });
        expect("entries" in secWrites.at(-1)!.anchor!).toBe(false);
    });

    test("reparented row opens only its live ancestors and leaves stale saved.ancestors folded (#1901)", () => {
        const h0 = entry("halls", "H0");
        const c0 = entry("steps", "C0");
        const h1 = entry("halls", "H1");
        const s0 = entry("steps", "S0");
        const wire: PlanWireRow[] = [
            { ...planRow("H0", group(), undefined, "halls"), id: h0 } as unknown as PlanWireRow,
            { ...planRow("C0", span(), undefined, "steps"), id: c0, parent: some(h0) } as unknown as PlanWireRow,
            { ...planRow("H1", group(), undefined, "halls"), id: h1 } as unknown as PlanWireRow,
            // S0 was previously under H0, now lives under H1.
            { ...planRow("S0", span(), undefined, "steps"), id: s0, parent: some(h1) } as unknown as PlanWireRow,
        ];
        const c = createPlanController({
            grain: "resource", collapsed: [],
            restored: {
                collapse: [], charts: [], standing: true,
                anchor: { key: rowItemKey(rowKeyOf(s0)), offset: 4, index: 2, window: null, block: null, ancestors: [rowKeyOf(h0)] },
            },
        });
        const v = root(wire);
        c.setValue(v, v);
        const all = canvasRowsOf(v.rows.type === "inline" ? v.rows.value : []);
        const foldedItems: PlanBodyItem[] = [all[0]!, all[2]!].map((row) => ({ kind: "row", row: { row, depth: 0, collapsed: true } }));
        c.placeAnchor(foldedItems, true);
        // Live parent H1 opened; stale ancestor H0 stays collapsed!
        expect(c.getSnapshot().store.ui.collapsed.has(rowKeyOf(h1))).toBe(false);
        expect(c.getSnapshot().store.ui.collapsed.has(rowKeyOf(h0))).toBe(true);
    });

    test("childless declared-collapsed group re-folds on Collapse all and direct bound groups.set updates all boundFolds keys (#1901)", async () => {
        // Unbound childless declared-collapsed group re-folds on Collapse all.
        const g0 = entry("halls", "G0");
        const gWire: PlanWireRow[] = [{ ...planRow("G0", group(), undefined, "halls"), id: g0, collapsed: true } as unknown as PlanWireRow];
        const c = createPlanController({ grain: "resource", collapsed: [rowKeyOf(g0)] });
        const v = root(gWire);
        c.setValue(v, v);
        expect(c.getSnapshot().store.ui.collapsed.has(rowKeyOf(g0))).toBe(true);
        c.setGroupsCollapsed(false);
        expect(c.getSnapshot().store.ui.collapsed.has(rowKeyOf(g0))).toBe(false);
        c.setGroupsCollapsed(true);
        expect(c.getSnapshot().store.ui.collapsed.has(rowKeyOf(g0))).toBe(true);
        expect(c.getSnapshot().store.overrides.size).toBe(0);

        // Direct groups.set dispatch on a bound Plan flips prior boundFolds keys too.
        const h0 = entry("halls", "H0");
        const h1 = entry("halls", "H1");
        let heldUi: PlanUiStateValue = { selected: none, collapsed: [], expanded: [h1], charts: [], focus: none };
        const handle = {
            read: () => heldUi,
            write: (next: PlanUiStateValue) => { heldUi = next; return null; },
            has: () => true,
        } as unknown as PlanUiBindValue;
        const bc = createPlanController({ grain: "resource", collapsed: [], ui: handle });
        const bv = root([
            { ...planRow("H0", group(), undefined, "halls"), id: h0 } as unknown as PlanWireRow,
            { ...planRow("H1", group(), undefined, "halls"), id: h1 } as unknown as PlanWireRow,
        ], { ui: some(handle) });
        bc.setValue(bv, bv);
        bc.dispatch({ t: "groups.set", keys: [rowKeyOf(h0)], collapsed: true });
        await microtasks();
        expect(heldUi.expanded).toEqual([]);
        expect(heldUi.collapsed.map(rowKeyOf).sort()).toEqual([rowKeyOf(h0), rowKeyOf(h1)].sort());
        // Bound canvas leaves host-owned folds untouched during anchor restore (#1901).
        const bh0 = entry("halls", "H0");
        const bs0 = entry("steps", "H0", "S0");
        let boundUi: PlanUiStateValue = { selected: none, collapsed: [bh0], expanded: [], charts: [], focus: none };
        const boundHandle = {
            read: () => boundUi,
            write: (next: PlanUiStateValue) => { boundUi = next; return null; },
            has: () => true,
        } as unknown as PlanUiBindValue;
        const boundAnchorCtrl = createPlanController({
            grain: "resource", collapsed: [],
            ui: boundHandle,
            restored: {
                collapse: [], charts: [],
                anchor: { key: rowItemKey(rowKeyOf(bs0)), offset: 0, index: 1, window: null, block: null, ancestors: [rowKeyOf(bh0)] },
            },
        });
        const boundAnchorV = root([
            { ...planRow("H0", group(), undefined, "halls"), id: bh0 } as unknown as PlanWireRow,
            { ...planRow("S0", span(), undefined, "steps"), id: bs0, parent: some(bh0) } as unknown as PlanWireRow,
        ], { ui: some(boundHandle) });
        boundAnchorCtrl.setValue(boundAnchorV, boundAnchorV);
        const h0Canvas = canvasRowsOf(boundAnchorV.rows.type === "inline" ? boundAnchorV.rows.value : [])[0]!;
        boundAnchorCtrl.placeAnchor([{ kind: "row", row: { row: h0Canvas, depth: 0, collapsed: true } }], true);
        expect(boundAnchorCtrl.getSnapshot().anchor.phase).toBe("settled");
        expect(boundAnchorCtrl.getSnapshot().store.ui.collapsed.has(rowKeyOf(bh0))).toBe(true);
    });

    test("remount with declared grain 'group' switches to 'resource' to reveal a nested anchor row", () => {
        const c = createPlanController({
            grain: "group", collapsed: [],
            restored: {
                collapse: [], charts: [],
                anchor: {
                    key: rowItemKey(rowKeyOf(entry("steps", "H0", "L0", "P0", "S0"))),
                    offset: 2, index: 3, window: null, block: null,
                    ancestors: [rowKeyOf(entry("halls", "H0")), rowKeyOf(entry("lines", "H0", "L0")), rowKeyOf(entry("presses", "H0", "L0", "P0"))],
                },
            },
        });
        const v = root(deepWire(), { grain: some(variant("group", null)) });
        c.setValue(v, v);
        const all = canvasRowsOf(v.rows.type === "inline" ? v.rows.value : []);
        c.placeAnchor([{ kind: "row", row: { row: all[0]!, depth: 0, collapsed: true } }], true);
        expect(c.getSnapshot().store.ui.grain).toBe("resource");
        expect(c.getSnapshot().anchor.phase).toBe("seeking");
        const openItems: PlanBodyItem[] = all.map((row, i) => ({ kind: "row", row: { row, depth: i, collapsed: false } }));
        c.placeAnchor(openItems, true);
        expect(c.getSnapshot().anchor.phase).toBe("settled");
        expect(c.getSnapshot().anchor.restore).toEqual({ index: 3, offset: 2 });
    });
});

describe("goToRow with PlanRowTarget (#1904)", () => {
    /** Builds a 2-hall lazy paged controller where Hall H1 nests L1 -> P10 -> S10 and L2 -> P20 -> S20, all starting collapsed. */
    function makeNestedLazyGoTo(narrowing = "{}") {
        const h0 = entry("halls", "H0");
        const h1 = entry("halls", "H1");
        const l1 = entry("lines", "H1", "L1");
        const l2 = entry("lines", "H1", "L2");
        const p10 = entry("presses", "H1", "L1", "P10");
        const p20 = entry("presses", "H1", "L2", "P20");
        const s10 = entry("steps", "H1", "L1", "P10", "Print");
        const s20 = entry("steps", "H1", "L2", "P20", "Print");

        const h0Row = { ...planRow("H0", group(), undefined, "halls"), id: h0, collapsed: true } as unknown as PlanWireRow;
        const h1Row = { ...planRow("H1", group(), undefined, "halls"), id: h1, collapsed: true } as unknown as PlanWireRow;
        const l1Row = { ...planRow("Line 1", group(), undefined, "lines"), id: l1, parent: some(h1), collapsed: true } as unknown as PlanWireRow;
        const l2Row = { ...planRow("Line 2", group(), undefined, "lines"), id: l2, parent: some(h1), collapsed: true } as unknown as PlanWireRow;
        const p10Row = { ...planRow("P10 · 8.0k", group(), undefined, "presses"), id: p10, parent: some(l1), collapsed: true } as unknown as PlanWireRow;
        const p20Row = { ...planRow("P20 · 12.0k", group(), undefined, "presses"), id: p20, parent: some(l2), collapsed: true } as unknown as PlanWireRow;
        const s10Row = { ...planRow("Print", span(), undefined, "steps"), id: s10, parent: some(p10) } as unknown as PlanWireRow;
        const s20Row = { ...planRow("Print", span(), undefined, "steps"), id: s20, parent: some(p20) } as unknown as PlanWireRow;

        let ctrl!: ReturnType<typeof createPlanController>;
        const isOpen = (key: string, path: string) => {
            const f = ctrl.folds();
            return f.overrides.get(key) === false || f.through.has(path);
        };
        const src = {
            id: "lazy-goto-target",
            page: (offset: bigint) => {
                if (offset === 0n) return some({ rows: [{ fixed: false, parent: none, charts: none, rows: [h0Row] }], entries: [] });
                const out: PlanWireRow[] = [h1Row];
                if (isOpen(rowKeyOf(h1), '["H1"]')) {
                    out.push(l1Row, l2Row);
                    if (isOpen(rowKeyOf(l1), '["H1", "L1"]')) {
                        out.push(p10Row);
                        if (isOpen(rowKeyOf(p10), '["H1", "L1", "P10"]')) out.push(s10Row);
                    }
                    if (isOpen(rowKeyOf(l2), '["H1", "L2"]')) {
                        out.push(p20Row);
                        if (isOpen(rowKeyOf(p20), '["H1", "L2", "P20"]')) out.push(s20Row);
                    }
                }
                return some({ rows: [{ fixed: false, parent: none, charts: none, rows: out }], entries: [] });
            },
            total: () => some(2n),
            seek: none,
            revision: () => some(`r-${ctrl.folds().version}`),
            query: () => narrowing,
            refresh: () => null,
        };
        const deepSeam = some({
            lazy: some({
                levels: () => [
                    new Map([["lines", { under: "halls", whole: false, pins: false }]]),
                    new Map([["presses", { under: "lines", whole: false, pins: false }]]),
                    new Map([["steps", { under: "presses", whole: false, pins: false }]]),
                ],
            }),
        });
        ctrl = createPlanController({ grain: "resource", collapsed: [] });
        const v = root([], { rows: variant("live", src), windowEntries: 1n, nested: deepSeam });
        ctrl.setValue(v, v);
        return { ctrl, h0, h1, l1, l2, p10, p20, s10, s20, narrowing };
    }

    test("target kind 'row' materializes lazy ancestors via throughTo, opens only ancestors, selects events, and sets scroll.targetKey", () => {
        const { ctrl, h1, l1, l2, p20, s20, narrowing } = makeNestedLazyGoTo();
        ctrl.goToRow("H1", 1, narrowing, { kind: "row", key: rowKeyOf(s20), selectEvents: ['(key="WO-1", kind="press")'] });
        const snap = ctrl.getSnapshot();
        expect(snap.scroll.owner).toBe("search");
        expect(snap.scroll.targetKey).toBe(rowKeyOf(s20));
        expect(snap.store.ui.elements).toEqual(['(key="WO-1", kind="press")']);
        expect(snap.store.ui.selected).toBe(rowKeyOf(s20));
        // Only ancestors H1, L2, P20 are open; sibling L1 stays folded and no temporary `through` remains.
        expect(snap.store.ui.collapsed.has(rowKeyOf(h1))).toBe(false);
        expect(snap.store.ui.collapsed.has(rowKeyOf(l2))).toBe(false);
        expect(snap.store.ui.collapsed.has(rowKeyOf(p20))).toBe(false);
        expect(snap.store.ui.collapsed.has(rowKeyOf(l1))).toBe(true);
        expect(ctrl.folds().through.size).toBe(0);
    });

    test("target kind 'match' probes lazily within the target entry, trims sibling probes, opens only target ancestors, and leaves target folded", () => {
        const { ctrl, h1, l1, l2, p20, narrowing } = makeNestedLazyGoTo();
        ctrl.goToRow("H1", 1, narrowing, {
            kind: "match",
            match: (rows) => rows.find((r) => r.id.type === "entry" && r.id.value.path.at(-1) === "P20"),
        });
        const snap = ctrl.getSnapshot();
        expect(snap.scroll.owner).toBe("search");
        expect(snap.scroll.targetKey).toBe(rowKeyOf(p20));
        // H1 and L2 open; sibling L1 stays folded (trimmed after probe!) and P20 itself stays folded.
        expect(snap.store.ui.collapsed.has(rowKeyOf(h1))).toBe(false);
        expect(snap.store.ui.collapsed.has(rowKeyOf(l2))).toBe(false);
        expect(snap.store.ui.collapsed.has(rowKeyOf(l1))).toBe(true);
        expect(snap.store.ui.collapsed.has(rowKeyOf(p20))).toBe(true);
        expect(ctrl.folds().through.size).toBe(0);
        // Sibling P10 was trimmed away by refold after probe cleanup.
        expect(snap.paging.rows.some((r) => r.key === rowKeyOf(p20))).toBe(true);
        expect(snap.paging.rows.some((r) => r.id.type === "entry" && r.id.value.path.at(-1) === "P10")).toBe(false);
    });

    test("falls back cleanly to the top-level entry when target row is absent or hidden in Series tab, while still selecting events", () => {
        const { ctrl, h1, s20, narrowing } = makeNestedLazyGoTo();
        ctrl.setRowsHidden({ rows: new Set(), series: new Set(["steps"]) });
        ctrl.goToRow("H1", 1, narrowing, { kind: "row", key: rowKeyOf(s20), selectEvents: ['(key="WO-2", kind="press")'] });
        const snap = ctrl.getSnapshot();
        expect(snap.scroll.targetKey).toBe(rowKeyOf(h1));
        expect(snap.store.ui.elements).toEqual(['(key="WO-2", kind="press")']);
        expect(ctrl.folds().through.size).toBe(0);

        // Missing match target also cleans up probes and lands on H1.
        ctrl.goToRow("H1", 1, narrowing, { kind: "match", match: () => undefined });
        expect(ctrl.getSnapshot().scroll.targetKey).toBe(rowKeyOf(h1));
        expect(ctrl.folds().through.size).toBe(0);
    });

    test("leaveRow cancels a waiting goToRow target before its narrowing arrives", () => {
        const { ctrl, p20 } = makeNestedLazyGoTo("{}");
        ctrl.goToRow("H1", 1, "{other}", { kind: "row", key: rowKeyOf(p20) });
        expect(ctrl.getSnapshot().scroll.targetKey).toBeUndefined();
        ctrl.leaveRow();
        expect(ctrl.folds().through.size).toBe(0);
    });

    test("BFS probe skips leaf/chart rows so >64 leaves do not exhaust PROBE_CAP and still reaches deep target (#1904)", () => {
        const h1 = entry("halls", "H1");
        const l1 = entry("lines", "H1", "L1");
        const l2 = entry("lines", "H1", "L2");
        const p20 = entry("presses", "H1", "L2", "P20");
        const h1Row = { ...planRow("H1", group(), undefined, "halls"), id: h1, collapsed: true } as unknown as PlanWireRow;
        const l1Row = { ...planRow("Line 1", group(), undefined, "lines"), id: l1, parent: some(h1), collapsed: true } as unknown as PlanWireRow;
        const l2Row = { ...planRow("Line 2", group(), undefined, "lines"), id: l2, parent: some(h1), collapsed: true } as unknown as PlanWireRow;
        // 70 leaf chart rows sitting directly under H1 (series `metrics` has no nested child levels in `beneath`).
        const leafRows: PlanWireRow[] = Array.from({ length: 70 }, (_, i) => ({
            ...planRow(`Metric ${i}`, span(), undefined, "metrics"),
            id: entry("metrics", "H1", `M${i}`),
            parent: some(h1),
        }) as unknown as PlanWireRow);
        const p20Row = { ...planRow("P20", span(), undefined, "presses"), id: p20, parent: some(l2) } as unknown as PlanWireRow;

        let ctrl!: ReturnType<typeof createPlanController>;
        const isOpen = (key: string, path: string) => {
            const f = ctrl.folds();
            return f.overrides.get(key) === false || f.through.has(path);
        };
        const src = {
            id: "lazy-probe-leaves",
            page: () => {
                const out: PlanWireRow[] = [h1Row];
                if (isOpen(rowKeyOf(h1), '["H1"]')) {
                    out.push(...leafRows, l1Row, l2Row);
                    if (isOpen(rowKeyOf(l2), '["H1", "L2"]')) out.push(p20Row);
                }
                return some({ rows: [{ fixed: false, parent: none, charts: none, rows: out }], entries: [] });
            },
            total: () => some(1n),
            seek: none,
            revision: () => some(`r-${ctrl.folds().version}`),
            query: () => "{}",
            refresh: () => null,
        };
        const seam = some({
            lazy: some({
                levels: () => [
                    new Map([["lines", { under: "halls", whole: false, pins: false }], ["metrics", { under: "halls", whole: false, pins: false }]]),
                    new Map([["presses", { under: "lines", whole: false, pins: false }]]),
                ],
            }),
        });
        ctrl = createPlanController({ grain: "resource", collapsed: [] });
        const v = root([], { rows: variant("live", src), windowEntries: 1n, nested: seam });
        ctrl.setValue(v, v);
        ctrl.goToRow("H1", 0, "{}", {
            kind: "match",
            match: (rows) => rows.find((r) => r.id.type === "entry" && r.id.value.path.at(-1) === "P20"),
        });
        expect(ctrl.getSnapshot().scroll.targetKey).toBe(rowKeyOf(p20));
        expect(ctrl.getSnapshot().store.ui.collapsed.has(rowKeyOf(h1))).toBe(false);
        expect(ctrl.getSnapshot().store.ui.collapsed.has(rowKeyOf(l2))).toBe(false);
        expect(ctrl.folds().through.size).toBe(0);
    });

    test("async lazy probe pauses while refold window is pending, resumes on landing, and cleans up on narrowing change (#1904)", () => {
        const h1 = entry("halls", "H1");
        const l2 = entry("lines", "H1", "L2");
        const p20 = entry("presses", "H1", "L2", "P20");
        const h1Row = { ...planRow("H1", group(), undefined, "halls"), id: h1, collapsed: true } as unknown as PlanWireRow;
        const l2Row = { ...planRow("Line 2", group(), undefined, "lines"), id: l2, parent: some(h1), collapsed: true } as unknown as PlanWireRow;
        const p20Row = { ...planRow("P20", span(), undefined, "presses"), id: p20, parent: some(l2) } as unknown as PlanWireRow;

        let ctrl!: ReturnType<typeof createPlanController>;
        let pending = false;
        let queryText = "{}";
        const isOpen = (key: string, path: string) => {
            const f = ctrl.folds();
            return f.overrides.get(key) === false || f.through.has(path);
        };
        const src = {
            id: "lazy-async-probe",
            page: () => {
                if (pending) return none;
                const out: PlanWireRow[] = [h1Row];
                if (isOpen(rowKeyOf(h1), '["H1"]')) {
                    out.push(l2Row);
                    if (isOpen(rowKeyOf(l2), '["H1", "L2"]')) out.push(p20Row);
                }
                return some({ rows: [{ fixed: false, parent: none, charts: none, rows: out }], entries: [] });
            },
            total: () => some(1n),
            seek: none,
            revision: () => some(`r-${ctrl.folds().version}-${queryText}`),
            query: () => queryText,
            refresh: () => null,
        };
        const seam = some({
            lazy: some({
                levels: () => [
                    new Map([["lines", { under: "halls", whole: false, pins: false }]]),
                    new Map([["presses", { under: "lines", whole: false, pins: false }]]),
                ],
            }),
        });
        ctrl = createPlanController({ grain: "resource", collapsed: [] });
        const v = root([], { rows: variant("live", src), windowEntries: 1n, nested: seam });
        ctrl.setValue(v, v);
        // Make subsequent refold reads async (pending) before triggering goToRow.
        pending = true;
        ctrl.goToRow("H1", 0, "{}", {
            kind: "match",
            match: (rows) => rows.find((r) => r.id.type === "entry" && r.id.value.path.at(-1) === "P20"),
        });
        // Probe paused while window is pending; H1 probe key is held in `through`.
        expect(ctrl.getSnapshot().scroll.targetKey).toBeUndefined();
        expect(ctrl.folds().through.has('["H1"]')).toBe(true);
        // Window lands -> probe resumes, probes L2, lands P20, opens H1 & L2, and clears all probes!
        pending = false;
        ctrl.refreshSource();
        expect(ctrl.getSnapshot().scroll.targetKey).toBe(rowKeyOf(p20));
        expect(ctrl.getSnapshot().store.ui.collapsed.has(rowKeyOf(h1))).toBe(false);
        expect(ctrl.getSnapshot().store.ui.collapsed.has(rowKeyOf(l2))).toBe(false);
        expect(ctrl.folds().through.size).toBe(0);

        // Now verify stale narrowing change mid-flight cancels the search target and cleans up `through`.
        ctrl.setGroupsCollapsed(true);
        pending = true;
        ctrl.goToRow("H1", 0, "{}", {
            kind: "match",
            match: (rows) => rows.find((r) => r.id.type === "entry" && r.id.value.path.at(-1) === "P20"),
        });
        expect(ctrl.folds().through.has('["H1"]')).toBe(true);
        queryText = "{changed}";
        pending = false;
        ctrl.refreshSource();
        expect(ctrl.folds().through.size).toBe(0);
    });

    test("absent entry never binds selectEvents to an unrelated neighbouring entry, and selectEvents(fromSearch=true) routes through scroll.searchSeq (#1904)", () => {
        const { ctrl, h0, narrowing } = makeNestedLazyGoTo();
        // Ask for missing entry "H_MISSING" at index 0 (where H0 lives): must NOT bind selectEvents to H0!
        ctrl.goToRow("H_MISSING", 0, narrowing, {
            kind: "row",
            key: rowKeyOf(entry("steps", "H_MISSING", "L1", "P1", "Print")),
            selectEvents: ['(key="WO-ORPHAN", kind="press")'],
        });
        const snap = ctrl.getSnapshot();
        expect(snap.scroll.targetKey).not.toBe(rowKeyOf(h0));
        expect(snap.store.ui.elements).toEqual(['(key="WO-ORPHAN", kind="press")']);
        expect(snap.store.ui.selected).toBeNull();
        expect(ctrl.folds().through.size).toBe(0);

        // Inline Plan `selectEvents(keys, row, true)` preserves scroll.targetKey across refresh until leaveRow().
        const r1 = entry("press", "P1");
        const inlineRow = { ...planRow("P1", span(), undefined, "press"), id: r1 } as unknown as PlanWireRow;
        const inlineCtrl = createPlanController({ grain: "resource", collapsed: [] });
        const iv = root([inlineRow]);
        inlineCtrl.setValue(iv, iv);
        inlineCtrl.selectEvents(['(key="E1", kind="press")'], rowKeyOf(r1), true);
        expect(inlineCtrl.getSnapshot().scroll).toMatchObject({ owner: "search", targetKey: rowKeyOf(r1), searchSeq: 1 });
        expect(inlineCtrl.getSnapshot().store.ui.elements).toEqual(['(key="E1", kind="press")']);
        inlineCtrl.leaveRow();
        expect(inlineCtrl.getSnapshot().scroll.targetKey).toBeUndefined();
    });
});
