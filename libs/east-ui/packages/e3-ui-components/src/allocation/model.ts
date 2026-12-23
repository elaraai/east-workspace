/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Allocation's decoded payload and its model over the app's own records
 * (#1372, `Builder Interfaces Spec.md` §6, §9): the pure functions and codecs
 * compiled once per booking row type, as the Roster's domain is — East decides
 * which types are the same; the day assembled from the bookings' rows and the
 * own row of the period holding it — the day's, or its week's (#1550) —
 * drafts in place. The renderer reads and writes the bookings
 * through these, and draws every figure and word from e3-ui's own functions —
 * it reimplements none.
 *
 * A board holds one booking kind or several (#2091). What each kind's parts
 * read is its own view of the board ({@link AllocationValue}, made by
 * {@link kindValue}): its bookings, its lanes, its requests, the resources its
 * allocations are on and its own nouns, beside what the board has once.
 *
 * @packageDocumentation
 */

import {
    BlobType, DateTimeType, DictType, East, EastTypeType, FloatType, SortedMap, StringType, StructType, compareFor, decodeBeast2For, encodeBeast2For, equalFor,
    fromEastTypeValue, none, parseFor, printFor, some, variant, type EastType, type EastTypeValue, type ValueTypeOf, type option,
} from "@elaraai/east";
import {
    AllocationRequestType, AllocationBookingTypeFor, AllocationCandidateType, AllocationCheckContextTypeFor, AllocationContextType, AllocationDayTypeFor,
    AllocationFitAskType, AllocationFitContextType, AllocationFitRequestType, AllocationFitResultType, AllocationFitType, AllocationIssueType, AllocationLoadType,
    AllocationCourseType, AllocationHolderType, AllocationPayloadType, AllocationResourceLineType, AllocationResourceType, AllocationSlotType, AllocationStockCheckContextTypeFor,
    ScheduleAllocationBookingType, allocationBookingOf,
    allocationCandidates, allocationCheck, allocationLoadText, allocationLoads, allocationMilliseconds, allocationQuantityText, allocationResourceLine,
    allocationSlots, type AllocationBookingType, type AllocationDayType,
} from "@elaraai/e3-ui/internal";
import { DAY, weekStart } from "../shared/schedule/window.js";
export { DAY, NARROW_WIDTH, dayStart } from "../shared/schedule/window.js";

/** The decoded payload: its booking kinds, the slots their allocations are on, and its panels. */
export type AllocationPayload = ValueTypeOf<typeof AllocationPayloadType>;
/** One booking kind of the board's: what books into one slot's lanes, its allocations on another's resources. */
export type KindPart = AllocationPayload["kinds"][number];
/** A slot's resources that allocations are on. */
export type Holder = ValueTypeOf<typeof AllocationHolderType>;
/** One panel of a board that has them, left to right. */
export type Panel = AllocationPayload["panels"][number];
/** What the board has once, whatever its kinds. */
type BoardParts = Pick<AllocationPayload, "periods" | "optimise" | "reference" | "rules" | "toolbarItems" | "library" | "inspector" | "slice" | "settings" | "id" | "table">;
/**
 * The board as one of its booking kinds sees it ({@link kindValue}): the kind's own bookings, lanes, requests, fit, check
 * and columns; the resources its allocations are on; and the board's nouns, the kind's own in their place.
 */
export interface AllocationValue extends BoardParts, Pick<KindPart, "booking" | "lanes" | "every" | "source" | "requests" | "durations" | "booked" | "initial" | "fit" | "check" | "columns"> {
    readonly resources: Holder["resources"];
    /** What each resource was last counted at; `none` where they keep no stock. */
    readonly stocks: Holder["stocks"];
    /** Each narrowed source's keys, by its role for the kind. */
    readonly narrowed: { readonly lanes: Holder["narrowed"]; readonly requests: Holder["narrowed"]; readonly resources: Holder["narrowed"] };
    /** The board's nouns, the kind's own in their place. */
    readonly labels: AllocationPayload["labels"];
}
/**
 * A booking as the board reads it: its roles, its end, where its allocations land and how much of it is in each bin, and the
 * app's row — opaque here, read through the app's columns, check and forms.
 */
export type Booking = ValueTypeOf<AllocationBookingType<EastType>> & { end: Roles["end"]; lands: Roles["lands"]; amounts: Roles["amounts"] };
/** One day as the board reads it: its period's status, and its bookings. */
export type Day = Omit<ValueTypeOf<AllocationDayType<EastType>>, "bookings"> & { bookings: SortedMap<string, Booking> };
/** A booking's roles, its end, its landings and its amounts, as the booking kind reads them from its row and writes them into one. */
export type Roles = ValueTypeOf<typeof ScheduleAllocationBookingType>;
export type Context = ValueTypeOf<typeof AllocationContextType>;
/** What the board books from: a request, as the tag reads it from the app's rows. */
export type RequestRow = ValueTypeOf<typeof AllocationRequestType>;
export type ResourceRow = ValueTypeOf<typeof AllocationResourceType>;
export type Load = ValueTypeOf<typeof AllocationLoadType>;
/** Every resource's load, by its key. */
export type SortedLoads = SortedMap<string, Load>;
/** One resource's stock over a stretch of time: what it opens with, and each move with what is there before and after it. */
export type StockCourse = ValueTypeOf<typeof AllocationCourseType>;
export type Issue = ValueTypeOf<typeof AllocationIssueType>;
export type Slot = ValueTypeOf<typeof AllocationSlotType>;
/** A resource's line on the day, and its marks. */
export type ResourceLine = ValueTypeOf<typeof AllocationResourceLineType>;
/** A fit's question, its answer, one verdict and one candidate. */
export type FitAsk = ValueTypeOf<typeof AllocationFitAskType>;
export type FitResult = ValueTypeOf<typeof AllocationFitResultType>;
export type Fit = ValueTypeOf<typeof AllocationFitType>;
export type Candidate = ValueTypeOf<typeof AllocationCandidateType>;
/** A fit's request: the plan day, the question and the page's scope, and no row (east-workspace#1624). */
export type FitRequest = ValueTypeOf<typeof AllocationFitRequestType>;
/** What a fit's function read: the day's bookings as their roles, the requests, the resources, the rules and the unit. */
export type FitRead = ValueTypeOf<typeof AllocationFitContextType>;
/** What a fit's preview is made of: a question about a day as the board holds it — its drafts, or a plan derived from them — and its context. */
export interface FitPreview { day: Date; plan: Day; ask: FitAsk; context: Context }
/** A duration, as the payload holds it. */
export type TimeStep = AllocationValue["every"];
export type AllocationStyles = Record<string, Record<string, unknown>>;
/** The viewer's persisted view; the date is an epoch for local storage. */
export interface AllocationView { layout: "timeline" | "table"; date: number }
/** What is selected (A8): a booking, a resource, or a lane slot by its lane and its time. */
export type Selection = { type: "booking"; id: string } | { type: "resource"; key: string } | { type: "slot"; lane: string; at: number };

export const dayKey = printFor(DateTimeType);
export const parseDay = parseFor(DateTimeType);
export const compareDate = compareFor(DateTimeType);
export const compareString = compareFor(StringType);
export const compareFloat = compareFor(FloatType);
const sameRolesValue = equalFor(ScheduleAllocationBookingType);
const sameBytes = equalFor(BlobType);

/** The board's codecs and pure functions at one booking row type, compiled once. */
export interface AllocationDomain {
    /** The app's booking row type. */
    rowType: EastType;
    /** A day's type at the row type. */
    dayType: EastType;
    /** A row as bytes, and back. */
    encodeRow: (row: unknown) => Uint8Array;
    decodeRow: (bytes: Uint8Array) => unknown;
    /** A day, detached: a command changes its own copy, never what the board read. */
    copyDay: (day: Day) => Day;
    /** Whether two bookings are the same: a booking unlike the stored day's is a draft. */
    sameBooking: (a: Booking, b: Booking) => boolean;
    /** A booking as the board reads it on a day (B12): its roles beside its row; `none` for a booking of another day. */
    bookingOf: (roles: Roles, row: unknown, day: Date) => option<Booking>;
    /** A booking as the board reads it, whatever its day: what a board that shows more than a day of bookings holds. */
    booking: (roles: Roles, row: unknown) => Booking;
    /** The app's check's input, as bytes. */
    encodeCheckContext: (context: { day: Date; plan: Day; context: Context; loads: SortedMap<string, Load> }) => Uint8Array;
    /** The app's check's input where its resources keep stock (#2091), as bytes: each one's stock through the day in place of a load. */
    encodeStockCheck: (context: { day: Date; plan: Day; context: Context; courses: SortedMap<string, StockCourse> }) => Uint8Array;
    /** Every resource's load. */
    loads: (day: Date, plan: Day, context: Context) => SortedMap<string, Load>;
    /** The built-in checks. */
    check: (day: Date, plan: Day, context: Context) => Issue[];
    /** The day's lane slots. */
    slots: (day: Date, plan: Day, context: Context) => Slot[];
    /** A question's candidates: what a placement would leave on each resource — a fit's preview, never its verdict. */
    candidates: (preview: FitPreview) => Candidate[];
}

/**
 * The candidates' rule, over what a function read: the one a fit's function calls, here over the day the board holds —
 * its bookings by the text the board names each by, whatever the bookings' key type (east-workspace#1709).
 */
type CandidatesOf = (request: FitRequest, read: FitRead) => Candidate[];
/** The rule compiled the first time a board previews a fit, never as the package loads. */
let candidatesFn: CandidatesOf | undefined;
const candidatesOf: CandidatesOf = (request, read) => (candidatesFn ??= East.compile(allocationCandidates(), []) as unknown as CandidatesOf)(request, read);
/** A preview asks of no scope: it reads the day the board holds. */
const NO_SCOPE: FitRequest["scope"] = new SortedMap([], compareFor(StringType));

const sameTypeValue = equalFor(EastTypeType);
const domains: { type: EastTypeValue; domain: AllocationDomain }[] = [];

/**
 * The domain for a booking kind's row type: built and compiled the first time a
 * type is seen, then shared — East decides which types are the same.
 *
 * @param rowType - The booking kind's `rowType`
 * @returns Its codecs and compiled pure functions
 */
export function allocationDomain(rowType: EastTypeValue): AllocationDomain {
    const known = domains.find(d => sameTypeValue(d.type, rowType));
    if (known !== undefined) return known.domain;
    const row = fromEastTypeValue(rowType) as EastType;
    const dayType = AllocationDayTypeFor(row);
    // The board's own booking: the one an app's functions read, its end, its landings and its amounts beside.
    const { end, lands, amounts } = ScheduleAllocationBookingType.fields;
    const bookingType = StructType({ ...AllocationBookingTypeFor(row).fields, end, lands, amounts });
    const boardDayType = StructType({ ...dayType.fields, bookings: DictType(StringType, bookingType) });
    const encodeDay = encodeBeast2For(boardDayType), decodeDay = decodeBeast2For(boardDayType);
    const onDay = East.compile(allocationBookingOf(row), []) as unknown as (roles: Roles, row: unknown, day: Date) => option<ValueTypeOf<AllocationBookingType<EastType>>>;
    const domain: AllocationDomain = {
        rowType: row, dayType,
        encodeRow: encodeBeast2For(row) as (value: unknown) => Uint8Array,
        decodeRow: decodeBeast2For(row) as (bytes: Uint8Array) => unknown,
        copyDay: day => decodeDay(encodeDay(day as never)) as unknown as Day,
        sameBooking: equalFor(bookingType) as unknown as AllocationDomain["sameBooking"],
        bookingOf: (roles, value, day) => {
            const read = onDay(roles, value, day);
            return read.type === "some" ? some({ ...read.value, end: roles.end, lands: roles.lands, amounts: roles.amounts }) : none;
        },
        booking: (roles, value) => ({ ...roles, row: value }) as Booking,
        encodeCheckContext: encodeBeast2For(AllocationCheckContextTypeFor(row)) as unknown as AllocationDomain["encodeCheckContext"],
        encodeStockCheck: encodeBeast2For(AllocationStockCheckContextTypeFor(row)) as unknown as AllocationDomain["encodeStockCheck"],
        loads: East.compile(allocationLoads(row), []) as unknown as AllocationDomain["loads"],
        check: East.compile(allocationCheck(row), []) as unknown as AllocationDomain["check"],
        slots: East.compile(allocationSlots(row), []) as unknown as AllocationDomain["slots"],
        // The day's bookings as their roles, with no row: what the rule reads of them.
        candidates: ({ day, plan, ask, context }) => candidatesOf({ day, ask, scope: NO_SCOPE }, {
            bookings: new SortedMap([...plan.bookings].map(([id, booking]) => [id, rolesOf(booking)] as const), compareString),
            requests: context.requests, resources: context.resources, rules: context.rules, unit: context.unit,
        }),
    };
    domains.push({ type: rowType, domain });
    return domain;
}

/** The app's check's input over a reference record (#1551): the day's, and the record's rows over it by key. */
export interface AllocationReferenceCheckAsk {
    day: Date; plan: Day; context: Context; loads: SortedMap<string, Load>; reference: SortedMap<string, unknown>;
}

const referenceCheckEncoders: { row: EastTypeValue; reference: EastTypeValue; encode: (ask: AllocationReferenceCheckAsk) => Uint8Array }[] = [];

/**
 * The app's check's input at the booking row type and a reference record's row
 * type (#1551), `CheckContext(R, P)`, as bytes: its encoder made the first
 * time the pair is seen, then shared — East decides which types are the same.
 *
 * @param rowType - The booking kind's `rowType`
 * @param referenceType - The reference record's row type
 * @returns The input's encoder
 */
export function allocationReferenceCheckEncoder(rowType: EastTypeValue, referenceType: EastTypeValue): (ask: AllocationReferenceCheckAsk) => Uint8Array {
    const known = referenceCheckEncoders.find(e => sameTypeValue(e.row, rowType) && sameTypeValue(e.reference, referenceType));
    if (known !== undefined) return known.encode;
    const type = AllocationCheckContextTypeFor(fromEastTypeValue(rowType) as EastType, fromEastTypeValue(referenceType) as EastType);
    const encode = encodeBeast2For(type) as unknown as (ask: AllocationReferenceCheckAsk) => Uint8Array;
    referenceCheckEncoders.push({ row: rowType, reference: referenceType, encode });
    return encode;
}

/** The words and figures the board shares with e3-ui's functions, compiled once. */
let words: {
    quantity: (value: number, unit: string) => string;
    load: (fill: number, resource: ResourceRow, unit: string) => string;
    line: (day: Date, resource: ResourceRow, load: Load, unit: string, reserved: string) => ResourceLine;
    ms: (step: TimeStep) => bigint;
} | undefined;
export function allocationWords() {
    words ??= {
        quantity: East.compile(allocationQuantityText, []) as (value: number, unit: string) => string,
        load: East.compile(allocationLoadText, []) as (fill: number, resource: ResourceRow, unit: string) => string,
        line: East.compile(allocationResourceLine, []) as unknown as (day: Date, resource: ResourceRow, load: Load, unit: string, reserved: string) => ResourceLine,
        ms: East.compile(allocationMilliseconds, []) as unknown as (step: TimeStep) => bigint,
    };
    return words;
}

/** Each payload's kinds as they see the board, made once: a kind's view is the same object while the payload is. */
const views = new WeakMap<AllocationPayload, AllocationValue[]>();

/**
 * The board as one of its booking kinds sees it (see {@link AllocationValue}).
 *
 * @param payload - The payload
 * @param index - The kind, by its place among the payload's kinds; the first unless said
 * @returns The kind's view of the board: the same object for the same payload
 */
export function kindValue(payload: AllocationPayload, index = 0): AllocationValue {
    let made = views.get(payload);
    if (made === undefined) { made = []; views.set(payload, made); }
    return made[index] ??= viewOf(payload, payload.kinds[index]!);
}

function viewOf(payload: AllocationPayload, kind: KindPart): AllocationValue {
    const { periods, optimise, reference, rules, toolbarItems, library, inspector, slice, settings, id, table } = payload;
    const { booking, lanes, every, source, requests, durations, booked, initial, fit, check, columns, labels, narrowed } = kind;
    const holder = payload.holders.get(booking.allocations)!;
    return {
        periods, optimise, reference, rules, toolbarItems, library, inspector, slice, settings, id, table,
        booking, lanes, every, source, requests, durations, booked, initial, fit, check, columns,
        resources: holder.resources, stocks: holder.stocks,
        narrowed: { lanes: narrowed.lanes, requests: narrowed.requests, resources: holder.narrowed },
        labels: { ...payload.labels, ...labels, groups: { ...payload.labels.groups, ...labels.groups } },
    };
}

/** Every request and resource, by key, and the board's configuration: what the fit, the checks and the loads read, whatever the narrowing hides. */
export function allocationContext(value: AllocationValue): Context {
    return {
        lanes: value.lanes, every: value.every,
        requests: new SortedMap(value.requests.map(a => [a.key, a] as const), compareString),
        resources: new SortedMap(value.resources.map(r => [r.key, r] as const), compareString),
        rules: value.rules, unit: value.booking.unit.type === "some" ? value.booking.unit.value : "",
    };
}

/**
 * The requests booked where the board has not read (`Allocation.requests`' `booked`): those the app says a booking has, less
 * those of the bookings read. They are not offered again.
 *
 * @param booked - The requests the app says are booked
 * @param held - The bookings read, as the record holds them
 * @returns Their keys
 */
export function bookedElsewhere(booked: ReadonlySet<string> | undefined, held: Day | undefined): ReadonlySet<string> {
    if (booked === undefined || booked.size === 0) return NONE_BOOKED;
    const read = new Set([...held?.bookings.values() ?? []].flatMap(({ request }) => request.type === "some" ? [request.value] : []));
    return new Set([...booked].filter(key => !read.has(key)));
}
const NONE_BOOKED: ReadonlySet<string> = new Set();

/** What a list shows of a subject's verdict (east-workspace#1624): the fit's, still on its way, or none coming. */
export type FitReading =
    | { readonly state: "judged"; readonly verdict: Fit }
    | { readonly state: "pending" }
    | { readonly state: "unavailable"; readonly why: string };

/**
 * What the fit's answer says of a request (east-workspace#1624, rule 6): its verdict; `pending` while the answer is on
 * its way; `unavailable`, in the fit's words, where none is coming — the board's fit failed, or the record refused the
 * day the question is asked of (rule 10); and `undefined` where the answer has landed and names none, the fit having
 * considered it for nothing, so no list offers it. The one reading a Chooser's requests and a reservation's Book list
 * take.
 *
 * @param answer - The answer to the question, once landed
 * @param failure - Why no answer is coming (`fitFailure`); `undefined` while one may yet come
 * @param request - The request's key
 * @returns What to show of it; `undefined` to leave it out
 */
export function requestVerdict(answer: FitResult | undefined, failure: string | undefined, request: string): FitReading | undefined {
    if (answer === undefined) return failure === undefined ? { state: "pending" } : { state: "unavailable", why: failure };
    const verdict = answer.requests.get(request);
    return verdict === undefined ? undefined : { state: "judged", verdict };
}

/** What a list says of a subject no answer is coming for (F3, rule 10): `fits unavailable`, then the fit's words. */
export function unavailableLine(why: string): string {
    return `fits unavailable · ${why}`;
}

/** A booking's allocations — or its roles' — the largest first (ties in key order): its first is the resource the booking is shown on. */
export function allocationsOf(booking: Pick<Booking, "allocations">): { key: string; quantity: number }[] {
    return [...booking.allocations].map(([key, quantity]) => ({ key, quantity })).sort((a, b) => compareFloat(b.quantity, a.quantity) || compareString(a.key, b.key));
}

/** Whether two bookings' allocations are the same: a link a draft changed. */
export const sameAllocations = equalFor(DictType(StringType, FloatType));

/** The focus (A13): the selected resource, or the selected booking's resource. */
export function focusOf(selection: Selection | undefined, plan: Day): string | undefined {
    if (selection?.type === "resource") return selection.key;
    const booking = selection?.type === "booking" ? plan.bookings.get(selection.id) : undefined;
    return booking === undefined ? undefined : allocationsOf(booking)[0]?.key;
}

/** A day with no row and no bookings yet: Not started. */
export function emptyDay(): Day {
    return { status: variant("draft", null), bookings: new SortedMap([], compareString) } as unknown as Day;
}

/** Checks the bound configuration, before anything draws. */
export function configError(value: AllocationValue): string | undefined {
    if (value.lanes.length === 0) return `Allocation needs at least one ${value.labels.lane.one.toLocaleLowerCase()}.`;
    const unique = (rows: readonly { key: string }[]) => new Set(rows.map(row => row.key)).size === rows.length;
    for (const [name, rows] of [["lanes", value.lanes], ["requests", value.requests], ["resources", value.resources]] as const) {
        if (!unique(rows)) return `Allocation ${name} must have unique keys.`;
    }
    if (value.resources.some(r => !Number.isFinite(r.min) || !Number.isFinite(r.max) || r.min < 0 || r.max < r.min)) return "Allocation resources need a minimum no larger than their maximum.";
    return undefined;
}

// ============================================================================
// The day, assembled from the records' rows
// ============================================================================

/** One stored booking as the booking kind's `rows` gives it: its roles, its row's bytes, and its row, decoded once. */
export interface StoredBooking { readonly roles: Roles; readonly bytes: Uint8Array; readonly row: unknown }
/** A booking's row as a draft holds it: its bytes, its roles and its row. */
export interface DraftedBooking { readonly bytes: Uint8Array; readonly roles: Roles; readonly row: unknown }

/** A booking's roles, as the board reads them from it: what the kind writes into its row. */
export function rolesOf(booking: Booking): Roles {
    const { at, end, lane, request, quantity, allocations, lands, amounts, hold, kind } = booking;
    return { at, end, lane, request, quantity, allocations, lands, amounts, hold, kind };
}
/** Whether two bookings' roles are the same: what a command changed of a booking, and what its row is written with. */
export const sameRoles = (a: Booking, b: Booking): boolean => sameRolesValue(rolesOf(a), rolesOf(b));
/** Whether two rows' bytes are the same. */
export const sameRowBytes = (a: Uint8Array, b: Uint8Array): boolean => sameBytes(a, b);

/**
 * The day's bookings as the record holds them: each stored booking the day's window
 * read, as the board reads it on the day.
 *
 * @param domain - The booking row type's domain
 * @param stored - The bookings the day's window read, by key
 * @param day - The plan day
 * @returns The day's bookings, by key
 */
export function placeStored(domain: AllocationDomain, stored: ReadonlyMap<string, StoredBooking>, day: Date): SortedMap<string, Booking> {
    const bookings = new SortedMap<string, Booking>([], compareString);
    for (const [key, booking] of stored) {
        const read = domain.bookingOf(booking.roles, booking.row, day);
        if (read.type === "some") bookings.set(key, read.value);
    }
    return bookings;
}

/**
 * The day's bookings as drafted: the stored ones, each a draft holds in its
 * draft's place — a draft of any day, placed in this one where its `at` is —
 * and each one a draft removes gone.
 *
 * @param domain - The booking row type's domain
 * @param stored - The day's bookings as the record holds them
 * @param drafts - Every drafted booking of the session, by key: its row, or `undefined` for one removed
 * @param day - The plan day
 * @returns The day's bookings as drafted, by key
 */
export function placeDrafted(domain: AllocationDomain, stored: SortedMap<string, Booking>, drafts: ReadonlyMap<string, DraftedBooking | undefined>, day: Date): SortedMap<string, Booking> {
    if (drafts.size === 0) return stored;
    const bookings = new SortedMap<string, Booking>(stored, compareString);
    for (const [key, draft] of drafts) {
        bookings.delete(key);
        if (draft === undefined) continue;
        const read = domain.bookingOf(draft.roles, draft.row, day);
        if (read.type === "some") bookings.set(key, read.value);
    }
    return bookings;
}

/** The own row of the period holding the day — the day's, or its week's (#1550) — and what it says. */
export interface PlacedPeriod {
    /** Its row's bytes; `undefined` for a period with no row: Not started. */
    readonly bytes: Uint8Array | undefined;
    /** Its status. */
    readonly status: Day["status"];
}

/** A period with no row of its own: Not started, a draft. */
export const NO_PERIOD: PlacedPeriod = { bytes: undefined, status: variant("draft", null) as Day["status"] };

/** Whether a period's row is its own: what a period with no row reads as Not started for. */
export function started(period: PlacedPeriod): boolean { return period.bytes !== undefined; }

/** Whether a period is open to edits by its status: a draft — Not started among them — never the published case or another. */
export function editableStatus(status: Day["status"]): boolean { return status.type === "draft"; }

/** A period's status chip's words: Not started, Draft, Published, or the app's own case by its name. */
export function statusText(period: PlacedPeriod): string {
    if (!started(period)) return "Not started";
    return period.status.type === "draft" ? "Draft" : period.status.type === "published" ? "Published" : period.status.value;
}

/** Whether the board publishes a week at a time (#1550): its periods every `"week"`; else a day at a time. */
export function byWeek(value: Pick<AllocationValue, "periods">): boolean {
    return value.periods.type === "some" && value.periods.value.every.type === "week";
}

/**
 * The period the board publishes that holds a day (#1550): the day itself
 * where it publishes a day at a time — or has no periods — else the week
 * holding it, from the day its week starts on (`week.start`).
 *
 * @param value - The payload: its periods, and the day its week starts on
 * @param day - A day, at UTC midnight
 * @returns The period's first day — its row's key — and the day after its last
 */
export function periodSpan(value: Pick<AllocationValue, "periods" | "settings">, day: Date): { readonly from: Date; readonly to: Date } {
    if (!byWeek(value)) return { from: day, to: new Date(day.getTime() + DAY) };
    const from = weekStart(day, value.settings.weekStart.type === "sunday");
    return { from, to: new Date(from.getTime() + 7 * DAY) };
}
