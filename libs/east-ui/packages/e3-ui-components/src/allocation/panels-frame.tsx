/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The board's frame (#2093): one to three resource kinds side by side, each on
 * a time axis of its own, joined by links, over the app's own records, for as
 * many booking kinds as join the panels.
 *
 * It reads each kind's bookings from the resources' last count to the end of
 * the period in view, keeps one history over them all, and makes one board a
 * render (`panels-board.ts`) that every part of it reads: the panels
 * (`panels-view.tsx`), the Table, the Library, the Inspector and the toolbar.
 *
 * A hook a kind, and a hook a narrowed slot, are each read in a component of
 * its own (`shared/schedule/each-source.tsx`), so their number is the
 * payload's; the board is mounted anew where its panels change.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrayType, SortedMap, StringType, equalFor, fromEastTypeValue, none, type EastType, type ValueTypeOf, type option } from "@elaraai/east";
import { Box, Button, useSlotRecipe } from "@chakra-ui/react";
import { AllocationIssueType, AllocationOptimiseDecisionRequestType, SCHEDULE_REFERENCE } from "@elaraai/e3-ui/internal";
import type { RecordSliceBindType } from "@elaraai/east-ui/internal";
import {
    BannerView, BuilderFrame, NARROW_FRAME, SessionBanners, historyShortcut, optimiseMessages, takeKey, typedInto, useContainerBelow, useContainerWidth, useDataStable, useFormatters, useLanding,
    useLandingStyles, usePersistedState, useSliceReactivity, useTrackedEvaluation, type BuilderFramePanes, type EditIssue, type HistoryAction,
} from "@elaraai/east-ui-components";
import { LoadingReveal, keptRead, useSlotStyles } from "@elaraai/east-ui-components/internal";
import { BarStageContext, createBarStageStore, legendOf } from "../shared/bars/stages.js";
import { rowBreaches } from "../shared/bounds.js";
import { useColorBy } from "../shared/color/use-color-by.js";
import { optimiseLandedCounts } from "../shared/func/optimise-diff.js";
import { useOptimiseParts } from "../shared/func/optimise-parts.js";
import { NO_OPTIMISE_ROWS } from "../shared/func/optimise-rows.js";
import { scheduleOptimiseSessions } from "../shared/func/optimise-sessions.js";
import { optimiseSlice } from "../shared/func/optimise-slice.js";
import { PLAIN_FUNC_BINDING } from "../shared/func/use-func-call.js";
import { useOptimiseMarks } from "../shared/func/use-optimise-marks.js";
import { useOptimise, type OptimiseSessions } from "../shared/func/use-optimise.js";
import { periodLoading, periodLoadingLine, periodRead, retryPeriod } from "../shared/loading.js";
import { refuseRow } from "../shared/refuse-row.js";
import { scheduleConflictValue } from "../shared/schedule/conflict-names.js";
import { EachSource } from "../shared/schedule/each-source.js";
import type { SchedulePoint } from "../shared/schedule/editing.js";
import { FieldAskProvider, useFieldAsks } from "../shared/schedule/field-ask.js";
import { useClassesAhead, useMoveGhostClasses } from "../shared/schedule/move-ghost.js";
import { heldUnderMoves } from "../shared/schedule/moved.js";
import { scheduleRefusals, type ScheduleRefusal } from "../shared/schedule/refusals.js";
import { useSourceWindow } from "../shared/schedule/source-window.js";
import { useSourceHidden } from "../shared/schedule/hidden.js";
import { useSourceShown } from "../shared/schedule/source-tab.js";
import { sourcePart, useSourceVisibility, type KeyVisibility } from "../shared/schedule/visibility.js";
import { sameDay, type Range } from "../shared/schedule/window.js";
import { useAppToolbar } from "../shared/toolbar-items.js";
import { allocationCommands } from "./actions.js";
import { BookingFocusContext, type BookingFocus } from "./bin-focus.js";
import { AllocationDataReader, bookingChoicesOf, initialAllocationData, type AllocationData, type AllocationReads } from "./data.js";
import type { Refusal } from "./drag.js";
import { PERIODS, bookingBounds, useAllocationEditing, useAllocationStanding, type AllocationEditing } from "./editing.js";
import { bookingBreaches, bookingElsewhere, breachIssues, keepOnBoard, usePeriodPublish } from "./frame-parts.js";
import { dayOf } from "./amounts.js";
import { bookingCode } from "./inspector-model.js";
import { binLength } from "./lane-time.js";
import { allocationMessages, type AllocationWords } from "./messages.js";
import {
    DAY, NARROW_WIDTH, NO_PERIOD, allocationContext, allocationDomain, allocationReferenceCheckEncoder, byWeek, compareDate, compareString, dayKey, dayStart, editableStatus, kindValue, periodSpan, started, statusText,
    type AllocationDomain, type AllocationPayload, type AllocationStyles, type AllocationValue, type Booking, type Context, type Day, type Issue, type PlacedPeriod, type StockCourse, type StoredBooking,
} from "./model.js";
import { NounsContext, a, one, other, type Noun } from "./nouns.js";
import {
    allocationOptimiseRequest, landPanelsOptimise, lockAllocationCommands, panelsMarksUnder, panelsOptimiseTypes,
    type AllocationOptimiseRequest, type AllocationOptimiseResult, type PanelsOptimiseResult, type PanelsOptimised,
} from "./optimise.js";
import { allocationRuns } from "./optimise-runs.js";
import { useKindFit, type KindFit } from "./panel-fit.js";
import { usePanelsInspector } from "./panel-inspector.js";
import { usePanelsLibrary } from "./panel-library.js";
import type { PanelLinkRef } from "./panel-links.js";
import {
    NO_COLORS, acrossIssues, aroundDay, bookingFocusId, colorKinds, holderScale, laneOverlapIssues, periodWords, startText, stockIssues, type BoardIssue, type CutPreview, type HolderBoard, type KindBoard, type PanelFollow, type PanelsBoard, type SlotShown,
} from "./panels-board.js";
import { usePanelsDrag, type PanelCardGrip } from "./panels-drag.js";
import { PanelsFooter } from "./panels-footer.js";
import { focusesOf, inView, linkedOf, selectionPanel, type BookingsByKind, type PanelSelection } from "./panels-model.js";
import { usePanelsToolbar } from "./panels-toolbar.js";
import { openPanel, panelsAcross, showPanels, shownPanels, togglePanel, PANEL_RAIL, type PanelsRoom, type PanelsView as PanelsViewState } from "./panels.js";
import { PanelsView, panelLeast, useScrollGutter } from "./panels-view.js";
import { RunPlaces, bringRunIntoView, stageRun, type LandedLink } from "./run-landing.js";
import { movesByResource, movesOf, stockViews, type StockMove, type StockViews } from "./stock.js";
import { ROW_H } from "./timeline-layout.js";
import { pickerDays } from "./toolbar.js";
import { usePanelSummaries } from "./use-summaries.js";
import { panelReads, stepDay, usePanelsWindow, type PanelsWindow } from "./window.js";
import { periodRange } from "../shared/schedule/window.js";

const keyEqual = equalFor(StringType);
const sameIssues = equalFor(ArrayType(AllocationIssueType));
const readTab = keptRead.record<{ tab: string }>({ tab: keptRead.string });
/** How long the panels take to open and slide to rest, before a run lands in them (ms). */
const PANELS_OPEN_MS = 340;
/** How long the side panes have to make room for them (ms). */
const PANELS_GIVE_UP_MS = 1500;
const NO_DATES: readonly Date[] = [];
const NO_STORED: ReadonlyMap<string, StoredBooking> = new Map();
const NO_MOVES: readonly StockMove[] = [];
const NO_PERIOD_DRAFTS: ReadonlyMap<string, Uint8Array | undefined> = new Map();
/** A board that takes no edit holds no draft: the one object its fits' answers are kept for. */
const NO_FIT_DRAFTS: object = {};
/** What a drag alone draws on the board, beside its ghost, and in the Inspector: the slots of each recipe. */
const BOARD_DRAG_SLOTS = ["links", "linkLines", "overLinks", "rank", "reason", "runLabel", "runMeta", "fitsMarker", "landingBin", "rowReach"] as const;
const INSPECTOR_DRAG_SLOTS = ["section", "line", "absent", "when", "dropRow", "dropRank"] as const;
/** The frame's root takes the focus a click on a part of it holding nothing focusable gives. */
const CLICK_FOCUS: Readonly<Record<string, string>> = { tabIndex: "-1" };
/** The same objects, one by one: what each kind's read keeps while nothing of it moved. */
const sameEach = <T extends object>(a: readonly T[], b: readonly T[]): boolean => a.length === b.length && a.every((one, i) => Object.is(one, b[i]));

