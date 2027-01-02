/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Roster's model over the app's own records (#1369, `Builder Interfaces
 * Spec.md` §5, §9): the payload as the renderer reads it; the Roster's pure
 * functions and codecs compiled once per duty row type, as the Allocation's
 * domain is — East decides which types are the same; the week assembled from
 * the duties' rows, the targets' and the week's own row, drafts in place; the
 * app's pay asked a person at a time; and the views' helpers. No UI, and no
 * record writes.
 *
 * @packageDocumentation
 */

import {
    BlobType, DateTimeType, DictType, East, EastTypeType, IntegerType, OptionType, SortedMap, SortedSet, StringType, StructType, compareFor, decodeBeast2For,
    encodeBeast2For, equalFor, fromEastTypeValue, none, parseFor, printFor, some, unchangedFor, variant, type EastType, type EastTypeValue, type ValueTypeOf, type option,
} from "@elaraai/east";
import type { ColorTokenType } from "@elaraai/east-ui";
import {
    ROSTER_LAYOUT_PERIODS, RosterAssignmentTypeFor, RosterCheckContextTypeFor, RosterContextType, RosterCoverageType, RosterIssueType,
    RosterPayRequestTypeFor, RosterPayType, RosterPayloadType, RosterPlaceType, RosterRequirementType, RosterShiftType, RosterSlotType, RosterStatusType,
    RosterTargetRolesType,
    RosterWeekTypeFor, RosterWhoType, ScheduleRosterRolesType, rosterCheck, rosterCoverage, rosterDayOf, rosterMove, rosterNewDuty, rosterPlacement,
    rosterShiftStart, rosterSpanWindow, rosterWeekHours, rosterWindow,
} from "@elaraai/e3-ui/internal";
import type { Formatters } from "@elaraai/east-ui-components";
import type { ItemColors } from "../shared/color/look.js";
import { DAY, weekStart } from "../shared/schedule/window.js";
import { isoWeekUTC, shiftCalendar } from "../shared/time/scale.js";
import { shownViews } from "../shared/views.js";
import { plural } from "../shared/schedule/words.js";
export { DAY, NARROW_WIDTH, dayStart, weekStart } from "../shared/schedule/window.js";

/** The decoded payload. */
export type RosterPayload = ValueTypeOf<typeof RosterPayloadType>;
/**
 * The payload as the renderer reads it: with which people and activities the
 * slice shows (#1342) — `none` for every one — beside every person and
 * activity, which coverage, pay and checks read.
 */
export type RosterValue = RosterPayload & { visiblePeople: option<Set<string>>; visibleActivities: option<Set<string>> };
/** A duty as the Roster reads it, its row the app's — opaque here, read through the app's own functions. */
export type Assignment = ValueTypeOf<RosterAssignmentTypeFor<EastType>>;
/** A week as the Roster reads it. */
export type Week = ValueTypeOf<RosterWeekTypeFor<EastType>>;
export type Slot = ValueTypeOf<typeof RosterSlotType>;
/** Where a duty stands: its day, its shift, and its group or none (#1548). */
export type Place = ValueTypeOf<typeof RosterPlaceType>;
export type Requirement = ValueTypeOf<typeof RosterRequirementType>;
export type Context = ValueTypeOf<typeof RosterContextType>;
export type Coverage = ValueTypeOf<typeof RosterCoverageType>;
export type Issue = ValueTypeOf<typeof RosterIssueType>;
export type Status = ValueTypeOf<typeof RosterStatusType>;
export type Who = ValueTypeOf<typeof RosterWhoType>;
/** A duty's roles, as the duty kind reads them from its row. */
export type Roles = ValueTypeOf<typeof ScheduleRosterRolesType>;
/** A target's roles, as the targets read them from their row. */
export type TargetRoles = ValueTypeOf<typeof RosterTargetRolesType>;
/** Each duty's cost by the app's pay codes, by its key. */
export type Pay = ValueTypeOf<typeof RosterPayType>;
export type Person = RosterValue["people"][number];
export type Activity = RosterValue["activities"][number];
export type Shift = RosterValue["shifts"][number];
export type Proposal = RosterValue["proposals"][number];
/** A week pattern, as the app declares it (#1406): seven days from the week's first day, each a shift's key or none. */
export type Pattern = RosterValue["patterns"][number];
/** A suggestion the week can take: in its slot of the week. */
export type PlacedProposal = Proposal & { readonly slot: Slot };
export type RosterStyles = Record<string, Record<string, unknown>>;
/** The Roster's layouts. */
export type RosterLayout = RosterPayload["settings"]["layout"]["type"];
/** The Roster's periods: Shifts shows a day or a week, People a week or a month (#1406). */
export type RosterPeriod = RosterPayload["settings"]["period"]["type"];
/**
 * Persisted viewer preferences; dates are epochs for local storage. `period` is the period of the layout in view, and
 * `held` the period the other layout had, so each layout keeps its own (#1406, P1); a view kept before `held` reads as
 * the defaults.
 */
export interface RosterView { layout: RosterLayout; period: RosterPeriod; date: number; held?: Partial<Record<RosterLayout, RosterPeriod>> | undefined }
/**
 * The inspector's selection is separate from edits and library filtering. A `personWeek` is a person's week (#1406,
 * D11): the inspector's person Details read that week, and a pattern applies to it. A `shiftDay` is a shift's day
 * across the groups (#1568): a day of a work requirement lane where the People layout draws no bands, whose Details
 * draw each group's slot and the skill lines summed over them. A work requirement's day names its week (`start`), as a
 * person-week does: a month's mark is a day of one of its weeks, which the inspector then reads.
 */
export type Selection = { type: "assignment" | "proposal" | "person"; key: string }
    | { type: "slot" | "requirement"; slot: Slot; start?: number } | { type: "group"; key: string } | { type: "shift"; key: string }
    | { type: "personWeek"; key: string; start: number } | { type: "shiftDay"; shift: string; day: number; start?: number };

/**
 * The week a selection names (#1406, D11; #1568): a person-week's, or a work requirement's day's — the week the
 * inspector, the commands and the checks then work over where a month shows several.
 *
 * @param selection - The selection
 * @returns Its week's first day, as a time; `undefined` for a selection naming none
 */
export function selectionWeek(selection: Selection | undefined): number | undefined {
    switch (selection?.type) {
        case "personWeek": case "slot": case "requirement": case "shiftDay": return selection.start;
        default: return undefined;
    }
}

/**
 * A period a layout takes (#1406, D1): the one given where the layout takes it, else the layout's first — Shifts a
 * day, People a week.
 *
 * @param layout - The layout
 * @param period - The period asked for
 * @param offered - The periods this Roster offers (`viewPeriods`): a layout taking none of them keeps its own
 * @returns The period the layout shows
 */
export function periodOf(layout: RosterLayout, period: RosterPeriod | undefined, offered: readonly { readonly type: string }[] = []): RosterPeriod {
    const takes = shownViews(ROSTER_LAYOUT_PERIODS[layout], offered);
    return period !== undefined && takes.includes(period) ? period : takes[0]!;
}

/**
 * Where pressing an issue goes, as its title's click takes it. In Week and Day, its day, with what it names selected. In
 * Month, which draws no one duty, its week in Week (P24) — or, with Week not offered, the month stays and the person-week
 * of the duty's person is selected: moving the date to a day of a week that starts in the month before would move the month.
 *
 * @param issue - The issue
 * @param view - The view
 * @param start - The first day of the issue's week
 * @param week - The issue's week as drafted
 * @param opensWeek - Whether the layout in view offers Week
 * @returns The view to show and what to select; each `undefined` where it stays as it is
 */
export function issueGoesTo(issue: Issue, view: RosterView, start: Date, week: Week, opensWeek: boolean): { view: RosterView | undefined; select: Selection | undefined } {
    const dated = issue.slot.type === "some" ? start.getTime() + Number(issue.slot.value.day) * DAY : undefined;
    const named: Selection | undefined = issue.assignment.type === "some" ? { type: "assignment", key: issue.assignment.value }
        : issue.fix.type === "some" && issue.fix.value.type === "accept" ? { type: "proposal", key: issue.fix.value.value }
            : issue.slot.type === "some" ? { type: "slot", slot: issue.slot.value } : undefined;
    if (view.period !== "month") return { view: dated === undefined ? undefined : { ...view, date: dated }, select: named };
    if (opensWeek) return { view: { ...view, period: "week", date: dated ?? start.getTime() }, select: named };
    const who = issue.assignment.type === "some" ? week.assignments.get(issue.assignment.value)?.who : undefined;
    return { view: undefined, select: who?.type === "person" ? { type: "personWeek", key: who.value, start: start.getTime() } : undefined };
}

/**
 * The weeks in view, and the window the Roster reads them over (#1406, D2): one week — the Shifts layout's day is a
 * day of it — or a month's, the four to six weeks that touch the month from the configured week start.
 */
export interface RosterSpan {
    /** The period in view. */
    readonly period: RosterPeriod;
    /** The first week's first day. */
    readonly start: Date;
    /** Each week's first day, in order: one, or a month's four to six. */
    readonly weeks: readonly Date[];
    /** The span's first instant: its first week's first day. */
    readonly from: Date;
    /** The span's end, exclusive: the day after its last week's last. */
    readonly to: Date;
    /** The month in view, its first day; `undefined` for a week. */
    readonly month: Date | undefined;
}

/** The first day of a UTC date's month. */
export function monthStart(date: Date): Date { return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)); }

/**
 * The span a view shows (see {@link RosterSpan}).
 *
 * @param date - The view's date, an epoch
 * @param period - The period in view
 * @param sunday - Whether weeks start on Sunday
 * @returns The span
 */
export function rosterSpan(date: number, period: RosterPeriod, sunday: boolean): RosterSpan {
    const at = new Date(date);
    if (period !== "month") {
        const start = weekStart(at, sunday);
        return { period, start, weeks: [start], from: start, to: new Date(start.getTime() + 7 * DAY), month: undefined };
    }
    const month = monthStart(at);
    const next = shiftCalendar(month, "month", 1);
    const weeks: Date[] = [];
    for (let week = weekStart(month, sunday); compareDate(week, next) < 0; week = new Date(week.getTime() + 7 * DAY)) weeks.push(week);
    const start = weeks[0]!;
    return { period, start, weeks, from: start, to: new Date(weeks[weeks.length - 1]!.getTime() + 7 * DAY), month };
}

/**
 * The ISO week number of a week, by its fourth day — the week's Thursday where weeks start on Monday, its Wednesday
 * where they start on Sunday: the number the shared navigator prints.
 *
 * @param week - The week's first day
 * @returns Its number
 */
export function weekNumber(week: Date): number { return isoWeekUTC(new Date(week.getTime() + 3 * DAY)); }

/**
 * A span's words (#1406, P2, P28): a week's days — `12–18 Mar` — or a month's weeks — `W10–W14`.
 *
 * @param format - The app's formatters
 * @param span - The span
 * @returns Its words
 */
export function spanWords(format: Pick<Formatters, "range" | "number">, span: RosterSpan): string {
    if (span.period !== "month") return format.range(span.from, new Date(span.to.getTime() - DAY));
    return `W${format.number(weekNumber(span.weeks[0]!))}–W${format.number(weekNumber(span.weeks[span.weeks.length - 1]!))}`;
}

/**
 * A month's label (#1406, P2): `March 2028 · W10–W14 · Mar 5 – Apr 1`.
 *
 * @param format - The app's formatters
 * @param span - The month's span
 * @returns The label
 */
export function monthWords(format: Pick<Formatters, "range" | "number" | "monthYear">, span: RosterSpan): string {
    const month = span.month ?? span.start;
    return `${format.monthYear(month)} · ${spanWords(format, span)} · ${format.range(span.from, new Date(span.to.getTime() - DAY))}`;
}

/**
 * One week of a span, as the frame assembles it from the records' rows, drafts in place (#1406): what the month's
 * cells draw, and what a pattern dropped on it applies to.
 */
export interface WeekState {
    /** Its first day. */
    readonly start: Date;
    /** The week as drafted, and as the records hold it. */
    readonly week: Week;
    readonly held: Week;
    /** Its duties as drafted, and as stored: each placed duty's row. */
    readonly duties: PlacedDuties;
    readonly heldDuties: PlacedDuties;
    /** Its targets as drafted. */
    readonly targets: PlacedTargets;
    /** Its periods (#1550): its own, or each of its seven days' where the Roster publishes by the day. */
    readonly periods: readonly WeekPeriod[];
}

export const sameSlot = equalFor(RosterSlotType);
export const slotKey = printFor(RosterSlotType);
export const parseSlot = parseFor(RosterSlotType);
export const weekKey = printFor(DateTimeType);
export const compareDate = compareFor(DateTimeType);
export const compareString = compareFor(StringType);
export const compareSlot = compareFor(RosterSlotType);
export const samePlace: (a: Place, b: Place) => boolean = equalFor(RosterPlaceType);
/** Whether two groups are the same: one group's both, or both no group (#1548). */
export const sameGroup: (a: option<string>, b: option<string>) => boolean = equalFor(OptionType(StringType));
export const placeKey: (place: Place) => string = printFor(RosterPlaceType);
const readPlace = parseFor(RosterPlaceType);
/** A place read back from its key (`placeKey`): what a drop's slot names; `undefined` for text naming none. */
export function parsePlace(text: string): Place | undefined {
    const read = readPlace(text);
    return read.success ? read.value : undefined;
}
/** A group's slot as a place: the place its duties stand in. */
export function placeOf(slot: Slot): Place { return { day: slot.day, group: some(slot.group), shift: slot.shift }; }
/** The slot a place is, a group's; `undefined` for no group's (#1548). */
export function slotOfPlace(place: Place): Slot | undefined {
    return place.group.type === "some" ? { day: place.day, group: place.group.value, shift: place.shift } : undefined;
}
/** Whether a duty stands in a slot: its group's shift on its day. */
export function inSlot(a: Pick<Assignment, "place">, slot: Slot): boolean { return samePlace(a.place, placeOf(slot)); }
/** The group a duty stands in, by its key; `undefined` for a duty in no group yet (#1548). */
export function groupOf(a: Pick<Assignment, "place">): string | undefined { return a.place.group.type === "some" ? a.place.group.value : undefined; }
/**
 * No group's band (#1548): the key the No group band of either layout is drawn and folded by — the empty key, as the
 * Calendar's Unassigned row is keyed. Where a duty may be in no group, no group of the Roster's takes it ({@link configError}).
 */
export const NO_GROUP = "";
/**
 * A group's name where the Roster says where a duty stands: the group's label — its key, for a group no longer
 * configured — or the vocabulary's No group, for none (#1548).
 *
 * @param value - The payload: its groups and its words
 * @param group - The group, or none
 * @returns Its name
 */
export function groupName(value: Pick<RosterPayload, "groups" | "vocabulary">, group: option<string>): string {
    if (group.type !== "some") return value.vocabulary.noGroup;
    return value.groups.find(g => g.key === group.value)?.label ?? group.value;
}
export const sameWho: (a: Who, b: Who) => boolean = equalFor(RosterWhoType);
export const whoKey: (who: Who) => string = printFor(RosterWhoType);
const sameRequirement = equalFor(RosterRequirementType);
const sameBytes = equalFor(BlobType);

/** A window, half open. */
const SpanType = StructType({ from: DateTimeType, to: DateTimeType });
/** The day arithmetic the Roster's views and gestures share, by East's own DateTime arithmetic, compiled once. */
let days: {
    /** The window a week's duties are read over: the week, and the twelve hours either side a duty's start may stand from its shift's start on one of its days (§5.5, rule 1). */
    window: (start: Date) => { from: Date; to: Date };
    /** The week itself: from its first day for seven. */
    week: (start: Date) => { from: Date; to: Date };
    /** The week before's first day. */
    before: (start: Date) => Date;
    /** A span moved to start elsewhere, its length kept. */
    moveTo: (from: Date, to: Date, at: Date) => { from: Date; to: Date };
    /** The twelve hours either side of an instant. */
    around: (at: Date) => { from: Date; to: Date };
    /** A slot's day: the week's first day, and so many days on. */
    dayAt: (start: Date, day: bigint) => Date;
    /** Which day of the week a UTC midnight is, from the week's first day. */
    dayIndex: (start: Date, day: Date) => bigint;
    /** A shift's own times on a day: from its start, for its hours. */
    shiftSpan: (day: Date, shift: Shift) => { from: Date; to: Date };
    /** The window a span's duties are read over: the span, and the twelve hours either side its duties' starts may stand from their shifts'. */
    spanWindow: (from: Date, to: Date) => { from: Date; to: Date };
} | undefined;
function rosterDays() {
    if (days !== undefined) return days;
    // How far a duty's start may stand from its shift's is e3-ui's, the one measure an app's fit reads the duties by too
    // (east-workspace#1624): every window here is one of its.
    const spanWindow = East.compile(rosterSpanWindow, []);
    days = {
        window: East.compile(rosterWindow, []),
        spanWindow,
        week: East.compile(East.function([DateTimeType], SpanType, (_$, start) => ({ from: start, to: start.addDays(7n) })), []),
        before: East.compile(East.function([DateTimeType], DateTimeType, (_$, start) => start.subtractDays(7n)), []),
        moveTo: East.compile(East.function([DateTimeType, DateTimeType, DateTimeType], SpanType, (_$, from, to, at) => ({ from: at, to: at.addMilliseconds(from.durationMilliseconds(to)) })), []),
        around: (at) => spanWindow(at, at),
        dayAt: East.compile(East.function([DateTimeType, IntegerType], DateTimeType, (_$, start, day) => start.addDays(day)), []),
        dayIndex: East.compile(East.function([DateTimeType, DateTimeType], IntegerType, (_$, start, day) => East.Float.roundHalf(start.durationDays(day))), []),
        shiftSpan: East.compile(East.function([DateTimeType, RosterShiftType], SpanType, ($, day, shift) => {
            const startOf = $.const(rosterShiftStart);
            const from = $.const(startOf(day, shift));
            return { from, to: from.addHours(shift.hours) };
        }), []),
    };
    return days;
}

/**
 * The window the Roster reads a week's duties over: the week, and the twelve
 * hours either side a duty's start may stand from its shift's start on one of
 * the week's days (§5.5, rule 1).
 *
 * @param start - The week's first day
 * @returns The window, half open
 */
export function weekWindow(start: Date): { from: Date; to: Date } { return rosterDays().window(start); }
/**
 * The window the Roster reads a span's duties over (#1406, P26): the span's weeks, and the twelve hours either side a
 * duty's start may stand from its shift's start on one of their days.
 *
 * @param span - The span
 * @returns The window, half open
 */
export function spanWindow(span: Pick<RosterSpan, "from" | "to">): { from: Date; to: Date } { return rosterDays().spanWindow(span.from, span.to); }
/**
 * The week itself: its seven days.
 *
 * @param start - The week's first day
 * @returns The week, half open
 */
export function weekSpan(start: Date): { from: Date; to: Date } { return rosterDays().week(start); }
/**
 * The week before a week.
 *
 * @param start - The week's first day
 * @returns The week before's first day
 */
export function weekBefore(start: Date): Date { return rosterDays().before(start); }
/**
 * A duty's times moved to start elsewhere, its length kept: what a later start's fix writes.
 *
 * @param a - The duty
 * @param at - Where it starts now
 * @returns Its start and end
 */
export function startingAt(a: Pick<Assignment, "start" | "end">, at: Date): { start: Date; end: Date } {
    const span = rosterDays().moveTo(a.start, a.end, at);
    return { start: span.from, end: span.to };
}

// ============================================================================
// The domain: compiled once per duty row type
// ============================================================================

/** A duty kind's placement of one duty: placed in the week, another week's, or a duty the Roster cannot place. */
export type Placement = { type: "placed"; value: Assignment } | { type: "elsewhere"; value: null } | { type: "unplaced"; value: Issue };

/** The Roster's codecs and pure functions at one duty row type, compiled once. */
export interface RosterDomain {
    /** The app's duty row type. */
    readonly rowType: EastType;
    /** A row as bytes, and back. */
    readonly encodeRow: (row: unknown) => Uint8Array;
    readonly decodeRow: (bytes: Uint8Array) => unknown;
    /** Whether two duties read alike: a duty unlike the record's is a draft. */
    readonly sameAssignment: (a: Assignment, b: Assignment) => boolean;
    /** Whether two weeks read alike: what the fit asks again over. */
    readonly sameWeek: (a: Week, b: Week) => boolean;
    /** A duty as the Roster reads it, in the week of `start`. */
    readonly placement: (roles: Roles, row: unknown, key: string, start: Date, context: Context) => Placement;
    /** Every configured slot's coverage, its cost the pay's. */
    readonly coverage: (week: Week, context: Context, pay: Pay) => SortedMap<Slot, Coverage>;
    /** The built-in checks. */
    readonly check: (week: Week, context: Context) => Issue[];
    /** Each person's hours for the week. */
    readonly hours: (week: Week, context: Context) => SortedMap<string, number>;
    /** The pay's question, as bytes. */
    readonly encodePayRequest: (request: { who: Who; start: Date; duties: SortedMap<string, Assignment>; context: Context }) => Uint8Array;
    /** One person's duties, as bytes: what a person's pay is kept by. */
    readonly encodeDuties: (duties: SortedMap<string, Assignment>) => Uint8Array;
    /** The app's check's question, as bytes. */
    readonly encodeCheckContext: (context: { start: Date; week: Week; context: Context; coverage: SortedMap<Slot, Coverage>; pay: Pay }) => Uint8Array;
}

const sameTypeValue = equalFor(EastTypeType);
const domains: { type: EastTypeValue; domain: RosterDomain }[] = [];

/**
 * The domain for a duty kind's row type: built and compiled the first time a
 * type is seen, then shared — East decides which types are the same.
 *
 * @param rowType - The duty kind's `rowType`
 * @returns Its codecs and compiled pure functions
 */
export function rosterDomain(rowType: EastTypeValue): RosterDomain {
    const known = domains.find(d => sameTypeValue(d.type, rowType));
    if (known !== undefined) return known.domain;
    const row = fromEastTypeValue(rowType) as EastType;
    const assignmentType = RosterAssignmentTypeFor(row);
    const weekType = RosterWeekTypeFor(row);
    const domain: RosterDomain = {
        rowType: row,
        encodeRow: encodeBeast2For(row) as (value: unknown) => Uint8Array,
        decodeRow: decodeBeast2For(row) as (bytes: Uint8Array) => unknown,
        sameAssignment: unchangedFor(assignmentType) as unknown as RosterDomain["sameAssignment"],
        sameWeek: unchangedFor(weekType) as unknown as RosterDomain["sameWeek"],
        placement: East.compile(rosterPlacement(row), []) as unknown as RosterDomain["placement"],
        coverage: East.compile(rosterCoverage(row), []) as unknown as RosterDomain["coverage"],
        check: East.compile(rosterCheck(row), []) as unknown as RosterDomain["check"],
        hours: East.compile(rosterWeekHours(row), []) as unknown as RosterDomain["hours"],
        encodePayRequest: encodeBeast2For(RosterPayRequestTypeFor(row)) as unknown as RosterDomain["encodePayRequest"],
        encodeDuties: encodeBeast2For(DictType(StringType, assignmentType)) as unknown as RosterDomain["encodeDuties"],
        encodeCheckContext: encodeBeast2For(RosterCheckContextTypeFor(row)) as unknown as RosterDomain["encodeCheckContext"],
    };
    domains.push({ type: rowType, domain });
    return domain;
}

/** The app's check's question over a reference record (#1551): the week's, and the record's rows over it by key. */
export interface RosterReferenceCheckAsk {
    start: Date; week: Week; context: Context; coverage: SortedMap<Slot, Coverage>; pay: Pay; reference: SortedMap<string, unknown>;
}

const referenceCheckEncoders: { row: EastTypeValue; reference: EastTypeValue; encode: (ask: RosterReferenceCheckAsk) => Uint8Array }[] = [];

/**
 * The app's check's question at the duty row type and a reference record's
 * row type (#1551), `CheckContext(R, P)`, as bytes: its encoder made the first
 * time the pair is seen, then shared — East decides which types are the same.
 *
 * @param rowType - The duty kind's `rowType`
 * @param referenceType - The reference record's row type
 * @returns The question's encoder
 */
export function rosterReferenceCheckEncoder(rowType: EastTypeValue, referenceType: EastTypeValue): (ask: RosterReferenceCheckAsk) => Uint8Array {
    const known = referenceCheckEncoders.find(e => sameTypeValue(e.row, rowType) && sameTypeValue(e.reference, referenceType));
    if (known !== undefined) return known.encode;
    const type = RosterCheckContextTypeFor(fromEastTypeValue(rowType) as EastType, fromEastTypeValue(referenceType) as EastType);
    const encode = encodeBeast2For(type) as unknown as (ask: RosterReferenceCheckAsk) => Uint8Array;
    referenceCheckEncoders.push({ row: rowType, reference: referenceType, encode });
    return encode;
}

/** The time arithmetic every row type shares (§5.5), compiled once. */
let times: {
    dayOf: (start: Date, clock: Shift["start"]) => Date;
    shiftStart: (day: Date, shift: Shift) => Date;
    move: (roles: Roles, start: Date, place: Place, context: Context) => option<Roles>;
    newDuty: (who: Who, place: Place, start: Date, position: option<string>, activity: option<string>, context: Context) => option<Roles>;
} | undefined;
export function rosterTimes() {
    times ??= {
        dayOf: East.compile(rosterDayOf, []) as (start: Date, clock: Shift["start"]) => Date,
        shiftStart: East.compile(rosterShiftStart, []) as (day: Date, shift: Shift) => Date,
        move: East.compile(rosterMove, []) as unknown as NonNullable<typeof times>["move"],
        newDuty: East.compile(rosterNewDuty, []) as unknown as NonNullable<typeof times>["newDuty"],
    };
    return times;
}

// ============================================================================
// The week, assembled from the records' rows
// ============================================================================

/**
 * One stored duty as the duty kind's `rows` gives it: its roles, its row's bytes, its row, decoded once, and its value in
 * each colouring its kind lists (east-workspace#2172).
 */
export interface StoredDuty { readonly roles: Roles; readonly bytes: Uint8Array; readonly row: unknown; readonly colors: ItemColors }
/** One stored target as the targets' `rows` give it: its roles and its row's bytes. */
export interface StoredTarget { readonly roles: TargetRoles; readonly bytes: Uint8Array }
/** A duty's row as a draft holds it: its bytes, its roles and its colourings' values, as the duty kind reads them from it. */
export interface DraftedDuty { readonly bytes: Uint8Array; readonly roles: Roles; readonly row: unknown; readonly colors: ItemColors }
/** A placed duty's row: its bytes and its roles, which a write starts from, and its colourings' values, which it is drawn by. */
export interface PlacedRow { readonly bytes: Uint8Array; readonly roles: Roles; readonly colors: ItemColors }

/** The week's duties as one reading holds them: each placed duty, each one's row, and what the Roster cannot place. */
export interface PlacedDuties {
    /** Each duty placed in the week, by key. */
    readonly assignments: SortedMap<string, Assignment>;
    /** Each placed duty's row, by key. */
    readonly rows: ReadonlyMap<string, PlacedRow>;
    /** The issues listing the week's duties the Roster cannot place (§5.5, rule 8). */
    readonly unplaced: readonly Issue[];
}

/**
 * The week's duties as the records hold them: each stored duty read in the
 * week of `start`, by key.
 *
 * @param domain - The duty row type's domain
 * @param stored - The duties the window read
 * @param start - The week's first day
 * @param context - The configuration
 * @returns The duties placed in the week, their rows, and what cannot be placed
 */
export function placeStored(domain: RosterDomain, stored: ReadonlyMap<string, StoredDuty>, start: Date, context: Context): PlacedDuties {
    const assignments = new SortedMap<string, Assignment>([], compareString);
    const rows = new Map<string, PlacedRow>();
    const unplaced: Issue[] = [];
    for (const [key, duty] of stored) {
        const placement = domain.placement(duty.roles, duty.row, key, start, context);
        if (placement.type === "placed") { assignments.set(key, placement.value); rows.set(key, { bytes: duty.bytes, roles: duty.roles, colors: duty.colors }); }
        else if (placement.type === "unplaced") unplaced.push(placement.value);
    }
    return { assignments, rows, unplaced };
}

/**
 * The week's duties as drafted: the stored ones, each a draft holds in its
 * draft's place — a draft of any week, placed in this one where its day is —
 * and each one a draft removes gone.
 *
 * @param domain - The duty row type's domain
 * @param stored - The week's duties as the records hold them
 * @param drafts - Every drafted duty of the session, by key: its row, or `undefined` for one removed
 * @param start - The week's first day
 * @param context - The configuration
 * @returns The duties placed in the week as drafted, their rows, and what cannot be placed
 */
export function placeDrafted(domain: RosterDomain, stored: PlacedDuties, drafts: ReadonlyMap<string, DraftedDuty | undefined>, start: Date, context: Context): PlacedDuties {
    if (drafts.size === 0) return stored;
    const assignments = new SortedMap<string, Assignment>(stored.assignments, compareString);
    const rows = new Map(stored.rows);
    const unplaced = stored.unplaced.filter(issue => issue.assignment.type !== "some" || !drafts.has(issue.assignment.value));
    for (const [key, draft] of drafts) {
        assignments.delete(key);
        rows.delete(key);
        if (draft === undefined) continue;
        const placement = domain.placement(draft.roles, draft.row, key, start, context);
        if (placement.type === "placed") { assignments.set(key, placement.value); rows.set(key, { bytes: draft.bytes, roles: draft.roles, colors: draft.colors }); }
        else if (placement.type === "unplaced") unplaced.push(placement.value);
    }
    return { assignments, rows, unplaced };
}

/** The week's targets: each slot's requirement, and the key of the row that holds it. */
export interface PlacedTargets {
    readonly requirements: SortedMap<Slot, Requirement>;
    /** Each slot's target row: its key and its bytes, as drafted. */
    readonly rows: SortedMap<Slot, { readonly key: string; readonly bytes: Uint8Array }>;
}

/**
 * The week's targets, a row per slot: the first row of a slot in key order
 * holds its target; a row of another day, group or shift than the Roster's is
 * no slot's. A slot's hours needed are the targets' own (#1678), read from its
 * row as drafted with its shift's nominal hours, so an edit of the row moves
 * them before Save.
 *
 * @param stored - The targets the week's read gave, by key
 * @param drafts - Every drafted target of the session, by key: its bytes and roles, or `undefined` for one removed
 * @param start - The week's first day
 * @param value - The payload: its groups, its shifts and its targets
 * @returns The week's requirements, and each slot's row; none for a Roster with no targets
 */
export function placeTargets(stored: ReadonlyMap<string, StoredTarget>, drafts: ReadonlyMap<string, StoredTarget | undefined>, start: Date,
    value: Pick<RosterPayload, "groups" | "shifts" | "targets">): PlacedTargets {
    const requirements = new SortedMap<Slot, Requirement>([], compareSlot);
    const rows = new SortedMap<Slot, { key: string; bytes: Uint8Array }>([], compareSlot);
    if (value.targets.type !== "some") return { requirements, rows };
    const kind = value.targets.value;
    const merged = new SortedMap<string, StoredTarget>([...stored].filter(([key]) => !drafts.has(key)), compareString);
    for (const [key, draft] of drafts) if (draft !== undefined) merged.set(key, draft);
    const end = weekSpan(start).to;
    for (const [key, target] of merged) {
        const { day, group, shift } = target.roles;
        if (compareDate(day, start) < 0 || compareDate(day, end) >= 0) continue;
        const of = shiftOf(value, shift);
        if (!value.groups.some(g => g.key === group) || of === undefined) continue;
        const slot: Slot = { day: rosterDays().dayIndex(start, day), group, shift };
        if (rows.has(slot)) continue;
        rows.set(slot, { key, bytes: target.bytes });
        requirements.set(slot, { positions: target.roles.positions, hours: target.roles.hours, needed: kind.needed(target.bytes, of.hours) });
    }
    return { requirements, rows };
}

/** A period's own row — a week's, or a day's where the Roster publishes by the day (#1550) — as drafted, and what it says. */
export interface PlacedPeriod {
    /** Its row's bytes; `undefined` for a period with no row: Not started. */
    readonly bytes: Uint8Array | undefined;
    /** Its status. */
    readonly status: Status;
    /** The suggestions it dismissed. */
    readonly dismissed: Set<string>;
}

/** A period with no row of its own: Not started — its status the draft's, nothing dismissed. */
export const NO_PERIOD: PlacedPeriod = { bytes: undefined, status: variant("draft", null), dismissed: new SortedSet([], compareString) };

/** Whether a period's row is its own: what a period with no row reads as Not started for. */
export function started(period: PlacedPeriod): boolean { return period.bytes !== undefined; }

/**
 * One of a week's periods (#1550): the week itself, where the Roster publishes by the week, or one of its days, where
 * `Schedule.periods` declares `every: "day"` — what Publish writes, and what a gesture on one of its days asks first.
 */
export interface WeekPeriod {
    /** Its first instant: its row's key, the week's first day or the day's. */
    readonly start: Date;
    /** The first of the week's days it holds, from zero. */
    readonly from: number;
    /** The day after its last, from zero: seven for the week. */
    readonly to: number;
    /** Its own row as drafted, and as stored. */
    readonly period: PlacedPeriod;
    readonly held: PlacedPeriod;
}

/** Whether the Roster publishes by the day: its periods declare `every: "day"` (#1550). */
export function byDay(value: Pick<RosterPayload, "periods">): boolean {
    return value.periods.type === "some" && value.periods.value.every.type === "day";
}

const WHOLE_WEEK: readonly { readonly from: number; readonly to: number }[] = [{ from: 0, to: 7 }];
const EACH_DAY: readonly { readonly from: number; readonly to: number }[] = Array.from({ length: 7 }, (_, day) => ({ from: day, to: day + 1 }));

/**
 * A week's periods (#1550): the week, or each of its days.
 *
 * @param start - The week's first day
 * @param days - Whether the periods are days
 * @param row - A period's own row as drafted and as stored, by its first instant
 * @returns The periods, in the week's order
 */
export function weekPeriods(start: Date, days: boolean, row: (at: Date) => { readonly period: PlacedPeriod; readonly held: PlacedPeriod }): readonly WeekPeriod[] {
    return (days ? EACH_DAY : WHOLE_WEEK).map(({ from, to }) => {
        const at = new Date(start.getTime() + from * DAY);
        return { start: at, from, to, ...row(at) };
    });
}

/**
 * The period holding a day of its week (#1550).
 *
 * @param periods - The week's periods
 * @param day - The day, from zero
 * @returns The period; `undefined` for a day the week does not hold
 */
export function periodOn(periods: readonly WeekPeriod[], day: bigint | number): WeekPeriod | undefined {
    const at = Number(day);
    return periods.find(period => period.from <= at && at < period.to);
}

/** Whether a period takes edits (#1550): its row a draft's — Not started among them — as stored and as drafted. */
export function takesEdits(period: WeekPeriod): boolean { return editableStatus(period.held.status) && editableStatus(period.period.status); }

/**
 * A week's status from its periods' (#1550), what the app's check and optimiser read: its own row's, or over its days
 * the draft's while any day is a draft, else — every day published — the published case at the latest time a day
 * was published, else the first of the app's own cases a day holds.
 *
 * @param periods - The week's periods' rows
 * @returns The status
 */
export function weekStatus(periods: readonly PlacedPeriod[]): Status {
    if (periods.length === 1) return periods[0]!.status;
    if (periods.length === 0 || periods.some(period => period.status.type === "draft")) return variant("draft", null);
    const other = periods.find(period => period.status.type === "other");
    if (other !== undefined) return other.status;
    let at: option<Date> = none;
    for (const { status } of periods) {
        if (status.type === "published" && status.value.at.type === "some" && (at.type === "none" || compareDate(status.value.at.value, at.value) > 0)) at = status.value.at;
    }
    return variant("published", { at });
}

/**
 * A week as the Roster reads it: its duties, its targets and its periods' rows — its status theirs (`weekStatus`),
 * and its dismissals every period's.
 *
 * @param duties - Its duties
 * @param targets - Its targets
 * @param periods - Its periods' rows: its own, or its days'
 * @returns The week
 */
export function weekOf(duties: PlacedDuties, targets: PlacedTargets, periods: readonly PlacedPeriod[]): Week {
    const dismissed = periods.length === 1 ? periods[0]!.dismissed : new SortedSet(periods.flatMap(period => [...period.dismissed]), compareString);
    return { status: weekStatus(periods), assignments: duties.assignments, requirements: targets.requirements, dismissed };
}

/** A week with nothing in it yet: Not started. */
export function emptyWeek(): Week {
    return weekOf({ assignments: new SortedMap([], compareString), rows: new Map(), unplaced: [] },
        { requirements: new SortedMap([], compareSlot), rows: new SortedMap([], compareSlot) }, [NO_PERIOD]);
}

/** Whether a period is open to edits by its status: a draft — Not started among them — and never the published case or another. */
export function editableStatus(status: Status): boolean { return status.type === "draft"; }

/**
 * A count of a roster's issues as it is said: `1 issue`, `3 issues`.
 *
 * @param n - How many issues
 * @returns The count in words
 */
export function issuesSaid(n: number): string {
    return plural(n, "issue");
}
/** A period's status chip's words: Not started, Draft, Published, or the app's own case by its name. */
export function statusText(period: PlacedPeriod): string {
    if (!started(period)) return "Not started";
    return period.status.type === "draft" ? "Draft" : period.status.type === "published" ? "Published" : period.status.value;
}

/**
 * The status chip's words over a week's periods (#1550): its one period's (`statusText`), or over its days Published
 * once every day is, Not started while none is, the app's own case where every day holds it, else how many days are
 * published — `3 of 7 published` — or Draft while none is.
 *
 * @param periods - The week's periods' rows
 * @returns The words
 */
export function periodsText(periods: readonly PlacedPeriod[]): string {
    if (periods.length === 1) return statusText(periods[0]!);
    const published = periods.filter(period => period.status.type === "published").length;
    if (published === periods.length) return "Published";
    if (periods.every(period => !started(period))) return "Not started";
    const first = periods[0]?.status;
    if (first?.type === "other" && periods.every(period => started(period) && period.status.type === "other" && compareString(period.status.value, first.value) === 0)) return first.value;
    return published === 0 ? "Draft" : `${published} of ${periods.length} published`;
}

// ============================================================================
// Pay, a person at a time (§5.6)
// ============================================================================

/** Test-only probe: told of each question the pay is asked. `undefined` outside tests. */
let payProbe: ((who: Who) => void) | undefined;
/**
 * Install (or clear) the probe the pay's questions are told to. Test use only.
 *
 * @param fn - Told of each question's person or agency; `undefined` clears it
 */
export function setRosterPayProbe(fn: ((who: Who) => void) | undefined): void { payProbe = fn; }

/** One person's or agency's pay as last asked: the bytes of the duties it was asked of, and its answer — `undefined` for a call that threw. */
interface Asked { readonly duties: Uint8Array; readonly answer: Pay | undefined; readonly error: string | undefined }

/** What the pay gives the week: each duty's cost by code, and whose pay could not be worked out. */
export interface WeekPay {
    /** Each duty's cost by the app's codes, by its key: every person's answers merged. */
    readonly pay: Pay;
    /** Each person or agency whose pay threw, and why. */
    readonly failed: readonly { readonly who: Who; readonly error: string }[];
}

/** No pay: no costs show. */
export const NO_PAY: WeekPay = { pay: new SortedMap([], compareString), failed: [] };

/**
 * The app's pay, asked a person at a time (§5.6, B17): once for each person
 * with duties in the week and once for each agency with requests, each answer
 * kept by the bytes of that person's duties, so a change asks again only for
 * the people whose duties, or whose duties' rows, it changed. A new context or
 * week asks everyone again.
 */
export class RosterPayCache {
    private kept = new Map<string, Asked>();
    private context: Context | undefined;
    /** The week the answers kept are of, by its first day: another week, by East's ordering, asks everyone again (#1650). */
    private start: Date | undefined;

    /**
     * The week's pay.
     *
     * @param domain - The duty row type's domain
     * @param pay - The app's pay, over bytes
     * @param week - The week as drafted
     * @param start - Its first day
     * @param context - The configuration, kept by identity: a new one asks everyone again
     * @returns Each duty's cost, and whose pay threw
     */
    run(domain: RosterDomain, pay: (bytes: Uint8Array) => Pay, week: Week, start: Date, context: Context): WeekPay {
        if (!Object.is(context, this.context) || this.start === undefined || compareDate(this.start, start) !== 0) { this.kept.clear(); this.context = context; this.start = start; }
        const byWho = new SortedMap<string, { who: Who; duties: SortedMap<string, Assignment> }>([], compareString);
        for (const [key, duty] of week.assignments) {
            const id = whoKey(duty.who);
            let held = byWho.get(id);
            if (held === undefined) { held = { who: duty.who, duties: new SortedMap([], compareString) }; byWho.set(id, held); }
            held.duties.set(key, duty);
        }
        const merged: Pay = new SortedMap([], compareString);
        const failed: { who: Who; error: string }[] = [];
        const next = new Map<string, Asked>();
        for (const [id, { who, duties }] of byWho) {
            const bytes = domain.encodeDuties(duties);
            const before = this.kept.get(id);
            let asked = before;
            if (asked === undefined || !sameBytes(asked.duties, bytes)) {
                payProbe?.(who);
                try {
                    asked = { duties: bytes, answer: pay(domain.encodePayRequest({ who, start, duties, context })), error: undefined };
                } catch (error) {
                    asked = { duties: bytes, answer: undefined, error: error instanceof Error ? error.message : String(error) };
                }
            }
            next.set(id, asked);
            if (asked.answer === undefined) { failed.push({ who, error: asked.error ?? "" }); continue; }
            // Only the person's own duties: an answer naming another's is no one's.
            for (const [key, costs] of asked.answer) if (duties.has(key)) merged.set(key, costs);
        }
        this.kept = next;
        return { pay: merged, failed };
    }
}

/** A week's coverage as last worked out: the week it was worked out over, and the coverage. */
interface WorkedOut { readonly week: Week; readonly coverage: ReadonlyMap<Slot, Coverage> }

/**
 * Each week of a month's coverage, as the People layout's work requirement
 * sums it (#1568): its hours alone, no pay asked, each week's kept by the week
 * as it was worked out over, so a change works out again only the weeks it
 * changed — an edit in one week leaves the others' standing. The week the
 * inspector reads is given its own coverage, whose hours its pay leaves as
 * they are. A new domain or context works out every week again.
 */
export class RosterSpanCoverage {
    /** Each week's coverage as last worked out, by its first day, in East's order (#1650). */
    private kept = new SortedMap<Date, WorkedOut>([], compareDate);
    private domain: RosterDomain | undefined;
    private context: Context | undefined;

    /**
     * The span's coverage, a week at a time.
     *
     * @param domain - The duty row type's domain
     * @param context - The configuration, kept by identity
     * @param weeks - The span's weeks, each its first day and the week as drafted
     * @param primary - The week the inspector reads, by its first day, and its coverage, the pay's costs in it
     * @returns Each week's coverage, in the span's order
     */
    run(domain: RosterDomain, context: Context, weeks: readonly Pick<WeekState, "start" | "week">[],
        primary: { readonly start: Date; readonly coverage: ReadonlyMap<Slot, Coverage> }): readonly ReadonlyMap<Slot, Coverage>[] {
        if (!Object.is(domain, this.domain) || !Object.is(context, this.context)) { this.kept.clear(); this.domain = domain; this.context = context; }
        const next = new SortedMap<Date, WorkedOut>([], compareDate);
        const made = weeks.map(({ start, week }) => {
            const before = this.kept.get(start);
            const coverage = compareDate(start, primary.start) === 0 ? primary.coverage
                : before !== undefined && domain.sameWeek(before.week, week) ? before.coverage
                : domain.coverage(week, context, NO_PAY.pay);
            next.set(start, { week, coverage });
            return coverage;
        });
        this.kept = next;
        return made;
    }
}


/** A pay's costs, totalled: in all, and by code. */
export interface Costs { readonly total: number; readonly byCode: SortedMap<string, number> }
/** No costs. */
export const NO_COSTS: Costs = { total: 0, byCode: new SortedMap([], compareString) };

/**
 * The duties' costs totalled, in all and by code (§5.6).
 *
 * @param pay - Each duty's costs by code
 * @param keys - The duties to total
 * @returns Their total, and by code
 */
export function costsOf(pay: Pay, keys: Iterable<string>): Costs {
    const byCode = new SortedMap<string, number>([], compareString);
    let total = 0;
    for (const key of keys) {
        for (const [code, amount] of pay.get(key) ?? []) {
            byCode.set(code, (byCode.get(code) ?? 0) + amount);
            total += amount;
        }
    }
    return { total, byCode };
}

// ============================================================================
// The views' helpers
// ============================================================================

/** Complete staff and activities remain available to domain checks when Slice hides a row. */
export function rosterContext(value: RosterPayload): Context {
    return { people: new SortedMap(value.people.map(person => [person.key, person] as const), compareString), groups: value.groups,
        activities: value.activities, shifts: value.shifts, positions: value.positions, agencies: value.agencies, rules: value.rules };
}
/** A group's skills: the activities of that group, in the activities' order. */
export function groupSkills(value: Pick<RosterPayload, "activities">, group: string): Activity[] {
    return value.activities.filter(activity => activity.group.type === "some" && activity.group.value === group);
}
/** The duties: the activities of no group, which every group may assign. */
export function duties(value: Pick<RosterPayload, "activities">): Activity[] {
    return value.activities.filter(activity => activity.group.type === "none");
}
/**
 * What a group's duty may hold: its skills, then the duties — those the
 * slice's `activities` source shows (#1342), and `keep` always: the duty's
 * own, as stored and as an edit has it. A duty in no group yet holds a duty
 * alone (#1548): a group's skill is its own duties'.
 */
export function activityChoices(value: Pick<RosterValue, "activities" | "visibleActivities">, group: string | undefined, keep: readonly string[] = []): Activity[] {
    const shown = value.visibleActivities;
    return [...(group === undefined ? [] : groupSkills(value, group)), ...duties(value)].filter(activity => shown.type === "none" || shown.value.has(activity.key) || keep.includes(activity.key));
}
/** An activity by its key. */
export function activityOf(value: Pick<RosterPayload, "activities">, key: string): Activity | undefined {
    return value.activities.find(activity => activity.key === key);
}
/** A shift by its key. */
export function shiftOf(value: Pick<RosterPayload, "shifts">, key: string): Shift | undefined {
    return value.shifts.find(shift => shift.key === key);
}
/** A pattern by its key (#1406). */
export function patternOf(value: Pick<RosterPayload, "patterns">, key: string): Pattern | undefined {
    return value.patterns.find(pattern => pattern.key === key);
}
/**
 * Why a pattern cannot be applied (#1406, P23): other than seven days, or a day naming a shift the Roster has not
 * configured; `undefined` for one that can.
 *
 * @param value - The payload: its shifts
 * @param pattern - The pattern
 * @returns The reason, as its card says it: `8 days`, `shift "twilight" isn't configured`
 */
export function patternProblem(value: Pick<RosterPayload, "shifts">, pattern: Pattern): string | undefined {
    if (pattern.days.length !== 7) return `${pattern.days.length} days`;
    for (const day of pattern.days) {
        if (day.type === "some" && shiftOf(value, day.value) === undefined) return `shift "${day.value}" isn't configured`;
    }
    return undefined;
}
/**
 * A pattern's meta (#1406, §8): how many days it works, and their hours — `5 shifts · 40 h`.
 *
 * @param value - The payload: its shifts
 * @param pattern - The pattern
 * @returns The days worked, and the hours they run
 */
export function patternSummary(value: Pick<RosterPayload, "shifts">, pattern: Pattern): { shifts: number; hours: number } {
    let shifts = 0, hours = 0;
    for (const day of pattern.days) {
        if (day.type !== "some") continue;
        shifts += 1;
        hours += shiftOf(value, day.value)?.hours ?? 0;
    }
    return { shifts, hours };
}
/** A shift's colour, resolved (#1406, D6): the fill the theme's palette gives its token, and the ink the shade takes. */
export interface ShiftColor {
    /** The theme's palette colour, as a CSS value. */
    readonly fill: string;
    /** The ink on it: the dark ink up to the 400 shade, the light ink from 500 — the same in both colour modes. */
    readonly ink: string;
}
/**
 * A colour token as the theme draws it: `{colors.<hue>.<shade>}` through its CSS variable, the same in both colour
 * modes, and the ink the shade takes.
 *
 * @param token - The token
 * @returns Its fill and its ink
 */
export function colorTokenCss(token: ValueTypeOf<typeof ColorTokenType>): ShiftColor {
    const hue = token.type, shade = token.value.type;
    return { fill: `var(--chakra-colors-${hue}-${shade})`, ink: Number(shade) >= 500 ? "var(--chakra-colors-white)" : "var(--chakra-colors-gray-900)" };
}
/**
 * A shift's colour, where the app gives one (#1406, D6): the People tiles' and marks' fill.
 *
 * @param shift - The shift
 * @returns Its fill and ink; `undefined` for a neutral shift
 */
export function shiftColor(shift: Shift | undefined): ShiftColor | undefined {
    return shift === undefined || shift.color.type !== "some" ? undefined : colorTokenCss(shift.color.value);
}
/** An instant's hour, as a tile prints it: `06`, or `06:30` where its minutes are not zero. */
export function hourText(date: Date): string {
    const hour = String(date.getUTCHours()).padStart(2, "0"), minute = date.getUTCMinutes();
    return minute === 0 ? hour : `${hour}:${String(minute).padStart(2, "0")}`;
}
/** A shift's hours, as a tile prints them: `06–14`, the end past midnight on the clock. */
export function shiftHoursText(shift: Shift): string {
    const start = Number(shift.start.hour) * 60 + Number(shift.start.minute);
    const end = (start + Math.round(shift.hours * 60)) % (24 * 60);
    const text = (minutes: number) => { const h = String(Math.floor(minutes / 60)).padStart(2, "0"), m = minutes % 60; return m === 0 ? h : `${h}:${String(m).padStart(2, "0")}`; };
    return `${text(start)}–${text(end)}`;
}
/** What a shift's code is cut between: its graphemes, where the page segments them. */
const GRAPHEMES = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : undefined;
/**
 * The letter a month's mark draws for a shift (#1569): its code's first grapheme — an accented letter whole — or its
 * first code point where the page has no segmenter. Everything else that draws a shift's code draws it whole.
 *
 * @param shift - The shift
 * @returns Its letter; `""` for no shift, or a shift with no code
 */
export function shiftLetter(shift: Shift | undefined): string {
    const code = shift?.code ?? "";
    if (GRAPHEMES === undefined) return Array.from(code)[0] ?? "";
    for (const part of GRAPHEMES.segment(code)) return part.segment;
    return "";
}
/**
 * Checks bound configuration without rejecting ordinary staffing warnings.
 *
 * @param value - The payload: its lists, and whether a duty may be in no group yet
 * @returns Why the Roster can't be drawn; `undefined` for a configuration it draws
 */
export function configError(value: Pick<RosterPayload, "groups" | "shifts" | "people" | "activities" | "positions" | "agencies">
    & { readonly duty: { readonly roles: Pick<RosterPayload["duty"]["roles"], "noGroup"> } }): string | undefined {
    if (value.groups.length === 0 || value.shifts.length === 0) return "Roster needs at least one group and one shift.";
    // No group's band is keyed by the empty key, as the Calendar's Unassigned band is (#1548): where a duty may be in no
    // group, no group of the Roster's takes it.
    if (value.duty.roles.noGroup && value.groups.some(group => group.key === NO_GROUP)) return "Roster groups need keys where a duty may be in no group.";
    const unique = (rows: readonly { key: string }[]) => new SortedSet(rows.map(row => row.key), compareString).size === rows.length;
    for (const [name, rows] of [["people", value.people], ["groups", value.groups], ["activities", value.activities], ["shifts", value.shifts], ["positions", value.positions], ["agencies", value.agencies]] as const) {
        if (!unique(rows)) return `Roster ${name} must have unique keys.`;
    }
    if (value.shifts.some(shift => shift.hours <= 0 || !Number.isFinite(shift.hours) || shift.start.hour < 0n || shift.start.hour > 23n || shift.start.minute < 0n || shift.start.minute > 59n)) return "Roster shifts need valid start times and positive durations.";
    return undefined;
}
/** A slot's day — or a place's — a UTC midnight. */
export function dayOfSlot(start: Date, slot: Pick<Slot, "day">): Date { return rosterDays().dayAt(start, slot.day); }
/**
 * The suggestions the week can take, each in its slot: on one of its days
 * whose period the Roster may edit — the week's, or the day's (#1550) — a
 * configured group's and shift's, not dismissed, of a person on the staff who
 * is off that day.
 */
export function availableProposals(value: RosterValue, week: Week, start: Date, periods: readonly WeekPeriod[]): PlacedProposal[] {
    if (!periods.some(takesEdits)) return [];
    const end = weekSpan(start).to;
    return value.proposals.flatMap(p => {
        if (compareDate(p.day, start) < 0 || compareDate(p.day, end) >= 0 || week.dismissed.has(p.key)) return [];
        if (!value.groups.some(g => g.key === p.group) || !value.shifts.some(s => s.key === p.shift) || !value.people.some(person => person.key === p.person)) return [];
        const slot: Slot = { day: rosterDays().dayIndex(start, p.day), group: p.group, shift: p.shift };
        const period = periodOn(periods, slot.day);
        if (period === undefined || !takesEdits(period)) return [];
        const rostered = [...week.assignments.values()].some(a => a.who.type === "person" && a.who.value === p.person && a.place.day === slot.day);
        return rostered ? [] : [{ ...p, slot }];
    });
}
/** A slot's target: what the targets hold of it, or nothing — never staffing the record does not hold. */
export function requirementOf(week: Week, slot: Slot): Requirement {
    return week.requirements.get(slot) ?? { positions: 0n, hours: new SortedMap([], compareString), needed: 0 };
}
/** Whether two targets ask the same of a slot. */
export function sameTarget(a: Requirement, b: Requirement): boolean { return sameRequirement(a, b); }
/** A shift's own times on a slot's day: from its start, for its hours — what a duty's own times are drawn against (§5.5, rule 2). */
export function shiftTimes(value: Pick<RosterPayload, "shifts">, slot: Pick<Slot, "day" | "shift">, start: Date): { from: Date; to: Date } | undefined {
    const shift = shiftOf(value, slot.shift);
    return shift === undefined ? undefined : rosterDays().shiftSpan(dayOfSlot(start, slot), shift);
}
/**
 * Where a duty may start (§5.5, rule 4): from twelve hours before its shift's start on its day to just short of twelve
 * hours after — the starts its day holds (`rosterDayOf`), so an edit of its times never moves it to another day.
 *
 * @param value - The payload: its shifts
 * @param slot - The duty's slot, or its place
 * @param start - The week's first day
 * @returns The span, half open: a start twelve hours after its shift's is the next day's; `undefined` for a shift not configured
 */
export function startReach(value: Pick<RosterPayload, "shifts">, slot: Pick<Slot, "day" | "shift">, start: Date): { from: Date; to: Date } | undefined {
    const shift = shiftTimes(value, slot, start);
    return shift === undefined ? undefined : rosterDays().around(shift.from);
}
/** Whether a duty's own times differ from its shift's: what draws them (§5.5, rule 2). */
export function ownTimes(value: Pick<RosterPayload, "shifts">, a: Assignment, start: Date): boolean {
    const shift = shiftTimes(value, a.place, start);
    return shift === undefined || compareDate(shift.from, a.start) !== 0 || compareDate(shift.to, a.end) !== 0;
}
/**
 * The position a new duty holds: the person's own where it is configured,
 * else the first position that leads no one, else the first; none for a kind
 * with no `position` role.
 */
export function positionFor(value: RosterPayload, who: Who): option<string> {
    if (value.duty.roles.position.type === "none" || value.positions.length === 0) return none;
    const person = who.type === "person" ? value.people.find(p => p.key === who.value) : undefined;
    if (person !== undefined && value.positions.some(p => p.key === person.position)) return some(person.position);
    return some((value.positions.find(p => !p.lead) ?? value.positions[0]!).key);
}

/**
 * Totals for the displayed day or week, always over complete coverage: its slots', and the hours of the duties in no
 * group yet (#1548), which stand in no slot.
 *
 * @param coverage - Each slot's coverage
 * @param view - The view: its layout and period
 * @param day - The day in view
 * @param week - The week as drafted: its duties in no group
 * @returns The totals
 */
export function viewTotals(coverage: ReadonlyMap<Slot, Coverage>, view: RosterView, day: number, week: Week) {
    const days = view.layout === "shifts" && view.period === "day" ? 1 : 7;
    const rows = [...coverage].filter(([slot]) => days === 7 || Number(slot.day) === day).map(([, c]) => c);
    const sum = (field: (c: Coverage) => number) => rows.reduce((total, c) => total + field(c), 0);
    let loose = 0;
    for (const a of week.assignments.values()) if (a.place.group.type === "none" && (days === 7 || Number(a.place.day) === day)) loose += a.hours;
    return { days, cost: sum(c => c.cost), filled: sum(c => Number(c.filled)), positions: sum(c => Number(c.positions)), open: sum(c => Number(c.open)),
        hours: sum(c => c.hours.rostered) + loose, needed: sum(c => c.hours.needed) };
}
