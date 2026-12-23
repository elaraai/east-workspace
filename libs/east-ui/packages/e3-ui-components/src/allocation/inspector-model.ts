/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Inspector's words and figures (`Allocation Spec.md` §9.8, A55–A64, A85,
 * A86, A89), pure: a booking's, a reservation's, a slot's and a resource's status,
 * its banners and its facts, the summary's counts, the issues' groups and the
 * drop list's head — each from e3-ui's figures (the loads, the lines, the
 * checks) or the fit's answer, in the mock's words and the board's nouns. The
 * renderer computes no figure of its own.
 *
 * @packageDocumentation
 */

import type { SortedMap, option } from "@elaraai/east";
import { formatDatePattern } from "@elaraai/east-ui-components/internal";
import { rankOf, type Grip, type LibraryGrip } from "./drag.js";
import { bookedElsewhere, compareDate, compareFloat, compareString, allocationsOf, unavailableLine, type Booking, type Context, type Day, type Fit, type FitReading, type FitResult,
    type Issue, type Load, type ResourceLine, type ResourceRow, type Slot, type TimeStep } from "./model.js";
import { DEFAULT_NOUNS, a, counted, lower, one, other, type Noun, type Nouns } from "./nouns.js";
import { countedIssues, issueParts } from "./toolbar.js";

/** A day, in milliseconds. */
const DAY_MS = 86_400_000;
/** A pending answer's line: the fit has not said yet (F2). */
export const CHECKING = "checking fits…";

/** The words the inspector is written with. */
export interface InspectorWords {
    nouns: Nouns;
    /** A quantity with the board's unit (`21 m³`), and a number without it. */
    quantity: (value: number) => string;
    number: (value: number) => string;
    /** A lane's label. */
    lane: (key: string) => string;
    /** A booking's key as its row draws it (`KindKeys.drawnOfText`, east-workspace#2079), never as East prints it. */
    key: (id: string) => string;
    /** A resource's load, naming the limit it breaks (A19): e3-ui's. */
    load: (fill: number, resource: ResourceRow) => string;
    /** When a booking starts, and where or how long it is, where its time of day and its lane do not say it: `Mon 10`, `3 days`. */
    start?: ((at: Date) => string) | undefined;
    span?: ((booking: Booking) => string) | undefined;
}

/** A head's status (A56, A60–A62): its word and tone, a draft's ring, and a draft's chip. */
export interface InspectorStatus {
    word: string;
    tone: "neutral" | "success" | "warning" | "info";
    ring: boolean;
    pending: "new" | "pending" | undefined;
}

const dayText = (at: Date) => formatDatePattern("ddd D", at);
const timeText = (at: Date) => formatDatePattern("HH:mm", at);
/** The last day a span holds, the day before its end: a job ending at Sat 8's start was released Fri 7. */
const lastDay = (to: Date) => dayText(new Date(to.getTime() - 1));
/** A duration's unit, as a hold's length says it (`8-day hold`) and as a step says it (`± 1 h`). */
const HOLD_UNIT = { minutes: "minute", hours: "hour", days: "day", weeks: "week", months: "month" } as const;
const STEP_UNIT = { minutes: "min", hours: "h", days: "d", weeks: "wk", months: "mo" } as const;

/** A request's code: its label, else its key. */
export function codeOf(context: Context, request: string): string {
    return context.requests.get(request)?.label ?? request;
}

/** A booking's code: its request's, or the board's `Reserved` for a reservation (A16). */
export function bookingCode(context: Context, booking: Booking, nouns: Nouns): string {
    return booking.request.type === "some" ? codeOf(context, booking.request.value) : nouns.reserved;
}

/** A resource's name. */
const nameOf = (context: Context, key: string) => context.resources.get(key)?.label ?? key;

/** Whether two bookings are on the same resources, whatever each holds there: a link the draft changed is a change of these. */
function sameResources(a: Booking["allocations"], b: Booking["allocations"]): boolean {
    const x = [...a.keys()], y = [...b.keys()];
    return x.length === y.length && x.every((key, i) => key === y[i]);
}

/**
 * A booking's status (A56): what its draft changed — `Added`, `Moved`,
 * `Allocated` (its resources), `Edited · unsaved` (anything else: its
 * quantity, its row's own fields), and with no resource `Not linked · unsaved`, as the
 * mock's — else `Not linked`, `Check` (a resource of it over max or held into
 * its next job) or `Committed`.
 *
 * @param booking - The booking as drafted
 * @param committed - The booking as the day holds it; `undefined` for a new one
 * @param sameBooking - Whether two bookings are the same
 * @param lines - The lines of the resources it is on
 * @param nouns - The board's words
 * @returns Its status
 */