type Chrome = Extract<AllocationPayload["slice"], { type: "some" }>["value"];
type Part = ValueTypeOf<RecordSliceBindType>;

/** Props of {@link PanelsAllocation}: the payload, and the key its state is kept under. */
export interface PanelsAllocationProps { readonly value: AllocationPayload; readonly storageKey: string }

// ── The slice: each record's window, and what each slot shows ──

/** What every booking kind's source is given: the rail, and the time its bookings are read over. */
interface WindowContext { readonly chrome: Chrome | undefined; readonly window: Range }
/** One record's source of the slice: why its window could not be written there, and its own choices, printed. */
interface Windowed { readonly error: string | undefined; readonly choices: string }

function useWindowed(source: string, { chrome, window }: WindowContext): Windowed {
    const part = sourcePart(chrome, source);
    useSliceReactivity(part?.key);
    const error = useSourceWindow(chrome, source, window.from, window.to, "The period could not be applied");
    const choices = bookingChoicesOf(part);
    return useMemo(() => ({ error, choices }), [error, choices]);
}

/** A slot the rail may narrow: a panel's resources, or a kind's requests. */
interface NarrowSlot { readonly slot: string; readonly noun: Noun; readonly keys: KindNarrowed; readonly rows: readonly { key: string }[] }
type KindNarrowed = AllocationPayload["kinds"][number]["narrowed"]["lanes"];

function useSlotShown({ slot, noun, keys, rows }: NarrowSlot, chrome: Chrome | undefined): SlotShown {
    const read = useSourceVisibility(chrome, slot, keys, rows, { changed: `${noun.one} results changed; retry the narrowing.`, failed: `Could not load ${one(noun)} results` });
    const source = useSourceShown(read, sourcePart(chrome, slot)), hidden = useSourceHidden("Allocation", sourcePart(chrome, slot));
    // The retry reads the narrowing as it stands: one function, whatever renders between.
    const latest = useRef(read.retry);
    latest.current = read.retry;
    const retry = useCallback(() => latest.current(), []);
    const { keys: visible, chosen, held, ready, loading, error } = read;
    const shown = useMemo((): KeyVisibility => ({ keys: visible, chosen, held, ready, loading, error, retry }), [visible, chosen, held, ready, loading, error, retry]);
    return useMemo(() => ({ slot, noun, shown, source, hidden }), [slot, noun, shown, source, hidden]);
}

/** Every slot the board's rail may narrow, each once: a panel's resources, and each kind's requests. */
function narrowSlots(payload: AllocationPayload): NarrowSlot[] {
    const slots = new Map<string, NarrowSlot>();
    for (const [i, kind] of payload.kinds.entries()) {
        const { labels, resources } = kindValue(payload, i), holder = payload.holders.get(kind.booking.allocations)!;
        slots.set(kind.booking.lanes, { slot: kind.booking.lanes, noun: labels.lane, keys: kind.narrowed.lanes, rows: kind.lanes });
        slots.set(kind.booking.allocations, { slot: kind.booking.allocations, noun: labels.resource, keys: holder.narrowed, rows: resources });
        slots.set(kind.source, { slot: kind.source, noun: labels.request, keys: kind.narrowed.requests, rows: kind.requests });
    }
    return [...slots.values()];
}

// ── Each kind's bookings, read in a component of its own ──

/** One kind as its component reads it: everything of its but its commands, which the board's selection makes. */
type KindRead = Omit<KindBoard, "commands" | "conflicted" | "today"> & { readonly breaches: ReturnType<typeof bookingBreaches>; readonly today: KindBoard["today"] };

/** What every kind's read is given. */
interface KindContext {
    readonly data: AllocationData; readonly current: boolean; readonly day: Date; readonly range: Range; readonly across: ReadonlySet<string>; readonly status: Day["status"]; readonly heldStatus: Day["status"];
    readonly editing: AllocationEditing | undefined; readonly sessions: OptimiseSessions; readonly shown: ReadonlyMap<string, SlotShown>;
}

/** A kind's bookings, whatever their day, drafts in place: a draft of any day, and one a draft removes gone. */
function useKindRead(value: AllocationValue, { data, current, day, range, across: runsAcross, status, heldStatus, editing, sessions, shown }: KindContext): KindRead {
    const slot = value.booking.kind.key, domain: AllocationDomain = allocationDomain(value.booking.rowType), across = runsAcross.has(value.booking.lanes), bin = binLength(value.every);
    const rows = data.bookings.get(slot) ?? NO_STORED, drafted = editing?.bookings.get(slot), moved = editing?.schedule.movedFrom(slot);
    const stored = useMemo(() => heldUnderMoves(current ? rows : NO_STORED, moved), [current, rows, moved]);
    const heldBookings = useMemo(() => new SortedMap<string, Booking>([...stored].map(([id, { roles, row }]) => [id, domain.booking(roles, row)] as const), compareString), [stored, domain]);
    // Bookings not read yet draw none, their drafts included: a board of drafts alone would be another plan.
    const planBookings = useMemo(() => {
        if (!current || drafted === undefined || drafted.size === 0) return heldBookings;
        const out = new SortedMap<string, Booking>(heldBookings, compareString);
        for (const [id, draft] of drafted) if (draft === undefined) out.delete(id); else out.set(id, domain.booking(draft.roles, draft.row));
        return out;
    }, [current, heldBookings, drafted, domain]);
    const plan = useMemo((): Day => ({ status, bookings: planBookings }), [status, planBookings]);
    const held = useMemo((): Day => ({ status: heldStatus, bookings: heldBookings }), [heldStatus, heldBookings]);
    const today = useMemo(() => {
        const of = (from: Day): Day => ({ status: from.status, bookings: new SortedMap([...from.bookings].filter(([, booking]) => inView({ across, bin }, booking, day, range)), compareString) });
        return { plan: of(plan), held: of(held) };
    }, [plan, held, day, range, across, bin]);
    const context: Context = useMemo(() => allocationContext(value), [value]);
    const { fields, editing: kindEditing } = value.booking.kind, keyTypeValue = kindEditing.keyType;
    const keyType = useMemo(() => keyTypeValue.type === "some" ? fromEastTypeValue(keyTypeValue.value) as EastType : StringType, [keyTypeValue]);
    const breachesOf = useMemo(() => rowBreaches(fields, domain.rowType, bookingBounds(value.booking)), [fields, domain, value.booking]);
    const breaches = useMemo(() => bookingBreaches(plan.bookings, stored, drafted, breachesOf), [plan.bookings, stored, drafted, breachesOf]);
    const bounded = useCallback((id: string) => breaches.has(id), [breaches]);
    const colorsOf = useCallback((id: string) => drafted?.get(id)?.colors ?? stored.get(id)?.colors ?? NO_COLORS, [drafted, stored]);
    const stocked = value.stocks.type === "some";
    const asked = useMemo(() => ({ sessions, drafts: editing?.schedule.drafts ?? NO_FIT_DRAFTS }), [sessions, editing?.schedule.drafts]);
    // Over stock the fit reads every booking there is; over a day's loads, the plan day's.
    const fit: KindFit = useKindFit({ value, domain, keyType, day, plan: stocked ? plan : today.plan, context, asked });
    const lanesShown = shown.get(value.booking.lanes)!.shown, requestsShown = shown.get(value.source)!.shown;
    return useMemo((): KindRead => ({
        slot, value, domain, context, keyType, lanes: value.booking.lanes, holder: value.booking.allocations, flow: value.booking.flow.type, bin, across,
        plan, held, today, stored, drafted, colorsOf, fit, lanesShown, requestsShown, bounded, breaches,
    }), [slot, value, domain, context, keyType, bin, across, plan, held, today, stored, drafted, colorsOf, fit, lanesShown, requestsShown, bounded, breaches]);
}

