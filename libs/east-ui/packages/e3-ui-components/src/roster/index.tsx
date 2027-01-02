/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * e3-ui's Roster renderer (#1369, `Builder Interfaces Spec.md` §5, §7, §9):
 * the app's own records — its duties, its weeks and its targets, a session
 * each of one history — read a week at a time and assembled into the week the
 * grid, the cards, the library, the inspector and the toolbar draw, drafts in
 * place; the app's pay asked a person at a time; Publish saving the week, then
 * writing the status of each period it publishes — the week's, or where the
 * periods are days (#1550) the day in view's in Shifts' Day, else each day of
 * the week not yet published, a published day read-only in every layout while
 * the week's other days take edits. The duties' source of the slice holds the week's window,
 * which the Roster's own navigation writes. Search Records seeks the people by
 * their keys (`find.ts`, #1398): a pick selects the person, their People row
 * brought into view — one the rail's narrowing hides once the choices that hide
 * them are cleared — and the keyboard handed to their name; where the People
 * views rest is saved, and comes back as they mount. The span in view is a
 * week, or a month's four to six (#1406): each week assembled from the span's
 * rows, the week the inspector and the commands work over the selected
 * person-week's, or a work requirement's day's (#1568), or the selected
 * duty's, else the first; a month drawing the work requirement works out each
 * of its weeks' coverage, the hours alone. With an optimiser bound, the Elara eye
 * (#1409): one run over the week in view, its result landed on the week's
 * duties as one step of the history, and what it left on them marked until
 * Apply. Where the app lists ways to colour its duties, the toolbar has
 * Colour by straight after the filters (east-workspace#2172), and the footer
 * the colours' legend over its rail — none on a phone, whose menu lists them
 * (`../shared/color/`). BuilderFrame stays an internal React detail.
 *
 * Its toolbar takes the app's own items (`toolbarItems`, east-workspace#1844)
 * among its own — a start item leading the row, which has no title, an end
 * item before the Elara eye and the history, the Roster's own Publish still
 * after them — drawn and folded by the builders' shared part
 * (`../shared/toolbar-items.tsx`).
 *
 * @packageDocumentation
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Box, Button, useSlotRecipe } from "@chakra-ui/react";
import { ArrayType, SortedMap, StringType, equalFor, fromEastTypeValue, isVariant, none, some, variant, type EastType, type option } from "@elaraai/east";
import { RosterComponent, RosterContextType, RosterIssueType, SCHEDULE_REFERENCE } from "@elaraai/e3-ui/internal";
import {
    BannerView, BuilderFrame, NARROW_FRAME, SessionBanners, fieldBreachIssue, historyShortcut, implementUIComponent, optimiseMessages, takeKey, typedInto, useContainerBelow, useDataStable,
    useFormatters, useLanding, useLandingStyles, usePersistedState, useTrackedEvaluation, type BuilderFramePanes, type EditIssue, type Formatters, type HistoryAction,
} from "@elaraai/east-ui-components";
import { LoadingReveal, keptRead } from "@elaraai/east-ui-components/internal";
import { rowBreaches } from "../shared/bounds.js";
import { useColorBy } from "../shared/color/use-color-by.js";
import { PLAIN_FUNC_BINDING } from "../shared/func/use-func-call.js";
import { useOptimise } from "../shared/func/use-optimise.js";
import { optimiseLandedCounts, type OptimiseFollow } from "../shared/func/optimise-diff.js";
import { NO_OPTIMISE_ROWS } from "../shared/func/optimise-rows.js";
import { useOptimiseParts } from "../shared/func/optimise-parts.js";
import { scheduleOptimiseSessions } from "../shared/func/optimise-sessions.js";
import { optimiseSlice } from "../shared/func/optimise-slice.js";
import { useOptimiseMarks } from "../shared/func/use-optimise-marks.js";
import { periodLoading, periodLoadingLine, periodRead, retryPeriod } from "../shared/loading.js";
import { refuseRow } from "../shared/refuse-row.js";
import { scheduleConflictValue } from "../shared/schedule/conflict-names.js";
import type { SchedulePoint } from "../shared/schedule/editing.js";
import { FieldAskProvider, useFieldAsks } from "../shared/schedule/field-ask.js";
import { useSourceHidden } from "../shared/schedule/hidden.js";
import { useHiddenPick } from "../shared/schedule/hidden-pick.js";
import { useGroupCollapse } from "../shared/schedule/group-heading.js";
import { heldUnderMoves } from "../shared/schedule/moved.js";
import { publishPeriod } from "../shared/schedule/records.js";
import { refusalText, scheduleRefusals } from "../shared/schedule/refusals.js";
import { useSourceWindow } from "../shared/schedule/source-window.js";
import { useAppToolbar } from "../shared/toolbar-items.js";
import { publishChanges, rosterCommands } from "./actions.js";
import { rosterColor } from "./color.js";
import { RosterDataReader, initialRosterData, type RosterData } from "./data.js";
import { useRosterDrag } from "./drag.js";
import { PERIODS, TARGETS, useRosterEditing, useRosterStanding, type RosterEditing } from "./editing.js";
import { useRosterFind, type FoundPerson, type RosterFindProps } from "./find.js";
import { sameFind, useRosterFit, type RosterFind } from "./fit.js";
import { RosterFooter } from "./footer.js";
import { useRosterInspector, type RosterRefusal } from "./inspector.js";
import { useRosterLibrary } from "./library.js";
import { rosterMessages, type RosterWords } from "./messages.js";
import {
    DAY, NARROW_WIDTH, NO_PAY, NO_PERIOD, RosterPayCache, RosterSpanCoverage, activityOf, availableProposals, byDay, compareDate, configError, dayOfSlot, editableStatus, groupOf, NO_GROUP, periodOn, periodsText,
    placeDrafted, placeStored, placeTargets, rosterContext, rosterDomain, rosterReferenceCheckEncoder, selectionWeek, shiftOf, slotOfPlace, spanWindow, spanWords, started, takesEdits, weekBefore, weekKey, weekNumber, weekOf,
    weekPeriods, weekSpan, weekStart, type Assignment, type Coverage, type DraftedDuty, type Issue, type PlacedDuties, type PlacedPeriod, type RosterPayload, type RosterStyles,
    type RosterValue, type Selection, type Slot, type StoredDuty, type StoredTarget, type WeekPeriod, type WeekState,
} from "./model.js";
import {
    landRosterOptimise, lockRosterCommands, rosterFixed, rosterMarksUnder, rosterOptimiseRequest, rosterOptimiseTypes, type RosterOptimisePeriod, type RosterOptimiseRequest,
    type RosterOptimiseResult, type RosterOptimised, type RosterReach,
} from "./optimise.js";
import { useRosterToolbar } from "./toolbar.js";
import { RosterViews, assignmentName, personOf, readRosterAnchor, type PeoplePick, type RosterAnchor } from "./views.js";
import { useRosterWindow, type RosterWindow } from "./window.js";
import { rosterPart, useRosterVisibility } from "./visibility.js";
import { sourcePart } from "../shared/schedule/visibility.js";
import { useSourceShown, type SourceShown } from "../shared/schedule/source-tab.js";
import type { KeyVisibility } from "../shared/schedule/visibility.js";
export type { RosterValue } from "./model.js";

/** Props of the record-backed Roster extension. */
export interface EastChakraRosterProps { value: RosterPayload; storageKey: string }
const NO_DATES: readonly Date[] = [];
const NO_DUTY_DRAFTS: ReadonlyMap<string, DraftedDuty | undefined> = new Map();
const NO_TARGET_DRAFTS: ReadonlyMap<string, StoredTarget | undefined> = new Map();
const NO_PERIOD_DRAFTS: ReadonlyMap<string, Uint8Array | undefined> = new Map();
const NO_STORED: ReadonlyMap<string, StoredDuty> = new Map();
const NO_STORED_TARGETS: ReadonlyMap<string, StoredTarget> = new Map();
/** A Roster that takes no edit holds no draft: the one object its fit's answers are kept for. */
const NO_FIT_DRAFTS: object = {};
const NO_ISSUES: readonly Issue[] = [];
/** The people Search Records seeks where the author leaves it out of the toolbar (#1885): no one. */
const NO_SOUGHT_PEOPLE: RosterFindProps["people"] = [];
/** No week of the span's coverage: a month drawing no work requirement. */
const NO_SPAN_COVERAGE: readonly ReadonlyMap<Slot, Coverage>[] = [];
const sameContext = equalFor(RosterContextType);
const sameIssues = equalFor(ArrayType(RosterIssueType));
/** No People view has rested anywhere yet. */
const NO_ANCHOR: RosterAnchor = {};
/** The viewer's display settings, as storage keeps them. */
const readRosterDisplay = keptRead.record({ density: keptRead.oneOf("compact", "comfortable"), chipSkills: keptRead.boolean, requirements: keptRead.boolean });
const keyEqual = equalFor(StringType);
/**
 * The frame's root takes the focus a click on a part of it holding nothing focusable gives — a pane's empty foot, the
 * toolbar's gaps — so the keyboard is in the Roster, never the page's body, as the Calendar's is: not a tab stop.
 */
const CLICK_FOCUS: Readonly<Record<string, string>> = { tabIndex: "-1" };

/** What the frame takes from the Roster around it: the payload as read, the week, the narrowing, and the editing. */
interface FrameProps {
    source: RosterPayload; value: RosterValue; storageKey: string; window: RosterWindow;
    visibility: KeyVisibility; activities: KeyVisibility; patterns: KeyVisibility; shown: { people: SourceShown; activities: SourceShown; patterns: SourceShown };
    display: { density: "compact" | "comfortable"; chipSkills: boolean; requirements: boolean };
    setDisplay: (next: { density: "compact" | "comfortable"; chipSkills: boolean; requirements: boolean }) => void;
    /** Why the week's window could not be written to the duties' source. */
    rangeError: string | undefined;
    /** Told whether main is narrower than a phone: the window, which the frame's reads follow, holds People to a week there (P31). */
    onNarrow: (narrow: boolean) => void;
    editing: RosterEditing | undefined;
}

/** A period's own row, read — a week's, or a day's (#1550): its status and what it dismissed. */
function periodOf(source: RosterPayload, bytes: Uint8Array | undefined): PlacedPeriod {
    if (bytes === undefined || source.periods.type !== "some") return NO_PERIOD;
    return { bytes, status: source.periods.value.status(bytes), dismissed: source.periods.value.dismissed(bytes) };
}

/**
 * The banner over the periods in view that take no edits (#1550): one period's — the week's, or the day's in view —
 * as the week's has always said it, its unit named; over a week's days, every one published as the week's, else how
 * many of them are closed, each named by its weekday — the week's days, so its weekday alone names one: `Sun, Mon
 * are read-only.`
 *
 * @param viewed - The periods in view
 * @param unit - What one of them is: a week, or a day
 * @param format - The app's formatters
 * @returns The banner's words; `undefined` while every period in view takes edits
 */
function closedBanner(viewed: readonly WeekPeriod[], unit: "day" | "week", format: Pick<Formatters, "number" | "weekday">): { title: string; description: string } | undefined {
    const closed = viewed.filter(p => !editableStatus(p.held.status));
    if (closed.length === 0) return undefined;
    const published = closed.every(p => p.held.status.type === "published");
    if (viewed.length === 1) {
        const status = closed[0]!.held.status;
        return status.type === "other" ? { title: `${status.value} ${unit}`, description: `This ${unit} is read-only.` }
            : { title: `Published ${unit}`, description: "Read-only view of the published roster." };
    }
    if (published && closed.length === viewed.length) return { title: "Published week", description: "Read-only view of the published roster." };
    return { title: `${format.number(closed.length)} of ${format.number(viewed.length)} days ${published ? "published" : "read-only"}`,
        description: `${closed.map(p => format.weekday(p.start)).join(", ")} ${closed.length === 1 ? "is" : "are"} read-only.` };
}

/** The sole editable wrapper: a read-only Roster never creates a record session. */
function EditableRoster(props: Omit<FrameProps, "editing">) {
    const { source } = props;
    // Each record's Save notice counts what leaves its own source's narrowing: the duties', and the targets' where the slice narrows them.
    const recordSlices = useMemo(() => [source.duty.kind.key, "targets"].flatMap(name => {
        const part = sourcePart(source.slice.type === "some" ? source.slice.value : undefined, name);
        return part === undefined ? [] : [part];
    }), [source]);
    const editing = useRosterEditing(props.value, props.storageKey, props.window.span, recordSlices);
    return <RosterFrame {...props} editing={editing} />;
}

function RosterFrame(props: FrameProps) {
    const { source, value, storageKey: key, window, visibility, activities, editing } = props;
    const { span } = window;
    const [pickerDates, setPickerDates] = useState(NO_DATES);
    const domain = rosterDomain(source.duty.rowType);
    // Every person and activity, kept while its data holds: a payload built again asks the pay nothing again.
    const context = useDataStable(useMemo(() => rosterContext(source), [source]), sameContext);
    // Each read's duties placed once: the reader asks whether the week holds any, and the frame draws them — each week's
    // kept by its first day, in East's order (#1650).
    const placed = useRef<{ context: unknown; by: SortedMap<Date, WeakMap<ReadonlyMap<string, StoredDuty>, PlacedDuties>> }>({ context: undefined, by: new SortedMap([], compareDate) });
    const place = useCallback((duties: ReadonlyMap<string, StoredDuty>, at: Date): PlacedDuties => {
        if (!Object.is(placed.current.context, context)) placed.current = { context, by: new SortedMap([], compareDate) };
        let byDuties = placed.current.by.get(at);
        if (byDuties === undefined) { byDuties = new WeakMap(); placed.current.by.set(at, byDuties); }
        let got = byDuties.get(duties);
        if (got === undefined) { got = placeStored(domain, duties, at, context); byDuties.set(duties, got); }
        return got;
    }, [domain, context]);
    const holds = useCallback((duties: ReadonlyMap<string, StoredDuty>) => place(duties, span.start).assignments.size > 0, [place, span.start]);
    const [data, setData] = useState<RosterData>(() => initialRosterData(span));
    const current = data.ready && compareDate(data.start, span.start) === 0 && data.weeks.length === span.weeks.length;
    // What the board draws stands while its records are read again — after a Save, or another session's: a gesture finds
    // the row it changes there, so it is taken at once (a Save never stops the editing).
    useRosterStanding(editing, current ? data : undefined);
    const periodDrafts = editing?.periods ?? NO_PERIOD_DRAFTS;
    const dutyDrafts = editing?.duties ?? NO_DUTY_DRAFTS, targetDrafts = editing?.targets ?? NO_TARGET_DRAFTS;
    // Each week of the span, assembled from the span's rows with its drafts in place (#1406): one for a week in view, a
    // month's four to six — what the month's cells draw, and what a pattern dropped on one of them applies to. Its periods
    // are the week, or its seven days where the periods are days (#1550), each its row as stored and as drafted.
    const days = byDay(source);
    // The stored duties as the drafts key them (east-workspace#1709): a duty an edit moved under the key its fields build
    // is filed under it — the duty it was, edited, its Details saying what changed — and the key it left draws no duty
    // removed. Each week's stored duties, and its drafted ones over them, read them so.
    const movedDuties = editing?.schedule.movedFrom(source.duty.kind.key);
    const storedRows = useMemo(() => heldUnderMoves(current ? data.duties : NO_STORED, movedDuties), [current, data.duties, movedDuties]);
    const weekStates = useMemo((): WeekState[] => span.weeks.map(at => {
        const stored = place(storedRows, at);
        const drafted = placeDrafted(domain, stored, dutyDrafts, at, context);
        const heldTargets = placeTargets(current ? data.targets : NO_STORED_TARGETS, NO_TARGET_DRAFTS, at, source);
        const targets = placeTargets(current ? data.targets : NO_STORED_TARGETS, targetDrafts, at, source);
        const periods = weekPeriods(at, days, from => {
            const id = weekKey(from);
            const held = periodOf(source, current ? data.periods.get(from) : undefined);
            return { held, period: periodDrafts.has(id) ? periodOf(source, periodDrafts.get(id)) : held };
        });
        return { start: at, week: weekOf(drafted, targets, periods.map(p => p.period)), held: weekOf(stored, heldTargets, periods.map(p => p.held)),
            duties: drafted, heldDuties: stored, targets, periods };
    }), [span.weeks, current, storedRows, data.targets, data.periods, place, domain, dutyDrafts, targetDrafts, periodDrafts, context, source, days]);
    const [selection, setSelection] = useState<Selection>();
    // The week the inspector, the commands and the checks work over: the selected person-week's in a month (D11), or the
    // week of the work requirement's day selected there (#1568), else the selected duty's — as drafted, else as stored: a
    // day pressed in a person's Details, in a Month with no Week, selects a duty of any of its weeks — else the span's first.
    const pickedStart = selectionWeek(selection);
    const pickedDuty = selection?.type === "assignment" ? selection.key : undefined;
    const primary = (pickedStart !== undefined ? weekStates.find(held => compareDate(held.start, new Date(pickedStart)) === 0)
        : pickedDuty === undefined ? undefined
            : weekStates.find(held => held.week.assignments.has(pickedDuty)) ?? weekStates.find(held => held.held.assignments.has(pickedDuty))) ?? weekStates[0]!;
    const { start, week, held, duties: draftedDuties, heldDuties: storedDuties, targets, periods } = primary;
    // The day in view publishes alone where the periods are days, in Shifts' Day (#1550): the periods its status, its
    // banner and Publish speak of — else every period of the week.
    const dayInView = days && window.view.layout === "shifts" && window.view.period === "day";
    const viewed = useMemo((): readonly WeekPeriod[] => {
        const day = dayInView ? periodOn(periods, window.day) : undefined;
        return day === undefined ? periods : [day];
    }, [dayInView, periods, window.day]);
    const previous = useMemo(() => current && data.previous !== undefined ? place(data.previous, weekBefore(start)) : undefined, [current, data.previous, place, start]);
    const [tab, setTab] = useState("details");
    const [libraryTab, setLibraryTab] = useState<string>();
    // A Find fix's question: its need on its issue's slot, which the People tab shows the app's fit's answer to (#1334).
    const [find, setFind] = useState<RosterFind>();
    const [error, setError] = useState<string>();
    const root = useRef<HTMLDivElement>(null), main = useRef<HTMLDivElement>(null);
    // The duty a Delete was refused on, and why (east-workspace#2079): said at its chip, its tile or its card once the
    // line that says it too is drawn, which moves the board down.
    const [refusedAt, setRefusedAt] = useState<{ readonly id: string; readonly why: string }>();
    useLayoutEffect(() => {
        if (refusedAt !== undefined) refuseRow(main.current, ["data-roster-assignment", "data-roster-card"], refusedAt.id, refusedAt.why);
    }, [refusedAt]);
    // The frame's panes, as the Roster's own controls open them: a selection's Details, the issues chip's Issues, a Find fix's People.
    const panes = useRef<BuilderFramePanes>(null);
    const narrow = useContainerBelow(main, NARROW_WIDTH);
    // The frame's own phone, which has no strip of colours over its footer: its toolbar's menu lists them.
    const phone = useContainerBelow(root, NARROW_FRAME + 1);
    const { onNarrow } = props;
    useLayoutEffect(() => { onNarrow(narrow); }, [narrow, onNarrow]);
    // The week a selection was made in (#1406, P12, P24): a span that still holds it — Week opened from the month's
    // cell, column or Details — keeps the selection; another clears it, as another week does.
    const startRef = useRef(start); startRef.current = start;
    const selectedIn = useRef<Date>(start);
    const choose = useCallback((next: Selection | undefined) => {
        const named = selectionWeek(next);
        selectedIn.current = named !== undefined ? new Date(named) : startRef.current;
        setSelection(next); setTab("details");
    }, []);
    const select = useCallback((next: Selection | undefined) => { choose(next); if (next !== undefined) panes.current?.reveal("end"); }, [choose]);
    // A duty that goes on under another key — one a gesture moved under the key its fields build (east-workspace#1709), a
    // new one's from the key made for it — stays selected under it, its Details open on it still: each move followed once.
    const selectionNow = useRef(selection); selectionNow.current = selection;
    const renumbered = editing?.schedule.renumbered, dutySlot = source.duty.kind.key;
    useLayoutEffect(() => {
        const held = selectionNow.current;
        const to = held?.type === "assignment" ? renumbered?.get(dutySlot)?.get(held.key) : undefined;
        if (to !== undefined) setSelection({ type: "assignment", key: to });
    }, [renumbered, dutySlot]);
    // A press whose whole purpose is to look at what it selects — a phone's lane line — opens the inspector's view, where
    // a tap that selects leaves main in view (the strip's tab saying what is selected).
    const inspect = useCallback((next: Selection) => { choose(next); panes.current?.open("end"); }, [choose]);
    const spanKey = `${span.start.getTime()}:${span.weeks.length}`;
    const lastSpan = useRef(spanKey);
    // Another span: its own selection, and no find — a find is its issue's, in the week it was asked of.
    useEffect(() => {
        if (lastSpan.current === spanKey) return;
        lastSpan.current = spanKey;
        if (!span.weeks.some(week => compareDate(week, selectedIn.current) === 0)) { setSelection(undefined); setError(undefined); setFind(undefined); }
    }, [spanKey, span]);
    const recipe = useSlotRecipe({ key: "rosterBuilder" });
    const styles = useMemo(() => recipe({}) as unknown as RosterStyles, [recipe]);
    // The Roster's words: its message table — the editing session's, and what its line says of a person the rail hides.
    const format = useFormatters(), words = useMemo((): RosterWords => ({ ...format, m: rosterMessages }), [format]);
    // The app's pay, a person at a time (§5.6, B17): asked again only for the people a change touched.
    const payCache = useRef(new RosterPayCache());
    const weekPay = useMemo(() => source.pay.type === "some" ? payCache.current.run(domain, source.pay.value, week, start, context) : NO_PAY, [source.pay, domain, week, start, context]);
    const coverage = useMemo(() => domain.coverage(week, context, weekPay.pay), [domain, week, context, weekPay]);
    // What the People layout's work requirement sums (#1568): a week's coverage, or each of a month's weeks' — their hours
    // alone, so no week but the one the inspector reads asks the app's pay — while the month draws it, each week's worked
    // out again only as that week moves.
    const demanded = value.settings.requirements && value.targets.type === "some";
    const spanCache = useRef(new RosterSpanCoverage());
    const spanCoverage = useMemo((): readonly ReadonlyMap<Slot, Coverage>[] => span.period !== "month" ? [coverage]
        : demanded ? spanCache.current.run(domain, context, weekStates, { start, coverage }) : NO_SPAN_COVERAGE, [span.period, coverage, demanded, weekStates, domain, context, start]);
    const hours = useMemo(() => domain.hours(week, context), [domain, week, context]);
    const builtIn = useMemo(() => domain.check(week, context), [domain, week, context]);
    // Each duty's row checked against its form's bounds (#1585), once a row's bytes: a duty breaking one wears the warn
    // ring, stored or changed, and a stored duty's breach is a warning among the week's issues, holding no Save — a
    // changed duty's is the refusal its session's readiness raises, which holds Save.
    const dutyKind = source.duty.kind.key, dutyFields = source.duty.kind.fields;
    const breachesOf = useMemo(() => rowBreaches(dutyFields, domain.rowType), [dutyFields, domain]);
    const boundedDuties = useMemo(() => {
        const out = new Set<string>();
        for (const held of weekStates) for (const [id, row] of held.duties.rows) if (breachesOf(row.bytes).length > 0) out.add(id);
        return out;
    }, [weekStates, breachesOf]);
    const bounded = useCallback((id: string) => boundedDuties.has(id), [boundedDuties]);
    const refused = scheduleRefusals(editing?.schedule.sessions ?? []);
    const storedBreaches = useDataStable([...draftedDuties.rows].flatMap(([id, row]): Issue[] => {
        const a = week.assignments.get(id);
        if (a === undefined) return [];
        // A duty in no group yet stands in no slot, and names its shift alone (#1548).
        const slot = slotOfPlace(a.place);
        const shift = value.shifts.find(s => keyEqual(s.key, a.place.shift))?.label ?? a.place.shift;
        return breachesOf(row.bytes).flatMap((breach): Issue[] => refused.some(({ kind, issue }) => keyEqual(kind, dutyKind) && keyEqual(issue.entry, id)
            && issue.field.type === "some" && keyEqual(issue.field.value, breach.key)) ? [] : [{
            kind: variant("breach", null), tone: variant("warning", null),
            title: `${assignmentName(value, a)} · ${refusalText(fieldBreachIssue(breach, { entry: id }), dutyFields)}`,
            detail: slot === undefined ? shift : `${value.groups.find(g => keyEqual(g.key, slot.group))?.label ?? slot.group} · ${shift}`,
            slot: slot === undefined ? none : some(slot), assignment: some(id), flag: none, fix: none,
        }]);
    }), sameIssues);
    const proposals = useMemo(() => availableProposals(value, week, start, periods), [value, week, start, periods]);
    // The app's check over the complete draft, given the pay (§5.8) — and, over a reference record (#1551), the week's
    // rows of it, read with the week: a week whose rows are not read yet is checked once they are.
    const referenceType = source.reference.type === "some" ? source.reference.value.rowType : undefined;
    const encodeReference = useMemo(() => referenceType === undefined ? undefined : rosterReferenceCheckEncoder(source.duty.rowType, referenceType),
        [source.duty.rowType, referenceType]);
    const referenceRows = current ? data.references.get(start) : undefined;
    const readCheck = useCallback(() => {
        if (source.check.type !== "some") return [];
        if (encodeReference === undefined) return source.check.value(domain.encodeCheckContext({ start, week, context, coverage, pay: weekPay.pay }));
        return referenceRows === undefined ? [] : source.check.value(encodeReference({ start, week, context, coverage, pay: weekPay.pay, reference: referenceRows.rows }));
    }, [source.check, domain, encodeReference, referenceRows, start, week, context, coverage, weekPay]);
    const custom = useTrackedEvaluation(readCheck);
    // The week's issues, the same array while what they say holds: what the grid draws from them draws again only as
    // they change (#1398, CL9).
    const customIssues = custom.result.ok ? custom.result.value : NO_ISSUES;
    const allIssues: readonly Issue[] = useMemo(() => [...builtIn, ...storedBreaches, ...draftedDuties.unplaced, ...customIssues, ...proposals.map(p => ({ kind: variant("proposal", null), tone: variant("info", null),
        title: `${personOf(value, p.person)?.name ?? p.person} · proposed`, detail: p.reason, slot: some(p.slot), assignment: none, flag: none, fix: some(variant("accept", p.key)) }))],
        [builtIn, storedBreaches, draftedDuties.unplaced, customIssues, proposals, value]);
    // A week not read gives no issue: a gap of a week whose duties are not read yet is no gap (#1398, CL13).
    const { layout, period: viewPeriod } = window.view;
    const issues = useMemo(() => current ? allIssues.filter(i => layout === "people" || viewPeriod === "week" || i.slot.type === "none" || Number(i.slot.value.day) === window.day) : NO_ISSUES,
        [current, allIssues, layout, viewPeriod, window.day]);
    // Each record's session, by the record it edits — the duties', the periods' and the targets': what a call that takes
    // drafts takes them from — a fit's ask, an optimiser's run — and what a run waits on before its answer lands.
    const editingNow = useRef(editing);
    editingNow.current = editing;
    const recordSessions = useMemo(() => {
        const records = new Map([[source.duty.kind.key, source.duty.kind.editing.sourceId] as const,
            ...(source.periods.type === "some" ? [[PERIODS, source.periods.value.editing.sourceId] as const] : []),
            ...(source.targets.type === "some" ? [[TARGETS, source.targets.value.editing.sourceId] as const] : [])]);
        return scheduleOptimiseSessions(() => editingNow.current?.schedule, kind => records.get(kind), words);
    }, [source, words]);
    // The app's fit (#1334, east-workspace#1624): a Find fix asks it who fits — the question and the page's scope, the
    // Roster's unsaved edits sent as drafts — and the People tab shows its answer.
    const fit = useRosterFit(value, start, week, context,
        { chrome: source.slice.type === "some" ? source.slice.value : undefined, sessions: recordSessions, drafts: editing?.schedule.drafts ?? NO_FIT_DRAFTS }, find);
    const { error: fitError, retry: retryFit, pending: finding } = fit;
    const findFix = useCallback((next: RosterFind) => {
        setFind(next); setLibraryTab("people"); panes.current?.open("start");
        // Pressed again after the fit failed, a find is asked again.
        if (fitError !== undefined) retryFit();
    }, [fitError, retryFit]);
    const isFinding = useCallback((asked: RosterFind) => finding && find !== undefined && sameFind(find, asked), [finding, find]);
    // Publish (B7): Save, then once every record reads back as saved, each period's status — over its row as last saved:
    // the week's, or by the day the day in view's in Shifts' Day, else each day of the week that takes edits, as one
    // request (#1550). The periods are those shown as Publish is pressed: a day or a week stepped to while the Save
    // settles is not the one published.
    const unit = dayInView ? "day" : "week";
    const [publishing, setPublishing] = useState(false);
    const publishingNow = useRef(false);
    const latest = useRef<readonly WeekPeriod[]>(viewed);
    latest.current = viewed;
    const publish = useCallback(() => {
        if (editing === undefined || publishingNow.current) return;
        publishingNow.current = true; setPublishing(true);
        // The periods in view as Publish is pressed: a step to another day or week while its Save is out publishes no other.
        // Each one's status is written over its row as the Save left it, whatever was read of it at the press.
        const chosen = latest.current;
        void publishPeriod(editing.history, () => publishChanges(source, chosen, new Date()), changes => editing.schedule.record(changes, "typed", `Publish ${unit}`))
            .finally(() => { publishingNow.current = false; setPublishing(false); });
    }, [editing, unit, source]);
    // A narrowing read while the week it filters stands in keeps the week's rows, stale (#1398, CL5): their words in the
    // third ink, their rules dashed. While the people's narrowing is read or failed, or the week stands in, its rows are
    // retained (CL8): readable, focusable and selectable, aria-disabled, and every editing gesture — a drag, a drop, an
    // action — off until it lands.
    const stale = current && (visibility.loading || activities.loading);
    const retained = stale || visibility.loading || visibility.error !== undefined;
    // Commands update the selected item without changing the user's pane/tab.
    // Only an explicit inspection click uses `select` to reveal Details. The same commands while the week, its reads and
    // its editing hold (#1398, CL9); while main is retained they refuse every gesture, its controls kept in place.
    const ready = current && !publishing && !visibility.loading && visibility.error === undefined;
    const unlocked = useMemo(() => rosterCommands({
        value, start, context, week, held, duties: draftedDuties, heldDuties: storedDuties, previous, targets, periods, publishes: viewed, weeks: weekStates,
        editing, ready, retained,
    }, setSelection, findFix, publish), [value, start, context, week, held, draftedDuties, storedDuties, previous, targets, periods, viewed, weekStates, editing, ready, retained,
        findFix, publish]);
    // The app's optimiser (#1409, #1421, east-workspace#1622): one run over the period in view — the day in Shifts' Day,
    // the week, the month — asked that period and the rail's narrowing, the Roster's unsaved edits sent as drafts; its
    // answer's patch landed on the duties as one edit, and what it left on them until Apply — the landing and the
    // highlight over the whole frame.
    const landing = useLanding(root);
    const landingStyles = useLandingStyles();
    // An optimiser that takes the edges (#1553): the payload says which form its function takes.
    const edgesForm = source.optimise.type === "some" && source.optimise.value.edges;
    // Its answer's patch is read at the duties' own key type: a number key's as a number.
    const dutyKeys = source.duty.kind.editing.keyType;
    const optimiseTypes = useMemo(() => rosterOptimiseTypes(dutyKeys.type === "some" ? fromEastTypeValue(dutyKeys.value) as EastType : StringType, domain.rowType, edgesForm),
        [dutyKeys, domain, edgesForm]);
    // The period a run is asked of: the one the Roster shows.
    const dayView = window.view.layout === "shifts" && window.view.period === "day";
    const asked = useMemo((): RosterOptimisePeriod => {
        if (span.period === "month") return { from: span.from, to: span.to, period: "month" };
        if (!dayView) return { from: start, to: weekSpan(start).to, period: "week" };
        const from = new Date(start.getTime() + window.day * DAY);
        return { from, to: new Date(from.getTime() + DAY), period: "day" };
    }, [span, dayView, start, window.day]);
    // Where a row would stand among the weeks the Roster holds: the span's, their periods as the frame holds them, and —
    // for a run with the edges (#1553) — the weeks either side, theirs as the reader read them, each with its drafts in
    // place; none until they are read.
    const neighbours = data.neighbours;
    const reach = useMemo((): RosterReach | undefined => {
        if (!current || (edgesForm && (neighbours === undefined || compareDate(neighbours.start, span.start) !== 0))) return undefined;
        const weeks = weekStates.map(state => ({ at: state.start, held: state.periods }));
        if (edgesForm && neighbours !== undefined) {
            const periodsAt = (at: Date) => weekPeriods(at, days, from => {
                const id = weekKey(from);
                const held = periodOf(source, neighbours.periods.get(from));
                return { held, period: periodDrafts.has(id) ? periodOf(source, periodDrafts.get(id)) : held };
            });
            const before = weekBefore(span.weeks[0]!), after = weekSpan(span.weeks[span.weeks.length - 1]!).to;
            weeks.push({ at: before, held: periodsAt(before) }, { at: after, held: periodsAt(after) });
        }
        return (row, id) => {
            const { roles } = source.duty.read(domain.encodeRow(row), id);
            for (const { at, held } of weeks) {
                const placed = domain.placement(roles, row, id, at, context);
                if (placed.type === "elsewhere") continue;
                // A row the Roster cannot place is its week's issue: taken while every period of the week takes edits.
                if (placed.type === "unplaced") return { type: "unplaced", start: at, at: roles.start, open: held.every(takesEdits) };
                const period = periodOn(held, placed.value.place.day);
                return { type: "placed", start: at, assignment: placed.value, open: period !== undefined && takesEdits(period) };
            }
            return { type: "beyond", at: roles.start };
        };
    }, [edgesForm, current, neighbours, span, weekStates, days, source, periodDrafts, domain, context]);
    // What the runs left on the duties (R17), each mark under the key its duty stands under now, whoever moved it there — a
    // gesture since, its Undo or its Redo, or the run's own (ruling 16 of east-workspace#1709).
    const dutyMarksUnder = useCallback((marks: RosterOptimised, follow: OptimiseFollow) => rosterMarksUnder(marks, follow, dutySlot), [dutySlot]);
    const { marks: optimised, keep: keepOptimised, clear: clearOptimised } = useOptimiseMarks<RosterOptimised, SchedulePoint>(editing?.schedule, editing?.schedule.version ?? 0, dutyMarksUnder);
    const landAfter = useRef<(run: number) => void>(() => undefined);
    // The period, as the eye, the footer line and the banner name it (#1409): `W11`, a day's date, a month's weeks.
    const weekLabel = span.period === "month" ? spanWords(format, span) : dayView ? format.weekdayDate(asked.from) : `W${format.number(weekNumber(start))}`;
    const latestRun = useRef({ editing, optimised, reach, asked, weekLabel, stored: current ? data.duties : NO_STORED, drafts: dutyDrafts });
    latestRun.current = { editing, optimised, reach, asked, weekLabel, stored: current ? data.duties : NO_STORED, drafts: dutyDrafts };
    const run = useOptimise<RosterOptimiseRequest, RosterOptimiseResult>({
        name: source.optimise.type === "some" ? source.optimise.value.binding.name : null,
        binding: source.optimise.type === "some" ? source.optimise.value.binding : PLAIN_FUNC_BINDING,
        // Where a row would stand moves it too: an answer waits for the periods it is judged by.
        sessions: recordSessions, settleKey: `${editing?.schedule.version ?? 0}\u0000${reach === undefined ? "" : "reach"}`,
        // The duties an answer touches that the page does not hold, read by their keys before it lands (rule 8).
        rowsByKey: editing?.schedule.rowsByKey ?? NO_OPTIMISE_ROWS,
        requestType: optimiseTypes.request, resultType: optimiseTypes.result, scope: `${asked.from.getTime()}:${asked.to.getTime()}`, storageKey: key,
        onLanded: (result, request, n, read) => {
            const now = latestRun.current;
            if (now.editing === undefined) return undefined;
            // An answer is judged by the periods as they stand now: it waits for them where they are being read.
            if (now.reach === undefined) return { waiting: true };
            const runText = format.number(n);
            const schedule = now.editing.schedule;
            const landed = landRosterOptimise({ value, domain, types: optimiseTypes, editing: now.editing,
                held: (kind, id) => schedule.row(kind, id) ?? read(kind, id), request, result, label: optimiseMessages.step({ run: runText }), runText,
                period: now.weekLabel, format, before: now.optimised, reach: now.reach, edges: edgesForm, days, m: rosterMessages });
            // Duties the page does not hold are read by their keys, and the answer lands once they are (rule 8).
            return optimiseLandedCounts(landed, (left) => { keepOptimised(left); landAfter.current(n); });
        },
    });
    // While a run is out (R2) the Roster takes no gesture: every command refused with the one reason, the drags off, the history locked.
    const locked = run.running;
    const commands = useMemo(() => locked ? lockRosterCommands(unlocked, optimiseMessages.locked({ period: weekLabel })) : unlocked, [locked, unlocked, weekLabel]);
    // The periods a run is asked of: the day's in Shifts' Day where the periods are days, a month's every week's, else the week's.
    const askedPeriods = span.period === "month" ? weekStates.flatMap(state => state.periods) : viewed;
    // The eye is listed only where the period in view can be optimised (ruled 25 Oct 2026): never read only, and never
    // over a period that takes no edit — a published week, or a published day where the periods are days (#1550): a run
    // plans the whole period, and a published one takes no change. While a Publish is under way it waits, disabled — and,
    // for an optimiser that takes the edges, while the periods of the weeks either side are read (#1553): which duties are
    // fixed is told from them.
    const optimiseParts = useOptimiseParts<RosterOptimiseRequest>({
        run, landing, period: weekLabel,
        readOnly: value.settings.readOnly || editing === undefined || (current && !askedPeriods.every(takesEdits)),
        busy: publishing || (edgesForm && reach === undefined),
        request: n => {
            const now = latestRun.current;
            // The duties the answer must leave, as the session holds them now, for an optimiser that takes the edges (#1553).
            const fixed = !edgesForm || now.reach === undefined ? undefined
                : rosterFixed({
                    stored: now.stored, drafts: now.drafts, period: now.asked, reach: now.reach, types: optimiseTypes,
                    locked: editing === undefined ? undefined : (id, bytes) => editing.schedule.locked(source.duty.kind.key, id, bytes),
                });
            return rosterOptimiseRequest(now.asked, optimiseSlice(source.slice.type === "some" ? source.slice.value : undefined), n, fixed);
        }, landKey: week,
    });
    landAfter.current = optimiseParts.landAfter;
    // What a run left on the duties goes with the drafts (R17): once nothing is pending — Save, Discard — nothing is
    // marked. An Undo leaves nothing pending too, but its Redo brings the run's step back (R9): what the run left is
    // kept while that step is the next to redo.
    const pendingSteps = editing?.history.pending ?? 0;
    useEffect(() => {
        if (pendingSteps === 0 && editing?.history.redoOrigin !== "optimise") clearOptimised();
    }, [pendingSteps, editing?.schedule.version, editing, clearOptimised]);
    const drag = useRosterDrag({ value, commands, week, duties: draftedDuties, weeks: weekStates, context, storageKey: key, narrow, start, format, onError: setError });
    // The groups' folds, the board's and the People layout's: what a conflict's Go to opens.
    const groups = useGroupCollapse(drag.surface);
    const dutyPart = sourcePart(source.slice.type === "some" ? source.slice.value : undefined, source.duty.kind.key);
    // What the footer's loading line says (#1398, CL3): the week being read, the people's or the activities' new
    // narrowing, or why one could not be read, with Retry — the week's asking again each record the week reads.
    const retryWeek = useCallback(() => retryPeriod([{ entries: source.duty.kind.entries, part: dutyPart },
        ...(source.periods.type === "some" ? [{ entries: source.periods.value.entries }] : []),
        ...(source.targets.type === "some" ? [{ entries: source.targets.value.entries, part: sourcePart(source.slice.type === "some" ? source.slice.value : undefined, "targets") }] : []),
        // The reference record the check reads (#1551), through its source of the slice.
        ...(source.reference.type === "some" ? [{ entries: none, part: sourcePart(source.slice.type === "some" ? source.slice.value : undefined, SCHEDULE_REFERENCE) }] : [])]),
        [source, dutyPart]);
    // The span's words (#1406, P28): `12–18 Mar` for a week, `W10–W14` for a month.
    const weekWords = spanWords(format, span);
    // The periods of the weeks either side, read for an optimiser that takes the week's edges (#1553): a failure is said
    // after the week's and the sources', its Retry asking the periods again; the eye waits on them meanwhile.
    const neighboursError = data.neighboursError;
    const retryNeighbours = useCallback(() => retryPeriod(source.periods.type === "some" ? [{ entries: source.periods.value.entries }] : []), [source]);
    const line = useMemo(() => periodLoadingLine(periodLoading({ loading: data.loading, error: data.error, retry: retryWeek },
        [{ noun: "people", ...visibility }, { noun: "activities", ...activities }, { noun: "patterns", ...props.patterns },
            ...(neighboursError === undefined ? [] : [{ noun: "the weeks either side", ready: true, loading: false, error: neighboursError, retry: retryNeighbours }])]), weekWords),
        [data.loading, data.error, retryWeek, visibility, activities, props.patterns, weekWords, neighboursError, retryNeighbours]);
    // What the views draw of the week (#1398): the week as read; a week not read yet, its geometry at once and its
    // placeholders, unseen until the frame's one reveal clock says so (CL5, CL2, CL4: `LoadingReveal` below, which the
    // footer's line and each placeholder read where they show, so its flip renders them and never this frame); or one
    // whose read failed, its geometry and the failure said once in its first row in view (CL11) — never "Roster
    // unavailable" over the grid.
    const read = useMemo(() => periodRead({ current, error: data.error, name: weekWords, retry: retryWeek }), [current, data.error, weekWords, retryWeek]);
    // Where the People views rest (#1398): saved under the Roster's key, so each comes back to it as it mounts.
    const { state: anchor, setState: setAnchor } = usePersistedState<RosterAnchor>(`${key}.anchor`, NO_ANCHOR, readRosterAnchor);
    const onAnchor = useCallback((next: Partial<RosterAnchor>) => setAnchor(was => ({ ...was, ...next })), [setAnchor]);
    // A duty holding a conflict not yet chosen wears the warn ring: asked again as the history moves, which every choice
    // and every carry-over moves.
    const schedule = editing?.schedule;
    const scheduleVersion = schedule?.version;
    const conflicted = useCallback((id: string) => schedule?.conflicted(dutyKind, id) === true,
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the sessions are mutable: the history's version says they moved
        [schedule, scheduleVersion, dutyKind]);
    // Colour by (east-workspace#2172): each duty wears what it answers to the colouring that is on.
    const colorBy = useColorBy({ kinds: [source.duty.kind], initialColor: source.initialColor, readOnly: source.colorReadOnly, chrome: source.slice.type === "some" ? source.slice.value : undefined, storageKey: key });
    const { colored, look: colorLook } = colorBy;
    const color = useMemo(() => rosterColor({ colored, look: colorLook }, dutyKind), [colored, colorLook, dutyKind]);
    const viewProps = { value, week, held, start, day: window.day, view: window.view, setView: window.setView, span, weeks: weekStates, openWeek: window.openWeek, opensDay: window.opensDay, opensWeek: window.opensWeek,
        styles, format, narrow, coverage, spanCoverage, hours, pay: weekPay.pay, domain, issues, proposals, selection, select, inspect, commands, drag, onError: setError, read, optimised,
        lit: landing.lit, conflicted, bounded, color };
    // Search Records (#1398): a person found by their key is selected — in the People layout their row brought into view
    // once the narrowing draws it, and a pick's person given the keyboard there, once the box has let it go: their name
    // takes the focus as ↑ / ↓ give it. One the rail's narrowing hides is shown by clearing just the choices of the
    // people's source that hide them, and given the keyboard once the narrowing they leave holds them (the shared hidden
    // pick).
    const [picked, setPicked] = useState<PeoplePick>();
    const shownPeople = value.visiblePeople;
    const pick = useHiddenPick<string>({
        onError: setError, uncleared: "The filters hiding the person could not be cleared",
        landing: {
            drawn: (key) => !visibility.loading && (shownPeople.type === "none" || shownPeople.value.has(key)),
            focus: (key) => setPicked(was => ({ key, seq: (was?.seq ?? 0) + 1 })),
        },
    });
    // Where the author leaves Search Records out of the toolbar (#1885) it seeks no one and asks nothing of the people's
    // source: the toolbar stands as a Roster's with no one to seek.
    const searches = value.settings.searchRecords;
    const peopleHidden = useSourceHidden("Roster", useMemo(() => (searches ? rosterPart(source, "people") : undefined), [searches, source]));
    const found = useRosterFind({ people: searches ? value.people : NO_SOUGHT_PEOPLE, visible: value.visiblePeople, settled: !visibility.loading, groups: value.groups,
        hidden: peopleHidden, words, onPick: (person: FoundPerson) => {
            pick.pick(person.hidden, person.person.key, () => { select({ type: "person", key: person.person.key }); });
        } });
    const search = useMemo(() => (found === undefined ? undefined : pick.search(found)), [found, pick]);
    const library = useRosterLibrary({ ...viewProps, storageKey: key, tab: libraryTab, onTab: setLibraryTab,
        find: find === undefined ? undefined : { need: find.need, shown: fit.shown, busy: finding }, onClearFind: () => setFind(undefined), shown: props.shown });
    const onIssues = () => { setTab("issues"); panes.current?.open("end"); };
    const history = editing?.history;
    const { acted } = optimiseParts;
    // The history's acts: a field typed into lets go first, committing what it holds — the history's buttons take no
    // focus from it. Anything else keeps the focus, the board or a duty on it, so the next key — a Redo after an Undo —
    // reaches the frame too, never the page.
    const onAction = useCallback((action: HistoryAction) => {
        if (locked) return;
        const active = document.activeElement; if (active instanceof HTMLElement && typedInto(active)) active.blur();
        // A run's highlight ends with Undo, Apply and Discard; a Redo of its step replays its landing (R9, R16).
        acted(action, history?.redoOrigin);
        history?.act(action);
    }, [history, locked, acted]);
    // The keyboard stays on the board as what it was on goes, as the Calendar's does: Delete on the duty or the proposal the
    // focus is on — its chip, its tile, its card — and the board takes the focus, never the page's body, where the history's
    // keys, the Undo that brings it back, go unheard. A saved duty stays, its tombstone, and the focus with it.
    const keepOnBoard = (kind: "assignment" | "proposal", key: string) => {
        // A duty an edit moved under another key leaves its tombstone under the key it had: the board takes the focus.
        if (kind === "assignment" && held.assignments.has(key) && movedDuties?.has(key) !== true) return;
        const board = main.current;
        const active = board?.ownerDocument.activeElement;
        if (board === null || !(active instanceof HTMLElement) || !board.contains(active)) return;
        const attribute = kind === "assignment" ? "data-roster-assignment" : "data-roster-proposal";
        const on = active.closest(`[${attribute}]`)?.getAttribute(attribute);
        if (on !== null && on !== undefined && keyEqual(on, key)) board.focus({ preventScroll: true });
    };
    // A duty of a week not in view, as its draft holds it — its draft removing it, as their save left it — placed in its
    // own week: what a conflict's card names it by, and where its Go to goes. Its start stands up to twelve hours from its
    // shift's on a day of its week, so the week either side of it may hold it.
    const sunday = value.settings.weekStart.type === "sunday";
    const elsewhere = (key: string): { readonly start: Date; readonly a: Assignment } | undefined => {
        let duty = dutyDrafts.get(key);
        if (duty === undefined) {
            const theirs = editing?.schedule.sessions.find((held) => held.kind === source.duty.kind.key)?.session.conflicts.get(key)?.source;
            const row = theirs?.type === "some" && isVariant(theirs.value) && theirs.value.type === "value" ? theirs.value.value : undefined;
            if (row === undefined) return undefined;
            const bytes = domain.encodeRow(row);
            duty = { bytes, row, ...source.duty.read(bytes, key) };
        }
        for (const at of [duty.roles.start.getTime() - DAY / 2, duty.roles.start.getTime() + DAY / 2]) {
            const from = weekStart(new Date(at), sunday);
            const placement = domain.placement(duty.roles, duty.row, key, from, context);
            if (placement.type === "placed") return { start: from, a: placement.value };
        }
        return undefined;
    };
    /** An entry's key as its kind's rows draw it, never as East prints it (east-workspace#2079). */
    const drawnKey = (kind: string, id: string): string => editing?.schedule.drawnKey(kind, id) ?? id;
    /** A session's issue's place: a duty by whose it is, a week's or a target's row as it stands. */
    const where = (kind: string) => (issue: { entry: string }) => {
        const found = dutyOf(kind, issue.entry);
        return found === undefined ? drawnKey(kind, issue.entry) : assignmentName(value, found.a);
    };
    // A conflict's item in the history bar's popover, named as its session's banners name its issues.
    const historyWhere = (issue: EditIssue) => {
        const key = history?.sourceOf(issue);
        const part = key === undefined ? undefined : editing?.schedule.sessions.find((held) => keyEqual(held.key, key));
        return part === undefined ? issue.entry : where(part.kind)(issue);
    };
    // A conflict's value as the views write it: whose the duty is by their name, its shift, its group, its position and its activity by their labels.
    const conflictValue = editing === undefined ? undefined : scheduleConflictValue(editing.schedule, [source.duty.kind], (kind, field, id, slot) => {
        if (slot !== undefined) return (keyEqual(slot, "people") ? personOf(value, id) : value.agencies.find(a => keyEqual(a.key, id)))?.name;
        const [shift, group] = kind.schedule.withTimes, { position, activity } = value.duty.roles;
        if (shift !== undefined && keyEqual(shift, field)) return shiftOf(value, id)?.label;
        if (position.type === "some" && keyEqual(position.value, field)) return value.positions.find(p => keyEqual(p.key, id))?.label;
        if (activity.type === "some" && keyEqual(activity.value, field)) return activityOf(value, id)?.label;
        return group !== undefined && keyEqual(group, field) ? value.groups.find(g => keyEqual(g.key, id))?.label : undefined;
    });
    // A Go to into another week: its duty, selected once that week's duties are read — another week clears a selection.
    // The reader moving to a span without its week drops it.
    const [going, setGoing] = useState<{ readonly key: string; readonly week: Date }>();
    useEffect(() => {
        if (going === undefined) return;
        if (!span.weeks.some((at) => compareDate(at, going.week) === 0)) { setGoing(undefined); return; }
        if (!current) return;
        setGoing(undefined);
        select({ type: "assignment", key: going.key });
    }, [going, span, current, select]);
    /**
     * A duty of a session's, where its draft places it: in the week in view, else in its own week (`there`) — a duty its
     * draft moved out of the week is named, and gone to, where it now stands. One its draft removes, or holds where the
     * Roster can't place it, is where the record holds it. `undefined` for none of these.
     */
    const dutyOf = (kind: string | undefined, entry: string): { readonly a: Assignment; readonly there: ReturnType<typeof elsewhere> } | undefined => {
        if (kind === undefined || !keyEqual(kind, dutyKind)) return undefined;
        const here = week.assignments.get(entry);
        if (here !== undefined) return { a: here, there: undefined };
        const moved = dutyDrafts.get(entry) === undefined ? undefined : elsewhere(entry);
        if (moved !== undefined) return { a: moved.a, there: moved };
        const stored = held.assignments.get(entry);
        if (stored !== undefined) return { a: stored, there: undefined };
        const there = elsewhere(entry);
        return there === undefined ? undefined : { a: there.a, there };
    };
    // The field a refusal gone to names, asked of its duty's form: ringed there, it takes the keyboard as the form draws
    // it, and so comes into view (`../shared/schedule/field-ask.tsx`).
    const fieldAsks = useFieldAsks();
    // A duty shown on its day and selected, as its issue's click in the Issues tab does — in its own week, where it is a
    // duty of another: a conflict's Go to, a refusal pressed, and the warning button's first issue (#1525), whose field
    // (`field`) its form gives the keyboard. In Month, which draws no one duty, its week in Week (P24), the duty selected
    // once that week is read; with Week not offered the month holding its week stays, and its person's week is selected.
    // A week's or a target's, a duty the Roster can't place, or a request's in a Month with no Week, opens the Issues tab.
    const goTo = (kind: string | undefined, entry: string, field: option<string> = none) => {
        const found = dutyOf(kind, entry);
        if (found === undefined) { onIssues(); return; }
        const { a, there } = found;
        const at = there?.start ?? start;
        const date = at.getTime() + Number(a.place.day) * DAY;
        // Its group opened where it is folded: its shift's on the board — No group's band for a duty in none (#1548) — its
        // person's in the People layout.
        groups.open(groupOf(a) ?? NO_GROUP);
        const person = a.who.type === "person" ? value.people.find((p) => keyEqual(p.key, a.who.value)) : undefined;
        if (person !== undefined) groups.open(person.group);
        const month = window.view.period === "month";
        if (month && !window.opensWeek) {
            if (person === undefined) { onIssues(); return; }
            // Its day moves the month only to bring its week into view: a day of a week that starts in the month before would move it.
            if (!span.weeks.some((week) => compareDate(week, at) === 0)) window.setView({ ...window.view, date });
            select({ type: "personWeek", key: person.key, start: at.getTime() });
            return;
        }
        window.setView({ ...window.view, period: month ? "week" : window.view.period, date });
        fieldAsks.request(dutyKind, entry, field);
        if (there === undefined && !month) select({ type: "assignment", key: entry });
        else setGoing({ key: entry, week: at });
    };
    const onConflict = (issue: EditIssue) => {
        const key = history?.sourceOf(issue);
        goTo(key === undefined ? undefined : editing?.schedule.sessions.find((held) => keyEqual(held.key, key))?.kind, issue.entry);
    };
    const onIssue = (issue: EditIssue) => {
        const key = history?.sourceOf(issue);
        goTo(key === undefined ? undefined : editing?.schedule.sessions.find((held) => keyEqual(held.key, key))?.kind, issue.entry, issue.field);
    };
    // Each refusal holding Save, of every week's drafts, in the Roster's words (#1525): a duty by its person, day and shift,
    // or by its key for one the Roster can't place, and its field by its form's label.
    const refusals = refused.map(({ kind, issue }): RosterRefusal => {
        const found = dutyOf(kind, issue.entry);
        const shift = found === undefined ? undefined : value.shifts.find((s) => keyEqual(s.key, found.a.place.shift));
        return { kind, issue,
            title: found === undefined ? drawnKey(kind, issue.entry)
                : `${assignmentName(value, found.a)} · ${format.weekdayDate(dayOfSlot(found.there?.start ?? start, found.a.place))} · ${shift?.label ?? found.a.place.shift}`,
            text: refusalText(issue, keyEqual(kind, dutyKind) ? dutyFields : []) };
    });
    const inspector = useRosterInspector({ ...viewProps, storageKey: key, tab, onTab: setTab, find: { offered: fit.offered, finding: isFinding },
        duties: draftedDuties, heldDuties: storedDuties, targets, refusals, onRefusal: refusal => goTo(refusal.kind, refusal.issue.entry, refusal.issue.field),
        peopleShown: visibility });
    const toolbar = useRosterToolbar({ ...window, value, styles, commands, editing, words, issues, refused: refusals.length, onIssues, onIssue, onConflict,
        where: historyWhere, conflictValue, onAction, onPickerDates: setPickerDates, narrow,
        optimise: optimiseParts.toolbarItem, optimiseEntry: optimiseParts.entry, locked, issuesFlash: landing.lit && optimised !== undefined,
        selectedWeek: pickedStart === undefined ? undefined : new Date(pickedStart),
        status: source.periods.type === "some" ? periodsText(viewed.map(p => p.held)) : undefined, unread: !current, publishing, publishUnit: unit, picker: data.picker,
        onDisplay: next => props.setDisplay({ ...props.display, ...next }), colorBy: colorBy.item, search });
    // The app's own items in their places (east-workspace#1844): a start item leads the row, which has no title, and an
    // end item stands before the eye and the history — the Roster's own Publish, which follows the history, still last.
    // The Roster's own items themselves while the app gives none.
    const row = useAppToolbar(toolbar, value.toolbarItems, `${key}.frame`);
    // Read only while no week in view can be edited: the week's status, or every week of the month's (#1406) — where the
    // periods are days, every day's (#1550).
    const readOnly = value.settings.readOnly || (current && weekStates.every(state => state.periods.every(p => !editableStatus(p.held.status))));
    // A week not started, said of the week in view: a month shows its weeks as they are.
    const notStarted = current && span.period !== "month" && week.assignments.size === 0 && (source.periods.type === "none" || periods.every(p => !started(p.period)));
    // The periods in view that take no edits, under their banner (#1550).
    const closed = current ? closedBanner(viewed, unit, format) : undefined;
    const dutyName = source.duty.kind.name.toLocaleLowerCase(format.locale);
    const sessionName = (kind: string) => kind === PERIODS ? (source.periods.type === "some" && source.periods.value.every.type === "day" ? "Days" : "Weeks")
        : kind === TARGETS ? "Targets" : source.duty.kind.name;
    // Cold load (#1398, CL5): no week read yet, nor the people's or the activities' first narrowing — the frame's
    // skeleton covers it. After it nothing covers: a week step, a narrowing or a new revision leave the frame live.
    const cold = (!data.landed && data.error === undefined) || (!visibility.ready && visibility.loading) || (!activities.ready && activities.loading) || (!props.patterns.ready && props.patterns.loading);
    // After cold load a read in flight — the span, the people's, the activities' or the patterns' narrowing — leaves the frame live, main busy.
    const busy = data.loading || visibility.loading || activities.loading || props.patterns.loading;
    // The skeleton's rows at the layout's own pitch (#1398, CL5): the People rows' — 36px, 32px compact — in Week and Month
    // alike; the Shifts grid's rows grow with their chips, and a phone's cards with their days, so those take the frame's own.
    const loadingPitch = window.view.layout === "people" && !narrow ? (props.display.density === "compact" ? 32 : 36) : undefined;
    return <FieldAskProvider value={fieldAsks.asks}><Box ref={root} css={[styles.root, landingStyles.main]} data-roster-frame="" data-roster-readonly={readOnly ? "" : undefined} {...landing.attributes}>
        <RosterDataReader value={source} span={span} pickerDates={pickerDates} holds={holds} onData={setData} />
        <LoadingReveal waiting={line?.kind === "loading"}>
        <BuilderFrame storageKey={`${key}.frame`} label="Roster" loading={cold} loadingPitch={loadingPitch} busy={busy} liveFooter phonePanel start={library} end={inspector} toolbar={row}
            panesRef={panes} onKeyDown={event => {
            // Each key the frame acts on goes no further than the Roster (#1398); Esc with nothing to let go of goes on.
            if (event.defaultPrevented || typedInto(event.target)) return;
            const action = historyShortcut(event);
            if (action !== undefined && history !== undefined && !value.settings.readOnly && !locked && (commands.available || history.pending > 0)) { takeKey(event); onAction(action); }
            // `[` and `]` step the span's unit: a week, or a month in Month (#1406, P2).
            else if (event.key === "[" || event.key === "]") { takeKey(event); window.step(event.key === "[" ? -1 : 1); }
            else if (event.key === "Escape" && (selection !== undefined || error !== undefined)) { takeKey(event); setSelection(undefined); setError(undefined); }
            else if ((event.key === "Delete" || event.key === "Backspace") && (selection?.type === "assignment" || selection?.type === "proposal") && commands.available) {
                takeKey(event);
                // A locked duty stays, the keyboard on it, saying why over the board and at the duty.
                const kept = selection.type === "assignment" ? commands.dutyLocked(selection.key) : undefined;
                if (kept !== undefined) { setError(kept); setRefusedAt({ id: selection.key, why: kept }); return; }
                keepOnBoard(selection.type === "assignment" ? "assignment" : "proposal", selection.key);
                if (selection.type === "assignment") commands.remove(selection.key); else commands.reject(selection.key);
            }
        }} rootProps={CLICK_FOCUS} banners={<>
            {optimiseParts.banner}
            {editing?.schedule.sessions.map(held => <SessionBanners key={held.key} session={held.session} words={words} name={sessionName(held.kind)} where={where(held.kind)}
                onAction={action => editing.history.actOn(held.key, action)} />)}
            {closed !== undefined && <BannerView status="info" title={closed.title} description={closed.description} />}
            {notStarted && <BannerView status="info" title="Week not started" description={held.requirements.size > 0 ? "Targets are ready. Assign staff to start this week's roster." : "Assign staff to start this week's roster."}
                actions={previous !== undefined && previous.assignments.size > 0 && (commands.available || commands.locked !== undefined) ? <Button size="xs" variant="outline" disabled={commands.locked !== undefined} title={commands.locked} onClick={() => commands.copy()}>Copy previous week</Button> : undefined} />}
            {weekPay.failed.map(({ who, error: why }) => <BannerView key={`${who.type}:${who.value}`} status="warning"
                title={`Pay couldn't be worked out for ${who.type === "person" ? value.people.find(p => p.key === who.value)?.name ?? who.value : value.agencies.find(a => a.key === who.value)?.name ?? who.value}`}
                description={why} />)}
            {!custom.result.ok && <BannerView status="warning" title="Additional checks unavailable" description="The roster's additional checks could not run. Built-in checks are still shown." />}
            {visibility.error !== undefined && <BannerView status="error" title="Staff results unavailable" description={visibility.error} actions={<Button size="xs" variant="outline" onClick={visibility.retry}>Retry</Button>} />}
            {activities.error !== undefined && <BannerView status="error" title="Activity results unavailable" description={activities.error} actions={<Button size="xs" variant="outline" onClick={activities.retry}>Retry</Button>} />}
            {props.patterns.error !== undefined && <BannerView status="error" title="Pattern results unavailable" description={props.patterns.error} actions={<Button size="xs" variant="outline" onClick={props.patterns.retry}>Retry</Button>} />}
            {/* A find the app's fit failed to answer (R4): its message, and Retry, while the find stands. */}
            {find !== undefined && fitError !== undefined && <BannerView status="warning" title="Fits couldn't be checked" description={fitError} actions={<Button size="xs" variant="outline" onClick={retryFit}>Retry</Button>} />}
            {props.rangeError !== undefined && <BannerView status="error" title="Week unavailable" description={props.rangeError} />}
            {/* A gesture's error; a read's is said once, in the grid and on the footer's line (#1398, CL11). */}
            {error !== undefined && <Box css={styles.error} role="alert">{error}</Box>}
        </>} footer={<>
            {colorBy.legend({ phone })}
            <RosterFooter styles={styles} vocabulary={value.vocabulary} duties={dutyPart} noun={{ singular: `${dutyName} event`, plural: `${dutyName} events` }} line={line}
            optimise={{ line: optimiseParts.line, legend: optimiseParts.legend }} />
        </>}>
            {/* A failed week's main is not retained: its Retry is in it. The board is the keyboard's surface and its anchor,
                never a tab stop, as the Calendar's is: a click on a part of it that holds nothing focusable puts the keyboard
                here, where `[` and `]` step the week, and what Delete takes away leaves it here. */}
            <Box ref={main} css={styles.main} data-roster-main="" tabIndex={-1} aria-disabled={retained && read.state !== "failed" ? true : undefined}
                data-roster-stale={stale ? "" : undefined} data-roster-narrow={narrow ? "" : undefined}>
                <RosterViews {...viewProps} anchor={anchor} onAnchor={onAnchor} picked={picked} />
            </Box>
        </BuilderFrame>
        </LoadingReveal>
    </Box></FieldAskProvider>;
}

/** The Roster over the app's records: its narrowing, its week and its editing, around the frame. */
function RosterRoot({ value: source, storageKey }: EastChakraRosterProps) {
    const key = `${storageKey}.${source.id.type === "some" ? source.id.value : "roster"}`;
    const { state: display, setState: setDisplay } = usePersistedState(`${key}.display`, { density: source.settings.density.type, chipSkills: source.settings.chipSkills, requirements: source.settings.requirements }, readRosterDisplay);
    // The narrowing chooses which people, activities and patterns show, read from the slice itself (#1342); coverage, pay and checks read every one.
    const visibility = useRosterVisibility(source, "people");
    const activities = useRosterVisibility(source, "activities");
    const patterns = useRosterVisibility(source, "patterns");
    const value: RosterValue = useMemo(() => ({ ...source, visiblePeople: visibility.keys, visibleActivities: activities.keys, settings: { ...source.settings, ...display, density: variant(display.density, null) } }),
        [source, display, visibility.keys, activities.keys]);
    // What the rail shows of each Library tab's source, and how that source alone clears.
    const peopleShown = useSourceShown(visibility, rosterPart(source, "people"));
    const activitiesShown = useSourceShown(activities, rosterPart(source, "activities"));
    const patternsShown = useSourceShown(patterns, rosterPart(source, "patterns"));
    const shown = useMemo(() => ({ people: peopleShown, activities: activitiesShown, patterns: patternsShown }), [peopleShown, activitiesShown, patternsShown]);
    const [narrow, setNarrow] = useState(false);
    const window = useRosterWindow(value, key, narrow);
    // The duties' source of the slice holds the span's window — its weeks and the twelve hours either side their duties may start from
    // their shifts' — which the Roster's own navigation writes (D9), so the rail's count and a Save's notice read the window it reads.
    const span = spanWindow(window.span);
    const chrome = source.slice.type === "some" ? source.slice.value : undefined;
    const dutyError = useSourceWindow(chrome, source.duty.kind.key, span.from, span.to, "The week could not be applied");
    // The reference record's source (#1551) holds the same window, as the duties' does: the check reads each week's rows of it beside them.
    const referenceError = useSourceWindow(chrome, SCHEDULE_REFERENCE, span.from, span.to, "The week could not be applied to the reference record");
    const rangeError = dutyError ?? referenceError;
    const frame = { source, value, storageKey: key, window, visibility, activities, patterns, shown, display, setDisplay, rangeError, onNarrow: setNarrow };
    return source.settings.readOnly ? <RosterFrame {...frame} editing={undefined} /> : <EditableRoster {...frame} />;
}
/** The e3 renderer owns the frame; callers author only the Roster tag and bound data. */
export function EastChakraRoster(props: EastChakraRosterProps) {
    const error = configError(props.value);
    return error === undefined ? <RosterRoot {...props} /> : <BannerView status="error" title="Roster configuration" description={error} />;
}
implementUIComponent(RosterComponent, EastChakraRoster);
