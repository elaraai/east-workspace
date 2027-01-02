/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `Schedule.events(record, config)` (#1218, `Calendar Spec.md` §4.1): one
 * event kind — shifts, jobs, inspections — a record of its own, bound with its
 * patch mutation, each of its entries one event.
 *
 * Field names say what a gesture writes (`title`, `start`, `end`, `resource`,
 * `status`), so a move, a resize or a drop writes the app's own fields; an
 * accessor `(row, key) => …` gives what is not a field (a backlog row's
 * duration and due date, a title no String field holds). Every name is checked against the record's row type
 * at compile time, and again at build, naming itself.
 *
 * Plan's options sit beside the Calendar's (#1190, `Plan Builder Spec.md`
 * §4.1): how the kind draws (`draw`), an instant kind's one time (`at`, in
 * place of `start` and `end`), the fields its events' lifecycle, quantity
 * and lane are read from (`state`, `quantity`, `lane`), whether two of its
 * events on one resource at once are a conflict (`overlaps`), and the kind's
 * own inspector for one event (`inspector`, #1197).
 *
 * The builders over the app's own records take their roles beside Plan's
 * (#1367, `Builder Interfaces Spec.md` §4.1): the Roster's — the fields a
 * duty's shift, group, position and activity are (`shift`, `group`,
 * `position`, `activity`), and the hours it counts (`hours`, an accessor) —
 * and the Allocation's — the fields a booking's request, allocations, hold and kind are
 * (`request`, `allocations`, `hold`, `kind`), whether its allocations land on their
 * resources or are drawn from them (`allocations.flow`), and when one lands later than its
 * booking starts (`allocations.lands`); or, in place of its allocations, how much of it is in
 * each bin it covers (`amounts`), its lane then its resource. A kind is one builder's or the
 * other's. A builder ignores the roles it has no use for, so one record of
 * duties drives a Calendar and the Roster at once. `title`, a String field or
 * a function of the row, is optional: the Calendar and Plan, which draw it,
 * refuse a kind without one.
 *
 * A kind may list the ways its builder's Colour by control colours its events
 * (`color`, east-workspace#2172), which every builder takes. Each event then
 * carries its answer to each of them, a stored row and a drafted one asked by
 * the one function of the row (`colorsEvalOf`).
 *
 * The kind closes the record behind East functions over beast2 bytes
 * ({@link ScheduleKindType}): its events over a window and its backlog, each
 * with the drafts in place; a gesture written into an entry; the author's
 * readiness check; the shared editing session over the record, which commits
 * each Save through its patch mutation (`Record.onApply(record, { keyed:
 * true })`); and its history. A builder's payload is one type whatever the
 * records hold, and the renderer never needs a row type.
 *
 * A builder's `Slice.bindRecords` narrows a kind through the source it names
 * after the kind's slot (#1343): the builder hands that part to `build(slot,
 * part)`, and the kind reads overlap queries through its declared interval
 * indexes (the source's `range` naming the start field). It shares the
 * toolbar's filters and window, counts original events once, and reads backlog
 * through the same choices with an Unset start — the Plan's with its window, as
 * one; the Calendar's never, as it pages the backlog through the source itself
 * (#1424), its window reading the window's rows alone. It requires `entries` for
 * original-key inspection and Save. Existing drafts outside a new narrowing
 * remain in the session; Save includes them. A kind narrowed so takes no
 * `window` or `backlogWindow`. Every kind counts its events before one is read
 * (`count`, #1039) — through its source, the count its window's read asks
 * first; through its day index, the days' entries the search its read asks
 * first answers; its record read whole, in memory — and the Calendar's and the
 * Plan's builds read its window only within `SCHEDULE_EVENT_CAP`, counted
 * first (#1424). A day index files an event under each day it runs on, so its
 * count is an upper bound on the events, never their number (`countExact`).
 * A builder over resources read a window at a time reads a kind placed on them
 * a cell at a time through the shared schedule reader, which tells each read
 * seam — the events over a window, the backlog, one event by key — what it
 * read of the kind's series index's cells (`cellsType`, `seriesKey`): the
 * events over a window and the backlog what to draw from
 * ({@link ScheduleCellReadType}) — the window, the rows it read by a handle
 * naming them as the page unpacked them, read through `schedule_cell_rows`
 * (#1771), or none of the kind's events — and one event its row's bytes.
 *
 * A Plan whose source for a kind lists a series index declared with a `value`
 * draws the kind's stored events from the copies that index holds of them
 * (#1725), what the value gives of each row: its cells hold the copies, and a
 * row read whole — a draft's, the backlog's, one read by its key — is drawn as
 * its copy, made by the index's value function, which the source's binding
 * carries. The kind's roles name the row's fields, as ever, which the copy
 * holds under the same names, of the same types; its title may name a field
 * the copy works out, which is drawn and not edited; its `title` and `locked`
 * written as functions are given the copy. One event's row is read by its key.
 * A kind of one case of its record (`Schedule.events.kinds`) is held to its case
 * by the copy's own variant field, which the copy holds as the row does (#1826).
 *
 * A large record may also be read a window at a time (#1199, `window.ts`): given
 * `window`, a paged read of a day index keyed by `Schedule.days`, the kind's
 * events over a window are the rows the index files under the days in view,
 * and given `backlogWindow`, a paged read of an index keyed by
 * `Schedule.unscheduled`, its backlog is the rows that index holds — the
 * record never read whole by either, the drafts in place over them as over the
 * whole record. A kind read through its day index whose times are Options
 * reads its backlog through its backlog index too, and every kind given
 * `window` reads one event by its key through `entries`, a paged read of the
 * record's own entries: the inspector's event (`planEvent`, which looks first
 * among the rows the windows hold, where a gesture's event is drawn), and its
 * editing session's, which is a session over the record's revision rather
 * than its snapshot — its drafts held by key, each checked by the record
 * against what it began from, and a Save's entries read back by key. It builds
 * four ways:
 * `build(slot, part)` is the Calendar's kind, which takes no notice of Plan's
 * options; `buildPlan(slot, part)` Plan's ({@link PlanEventKindType}), the
 * same kind with how it draws, its roles, and its events as Plan draws them;
 * and `buildRoster(slot, part)` the Roster's ({@link ScheduleRosterKindType})
 * and `buildAllocation(slot, part)` the Allocation's
 * ({@link ScheduleAllocationBookingKindType}): the Calendar's kind, its form over the
 * fields none of the builder's roles writes — the Allocation's over its
 * quantity too, as Plan's is, a hint holding it to its bounds (#1585) — with
 * the stored rows of a period, and the builder's roles read from a row and
 * written into one —
 * every other field of the row as it was (B1), a new row's the kind's
 * `values` of what the builder decided of it (#1526), or its type's default.
 *
 * A record may be keyed by any type: an event is named by its key's text, a
 * String key as it is, any other key as East prints it. Where its rows hold
 * their own key in a field too, `keyField` names it: an event a builder adds
 * holds its key there, and is saved with it. A new event's key is its
 * builder's to make, or the app's own rule's, `newKey`, as a Record's is — or
 * built from the event's row, `rowKey`, the event moving under the key an edit
 * of the fields it reads builds: one of the two, or neither. A builder makes
 * a String key up and counts an Integer one on — of a composite record, under
 * the one source of its own. Any other key only the app makes, by `rowKey` or
 * `newKey`, and a kind without either is refused where the page is built: the
 * Roster's duties and the Allocation's bookings; and, on a Calendar or a Plan, a
 * kind whose templates or cards make its events, or one over a composite
 * record. A Calendar or a Plan that only moves the events of a plain record
 * takes it keyed by any type (#1541, #1696), and copies none of them.
 *
 * @packageDocumentation
 */

import {
    ArrayType, BlobType, BooleanType, DateTimeType, DictType, East, Expr, FloatType, IntegerType, OptionType, StringType, StructType,
    defaultValue, isImmutableType, isSubtype, isTypeEqual, isVariant, none, some, toEastTypeValue, variant,
    type BlockBuilder, type EastType, type ExprType, type FunctionType, type ImmutableType, type NullType, type SetType, type SubtypeExprOrValue, type VariantType,
} from "@elaraai/east";
import { EventStateType, TimeStepType, type UIComponentType } from "@elaraai/east-ui";
import { ColorSchemeType, EditingDraftFieldType, EditingReadinessType, Fields, FieldSpecType, TickFormatType, type FieldHints, type RecordSliceConfigType } from "@elaraai/east-ui/internal";
import type { Coloring } from "../color/helpers.js";
import { coloringsOf, type ColoringList } from "../color/resolve.js";
import { ItemColorsType } from "../color/types.js";
import type { PlanDrawLiteral } from "../plan/types.js";
import {
    checkMadeKeys, checkOneKeyRule, colorsEvalOf, keyBuilderOf, lockedBatchOf, lockedEvalOf, newKeyOf, normalizeLockedAccessor,
    type KindKeyBuilder, type KindLockedAccessor, type KindRowKeys,
} from "../utils/record-kind.js";
import { holdsCase } from "../utils/cases.js";
import { RowInspectorType, rowInspector } from "../utils/row-inspector.js";
import { scheduleAccessor } from "./accessor.js";
import { scheduleCellRows } from "./cell-rows.js";
import { checkKeyField, fieldOf, fieldSetters, keyFieldRef, keyFieldRole, keyFieldSlots, keyFieldValue, type FieldName, type FieldsOf, type KeyField, type KeyFieldRole } from "./fields.js";
import { SCHEDULE_TEMPLATES, checkedTemplates, templateValues, widenDuration, type ScheduleTemplates } from "./templates.js";
import { SCHEDULE_DEF } from "./resources.js";
import { SCHEDULE_EVENT_CAP, scheduleCopyOf, scheduleRecordCount, scheduleRecordWindow, type ScheduleCopy, type ScheduleKindPart } from "./record-window.js";
import { keyFieldHints, scheduleRecordSession } from "./session.js";
import { recordExternalSourcesOf, recordSourcesOf, resolvedSolutionSource, type RecordKeyField } from "../bind/record.js";
import { checkEntries, checkIndexWindow, keyText, optionOf, scheduleBacklogWindow, scheduleDayCount, scheduleDayWindow, typeText } from "./window.js";
import { scheduleNewValues, type ScheduleNewValues } from "./values.js";
import {
    PlanEventItemType, PlanEventKindType, PlanEventReadType, ScheduleAllocationBookingEntryType, ScheduleAllocationBookingKindType, ScheduleAllocationBookingReadType,
    ScheduleAllocationBookingType,
    ScheduleAllocationNewBookingType, ScheduleCellReadType, ScheduleClockType, ScheduleDraftsType, ScheduleDurationType, ScheduleInstantType, ScheduleItemType, ScheduleKindType, ScheduleReadyEntryType,
    ScheduleResourceRefType, ScheduleRosterEntryType, ScheduleRosterKindType, ScheduleRosterNewDutyType, ScheduleRosterReadType, ScheduleRosterRolesType, ScheduleSplitType,
    ScheduleStatusCasesFor,
    ScheduleStatusType, ScheduleWriteType, ScheduleTemplateType, ScheduleReadType, type ScheduleStatusCasesType,
} from "./types.js";

// ============================================================================
// The record, and its fields by type
// ============================================================================

/**
 * A record bound with its patch mutation, as a kind reads it — what
 * `Record.bind(record), its record declaring patch: mutation.patch()` returns for a `Dict`.
 *
 * @typeParam K - The record's key type
 * @typeParam R - Its row type
 */
export interface ScheduleRecordHandle<K extends EastType, R extends EastType> {
    /** The record's entries. */
    read: (...args: never[]) => ExprType<DictType<K, R>>;
    /** The record's commits. */
    history: unknown;
    /** The record's writes, its patch door among them. */
    commit: unknown;
    /** The record's binding. */
    binding: unknown;
}

/** Whether a variant's cases are exactly an Option's (`none: NullType` and `some`). */
type IsOption<C> = keyof C extends "none" | "some"
    ? ("none" extends keyof C ? ("some" extends keyof C ? (C["none" & keyof C] extends NullType ? true : false) : false) : false)
    : false;

/** A type with its Option taken off, once: a resource field may be an Option of what it holds, never an Option of an Option. */
type Unwrapped<T> = T extends VariantType<infer C> ? (IsOption<C> extends true ? C["some" & keyof C] : T) : T;

/** Whether a type, its Option taken off, may hold a resource's key (any immutable East type, never a nested Option). */
type ResourceKeyOf<T> = T extends VariantType<infer C>
    ? (IsOption<C> extends true ? never : (T extends ImmutableType ? T : never))
    : T extends ImmutableType ? T : never;

/** A String field of the row: an event's title, or the lane its tile sits in. */
export type ScheduleStringField<R extends StructType> = FieldsOf<R, StringType>;

/** A field the lane a tile sits in is read from: a String field, or a variant field whose cases hold no value, a lane a case. */
export type ScheduleLaneField<R extends StructType> = ScheduleStringField<R> | {
    [F in FieldName<R>]: R["fields"][F] extends VariantType<infer C> ? (IsOption<C> extends true ? never : [C[keyof C]] extends [NullType] ? F : never) : never
}[FieldName<R>];

/** A DateTime or Float field of the row, or an Option of one: an event's start or end. */
export type ScheduleInstantField<R extends StructType> = FieldsOf<R, DateTimeType | OptionType<DateTimeType> | FloatType | OptionType<FloatType>>;

/** A plain DateTime or Float field of the row: an instant kind's one position (`at`). */
export type ScheduleAtField<R extends StructType> = FieldsOf<R, DateTimeType | FloatType>;

/** A Float field of the row: an event's quantity. */
export type ScheduleFloatField<R extends StructType> = FieldsOf<R, FloatType>;

/** An Integer field of the row: a Roster target's positions. */
export type ScheduleIntegerField<R extends StructType> = FieldsOf<R, IntegerType>;

/** An `EventStateType` field of the row: the lifecycle an event wears on a Plan. */
export type ScheduleStateField<R extends StructType> = FieldsOf<R, EventStateType>;

/** An `Option<String>` field of the row: a duty's activity, a booking's request or its kind. */
export type ScheduleOptionStringField<R extends StructType> = FieldsOf<R, OptionType<StringType>>;

/** A `TimeStep` field of the row (east-ui's `TimeStepType`): how long a resource holds a booking. */
export type ScheduleTimeStepField<R extends StructType> = FieldsOf<R, TimeStepType>;

/** A `Dict<String, Float>` field of the row: a booking's quantity on each resource, by its key. */
export type ScheduleDictFloatField<R extends StructType> = FieldsOf<R, DictType<StringType, FloatType>>;

/** A `Dict<String, DateTime>` field of the row: when a booking's allocations land, by their resources' keys. */
export type ScheduleDictDateTimeField<R extends StructType> = FieldsOf<R, DictType<StringType, DateTimeType>>;

/** A `Dict<DateTime, Float>` field of the row: how much of a booking is in each bin it covers, by the bin's start. */
export type ScheduleDictAmountField<R extends StructType> = FieldsOf<R, DictType<DateTimeType, FloatType>>;

/** A `Set<String>` field of the row: the proposals a period dismissed. */
export type ScheduleSetStringField<R extends StructType> = FieldsOf<R, SetType<StringType>>;

/** The cases of a variant, by name. */
export type ScheduleCaseOf<T> = T extends VariantType<infer C> ? keyof C & string : never;

/**
 * A field of the row that names a resource: a field of any type a Dict may be
 * keyed by, holding a key of one resource kind; a variant holding one per
 * case; or an Option of either.
 */
export type ScheduleResourceField<R extends StructType> = {
    [F in FieldName<R>]: [ResourceKeyOf<Unwrapped<R["fields"][F]>>] extends [never] ? never : F
}[FieldName<R>];

/** What `of` takes for a resource field, its Option taken off: one slot's name, or for a variant a slot per case. */
type ResourceOfUnwrapped<T> = T extends VariantType<infer C>
    ? (IsOption<C> extends true ? never : string | { readonly [K in keyof C]: string })
    : T extends ImmutableType ? string : never;

/** What `of` takes for a resource field: a resource slot's name, or one per case. */
export type ScheduleResourceOf<T> = ResourceOfUnwrapped<Unwrapped<T>>;

/** A variant field of the row, not an Option: an event's status. */
export type ScheduleStatusField<R extends StructType> = {
    [F in FieldName<R>]: R["fields"][F] extends VariantType<infer C> ? (IsOption<C> extends true ? never : F) : never
}[FieldName<R>];

/** The status table a status variant takes: one Status per case. */
export type ScheduleStatusCasesOf<T> = T extends VariantType<infer C> ? ScheduleStatusCasesType<C> : never;

/** A template's values: the row's fields less the ones a drop places (the start, the end and the resource, or an instant's `at`). */
export type ScheduleValuesOf<R extends StructType, Placed extends string> = StructType<{
    [F in Exclude<FieldName<R>, Placed>]: R["fields"][F]
}>;

// ============================================================================
// The config
// ============================================================================

/**
 * A backlog: how long an unscheduled row takes, and when it is due — each worked out from the row and its key alone, as
 * an event's `title` is.
 *
 * @typeParam K - The record's key type
 * @typeParam R - Its row type
 */
export interface ScheduleBacklog<K extends EastType, R extends EastType> {
    /** How long an unscheduled row takes, which sizes it when it is dropped (a `ScheduleDurationType` on a time axis, or a Float / `variant("units", …)` on a number axis). */
    duration: (row: ExprType<R>, key: ExprType<K>) => SubtypeExprOrValue<ScheduleDurationType> | SubtypeExprOrValue<FloatType>;
    /** When it is due, which groups the backlog. */
    due?: (row: ExprType<R>, key: ExprType<K>) => SubtypeExprOrValue<OptionType<DateTimeType>>;
}

/**
 * A preset the library lists: dropped, it creates an event of its kind.
 *
 * @typeParam V - Its values' type: the row's fields less the start, the end and the resource
 */
export interface ScheduleTemplate<V extends StructType> {
    /** Unique within its kind. */
    key: string;
    /** The card's name. */
    name: string;
    /** The library's group for it. */
    group?: string;
    /** When it starts if dropped on a whole day: `{ hour: 6n, minute: 0n }` (time axis only). */
    at?: SubtypeExprOrValue<ScheduleClockType>;
    /** How long it runs: `variant("hours", 8)` on a time axis, or a Float / `variant("units", 2.5)` on a number axis. */
    duration: SubtypeExprOrValue<ScheduleDurationType> | SubtypeExprOrValue<FloatType>;
    /** A value for every field but the start, the end and the resource. */
    values: SubtypeExprOrValue<V>;
}

/**
 * A preset of an instant kind: dropped, it creates an event at one time, so
 * it has no duration.
 *
 * @typeParam V - Its values' type: the row's fields less `at` and the resource
 */
export type ScheduleInstantTemplate<V extends StructType> = Omit<ScheduleTemplate<V>, "duration">;

/**
 * How a status variant shows, case by case.
 *
 * @typeParam R - The row type
 * @typeParam SF - The status field
 */
export interface ScheduleStatusConfig<R extends StructType, SF extends string> {
    /** The status field: a variant, not an Option. */
    field: SF;
    /** One Status per case: its words, its tone and whether it is an open ring. */
    cases: SubtypeExprOrValue<ScheduleStatusCasesOf<R["fields"][SF]>>;
}

/**
 * A quantity an event carries: what a Plan's bar prints after its label, and
 * a parent's rollup sums, unit by unit.
 *
 * @typeParam R - The row type
 */
export interface ScheduleQuantity<R extends StructType> {
    /** The Float field the quantity is. */
    field: ScheduleFloatField<R>;
    /** Its unit (`"sheets"`): quantities in different units never sum together. */
    unit?: string;
    /** How it prints (`Format.*`); omitted, the canvas's plain number. */
    format?: SubtypeExprOrValue<TickFormatType>;
}

/** Whether two events of a kind on one resource at once are a conflict: `warn` (the default) or `allow`. */
export type ScheduleOverlapsLiteral = "warn" | "allow";

/**
 * The booking's allocations: the field holding its quantity on each
 * resource, by key, the resource slot those keys are of, and, where the
 * resources keep stock, whether they land on it or are drawn from it, and when.
 *
 * @typeParam R - The row type
 */
export interface ScheduleAllocations<R extends StructType> {
    /** The `Dict<String, Float>` field: the quantity on each resource, by its key; empty while the booking is linked to none. */
    field: ScheduleDictFloatField<R>;
    /** The resource slot its keys are of: the builder's `resources` slot of the resources a booking is allocated to (`kilns`). */
    of: string;
    /**
     * The `Dict<String, DateTime>` field holding when an allocation lands, by its resource's key: only those that land later
     * than their booking starts. Omitted, each lands at the start. Its resources keep `stock`.
     */
    lands?: ScheduleDictDateTimeField<R>;
    /** Whether an allocation lands on its resource (`"in"`, the default) or is drawn from it (`"out"`), which its resources keep `stock` for. */
    flow?: "in" | "out";
}

/**
 * How much of a booking is in each bin it covers: the field holding it, and how
 * a quantity is shared out as a booking's bins change.
 *
 * @typeParam R - The row type
 */
export interface ScheduleAmounts<R extends StructType> {
    /** The `Dict<DateTime, Float>` field: how much is in each bin, by when the bin starts. A bin it holds nothing for has none. */
    field: ScheduleDictAmountField<R>;
    /**
     * How a quantity is shared over a booking's bins, wherever they change — it is booked, an end of it is dragged, its length
     * is stepped: an East function from the quantity and each bin's start, in order, to how much is in each, by its start,
     * together no more than the quantity. Omitted, even shares, in whole steps of the quantity's field, the rest in the first.
     */
    split?: SubtypeExprOrValue<ScheduleSplitType>;
}

/**
 * What every event kind declares, whether its events run from a start to an
 * end or are each one instant (`Calendar Spec.md` §4.1, `Plan Builder Spec.md`
 * §4.1, `Builder Interfaces Spec.md` §4.1). An option a builder has no use
 * for is accepted and ignored there: the Calendar takes no notice of Plan's,
 * the Roster's or the Allocation's.
 *
 * @typeParam K - The record's key type
 * @typeParam R - Its row type
 * @typeParam F - The resource field, when the kind has one
 * @typeParam SF - The status field, when the kind has one
 */
export interface ScheduleEventsBase<K extends EastType, R extends StructType, F extends string, SF extends string> extends KindRowKeys<R, K> {
    /** The kind's name: on its events, in the filter and the inspector. */
    name: string;
    /** Its Font Awesome icon. */
    icon: string;
    /**
     * An event's title, wherever one is drawn or read: the String field it is, edited in the inspector, or a function of
     * the row returning a String, for a row where no String field says what the event is (one holding its kind as a
     * variant) — the fields it reads are edited as any others. The Calendar and Plan, which draw it, require it; the
     * Roster and the Allocation draw a duty and a booking by their roles, and take no notice of it. On a Plan drawing the
     * kind from the copies a series index holds (#1725), it may name a String field the copy works out, which no row
     * holds: drawn, and not edited. A function is given the copy there, and reads only the fields it holds. A function
     * works the title out from the row and its key alone: a Plan places the events a reader holds a block of rows at a
     * time, and keeps what it placed while the block's rows hold (#1793), so one reading anything else is not read
     * again as that moves.
     */
    title?: ScheduleStringField<R> | (string & {}) | ((row: ExprType<R>, key: ExprType<K>) => SubtypeExprOrValue<StringType>);
    /** The resource an event is on: a key field of one kind (`of: "people"`), or a variant field with a kind per case. Omitted, no resource. */
    resource?: { field: F; of: ScheduleResourceOf<R["fields"][F]> };
    /** A variant field shown as the event's status, a Status per case. On a Plan, a warning tone rings the element. */
    status?: ScheduleStatusConfig<R, SF>;
    /**
     * Hints for the inspector's form over the other fields (`Schedule.field`, east-ui's `Fields`). A number hint on the
     * `quantity` field holds the quantity to its bounds, on a Plan and an Allocation, as it holds a form field (#1585).
     */
    fields?: FieldHints<R["fields"]>;
    /**
     * The field of the record's rows that holds each one's key, for a record whose rows carry their own — jobs keyed by
     * their number, each job's `number` its key. An event a builder adds holds its key there from the first, whatever
     * its template's values give, and is saved with it: where another Save takes the key first and the builder gives
     * the event another, the field follows. An event the record holds already keeps what its field holds. The form shows
     * the field read only, and no role writes it. The field is of the record's key type, and the kind's `rowKey` never reads
     * it.
     */
    keyField?: RecordKeyField<K, R>;
    /**
     * A new event's key, in the app's own scheme: an East function given the keys taken — every key its builder knows
     * the record to hold, and every one its drafts hold — to one that is not. Without it the builder makes one: a text
     * key from the key the event is made from (a copy of `J-1` is `J-1-2`), else made up, and an Integer key one past
     * the largest. Where another Save takes the key first, a builder that keeps both events asks it again.
     */
    newKey?: SubtypeExprOrValue<FunctionType<[SetType<K>], K>>;
    /**
     * An event's key, built from its row — `(visit) => East.str\`${visit.site}-${visit.day}\``: what a builder makes a
     * new event under, and what an event moves to as an edit changes the fields it reads — refused, naming it, when
     * another event holds that key. Never beside `newKey`.
     */
    rowKey?: KindKeyBuilder<R, K>;
    /** The app's check on a drafted event: a refusal holds Save, naming the event and the field. */
    ready?: (row: ExprType<R>, key: ExprType<K>) => SubtypeExprOrValue<typeof EditingReadinessType>;
    /**
     * The app's own lock on one event (#1541, U9): `true` holds it where it is. In every builder no gesture moves,
     * resizes, changes or removes a locked event, and an optimiser's answer that changes it is refused, naming it. A
     * Plan also says why on hover and where a gesture on it is refused, and shows its form read only. On a Plan
     * drawing the kind from the copies a series index holds (#1725), it is given each event's copy, as the event is
     * drawn, and reads only the fields the copy holds. Worked out from the row and its key alone, as a `title` is.
     */
    locked?: KindLockedAccessor<R, K>;
    /**
     * The ways the builder's Colour by control may colour its events, by name (`Color.category`, `Color.range`,
     * `Color.when`): what a person picks from, in this order. A name another kind of the builder lists too is one line in
     * the menu, both made by the one helper over the one type; the first kind's words and colours stand. A function is given
     * the row — on a Plan drawing the kind from the copies a series index holds (#1725), each event's copy, as the event is
     * drawn — and reads only the fields it holds.
     */
    color?: { readonly [name: string]: Coloring<NoInfer<R>> };
    /**
     * A paged read of a day index over the record (`Data.bindPaged(record, {
     * index, join: true })`), keyed by `Schedule.days`: the kind's events over
     * a window are the rows the index files under the days in view, and the
     * record is never read whole for them (#1199). A kind whose times are
     * Options reads its backlog through `backlogWindow` beside it, and every
     * kind given it reads one event by its key through `entries`.
     */
    window?: unknown;
    /**
     * A paged read of the record's own entries (`Data.bindPaged(record)`),
     * beside `window` (#1199) or the kind's source of its builder's slice
     * (#1343): one event read by its key — its key sought, then a one-row page —
     * for the inspector, and for the editing session, whose base is the record's
     * revision: a draft's original, a Save's entries read back, a conflict's
     * entries named. Required with either.
     */
    entries?: unknown;
    /**
     * Plan: the source of its builder's `Slice.bindRecords` the kind is narrowed and read through, by name (#1769) —
     * one source several kinds of one record share, each a case of it (`Schedule.events.kinds`), so they read one
     * series index through one source, the same cells asked once, and the rail lists the record once. Omitted, the
     * source named after the kind's slot.
     */
    source?: string;
    /** Plan: the `EventStateType` field whose lifecycle its events wear. Omitted, confirmed. */
    state?: ScheduleStateField<R>;
    /** Plan: the Float field a bar prints and a parent's rollup sums, unit by unit. */
    quantity?: ScheduleQuantity<R>;
    /**
     * Plan: the field naming the lane a tile sits in (AM, PM) — a String field, or a variant field whose cases hold
     * no value (#1541, U1). A variant's lanes are its cases, every one drawn, empty or not, in the order the landing
     * series' `lanes` lists them, then by name; a String's are the lanes its series lists, then any other an event names.
     */
    lane?: ScheduleLaneField<R>;
    /**
     * Plan: the row beneath its resource an event is on, one step down (#1541, U1). `of` names a resources series among
     * the resource's `children`, and `field` holds that row's key in the series' own key type, or an Option of it. The
     * kind's events land on those rows, never on the resource's own; one whose field holds none is on no row.
     */
    child?: { field: FieldName<R>; of: string };
    /** Whether two events of the kind on one resource at once are a conflict (`"warn"`, the default) or run in parallel (`"allow"`). */
    overlaps?: ScheduleOverlapsLiteral;
    /** The Roster: the String field naming a duty's shift, a key of its `shifts`. The Roster requires it. */
    shift?: ScheduleStringField<R>;
    /**
     * The Roster: the field naming the group a duty is rostered in, a key of its `groups`. The Roster requires it: a
     * String field, or an `Option<String>` one (#1548), whose `none` is a duty in no group yet — drawn on its person's
     * row, counted in their hours and in no group's targets, and placed in a group later.
     */
    group?: ScheduleStringField<R> | ScheduleOptionStringField<R>;
    /** The Roster: the String field naming the position a duty holds, a key of its `positions`, which its lead rule reads. Omitted, no positions and no lead rule. */
    position?: ScheduleStringField<R>;
    /** The Roster: the `Option<String>` field naming a duty's one skill or task, a key of its `activities`. */
    activity?: ScheduleOptionStringField<R>;
    /** The Roster: the hours a duty counts for coverage, skill hours, contract hours, rest and pay. Omitted, its length. */
    hours?: (row: ExprType<R>, key: ExprType<K>) => SubtypeExprOrValue<FloatType>;
    /**
     * The Allocation: the `Option<String>` field naming the request a booking books, a key of its `requests`; `none` is a
     * reservation. Beside it, `of` names the `requests` slot it is a key of, which a board of several kinds needs:
     * `{ field: "order", of: "orders" }`. The Allocation requires it.
     */
    request?: ScheduleOptionStringField<R> | { field: ScheduleOptionStringField<R>; of: string };
    /** The Allocation: a booking's quantity on each resource, and the resource slot it is on. The Allocation requires it, or `amounts` in its place. */
    allocations?: ScheduleAllocations<R>;
    /**
     * The Allocation: how much of a booking is in each bin it covers, in place of `allocations`: `{ field: "byDay" }`. The
     * booking is on the one resource its `resource` names, which takes up to its `max` in a bin, and the board draws the kind
     * in one horizontal panel, an amount in each bin of a booking's bar. The kind has a `start` and an `end`.
     */
    amounts?: ScheduleAmounts<R>;
    /** The Allocation: the TimeStep field holding how long a resource holds a booking, kept from booking. The Allocation requires it, unless its resources keep `stock`. */
    hold?: ScheduleTimeStepField<R>;
    /** The Allocation: the `Option<String>` field naming what a booking goes with on a resource, kept from booking. Omitted, kind mates don't score. */
    kind?: ScheduleOptionStringField<R>;
    /**
     * Plan and Calendar: the kind's own inspector for one event (PB60) — an East function
     * over the event's row and a writer of the edited row,
     * `(row, update) => UIComponentType`, passed through untouched (never
     * called at build), capturing only data and bind handles. A Plan's
     * inspector pane shows what it returns for one event of the kind, in place
     * of the kind's form over `fields`; `update(edited)` writes the edited
     * event back as one transaction. Omitted, the form.
     */
    inspector?: SubtypeExprOrValue<FunctionType<[R, FunctionType<[R], NullType>], UIComponentType>>;
}

