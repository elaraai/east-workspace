/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Allocation's examples on e3 itself (#1376, #1372): the kiln yard's
 * module deployed to e3-web (`allocation/allocation`), each test a workspace
 * of its own. The board reads the yard's own records — its bookings a day at a
 * time through the slice's booking source, an interval index over their times, or
 * the smallest board's whole; its days whole, or by key; its bays, its kilns
 * and its loads a window at a time through their indexes, as e3 serves them —
 * and every Save and Publish is a real commit through each record's patch
 * door, a request a record. Another session's edit of a record goes in
 * through its own door (`h.patch`), and a record whose reads fail is a fault
 * at the harness's fetch ({@link AllocationHarness.unavailable}). The yard's
 * fits are the examples' own `e3.function`s, called by name on e3
 * (`shared/func/fit-calls.test-utils.ts`). What a test counts it reads from the
 * request log (`h.requests`).
 *
 * Each test runs alone (#1280, `test-runs.test-utils.ts`): a test file takes
 * `act` from here, never from Testing Library.
 *
 * @packageDocumentation
 */
import { vi } from "vitest";
import { East, none, some, variant, type ExprType, type StringType, type ValueTypeOf } from "@elaraai/east";
import { Reactive, Slice, UIComponentType } from "@elaraai/east-ui/internal";
import { Allocation, Data, Func, Record, Schedule } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/allocation/allocation";
import * as opt from "@elaraai/e3-ui/examples/allocation/optimise";
import type { E3Dataset } from "../e3-web.test-utils.js";
import { e3Harness, type E3Harness, type Example } from "../e3-web-mount.test-utils.js";
import { fitCalls, type FitCalls } from "../shared/func/fit-calls.test-utils.js";
import "./index.js";
export { act, programOf, settle, slot, width, type Example, type MountOptions } from "../e3-web-mount.test-utils.js";
// A new booking's key, as a test offers it (B15).
export { offering } from "../shared/schedule/keys.test-utils.js";
/** The mock's plan day, Tue 11 May 2027; Tue 4 is published, Wed 12 holds split loads, Thu 13 has no row. */
export const TUE = new Date("2027-05-11T00:00:00Z");
export const TUE_4 = new Date("2027-05-04T00:00:00Z");
export const WED = new Date("2027-05-12T00:00:00Z");
export const THU = new Date("2027-05-13T00:00:00Z");

/** A row of the yard's bookings: the board's roles and the yard's own fields. */
type KilnBookingType = typeof ex.kilnBookings.type.value;
/** One of the yard's bookings, as its record holds it: the board's roles and the yard's own fields. */
export type KilnBooking = ValueTypeOf<KilnBookingType>;
/**
 * A question to the yard's fit — the day, what is asked and the page's scope, and no row (east-workspace#1624) — and its
 * answer, over the yard's bookings, keyed by String.
 */
const FIT_REQUEST = Allocation.Types.FitRequest(), FIT_RESULT = Allocation.Types.FitResult();
/** A question to the yard's fit, and its answer, decoded. */
export type FitRequest = ValueTypeOf<typeof FIT_REQUEST>;
export type FitResult = ValueTypeOf<typeof FIT_RESULT>;

/** The Allocation's harness: e3 with the kiln yard's module deployed, the fits its board asks, and a record's reads made to fail. */
export interface AllocationHarness extends E3Harness {
    /** The yard's fits, as the board asks them: `yard_fit`, or `yard_bulk_fit`, by name. */
    readonly fits: FitCalls<FitRequest, FitResult>;
    /**
     * Fails every read of a record from now — its pages and its key searches,
     * and its reads of rows by key and of runs (#1351), through any of its
     * indexes — as e3 answers one it cannot serve (`500`, `internal`), until
     * the returned function stops it.
     *
     * @param record - The record
     * @returns What stops it
     */
    unavailable(record: E3Dataset): () => void;
}

/**
 * The kiln yard's records on e3: the module's package deployed once for the
 * file, a workspace of its own for each test.
 *
 * @returns The harness
 */
export function allocationHarness(): AllocationHarness {
    const h = e3Harness({ "allocation/allocation": ex }, { main: "data-allocation-main" });
    return Object.assign(h, {
        fits: fitCalls(h, { request: FIT_REQUEST, result: FIT_RESULT }),
        unavailable(record: E3Dataset) {
            const dataset = record.path.map((step) => step.value).join(".");
            const reads = new Set(["page", "find", "rows", "runs"]);
            return h.e3.fail((request) => reads.has(request.kind) && request.dataset === dataset,
                { status: 500, type: "internal", message: `${dataset} is unavailable` });
        },
    });
}

/**
 * The kiln yard's board as `allocationKilnYard` mounts it — its bookings read a
 * day at a time through the slice's booking source, its days, its bays, kilns and
 * loads, the yard's fit, the library and the inspector — over the records a
 * test needs: the yard's own, or its locked bookings or its locked days, whose
 * door refuses every change. Given `ready`, the yard's check on a draft holds
 * Save while a booking's measured grade is empty (#1525); given `failingValues`,
 * the yard's values for a reservation fail as they run (#1526); given `most`
 * or `least`, a hint holds a booking's m³, its quantity, to at most or at least
 * that many (#1585). Given `weeks`, it publishes the yard's weeks in place of
 * its days (#1550), each row keyed by its week's first day, the week starting
 * on the day named. Given `halls`, it is the page for those kiln groups
 * (#1621): its kilns a source of the slice scoped to them, through their index
 * by group — every kiln still read whole, for the fits and the loads. Given
 * `rowKey`, each booking is keyed by the key its row builds (east-workspace#1709);
 * given `optimise`, the yard's optimiser is behind the Elara eye
 * (`allocation/optimise`, which the file deploys).
 *
 * @param options - Which of its records is locked, if either, whether the yard checks a draft, whether its values fail, the most and the least a booking holds, where its weeks start when it publishes weeks, the kiln groups its page is for, the key a booking's row builds, and whether it has the yard's optimiser
 * @returns The example
 */
export function kilnYard(options: {
    readonly locked?: "bookings" | "days"; readonly ready?: boolean; readonly failingValues?: boolean; readonly most?: number; readonly least?: number;
    readonly weeks?: "monday" | "sunday"; readonly halls?: readonly string[];
    readonly rowKey?: (booking: ExprType<KilnBookingType>) => ExprType<StringType>; readonly optimise?: boolean;
} = {}): Example {
    const lockedBookings = options.locked === "bookings", lockedDays = options.locked === "days", weeks = options.weeks, halls = options.halls;
    const keyed = options.rowKey === undefined ? {} : { rowKey: options.rowKey };
    // The yard's hint on a booking's quantity: at most `most` m³, at least `least`.
    const bounded = options.most === undefined && options.least === undefined ? {} : { fields: { m3: Schedule.field.number({
        label: "Volume", ...(options.most === undefined ? {} : { max: options.most }), ...(options.least === undefined ? {} : { min: options.least }),
    }) } };
    // The yard's check on a draft: a booking's measured grade, which Save waits for.
    const check = options.ready !== true ? {} : {
        ready: (booking: ExprType<KilnBookingType>) => East.equal(booking.gradeMeasured, "").ifElse(
            () => variant("incomplete", [{ field: "gradeMeasured", message: "Measure the grade" }]),
            () => variant("ready", null)),
    };
    // The yard's values for a reservation, failing as they run: its spec read where a reservation holds none.
    const failing = options.failingValues !== true ? {} : {
        values: (r: ExprType<typeof Allocation.Types.NewBooking>) => ({
            specBooked: r.kind.unwrap("some"), specMeasured: "", gradeBooked: "", gradeMeasured: "", instruction: none,
        }),
    };
    return { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        // The bookings a test needs, the yard's own or its locked ones, each read a day at a time through its interval index.
        const bookings = $.let(lockedBookings ? Record.bind(ex.kilnLockedBookings, ["patch"]) : Record.bind(ex.kilnBookings, ["patch"]));
        const entries = $.let(lockedBookings ? Data.bindPaged(ex.kilnLockedBookings) : Data.bindPaged(ex.kilnBookings));
        const days = $.let(weeks !== undefined ? Record.bind(ex.yardWeeks, ["patch"]) : lockedDays ? Record.bind(ex.yardLockedDays, ["patch"]) : Record.bind(ex.yardDays, ["patch"]));
        const yard = $.let(Data.bind(ex.kilns));
        const loads = $.let(Data.bind(ex.requests));
        const bays = $.let(Data.bind(ex.yardBays));
        // The day's bookings through the slice's booking source: their interval index, its range the board's own navigation. A page
        // for some halls holds its kilns to them, a source of the slice scoped through the kilns' index by group.
        const slice = $.let(lockedBookings
            ? Slice.bindRecords("test.kilnYard", { booking: { source: Data.bindPaged(ex.kilnLockedBookings, { indexes: ["kiln_locked_bookings_by_time"] }), range: "at" } })
            : halls !== undefined
                ? Slice.bindRecords("test.kilnYard", {
                    booking: { source: Data.bindPaged(ex.kilnBookings, { indexes: ["kiln_bookings_by_time"] }), range: "at" },
                    kilns: { source: Data.bindPaged(ex.kilns, { indexes: ["kilns_by_group", "kilns_by_group_max"] }), scope: { group: [...halls] } },
                })
                : Slice.bindRecords("test.kilnYard", { booking: { source: Data.bindPaged(ex.kilnBookings, { indexes: ["kiln_bookings_by_time"] }), range: "at" } }));
        // The yard's fit over the bookings the board edits: the locked bookings' own, which reads them through their index.
        const fit = $.let(lockedBookings ? Func.bind(ex.yardLockedFit) : Func.bind(ex.yardFit));
        const optimise = options.optimise === true ? $.let(Func.bind(opt.yardOptimise)) : undefined;
        return Allocation({
            id: "kilnYard", title: "Kiln loading", fit, slice: { slice }, inspector: true, ...(optimise === undefined ? {} : { optimise }),
            library: [Allocation.library.requests(), Allocation.library.resources()], view: { layout: "timeline", date: TUE },
            events: { booking: Schedule.events(bookings, {
                name: "Booking", icon: "box", entries,
                at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
                ...check,
                ...failing,
                ...bounded,
                ...keyed,
            }) },
            resources: {
                bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
                kilns: Schedule.resources(yard.read(), { name: "Kilns", icon: "fire", label: k => k.name, group: k => k.group,
                    min: k => k.min, max: k => k.max, hold: k => variant("days", k.days), jobs: k => k.charges }),
            },
            requests: Allocation.requests(loads.read(), {
                label: l => l.code, quantity: l => l.m3, hold: l => variant("days", l.dryingDays), kind: l => some(l.spec),
                values: l => ({ specBooked: l.spec, specMeasured: l.spec, gradeBooked: l.grade.substring(0n, 1n), gradeMeasured: l.grade, instruction: l.instruction }),
            }),
            periods: Schedule.periods(days, { every: weeks === undefined ? "day" : "week", status: { field: "state", draft: "draft", published: "issued" } }),
            ...(weeks === undefined ? {} : { week: { start: weeks } }),
        });
    }))) };
}

