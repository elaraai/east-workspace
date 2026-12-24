/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * How much of a booking is in each bin it covers, for a kind that holds one
 * (`amounts`): a delivery's window over a warehouse's days, an amount a day.
 *
 * A booking's bins run from its start, a panel's bin at a time, to its end.
 * Its amounts are by when a bin starts; one the record holds elsewhere — by
 * noon, over day bins — is in the bin it falls in, and one outside the
 * booking in its first bin or its last, so nothing of it is lost. Together
 * they are never more than its quantity: a bin takes from nothing to what the
 * others leave.
 *
 * Its bins change — it is booked, an end of it is dragged, its length is
 * stepped — and its quantity is shared over them again: by the app's own
 * function, or evenly, in whole steps of the quantity's field, the rest in
 * the first bin.
 *
 * Pure: no React, no DOM.
 *
 * @packageDocumentation
 */

import { DateTimeType, SortedMap, StringType, compareFor, equalFor, none, some, variant } from "@elaraai/east";
import { formatDatePattern } from "@elaraai/east-ui-components/internal";
import type { Range } from "../shared/schedule/window.js";
import { binsOf, endOf } from "./lane-time.js";
import { DAY, compareDate, compareFloat, compareString, type AllocationValue, type Booking, type Day, type Issue } from "./model.js";

const sameKey = equalFor(StringType), byDate = compareFor(DateTimeType);

/** Each of some bins' start, from the first. */
export const binStarts = (at: Date, bins: number, bin: number): Date[] => Array.from({ length: bins }, (_, i) => new Date(at.getTime() + i * bin));

/** Amounts, a bin at a time from a start, as a booking's row holds them: none for a bin that has nothing. */
export const amountsFrom = (at: Date, amounts: readonly number[], bin: number): SortedMap<Date, number> =>
    new SortedMap(amounts.flatMap((amount, i): [Date, number][] => compareFloat(amount, 0) === 0 ? [] : [[new Date(at.getTime() + i * bin), amount]]), byDate);

/**
 * How much of a booking is in each of its bins, in order (see the module docs).
 *
 * @param booking - The booking: its start, its end and its amounts
 * @param bin - A bin's length, in milliseconds
 * @returns An amount a bin
 */
export function amountsOf(booking: Pick<Booking, "at" | "end" | "amounts">, bin: number): number[] {
    const out = Array.from({ length: binsOf(booking, bin) }, () => 0);
    for (const [when, amount] of booking.amounts) {
        const i = Math.max(0, Math.min(out.length - 1, Math.floor((when.getTime() - booking.at.getTime()) / bin)));
        out[i] = out[i]! + amount;
    }
    return out;
}

/** What a booking's amounts come to. */
export const amountsTotal = (booking: Pick<Booking, "amounts">): number => [...booking.amounts.values()].reduce((sum, amount) => sum + amount, 0);

/**
 * The most a bin of a booking takes: what its other bins leave of its quantity.
 *
 * @param booking - The booking
 * @param bin - A bin's length, in milliseconds
 * @param index - The bin, from its first
 * @returns The most, never below nothing
 */
export function mostIn(booking: Pick<Booking, "at" | "end" | "amounts" | "quantity">, bin: number, index: number): number {
    const others = amountsOf(booking, bin).reduce((sum, amount, i) => i === index ? sum : sum + amount, 0);
    // As it is read: 0.3 less 0.1 takes 0.2, not a hair under it.
    return Math.max(0, Number((booking.quantity - others).toPrecision(12)));
}

/** What the kind's own form gives its quantity's field: its step, and its least. */
function quantityHint(value: Pick<AllocationValue, "booking">): { readonly step: number | undefined } {
    const { schedule, fields } = value.booking.kind, field = schedule.quantity.type === "some" ? schedule.quantity.value : undefined;
    const editor = field === undefined ? undefined : fields.find(({ path }) => path.length === 1 && sameKey(path[0]!, field))?.editor;
    return { step: editor?.type === "number" && editor.value.step.type === "some" ? editor.value.step.value : undefined };
}

/** What a quantity steps by: its field's own step in the kind's form, else one. */
export const quantityStep = (value: Pick<AllocationValue, "booking">): number => {
    const { step } = quantityHint(value);
    return step !== undefined && Number.isFinite(step) && compareFloat(step, 0) > 0 ? step : 1;
};

