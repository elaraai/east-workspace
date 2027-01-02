/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `Schedule`'s East types (#1218): what an author meets (`Calendar Spec.md`
 * §5.1), and the kinds' wire (§5.2) that a builder's payload holds — the
 * Calendar's, and Plan's builder's (#1190, `Plan Builder Spec.md` §5.2): the
 * same kinds with Plan's options resolved beside them.
 *
 * @packageDocumentation
 */

import {
    ArrayType, BlobType, BooleanType, DateTimeType, DictType, EastTypeType, FloatType, FunctionType, IntegerType, NullType, OptionType, SetType,
    StringType, StructType, VariantType,
} from "@elaraai/east";
import { RecordCommitInfoType } from "@elaraai/e3-types";
import { EventStateType, TimeStepType } from "@elaraai/east-ui";
import { EditingReadinessType, EditingType, FieldSpecType } from "@elaraai/east-ui/internal";
import { ColoringType, ItemColorsType } from "../color/types.js";
import { PlanDrawType, PlanQuantityType } from "../plan/types.js";
import { RowInspectorType } from "../utils/row-inspector.js";
import { StatusLookType } from "../utils/status.js";

// ============================================================================
// What an author meets
// ============================================================================

/**
 * A resource: its kind's slot name, and its key's text (a String key as it
 * is, any other key as East prints it).
 *
 * @property kind - The resource kind's slot name (`people`)
 * @property key - The resource's key, as text
 */
export const ScheduleResourceRefType = StructType({ kind: StringType, key: StringType });

/** Type representing {@link ScheduleResourceRefType}. */
export type ScheduleResourceRefType = typeof ScheduleResourceRefType;

/**
 * An event: its kind's slot name, and its record key's text.
 *
 * @property kind - The event kind's slot name (`shift`)
 * @property key - The event's record key, as text
 */
export const ScheduleEventRefType = StructType({ kind: StringType, key: StringType });

/** Type representing {@link ScheduleEventRefType}. */
export type ScheduleEventRefType = typeof ScheduleEventRefType;

/**
 * How one case of an event's status shows: the builders' one status
 * ({@link StatusLookType}), which a Plan item's `Plan.status` gives too.
 *
 * @property label - Its words
 * @property tone - Its tone: success, warning, danger, info or neutral
 * @property ring - Whether it draws as an open ring, as a tentative status does
 */
export const ScheduleStatusType = StatusLookType;

/** Type representing {@link ScheduleStatusType}. */
export type ScheduleStatusType = typeof ScheduleStatusType;

/**
 * One {@link ScheduleStatusType} per case of a status variant: the `cases` a
 * kind's `status` takes.
 *
 * @typeParam C - The variant's cases
 */
export type ScheduleStatusCasesType<C extends Record<string, unknown>> = StructType<{ [K in keyof C]: ScheduleStatusType }>;

/**
 * Constructs the status table of a status variant: one
 * {@link ScheduleStatusType} per case.
 *
 * @typeParam V - The status variant
 * @param statusType - The status variant
 * @returns A struct with a field per case
 * @throws {Error} When the type is not a variant
 */
export function ScheduleStatusCasesFor<V extends VariantType>(statusType: V): ScheduleStatusCasesType<V["cases"]> {
    if ((statusType as { type: string }).type !== "Variant") throw new Error("Schedule.Types.StatusCases: a status is a variant, one case per status");
    // A field per case, in the variant's order, as a list: an object would list a case named like an integer first (#1574)
    const cases = Object.keys(statusType.cases);
    return StructType(cases.map((c) => [c, ScheduleStatusType] as const)) as unknown as ScheduleStatusCasesType<V["cases"]>;
}

/**
 * A time of day: what a template starts at when it is dropped on a whole day.
 *
 * @property hour - The hour, 0–23
 * @property minute - The minute, 0–59
 */
export const ScheduleClockType = StructType({ hour: IntegerType, minute: IntegerType });

/** Type representing {@link ScheduleClockType}. */
export type ScheduleClockType = typeof ScheduleClockType;

/**
 * An event's position on its axis: a UTC time on a time axis, or a Float on a
 * number axis.
 *
 * @property time - A UTC instant on a time axis
 * @property number - A numeric position on a number axis
 */
export const ScheduleInstantType = VariantType({ time: DateTimeType, number: FloatType });

/** Type representing {@link ScheduleInstantType}. */
export type ScheduleInstantType = typeof ScheduleInstantType;

/**
 * Which axis an event kind sits on: a time axis (`DateTime` fields) or a
 * number axis (`Float` fields).
 */
export const ScheduleAxisType = VariantType({ time: NullType, number: NullType });

/** Type representing {@link ScheduleAxisType}. */
export type ScheduleAxisType = typeof ScheduleAxisType;

/**
 * How long something takes: the time contract's minutes, hours, days, weeks or
 * months, or axis units (`units`) on a number axis, each as a Float.
 */
export const ScheduleDurationType = VariantType({ ...TimeStepType.cases, units: FloatType });

/** Type representing {@link ScheduleDurationType}. */
export type ScheduleDurationType = typeof ScheduleDurationType;

/**
 * How much time a builder shows at once: the Calendar's, the Roster's and the
 * Allocation's Day · Week · Month.
 *
 * @property day - One day
 * @property week - The week holding the date, from the builder's week start
 * @property month - The month holding the date
 */
export const SchedulePeriodType = VariantType({ day: NullType, week: NullType, month: NullType });

/** Type representing {@link SchedulePeriodType}. */
export type SchedulePeriodType = typeof SchedulePeriodType;

/**
 * Where a drop would put an event: what a builder's `canDrop` is asked.
 *
 * @property kind - The event kind's slot name
 * @property from - What is dropped: a template's key, a backlog row's key, or an event's key
 * @property start - Where it would start
 * @property end - Where it would end
 * @property resource - The resource it would be on, if any
 */
export const ScheduleCandidateType = StructType({
    kind: StringType,
    from: VariantType({ template: StringType, backlog: StringType, event: StringType }),
    start: DateTimeType,
    end: DateTimeType,
    resource: OptionType(ScheduleResourceRefType),
});