export function bookingStatus(booking: Booking, committed: Booking | undefined, sameBooking: (a: Booking, b: Booking) => boolean, lines: readonly ResourceLine[], nouns: Nouns = DEFAULT_NOUNS): InspectorStatus {
    const linked = booking.allocations.size > 0;
    if (committed === undefined || !sameBooking(committed, booking)) {
        const word = !linked ? "Not linked · unsaved" : committed === undefined ? "Added · unsaved"
            : committed.lane !== booking.lane || compareDate(committed.at, booking.at) !== 0 ? "Moved · unsaved"
                : !sameResources(committed.allocations, booking.allocations) ? `${nouns.groups.allocated} · unsaved` : "Edited · unsaved";
        return { word, tone: "neutral", ring: true, pending: committed === undefined ? "new" : "pending" };
    }
    if (!linked) return { word: "Not linked", tone: "warning", ring: false, pending: undefined };
    if (lines.some(line => line.over || line.overlap)) return { word: "Check", tone: "warning", ring: false, pending: undefined };
    return { word: "Committed", tone: "success", ring: false, pending: undefined };
}

/** A reservation's status (A61): `Reserved`, or what its draft did, `Added · unsaved`, `Moved · unsaved`. */
export function reservationStatus(booking: Booking, committed: Booking | undefined, sameBooking: (a: Booking, b: Booking) => boolean, nouns: Nouns = DEFAULT_NOUNS): InspectorStatus {
    if (committed === undefined) return { word: "Added · unsaved", tone: "neutral", ring: true, pending: "new" };
    if (!sameBooking(committed, booking)) return { word: "Moved · unsaved", tone: "neutral", ring: true, pending: "pending" };
    return { word: nouns.reserved, tone: "info", ring: false, pending: undefined };
}

/** A resource's status (A62): `Check` over max or held into its next job, else `Loading`, `Busy` or `Free`, as its load is. */
export function resourceStatus(load: Load, line: ResourceLine): InspectorStatus {
    if (line.over || line.overlap) return { word: "Check", tone: "warning", ring: false, pending: undefined };
    if (load.state.type === "loading") return { word: "Loading", tone: "info", ring: false, pending: undefined };
    if (load.state.type === "busy") return { word: "Busy", tone: "neutral", ring: false, pending: undefined };
    return { word: "Free", tone: "success", ring: false, pending: undefined };
}

/** One issue's banner (A56, A62): the shared banner's status, its word and its sentence. */
export interface InspectorBanner { status: "neutral" | "warning" | "error"; title: string; text: string }

/** A resource as a booking's or its own inspector reads it: its row, its load and its line. */
export interface ResourceAt { row: ResourceRow; load: Load; line: ResourceLine }

/**
 * The banners of what is inspected (A56, A62): a banner per counted issue —
 * warning or danger — about the booking (`Not linked`, `Partly allocated`, the
 * app's), then about each resource it is on, or the resource inspected (`Over
 * max`, `Under min`, `Overlaps the next job`, the app's); the built-in ones in
 * the mock's sentences, the app's its title's kind and its detail.
 *
 * @param args - The issues, the booking if one is inspected, its resources, the plan day and the words; and what a booking not
 *   linked is linked to, a gap where it is not said
 * @returns The banners, in order
 */