/**
 * Even shares of a quantity, in whole steps, the rest in the first: 300 over 7 in tens is 60 and six 40s.
 *
 * @param quantity - The quantity
 * @param bins - How many bins share it
 * @param step - What a share is a whole number of
 * @returns A share a bin, together the quantity
 */
export function evenShares(quantity: number, bins: number, step: number): number[] {
    // Counted in steps, so a share of tenths is one of them and never 0.30000000000000004.
    const each = Math.floor(Math.floor(quantity / step + 1e-9) / bins), share = Number((each * step).toPrecision(12));
    return Array.from({ length: bins }, (_, i) => i === 0 ? Number((quantity - share * (bins - 1)).toPrecision(12)) : share);
}

/** A quantity shared over some bins, an amount each; or why the app's own function shared none. */
export type Shared = { readonly amounts: number[] } | { readonly why: string };

/**
 * A quantity shared over a booking's bins (see the module docs): the app's own answer where the kind gives a function, held to
 * what the board holds an amount typed to.
 *
 * @param value - The board as the kind sees it
 * @param quantity - The quantity
 * @param at - When the first bin starts
 * @param bins - How many bins
 * @param bin - A bin's length, in milliseconds
 * @returns An amount a bin, or why there is none
 */
export function shareOut(value: Pick<AllocationValue, "booking">, quantity: number, at: Date, bins: number, bin: number): Shared {
    const { split } = value.booking;
    if (split.type !== "some") return { amounts: evenShares(quantity, bins, quantityStep(value)) };
    let given: ReadonlyMap<Date, number>;
    try {
        given = split.value(quantity, binStarts(at, bins, bin));
    } catch (error) {
        return { why: `The app couldn’t share it out: ${error instanceof Error ? error.message : "its function failed"}.` };
    }
    const amounts = Array.from({ length: bins }, () => 0);
    for (const [when, amount] of given) {
        const i = Math.floor((when.getTime() - at.getTime()) / bin);
        if (i < 0 || i >= bins) return { why: `The app shared some of it out to ${formatDatePattern("ddd DD HH:mm", when)}, outside its bins.` };
        if (!Number.isFinite(amount) || compareFloat(amount, 0) < 0) return { why: "The app shared out less than nothing to one of its bins." };
        amounts[i] = amounts[i]! + amount;
    }
    if (compareFloat(amounts.reduce((sum, amount) => sum + amount, 0), quantity + Math.abs(quantity) * 1e-9) > 0) return { why: "The app shared out more than there is." };
    return { amounts };
}

/** Whether two bookings' bins have the same amounts. */
export const sameAmounts = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((amount, i) => Math.abs(amount - b[i]!) < 1e-9);

// ── Moving and stretching ──

/** Where a booking would stand: its first bin's start, and how many bins it takes. */
export interface Stand { readonly at: Date; readonly bins: number }

/**
 * Where a booking stands with one of its ends dragged into a bin: never under one bin, the other end where it is.
 *
 * @param booking - The booking
 * @param bin - A bin's length, in milliseconds
 * @param edge - Which end
 * @param to - The start of the bin it is dragged into
 * @returns Where it would stand
 */
export function stretched(booking: Pick<Booking, "at" | "end">, bin: number, edge: "start" | "end", to: Date): Stand {
    const bins = binsOf(booking, bin), by = Math.floor((to.getTime() - booking.at.getTime()) / bin);
    if (edge === "end") return { at: booking.at, bins: Math.max(1, by + 1) };
    const from = Math.min(by, bins - 1);
    return { at: new Date(booking.at.getTime() + from * bin), bins: bins - from };
}

/** Whether a booking has any of its time in a stretch of it. */
export const standsIn = (booking: Pick<Booking, "at" | "end">, bin: number, range: Range): boolean => compareDate(booking.at, range.to) < 0 && compareDate(endOf(booking, bin), range.from) > 0;

// ── What a resource has in each bin ──