/** Type representing {@link ScheduleCandidateType}. */
export type ScheduleCandidateType = typeof ScheduleCandidateType;

/**
 * Why something does not fit: the refusal a fit gives, and what a run of
 * refusals of one group gathers into one label (`Over max · by 4–13 m³`).
 *
 * @property group - Its group, the run label's lead (`Over max`, `Busy`, `Gap too short`)
 * @property reason - Its words (`over max by 4 m³`)
 * @property measure - What the run's label gathers: nothing, an amount (`by` 4) or a day (`until` Fri 14)
 */
export const ScheduleRefusalType = StructType({
    group: StringType,
    reason: StringType,
    measure: VariantType({
        none: NullType,
        amount: StructType({ lead: StringType, value: FloatType }),
        day: StructType({ lead: StringType, at: DateTimeType }),
    }),
});

/** Type representing {@link ScheduleRefusalType}. */
export type ScheduleRefusalType = typeof ScheduleRefusalType;

/**
 * One verdict of a fit: it fits, with its score, its reason and a warning,
 * or it is refused. A builder ranks the fits by score and shows each reason
 * as it is; it computes none of its own.
 *
 * @property fits - It fits: higher scores rank first; `why` its reason (`3 d spare to Wed 19 · leaves 31 m³ · takes 20–40`); `warn` a warning it still fits with (`under min`)
 * @property refused - It does not fit, and why
 */
export const ScheduleFitType = VariantType({
    fits: StructType({ score: FloatType, why: StringType, warn: OptionType(StringType) }),
    refused: ScheduleRefusalType,
});

/** Type representing {@link ScheduleFitType}. */
export type ScheduleFitType = typeof ScheduleFitType;

// ============================================================================
// The kinds' wire
// ============================================================================

/**
 * One event, as every view draws it.
 *
 * @property kind - Its kind's slot name
 * @property key - Its record key's text
 * @property title - Its title
 * @property start - Where it starts; `none` in the backlog
 * @property end - Where it ends; `none` in the backlog
 * @property resource - The resource it is on, if any
 * @property status - Its status, as its kind's `status` shows it
 * @property minutes - Its length in minutes on a time axis, or a backlog row's duration (a month counts 30 days); `0` on a number axis
 * @property length - Its length in axis units on a number axis, or a numeric backlog row's duration; `0` on a time axis or an instant
 * @property due - When it is due, for a backlog row
 * @property locked - Why its kind's `locked` holds it where it is; `none` when it may be moved
 * @property colors - Its answer to each of its kind's `colorings`, in their order (east-workspace#2172); empty for a kind that lists none
 */
export const ScheduleItemType = StructType({
    kind: StringType,
    key: StringType,
    title: StringType,
    start: OptionType(ScheduleInstantType),
    end: OptionType(ScheduleInstantType),
    resource: OptionType(ScheduleResourceRefType),
    status: OptionType(ScheduleStatusType),
    minutes: IntegerType,
    length: FloatType,
    due: OptionType(DateTimeType),
    locked: OptionType(StringType),
    colors: ItemColorsType,
});

/** Type representing {@link ScheduleItemType}. */
export type ScheduleItemType = typeof ScheduleItemType;

/**
 * One field written into an event: its path, and its new value as bytes at
 * the field's type — what an inspector edit writes, and each field a library
 * card's drop sets (#1195).
 *
 * @property path - The field's path, a step per struct
 * @property value - Its new value, as bytes at the field's type
 */
export const ScheduleFieldWriteType = StructType({ path: ArrayType(StringType), value: BlobType });

/** Type representing {@link ScheduleFieldWriteType}. */
export type ScheduleFieldWriteType = typeof ScheduleFieldWriteType;

/**
 * One gesture, as `write` takes it.
 *
 * @property place - A move, a resize or a schedule: the start, the end and the resource
 * @property unplace - Back to the backlog: no start and no end
 * @property field - An inspector edit: the field's path and its new value, as bytes at the field's type
 * @property create - A template dropped: its key, and where the new event goes
 */
export const ScheduleGestureType = VariantType({
    place: StructType({ start: ScheduleInstantType, end: ScheduleInstantType, resource: OptionType(ScheduleResourceRefType) }),
    unplace: NullType,
    field: ScheduleFieldWriteType,
    create: StructType({ template: StringType, start: ScheduleInstantType, end: ScheduleInstantType, resource: OptionType(ScheduleResourceRefType) }),
});

/** Type representing {@link ScheduleGestureType}. */
export type ScheduleGestureType = typeof ScheduleGestureType;

/**
 * One gesture, written into one entry through the kind's field names.
 *
 * @property id - The entry's id: its key's text
 * @property entry - The entry as the gesture finds it, as bytes at the record's entry type; empty for a `create`
 * @property gesture - The gesture
 */
export const ScheduleWriteType = StructType({ id: StringType, entry: BlobType, gesture: ScheduleGestureType });

/** Type representing {@link ScheduleWriteType}. */
export type ScheduleWriteType = typeof ScheduleWriteType;

/**
 * One template, as the library lists it and a drop creates from it.
 *
 * @property key - Unique within its kind
 * @property name - The card's name
 * @property group - The library's group for it
 * @property at - When it starts if dropped on a whole day
 * @property duration - How long it runs
 * @property values - A value for every field but the start, the end and the resource, as bytes
 */
export const ScheduleTemplateType = StructType({
    key: StringType,
    name: StringType,
    group: OptionType(StringType),
    at: OptionType(ScheduleClockType),
    duration: ScheduleDurationType,
    values: BlobType,
});

/** Type representing {@link ScheduleTemplateType}. */
export type ScheduleTemplateType = typeof ScheduleTemplateType;

/**
 * The drafts a seam reads, by entry id: each the entry's draft, as bytes at
 * the kind's draft type (`Editing.Types.DraftField(R)`) — `value` the entry
 * as drafted, `missing` an entry deleted.
 */