export function bannersOf(args: { issues: readonly Issue[]; booking?: { id: string; code: string } | undefined; resources: readonly ResourceAt[]; day: Date; words: InspectorWords; links?: string | undefined }): InspectorBanner[] {
    const { booking, resources, day, words, links = "a gap" } = args;
    const { nouns } = words;
    const issues = countedIssues(args.issues);
    const status = (issue: Issue) => issue.tone.type === "danger" ? "error" as const : "warning" as const;
    const taken = new Set<Issue>();
    const out: InspectorBanner[] = [];
    // Any other: its kind's name and its detail.
    const plain = (issue: Issue) => out.push({ status: status(issue), title: kindLabel(issue), text: issue.detail });
    if (booking !== undefined) {
        const about = issues.filter(i => i.booking.type === "some" && i.booking.value === booking.id);
        for (const issue of about) {
            taken.add(issue);
            if (issue.kind.type === "unlinked") {
                out.push({ status: status(issue), title: "Not linked", text: `${booking.code} has no ${one(nouns.resource)}. Link it to ${links} that fits, or it stays unplaced.` });
            } else plain(issue);
        }
    }
    for (const { row, load, line } of resources) {
        const about = issues.filter(i => !taken.has(i) && i.resource.type === "some" && i.resource.value === row.key);
        const fill = Math.round(load.fill);
        const hold = load.hold.type === "some" ? load.hold.value : undefined;
        for (const kind of ["over", "under", "overlap"] as const) {
            for (const issue of about.filter(i => i.kind.type === kind)) {
                if (kind === "over") {
                    out.push({ status: status(issue), title: "Over max",
                        text: `${row.label} holds ${words.quantity(fill)} against a ${words.quantity(row.max)} max · ${words.quantity(fill - row.max)} over.` });
                } else if (kind === "under") {
                    out.push({ status: status(issue), title: "Under min",
                        text: `${row.label} holds ${words.quantity(fill)} against a ${words.quantity(row.min)} minimum · ${words.quantity(row.min - fill)} short. Another ${one(nouns.request)} can top it up; Save still works.` });
                } else if (hold !== undefined && line.next.type === "some") {
                    const next = line.next.value;
                    const days = (hold.to.getTime() - day.getTime()) / DAY_MS, into = (hold.to.getTime() - next.start.getTime()) / DAY_MS;
                    out.push({ status: status(issue), title: "Overlaps the next job",
                        text: `The ${words.number(days)}-day ${lower(nouns.hold)} on ${row.label} runs to ${lastDay(hold.to)}, ${words.number(into)} d into the job planned ${dayText(next.start)}.` });
                } else out.push({ status: status(issue), title: "Overlaps the next job", text: issue.detail });
                taken.add(issue);
            }
        }
        for (const issue of about.filter(i => !taken.has(i))) { taken.add(issue); plain(issue); }
    }
    return out;
}

/** A resource's facts on `88px 1fr` (A58, A62): what held it before, its hold, and its next fill. */
export interface ResourceFacts {
    before: string;
    /** Its hold today; `absent` when it holds nothing and is not busy (`not started`). */
    hold: { text: string; absent: boolean };
    /** Its next fill; `warn` when its hold runs into it. */
    next: { text: string; warn: boolean };
}

/**
 * A resource's facts (A58, A62), which the inspector labels in the app's words — its prior job, its hold and its next
 * job: the job before (`job C-3142 · released Fri 7`, or `empty in the plan`), the hold (`Tue 11 to Tue 18 · 8 d`;
 * `busy until Fri 14`, or `not started`), the next job (`Mon 17 · hold overlaps it by 2 d`, `Wed 19 · 1 d spare`,
 * with the resource's note, or `none planned to Thu 20`).
 *
 * @param at - The resource, its load and its line
 * @param day - The plan day
 * @param horizonEnd - The end of the Timeline's resource axis: what `none planned to` names
 * @param words - The words
 * @returns Its facts
 */
export function factsOf({ row, load, line }: ResourceAt, day: Date, horizonEnd: Date, words: InspectorWords): ResourceFacts {
    // What held it before: the job that started on or before the day and ended last.
    let prior: ResourceRow["jobs"][number] | undefined;
    for (const job of row.jobs) {
        if (compareDate(job.start, day) <= 0 && (prior === undefined || compareDate(job.end, prior.end) > 0)) prior = job;
    }
    const before = prior === undefined ? "empty in the plan" : `job ${prior.label} · released ${lastDay(prior.end)}`;
    const span = load.hold.type === "some" ? load.hold.value : undefined;
    const hold = span !== undefined
        ? { text: `${dayText(day)} to ${lastDay(span.to)} · ${words.number((span.to.getTime() - day.getTime()) / DAY_MS)} d`, absent: false }
        : load.state.type === "busy" ? { text: line.text, absent: false } : { text: "not started", absent: true };
    let next: ResourceFacts["next"];
    if (line.next.type === "some") {
        const job = line.next.value;
        const after = span === undefined ? ""
            : line.overlap ? ` · ${lower(words.nouns.hold)} overlaps it by ${words.number((span.to.getTime() - job.start.getTime()) / DAY_MS)} d`
                : ` · ${words.number((job.start.getTime() - span.to.getTime()) / DAY_MS)} d spare`;
        next = { text: `${dayText(job.start)}${after}${row.note.type === "some" ? ` · ${row.note.value}` : ""}`, warn: line.overlap };
    } else next = { text: `none planned to ${lastDay(horizonEnd)}`, warn: false };
    return { before, hold, next };
}

