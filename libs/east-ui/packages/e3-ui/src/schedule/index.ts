/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `Schedule` (#1218): the event and resource kinds the Calendar and Plan's
 * builder share, so the very same records drive either (`Calendar Spec.md`
 * §4, `Plan Builder Spec.md` §4).
 *
 * - `Schedule.resources(rows, config)`: one resource kind, read from any keyed
 *   rows, usually a record's `read()`; a schedule never writes them. Plan's
 *   options: groups, nesting, the gutter, rollups, measures and paging.
 * - `Schedule.events(record, config)`: one event kind, a record of its own
 *   bound with its patch mutation, closed behind East functions over beast2
 *   bytes so a builder's payload is one type whatever the records hold.
 *   Plan's options sit beside the Calendar's (#1190): how a kind draws, an
 *   instant kind's `at`, and its roles' fields; and the Roster's and the
 *   Allocation's roles beside them (#1367).
 * - `Schedule.events.kinds(record, field, cases, shared)`: an event kind per
 *   case of a variant field of one record's rows, each drawn its own way, the
 *   kinds sharing the record's one session and its source of a Plan's slice
 *   (#1769).
 * - `Schedule.periods(record, config)`: what a builder publishes, the app's
 *   own record of periods, its status a variant field of the app's (#1367).
 * - A new row's own fields, the ones no role maps, from the app's `values`
 *   (#1526): a Roster's duties and an Allocation's reservations take it on
 *   `Schedule.events`, a builder's periods on `Schedule.periods`.
 * - `Schedule.field`: the inspector's typed form, east-ui's `Fields`.
 * - `Schedule.patch`: what a library card dropped on an event sets, a patch
 *   over an event kind's row type (#1195).
 * - `Schedule.days` and `Schedule.unscheduled`: the keys a large record's day
 *   index and backlog index file an event under.
 * - `Schedule.Types`: what an author meets.
 *
 * A builder takes its kinds by slot — `resources={{ people: … }}`,
 * `events={{ shift: … }}` — and checks them across slots
 * (`ScheduleInternal.check`) before it builds them under their slot names:
 * the Calendar with `build(slot)`, Plan's builder an event kind with
 * `buildPlan(slot)` — a Plan takes no resource kinds: its rows are its
 * resources (#1541).
 *
 * @packageDocumentation
 */

import { StringType, isTypeEqual, printType, type EastType } from "@elaraai/east";
import { Fields, type FieldsNamespace } from "@elaraai/east-ui";
import { scheduleDays, scheduleUnscheduled } from "./days.js";
import { scheduleTemplates } from "./templates.js";
import { scheduleEvents, type ScheduleEventKind } from "./events.js";
import { scheduleEventKinds } from "./event-kinds.js";
import { SchedulePatchTypeFor, schedulePatch } from "./patch.js";
import { schedulePeriods } from "./periods.js";
import { SCHEDULE_DEF, scheduleResources, type ScheduleResourceKind } from "./resources.js";
import {
    PlanEventItemType, PlanEventKindType, PlanEventReadType, PlanEventRolesType,
    ScheduleAllocationBookingEntryType, ScheduleAllocationBookingKindType, ScheduleAllocationBookingReadType, ScheduleAllocationRolesType, ScheduleAxisType, ScheduleCandidateType,
    ScheduleClockType, ScheduleDraftsType, ScheduleDurationType, ScheduleEventRefType, ScheduleFitType, ScheduleGestureType, ScheduleInstantType, ScheduleItemType, ScheduleKindType,
    ScheduleNewPeriodType, ScheduleOverlapsType, SchedulePeriodStatusType, SchedulePeriodsKindType, ScheduleReadyEntryType, ScheduleResourceRefType, ScheduleResourceRowType,
    ScheduleRefusalType, ScheduleResourcesType, ScheduleRosterEntryType, ScheduleRosterKindType, ScheduleRosterReadType, ScheduleRosterRolesType,
    ScheduleStatusCasesFor, ScheduleStatusType, ScheduleTemplateType, ScheduleWriteType,
} from "./types.js";

export * from "./types.js";
export { scheduleTemplates, type ScheduleCaseTemplatesConfig, type ScheduleTemplateCases, type ScheduleTemplates, type ScheduleTemplatesConfig } from "./templates.js";
export {
    scheduleEvents,
    type ScheduleAtField, type ScheduleBacklog, type ScheduleAmounts, type ScheduleCaseOf, type ScheduleDictAmountField, type ScheduleDictDateTimeField, type ScheduleDictFloatField, type ScheduleEventKind, type ScheduleEventsBase,
    type ScheduleEventsConfig, type ScheduleFloatField, type ScheduleInstantEventsConfig, type ScheduleIntegerField, type ScheduleInstantField, type ScheduleInstantTemplate,
    type ScheduleOptionStringField, type ScheduleOverlapsLiteral, type ScheduleAllocations, type ScheduleQuantity, type ScheduleRecordHandle,
    type ScheduleResourceField, type ScheduleResourceOf, type ScheduleSetStringField, type ScheduleStateField, type ScheduleStatusCasesOf,
    type ScheduleStatusConfig, type ScheduleStatusField, type ScheduleStringField, type ScheduleTemplate, type ScheduleTimeStepField,
    type ScheduleValuesOf,
} from "./events.js";
export {
    scheduleEventKinds,
    type ScheduleCaseAccessor, type ScheduleCaseInstantKind, type ScheduleCaseKindBase, type ScheduleCaseKinds, type ScheduleCaseResource,
    type ScheduleCaseSpanKind, type ScheduleCasesOf, type ScheduleKindsShared,
} from "./event-kinds.js";
export { schedulePeriods, type SchedulePeriods, type SchedulePeriodsConfig } from "./periods.js";
export { type ScheduleNewValues } from "./values.js";
export {
    SCHEDULE_DEF, scheduleResources, type ScheduleResourceAccessor, type ScheduleResourceAccessors, type ScheduleResourceKind,
    type ScheduleResourcesConfig,
} from "./resources.js";
export { scheduleDays, scheduleUnscheduled } from "./days.js";
export { SchedulePatchTypeFor, schedulePatch, type SchedulePatchInput, type SchedulePatchOf } from "./patch.js";

/**
 * The checks a builder makes across its slots: at least one event kind;
 * each a `Schedule.events` kind, each resource a `Schedule.resources` one;
 * and each slot an event kind's resource names, there and keyed by String,
 * the keys its resource field holds.
 *
 * @param resources - The builder's resource kinds, by slot
 * @param events - Its event kinds, by slot
 * @param builder - The builder, for the refusals (`Calendar.Builder`, `Plan`)
 * @throws {Error} Naming the slot and the remedy
 */
export function scheduleCheck(
    resources: Readonly<Record<string, ScheduleResourceKind<EastType, EastType>>>,
    events: Readonly<Record<string, ScheduleEventKind<EastType, EastType>>>,
    builder: string,
): void {
    for (const [slot, kind] of Object.entries(resources)) {
        if ((kind as { [SCHEDULE_DEF]?: string } | undefined)?.[SCHEDULE_DEF] !== "resources") {
            throw new Error(`${builder}: resources.${slot} is a resource kind — Schedule.resources(rows, { name, icon, label })`);
        }
    }
    // Each kind's own faults before where it lands: the refusal names the first change to make.
    scheduleEventKindsCheck(events, builder);
    for (const [slot, kind] of Object.entries(events)) {
        if (kind.axis === "number") {
            const fieldDesc = kind.instant
                ? `\`at\` ("${kind.times.start}")`
                : `\`start\` ("${kind.times.start}") and \`end\` ("${kind.times.end}")`;
            throw new Error(`${builder}: events.${slot}'s ${fieldDesc} holds Float — the ${builder} schedules events in time (DateTime) and cannot take numeric event kinds; use Plan with Plan.axis.number(...) or DateTime fields`);
        }
    }
    for (const [slot, kind] of Object.entries(events)) {
        const role = kind.resource;
        if (role === undefined) continue;
        for (const s of role.slots) {
            const target = resources[s.slot];
            if (target === undefined) {
                throw new Error(`${builder}: events.${slot}'s resource names the slot "${s.slot}", and \`resources\` has no slot of that name (${Object.keys(resources).join(", ") || "none"})`);
            }
            if (!isTypeEqual(s.key, StringType)) {
                const at = s.case === undefined ? `field "${role.field}"` : `field "${role.field}"'s case "${s.case}"`;
                const perCaseHint = s.case === undefined && s.key.type === "Variant"
                    && !(Object.keys(s.key.cases).length === 2 && s.key.cases.none?.type === "Null" && s.key.cases.some !== undefined)
                    && Object.values(s.key.cases as Record<string, EastType>).every((c) => isTypeEqual(c, StringType))
                    ? ` — "${role.field}" is a variant whose cases hold Strings, so name a resource slot per case: of: { ${Object.keys(s.key.cases).map((c) => `${c}: "…"`).join(", ")} }`
                    : " — give a String resource field";
                throw new Error(`${builder}: events.${slot}'s resource ${at} holds ${printType(s.key)}, and ${builder} names resources by String keys${perCaseHint}`);
            }
            if (!isTypeEqual(target.keyType, StringType)) {
                throw new Error(`${builder}: events.${slot}'s resource field holds String keys of resources.${s.slot}, which is keyed by ${printType(target.keyType)} — key the resources by String`);
            }
        }
    }
}

/**
 * The check a builder makes of its event kinds alone: at least one, each a `Schedule.events` kind — {@link scheduleCheck}'s
 * first, and the whole of a Plan's, which takes no resource kinds: its rows are its resources (#1541).
 *
 * @param events - The builder's event kinds, by slot
 * @param builder - The builder, for the refusals (`Calendar.Builder`, `Plan`)
 * @throws {Error} Naming the slot and the remedy: none at all, or one that is no `Schedule.events` kind
 */
export function scheduleEventKindsCheck(events: Readonly<Record<string, ScheduleEventKind<EastType, EastType>>>, builder: string): void {
    const kinds = Object.entries(events);
    if (kinds.length === 0) {
        throw new Error(`${builder}: \`events\` declares at least one event kind — Schedule.events(record, { … }) under its slot name`);
    }
    for (const [slot, kind] of kinds) {
        if ((kind as { [SCHEDULE_DEF]?: string } | undefined)?.[SCHEDULE_DEF] !== "events") {
            throw new Error(`${builder}: events.${slot} is an event kind — Schedule.events(record, { … })`);
        }
    }
}

/**
 * The check a builder that draws each event's title makes (#1367): every
 * event kind gives its `title`, a String field of its row or a function of
 * it, which `Schedule.events` takes as optional for the builders that draw none.
 *
 * @param events - The builder's event kinds, by slot
 * @param builder - The builder, for the refusal (`Calendar`, `Plan`)
 * @throws {Error} Naming the slot of a kind with no title
 */
export function scheduleTitled(events: Readonly<Record<string, ScheduleEventKind<EastType, EastType>>>, builder: string): void {
    for (const [slot, kind] of Object.entries(events)) {
        if (!kind.titled) {
            throw new Error(`${builder}: events.${slot} has no title — the ${builder} draws each event's title: give the kind a \`title\`, a String field of its row or a function of it`);
        }
    }
}

/**
 * The type of the {@link Schedule} namespace — declared explicitly so the
 * declaration emit stays within TypeScript's serialization limit.
 */
export interface ScheduleNamespace {
    /** One event kind: a record of its own, bound with its patch mutation. */
    events: typeof scheduleEvents & {
        /** An event kind per case of a variant field of one record's rows, each drawn its own way, sharing the record's session (#1769). */
        kinds: typeof scheduleEventKinds;
    };
    /** What a builder publishes: the app's record of periods, bound with its patch mutation, its status a field of the app's. */
    periods: typeof schedulePeriods;
    /** Reads typed templates from bound keyed data. */
    templates: typeof scheduleTemplates;
    /** One resource kind, read from keyed rows. */
    resources: typeof scheduleResources;
    /** The inspector's typed form: east-ui's `Fields`. */
    field: FieldsNamespace;
    /** What a library card dropped on an event sets: a patch over an event kind's row type, every field an `Option`. */
    patch: typeof schedulePatch;
    /** The days an event touches: what a day index files it under. */
    days: typeof scheduleDays;
    /** What a backlog index files a row under: its due date while it has no start. */
    unscheduled: typeof scheduleUnscheduled;
    /** What an author meets. */
    Types: {
        /** A resource: its kind's slot name and its key's text. */
        ResourceRef: typeof ScheduleResourceRefType;
        /** An event: its kind's slot name and its record key's text. */
        EventRef: typeof ScheduleEventRefType;
        /** How one case of a status shows. */
        Status: typeof ScheduleStatusType;
        /** `StatusCases(V)`: one Status per case of a status variant. */
        StatusCases: typeof ScheduleStatusCasesFor;
        /** A time of day. */
        Clock: typeof ScheduleClockType;
        /** An event's position on its axis: a UTC time or a Float. */
        Instant: typeof ScheduleInstantType;
        /** How long something takes. */
        Duration: typeof ScheduleDurationType;
        /** Where a drop would put an event: what a builder's `canDrop` is asked. */
        Candidate: typeof ScheduleCandidateType;
        /** `Patch(R)`: a patch over an event kind's row type, every field an `Option` — what `Schedule.patch` builds. */
        Patch: typeof SchedulePatchTypeFor;
        /** One verdict of a fit: it fits, with its score and reason, or it is refused — the Allocation's and the Roster's. */
        Fit: typeof ScheduleFitType;
        /** Why something does not fit, and what a run of refusals gathers into its label. */
        Refusal: typeof ScheduleRefusalType;
        /** A period's new row, its start: what the periods' `values` gives its own fields from (#1526). */
        NewPeriod: typeof ScheduleNewPeriodType;
        /**
         * A duty's roles, as the Roster reads them from the app's row (#1367): what an app's function makes of the duties it
         * reads, for `Roster.Types.FitContext` (east-workspace#1624).
         */
        RosterRoles: typeof ScheduleRosterRolesType;
        /**
         * A booking's roles, as the Allocation reads them from the app's row (#1367): what an app's function makes of the bookings it
         * reads, for `Allocation.Types.FitContext` (east-workspace#1624).
         */
        AllocationRoles: typeof ScheduleAllocationRolesType;
    };
}

/**
 * The event and resource kinds the Calendar and Plan's builder share (see the
 * module docs).
 */
export const Schedule: ScheduleNamespace = {
    events: Object.assign(scheduleEvents, { kinds: scheduleEventKinds }),
    periods: schedulePeriods,
    templates: scheduleTemplates,
    resources: scheduleResources,
    field: Fields,
    patch: schedulePatch,
    days: scheduleDays,
    unscheduled: scheduleUnscheduled,
    Types: {
        ResourceRef: ScheduleResourceRefType,
        EventRef: ScheduleEventRefType,
        Status: ScheduleStatusType,
        StatusCases: ScheduleStatusCasesFor,
        Clock: ScheduleClockType,
        Instant: ScheduleInstantType,
        Duration: ScheduleDurationType,
        Candidate: ScheduleCandidateType,
        Patch: SchedulePatchTypeFor,
        Fit: ScheduleFitType,
        Refusal: ScheduleRefusalType,
        NewPeriod: ScheduleNewPeriodType,
        RosterRoles: ScheduleRosterRolesType,
        AllocationRoles: ScheduleAllocationRolesType,
    },
};

/**
 * The type of {@link ScheduleInternal}: the public namespace, the checks
 * across a builder's slots, and the kinds' wire.
 */
export interface ScheduleInternalNamespace extends Omit<ScheduleNamespace, "Types"> {
    /** The checks across a builder's slots. */
    check: typeof scheduleCheck;
    /** What an author meets, and the kinds' wire. */
    Types: ScheduleNamespace["Types"] & {
        /** One event kind, closed. */
        Kind: typeof ScheduleKindType;
        /** Which axis an event kind sits on: time or number. */
        Axis: typeof ScheduleAxisType;
        /** One resource kind, its rows resolved. */
        Resources: typeof ScheduleResourcesType;
        /** One resource, resolved. */
        ResourceRow: typeof ScheduleResourceRowType;
        /** One event, as every view draws it. */
        Item: typeof ScheduleItemType;
        /** One gesture. */
        Gesture: typeof ScheduleGestureType;
        /** One gesture, written into one entry. */
        Write: typeof ScheduleWriteType;
        /** One template. */
        Template: typeof ScheduleTemplateType;
        /** The drafts a seam reads, by entry id. */
        Drafts: typeof ScheduleDraftsType;
        /** One drafted entry, as `ready` reads it. */
        ReadyEntry: typeof ScheduleReadyEntryType;
        /** Whether two events of a kind on one resource at once are a conflict. */
        Overlaps: typeof ScheduleOverlapsType;
        /** One event kind as Plan's builder takes it. */
        PlanKind: typeof PlanEventKindType;
        /** One event as Plan draws it. */
        PlanItem: typeof PlanEventItemType;
        /** One event read by its key: as Plan draws it, and its row (#1197). */
        PlanRead: typeof PlanEventReadType;
        /** The fields an event kind's roles read on a Plan. */
        PlanRoles: typeof PlanEventRolesType;
        /** One stored duty: its roles, its colours and its row. */
        RosterEntry: typeof ScheduleRosterEntryType;
        /** One drafted duty, read from its bytes: its roles and its colours. */
        RosterRead: typeof ScheduleRosterReadType;
        /** One event kind as the Roster takes it. */
        RosterKind: typeof ScheduleRosterKindType;
        /** One stored booking: its roles, its end and its landings among them, its colours and its row. */
        AllocationEntry: typeof ScheduleAllocationBookingEntryType;
        /** One drafted booking, read from its bytes: its roles and its colours. */
        AllocationRead: typeof ScheduleAllocationBookingReadType;
        /** One event kind as the Allocation takes it. */
        AllocationKind: typeof ScheduleAllocationBookingKindType;
        /** A period's status, as a builder reads it from the app's status field (#1367). */
        PeriodStatus: typeof SchedulePeriodStatusType;
        /** What a builder publishes, closed. */
        PeriodsKind: typeof SchedulePeriodsKindType;
    };
}

/**
 * `Schedule` for builders and renderers: the public namespace, the checks
 * across slots, and the kinds' wire (`@elaraai/e3-ui/internal`).
 */
export const ScheduleInternal: ScheduleInternalNamespace = {
    ...Schedule,
    check: scheduleCheck,
    Types: {
        ...Schedule.Types,
        Kind: ScheduleKindType,
        Axis: ScheduleAxisType,
        Resources: ScheduleResourcesType,
        ResourceRow: ScheduleResourceRowType,
        Item: ScheduleItemType,
        Gesture: ScheduleGestureType,
        Write: ScheduleWriteType,
        Template: ScheduleTemplateType,
        Drafts: ScheduleDraftsType,
        ReadyEntry: ScheduleReadyEntryType,
        Overlaps: ScheduleOverlapsType,
        PlanKind: PlanEventKindType,
        PlanItem: PlanEventItemType,
        PlanRead: PlanEventReadType,
        PlanRoles: PlanEventRolesType,
        RosterEntry: ScheduleRosterEntryType,
        RosterRead: ScheduleRosterReadType,
        RosterKind: ScheduleRosterKindType,
        AllocationEntry: ScheduleAllocationBookingEntryType,
        AllocationRead: ScheduleAllocationBookingReadType,
        AllocationKind: ScheduleAllocationBookingKindType,
        PeriodStatus: SchedulePeriodStatusType,
        PeriodsKind: SchedulePeriodsKindType,
    },
};