export const ScheduleDraftsType = DictType(StringType, BlobType);

/** Type representing {@link ScheduleDraftsType}. */
export type ScheduleDraftsType = typeof ScheduleDraftsType;

/**
 * One entry as it stands, drafted or not, as a kind's `ready` and its `locked` read it.
 *
 * @property id - The entry's id: its key's text
 * @property entry - The entry, as bytes at the record's entry type
 */
export const ScheduleReadyEntryType = StructType({ id: StringType, entry: BlobType });

/** Type representing {@link ScheduleReadyEntryType}. */
export type ScheduleReadyEntryType = typeof ScheduleReadyEntryType;

/**
 * A kind's record read by key, for a kind read a window at a time (#1199):
 * what its editing session's base is — the record's revision — and how one
 * event is read without the record whole.
 *
 * @property revision - The record's revision, `none` while it resolves: the snapshot every read of the record is at
 * @property refresh - Moves every read of the record to a revision, or to the one it holds now
 * @property entry - One event by its key's text: `none` while its read is in flight, `some(none)` for a key the record does not hold, else its row as bytes at the record's entry type
 * @property last - The record's largest key's text — how a new Integer key is made past every key it holds: `none` while its read is in flight, `some(none)` for an empty record
 * @property paged - The `id` of the paged read of the record's own entries: what a Save reads back many entries through in one request (#1596)
 */
export const ScheduleEntriesType = StructType({
    revision: FunctionType([], OptionType(StringType)),
    refresh: FunctionType([OptionType(StringType)], NullType),
    entry: FunctionType([StringType], OptionType(OptionType(BlobType))),
    last: FunctionType([], OptionType(OptionType(StringType))),
    paged: StringType,
});

/** Type representing {@link ScheduleEntriesType}. */
export type ScheduleEntriesType = typeof ScheduleEntriesType;

/**
 * A new entry's key by the app's own rule (`newKey`), as a builder's payload
 * carries it: from the keys taken, each as its text, to a new one's text.
 */
export const ScheduleNewKeyType = FunctionType([SetType(StringType)], StringType);

/** Type representing {@link ScheduleNewKeyType}. */
export type ScheduleNewKeyType = typeof ScheduleNewKeyType;

/**
 * Whether two events of a kind on one resource at once are a conflict.
 *
 * @property warn - They are: both wear a warn ring, and the overlaps count them (the default)
 * @property allow - They are not: the kind's events run in parallel
 */
export const ScheduleOverlapsType = VariantType({ warn: NullType, allow: NullType });

/** Type representing {@link ScheduleOverlapsType}. */
export type ScheduleOverlapsType = typeof ScheduleOverlapsType;

/** One event and its full record row, read with the current drafts in place. */
export const ScheduleReadType = StructType({ item: ScheduleItemType, row: BlobType });
/** Type representing ScheduleReadType. */
export type ScheduleReadType = typeof ScheduleReadType;

/**
 * What a kind's read seams draw its events from (#1771): the window, which the kind reads itself; the rows a builder's
 * reader holds of it — the entries it read by the kind's series index's cells (#1039), or its window's own stored rows
 * (#1599) — named by a handle, the rows as the page unpacked them, which the seams read through `schedule_cell_rows` at
 * the kind's `cellsType`; or none of its events, which the reader reads none of — a kind it hides, or one past the cap.
 *
 * @property window - Read over the window, by the kind itself
 * @property rows - The rows the reader holds under this handle
 * @property nothing - No event of the kind: it draws none, and its backlog is read alone
 */
export const ScheduleCellReadType = VariantType({ window: NullType, rows: StringType, nothing: NullType });

/** Type representing {@link ScheduleCellReadType}. */
export type ScheduleCellReadType = typeof ScheduleCellReadType;

/**
 * The fields whose edits are owned by the schedule section of an inspector.
 *
 * @property title - The field of an event's title; empty for a title worked out from the row, or a kind with none
 * @property start - The field of its start
 * @property end - The field of its end
 * @property resource - The field naming its resource, if it is on one
 * @property status - The field of its status, if it has one
 * @property quantity - The field of the quantity it books, if it books one
 * @property parts - The fields that change with its quantity, if it splits one: its split across resources, and when each part lands
 * @property withTimes - The fields a move writes with its times, which place it with them: a duty's shift and group (the
 *   Roster's), a booking's bay, each at its own minute (the Allocation's); none for a kind whose times stand alone. A conflict
 *   at its times is settled with them: one side's place whole, never one side's times with the other's shift
 */
export const ScheduleRolesType = StructType({
    title: StringType, start: StringType, end: StringType,
    resource: OptionType(StringType), status: OptionType(StringType),
    quantity: OptionType(StringType), parts: ArrayType(StringType),
    withTimes: ArrayType(StringType),
});