/** A resource's group line (A58, A62): `Hall B · min 20 m³ · max 40 m³`. */
export function groupLine(row: ResourceRow, words: InspectorWords): string {
    return [row.group.type === "some" ? row.group.value : "", `min ${words.quantity(row.min)}`, `max ${words.quantity(row.max)}`].filter(p => p !== "").join(" · ");
}

/** A resource's batch line (A58): `Batched · 3 bookings · 31 m³`, or `One booking fills it.` */
export function batchLine(load: Load, words: InspectorWords): string {
    const bookings = Number(load.bookings);
    return bookings > 1 ? `Batched · ${counted(bookings, words.nouns.booking)} · ${words.quantity(Math.round(load.fill))}` : `One ${one(words.nouns.booking)} fills it.`;
}

/** A booking on a resource today (A58, A62): its time, lane, code and what it puts there, and its tooltip. */
export interface Mate { id: string; time: string; lane: string; code: string; quantity: string; tip: string }

/**
 * A resource's bookings today, by time (A58, A62): each its allocation there, a
 * reservation's `reserved`; its tooltip `Booking 3113 · …` (`Booking new` for a new one).
 *
 * @param plan - The day as drafted
 * @param held - The day as the record holds it
 * @param resource - The resource
 * @param context - Every request and resource
 * @param words - The words
 * @returns Its bookings
 */
export function matesOf(plan: Day, held: Day | undefined, resource: string, context: Context, words: InspectorWords): Mate[] {
    return [...plan.bookings].filter(([, booking]) => booking.allocations.has(resource))
        .sort(([x, a], [y, b]) => compareDate(a.at, b.at) || compareString(x, y))
        .map(([id, booking]) => {
            const meta = booking.request.type === "some" ? context.requests.get(booking.request.value)?.meta : undefined;
            return {
                id, time: (words.start ?? timeText)(booking.at), lane: words.span?.(booking) ?? words.lane(booking.lane), code: bookingCode(context, booking, words.nouns),
                quantity: booking.request.type === "none" ? lower(words.nouns.reserved) : words.quantity(booking.allocations.get(resource)!),
                tip: `${words.nouns.booking.one} ${held?.bookings.has(id) === true ? words.key(id) : "new"}${meta?.type === "some" ? ` · ${meta.value}` : ""}`,
            };
        });
}

/**
 * A draft's `was` line (A59, A61): `was K-108 · B-2 10:35`, `was not linked ·
 * B-2 10:35`, or `new booking · not in the plan yet`.
 *
 * @param committed - The booking as the day holds it; `undefined` for a new one
 * @param context - Every resource
 * @param words - The words
 * @returns The line
 */
export function wasLine(committed: Booking | undefined, context: Context, words: InspectorWords): string {
    if (committed === undefined) return "new booking · not in the plan yet";
    if (words.start !== undefined) return `was ${words.lane(committed.lane)} from ${words.start(committed.at)}${words.span === undefined ? "" : ` · ${words.span(committed)}`}`;
    const first = allocationsOf(committed)[0];
    return `was ${first === undefined ? "not linked" : nameOf(context, first.key)} · ${words.lane(committed.lane)} ${timeText(committed.at)}`;
}

/**
 * The Booking time stepper's help (A57): `B-1 bookings at :15 · ± 1 h, 00–23 on Tue
 * 11` — the lane's offset, its step, its first and last slot's hours and the
 * plan day.
 *
 * @param slots - The lane's slots, in time order
 * @param lane - The lane's key
 * @param every - The slot spacing
 * @param day - The plan day
 * @param words - The words
 * @returns The help line
 */
export function stepHelp(slots: readonly Slot[], lane: string, every: TimeStep, day: Date, words: InspectorWords): string {
    const first = slots[0]?.at, last = slots[slots.length - 1]?.at;
    if (first === undefined || last === undefined) return "";
    return `${words.lane(lane)} ${other(words.nouns.booking)} at :${formatDatePattern("mm", first)} · ± ${words.number(every.value)} ${STEP_UNIT[every.type]}, `
        + `${formatDatePattern("HH", first)}–${formatDatePattern("HH", last)} on ${dayText(day)}`;
}

/** One booking a free slot or a reservation offers (A60, A61): a request to book, or a committed booking the drafts removed. */
export interface BookOption {
    key: string;
    grip: Extract<LibraryGrip, { kind: "request" | "removed" }>;
    code: string;
    quantity: string;
    /** Its line: its meta, and `overdue` (in warn) or `removed from plan`. */
    line: string;
    warn: boolean;
}

