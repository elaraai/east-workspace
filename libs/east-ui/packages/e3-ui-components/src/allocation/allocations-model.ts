/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What the Inspector of a board of panels says of an allocation (#2095), pure:
 * its card's figures, its meter and its trouble; what an amount typed past its
 * bounds is told; when it may land, and which draw a later landing would leave
 * short; what its choosers ask the fit and offer; and how `Divide…` shares a
 * booking.
 *
 * A figure is read from the stock's own steps (`stock.ts`), and a verdict from
 * the kind's fit (`panel-fit.ts`): nothing here judges a resource. The words
 * are the board's nouns, its stock's names and its units.
 *
 * @packageDocumentation
 */

import { StringType, equalFor } from "@elaraai/east";
import type { ChooserOption, ChooserSection } from "@elaraai/east-ui-components/internal";
import { linkedQuantity, remainderOf } from "./actions.js";
import { amountsOf } from "./amounts.js";
import { CHECKING, bookingCode, bookingStatus, issueGroups, type InspectorStatus, type IssueGroup } from "./inspector-model.js";
import { binsOf, dayBins } from "./lane-time.js";
import { DAY, compareDate, compareFloat, dayKey, dayStart, unavailableLine, type Booking, type Issue } from "./model.js";
import { counted, one, other, type Noun } from "./nouns.js";
import type { FitReply, Placement } from "./panel-fit.js";
import { binText, peakFrom, standingAt, stepOf, stockAt, type Figure } from "./panel-table-rows.js";
import {
    binNoun, dayText, lengthText, periodText, quantityText, startText, stepText, timeText, type BoardIssue, type HolderBoard, type KindBoard, type TimeOf,
} from "./panels-board.js";
import { sameDay, type Period, type Range } from "../shared/schedule/window.js";
import { landsOn, stockView, type StockMove } from "./stock.js";
import { LANDS_WITHIN } from "./window.js";

const sameKey = equalFor(StringType);
const requestOf = (booking: Booking): string | undefined => booking.request.type === "some" ? booking.request.value : undefined;

/** The kind of a booking, as its allocations' words read it. */
export type AllocationKind = Pick<KindBoard, "slot" | "flow" | "context" | "value">;
/** The resources its allocations are on. */
export type AllocationHolder = Pick<HolderBoard, "slot" | "noun" | "resources" | "byKey" | "unit" | "bins" | "stocked" | "stock" | "today" | "loads" | "moves" | "shown" | "panel">;

/** A resource's name. */
export const resourceName = (holder: Pick<HolderBoard, "byKey">, key: string): string => holder.byKey.get(key)?.label ?? key;

// ── An allocation's card ──

/** A card's meter, in percent of the most its resource takes: what else is there, or stays, then the allocation's own. */
export interface AllocationMeter { readonly rest: number; readonly own: number; readonly danger: boolean; readonly says: string }

/** What an allocation's card says under its amount. */
export interface AllocationCard {
    /** What a draw finds; `undefined` for one that lands. */
    readonly there: Figure | undefined;
    /** What its resource then has of its most, or what a draw leaves; its trouble, where it has one. */
    readonly figure: Figure;
    /** `undefined` where the stock at that time was not read. */
    readonly meter: AllocationMeter | undefined;
}

const NOT_IN_VIEW: Figure = { text: "not in view", tone: undefined, quiet: true };
const figure = (text: string, danger = false): Figure => ({ text, tone: danger ? "danger" : undefined, quiet: false });
/** A quantity as a percent of the most, to a tenth, from nothing to the whole track. */
const percent = (value: number, max: number): number => max > 0 ? Math.round(Math.max(0, Math.min(1, value / max)) * 1000) / 10 : 0;

/**
 * What an allocation's card says (§5.10): what its resource has with it, read from the stock's own step of it. One that lands
 * is in trouble where the resource is over its most from then to its day's end; a draw, where it finds too little.
 *
 * @param args - The booking's kind, the resources, the booking, the resource and the plan day
 * @returns The card's figures
 */
export function allocationCard({ kind, holder, id, booking, resource, day }: {
    kind: AllocationKind; holder: AllocationHolder; id: string; booking: Booking; resource: string; day: Date;
}): AllocationCard {
    const { unit } = holder, name = resourceName(holder, resource), code = bookingCode(kind.context, booking, kind.value.labels);
    const quantity = booking.allocations.get(resource) ?? 0, max = holder.byKey.get(resource)?.max ?? 0, at = landsOn(booking, resource);
    const lands = (now: number, peak: number): AllocationCard => {
        const over = compareFloat(peak, max) > 0, rest = percent(now - quantity, max);
        return {
            there: undefined, figure: over ? figure(`over max by ${quantityText(peak - max, unit)}`, true) : figure(`${quantityText(now, "")} of ${quantityText(max, unit)}`),
            meter: { rest, own: Math.round(Math.min(100 - rest, percent(quantity, max)) * 10) / 10, danger: over,
                says: `${name} then has ${quantityText(now, unit)}, ${quantityText(quantity, "")} of them from ${code}, and takes up to ${quantityText(max, "")}` },
        };
    };
    if (!holder.stocked) { const fill = holder.loads?.get(resource)?.fill ?? 0; return lands(fill, fill); }
    const view = stockAt(holder, resource, at, day);
    if (view === undefined) return { there: kind.flow === "out" ? NOT_IN_VIEW : undefined, figure: NOT_IN_VIEW, meter: undefined };
    // An allocation of nothing moves nothing: it finds what stands there, and leaves it.
    const step = stepOf(view, kind.slot, id), standing = standingAt(view, at);
    if (kind.flow === "in") {
        const now = step?.after ?? standing;
        return lands(now, step === undefined ? now : peakFrom(view, step));
    }
    const has = Math.max(0, step?.before ?? standing), left = has - quantity, short = compareFloat(left, 0) < 0, when = timeText(at);
    return {
        there: short ? figure(compareFloat(has, 0) > 0 ? `Only ${quantityText(has, unit)} there at ${when}` : `Nothing there at ${when}`, true) : figure(`${quantityText(has, unit)} there at ${when}`),
        figure: short ? figure(`${quantityText(-left, unit)} short`, true) : figure(`leaves ${quantityText(left, unit)}`),
        meter: { rest: percent(left, max), own: percent(Math.min(has, quantity), max), danger: short, says: `${name} has ${quantityText(has, unit)} at ${when}, and ${code} takes ${quantityText(quantity, "")}` },
    };
}

/** The most an allocation takes: its own, and what is unallocated. */
export const mostOf = (booking: Booking, resource: string): number => (booking.allocations.get(resource) ?? 0) + remainderOf(booking);

/**
 * Why an amount is not taken (§5.10), said under its field: more than its own and what is unallocated, or less than nothing.
 * One that leaves a resource short is taken, and flagged on the card.
 *
 * @param args - The booking and its code, the allocation's resource, the amount, and the words
 * @returns The sentence; `undefined` for an amount that is taken
 */
export function amountRefusal({ booking, resource, amount, code, noun, unit }: {
    booking: Booking; resource: string; amount: number; code: string; noun: Noun; unit: string;
}): string | undefined {
    const own = booking.allocations.get(resource) ?? 0, left = remainderOf(booking), most = quantityText(own + left, unit);
    if (compareFloat(amount, 0) < 0) return `At least ${quantityText(0, unit)}.`;
    if (compareFloat(amount, own + left) <= 0) return undefined;
    return compareFloat(left, 0) > 0 ? `At most ${most}: the ${quantityText(own, "")} here and ${quantityText(left, "")} unallocated.`
        : booking.allocations.size > 1 ? `At most ${most}. The other ${other(noun)} have the rest.` : `At most ${most}, all of ${code}.`;
}

/** What a bin of a booking takes, as its field's help says it: `0–160 t · step 10`. */
export const amountRange = (most: number, step: number, unit: string): string => `0–${quantityText(most, unit)}${compareFloat(step, 1) === 0 ? "" : ` · step ${quantityText(step, "")}`}`;

/**
 * Why a bin takes no such amount, as it is said under the field: less than nothing, or more than the others leave.
 *
 * @param amount - The amount typed
 * @param most - What the booking's other bins leave of its quantity
 * @param quantity - Its quantity
 * @param unit - The unit
 * @returns `At most 100 t: 300 t in all`; `undefined` for an amount that is taken
 */
export function amountOver(amount: number, most: number, quantity: number, unit: string): string | undefined {
    if (compareFloat(amount, 0) < 0) return `At least ${quantityText(0, unit)}`;
    return compareFloat(amount, most) > 0 ? `At most ${quantityText(most, unit)}: ${quantityText(quantity, unit)} in all` : undefined;
}

// ── When it lands ──

/** The draw a landing would leave short: whose, and when. */
export interface LandingNeed { readonly label: string; readonly at: Date }

/**
 * The first draw that would find too little were an allocation to land at another time, and does not now (§5.10): of the moves
 * the board read, from the booking's own day to the end of the day it would land on.
 *
 * @param args - The booking's kind, the resources, the booking, the resource and the landing asked about
 * @returns The draw; `undefined` where the landing leaves none short that was not, or the resource keeps no stock
 */
export function landingNeeds({ kind, holder, id, booking, resource, at }: {
    kind: AllocationKind; holder: Pick<AllocationHolder, "moves" | "byKey">; id: string; booking: Booking; resource: string; at: Date;
}): LandingNeed | undefined {
    const stock = kind.value.stocks.type === "some" ? kind.value.stocks.value.get(resource) : undefined;
    if (stock === undefined) return undefined;
    const now = landsOn(booking, resource), last = compareDate(at, now) > 0 ? at : now, moves = holder.moves(resource);
    const bins = [{ from: dayStart(booking.at), to: new Date(dayStart(last).getTime() + DAY) }], max = holder.byKey.get(resource)?.max ?? 0;
    const own = (move: StockMove) => sameKey(move.kind, kind.slot) && sameKey(move.booking, id);
    const short = (of: readonly StockMove[]) => stockView({ stock, max, moves: of, bins }).steps.filter(({ move, after }) => move.flow.type === "out" && compareFloat(after, 0) < 0).map(({ move }) => move);
    const already = short(moves);
    const newly = short(moves.map(move => own(move) ? { ...move, at } : move)).find(move => !already.some(was => sameKey(was.kind, move.kind) && sameKey(was.booking, move.booking)));
    return newly === undefined ? undefined : { label: newly.label, at: newly.at };
}

/**
 * What refuses such a landing, as the Chooser and a drag of the landing both say it.
 *
 * @param needs - The draw it would leave short
 * @param starts - When its booking starts
 * @returns `R-118 needs it at 12:00`, or on another day `R-118 needs it on Wed 12`
 */
export const needsText = (needs: LandingNeed, starts: Date): string => `${needs.label} needs it ${sameDay(needs.at, starts) ? `at ${timeText(needs.at)}` : `on ${dayText(needs.at)}`}`;

/**
 * When an allocation may land (§5.10): as its booking starts, then a bin of the resources' panel at a time — or, where the
 * period in view is more than a day, or is not the booking's own, a day at a time, as far as the board reads. One that would
 * leave a draw short is refused, saying whose.
 *
 * @param args - The booking's kind, the resources, the booking, the resource, the plan day and the period in view
 * @returns The Chooser's one section, each option keyed by its time as text ({@link dayKey})
 */
export function landingChoices({ kind, holder, id, booking, resource, day, period }: {
    kind: AllocationKind; holder: AllocationHolder; id: string; booking: Booking; resource: string; day: Date; period: Period;
}): ChooserSection[] {
    const starts = booking.at, now = landsOn(booking, resource), arrives = `it arrives ${timeText(starts)}`;
    const option = (at: Date, label: string, line: string, current: boolean): ChooserOption => {
        const needs = current ? undefined : landingNeeds({ kind, holder, id, booking, resource, at });
        return { key: dayKey(at), label, state: current ? "current" : needs === undefined ? "enabled" : "refused",
            line: needs === undefined ? line : needsText(needs, starts) };
    };
    if (period !== "day" || !sameDay(starts, day)) {
        const first = dayStart(starts).getTime();
        return [{ label: "Days", options: Array.from({ length: LANDS_WITHIN + 1 }, (_, i) => {
            const at = i === 0 ? starts : new Date(first + i * DAY);
            return option(at, dayText(at), i === 0 ? arrives : `${i} ${i === 1 ? "day" : "days"} later`, sameDay(now, at));
        }) }];
    }
    const bins = holder.bins.filter(({ to }) => compareDate(to, starts) > 0), opens = bins[0];
    const within = opens !== undefined && compareDate(opens.from, starts) <= 0, from = within ? opens.from : starts;
    const options = bins.map((bin, i) => option(i === 0 && within ? starts : bin.from, binText(bin), i === 0 && within ? arrives : `${lengthText(bin.from.getTime() - from.getTime())} later`,
        compareDate(now, bin.from) >= 0 && compareDate(now, bin.to) < 0));
    // A booking that starts outside the hours the panel draws still lands as it starts.
    if (!within) options.unshift(option(starts, timeText(starts), arrives, compareDate(now, starts) === 0));
    // One landing on a later day, set from a longer period, is what is current here too.
    if (!options.some(({ state }) => state === "current")) options.push(option(now, dayText(now), "current", true));
    return [{ label: `${dayText(day)} · ${stepText(holder.panel.every.day)} bins`, options }];
}

// ── What the choosers ask, and offer ──

/** An allocation being put on another resource: how much, off which, and when it lands there. */
export interface Moved { readonly from: string | undefined; readonly quantity: number; readonly at: Date }

/**
 * What a resource Chooser puts on another resource: an allocation, which keeps its landing, or what is unallocated, landing as
 * the booking starts.
 *
 * @param booking - The booking
 * @param from - The allocation's resource; `undefined` for what is unallocated
 * @returns What moves; `undefined` for an allocation the booking no longer has, or where nothing is unallocated
 */
export function movedOf(booking: Booking, from: string | undefined): Moved | undefined {
    const moved = linkedQuantity(booking, from);
    if (moved === undefined || (from === undefined && moved.from !== undefined)) return undefined;
    return { from, quantity: moved.quantity, at: from === undefined ? booking.at : landsOn(booking, from) };
}

/** What a resource Chooser asks the kind's fit: what moves, on every resource the booking is not on. */
export function resourcePlacements({ kind, holder, id, booking, moved }: {
    kind: AllocationKind; holder: Pick<AllocationHolder, "resources">; id: string; booking: Booking; moved: Moved;
}): Placement[] {
    const label = bookingCode(kind.context, booking, kind.value.labels);
    return holder.resources.flatMap(({ key }) => booking.allocations.has(key) ? [] : [{ booking: id, request: requestOf(booking), label, resource: key, quantity: moved.quantity, at: moved.at, from: moved.from }]);
}

/** A verdict as an option's line and state: the fit's own words. `undefined` where the fit offers nothing. */
function judged(reply: FitReply, at: number): { readonly state: ChooserOption["state"]; readonly line: string; readonly score: number } | undefined {
    if (reply.state === "pending") return { state: "disabled", line: CHECKING, score: 0 };
    if (reply.state === "unavailable") return { state: "disabled", line: unavailableLine(reply.why), score: 0 };
    const fit = reply.verdicts[at];
    if (fit === undefined) return undefined;
    return fit.type === "fits" ? { state: "enabled", line: fit.value.warn.type === "some" ? `${fit.value.why} · ${fit.value.warn.value}` : fit.value.why, score: fit.value.score }
        : { state: "refused", line: fit.value.reason, score: 0 };
}

/**
 * A resource Chooser's sections (§5.10): the one it is on, those that fit, best first, and those that do not — of the
 * resources that show. An option's line is the fit's; its end is the most a resource takes, or, for a draw, what is there.
 *
 * @param args - The booking's kind, the resources, what moves, what was asked and what the fit says of it, and the plan day
 * @returns The sections, in order
 */
export function resourceSections({ kind, holder, moved, placements, reply, day }: {
    kind: AllocationKind; holder: AllocationHolder; moved: Moved; placements: readonly Placement[]; reply: FitReply; day: Date;
}): ChooserSection[] {
    const visible = holder.shown.keys, name = (key: string) => resourceName(holder, key);
    const range = (key: string): string | undefined => {
        if (kind.flow === "in" || !holder.stocked) return `max ${quantityText(holder.byKey.get(key)?.max ?? 0, holder.unit)}`;
        const view = stockAt(holder, key, moved.at, day);
        return view === undefined ? undefined : quantityText(Math.max(0, standingAt(view, moved.at)), holder.unit);
    };
    const options = placements.flatMap(({ resource }, i) => {
        const verdict = visible.type === "some" && !visible.value.has(resource) ? undefined : judged(reply, i);
        return verdict === undefined ? [] : [{ score: verdict.score, option: { key: resource, label: name(resource), line: verdict.line, range: range(resource), state: verdict.state } }];
    });
    const fits = options.filter(({ option }) => option.state !== "refused").sort((a, b) => compareFloat(b.score, a.score)), refused = options.filter(({ option }) => option.state === "refused");
    const sections: ChooserSection[] = [];
    if (moved.from !== undefined) sections.push({ label: "Current", options: [{ key: moved.from, label: name(moved.from), line: "current", range: quantityText(moved.quantity, holder.unit), state: "current" }] });
    if (fits.length > 0) sections.push({ label: `${holder.noun.other} that fit`, options: fits.map(({ option }) => option) });
    if (refused.length > 0) sections.push({ label: "Doesn’t fit", options: refused.map(({ option }) => option) });
    return sections;
}

/** A booking a resource may take: what moves of it. */
export interface BookingMove { readonly id: string; readonly booking: Booking; readonly moved: Moved }

/** The plan day's bookings of a kind that a resource may take: those not on it, each with what is unallocated of it, else its largest allocation. */
export function bookingsToMove(kind: Pick<KindBoard, "today">, resource: string): BookingMove[] {
    return [...kind.today.plan.bookings].flatMap(([id, booking]): BookingMove[] => {
        const linked = booking.request.type === "none" || booking.allocations.has(resource) ? undefined : linkedQuantity(booking, undefined);
        return linked === undefined || compareFloat(linked.quantity, 0) <= 0 ? []
            : [{ id, booking, moved: { ...linked, at: linked.from === undefined ? booking.at : landsOn(booking, linked.from) } }];
    });
}

/** What a resource's Chooser of bookings asks the kind's fit: each of them on the resource. */
export const bookingPlacements = (kind: AllocationKind, resource: string, moves: readonly BookingMove[]): Placement[] => moves.map(({ id, booking, moved }) =>
    ({ booking: id, request: requestOf(booking), label: bookingCode(kind.context, booking, kind.value.labels), resource, quantity: moved.quantity, at: moved.at, from: moved.from }));

/**
 * The sections of a resource's Chooser of bookings (§5.10): those with some unallocated, those to move from where they are,
 * and those that do not fit.
 *
 * @param args - The kind, the resources, the bookings, what the fit says of each, and why one is locked
 * @returns The sections, in order
 */
export function bookingSections({ kind, holder, moves, reply, locked }: {
    kind: AllocationKind; holder: AllocationHolder; moves: readonly BookingMove[]; reply: FitReply; locked: (id: string) => string | undefined;
}): ChooserSection[] {
    const loose: ChooserOption[] = [], placed: ChooserOption[] = [], refused: ChooserOption[] = [];
    moves.forEach(({ id, booking, moved }, i) => {
        const verdict = judged(reply, i), why = locked(id), amount = quantityText(moved.quantity, holder.unit);
        if (verdict === undefined) return;
        const where = moved.from === undefined ? `${amount} unallocated` : `${amount}, now on ${resourceName(holder, moved.from)}`;
        const option: ChooserOption = { key: id, label: bookingCode(kind.context, booking, kind.value.labels), range: amount,
            line: why ?? (verdict.state === "enabled" ? where : verdict.line), state: why === undefined ? verdict.state : "disabled" };
        (option.state === "refused" ? refused : moved.from === undefined ? loose : placed).push(option);
    });
    return [{ label: "Unallocated", options: loose }, { label: kind.flow === "in" ? "Move here" : "Draw from here instead", options: placed }, { label: "Doesn’t fit", options: refused }]
        .filter(({ options }) => options.length > 0);
}

// ── A resource's day ──

/** One count: its label, its value and its line; `brand` for what is not saved. */
export interface PanelStat { readonly key: string; readonly label: string; readonly value: string; readonly sub: string; readonly tone?: "brand" }

/** A resource's moves on the plan day that land, or that are drawn, in time order. */
export const movesToday = (holder: Pick<HolderBoard, "today">, resource: string, flow: "in" | "out"): StockMove[] =>
    (holder.today(resource)?.steps ?? []).flatMap(({ move }) => move.flow.type === flow ? [move] : []);

/**
 * What a resource has through the plan day (§5.10): as the day starts, what lands, what is drawn, and as it ends.
 *
 * @param holder - The resources
 * @param kinds - The kinds on them, whose requests the moves are counted in
 * @param resource - The resource
 * @param words - The board's words for its stock
 * @returns The four counts; none for a resource that keeps no stock
 */
export function resourceStats(holder: Pick<HolderBoard, "today" | "unit">, kinds: readonly AllocationKind[], resource: string, words: { readonly before: string; readonly in: string; readonly out: string; readonly left: string }): PanelStat[] {
    const view = holder.today(resource);
    if (view === undefined) return [];
    const flow = (of: "in" | "out", label: string): PanelStat => {
        const moves = movesToday(holder, resource, of);
        return { key: of, label, value: quantityText(moves.reduce((n, { quantity }) => n + quantity, 0), holder.unit),
            sub: kinds.filter(kind => kind.flow === of).map(kind => counted(moves.filter(move => sameKey(move.kind, kind.slot)).length, kind.value.labels.request)).join(" · ") };
    };
    return [{ key: "before", label: words.before, value: quantityText(view.opening, holder.unit), sub: "at the day’s start" }, flow("in", words.in), flow("out", words.out),
        { key: "left", label: words.left, value: quantityText(view.left, holder.unit), sub: "at the day’s end" }];
}

/** What the plan day holds, or, for a panel run across, the period in view, with nothing selected, a request booked twice counted once: each kind's bookings of its requests, each slot's resources in use, and what is not saved. */
export function dayStats(kinds: readonly Pick<KindBoard, "slot" | "value" | "context" | "domain" | "plan" | "held" | "today" | "holder" | "across">[], holders: readonly Pick<HolderBoard, "slot" | "noun" | "resources">[],
    { period, day }: { readonly period: Period; readonly day: Date }): PanelStat[] {
    const booked = (kind: Pick<KindBoard, "today">) => [...kind.today.plan.bookings.values()].filter(({ request }) => request.type === "some");
    const drafts = kinds.reduce((n, { plan, held, domain }) => {
        const changed = [...plan.bookings].filter(([id, booking]) => { const was = held.bookings.get(id); return was === undefined || !domain.sameBooking(was, booking); }).length;
        return n + changed + [...held.bookings.keys()].filter(id => !plan.bookings.has(id)).length;
    }, 0);
    return [
        ...kinds.map((kind): PanelStat => ({ key: kind.slot, label: kind.value.labels.request.other, value: `${new Set(booked(kind).map(({ request }) => request.type === "some" ? request.value : "")).size}`, sub: quantityText(booked(kind).reduce((n, { quantity }) => n + quantity, 0), kind.context.unit) })),
        ...holders.map((holder): PanelStat => {
            const on = kinds.filter(kind => sameKey(kind.holder, holder.slot)), over = period !== "day" && on.some(({ across }) => across) ? `in ${periodText(period, day)}` : "today";
            const used = new Set(on.flatMap(kind => [...kind.today.plan.bookings.values()].flatMap(({ allocations }) => [...allocations.keys()])));
            return { key: holder.slot, label: holder.noun.other, value: `${used.size} of ${holder.resources.length}`, sub: `in use ${over}` };
        }),
        { key: "changes", label: "Changes", value: `${drafts}`, sub: drafts > 0 ? "not saved" : "all saved", ...(drafts > 0 ? { tone: "brand" } : {}) },
    ];
}

// ── A booking's own section ──

/** Where a booking's start may be stepped to, a bin at a time, and the first and the last of them. */
export interface StartSteps { readonly earlier: Date | undefined; readonly later: Date | undefined; readonly first: Date; readonly last: Date }

/**
 * The bins a booking's start steps through (§5.10): those of its lane, on its own day, that leave room for all of it before the
 * panel closes. One standing between two bins steps onto the nearer one each way.
 *
 * @param args - The booking, its kind's bin, its lane's offset, both in milliseconds, and the hours the panel draws
 * @returns The steps; `undefined` for an end with none
 */
export function startSteps({ booking, bin, offset, hours }: { booking: Booking; bin: number; offset: number; hours: { readonly from: number; readonly to: number } }): StartSteps {
    const { from, count } = dayBins(dayStart(booking.at), hours, bin, []), opens = from.getTime() + offset, last = Math.max(0, count - binsOf(booking, bin));
    const at = (booking.at.getTime() - opens) / bin, bins = (k: number) => new Date(opens + k * bin);
    // A booking of a kind with no end stands a minute after another in one bin: its bin is where it is.
    const before = booking.end.type === "some" ? Math.ceil(at) - 1 : Math.floor(at) - 1, after = Math.floor(at) + 1;
    return { earlier: before < 0 ? undefined : bins(Math.min(before, last)), later: after > last ? undefined : bins(Math.max(0, after)), first: bins(0), last: bins(last) };
}

/** The start's help line: `± 30 min · 06:00–14:30 on Tue 11`. */
export const startHelp = ({ first, last }: Pick<StartSteps, "first" | "last">, bin: number): string => `± ${lengthText(bin)} · ${timeText(first)}–${timeText(last)} on ${dayText(first)}`;

/**
 * The bins a booking of a panel run across steps its start through: the period's, a bin at a time, as a drag of it goes.
 *
 * @param booking - The booking
 * @param bin - A bin's length, in milliseconds
 * @param range - The period in view
 * @returns The steps; `undefined` for an end with none
 */
export function acrossSteps(booking: Pick<Booking, "at">, bin: number, range: Range): StartSteps {
    const at = booking.at.getTime(), first = range.from.getTime(), last = range.to.getTime() - bin;
    return { earlier: at <= first ? undefined : new Date(at - bin), later: at >= last ? undefined : new Date(at + bin), first: range.from, last: new Date(last) };
}

/** Its start's help line: `± 1 day · in W19`. */
export const acrossHelp = (bin: number, period: Period, day: Date): string => `± ${binStep(bin)} · in ${periodText(period, day)}`;
/** A bin as a step of it: `1 day`, `12 h`. */
const binStep = (bin: number): string => bin === DAY ? "1 day" : lengthText(bin);

/** The most bins a booking of a panel run across is stepped to: the period's, a week's at the least, or as many as it has. */
export const mostBins = (booking: Pick<Booking, "at" | "end">, bin: number, count: number): number => Math.max(count, Math.round(7 * DAY / bin), binsOf(booking, bin));
/** Its length's help line: `1–7 days · splits QTY again`. */
export const acrossLengthHelp = (most: number, bin: number, quantity: string): string => `1–${counted(most, binNoun(bin))} · splits ${quantity} again`;

/**
 * What a booking's quantity is held to, as today's Inspector holds it: no less than its allocations take, but where one
 * resource has all of it, whose allocation goes with it; and the least and the most the kind's own form gives the field. One
 * with an amount in each bin has any quantity: less than they come to is shared over its bins again.
 *
 * @param value - The board as the kind sees it
 * @param booking - The booking
 * @returns The least its command takes, and the field's least and most
 */
export function quantityBounds(value: Pick<KindBoard["value"], "booking">, booking: Booking): { readonly taken: number; readonly least: number; readonly most: number | undefined } {
    const { schedule, fields } = value.booking.kind, field = schedule.quantity.type === "some" ? schedule.quantity.value : undefined;
    const editor = field === undefined ? undefined : fields.find(({ path }) => path.length === 1 && sameKey(path[0]!, field))?.editor;
    const min = editor?.type === "number" && editor.value.min.type === "some" ? editor.value.min.value : undefined, most = editor?.type === "number" && editor.value.max.type === "some" ? editor.value.max.value : undefined;
    const allocated = [...booking.allocations.values()], whole = allocated.length === 1 && compareFloat(remainderOf(booking), 0) === 0 && compareFloat(allocated[0]!, booking.quantity) === 0;
    const taken = whole || value.booking.amounts ? 0 : allocated.reduce((n, quantity) => n + quantity, 0), higher = min !== undefined && compareFloat(min, taken) > 0 ? min : taken;
    return { taken, least: most !== undefined && compareFloat(higher, most) > 0 ? most : higher, most };
}

/**
 * A booking's line under its name: what its request says, how long it is, and where it goes: `Bay 1 to S-A2`, or, drawn,
 * `S-A2 to Line 2`.
 *
 * @param kind - Its kind
 * @param holder - The resources its allocations are on
 * @param booking - The booking
 * @returns The line
 */
export function bookingLine(kind: Pick<KindBoard, "flow" | "context" | "value" | "bin" | "across">, holder: Pick<HolderBoard, "byKey">, booking: Booking): string {
    const request = booking.request.type === "some" ? kind.context.requests.get(booking.request.value) : undefined;
    const lane = kind.value.lanes.find(({ key }) => sameKey(key, booking.lane))?.label ?? booking.lane, on = [...booking.allocations.keys()].map(key => resourceName(holder, key)).join(", ");
    // Across, how long it is in its bins, and its lane alone.
    if (kind.across) return [request?.meta.type === "some" ? request.meta.value : "", counted(binsOf(booking, kind.bin), binNoun(kind.bin)), lane].filter(part => part !== "").join(" · ");
    const way = on === "" ? lane : kind.flow === "in" ? `${lane} to ${on}` : `${on} to ${lane}`;
    return [request?.meta.type === "some" ? request.meta.value : "", booking.end.type === "some" ? lengthText(booking.end.value.getTime() - booking.at.getTime()) : timeText(booking.at), way].filter(part => part !== "").join(" · ");
}

/**
 * A booking's status: today's words, and `Check` where one of its allocations is in trouble.
 *
 * @param booking - The booking as drafted
 * @param committed - The booking as the record holds it; `undefined` for a new one
 * @param sameBooking - Whether two bookings are the same
 * @param nouns - The kind's words
 * @param trouble - Whether an allocation of it is in trouble
 * @returns The status
 */
export function panelStatus(booking: Booking, committed: Booking | undefined, sameBooking: (a: Booking, b: Booking) => boolean, nouns: KindBoard["value"]["labels"], trouble: boolean): InspectorStatus {
    const status = bookingStatus(booking, committed, sameBooking, [], nouns);
    return trouble && !status.ring && booking.allocations.size > 0 ? { word: "Check", tone: "warning", ring: false, pending: undefined } : status;
}

// ── A booking's length, and `Divide…` ──

/** What a stepper of a kind's length counts: days, half days or hours where a bin is one, else bins. */
export const lengthLabel = (bin: number): string => binNoun(bin).other;
/** A length's help line: `1.5 h · 30 min a bin`. */
export const lengthHelp = (bins: number, bin: number): string => `${lengthText(bins * bin)} · ${lengthText(bin)} a bin`;

/** The times of a booking, in words: `09:30–10:30`, one that ends the day at `24:00`. */
export const spanText = (from: Date, to: Date): string => compareDate(to, new Date(dayStart(from).getTime() + DAY)) === 0 ? binText({ from, to }) : `${timeText(from)}–${timeText(to)}`;

/** A booking as `Divide…` cuts it: after so many of its bins, so much going with the part after. */
export interface DivideCut { readonly after: number; readonly at: Date; readonly quantity: number }

/** The bounds of what goes with the part after a cut: both parts keep some. */
export function divideBounds(quantity: number): { readonly least: number; readonly most: number } {
    const half = quantity / 2, least = compareFloat(half, 1) < 0 ? half : 1;
    return { least, most: quantity - least };
}

/** What `Divide…` reads of a kind: its bins, and whether each has an amount of a booking's. */
export type DivideKind = Pick<KindBoard, "value" | "bin" | "across">;

/**
 * The edges a booking can be cut at (§5.9), as how many of its bins stay before each: every one inside it, but, for a kind
 * with an amount in each bin, those with something on both sides.
 */
export function divideEdges({ value, bin }: Pick<DivideKind, "value" | "bin">, booking: Booking): number[] {
    const bins = binsOf(booking, bin), edges = Array.from({ length: Math.max(0, bins - 1) }, (_, i) => i + 1);
    if (!value.booking.amounts) return edges;
    const each = amountsOf(booking, bin), goes = (k: number) => each.slice(k).reduce((sum, amount) => sum + amount, 0);
    return edges.filter(k => compareFloat(goes(k), 0) > 0 && compareFloat(goes(k), booking.quantity) < 0);
}

/** Whether a booking can be cut in two (§5.9): of a kind with an end, booked, two bins long or more, and holding something to share. */
export const canDivide = (kind: Pick<DivideKind, "value" | "bin">, booking: Booking): boolean =>
    kind.value.booking.span && booking.request.type === "some" && compareFloat(booking.quantity, 0) > 0 && divideEdges(kind, booking).length > 0;

/**
 * A cut after some of a booking's bins, with the part after's share of its quantity (§5.9): in proportion to its bins, to a
 * whole number where the quantity is one, and never all of it or none. One with an amount in each bin is cut with them: the
 * part after has what its own bins have.
 *
 * @param kind - The booking's kind: a bin's length, and whether each has an amount
 * @param booking - The booking
 * @param after - How many bins stay before the cut; just over half where it is not given
 * @returns The cut
 */
export function divideCut(kind: Pick<DivideKind, "value" | "bin">, booking: Booking, after?: number): DivideCut {
    const { bin } = kind, bins = binsOf(booking, bin), wanted = after ?? Math.ceil(bins / 2);
    if (kind.value.booking.amounts) {
        const cut = divideEdges(kind, booking).reduce((best, k) => Math.abs(k - wanted) < Math.abs(best - wanted) ? k : best, Infinity), at = Number.isFinite(cut) ? cut : 1;
        return { after: at, at: new Date(booking.at.getTime() + at * bin), quantity: amountsOf(booking, bin).slice(at).reduce((sum, amount) => sum + amount, 0) };
    }
    const cut = Math.max(1, Math.min(bins - 1, wanted)), { least, most } = divideBounds(booking.quantity);
    const share = booking.quantity * (bins - cut) / bins;
    return { after: cut, at: new Date(booking.at.getTime() + cut * bin), quantity: Math.max(least, Math.min(most, Number.isInteger(booking.quantity) ? Math.round(share) : share)) };
}

/** The cut's help line: how it steps, and between what: `± 30 min · 09:00–10:30`, `± 1 day · Tue 11–Wed 12`. */
export function divideHelp(kind: DivideKind, booking: Booking): string {
    const edges = divideEdges(kind, booking), edge = (k: number) => startText(kind, new Date(booking.at.getTime() + k * kind.bin));
    return edges.length < 2 ? `the one ${kind.across ? "place it can be cut" : "bin edge inside it"}` : `± ${binStep(kind.bin)} · ${edge(edges[0]!)}–${edge(edges[edges.length - 1]!)}`;
}

/** The bins from one time to another, in words: `Mon 10–Tue 11`, or its one bin's. */
function binsText(kind: TimeOf, from: Date, to: Date): string {
    const last = new Date(to.getTime() - kind.bin);
    return compareDate(last, from) <= 0 ? startText(kind, from) : `${startText(kind, from)}–${startText(kind, last)}`;
}

/** What a cut leaves the booking: `Leaves 16 pal · 09:30–10:30 in this booking`, `Leaves 240 t · Mon 10–Tue 11 in this window`. */
export const divideRest = (kind: TimeOf, booking: Booking, cut: Pick<DivideCut, "at" | "quantity">, unit: string, noun: Noun): string =>
    `Leaves ${quantityText(booking.quantity - cut.quantity, unit)} · ${kind.across ? binsText(kind, booking.at, cut.at) : spanText(booking.at, cut.at)} in this ${one(noun)}`;

// ── Issues ──

/** One group of the Issues tab, each of its issues with the kind it is of. */
export interface PanelIssueGroup extends Omit<IssueGroup, "issues"> { readonly issues: readonly BoardIssue[] }

/**
 * The board's issues in today's groups. Two bookings over one another in a lane are no resource's next job: they are a group
 * of their own.
 *
 * @param issues - Every issue of the board
 * @returns The groups that have issues, in order
 */
export function panelIssueGroups(issues: readonly BoardIssue[]): PanelIssueGroup[] {
    const of = new Map<Issue, BoardIssue>(issues.map(issue => [issue.issue, issue]));
    return issueGroups([...of.keys()]).flatMap((group): PanelIssueGroup[] => {
        const all = group.issues.map(issue => of.get(issue)!), lanes = group.key === "overlap" ? all.filter(({ issue }) => issue.resource.type === "none") : [];
        const rest = all.filter(issue => !lanes.includes(issue));
        return [...(rest.length > 0 ? [{ ...group, issues: rest }] : []), ...(lanes.length > 0 ? [{ ...group, key: "lane", label: "Overlapping", issues: lanes }] : [])];
    });
}