/**
 * One event kind, closed: every row crosses as bytes at the record's own entry
 * type, so a builder's payload is one type whatever the records hold.
 *
 * A builder over resources read a window at a time reads a kind placed on them
 * a cell at a time (#1039, #1424): the shared schedule reader reads the kind's
 * series index's cells — the events of a block of resources in one time tile —
 * and tells the kind's seams what to draw from ({@link ScheduleCellReadType}):
 * the rows it read, by a handle naming them as the page unpacked them, which the
 * seams read through `schedule_cell_rows` at `cellsType` (#1771), never bytes to
 * unpack. Every other kind is counted first (`count`), and read over the window
 * only within the builder's cap.
 *
 * @property key - The kind's slot name
 * @property name - Its name
 * @property icon - Its Font Awesome icon
 * @property takes - The resource kinds its events may be on
 * @property status - How each case of its status shows
 * @property backlog - Whether its rows with no time are its backlog
 * @property templates - Its templates, for the library
 * @property templatesSource - The builder's Slice source whose shown keys filter its templates, the source its templates list names; none, every template shows (#1343)
 * @property fields - The inspector's form over its other fields (`Fields`)
 * @property items - Its events overlapping `[from, to)`, the drafts in place, from what it is told to draw from
 *   ({@link ScheduleCellReadType}); `none` while a read is in flight. Given the rows a reader holds of it (`rows`, #1039)
 *   — an Array of `cellsType` read through `schedule_cell_rows` (#1771), a key given twice held once — it draws those
 *   and never reads the window: every draft given in place, one of an entry not given drawn as drafted, for the reader
 *   gives a draft of an entry it did not read only where its narrowing holds the entry, or the record does not; told
 *   `nothing`, it draws none. Over the window (`window`), a builder that caps its kinds (the Calendar's and the Plan's)
 *   reads it only within the cap (`SCHEDULE_EVENT_CAP`), counted first: past it, the window answers `none` and reads no
 *   page
 * @property unscheduled - Its backlog: the rows with no time, the drafts in place. It takes the window `[from, to)`
 *   the canvas reads: a kind narrowed by its builder's slice holds the events its narrowing holds there and in its
 *   backlog alike, so a draft moves one between them by its times (#1343). Given the rows a reader holds of it (#1039),
 *   it reads its backlog alone, never the window, those rows held beside it; told `nothing`, its backlog alone
 * @property write - Each gesture into its entry's new bytes; `none` for a gesture the kind refuses
 * @property ready - The author's check over drafted entries, one result each
 * @property locked - The author's lock over entries (#1541, U9), one answer each: whether the kind's rule holds the
 *   event where it is, over the row a gesture finds — which every builder's recorder asks before it changes or removes
 *   one. None for a kind with no rule
 * @property colorings - The ways it may be coloured, in the app's order (east-workspace#2172): what each of its events answers
 *   in its `colors`. What one leaves out — a category's values, a range's ends — its source of the builder's slice is asked for
 * @property editing - The shared session over the record: its entry and key types, and its patch door — its base the record's snapshot, or for a kind read a window at a time (#1199) its revision
 * @property entries - The record read by key, for a kind read a window at a time (#1199); `none` for a kind read whole
 * @property newKey - The app's rule for a new event's key (`newKey`): given the keys taken, one that is not; `none`, its
 *   session makes one — a text key from the key the event is made from, else made up, and an Integer key one past the largest
 * @property rowKey - An event's key's text, built from its row (`rowKey`): what a new event is made under, and what an
 *   event moves to as an edit changes the fields it reads; `none` for a kind that builds none
 * @property history - The record's commits, newest first
 * @property event - One event by its key's text, the drafts in place, and its row: `none` when there is no such event. A
 *   kind read a window at a time (#1199) looks for it first among the rows its windows hold over `[from, to)` and its
 *   backlog's, then reads it by its key, `none` while that read is in flight; a kind read whole takes no notice of the
 *   range. Given the event's row as a reader of its cells holds it (#1039), or `some(none)` for one it does not hold, it
 *   looks there, then in its backlog, then reads it by its key, and never reads the window
 * @property schedule - The inspector's schedule fields
 * @property overlaps - Whether two of its events on one resource at once are a conflict
 * @property inspector - The author's form in place of the default fields
 * @property seriesKey - The `.east` text of the value its resource field holds for a resource, or for no resource (#1039): what a series or a summary index of its record files that resource's events under, the key a reader's cells search for; `none` where the field cannot hold it — a resource of a kind it does not take, or no resource for a field that must name one
 * @property cellsType - The type of the entries a reader read by cells (#1039), at which `items` and `unscheduled` read them through its handle (#1771), and its window's stored rows are encoded in (`stored`): an Array of `{ key, row }`, at the record's key and row types
 * @property stored - The stored rows its window's read holds over `[from, to)`, as a reader holds a kind's cells (#1599): one beast2 of `cellsType`, each row once by its key, no draft in place — the rows `items` draws its drafts over: the window's, and its backlog's where the kind reads the two as one (a kind narrowed by its builder's slice that does not page its backlog itself). What a builder keeps standing of a kind read a window at a time while that window is read again: the rows `items` and `event` are then given, so a draft made meanwhile draws at once and a gesture begins from the row shown. `none` while a read is in flight, and past the cap its window is read under; a record read whole is every row it holds
 * @property count - How many of its stored events overlap `[from, to)`, counted before one is read (#1039) — every kind's are: a kind read through its source of the slice counted through the source's interval index — the count its window's read asks first, so asking it costs no request of its own; a kind read through its day index (`window`) by the entries it files under the days of `[from, to)`, the search its window's read asks first — an event under each day it runs on, so an upper bound on the events, never their number (`countExact`); and a kind whose record is read whole counted in memory. `none` while the count is in flight
 * @property countExact - Whether `count` counts its events themselves (#1039): `false` for a kind read through its day index, whose count is the days its events run on — what a builder's figures never take for its events, saying they are not counted
 */
export const ScheduleKindType = StructType({
    key: StringType,
    name: StringType,
    icon: StringType,
    axis: ScheduleAxisType,
    takes: ArrayType(StringType),
    status: ArrayType(StructType({ case: StringType, status: ScheduleStatusType })),
    backlog: BooleanType,
    templates: ArrayType(ScheduleTemplateType),
    templatesSource: OptionType(StringType),
    fields: ArrayType(FieldSpecType),
    items: FunctionType([ScheduleInstantType, ScheduleInstantType, ScheduleDraftsType, ScheduleCellReadType], OptionType(ArrayType(ScheduleItemType))),
    unscheduled: FunctionType([ScheduleInstantType, ScheduleInstantType, ScheduleDraftsType, ScheduleCellReadType], OptionType(ArrayType(ScheduleItemType))),
    write: FunctionType([ArrayType(ScheduleWriteType)], ArrayType(OptionType(BlobType))),
    ready: OptionType(FunctionType([ArrayType(ScheduleReadyEntryType)], ArrayType(EditingReadinessType))),
    locked: OptionType(FunctionType([ArrayType(ScheduleReadyEntryType)], ArrayType(OptionType(StringType)))),
    colorings: ArrayType(ColoringType),
    externalSources: ArrayType(StringType),
    solutionSource: OptionType(StringType),
    editing: EditingType,
    entries: OptionType(ScheduleEntriesType),
    newKey: OptionType(ScheduleNewKeyType),
    rowKey: OptionType(FunctionType([BlobType], StringType)),
    history: FunctionType([], OptionType(ArrayType(RecordCommitInfoType))),
    event: FunctionType([StringType, ScheduleDraftsType, ScheduleInstantType, ScheduleInstantType, OptionType(OptionType(BlobType))], OptionType(ScheduleReadType)),
    schedule: ScheduleRolesType,
    overlaps: ScheduleOverlapsType,
    inspector: OptionType(RowInspectorType),
    seriesKey: FunctionType([OptionType(ScheduleResourceRefType)], OptionType(StringType)),
    cellsType: EastTypeType,
    stored: FunctionType([ScheduleInstantType, ScheduleInstantType], OptionType(BlobType)),
    count: FunctionType([ScheduleInstantType, ScheduleInstantType], OptionType(IntegerType)),
    countExact: BooleanType,
});