/**
 * What a free slot or a reservation can book (A60, A61), as the Library lists
 * them (A51): the requests still to book, overdue first, then the committed
 * bookings the drafts removed — of the requests the narrowing shows (A99).
 *
 * @param args - The day as drafted and as the record holds it, every request, the plan day, the requests shown, the words and the requests the app says are booked
 * @returns The bookings, in order
 */
export function bookOptions(args: { plan: Day; held: Day | undefined; context: Context; day: Date; shown: option<ReadonlySet<string>>; words: InspectorWords; booked?: ReadonlySet<string> | undefined }): BookOption[] {
    const { plan, held, context, day, shown, words } = args;
    const shows = (key: string) => shown.type === "none" || shown.value.has(key);
    const booked = new Set<string>();
    for (const [, booking] of plan.bookings) if (booking.request.type === "some") booked.add(booking.request.value);
    const removed = [...(held?.bookings ?? [])].filter(([id, booking]) => booking.request.type === "some" && !plan.bookings.has(id));
    const removedRequests = new Set(removed.map(([, booking]) => booking.request.type === "some" ? booking.request.value : ""));
    const overdue = (key: string) => { const due = context.requests.get(key)?.due; return due?.type === "some" && compareDate(due.value, day) < 0; };
    const elsewhere = bookedElsewhere(args.booked, held), toBook = [...context.requests.keys()].filter(key => !booked.has(key) && !removedRequests.has(key) && !elsewhere.has(key) && shows(key));
    const out: BookOption[] = [];
    for (const late of [true, false]) {
        for (const key of toBook.filter(k => overdue(k) === late)) {
            const request = context.requests.get(key)!;
            out.push({ key: `request:${key}`, grip: { kind: "request", request: key }, code: request.label, quantity: words.quantity(request.quantity),
                line: [request.meta.type === "some" ? request.meta.value : "", late ? lower(words.nouns.groups.overdue) : ""].filter(p => p !== "").join(" · "), warn: late });
        }
    }
    for (const [id, booking] of removed) {
        const key = booking.request.type === "some" ? booking.request.value : "";
        if (!shows(key)) continue;
        const meta = context.requests.get(key)?.meta;
        out.push({ key: `removed:${id}`, grip: { kind: "removed", booking: id }, code: codeOf(context, key), quantity: words.quantity(booking.quantity),
            line: [meta?.type === "some" ? meta.value : "", lower(words.nouns.groups.removed)].filter(p => p !== "").join(" · "), warn: false });
    }
    return out;
}

/** A verdict as a booking's line says it (A61): the fit's reason; refused, `doesn’t fit · …` in warn and Book off; pending, `checking fits…`. */
export function verdictLine(verdict: Fit | undefined): { line: string; warn: boolean; enabled: boolean } {
    if (verdict === undefined) return { line: CHECKING, warn: false, enabled: false };
    return verdict.type === "fits" ? { line: verdict.value.why, warn: false, enabled: true } : { line: `doesn’t fit · ${verdict.value.reason}`, warn: true, enabled: false };
}

/** A reading as a booking's line says it (A61): a verdict's line; pending, `checking fits…`; none coming, `fits unavailable · …` in warn and Book off (F3, rule 10). */
export function readingLine(reading: FitReading): { line: string; warn: boolean; enabled: boolean } {
    if (reading.state === "judged") return verdictLine(reading.verdict);
    return reading.state === "pending" ? verdictLine(undefined) : { line: unavailableLine(reading.why), warn: true, enabled: false };
}

/** One fit a list ranks (A34, A59): its resource, its rank and the fit's reason. */
export interface RankedFit { key: string; rank: number; name: string; why: string }

/**
 * The fits an answer ranks, in the order given, each its reason (A34, A59).
 *
 * @param answer - The fit's answer
 * @param keys - The resources, best first
 * @param context - Every resource
 * @returns The ranked fits
 */
export function rankedFits(answer: FitResult | undefined, keys: readonly string[], context: Context): RankedFit[] {
    return keys.flatMap((key, i) => {
        const fit = answer?.resources.get(key);
        return fit?.type === "fits" ? [{ key, rank: i + 1, name: nameOf(context, key), why: fit.value.why }] : [];
    });
}

/** The three best other fits of a booking's question, its current resource excepted (A59); `undefined` while the answer is on its way. */
export function alternativesOf(answer: FitResult | undefined, current: string | undefined, context: Context): RankedFit[] | undefined {
    return answer === undefined ? undefined : rankedFits(answer, rankOf(answer, current), context);
}