/** What a lane's bookings come to in each bin of a panel. */
export function laneTotals(bookings: Iterable<Booking>, lane: string, bins: readonly Range[], bin: number): number[] {
    const totals = bins.map(() => 0), from = bins[0]?.from.getTime();
    if (from === undefined) return totals;
    for (const booking of bookings) {
        if (!sameKey(booking.lane, lane)) continue;
        const first = Math.floor((booking.at.getTime() - from) / bin);
        amountsOf(booking, bin).forEach((amount, i) => { const at = first + i; if (at >= 0 && at < totals.length) totals[at] = totals[at]! + amount; });
    }
    return totals;
}

/** A bin that has more than its lane takes: which, and by how much. */
export interface OverBin { readonly bin: number; readonly by: number }

/** The bins that have more than the most, in order. */
export const overBins = (totals: readonly number[], max: number): OverBin[] => totals.flatMap((total, bin) => compareFloat(total, max + Math.abs(max) * 1e-9) > 0 ? [{ bin, by: total - max }] : []);

/**
 * A day of a kind's bookings as a day's load reads them: each with what it has in the bin its lane has the most in that day, so
 * a lane's load is the most it takes at once, which its `max` is for.
 *
 * @param plan - The bookings
 * @param bin - A bin's length, in milliseconds
 * @param day - The day, at UTC midnight
 * @returns The day: its bookings alone
 */
export function dayOf(plan: Day, bin: number, day: Date): Day {
    const range = { from: day, to: new Date(day.getTime() + DAY) }, there = [...plan.bookings].filter(([, booking]) => standsIn(booking, bin, range));
    const bins = binStarts(day, Math.max(1, Math.round(DAY / bin)), bin).map(from => ({ from, to: new Date(from.getTime() + bin) }));
    const fullest = new Map<string, number>();
    for (const [, { lane }] of there) {
        if (fullest.has(lane)) continue;
        const totals = laneTotals(there.map(([, booking]) => booking), lane, bins, bin);
        fullest.set(lane, totals.reduce((most, total, i) => compareFloat(total, totals[most]!) > 0 ? i : most, 0));
    }
    return { status: plan.status, bookings: new SortedMap(there.map(([id, booking]): [string, Booking] => {
        const at = Math.floor((bins[fullest.get(booking.lane)!]!.from.getTime() - booking.at.getTime()) / bin);
        return [id, { ...booking, allocations: new SortedMap<string, number>([[booking.lane, amountsOf(booking, bin)[at] ?? 0]], compareString) }];
    }), compareString) };
}

/** What the issues of a kind's amounts are written with. */
export interface AmountIssueWords {
    readonly quantity: (amount: number) => string;
    readonly code: (booking: Booking) => string;
    readonly lane: (key: string) => string;
    /** A bin, by its start: `Mon 10`. */
    readonly bin: (at: Date) => string;
}

/**
 * The issues a kind's amounts have over the period in view: each booking with some of it in no bin, a warning, then each bin of
 * a lane that has more than the lane takes, in danger.
 *
 * @param args - The bookings in view, what the lanes take, the panel's bins, and the words
 * @returns The issues
 */
export function amountIssues({ bookings, lanes, bins, bin, words }: {
    bookings: ReadonlyMap<string, Booking>; lanes: readonly { readonly key: string; readonly max: number }[]; bins: readonly Range[]; bin: number; words: AmountIssueWords;
}): Issue[] {
    const left = [...bookings].flatMap(([id, booking]): Issue[] => {
        const rest = booking.request.type === "none" ? 0 : booking.quantity - amountsTotal(booking);
        return compareFloat(rest, booking.quantity * 1e-9) <= 0 ? [] : [{
            kind: variant("unallocated", null), tone: variant("warning", null), title: words.code(booking),
            detail: `${words.quantity(rest)} unallocated · ${words.lane(booking.lane)} from ${words.bin(booking.at)}`, booking: some(id), resource: none, flag: none, fix: none,
        }];
    });
    const over = lanes.flatMap(({ key, max }) => overBins(laneTotals(bookings.values(), key, bins, bin), max).map(({ bin: at, by }): Issue => ({
        kind: variant("over", null), tone: variant("danger", null), title: words.lane(key), detail: `over max by ${words.quantity(by)} on ${words.bin(bins[at]!.from)}`,
        booking: none, resource: some(key), flag: none, fix: none,
    })));
    return [...left, ...over];
}