/** Type representing {@link ScheduleKindType}. */
export type ScheduleKindType = typeof ScheduleKindType;

/**
 * One resource, resolved.
 *
 * @property key - Its key's text
 * @property label - Its name
 * @property meta - Its second line
 */
export const ScheduleResourceRowType = StructType({ key: StringType, label: StringType, meta: OptionType(StringType) });

/** Type representing {@link ScheduleResourceRowType}. */
export type ScheduleResourceRowType = typeof ScheduleResourceRowType;

/**
 * One resource kind, its rows resolved.
 *
 * @property key - The kind's slot name
 * @property name - Its name
 * @property icon - Its Font Awesome icon
 * @property rows - Its resources, in key order
 */
export const ScheduleResourcesType = StructType({
    key: StringType,
    name: StringType,
    icon: StringType,
    rows: ArrayType(ScheduleResourceRowType),
});

/** Type representing {@link ScheduleResourcesType}. */
export type ScheduleResourcesType = typeof ScheduleResourcesType;

// ============================================================================
// The kinds as Plan's builder takes them (#1190)
// ============================================================================

/**
 * One event as Plan draws it: what every view draws ({@link ScheduleItemType}),
 * with its lifecycle, its quantity and its lane.
 *
 * @property state - The lifecycle it wears, from its kind's `state` field; confirmed when the kind has none
 * @property quantity - Its kind's `quantity` field, with the kind's unit and format: what a bar prints and a parent's rollup sums
 * @property lane - The lane its tile sits in, from its kind's `lane` field: a String field's text, or a variant field's case
 * @property locked - Whether its kind's `locked` holds it where it is (#1541, U9): not moved, resized or removed, its
 *   form read only, and an optimiser's answer that changes it refused; `false` for a kind with no such rule
 * @property child - The row beneath its resource it is on (#1541, U1), from its kind's `child` field: that row's key as
 *   its row's path ends in it — a String key as it is, any other as East prints it; `none` for a kind with no `child`,
 *   and for an event whose field holds none
 */
export const PlanEventItemType = StructType({
    ...ScheduleItemType.fields,
    state: EventStateType,
    quantity: OptionType(PlanQuantityType),
    lane: OptionType(StringType),
    child: OptionType(StringType),
});

/** Type representing {@link PlanEventItemType}. */
export type PlanEventItemType = typeof PlanEventItemType;

/**
 * One event read by its key, as a Plan's inspector shows it (#1197).
 *
 * @property item - The event as Plan draws it
 * @property row - Its row, as bytes at the record's entry type: what the kind's form and its own inspector read
 */
export const PlanEventReadType = StructType({ item: PlanEventItemType, row: BlobType });

/** Type representing {@link PlanEventReadType}. */
export type PlanEventReadType = typeof PlanEventReadType;

/**
 * The fields an event kind's roles read on a Plan, by name: what a gesture
 * writes to change one (a `field` gesture's path), and what the inspector
 * draws in its own sections rather than in the kind's form.
 *
 * @property state - The `EventStateType` field
 * @property quantity - The `Float` quantity field
 * @property lane - The lane field: a String, or a variant a lane a case
 */
export const PlanEventRolesType = StructType({
    state: OptionType(StringType),
    quantity: OptionType(StringType),
    lane: OptionType(StringType),
});

/** Type representing {@link PlanEventRolesType}. */
export type PlanEventRolesType = typeof PlanEventRolesType;

/**
 * The rows beneath its resource an event kind lands on (#1541, U1): its `child`.
 *
 * @property field - The field holding the row's key, in the rows' series' own key type, or an Option of it
 * @property of - The resources series those rows are of, by its key: one among the resource's `children`
 */
export const PlanEventChildType = StructType({ field: StringType, of: StringType });

/** Type representing {@link PlanEventChildType}. */
export type PlanEventChildType = typeof PlanEventChildType;

/**
 * One event kind as Plan's builder takes it: the Calendar's closed kind
 * ({@link ScheduleKindType}), field for field — its cells' seams and its count
 * among them (#1039) — with how the kind draws and its roles, its events as
 * Plan draws them, and its own inspector.
 *
 * @property draw - How it draws: bars, tiles, chips or marks
 * @property instant - Whether each of its events is one instant (`at`), its start and its end the same
 * @property overlaps - Whether two of its events on one resource at once are a conflict
 * @property roles - The fields its roles read
 * @property child - The rows beneath its resource it lands on; `none`, it lands on its resource's own rows
 * @property planItems - Its events overlapping `[from, to)` as Plan draws them, as `items` reads them: the drafts in place, from what it is told to draw from ({@link ScheduleCellReadType}) — the window, the rows a reader holds of it, or none; `none` while a read is in flight
 * @property planUnscheduled - Its backlog as Plan draws it, as `unscheduled` reads it
 * @property planEvent - One event by its key's text, the drafts in place (#1197): as Plan draws it, and its row, as `event` reads it; `none` when there is no such event
 * @property planRows - Its events' rows over `[from, to)` and its backlog's beside them, by key, the drafts in place, read once (#1409, R24): beast2 of `DictType(keyType, rowType)`, the record's own key and row types — the reads `planEvent` finds one row in, so a run's request finds every event's row there rather than reading them all again an event; `none` while a read is in flight. It reads the window, never a reader's cells: a kind read by its cells carries no request
 * @property inspector - Its own inspector for one event (PB60, #1197): the event's row and a writer of the edited row, as bytes, to what the inspector shows in place of the kind's form; `none`, the form
 * @property source - The source of the builder's slice it is narrowed and read through (#1769): the one its `source` names — several kinds of one record read through one, each a case of it — else the one named after its slot
 */