// ── The frame ──

interface FrameProps {
    readonly payload: AllocationPayload; readonly values: readonly AllocationValue[]; readonly storageKey: string; readonly window: PanelsWindow; readonly reads: AllocationReads;
    readonly windowed: readonly Windowed[]; readonly shown: ReadonlyMap<string, SlotShown>; readonly editing: AllocationEditing | undefined;
    /** Why the plan day could not be written to the source of the reference record the app's check reads. */
    readonly referenceError: string | undefined;
}

/** The own row of a period, read: its status. */
function periodOf(payload: AllocationPayload, bytes: Uint8Array | undefined): PlacedPeriod {
    if (bytes === undefined || payload.periods.type !== "some") return NO_PERIOD;
    return { bytes, status: payload.periods.value.status(bytes) };
}

/** A board over the app's records: its view, what it reads, and what the rail shows of each slot, around the frame. */
export function PanelsAllocation({ value: payload, storageKey }: PanelsAllocationProps) {
    const key = `${storageKey}.${payload.id.type === "some" ? payload.id.value : "allocation"}`;
    const window = usePanelsWindow(payload, key);
    const reads = useMemo(() => panelReads(payload, window.day, window.range), [payload, window.day, window.range]);
    const chrome = payload.slice.type === "some" ? payload.slice.value : undefined;
    const values = useMemo(() => payload.kinds.map((_, i) => kindValue(payload, i)), [payload]);
    const sources = useMemo(() => payload.kinds.map(kind => kind.booking.kind.key), [payload]), slots = useMemo(() => narrowSlots(payload), [payload]);
    const windowContext = useMemo((): WindowContext => ({ chrome, window: reads.window }), [chrome, reads.window]);
    // The reference record's source (#1551) holds the plan day: the check reads the day's rows of it beside the day's bookings.
    const referenceError = useSourceWindow(chrome, SCHEDULE_REFERENCE, window.day, new Date(window.day.getTime() + DAY), "The day could not be applied to the reference record");
    return <EachSource sources={sources} context={windowContext} read={useWindowed}>{windowed =>
        <EachSource sources={slots} context={chrome} read={useSlotShown}>{shown =>
            <PanelsEditing payload={payload} values={values} storageKey={key} window={window} reads={reads} windowed={windowed} shown={shown} referenceError={referenceError} />}
        </EachSource>}
    </EachSource>;
}

/** The board's editing, a read-only one's none: it never creates a session. */
function PanelsEditing({ shown, ...props }: Omit<FrameProps, "editing" | "shown"> & { readonly shown: readonly SlotShown[] }) {
    const bySlot = useMemo(() => new Map(shown.map(slot => [slot.slot, slot] as const)), [shown]);
    return props.payload.settings.readOnly ? <PanelsFrame {...props} shown={bySlot} editing={undefined} /> : <EditablePanels {...props} shown={bySlot} />;
}

function EditablePanels(props: Omit<FrameProps, "editing">) {
    const { payload } = props;
    // Each kind's Save notice counts what leaves its own source's narrowing.
    const recordSlices = useMemo(() => payload.kinds.flatMap((kind): Part[] => {
        const part = sourcePart(payload.slice.type === "some" ? payload.slice.value : undefined, kind.booking.kind.key);
        return part === undefined ? [] : [part];
    }), [payload]);
    const editing = useAllocationEditing(payload, props.storageKey, props.reads, recordSlices);
    return <PanelsFrame {...props} editing={editing} />;
}

/** The board's reads, and each kind's bookings from them, around what draws them. */
function PanelsFrame(props: FrameProps) {
    const { payload, values, storageKey, window, reads, windowed, shown, editing } = props, { day, view, range } = window;
    const sunday = payload.settings.weekStart.type === "sunday";
    // Once what the board shows has landed, the periods either side are read ahead (#1398, CL7): a step to one shows it at once.
    const ahead = useMemo(() => [1, -1].map(step => { const to = stepDay(day, view.period, step); return panelReads(payload, to, periodRange(to, view.period, sunday)); }),
        [payload, day, view.period, sunday]);
    const [pickerWeeks, setPickerWeeks] = useState(NO_DATES);
    const picker = useMemo(() => pickerDays(pickerWeeks), [pickerWeeks]);
    const choices = windowed.map(({ choices: made }) => made).join("\u0000");
    const [data, setData] = useState<AllocationData>(() => initialAllocationData(reads));
    // The time in view is read once its window is: another plan day of a week in view reads nothing new.
    const current = data.ready && compareDate(data.reads.window.from, reads.window.from) === 0 && compareDate(data.reads.window.to, reads.window.to) === 0
        && compareDate(data.reads.periods.from, reads.periods.from) === 0 && compareDate(data.reads.periods.to, reads.periods.to) === 0;
    const periodFrom = periodSpan(payload, day).from, periodId = dayKey(periodFrom), periodRow = current ? data.periods.get(periodFrom) : undefined;
    useAllocationStanding(editing, current ? data.bookings : undefined, periodRow, periodId);
    const periodDrafts = editing?.periods ?? NO_PERIOD_DRAFTS;
    const heldPeriod = useMemo(() => periodOf(payload, periodRow), [payload, periodRow]);
    const period = useMemo(() => periodDrafts.has(periodId) ? periodOf(payload, periodDrafts.get(periodId)) : heldPeriod, [periodDrafts, periodId, payload, heldPeriod]);
    const format = useFormatters(), words = useMemo((): AllocationWords => ({ ...format, m: allocationMessages }), [format]);
    // Each record's session, by the record it edits: what a fit, and a run of the optimiser, take their drafts from.
    const now = useRef(editing); now.current = editing;
    const sessions = useMemo(() => {
        const records = new Map([...payload.kinds.map(({ booking }) => [booking.kind.key, booking.kind.editing.sourceId] as const),
            ...(payload.periods.type === "some" ? [[PERIODS, payload.periods.value.editing.sourceId] as const] : [])]);
        return scheduleOptimiseSessions(() => now.current?.schedule, kind => records.get(kind), words);
    }, [payload, words]);
    const across = useMemo(() => new Set(payload.panels.flatMap(({ slot, axis }) => axis.type === "horizontal" ? [slot] : [])), [payload.panels]);
    const context = useMemo((): KindContext => ({ data, current, day, range, across, status: period.status, heldStatus: heldPeriod.status, editing, sessions, shown }),
        [data, current, day, range, across, period.status, heldPeriod.status, editing, sessions, shown]);
    return <>
        <AllocationDataReader value={payload} reads={reads} ahead={ahead} pickerDays={picker} choices={choices} onData={setData} />
        <EachSource sources={values} context={context} read={useKindRead}>{kinds =>
            <PanelsBody {...props} storageKey={storageKey} kinds={kinds} data={data} current={current} period={period} heldPeriod={heldPeriod} words={words} sessions={sessions}
                onPickerWeeks={setPickerWeeks} />}
        </EachSource>
    </>;
}

interface BodyProps extends FrameProps {
    readonly kinds: readonly KindRead[]; readonly data: AllocationData; readonly current: boolean; readonly period: PlacedPeriod; readonly heldPeriod: PlacedPeriod;
    readonly words: AllocationWords; readonly sessions: OptimiseSessions; readonly onPickerWeeks: (weeks: readonly Date[]) => void;
}

