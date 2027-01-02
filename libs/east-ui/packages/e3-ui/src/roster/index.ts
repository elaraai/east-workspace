/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `<Roster>` (#1368, `Builder Interfaces Spec.md` §5): staffing over the
 * app's own records, in the renderer's BuilderFrame. It writes the app's
 * duties through the duty kind's roles (`Schedule.events`), reads its people
 * and agencies (`Schedule.resources`), publishes its weeks or its days
 * (`Schedule.periods`) and writes its targets (`Roster.targets`), with the
 * lists it reads over the app's rows (`Roster.shifts`, `groups`, `positions`,
 * `activities`, `proposals`, and the People layout's `patterns`, #1406). It
 * stores nothing in a shape of its own.
 *
 * The tag validates, builds the people and agencies from their kinds'
 * accessors, and assembles the closed payload; it composes no East UI
 * component and emits no layout, session or gesture program. The app's duty
 * row type `R` crosses the payload as beast2 bytes, as Schedule's kinds' rows
 * do: the app's `pay` and `check` over bytes at `PayRequest(R)` and
 * `CheckContext(R)` — or, over a reference record the slice's `reference`
 * source reads (#1551), `CheckContext(R, P)`, its rows crossing as bytes beside
 * their type. The fit's and the optimiser's bindings are checked against their
 * request and answer, neither of which carries a row (east-workspace#1622,
 * #1624).
 * The renderer compiles the Roster's functions over `R`, the duty kind's
 * `rowType`.
 *
 * @packageDocumentation
 */

import {
    ArrayType, BlobType, BooleanType, DateTimeType, DictType, East, Expr, FunctionType, NullType, OptionType, SetType, StringType, StructType, VariantType,
    isTypeEqual, none, printType, some, variant,
    type EastType, type ExprType, type SubtypeExprOrValue,
} from "@elaraai/east";
import { EastUI, type UIElement } from "@elaraai/east-ui";
import { RecordSlicesChromeType, RowSourceType, type RecordSlicesChromeOptions } from "@elaraai/east-ui/internal";
import { FuncBindingType, boundFuncSignature, type BoundDraftsFunc, type BoundFunc } from "../bind/func.js";
import { initialColorOf } from "../color/resolve.js";
import { scheduleCheck } from "../schedule/index.js";
import type { ScheduleEventKind } from "../schedule/events.js";
import { ScheduleAuthorTabType, buildScheduleTab } from "../schedule/library.js";
import type { SchedulePeriods } from "../schedule/periods.js";
import type { ScheduleResourceKind } from "../schedule/resources.js";
import { ScheduleClockType, SchedulePeriodType, SchedulePeriodsKindType, ScheduleRosterKindType, ScheduleRosterNewDutyType } from "../schedule/types.js";
import { OptimisePeriodType, optimiseBinding, type OptimiseHandle } from "../utils/optimise.js";
import { SCHEDULE_REFERENCE, ScheduleReferenceType, referenceCheckRefusal, referenceRowType, scheduleReference } from "../schedule/reference.js";
import { recordSources } from "../utils/record-sources.js";
import { ToolbarItemsType, toolbarItemsOf, type ToolbarItemDeclaration } from "../utils/toolbar-items.js";
import { firstView, literalViews, viewsProp, type ViewsProp } from "../utils/views.js";
import { rosterCoverage, rosterWeekHours } from "./coverage.js";
import { rosterAnswer, rosterFit } from "./fit.js";
import { rosterActivitiesTab, rosterLibraryTab, rosterPatternsTab, rosterPeopleTab, type RosterLibraryTab } from "./library.js";
import {
    isRosterList, rosterActivities, rosterGroups, rosterPatterns, rosterPositions, rosterProposals, rosterShifts,
    type RosterGroups, type RosterListKind, type RosterPatterns, type RosterPositions, type RosterProposals, type RosterShifts,
} from "./lists.js";
import { rosterCheck, rosterRest } from "./rules.js";
import { rosterSlotOf, rosterWindow } from "./times.js";
import { isRosterTargets, rosterTargets, type RosterTargets } from "./targets.js";
import * as T from "./types.js";

// ============================================================================
// The payload
// ============================================================================

/** Roster's layout: group shifts, or people across the week or the month. */
export const RosterLayoutType = VariantType({ shifts: NullType, people: NullType });
/** Roster's displayed period: Shifts shows a day or a week, People a week or a month (#1406); each layout keeps its own. The builders' one period. */
export const RosterPeriodType = SchedulePeriodType;
/** The layouts, in the switch's order. */
const ROSTER_LAYOUTS = ["shifts", "people"] as const;
/** The periods each layout takes, in the Period segment's order. */
export const ROSTER_LAYOUT_PERIODS: Readonly<Record<"shifts" | "people", readonly ("day" | "week" | "month")[]>> = { shifts: ["day", "week"], people: ["week", "month"] };
/** Whether a People tile shows the shift's hours always, or only a duty's own times where they differ from the shift's (#1406). */
export const RosterTileTimesType = VariantType({ always: NullType, different: NullType });
/**
 * A declared library tab: the People tab, the Activities tab, the Patterns tab — the app's week patterns under the name
 * and icon `Roster.patterns` gives (#1406) — or an app's tab, its cards resolved over the duty kind.
 */
export const RosterLibraryTabType = VariantType({
    people: NullType, activities: NullType, patterns: StructType({ name: StringType, icon: StringType }), tab: ScheduleAuthorTabType,
});

/**
 * The Roster's own words for who is on it, each the app's where it gives one (#1516).
 *
 * @property permanent - People and hours that are not agency: the legend, the inspector, the coverage bar
 * @property permanentShort - Its short form in the coverage detail
 * @property agency - A person whose `agency` accessor is true, and their hours
 * @property agencyShort - Its short form: the coverage detail, and the badge beside an agency person's name — in the People layout, and on a Shifts chip, a request's too (#1566)
 * @property leads - The group of people in a lead position that day: the People tab, and a Find's needs
 * @property others - The group of the others rostered that day
 * @property trainers - A Find's needs' group of trainers
 * @property available - The group of people not rostered that day, from the weekday's short name
 * @property requests - The name of the People layout's row of agency requests: its name cell, its month cells' label and the
 *   phone's cards (#1566)
 * @property demand - The heading of the People layout's work requirement: each shift's hours needed against those rostered,
 *   over the people (#1568)
 * @property noGroup - What a duty in no group yet is in (#1548): its tile in the People layout, the Shifts layout's band of
 *   them, and the inspector's choice of group
 */
export const RosterVocabularyType = StructType({
    permanent: StringType, permanentShort: StringType, agency: StringType, agencyShort: StringType, leads: StringType, others: StringType, trainers: StringType,
    available: FunctionType([StringType], StringType), requests: StringType, demand: StringType, noGroup: StringType,
});

/**
 * The app's optimiser as the Roster's payload carries it (#1553): its binding,
 * and the form its function takes, which the tag reads from its type.
 *
 * @property binding - The binding, which names the function
 * @property edges - Whether it may change the duties at the week's edges: asked `Roster.Types.OptimiseRequest({ edges: true })`, with the keys of those it must leave, at the duties' key type
 */
export const RosterOptimiseBindingType = StructType({ binding: FuncBindingType, edges: BooleanType });
/** Type representing {@link RosterOptimiseBindingType}. */
export type RosterOptimiseBindingType = typeof RosterOptimiseBindingType;

/**
 * The closed renderer payload. BuilderFrame is internal to the renderer.
 * @property duty - The duty kind: the app's duties read and written through their roles, over bytes at the row type
 * @property people - Every person, from the `people` resource kind's accessors: the calculation scope, whatever the slice shows
 * @property agencies - Every agency, from the `agencies` resource kind's
 * @property periods - The app's weeks, or its days, as their `every` says (#1550): their status and dismissals, and Publish; `none`, no Publish
 * @property targets - The app's targets, a row per slot; `none`, no slot has a target
 * @property groups - The groups, in their order
 * @property shifts - The shifts, in their order, each with its colour token, or none (#1406)
 * @property activities - Every activity: each group's skills and the duties of no group
 * @property positions - The positions, in their order; none for a duty kind with no `position` role
 * @property proposals - The app's suggestions, in key order
 * @property patterns - The app's week patterns, in their order (#1406); none without `patterns`
 * @property rules - The built-in rules
 * @property pay - The app's pay, from a `PayRequest(R)` as bytes to each duty's cost by code; `none`, no costs show
 * @property currency - How costs print
 * @property check - The app's issues, from a `CheckContext(R)` as bytes — or, with `reference`, a `CheckContext(R, P)`
 * @property reference - The reference record the app's check reads (#1551): its rows in a window, through the slice's `reference` source, as bytes beside their type; `none` without one
 * @property fit - The app's fit, by its `e3.function`'s name and the records it lists in `drafts` (#1334, east-workspace#1624): who fits a Find fix's need, asked with the Roster's unsaved edits of those records as drafts; `none`, no Find fix is offered
 * @property optimise - The app's optimiser, by its `e3.function`'s name, and whether it takes the duties at the week's edges (#1553): what the Elara eye calls over the week in view, its result one edit of the session; `none`, no eye (#1409)
 * @property initialColor - The colouring of the duties' `colorings` it starts with, by its name (east-workspace#2172); `none`, none of them
 * @property colorReadOnly - Whether its colours are the app's alone: a person picks what to colour by, and changes none of them (east-workspace#2172)
 * @property toolbarItems - The app's own items in its toolbar (east-workspace#1844), in the order given; none, the Roster's own alone
 * @property library - The library's tabs, in order
 * @property inspector - Whether the inspector pane shows
 * @property narrowed - Each narrowed source's keys, paged through its part of `slice`: the people, the activities and the patterns that show (#1342)
 * @property slice - The narrowing's chrome: a Slice over the duties', the targets', the staff's and the activities' records, one rail
 * @property settings - The first view and the view settings: the layout, the layouts the instance offers (empty, every one), its period, the periods it offers (empty, every one its layout takes), the date, the week's start, the density, the chip skills, the requirement rows, read-only, whether its Autosave begins on (`autosave`), the People layout's `tileTimes` and `letters` (#1406), whether it lists its people under their groups' bands (`peopleBands`, #1567), and whether its toolbar holds Search Records (`searchRecords`, #1885)
 * @property vocabulary - The Roster's own words for who is on it (#1516), today's where the app gives none
 * @property id - The viewer's identity
 */
export const RosterPayloadType = StructType({
    duty: ScheduleRosterKindType,
    people: ArrayType(T.RosterPersonType),
    agencies: ArrayType(T.RosterAgencyType),
    periods: OptionType(SchedulePeriodsKindType),
    targets: OptionType(T.RosterTargetsKindType),
    groups: ArrayType(T.RosterGroupType),
    shifts: ArrayType(T.RosterShiftType),
    activities: ArrayType(T.RosterSkillType),
    positions: ArrayType(T.RosterPositionType),
    proposals: ArrayType(T.RosterProposalType),
    patterns: ArrayType(T.RosterPatternType),
    rules: T.RosterRulesType,
    pay: OptionType(FunctionType([BlobType], T.RosterPayType)),
    currency: OptionType(StringType),
    check: OptionType(FunctionType([BlobType], ArrayType(T.RosterIssueType))),
    reference: OptionType(ScheduleReferenceType),
    fit: OptionType(FuncBindingType),
    optimise: OptionType(RosterOptimiseBindingType),
    initialColor: OptionType(StringType),
    colorReadOnly: BooleanType,
    toolbarItems: ToolbarItemsType,
    library: ArrayType(RosterLibraryTabType),
    inspector: BooleanType,
    narrowed: StructType({
        people: OptionType(RowSourceType(ArrayType(StringType))), activities: OptionType(RowSourceType(ArrayType(StringType))),
        patterns: OptionType(RowSourceType(ArrayType(StringType))),
    }),
    slice: OptionType(RecordSlicesChromeType),
    settings: StructType({
        layout: RosterLayoutType, views: ArrayType(RosterLayoutType), period: RosterPeriodType, viewPeriods: ArrayType(RosterPeriodType), date: OptionType(DateTimeType),
        weekStart: VariantType({ monday: NullType, sunday: NullType }),
        density: VariantType({ compact: NullType, comfortable: NullType }), chipSkills: BooleanType, requirements: BooleanType, readOnly: BooleanType,
        autosave: BooleanType, tileTimes: RosterTileTimesType, letters: BooleanType, peopleBands: BooleanType, searchRecords: BooleanType,
    }),
    vocabulary: RosterVocabularyType,
    id: OptionType(StringType),
});
/** Carrier registered by e3-ui-components. */
export const RosterComponent = EastUI.component("Roster", RosterPayloadType, { optional: true });

// ============================================================================
// The props
// ============================================================================

/**
 * The Roster's own words for who is on it (#1516): every one optional, an omitted one today's. A fit's reason is the fit's
 * own, which runs on e3: `Roster.fit({ notALead })`.
 */
export interface RosterVocabulary {
    /** People and hours that are not agency: "Permanent" (legend, inspector, coverage bar). */
    permanent?: SubtypeExprOrValue<StringType>;
    /** Its short form in the coverage detail: "perm". */
    permanentShort?: SubtypeExprOrValue<StringType>;
    /** A person whose `agency` accessor is true, and their hours: "Agency staff". */
    agency?: SubtypeExprOrValue<StringType>;
    /** Its short form in the coverage detail, and the badge beside an agency person's name in the People layout: "agency". */
    agencyShort?: SubtypeExprOrValue<StringType>;
    /** The group of people in a lead position that day (People tab, needs): "Leads". */
    leads?: SubtypeExprOrValue<StringType>;
    /** The group of the others rostered that day: "Associates". */
    others?: SubtypeExprOrValue<StringType>;
    /** The needs group of trainers: "Trainers". */
    trainers?: SubtypeExprOrValue<StringType>;
    /** The group of people not rostered that day, from the weekday's short name ("Mon"): `Off ${weekday} · available`. */
    available?: SubtypeExprOrValue<FunctionType<[StringType], StringType>>;
    /** The name of the People layout's row of agency requests (its name cell, its month cells, the phone's cards): "Agency requests". */
    requests?: SubtypeExprOrValue<StringType>;
    /** The heading of the People layout's work requirement, over each shift's hours needed and rostered: "Work requirement". */
    demand?: SubtypeExprOrValue<StringType>;
    /** What a duty in no group yet is in (#1548) — its tile, the Shifts layout's band, the inspector's choice of group: "No group". */
    noGroup?: SubtypeExprOrValue<StringType>;
}

/**
 * The Roster's props (§5.1).
 *
 * @typeParam R - The app's duty row type: the duty kind's row
 * @typeParam P - The row type of the reference record the app's `check` reads (#1551), the slice's `reference` source's; none without one
 */
export interface RosterProps<R extends EastType = EastType, P extends EastType = never> {
    /** Exactly one event kind, the duties: `{ duty: Schedule.events(Record.bind(duties), { start, end, resource, shift, group, … }) }`. */
    events: Readonly<Record<string, ScheduleEventKind<EastType, R>>>;
    /**
     * Who is rostered: `people`, the staff — `Schedule.resources(staff.read(), { name, icon, label, group, … })`, every
     * person the calculation scope — and optionally `agencies`, whom positions are requested from.
     */
    resources: { readonly people: ScheduleResourceKind<EastType, EastType>; readonly agencies?: ScheduleResourceKind<EastType, EastType> };
    /**
     * What it publishes (#1550): the app's weeks, `Schedule.periods(Record.bind(weeks), { every: "week", status, dismissed? })`,
     * each keyed by its first day as `week` says, Publish writing the week in view; or its days, `{ every: "day", … }`, each
     * keyed by its UTC day, Publish writing the day in view in Shifts' Day, else each day of the week that takes edits — a
     * draft, or not started — as one request. A published day is read-only in every layout and period while the other days
     * of its week take edits, and a proposal rejected is kept on its own day's row. Omitted, no Publish.
     */
    periods?: SchedulePeriods;
    /** The app's targets, a row per slot: `Roster.targets(Record.bind(cover), { day, group, shift, positions, hours })`. */
    targets?: RosterTargets;
    /** The shifts: `Roster.shifts(rows, { label, code, start, hours, order?, color? })`; `color` an `Option<ColorToken>`, the People tiles' fill (#1406). */
    shifts: RosterShifts;
    /** The groups: `Roster.groups(rows, { label, order? })`. */
    groups: RosterGroups;
    /** The positions: `Roster.positions(rows, { label, code, lead, order? })`; taken only beside a duty kind with a `position` role. */
    positions?: RosterPositions;
    /**
     * Every activity, commonly `Roster.activities(bound.read(), accessors)` over a keyed activities record: each group's skills
     * (an activity of that group) and the duties every group shares (an activity of none). Coverage and checks read every one.
     */
    activities?: SubtypeExprOrValue<ArrayType<T.RosterSkillType>>;
    /** The app's suggestions: `Roster.proposals(rows, { person, day, group, shift, reason })`. */
    proposals?: RosterProposals;
    /**
     * The app's week patterns (#1406): `Roster.patterns(rows, { name, icon?, label, days, order? })` — the cards of the tab `name`
     * titles (`Roster.library.patterns()`), and what a drop on a person's week applies: seven days from the week's first day,
     * each a shift's key or none for a day off. Omitted, no patterns and no tab.
     */
    patterns?: RosterPatterns;
    /**
     * The app's pay (§5.6): an East function from `Roster.Types.PayRequest(R)` — one person's duties for the week, or one agency's
     * requests — to `Roster.Types.Pay`, each duty's cost by the app's own pay codes. Asked a person at a time; omitted, no costs show.
     */
    pay?: SubtypeExprOrValue<FunctionType<[T.RosterPayRequestTypeFor<R>], T.RosterPayType>>;
    /** How costs print, an ISO 4217 code (`"EUR"`); required with `pay`. */
    currency?: string;
    /** The built-in rules, plain values: ten hours' rest, and the lead (with positions), trainer and skill checks, by default. */
    rules?: { rest?: number; lead?: boolean; trainer?: boolean; skill?: boolean };
    /**
     * The app's issues over the complete draft: an East function from `Roster.Types.CheckContext(R)` to `Array<Roster.Types.Issue>`
     * — or, beside the slice's `reference` source (#1551), from `Roster.Types.CheckContext(R, P)`, `P` the reference record's row
     * type, which holds as `reference` the record's rows in the week's window, by key: a rota the duties carry out, which the
     * check holds the week to. A slice with a `reference` source takes a check over it, and one without takes none over one.
     */
    check?: SubtypeExprOrValue<FunctionType<[T.RosterCheckContextTypeFor<R>], ArrayType<typeof T.RosterIssueType>>>
        | SubtypeExprOrValue<FunctionType<[T.RosterReferenceCheckContextTypeFor<R, P>], ArrayType<typeof T.RosterIssueType>>>;
    /**
     * The app's fit (#1334, east-workspace#1624): `Func.bind` of its `e3.function` from `Roster.Types.FitRequest` — the need, the
     * slot, the week's first day and the page's scope, no row — to `Roster.Types.FitResult`. A Find fix (find a lead, a trainer,
     * skilled staff) asks it who fits the issue's need on its slot, and the People tab shows its fits best first, each with its
     * reason, among what the rail shows; a person the answer does not name is not listed. The function reads the week's duties
     * through the duty record's indexes (over `Roster.window`), the people it asks about and the configuration from the app's own
     * records; it lists in its `drafts` each record it reads that the Roster edits — the duties', the targets' and the periods' —
     * and reads them with the Roster's unsaved edits laid over them. `Roster.fit()` is the ready-made rule over one person
     * against the week (`Roster.Types.Candidate()`), and `Roster.answer()` maps a rule over every person of what the function
     * read (`Roster.Types.FitContext()`): each made over the duties' key type, `{ key: IntegerType }` for duties keyed by
     * number (east-workspace#1709). Omitted, no Find fix is offered; `Roster.check(R)` still reports the issue. The Roster
     * checks the handle at build, naming what it asks and answers.
     */
    fit?: BoundFunc<[typeof T.RosterFitRequestType], typeof T.RosterFitResultType> | BoundDraftsFunc<[typeof T.RosterFitRequestType], typeof T.RosterFitResultType>;
    /**
     * The app's optimiser (#1409, east-workspace#1622): `Func.bind` of its `e3.function` from `Roster.Types.OptimiseRequest()` —
     * the week in view, the run's number and the rail's narrowing, no row — to `Roster.Types.OptimiseResult(D)`, a patch of the
     * duties' record `D`. The function reads the duties through the record's indexes and the targets, the staff and the
     * configuration from the app's own records; it lists in its `drafts` each record it reads that the Roster edits — the duties,
     * the targets and the periods — and reads them with the Roster's unsaved edits laid over them. The Elara eye in the toolbar
     * calls it once per run; its answer lands in the session as one edit, which one Undo reverts and Save commits with
     * everything else. Omitted, no eye.
     *
     * One from `Roster.Types.OptimiseRequest({ edges: true })` may change the duties at the week's edges (#1553): its request
     * carries `fixed`, the keys of those its answer must leave as they are, and its one patch can change, remove or add a duty
     * at an edge, in the run's one step; one that changes or removes a fixed duty, or puts one in a week that takes no edit, is
     * refused, naming it. `fixed` holds the duties' keys at their own type, which `key` names for duties keyed by other than
     * String: `Roster.Types.OptimiseRequest({ edges: true, key: IntegerType })`. The Roster reads which form it takes from its
     * type, and checks the handle at build, naming what it asks and answers.
     */
    optimise?: OptimiseHandle;
    /**
     * The colouring its Colour by control starts with, by its name in the duty kind's `color`. Left out, its duties are
     * drawn with none until a person picks one; a person's own pick, once made, stands over it.
     */
    initialColor?: string;
    /**
     * Whether its colours are the app's alone; off by default. On, a person still picks what to colour by, and changes no
     * colour and no end: the menu lists the colourings and opens nothing under them, and what they changed before is not used.
     */
    colorReadOnly?: SubtypeExprOrValue<BooleanType>;
    /**
     * Items of the app's own in the toolbar (east-workspace#1844), each declared with `Toolbar.button`,
     * `Toolbar.segment` or `Toolbar.component` under a key of its own: the option every builder takes. A start item
     * leads the row, before the rail and the Roster's own items; an end item stands after them, before the Elara eye
     * and the history — the Roster's own Publish, which follows the history, stays last; items at one end keep the
     * order given. Each is drawn with the Roster's own parts and folds with them — a button to its icon, a segmented
     * choice to a menu chip — after every step of the Roster's own, unless it gives a `rank`. Where the row still does
     * not fit, the buttons and the choices gather in one More menu before the history, whose lines do what the controls
     * do, and return to the row as it widens; a phone's row holds them in More. Left out, the toolbar is the Roster's own.
     */
    toolbarItems?: readonly ToolbarItemDeclaration[];
    /**
     * The narrowing: one `Slice.bindRecords`, a source per record it narrows — the duty kind's slot (its interval index from the
     * start to the end, its `range` the start field, which the Roster's navigation writes), `targets`, `people` and `activities`,
     * and any an app's tab names. Coverage, pay, checks and fits still read every duty of the week, person and activity.
     * Beside them, `reference` (#1551): a record the app's `check` reads, through an interval index led by no field, with a
     * `range` — `reference: { source: Data.bindPaged(rota, { indexes: ["rota_by_time"] }), range: "start" }`, the field the
     * Roster reads it over. The navigation writes the window into it as into the duties' source, and the check is given each
     * week's rows overlapping the week and the twelve hours either side, every one whatever choice its source holds. It narrows
     * nothing: the rail offers none of its fields, and nothing draws its rows.
     */
    slice?: RecordSlicesChromeOptions;
    /** Tabs to show; omitted, no library pane. */
    library?: readonly RosterLibraryTab[];
    /** Shows the inspector pane: the duty kind's own `inspector` and `Roster.targets`' `inspector` draw in it where given. */
    inspector?: boolean;
    /**
     * Initial view, persisted under id. Shifts takes `"day"` or `"week"` (`"day"` by default); People `"week"` or `"month"`
     * (`"week"` by default, #1406); a period its layout does not take is refused at build. Each layout keeps its own period per viewer.
     */
    view?: { layout?: "shifts" | "people"; period?: "day" | "week" | "month"; date?: SubtypeExprOrValue<DateTimeType> };
    /**
     * The layouts this instance offers: literal tags (`["people"]`), `Roster.Types.Layout` values, or an expression of an array
     * of them, which a page's state can choose as it runs. Omitted, or empty as the page runs, both. One left, no switch shows,
     * in any form of the toolbar; a layout left out is never drawn, so a viewer's kept view of it opens on the first offered.
     */
    views?: ViewsProp<typeof RosterLayoutType, "shifts" | "people">;
    /**
     * The periods this instance offers: literal tags (`["week"]`), `Roster.Types.Period` values, or an expression of an array of
     * them, which a page's state can choose as it runs. Omitted, or empty as the page runs, each layout's own — Day and Week for
     * Shifts, Week and Month for People. One left for the layout in view, no Period switch shows. A layout offering none of the
     * list keeps its own: written in the code, that is refused, naming the layout. (`periods` is what the Roster publishes.)
     */
    viewPeriods?: ViewsProp<typeof RosterPeriodType, "day" | "week" | "month">;
    /** Week boundary; Monday by default. */
    week?: { start?: "monday" | "sunday" };
    /** Assignment spacing; comfortable by default. */
    density?: "compact" | "comfortable";
    /** Shows held skill codes on assignment chips. */
    chipSkills?: SubtypeExprOrValue<BooleanType>;
    /**
     * Shows the targets against what is rostered (on by default): the Shifts layout's requirement rows, and the People
     * layout's work requirement — a lane a shift with a target, each day's hours rostered against those needed, opening to
     * its skills, under each group's band, or once over every group without bands (#1568). The viewer folds the work
     * requirement to one row by its heading, each day its hours summed and what its slots are short; the fold is kept (#2113).
     */
    requirements?: SubtypeExprOrValue<BooleanType>;
    /** Disables edits; published weeks are always read-only. */
    readOnly?: SubtypeExprOrValue<BooleanType>;
    /**
     * Whether Autosave — the switch in Save's menu — begins on; off by default. On, the Roster's changes are saved by
     * themselves a pause after the viewer's last act: never an optimiser's result, an Undo or a Redo, which wait for a
     * press of Save. A literal, or an expression data drives. The viewer's own choice, once made, is kept in their
     * browser for the data set and the Roster, and stands over it.
     */
    autosave?: SubtypeExprOrValue<BooleanType>;
    /** Whether a People tile shows the shift's hours (`06–14`) always, or only a duty's own times where they differ from the shift's (#1406); `"always"` by default. */
    tileTimes?: "always" | "different";
    /** Whether a month's marks carry the shift's letter — its code's first; the week, the Shifts layout and the patterns' cards draw the whole code (#1406, #1569); `true` by default. */
    letters?: boolean;
    /**
     * Whether the People layout lists its people under their home groups' bands (#1567); `true` by default. `false` lists
     * every person the narrowing shows in one list — by week, by month and on a phone — ranked as a group's are (its
     * leads, then the rest, then agency staff), with no band and nothing to fold, and every group's agency requests in
     * one row at its foot, each naming its group. A person keeps their home group for everything else: `+ Assign`'s
     * shifts, a Find's needs, the fit and the optimiser's request. The Shifts layout keeps its bands: they are its slots.
     */
    peopleBands?: SubtypeExprOrValue<BooleanType>;
    /**
     * Whether the toolbar holds Search Records, the box that finds a person by their key; on by default (#1885). Off, no
     * box is drawn at any width, a phone's included, and nothing of the search is read or asked of e3: every other item
     * of the toolbar stands where it stands on a Roster with no one to search. A literal, or an expression data drives.
     */
    searchRecords?: SubtypeExprOrValue<BooleanType>;
    /** The Roster's own words for who is on it, each optional: `{ permanent: "Employees", agency: "Contractors", others: "Colleagues" }` (#1516). */
    vocabulary?: RosterVocabulary;
    /** Stable viewer identity when multiple Rosters share a surface. */
    id?: string;
}

/** Today's words for the group of people not rostered that day. */
const ROSTER_AVAILABLE = East.function([StringType], StringType, (_$, weekday) => East.str`Off ${weekday} · available`);

/** The props §2 removed, each refused by name with the form that replaces it. */
const REMOVED: readonly (readonly [string, string])[] = [
    ["weeks", "`weeks` is gone — the Roster writes the app's own duties, events={{ duty: Schedule.events(Record.bind(duties), " +
        "{ start, end, resource, shift, group }) }}, and publishes the app's own weeks, periods={Schedule.periods(Record.bind(weeks), { every: \"week\", status })}"],
    ["window", "`window` is gone — the Roster reads a week's duties through the duty kind's source of its slice, an interval index from the start to the " +
        "end: slice={{ slice: Slice.bindRecords(key, { duty: { source: Data.bindPaged(duties, { indexes: [\"by_time\"] }), range: \"start\" } }) }}, the kind given " +
        "`entries`; or the record whole"],
    ["people", "`people` moves to `resources`: resources={{ people: Schedule.resources(staff.read(), { name, icon, label, group, … }) }}, every person's " +
        "position, skills, contract and flags its accessors"],
    ["agencies", "`agencies` moves to `resources`: resources={{ people, agencies: Schedule.resources(firms.read(), { name, icon, label }) }}"],
    ["forecast", "`forecast` is gone — the targets are the app's own record, which its forecast fills: " +
        "targets={Roster.targets(Record.bind(cover), { day, group, shift, positions, hours })}"],
    ["costs", "`costs` is gone — pay is the app's own, in its own pay codes: pay={…} currency=\"…\", an East function from " +
        "Roster.Types.PayRequest(R) to Roster.Types.Pay"],
    ["visiblePeople", "`visiblePeople` is gone — the Roster reads its people from `slice`'s `people` source: " +
        "slice={{ slice: Slice.bindRecords(key, { people, activities }) }}"],
    ["duties", "`duties` is gone — a duty is an activity of no group in `activities` (Roster.activities)"],
];

/** The lists the Roster reads, each its declaration's words and the Roster type whose values it replaced. */
const LISTS: readonly (readonly [RosterListKind, string, string])[] = [
    ["shifts", "Roster.shifts(rows, { label, code, start, hours, order?, color? }) over the app's shift rows", "Shift"],
    ["groups", "Roster.groups(rows, { label, order? }) over the app's group rows", "Group"],
    ["positions", "Roster.positions(rows, { label, code, lead, order? }) over the app's position rows", "Position"],
    ["proposals", "Roster.proposals(rows, { person, day, group, shift, reason }) over the app's suggestion rows", "Proposal"],
    ["patterns", "Roster.patterns(rows, { name, icon?, label, days, order? }) over the app's week pattern rows", "Pattern"],
];

/** A kind's accessor's value for a row, or `otherwise` when the kind has no such accessor. */
type Call = <T extends EastType>(fn: ExprType<FunctionType<[EastType, EastType], T>> | undefined, otherwise: SubtypeExprOrValue<T>) => SubtypeExprOrValue<T>;

/**
 * The people, built from the `people` resource kind's accessors, each called
 * once per row, in key order (§4.2).
 *
 * @param kind - The `people` resource kind, read whole
 * @returns Every person
 * @internal
 */
export function rosterPeopleOf(kind: ScheduleResourceKind<EastType, EastType>): ExprType<ArrayType<typeof T.RosterPersonType>> {
    const a = kind.accessors;
    const group = a.group!;
    const person = East.function([kind.rowType, kind.keyType], T.RosterPersonType, ($, row, key) => {
        const call: Call = (fn, otherwise) => {
            if (fn === undefined) return otherwise;
            const bound = $.const(fn);
            return bound(row as never, key as never) as never;
        };
        const labelOf = $.const(a.label);
        const groupOf = $.const(group);
        return {
            key: key as ExprType<StringType>, name: labelOf(row as never, key as never), group: groupOf(row as never, key as never),
            position: call(a.position, ""), skills: call(a.skills, East.value(new Set<string>(), SetType(StringType))),
            contract: call(a.contract, 0.0), agency: call(a.agency, false), trainer: call(a.trainer, false), trainee: call(a.trainee, false),
            usual: call(a.usual, East.value(none, OptionType(StringType))),
        };
    });
    return kind.source!.toArray(($, row, key) => {
        const make = $.const(person);
        return make(row as never, key as never);
    }) as unknown as ExprType<ArrayType<typeof T.RosterPersonType>>;
}

/**
 * The agencies, built from the `agencies` resource kind's accessors, in key order.
 *
 * @param kind - The `agencies` resource kind, read whole
 * @returns Every agency
 * @internal
 */
export function rosterAgenciesOf(kind: ScheduleResourceKind<EastType, EastType>): ExprType<ArrayType<typeof T.RosterAgencyType>> {
    const label = kind.accessors.label;
    const agency = East.function([kind.rowType, kind.keyType], T.RosterAgencyType, ($, row, key) => {
        const labelOf = $.const(label);
        return { key: key as ExprType<StringType>, name: labelOf(row as never, key as never) };
    });
    return kind.source!.toArray(($, row, key) => {
        const make = $.const(agency);
        return make(row as never, key as never);
    }) as unknown as ExprType<ArrayType<typeof T.RosterAgencyType>>;
}

/**
 * An app's function over a request of the duty row type, checked, then wrapped
 * so the request crosses as bytes.
 *
 * @param fn - The app's function
 * @param asks - The request type over the duty row type
 * @param answers - What it answers
 * @param refusal - What a function of another type is refused with, naming the prop
 * @returns The function over bytes
 * @throws {Error} With `refusal` when the function asks or answers another type
 */
function overBytes<O extends EastType>(fn: unknown, asks: EastType, answers: O, refusal: string): ExprType<FunctionType<[BlobType], O>> {
    const author = East.value(fn as SubtypeExprOrValue<FunctionType>) as ExprType<FunctionType>;
    const type = Expr.type(author as unknown as Expr) as EastType;
    if (type.type !== "Function" || type.inputs.length !== 1 || !isTypeEqual(type.inputs[0]!, asks) || !isTypeEqual(type.output, answers)) {
        throw new Error(refusal);
    }
    return East.function([BlobType], answers as EastType, ($, bytes) => {
        const call = $.const(author as unknown as ExprType<FunctionType<[EastType], EastType>>);
        return call(bytes.decodeBeast(asks, "v2"));
    }) as unknown as ExprType<FunctionType<[BlobType], O>>;
}

/**
 * The fit's binding, checked (#1334, east-workspace#1624): `Func.bind` of an `e3.function` from `Roster.Types.FitRequest` to
 * `Roster.Types.FitResult`, which lists in its `drafts` each record it reads that the Roster edits — the optimiser's check
 * (`utils/optimise.ts`), in the fit's words.
 *
 * @param fit - What the app passed as `fit`
 * @param edits - The records the Roster edits, each by its name in the deployed package: the duties', the targets' and the periods'
 * @returns The binding's descriptor, which names the function; evaluated, it fails where the function reads a record the
 *   Roster edits and does not list it in `drafts`
 * @throws {Error} When it is not a `Func.bind` handle, or its function asks or answers another type, naming it
 * @internal
 */
export function rosterFitBinding(fit: unknown, edits: readonly ExprType<StringType>[]): ExprType<typeof FuncBindingType> {
    return optimiseBinding(fit, {
        builder: "Roster",
        prop: { name: "fit", asked: "the question and the page's scope", answers: "a verdict for each person the function considered", unseen: "answer around" },
        request: T.RosterFitRequestType, result: T.RosterFitResultType,
        signature: "from Roster.Types.FitRequest to Roster.Types.FitResult",
        names: { request: "Roster.Types.FitRequest", result: "Roster.Types.FitResult" },
        edits,
    });
}

/**
 * Which form the app's optimiser takes (#1553), from its function's type: one asked the keys it must leave, `fixed`, may
 * change the duties at the week's edges.
 *
 * @param optimise - What the app passed as `optimise`
 * @returns Whether it takes the duties at the week's edges; `false` for anything else, which the check refuses or takes
 */
function takesEdges(optimise: unknown): boolean {
    // An optimiser's call passes the Roster's unsaved edits as drafts: a handle of a function that lists them is read as any other
    const asked = boundFuncSignature(optimise, "Roster", "optimise", { drafts: true })?.asks;
    return asked?.type === "Struct" && asked.fields["fixed"] !== undefined;
}

/**
 * The Roster's `optimise` binding, checked (#1409, east-workspace#1622): `Func.bind` of an `e3.function` from
 * `Roster.Types.OptimiseRequest()` — or, given `{ edges: true }` (#1553), `Roster.Types.OptimiseRequest({ edges: true })`, its
 * `fixed` at the duties' key type, which `key` names for duties keyed by other than String — to
 * `Roster.Types.OptimiseResult(D)` over the duties' record, which lists in its `drafts` each record it reads that the Roster
 * edits: the duties', the targets' and the periods'.
 *
 * @param optimise - What the app passed as `optimise`
 * @param duties - The duties' record type, `DictType(K, R)`
 * @param edges - Whether the function takes the duties at the week's edges ({@link takesEdges})
 * @param edits - The records the Roster edits, each by its name in the deployed package: the duties', the targets' and the periods'
 * @returns The binding's descriptor, which names the function; evaluated, it fails where the function reads a record the
 *   Roster edits and does not list it in `drafts`
 * @throws {Error} When it is not a `Func.bind` handle, or its function asks or answers another type — an edges' request
 *   whose `fixed` holds keys of another type than the duties' among them — naming it
 */
function rosterOptimiseBinding(
    optimise: unknown, duties: DictType<EastType, EastType>, edges: boolean, edits: readonly ExprType<StringType>[],
): ExprType<typeof FuncBindingType> {
    const record = printType(duties);
    // The edges' request names the duties it must leave by their keys at the duties' own type: `key` beside `edges` for
    // duties keyed by other than String, which a refusal names.
    const key = duties.key as EastType;
    const text = key.type === "String";
    const edgesRequest = text ? "Roster.Types.OptimiseRequest({ edges: true })" : "Roster.Types.OptimiseRequest({ edges: true, key: K })";
    return optimiseBinding(optimise, {
        builder: "Roster",
        request: edges ? T.RosterOptimiseRequestTypeFor({ edges: true, key }) : T.RosterOptimiseRequestTypeFor(),
        result: T.RosterOptimiseResultTypeFor(duties),
        signature: `from Roster.Types.OptimiseRequest() to Roster.Types.OptimiseResult(D), or from ${edgesRequest}, ` +
            `D the duties' record type${text ? "" : " and K its key type"} — here ${record}`,
        names: {
            request: !edges ? "Roster.Types.OptimiseRequest()" : text ? edgesRequest : `${edgesRequest}, K the duties' key type ${printType(key)}`,
            result: `Roster.Types.OptimiseResult(${record})`,
        },
        edits,
    });
}

/**
 * The Roster's optimiser as its payload carries it (#1553, east-workspace#1622): its binding, held to the duties' record
 * and to the records the Roster edits — the duties', and the targets' and the periods' where it has them — and whether it
 * takes the duties at the week's edges, which the tag reads from its function's type.
 *
 * @param optimise - What the app passed as `optimise`
 * @param kind - The duty kind
 * @param edits - The records the Roster edits ({@link rosterEdits})
 * @returns The binding — evaluated, it fails where the function reads a record the Roster edits and does not list it in
 *   `drafts` — and whether it takes the edges
 * @throws {Error} When it is not a `Func.bind` handle, or its function asks or answers another type, naming it
 * @internal
 */
export function rosterOptimise(
    optimise: unknown, kind: ScheduleEventKind<EastType, EastType>, edits: readonly ExprType<StringType>[],
): { binding: ExprType<typeof FuncBindingType>; edges: boolean } {
    const edges = takesEdges(optimise);
    return { binding: rosterOptimiseBinding(optimise, DictType(kind.keyType, kind.rowType), edges, edits), edges };
}

/**
 * The records the Roster edits, each by its name in the deployed package: the duties', and the targets' and the periods'
 * where it has them — what a function it asks, its optimiser or its fit, lists in `drafts` where it reads one.
 *
 * @param kind - The duty kind
 * @param targets - The app's targets, where the Roster has them
 * @param periods - What it publishes, where it publishes
 * @returns The records' names
 * @internal
 */
export function rosterEdits(
    kind: ScheduleEventKind<EastType, EastType>, targets: RosterTargets | undefined, periods: SchedulePeriods | undefined,
): readonly ExprType<StringType>[] {
    return [kind.record, ...(targets === undefined ? [] : [targets.record]), ...(periods === undefined ? [] : [periods.record])];
}

/**
 * Validates the declarations and assembles the Roster's interface. View and
 * interaction behaviour belong to the renderer, not this factory.
 *
 * @typeParam R - The app's duty row type
 * @param props - The Roster's props
 * @returns The closed payload
 * @throws {Error} Naming the change to make (B4): a removed prop — `weeks`, `window`, `people`, `agencies`, `forecast`,
 *   `costs`, `visiblePeople`, `duties`, `inspector={{ assignment, requirement }}` or `rules.agree` — or a list given as
 *   Roster values rather than its declaration; `events` holding other than one kind, or `resources` other than `people`
 *   and `agencies`; a duty kind whose resource names no `people`, or a resource kind read a window at a time; a `people`
 *   kind with no `group`; `positions` beside a duty kind with no `position` role; `pay` without `currency`; a `pay`, a
 *   or a `check` over another type; a `fit` that is not `Func.bind` of a function from `FitRequest` to `FitResult`
 *   (east-workspace#1624), or an `optimise` that is not `Func.bind` of a function from `OptimiseRequest()` (or
 *   `OptimiseRequest({ edges: true })`, its `key` the duties' key type) to `OptimiseResult(D)` over the duties' record (#1409, east-workspace#1622); `toolbarItems` that is no list of declared items, or that holds an item with an empty key or two with one key (east-workspace#1844); an `initialColor` naming none of the duties' colourings (east-workspace#2172); a library tab listed twice; a `view.period` its layout does not take, naming each
 *   layout's periods; a `views` that lists nothing, names no layout, or leaves out `view.layout`; a `viewPeriods` that lists nothing, names no period, leaves out `view.period` or leaves a layout offered no period; `Roster.library.patterns()` without `patterns`; a `tileTimes` other than `"always"` or
 *   `"different"`, or a `letters` that is no boolean (#1406); a duty kind whose slot is `reference`, and a `check` that does not
 *   go with the slice's reference record (#1551) — a `reference` source and no check, a check over a reference the slice holds
 *   none of, one over the duties alone beside one, or one over another reference row type; and as `Schedule`'s checks, the
 *   duty kind's build (`buildRoster`) and the slice's (`recordSources`) do
 * @internal
 */
export function createRosterPayload<R extends EastType, P extends EastType = never>(props: RosterProps<R, P>): ExprType<typeof RosterPayloadType> {
    const given = props as unknown as Readonly<Record<string, unknown>>;
    for (const [prop, refusal] of REMOVED) {
        if (given[prop] !== undefined) throw new Error(`Roster: ${refusal}`);
    }
    // The app's own items in the toolbar (east-workspace#1844): the option every builder takes, carried as given.
    const appItems = toolbarItemsOf("Roster", props.toolbarItems);
    if (props.inspector !== undefined && typeof props.inspector !== "boolean") {
        throw new Error("Roster: `inspector` is true or false — a duty's own form is the duty kind's `inspector` (Schedule.events(record, { …, inspector })), " +
            "a target's `Roster.targets`' `inspector`");
    }
    const rules = props.rules ?? {};
    if (rules instanceof Expr) {
        throw new Error("Roster: `rules` are plain values — rules={{ rest: 10, lead: true, trainer: true, skill: true }}");
    }
    if ((rules as Readonly<Record<string, unknown>>)["agree"] !== undefined) {
        throw new Error("Roster: `rules.agree` is gone — a duty's own fields say what is agreed, and the app's `check` reads them: " +
            "Roster.Types.CheckContext(R) carries each duty's row and its pay");
    }
    if (rules.rest !== undefined && (typeof rules.rest !== "number" || !Number.isFinite(rules.rest) || rules.rest < 0)) {
        throw new Error(`Roster: \`rules.rest\` is the hours of rest between duties, zero or more — and it is ${String(rules.rest)}`);
    }
    // The lists: each its declaration over the app's rows, not Roster values.
    for (const [prop, declaration, type] of LISTS) {
        const value = given[prop];
        const required = prop === "shifts" || prop === "groups";
        if (value === undefined && !required) continue;
        if (!isRosterList(value, prop)) {
            throw new Error(`Roster: \`${prop}\` is ${declaration}${value === undefined ? "" : ` — Roster.Types.${type} values are gone`}`);
        }
    }
    // The first view: a period its layout takes (#1406).
    const layout = props.view?.layout ?? firstView(ROSTER_LAYOUTS, props.views);
    const views = viewsProp("Roster", RosterLayoutType, props.views, props.view?.layout);
    const period = props.view?.period ?? firstView(ROSTER_LAYOUT_PERIODS[layout], props.viewPeriods);
    const viewPeriods = viewsProp("Roster", RosterPeriodType, props.viewPeriods, props.view?.period, "viewPeriods");
    const listedPeriods = literalViews(props.viewPeriods);
    for (const offered of literalViews(props.views) ?? ROSTER_LAYOUTS) {
        const takes = ROSTER_LAYOUT_PERIODS[offered as "shifts" | "people"];
        if (listedPeriods !== undefined && !takes.some(taken => listedPeriods.includes(taken))) {
            throw new Error(`Roster: \`viewPeriods\` leaves the ${offered === "people" ? "People" : "Shifts"} layout no period — it takes ${takes.map(taken => `"${taken}"`).join(" or ")}: ` +
                `list one, or leave the layout out of \`views\``);
        }
    }
    if (!ROSTER_LAYOUT_PERIODS[layout].includes(period)) {
        throw new Error(`Roster: \`view.period\` "${period}" is not a period of the ${layout === "people" ? "People" : "Shifts"} layout — ` +
            "Shifts takes \"day\" or \"week\", People takes \"week\" or \"month\"");
    }
    if (props.tileTimes !== undefined && props.tileTimes !== "always" && props.tileTimes !== "different") {
        throw new Error(`Roster: \`tileTimes\` is "always" or "different" — whether a tile shows the shift's hours always, or only a duty's own times where they differ — and it is ${String(props.tileTimes)}`);
    }
    if (props.letters !== undefined && typeof props.letters !== "boolean") {
        throw new Error(`Roster: \`letters\` is true or false — whether a month's marks carry the shift's letter — and it is ${String(props.letters)}`);
    }
    if (props.targets !== undefined && !isRosterTargets(props.targets)) {
        throw new Error("Roster: `targets` is Roster.targets(Record.bind(record), { day, group, shift, positions, hours }) over the app's own targets");
    }

    // The duty kind: exactly one event kind.
    const kinds = Object.entries(props.events ?? {});
    if (kinds.length !== 1) {
        throw new Error(kinds.length === 0
            ? "Roster: `events` holds the duties — events={{ duty: Schedule.events(Record.bind(duties), { start, end, resource, shift, group }) }}"
            : `Roster: \`events\` holds one kind, the duties — and it holds ${kinds.length} (${kinds.map(([slot]) => slot).join(", ")})`);
    }
    const [slot, kind] = kinds[0]!;
    // The slice's `reference` source is the record the check reads (#1551): no duty kind takes its name.
    if (slot === SCHEDULE_REFERENCE) {
        throw new Error("Roster: events.reference names the slice's `reference` source, the record the check reads beside the duties — name the duty kind otherwise: events={{ duty: … }}");
    }
    const initialColor = initialColorOf("Roster", [{ slot, color: kind.color }], props.initialColor);
    // Who is rostered: the people, and optionally the agencies.
    const resources = (props.resources ?? {}) as Readonly<Record<string, ScheduleResourceKind<EastType, EastType>>>;
    for (const name of Object.keys(resources)) {
        if (name !== "people" && name !== "agencies") {
            throw new Error(`Roster: \`resources\` holds \`people\`, and optionally \`agencies\` — and it holds \`${name}\``);
        }
    }
    if (resources["people"] === undefined) {
        throw new Error("Roster: `resources` holds `people`, every person rostered: resources={{ people: Schedule.resources(staff.read(), { name, icon, label, group }) }}");
    }
    scheduleCheck(resources, props.events as Readonly<Record<string, ScheduleEventKind<EastType, EastType>>>, "Roster");
    if (!kind.takes.includes("people")) {
        throw new Error(`Roster: events.${slot}'s resource names no \`people\` — a duty is rostered to one of the people, resource: { field, of: "people" }, ` +
            "or to one of them or an agency, a case each: of: { staff: \"people\", agency: \"agencies\" }");
    }
    const people = resources["people"];
    const agencies = resources["agencies"];
    for (const [name, resourceKind] of [["people", people], ["agencies", agencies]] as const) {
        if (resourceKind !== undefined && resourceKind.source === undefined) {
            throw new Error(`Roster: resources.${name} is read whole — coverage, pay and checks read every one — so give the rows as a Dict, ` +
                "usually a record's read(), not a paged read");
        }
    }
    if (people.accessors.group === undefined) {
        throw new Error("Roster: resources.people gives each person's home group — Schedule.resources(staff.read(), { …, group: (p) => p.team })");
    }
    if (props.positions !== undefined && !kind.roles.includes("position")) {
        throw new Error(`Roster: \`positions\` are the positions a duty holds — and events.${slot} maps no \`position\`: give the kind a \`position\`, a String field of its row, or leave \`positions\` out`);
    }
    if (props.pay !== undefined && props.currency === undefined) {
        throw new Error("Roster: `pay` gives each duty's cost — give `currency` with it, how costs print (currency=\"EUR\")");
    }

    // The app's functions over the duty row type.
    const rowType = kind.rowType as EastType;
    const row = printType(rowType);
    const pay = props.pay === undefined ? undefined : overBytes(props.pay, T.RosterPayRequestTypeFor(rowType), T.RosterPayType,
        `Roster: \`pay\` is an East function from Roster.Types.PayRequest(${row}) to Roster.Types.Pay — each duty's cost by the app's own pay codes`);
    // The check reads the slice's reference record beside the duties where it has one (#1551): CheckContext(R, P).
    const reference = referenceRowType(props.slice, "Roster");
    const unmatched = referenceCheckRefusal(props.check, reference, { builder: "Roster", context: "Roster.Types.CheckContext", row });
    if (unmatched !== undefined) throw new Error(unmatched);
    const checked = reference === undefined ? row : `${row}, ${printType(reference)}`;
    const check = props.check === undefined ? undefined : overBytes(props.check,
        reference === undefined ? T.RosterCheckContextTypeFor(rowType) : T.RosterCheckContextTypeFor(rowType, reference), ArrayType(T.RosterIssueType),
        `Roster: \`check\` is an East function from Roster.Types.CheckContext(${checked}) to Array<Roster.Types.Issue>`);
    // The fit and the optimiser, each held to the records the Roster edits: the duties', the targets' and the periods'
    // (#1622, #1624) — a function that reads one lists it in `drafts`.
    const edits = rosterEdits(kind as ScheduleEventKind<EastType, EastType>, props.targets, props.periods);
    const fit = props.fit === undefined ? undefined : rosterFitBinding(props.fit, edits);
    const optimise = props.optimise === undefined ? undefined
        : rosterOptimise(props.optimise, kind as ScheduleEventKind<EastType, EastType>, edits);

    // The narrowing: a source per record it narrows, named after what it narrows.
    const library = props.library ?? [];
    const named = new Set([slot, ...(props.targets === undefined ? [] : ["targets"]), "people", "activities", ...(props.patterns === undefined ? [] : ["patterns"]),
        ...library.flatMap(tab => tab.kind === "tab" && tab.config.source !== undefined ? [tab.config.source] : []), SCHEDULE_REFERENCE]);
    const narrowing = recordSources(props.slice, {
        builder: "Roster", names: [...named],
        what: `its duties (${slot}), its targets, its people and its activities${props.patterns === undefined ? "" : ", its patterns"}, the tabs that name a source, ` +
            "and the reference record its check reads",
        takes: name => named.has(name),
    });
    const seen = new Set<string>();
    const tabs = library.map(tab => {
        const key = tab.kind === "tab" ? `tab:${tab.config.name}` : tab.kind;
        if (seen.has(key)) throw new Error(`Roster: library tab ${key} is listed twice`);
        seen.add(key);
        if (tab.kind === "tab") {
            return East.value(variant("tab", buildScheduleTab(tab, [[slot, kind as ScheduleEventKind<EastType, EastType>]], "Roster", narrowing.names)), RosterLibraryTabType);
        }
        if (tab.kind === "patterns") {
            if (props.patterns === undefined) {
                throw new Error("Roster: Roster.library.patterns() lists the app's week patterns — give `patterns`: " +
                    "patterns={Roster.patterns(rows, { name, icon?, label, days, order? })}");
            }
            return East.value(variant("patterns", { name: props.patterns.name, icon: props.patterns.icon }), RosterLibraryTabType);
        }
        return East.value(variant(tab.kind, null), RosterLibraryTabType);
    });
    const lists = given as unknown as { shifts: RosterShifts; groups: RosterGroups; positions?: RosterPositions; proposals?: RosterProposals; patterns?: RosterPatterns };
    const positions = lists.positions;
    return Expr.block($ => {
        const bound = narrowing.bind($);
        const keys = bound.keys as { people?: unknown; activities?: unknown; patterns?: unknown };
        return East.value({
            // The duties, narrowed through their own source of the slice when the slice has one.
            duty: kind.buildRoster(slot, bound.parts[slot]),
            people: rosterPeopleOf(people),
            agencies: agencies === undefined ? [] : rosterAgenciesOf(agencies),
            periods: props.periods === undefined ? none : some(props.periods.build()),
            targets: props.targets === undefined ? none : some(props.targets.build(bound.parts["targets"])),
            groups: lists.groups.rows, shifts: lists.shifts.rows,
            activities: props.activities ?? [], positions: positions === undefined ? [] : positions.rows,
            proposals: lists.proposals === undefined ? [] : lists.proposals.rows,
            patterns: lists.patterns === undefined ? [] : lists.patterns.rows,
            // The lead rule reads the positions: without them, there is none.
            rules: { rest: rules.rest ?? 10.0, lead: (rules.lead ?? true) && positions !== undefined, trainer: rules.trainer ?? true, skill: rules.skill ?? true },
            pay: pay === undefined ? none : some(pay),
            currency: props.currency === undefined ? none : some(props.currency),
            check: check === undefined ? none : some(check),
            reference: reference === undefined ? none : some(scheduleReference(bound.parts[SCHEDULE_REFERENCE]!, reference, "Roster")),
            fit: fit === undefined ? none : some(fit),
            optimise: optimise === undefined ? none : some(optimise),
            initialColor, colorReadOnly: props.colorReadOnly ?? false,
            toolbarItems: appItems,
            library: tabs,
            inspector: props.inspector ?? false,
            narrowed: {
                people: keys.people === undefined ? none : some(keys.people as never),
                activities: keys.activities === undefined ? none : some(keys.activities as never),
                patterns: keys.patterns === undefined ? none : some(keys.patterns as never),
            },
            slice: narrowing.chrome,
            settings: {
                layout: variant(layout, null), views, period: variant(period, null), viewPeriods,
                date: props.view?.date === undefined ? none : some(props.view.date), weekStart: variant(props.week?.start ?? "monday", null),
                density: variant(props.density ?? "comfortable", null), chipSkills: props.chipSkills ?? true,
                requirements: props.requirements ?? true, readOnly: props.readOnly ?? false, autosave: props.autosave ?? false,
                tileTimes: variant(props.tileTimes ?? "always", null), letters: props.letters ?? true, peopleBands: props.peopleBands ?? true,
                searchRecords: props.searchRecords ?? true,
            },
            vocabulary: {
                permanent: props.vocabulary?.permanent ?? "Permanent", permanentShort: props.vocabulary?.permanentShort ?? "perm",
                agency: props.vocabulary?.agency ?? "Agency staff", agencyShort: props.vocabulary?.agencyShort ?? "agency",
                leads: props.vocabulary?.leads ?? "Leads", others: props.vocabulary?.others ?? "Associates", trainers: props.vocabulary?.trainers ?? "Trainers",
                available: props.vocabulary?.available ?? ROSTER_AVAILABLE, requests: props.vocabulary?.requests ?? "Agency requests",
                demand: props.vocabulary?.demand ?? "Work requirement", noGroup: props.vocabulary?.noGroup ?? "No group",
            },
            id: props.id === undefined ? none : some(props.id),
        } as never, RosterPayloadType);
    }) as ExprType<typeof RosterPayloadType>;
}

// ============================================================================
// The namespace
// ============================================================================

/**
 * Refuses a removed helper by name, with the form that replaces it.
 *
 * @param refusal - The words
 * @returns A function that refuses
 */
function removed(refusal: string): (...args: never[]) => never {
    return () => { throw new Error(refusal); };
}

/** The tag, its declarations, its pure functions over the duty row type, and its types. */
export interface RosterNamespace {
    /** Renders a roster over the app's own records. */
    <R extends EastType, P extends EastType = never>(props: RosterProps<R, P>): UIElement;
    /** Reads the app's shift rows as the Roster's shifts. */
    shifts: typeof rosterShifts;
    /** Reads the app's group rows as the Roster's groups. */
    groups: typeof rosterGroups;
    /** Reads the app's position rows as the Roster's positions. */
    positions: typeof rosterPositions;
    /** Reads the app's activity rows — each group's skills and the duties — as the Roster's activities. */
    activities: typeof rosterActivities;
    /** Reads the app's suggestion rows as the Roster's proposals. */
    proposals: typeof rosterProposals;
    /** Reads the app's week pattern rows as the Roster's patterns, with their tab's name and icon (#1406). */
    patterns: typeof rosterPatterns;
    /** Declares the app's targets, a row per slot, over its own record. */
    targets: typeof rosterTargets;
    /** `coverage(R)`: computes coverage without a browser. */
    coverage: typeof rosterCoverage;
    /** `check(R)`: computes the built-in warnings without a browser. */
    check: typeof rosterCheck;
    /** `fit({ notALead?, key? })`: the ready-made fit, one candidate's verdict for a Find fix's need on its slot (east-workspace#1624), over the duties' key type. */
    fit: typeof rosterFit;
    /** `answer({ key? })`: a fit's answer from what its function read and a rule per person, `(request, context, fit) → FitResult` (east-workspace#1624), over the duties' key type. */
    answer: typeof rosterAnswer;
    /** The window a week's duties are read over, from its first day: the week and the twelve hours either side (east-workspace#1624). */
    window: typeof rosterWindow;
    /** `weekHours(R)`: computes each person's total hours. */
    weekHours: typeof rosterWeekHours;
    /** `rest(R)`: computes the rest before and after a duty. */
    rest: typeof rosterRest;
    /** The slot a duty stands in, from its place: its group's shift on its day; `none` for a duty in no group yet (#1548). */
    slotOf: typeof rosterSlotOf;
    /** Declares the library's tabs. */
    library: { people: typeof rosterPeopleTab; activities: typeof rosterActivitiesTab; patterns: typeof rosterPatternsTab; tab: typeof rosterLibraryTab };
    /** @deprecated Removed (#1368): the people are `resources={{ people: Schedule.resources(staff.read(), { name, icon, label, group, … }) }}`. */
    people: (...args: never[]) => never;
    /** @deprecated Removed (#1368): a card's `drop` returns `Schedule.patch(DutyRowType, { … })`, as Plan's tabs do. */
    patch: (...args: never[]) => never;
    /** Roster's public domain types; those over a week are constructors of the app's duty row type. */
    Types: {
        Clock: typeof ScheduleClockType; Slot: T.RosterSlotType; Place: T.RosterPlaceType; Who: T.RosterWhoType; Assignment: typeof T.RosterAssignmentTypeFor;
        Requirement: T.RosterRequirementType; Requirements: T.RosterRequirementsType; Status: T.RosterStatusType; Week: typeof T.RosterWeekTypeFor;
        Activity: T.RosterActivityType; Skill: T.RosterSkillType; Group: T.RosterGroupType; Shift: T.RosterShiftType; Position: T.RosterPositionType;
        Agency: T.RosterAgencyType; Person: T.RosterPersonType; Rules: T.RosterRulesType; Context: T.RosterContextType;
        CoverageLine: T.RosterCoverageLineType; Coverage: T.RosterCoverageType; Proposal: T.RosterProposalType; Fix: T.RosterFixType;
        Issue: T.RosterIssueType; CheckContext: typeof T.RosterCheckContextTypeFor; Need: T.RosterNeedType;
        /** What the app's fit is asked (east-workspace#1624): the need, the slot, the week's first day and the page's scope, and no row. */
        FitRequest: T.RosterFitRequestType;
        /** `FitContext({ key? })`: what a fit's function read, which `Roster.answer()` answers from (east-workspace#1624) — the people, the week's duties as their roles by the duties' key type, the configuration. */
        FitContext: typeof T.RosterFitContextTypeFor;
        /** `Candidate({ key? })`: one person against the week, which a fit's rule is asked about (east-workspace#1624), their duties by the duties' key type. */
        Candidate: typeof T.RosterCandidateTypeFor;
        FitResult: T.RosterFitResultType; Fit: T.RosterFitType; Refusal: T.RosterRefusalType; PayRequest: typeof T.RosterPayRequestTypeFor;
        Pay: T.RosterPayType; Layout: typeof RosterLayoutType; Period: typeof RosterPeriodType; Pattern: T.RosterPatternType;
        TileTimes: typeof RosterTileTimesType; OptimiseRequest: typeof T.RosterOptimiseRequestTypeFor; OptimiseResult: typeof T.RosterOptimiseResultTypeFor;
        /** A request's `period` (#1622): the period the Roster shows — `day`, `week` or `month` — `from` and `to` its start and end. */
        OptimisePeriod: typeof OptimisePeriodType;
        /** A new duty, its roles and the pattern whose day made it: what the duty kind's `values` gives its own fields from (#1526). */
        NewDuty: typeof ScheduleRosterNewDutyType;
        /** A new target, its roles: what `Roster.targets`' `values` gives its own fields from (#1526). */
        NewTarget: T.RosterTargetRolesType;
    };
}

/**
 * Plans staffing over the app's own records, with an internal shared
 * BuilderFrame, Slice toolbar and editing history.
 *
 * @param props - The duties, people, lists and optional weeks, targets, pay, check, fit, library and inspector
 * @returns The Roster extension
 * @remarks One gesture is one undo step across every record it changes; Save sends each record's changes as its own request, and Publish saves, then the status of each period it publishes. On narrow containers the same commands are explicit card actions.
 */
export const Roster: RosterNamespace = Object.assign(
    <R extends EastType, P extends EastType = never>(props: RosterProps<R, P>): UIElement => RosterComponent.Root(createRosterPayload(props)),
    {
        shifts: rosterShifts, groups: rosterGroups, positions: rosterPositions, activities: rosterActivities, proposals: rosterProposals,
        patterns: rosterPatterns,
        targets: rosterTargets, coverage: rosterCoverage, check: rosterCheck, fit: rosterFit, answer: rosterAnswer, window: rosterWindow,
        weekHours: rosterWeekHours, rest: rosterRest, slotOf: rosterSlotOf,
        library: { people: rosterPeopleTab, activities: rosterActivitiesTab, patterns: rosterPatternsTab, tab: rosterLibraryTab },
        people: removed("Roster.people is gone — the people are resources={{ people: Schedule.resources(staff.read(), { name, icon, label, group, … }) }}"),
        patch: removed("Roster.patch is gone — a card's drop returns Schedule.patch(DutyRowType, { … }), the duty's own fields, as Plan's tabs do"),
        Types: {
            Clock: ScheduleClockType, Slot: T.RosterSlotType, Place: T.RosterPlaceType, Who: T.RosterWhoType, Assignment: T.RosterAssignmentTypeFor,
            Requirement: T.RosterRequirementType, Requirements: T.RosterRequirementsType, Status: T.RosterStatusType, Week: T.RosterWeekTypeFor,
            Activity: T.RosterActivityType, Skill: T.RosterSkillType, Group: T.RosterGroupType, Shift: T.RosterShiftType, Position: T.RosterPositionType,
            Agency: T.RosterAgencyType, Person: T.RosterPersonType, Rules: T.RosterRulesType, Context: T.RosterContextType,
            CoverageLine: T.RosterCoverageLineType, Coverage: T.RosterCoverageType, Proposal: T.RosterProposalType, Fix: T.RosterFixType,
            Issue: T.RosterIssueType, CheckContext: T.RosterCheckContextTypeFor, Need: T.RosterNeedType, FitRequest: T.RosterFitRequestType,
            FitContext: T.RosterFitContextTypeFor, Candidate: T.RosterCandidateTypeFor, FitResult: T.RosterFitResultType, Fit: T.RosterFitType, Refusal: T.RosterRefusalType, PayRequest: T.RosterPayRequestTypeFor,
            Pay: T.RosterPayType, Layout: RosterLayoutType, Period: RosterPeriodType, Pattern: T.RosterPatternType,
            TileTimes: RosterTileTimesType, OptimiseRequest: T.RosterOptimiseRequestTypeFor, OptimiseResult: T.RosterOptimiseResultTypeFor,
            OptimisePeriod: OptimisePeriodType,
            NewDuty: ScheduleRosterNewDutyType, NewTarget: T.RosterTargetRolesType,
        },
    },
);