export const PlanEventKindType = StructType({
    ...ScheduleKindType.fields,
    source: StringType,
    draw: PlanDrawType,
    instant: BooleanType,
    overlaps: ScheduleOverlapsType,
    roles: PlanEventRolesType,
    child: OptionType(PlanEventChildType),
    planItems: FunctionType([ScheduleInstantType, ScheduleInstantType, ScheduleDraftsType, ScheduleCellReadType], OptionType(ArrayType(PlanEventItemType))),
    planUnscheduled: FunctionType([ScheduleInstantType, ScheduleInstantType, ScheduleDraftsType, ScheduleCellReadType], OptionType(ArrayType(PlanEventItemType))),
    planEvent: FunctionType([StringType, ScheduleDraftsType, ScheduleInstantType, ScheduleInstantType, OptionType(OptionType(BlobType))], OptionType(PlanEventReadType)),
    planRows: FunctionType([ScheduleInstantType, ScheduleInstantType, ScheduleDraftsType], OptionType(BlobType)),
    inspector: OptionType(RowInspectorType),
});

/** Type representing {@link PlanEventKindType}. */
export type PlanEventKindType = typeof PlanEventKindType;

// ============================================================================
// The kinds as the builders over the app's own records take them (#1367)
// ============================================================================

/**
 * A duty's roles, as the Roster reads them from the app's row
 * (`Builder Interfaces Spec.md` §4.1, §5.2): what its kind's fields hold,
 * whatever the row calls them.
 *
 * @property start - When it starts
 * @property end - When it ends
 * @property resource - Who: a person, or an agency asked to send someone, by the resource kind its field's case names
 * @property shift - Its shift's key
 * @property group - The group it is rostered in; `none` for a duty in no group yet, of a kind whose `group` is an `Option<String>` field (#1548)
 * @property position - The position held; `none` for a kind with no `position` role
 * @property activity - Its activity; `none` when it has none, or the kind has no `activity` role
 * @property hours - The hours it counts: its kind's `hours` accessor's, or its length
 */
export const ScheduleRosterRolesType = StructType({
    start: DateTimeType,
    end: DateTimeType,
    resource: OptionType(ScheduleResourceRefType),
    shift: StringType,
    group: OptionType(StringType),
    position: OptionType(StringType),
    activity: OptionType(StringType),
    hours: FloatType,
});

/** Type representing {@link ScheduleRosterRolesType}. */
export type ScheduleRosterRolesType = typeof ScheduleRosterRolesType;

/**
 * A new duty, as the Roster makes it (#1526): its roles, and the pattern whose
 * day made it — what a duty kind's `values` gives the duty's own fields from,
 * the fields no role maps.
 *
 * @property pattern - The key of the pattern whose day made it; `none` for a duty assigned, requested or a Find fix's
 */
export const ScheduleRosterNewDutyType = StructType({ ...ScheduleRosterRolesType.fields, pattern: OptionType(StringType) });

/** Type representing {@link ScheduleRosterNewDutyType}. */
export type ScheduleRosterNewDutyType = typeof ScheduleRosterNewDutyType;

/**
 * One stored duty, as a Roster kind's `rows` gives it: its roles, read in the
 * same pass that reads the row, and the row as bytes at the row type — what a
 * write and the session take, and what a request's assignment carries.
 *
 * @property roles - Its roles
 * @property row - Its row, as bytes at the row type
 * @property locked - Why its kind's `locked` holds it where it is; `none` when it may be moved
 * @property colors - Its answer to each of its kind's `colorings`, in their order (east-workspace#2172)
 */
export const ScheduleRosterEntryType = StructType({ roles: ScheduleRosterRolesType, row: BlobType, locked: OptionType(StringType), colors: ItemColorsType });

/** Type representing {@link ScheduleRosterEntryType}. */
export type ScheduleRosterEntryType = typeof ScheduleRosterEntryType;

/**
 * A drafted duty, as a Roster kind's `read` gives it from its bytes: what its
 * `rows` gives a stored one in the pass that reads it.
 *
 * @property roles - Its roles
 * @property colors - Its answer to each of its kind's `colorings`, in their order (east-workspace#2172)
 */
export const ScheduleRosterReadType = StructType({ roles: ScheduleRosterRolesType, colors: ItemColorsType });

/** Type representing {@link ScheduleRosterReadType}. */
export type ScheduleRosterReadType = typeof ScheduleRosterReadType;

/**
 * One event kind as the Roster takes it (#1367): the Calendar's closed kind
 * — its session over the record, its reads, its form — with its rows, and its
 * roles read from a row and written into one.
 *
 * @property kind - The Calendar's closed kind: its `editing`, `entries`, `history`, `ready`, `fields` and `inspector`
 * @property rows - Its stored duties overlapping `[from, to)`, by key, each its roles and its row; `none` while a read is in flight
 * @property read - A drafted row's roles and its colours, from its bytes and its key: what `rows` gives a stored one
 * @property write - The row with every mapped field written from the roles and every other field as it was; `none` for a resource of a kind it does not take, or a duty in no group of a kind whose `group` is a String field
 * @property create - A new row from a new duty: its roles written, every other field the kind's `values` of it (#1526), or its type's default; `none` as `write` refuses
 * @property roles - The name of the field that holds a duty's position and of the one that holds its activity, each `none` for a kind that maps none, and whether a duty may stand in no group: its `group` an `Option<String>` field (#1548)
 * @property rowType - The row type
 */
