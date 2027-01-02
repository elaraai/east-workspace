/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The stock a board's resources keep (#2093, #2094), worked out by e3-ui's own
 * arithmetic (`Allocation.stock`) — the functions the app's fit runs — over
 * the bookings as drafted: each allocation a move, at the time it lands or is
 * drawn. A resource's view over a stretch of time is what it has as the
 * stretch opens, every move with what is there before and after it, a figure
 * for each bin, and its first trouble.
 *
 * A view is kept while its resource's moves, its count, its most and the bins
 * are the same, so an edit works out again only the resources it touches.
 *
 * @packageDocumentation
 */

import { ArrayType, East, compareFor, equalFor, type ValueTypeOf } from "@elaraai/east";
import {
    AllocationIntervalType, AllocationMoveType, AllocationStockType, allocationCourse, allocationFigures, allocationOpening, type AllocationStepType,
} from "@elaraai/e3-ui/internal";
import type { Range } from "../shared/schedule/window.js";
import { compareDate, compareFloat, compareString, type Booking, type KindPart } from "./model.js";

/** What a resource was last counted at, and when. */
export type Stock = ValueTypeOf<typeof AllocationStockType>;
/** One allocation as stock moving. */
export type StockMove = ValueTypeOf<typeof AllocationMoveType>;
/** A move, with what its resource has before and after it. */
export type StockStep = ValueTypeOf<typeof AllocationStepType>;

/** When an allocation lands, or is drawn: its own landing, else its booking's start, which another session may have moved past it. */
export function landsOn({ at, lands }: Pick<Booking, "at" | "lands">, resource: string): Date {
    const own = lands.get(resource);
    return own !== undefined && compareDate(own, at) > 0 ? own : at;
}

/**
 * A kind's bookings as moves: one for each allocation, at its landing, else at its booking's start.
 *
 * @param kind - The booking kind: its slot, and whether its allocations land or are drawn
 * @param bookings - Its bookings as drafted, by key
 * @param label - What a booking is called: its request's code
 * @returns The moves, in the bookings' order; none for an allocation of nothing
 */
export function movesOf(kind: Pick<KindPart["booking"], "kind" | "flow">, bookings: Iterable<readonly [string, Booking]>, label: (booking: Booking, id: string) => string): StockMove[] {
    const moves: StockMove[] = [];
    for (const [id, booking] of bookings) {
        for (const [resource, quantity] of booking.allocations) {
            if (compareFloat(quantity, 0) === 0) continue;
            moves.push({ resource, at: landsOn(booking, resource), quantity, flow: kind.flow, kind: kind.kind.key, booking: id, label: label(booking, id) });
        }
    }
    return moves;
}

/** A resource's trouble: a draw that finds too little, or more on it than its most. */
export interface StockIssue {
    readonly type: "short" | "over";
    readonly at: Date;
    /** How much too little, or too much. */
    readonly by: number;
    /** The move it comes with; `undefined` for more than the most as the stretch opens. */
    readonly move: StockMove | undefined;
}

/** One resource's stock over a stretch of time. */
export interface StockView {
    /** What it has as the stretch opens. */
    readonly opening: number;
    readonly steps: readonly StockStep[];
    /** A figure for each bin: the most it has in it. */
    readonly figures: readonly number[];
    /** The bin the first landing is in, where the bar turns from what was there to what lands; -1 with none. */
    readonly landsAt: number;
    /** What it has as the stretch ends. */
    readonly left: number;
    /** The first trouble; `undefined` with none. */
    readonly issue: StockIssue | undefined;
}

/** What one view is worked out from. */
export interface StockViewArgs {
    readonly stock: Stock;
    /** The most the resource takes. */
    readonly max: number;
    /** Every move on it between its count and the stretch, those of the stretch among them. */
    readonly moves: readonly StockMove[];
    /** The stretch, in whole bins: at least one, each starting where the one before it ends. */
    readonly bins: readonly Range[];
}

/** e3-ui's arithmetic, compiled the first time a board keeps stock, never as the package loads. */
let compiled: {
    readonly opening: (stock: Stock, moves: readonly StockMove[], at: Date) => number;
    readonly course: (opening: number, moves: readonly StockMove[], from: Date, to: Date) => { readonly opening: number; readonly steps: readonly StockStep[] };
    readonly figures: (course: { readonly opening: number; readonly steps: readonly StockStep[] }, bins: readonly Range[]) => readonly number[];
} | undefined;
const arithmetic = (): NonNullable<typeof compiled> => compiled ??= {
    opening: East.compile(allocationOpening, []) as unknown as NonNullable<typeof compiled>["opening"],
    course: East.compile(allocationCourse, []) as unknown as NonNullable<typeof compiled>["course"],
    figures: East.compile(allocationFigures, []) as unknown as NonNullable<typeof compiled>["figures"],
};

