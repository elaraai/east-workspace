/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The board as its parts read it (#2093): each booking kind with its
 * bookings, its commands and its fit; each slot that holds with its resources
 * and their stock; the panels; what is selected and what it lights. The frame
 * (`panels-frame.tsx`) makes one a render and hands it to the panels, the
 * Table, the Library, the Inspector and the toolbar, which read it and call
 * its commands — none of them reads a record, or works out a figure, itself.
 *
 * What is worked out here is pure: a panel that holds' bins over the period,
 * what its resources' trouble is in words, and what a folded panel lists.
 *
 * While Colour by is on (east-workspace#2172) a booking wears its colour
 * wherever it is drawn, and a request its own on its Library card
 * ({@link bookingLook}, {@link requestLook}).
 *
 * @packageDocumentation
 */

import { StringType, equalFor, none, some, variant, type EastType } from "@elaraai/east";
import type { Formatters } from "@elaraai/east-ui-components";
import { formatDatePattern } from "@elaraai/east-ui-components/internal";
import type { BarLegendData } from "../shared/bars/stages.js";
import type { ItemColors, ItemLook } from "../shared/color/look.js";
import type { ColorBy, ColorByOptions } from "../shared/color/use-color-by.js";
import type { PeriodRead } from "../shared/loading.js";
import { asTimeInstant, timeOfSchedule } from "../shared/schedule/instant.js";
import { scheduleOverlaps, type ScheduleItemValue } from "../shared/schedule/overlaps.js";
import type { ScheduleRefusal } from "../shared/schedule/refusals.js";
import type { HiddenWhy, SourceHidden } from "../shared/schedule/hidden.js";
import type { KeyVisibility } from "../shared/schedule/visibility.js";
import type { SourceShown } from "../shared/schedule/source-tab.js";
import { sameDay, type Period, type Range } from "../shared/schedule/window.js";
import { notOnPageText } from "../shared/schedule/words.js";
import { isoWeekUTC, timeScale, timeStepOf, type Scale } from "../shared/time/scale.js";
import type { AllocationCommands } from "./actions.js";
import { amountIssues, standsIn } from "./amounts.js";
import type { Refusal } from "./drag.js";
import type { AllocationEditing, DraftedBookings } from "./editing.js";
import { bookingCode } from "./inspector-model.js";
import type { AllocationWords } from "./messages.js";
import {
    DAY, allocationWords, compareFloat, compareString, type AllocationDomain, type AllocationPayload, type AllocationStyles, type AllocationValue, type Booking, type Context, type Day,
    type Issue, type Panel, type ResourceLine, type ResourceRow, type SortedLoads, type StoredBooking, type TimeStep,
} from "./model.js";
import type { KindFit } from "./panel-fit.js";
import { a, counted, lower, other, type Noun } from "./nouns.js";
import type { AllocationBookingOp, AllocationGhost, PanelsOptimised } from "./optimise.js";
import type { PanelCardGrip, PanelGrip, PanelTarget, PanelsDrag } from "./panels-drag.js";
import type { PanelLinkRef } from "./panel-links.js";
import { onFocus, type BookingsByKind, type Focus, type Linked, type PanelSelection } from "./panels-model.js";
import type { RunPlaces } from "./run-landing.js";
import { landsOn, type StockMove, type StockView } from "./stock.js";
import type { PanelSummaries } from "./use-summaries.js";
import type { PanelsWindow } from "./window.js";

const sameKey = equalFor(StringType);

/** A number below nothing, as the board writes one: `−3`, a true minus. */
export const signed = (text: string): string => text.replace(/^-/, "−");

/** One booking kind of the board: what books into one panel's lanes, its allocations on its neighbour's resources. */
export interface KindBoard {
    /** Its `events` slot. */
    readonly slot: string;
    /** The board as the kind sees it: its lanes, its requests, its columns and its nouns. */
    readonly value: AllocationValue;
    readonly domain: AllocationDomain;
    /** Every request and resource of its, by key. */
    readonly context: Context;
    /** Its bookings' key type. */
    readonly keyType: EastType;
    /** The slot its lanes are of — the panel it books into — and the one its allocations are on. */
    readonly lanes: string;
    readonly holder: string;
    readonly flow: "in" | "out";
    /** Its panel's bin, in milliseconds. */
    readonly bin: number;
    /** Whether its panel draws the period in view, across, an amount in each bin of a booking, rather than the plan day. */
    readonly across: boolean;
    /** Every booking the board read, as drafted and as the record holds them. */
    readonly plan: Day;
    readonly held: Day;
    /** Those its panel draws: the plan day's alone, by their start; or, across, every one in the period in view. */
    readonly today: { readonly plan: Day; readonly held: Day };
    readonly stored: ReadonlyMap<string, StoredBooking>;
    readonly drafted: DraftedBookings | undefined;
    /** A booking's answers to the kind's colourings (east-workspace#2172): a draft's as its own row gives them, else the stored ones, one removed among them. */
    readonly colorsOf: (id: string) => ItemColors;
    readonly commands: AllocationCommands;
    readonly fit: KindFit;
    /** What the narrowing shows of its lanes and its requests. */
    readonly lanesShown: KeyVisibility;
    readonly requestsShown: KeyVisibility;
    /** Whether a booking holds a conflict not yet chosen, or a number outside its form's bounds. */
    readonly conflicted: (id: string) => boolean;
    readonly bounded: (id: string) => boolean;
}

/** A slot whose resources a board's allocations are on: the panel that holds. */
export interface HolderBoard {
    readonly slot: string;
    readonly panel: Panel;
    /** What one of its resources is called. */
    readonly noun: Noun;
    /** The kinds whose allocations are on it, in the board's order. */
    readonly kinds: readonly KindBoard[];
    readonly resources: readonly ResourceRow[];
    readonly byKey: ReadonlyMap<string, ResourceRow>;
    readonly unit: string;
    /** What the narrowing shows of them. */
    readonly shown: KeyVisibility;
    readonly source: SourceShown;
    /** Its scale over the period, in its own bins; `undefined` for a period of no time. */
    readonly scale: Scale<Date, "time"> | undefined;
    /** Its bins: the scale's. */
    readonly bins: readonly Range[];
    /** Whether its resources keep stock. */
    readonly stocked: boolean;
    /** A resource's stock over the period, a figure a bin, and over the plan day; `undefined` where it keeps none. */
    readonly stock: (key: string) => StockView | undefined;
    readonly today: (key: string) => StockView | undefined;
    /** Every move on a resource that the board read, in time order. */
    readonly moves: (key: string) => readonly StockMove[];
    /** A resource's load on the plan day, where the resources keep no stock and the day is read. */
    readonly loads: SortedLoads | undefined;
}

/** A slot the rail may narrow — a panel's resources, or a kind's requests: what shows of it, its part of the rail, and what hides one of its rows. */
export interface SlotShown { readonly slot: string; readonly noun: Noun; readonly shown: KeyVisibility; readonly source: SourceShown; readonly hidden: SourceHidden }

/** What a booking is given the keyboard by, on a board of several kinds (`bin-focus.ts`): its kind and its key. */
export const bookingFocusId = (kind: string, id: string): string => `${kind}\u0000${id}`;

/** An issue of the board, and the kind whose booking it names: today's, a kind at a time, and a resource's stock's. */
export interface BoardIssue { readonly kind: string; readonly issue: Issue }

/** A booking about to be cut in two (#2095): while `Divide…` is open, its card shows where, and what each part has. */
export interface CutPreview { readonly kind: string; readonly id: string; readonly at: Date; readonly quantity: number }

/** What the board brings into view: after a selection, or a press on a rail's box, which selects nothing. */
export interface PanelFollow {
    readonly nonce: number;
    /** A selection a command made: what is in view stays where it is. */
    readonly soft: boolean;
    /** What to show, where it is not the selection: a panel's booking or resource. */
    readonly thing?: { readonly slot: string; readonly key: string } | undefined;
}

/** The board, as its parts read it. */
export interface PanelsBoard {
    readonly payload: AllocationPayload;
    readonly storageKey: string;
    readonly styles: AllocationStyles;
    readonly format: Formatters;
    readonly words: AllocationWords;
    readonly window: PanelsWindow;
    /** The plan day, and the period holding it. */
    readonly day: Date;
    readonly period: Period;
    readonly range: Range;
    /** The booking kinds, in the board's order, and one by its slot. */
    readonly kinds: readonly KindBoard[];
    readonly kindOf: (slot: string) => KindBoard | undefined;
    readonly holders: readonly HolderBoard[];
    readonly holderOf: (slot: string) => HolderBoard | undefined;
    /** Every slot the rail may narrow, by its name. */
    readonly slots: ReadonlyMap<string, SlotShown>;
    readonly bookings: BookingsByKind;
    readonly editing: AllocationEditing | undefined;
    /** What is selected, and what sets it: a command's `soft`ly, and an inspection, which opens Details. */
    readonly selection: PanelSelection | undefined;
    readonly select: (next: PanelSelection | undefined, soft?: boolean) => void;
    readonly inspect: (next: PanelSelection | undefined, soft?: boolean) => void;
    readonly follow: PanelFollow;
    /** The link selected, on the booking selected, and what selects one; Delete unlinks it. */
    readonly link: PanelLinkRef | undefined;
    readonly selectLink: (link: PanelLinkRef) => void;
    /** Gives a booking the keyboard as it is drawn: its element takes it with `useBookingFocusTarget(bookingFocusId(kind, id))`. */
    readonly focusBooking: (kind: string, id: string) => void;
    /** The resources the selection is on, and how a booking is joined to it. */
    readonly focus: Focus | undefined;
    readonly linked: (kind: string, id: string) => Linked | undefined;
    /** Whether the day takes a gesture, and whether what main shows is retained while it is read again (#1398, CL8). */
    readonly editable: boolean;
    readonly retained: boolean;
    /** Whether main is too narrow for two panels (#2097): one shows at a time, and nothing is dragged. */
    readonly narrow: boolean;
    /** What the records' read says of the time in view. */
    readonly read: PeriodRead;
    readonly current: boolean;
    /** Whether the period has no row and no booking yet: a banner over the board says so, and no panel says it again. */
    readonly notStarted: boolean;
    readonly issues: readonly BoardIssue[];
    /** Each panel's summary (#2113), as the app works it out over the drafted board; and the legend of those drawn, every stage once. */
    readonly summaries: PanelSummaries;
    readonly bars: BarLegendData | undefined;
    /** Colour by (east-workspace#2172): its control, its legend, and the look of each booking and each request. */
    readonly color: ColorBy;
    readonly refusals: readonly ScheduleRefusal[];
    /** What the runs of the app's optimiser left on the bookings, by kind and then by key, until Save (#1409); and whether a run's highlight is on. */
    readonly optimised: PanelsOptimised | undefined;
    readonly lit: boolean;
    /** Where each open panel's changes are, which a run about to land brings into view (`run-landing.ts`). */
    readonly runPlaces: RunPlaces;
    /** The rows open to their moves, on the panel that holds and in its ledger. */
    readonly isOpen: (slot: string, key: string) => boolean;
    readonly toggleRow: (slot: string, key: string) => void;
    /** `Divide…`'s preview, and what sets it. */
    readonly cut: CutPreview | undefined;
    readonly setCut: (cut: CutPreview | undefined) => void;
    /** Says why something was refused, over the board. */
    readonly refuse: (why: string) => void;
    /** A refused drop's reason, which the Inspector says at its top until the next action, and what lets it go. */
    readonly refusal: Refusal | undefined;
    readonly dismissRefusal: () => void;
    /** The Library card picked, whose fits show as a drag's do, and what picks one. */
    readonly pick: PanelCardGrip | undefined;
    readonly setPick: (pick: PanelCardGrip | undefined) => void;
    /** The booking whose resource Chooser is open in the Inspector; and what opens it there, selecting the booking. */
    readonly chooser: { readonly kind: string; readonly id: string } | undefined;
    readonly choose: (booking: { readonly kind: string; readonly id: string } | undefined) => void;
    /** The board's drags; and what a click does that stands for one — a picked card's, on a place it goes: its verdict run, or its refusal said. */
    readonly drag: PanelsDrag;
    readonly drop: (grip: PanelGrip, target: PanelTarget) => void;
    /** Makes a day the plan day. */
    readonly toDay: (day: Date) => void;
    /** Opens a panel with a thing of its in view: nothing is selected. */
    readonly reveal: (slot: string, key: string) => void;
}

// ── Colour by (east-workspace#2172) ──

/** The answers of an item no row is held of: a request the app no longer lists, a booking gone. */
export const NO_COLORS: ItemColors = [];
/** What Colour by names a slot's requests by, apart from a booking kind of the same name. */
const requestsKind = (slot: string): string => `requests\u0000${slot}`;

/**
 * The board's kinds of item, as Colour by takes them: its booking kinds, in the board's order, then its requests, each slot of
 * them once, whichever kinds book from it.
 *
 * @param payload - The payload's booking kinds
 * @returns Each kind, its colourings, and the source of the slice its rows come through
 */
export function colorKinds({ kinds }: Pick<AllocationPayload, "kinds">): ColorByOptions["kinds"] {
    const requests = new Map(kinds.map(({ source, requestColorings }) => [source, { key: requestsKind(source), colorings: requestColorings, source }] as const));
    return [...kinds.map(({ booking: { kind } }) => ({ key: kind.key, colorings: kind.colorings })), ...requests.values()];
}

/**
 * A booking's look while a colouring is on: on its card, its Table chip and its row in the side rail.
 *
 * @param board - The board
 * @param kind - The booking's kind
 * @param id - Its key
 * @param filled - Whether its state fills it, or it has no box to fill: its swatch alone shows the colour
 * @returns Its look; `undefined` with none on
 */
export const bookingLook = ({ color }: Pick<PanelsBoard, "color">, { slot, colorsOf }: Pick<KindBoard, "slot" | "colorsOf">, id: string, filled: boolean): ItemLook | undefined =>
    color.look(slot, colorsOf(id), { filled });

/**
 * A request's look while a colouring is on: on its Library card.
 *
 * @param color - Colour by's looks
 * @param value - The request's kind, as it sees the board
 * @param request - Its key
 * @param filled - Whether its card's state fills it: its swatch alone shows the colour
 * @returns Its look; `undefined` with none on
 */
export const requestLook = ({ look }: Pick<ColorBy, "look">, { source, requestColors }: Pick<AllocationValue, "source" | "requestColors">, request: string, filled: boolean): ItemLook | undefined =>
    look(requestsKind(source), requestColors.get(request) ?? NO_COLORS, { filled });

/** An element's title, its colour in words the last line of it. */
export const colorTitle = (title: string, look: Pick<ItemLook, "said"> | undefined): string => look?.said === undefined ? title : `${title}\n${look.said}`;

/** A quantity in a kind's unit, in e3-ui's words, a true minus below nothing: `24 pal`, `−3 pal`. */
export const quantityText = (value: number, unit: string): string => signed(allocationWords().quantity(value, unit));

/** A time as the board writes it, and a day: `09:30`, `Tue 11`. */
export const timeText = (at: Date): string => formatDatePattern("HH:mm", at);
export const dayText = (at: Date): string => formatDatePattern("ddd DD", at);

/** What a panel's own times are said by: whether it draws the period across, and its bin. */
export type TimeOf = Pick<KindBoard, "across" | "bin">;

/** When a booking of a kind starts, in words: its time of day; or, in a panel that runs across, its day, and its time where a bin is under a day. */
export const startText = ({ across, bin }: TimeOf, at: Date): string => !across ? timeText(at) : bin < 86_400_000 ? `${dayText(at)} · ${timeText(at)}` : dayText(at);

/** What a bin is called, and what a count of them is: a day, a half day, an hour, else a bin. */
export const binNoun = (bin: number): Noun => bin === 86_400_000 ? { one: "Day", other: "Days", article: "a" } : bin === 43_200_000 ? { one: "Half day", other: "Half days", article: "a" }
    : bin === 3_600_000 ? { one: "Hour", other: "Hours", article: "an" } : { one: "Bin", other: "Bins", article: "a" };

/** What a lane takes in a bin: `max 120 t a day`. */
export const mostText = ({ bin }: Pick<KindBoard, "bin">, max: number, unit: string): string => `max ${quantityText(max, unit)} ${a(binNoun(bin))}`;

/** Where a booking stands, in words: `Mon 10 – Wed 12 · 3 days`, or, in bins under a day, `Mon 10 · 12:00 · 4 half days`. */
export function standText(kind: TimeOf, { at, bins }: { readonly at: Date; readonly bins: number }): string {
    const last = new Date(at.getTime() + (bins - 1) * kind.bin), long = counted(bins, binNoun(kind.bin));
    return kind.bin < 86_400_000 || bins === 1 ? `${startText(kind, at)} · ${long}` : `${startText(kind, at)} – ${startText(kind, last)} · ${long}`;
}

/** When something is, seen from a day: its time that day, else its day. */
export const whenText = (at: Date, day: Date): string => sameDay(at, day) ? timeText(at) : dayText(at);

const STEP_WORDS = { minutes: "min", hours: "h", days: "day", weeks: "week", months: "month" } as const;

/** A step in words, as a panel's row and a stepper say it: `30 min`, `4 h`, `1 day`, `2 weeks`. */
export function stepText(step: TimeStep): string {
    const n = allocationWords().quantity(step.value, ""), word = STEP_WORDS[step.type];
    return `${n} ${word}${(word === "day" || word === "week" || word === "month") && compareFloat(step.value, 1) !== 0 ? "s" : ""}`;
}

/**
 * How long some bins are, in words: `1.5 h`, `45 min`.
 *
 * @param ms - The length, in milliseconds
 * @returns The words: hours from an hour up
 */
export function lengthText(ms: number): string {
    const minutes = ms / 60_000;
    return minutes < 60 ? `${allocationWords().quantity(minutes, "")} min` : `${allocationWords().quantity(minutes / 60, "")} h`;
}

/**
 * How far a panel of resources that keep no stock reaches around the plan day: as many whole days before it, and from it on,
 * as the board's horizon says, so what is held for days shows whole.
 *
 * @param horizon - The board's horizon
 * @param day - The plan day
 * @returns The stretch; the plan day alone at least
 */
export function aroundDay({ before, after }: AllocationPayload["settings"]["horizon"], day: Date): Range {
    const days = (step: TimeStep) => Math.round(Number(allocationWords().ms(step)) / DAY);
    return { from: new Date(day.getTime() - Math.max(0, days(before)) * DAY), to: new Date(day.getTime() + Math.max(1, days(after)) * DAY) };
}

/** Whether a panel's bins run over more than a day: they are said by their day, and the plan day is one stretch of them. */
export const severalDays = (bins: readonly Range[]): boolean => bins.length > 0 && bins[bins.length - 1]!.to.getTime() - bins[0]!.from.getTime() > DAY;

/** A bin of a panel that runs across, in words: its time over a day alone, else its day, and its time where it is under a day long. */
export const binText = (bins: readonly Range[], { from, to }: Range): string =>
    !severalDays(bins) ? timeText(from) : to.getTime() - from.getTime() < DAY ? `${dayText(from)} ${timeText(from)}` : dayText(from);

/** What each resource says of the plan day, by the loads it is worked out from: said once a day as drafted. */
const lines = new WeakMap<SortedLoads, Map<string, ResourceLine>>();
/**
 * What a resource that keeps no stock says of the plan day: its load, or what it takes, and whether it is over its most or runs
 * into its next job.
 *
 * @param holder - Its panel
 * @param day - The plan day
 * @param key - The resource
 * @returns Its line; `undefined` for one that keeps stock, or is none of the panel's
 */
export function loadLine({ loads, byKey, unit, kinds }: Pick<HolderBoard, "loads" | "byKey" | "unit" | "kinds">, day: Date, key: string): ResourceLine | undefined {
    const load = loads?.get(key), resource = byKey.get(key);
    if (loads === undefined || load === undefined || resource === undefined) return undefined;
    const said = lines.get(loads) ?? new Map<string, ResourceLine>();
    lines.set(loads, said);
    const line = said.get(key) ?? allocationWords().line(day, resource, load, unit, lower(kinds[0]!.value.labels.reserved));
    said.set(key, line);
    return line;
}

/** A panel that holds' bin in a period, and the scale its bins and its ruler are drawn by. */
export interface HolderScale { readonly scale: Scale<Date, "time"> | undefined; readonly bins: readonly Range[] }

/** Whether a step is under a day: its bins are said by their time, else by their day. */
const underDay = (step: TimeStep): boolean => step.type === "minutes" || step.type === "hours" || (step.type === "days" && step.value < 1);

/**
 * A panel that holds' bins over the period (§5.5): its own step in it, from the period's start — a day's from the hour the
 * panel opens, to the hour it closes.
 *
 * @param panel - The panel: its step in each period, and its hours
 * @param period - The period
 * @param range - The period holding the plan day
 * @param now - The instant the now line marks
 * @param around - The days it reaches over in place of the plan day ({@link aroundDay}), for resources that keep no stock
 * @returns The scale, and its bins
 */
export function holderScale(panel: Panel, period: Period, range: Range, now: Date | undefined, around?: Range): HolderScale {
    const every = panel.every[period], hour = 3_600_000, day = period === "day" && around === undefined;
    const min = day ? new Date(range.from.getTime() + panel.hours.from * hour) : (around ?? range).from;
    const max = day ? new Date(range.from.getTime() + panel.hours.to * hour) : (around ?? range).to;
    const scale = timeScale({ window: { min, max }, resolution: "day", step: timeStepOf(every, min), now, format: underDay(every) ? "HH:mm" : "ddd DD" });
    return { scale, bins: scale?.buckets.map(({ start, end }) => ({ from: start, to: end })) ?? [] };
}

/** The period as a panel's row says it: `Tue 11`, `W19`, `May`. */
export function periodText(period: Period, day: Date): string {
    return period === "day" ? dayText(day) : period === "week" ? `W${isoWeekUTC(day)}` : formatDatePattern("MMM", day);
}

/**
 * What stands after a panel's name on its row (§5.2): a time and its bin on the Timeline, a time and a count in the Table.
 * A panel that books says the plan day's whatever the period.
 *
 * @param board - The board
 * @param slot - The panel's slot
 * @returns The words
 */
export function panelRange(board: Pick<PanelsBoard, "payload" | "window" | "kinds" | "holderOf" | "day" | "period">, slot: string): string {
    const panel = board.payload.panels.find(p => sameKey(p.slot, slot))!, table = board.window.view.layout === "table", holder = board.holderOf(slot);
    const across = board.kinds.find(k => k.across && sameKey(k.lanes, slot));
    if (across !== undefined && table) return `${periodText(board.period, board.day)} · ${counted(across.today.plan.bookings.size, across.value.labels.booking)}`;
    if (holder !== undefined) {
        const last = holder.bins[holder.bins.length - 1];
        // Over days around the plan day, its row says which.
        if (!table && board.period === "day" && last !== undefined && severalDays(holder.bins)) return `${dayText(holder.bins[0]!.from)} – ${dayText(new Date(last.to.getTime() - 1))}`;
        const over = periodText(board.period, board.day);
        return table ? `${over} · ${counted(holder.resources.length, holder.noun)}` : `${over} · ${stepText(panel.every[board.period])}`;
    }
    const kind = board.kinds.find(k => sameKey(k.lanes, slot))!;
    return table ? `${dayText(board.day)} · ${counted(kind.today.plan.bookings.size, kind.value.labels.booking)}` : `${dayText(board.day)} · ${stepText(panel.every.day)}`;
}

/** A resource's first trouble over the period, in words, as its row says it: `2 short at 07:00`, `over max by 6 pal`, or by its day in a week or a month. */
export function troubleText(view: StockView | undefined, unit: string, period: Period): string | undefined {
    const issue = view?.issue;
    if (issue === undefined) return undefined;
    if (issue.type === "over") return `over max by ${quantityText(issue.by, unit)}`;
    return `${quantityText(issue.by, "")} short ${period === "day" ? `at ${timeText(issue.at)}` : `on ${dayText(issue.at)}`}`;
}

/**
 * The stock's troubles as issues of the board (§5.1): each resource's first over the period, a draw's naming the booking that
 * finds too little, more than its most naming what lands with it.
 *
 * @param holder - The slot that holds
 * @param period - The period in view
 * @returns The issues, in the resources' order
 */
export function stockIssues(holder: HolderBoard, period: Period): BoardIssue[] {
    return holder.resources.flatMap((resource): BoardIssue[] => {
        const view = holder.stock(resource.key), issue = view?.issue;
        if (view === undefined || issue === undefined) return [];
        const { move } = issue, when = period === "day" ? timeText(issue.at) : `${dayText(issue.at)} ${timeText(issue.at)}`;
        const text = troubleText(view, holder.unit, period)!;
        const detail = issue.type === "short" && move !== undefined
            ? `${move.label} finds ${quantityText(Math.max(0, move.quantity - issue.by), holder.unit)} of its ${quantityText(move.quantity, "")} at ${when}`
            : `${text}${move === undefined ? "" : ` as ${move.label} lands at ${when}`}`;
        return [{
            kind: move?.kind ?? holder.kinds[0]!.slot,
            issue: {
                kind: variant(issue.type, null), tone: variant("danger", null), title: resource.label, detail,
                booking: move === undefined ? none : some(move.booking), resource: some(resource.key), flag: none, fix: move === undefined ? none : some(variant("choose", null)),
            },
        }];
    });
}

/**
 * The issues of a kind with an amount in each bin over the period in view: a booking with some of it in no bin, and a bin of a
 * lane with more than it takes, which is flagged and never refused.
 *
 * @param kind - The kind
 * @param holder - Its lanes, as what they take
 * @returns The issues
 */
export function acrossIssues(kind: KindBoard, holder: Pick<HolderBoard, "resources" | "bins">): BoardIssue[] {
    return amountIssues({ bookings: kind.today.plan.bookings, lanes: holder.resources, bins: holder.bins, bin: kind.bin, words: {
        quantity: amount => quantityText(amount, kind.context.unit), code: booking => bookingCode(kind.context, booking, kind.value.labels),
        lane: key => kind.value.lanes.find(lane => sameKey(lane.key, key))?.label ?? key, bin: at => startText(kind, at),
    } }).map(issue => ({ kind: kind.slot, issue }));
}

// ── A run of the app's optimiser, as the panels draw it (#1409) ──

/** What the panels read of the runs. */
type RunBoard = Pick<PanelsBoard, "optimised" | "lit">;

/**
 * What a run left on a booking, while the booking is still a draft of it (R17): its operation, and what its hover says.
 *
 * @param board - What the runs left
 * @param kind - The booking's kind
 * @param id - Its key
 * @returns The operation; `undefined` for a booking no run touched, or one back as the record holds it
 */
export function opOf({ optimised }: Pick<PanelsBoard, "optimised">, kind: Pick<KindBoard, "slot" | "plan" | "held" | "domain">, id: string): AllocationBookingOp | undefined {
    const op = optimised?.get(kind.slot)?.ops.get(id), booking = op === undefined ? undefined : kind.plan.bookings.get(id), was = kind.held.bookings.get(id);
    return booking === undefined || (was !== undefined && kind.domain.sameBooking(was, booking)) ? undefined : op;
}

/** A run's mark as an element carries it, its own fill kept: what the `optimise` recipe's landing and highlight draw from. */
export type RunMark = { readonly "data-op"?: AllocationBookingOp["op"]; readonly "data-fill"?: "own" };
/** The mark of an operation; none without one. */
export const runMark = (op: Pick<AllocationBookingOp, "op"> | undefined): RunMark => op === undefined ? {} : { "data-op": op.op, "data-fill": "own" };
/** An element's title, after what a run did to its booking. */
export const runTitle = (op: AllocationBookingOp | undefined, title: string): string => op === undefined ? title : `${op.provenance} · ${title}`;

/** What a run's highlight draws in the panel a kind books into, of the time it draws. */
export interface PanelRun {
    /** Where the bookings the runs moved or removed stood. */
    readonly ghosts: readonly AllocationGhost[];
    /** The lanes whose figures flash: those the latest run changed that day. */
    readonly lanes: ReadonlySet<string>;
}
const NO_RUN: PanelRun = { ghosts: [], lanes: new Set() };

/**
 * What a run's highlight draws in a kind's own panel (§5.14): the ghosts of the plan day, and the lanes it changed there. An
 * answer may change other days of the period, which the panel does not draw.
 *
 * @param board - What the runs left, whether the highlight is on, the plan day and the period in view
 * @param kind - The kind that books into the panel
 * @returns The ghosts and the lanes; none while no highlight is on
 */
export function panelRun({ optimised, lit, day, range }: RunBoard & Pick<PanelsBoard, "day" | "range">, kind: Pick<KindBoard, "slot" | "today" | "across" | "bin">): PanelRun {
    const { slot, today } = kind, marks = optimised?.get(slot);
    if (!lit || marks === undefined) return NO_RUN;
    const ghosts = marks.ghosts.filter(({ at, booking }) => kind.across ? standsIn(booking, kind.bin, range) : sameDay(at, day)), here = new Set(ghosts.map(({ lane }) => lane));
    for (const [id, { lane }] of today.plan.bookings) if (marks.ops.has(id)) here.add(lane);
    return { ghosts, lanes: new Set([...marks.lanes].filter(lane => here.has(lane))) };
}

/** Whether a run added or changed an allocation on a resource, of any kind whose allocations are on it: its figures land and glow with the cards. */
export const resourceRun = ({ optimised, lit }: RunBoard, { kinds }: Pick<HolderBoard, "kinds">, key: string): boolean =>
    lit && kinds.some(({ slot }) => optimised?.get(slot)?.resources.has(key) === true);

/** Whether the latest run booked a request of some kinds, or returned one, for the highlight: the count of their requests flashes. */
export const requestsRun = ({ optimised, lit }: RunBoard, kinds: readonly Pick<KindBoard, "slot">[]): boolean =>
    lit && kinds.some(({ slot }) => optimised?.get(slot)?.requestsChanged === true);

/** The period in view, in words, as a refusal of a run's answer names it: `Tue, May 11, 2027`, a week's days, `May 2027`. */
export function periodWords(format: Pick<Formatters, "weekdayDate" | "monthYear" | "range">, period: Period, day: Date, range: Range): string {
    return period === "day" ? format.weekdayDate(day) : period === "month" ? format.monthYear(day) : format.range(range.from, new Date(range.to.getTime() - 1));
}

/** What a folded panel lists: a booking, or a resource, that shares the selection's allocation. */
export interface RailBox {
    readonly key: string;
    readonly code: string;
    /** Its amount and its unit, apart: a unit that does not fit is dropped whole. */
    readonly amount: string;
    readonly unit: string;
    readonly when: string | undefined;
    readonly look: "card" | "load";
    readonly linked: Linked | undefined;
    readonly selected: boolean;
    /** What it is, in full. */
    readonly says: string;
    /** A booking's colour while Colour by is on, on its swatch alone: its row has no box of its own. */
    readonly color: ItemLook | undefined;
}

/** What a rail's boxes are worked out from. */
type BoxBoard = Pick<PanelsBoard, "kinds" | "holderOf" | "selection" | "focus" | "linked" | "day" | "bookings" | "color">;

/** The boxes of a panel that holds: the resources in focus, each with what the booking selected has on it, or the figure it holds on the day. */
function holderBoxes(board: BoxBoard, holder: HolderBoard): RailBox[] {
    const { focus, selection } = board;
    if (focus === undefined || !sameKey(focus.slot, holder.slot)) return [];
    const kind = selection?.type === "booking" ? board.kinds.find(k => sameKey(k.slot, selection.kind)) : undefined;
    const booking = kind === undefined || selection?.type !== "booking" ? undefined : kind.plan.bookings.get(selection.id);
    return [...focus.keys].map((key): RailBox => {
        const name = holder.byKey.get(key)?.label ?? key;
        if (kind === undefined || booking === undefined) {
            const view = holder.today(key), held = view === undefined ? holder.loads?.get(key)?.fill ?? 0 : Math.max(view.opening, ...view.steps.map(step => step.after));
            const amount = quantityText(held, "");
            return { key, code: name, amount, unit: holder.unit, when: undefined, look: "load", linked: undefined, selected: true, says: `${name}: ${quantityText(held, holder.unit)} on ${dayText(board.day)}`, color: undefined };
        }
        const quantity = booking.allocations.get(key) ?? 0, amount = quantityText(kind.flow === "out" ? -quantity : quantity, "");
        return {
            key, code: name, amount, unit: holder.unit, when: whenText(landsOn(booking, key), booking.at), look: "load", linked: "direct", selected: false,
            says: `${name}: ${kind.flow === "in" ? "takes" : "gives"} ${quantityText(quantity, holder.unit)} of ${bookingCode(kind.context, booking, kind.value.labels)}`, color: undefined,
        };
    });
}

/** The boxes of a panel that books: its bookings joined to the selection, by their start, and the booking selected where it is its own. */
function laneBoxes(board: BoxBoard, kind: KindBoard): RailBox[] {
    const { selection, focus } = board;
    if (selection === undefined) return [];
    const boxes: { readonly at: Date; readonly box: RailBox }[] = [];
    for (const [id, booking] of kind.plan.bookings) {
        const selected = selection.type === "booking" && sameKey(selection.kind, kind.slot) && sameKey(selection.id, id), linked = board.linked(kind.slot, id);
        // A booking of another day joined through a resource is on the rail while its day is in view; the one selected always is.
        if (!selected && (linked === undefined || !sameDay(booking.at, board.day))) continue;
        const quantity = selected || focus === undefined ? booking.quantity : onFocus(booking, focus), code = bookingCode(kind.context, booking, kind.value.labels);
        const lane = kind.value.lanes.find(l => sameKey(l.key, booking.lane))?.label ?? booking.lane;
        boxes.push({ at: booking.at, box: {
            key: id, code, amount: quantityText(quantity, ""), unit: kind.context.unit, when: whenText(booking.at, board.day), look: "card", linked, selected,
            says: `${code} · ${quantityText(quantity, kind.context.unit)} · ${lane} ${whenText(booking.at, board.day)}`, color: bookingLook(board, kind, id, true),
        } });
    }
    return boxes.sort((a, b) => a.at.getTime() - b.at.getTime() || compareString(a.box.code, b.box.code)).map(({ box }) => box);
}

/**
 * What a folded panel lists on its rail (§5.3): with something selected, what the panel has that shares its allocation, and the
 * selection itself where it is in the panel; with nothing, no box, and the badge says the panel's total.
 *
 * @param board - The board
 * @param slot - The panel's slot
 * @returns The boxes, and the panel's total
 */
export function railBoxes(board: BoxBoard, slot: string): { readonly boxes: readonly RailBox[]; readonly total: number; readonly totalSays: string } {
    // A slot that both books and is allocated to is its bookings'.
    const holder = board.kinds.some(k => sameKey(k.lanes, slot)) ? undefined : board.holderOf(slot);
    if (holder !== undefined) return { boxes: holderBoxes(board, holder), total: holder.resources.length, totalSays: counted(holder.resources.length, holder.noun) };
    const kind = board.kinds.find(k => sameKey(k.lanes, slot))!, total = kind.today.plan.bookings.size;
    return { boxes: laneBoxes(board, kind), total, totalSays: counted(total, kind.value.labels.booking) };
}

/**
 * The focus chip's words after its resource (§5.4, A13): how many of each kind's bookings are on the resources in focus that
 * day, what they come to where the resource holds a day's load, and why its row is not shown.
 *
 * @param board - The board
 * @param hidden - Why the narrowing leaves the resource's row out, as far as e3 has said; `undefined` while it is shown
 * @returns `1 booking · 2 runs`, `3 bookings · 31 m³ · hidden by Filters`, or `nothing on Tue 11`; `undefined` with nothing in focus
 */
export function focusText(board: Pick<PanelsBoard, "kinds" | "holderOf" | "focus" | "day">, hidden?: HiddenWhy): { readonly name: string; readonly meta: string } | undefined {
    const { focus } = board, holder = focus === undefined ? undefined : board.holderOf(focus.slot);
    // A board of one panel, run across, has nothing beside it that the selection joins.
    if (focus === undefined || holder === undefined || holder.kinds.every(({ across }) => across)) return undefined;
    const [first] = focus.keys, name = focus.keys.size > 1 ? `${focus.keys.size} ${other(holder.noun)}` : holder.byKey.get(first!)?.label ?? first!;
    const parts = holder.kinds.flatMap(kind => {
        const n = [...kind.today.plan.bookings.values()].filter((booking: Booking) => [...booking.allocations.keys()].some(key => focus.keys.has(key))).length;
        return n === 0 ? [] : [counted(n, kind.value.labels.booking)];
    });
    if (parts.length === 0) parts.push(`nothing on ${dayText(board.day)}`);
    else if (holder.loads !== undefined) parts.push(quantityText([...focus.keys].reduce((sum, key) => sum + (holder.loads!.get(key)?.fill ?? 0), 0), holder.unit));
    if (hidden !== undefined) parts.push(hidden === "filters" ? "hidden by Filters" : notOnPageText([]));
    return { name, meta: parts.join(" · ") };
}


/**
 * Bookings of a kind with an end that stand over one another in a lane, as stored (§5.1): a lane takes one at a time, so no
 * gesture makes two, but a record may hold them. Drawn as they stand, and raised once a pair.
 *
 * @param kind - The kind
 * @returns A warning a pair, earliest first, naming the later booking
 */
export function laneOverlapIssues(kind: KindBoard): BoardIssue[] {
    // Those with an amount in each bin may stand over one another: what a lane takes is an amount a bin.
    if (!kind.value.booking.span || kind.value.booking.amounts) return [];
    const items = [...kind.today.plan.bookings].map(([id, booking]): ScheduleItemValue => ({
        kind: kind.slot, key: id, title: bookingCode(kind.context, booking, kind.value.labels), start: some(asTimeInstant(booking.at)),
        end: booking.end.type === "some" ? some(asTimeInstant(booking.end.value)) : none, resource: some({ kind: kind.lanes, key: booking.lane }),
        status: none, minutes: 0n, length: 0, due: none, locked: none, colors: kind.colorsOf(id),
    }));
    return scheduleOverlaps([items]).pairs.map(({ first, second, to }): BoardIssue => {
        const lane = second.resource.type === "some" ? second.resource.value.key : "", until = timeOfSchedule(to);
        return { kind: kind.slot, issue: {
            kind: variant("overlap", null), tone: variant("warning", null), title: second.title,
            detail: `${first.title} is in ${kind.value.lanes.find(l => sameKey(l.key, lane))?.label ?? lane}${until === undefined ? "" : ` until ${timeText(until)}`}`,
            booking: some(second.key), resource: none, flag: none, fix: none,
        } };
    });
}