export const ScheduleRosterKindType = StructType({
    kind: ScheduleKindType,
    rows: FunctionType([DateTimeType, DateTimeType], OptionType(DictType(StringType, ScheduleRosterEntryType))),
    read: FunctionType([BlobType, StringType], ScheduleRosterReadType),
    write: FunctionType([BlobType, ScheduleRosterRolesType], OptionType(BlobType)),
    create: FunctionType([ScheduleRosterNewDutyType], OptionType(BlobType)),
    roles: StructType({ position: OptionType(StringType), activity: OptionType(StringType), noGroup: BooleanType }),
    rowType: EastTypeType,
});

/** Type representing {@link ScheduleRosterKindType}. */
export type ScheduleRosterKindType = typeof ScheduleRosterKindType;

/**
 * A booking's roles, as the Allocation reads them from the app's row
 * (`Builder Interfaces Spec.md` §4.1, §6.2).
 *
 * @property at - Its time
 * @property lane - Its lane's key
 * @property request - The request it books; `none` for a reservation
 * @property quantity - Its quantity
 * @property allocations - The quantity on each resource, by key
 * @property hold - How long a resource holds it
 * @property kind - What it goes with; `none` when it has none, or the kind has no `kind` role
 */
export const ScheduleAllocationRolesType = StructType({
    at: DateTimeType,
    lane: StringType,
    request: OptionType(StringType),
    quantity: FloatType,
    allocations: DictType(StringType, FloatType),
    hold: TimeStepType,
    kind: OptionType(StringType),
});

/** Type representing {@link ScheduleAllocationRolesType}. */
export type ScheduleAllocationRolesType = typeof ScheduleAllocationRolesType;

/**
 * A reservation, as the Allocation makes it (#1526): a booking's roles but the
 * request it books, which a reservation has none of — what a booking kind's
 * `values` gives the reservation's own fields from, the fields no role maps.
 * A booking booked from a request takes the request's `values` instead.
 *
 * @property at - Its time
 * @property lane - Its lane's key
 * @property quantity - Its quantity
 * @property allocations - The quantity on each resource, by key: the resource it is reserved on
 * @property hold - How long a resource holds it
 * @property kind - What it goes with; `none` when it has none, or the kind has no `kind` role
 */
export const ScheduleAllocationNewBookingType = StructType({
    at: DateTimeType,
    lane: StringType,
    quantity: FloatType,
    allocations: DictType(StringType, FloatType),
    hold: TimeStepType,
    kind: OptionType(StringType),
});

/** Type representing {@link ScheduleAllocationNewBookingType}. */
export type ScheduleAllocationNewBookingType = typeof ScheduleAllocationNewBookingType;

/**
 * A booking on the wire: its roles as {@link ScheduleAllocationRolesType} gives
 * them, with its end and where its allocations land. An app builds literals of
 * the roles in its fit and its optimiser, so the board's own fields are here
 * and not there.
 *
 * @property at - Its time: its start, for a kind with an end
 * @property end - Its end; `none` for an instant kind, whose bookings are one slot long
 * @property lane - Its lane's key
 * @property request - The request it books; `none` for a reservation
 * @property quantity - Its quantity
 * @property allocations - The quantity on each resource, by key
 * @property lands - When an allocation lands, by its resource's key: only those the row holds one for. Any other lands as the
 *   booking starts; empty for a kind that names no `lands`
 * @property amounts - How much of it is in each bin it covers, by the bin's start; empty for a kind that names no `amounts`. Its
 *   `allocations` are then what they come to, on its lane
 * @property hold - How long a resource holds it; a day for a kind with no `hold`, which a board that keeps stock never reads
 * @property kind - What it goes with; `none` when it has none, or the kind has no `kind` role
 */
export const ScheduleAllocationBookingType = StructType({
    at: DateTimeType,
    end: OptionType(DateTimeType),
    lane: StringType,
    request: OptionType(StringType),
    quantity: FloatType,
    allocations: DictType(StringType, FloatType),
    lands: DictType(StringType, DateTimeType),
    amounts: DictType(DateTimeType, FloatType),
    hold: TimeStepType,
    kind: OptionType(StringType),
});

/** Type representing {@link ScheduleAllocationBookingType}. */
export type ScheduleAllocationBookingType = typeof ScheduleAllocationBookingType;

/**
 * One stored booking, as an Allocation kind's `rows` gives it: its roles, read in
 * the same pass that reads the row, and the row as bytes at the row type.
 *
 * @property roles - Its roles, its end and its landings
 * @property row - Its row, as bytes at the row type
 * @property locked - Why its kind's `locked` holds it where it is; `none` when it may be moved
 * @property colors - Its answer to each of its kind's `colorings`, in their order (east-workspace#2172)
 */
export const ScheduleAllocationBookingEntryType = StructType({
    roles: ScheduleAllocationBookingType, row: BlobType, locked: OptionType(StringType), colors: ItemColorsType,
});

/** Type representing {@link ScheduleAllocationBookingEntryType}. */
export type ScheduleAllocationBookingEntryType = typeof ScheduleAllocationBookingEntryType;

/**
 * A drafted booking, as an Allocation kind's `read` gives it from its bytes:
 * what its `rows` gives a stored one in the pass that reads it.
 *
 * @property roles - Its roles, its end and its landings
 * @property colors - Its answer to each of its kind's `colorings`, in their order (east-workspace#2172)
 */
export const ScheduleAllocationBookingReadType = StructType({ roles: ScheduleAllocationBookingType, colors: ItemColorsType });

/** Type representing {@link ScheduleAllocationBookingReadType}. */
export type ScheduleAllocationBookingReadType = typeof ScheduleAllocationBookingReadType;

/**
 * How a quantity is shared over a booking's bins: from the quantity and each
 * bin's start, in order, to how much is in each, by its start.
 */
export const ScheduleSplitType = FunctionType([FloatType, ArrayType(DateTimeType)], DictType(DateTimeType, FloatType));

