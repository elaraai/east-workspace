/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Allocation's East types (#1371, `Builder Interfaces Spec.md` §6.3). A
 * day is the board's reading of the app's own rows — each booking the app's row,
 * with the roles the board reads from it — carried in the check's request and
 * in the renderer, and stored nowhere: the bookings and the days are the app's
 * records. Beside them, the requests and resources an app gives the board, and
 * the fit's question and answer, neither of which carries a row
 * (east-workspace#1624) — and, for resources that keep stock, what each was
 * last counted at, what lands on it and is drawn from it, and the fit's
 * question and answer over those.
 *
 * The types over a day take the app's booking row type, `R`: each is a
 * constructor, and the same `R` gives the same East type (`isTypeEqual`), so a
 * row type declared once matches the board's booking kind and the check's request.
 * The fit's take the bookings' key type (east-workspace#1709, ruling 12): a fit
 * names a booking by its key at the bookings' record's own key type, String where
 * none is given.
 *
 * @packageDocumentation
 */

import {
    ArrayType, BooleanType, DateTimeType, DictType, FloatType, IntegerType, NullType, OptionType, PatchType, StringType, StructType,
    VariantType, type EastType, type PatchTypeOf,
} from "@elaraai/east";
import { StatusTokenType, TimeStepType } from "@elaraai/east-ui";
import { ScheduleOptimiseResultTypeFor, type ScheduleOptimiseRecords, type ScheduleOptimiseResultType } from "../schedule/optimise.js";
import { ScheduleAllocationRolesType, ScheduleFitType, SchedulePeriodStatusType, SchedulePeriodType, ScheduleRefusalType } from "../schedule/types.js";
import { OptimiseSliceType, optimisedRecordType, optionKeyType } from "../utils/optimise.js";

// ============================================================================
// The day, as the board reads it
// ============================================================================

/**
 * A lane: it takes one booking each `every` (an hour by default), at its offset
 * past it.
 *
 * @property key - Its key, what a booking's lane names: its row's key in the lanes' resource kind
 * @property label - Its name (`B-1`)
 * @property offset - How far past each slot's start its bookings are booked (`minutes 15`)
 */
export const AllocationLaneType = StructType({ key: StringType, label: StringType, offset: TimeStepType });

/** Type representing {@link AllocationLaneType}. */
export type AllocationLaneType = typeof AllocationLaneType;

/**
 * A day's status: Schedule's period status, read from the app's days record
 * (`Schedule.periods`).
 *
 * @property draft - An editable day
 * @property published - A read-only day, and when it was published when the app's published case holds the time
 * @property other - Another case of the app's status, by its name: read-only
 */
export const AllocationStatusType = SchedulePeriodStatusType;

/** Type representing {@link AllocationStatusType}. */
export type AllocationStatusType = typeof AllocationStatusType;

/** The fields of a {@link AllocationBookingType}, over the app's booking row type `R`. */
export type AllocationBookingFields<R extends EastType> = {
    lane: StringType; at: DateTimeType; request: OptionType<StringType>; quantity: FloatType; kind: OptionType<StringType>;
    hold: typeof TimeStepType; allocations: DictType<StringType, FloatType>; row: R;
};

/** A booking over the app's booking row type `R` — what {@link AllocationBookingTypeFor} constructs. */
export type AllocationBookingType<R extends EastType> = StructType<AllocationBookingFields<R>>;

/**
 * One booking, as the board reads it from the app's row (`R`): its roles — one
 * booking in a lane slot, and the quantity it puts on each resource — beside
 * the row itself, every field of it.
 *
 * @remarks
 * Composed from the booking kind's roles (its `rows` and `read`) and the row. A
 * booking keeps what it was booked with — its kind and its hold come from its
 * request when it is booked, as its row's other fields do, and stay with it
 * when it moves — so a booking can differ from its request, as a delivery measured
 * on arrival does. A reservation books no request, and holds no quantity, no
 * kind and no hold.
 *
 * @typeParam R - The app's booking row type
 * @param row - The app's booking row type
 * @returns `StructType({ lane, at, request, quantity, kind, hold, allocations, row })`
 *
 * @property lane - Its lane's key
 * @property at - Its time; a batch's bookings follow one minute apart
 * @property request - The request it books, by key; `none` for a reservation
 * @property quantity - Its quantity; 0 for a reservation
 * @property kind - What it goes with on a resource (its request's kind when booked); `none` for a kind with no `kind` role
 * @property hold - How long a resource holds it from the plan day (its request's hold when booked)
 * @property allocations - The quantity on each resource, by key; empty while it is not linked
 * @property row - The app's row, every field of it
 */
export function AllocationBookingTypeFor<R extends EastType>(row: R): AllocationBookingType<R> {
    return StructType({
        lane: StringType, at: DateTimeType, request: OptionType(StringType), quantity: FloatType, kind: OptionType(StringType),
        hold: TimeStepType, allocations: DictType(StringType, FloatType), row,
    }) as unknown as AllocationBookingType<R>;
}

/** A day over the app's booking row type `R` — what {@link AllocationDayTypeFor} constructs. */
export type AllocationDayType<R extends EastType> = StructType<{ status: AllocationStatusType; bookings: DictType<StringType, AllocationBookingType<R>> }>;

/**
 * One day of the app's bookings, as the board reads them: its period's status and
 * its bookings, the drafts in place.
 *
 * @typeParam R - The app's booking row type
 * @param row - The app's booking row type
 * @returns `StructType({ status, bookings })`
 *
 * @property status - The day's status, from the app's days record; a draft with no `periods`, or no row for the day
 * @property bookings - The bookings whose `at` falls in the day, by their keys
 */
export function AllocationDayTypeFor<R extends EastType>(row: R): AllocationDayType<R> {
    return StructType({ status: AllocationStatusType, bookings: DictType(StringType, AllocationBookingTypeFor(row)) }) as unknown as AllocationDayType<R>;
}

// ============================================================================
// Requests and resources
// ============================================================================

/**
 * A span of time, `[from, to)`.
 *
 * @property from - Its start
 * @property to - Its end
 */
export const AllocationIntervalType = StructType({ from: DateTimeType, to: DateTimeType });

/** Type representing {@link AllocationIntervalType}. */
export type AllocationIntervalType = typeof AllocationIntervalType;

/**
 * Other work on a resource: a job covering the plan day's start makes it busy
 * until the job ends; one starting later is its next job.
 *
 * @property label - Its name (`C-3142`)
 * @property start - When it starts
 * @property end - When it ends, and the resource is released
 */
export const AllocationJobType = StructType({ label: StringType, start: DateTimeType, end: DateTimeType });

/** Type representing {@link AllocationJobType}. */
export type AllocationJobType = typeof AllocationJobType;

/**
 * One line of a request's details, shown read-only in a booking's inspector.
 *
 * @property label - Its label (`Settings`)
 * @property value - Its text
 */
export const AllocationDetailType = StructType({ label: StringType, value: StringType });

/** Type representing {@link AllocationDetailType}. */
export type AllocationDetailType = typeof AllocationDetailType;

/**
 * What the board books from: a request, resolved from the app's rows
 * (`Allocation.requests`).
 *
 * @property key - Its key in the app's rows, what a booking's `request` names
 * @property label - Its code on cards, chips and lists (`LD-2231`)
 * @property meta - Its second line (`BRK · R2 · spec MC12`)
 * @property quantity - Its quantity, booked whole unless split
 * @property hold - How long a resource holds a booking of it
 * @property kind - What it goes with: a resource holding the same kind ranks higher in `Allocation.fit`
 * @property due - When it is due; overdue before the plan day
 * @property window - Its ready window
 * @property details - Read-only lines in a booking's inspector
 */
export const AllocationRequestType = StructType({
    key: StringType, label: StringType, meta: OptionType(StringType), quantity: FloatType, hold: TimeStepType, kind: OptionType(StringType),
    due: OptionType(DateTimeType), window: OptionType(AllocationIntervalType), details: ArrayType(AllocationDetailType),
});

/** Type representing {@link AllocationRequestType}. */
export type AllocationRequestType = typeof AllocationRequestType;

/**
 * A resource bookings are allocated to, resolved from the app's rows through its
 * resource kind's accessors (`Schedule.resources`).
 *
 * @property key - Its key in the app's rows, what a booking's `allocations` name
 * @property label - Its name (`K-203`)
 * @property group - Its group (`Hall B`)
 * @property meta - Its free line (`Hall B · 40 m³`)
 * @property note - A line about its next job, after the inspector's next fill
 * @property min - Its minimum, in the quantity's unit
 * @property max - Its maximum
 * @property hold - How long a reservation on it is checked for, and how long it is held when it holds only reservations
 * @property jobs - Other work on it
 */
export const AllocationResourceType = StructType({
    key: StringType, label: StringType, group: OptionType(StringType), meta: OptionType(StringType), note: OptionType(StringType),
    min: FloatType, max: FloatType, hold: TimeStepType, jobs: ArrayType(AllocationJobType),
});

/** Type representing {@link AllocationResourceType}. */
export type AllocationResourceType = typeof AllocationResourceType;

/**
 * The built-in rules an app may turn off.
 *
 * @property under - Whether `Allocation.fit` and `Allocation.check` warn under a resource's minimum
 */
export const AllocationRulesType = StructType({ under: BooleanType });

/** Type representing {@link AllocationRulesType}. */
export type AllocationRulesType = typeof AllocationRulesType;

/**
 * Everything a fit and the checks read besides the day: the board's
 * configuration, every request and every resource — whatever the narrowing
 * hides.
 *
 * @property lanes - The lanes, in order
 * @property every - The slot spacing
 * @property requests - Every request, by key
 * @property resources - Every resource, by key
 * @property rules - The built-in rules
 * @property unit - The quantity's unit (`m³`), or empty
 */
export const AllocationContextType = StructType({
    lanes: ArrayType(AllocationLaneType), every: TimeStepType, requests: DictType(StringType, AllocationRequestType),
    resources: DictType(StringType, AllocationResourceType), rules: AllocationRulesType, unit: StringType,
});

/** Type representing {@link AllocationContextType}. */
export type AllocationContextType = typeof AllocationContextType;

// ============================================================================
// Loads, candidates and fits
// ============================================================================

/**
 * A resource's state on the plan day.
 *
 * @property free - It holds nothing and is not busy
 * @property loading - It holds bookings today
 * @property busy - A job covers the day's start
 */
export const AllocationLoadStateType = VariantType({ free: NullType, loading: NullType, busy: NullType });

/** Type representing {@link AllocationLoadStateType}. */
export type AllocationLoadStateType = typeof AllocationLoadStateType;

/**
 * A resource's load on the plan day.
 *
 * @property resource - The resource's key
 * @property fill - What its bookings put on it
 * @property bookings - How many bookings are on it, reservations included
 * @property hold - From the plan day for its longest booking's hold (its own hold when it holds only reservations); `none` with no bookings
 * @property state - Free, loading or busy
 */
export const AllocationLoadType = StructType({
    resource: StringType, fill: FloatType, bookings: IntegerType, hold: OptionType(AllocationIntervalType), state: AllocationLoadStateType,
});

/** Type representing {@link AllocationLoadType}. */
export type AllocationLoadType = typeof AllocationLoadType;

/**
 * A resource's line on the plan day, as its row and its bookings' cards show it
 * (A16, A19).
 *
 * @property text - Its line: the load it holds (`11 m³ · max 9 · 2 over`, `reserved · takes 26–48`, with `· 1 d into next job`), `busy until Fri 14`, or what it is and takes when free (`Hall B · 40 m³ · takes 20–40 m³`)
 * @property tone - `danger` over its maximum, `warning` overlapping its next job or under its minimum, else `neutral`
 * @property over - Whether it holds more than its maximum
 * @property under - Whether it holds something, but less than its minimum
 * @property overlap - Whether its hold runs into its next job
 * @property next - Its next job: where an overlap starts
 */
export const AllocationResourceLineType = StructType({
    text: StringType, tone: StatusTokenType, over: BooleanType, under: BooleanType, overlap: BooleanType, next: OptionType(AllocationJobType),
});

/** Type representing {@link AllocationResourceLineType}. */
export type AllocationResourceLineType = typeof AllocationResourceLineType;

/**
 * What the fit's types and its ready-made parts are made over (east-workspace#1709, ruling 12): the bookings' record's key
 * type, which they name a booking by.
 *
 * @typeParam K - The bookings' key type
 * @property key - The bookings' key type — `IntegerType` for bookings keyed by number; omitted, String
 */
export interface AllocationFitOptions<K extends EastType = StringType> {
    readonly key?: K;
}

/**
 * The bookings' key type a fit's type or part is made over, from its options.
 *
 * @param options - The options the app gave, if any
 * @param where - The constructor, as its refusal names it
 * @returns The key type; String where none is given
 * @throws {Error} When the options are no `{ key }`, or `key` is no East type, naming the constructor
 * @internal
 */
export function allocationFitKey(options: unknown, where: string): EastType {
    return optionKeyType(options, where, "bookings", "{ key: IntegerType }");
}

/**
 * Type representing {@link AllocationCandidateTypeFor}: one candidate, its booking by a key of type `K`.
 *
 * @typeParam K - The bookings' key type
 */
export type AllocationCandidateType<K extends EastType = StringType> = StructType<{
    day: DateTimeType; booking: OptionType<K>; reserve: BooleanType; quantity: FloatType; request: OptionType<AllocationRequestType>;
    kind: OptionType<StringType>; resource: AllocationResourceType; load: AllocationLoadType; after: FloatType; hold: AllocationIntervalType;
    spare: OptionType<FloatType>; kindMates: BooleanType; otherMates: BooleanType; rules: AllocationRulesType; unit: StringType;
}>;

/**
 * One quantity on one resource, against the drafted day: what a fit is asked
 * about, one candidate at a time — its booking by its key at the bookings' own key type
 * (ruling 12).
 *
 * @typeParam K - The bookings' key type
 * @param options - The bookings' key type, `key`, where they are keyed by other than String: `{ key: IntegerType }`
 * @returns `StructType({ day, booking, reserve, quantity, request, kind, resource, load, after, hold, spare, kindMates, otherMates, rules, unit })`
 * @throws {Error} When the options are no `{ key }`, or `key` is no East type
 *
 * @property day - The plan day
 * @property booking - The booking it is for; `none` for a request not yet booked and for a new reservation
 * @property reserve - Whether it reserves a slot (a reservation, or a booking of no request): checked with no quantity, and refused when the resource is full
 * @property quantity - What the resource would hold of it
 * @property request - Its request, if it has one
 * @property kind - Its kind
 * @property resource - The resource
 * @property load - The resource's load as the day stands
 * @property after - What the resource would hold with it: the other bookings' allocations, and its quantity
 * @property hold - From the plan day for the longer of its hold and the resource's other bookings' holds
 * @property spare - The days between the hold's end and the resource's next job; `none` with no next job
 * @property kindMates - Whether a booking of its kind is already on the resource
 * @property otherMates - Whether the resource holds other bookings, none of its kind
 * @property rules - The built-in rules
 * @property unit - The quantity's unit
 */
export function AllocationCandidateTypeFor<K extends EastType = StringType>(options?: AllocationFitOptions<K>): AllocationCandidateType<K> {
    const key = allocationFitKey(options, "Allocation.Types.Candidate");
    return StructType({
        day: DateTimeType, booking: OptionType(key), reserve: BooleanType, quantity: FloatType, request: OptionType(AllocationRequestType),
        kind: OptionType(StringType), resource: AllocationResourceType, load: AllocationLoadType, after: FloatType, hold: AllocationIntervalType,
        spare: OptionType(FloatType), kindMates: BooleanType, otherMates: BooleanType, rules: AllocationRulesType, unit: StringType,
    }) as unknown as AllocationCandidateType<K>;
}

/** A candidate over bookings keyed by String: the board's own, over the ids it names its bookings by. @internal */
export const AllocationCandidateType = AllocationCandidateTypeFor();

/** Why something does not fit — Schedule's, shared with the Roster. */
export const AllocationRefusalType = ScheduleRefusalType;

/** Type representing {@link AllocationRefusalType}. */
export type AllocationRefusalType = typeof AllocationRefusalType;

/** One verdict of a fit — Schedule's, shared with the Roster. */
export const AllocationFitType = ScheduleFitType;

/** Type representing {@link AllocationFitType}. */
export type AllocationFitType = typeof AllocationFitType;

/**
 * Type representing {@link AllocationFitAskTypeFor}: a fit's question, a booking by a key of type `K`.
 *
 * @typeParam K - The bookings' key type
 */
export type AllocationFitAskType<K extends EastType = StringType> = VariantType<{
    place: StructType<{ subject: VariantType<{ booking: K; request: StringType }>; quantity: FloatType }>;
    take: StructType<{ resource: StringType }>;
}>;

/**
 * The question a fit answers — a booking by its key at the bookings' own key type (ruling 12).
 *
 * @typeParam K - The bookings' key type
 * @param options - The bookings' key type, `key`, where they are keyed by other than String: `{ key: IntegerType }`
 * @returns `VariantType({ place, take })`
 * @throws {Error} When the options are no `{ key }`, or `key` is no East type
 *
 * @property place - Where can this subject — a booking, or a request — go with this quantity: a verdict per resource
 * @property take - What can this resource take: a verdict per booking, one per request the day has not booked, and one for reserving an empty slot on it
 */
export function AllocationFitAskTypeFor<K extends EastType = StringType>(options?: AllocationFitOptions<K>): AllocationFitAskType<K> {
    const key = allocationFitKey(options, "Allocation.Types.FitAsk");
    return VariantType({
        place: StructType({ subject: VariantType({ booking: key, request: StringType }), quantity: FloatType }),
        take: StructType({ resource: StringType }),
    }) as unknown as AllocationFitAskType<K>;
}

/** A question over bookings keyed by String: the board's own, over the ids it names its bookings by. @internal */
export const AllocationFitAskType = AllocationFitAskTypeFor();

/**
 * Type representing {@link AllocationFitRequestTypeFor}: a fit's request, its question's booking by a key of type `K`.
 *
 * @typeParam K - The bookings' key type
 */
export type AllocationFitRequestType<K extends EastType = StringType> = StructType<{ day: DateTimeType; ask: AllocationFitAskType<K>; scope: OptimiseSliceType }>;

/**
 * One question to the app's fit (east-workspace#1624): the plan day, the
 * question about it, and the page's scope. It carries no row: the call carries
 * the board's unsaved edits as drafts, and the function reads what it needs
 * from the workspace with them laid over — the day's bookings through the bookings'
 * record's index, and the requests and the resources from the app's own
 * records. A booking it names it names by its key at the bookings' own key type
 * (ruling 12): `Allocation.Types.FitRequest({ key: IntegerType })` over bookings
 * keyed by number.
 *
 * @typeParam K - The bookings' key type
 * @param options - The bookings' key type, `key`, where they are keyed by other than String: `{ key: IntegerType }`
 * @returns `StructType({ day, ask, scope })`
 * @throws {Error} When the options are no `{ key }`, or `key` is no East type
 *
 * @property day - The plan day
 * @property ask - The question
 * @property scope - Each rail source's scope by the source's name (#1621): the narrowing the page holds and the viewer
 *   cannot clear, typed as an optimiser's `slice` is, each field its exact values as East prints them; empty for a page
 *   with no scope. The rail's own choices are never sent: a fit answers whatever the rail shows
 */
export function AllocationFitRequestTypeFor<K extends EastType = StringType>(options?: AllocationFitOptions<K>): AllocationFitRequestType<K> {
    const key = allocationFitKey(options, "Allocation.Types.FitRequest");
    return StructType({ day: DateTimeType, ask: AllocationFitAskTypeFor({ key }), scope: OptimiseSliceType }) as unknown as AllocationFitRequestType<K>;
}

/** A request over bookings keyed by String: the board's own, over the ids it names its bookings by. @internal */
export const AllocationFitRequestType = AllocationFitRequestTypeFor();

/**
 * Type representing {@link AllocationFitContextTypeFor}: what a fit's function read, its bookings by keys of type `K`.
 *
 * @typeParam K - The bookings' key type
 */
export type AllocationFitContextType<K extends EastType = StringType> = StructType<{
    bookings: DictType<K, typeof ScheduleAllocationRolesType>; requests: DictType<StringType, AllocationRequestType>;
    resources: DictType<StringType, AllocationResourceType>; rules: AllocationRulesType; unit: StringType;
}>;

/**
 * What a fit's function read (east-workspace#1624): what `Allocation.candidates()`,
 * `Allocation.answer()` and `Allocation.lookahead()` answer from, which the
 * function makes of the app's own records, in the board's types — its bookings by
 * their keys at the bookings' own key type (ruling 12).
 *
 * @typeParam K - The bookings' key type
 * @param options - The bookings' key type, `key`, where they are keyed by other than String: `{ key: IntegerType }`
 * @returns `StructType({ bookings, requests, resources, rules, unit })`
 * @throws {Error} When the options are no `{ key }`, or `key` is no East type
 *
 * @property bookings - The day's bookings by key, each its roles: those the function read of the plan day, the board's unsaved
 *   edits among them
 * @property requests - The requests by key: every one a place may be asked of, and a take may book
 * @property resources - The resources by key: every one a verdict is given for
 * @property rules - The built-in rules
 * @property unit - The quantity's unit (`m³`), or empty
 */
export function AllocationFitContextTypeFor<K extends EastType = StringType>(options?: AllocationFitOptions<K>): AllocationFitContextType<K> {
    const key = allocationFitKey(options, "Allocation.Types.FitContext");
    return StructType({
        bookings: DictType(key, ScheduleAllocationRolesType), requests: DictType(StringType, AllocationRequestType),
        resources: DictType(StringType, AllocationResourceType), rules: AllocationRulesType, unit: StringType,
    }) as unknown as AllocationFitContextType<K>;
}

/** What a fit's function read, over bookings keyed by String: the board's own, over the ids it names its bookings by. @internal */
export const AllocationFitContextType = AllocationFitContextTypeFor();

/**
 * Type representing {@link AllocationFitResultTypeFor}: a fit's answer, its bookings by keys of type `K`.
 *
 * @typeParam K - The bookings' key type
 */
export type AllocationFitResultType<K extends EastType = StringType> = StructType<{
    ask: AllocationFitAskType<K>; resources: DictType<StringType, AllocationFitType>; bookings: DictType<K, AllocationFitType>;
    requests: DictType<StringType, AllocationFitType>; reserve: OptionType<AllocationFitType>; basis: StringType;
}>;

/**
 * A fit's answer. It echoes its question, so the board matches each answer to
 * the question it asked; a booking it names it names by its key at the bookings' own key
 * type (ruling 12).
 *
 * @typeParam K - The bookings' key type
 * @param options - The bookings' key type, `key`, where they are keyed by other than String: `{ key: IntegerType }`
 * @returns `StructType({ ask, resources, bookings, requests, reserve, basis })`
 * @throws {Error} When the options are no `{ key }`, or `key` is no East type
 *
 * @property ask - The question answered
 * @property resources - A place's verdicts, by resource: one for each resource the function considered (east-workspace#1624)
 * @property bookings - A take's verdicts, by booking
 * @property requests - A take's verdicts for booking each request the day has not booked onto the resource, by request (the Table's request Chooser, a reservation's Book list)
 * @property reserve - A take's verdict for reserving an empty slot
 * @property basis - How the fits are ranked, in words (`ranked by load, kind and spare days`)
 */
export function AllocationFitResultTypeFor<K extends EastType = StringType>(options?: AllocationFitOptions<K>): AllocationFitResultType<K> {
    const key = allocationFitKey(options, "Allocation.Types.FitResult");
    return StructType({
        ask: AllocationFitAskTypeFor({ key }), resources: DictType(StringType, AllocationFitType), bookings: DictType(key, AllocationFitType),
        requests: DictType(StringType, AllocationFitType), reserve: OptionType(AllocationFitType), basis: StringType,
    }) as unknown as AllocationFitResultType<K>;
}

/** An answer over bookings keyed by String: the board's own, over the ids it names its bookings by. @internal */
export const AllocationFitResultType = AllocationFitResultTypeFor();

// ============================================================================
// Issues and slots
// ============================================================================

/**
 * An issue's fix.
 *
 * @property choose - Choose a resource for the booking
 * @property move - Open this booking's resource choices (`Move LD-2205…`)
 * @property find - Find a fit for the booking's unallocated quantity
 */
export const AllocationFixType = VariantType({ choose: NullType, move: StringType, find: NullType });

/** Type representing {@link AllocationFixType}. */
export type AllocationFixType = typeof AllocationFixType;

/**
 * What an issue is about.
 *
 * @property unlinked - A booking with no resource
 * @property unallocated - A booking whose allocations leave some of it unallocated
 * @property over - A resource over its maximum
 * @property under - A resource under its minimum
 * @property overlap - A resource whose hold runs into its next job
 * @property short - A resource that keeps stock, drawn for more than it has
 * @property custom - One of the app's, by its group's name (`Spec mismatch`)
 */
export const AllocationIssueKindType = VariantType({
    unlinked: NullType, unallocated: NullType, over: NullType, under: NullType, overlap: NullType, short: NullType, custom: StringType,
});

/** Type representing {@link AllocationIssueKindType}. */
export type AllocationIssueKindType = typeof AllocationIssueKindType;

/**
 * One warning about the drafted day. Issues never block Save or Publish.
 *
 * @property kind - What it is about
 * @property tone - Its tone; warning and danger issues are counted, neutral and info ones listed only
 * @property title - Its title (`K-207`)
 * @property detail - Its detail (`44 m³ · max 40 · 4 over · over max`)
 * @property booking - The booking it is about, if any
 * @property resource - The resource it is about, if any
 * @property flag - A booking card's short mark (`≠ spec`)
 * @property fix - Its fix
 */
export const AllocationIssueType = StructType({
    kind: AllocationIssueKindType, tone: StatusTokenType, title: StringType, detail: StringType,
    booking: OptionType(StringType), resource: OptionType(StringType), flag: OptionType(StringType), fix: OptionType(AllocationFixType),
});

/** Type representing {@link AllocationIssueType}. */
export type AllocationIssueType = typeof AllocationIssueType;

/** The app's check's input over the app's booking row type `R` — what {@link AllocationCheckContextTypeFor} constructs. */
export type AllocationCheckContextType<R extends EastType> = StructType<{
    day: DateTimeType; plan: AllocationDayType<R>; context: AllocationContextType; loads: DictType<StringType, AllocationLoadType>;
}>;

/** The app's check's input over its booking row type `R` and a reference record's row type `P` (#1551) — what {@link AllocationCheckContextTypeFor} constructs given `P`. */
export type AllocationReferenceCheckContextType<R extends EastType, P extends EastType> = StructType<{
    day: DateTimeType; plan: AllocationDayType<R>; context: AllocationContextType; loads: DictType<StringType, AllocationLoadType>;
    reference: DictType<StringType, P>;
}>;

/**
 * What the app's `check` is given: the drafted day and every load.
 *
 * @typeParam R - The app's booking row type
 * @param row - The app's booking row type
 * @returns `StructType({ day, plan, context, loads })`
 *
 * @property day - The plan day
 * @property plan - The day as drafted: each booking its roles and its own row, which the app's check reads
 * @property context - Every request and resource
 * @property loads - Every resource's load, by key
 */
export function AllocationCheckContextTypeFor<R extends EastType>(row: R): AllocationCheckContextType<R>;
/**
 * What the app's `check` is given over a reference record of the app's
 * (#1551) — a delivery schedule its bookings carry out — read through the
 * slice's `reference` source, which the board windows as it does its bookings: the
 * drafted day, every load, and the record's rows in the day.
 *
 * @typeParam R - The app's booking row type
 * @typeParam P - The reference record's row type
 * @param row - The app's booking row type
 * @param reference - The reference record's row type
 * @returns `StructType({ day, plan, context, loads, reference })`
 *
 * @property day - The plan day
 * @property plan - The day as drafted: each booking its roles and its own row, which the app's check reads
 * @property context - Every request and resource
 * @property loads - Every resource's load, by key
 * @property reference - The record's rows overlapping the day, by key: every one, whatever the rail shows, never the record whole
 */
export function AllocationCheckContextTypeFor<R extends EastType, P extends EastType>(row: R, reference: P): AllocationReferenceCheckContextType<R, P>;
export function AllocationCheckContextTypeFor<R extends EastType, P extends EastType>(row: R, reference?: P): AllocationCheckContextType<R> | AllocationReferenceCheckContextType<R, P> {
    const plan = AllocationDayTypeFor(row), loads = DictType(StringType, AllocationLoadType);
    return (reference === undefined
        ? StructType({ day: DateTimeType, plan, context: AllocationContextType, loads })
        : StructType({ day: DateTimeType, plan, context: AllocationContextType, loads, reference: DictType(StringType, reference) })) as unknown as
        AllocationCheckContextType<R> | AllocationReferenceCheckContextType<R, P>;
}

// ============================================================================
// Stock: resources counted at a time, and what lands on them and is drawn
// ============================================================================

/**
 * What a resource was last counted at, and when: what its stock is worked out from, on from the count or back from it.
 *
 * @property at - When it was counted
 * @property quantity - What it had then, in the quantity's unit
 */
export const AllocationStockType = StructType({ at: DateTimeType, quantity: FloatType });

/** Type representing {@link AllocationStockType}. */
export type AllocationStockType = typeof AllocationStockType;

/**
 * Whether an allocation lands on its resource or is drawn from it.
 *
 * @property in - It lands: the resource has more after it
 * @property out - It is drawn: the resource has less after it
 */
export const AllocationFlowType = VariantType({ in: NullType, out: NullType });

/** Type representing {@link AllocationFlowType}. */
export type AllocationFlowType = typeof AllocationFlowType;

/**
 * How much time the board shows: a day, a week or a month, as the
 * Calendar and the Roster take it.
 */
export const AllocationPeriodType = SchedulePeriodType;

/** Type representing {@link AllocationPeriodType}. */
export type AllocationPeriodType = typeof AllocationPeriodType;

/**
 * One allocation as stock moving: what lands on a resource, or is drawn from it, at an instant.
 *
 * @property resource - The resource's key
 * @property at - When it lands or is drawn
 * @property quantity - How much
 * @property flow - Whether it lands or is drawn
 * @property kind - Its booking's kind, by its `events` slot
 * @property booking - Its booking's key, as text: a String key as it is, any other as East prints it
 * @property label - What a refusal calls its booking (`REQ-12`)
 */
export const AllocationMoveType = StructType({
    resource: StringType, at: DateTimeType, quantity: FloatType, flow: AllocationFlowType, kind: StringType, booking: StringType, label: StringType,
});

/** Type representing {@link AllocationMoveType}. */
export type AllocationMoveType = typeof AllocationMoveType;

/**
 * One move in a resource's course.
 *
 * @property move - The move
 * @property before - What the resource has as it comes
 * @property after - What it has after it
 */
export const AllocationStepType = StructType({ move: AllocationMoveType, before: FloatType, after: FloatType });

/** Type representing {@link AllocationStepType}. */
export type AllocationStepType = typeof AllocationStepType;

/**
 * One resource's stock over a stretch of time.
 *
 * @property opening - What it has as the stretch starts
 * @property steps - Each move in the stretch, in time order: at one instant what lands before what is drawn, then by booking
 */
export const AllocationCourseType = StructType({ opening: FloatType, steps: ArrayType(AllocationStepType) });

/** Type representing {@link AllocationCourseType}. */
export type AllocationCourseType = typeof AllocationCourseType;

/**
 * Type representing {@link AllocationStockCandidateTypeFor}: one placement asked about, its booking by a key of type `K`.
 *
 * @typeParam K - The bookings' key type
 */
export type AllocationStockCandidateType<K extends EastType = StringType> = StructType<{
    booking: OptionType<K>; request: OptionType<StringType>; label: StringType; resource: StringType; quantity: FloatType; at: DateTimeType; from: OptionType<StringType>;
}>;

/**
 * One placement a board that keeps stock asks its fit about: so much on this resource, at this time.
 *
 * @typeParam K - The bookings' key type
 * @param options - The bookings' key type, `key`, where they are keyed by other than String: `{ key: IntegerType }`
 * @returns `StructType({ booking, request, label, resource, quantity, at, from })`
 * @throws {Error} When the options are no `{ key }`, or `key` is no East type
 *
 * @property booking - The booking whose allocation it is, by its own key; `none` for a request not yet booked
 * @property request - The request it books, or would
 * @property label - What a refusal calls it
 * @property resource - The resource's key
 * @property quantity - How much would land on it, or be drawn from it
 * @property at - When
 * @property from - The resource the allocation leaves; `none` for one that is on none yet
 */
export function AllocationStockCandidateTypeFor<K extends EastType = StringType>(options?: AllocationFitOptions<K>): AllocationStockCandidateType<K> {
    const key = allocationFitKey(options, "Allocation.Types.StockCandidate");
    return StructType({
        booking: OptionType(key), request: OptionType(StringType), label: StringType, resource: StringType, quantity: FloatType, at: DateTimeType, from: OptionType(StringType),
    }) as unknown as AllocationStockCandidateType<K>;
}

/**
 * Type representing {@link AllocationStockFitRequestTypeFor}: a stock fit's request, its candidates' bookings by keys of type `K`.
 *
 * @typeParam K - The bookings' key type
 */
export type AllocationStockFitRequestType<K extends EastType = StringType> = StructType<{
    ask: StringType; day: DateTimeType; kind: StringType; flow: AllocationFlowType; candidates: ArrayType<AllocationStockCandidateType<K>>; scope: OptimiseSliceType;
}>;

/**
 * One question to the fit of a board whose resources keep stock: the placements it wants judged. It carries no row, as
 * {@link AllocationFitRequestTypeFor} carries none: the function reads the bookings that move the stock, and the
 * resources' counts, from the workspace, the board's unsaved edits laid over them.
 *
 * @typeParam K - The bookings' key type
 * @param options - The bookings' key type, `key`, where they are keyed by other than String: `{ key: IntegerType }`
 * @returns `StructType({ ask, day, kind, flow, candidates, scope })`
 * @throws {Error} When the options are no `{ key }`, or `key` is no East type
 *
 * @property ask - The question's id, which the answer echoes
 * @property day - The plan day, or the first day of the period in view
 * @property kind - The booking kind asked about, by its `events` slot
 * @property flow - Whether its allocations land or are drawn
 * @property candidates - The placements, a verdict asked for each by its index
 * @property scope - Each rail source's scope by the source's name, as a fit's request carries it
 */
export function AllocationStockFitRequestTypeFor<K extends EastType = StringType>(options?: AllocationFitOptions<K>): AllocationStockFitRequestType<K> {
    const key = allocationFitKey(options, "Allocation.Types.StockFitRequest");
    return StructType({
        ask: StringType, day: DateTimeType, kind: StringType, flow: AllocationFlowType, candidates: ArrayType(AllocationStockCandidateTypeFor({ key })), scope: OptimiseSliceType,
    }) as unknown as AllocationStockFitRequestType<K>;
}

/**
 * A stock fit's answer.
 *
 * @property ask - The question answered, by its id
 * @property fits - Each candidate's verdict, by its index in the request; one missing is not offered
 * @property basis - How the fits are ranked, in words, at the foot of a list of them
 */
export const AllocationStockFitResultType = StructType({ ask: StringType, fits: DictType(IntegerType, AllocationFitType), basis: StringType });

/** Type representing {@link AllocationStockFitResultType}. */
export type AllocationStockFitResultType = typeof AllocationStockFitResultType;

/**
 * What a stock fit's function read: what `Allocation.stock.readings()` and `Allocation.stock.answer()` answer from, which
 * the function makes of the app's own records.
 *
 * @property stocks - Each resource's last count, by its key: a candidate on a resource with none has no reading
 * @property most - The most each resource takes, by its key: an entry for every resource of `stocks`
 * @property moves - Every move between the counts and the days asked about, of every kind that moves the stock
 * @property unit - The quantity's unit, or empty
 */
export const AllocationStockFitContextType = StructType({
    stocks: DictType(StringType, AllocationStockType), most: DictType(StringType, FloatType), moves: ArrayType(AllocationMoveType), unit: StringType,
});

/** Type representing {@link AllocationStockFitContextType}. */
export type AllocationStockFitContextType = typeof AllocationStockFitContextType;

/**
 * What a candidate finds on its resource, and leaves for the rest of its day: what a rule judges.
 *
 * @property index - The candidate's index in the request
 * @property resource - The resource's key
 * @property flow - Whether it lands or is drawn
 * @property at - When
 * @property quantity - How much
 * @property most - The most the resource takes
 * @property before - What the resource has as the candidate arrives
 * @property highest - The most it has from the candidate to the day's end
 * @property lowest - The least it has from the candidate to the day's end
 * @property needs - The first later draw it would leave short, by its booking's label and its time; `none` when it leaves none short
 */
export const AllocationStockReadingType = StructType({
    index: IntegerType, resource: StringType, flow: AllocationFlowType, at: DateTimeType, quantity: FloatType, most: FloatType,
    before: FloatType, highest: FloatType, lowest: FloatType, needs: OptionType(StructType({ label: StringType, at: DateTimeType })),
});

/** Type representing {@link AllocationStockReadingType}. */
export type AllocationStockReadingType = typeof AllocationStockReadingType;

/** What the app's check of a kind whose resources keep stock is given, over its booking row type `R` — what {@link AllocationStockCheckContextTypeFor} constructs. */
export type AllocationStockCheckContextType<R extends EastType> = StructType<{
    day: DateTimeType; plan: AllocationDayType<R>; context: AllocationContextType; courses: DictType<StringType, AllocationCourseType>;
}>;

/**
 * What the app's `check` is given where the resources keep stock: the drafted day, and each resource's stock through it in
 * place of a load.
 *
 * @typeParam R - The app's booking row type
 * @param row - The app's booking row type
 * @returns `StructType({ day, plan, context, courses })`
 *
 * @property day - The plan day
 * @property plan - The day as drafted: each booking its roles and its own row, which the app's check reads
 * @property context - Every request and resource
 * @property courses - Every resource's stock through the day, by its key
 */
export function AllocationStockCheckContextTypeFor<R extends EastType>(row: R): AllocationStockCheckContextType<R> {
    return StructType({
        day: DateTimeType, plan: AllocationDayTypeFor(row), context: AllocationContextType, courses: DictType(StringType, AllocationCourseType),
    }) as unknown as AllocationStockCheckContextType<R>;
}

// ============================================================================
// A panel's summary, which the app works out (#2113)
// ============================================================================

/**
 * One column of a panel: what its summary has a bar for.
 *
 * @property lane - The lane it is, by its key, of a panel that runs down; `none` for a bin of one that runs across
 * @property from - Its start: the bin's, or the first hour the panel draws of the plan day
 * @property to - Its end
 */
export const AllocationSummaryColumnType = StructType({ lane: OptionType(StringType), from: DateTimeType, to: DateTimeType });

/** Type representing {@link AllocationSummaryColumnType}. */
export type AllocationSummaryColumnType = typeof AllocationSummaryColumnType;

/** The booking kinds on a panel: each one's row type by its `events` slot. */
export type AllocationSummaryRows = Readonly<Record<string, EastType>>;

/** What a panel's summary is worked out from, over its booking kinds' row types `E` — what {@link AllocationSummaryContextTypeFor} constructs. */
export type AllocationSummaryContextType<E extends AllocationSummaryRows = AllocationSummaryRows> = StructType<{
    day: DateTimeType; columns: ArrayType<AllocationSummaryColumnType>;
    bookings: StructType<{ [S in keyof E & string]: DictType<StringType, AllocationBookingType<E[S]>> }>;
    resources: DictType<StringType, AllocationResourceType>; figures: DictType<StringType, ArrayType<FloatType>>;
    courses: DictType<StringType, AllocationCourseType>; unit: StringType;
}>;

/**
 * What a panel's `summary` is worked out from: the panel's columns, and the board as drafted — the unsaved edits in place.
 *
 * @remarks
 * What a bar counts and how it is rolled up are the app's. `figures` is what most summaries need: a figure for each resource
 * in each column, in the columns' order, a bin's the most in it. Added up over an aisle's shelves it is the aisle's stock
 * through the day, or what a bay takes for that aisle. A summary that rolls a bin up another way — what is left as it
 * closes, its mean, what lands in it — reads `courses`, each move by itself, or `bookings`, each with its own row.
 *
 * @typeParam E - The booking kinds' row types by slot
 * @param events - Each booking kind on the panel, its row type by its `events` slot: `{ deliveries: Delivery, runs: Run }`.
 *   A panel a kind books into has that kind; one that holds has every kind with allocations on it
 * @returns `StructType({ day, columns, bookings, resources, figures, courses, unit })`, the slots of `bookings` in name order
 * @throws {Error} Naming a slot given no East type, or when given no slot
 *
 * @property day - The plan day
 * @property columns - The panel's columns, in order: its lanes, or the bins of the time it shows
 * @property bookings - Each kind's bookings in the time the panel shows, by key: each booking its roles and its own row
 * @property resources - The resources the bookings are allocated to, by key: every one, whatever the narrowing hides
 * @property figures - A figure for each column, by resource. Of a bin: the most the resource has in it, where it keeps stock;
 *   what is on it while it is held, where it keeps none; the amounts in it, of a kind with an amount in each bin. Of a lane:
 *   what the lane's bookings put on the resource, or draw from it
 * @property courses - The stock of each resource that keeps it, through the time the panel shows, by key: what it opens with, and
 *   each move with what is there before and after it; empty for resources that keep none
 * @property unit - The quantity's unit, or empty
 */
export function AllocationSummaryContextTypeFor<const E extends AllocationSummaryRows>(events: E): AllocationSummaryContextType<E> {
    const slots = Object.keys(events).sort();
    const bare = slots.find((slot) => typeof (events[slot] as { readonly type?: unknown } | undefined)?.type !== "string");
    if (slots.length === 0 || bare !== undefined) {
        throw new Error("Allocation.Types.SummaryContext takes each booking kind on the panel, its row type by its `events` slot — { deliveries: Delivery }" +
            (bare === undefined ? "" : ` — and "${bare}" is given no East type`));
    }
    return StructType({
        day: DateTimeType, columns: ArrayType(AllocationSummaryColumnType),
        // A list, in name order: an object would list a slot named like an integer first (#1574)
        bookings: StructType(slots.map((slot): readonly [string, EastType] => [slot, DictType(StringType, AllocationBookingTypeFor(events[slot]!))])),
        resources: DictType(StringType, AllocationResourceType), figures: DictType(StringType, ArrayType(FloatType)),
        courses: DictType(StringType, AllocationCourseType), unit: StringType,
    }) as unknown as AllocationSummaryContextType<E>;
}

/**
 * One column's bar: its parts, stacked, against what the column is held to.
 *
 * @property values - How much of it each stage is, by the stage's key
 * @property max - What the bar's whole height is, its column's capacity; `none`, the most any column of the panel comes to
 * @property label - What is printed on it; `none`, its share of `max` in percent, or its total where it has none
 * @property tone - Its ring: `danger` for a column that is over, `warning` for one that is near it, any other for none. `none`,
 *   ringed only where its total passes its `max` — which a total can hide, one shelf over while the rest have room
 */
export const AllocationSummaryBarType = StructType({
    values: DictType(StringType, FloatType), max: OptionType(FloatType), label: OptionType(StringType), tone: OptionType(StatusTokenType),
});

/** Type representing {@link AllocationSummaryBarType}. */
export type AllocationSummaryBarType = typeof AllocationSummaryBarType;

/**
 * The few words that sum a summary up: beside its title while it is folded, and on its panel's rail.
 *
 * @property text - The words (`Peak 177 of 720 pal`)
 * @property tone - Their tone; `none` for plain text
 */
export const AllocationSummaryNoteType = StructType({ text: StringType, tone: OptionType(StatusTokenType) });

/** Type representing {@link AllocationSummaryNoteType}. */
export type AllocationSummaryNoteType = typeof AllocationSummaryNoteType;

/**
 * A panel's summary, as the app works it out.
 *
 * @property columns - A bar for each column it was given, in their order; a column with none draws none
 * @property note - The few words that sum it up; `none` for none
 */
export const AllocationSummaryType = StructType({ columns: ArrayType(AllocationSummaryBarType), note: OptionType(AllocationSummaryNoteType) });

/** Type representing {@link AllocationSummaryType}. */
export type AllocationSummaryType = typeof AllocationSummaryType;

/**
 * A slot's state.
 *
 * @property free - No booking is in it
 * @property booked - A booking booking a request is in it
 * @property reserved - Only reservations are in it
 */
export const AllocationSlotStatusType = VariantType({ free: NullType, booked: NullType, reserved: NullType });

/** Type representing {@link AllocationSlotStatusType}. */
export type AllocationSlotStatusType = typeof AllocationSlotStatusType;

/**
 * One lane slot of the plan day: a Table's row, or one per booking of its batch.
 *
 * @property lane - Its lane's key
 * @property at - Its time: the slot's start and its lane's offset
 * @property status - Free, booked or reserved
 * @property bookings - Its bookings, by time
 */
export const AllocationSlotType = StructType({ lane: StringType, at: DateTimeType, status: AllocationSlotStatusType, bookings: ArrayType(StringType) });

/** Type representing {@link AllocationSlotType}. */
export type AllocationSlotType = typeof AllocationSlotType;

/**
 * The board's layout.
 *
 * @property timeline - Lanes, links and resources
 * @property table - One row per slot
 */
export const AllocationLayoutType = VariantType({ timeline: NullType, table: NullType });

/** Type representing {@link AllocationLayoutType}. */
export type AllocationLayoutType = typeof AllocationLayoutType;

// ============================================================================
// The optimiser's request and answer (#1409, east-workspace#1622)
// ============================================================================

/**
 * One request to the app's optimiser (#1409, east-workspace#1622): the day in
 * view, the run's number and the rail's narrowing — the Elara eye's one call.
 * It carries no row: the function reads the day's bookings through the bookings'
 * record's indexes, the board's unsaved edits laid over them, and the requests
 * and the resources from the app's own records.
 *
 * @property day - The plan day
 * @property run - The run's number, from 1 per board per browser
 * @property slice - The rail's narrowing: each source's, by the source's name ({@link OptimiseSliceType}), the page's
 *   scope among it; empty for a board with no rail
 */
export const AllocationOptimiseRequestType = StructType({ day: DateTimeType, run: IntegerType, slice: OptimiseSliceType });

/** Type representing {@link AllocationOptimiseRequestType}. */
export type AllocationOptimiseRequestType = typeof AllocationOptimiseRequestType;

/**
 * An optimiser's answer over the bookings' record `D` — what
 * {@link AllocationOptimiseResultTypeFor} constructs.
 *
 * @typeParam D - The bookings' record type
 */
export type AllocationOptimiseResultType<D extends DictType<EastType, EastType> = DictType<EastType, EastType>> = StructType<{ bookings: PatchTypeOf<D> }>;

/**
 * The app's optimiser's answer (#1409, east-workspace#1622): a patch of the
 * bookings' record — for each key, a booking inserted, deleted, or updated by a patch
 * of its row. It is what `East.diff` gives of the bookings before and after, and
 * what a Save sends.
 *
 * @typeParam D - The bookings' record type
 * @param bookings - The bookings' record type, `DictType(K, Booking)` at the bookings' own key type
 * @returns `StructType({ bookings })`
 * @throws {Error} When given a type that is no Dict of bookings by key
 *
 * @property bookings - The bookings' patch; a new booking's key is the optimiser's own
 */
export function AllocationOptimiseResultTypeFor<D extends DictType<EastType, EastType>>(bookings: D): AllocationOptimiseResultType<D>;
/**
 * The app's optimiser's answer on a board of several booking kinds: a patch of
 * each kind's record, by its `events` slot, as a Calendar's and a Plan's
 * optimiser answers ({@link ScheduleOptimiseResultTypeFor}).
 *
 * @typeParam E - The booking kinds' record types by slot
 * @param events - Each booking kind's record type by its `events` slot: `{ deliveries: Deliveries, runs: Runs }`
 * @returns `StructType({ events })`, the slots in name order
 * @throws {Error} Naming a slot given a type that is no Dict of bookings by key
 *
 * @property events - Each kind's patch by slot; a new booking's key is the optimiser's own
 */
export function AllocationOptimiseResultTypeFor<E extends ScheduleOptimiseRecords>(events: E): ScheduleOptimiseResultType<E>;
export function AllocationOptimiseResultTypeFor(records: DictType<EastType, EastType> | ScheduleOptimiseRecords): AllocationOptimiseResultType | ScheduleOptimiseResultType {
    // An East type names itself; several kinds' are an object of them by slot.
    if (typeof records === "object" && records !== null && typeof (records as { readonly type?: unknown }).type !== "string") {
        return ScheduleOptimiseResultTypeFor(records as ScheduleOptimiseRecords);
    }
    const record = optimisedRecordType(records as EastType, (given) =>
        `Allocation.Types.OptimiseResult: is given ${given} — it takes the bookings' record type, a Dict of bookings by their key: DictType(StringType, Booking), or DictType(IntegerType, Booking) for bookings keyed by number`);
    return StructType({ bookings: PatchType(record) }) as unknown as AllocationOptimiseResultType;
}