/** The bin of a run of bins an instant is in; -1 outside them. */
export function binAt(bins: readonly Range[], at: Date): number {
    if (bins.length === 0 || compareDate(at, bins[0]!.from) < 0) return -1;
    let low = 0, high = bins.length - 1;
    while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if (compareDate(at, bins[mid]!.to) < 0) high = mid; else low = mid + 1;
    }
    return compareDate(at, bins[low]!.to) < 0 ? low : -1;
}

/**
 * One resource's stock over a stretch of time (see {@link StockView}).
 *
 * @param args - Its count, its most, its moves and the stretch's bins
 * @returns The view
 */
export function stockView({ stock, max, moves, bins }: StockViewArgs): StockView {
    const { opening: openingOf, course: courseOf, figures: figuresOf } = arithmetic();
    const from = bins[0]!.from, to = bins[bins.length - 1]!.to;
    const opening = openingOf(stock, moves, from), course = courseOf(opening, moves, from, to);
    const landing = course.steps.find(({ move }) => move.flow.type === "in");
    const trouble = compareFloat(opening, max) > 0 ? undefined : course.steps.find(({ move, after }) => move.flow.type === "out" ? compareFloat(after, 0) < 0 : compareFloat(after, max) > 0);
    const issue = compareFloat(opening, max) > 0 ? { type: "over" as const, at: from, by: opening - max, move: undefined }
        : trouble === undefined ? undefined
            : trouble.move.flow.type === "out" ? { type: "short" as const, at: trouble.move.at, by: -trouble.after, move: trouble.move }
                : { type: "over" as const, at: trouble.move.at, by: trouble.after - max, move: trouble.move };
    return {
        opening, steps: course.steps, figures: figuresOf(course, bins), landsAt: landing === undefined ? -1 : binAt(bins, landing.move.at),
        left: course.steps[course.steps.length - 1]?.after ?? opening, issue,
    };
}

const sameMoves = equalFor(ArrayType(AllocationMoveType));
const sameBins = equalFor(ArrayType(AllocationIntervalType));
const sameStock = equalFor(AllocationStockType);
const compareFlow = compareFor(AllocationMoveType.fields.flow);

/** The views worked out last, by resource, each with what it was worked out from. */
export type StockViews = ReadonlyMap<string, { readonly args: StockViewArgs; readonly view: StockView }>;

/** The moves on each resource, in one order whatever order the kinds and their bookings came in. */
export function movesByResource(moves: Iterable<StockMove>): ReadonlyMap<string, StockMove[]> {
    const by = new Map<string, StockMove[]>();
    for (const move of moves) {
        const on = by.get(move.resource);
        if (on === undefined) by.set(move.resource, [move]); else on.push(move);
    }
    for (const on of by.values()) on.sort((a, b) => compareDate(a.at, b.at) || compareFlow(a.flow, b.flow) || compareString(a.kind, b.kind) || compareString(a.booking, b.booking));
    return by;
}

const NO_MOVES: readonly StockMove[] = [];

/**
 * Every resource's stock over a stretch of time, a view kept where nothing it is worked out from has changed.
 *
 * @param resources - The resources, each with its most
 * @param stocks - Each one's last count, by its key; one with none keeps no stock, and has no view
 * @param moves - The moves on each ({@link movesByResource})
 * @param bins - The stretch's bins
 * @param was - The views worked out last; the same map again where every view is kept
 * @returns The views, by resource
 */
export function stockViews(resources: readonly { readonly key: string; readonly max: number }[], stocks: ReadonlyMap<string, Stock>, moves: ReadonlyMap<string, readonly StockMove[]>,
    bins: readonly Range[], was: StockViews | undefined): StockViews {
    const out = new Map<string, { readonly args: StockViewArgs; readonly view: StockView }>();
    let same = was !== undefined;
    for (const { key, max } of resources) {
        const stock = stocks.get(key);
        if (stock === undefined || bins.length === 0) continue;
        const args: StockViewArgs = { stock, max, moves: moves.get(key) ?? NO_MOVES, bins }, held = was?.get(key);
        if (held !== undefined && compareFloat(held.args.max, max) === 0 && sameStock(held.args.stock, stock) && (Object.is(held.args.bins, bins) || sameBins([...held.args.bins], [...bins]))
            && sameMoves([...held.args.moves], [...args.moves])) { out.set(key, held); continue; }
        same = false;
        out.set(key, { args, view: stockView(args) });
    }
    return same && was !== undefined && was.size === out.size ? was : out;
}