/**
 * An event kind whose events run from a start to an end (`Calendar Spec.md`
 * §4.1).
 *
 * @typeParam K - The record's key type
 * @typeParam R - Its row type
 * @typeParam S - The start field
 * @typeParam E - The end field
 * @typeParam F - The resource field, when the kind has one
 * @typeParam SF - The status field, when the kind has one
 */
export interface ScheduleEventsConfig<K extends EastType, R extends StructType, S extends string, E extends string, F extends string, SF extends string = never>
    extends ScheduleEventsBase<K, R, F, SF> {
    /** The field an event starts at: a DateTime, or an Option of one, which gives the kind a backlog. */
    start: S;
    /** The field an event ends at: of the start's type. */
    end: E;
    /** Plan: how it draws — bars (`"span"`, the default), tiles in bucket cells, chips over whole buckets, or marks at its start. */
    draw?: PlanDrawLiteral;
    /** For Option times/numbers: how long an unscheduled row takes, and when it is due. */
    backlog?: R["fields"][S] extends OptionType<DateTimeType> | OptionType<FloatType> ? ScheduleBacklog<K, R> : never;
    /** The presets the library lists. */
    templates?: readonly ScheduleTemplate<ScheduleValuesOf<R, S | E | F>>[] | ScheduleTemplates<ScheduleValuesOf<R, S | E | F>>;
    /**
     * A paged read of a backlog index over the record (`Data.bindPaged(record,
     * { index, join: true })`), keyed by `Schedule.unscheduled`: the kind's
     * backlog is the rows the index holds (#1199).
     */
    backlogWindow?: unknown;
    /**
     * The Roster: a new duty's own fields — the row's fields no role maps — from
     * what the Roster decided of it (`Roster.Types.NewDuty`): its roles, and the
     * pattern whose day made it (#1526). The Roster writes its roles over what it
     * returns; held at build to those fields, a field missing or extra refused,
     * naming it. Omitted, each its type's default.
     */
    values?: (duty: ExprType<ScheduleRosterNewDutyType>) => ScheduleNewValues<R>;
}

/**
 * An event kind whose events are each one instant (`Plan Builder Spec.md`
 * §4.1): a plate change, a delivery. Drawn as tiles or marks.
 *
 * @typeParam K - The record's key type
 * @typeParam R - Its row type
 * @typeParam A - The instant's field
 * @typeParam F - The resource field, when the kind has one
 * @typeParam SF - The status field, when the kind has one
 */
export interface ScheduleInstantEventsConfig<K extends EastType, R extends StructType, A extends string, F extends string, SF extends string = never>
    extends ScheduleEventsBase<K, R, F, SF> {
    /** The DateTime field an event is at, in place of `start` and `end`. */
    at: A;
    /** Plan: how it draws — marks (the default) or tiles in bucket cells. */
    draw?: "buckets" | "marks";
    /**
     * The presets the library lists — a templates record's (`Schedule.templates(rows, { name, values, source })`,
     * #1344); an instant has no duration, so the templates give none.
     */
    templates?: readonly ScheduleInstantTemplate<ScheduleValuesOf<R, A | F>>[] | ScheduleTemplates<ScheduleValuesOf<R, A | F>>;
    /**
     * The Allocation: a reservation's own fields — the row's fields no role
     * maps — from what the Allocation decided of it (`Allocation.Types.NewBooking`):
     * every role but the request a reservation has none of (#1526). Held at build
     * to those fields as the Roster's are. A booking booked from a request takes the
     * request's `values` instead. Omitted, each its type's default.
     */
    values?: (booking: ExprType<ScheduleAllocationNewBookingType>) => ScheduleNewValues<R>;
}

/**
 * An event kind, declared: what a builder's `events` takes, by slot.
 *
 * @typeParam K - The record's key type
 * @typeParam R - Its row type
 */
export interface ScheduleEventKind<K extends EastType, R extends EastType> {
    /** What it is. */
    readonly [SCHEDULE_DEF]: "events";
    /** The record's key type. */
    readonly keyType: K;
    /** Its row type. */
    readonly rowType: R;
    /**
     * The record its events are, by its name in the deployed package, as its binding carries it (#1622): what a
     * builder holds its optimiser to — a function that reads the record lists it in `drafts`.
     */
    readonly record: ExprType<StringType>;
    /** Its name. */
    readonly name: string;
    /** Its Font Awesome icon: what each of its elements on a Plan wears (#1192). */
    readonly icon: string;
    /** Whether its events have titles, of a field or a function of the row; a kind with none the Calendar and Plan refuse (#1367). */
    readonly titled: boolean;
    /** The resource kinds its events may be on, by slot name: `resource.of`'s. */
    readonly takes: readonly string[];
    /**
     * Plan: the rows beneath its resource its events land on (#1541, U1) — the field holding the row's key, the
     * resources series those rows are of, and the key's type, the field's own with its Option off; `undefined` for a
     * kind landing on its resource's own rows.
     */
    readonly child: { readonly field: string; readonly of: string; readonly type: EastType } | undefined;
    /** Plan: a variant `lane`'s cases, by name (#1541, U1): a lane each, drawn empty or not; `undefined` for a String lane, or none. */
    readonly laneCases: readonly string[] | undefined;
    /** Plan: how it draws — bars, tiles, chips or marks; a resource draws a row for each way its kinds draw (#1192). */
    readonly draw: PlanDrawLiteral;
    /** The builder's Slice source its templates list names, whose shown keys filter its templates (#1343); `undefined` for none. */
    readonly templatesSource: string | undefined;
    /**
     * How its templates are declared: none, a list written in the code, or a
     * record's (`Schedule.templates`) — what a builder checks (#1343): every
     * templates list is a record of its own, naming its source of the slice.
     */
    readonly templatesList: "none" | "code" | "record";
    /**
     * The Roster's and the Allocation's roles it maps, by their options' names
     * (`shift`, `position`, `request`, …): what a builder checks its own props
     * against at build (#1368) — the Roster refuses `positions` beside a kind
     * with no `position`.
     */
    readonly roles: readonly string[];
    /**
     * The resource slot its bookings' allocations are on, `allocations.of` (#1371): what the
     * Allocation checks its `resources` against and names its slice's sources
     * by at build, as `takes` is `resource.of`'s; `undefined` for a kind with
     * no `allocations`.
     */
    readonly allocationsOf: string | undefined;
    /** The `requests` slot its bookings' requests are keys of, `request.of`; `undefined` where `request` is a field's name alone, or none. */
    readonly requestsOf: string | undefined;
    /** Whether its allocations land on their resources (`"in"`) or are drawn from them (`"out"`): its `allocations.flow`. */
    readonly flow: "in" | "out";
    /** Whether it names a field for when an allocation lands, `allocations.lands`. */
    readonly landing: boolean;
    /** Whether it holds how much of a booking is in each bin it covers, `amounts`, in place of `allocations`. */
    readonly amounts: boolean;
    /**
     * The fields of its row none of the Allocation's roles maps, a struct
     * (#1371, B13): what a request's `values` gives a booking booked from it, and
     * the kind's own `values` a reservation (#1526), each field its type's
     * default without them. The Allocation holds its
     * requests' `values` to it at build, and `buildAllocation` carries it as
     * the kind's `values`.
     */
    readonly allocationValues: StructType;
    /**
     * The fields its events' positions are (#1039): its `start` and `end`, or its
     * `at` twice for an instant kind — the fields a series or a summary index
     * of its record files its events by, as a Plan holds it to.
     */
    readonly times: { readonly start: string; readonly end: string };
    /** Which axis the kind's events sit on: `"time"` (DateTime fields) or `"number"` (Float fields). */
    readonly axis: "time" | "number";
    /** The field naming its events' resource (#1039); `undefined` for a kind with no `resource`. */
    readonly resourceField: string | undefined;
    /** The resource role: its field and each slot it holds keys of with that slot's key type (#1979); `undefined` when omitted. */
    readonly resource: KeyFieldRole | undefined;
    /** The source of a Plan's slice it reads through (#1769): its `source`; `undefined`, the one named after its slot. */
    readonly source: string | undefined;
    /** The ways its events may be coloured, by name: what its builder holds its `initialColor` and its other kinds' to (`initialColorOf`). */
    readonly color: ColoringList;
    /**
     * Whether it reads the days in view through a day index (`window`, #1199) —
     * the form for a kind with no source of its builder's slice — rather than its
     * record whole: what a Plan's refusal of it on a paged resource kind names.
     */
    readonly windowed: boolean;
    /**
     * What a template of it gives (#1541, U1): its row less the fields a drop places — its start, its end and its
     * resource. What a Plan holds a library tab's `create.values` to at build.
     */
    readonly templateValues: StructType;
    /** Whether its events are each one instant (`at`): a template of it, and a library tab's `create`, gives no `duration`. */
    readonly instant: boolean;
    /**
     * The kind on the wire, under its slot: the Calendar's, which takes no
     * notice of Plan's options — its window, through its source, through its day
     * index or in memory, its record read whole, counted first and read only
     * within {@link SCHEDULE_EVENT_CAP} (#1424), its events counted before one is
     * read (`count`), a day index's count an upper bound (`countExact`). Narrowed through its source, a kind with a
     * backlog reads its window's rows alone (#1424): the Calendar pages the backlog through the source itself, every
     * draft it gives draws where it places its event, and one event is read by its key, never sought in the backlog.
     *
     * @param slot - The builder's slot name for it
     * @param part - Its source of the builder's `Slice.bindRecords`, the source named after its slot, when the slice has one (#1343): its typed handle, bound once in the builder's payload (`recordSources(…).bind($)`, #1356)
     * @returns The kind, closed
     * @throws {Error} When the kind is given a source beside `window` or `backlogWindow`, or with no `entries`, or `entries` with neither;
     *   and for a kind whose templates make its events, or one over a composite record, whose new keys only the app can make
     *   (`checkMadeKeys`), given neither `rowKey` nor `newKey`
     */
    build(slot: string, part?: ScheduleKindPart): ExprType<ScheduleKindType>;
    /**
     * The kind on the wire as Plan's builder takes it, under its slot: the
     * Calendar's kind with how it draws, its roles, and its events as Plan
     * draws them — its window, through its source, through its day index or in
     * memory, its record read whole, counted first and read only within
     * {@link SCHEDULE_EVENT_CAP}, its events counted before one is read
     * (`count`), a day index's count an upper bound (`countExact`).
     *
     * @param slot - The builder's slot name for it
     * @param part - Its source of the builder's `Slice.bindRecords`, when the slice has one
     * @param made - The templates the Plan's library tabs' cards make its events from (#1541, U1): its `write` makes
     *   an event from one as from a template of its own, and its `templates` list none of them
     * @returns The kind, closed
     * @throws {Error} As `build` does
     */
    buildPlan(slot: string, part?: ScheduleKindPart, made?: ExprType<ArrayType<ScheduleTemplateType>>): ExprType<PlanEventKindType>;
    /**
     * The kind on the wire as the Roster takes it, under its slot (#1367): the
     * Calendar's kind, its form over the fields none of the Roster's roles
     * writes, with the stored rows of a period and a duty's roles read from its
     * row and written into it — a new duty's other fields the kind's `values`
     * of it (#1526).
     *
     * @param slot - The builder's slot name for it
     * @param part - Its source of the builder's `Slice.bindRecords`, when the slice has one
     * @returns The kind, closed
     * @throws {Error} For an instant kind (`at`), times that are Options, a record keyed by neither String nor Integer and
     *   given neither `rowKey` nor `newKey`, a kind with no `shift`, `group` or `resource`, two of the Roster's roles naming
     *   one field, and a `values` giving other fields than the ones no role maps, or one of another type, naming it; and as
     *   `build` does
     */
    buildRoster(slot: string, part?: ScheduleKindPart): ExprType<ScheduleRosterKindType>;
    /**
     * The kind on the wire as the Allocation takes it, under its slot (#1367):
     * the Calendar's kind, its form over the fields none of the Allocation's
     * roles writes and over its quantity, as Plan's is — the board draws the
     * quantity in its Booking section, a hint holding it to its bounds as a form
     * field's does (#1585) — with the stored rows of a period, a booking's roles read from
     * its row and written into it, and a new booking from its roles and a
     * request's values — a reservation's, the kind's `values` of it (#1526).
     *
     * @param slot - The builder's slot name for it
     * @param part - Its source of the builder's `Slice.bindRecords`, when the slice has one
     * @param stocked - Whether the resources its allocations are on keep stock, which holds a booking for no time: a kind with
     *   no `hold` is then taken, its bookings read with one of a day, which such a board never reads, and none written
     * @returns The kind, closed
     * @throws {Error} For times that are Options, a record keyed by neither String nor Integer and given neither
     *   `rowKey` nor `newKey`, a kind with no `resource`, `request` or `quantity`, or with neither `allocations` nor `amounts`, or with no `hold` where its
     *   resources keep no stock and it has no `amounts`, a lane that is not a String key of one kind, two of the Allocation's roles naming one field, a
     *   `values` on a kind with a `start` and an `end`, and a `values` giving other fields than the ones no role maps, or one
     *   of another type, naming it; and as `build` does
     */
    buildAllocation(slot: string, part?: ScheduleKindPart, stocked?: boolean): ExprType<ScheduleAllocationBookingKindType>;
}

/** The config, erased — what the implementation reads. */
interface AnyConfig {
    name: string;
    icon: string;
    title?: string | ((row: ExprType<EastType>, key: ExprType<EastType>) => SubtypeExprOrValue<StringType>);
    start?: string;
    end?: string;
    at?: string;
    resource?: { field: string; of: string | Readonly<Record<string, string>> };
    status?: { field: string; cases: unknown };
    backlog?: { duration: (row: unknown, key: unknown) => unknown; due?: (row: unknown, key: unknown) => unknown };
    fields?: Readonly<Record<string, unknown>>;
    keyField?: string;
    newKey?: unknown;
    rowKey?: unknown;
    templates?: readonly { key: string; name: string; group?: string; at?: unknown; duration?: unknown; values: unknown }[] | ScheduleTemplates<StructType>;
    ready?: (row: unknown, key: unknown) => unknown;
    locked?: (row: unknown, key: unknown) => unknown;
    color?: Readonly<Record<string, unknown>>;
    window?: unknown;
    backlogWindow?: unknown;
    entries?: unknown;
    source?: string;
    draw?: string;
    state?: string;
    quantity?: { field: string; unit?: string; format?: unknown };
    lane?: string;
    child?: { field: string; of: string };
    overlaps?: string;
    inspector?: unknown;
    shift?: string;
    group?: string;
    position?: string;
    activity?: string;
    hours?: (row: ExprType<EastType>, key: ExprType<EastType>) => SubtypeExprOrValue<FloatType>;
    request?: string | { field: string; of: string };
    allocations?: { field: string; of: string; lands?: string; flow?: string };
    amounts?: { field: string; split?: unknown };
    hold?: string;
    kind?: string;
    values?: unknown;
}

/** The Roster's roles, as a kind's options name them. */
const ROSTER_ROLES = ["shift", "group", "position", "activity", "hours"] as const;

/** The Allocation's roles, as a kind's options name them. */
const ALLOCATION_ROLES = ["request", "allocations", "amounts", "hold", "kind"] as const;

/** The field one of a kind's roles names, under the name of the option that names it; `undefined` for a role the kind is not given. */
type RoleField = readonly [option: string, field: string | undefined];

/** What gives a row's answer to each way its kind may be coloured (`colorsEvalOf`); `undefined` for a kind that lists none. */
type KindColors = ExprType<FunctionType<[EastType], ItemColorsType>> | undefined;

/** The ways a kind draws. */
const DRAWS: readonly string[] = ["span", "buckets", "cards", "marks"];

// ============================================================================
// Schedule.events
// ============================================================================

/**
 * Holds a function a kind's parts share, once, in the block its build runs in
 * (`$.const`): each part then calls the one held, rather than writing it again.
 */