/** One reservation a free slot offers (A60): its resource, what it takes, and the fit's reason after `free` or `loading`. */
export interface ReserveOption { key: string; name: string; range: string; line: string }

/**
 * The five best resources to reserve a free slot on (A60): the fit's answer
 * to a reservation in the slot, the free ones first, each best first — of the
 * resources the narrowing shows (A94).
 *
 * @param answer - The fit's answer to placing a reservation in the slot; `undefined` while it is on its way
 * @param loads - Every resource's load
 * @param context - Every resource
 * @param shown - The resources the narrowing shows
 * @param words - The words
 * @returns The options, or `undefined` while the answer is on its way
 */
export function reserveOptions(answer: FitResult | undefined, loads: SortedMap<string, Load>, context: Context, shown: option<ReadonlySet<string>>,
    words: InspectorWords): ReserveOption[] | undefined {
    if (answer === undefined) return undefined;
    const fits = [...answer.resources].flatMap(([key, fit]) => fit.type === "fits" && context.resources.has(key) && (shown.type === "none" || shown.value.has(key))
        ? [{ key, fit: fit.value, loading: Number(loads.get(key)?.bookings ?? 0n) > 0 }] : []);
    fits.sort((x, y) => Number(x.loading) - Number(y.loading) || compareFloat(y.fit.score, x.fit.score) || compareString(x.key, y.key));
    return fits.slice(0, 5).map(({ key, fit, loading }) => {
        const row = context.resources.get(key)!;
        return { key, name: row.label, range: `${words.number(row.min)}–${words.quantity(row.max)}`, line: `${loading ? "loading" : "free"} · ${fit.why}` };
    });
}

/** One of the summary's counts (A63): its label, its value, its line, and the value's tone. */
export interface SummaryStat { key: string; label: string; value: string; sub: string; tone: "warning" | "brand" | undefined }

/**
 * The summary's four counts (A63): Bookings (`26`, `556 m³ · 0 reserved`), Loading
 * (`21 of 33`, `10 free · 2 busy`), Issues (`3`, `2 overlaps · 1 over max`, or
 * `none`), the refusals holding Save among them (#1525), and Changes (`0`,
 * `all saved`, or `N`, `unsaved · Save is in the toolbar`).
 *
 * @param args - The day as drafted and as the record holds it, every load, every issue, how many refusals hold Save, and the words
 * @returns The counts, in order
 */
export function summaryStats(args: { plan: Day; held: Day | undefined; sameBooking: (a: Booking, b: Booking) => boolean; loads: SortedMap<string, Load>; issues: readonly Issue[]; refused?: number; words: InspectorWords }): SummaryStat[] {
    const { plan, held, sameBooking, loads, issues, refused = 0, words } = args;
    const bookings = [...plan.bookings.values()];
    const booked = bookings.filter(booking => booking.request.type === "some");
    const states = [...loads.values()].map(load => load.state.type);
    const count = (state: Load["state"]["type"]) => states.filter(s => s === state).length;
    const issueCount = countedIssues(issues).length + refused;
    let drafts = 0;
    for (const [id, booking] of plan.bookings) { const was = held?.bookings.get(id); if (was === undefined || !sameBooking(was, booking)) drafts++; }
    for (const [id] of held?.bookings ?? []) if (!plan.bookings.has(id)) drafts++;
    return [
        { key: "bookings", label: words.nouns.booking.other, value: `${booked.length}`, sub: `${words.quantity(Math.round(booked.reduce((n, booking) => n + booking.quantity, 0)))} · ${bookings.length - booked.length} ${lower(words.nouns.reserved)}`, tone: undefined },
        { key: "loading", label: "Loading", value: `${count("loading")} of ${states.length}`, sub: `${count("free")} free · ${count("busy")} busy`, tone: undefined },
        { key: "issues", label: "Issues", value: `${issueCount}`, sub: issueCount > 0 ? issueParts(issues, refused).join(" · ") : "none", tone: issueCount > 0 ? "warning" : undefined },
        { key: "changes", label: "Changes", value: `${drafts}`, sub: drafts > 0 ? "unsaved · Save is in the toolbar" : "all saved", tone: drafts > 0 ? "brand" : undefined },
    ];
}

/** The summary's line under its title (A63): `3 lanes · 33 resources`. */
export function summaryLine(lanes: number, resources: number, nouns: Nouns): string {
    return `${counted(lanes, nouns.lane)} · ${counted(resources, nouns.resource)}`;
}