/** Type representing {@link ScheduleSplitType}. */
export type ScheduleSplitType = typeof ScheduleSplitType;

/**
 * One event kind as the Allocation takes it (#1367): the Calendar's closed
 * kind, with its rows, and its roles read from a row and written into one.
 *
 * @property kind - The Calendar's closed kind: its `editing`, `entries`, `history`, `ready`, `fields` — its quantity's among them, as Plan's are, which the board draws in its Booking section (#1585) — and `inspector`
 * @property rows - Its stored bookings of `[from, to)`, by key, each its roles and its row; `none` while a read is in flight
 * @property read - A drafted row's roles and its colours, from its bytes: what `rows` gives a stored one
 * @property write - The row with every mapped field written from the roles and every other field as it was; its landings as given, so a booking read and written back is the same row
 * @property create - A new row from the roles, and a request's values — the fields no role maps, as bytes at `values` — or, with none, a reservation's the kind's `values` of it (#1526) and a new booking's every such field its type's default
 * @property lanes - The resource slot its lanes are: what its `resource.of` names
 * @property allocations - The resource slot its allocations are on: what its `allocations.of` names, or its lanes' own for a kind with `amounts`
 * @property kinded - Whether it maps a `kind`
 * @property unit - Its quantity's unit (`m³`), shown everywhere a quantity is: its `quantity.unit`
 * @property values - The fields no role maps, a struct: what a request's values give a new booking
 * @property rowType - The row type
 * @property flow - Whether its allocations land on their resources (`in`) or are drawn from them (`out`): its `allocations.flow`
 * @property span - Whether its bookings run from a start to an end; `false` for an instant kind, each one slot long
 * @property landing - Whether it names a field for when an allocation lands (`allocations.lands`)
 * @property amounts - Whether it holds how much of a booking is in each bin it covers, its lane its one resource
 * @property split - How a quantity is shared over a booking's bins; `none`, even shares, the rest in the first
 */
export const ScheduleAllocationBookingKindType = StructType({
    kind: ScheduleKindType,
    rows: FunctionType([DateTimeType, DateTimeType], OptionType(DictType(StringType, ScheduleAllocationBookingEntryType))),
    read: FunctionType([BlobType], ScheduleAllocationBookingReadType),
    write: FunctionType([BlobType, ScheduleAllocationBookingType], BlobType),
    create: FunctionType([ScheduleAllocationBookingType, OptionType(BlobType)], BlobType),
    lanes: StringType,
    allocations: StringType,
    kinded: BooleanType,
    unit: OptionType(StringType),
    values: EastTypeType,
    rowType: EastTypeType,
    flow: VariantType({ in: NullType, out: NullType }),
    span: BooleanType,
    landing: BooleanType,
    amounts: BooleanType,
    split: OptionType(ScheduleSplitType),
});

/** Type representing {@link ScheduleAllocationBookingKindType}. */
export type ScheduleAllocationBookingKindType = typeof ScheduleAllocationBookingKindType;

/**
 * A period's status, as a builder reads it from the app's status field
 * (`Builder Interfaces Spec.md` §4.3).
 *
 * @property draft - The draft case: editable
 * @property published - The published case, and when, when the case holds a time; read-only
 * @property other - Any other case of the app's status, by its name; read-only
 */
export const SchedulePeriodStatusType = VariantType({
    draft: NullType,
    published: StructType({ at: OptionType(DateTimeType) }),
    other: StringType,
});

/** Type representing {@link SchedulePeriodStatusType}. */
export type SchedulePeriodStatusType = typeof SchedulePeriodStatusType;

/**
 * A period's new row, as a builder makes it at its first save or Publish
 * (#1526): what the periods' `values` gives the row's own fields from, every
 * field but its status and its dismissals.
 *
 * @property start - The period's first instant: its key
 */
export const ScheduleNewPeriodType = StructType({ start: DateTimeType });

/** Type representing {@link ScheduleNewPeriodType}. */
export type ScheduleNewPeriodType = typeof ScheduleNewPeriodType;

/**
 * What a builder publishes, closed (`Schedule.periods`, #1367): the app's
 * record of periods, a row each, keyed by its start. A new row holds the
 * periods' `values` of its start (#1526) in every field but its status and its
 * dismissals, or each field's default without them.
 *
 * @property every - What a period is: a week from the builder's week start, or a UTC day
 * @property editing - The shared session over the record: whole rows by their start, its patch door
 * @property entries - The record read by key, when it is given `entries`; `none` for a record read whole
 * @property rows - The periods starting in `[from, to)`, by their start, as bytes at the row type; `none` while a read is in flight
 * @property status - A row's status
 * @property publish - The period starting at the first time given: its row, or a new one, with its status the published case at the second
 * @property dismissible - Whether the builder maps `dismissed`
 * @property dismissed - The proposals a row dismissed; empty when the builder maps none
 * @property dismiss - The period starting at the time given: its row, or a new one, with its dismissed proposals the set given
 * @property history - The record's commits, newest first
 * @property rowType - The row type
 */
export const SchedulePeriodsKindType = StructType({
    every: VariantType({ week: NullType, day: NullType }),
    editing: EditingType,
    entries: OptionType(ScheduleEntriesType),
    rows: FunctionType([DateTimeType, DateTimeType], OptionType(DictType(DateTimeType, BlobType))),
    status: FunctionType([BlobType], SchedulePeriodStatusType),
    publish: FunctionType([DateTimeType, OptionType(BlobType), DateTimeType], BlobType),
    dismissible: BooleanType,
    dismissed: FunctionType([BlobType], SetType(StringType)),
    dismiss: FunctionType([DateTimeType, OptionType(BlobType), SetType(StringType)], BlobType),
    history: FunctionType([], OptionType(ArrayType(RecordCommitInfoType))),
    rowType: EastTypeType,
});

/** Type representing {@link SchedulePeriodsKindType}. */
export type SchedulePeriodsKindType = typeof SchedulePeriodsKindType;