type Once = <T extends EastType>(value: ExprType<T>) => ExprType<T>;

/**
 * A kind built in a block of its own, which holds each function its parts
 * share once ({@link Once}): a kind built for a view is a struct of functions,
 * and each of them calling the kind's reads and its item would otherwise
 * write them again.
 *
 * @param build - The kind's build, given what holds its shared functions
 * @returns The kind
 */
function heldKind<T extends EastType>(build: (once: Once) => ExprType<T>): ExprType<T> {
    return Expr.block(($) => build(<V extends EastType>(value: ExprType<V>): ExprType<V> => $.const(value) as ExprType<V>)) as ExprType<T>;
}

/**
 * Declares an event kind (see the module docs).
 *
 * @typeParam K - The record's key type
 * @typeParam R - Its row type
 * @typeParam S - The start field
 * @typeParam E - The end field
 * @typeParam F - The resource field, when the kind has one
 * @typeParam SF - The status field, when the kind has one
 * @param record - The record, `Record.bind(record), its record declaring patch: mutation.patch()`; a `Dict` of row structs
 * @param config - The kind's options: its name and icon, the fields a gesture writes, its status, backlog, form, templates, check and windows, and Plan's
 * @returns The kind, for a builder's `events`
 * @throws {Error} Naming the option: a record that is not a `Dict` of structs or is not bound with its patch mutation; a
 *   `title` that is not a String field or a function of the row returning a String; a `start` or `end` that is not a DateTime field or an Option of one, or one of each;
 *   an `at` that is not a DateTime field, or given with `start` and `end`; a `resource` field that holds no resource key, an
 *   `of` that is not a slot name for a key field, or whose cases are not the variant's; a `status` that is not a variant;
 *   `backlog` without Option times; a template key repeated, a span kind's template without a duration, or values of
 *   another type; a templates record (`Schedule.templates`) whose templates give no duration on a span kind, or give one
 *   on an instant kind (#1344); `fields` naming a field the row does not have, or hinting one it cannot; a `keyField` that is no field
 *   of the row of the record's key type, or that one of the kind's roles writes; a `newKey` that is no East function from a
 *   Set of the record's keys to one; a `rowKey` that builds another type than the record's key, reads the field `keyField`
 *   names, or is given beside `newKey`; a window over another index,
 *   a `backlogWindow` on plain times, a `window` over Option times without a `backlogWindow`, a `window` without
 *   `entries`, and `entries` that is not a paged read of the record's own entries naming its snapshot (#1199) — a window
 *   that reads no rows (`join` not true) is refused as it is read, naming `join: true`; a `slice` or a `filter`, which
 *   move to the builder's `Slice.bindRecords` (#1343);
 *   a `draw` that is not a way to draw, or draws two ends of an instant; a `state`, `quantity` or `lane` field of
 *   another type; a `review`, which is removed (#1260); an `arrival` or a `parts`, which are `request` and `allocations`
 *   now; an `overlaps` that is neither `"warn"` nor `"allow"`; an `inspector` that is not an East function `(row, update) => UIComponentType` over the row; and a Roster role (`shift`,
 *   `group`, `position`, `activity`) or an Allocation role (`request`, `allocations.field`, `allocations.lands`, `hold`, `kind`)
 *   naming a field of another type, an `allocations.of` or a `request.of` naming no slot, an `allocations.flow` that is neither
 *   `"in"` nor `"out"`, an `amounts` beside `allocations`, on an instant kind, or whose `split` is another function, an `hours` accessor returning no Float, or roles of both builders on one kind (#1367)
 * @example
 * ```tsx
 * import { DateTimeType, DictType, East, NullType, OptionType, StringType, StructType, VariantType, variant } from "@elaraai/east";
 * import { Reactive, UIComponentType } from "@elaraai/east-ui";
 * import { Record, Schedule } from "@elaraai/e3-ui";
 * import e3 from "@elaraai/e3";
 *
 * const ShiftType = StructType({
 *     title: StringType, start: DateTimeType, end: DateTimeType,
 *     person: OptionType(StringType),
 *     status: VariantType({ tentative: NullType, confirmed: NullType }),
 * });
 * const shifts = e3.record("shifts", DictType(StringType, ShiftType), {
 *     initial: new Map(),
 *     mutations: (mutation) => ({
 *         patch: mutation.patch(),
 *     }),
 * });
 *
 * // Inside a builder's Reactive body: shifts on people, their status shown.
 * const shift = Schedule.events(Record.bind(shifts), {
 *     name: "Shift", icon: "user-clock",
 *     title: "title", start: "start", end: "end",
 *     resource: { field: "person", of: "people" },
 *     status: { field: "status", cases: {
 *         tentative: { label: "Tentative", tone: variant("neutral", null), ring: true },
 *         confirmed: { label: "Confirmed", tone: variant("success", null), ring: false },
 *     } },
 * });
 * ```
 */
export function scheduleEvents<
    K extends EastType, R extends StructType, S extends ScheduleInstantField<R>, E extends ScheduleInstantField<R>,
    F extends ScheduleResourceField<R> = never, SF extends ScheduleStatusField<R> = never,
>(
    record: ScheduleRecordHandle<K, R>,
    config: ScheduleEventsConfig<K, R, S, E, F, SF>,
): ScheduleEventKind<K, R>;
/**
 * Declares an instant event kind, each event one time (`at`): a plate change,
 * a delivery (see the module docs).
 *
 * @typeParam K - The record's key type
 * @typeParam R - Its row type
 * @typeParam A - The instant's field
 * @typeParam F - The resource field, when the kind has one
 * @typeParam SF - The status field, when the kind has one
 * @param record - The record, `Record.bind(record), its record declaring patch: mutation.patch()`; a `Dict` of row structs
 * @param config - The kind's options, with `at` in place of `start` and `end`
 * @returns The kind, for a builder's `events`
 * @throws {Error} Naming the option, as the span form does
 */
export function scheduleEvents<
    K extends EastType, R extends StructType, A extends ScheduleAtField<R>,
    F extends ScheduleResourceField<R> = never, SF extends ScheduleStatusField<R> = never,
>(
    record: ScheduleRecordHandle<K, R>,
    config: ScheduleInstantEventsConfig<K, R, A, F, SF>,
): ScheduleEventKind<K, R>;
export function scheduleEvents(record: unknown, input: unknown): ScheduleEventKind<EastType, EastType> {
    return scheduleCaseEvents(record, input, undefined);
}

/**
 * One case of a variant field of an event kind's rows (#1769): the case a kind of one case of its record is held to.
 *
 * @property field - The variant field
 * @property tag - The case
 */
export interface ScheduleKindCase {
    readonly field: string;
    readonly tag: string;
}

/**
 * Declares an event kind (see {@link scheduleEvents}) — over every row of its record, or, given `kindCase`, over the
 * rows holding one case of a variant field of them (#1769, `Schedule.events.kinds`). A kind of one case reads, counts
 * in memory, draws and writes those rows alone: the rows it holds and the drafts over them — a draft by the case its
 * own row holds, so an edit changing the case moves its event to the case's kind — and of the rows a reader holds of
 * the record, which every case's kind reads, its own case's and those a draft names, never the others' (#1793); one
 * event read by its key, the rows its window keeps standing, and an event a template or a card makes, which is refused
 * where its row holds another case. Its `resource.of` may name a slot for some of a variant field's cases alone: a row
 * holding another is on no resource. Its count through a source or a day index counts every case's events, an upper
 * bound (`countExact`). A Calendar, a Roster and an Allocation take no kind of one case, nor a kind given `source`. A
 * Plan draws one from a series index's copies (#1725) as it draws any kind, where the copy holds the variant field
 * under the row's name and of its type (#1826): each stored event is held to the case by its copy's field, a draft by
 * its row's, with the same test its rows get. A copy that leaves the field out is refused, naming it. The index's
 * `value` copies the field as the row holds it (`kind: step.kind`), as it does every role's: which case it holds is the
 * value's to decide, which no build can see, and an event whose copy holds another case than its row is drawn by the
 * copy's kind and found by the row's — its inspector, a gesture on it, a draft of it. As for every kind drawn from
 * copies, the copies' index is the only series index its source lists: a source listing another beside it is refused
 * first.
 *
 * @param record - The record, `Record.bind(record)`
 * @param input - The kind's options, as `Schedule.events` takes them
 * @param kindCase - The case it is held to; `undefined`, every row
 * @returns The kind
 * @throws {Error} As `Schedule.events` does
 * @internal
 */