/**
 * The narrowing's note (A63): `21 of 33 kilns visible · fits, checks and
 * totals include all`, each source the narrowing hides rows of; `undefined`
 * while none does.
 *
 * @param sources - Each narrowed source: how many it shows, of how many, in its noun
 * @returns The note
 */
export function narrowingNote(sources: readonly { shown: number; total: number; noun: Noun }[]): string | undefined {
    const hiding = sources.filter(s => s.shown < s.total);
    return hiding.length === 0 ? undefined
        : `${hiding.map(s => `${s.shown} of ${s.total} ${other(s.noun)}`).join(" · ")} visible · fits, checks and totals include all`;
}

/** The summary's three hints (A89). */
export function summaryHints(nouns: Nouns): string[] {
    return [
        `Select ${a(nouns.booking)} or ${a(nouns.resource)} to inspect it.`,
        `Use the Library to book ${other(nouns.request)} and reserve ${other(nouns.resource)}.`,
        "Changes wait for Save. Undo and Redo are in the toolbar.",
    ];
}

/** One group of the Issues tab (A64): its kind's name, its tone's mark, and its issues. */
export interface IssueGroup { key: string; label: string; tone: "warning" | "danger" | undefined; issues: Issue[] }

/** The built-in groups, in order (A64). */
const BUILT_IN = [
    ["unlinked", "Not linked"], ["unallocated", "Partly allocated"], ["overlap", "Overlaps the next job"], ["over", "Over max"], ["under", "Under minimum"], ["short", "Not enough there"],
] as const;

/** An issue's kind as its group names it (A64): the built-in kinds' words, the app's own name. */
export function kindLabel(issue: Issue): string {
    if (issue.kind.type === "custom") return issue.kind.value;
    const kind = issue.kind.type;
    return BUILT_IN.find(([key]) => key === kind)?.[1] ?? kind;
}

/**
 * The Issues tab's groups (A64): Not linked, Partly allocated, Overlaps the
 * next job, Over max, Under minimum and, where the resources keep stock (#2095), Not enough there, then the app's by their kind's name,
 * as they come — each with every issue of it, counted or not; marked danger,
 * warning, or not at all.
 *
 * @param issues - Every issue, the built-in ones first
 * @returns The groups that have issues, in order
 */
export function issueGroups(issues: readonly Issue[]): IssueGroup[] {
    const toneOf = (list: readonly Issue[]) => list.some(i => i.tone.type === "danger") ? "danger" as const : list.some(i => i.tone.type === "warning") ? "warning" as const : undefined;
    const out: IssueGroup[] = [];
    for (const [kind, label] of BUILT_IN) {
        const list = issues.filter(i => i.kind.type === kind);
        if (list.length > 0) out.push({ key: kind, label, tone: toneOf(list), issues: list });
    }
    const custom = new Map<string, Issue[]>();
    for (const issue of issues) {
        if (issue.kind.type !== "custom") continue;
        const list = custom.get(issue.kind.value) ?? [];
        list.push(issue);
        custom.set(issue.kind.value, list);
    }
    for (const [label, list] of custom) out.push({ key: `custom:${label}`, label, tone: toneOf(list), issues: list });
    return out;
}

/** An issue's fix's words (A64): `Choose a resource`, `Find a fit`, `Move LD-2205…`. */
export function fixLabel(issue: Issue, codeOfBooking: (booking: string) => string, nouns: Nouns): string | undefined {
    if (issue.fix.type === "none") return undefined;
    const fix = issue.fix.value;
    return fix.type === "choose" ? `Choose ${a(nouns.resource)}` : fix.type === "find" ? "Find a fit" : `Move ${codeOfBooking(fix.value)}…`;
}

/** The drop list's head (A34): what is dragged or picked, and what a drop does. */
export interface DropHead {
    eyebrow: string;
    title: string;
    meta: string;
    hint: string;
    /** Whether it lists the fits: a request's, a removed booking's, a connector's or a link's drag, or a pick. */
    fits: boolean;
}

/**
 * The drop list's head (A34, A86): for a resource card, `Resource · K-203 ·
 * Hall B · …`; for a card body, `Move booking · LD-2210 · 32 m³ · between lanes and
 * hours · its resource stays K-108`; for a request, a removed booking, a connector
 * or a link, `Gaps that fit · LD-2231 · 21 m³ · 8-day hold from Tue 11 · ` and
 * the answer's `basis` — and the layout's hint, a pick's naming the day's
 * first free slot.
 *
 * @param args - What is dragged or picked, whether a drag is under way, the layout, the day, the quantity placed, the answer's basis, the day's first free slot and the words
 * @returns The head
 */
