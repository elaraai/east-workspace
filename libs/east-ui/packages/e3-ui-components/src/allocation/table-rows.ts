/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Table's rows (`Allocation Spec.md` §8, A41–A43), pure: one row per lane
 * slot of the day, and one more per extra booking of a batch, in e3-ui's slot
 * order — time, then lane — in the app's time bands (four by default). A row is its slot's or its
 * booking's, so an allocation never moves it. The narrowing (#1336) hides a row
 * whose lane it hides, whose every resource it hides, or whose booking's request
 * it hides (#1339, `rowHiding`); never reorders one.
 *
 * @packageDocumentation
 */

import { none, type option } from "@elaraai/east";
import { compareDate, compareString, dayKey, parseDay, type Day, type Selection, type Slot } from "./model.js";
import { DEFAULT_NOUNS, counted, lower, type Nouns } from "./nouns.js";

/** What a row holds: nothing, a booking with a request, or a reservation. */
export type TableRowKind = "free" | "booking" | "reserved";

/** One row of the Table. */
export interface TableRow {
    /** Its identity: its booking's, or its free slot's. */
    key: string;
    /** Its lane's key. */
    lane: string;
    /** Its time: its booking's, or its slot's. */
    at: Date;
    /** Its slot's time: what a drop on its request cell names. */
    slotAt: Date;
    /** The booking it shows. */
    booking: string | undefined;
    kind: TableRowKind;
    /** When a free row ends, where it stands for a run of bins (a board of panels, `panel-table-rows.ts`); left out for one slot. */
    until?: Date | undefined;
}

/** One of the time bands: its rows and what they hold. */
export interface TableBand {
    /** Its identity, what its fold is kept by: its hours, `00:00–06:00`. */
    key: string;
    /** Its heading: the app's label, or its hours. */
    label: string;
    rows: TableRow[];
    /** Its bookings with a request, its reservations and its free slots. */
    bookings: number;
    reserved: number;
    free: number;
    /** What its bookings hold. */
    quantity: number;
}

/** A band as the payload gives it: its first hour, and its label. */
export interface BandStart { from: number; label: option<string> }
/** The bands with none given: 00–06 · 06–12 · 12–18 · 18–24. */
export const DEFAULT_BANDS: readonly BandStart[] = [0, 6, 12, 18].map(from => ({ from, label: none }));
const HOUR_MS = 3_600_000;
/** An hour of the day as a band's heading writes it: `07:30`, and `24:00` for midnight at its end. */
const hour = (h: number) => { const minutes = Math.round(h * 60); return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`; };

/**
 * The day's rows: a free slot's one, or one per booking it holds, by time.
 *
 * @param slots - The day's slots, in e3-ui's order
 * @param plan - The day as drafted
 * @returns The rows, in order
 */
export function tableRows(slots: readonly Slot[], plan: Day): TableRow[] {
    return slots.flatMap((slot): TableRow[] => slot.bookings.length === 0
        ? [{ key: `slot:${slot.lane}|${dayKey(slot.at)}`, lane: slot.lane, at: slot.at, slotAt: slot.at, booking: undefined, kind: "free" as const }]
        : slot.bookings.flatMap((id): TableRow[] => {
            const booking = plan.bookings.get(id);
            return booking === undefined ? [] : [{ key: `booking:${id}`, lane: slot.lane, at: booking.at, slotAt: slot.at, booking: id,
                kind: booking.request.type === "none" ? "reserved" as const : "booking" as const }];
        }));
}

/**
 * What a row's key names: its booking, or its free slot's lane and time.
 *
 * @param key - A row's key
 * @returns Its booking, or its slot; `undefined` for no row's key
 */
export function rowOfKey(key: string): { booking: string } | { lane: string; at: Date } | undefined {
    if (key.startsWith("booking:")) return { booking: key.slice("booking:".length) };
    if (!key.startsWith("slot:")) return undefined;
    const rest = key.slice("slot:".length), bar = rest.lastIndexOf("|");
    const at = bar < 0 ? undefined : parseDay(rest.slice(bar + 1));
    return at?.success === true ? { lane: rest.slice(0, bar), at: at.value } : undefined;
}

/**
 * Whether a selection is a row's own (A44): its booking's, or — a free row — its slot's, by the lane and the slot's time,
 * each through East's ordering (#1650): what the Table's row and the narrow layout's card are marked selected by.
 *
 * @param selection - The selection
 * @param row - The row
 * @returns Whether the selection is the row's own
 */
export function ownsRow(selection: Selection, row: TableRow): boolean {
    if (selection.type === "booking") return row.booking !== undefined && compareString(row.booking, selection.id) === 0;
    return selection.type === "slot" && row.kind === "free" && compareString(row.lane, selection.lane) === 0
        && compareDate(row.slotAt, new Date(selection.at)) === 0;
}

/**
 * The rows in their time bands, by their slot's time on the day: each band from
 * its hour to the next band's, the last to midnight.
 *
 * @param rows - The day's rows
 * @param plan - The day as drafted
 * @param day - The plan day
 * @param bands - The bands' first hours, from 0, rising; four by default
 * @returns The bands, each with its counts
 */
export function tableBands(rows: readonly TableRow[], plan: Day, day: Date, bands: readonly BandStart[] = DEFAULT_BANDS): TableBand[] {
    return bands.map((band, i) => {
        // The last ends with its day: a period's bands run on past the first.
        const to = bands[i + 1]?.from ?? 24 * (Math.floor(band.from / 24) + 1);
        const key = `${hour(band.from)}–${hour(to)}`;
        return bandOf(key, band.label.type === "some" ? band.label.value : key,
            rows.filter(r => { const h = (r.slotAt.getTime() - day.getTime()) / HOUR_MS; return h >= band.from && h < to; }), plan);
    });
}

/** A band of rows, with what they hold. */
function bandOf(key: string, label: string, rows: readonly TableRow[], plan: Day): TableBand {
    const bookings = rows.filter(r => r.kind === "booking");
    return {
        key, label, rows: [...rows],
        bookings: bookings.length, reserved: rows.filter(r => r.kind === "reserved").length, free: rows.filter(r => r.kind === "free").length,
        quantity: bookings.reduce((sum, r) => sum + (plan.bookings.get(r.booking!)?.quantity ?? 0), 0),
    };
}

/** Which of the narrowing's sources hide a row: its lane's, its resources', its request's. */
export interface RowHiding {
    readonly lanes: boolean;
    readonly resources: boolean;
    readonly requests: boolean;
}

/**
 * What hides a row under a narrowing (#1336, #1339): its lane, where the
 * narrowing hides it; its booking's request, where it hides that — a reservation,
 * which has no request, it never hides so; and its booking's resources, where the
 * booking has allocations and it hides every one of them — a free row, or a booking not yet
 * allocated, it never hides so. What Search Records says hides a booking it finds
 * is this too (`hidden.ts`, #1398).
 *
 * @param lane - The row's lane
 * @param booking - Its booking's request and the resources it has allocations on; `undefined` for a free row
 * @param lanes - The lanes the narrowing shows; `none`, every one
 * @param resources - The resources it shows; `none`, every one
 * @param requests - The requests it shows; `none`, every one
 * @returns Which sources hide it
 */
export function rowHiding(lane: string, booking: { readonly request: string | undefined; readonly allocations: Iterable<string> } | undefined,
    lanes: option<ReadonlySet<string>>, resources: option<ReadonlySet<string>>, requests: option<ReadonlySet<string>>): RowHiding {
    let allocations = 0, shown = false;
    if (resources.type === "some" && booking !== undefined) for (const key of booking.allocations) { allocations++; shown ||= resources.value.has(key); }
    return {
        lanes: lanes.type === "some" && !lanes.value.has(lane),
        resources: allocations > 0 && !shown,
        requests: requests.type === "some" && booking?.request !== undefined && !requests.value.has(booking.request),
    };
}

/**
 * The rows a narrowing shows (#1336, #1339): those nothing of it hides
 * ({@link rowHiding}) — a row of a shown lane, of a shown request or none —
 * free, or a reservation — that holds no resource (free, or not yet
 * allocated) or has an allocation on a shown resource. Monotone in each set: showing
 * more never hides a row.
 *
 * @param rows - The rows, in order
 * @param plan - The day as drafted
 * @param lanes - The lanes the narrowing shows; `none`, every one
 * @param resources - The resources it shows; `none`, every one
 * @param requests - The requests it shows; `none`, every one
 * @returns The rows it shows, in their order
 */
export function narrowRows(rows: readonly TableRow[], plan: Day, lanes: option<ReadonlySet<string>>, resources: option<ReadonlySet<string>>,
    requests: option<ReadonlySet<string>> = none): TableRow[] {
    return rows.filter(row => {
        const booking = row.booking === undefined ? undefined : plan.bookings.get(row.booking);
        const hides = rowHiding(row.lane, booking === undefined ? undefined : { request: booking.request.type === "some" ? booking.request.value : undefined, allocations: booking.allocations.keys() },
            lanes, resources, requests);
        return !hides.lanes && !hides.resources && !hides.requests;
    });
}

/**
 * The bands as a narrowing shows them: each with its shown rows and what they
 * hold; a band the narrowing empties has no heading.
 *
 * @param bands - The day's bands
 * @param plan - The day as drafted
 * @param lanes - The lanes the narrowing shows; `none`, every one
 * @param resources - The resources it shows; `none`, every one
 * @param requests - The requests it shows; `none`, every one
 * @returns The bands, in order
 */
export function narrowBands(bands: readonly TableBand[], plan: Day, lanes: option<ReadonlySet<string>>, resources: option<ReadonlySet<string>>,
    requests: option<ReadonlySet<string>> = none): TableBand[] {
    if (lanes.type === "none" && resources.type === "none" && requests.type === "none") return [...bands];
    return bands.flatMap(band => {
        const rows = narrowRows(band.rows, plan, lanes, resources, requests);
        return rows.length === 0 && band.rows.length > 0 ? [] : [bandOf(band.key, band.label, rows, plan)];
    });
}

/** A row's status (A43), as its Status cell and its narrow card say it. */
export type RowStatus = "Free" | "Not linked" | "Check" | "Unsaved" | "Reserved" | "Committed";

/**
 * A row's status (A43): what it holds, and whether a resource of it needs a
 * look — `Free`, `Not linked`, `Check` (a resource of it over max or held into
 * its next job), `Unsaved`, `Reserved` or `Committed`.
 *
 * @param kind - What the row holds
 * @param linked - Whether its booking has an allocation on a resource
 * @param check - Whether a resource of it is over max or held into its next job
 * @param draft - Whether its booking is a draft
 * @returns Its status
 */
export function rowStatus(kind: TableRowKind, linked: boolean, check: boolean, draft: boolean): RowStatus {
    return kind === "free" ? "Free" : kind === "booking" && !linked ? "Not linked" : check ? "Check" : draft ? "Unsaved" : kind === "reserved" ? "Reserved" : "Committed";
}

/**
 * A band's line (A42): `7 bookings · 1 reserved · 13 free · 208 m³`, no
 * reservations said when it has none, and `· collapsed` when folded.
 *
 * @param band - The band
 * @param quantity - Its quantity, as the board writes it (`208 m³`)
 * @param collapsed - Whether it is folded
 * @param nouns - The board's words
 * @returns Its line
 */
export function bandLine(band: TableBand, quantity: string, collapsed: boolean, nouns: Nouns = DEFAULT_NOUNS): string {
    const parts = [counted(band.bookings, nouns.booking), band.reserved > 0 ? `${band.reserved} ${lower(nouns.reserved)}` : "", `${band.free} free`, quantity];
    return parts.filter(p => p !== "").join(" · ") + (collapsed ? " · collapsed" : "");
}