export function scheduleCaseEvents(record: unknown, input: unknown, kindCase: ScheduleKindCase | undefined): ScheduleEventKind<EastType, EastType> {
    const config = input as AnyConfig;
    const where = kindCase === undefined ? `Schedule.events: "${config.name}"` : `Schedule.events.kinds: "${config.name}"`;
    // A kind of one case (#1769): what holds a row to it. Each row a seam makes an event of, counts or keeps is.
    const ofCase = kindCase === undefined ? undefined
        : (row: unknown): ExprType<BooleanType> => holdsCase(row as ExprType<EastType>, kindCase.field, kindCase.tag);
    // The options #1343 moved to the builder, refused by name for an app that still passes them.
    if ("slice" in (config as object)) {
        throw new Error(`${where}: \`slice\` moves to the builder — name a source of its Slice.bindRecords after this kind's slot, ` +
            "slice={{ slice: Slice.bindRecords(key, { <slot>: { source, fields, range } }) }}, and the builder narrows the kind through it");
    }
    if ("filter" in (config as object)) {
        throw new Error(`${where}: \`filter\` is gone — narrow the kind through its builder's Slice.bindRecords, a source named after its slot, over the record's indexes`);
    }
    const handleType = Expr.type(record as Expr) as EastType;
    const read = handleType.type === "Struct" ? (handleType.fields as Record<string, EastType>)["read"] : undefined;
    if (handleType.type !== "Struct" || read === undefined || read.type !== "Function"
        || (handleType.fields as Record<string, EastType>)["binding"] === undefined) {
        throw new Error(`${where}: \`record\` is a record bound with its patch mutation — Record.bind(record), its record declaring patch: mutation.patch()`);
    }
    const recordType = read.output as EastType;
    if (recordType.type !== "Dict" || (recordType.value as EastType).type !== "Struct") {
        throw new Error(`${where}: an event kind's record holds its events by key, each a struct — a Dict of row structs, and this one holds ${typeText(recordType)}`);
    }
    const keyType = recordType.key as EastType;
    const rowType = recordType.value as StructType;
    const fields = rowType.fields as Record<string, EastType>;
    const fieldType = (prop: string, name: string): EastType => {
        const type = fields[name];
        if (type === undefined) throw new Error(`${where}: \`${prop}\` names "${name}", a field the row does not have (${Object.keys(fields).join(", ")})`);
        return type;
    };

    // The title: optional, as the Roster and the Allocation draw none (#1367); the Calendar and Plan refuse a kind without one.
    // A function of the row is reified once and called per row, as the kind's other accessors are; a field names itself.
    const titleOf = typeof config.title === "function" ? scheduleAccessor(rowType, keyType, StringType, config.title,
        (returns) => `${where}: \`title\` returns a String, the event's title — and this one returns ${returns}`) : undefined;
    const titleField = typeof config.title === "function" ? undefined : config.title;
    // A field the row does not have may be one the copy a Plan draws the kind from works out (#1725): checked as the kind
    // is built, against its rows or that copy.
    const titleCopied = titleField !== undefined && !Object.hasOwn(fields, titleField);
    if (titleField !== undefined && !titleCopied && !isTypeEqual(fields[titleField]!, StringType)) {
        throw new Error(`${where}: \`title\` names a String field — "${titleField}" holds ${typeText(fields[titleField]!)}`);
    }
    // The positions: `start` and `end`, DateTime or Float (or Options of either) alike; or an instant kind's `at`, in their place.
    const instantKind = config.at !== undefined;
    if (instantKind && (config.start !== undefined || config.end !== undefined)) {
        throw new Error(`${where}: \`at\` is an instant kind's one time, in place of \`start\` and \`end\` — give one or the other`);
    }
    if (!instantKind && (config.start === undefined || config.end === undefined)) {
        throw new Error(`${where}: an event kind runs from \`start\` to \`end\` — DateTime fields, or Options of one — or is one instant, \`at\` (or Float fields on a number axis)`);
    }
    let startField: string;
    let endField: string;
    let axis: "time" | "number";
    if (instantKind) {
        const atType = fieldType("at", config.at!);
        if (isTypeEqual(atType, DateTimeType)) {
            axis = "time";
        } else if (isTypeEqual(atType, FloatType)) {
            axis = "number";
        } else {
            throw new Error(`${where}: \`at\` names a DateTime field, an instant kind's one time — "${config.at}" holds ${typeText(atType)} (or a Float field on a number axis)`);
        }
        startField = config.at!;
        endField = config.at!;
    } else {
        startField = config.start!;
        endField = config.end!;
        const startType = fieldType("start", startField);
        const endType = fieldType("end", endField);
        const isTimeField = (t: EastType) => isTypeEqual(t, DateTimeType) || isTypeEqual(t, OptionType(DateTimeType));
        const isNumberField = (t: EastType) => isTypeEqual(t, FloatType) || isTypeEqual(t, OptionType(FloatType));
        for (const [prop, name, type] of [["start", startField, startType], ["end", endField, endType]] as const) {
            if (!isTimeField(type) && !isNumberField(type)) {
                throw new Error(`${where}: \`${prop}\` names a DateTime field, or an Option of one — "${name}" holds ${typeText(type)} (or a Float field, or an Option of one, on a number axis)`);
            }
        }
        if (!isTypeEqual(startType, endType)) {
            if (isTimeField(startType) && isTimeField(endType)) {
                throw new Error(`${where}: \`start\` and \`end\` are both DateTime fields, or both Options of one — "${startField}" holds ${typeText(startType)} and "${endField}" ${typeText(endType)}`);
            }
            if (isNumberField(startType) && isNumberField(endType)) {
                throw new Error(`${where}: \`start\` and \`end\` are both Float fields, or both Options of one — "${startField}" holds ${typeText(startType)} and "${endField}" ${typeText(endType)}`);
            }
            throw new Error(`${where}: \`start\` and \`end\` must hold the same type (both DateTime, both Option of DateTime, both Float, or both Option of Float) — "${startField}" holds ${typeText(startType)} and "${endField}" ${typeText(endType)}`);
        }
        axis = isTimeField(startType) ? "time" : "number";
    }
    const coordType: DateTimeType | FloatType = axis === "time" ? DateTimeType : FloatType;
    const isNumberAxis = axis === "number";
    const optional = optionOf(fields[startField]!) !== undefined;
    if (config.backlog !== undefined && !optional) {
        if (isNumberAxis) {
            throw new Error(instantKind
                ? `${where}: \`backlog\` is a kind's rows with no position, and an instant kind's \`at\` is a plain Float field — it has none`
                : `${where}: \`backlog\` is a kind's rows with no position, and its bounds are plain Float fields — make \`start\` and \`end\` Options for a backlog`);
        }
        throw new Error(instantKind
            ? `${where}: \`backlog\` is a kind's rows with no time, and an instant kind's \`at\` is a plain DateTime field — it has none`
            : `${where}: \`backlog\` is a kind's rows with no time, and its times are plain DateTime fields — make \`start\` and \`end\` Options for a backlog`);
    }

    // The resource: a key of one kind, or a case per kind (`fields.ts`), of any type a Dict may be keyed by (#1549, #1979).
    const resource: KeyField | undefined = config.resource === undefined ? undefined : (() => {
        const { field, of } = config.resource!;
        const type = fieldType("resource.field", field);
        // A kind of one case lands on the resources of some of the field's cases alone (#1769): a press's runs, a crew's shifts.
        return checkKeyField(field, type, of, { where, prop: "resource", noun: "resource" }, kindCase !== undefined);
    })();
    const takes = resource === undefined ? [] : keyFieldSlots(resource);
    // Plan's: the row beneath its resource an event is on (#1541, U1) — a key of a resources series among the resource's
    // children, which the Plan holds the field to, knowing the series.
    const child = config.child === undefined ? undefined : (() => {
        const given = config.child as { field?: unknown; of?: unknown };
        if (typeof given.field !== "string" || typeof given.of !== "string") {
            throw new Error(`${where}: \`child\` is { field, of } — the field holding the key of a row beneath the event's resource, and the resources series those rows are of, by its key`);
        }
        if (resource === undefined) throw new Error(`${where}: \`child\` is a row beneath the event's resource — give \`resource\` too`);
        if (given.field === resource.field) {
            throw new Error(`${where}: \`child.field\` and \`resource.field\` both name "${given.field}" — the row beneath a resource has a key of its own`);
        }
        const type = fieldType("child.field", given.field);
        const inner = optionOf(type) ?? type;
        if (!isImmutableType(inner)) {
            throw new Error(`${where}: \`child.field\` names a field holding a child row's key — of a type a Dict may be keyed by, or an Option of one — and "${given.field}" holds ${typeText(type)}`);
        }
        return { field: given.field, of: given.of, type: inner, optional: optionOf(type) !== undefined };
    })();

    // The status: a variant, a Status per case.
    let statusCases: string[] | undefined;
    let statusTable: ExprType<EastType> | undefined;
    if (config.status !== undefined) {
        const type = fieldType("status.field", config.status.field);
        if (type.type !== "Variant" || optionOf(type) !== undefined) {
            throw new Error(`${where}: \`status.field\` names a variant field every event holds, a Status per case — "${config.status.field}" holds ${typeText(type)}`);
        }
        statusCases = Object.keys(type.cases as Record<string, EastType>);
        statusTable = East.value(config.status.cases as SubtypeExprOrValue<EastType>, ScheduleStatusCasesFor(type as VariantType)) as ExprType<EastType>;
    }

    // Plan's: how the kind draws, its roles' fields, and whether its overlaps are a conflict.
    const draw = config.draw ?? (instantKind ? "marks" : "span");
    if (!DRAWS.includes(draw)) {
        throw new Error(`${where}: \`draw\` is "span", "buckets", "cards" or "marks" — and it is "${draw}"`);
    }
    if (instantKind && (draw === "span" || draw === "cards")) {
        throw new Error(`${where}: \`draw: "${draw}"\` draws an event from its start to its end, and an instant kind (\`at\`) has one time — draw it as "buckets" or "marks"`);
    }
    const overlaps = config.overlaps ?? "warn";
    if (overlaps !== "warn" && overlaps !== "allow") {
        throw new Error(`${where}: \`overlaps\` is "warn" or "allow" — and it is "${overlaps}"`);
    }
    const role = (prop: string, name: string | undefined, type: EastType, what: string): string | undefined => {
        if (name === undefined) return undefined;
        const held = fieldType(prop, name);
        if (!isTypeEqual(held, type)) throw new Error(`${where}: \`${prop}\` names ${what} — "${name}" holds ${typeText(held)}`);
        return name;
    };
    const stateField = role("state", config.state, EventStateType, "an EventStateType field, the lifecycle an event wears");
    const quantityField = role("quantity.field", config.quantity === undefined ? undefined : config.quantity.field, FloatType, "a Float field, the quantity a bar prints");
    // The lane: a String field, or a variant whose cases hold no value, a lane a case (#1541, U1).
    const laneField = config.lane;
    const laneCases = laneField === undefined ? undefined : (() => {
        const held = fieldType("lane", laneField);
        if (isTypeEqual(held, StringType)) return undefined;
        const cases = held.type === "Variant" && optionOf(held) === undefined ? Object.entries(held.cases as Record<string, EastType>) : undefined;
        if (cases === undefined || cases.some(([, holds]) => holds.type !== "Null")) {
            throw new Error(`${where}: \`lane\` names a String field, or a variant whose cases hold no value, the lane a tile sits in — "${laneField}" holds ${typeText(held)}`);
        }
        return cases.map(([name]) => name);
    })();
    // The builders' roles (#1367, `Builder Interfaces Spec.md` §4.1), each a field of the row, checked as Plan's are. A
    // kind is the Roster's duties or the Allocation's bookings, never both.
    const given = (roles: readonly string[]) => roles.filter((r) => (config as unknown as Readonly<Record<string, unknown>>)[r] !== undefined);
    const rosterGiven = given(ROSTER_ROLES);
    const allocationGiven = given(ALLOCATION_ROLES);
    if (rosterGiven.length > 0 && allocationGiven.length > 0) {
        throw new Error(`${where}: holds roles of both the Roster (${rosterGiven.join(", ")}) and the Allocation (${allocationGiven.join(", ")}) — ` +
            "a kind is the Roster's duties or the Allocation's bookings: give it one builder's roles");
    }
    const shiftField = role("shift", config.shift, StringType, "a String field");
    // A duty's group (#1548): a String field, or an Option of one, whose `none` is a duty in no group yet.
    const groupOptional = config.group !== undefined && isTypeEqual(fieldType("group", config.group), OptionType(StringType));
    const groupField = role("group", config.group, groupOptional ? OptionType(StringType) : StringType, "a String field, or an Option of a String field");
    const positionField = role("position", config.position, StringType, "a String field");
    const activityField = role("activity", config.activity, OptionType(StringType), "an Option of a String field");
    // The request's field alone, or beside the `requests` slot it is a key of.
    const requestRole = typeof config.request === "object" ? config.request : undefined;
    const requestField = requestRole === undefined
        ? role("request", config.request as string | undefined, OptionType(StringType), "an Option of a String field")
        : role("request.field", requestRole.field, OptionType(StringType), "an Option of a String field");
    if (requestRole !== undefined && (typeof requestRole.of !== "string" || requestRole.of === "")) {
        throw new Error(`${where}: \`request.of\` names the \`requests\` slot its requests are of — request: { field, of }`);
    }
    const allocationsField = role("allocations.field", config.allocations === undefined ? undefined : config.allocations.field, DictType(StringType, FloatType),
        "a Dict of String to Float field");
    if (config.allocations !== undefined && (typeof config.allocations.of !== "string" || config.allocations.of === "")) {
        throw new Error(`${where}: \`allocations.of\` names the resource slot its keys are of — the builder's resources a booking is allocated to (of: "kilns")`);
    }
    const landsField = role("allocations.lands", config.allocations?.lands, DictType(StringType, DateTimeType), "a Dict of String to DateTime field");
    const flow = config.allocations?.flow ?? "in";
    if (flow !== "in" && flow !== "out") {
        throw new Error(`${where}: \`allocations.flow\` is "in", an allocation landing on its resource, or "out", one drawn from it — and it is "${flow}"`);
    }
    // How much of a booking is in each bin (`amounts`), in place of its allocations: its lane is its one resource.
    const amountsField = role("amounts.field", config.amounts === undefined ? undefined : config.amounts.field, DictType(DateTimeType, FloatType), "a Dict of DateTime to Float field");
    if (config.amounts !== undefined && config.allocations !== undefined) {
        throw new Error(`${where}: \`amounts\` is how much of a booking is in each bin of its one resource, in place of \`allocations\` — give one or the other`);
    }
    if (config.amounts !== undefined && instantKind) {
        throw new Error(`${where}: \`amounts\` holds an amount for each bin from a booking's \`start\` to its \`end\` — give them in place of \`at\``);
    }
    const splitFn = config.amounts?.split === undefined ? undefined : (() => {
        const fn = East.value(config.amounts.split as SubtypeExprOrValue<ScheduleSplitType>) as ExprType<EastType>;
        const type = Expr.type(fn as unknown as Expr) as EastType;
        if (!isTypeEqual(type, ScheduleSplitType)) {
            throw new Error(`${where}: \`amounts.split\` is an East function from a quantity and each bin's start to how much is in each — ` +
                `East.function([FloatType, ArrayType(DateTimeType)], DictType(DateTimeType, FloatType), …) — and this one is ${typeText(type)}`);
        }
        return fn as unknown as ExprType<ScheduleSplitType>;
    })();
    const holdField = role("hold", config.hold, TimeStepType, "a TimeStep field");
    const kindField = role("kind", config.kind, OptionType(StringType), "an Option of a String field");
    // The fields the kind's roles name, each under its option's name, said once: every check of a role's field reads
    // these, so a role named here is held to all of them. A drop places an event's times and its resource; the Roster
    // writes a duty's roles beside those, and the Allocation a booking's — its quantity Plan's too.
    const timeRoles: readonly RoleField[] = instantKind ? [["at", startField]] : [["start", startField], ["end", endField]];
    const placedRoles: readonly RoleField[] = [...timeRoles, ["resource.field", resource?.field]];
    const rosterRoles: readonly RoleField[] = [...placedRoles, ["shift", shiftField], ["group", groupField], ["position", positionField], ["activity", activityField]];
    const allocationRoles: readonly RoleField[] = [...placedRoles, ["request", requestField], ["quantity.field", quantityField], ["allocations.field", allocationsField],
        ["allocations.lands", landsField], ["amounts.field", amountsField], ["hold", holdField], ["kind", kindField]];
    // Every role's field: the two builders' — what a drop places in each of them — and the Calendar's and Plan's own.
    const roleFields: readonly RoleField[] = [["title", titleField], ...rosterRoles, ...allocationRoles, ["status.field", config.status?.field],
        ["state", stateField], ["lane", laneField], ["child.field", child?.field]];
    // The fields none of the Allocation's roles maps (#1371): what a request's values give a new booking (B13) — every
    // field but its time, its lane and its roles' fields — which the Allocation reads at build, and `buildAllocation` writes.
    const allocationMapped = new Set(allocationRoles.flatMap(([, field]) => field ?? []));
    const allocationValues = StructType(Object.entries(fields).filter(([name]) => !allocationMapped.has(name)));
    // The hours a duty counts, reified once and called per row.
    const hoursOf = config.hours === undefined ? undefined : scheduleAccessor(rowType, keyType, FloatType, config.hours,
        (returns) => `${where}: \`hours\` returns a Float, the hours a duty counts — and this one returns ${returns}`);
    // The app's own lock on an event (#1541, U9), reified once and called per row: by every view's item, and by the
    // check every builder's recorder asks. Accepts `Option<String>` (reason) or `Boolean`.
    const sources = recordSourcesOf(record);
    const externalSources = recordExternalSourcesOf(record);
    const solutionSource = resolvedSolutionSource(DictType(keyType, rowType), sources)?.name;
    const lockedOf = config.locked === undefined ? undefined : normalizeLockedAccessor(rowType, keyType, where, config.locked);
    const rowLockedEval = lockedEvalOf(keyType, rowType, externalSources, lockedOf);
    // The removed verdict, named (#1260) — a plain JS caller would otherwise lose it silently.
    if ("review" in (config as object)) {
        throw new Error(`${where}: \`review\` is removed (#1260) — a Plan approves and rejects nothing: its changes are drafts of its session, saved together`);
    }
    // The Allocation's options under their old names, each with what replaces it.
    if ("arrival" in (config as object)) {
        throw new Error(`${where}: \`arrival\` is \`request\` now — the field naming the request a booking books, a key of the Allocation's \`requests\``);
    }
    if ("parts" in (config as object)) {
        throw new Error(`${where}: \`parts\` is \`allocations\` now — allocations: { field, of }, a booking's quantity on each resource and the slot of those resources`);
    }
    // The kind's own inspector, checked against the row now and carried over bytes.
    const inspector = config.inspector === undefined ? undefined : rowInspector(config.inspector, rowType,
        `${where}: \`inspector\` is the kind's own inspector for one event — an East.function over the event's row and its writer: ` +
        "East.function([RowType, FunctionType([RowType], NullType)], UIComponentType, ($, row, update) => …), RowType the record's row");

    // The templates: unique keys, a span kind's duration, and values of the row less what a drop places.
    const placed = new Set(placedRoles.flatMap(([, field]) => field ?? []));
    const valuesType = StructType(Object.entries(fields).filter(([name]) => !placed.has(name)));
    const boundTemplates = config.templates !== undefined && SCHEDULE_TEMPLATES in config.templates
        ? checkedTemplates(config.templates, valuesType, where) : undefined;
    // A templates record's events run as long as each says, or — an instant kind's — are one position (#1344).
    if (config.templates !== undefined && SCHEDULE_TEMPLATES in config.templates) {
        if (!instantKind && !config.templates.timed) {
            throw new Error(`${where}: its templates give each event's \`duration\` — Schedule.templates(rows, { …, duration: (row) => ${isNumberAxis ? "…" : 'variant("hours", …)'} }), how long the event a template creates runs`);
        }
        if (instantKind && config.templates.timed) {
            throw new Error(isNumberAxis
                ? `${where}: an instant kind's events are one position, and its templates give a \`duration\` — leave it out of Schedule.templates`
                : `${where}: an instant kind's events are one time, and its templates give a \`duration\` — leave it out of Schedule.templates`);
        }
        if (isNumberAxis && config.templates.startsAt) {
            throw new Error(`${where}: its templates give \`at\` (a clock time of day), which is only for time-axis kinds — leave \`at\` out for "${startField}"`);
        }
        if (isNumberAxis && !instantKind && config.templates.durationKind === "time") {
            throw new Error(`${where}: its templates give a time duration on a number-axis kind ("${startField}") — give a Float or variant("units", …)`);
        }
        if (!isNumberAxis && !instantKind && config.templates.durationKind === "number") {
            throw new Error(`${where}: its templates give a numeric duration on a time-axis kind ("${startField}") — give a time duration such as variant("hours", …)`);
        }
    }
    // The builder's source whose shown keys filter the templates: the one a templates list names (#1343).
    const templatesSource = config.templates !== undefined && SCHEDULE_TEMPLATES in config.templates ? config.templates.source : undefined;
    const templates = config.templates !== undefined && !(SCHEDULE_TEMPLATES in config.templates) ? config.templates : [];
    const seen = new Set<string>();
    const codeTemplateDuration = (t: { key: string; duration?: unknown }): ExprType<ScheduleDurationType> => {
        const d = t.duration;
        if (d === undefined) {
            return East.value(isNumberAxis ? variant("units", 0.0) : variant("minutes", 0), ScheduleDurationType);
        }
        if (isNumberAxis) {
            if (typeof d === "number") return East.value(variant("units", d), ScheduleDurationType);
            if (d instanceof Expr) {
                const dt = Expr.type(d) as EastType;
                if (isTypeEqual(dt, FloatType)) return East.value(variant("units", d as ExprType<FloatType>), ScheduleDurationType);
                if (dt.type === "Variant" && isSubtype(dt, ScheduleDurationType) && "units" in dt.cases) {
                    return East.value(d as SubtypeExprOrValue<ScheduleDurationType>, ScheduleDurationType);
                }
                throw new Error(`${where}: template "${t.key}" gives a time duration (${typeText(dt)}) on a number-axis kind ("${startField}") — give a Float or variant("units", …)`);
            }
            if (isVariant(d) && d.type === "units") {
                return East.value(d as SubtypeExprOrValue<ScheduleDurationType>, ScheduleDurationType);
            }
            throw new Error(`${where}: template "${t.key}" gives a time duration on a number-axis kind ("${startField}") — give a number (Float) or variant("units", …)`);
        }
        if (typeof d === "number") {
            throw new Error(`${where}: template "${t.key}" gives a numeric duration on a time-axis kind ("${startField}") — give a time duration such as variant("hours", …)`);
        }
        if (d instanceof Expr) {
            const dt = Expr.type(d) as EastType;
            const unitsOnly = dt.type === "Variant" && Object.keys(dt.cases).length === 1 && "units" in dt.cases;
            if (isTypeEqual(dt, FloatType) || unitsOnly) {
                throw new Error(`${where}: template "${t.key}" gives a numeric duration on a time-axis kind ("${startField}") — give a time duration such as variant("hours", …)`);
            }
        } else if (isVariant(d) && d.type === "units") {
            throw new Error(`${where}: template "${t.key}" gives a numeric duration on a time-axis kind ("${startField}") — give a time duration such as variant("hours", …)`);
        }
        return East.value(d as SubtypeExprOrValue<ScheduleDurationType>, ScheduleDurationType);
    };
    const templateDurations = new Map<string, ExprType<ScheduleDurationType>>();
    for (const t of templates) {
        if (seen.has(t.key)) throw new Error(`${where}: template "${t.key}" is declared twice — a template's key is unique within its kind`);
        seen.add(t.key);
        if (!instantKind && t.duration === undefined) {
            throw new Error(`${where}: template "${t.key}" gives its \`duration\` — how long the event it creates runs`);
        }
        if (instantKind && t.duration !== undefined) {
            throw new Error(isNumberAxis
                ? `${where}: template "${t.key}" gives a \`duration\`, and an instant kind's events are one position — leave it out`
                : `${where}: template "${t.key}" gives a \`duration\`, and an instant kind's events are one time — leave it out`);
        }
        if (isNumberAxis && t.at !== undefined) {
            throw new Error(`${where}: template "${t.key}" gives \`at\` (a clock time of day), which is only for time-axis kinds — leave \`at\` out for "${startField}"`);
        }
        templateDurations.set(t.key, codeTemplateDuration(t));
    }

    // The windows (#1199): the days in view through a day index, the backlog through a backlog index (time-axis only).
    if (isNumberAxis && (config.window !== undefined || config.backlogWindow !== undefined)) {
        throw new Error(`${where}: \`window\` and \`backlogWindow\` read through calendar day indexes (Schedule.days / Schedule.unscheduled), ` +
            `which are time-only — on a number axis ("${startField}"), read the record whole or narrow it through a Plan's Slice.bindRecords source with an index on "${startField}"`);
    }
    const dayWindow = config.window === undefined ? undefined
        : checkIndexWindow(config.window, "window", keyType, rowType, DateTimeType, where);
    let backlogWindow: ExprType<EastType> | undefined;
    if (config.backlogWindow !== undefined) {
        if (!optional) throw new Error(`${where}: \`backlogWindow\` reads the backlog, and a kind whose times are plain DateTime fields has none`);
        backlogWindow = checkIndexWindow(config.backlogWindow, "backlogWindow", keyType, rowType, OptionType(DateTimeType), where);
    }
    // A kind read through its day index never reads its record whole, its backlog included.
    if (dayWindow !== undefined && optional && backlogWindow === undefined) {
        throw new Error(`${where}: \`window\` reads the days in view through a day index, so the record is never read whole — ` +
            "and this kind's times are Options, so it has a backlog: read it through `backlogWindow` beside it, " +
            "Data.bindPaged(record, { index, join: true }) over an index keyed by Schedule.unscheduled");
    }
    // Nor one event: it is read by its key through the record's own entries.
    let entries: ExprType<EastType> | undefined;
    if (config.entries !== undefined) {
        entries = checkEntries(config.entries, keyType, rowType, `${where}: \`entries\``);
    } else if (dayWindow !== undefined) {
        throw new Error(`${where}: an indexed kind reads only the window — and one event, the inspector's ` +
            "or its editing's, is read by its key: give `entries` beside it, Data.bindPaged(record), the record's own entries");
    }

    // The record's session (`session.ts`): its reads, whole and by key, and its Save, one patch commit through the
    // record's patch door, its entries checked against what the drafts began from — declared now, so a record bound
    // without its patch door is refused where its kind is.
    // Where its rows hold their own key in a field, the builder keeps an event's key there: none of the kind's roles
    // writes that field, and the form shows it read only.
    const keyField = config.keyField;
    if (keyField !== undefined) {
        const writes = roleFields.find(([, field]) => field === keyField);
        if (writes !== undefined) {
            throw new Error(`${where}: \`keyField\` names "${keyField}", which \`${writes[0]}\` writes — an event's key is kept in its key field by the builder, and nothing else writes it`);
        }
    }
    const session = scheduleRecordSession(record, keyType, rowType, entries, keyField === undefined ? undefined : { field: keyField, where });
    const { readAll, byKey, idOf, keyOf } = session;
    // A new event's key by the app's own rule, where it gives one: over the keys' text, as every builder carries it.
    // Or built from its row, the event moving with it: one of the two, or neither.
    checkOneKeyRule(where, config);
    const newKey = config.newKey === undefined ? undefined : newKeyOf(keyType, where, config.newKey);
    const keyBuilt = keyBuilderOf(keyType, rowType, where, "an event", config.rowKey, keyField);

    // The inspector's form: the fields a gesture does not write, in the hints' order. A builder over the app's own
    // records draws its roles in its own sections, so its form leaves out the fields they name too — each a field of the
    // row: a title only a copy holds is none of its fields (#1725). A kind of one case (#1769) omits its fixed
    // discriminator selector and every sibling case, surfacing only the active case's own fields directly in the form.
    const forCase = <S extends { readonly path: readonly string[] }>(items: S[]): S[] => kindCase === undefined ? items
        : items.filter((item) => item.path[0] !== kindCase.field || (item.path.length > 1 && item.path[1] === kindCase.tag));
    const formOver = (omitted: readonly (string | undefined)[]) => forCase(Fields.specs(rowType, keyFieldHints(config.fields ?? {}, keyField) as never,
        [...new Set(omitted.filter((name): name is string => name !== undefined && Object.hasOwn(fields, name)))] as never));
    const formSpecs = formOver([titleField, ...placed, config.status?.field]);

    // ── The East the seams share ─────────────────────────────────────────
    const draftType = EditingDraftFieldType(rowType);
    const EntryRowType = StructType({ id: StringType, key: keyType, row: rowType });
    /** An entry of a held value or a drafted row, made in the block it is pushed in. */
    type EntryOf = (id: ExprType<StringType>, key: ExprType<EastType>, value: ExprType<EastType>) => ExprType<EastType>;
    /**
     * Every value held by key — the record's rows, a window's of them, what a reader's cells hold — with the drafts in
     * place, then the drafted entries it does not hold: a draft moved into a window shows, and one moved out of it leaves
     * by its times. `fromHeld` makes an entry of a value held and `fromDraft` one of a drafted row: a draft deleted leaves
     * none, and one the session cannot read leaves the value held. A kind of one case (#1769) makes entries of the rows
     * holding its case alone — a draft by its own row's case, so one changing the case leaves this kind for the case's.
     * A value held is tested by what `drawnOf` gives of it, which holds the case's field: the value itself where it is a
     * row, or the copy a series index holds of the event (#1826).
     */
    const inPlaceOf = (heldType: EastType, entryType: StructType, fromHeld: EntryOf, fromDraft: EntryOf, narrowed: boolean,
        drawnOf: (value: ExprType<EastType>) => ExprType<EastType> = (value) => value) =>
        East.function([DictType(keyType, heldType), ScheduleDraftsType], ArrayType(entryType), ($, held, drafts) => {
            const idText = $.const(idOf);
            const parse = $.const(keyOf);
            const out = $.let([], ArrayType(entryType));
            $.for(held, ($2, value, key) => {
                const id = $2.const(idText(key));
                $2.if(drafts.has(id), ($3) => {
                    $3.match(drafts.get(id).decodeBeast(draftType, "v2"), {
                        value: ($4, row) => {
                            if (ofCase === undefined) $4(out.pushLast(fromDraft(id, key, row as ExprType<EastType>) as never));
                            else $4.if(ofCase(row), ($5) => { $5(out.pushLast(fromDraft(id, key, row as ExprType<EastType>) as never)); });
                        },
                        invalid: ($4) => {
                            if (ofCase === undefined) $4(out.pushLast(fromHeld(id, key, value as ExprType<EastType>) as never));
                            else $4.if(ofCase(drawnOf(value as ExprType<EastType>)), ($5) => { $5(out.pushLast(fromHeld(id, key, value as ExprType<EastType>) as never)); });
                        },
                    });
                }).else(($3) => {
                    if (ofCase === undefined) $3(out.pushLast(fromHeld(id, key, value as ExprType<EastType>) as never));
                    else $3.if(ofCase(drawnOf(value as ExprType<EastType>)), ($4) => { $4(out.pushLast(fromHeld(id, key, value as ExprType<EastType>) as never)); });
                });
            });
            $.for(drafts, ($2, bytes, id, label) => {
                const key = $2.const(parse(id));
                $2.if(held.has(key as never).not(), ($3) => {
                    // Existing drafts outside an indexed result stay in the session,
                    // but do not leak back into a different narrowing. New entries
                    // remain an explicit unsaved layer until their first Save.
                    if (narrowed && byKey !== undefined) {
                        const find = $3.const(byKey);
                        $3.if(find(id).hasTag("absent").not(), $4 => { $4.continue(label); });
                    }
                    $3.match(bytes.decodeBeast(draftType, "v2"), {
                        value: ($4, row) => {
                            if (ofCase === undefined) $4(out.pushLast(fromDraft(id, key as ExprType<EastType>, row as ExprType<EastType>) as never));
                            else $4.if(ofCase(row), ($5) => { $5(out.pushLast(fromDraft(id, key as ExprType<EastType>, row as ExprType<EastType>) as never)); });
                        },
                    });
                });
            });
            return out;
        });
    // A row's entry, as it is.
    const rowEntry: EntryOf = (id, key, row) => East.value({ id, key, row } as never, EntryRowType) as unknown as ExprType<EastType>;
    // Every entry held — the record's, or a window's of it — with the drafts in place. Erased as the record's own read
    // is, so the record whole and a window of it are one type.
    const HeldType: DictType<EastType, EastType> = DictType(keyType, rowType as EastType);
    const withDraftsFor = (narrowed: boolean) => inPlaceOf(rowType, EntryRowType, rowEntry, rowEntry, narrowed);
    // An instant field as an Option of `coordType`: a plain field always holds `some`.
    const coordOptionType = isNumberAxis ? OptionType(FloatType) : OptionType(DateTimeType);
    const instant = (row: unknown, name: string): ExprType<OptionType<DateTimeType | FloatType>> => (optional
        ? fieldOf(row, name)
        : isNumberAxis
            ? East.value(some(fieldOf(row, name) as unknown as ExprType<FloatType>), OptionType(FloatType))
            : East.value(some(fieldOf(row, name) as unknown as ExprType<DateTimeType>), OptionType(DateTimeType))) as unknown as ExprType<OptionType<DateTimeType | FloatType>>;
    // A coordinate as its field holds it: an Option field holds `some`.
    const placedAt = (t: ExprType<DateTimeType | FloatType>): ExprType<EastType> => (optional
        ? isNumberAxis
            ? East.value(some(t as ExprType<FloatType>), OptionType(FloatType))
            : East.value(some(t as ExprType<DateTimeType>), OptionType(DateTimeType))
        : t) as ExprType<EastType>;
    // Wrap a coordinate value into `ScheduleInstantType`.
    const toScheduleInstant = (t: ExprType<DateTimeType | FloatType>): ExprType<ScheduleInstantType> => (isNumberAxis
        ? East.value(variant("number", t as ExprType<FloatType>), ScheduleInstantType)
        : East.value(variant("time", t as ExprType<DateTimeType>), ScheduleInstantType));
    // Match a pair of `ScheduleInstantType` window bounds into `coordType` and run `onCoords`.
    const withCoordPair = <O extends EastType>(
        $: BlockBuilder<O>, fromInstant: ExprType<ScheduleInstantType>, toInstant: ExprType<ScheduleInstantType>,
        onCoords: ($b: BlockBuilder<O>, from: ExprType<DateTimeType | FloatType>, to: ExprType<DateTimeType | FloatType>) => void,
    ): void => {
        if (isNumberAxis) {
            $.match(fromInstant, {
                number: ($2, from) => {
                    $2.match(toInstant, {
                        number: ($3, to) => { onCoords($3 as unknown as BlockBuilder<O>, from, to); },
                    });
                },
            });
        } else {
            $.match(fromInstant, {
                time: ($2, from) => {
                    $2.match(toInstant, {
                        time: ($3, to) => { onCoords($3 as unknown as BlockBuilder<O>, from, to); },
                    });
                },
            });
        }
    };
    // Match an item's `ScheduleInstantType` start/end pair and check overlap against `[from, to)` in `coordType`.
    const ifOverlaps = <O extends EastType>(
        $: BlockBuilder<O>,
        sInstant: ExprType<ScheduleInstantType>,
        eInstant: ExprType<ScheduleInstantType>,
        from: ExprType<DateTimeType | FloatType>,
        to: ExprType<DateTimeType | FloatType>,
        onHit: ($b: BlockBuilder<O>) => void,
    ): void => {
        withCoordPair($, sInstant, eInstant, ($2, s, e) => {
            $2.if(East.less(s as ExprType<FloatType>, to as ExprType<FloatType>)
                .and(() => East.greater(e as ExprType<FloatType>, from as ExprType<FloatType>)
                    .or(() => East.greaterEqual(s as ExprType<FloatType>, from as ExprType<FloatType>))), ($3) => {
                onHit($3 as unknown as BlockBuilder<O>);
            });
        });
    };
    // How many of the record's stored events overlap [from, to), its record read whole, counted in memory (#1039): by the
    // views' rule, an optional missing end an instant at its start, as the views place it — a kind of one case's (#1769)
    // its case's alone.
    const countWhole = East.function([coordType, coordType], OptionType(IntegerType), ($, from, to) => {
        const all = $.const(readAll());
        const n = $.let(0n, IntegerType);
        $.for(all, ($2, row, _key, label) => {
            if (ofCase !== undefined) $2.if(ofCase(row).not(), ($3) => { $3.continue(label); });
            const start = $2.const(instant(row, startField));
            const end = $2.const(instant(row, endField).match({
                none: () => start,
                some: (_$3, e) => East.value(some(e) as never, coordOptionType),
            }));
            $2.match(start, {
                some: ($3, s) => {
                    $3.match(end, {
                        some: ($4, e) => {
                            $4.if(East.less(s as ExprType<FloatType>, to as ExprType<FloatType>)
                                .and(() => East.greater(e as ExprType<FloatType>, from as ExprType<FloatType>)
                                    .or(() => East.greaterEqual(s as ExprType<FloatType>, from as ExprType<FloatType>))), ($5) => {
                                $5.assign(n, n.add(1n));
                            });
                        },
                    });
                },
            });
        });
        return East.value(some(n), OptionType(IntegerType));
    }) as unknown as ExprType<FunctionType<[DateTimeType | FloatType, DateTimeType | FloatType], OptionType<IntegerType>>>;
    // A duration in minutes — a month counts 30 days; numeric units carry 0 minutes.
    const minutesOf = East.function([ScheduleDurationType], IntegerType, (_$, step) => East.Float.roundHalf(step.match({
        minutes: (_$2, n) => n,
        hours: (_$2, n) => n.multiply(60),
        days: (_$2, n) => n.multiply(1_440),
        weeks: (_$2, n) => n.multiply(10_080),
        months: (_$2, n) => n.multiply(43_200),
        units: (_$2) => East.value(0.0, FloatType),
    }) as ExprType<FloatType>));
    // A numeric duration in axis units; time steps carry 0 units.
    const unitsOf = East.function([ScheduleDurationType], FloatType, (_$, step) => step.match({
        units: (_$2, n) => n,
    }, () => East.value(0.0, FloatType)));
    const duration = config.backlog === undefined ? undefined : (() => {
        const raw = East.function([rowType, keyType], undefined, (_$, row, key) => {
            const d = config.backlog!.duration(row, key);
            return typeof d === "number" ? East.value(d, FloatType) : East.value(d as SubtypeExprOrValue<EastType>);
        });
        const outType = (Expr.type(raw as unknown as Expr) as FunctionType).output as EastType;
        if (isNumberAxis) {
            if (isTypeEqual(outType, FloatType)) {
                const rawFloat = raw as unknown as ExprType<FunctionType<[StructType, EastType], FloatType>>;
                return East.function([rowType, keyType], ScheduleDurationType, ($, row, key) => {
                    const get = $.const(rawFloat);
                    return East.value(variant("units", get(row as never, key as never)), ScheduleDurationType);
                });
            }
            if (outType.type === "Variant" && isSubtype(outType, ScheduleDurationType) && "units" in outType.cases) {
                if (isTypeEqual(outType, ScheduleDurationType)) {
                    return raw as unknown as ExprType<FunctionType<[StructType, EastType], ScheduleDurationType>>;
                }
                const rawNarrow = raw as unknown as ExprType<FunctionType<[StructType, EastType], EastType>>;
                return East.function([rowType, keyType], ScheduleDurationType, ($, row, key) => {
                    const get = $.const(rawNarrow);
                    const value = $.const(get(row as never, key as never));
                    return widenDuration(value, outType);
                });
            }
            throw new Error(`${where}: \`backlog.duration\` returns ${typeText(outType)} on a number-axis kind ("${startField}") — return a Float or variant("units", …)`);
        }
        const unitsOnly = outType.type === "Variant" && Object.keys(outType.cases).length === 1 && "units" in outType.cases;
        if (isTypeEqual(outType, FloatType) || unitsOnly) {
            throw new Error(`${where}: \`backlog.duration\` returns a numeric duration on a time-axis kind ("${startField}") — return a time duration such as variant("hours", …)`);
        }
        if (!(outType.type === "Variant" && isSubtype(outType, ScheduleDurationType))) {
            throw new Error(`${where}: \`backlog.duration\` returns ${typeText(outType)} — return a time duration such as variant("hours", …)`);
        }
        if (isTypeEqual(outType, ScheduleDurationType)) {
            return raw as unknown as ExprType<FunctionType<[StructType, EastType], ScheduleDurationType>>;
        }
        const rawNarrow = raw as unknown as ExprType<FunctionType<[StructType, EastType], EastType>>;
        return East.function([rowType, keyType], ScheduleDurationType, ($, row, key) => {
            const get = $.const(rawNarrow);
            const value = $.const(get(row as never, key as never));
            return widenDuration(value, outType);
        });
    })();
    const dueOf = config.backlog?.due === undefined ? undefined
        : East.function([rowType, keyType], OptionType(DateTimeType), (_$, row, key) => config.backlog!.due!(row, key) as SubtypeExprOrValue<OptionType<DateTimeType>>);
    // The resource a row is on (`fields.ts`).
    const RefOption = OptionType(ScheduleResourceRefType);
    const refOf = keyFieldRef(resource, rowType);
    // The value a resource field takes for a placement's resource; `none` where the kind refuses it: a resource of a
    // kind it does not take, or none for a field that must hold one.
    const resourceValue = resource === undefined ? undefined : keyFieldValue(resource, fields[resource.field]!);
    // A row of the record's type, field by field: its bounds and resource from a placement, the rest from `source`.
    // An instant kind's `at` is its start.
    const rowWith = (source: unknown, start: ExprType<DateTimeType | FloatType>, end: ExprType<DateTimeType | FloatType>, resourceField: ExprType<EastType> | undefined): ExprType<EastType> =>
        East.value(Object.fromEntries(Object.keys(fields).map((f) => [f,
            f === startField ? placedAt(start)
                : f === endField ? placedAt(end)
                    : resource !== undefined && f === resource.field && resourceField !== undefined ? resourceField
                        : fieldOf(source, f)])) as never, rowType) as ExprType<EastType>;
    // The entry with its bounds and resource placed; `none` where the kind refuses the resource.
    const placeIn = East.function([rowType, coordType, coordType, RefOption], OptionType(rowType), ($, row, start, end, ref) => {
        const result = $.let(East.value(none, OptionType(rowType)), OptionType(rowType));
        if (resourceValue === undefined) {
            // A kind on no resource takes a placement on none.
            $.if(ref.hasTag("none"), ($2) => { $2.assign(result, East.value(some(rowWith(row, start as ExprType<DateTimeType | FloatType>, end as ExprType<DateTimeType | FloatType>, undefined)), OptionType(rowType))); });
        } else {
            const resolve = $.const(resourceValue);
            $.match(resolve(ref), {
                some: ($2, value) => { $2.assign(result, East.value(some(rowWith(row, start as ExprType<DateTimeType | FloatType>, end as ExprType<DateTimeType | FloatType>, value as ExprType<EastType>)), OptionType(rowType))); },
            });
        }
        return result;
    }) as unknown as ExprType<FunctionType<[StructType, DateTimeType | FloatType, DateTimeType | FloatType, OptionType<ScheduleResourceRefType>], OptionType<StructType>>>;
    // A setter for every field, at any depth: an inspector edit writes one (`field`), its value as bytes at the field's type.
    // A kind of one case (#1769) never rewrites its own discriminator or sibling cases — only its active case's fields.
    const setters = forCase(fieldSetters(rowType));
    /**
     * The fields of the row a kind's source holds its page's scope of (#1621), as the source's type names them
     * (`scoped`): what an event made on the page takes from the scope. A field the builder's gesture writes keeps the
     * gesture's, and one that fans out over a Set — which a scope reads by one value, and a row holds many of — or that
     * names no field of the row takes nothing.
     */
    const scopedFields = (part: ScheduleKindPart | undefined, written: readonly (string | undefined)[]): string[] => {
        if (part === undefined) return [];
        const type = Expr.type(part as unknown as Expr);
        const scoped = type.type === "Struct" ? (type.fields as Record<string, EastType>).scoped : undefined;
        if (scoped?.type !== "Struct") return [];
        return Object.keys(scoped.fields).filter((name) => Object.hasOwn(fields, name) && fields[name]!.type !== "Set" && !written.includes(name));
    };
    /**
     * A new row with its page's scope written in (#1621): each of `scoped` the scope holds one value of takes that
     * value, its literal read at the field's type; a field it holds no value or several values of keeps the row's. A
     * draft that leaves the scope later stays, and saves, as any draft does.
     */
    const withScope = (part: ScheduleKindPart, scoped: readonly string[]) => East.function([rowType], rowType, ($, row) => {
        const source = $.const(part as unknown as ExprType<StructType<{ config: RecordSliceConfigType }>>);
        const scope = $.const(source.config.scope);
        const held: Record<string, ExprType<EastType>> = {};
        for (const name of scoped) {
            const type = fields[name]!;
            const value = $.let(fieldOf(row, name) as ExprType<EastType>, type);
            $.match(scope.tryGet(name), {
                some: ($2, clause) => {
                    $2.match(clause, {
                        values: ($3, list) => { $3.if(East.equal(list.size(), 1n), ($4) => { $4.assign(value, list.get(0n).parse(type)); }); },
                    });
                },
            });
            held[name] = value;
        }
        return East.value(Object.fromEntries(Object.keys(fields).map((f) => [f, held[f] ?? fieldOf(row, f)])) as never, rowType);
    });
    /**
     * What writes its page's scope into a new row of a kind narrowed through `part` (#1621), its gesture writing
     * `written`: `undefined` where the source holds no scope of a field the gesture leaves to it, so a kind on a page
     * with no scope is built as it always was.
     */
    const scopeWriter = (part: ScheduleKindPart | undefined, written: readonly (string | undefined)[]) => {
        const scoped = scopedFields(part, written);
        return part === undefined || scoped.length === 0 ? undefined : withScope(part, scoped);
    };

    /**
     * The reads a build's events come by (#1199, #1343): through the kind's source of its builder's slice, its
     * interval index over the window and its Unset starts for the backlog; else through its day index and its
     * backlog index; else the record whole — each `none` while its search or a page is in flight.
     */
    type CoordWindowRead = ExprType<FunctionType<[DateTimeType | FloatType, DateTimeType | FloatType], OptionType<DictType<EastType, EastType>>>>;
    interface Reads {
        /**
         * The rows overlapping a window — under a cap (#1039), counted first and `none` past it, of a record read whole
         * the record whole within the cap; `undefined`, the record whole.
         */
        readonly days: CoordWindowRead | undefined;
        /** The backlog's rows, the window `[from, to)` the canvas reads given; `undefined`, the record whole. */
        readonly backlog: CoordWindowRead | undefined;
        /**
         * The backlog's rows alone, never the window's (#1039): what a kind a reader reads by its cells holds beside
         * them; `undefined`, the record whole.
         */
        readonly alone: CoordWindowRead | undefined;
        /**
         * The rows with the drafts in place: a narrowed kind's leave out drafts its narrowing does not hold — but one whose
         * builder pages its backlog itself, whose host gives only the drafts its narrowing holds.
         */
        readonly withDrafts: ExprType<FunctionType<[EastType, EastType], EastType>>;
        /**
         * Whether its builder pages its backlog itself (#1424, the Calendar's): its window's rows are the window's alone,
         * never its backlog's, and every draft its host gives draws where it places its event — the host leaving out the
         * drafts of events its narrowing does not hold, asked of e3 as a reader of cells asks it — and one event by its
         * key is read by its key, never sought among the backlog's rows: nothing reads the backlog whole.
         */
        readonly pagedBacklog: boolean;
    }
    /**
     * The reads, through the kind's source of its builder's slice when it has one — given `cap` (#1039, #1424), the
     * Calendar's and the Plan's, its window counted first, through the source, through its day index or in memory, and
     * read only within `cap`, its backlog whole. Given `pagedBacklog` (#1424, the Calendar's), a kind with a backlog
     * narrowed through its source reads its window's rows alone: its builder pages the backlog through the source itself.
     */
    const readsOf = (once: Once, slot: string, part: ScheduleKindPart | undefined, cap?: number, pagedBacklog = false): Reads => {
        // The source it is read through, as a refusal names it: its `source`'s (#1769), else its slot's.
        const source = config.source ?? slot;
        if (part === undefined) {
            if (entries !== undefined && dayWindow === undefined) {
                throw new Error(`${where}: \`entries\` reads one event by its key beside \`window\`, or beside the kind's source of its builder's ` +
                    `Slice.bindRecords (one named "${source}") — give one of those with it`);
            }
            const unscheduled = backlogWindow === undefined ? undefined
                : once(scheduleBacklogWindow(backlogWindow, keyType, rowType, where) as unknown as ExprType<FunctionType<[], OptionType<DictType<EastType, EastType>>>>);
            // A backlog index's read takes no window: the window is given, and read past.
            const backlog = unscheduled === undefined ? undefined : once(East.function([coordType, coordType], OptionType(HeldType), ($, _from, _to) => {
                const read = $.const(unscheduled);
                return read();
            }) as unknown as CoordWindowRead);
            // A record read whole under a cap (#1039): its window counted in memory first, and drawn only within the cap —
            // past it the window answers none, and none of its events draws.
            const capped = cap === undefined || dayWindow !== undefined ? undefined
                : once(East.function([coordType, coordType], OptionType(HeldType), ($, from, to) => {
                    const count = $.const(countWhole);
                    const result = $.let(East.value(none, OptionType(HeldType)), OptionType(HeldType));
                    $.match(count(from as ExprType<DateTimeType | FloatType>, to as ExprType<DateTimeType | FloatType>), {
                        some: ($2, n) => {
                            $2.if(n.lessEqual(BigInt(cap)), ($3) => { $3.assign(result, East.value(some(readAll()), OptionType(HeldType))); });
                        },
                    });
                    return result;
                }) as unknown as CoordWindowRead);
            return {
                // A day index under a cap counts the days' entries first, and past it reads no page (#1039).
                days: dayWindow === undefined ? capped : once(scheduleDayWindow(dayWindow, keyType, rowType, where, cap) as unknown as CoordWindowRead),
                backlog,
                alone: backlog,
                withDrafts: once(withDraftsFor(false)) as never,
                pagedBacklog: false,
            };
        }
        if (dayWindow !== undefined || backlogWindow !== undefined) {
            throw new Error(`${where}: the builder's source "${source}" narrows this kind through its record's indexes — leave \`window\` and \`backlogWindow\` out`);
        }
        if (entries === undefined) {
            throw new Error(`${where}: the builder's source "${source}" reads only its narrowing — and one event, the inspector's ` +
                "or its editing's, is read by its key: give `entries` beside it, Data.bindPaged(record), the record's own entries");
        }
        const scheduled = once(scheduleRecordWindow(part, source, keyType, rowType, startField, endField, optional, false, where, cap, coordType) as unknown as CoordWindowRead);
        if (!optional) return { days: scheduled, backlog: undefined, alone: undefined, withDrafts: once(withDraftsFor(true)) as never, pagedBacklog: false };
        const backlogged = once(scheduleRecordWindow(part, source, keyType, rowType, startField, endField, optional, true, where, undefined, coordType) as unknown as CoordWindowRead);
        if (pagedBacklog) {
            // Its builder pages its backlog through the source itself (#1424): the window is its rows alone, and a draft
            // its host gives draws where it places its event — a backlog event scheduled into the window among them — the
            // host having left out those of events the narrowing does not hold. Its backlog whole is `unscheduled`'s
            // alone, which such a builder never asks.
            return { days: scheduled, backlog: backlogged, alone: backlogged, withDrafts: once(withDraftsFor(false)) as never, pagedBacklog: true };
        }
        // A kind with a backlog reads both through its source as one: what its narrowing holds over the window and in
        // its backlog. A draft then moves an event between the two by its times alone, and a draft the narrowing does
        // not hold never shows in either (#1343).
        const both = once(East.function([coordType, coordType], OptionType(HeldType), ($, from, to) => {
            const inWindow = $.const(scheduled);
            const inBacklog = $.const(backlogged);
            const result = $.let(East.value(none, OptionType(HeldType)), OptionType(HeldType));
            $.match(inWindow(from as ExprType<DateTimeType | FloatType>, to as ExprType<DateTimeType | FloatType>), {
                some: ($2, rows) => {
                    $2.match(inBacklog(from as ExprType<DateTimeType | FloatType>, to as ExprType<DateTimeType | FloatType>), {
                        some: ($3, more) => {
                            const all = $3.let(rows.copy());
                            $3(all.unionInPlace(more, (_$4, held) => held));
                            $3.assign(result, East.value(some(all), OptionType(HeldType)));
                        },
                    });
                },
            });
            return result;
        }) as unknown as CoordWindowRead);
        return { days: both, backlog: both, alone: backlogged, withDrafts: once(withDraftsFor(true)) as never, pagedBacklog: false };
    };

    /** An item seam over a window: the events whose items `itemFn` makes that overlap `[from, to)`. */
    const windowOf = (itemType: EastType, itemFn: ExprType<FunctionType<[EastType], EastType>>, reads: Reads) =>
        East.function([coordType, coordType, ScheduleDraftsType], OptionType(ArrayType(itemType)), ($, from, to, drafts) => {
            const inPlace = $.const(reads.withDrafts as unknown as ExprType<FunctionType<[DictType<EastType, EastType>, typeof ScheduleDraftsType], ArrayType<typeof EntryRowType>>>);
            const item = $.const(itemFn);
            const result = $.let(East.value(none, OptionType(ArrayType(itemType))), OptionType(ArrayType(itemType)));
            let read: ExprType<OptionType<DictType<EastType, EastType>>>;
            if (reads.days === undefined) {
                read = $.let(East.value(some(readAll()), OptionType(HeldType)));
            } else {
                const days = $.const(reads.days);
                read = $.let(days(from as ExprType<DateTimeType | FloatType>, to as ExprType<DateTimeType | FloatType>));
            }
            $.match(read, {
                some: ($2, rows) => {
                    const out = $2.let([], ArrayType(itemType));
                    $2.for(inPlace(rows, drafts), ($3, entry) => {
                        // Every item type holds what every view draws, its start and end among them.
                        const one = $3.const(item(entry)) as unknown as ExprType<ScheduleItemType>;
                        $3.match(one.start, {
                            some: ($4, s) => {
                                $4.match(one.end, {
                                    some: ($5, e) => {
                                        // Overlapping [from, to): it starts before the window ends, and ends
                                        // after it starts — or, of no length, sits inside it.
                                        ifOverlaps($5, s, e, from as ExprType<DateTimeType | FloatType>, to as ExprType<DateTimeType | FloatType>, ($6) => {
                                            $6(out.pushLast(one as unknown as ExprType<EastType>));
                                        });
                                    },
                                });
                            },
                        });
                    });
                    $2.assign(result, East.value(some(out), OptionType(ArrayType(itemType))));
                },
            });
            return result;
        }) as unknown as ExprType<FunctionType<[DateTimeType | FloatType, DateTimeType | FloatType, typeof ScheduleDraftsType], OptionType<ArrayType<EastType>>>>;
    /** An item seam over the backlog: the rows with no position, as `itemFn` makes them, the window the canvas reads given. */
    const backlogOf = (itemType: EastType, itemFn: ExprType<FunctionType<[EastType], EastType>>, reads: Reads) =>
        East.function([coordType, coordType, ScheduleDraftsType], OptionType(ArrayType(itemType)), ($, from, to, drafts) => {
            const result = $.let(East.value(some([]), OptionType(ArrayType(itemType))), OptionType(ArrayType(itemType)));
            if (optional) {
                const inPlace = $.const(reads.withDrafts as unknown as ExprType<FunctionType<[DictType<EastType, EastType>, typeof ScheduleDraftsType], ArrayType<typeof EntryRowType>>>);
                const item = $.const(itemFn);
                let read: ExprType<OptionType<DictType<EastType, EastType>>>;
                if (reads.backlog === undefined) {
                    read = $.let(East.value(some(readAll()), OptionType(HeldType)));
                } else {
                    const backlog = $.const(reads.backlog);
                    read = $.let(backlog(from as ExprType<DateTimeType | FloatType>, to as ExprType<DateTimeType | FloatType>));
                }
                $.assign(result, East.value(none, OptionType(ArrayType(itemType))));
                $.match(read, {
                    some: ($2, rows) => {
                        const out = $2.let([], ArrayType(itemType));
                        $2.for(inPlace(rows, drafts), ($3, entry) => {
                            const one = $3.const(item(entry)) as unknown as ExprType<ScheduleItemType>;
                            $3.if(one.start.hasTag("none"), ($4) => { $4(out.pushLast(one as unknown as ExprType<EastType>)); });
                        });
                        $2.assign(result, East.value(some(out), OptionType(ArrayType(itemType))));
                    },
                });
            }
            return result;
        }) as unknown as ExprType<FunctionType<[DateTimeType | FloatType, DateTimeType | FloatType, typeof ScheduleDraftsType], OptionType<ArrayType<EastType>>>>;

    // ── A kind a reader reads by a series index's cells (#1039) ──────────
    // The reader gives the entries it read by a handle, read through `schedule_cell_rows` at the build's `cellsType` as the
    // page unpacked them (#1771); an event past a year its cells repeat, year by year, is one entry, held once by its key.
    // Every draft it gives shows: it gives a draft of an entry it did not read only where its narrowing holds the entry, or
    // the record does not.
    /**
     * What a build draws its events from (#1039, #1725): each event's row — or, for a Plan whose source for the kind lists
     * a series index declared with a `value`, the copy that index holds of each event, the row beside it where the row is
     * read whole: a draft's, the backlog's. A reader hands its cells at `cellsType`, and its items are made of entries.
     */
    interface Drawn {
        /** The copy; `undefined` for a build drawing its events from their rows. */
        readonly copy: ScheduleCopy | undefined;
        /** An event as its item is made of it: `{ id, key, row }`, `row` its row or its copy, and a copy's `whole`, the row read whole or none. */
        readonly entryType: StructType;
        /** What a reader hands the cells it read at (#1771): an Array of `{ key, row }`, `row` each event's row or its copy. */
        readonly cellsType: ArrayType<StructType>;
        /** The index's value function, `(K, R) → the copy`, held once in the build's block; `undefined` for a build drawing rows. */
        readonly of: ExprType<FunctionType<[EastType, EastType], EastType>> | undefined;
        /**
         * An item function of a row read whole, made of `item`, the same item's function of an entry the build draws:
         * `item` itself for a build drawing rows; else the row drawn as its copy first, the row beside it.
         */
        readonly overWhole: (itemType: EastType, item: ExprType<FunctionType<[EastType], EastType>>) => ExprType<FunctionType<[EastType], EastType>>;
        /**
         * The entries a reader read by cells, named by its handle (#1771), held by key: the rows, or each copy with no row
         * beside it — a kind of one case's (#1769) its own case's of them alone, a copy's by the case its copy holds
         * (#1826), and those the drafts given name, a draft moving one into the case: no other case's entry is walked
         * past that (#1793).
         */
        readonly hold: ExprType<FunctionType<[StringType, typeof ScheduleDraftsType], DictType<EastType, EastType>>>;
        /** What {@link Drawn.hold} holds them as: the type of none held, where a reader holds none of the kind's events. */
        readonly heldType: DictType<EastType, EastType>;
        /** Rows read whole, held as the cells are, to stand beside them; `undefined` for a build drawing rows, whose cells are rows. */
        readonly holdRows: ExprType<FunctionType<[DictType<EastType, EastType>], DictType<EastType, EastType>>> | undefined;
        /** Every draft given in place over what is held, as entries. */
        readonly inPlace: ExprType<FunctionType<[DictType<EastType, EastType>, typeof ScheduleDraftsType], ArrayType<EastType>>>;
        /** Rows read whole, as cells: each its key, and its row or its copy. */
        readonly asCells: ExprType<FunctionType<[DictType<EastType, EastType>], ArrayType<StructType>>>;
    }
    /**
     * What a build draws its events from ({@link Drawn}), its functions held once in the build's block.
     *
     * @param once - What holds the build's shared functions
     * @param copy - The copy its source's series index holds of each event; `undefined`, its rows
     * @returns What it draws from
     */
    const drawnFor = (once: Once, copy: ScheduleCopy | undefined): Drawn => {
        if (copy === undefined) {
            const cellsType = ArrayType(StructType({ key: keyType, row: rowType }));
            const hold = once(East.function([StringType, ScheduleDraftsType], HeldType, ($, cells, drafts) => {
                const entries = $.const(scheduleCellRows([cellsType], cells));
                const held = $.let(new Map(), HeldType);
                if (ofCase === undefined) {
                    $.for(entries, ($2, entry) => {
                        $2(held.insertOrUpdate(entry.key, entry.row, (_$3, _was, now) => now));
                    });
                    return held;
                }
                // A kind of one case: the cases of its record read one set of rows, and a row of another case draws
                // nothing of this one's — but one a draft names, which may move it into the case, and draws in its key's
                // place among the rows held. Held, every other case's row was walked again as the drafts were laid over
                // them, only to be dropped (#1793).
                const idText = $.const(idOf);
                const drafted = $.const(drafts.size().greater(0n));
                $.for(entries, ($2, entry) => {
                    $2.if(ofCase(entry.row).or(() => drafted.and(() => drafts.has(idText(entry.key)))), ($3) => {
                        $3(held.insertOrUpdate(entry.key, entry.row, (_$4, _was, now) => now));
                    });
                });
                return held;
            }));
            const asCells = once(East.function([HeldType], cellsType, ($, rows) => {
                const out = $.let([], cellsType);
                $.for(rows, ($2, row, key) => { $2(out.pushLast({ key, row } as never)); });
                return out;
            }));
            return {
                copy, entryType: EntryRowType, cellsType, of: undefined, overWhole: (_itemType, item) => item, hold: hold as never, heldType: HeldType,
                holdRows: undefined, inPlace: once(withDraftsFor(false)) as never, asCells: asCells as never,
            };
        }
        const make = once(copy.of);
        const entryType = StructType({ id: StringType, key: keyType, row: copy.type, whole: OptionType(rowType) });
        // A copy held, and the row beside it where the row was read whole.
        const HeldCopy = StructType({ row: copy.type, whole: OptionType(rowType) });
        const Held = DictType(keyType, HeldCopy);
        const cellsType = ArrayType(StructType({ key: keyType, row: copy.type }));
        const hold = once(East.function([StringType, ScheduleDraftsType], Held, ($, cells, drafts) => {
            const entries = $.const(scheduleCellRows([cellsType], cells));
            const held = $.let(new Map(), Held);
            if (ofCase === undefined) {
                $.for(entries, ($2, entry) => {
                    $2(held.insertOrUpdate(entry.key, { row: entry.row, whole: none } as never, (_$3, _was, now) => now));
                });
                return held;
            }
            // A kind of one case (#1826): each copy held to the case by its own field, which the copy holds as the row
            // does, as a row is held by its own — and one a draft names, which may move it into the case.
            const idText = $.const(idOf);
            const drafted = $.const(drafts.size().greater(0n));
            $.for(entries, ($2, entry) => {
                $2.if(ofCase(entry.row).or(() => drafted.and(() => drafts.has(idText(entry.key)))), ($3) => {
                    $3(held.insertOrUpdate(entry.key, { row: entry.row, whole: none } as never, (_$4, _was, now) => now));
                });
            });
            return held;
        }));
        const holdRows = once(East.function([HeldType], Held, (_$, rows) => rows.map((_$2, row, key) => East.value({ row: make(key, row), whole: some(row) } as never, HeldCopy))));
        // A drafted row is drawn as the copy its index will hold once it is saved. A copy held is held to a kind of one
        // case by its own field (#1826).
        const inPlace = once(inPlaceOf(HeldCopy, entryType,
            (id, key, held) => East.value({ id, key, row: fieldOf(held, "row"), whole: fieldOf(held, "whole") } as never, entryType) as unknown as ExprType<EastType>,
            (id, key, row) => East.value({ id, key, row: make(key, row), whole: some(row) } as never, entryType) as unknown as ExprType<EastType>, false,
            (held) => fieldOf(held, "row") as ExprType<EastType>));
        const asCells = once(East.function([HeldType], cellsType, ($, rows) => {
            const out = $.let([], cellsType);
            $.for(rows, ($2, row, key) => { $2(out.pushLast({ key, row: make(key, row) } as never)); });
            return out;
        }));
        // A whole row's entry as the build draws it: its copy, the row beside it.
        const ofWhole = once(East.function([EntryRowType], entryType, (_$, entry) =>
            East.value({ id: entry.id, key: entry.key, row: make(entry.key, entry.row), whole: some(entry.row) } as never, entryType)));
        const overWhole = (itemType: EastType, item: ExprType<FunctionType<[EastType], EastType>>) =>
            once(East.function([EntryRowType], itemType, ($, entry) => {
                const draw = $.const(ofWhole);
                const made = $.const(item);
                return made(draw(entry) as never) as never;
            })) as unknown as ExprType<FunctionType<[EastType], EastType>>;
        return {
            copy, entryType, cellsType, of: make, overWhole, hold: hold as never, heldType: Held as DictType<EastType, EastType>, holdRows: holdRows as never,
            inPlace: inPlace as never, asCells: asCells as never,
        };
    };
    /**
     * An item seam over the entries a reader read by cells, named by its handle (#1771): the events whose items `itemFn`
     * makes that overlap `[from, to)`, by the views' rule.
     */
    const cellsOf = (drawn: Drawn, itemType: EastType, itemFn: ExprType<FunctionType<[EastType], EastType>>) =>
        East.function([StringType, coordType, coordType, ScheduleDraftsType], ArrayType(itemType), ($, cells, from, to, drafts) => {
            const hold = $.const(drawn.hold);
            const inPlace = $.const(drawn.inPlace);
            const item = $.const(itemFn);
            const out = $.let([], ArrayType(itemType));
            $.for(inPlace(hold(cells, drafts), drafts), ($2, entry) => {
                const one = $2.const(item(entry)) as unknown as ExprType<ScheduleItemType>;
                $2.match(one.start, {
                    some: ($3, s) => {
                        $3.match(one.end, {
                            some: ($4, e) => {
                                ifOverlaps($4, s, e, from as ExprType<DateTimeType | FloatType>, to as ExprType<DateTimeType | FloatType>, ($5) => {
                                    $5(out.pushLast(one as unknown as ExprType<EastType>));
                                });
                            },
                        });
                    },
                });
            });
            return out;
        }) as unknown as ExprType<FunctionType<[StringType, DateTimeType | FloatType, DateTimeType | FloatType, typeof ScheduleDraftsType], ArrayType<EastType>>>;
    /**
     * A backlog seam beside what a reader holds of the kind (#1771): the backlog read alone, never the window, with the
     * rows the reader holds beside it, named by their handle — none, where it holds none of the kind's events — a draft
     * moving an event between them by its bounds alone: the rows with no position, as `itemFn` makes them.
     */
    const backlogBeside = (drawn: Drawn, itemType: EastType, itemFn: ExprType<FunctionType<[EastType], EastType>>, reads: Reads) =>
        East.function([ScheduleCellReadType, coordType, coordType, ScheduleDraftsType], OptionType(ArrayType(itemType)), ($, cells, from, to, drafts) => {
            const result = $.let(East.value(some([]), OptionType(ArrayType(itemType))), OptionType(ArrayType(itemType)));
            if (optional) {
                const hold = $.const(drawn.hold);
                const inPlace = $.const(drawn.inPlace);
                const item = $.const(itemFn);
                // The backlog's rows held as the cells are (#1725): drawn from a copy, each the copy its index would hold, its row beside it.
                const holdRows = drawn.holdRows === undefined ? undefined : $.const(drawn.holdRows);
                let read: ExprType<OptionType<DictType<EastType, EastType>>>;
                if (reads.alone === undefined) {
                    read = $.let(East.value(some(readAll()), OptionType(HeldType)));
                } else {
                    const alone = $.const(reads.alone);
                    read = $.let(alone(from as ExprType<DateTimeType | FloatType>, to as ExprType<DateTimeType | FloatType>));
                }
                $.assign(result, East.value(none, OptionType(ArrayType(itemType))));
                $.match(read, {
                    some: ($2, rows) => {
                        const all = $2.let(cells.match({ rows: (_$3, handle) => hold(handle, drafts) }, () => East.value(new Map(), drawn.heldType)));
                        $2(all.unionInPlace((holdRows === undefined ? rows : holdRows(rows)) as never, (_$3, held) => held));
                        const out = $2.let([], ArrayType(itemType));
                        $2.for(inPlace(all, drafts), ($3, entry) => {
                            const one = $3.const(item(entry)) as unknown as ExprType<ScheduleItemType>;
                            $3.if(one.start.hasTag("none"), ($4) => { $4(out.pushLast(one as unknown as ExprType<EastType>)); });
                        });
                        $2.assign(result, East.value(some(out), OptionType(ArrayType(itemType))));
                    },
                });
            }
            return result;
        }) as unknown as ExprType<FunctionType<[typeof ScheduleCellReadType, DateTimeType | FloatType, DateTimeType | FloatType, typeof ScheduleDraftsType], OptionType<ArrayType<EastType>>>>;
    /**
     * One event by its key's text, the drafts in place, of a kind a reader reads by cells: the drafts, then its row as
     * the reader holds it (`held`, none for one it does not), then the backlog read alone — but where its builder pages
     * the backlog itself (#1424) — then its key; never the window. A build drawing its events from copies (#1725) reads
     * none of `held`, which is a copy and no row: its row is a draft's, the backlog's, or the one read by its key.
     */
    const readBeside = (drawn: Drawn, makeItem: ExprType<FunctionType<[EastType], EastType>>, readType: StructType, reads: Reads) =>
        East.function([StringType, ScheduleDraftsType, coordType, coordType, OptionType(BlobType)], OptionType(readType), ($, id, drafts, from, to, held) => {
            const parse = $.const(keyOf);
            const make = $.const(makeItem);
            const key = $.const(parse(id));
            const row = $.let(East.value(none, OptionType(rowType)), OptionType(rowType));
            const unread = $.let(true, BooleanType);
            $.if(drafts.has(id), ($2) => {
                $2.match(drafts.get(id).decodeBeast(draftType, "v2"), {
                    value: ($3, entry) => {
                        $3.assign(row, East.value(some(entry), OptionType(rowType)));
                        $3.assign(unread, false);
                    },
                    missing: ($3) => { $3.assign(unread, false); },
                });
            });
            $.if(unread, ($2) => {
                if (drawn.copy === undefined) {
                    $2.match(held, { some: ($3, bytes) => { $3.assign(row, East.value(some(bytes.decodeBeast(rowType, "v2")), OptionType(rowType)) as never); } });
                }
                // A builder that pages the backlog itself never has it read whole (#1424): its key reads one event.
                if (reads.alone !== undefined && !reads.pagedBacklog) {
                    const alone = $2.const(reads.alone);
                    $2.if(row.hasTag("none"), ($3) => {
                        $3.match(alone(from as ExprType<DateTimeType | FloatType>, to as ExprType<DateTimeType | FloatType>), { some: ($4, rows) => { $4.assign(row, rows.tryGet(key) as never); } });
                    });
                }
                if (byKey === undefined) {
                    const all = $2.const(readAll());
                    $2.if(row.hasTag("none"), ($3) => { $3.assign(row, all.tryGet(key) as never); });
                } else {
                    const find = $2.const(byKey);
                    $2.if(row.hasTag("none"), ($3) => {
                        $3.match(find(id), { held: ($4, stored) => { $4.assign(row, East.value(some(stored as ExprType<EastType>), OptionType(rowType)) as never); } });
                    });
                }
            });
            // One of another case is that case's kind's (#1769): none of this kind's.
            if (ofCase !== undefined) {
                $.match(row, { some: ($2, r) => { $2.if(ofCase(r).not(), ($3) => { $3.assign(row, East.value(none, OptionType(rowType))); }); } });
            }
            return row.match({
                some: (_$2, r) => East.value(some({ item: make({ id, key, row: r }), row: East.Blob.encodeBeast(r, "v2") }) as never, OptionType(readType)),
                none: (_$2) => East.value(none, OptionType(readType)),
            });
        }) as unknown as ExprType<FunctionType<[StringType, typeof ScheduleDraftsType, DateTimeType | FloatType, DateTimeType | FloatType, OptionType<BlobType>], OptionType<StructType>>>;

    const readEvent = (makeItem: ExprType<FunctionType<[EastType], EastType>>, readType: StructType, reads: Reads) => East.function([StringType, ScheduleDraftsType, coordType, coordType], OptionType(readType), ($, id, drafts, from, to) => {
        const parse = $.const(keyOf);
        const make = $.const(makeItem);
        const key = $.const(parse(id));
        const row = $.let(East.value(none, OptionType(rowType)), OptionType(rowType));
        const unread = $.let(true, BooleanType);
        $.if(drafts.has(id), ($2) => {
            $2.match(drafts.get(id).decodeBeast(draftType, "v2"), {
                value: ($3, entry) => {
                    $3.assign(row, East.value(some(entry), OptionType(rowType)));
                    $3.assign(unread, false);
                },
                missing: ($3) => { $3.assign(unread, false); },
            });
        });
        $.if(unread, ($2) => {
            if (byKey === undefined || reads.days === undefined) {
                const held = $2.const(readAll());
                $2.assign(row, held.tryGet(key) as never);
                return;
            }
            const days = $2.const(reads.days);
            $2.match(days(from as ExprType<DateTimeType | FloatType>, to as ExprType<DateTimeType | FloatType>), { some: ($3, held) => { $3.assign(row, held.tryGet(key) as never); } });
            // A builder that pages the backlog itself never has it read whole (#1424): its key reads one event.
            if (reads.backlog !== undefined && !reads.pagedBacklog) {
                const backlog = $2.const(reads.backlog);
                $2.if(row.hasTag("none"), ($3) => {
                    $3.match(backlog(from as ExprType<DateTimeType | FloatType>, to as ExprType<DateTimeType | FloatType>), { some: ($4, held) => { $4.assign(row, held.tryGet(key) as never); } });
                });
            }
            const find = $2.const(byKey);
            $2.if(row.hasTag("none"), ($3) => {
                $3.match(find(id), { held: ($4, held) => { $4.assign(row, East.value(some(held as ExprType<EastType>), OptionType(rowType)) as never); } });
            });
        });
        // One of another case is that case's kind's (#1769): none of this kind's.
        if (ofCase !== undefined) {
            $.match(row, { some: ($2, r) => { $2.if(ofCase(r).not(), ($3) => { $3.assign(row, East.value(none, OptionType(rowType))); }); } });
        }
        return row.match({
            some: (_$2, r) => East.value(some({ item: make({ id, key, row: r }), row: East.Blob.encodeBeast(r, "v2") }) as never, OptionType(readType)),
            none: (_$2) => East.value(none, OptionType(readType)),
        });
    }) as unknown as ExprType<FunctionType<[StringType, typeof ScheduleDraftsType, DateTimeType | FloatType, DateTimeType | FloatType], OptionType<StructType>>>;

    /**
     * A kind's three read seams over its events as its items make them (#1039): its events over a window, its backlog,
     * and one event by its key — the first two from what they are told to draw from ({@link ScheduleCellReadType}): the
     * window, as `reads` reads it; the rows a reader holds of the kind, never the window then; or none of its events. One
     * event is read from its row as a reader holds it when it is given that, else over the window. `drawnItem` makes an
     * item of an entry the build draws ({@link Drawn}), and `wholeItem` of a row read whole: one function, but for a build
     * drawing its events from copies (#1725), whose whole rows are drawn as their copies.
     */
    const readSeams = (drawn: Drawn, itemType: EastType, drawnItem: ExprType<FunctionType<[EastType], EastType>>,
        wholeItem: ExprType<FunctionType<[EastType], EastType>>, readType: StructType, reads: Reads) => {
        const window = windowOf(itemType, wholeItem, reads);
        const cells = cellsOf(drawn, itemType, drawnItem);
        // Over the window; from the rows a reader holds, by their handle (#1771); or none of its events.
        const items = East.function(
            [ScheduleInstantType, ScheduleInstantType, ScheduleDraftsType, ScheduleCellReadType], OptionType(ArrayType(itemType)),
            ($, fromInstant, toInstant, drafts, read) => {
                const overWindow = $.const(window);
                const fromCells = $.const(cells);
                const result = $.let(East.value(none, OptionType(ArrayType(itemType))), OptionType(ArrayType(itemType)));
                withCoordPair($, fromInstant, toInstant, ($2, from, to) => {
                    $2.assign(result, read.match({
                        window: (_$3) => overWindow(from, to, drafts),
                        rows: (_$3, handle) => East.value(some(fromCells(handle, from, to, drafts)) as never, OptionType(ArrayType(itemType))),
                        nothing: (_$3) => East.value(some([]) as never, OptionType(ArrayType(itemType))),
                    }));
                });
                return result;
            });
        const backlog = backlogOf(itemType, wholeItem, reads);
        const besideCells = backlogBeside(drawn, itemType, drawnItem, reads);
        // Its backlog over the window; else read alone, beside what a reader holds of the kind — its rows, or none.
        const unscheduled = East.function(
            [ScheduleInstantType, ScheduleInstantType, ScheduleDraftsType, ScheduleCellReadType], OptionType(ArrayType(itemType)),
            ($, fromInstant, toInstant, drafts, read) => {
                const overWindow = $.const(backlog);
                const beside = $.const(besideCells);
                const result = $.let(East.value(none, OptionType(ArrayType(itemType))), OptionType(ArrayType(itemType)));
                withCoordPair($, fromInstant, toInstant, ($2, from, to) => {
                    $2.assign(result, read.match({ window: (_$3) => overWindow(from, to, drafts) }, () => beside(read, from, to, drafts)));
                });
                return result;
            });
        const windowed = readEvent(wholeItem, readType, reads);
        const besideRead = readBeside(drawn, wholeItem, readType, reads);
        const event = East.function(
            [StringType, ScheduleDraftsType, ScheduleInstantType, ScheduleInstantType, OptionType(OptionType(BlobType))], OptionType(readType),
            ($, id, drafts, fromInstant, toInstant, held) => {
                const overWindow = $.const(windowed);
                const byCells = $.const(besideRead);
                const result = $.let(East.value(none, OptionType(readType)), OptionType(readType));
                withCoordPair($, fromInstant, toInstant, ($2, from, to) => {
                    $2.assign(result, held.match({
                        none: (_$3) => overWindow(id, drafts, from, to),
                        some: (_$3, row) => byCells(id, drafts, from, to, row),
                    }));
                });
                return result;
            });
        return { items, unscheduled, event };
    };
    /**
     * A kind's events' rows over a window and its backlog's beside them, by key, the drafts in place, read once (#1409,
     * R24): the reads `event` finds one row in — the window's rows, then the backlog's where it is read apart from them —
     * as the record's own Dict's bytes, so a run's request finds every event's row there rather than reading them all
     * again an event. `none` while a read is in flight. It reads the window, never a reader's cells: a kind read by them
     * carries no request.
     */
    const rowsOver = (reads: Reads) => {
        // A backlog read apart from the window's rows — a backlog index's, beside a day index — is read beside them; one
        // read through the kind's source is read with them, and a record read whole holds it already.
        const apart = reads.backlog !== undefined && !Object.is(reads.backlog, reads.days) && !reads.pagedBacklog;
        // The entries held, the drafts in place, as the record's own Dict, by key: its bytes.
        const heldBytes = East.function([ArrayType(EntryRowType)], BlobType, ($, entries) => {
            const out = $.let(new Map(), HeldType);
            $.for(entries, ($2, entry) => { $2(out.insert(entry.key as never, entry.row as never)); });
            return East.Blob.encodeBeast(out, "v2");
        });
        return East.function([ScheduleInstantType, ScheduleInstantType, ScheduleDraftsType], OptionType(BlobType), ($, fromInstant, toInstant, drafts) => {
            const inPlace = $.const(reads.withDrafts as unknown as ExprType<FunctionType<[DictType<EastType, EastType>, typeof ScheduleDraftsType], ArrayType<typeof EntryRowType>>>);
            const bytesOf = $.const(heldBytes);
            const result = $.let(East.value(none, OptionType(BlobType)), OptionType(BlobType));
            withCoordPair($, fromInstant, toInstant, ($2, from, to) => {
                let read: ExprType<OptionType<DictType<EastType, EastType>>>;
                if (reads.days === undefined) {
                    read = $2.let(East.value(some(readAll()), OptionType(HeldType)));
                } else {
                    const days = $2.const(reads.days);
                    read = $2.let(days(from, to));
                }
                $2.match(read, {
                    some: ($3, rows) => {
                        if (!apart) {
                            $3.assign(result, East.value(some(bytesOf(inPlace(rows, drafts))), OptionType(BlobType)));
                            return;
                        }
                        const backlog = $3.const(reads.backlog!);
                        $3.match(backlog(from, to), {
                            some: ($4, more) => {
                                const all = $4.let(rows.copy());
                                $4(all.unionInPlace(more, (_$5, held) => held));
                                $4.assign(result, East.value(some(bytesOf(inPlace(all, drafts))), OptionType(BlobType)));
                            },
                        });
                    },
                });
            });
            return result;
        });
    };
    /**
     * The stored rows a kind's window's read holds over `[from, to)`, as a reader holds a kind's cells (#1599): one
     * beast2 of the build's `cellsType`, each row once by its key, no draft in place — the rows `items` draws its drafts
     * over (`reads.days`: the window's, and, where the kind reads its backlog with its window as one, its backlog's) —
     * each as the build draws it: its row, or its copy (#1725). What a builder keeps standing while the window is read
     * again: the rows its drafts draw over and a gesture begins from. `none` while a read is in flight, and past the cap
     * its window is read under. A record read whole is every row it holds.
     */
    const storedOver = (drawn: Drawn, reads: Reads) => East.function([ScheduleInstantType, ScheduleInstantType], OptionType(BlobType), ($, fromInstant, toInstant) => {
        const result = $.let(East.value(none, OptionType(BlobType)), OptionType(BlobType));
        withCoordPair($, fromInstant, toInstant, ($2, from, to) => {
            let read: ExprType<OptionType<DictType<EastType, EastType>>>;
            if (reads.days === undefined) {
                read = $2.let(East.value(some(readAll()), OptionType(HeldType)));
            } else {
                const days = $2.const(reads.days);
                read = $2.let(days(from, to));
            }
            $2.match(read, {
                some: ($3, rows) => {
                    const cells = $3.const(drawn.asCells);
                    // A kind of one case keeps its case's rows standing alone (#1769).
                    const mine = ofCase === undefined ? rows : $3.const(rows.filter((_$4, row) => ofCase(row)));
                    $3.assign(result, East.value(some(East.Blob.encodeBeast(cells(mine), "v2")), OptionType(BlobType)));
                },
            });
        });
        return result;
    });
    // The `.east` text of the value the resource field holds for a resource, or for none: what a series or a summary
    // index of the record files the resource's events under (#1039), the key a reader's cells search for.
    const seriesKey = East.function([RefOption], OptionType(StringType), ($, ref) => {
        const result = $.let(none, OptionType(StringType));
        if (resourceValue !== undefined) {
            const resolve = $.const(resourceValue);
            $.match(resolve(ref), { some: ($2, value) => { $2.assign(result, some(East.print(value))); } });
        }
        return result;
    });

    /**
     * An accessor of the event — the author's `title` or `locked` — given the copy a Plan draws the kind from (#1725), and
     * the event's key, held to the type it returns.
     *
     * @throws {Error} The accessor's own refusal, for one returning another type; naming the copy's fields, for one reading
     *   a field the copy does not hold, or failing otherwise as it is built over the copy
     */
    const overCopy = <T extends EastType>(copy: ScheduleCopy, out: T, accessor: (row: ExprType<EastType>, key: ExprType<EastType>) => SubtypeExprOrValue<T>,
        prop: string, refusal: (returns: string) => string): ExprType<FunctionType<[EastType, EastType], T>> => {
        try {
            return scheduleAccessor(copy.type, keyType, out, accessor, refusal);
        } catch (err) {
            if (err instanceof Error && err.message.startsWith(`${where}:`)) throw err;
            throw new Error(`${where}: \`${prop}\` is given each event's copy, what the series index "${copy.index}" holds of it ` +
                `(${Object.keys(copy.type.fields).join(", ")}), and reading it failed — read only the fields the copy holds: ` +
                `${err instanceof Error ? err.message : String(err)}`, { cause: err });
        }
    };
    /** Refuses a title naming no field of the row, for a kind drawn from its rows: only a copy a Plan draws from holds one (#1725). */
    const checkRowTitle = (): void => {
        if (!titleCopied) return;
        throw new Error(`${where}: \`title\` names "${titleField}", a field the row does not have (${Object.keys(fields).join(", ")}) — a field only ` +
            "a copy of each event holds is drawn on a Plan whose source for the kind lists the series index declared with the `value` that makes it");
    };
    /**
     * Holds the kind's roles to the copy its source's series index holds of each event, as a Plan draws it from them
     * (#1725): each role's field the copy holds under its name, of the row's type — a drag writes `start`, `end`,
     * `resource`, `child` and `lane` into the row, and the inspector edits the others — and a title only the copy holds,
     * a String field of it. A kind of one case of its record (#1826) adds the variant field its cases are of
     * (`Schedule.events.kinds`' `field`), which holds each stored event to the kind's case.
     *
     * @throws {Error} Naming the role and the copy's fields
     */
    const checkCopyRoles = (copy: ScheduleCopy): void => {
        const held = copy.type.fields as Record<string, EastType>;
        const holds = `the copy the series index "${copy.index}" holds of each event (${Object.keys(held).join(", ")})`;
        const roles: readonly RoleField[] = [["field", kindCase?.field], ...timeRoles, ["resource.field", resource?.field], ["child.field", child?.field],
            ["lane", laneField], ["state", stateField], ["status.field", config.status?.field], ["quantity.field", quantityField], ["title", titleField]];
        for (const [prop, name] of roles) {
            if (name === undefined) continue;
            const type = held[name];
            const rows = Object.hasOwn(fields, name);
            const wanted = rows ? fields[name]! : StringType;
            if (type === undefined) {
                throw new Error(`${where}: \`${prop}\` names "${name}", and ${holds} has no such field — give it "${name}" in the index's \`value\`` +
                    (rows ? ", as the row holds it" : ""));
            }
            if (!isTypeEqual(type, wanted)) {
                throw new Error(`${where}: \`${prop}\` names "${name}", which ${rows ? `the row holds as ${typeText(wanted)}` : "is the title, a String"}, ` +
                    `and ${holds} holds it as ${typeText(type)}`);
            }
        }
    };

    /** A row's answer to each way its kind may be coloured, in order; none for a kind that lists none. */
    const colorsOf = <O extends EastType>($: BlockBuilder<O>, colors: KindColors, row: ExprType<EastType>): ExprType<ItemColorsType> => {
        if (colors === undefined) return East.value([], ItemColorsType);
        const answers = $.const(colors);
        return answers(row);
    };
    /**
     * The Calendar's kind, part by part, under its slot and through its source's part, its form `form` — and the
     * function that makes one of its events. Given `cap`, its window — through its source, through its day index or in
     * memory, its record read whole — is counted first and read only within it (#1039, #1424): the Calendar's and the
     * Plan's. Every kind is counted before one of its events is read (`count`), through its source's interval index —
     * the count its window's read asks first, so none of its own — through its day index, the days' entries the search
     * its window's read asks first answers (an upper bound, never their number: `countExact` false), or in memory. Given
     * `pagedBacklog` (#1424, the Calendar's), a kind with a backlog narrowed through its source reads its window's rows
     * alone, its builder paging the backlog through the source itself. `builder` names it in the refusals of its
     * colourings, which are settled over how it reads the kind.
     */
    const kindParts = (once: Once, builder: string, slot: string, part: ScheduleKindPart | undefined, form: typeof formSpecs, cap?: number, pagedBacklog = false,
        cardTemplates?: ExprType<ArrayType<ScheduleTemplateType>>, copy?: ScheduleCopy) => {
        const reads = readsOf(once, slot, part, cap, pagedBacklog);
        // What it draws its events from (#1725): their rows, or the copies its source's series index holds of them.
        const drawn = drawnFor(once, copy);
        // The event's functions, given what it is drawn from: the copy's resource field, and the author's title and lock
        // given the copy (#1725).
        const drawnRef = copy === undefined ? refOf : keyFieldRef(resource, copy.type);
        const drawnTitle = copy === undefined || titleOf === undefined ? titleOf : overCopy(copy, StringType, config.title as never, "title",
            (returns) => `${where}: \`title\` returns a String, the event's title — and this one returns ${returns}`);
        const drawnUserLocked = copy === undefined || lockedOf === undefined ? lockedOf : (() => {
            try {
                return normalizeLockedAccessor(copy.type, keyType, where, config.locked);
            } catch (err) {
                if (err instanceof Error && err.message.startsWith(`${where}:`)) throw err;
                throw new Error(`${where}: \`locked\` is given each event's copy, what the series index "${copy.index}" holds of it ` +
                    `(${Object.keys(copy.type.fields).join(", ")}), and reading it failed — read only the fields the copy holds: ` +
                    `${err instanceof Error ? err.message : String(err)}`, { cause: err });
            }
        })();
        const drawnLocked = copy === undefined ? rowLockedEval : lockedEvalOf(keyType, copy.type, externalSources, drawnUserLocked);
        // The ways its events may be coloured, and an event's answer to each — of its copy, where it is drawn from one. What a
        // record read whole holds of a field is every row's, a kind of one case's (#1769) every case's: read once, for a
        // colouring that needs it.
        let held: ExprType<DictType<EastType, EastType>> | undefined;
        const colored = coloringsOf(config.color, {
            builder, rowType, copy, part,
            whole: part !== undefined || dayWindow !== undefined ? undefined : () => (held ??= once(readAll())),
            status: config.status === undefined || statusTable === undefined || statusCases === undefined ? undefined : {
                field: config.status.field,
                cases: statusCases.map((c) => {
                    const look = fieldOf(statusTable, c) as unknown as ExprType<ScheduleStatusType>;
                    return { case: c, label: look.label, tone: East.value(look.tone, ColorSchemeType) };
                }),
            },
            printed: config.quantity?.format === undefined ? undefined
                : [{ field: config.quantity.field, format: config.quantity.format as SubtypeExprOrValue<TickFormatType> }],
        });
        const colorsEval = colorsEvalOf(copy?.type ?? rowType, colored.of);
        const colors = colorsEval === undefined ? undefined : once(colorsEval);
        // One event, as every view draws it.
        const itemOf = once(East.function([drawn.entryType as typeof EntryRowType], ScheduleItemType, ($, entry) => {
            const row = entry.row;
            // The row read whole beside a copy, where it was (#1725): a backlog row's duration and its due date are the row's.
            const whole = copy === undefined ? undefined : $.const(fieldOf(entry, "whole")) as unknown as ExprType<OptionType<EastType>>;
            const ref = $.const(drawnRef);
            const startRaw = $.const(instant(row, startField));
            // An optional missing end is an instant at its scheduled start,
            // matching interval-index membership without rewriting the row.
            const endRaw = $.const(instant(row, endField).match({
                none: () => startRaw,
                some: (_$2, endVal) => East.value(some(endVal) as never, coordOptionType),
            })) as unknown as ExprType<OptionType<DateTimeType | FloatType>>;
            const start = $.const(startRaw.match({
                none: () => East.value(none, OptionType(ScheduleInstantType)),
                some: (_$2, s) => East.value(some(toScheduleInstant(s as ExprType<DateTimeType | FloatType>)), OptionType(ScheduleInstantType)),
            }));
            const end = $.const(endRaw.match({
                none: () => East.value(none, OptionType(ScheduleInstantType)),
                some: (_$2, e) => East.value(some(toScheduleInstant(e as ExprType<DateTimeType | FloatType>)), OptionType(ScheduleInstantType)),
            }));
            const minutes = $.let(0n, IntegerType);
            const length = $.let(0.0, FloatType);
            if (isNumberAxis) {
                $.match(startRaw, {
                    some: ($2, s) => {
                        if (!instantKind) {
                            $2.match(endRaw, { some: ($3, e) => { $3.assign(length, (e as ExprType<FloatType>).subtract(s as ExprType<FloatType>)); } });
                        }
                    },
                    none: ($2) => {
                        if (duration !== undefined) {
                            const durFn = $2.const(duration);
                            const toUnits = $2.const(unitsOf);
                            if (whole === undefined) {
                                $2.assign(length, toUnits(durFn(row, entry.key)));
                            } else {
                                $2.match(whole, { some: ($3, r) => { $3.assign(length, toUnits(durFn(r, entry.key))); } });
                            }
                        }
                    },
                });
            } else {
                $.match(startRaw, {
                    some: ($2, s) => {
                        $2.match(endRaw, { some: ($3, e) => { $3.assign(minutes, East.Float.roundHalf((s as ExprType<DateTimeType>).durationMinutes(e as ExprType<DateTimeType>))); } });
                    },
                    none: ($2) => {
                        if (duration !== undefined) {
                            const durFn = $2.const(duration);
                            const toMinutes = $2.const(minutesOf);
                            if (whole === undefined) {
                                $2.assign(minutes, toMinutes(durFn(row, entry.key)));
                            } else {
                                $2.match(whole, { some: ($3, r) => { $3.assign(minutes, toMinutes(durFn(r, entry.key))); } });
                            }
                        }
                    },
                });
            }
            const status = statusTable === undefined || statusCases === undefined
                ? East.value(none, OptionType(ScheduleStatusType))
                : (fieldOf(row, config.status!.field) as unknown as { match: (arms: object) => ExprType<EastType> }).match(Object.fromEntries(statusCases.map((c) =>
                    [c, (_$2: unknown) => East.value(some(fieldOf(statusTable, c)) as never, OptionType(ScheduleStatusType))])));
            const due = dueOf === undefined ? East.value(none, OptionType(DateTimeType)) : (() => {
                const dueFn = $.const(dueOf);
                return whole === undefined ? dueFn(row, entry.key) : whole.match({
                    some: (_$2, r) => dueFn(r, entry.key),
                    none: (_$2) => East.value(none, OptionType(DateTimeType)),
                });
            })();
            // Its title: worked out from the row, or its field's — a copy's, for a build drawing from copies (#1725). A kind
            // with no title titles its events with nothing (#1367): the Calendar and Plan refuse one.
            const title = drawnTitle === undefined ? (titleField === undefined ? "" : fieldOf(row, titleField) as ExprType<StringType>) : (() => {
                const titleFn = $.const(drawnTitle);
                return titleFn(row, entry.key);
            })();
            const locked = drawnLocked === undefined ? East.value(none, OptionType(StringType)) : (() => {
                const lockFn = $.const(drawnLocked);
                return lockFn(row, entry.key);
            })();
            return East.value({
                kind: slot,
                key: entry.id,
                title,
                start,
                end,
                resource: ref(row),
                status,
                minutes,
                length,
                due,
                locked,
                colors: colorsOf($, colors, row),
            } as never, ScheduleItemType);
        }));
        // One event of a row read whole, as the build draws it: its copy's, for a build drawing from copies (#1725).
        const itemOfDrawn = itemOf as unknown as ExprType<FunctionType<[EastType], EastType>>;
        const seams = readSeams(drawn, ScheduleItemType, itemOfDrawn, drawn.overWhole(ScheduleItemType, itemOfDrawn), ScheduleReadType, reads);
        // How many of its stored events overlap [from, to), counted before one is read (#1039): through its source's
        // interval/range index — the count its window's read asks first, so none of its own; through its day index, the days'
        // entries the search its window's read asks first answers — an event under each day it runs on, so an upper
        // bound on them, never their number; or, its record read whole, in memory, by the views' rule.
        const countRaw: ExprType<FunctionType<[DateTimeType | FloatType, DateTimeType | FloatType], OptionType<IntegerType>>> = part !== undefined
            ? scheduleRecordCount(part, config.source ?? slot, keyType, rowType, startField, endField, optional, where, coordType) as unknown as ExprType<FunctionType<[DateTimeType | FloatType, DateTimeType | FloatType], OptionType<IntegerType>>>
            : dayWindow !== undefined
                ? scheduleDayCount(dayWindow, where) as unknown as ExprType<FunctionType<[DateTimeType | FloatType, DateTimeType | FloatType], OptionType<IntegerType>>>
                : countWhole;
        const count = East.function([ScheduleInstantType, ScheduleInstantType], OptionType(IntegerType), ($, fromInstant, toInstant) => {
            const countCoord = $.const(countRaw);
            const result = $.let(East.value(none, OptionType(IntegerType)), OptionType(IntegerType));
            withCoordPair($, fromInstant, toInstant, ($2, from, to) => {
                $2.assign(result, countCoord(from, to));
            });
            return result;
        });
        // Each template's values, by key, as the templates on the wire carry them.
        const templateRows = boundTemplates ?? East.value(templates.map((t) => ({
            key: t.key, name: t.name, group: t.group === undefined ? none : some(t.group),
            at: t.at === undefined ? none : some(East.value(t.at as SubtypeExprOrValue<ScheduleClockType>, ScheduleClockType)),
            duration: templateDurations.get(t.key)!,
            values: East.Blob.encodeBeast(East.value(t.values as SubtypeExprOrValue<EastType>, valuesType), "v2"),
        })), ArrayType(ScheduleTemplateType));
        // A new event on a scoped page takes the scope's values (#1621), its bounds and resource the gesture's.
        const scopeOf = scopeWriter(part, [...placed]);
        const write = East.function([ArrayType(ScheduleWriteType)], ArrayType(OptionType(BlobType)), ($, requests) => {
            const place = $.const(placeIn);
            const resolve = resourceValue === undefined ? undefined : $.const(resourceValue);
            const scope = scopeOf === undefined ? undefined : $.const(scopeOf);
            const made = (row: ExprType<EastType>): ExprType<EastType> => scope === undefined ? row : scope(row) as ExprType<EastType>;
            const byTemplate = $.let(new Map(), DictType(StringType, BlobType));
            const presets = $.const(templateRows);
            $.for(presets, ($2, t) => { $2(byTemplate.insert(t.key, t.values)); });
            // The templates a builder's library tabs' cards make its events from (#1541, U1): known here, listed nowhere,
            // and held by their builder, so a gesture reads them and works none of them out again. A card's key is its
            // tab's and its card's, which no other tab's is; where one of the kind's own templates stands under it, the
            // kind's own is the one made, and the kind writes on.
            if (cardTemplates !== undefined) {
                const cards = $.const(cardTemplates) as unknown as typeof presets;
                $.for(cards, ($2, t) => { $2(byTemplate.insertOrUpdate(t.key, t.values, (_$3, own) => own)); });
            }
            // Each setter's path as East holds it: a field is named by its steps, never by text a dotted name could mimic.
            const setterFns = setters.map((setter) => ({ path: $.const([...setter.path], ArrayType(StringType)), set: $.const(setter.set) }));
            return requests.map(($2, request) => {
                const result = $2.let(East.value(none, OptionType(BlobType)), OptionType(BlobType));
                const encoded = (row: ExprType<EastType>) => East.value(some(East.Blob.encodeBeast(row, "v2")), OptionType(BlobType));
                $2.match(request.gesture, {
                    place: ($3, p) => {
                        const row = $3.const(request.entry.decodeBeast(rowType, "v2"));
                        withCoordPair($3, p.start, p.end, ($4, start, end) => {
                            $4.match(place(row, start, end, p.resource), {
                                some: ($5, next) => { $5.assign(result, encoded(next as ExprType<EastType>)); },
                            });
                        });
                    },
                    unplace: ($3) => {
                        // Back to the backlog: Option bounds only.
                        if (optional) {
                            const row = $3.const(request.entry.decodeBeast(rowType, "v2"));
                            $3.assign(result, encoded(East.value(Object.fromEntries(Object.keys(fields).map((f) =>
                                [f, f === startField || f === endField ? East.value(none, coordOptionType) : fieldOf(row, f)])) as never, rowType) as ExprType<EastType>));
                        }
                    },
                    field: ($3, edit) => {
                        const row = $3.const(request.entry.decodeBeast(rowType, "v2"));
                        for (const setter of setterFns) {
                            $3.if(East.equal(edit.path, setter.path), ($4) => {
                                $4.assign(result, encoded(setter.set(row, edit.value) as ExprType<EastType>));
                            });
                        }
                    },
                    create: ($3, c) => {
                        $3.match(byTemplate.tryGet(c.template), {
                            some: ($4, bytes) => {
                                // The new entry: the template's values, its bounds and its resource placed, and its page's scope.
                                // A kind of one case makes rows of its case alone (#1769): a template or a card whose values hold
                                // another case makes none.
                                const values = $4.const(bytes.decodeBeast(valuesType, "v2"));
                                withCoordPair($4, c.start, c.end, ($5, start, end) => {
                                    if (resolve === undefined) {
                                        $5.if(c.resource.hasTag("none"), ($6) => {
                                            if (ofCase === undefined) {
                                                $6.assign(result, encoded(made(rowWith(values, start, end, undefined))));
                                            } else {
                                                const row = $6.const(made(rowWith(values, start, end, undefined)));
                                                $6.if(ofCase(row), ($7) => { $7.assign(result, encoded(row)); });
                                            }
                                        });
                                    } else {
                                        $5.match(resolve(c.resource), {
                                            some: ($6, value) => {
                                                if (ofCase === undefined) {
                                                    $6.assign(result, encoded(made(rowWith(values, start, end, value as ExprType<EastType>))));
                                                } else {
                                                    const row = $6.const(made(rowWith(values, start, end, value as ExprType<EastType>)));
                                                    $6.if(ofCase(row), ($7) => { $7.assign(result, encoded(row)); });
                                                }
                                            },
                                        });
                                    }
                                });
                            },
                        });
                    },
                });
                return result;
            });
        });
        // The author's check, one result per drafted entry, in order; a check that throws refuses its own entry alone.
        const ready = config.ready === undefined ? undefined : (() => {
            const author = East.function([rowType, keyType], EditingReadinessType, ($, row, key) =>
                $.const(config.ready!(row, key) as SubtypeExprOrValue<typeof EditingReadinessType>, EditingReadinessType));
            return East.function([ArrayType(ScheduleReadyEntryType)], ArrayType(EditingReadinessType), ($, batch) => {
                const check = $.const(author);
                const parse = $.const(keyOf);
                return batch.map(($2, item) => {
                    const result = $2.let(variant("ready", null), EditingReadinessType);
                    $2.try(($3) => {
                        $3.assign(result, check(item.entry.decodeBeast(rowType, "v2"), parse(item.id)));
                    }).catch(($3, message) => {
                        $3.assign(result, variant("invalid", [{ field: "", message: East.str`Readiness check failed: ${message}` }]));
                    });
                    return result;
                });
            });
        })();
        // Fail-closed lock check (#1541, U9 + composite external sources): composite external sources are checked
        // strictly BEFORE row decode / user callback, and any parse, decode, or callback throw fails closed.
        const locked = lockedBatchOf(keyType, rowType, externalSources, drawnUserLocked, drawn.of);
        // The shared session over the record (`session.ts`): whole-entry drafts, keyed batches, Save through the
        // patch door; its base the record's snapshot, or for a kind read a window at a time (#1199) its revision.
        const { editing, entries: entriesSeam } = session.build();
        const fieldsOfKind = {
            key: slot,
            name: config.name,
            icon: config.icon,
            axis: variant(axis, null),
            takes,
            status: statusTable === undefined || statusCases === undefined ? [] : statusCases.map((c) => ({ case: c, status: fieldOf(statusTable, c) })),
            backlog: optional,
            templates: templateRows,
            templatesSource: templatesSource === undefined ? none : some(templatesSource),
            fields: East.value(form, ArrayType(FieldSpecType)),
            items: seams.items,
            unscheduled: seams.unscheduled,
            write,
            ready: ready === undefined ? none : some(ready),
            locked: locked === undefined ? none : some(locked),
            colorings: colored.colorings,
            externalSources: East.value([...externalSources], ArrayType(StringType)),
            solutionSource: solutionSource === undefined ? none : some(solutionSource),
            editing,
            entries: entriesSeam,
            newKey: newKey === undefined ? none : some(newKey),
            rowKey: keyBuilt === undefined ? none : some(keyBuilt),
            history: session.history,
            event: seams.event,
            // A title worked out from the row names no field, its fields being the form's; nor does a kind with no title, which the
            // Calendar and Plan, whose inspectors draw one, refuse; nor one only a copy holds (#1725), which no edit writes.
            schedule: { title: titleField !== undefined && !titleCopied ? titleField : "", start: startField, end: endField,
                resource: resource === undefined ? none : some(resource.field),
                status: config.status === undefined ? none : some(config.status.field),
                quantity: quantityField === undefined ? none : some(quantityField),
                parts: [allocationsField ?? amountsField, landsField].filter((field) => field !== undefined),
                // A duty's shift and group, which place it on the Roster; a booking's bay, each at its own minute.
                withTimes: shiftField !== undefined && groupField !== undefined ? [shiftField, groupField]
                    : allocationGiven.length > 0 && resource !== undefined ? [resource.field] : [] },
            overlaps: variant(overlaps, null),
            inspector: inspector === undefined ? none : some(inspector),
            seriesKey,
            cellsType: toEastTypeValue(drawn.cellsType),
            stored: storedOver(drawn, reads),
            count,
            // Every count but a day index's counts the events themselves — but a kind of one case's through its source or
            // a day index (#1769), which counts every case's: an upper bound on its own.
            countExact: kindCase === undefined ? part !== undefined || dayWindow === undefined : part === undefined && dayWindow === undefined,
        };
        return { fields: fieldsOfKind, itemOf, reads, drawn, locked: drawnLocked, colors };
    };

    // ── The builders over the app's own records (#1367) ─────────────────────
    /**
     * The stored rows overlapping `[from, to)`, by their key's text: each its roles, read by `rolesOf` in the pass that
     * reads the row, its colours, and the row as bytes — through the kind's reads (its source's part, its day index, or the record
     * whole), `none` while a read is in flight. Overlap is the views' rule: a row starts before the window ends and
     * ends after it starts, or, of no length, sits inside it. The builder puts its drafts in place itself (`Builder
     * Interfaces Spec.md` §9). The times are plain DateTime fields: both builds refuse Option times.
     */
    const storedRows = (reads: Reads, EntryType: StructType, rolesOf: ExprType<FunctionType<[EastType, StringType], EastType>>, colors: KindColors) => {
        const RowsType = OptionType(DictType(StringType, EntryType));
        return East.function([DateTimeType, DateTimeType], RowsType, ($, from, to) => {
            const text = $.const(idOf);
            const roles = $.const(rolesOf);
            const result = $.let(East.value(none, RowsType), RowsType);
            let read: ExprType<OptionType<DictType<EastType, EastType>>>;
            if (reads.days === undefined) {
                read = $.let(East.value(some(readAll()), OptionType(HeldType)));
            } else {
                const days = $.const(reads.days);
                read = $.let(days(from, to));
            }
            $.match(read, {
                some: ($2, held) => {
                    const out = $2.let(new Map(), DictType(StringType, EntryType));
                    $2.for(held, ($3, row, key) => {
                        const start = $3.const(fieldOf(row, startField) as unknown as ExprType<DateTimeType>);
                        const end = $3.const(fieldOf(row, endField) as unknown as ExprType<DateTimeType>);
                        const lockFn = rowLockedEval === undefined ? undefined : $3.const(rowLockedEval);
                        $3.if(East.less(start, to).and(() => East.greater(end, from).or(() => East.greaterEqual(start, from))), ($4) => {
                            const id = $4.const(text(key));
                            const entryLocked = lockFn === undefined ? East.value(none, OptionType(StringType)) : lockFn(row, key);
                            $4(out.insert(id, East.value({
                                roles: roles(row, id), row: East.Blob.encodeBeast(row, "v2"), locked: entryLocked, colors: colorsOf($4, colors, row as ExprType<EastType>),
                            } as never, EntryType)));
                        });
                    });
                    $2.assign(result, East.value(some(out), RowsType));
                },
            });
            return result;
        });
    };
    /**
     * Refuses a numeric event kind where a builder only schedules in time (Calendar, Roster, Allocation), naming the
     * kind and its Float field(s).
     */
    const timeOnly = (builder: string): void => {
        if (isNumberAxis) {
            const fieldDesc = instantKind ? `\`at\` ("${startField}")` : `\`start\` ("${startField}") and \`end\` ("${endField}")`;
            throw new Error(`${where}: ${fieldDesc} holds Float — the ${builder} schedules events in time (DateTime) and cannot take numeric event kinds; use Plan with Plan.axis.number(...) or DateTime fields`);
        }
    };
    /**
     * Refuses a kind of one case of its record, and a kind read through a source its `source` names, where a builder
     * takes neither (#1769): every builder but a Plan, which reads each kind through the source named after its slot.
     */
    const planOnly = (builder: string): void => {
        if (kindCase !== undefined) {
            throw new Error(`${where}: the ${builder} takes no kind of one case of its record — Schedule.events.kinds is a Plan's: give the ${builder} ` +
                "a Schedule.events kind of every row");
        }
        if (config.source !== undefined) {
            throw new Error(`${where}: \`source\` names the source a Plan reads the kind through, and the ${builder} reads each kind through the ` +
                "source named after its slot: leave `source` out");
        }
    };
    /** Refuses two of a builder's roles naming one field: a builder writes each of its roles into a field of its own (B1). */
    const oneFieldEach = (builder: string, named: readonly RoleField[]): void => {
        const seen = new Map<string, string>();
        for (const [prop, name] of named) {
            if (name === undefined) continue;
            const prior = seen.get(name);
            if (prior !== undefined) {
                throw new Error(`${where}: \`${prior}\` and \`${prop}\` both name "${name}" — the ${builder} writes each of its roles into a field of its own`);
            }
            seen.set(name, prop);
        }
    };

    /** Refuses a kind whose new events' keys its builder cannot make, where the page is built (`checkMadeKeys`). */
    const keysMade = (rows: string, builder: string): void =>
        checkMadeKeys({ form: "record", keyType, sources }, keyBuilt !== undefined || newKey !== undefined, where, rows, `the ${builder} makes one`);
    // Whether a Calendar or a Plan makes events of the kind: from its templates, or over a composite record, whose own
    // source each new one is of. One that only moves a plain record's events needs no key of its own making.
    const makesEvents = templates.length > 0 || boundTemplates !== undefined || sources.length > 0;

    return {
        [SCHEDULE_DEF]: "events",
        keyType,
        rowType,
        record: session.name,
        name: config.name,
        icon: config.icon,
        titled: config.title !== undefined,
        takes,
        child: child === undefined ? undefined : { field: child.field, of: child.of, type: child.type },
        laneCases,
        draw: draw as PlanDrawLiteral,
        templatesSource,
        templatesList: config.templates === undefined ? "none" : SCHEDULE_TEMPLATES in config.templates ? "record" : "code",
        roles: [...rosterGiven, ...allocationGiven],
        allocationsOf: config.allocations?.of,
        requestsOf: requestRole?.of,
        flow,
        landing: landsField !== undefined,
        amounts: amountsField !== undefined,
        allocationValues,
        times: { start: startField, end: endField },
        axis,
        resourceField: resource?.field,
        resource: resource === undefined ? undefined : keyFieldRole(resource),
        source: config.source,
        color: config.color,
        windowed: dayWindow !== undefined,
        templateValues: valuesType,
        instant: instantKind,
        build(slot: string, part?: ScheduleKindPart): ExprType<ScheduleKindType> {
            timeOnly("Calendar");
            planOnly("Calendar");
            checkRowTitle();
            // The Calendar draws a kind's events from their rows (#1725): a source listing a series index of copies is refused.
            const copy = part === undefined ? undefined : scheduleCopyOf(part, slot, keyType, rowType, where);
            if (copy !== undefined) {
                throw new Error(`Calendar: events.${slot}'s source lists the series index "${copy.index}", whose entries are copies of its events, what its ` +
                    "`value` gives of each row — the Calendar draws an event kind's events from their rows: list a series index declared with no `value` in its place");
            }
            if (makesEvents) keysMade("events", "Calendar");
            // Its window counted first, and read only within the cap (#1424): past it, no page is read. The Calendar pages
            // a narrowed kind's backlog through its source itself, so its window reads the window's rows alone.
            return heldKind((once) => East.value(kindParts(once, "Calendar", slot, part, formSpecs, SCHEDULE_EVENT_CAP, true).fields as never, ScheduleKindType));
        },
        buildRoster(slot: string, part?: ScheduleKindPart): ExprType<ScheduleRosterKindType> {
            return heldKind((once) => {
                timeOnly("Roster");
                planOnly("Roster");
                checkRowTitle();
                // A duty runs from its start to its end, on its slot's shift and group, rostered to someone, under a key the
                // Roster makes — a String one made up, an Integer one counted on — or the app's `rowKey` or `newKey` does.
                if (instantKind) {
                    throw new Error(`${where}: the Roster reads a duty's \`start\` and \`end\`; this kind is one instant (\`at\`) — give \`start\` and \`end\` in its place`);
                }
                if (optional) throw new Error(`${where}: a duty has its times — \`start\` and \`end\` are DateTime fields, not Options`);
                keysMade("duties", "Roster");
                if (shiftField === undefined || groupField === undefined) {
                    throw new Error(`${where}: the Roster places a duty by its \`shift\` and its \`group\` — give both`);
                }
                if (resource === undefined || resourceValue === undefined) {
                    throw new Error(`${where}: the Roster rosters each duty to a person or an agency, its \`resource\` — give it, resource: { field, of: "people" }`);
                }
                oneFieldEach("Roster", rosterRoles);
                const shift = shiftField;
                const group = groupField;
                const who = resource.field;
                const whoOf = resourceValue;
                const mapped = rosterRoles.map(([, field]) => field);
                const parts = kindParts(once, "Roster", slot, part, formOver(mapped));
                // A new duty's own fields, the ones no role maps (#1526): the kind's `values` of what the Roster decided of it.
                const own = StructType(Object.entries(fields).filter(([name]) => !mapped.includes(name)));
                const valuesOf = scheduleNewValues(ScheduleRosterNewDutyType, rowType, own, config.values, where);
                const Roles = ScheduleRosterRolesType;
                // A row with the Roster's roles written from `roles`, the resource field from `value`, and every other field
                // from `source`: the row as it was, or a new row's defaults. A kind with no `position` writes none.
                const rosterRow = (source: ExprType<EastType>, roles: ExprType<typeof Roles>, value: ExprType<EastType>): ExprType<EastType> =>
                    East.value(Object.fromEntries(Object.keys(fields).map((f) => [f,
                        f === startField ? roles.start
                            : f === endField ? roles.end
                                : f === who ? value
                                    : f === shift ? roles.shift
                                        : f === group ? (groupOptional ? roles.group : roles.group.unwrap("some"))
                                            : f === positionField ? roles.position.match({ some: (_$, held) => held, none: () => fieldOf(source, f) as ExprType<StringType> })
                                                : f === activityField ? roles.activity
                                                    : fieldOf(source, f)])) as never, rowType) as ExprType<EastType>;
                // A duty's roles, from its row and its key: its times and who, its shift and group, its position and
                // activity, and the hours it counts.
                const rolesOf = East.function([rowType, StringType], Roles, ($, row, key) => {
                    const ref = $.const(refOf);
                    const start = $.const(fieldOf(row, startField) as unknown as ExprType<DateTimeType>);
                    const end = $.const(fieldOf(row, endField) as unknown as ExprType<DateTimeType>);
                    let hours: ExprType<FloatType>;
                    if (hoursOf === undefined) {
                        // Its length.
                        hours = $.const(start.durationMinutes(end).divide(60.0));
                    } else {
                        // The app's, of the row and its key — the key's text read back at the record's key type.
                        const count = $.const(hoursOf);
                        const parse = $.const(keyOf);
                        hours = $.const(count(row as never, parse(key) as never));
                    }
                    return East.value({
                        start, end, resource: ref(row), shift: fieldOf(row, shift), group: groupOptional ? fieldOf(row, group) : some(fieldOf(row, group)),
                        position: positionField === undefined ? none : some(fieldOf(row, positionField)),
                        activity: activityField === undefined ? none : fieldOf(row, activityField),
                        hours,
                    } as never, Roles);
                });
                // A drafted duty's roles and its colours, from its bytes: what `rows` gives a stored one in the pass that reads it.
                const read = East.function([BlobType, StringType], ScheduleRosterReadType, ($, bytes, key) => {
                    const of = $.const(rolesOf);
                    const row = $.const(bytes.decodeBeast(rowType, "v2")) as unknown as ExprType<EastType>;
                    return East.value({ roles: of(row as never, key), colors: colorsOf($, parts.colors, row) } as never, ScheduleRosterReadType);
                });
                // A String group field holds no duty in no group (#1548): its `none` is refused, as a resource the kind
                // does not take is.
                const takes = (roles: ExprType<typeof Roles>): ExprType<BooleanType> =>
                    groupOptional ? East.value(true) : roles.group.hasTag("some");
                // The row with its roles written, and every other field as it was (B1); `none` for a resource the kind
                // refuses, or a duty in no group of a kind whose group is a String field.
                const write = East.function([BlobType, Roles], OptionType(BlobType), ($, bytes, roles) => {
                    const row = $.const(bytes.decodeBeast(rowType, "v2"));
                    const resolve = $.const(whoOf);
                    const result = $.let(East.value(none, OptionType(BlobType)), OptionType(BlobType));
                    $.if(takes(roles), ($2) => {
                        $2.match(resolve(roles.resource), {
                            some: ($3, value) => { $3.assign(result, East.value(some(East.Blob.encodeBeast(rosterRow(row, roles, value as ExprType<EastType>), "v2")), OptionType(BlobType))); },
                        });
                    });
                    return result;
                });
                // A new duty: its roles written, and every other field the kind's `values` of it — or, without them, its
                // type's default. A resource the kind refuses, or a duty in no group of a kind whose group is a String
                // field, makes none before the app's `values` are asked.
                const blank = East.value(defaultValue(rowType) as never, rowType) as ExprType<EastType>;
                // A new duty on a scoped page takes the scope's values (#1621), its roles the Roster's.
                const scopeOf = scopeWriter(part, mapped);
                const create = East.function([ScheduleRosterNewDutyType], OptionType(BlobType), ($, duty) => {
                    // Its roles, the pattern aside.
                    const roles = duty as unknown as ExprType<typeof Roles>;
                    const resolve = $.const(whoOf);
                    const ownOf = valuesOf === undefined ? undefined : $.const(valuesOf);
                    const scope = scopeOf === undefined ? undefined : $.const(scopeOf);
                    const made = (row: ExprType<EastType>): ExprType<EastType> => scope === undefined ? row : scope(row) as ExprType<EastType>;
                    const result = $.let(East.value(none, OptionType(BlobType)), OptionType(BlobType));
                    $.if(takes(roles), ($2) => {
                        $2.match(resolve(roles.resource), {
                            some: ($3, value) => {
                                let row: ExprType<EastType>;
                                if (ownOf === undefined) {
                                    row = $3.const(blank);
                                } else {
                                    // The app's fields, and every field a role writes its default: a position the duty holds none of keeps it.
                                    const given = $3.const(ownOf(duty as never));
                                    row = $3.const(East.value(Object.fromEntries(Object.entries(fields).map(([f, type]) =>
                                        [f, Object.hasOwn(own.fields, f) ? fieldOf(given, f) : East.value(defaultValue(type) as never, type)])) as never, rowType) as ExprType<EastType>);
                                }
                                $3.assign(result, East.value(some(East.Blob.encodeBeast(made(rosterRow(row, roles, value as ExprType<EastType>)), "v2")), OptionType(BlobType)));
                            },
                        });
                    });
                    return result;
                });
                return East.value({
                    kind: East.value(parts.fields as never, ScheduleKindType),
                    rows: storedRows(parts.reads, ScheduleRosterEntryType, rolesOf as unknown as ExprType<FunctionType<[EastType, StringType], EastType>>, parts.colors),
                    read,
                    write,
                    create,
                    roles: { position: positionField === undefined ? none : some(positionField), activity: activityField === undefined ? none : some(activityField), noGroup: groupOptional },
                    rowType: toEastTypeValue(rowType),
                } as never, ScheduleRosterKindType);
            });
        },
        buildAllocation(slot: string, part?: ScheduleKindPart, stocked = false): ExprType<ScheduleAllocationBookingKindType> {
            return heldKind((once) => {
                timeOnly("Allocation");
                planOnly("Allocation");
                checkRowTitle();
                // A booking is one instant, or runs from a start to an end, in one lane, booking a request, its quantity on its
                // allocations for its hold, under a key the Allocation makes — a String one made up, an Integer one counted
                // on — or the app's `rowKey` or `newKey` does.
                if (optional) throw new Error(`${where}: a booking has its times — \`start\` and \`end\` are DateTime fields, not Options`);
                keysMade("bookings", "Allocation");
                if (resource === undefined) throw new Error(`${where}: the Allocation books a booking into a lane, its \`resource\` — give it`);
                if (resource.shape !== "key" || resource.optional || !isTypeEqual(resource.key, StringType)) {
                    throw new Error(`${where}: the Allocation books each booking into one lane — \`resource\` names a String field, a key of the lanes' kind, ` +
                        `and "${resource.field}" holds ${typeText(fields[resource.field]!)}`);
                }
                if (requestField === undefined) throw new Error(`${where}: the Allocation books a booking's \`request\` — give it`);
                if (quantityField === undefined) throw new Error(`${where}: the Allocation reads a booking's \`quantity\` — give it`);
                // Its quantity on each resource, or how much of it is in each bin of the one its lane is.
                const allocatedTo = config.allocations?.of ?? (amountsField === undefined ? undefined : resource.of as string);
                if (allocatedTo === undefined) {
                    throw new Error(`${where}: the Allocation allocates a booking's \`allocations\` — give it, or \`amounts\`, how much of it is in each bin`);
                }
                // Resources that keep stock hold a booking for no time: what lands stays until it is drawn. Nor do those a booking has an amount a bin on.
                if (holdField === undefined && !stocked && amountsField === undefined) throw new Error(`${where}: the Allocation holds a booking for its \`hold\` — give it`);
                // A span kind's `values` is given the Roster's new duty, which no booking is.
                if (!instantKind && config.values !== undefined) {
                    throw new Error(`${where}: \`values\` on a kind with \`start\` and \`end\` gives the Roster's new duty its own fields — ` +
                        "leave it out: a booking of a request takes the request's `values`, and a reservation its types' defaults");
                }
                oneFieldEach("Allocation", allocationRoles);
                const lane = resource.field;
                const request = requestField;
                const quantity = quantityField;
                const shares = allocationsField;
                // The fields no role maps (`allocationValues`): what a request's values give a new booking, and the kind's `values` a reservation.
                const mapped = allocationMapped;
                const ValuesType = allocationValues;
                // Its form over them, and over its quantity, as Plan's is: the board draws the quantity in its Booking section, and a
                // hint on it holds it to its bounds as a form field's does (#1585).
                const parts = kindParts(once, "Allocation", slot, part, formOver([...mapped].filter((name) => name !== quantity)));
                const Roles = ScheduleAllocationBookingType;
                // A row with the Allocation's roles written from `roles`, and every other field from `source`: the row as it
                // was, or a new booking's values. A kind with no `kind`, `hold` or `lands` writes none, and its landings are
                // written as they are given: only those it holds one for.
                const bookingRow = (source: ExprType<EastType>, roles: ExprType<typeof Roles>): ExprType<EastType> =>
                    East.value(Object.fromEntries(Object.keys(fields).map((f) => [f,
                        f === startField ? roles.at
                            : f === endField ? roles.end.unwrap("some")
                                : f === lane ? roles.lane
                                    : f === request ? roles.request
                                        : f === quantity ? roles.quantity
                                            : f === shares ? roles.allocations
                                                : f === amountsField ? roles.amounts
                                                    : f === landsField ? roles.lands
                                                        : f === holdField ? roles.hold
                                                            : f === kindField ? roles.kind
                                                                : fieldOf(source, f)])) as never, rowType) as ExprType<EastType>;
                // A booking's roles, from its row: its time, its end and its lane, the request it books, its quantity, its
                // allocations and when they land, its hold and its kind. One with an amount a bin has one allocation, what they
                // come to on its lane: the row holds the amounts alone.
                const rolesOf = East.function([rowType, StringType], Roles, (_$, row, _key) => East.value({
                    at: fieldOf(row, startField), end: instantKind ? none : some(fieldOf(row, endField)), lane: fieldOf(row, lane),
                    request: fieldOf(row, request), quantity: fieldOf(row, quantity),
                    allocations: amountsField === undefined ? fieldOf(row, shares!) : new Map([[fieldOf(row, lane), (fieldOf(row, amountsField) as unknown as ExprType<DictType<DateTimeType, FloatType>>).sum()]]),
                    amounts: amountsField === undefined ? new Map() : fieldOf(row, amountsField),
                    lands: landsField === undefined ? new Map() : fieldOf(row, landsField),
                    hold: holdField === undefined ? variant("days", 1.0) : fieldOf(row, holdField), kind: kindField === undefined ? none : fieldOf(row, kindField),
                } as never, Roles));
                // A drafted booking's roles and its colours, from its bytes: what `rows` gives a stored one in the pass that reads it.
                const read = East.function([BlobType], ScheduleAllocationBookingReadType, ($, bytes) => {
                    const of = $.const(rolesOf);
                    const row = $.const(bytes.decodeBeast(rowType, "v2")) as unknown as ExprType<EastType>;
                    return East.value({ roles: of(row as never, ""), colors: colorsOf($, parts.colors, row) } as never, ScheduleAllocationBookingReadType);
                });
                // The row with its roles written, and every other field as it was (B1).
                const write = East.function([BlobType, Roles], BlobType, ($, bytes, roles) => {
                    const row = $.const(bytes.decodeBeast(rowType, "v2"));
                    return East.Blob.encodeBeast(bookingRow(row, roles), "v2");
                });
                // A reservation's own fields (#1526): the kind's `values` of what the Allocation decided of it, every role but
                // the request.
                const reservedOf = scheduleNewValues(ScheduleAllocationNewBookingType, rowType, ValuesType, config.values, where);
                // A new booking: its roles written, and every other field the request's values' — or, with none, a reservation's
                // the kind's `values` of it, and a new booking's, or a reservation's without them, its type's default (B13).
                const blank = East.value(defaultValue(ValuesType) as never, ValuesType) as ExprType<EastType>;
                // A new booking on a scoped page takes the scope's values (#1621), its roles the Allocation's.
                const scopeOf = scopeWriter(part, [...mapped]);
                const create = East.function([Roles, OptionType(BlobType)], BlobType, ($, roles, values) => {
                    const ownOf = reservedOf === undefined ? undefined : $.const(reservedOf);
                    const scope = scopeOf === undefined ? undefined : $.const(scopeOf);
                    const given = $.const(templateValues(values, ValuesType, (_$2) => ownOf === undefined ? blank : roles.request.match({
                        none: (_$3) => ownOf({ at: roles.at, lane: roles.lane, quantity: roles.quantity, allocations: roles.allocations, hold: roles.hold, kind: roles.kind } as never),
                        some: (_$3) => blank,
                    }) as ExprType<EastType>));
                    const made = (row: ExprType<EastType>): ExprType<EastType> => scope === undefined ? row : scope(row) as ExprType<EastType>;
                    return East.Blob.encodeBeast(made(bookingRow(given, roles)), "v2");
                });
                return East.value({
                    kind: East.value(parts.fields as never, ScheduleKindType),
                    rows: storedRows(parts.reads, ScheduleAllocationBookingEntryType, rolesOf as unknown as ExprType<FunctionType<[EastType, StringType], EastType>>, parts.colors),
                    read,
                    write,
                    create,
                    lanes: resource.of,
                    allocations: allocatedTo,
                    kinded: kindField !== undefined,
                    unit: config.quantity?.unit === undefined ? none : some(config.quantity.unit),
                    values: toEastTypeValue(ValuesType),
                    rowType: toEastTypeValue(rowType),
                    flow: variant(flow, null),
                    span: !instantKind,
                    landing: landsField !== undefined,
                    amounts: amountsField !== undefined,
                    split: splitFn === undefined ? none : some(splitFn),
                } as never, ScheduleAllocationBookingKindType);
            });
        },
        buildPlan(slot: string, part?: ScheduleKindPart, made?: ExprType<ArrayType<ScheduleTemplateType>>): ExprType<PlanEventKindType> {
            return heldKind((once) => {
                // What it draws its events from (#1725): the copies its source's series index holds of them, where it lists
                // one declared with a `value`; else their rows.
                const copy = part === undefined ? undefined : scheduleCopyOf(part, config.source ?? slot, keyType, rowType, where);
                if (copy !== undefined && copy.beside.length > 0) {
                    // Its cells are of one type: the copies, every cell read through their index.
                    throw new Error(`Plan: events.${slot}'s source lists the series index "${copy.index}", whose entries are copies of its events, beside ` +
                        `${copy.beside.map((name) => `"${name}"`).join(", ")} — a kind drawn from copies reads every cell through their index: list "${copy.index}" alone`);
                }
                // Its roles' fields held to the copy, a kind of one case's variant field among them (#1826).
                if (copy === undefined) checkRowTitle();
                else checkCopyRoles(copy);
                // A library tab's cards make its events as its own templates do (#1541, U1).
                if (makesEvents || made !== undefined) keysMade("events", "Plan");
                // Its window through its source counted first, and read only within the cap (#1039): past it, no page is read.
                const parts = kindParts(once, "Plan", slot, part, formSpecs, SCHEDULE_EVENT_CAP, false, made, copy);
                const quantity = config.quantity;
                const format = quantity?.format === undefined ? undefined : East.value(quantity.format as SubtypeExprOrValue<TickFormatType>, TickFormatType);
                // A child row's key as its row's path ends in it: the key's text, as a Plan's rows' paths spell it.
                const childSegment = child === undefined ? undefined : keyText(child.type);
                // One event as Plan draws it: what every view draws, with its roles read from their fields — its row's, or its
                // copy's (#1725).
                const planItemOf = once(East.function([parts.drawn.entryType as typeof EntryRowType], PlanEventItemType, ($, entry) => {
                    const make = $.const(parts.itemOf);
                    const item = $.const(make(entry));
                    const row = entry.row;
                    const read = item as unknown as Record<string, ExprType<EastType>>;
                    return East.value({
                        ...Object.fromEntries(Object.keys(ScheduleItemType.fields).map((f) => [f, read[f]!])),
                        state: stateField === undefined ? variant("confirmed", null) : fieldOf(row, stateField),
                        quantity: quantityField === undefined ? none : some({
                            value: fieldOf(row, quantityField),
                            unit: quantity?.unit === undefined ? none : some(quantity.unit),
                            format: format === undefined ? none : some(format),
                            text: none,
                        }),
                        // A variant's lane is its case, by name.
                        lane: laneField === undefined ? none
                            : some(laneCases === undefined ? fieldOf(row, laneField) : (fieldOf(row, laneField) as unknown as { getTag(): ExprType<StringType> }).getTag()),
                        // The row beneath its resource it is on (#1541, U1): that row's key, as its row's path ends in it.
                        child: child === undefined ? none
                            : !child.optional ? some(childSegment!(fieldOf(row, child.field)))
                                : (fieldOf(row, child.field) as unknown as ExprType<OptionType<EastType>>).match({
                                    some: (_$2, key) => East.value(some(childSegment!(key)), OptionType(StringType)),
                                    none: (_$2) => East.value(none, OptionType(StringType)),
                                }),
                    } as never, PlanEventItemType);
                })) as unknown as ExprType<FunctionType<[EastType], EastType>>;
                // One event by its id, the drafts in place, as Plan draws it, and its events and its backlog as Plan draws
                // them: the kind's three read seams over its own item (`readSeams`) — a kind a reader reads by its series
                // index's cells (#1039) given what it read, and never reading the window; a row read whole drawn as its copy,
                // for a build drawing from copies (#1725).
                const plan = readSeams(parts.drawn, PlanEventItemType, planItemOf, parts.drawn.overWhole(PlanEventItemType, planItemOf), PlanEventReadType, parts.reads);
                const name = (field: string | undefined) => (field === undefined ? none : some(field));
                return East.value({
                    ...parts.fields,
                    // The source of the slice it reads through (#1769): its `source`'s, else its slot's.
                    source: config.source ?? slot,
                    draw: variant(draw, null),
                    instant: instantKind,
                    overlaps: variant(overlaps, null),
                    roles: { state: name(stateField), quantity: name(quantityField), lane: name(laneField) },
                    child: child === undefined ? none : some({ field: child.field, of: child.of }),
                    planItems: plan.items,
                    planUnscheduled: plan.unscheduled,
                    planEvent: plan.event,
                    // Every event's row at once, for a run's request (#1409, R24): read once, never once an event.
                    planRows: rowsOver(parts.reads),
                    inspector: inspector === undefined ? East.value(none, OptionType(RowInspectorType)) : East.value(some(inspector), OptionType(RowInspectorType)),
                } as never, PlanEventKindType);
            });
        },
    };
}