export function dropHeadOf(args: {
    subject: Grip; dragging: boolean; layout: "timeline" | "table"; day: Date; plan: Day; held: Day | undefined; context: Context;
    loads: SortedMap<string, Load>; lines: ReadonlyMap<string, ResourceLine>; quantity: number | undefined; basis: string | undefined;
    firstFree: { lane: string; at: Date } | undefined; words: InspectorWords;
}): DropHead {
    const { subject, dragging, layout, day, plan, held, context, words } = args;
    const { lane, request, resource, booking: bookingNoun } = words.nouns;
    const table = layout === "table";
    if (subject.kind === "resource") {
        const row = context.resources.get(subject.resource);
        const load = args.loads.get(subject.resource), line = args.lines.get(subject.resource);
        const today = row === undefined || load === undefined ? "" : Number(load.bookings) > 0 ? `${words.load(load.fill, row)} today`
            : load.state.type === "busy" ? line?.text ?? "" : "free today";
        const where = row === undefined ? "" : row.group.type === "some" ? row.group.value : row.meta.type === "some" ? row.meta.value : "";
        return {
            eyebrow: resource.one, title: nameOf(context, subject.resource), meta: [where, today].filter(p => p !== "").join(" · "), fits: false,
            hint: table ? `Drop on a row’s ${one(resource)} cell. ${a(bookingNoun).charAt(0).toUpperCase()}${a(bookingNoun).slice(1)} is linked to it; an empty slot is ${lower(words.nouns.reserved)} on it.`
                : `Drop on ${a(bookingNoun)} to link it, or on an empty ${one(lane)} hour to reserve that slot.`,
        };
    }
    if (subject.kind === "body") {
        const booking = plan.bookings.get(subject.booking);
        const code = booking === undefined ? subject.booking : bookingCode(context, booking, words.nouns);
        const current = booking === undefined ? undefined : allocationsOf(booking)[0]?.key;
        return {
            eyebrow: `Move ${one(bookingNoun)}`, title: booking === undefined || booking.request.type === "none" ? code : `${code} · ${words.quantity(booking.quantity)}`, fits: false,
            meta: `${table ? "To a free row" : `Between ${other(lane)} and hours`} · its ${one(resource)} stays ${current === undefined ? "none" : nameOf(context, current)}`,
            hint: table ? `Drop on a free row’s ${one(request)} cell. To change its ${one(resource)}, use the chevron on its row.`
                : `Drop on ${a(lane)} hour. To change its ${one(resource)}, drag its connector instead.`,
        };
    }
    // A request, a removed booking, a connector or a link: its fits.
    const booking = subject.kind === "request" ? undefined : subject.kind === "removed" ? held?.bookings.get(subject.booking) : plan.bookings.get(subject.booking);
    const code = subject.kind === "request" ? codeOf(context, subject.request) : booking === undefined ? subject.booking : bookingCode(context, booking, words.nouns);
    const reserved = booking !== undefined && booking.request.type === "none";
    const hold: TimeStep | undefined = subject.kind === "request" ? context.requests.get(subject.request)?.hold : reserved ? undefined : booking?.hold;
    const from = hold === undefined ? "" : `${words.number(hold.value)}-${HOLD_UNIT[hold.type]} ${lower(words.nouns.hold)} from ${dayText(day)}`;
    const landing = args.firstFree === undefined ? "no free slot" : `${words.lane(args.firstFree.lane)} ${timeText(args.firstFree.at)}`;
    const linking = subject.kind === "port" || subject.kind === "link";
    const hint = !dragging
        ? `Book puts it in the day’s first free ${one(lane)} slot (${landing}). ${table ? `Or click a highlighted ${one(request)} cell, or drag it onto a free row.`
            : `Or click a free ${one(lane)} hour or a ranked ${one(resource)}, or drag it there.`} Esc clears.`
        : table ? `Drop on a free row’s ${one(request)} cell, or on ${a(resource)} here to book its next free ${one(bookingNoun)}.`
            : linking ? `Drop on ${a(resource)} row, or on ${a(resource)} here.` : `Drop on ${a(resource)} row or ${a(lane)} hour, or on ${a(resource)} here.`;
    return {
        eyebrow: "Gaps that fit", title: reserved || args.quantity === undefined ? code : `${code} · ${words.quantity(args.quantity)}`, fits: true, hint,
        meta: [from, args.basis ?? ""].filter(p => p !== "").join(" · "),
    };
}
