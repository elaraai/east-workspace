/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What each panel of a board draws, as rows and places (#2093, #2094), pure:
 * the lanes of a panel that books — a row a bin, a card its booking's whole
 * bins, or a batch's rows where bookings have no end — and the rows of a
 * panel that holds, an open one's moves under it, with its bar's stretches
 * over the bins. The renderer places each part by these; its sizes are the
 * `allocationBuilder` recipe's.
 *
 * @packageDocumentation
 */

import { StringType, equalFor } from "@elaraai/east";
import type { Range } from "../shared/schedule/window.js";
import { binsOf, dayBins } from "./lane-time.js";
import { compareDate, compareFloat, compareString, type Booking } from "./model.js";
import { binAt, type StockStep, type StockView } from "./stock.js";

const sameKey = equalFor(StringType);

/** One lane of a panel, and how far its bins are offset, in milliseconds. */
export interface LaneAt { readonly key: string; readonly offset: number }

/** One bin of a panel's day across its lanes: its rows — one, or as many as its largest batch. */
export interface PanelBand { readonly row: number; readonly span: number; /** When it starts, in a lane with no offset. */ readonly at: Date }

/** One booking's card: its lane, the row it starts at, and the bins it takes. */
export interface PanelCard { readonly id: string; readonly booking: Booking; readonly lane: number; readonly row: number; readonly bins: number }

/** Where a booking a run of the app's optimiser moved or removed stood (#1409): its ghost, by its place among those given, over the bins it had. */
export interface PanelGhost { readonly ghost: number; readonly lane: number; readonly row: number; readonly bins: number }

/** A panel's lanes on the plan day. */
export interface PanelLanes {
    readonly rows: number;
    readonly bands: readonly PanelBand[];
    readonly cards: readonly PanelCard[];
    /** The ghosts that have a lane here; given none, there are none. */
    readonly ghosts?: readonly PanelGhost[];
    /** Each lane's bookings of a request, and their quantity, whatever the narrowing hides. */
    readonly heads: readonly { readonly bookings: number; readonly quantity: number }[];
    /** Whether a lane's bin has no booking, by the lane and the band. */
    readonly free: (lane: number, band: number) => boolean;
}

/** What {@link panelLanes} is worked out from. */
export interface PanelLanesArgs {
    /** The plan day, at UTC midnight. */
    readonly day: Date;
    readonly hours: { readonly from: number; readonly to: number };
    /** A bin's length, in milliseconds. */
    readonly bin: number;
    /** Whether the bookings have an end: a lane takes one at a time, over whole bins. */
    readonly span: boolean;
    /** The lanes that show, in order. */
    readonly lanes: readonly LaneAt[];
    /** The plan day's bookings, by key. */
    readonly bookings: ReadonlyMap<string, Booking>;
    /** Whether a booking's card shows. */
    readonly shows: (booking: Booking) => boolean;
    /** Where the bookings a run of the app's optimiser moved or removed that day stood, for its highlight. */
    readonly ghosts?: readonly Pick<Booking, "lane" | "at" | "end">[] | undefined;
}

/**
 * A panel's lanes on the plan day: its hours in whole bins, stretched for a booking outside them; a card a booking, in the
 * bin that holds its start.
 *
 * A ghost stands where its booking stood: over its bins, where bookings have an end — a card there now is over it — and
 * where they have none, a row of its own after the bin's cards, the bin grown for it.
 *
 * @param args - The day, the panel's hours and bin, its lanes and their bookings
 * @returns The rows, the cards and each lane's figures
 */
export function panelLanes({ day, hours, bin, span, lanes, bookings, shows, ghosts = [] }: PanelLanesArgs): PanelLanes {
    const index = new Map(lanes.map(({ key }, i) => [key, i] as const));
    const placed = [...bookings].flatMap(([id, booking]) => {
        const lane = index.get(booking.lane);
        return lane === undefined ? [] : [{ id, booking, lane, since: booking.at.getTime() - lanes[lane]!.offset }];
    }).sort((x, y) => x.since - y.since || compareString(x.id, y.id));
    const stood = ghosts.flatMap((booking, ghost) => {
        const lane = index.get(booking.lane);
        return lane === undefined ? [] : [{ ghost, booking, lane, since: booking.at.getTime() - lanes[lane]!.offset }];
    });
    // A lane's bins are offset: a booking is in the bin that holds its start there.
    const { from, count } = dayBins(day, hours, bin, [...placed, ...stood].map(({ booking, since }) => ({ at: new Date(since), end: booking.end.type === "some"
        ? { ...booking.end, value: new Date(since + booking.end.value.getTime() - booking.at.getTime()) } : booking.end })));
    const first = (since: number) => Math.floor((since - from.getTime()) / bin);
    const taken = lanes.map(() => new Set<number>()), heads = lanes.map(() => ({ bookings: 0, quantity: 0 }));
    const batches = lanes.map(() => new Map<number, number>());
    for (const { booking, lane, since } of placed) {
        for (let k = 0; k < binsOf(booking, bin); k++) taken[lane]!.add(first(since) + k);
        if (booking.request.type === "some") { heads[lane]!.bookings++; heads[lane]!.quantity += booking.quantity; }
        if (!span && shows(booking)) batches[lane]!.set(first(since), (batches[lane]!.get(first(since)) ?? 0) + 1);
    }
    if (!span) for (const { lane, since } of stood) batches[lane]!.set(first(since), (batches[lane]!.get(first(since)) ?? 0) + 1);
    const bands: PanelBand[] = [];
    let row = 0;
    for (let k = 0; k < count; k++) {
        const rows = Math.max(1, ...batches.map(batch => batch.get(k) ?? 0));
        bands.push({ row, span: rows, at: new Date(from.getTime() + k * bin) });
        row += rows;
    }
    const drawn = lanes.map(() => new Map<number, number>()), cards: PanelCard[] = [];
    for (const { id, booking, lane, since } of placed) {
        const at = first(since), band = bands[at];
        if (band === undefined || !shows(booking)) continue;
        const place = span ? 0 : drawn[lane]!.get(at) ?? 0;
        drawn[lane]!.set(at, place + 1);
        cards.push({ id, booking, lane, row: band.row + place, bins: span ? Math.min(binsOf(booking, bin), count - at) : 1 });
    }
    // The ghosts of a bin after its cards, in the order given.
    const left = stood.flatMap(({ ghost, booking, lane, since }): PanelGhost[] => {
        const at = first(since), band = bands[at];
        if (band === undefined) return [];
        const place = span ? 0 : drawn[lane]!.get(at) ?? 0;
        drawn[lane]!.set(at, place + 1);
        return [{ ghost, lane, row: band.row + place, bins: span ? Math.min(binsOf(booking, bin), count - at) : 1 }];
    });
    return { rows: row, bands, cards, ...(ghosts.length === 0 ? {} : { ghosts: left }), heads, free: (lane, band) => taken[lane]?.has(band) !== true };
}

/** One 36px row of a panel that holds: a resource, or, of an open one, what was there and each move on it. */
export type HolderRow =
    | { readonly type: "resource"; readonly key: string }
    | { readonly type: "before"; readonly key: string; readonly last: boolean }
    | { readonly type: "move"; readonly key: string; readonly step: StockStep; readonly last: boolean };

/** A panel that holds' rows, and where each resource's and each move's is. */
export interface HolderRows {
    readonly rows: readonly HolderRow[];
    /** A resource's row, by its key; `undefined` for one that is not shown. */
    readonly row: (key: string) => number | undefined;
    /** A booking's own row under an open resource; `undefined` where the resource is closed, or it has none in the period. */
    readonly move: (key: string, kind: string, booking: string) => number | undefined;
}

/**
 * The rows of a panel that holds: the resources that show, in their order, an open one's moves in the period under it.
 *
 * @param keys - The resources that show, in order
 * @param open - Whether a resource's row is open
 * @param view - A resource's stock over the period
 * @returns The rows
 */
export function holderRows(keys: readonly string[], open: (key: string) => boolean, view: (key: string) => StockView | undefined): HolderRows {
    const rows: HolderRow[] = [], at = new Map<string, number>();
    for (const key of keys) {
        at.set(key, rows.length);
        rows.push({ type: "resource", key });
        const steps = open(key) ? view(key)?.steps ?? [] : [];
        if (steps.length === 0) continue;
        rows.push({ type: "before", key, last: false });
        steps.forEach((step, i) => rows.push({ type: "move", key, step, last: i === steps.length - 1 }));
    }
    return {
        rows, row: key => at.get(key),
        move: (key, kind, booking) => {
            const from = at.get(key);
            if (from === undefined) return undefined;
            for (let i = from + 1; i < rows.length; i++) {
                const row = rows[i]!;
                if (row.type === "resource") return undefined;
                if (row.type === "move" && sameKey(row.step.move.kind, kind) && sameKey(row.step.move.booking, booking)) return i;
            }
            return undefined;
        },
    };
}

/** A stretch of a bar: whole bins of one look, each with its figure. */
export interface BarStretch { readonly from: number; readonly to: number; readonly look: "prior" | "load"; readonly figures: readonly number[] }

/** The bins of a run that are drawn: those in view, and some either side. */
export interface BinWindow { readonly from: number; readonly to: number }

/**
 * A resource's bar over the bins (§5.6): what was there up to its first landing, what is there from then on; none where it
 * has nothing.
 *
 * @param view - Its stock over the period
 * @param drawn - The bins that are drawn
 * @returns The stretches, in time order
 */
export function barStretches(view: Pick<StockView, "figures" | "landsAt">, drawn: BinWindow): BarStretch[] {
    const out: { from: number; to: number; look: "prior" | "load"; figures: number[] }[] = [];
    for (let i = Math.max(0, drawn.from); i < Math.min(view.figures.length, drawn.to); i++) {
        const figure = view.figures[i]!;
        if (compareFloat(figure, 0) === 0) continue;
        const look = compareFloat(figure, 0) < 0 || (view.landsAt >= 0 && i >= view.landsAt) ? "load" : "prior", last = out[out.length - 1];
        if (last !== undefined && last.to === i && last.look === look) { last.to = i + 1; last.figures.push(figure); } else out.push({ from: i, to: i + 1, look, figures: [figure] });
    }
    return out;
}

/** The bar of one row under an open resource (§5.6): what was there across every bin, what a landing brings from its bin on, what a draw takes in its own. */
export function moveStretch(row: Exclude<HolderRow, { type: "resource" }>, view: StockView, bins: readonly Range[], drawn: BinWindow): BarStretch | undefined {
    const within = (from: number, to: number, look: "prior" | "load", figure: number): BarStretch | undefined => {
        const a = Math.max(from, drawn.from), b = Math.min(to, drawn.to);
        return b <= a || compareFloat(figure, 0) === 0 ? undefined : { from: a, to: b, look, figures: Array.from({ length: b - a }, () => figure) };
    };
    if (row.type === "before") return within(0, bins.length, "prior", view.opening);
    const { move } = row.step, at = binAt(bins, move.at);
    if (at < 0) return undefined;
    return move.flow.type === "in" ? within(at, bins.length, "load", move.quantity) : within(at, at + 1, "prior", -move.quantity);
}

/** The bins a pane shows, and two either side, so a scroll meets bins already drawn. */
export function binsInView(count: number, across: number, room: number, plot: number): BinWindow {
    if (!(plot > 0) || !(room > 0)) return { from: 0, to: count };
    const bin = plot / count;
    return { from: Math.max(0, Math.floor(across / bin) - 2), to: Math.min(count, Math.ceil((across + room) / bin) + 2) };
}

/** The bin a moment is in, or the last one before it: where a row's time falls on a scale that may not reach it. */
export const lastBinBefore = (bins: readonly Range[], at: Date): number => bins.reduce((last, bin, i) => compareDate(bin.from, at) <= 0 ? i : last, -1);