/**
 * The smallest board over the yard's own bookings, as the drag and Timeline tests
 * mount it: the bookings read whole, each one's spec its kind; the bays, the
 * kilns and the loads, which book with their values and no kind of their own;
 * the yard's fit; no library, no inspector and no days.
 *
 * @returns The example
 */
export function smallestYard(): Example {
    return { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const bookings = $.let(Record.bind(ex.kilnBookings, ["patch"]));
        const yard = $.let(Data.bind(ex.kilns));
        const loads = $.let(Data.bind(ex.requests));
        const bays = $.let(Data.bind(ex.yardBays));
        const fit = $.let(Func.bind(ex.yardFit));
        return Allocation({
            id: "smallestYard", fit, view: { date: TUE },
            events: { booking: Schedule.events(bookings, {
                name: "Booking", icon: "box",
                at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
            }) },
            resources: {
                bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
                kilns: Schedule.resources(yard.read(), { name: "Kilns", icon: "fire", label: k => k.name, min: k => k.min, max: k => k.max, jobs: k => k.charges }),
            },
            requests: Allocation.requests(loads.read(), {
                label: l => l.code, quantity: l => l.m3, hold: l => variant("days", l.dryingDays),
                values: l => ({ specBooked: l.spec, specMeasured: l.spec, gradeBooked: l.grade.substring(0n, 1n), gradeMeasured: l.grade, instruction: l.instruction }),
            }),
        });
    }))) };
}

/**
 * The board's three boxes the links run between, as a browser lays them out —
 * jsdom lays out nothing: the board at the window's corner, 1200 × 700, so the
 * links' layer, under its 48px head, is the window's px less 48 down; the lane
 * grid from 10, 336 wide; the channel to 395, the rows' leading edge.
 */
export function stubLinkGeometry() {
    const spy = vi.mocked(Element.prototype.getBoundingClientRect);
    const base = spy.getMockImplementation()!;
    spy.mockImplementation(function (this: Element) {
        const box = (left: number, width: number, height: number) => ({ x: left, y: 0, top: 0, left, right: left + width, bottom: height, width, height, toJSON() {} });
        if (this.hasAttribute("data-allocation-timeline")) return box(0, 1200, 700);
        if (this.hasAttribute("data-allocation-grid")) return box(10, 336, 1116);
        if (this.hasAttribute("data-allocation-channel")) return box(347, 48, 700);
        return base.call(this);
    });
}