/** The board a render makes, and what draws it. */
function PanelsBody({ payload, storageKey: key, window, reads, windowed, referenceError, shown, editing, kinds: read, data, current, period, heldPeriod, words, sessions, onPickerWeeks }: BodyProps) {
    const { day, view, range, change } = window, { settings } = payload;
    const recipe = useSlotRecipe({ key: "allocationBuilder" });
    const styles = useMemo(() => recipe({}) as unknown as AllocationStyles, [recipe]);
    // What a drag draws has its classes already, made as the board is drawn, ahead of the first drag (#1594).
    useMoveGhostClasses(styles);
    useClassesAhead(styles, BOARD_DRAG_SLOTS);
    useClassesAhead(useSlotStyles("allocationInspector") as unknown as AllocationStyles, INSPECTOR_DRAG_SLOTS);
    const root = useRef<HTMLDivElement>(null), main = useRef<HTMLDivElement>(null), panes = useRef<BuilderFramePanes>(null);
    const room = useContainerWidth(main), narrow = useContainerBelow(main, NARROW_WIDTH), gutter = useScrollGutter(main);
    // The frame's own phone, which has no strip of colours over its footer: its toolbar's menu lists them.
    const frameWidth = useContainerWidth(root), phone = frameWidth > 0 && frameWidth <= NARROW_FRAME;
    const bookings = useMemo((): BookingsByKind => new Map(read.map(kind => [kind.slot, { slot: kind.slot, lanes: kind.lanes, holder: kind.holder, flow: kind.flow, across: kind.across, bin: kind.bin, bookings: kind.plan.bookings }] as const)), [read]);
    const viewed = useRef(range); viewed.current = range;

    // ── What is selected, and what a gesture said ──
    const [selection, setSelection] = useState<PanelSelection>();
    const [follow, setFollow] = useState<PanelFollow>({ nonce: 0, soft: false });
    const [cut, setCut] = useState<CutPreview>();
    const [error, setError] = useState<string>();
    const [refusal, setRefusal] = useState<Refusal>();
    const [pick, setPick] = useState<PanelCardGrip>();
    const [chooser, setChooser] = useState<{ readonly kind: string; readonly id: string }>();
    const [refusedAt, setRefusedAt] = useState<{ readonly id: string; readonly why: string }>();
    const { state: inspectorTab, setState: setInspectorTab } = usePersistedState<{ tab: string }>(`${key}.inspector.tab`, { tab: "details" }, readTab);
    const toDay = useCallback((to: Date) => { const date = dayStart(to).getTime(); change(was => date === was.date ? was : { ...was, date }); }, [change]);
    const [link, setLink] = useState<PanelLinkRef>();
    const select = useCallback((next: PanelSelection | undefined, soft = false) => {
        setSelection(next); setCut(undefined); setError(undefined); setRefusal(undefined); setPick(undefined); setChooser(undefined); setLink(undefined);
        if (next !== undefined) setFollow(before => ({ nonce: before.nonce + 1, soft }));
        // A booking of another day makes its day the plan day (§5.5); one its panel draws already, in the period in view, does not.
        const kind = next?.type === "booking" ? bookings.get(next.kind) : undefined, booking = next?.type === "booking" ? kind?.bookings.get(next.id) : undefined;
        if (kind !== undefined && booking !== undefined && !(kind.across && inView(kind, booking, day, viewed.current))) toDay(booking.at);
    }, [bookings, toDay, day]);
    const inspect = useCallback((next: PanelSelection | undefined, soft = false) => { select(next, soft); if (next !== undefined) setInspectorTab({ tab: "details" }); }, [select, setInspectorTab]);
    const selectLink = useCallback((next: PanelLinkRef) => { inspect({ type: "booking", kind: next.kind, id: next.booking }, true); setLink(next); }, [inspect]);
    // A pick's fits are Details' (A34): picking opens them.
    const pickCard = useCallback((next: PanelCardGrip | undefined) => { setPick(next); setRefusal(undefined); if (next !== undefined) setInspectorTab({ tab: "details" }); }, [setInspectorTab]);
    const choose = useCallback((booking: { readonly kind: string; readonly id: string } | undefined) => {
        if (booking === undefined) { setChooser(undefined); return; }
        inspect({ type: "booking", ...booking }); setChooser(booking); panes.current?.reveal("end");
    }, [inspect]);
    const onRefused = useCallback((why: string, id?: string) => { setError(why); if (id !== undefined) setRefusedAt({ id, why }); }, []);
    useLayoutEffect(() => {
        if (refusedAt === undefined) return;
        refuseRow(main.current, ["data-allocation-card"], refusedAt.id, refusedAt.why);
        refuseRow(main.current, ["data-allocation-row"], `booking:${refusedAt.id}`, refusedAt.why);
    }, [refusedAt]);
    // A booking that goes on under another key stays selected under it (east-workspace#1709): each move followed once.
    const renumbered = editing?.schedule.renumbered;
    useLayoutEffect(() => {
        setSelection(was => {
            const to = was?.type === "booking" ? renumbered?.get(was.kind)?.get(was.id) : undefined;
            return was?.type !== "booking" || to === undefined ? was : { ...was, id: to };
        });
    }, [renumbered]);
    // A step of the plan day keeps a selection that its panel still draws; else a booking's first resource stands for it (§5.5). The
    // bookings are those read last: a step to a time not read yet reads none.
    const known = useRef(bookings);
    if (current) known.current = bookings;
    const dayEpoch = day.getTime();
    useEffect(() => {
        setCut(undefined); setError(undefined); setRefusal(undefined); setPick(undefined); setChooser(undefined);
        setSelection(was => {
            if (was === undefined || was.type === "resource") return was;
            if (was.type === "slot") return sameDay(was.at, new Date(dayEpoch)) ? was : undefined;
            const kind = known.current.get(was.kind), booking = kind?.bookings.get(was.id);
            if (kind === undefined || booking === undefined || inView(kind, booking, new Date(dayEpoch), viewed.current)) return was;
            const focus = focusesOf(was, known.current), first = focus === undefined ? undefined : [...focus.keys][0];
            return focus === undefined || first === undefined ? undefined : { type: "resource", slot: focus.slot, key: first };
        });
    }, [dayEpoch]);
    // Another layout draws no link to have selected (A7): its booking stays.
    useEffect(() => { setLink(undefined); }, [view.layout]);
    // A period or a layout changed: what is selected is brought into view there.
    useEffect(() => { setFollow(before => before.nonce === 0 ? before : { nonce: before.nonce + 1, soft: false }); }, [view.period, view.layout]);

    // The booking a search gives the keyboard waits for its element while it is the one selected, and until the viewer does something else.
    const [bookingFocus, setBookingFocus] = useState<string>();
    const focusBooking = useCallback((kind: string, id: string) => setBookingFocus(bookingFocusId(kind, id)), []);
    useEffect(() => {
        if (bookingFocus !== undefined && !(selection?.type === "booking" && keyEqual(bookingFocusId(selection.kind, selection.id), bookingFocus))) setBookingFocus(undefined);
    }, [selection, bookingFocus]);
    const bookingFocused = useMemo<BookingFocus>(() => ({ id: bookingFocus, done: () => setBookingFocus(undefined) }), [bookingFocus]);
    const dropBookingFocus = bookingFocus === undefined ? undefined : () => setBookingFocus(undefined);

    // ── The commands, a kind at a time, over the one session ──
    const { publishing, publish } = usePeriodPublish(editing, payload, periodSpan(payload, day).from, byWeek(payload) ? "week" : "day");
    const narrowing = [...shown.values()].map(slot => slot.shown);
    const color = useColorBy({ kinds: colorKinds(payload), initialColor: payload.initialColor, readOnly: payload.colorReadOnly, chrome: payload.slice.type === "some" ? payload.slice.value : undefined, storageKey: key });
    const narrowingLoading = narrowing.some(n => n.loading), narrowingFailed = narrowing.some(n => n.error !== undefined);
    const stale = current && (data.filtering || narrowingLoading), retained = stale || narrowingLoading || narrowingFailed;
    const periodDrafts = editing?.periods ?? NO_PERIOD_DRAFTS;
    const editableAt = useCallback((at: Date): boolean => {
        if (payload.periods.type !== "some") return true;
        // A period the board has not read says nothing of its status: it takes no edit.
        if (compareDate(at, reads.periods.from) < 0 || compareDate(at, reads.periods.to) >= 0) return false;
        const from = periodSpan(payload, dayStart(at)).from, id = dayKey(from), stored = data.periods.get(from);
        return editableStatus(periodOf(payload, stored).status) && editableStatus(periodOf(payload, periodDrafts.has(id) ? periodDrafts.get(id) : stored).status);
    }, [payload, reads.periods, data.periods, periodDrafts]);
    // ── The app's optimiser (#1409, §5.14) ── one run over the plan day: its answer over every
    // kind lands as one edit, held to each booking's own period, and what it left is kept by kind until Save.
    const landing = useLanding(root), landingStyles = useLandingStyles(), dayWords = words.weekdayDate(day);
    // The types a kind's answer is read by, the same objects while its record's are: a landing is compiled once for each.
    const keyTypes = useDataStable(read.map(kind => kind.keyType), sameEach), domains = useDataStable(read.map(kind => kind.domain), sameEach);
    const optimiseTypes = useMemo(() => panelsOptimiseTypes(domains.map(({ rowType }, i) => ({ slot: payload.kinds[i]!.booking.kind.key, keyType: keyTypes[i]!, rowType }))), [payload.kinds, keyTypes, domains]);
    const { marks: optimised, keep: keepOptimised, clear: clearOptimised } = useOptimiseMarks<PanelsOptimised, SchedulePoint>(editing?.schedule, editing?.schedule.version ?? 0, panelsMarksUnder);
    // How a run lands here (`run-landing.ts`): each open panel at its changes, then the bookings, their links and what they come to.
    const [runPlaces] = useState(() => new RunPlaces());
    const landAfter = useRef<(run: number) => void>(() => undefined), holdSummaries = useRef<() => void>(() => undefined);
    const latestRun = useRef({ read, editing, optimised, current, periods: reads.periods, editableAt, opening: false });
    const unit = byWeek(payload) ? "week" : "day", planDayOpen = editableStatus(heldPeriod.status) && editableStatus(period.status);
    // One run at a time, over the function of the decision asked for: the one that may change everything until another is picked.
    const runs = useMemo(() => allocationRuns(payload, read.map(kind => kind.value)), [payload, read]);
    const [askedRun, setAskedRun] = useState<{ readonly key: string; readonly n: number }>(), [aimed, setAimed] = useState<string>();
    const picked = runs.find(({ key: name }) => askedRun !== undefined && keyEqual(name, askedRun.key)) ?? runs.find(({ whole }) => whole) ?? runs[0];
    // The panels a run is about are shown first: its answer waits while they open.
    const [showing, setShowing] = useState<readonly string[]>(), showRun = useRef<(slots: readonly string[]) => boolean>(() => false), opening = showing !== undefined;
    const pickRun = useCallback((name: string) => {
        const aim = runs.find(({ key: of }) => keyEqual(of, name))?.aim, slots = aim === undefined ? [] : [...new Set([...aim.panels, ...aim.links.flat()])];
        if (showRun.current(slots)) setShowing(slots);
        setAskedRun(was => ({ key: name, n: (was?.n ?? 0) + 1 }));
    }, [runs]);
    latestRun.current = { read, editing, optimised, current, periods: reads.periods, editableAt, opening };
    const run = useOptimise<AllocationOptimiseRequest, AllocationOptimiseResult | PanelsOptimiseResult>({
        name: picked?.run.name ?? null, binding: picked?.run ?? PLAIN_FUNC_BINDING,
        // The time in view's read moves it too: an answer waits for the bookings, and their periods, as the board holds them.
        sessions, settleKey: `${editing?.schedule.version ?? 0}\u0000${current ? "read" : "reading"}\u0000${opening ? "opening" : ""}`, rowsByKey: editing?.schedule.rowsByKey ?? NO_OPTIMISE_ROWS,
        // A function that serves several decisions is told which was picked; the types' request is any other's.
        requestType: picked?.told === true ? AllocationOptimiseDecisionRequestType : optimiseTypes.request, resultType: optimiseTypes.result, scope: `${dayKey(day)}\u0000${view.period}`, storageKey: key,
        onLanded: (result, _request, n, byKey) => {
            const now = latestRun.current;
            if (now.editing === undefined) return undefined;
            if (!now.current || now.opening) return { waiting: true };
            const runText = words.number(n), { schedule } = now.editing;
            const landed = landPanelsOptimise({
                kinds: now.read, types: optimiseTypes, result, editing: now.editing, held: (kind, id) => schedule.row(kind, id) ?? byKey(kind, id), label: optimiseMessages.step({ run: runText }), runText,
                period: periodWords(words, view.period, day, range), before: now.optimised, periods: now.periods, editableAt: now.editableAt, unit, m: words.m, decides: picked!,
            });
            return optimiseLandedCounts(landed, left => { keepOptimised(left); holdSummaries.current(); landAfter.current(n); });
        },
    });
    const locked = run.running;
    // A result lands once every kind's bookings are read with its step: what moves then is the bookings alone, never a fit's answer.
    const drawnPlans = useDataStable(read.map(kind => kind.plan.bookings), sameEach);
    const optimiseParts = useOptimiseParts<AllocationOptimiseRequest>({
        run, landing, period: dayWords, readOnly: settings.readOnly || editing === undefined || (current && !planDayOpen), busy: publishing,
        request: n => allocationOptimiseRequest(day, optimiseSlice(payload.slice.type === "some" ? payload.slice.value : undefined), n, picked?.told === true ? picked.key : undefined), landKey: drawnPlans,
        menu: useMemo(() => runs.length < 2 && runs[0]?.whole !== false ? undefined : {
            choices: runs, onPick: pickRun, onAim: setAimed,
            asked: askedRun === undefined || picked === undefined ? undefined : { n: askedRun.n, period: picked.whole ? dayWords : `${picked.label} · ${dayWords}` },
        }, [runs, pickRun, askedRun, picked, dayWords]),
        staged: useMemo(() => ({
            before: ready => bringRunIntoView(runPlaces, root.current, ready),
            stage: () => stageRun(main.current, latestRun.current.read.flatMap((kind): LandedLink[] => [...latestRun.current.optimised?.get(kind.slot)?.links ?? []]
                .flatMap(([booking, resources]) => [...resources].map(resource => ({ kind: kind.slot, booking, slot: kind.holder, resource, lands: kind.flow === "in" }))))),
        }), [runPlaces]),
    });
    // What the menu's entry would change, or what the run out is changing: marked on the panels' heads, never on what they hold.
    const aim = useMemo(() => {
        const at = locked ? picked : runs.find(({ key: name }) => aimed !== undefined && keyEqual(name, aimed));
        return runs.length < 2 || at === undefined ? undefined : { ...at.aim, running: locked };
    }, [locked, picked, runs, aimed]);
    landAfter.current = optimiseParts.landAfter;
    // What the runs left goes with the drafts (R17), but for the step an Undo left to redo.
    const pendingSteps = editing?.history.pending ?? 0;
    useEffect(() => {
        if (pendingSteps === 0 && editing?.history.redoOrigin !== "optimise") clearOptimised();
    }, [pendingSteps, editing?.schedule.version, editing, clearOptimised]);

    const sessionsNow = editing?.schedule.sessions, version = editing?.schedule.version;
    const kinds = useMemo(() => read.map((kind): KindBoard => {
        const commands = allocationCommands({ value: kind.value, domain: kind.domain, day, plan: kind.plan, held: kind.held, period, heldPeriod, read: kind.stored, editing, ready: current && !publishing, retained, editableAt },
            (next, soft) => select(next === undefined ? undefined : next.type === "booking" ? { type: "booking", kind: kind.slot, id: next.id }
                : next.type === "resource" ? { type: "resource", slot: kind.holder, key: next.key } : { type: "slot", kind: kind.slot, lane: next.lane, at: new Date(next.at) }, soft),
            publish, onRefused);
        return {
            ...kind,
            conflicted: id => sessionsNow?.some(held => keyEqual(held.kind, kind.slot) && held.session.conflicts.has(id)) === true,
            // While a run is out (R2) no kind takes a gesture: every command refused, the drags off, the history locked.
            commands: locked ? lockAllocationCommands(commands) : commands,
        };
        // The sessions are mutable: the history's version says they moved.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }), [read, sessionsNow, version, day, period, heldPeriod, editing, current, publishing, retained, editableAt, select, publish, onRefused, locked]);

    // ── What each panel that holds draws ──
    const nowMark = useMemo(() => new Date(), []);
    const moves = useMemo(() => new Map([...payload.holders.keys()].map(slot => [slot, movesByResource(read.filter(kind => keyEqual(kind.holder, slot))
        .flatMap(kind => movesOf(kind.value.booking, kind.plan.bookings, booking => bookingCode(kind.context, booking, kind.value.labels))))] as const)), [payload.holders, read]);
    const kept = useRef(new Map<string, { period?: StockViews; today?: StockViews }>());
    const holders = useMemo(() => payload.panels.flatMap((panel): HolderBoard[] => {
        const holder = payload.holders.get(panel.slot);
        if (holder === undefined) return [];
        const on = kinds.filter(kind => keyEqual(kind.holder, panel.slot)), first = on[0]!, slot = shown.get(panel.slot)!, by = moves.get(panel.slot)!;
        const stocks = holder.stocks.type === "some" ? holder.stocks.value : undefined, was = kept.current.get(panel.slot) ?? {};
        // Over resources that hold a day's load, for days, the plan day is drawn among those around it.
        const around = stocks === undefined && !first.across && view.period === "day" ? aroundDay(payload.settings.horizon, day) : undefined;
        const { scale, bins } = holderScale(panel, view.period, range, nowMark, around);
        const over = stocks === undefined || !current ? undefined : stockViews(holder.resources, stocks, by, bins, was.period);
        const today = stocks === undefined || !current ? undefined : stockViews(holder.resources, stocks, by, [{ from: day, to: new Date(day.getTime() + 86_400_000) }], was.today);
        kept.current.set(panel.slot, { ...(over === undefined ? {} : { period: over }), ...(today === undefined ? {} : { today }) });
        return [{
            slot: panel.slot, panel, noun: first.value.labels.resource, kinds: on, resources: holder.resources, byKey: new Map(holder.resources.map(r => [r.key, r] as const)),
            unit: first.context.unit, shown: slot.shown, source: slot.source, scale, bins, stocked: stocks !== undefined,
            stock: resource => over?.get(resource)?.view, today: resource => today?.get(resource)?.view, moves: resource => by.get(resource) ?? NO_MOVES,
            // A day not read has no load, as it has no stock: its rows say neither, never that nothing is on them.
            loads: stocks === undefined && current ? first.domain.loads(day, first.across ? dayOf(first.plan, first.bin, day) : first.today.plan, first.context) : undefined,
        }];
    }), [payload, kinds, shown, moves, view.period, range, nowMark, current, day]);

    // ── Issues: today's a kind at a time, the stock's, and the app's own ──
    const refused = scheduleRefusals(editing?.schedule.sessions ?? []);
    const breaches = useDataStable(read.flatMap(kind => breachIssues(kind.value, kind.context, kind.plan.bookings, kind.breaches, refused)), sameIssues);
    // Over a reference record (#1551) the app's check is given its rows over the plan day, read with the day.
    const referenceType = payload.reference.type === "some" ? payload.reference.value.rowType : undefined, referenceRows = current ? data.reference : undefined;
    const readChecks = useCallback((): readonly BoardIssue[] => !current ? [] : kinds.flatMap((kind): BoardIssue[] => {
        const { value, domain, context, today } = kind, holder = holders.find(h => keyEqual(h.slot, kind.holder))!;
        if (value.check.type !== "some" || (referenceType !== undefined && referenceRows === undefined)) return [];
        const bytes = holder.stocked
            ? domain.encodeStockCheck({ day, plan: today.plan, context, courses: new SortedMap<string, StockCourse>(holder.resources.flatMap(({ key: resource }) => {
                const seen = holder.today(resource);
                return seen === undefined ? [] : [[resource, { opening: seen.opening, steps: [...seen.steps] }] as [string, StockCourse]];
            }), compareString) })
            : referenceType === undefined || referenceRows === undefined ? domain.encodeCheckContext({ day, plan: today.plan, context, loads: holder.loads! })
                : allocationReferenceCheckEncoder(value.booking.rowType, referenceType)({ day, plan: today.plan, context, loads: holder.loads!, reference: referenceRows.rows });
        return value.check.value(bytes).map(issue => ({ kind: kind.slot, issue }));
    }), [current, kinds, holders, day, referenceType, referenceRows]);
    const custom = useTrackedEvaluation(readChecks);
    const issues = useMemo((): readonly BoardIssue[] => {
        if (!current) return [];
        const builtIn = kinds.flatMap((kind): BoardIssue[] => {
            const holder = holders.find(h => keyEqual(h.slot, kind.holder))!;
            if (kind.across) return acrossIssues(kind, holder);
            const checked: Issue[] = kind.domain.check(day, kind.today.plan, kind.context);
            // Over stock, what a day's loads say of a resource is not so: its own trouble is the stock's.
            const own = holder.stocked ? checked.filter(({ kind: { type } }) => type === "unlinked" || type === "unallocated") : checked;
            return [...own.map(issue => ({ kind: kind.slot, issue })), ...laneOverlapIssues(kind)];
        });
        const slotOf = (issue: Issue) => kinds.find(kind => issue.booking.type === "some" && kind.plan.bookings.has(issue.booking.value))?.slot ?? kinds[0]!.slot;
        return [...builtIn, ...holders.flatMap(holder => stockIssues(holder, view.period)), ...breaches.map(issue => ({ kind: slotOf(issue), issue })),
            ...(custom.result.ok ? custom.result.value : [])];
    }, [current, kinds, holders, day, view.period, breaches, custom.result]);

    // ── What sums each panel up, the app's own (#2113) ──
    const summaries = usePanelSummaries({ payload, storageKey: key, day, kinds, holders, current, marked: optimised !== undefined, words });
    holdSummaries.current = summaries.hold;
    // Which stage their legend holds up: the bars alone hear it.
    const [barStages] = useState(createBarStageStore);

    // ── The panels' room ──
    const layout = view.layout, inPanel = selectionPanel(selection, bookings);
    const panelsRoom = useMemo((): PanelsRoom => ({
        layout, gutter, single: narrow, room: room === 0 ? Number.POSITIVE_INFINITY : room, selected: id => inPanel !== undefined && keyEqual(inPanel, id),
        panels: payload.panels.map(({ slot }) => {
            const kind = kinds.find(k => keyEqual(k.lanes, slot)), visible = kind?.lanesShown.keys;
            return { id: slot, lanes: kind === undefined ? undefined : visible?.type === "some" ? kind.value.lanes.filter(lane => visible.value.has(lane.key)).length : kind.value.lanes.length, table: panelLeast(kind, gutter) };
        }),
    }), [layout, gutter, narrow, room, inPanel, payload.panels, kinds]);
    const open = useMemo(() => shownPanels(view.panels, panelsRoom), [view.panels, panelsRoom]);
    const setPanels = useCallback((make: (was: PanelsViewState) => PanelsViewState) => change(was => { const next = make(was.panels); return Object.is(next, was.panels) ? was : { ...was, panels: next }; }), [change]);
    const toggle = useCallback((slot: string) => setPanels(was => togglePanel(was, slot, panelsRoom)), [setPanels, panelsRoom]);
    const reveal = useCallback((slot: string, thing: string) => {
        setPanels(was => openPanel(was, slot, panelsRoom));
        setFollow(before => ({ nonce: before.nonce + 1, soft: false, thing: { slot, key: thing } }));
    }, [setPanels, panelsRoom]);
    // What a run is about, shown before it lands: its panels open, and where the two of a link have no room side by side the
    // side panes fold, one after the other — a pane the frame had no room for opens in the room another leaves.
    showRun.current = slots => {
        const next = showPanels(view.panels, slots, panelsRoom);
        if (Object.is(next, view.panels)) return false;
        setPanels(() => next);
        return true;
    };
    // Until they show: a pane opens, folds and gives its room up over some frames, so what is open is looked at until it is right —
    // then for as long as a panel slides. A board with no room for the pair even so shows what it can.
    const openNow = useRef({ open, narrow });
    openNow.current = { open, narrow };
    const every = payload.panels.length;
    useEffect(() => {
        if (showing === undefined) return undefined;
        const began = performance.now();
        let there: number | undefined;
        const timer = setInterval(() => {
            const now = performance.now(), shown = openNow.current.narrow || showing.length === every || showing.every(slot => openNow.current.open.includes(slot));
            if (!shown && now - began < PANELS_GIVE_UP_MS) {
                there = undefined;
                const side = (["end", "start"] as const).find(at => (root.current?.querySelector<HTMLElement>(`[data-frame-slot="${at}"]`)?.offsetWidth ?? 0) > PANEL_RAIL + 1);
                if (side !== undefined) panes.current?.close(side);
                return;
            }
            there ??= now;
            if (now - there >= PANELS_OPEN_MS) setShowing(undefined);
        }, 40);
        return () => clearInterval(timer);
    }, [showing, every]);
    const [openRows, setOpenRows] = useState<ReadonlySet<string>>(new Set());
    const rowId = (slot: string, resource: string) => `${slot}\u0000${resource}`;
    const toggleRow = useCallback((slot: string, resource: string) => setOpenRows(was => {
        const next = new Set(was), id = rowId(slot, resource);
        if (!next.delete(id)) next.add(id);
        return next;
    }), []);

    // The legend of the summaries drawn: the open panels', on the Timeline.
    const bars = useMemo(() => layout !== "timeline" ? undefined : legendOf(open.flatMap(slot => {
        const summary = summaries.of(slot);
        return summary?.made === undefined ? [] : [{ title: summary.legend, stages: summary.made.stages }];
    })), [layout, open, summaries]);

    // ── The board ──
    const parts = useMemo(() => payload.kinds.map(({ booking }) => ({ entries: booking.kind.entries, part: sourcePart(payload.slice.type === "some" ? payload.slice.value : undefined, booking.kind.key) })), [payload]);
    const retry = useCallback(() => retryPeriod([...parts, ...(payload.periods.type === "some" ? [{ entries: payload.periods.value.entries }] : []),
        ...(payload.reference.type === "some" ? [{ entries: none, part: sourcePart(payload.slice.type === "some" ? payload.slice.value : undefined, SCHEDULE_REFERENCE) }] : [])]), [payload, parts]);
    const state = useMemo(() => periodRead({ current, error: data.error, name: dayWords, retry }), [current, data.error, dayWords, retry]);
    const focus = useMemo(() => focusesOf(selection, bookings), [selection, bookings]);
    const editable = kinds.some(kind => kind.commands.canEdit());
    const notStarted = current && payload.periods.type === "some" && !started(period) && kinds.every(kind => kind.today.plan.bookings.size === 0);
    const base: Omit<PanelsBoard, "drag" | "drop"> = {
        payload, storageKey: key, styles, format: words, words, window, day, period: view.period, range, kinds, holders, bookings, editing, selection, select, inspect, follow, focus,
        kindOf: slot => kinds.find(kind => keyEqual(kind.slot, slot)), holderOf: slot => holders.find(holder => keyEqual(holder.slot, slot)),
        linked: (kind, id) => linkedOf(kind, id, selection, bookings), editable, narrow, retained, read: state, current, notStarted, issues, summaries, bars, color, refusals: refused, optimised, lit: landing.lit || landing.coming, runPlaces,
        isOpen: (slot, resource) => openRows.has(rowId(slot, resource)), toggleRow, cut, setCut, refuse: setError, toDay, reveal,
        refusal, dismissRefusal: () => setRefusal(undefined), pick, setPick: pickCard, chooser, choose, slots: shown, link, selectLink, focusBooking,
    };
    const drag = usePanelsDrag(base, { enabled: editable && !retained && !narrow, pick, onRefuse: setRefusal });
    const board: PanelsBoard = { ...base, drag, drop: (grip, target) => {
        const verdict = drag.verdict(grip, target);
        // An answer still on its way says nothing yet: the card stays picked.
        if (verdict.pending) { drag.askAt(target); return; }
        setRefusal(verdict.allowed ? undefined : verdict.refusal);
        if (verdict.allowed) verdict.run?.();
    } };

    // ── The history, and where its issues are ──
    const history = editing?.history;
    const { acted } = optimiseParts;
    const onAction = useCallback((action: HistoryAction) => {
        if (locked) return;
        // A field typed into lets go first, committing what it holds: the history's buttons take no focus from it.
        const active = document.activeElement;
        if (active instanceof HTMLElement && typedInto(active)) active.blur();
        // A run's highlight ends with Undo, Save and Discard; a Redo of its step replays its landing (R9, R16).
        acted(action, history?.redoOrigin);
        history?.act(action);
    }, [history, locked, acted]);
    const drawnKey = (kind: string, id: string): string => editing?.schedule.drawnKey(kind, id) ?? id;
    /** A booking of a session's, where its draft places it, else where the record, a draft or a conflict of another time holds it. */
    const bookingOf = (kind: KindBoard | undefined, id: string): Booking | undefined =>
        kind === undefined ? undefined : kind.plan.bookings.get(id) ?? kind.held.bookings.get(id) ?? bookingElsewhere(kind.value.booking, kind.domain, editing, id);
    const where = (slot: string) => (issue: { entry: string }) => {
        const kind = board.kindOf(slot), booking = bookingOf(kind, issue.entry);
        return kind === undefined || booking === undefined ? drawnKey(slot, issue.entry)
            : `${bookingCode(kind.context, booking, kind.value.labels)} · ${kind.value.lanes.find(l => keyEqual(l.key, booking.lane))?.label ?? booking.lane} ${startText(kind, booking.at)}`;
    };
    const sessionOf = (issue: EditIssue) => {
        const source = history?.sourceOf(issue);
        return source === undefined ? undefined : editing?.schedule.sessions.find(held => keyEqual(held.key, source));
    };
    // A conflict's value as the panels write it: a booking's lane by its label, and each resource its split, or a landing, is keyed by.
    const conflictValue = editing === undefined ? undefined : scheduleConflictValue(editing.schedule, payload.kinds.map(({ booking }) => booking.kind), (booked, field, id, slot) => {
        const kind = board.kindOf(booked.key);
        if (slot !== undefined) return kind?.value.lanes.find(lane => keyEqual(lane.key, id))?.label;
        return kind !== undefined && booked.schedule.parts.some(part => keyEqual(part, field)) ? board.holderOf(kind.holder)?.byKey.get(id)?.label : undefined;
    });
    const onIssues = () => { setInspectorTab({ tab: "issues" }); panes.current?.open("end"); };
    const fieldAsks = useFieldAsks();
    // A Go to onto a time not in view: its booking, selected once that time's bookings are read.
    const [going, setGoing] = useState<{ readonly kind: string; readonly id: string }>();
    useEffect(() => {
        if (going === undefined || !current) return;
        setGoing(undefined);
        inspect({ type: "booking", ...going });
    }, [going, current, inspect]);
    const goTo = (slot: string | undefined, id: string, field: option<string> = none) => {
        const kind = slot === undefined ? undefined : board.kindOf(slot), booking = bookingOf(kind, id);
        if (kind === undefined || booking === undefined) { onIssues(); return; }
        fieldAsks.request(kind.slot, id, field);
        if (kind.plan.bookings.has(id)) { inspect({ type: "booking", kind: kind.slot, id }); return; }
        toDay(booking.at); setGoing({ kind: kind.slot, id });
    };
    const start = usePanelsLibrary(board, { narrow });
    const end = usePanelsInspector(board, { tab: inspectorTab.tab, onTab: tab => setInspectorTab({ tab }), onRefusal: (refusal: ScheduleRefusal) => goTo(refusal.kind, refusal.issue.entry, refusal.issue.field) });
    const toolbar = usePanelsToolbar(board, {
        setLayout: next => change(was => ({ ...was, layout: next, panels: panelsAcross(was.panels, next) })), publishing, onPublish: publish, onIssues, onAction, onPickerWeeks, picker: data.picker,
        status: payload.periods.type === "some" ? statusText(heldPeriod) : undefined, published: heldPeriod.status.type === "published",
        onIssue: issue => goTo(sessionOf(issue)?.kind, issue.entry, issue.field), onConflict: issue => goTo(sessionOf(issue)?.kind, issue.entry),
        where: issue => { const held = sessionOf(issue); return held === undefined ? issue.entry : where(held.kind)(issue); }, conflictValue,
        onClearFocus: () => select(undefined),
        optimise: optimiseParts.toolbarItem, optimiseEntry: optimiseParts.entry, locked, issuesFlash: landing.lit && optimised !== undefined,
    });
    const row = useAppToolbar(toolbar, payload.toolbarItems, `${key}.frame`);
    const nounsOf = (kind: KindRead) => other(kind.value.labels.booking);
    const line = useMemo(() => {
        const noun = read.map(nounsOf).join(" and ");
        const reading = periodLoading({ loading: data.loading && !data.filtering, error: data.error, retry }, [
            { noun, ready: true, loading: data.filtering, error: undefined, retry }, ...[...shown.values()].map(slot => ({ noun: other(slot.noun), ...slot.shown }))]);
        return periodLoadingLine(reading?.kind === "filtering" ? { kind: "filtering", noun } : reading, dayWords);
    }, [read, data.loading, data.filtering, data.error, retry, shown, dayWords]);
    const readOnly = settings.readOnly || (current && !editableStatus(heldPeriod.status));
    const sessionName = (kind: string) => keyEqual(kind, PERIODS) ? (unit === "week" ? "Weeks" : "Days") : board.kindOf(kind)?.value.booking.kind.name ?? kind;
    const rangeError = windowed.find(source => source.error !== undefined)?.error ?? referenceError;
    const cold = (!data.landed && data.error === undefined) || narrowing.some(n => !n.ready && n.loading);
    // As a drag goes, nothing above the board comes or goes (A22): a fit that fails, or answers, says so once it is dropped.
    const fitSaid = useRef<KindFit | undefined>(undefined);
    if (drag.grip === undefined) fitSaid.current = kinds.find(kind => kind.fit.error !== undefined)?.fit;
    const fitFailed = fitSaid.current;
    const removable = (): { readonly kind: KindBoard; readonly id: string } | undefined => {
        if (selection?.type !== "booking") return undefined;
        const kind = board.kindOf(selection.kind);
        return kind === undefined || !kind.commands.canEdit(selection.id) ? undefined : { kind, id: selection.id };
    };
    return <NounsContext.Provider value={kinds[0]!.value.labels}><BarStageContext.Provider value={barStages}><BookingFocusContext.Provider value={bookingFocused}><FieldAskProvider value={fieldAsks.asks}><Box ref={root} css={[styles.root, landingStyles.main]} data-allocation-frame=""
        data-allocation-readonly={readOnly ? "" : undefined} onPointerDownCapture={dropBookingFocus} onKeyDownCapture={dropBookingFocus} {...landing.attributes}>
        <LoadingReveal waiting={line?.kind === "loading"}>
        <BuilderFrame storageKey={`${key}.frame`} label={settings.title} loading={cold} loadingPitch={ROW_H} busy={data.loading || narrowingLoading} liveFooter phonePanel toolbar={row}
            start={start} end={end} panesRef={panes} rootProps={CLICK_FOCUS} onKeyDown={event => {
            if (event.defaultPrevented || typedInto(event.target)) return;
            const action = historyShortcut(event), going = event.key === "Delete" || event.key === "Backspace" ? removable() : undefined;
            if (action !== undefined && history !== undefined && !settings.readOnly && !locked && (editable || history.pending > 0)) { takeKey(event); onAction(action); }
            else if (event.key === "[" || event.key === "]") { takeKey(event); window.step(event.key === "[" ? -1 : 1); }
            // Esc closes the cut, else the Chooser, else lets the pick go, else clears what is selected and what was said — none to let go of, it goes on.
            else if (event.key === "Escape" && cut !== undefined) { takeKey(event); setCut(undefined); }
            else if (event.key === "Escape" && chooser !== undefined) { takeKey(event); setChooser(undefined); }
            else if (event.key === "Escape" && pick !== undefined) { takeKey(event); setPick(undefined); }
            else if (event.key === "Escape" && (selection !== undefined || error !== undefined || refusal !== undefined)) { takeKey(event); select(undefined); }
            // Delete unlinks the link selected, else removes the booking selected.
            else if (going !== undefined && link !== undefined) { takeKey(event); going.kind.commands.unlink(link.booking, link.resource); }
            else if (going !== undefined) {
                takeKey(event);
                // A locked booking stays, and keeps the keyboard.
                if (going.kind.commands.bookingLocked(going.id) === undefined) keepOnBoard(main.current, going.id);
                going.kind.commands.remove(going.id);
            }
        }} banners={<>
            {optimiseParts.banner}
            {editing?.schedule.sessions.map(part => <SessionBanners key={part.key} session={part.session} words={words} name={sessionName(part.kind)} where={where(part.kind)}
                onAction={action => editing.history.actOn(part.key, action)} />)}
            {current && heldPeriod.status.type === "published" && <BannerView status="info" title={`Published ${unit}`} description="Read-only view of the published plan." />}
            {current && heldPeriod.status.type === "other" && <BannerView status="info" title={`${heldPeriod.status.value} ${unit}`} description={`This ${unit} is read-only.`} />}
            {notStarted && <BannerView status="info" title="Day not started" description={`Book ${a(kinds[0]!.value.labels.request)} ${kinds.some(kind => !kind.across && kind.fit.takes !== undefined) ? "or reserve a slot " : ""}to start this day's plan.`} />}
            {!custom.result.ok && <BannerView status="warning" title="Additional checks unavailable" description="The plan's additional checks could not run. Built-in checks are still shown." />}
            {summaries.failed.length > 0 && <BannerView status="warning" title="Summary unavailable" description={`${summaries.failed.map(title => `“${title}”`).join(" and ")} could not be worked out. The plan itself is not affected.`} />}
            {[...shown.values()].map(({ slot, noun, shown: { error: why, retry: again } }) => why !== undefined && <BannerView key={slot} status="error" title={`${noun.one} results unavailable`} description={why}
                actions={<Button size="xs" variant="outline" onClick={again}>Retry</Button>} />)}
            {fitFailed !== undefined && <BannerView status="error" title="Fits couldn't be checked" description={fitFailed.error} actions={<Button size="xs" variant="outline" onClick={fitFailed.retry}>Retry</Button>} />}
            {rangeError !== undefined && <BannerView status="error" title="Period unavailable" description={rangeError} />}
            {error !== undefined && <Box css={styles.error} role="alert">{error}</Box>}
        </>} footer={<PanelsFooter board={board} line={line} optimise={{ line: optimiseParts.line, legend: optimiseParts.legend }} phone={phone} />}>
            <Box ref={main} css={styles.main} data-allocation-main="" tabIndex={-1} data-allocation-layout={layout} data-allocation-day={dayEpoch} data-allocation-period={view.period}
                aria-disabled={retained && state.state !== "failed" ? true : undefined} data-allocation-stale={stale ? "" : undefined} data-allocation-narrow={narrow ? "" : undefined}>
                <PanelsView board={board} room={panelsRoom} open={open} toggle={toggle} sessions={sessions} aim={aim} />
            </Box>
        </BuilderFrame>
        </LoadingReveal>
    </Box></FieldAskProvider></BookingFocusContext.Provider></BarStageContext.Provider></NounsContext.Provider>;
}
