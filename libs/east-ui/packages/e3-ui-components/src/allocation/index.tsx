/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Allocation's renderer (`Allocation Spec.md`, #1372, `Builder Interfaces
 * Spec.md` §6, §7, §9): the board in its BuilderFrame — one toolbar, the
 * banners, the panes, the footer's legend and its loading line (#1398), and
 * the cold load's cover at the board's own row pitch, the footer live under
 * it — over the
 * app's own records: its bookings and its days, a session each of one history,
 * read a day at a time and assembled into the day the Timeline, the Table, the
 * cards, the Library and the Inspector draw, drafts in place; Publish saving
 * the day, then writing its status. The bookings' source of the slice holds the
 * day, which the board's own navigation writes. Below 480px of main, the
 * Timeline and the Table are cards with explicit actions, and nothing takes a
 * drag (#1333). After its cold load nothing covers the board (#1398, CL5): a
 * day not read yet draws its lanes, slots and resources at once and a
 * placeholder where its bookings and figures go, and one whose read failed says so
 * once, in its first row in view, with Retry (CL11). With an optimiser bound,
 * the Elara eye (#1409): one run over the day in view, its result landed on
 * the day's bookings as one step of the history, and what it left on them marked
 * until Apply. A booking whose row holds a number outside its form's bounds
 * (#1585) wears the warn ring, stored or changed; a stored one's breach is a
 * warning in Issues, holding no Save, and a changed one's the refusal its
 * session raises, which holds it.
 *
 * Its toolbar takes the app's own items (`toolbarItems`, east-workspace#1844)
 * among its own — a start item leading the row, which has no title, an end
 * item before the Elara eye and the history, the board's own Publish still
 * after them — drawn and folded by the builders' shared part
 * (`../shared/toolbar-items.tsx`).
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrayType, SortedMap, StringType, equalFor, fromEastTypeValue, isVariant, none, some, variant, type EastType, type option } from "@elaraai/east";
import { Box, Button, useSlotRecipe } from "@chakra-ui/react";
import { AllocationComponent, AllocationIssueType, SCHEDULE_REFERENCE } from "@elaraai/e3-ui/internal";
import {
    BannerView, BuilderFrame, SessionBanners, fieldBreachIssue, historyShortcut, implementUIComponent, optimiseMessages, takeKey, typedInto, useContainerBelow,
    useDataStable, useFormatters, useLanding, useLandingStyles, usePersistedState, useSliceReactivity, useTrackedEvaluation, type BuilderFramePanes, type EditIssue,
    type FieldBreach, type HistoryAction,
} from "@elaraai/east-ui-components";
import { LoadingReveal, formatDatePattern, keptRead, useSlotStyles } from "@elaraai/east-ui-components/internal";
import { rowBreaches } from "../shared/bounds.js";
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
import type { SchedulePoint } from "../shared/schedule/editing.js";
import { FieldAskProvider, useFieldAsks } from "../shared/schedule/field-ask.js";
import { useHiddenPick } from "../shared/schedule/hidden-pick.js";
import { useClassesAhead, useMoveGhostClasses } from "../shared/schedule/move-ghost.js";
import { heldUnderMoves } from "../shared/schedule/moved.js";
import { madeFromValues, publishPeriod } from "../shared/schedule/records.js";
import { refusalText, scheduleRefusals } from "../shared/schedule/refusals.js";
import { readRowAnchor, type RowAnchor } from "../shared/schedule/row-anchor.js";
import { useSourceShown } from "../shared/schedule/source-tab.js";
import { useSourceWindow } from "../shared/schedule/source-window.js";
import { sourcePart } from "../shared/schedule/visibility.js";
import { useAppToolbar } from "../shared/toolbar-items.js";
import { allocationCommands, publishChange, remainderOf } from "./actions.js";
import { BookingFocusContext, type BookingFocus } from "./bin-focus.js";
import { AllocationCards } from "./cards.js";
import { AllocationDataReader, bookingChoicesOf, initialAllocationData, type AllocationData } from "./data.js";
import { bookOnto, placeAsk, useAllocationDrag, type DropScene, type LibraryGrip, type Refusal, type Target, type Verdict } from "./drag.js";
import { PERIODS, bookingBounds, useAllocationEditing, useAllocationStanding, type AllocationEditing } from "./editing.js";
import { useAllocationFind, type FoundBooking } from "./find.js";
import { useAllocationFit } from "./fit.js";
import { AllocationFooter } from "./footer.js";
import { useHiddenBookings, type BookingShown } from "./hidden.js";
import { useAllocationInspector, type AllocationRefusal } from "./inspector.js";
import { bookingCode } from "./inspector-model.js";
import { useAllocationLibrary, type Pick, type ResourceFind } from "./library.js";
import { allocationMessages, type AllocationWords } from "./messages.js";
import {
    DAY, NARROW_WIDTH, NO_PERIOD, allocationContext, allocationDomain, allocationReferenceCheckEncoder, allocationWords, byWeek, compareDate, compareFloat, compareString, configError, dayKey, dayStart, rolesOf,
    editableStatus, focusOf, periodSpan, placeDrafted, placeStored, started, statusText, type AllocationStyles, type AllocationValue, type Booking, type Day, type DraftedBooking,
    type Issue, type PlacedPeriod, type Selection, type StoredBooking,
} from "./model.js";
import { allocationNarrowed, narrowingPart, narrowingText, useNarrowed } from "./narrowed.js";
import { NounsContext, a, lower, one, other } from "./nouns.js";
import {
    allocationMarksUnder, allocationOptimiseRequest, allocationOptimiseTypes, landAllocationOptimise, lockAllocationCommands,
    type AllocationOptimiseRequest, type AllocationOptimiseResult, type AllocationOptimised,
} from "./optimise.js";
import { AllocationTable, RESERVE_PROBE, type ReserveProbe } from "./table.js";
import { rowHiding } from "./table-rows.js";
import { AllocationTimeline, type SelectedLink, type TimelineFollow } from "./timeline.js";
import { ROW_H } from "./timeline-layout.js";
import { pickerDays, useAllocationToolbar } from "./toolbar.js";
import { useAllocationWindow, type AllocationWindow } from "./window.js";

/** A pane's open tab, as storage keeps it. */
const readTab = keptRead.record<{ tab: string }>({ tab: keptRead.string });
/** Where the table rests, as storage keeps it. */
const readAnchor = keptRead.record<{ table?: RowAnchor | undefined }>({ table: keptRead.optional(readRowAnchor) });
/** What a drag draws of the board's own, apart from its ghost: the links as they follow it, what a drop would do, and where it would land. */
const BOARD_DRAG_SLOTS = ["links", "linkLines", "rank", "reason", "runLabel", "runMeta", "fitsMarker"] as const;
/** What a drag draws in the inspector: the drop list and its fits. */
const INSPECTOR_DRAG_SLOTS = ["section", "line", "absent", "dropRow", "dropRank"] as const;
export type { AllocationValue } from "./model.js";

/** Props of the record-backed Allocation extension. */
export interface EastChakraAllocationProps { value: AllocationValue; storageKey: string }
const NO_DATES: readonly Date[] = [];
const NO_STORED: ReadonlyMap<string, StoredBooking> = new Map();
const NO_BOOKING_DRAFTS: ReadonlyMap<string, DraftedBooking | undefined> = new Map();
const NO_PERIOD_DRAFTS: ReadonlyMap<string, Uint8Array | undefined> = new Map();
const NO_ISSUES: Issue[] = [];
/** A board that takes no edit holds no draft: the one object its fit's answers are kept for. */
const NO_FIT_DRAFTS: object = {};
/** A probe reservation's key is made past no key a gesture has made. */
const NONE_MINTED: ReadonlySet<string> = new Set();
const keyEqual = equalFor(StringType);
const sameIssues = equalFor(ArrayType(AllocationIssueType));
/** The Table's view has rested nowhere yet. */
const NO_ANCHOR: { table?: RowAnchor | undefined } = {};
/**
 * The frame's root takes the focus a click on a part of it holding nothing focusable gives — a pane's empty foot, the
 * toolbar's gaps — so the keyboard is in the Allocation, never the page's body, as the Calendar's is: not a tab stop.
 */
const CLICK_FOCUS: Readonly<Record<string, string>> = { tabIndex: "-1" };

/** What the frame takes from the board around it: the payload, its key, the day, and the editing. */
interface FrameProps {
    value: AllocationValue; storageKey: string; window: AllocationWindow;
    /** Why the day could not be written to the bookings' source. */
    rangeError: string | undefined;
    editing: AllocationEditing | undefined;
}

/** The own row of the period holding the day — the day's, or its week's (#1550) — read: its status. */
function periodOf(value: AllocationValue, bytes: Uint8Array | undefined): PlacedPeriod {
    if (bytes === undefined || value.periods.type !== "some") return NO_PERIOD;
    return { bytes, status: value.periods.value.status(bytes) };
}

/** The sole editable wrapper: a read-only board never creates a record session. */
function EditableAllocation(props: Omit<FrameProps, "editing">) {
    const { value } = props;
    // The bookings' Save notice counts what leaves their own source's narrowing.
    const recordSlices = useMemo(() => {
        const part = sourcePart(value.slice.type === "some" ? value.slice.value : undefined, value.booking.kind.key);
        return part === undefined ? [] : [part];
    }, [value]);
    const editing = useAllocationEditing(value, props.storageKey, props.window.day, recordSlices);
    return <AllocationFrame {...props} editing={editing} />;
}

function AllocationFrame({ value, storageKey: key, window, rangeError, editing }: FrameProps) {
    const domain = allocationDomain(value.booking.rowType);
    const { day } = window;
    const [pickerWeeks, setPickerWeeks] = useState(NO_DATES);
    const picker = useMemo(() => pickerDays(pickerWeeks), [pickerWeeks]);
    const [data, setData] = useState<AllocationData>(() => initialAllocationData(day));
    const current = data.ready && compareDate(data.day, day) === 0;
    // The bookings' own source of the slice: its narrowing, apart from the day the board writes into it, is what a read of
    // the day it holds is filtered by (#1398).
    const bookingsPart = sourcePart(value.slice.type === "some" ? value.slice.value : undefined, value.booking.kind.key);
    useSliceReactivity(bookingsPart?.key);
    const bookingChoices = bookingChoicesOf(bookingsPart);
    // The day assembled from the records' rows (§9): the bookings its window read, every day's drafts in place, and its own row.
    // A booking an edit moved under the key its fields build is filed under it, as the drafts key it (east-workspace#1709): the
    // booking it was, edited — its Details name it, and Revert brings it back — never one removed and one new.
    const movedBookings = editing?.schedule.movedFrom(value.booking.kind.key);
    const stored = useMemo(() => heldUnderMoves(current ? data.bookings : NO_STORED, movedBookings), [current, data.bookings, movedBookings]);
    const heldBookings = useMemo(() => placeStored(domain, stored, day), [domain, stored, day]);
    // A day not read yet draws none of its bookings, its drafts included: they wait in their session, and draw beside its
    // stored bookings once those land — never a day of drafts alone (#1398, CL13).
    const planBookings = useMemo(() => current ? placeDrafted(domain, heldBookings, editing?.bookings ?? NO_BOOKING_DRAFTS, day) : heldBookings,
        [current, domain, heldBookings, editing?.bookings, day]);
    const dayId = dayKey(day);
    // The period the board publishes that holds the day — the day, or its week (#1550): its row's drafts are its start's,
    // its status the day's, and Publish writes it.
    const weekly = byWeek(value), unit = weekly ? "week" : "day";
    const periodFrom = periodSpan(value, day).from;
    const periodId = dayKey(periodFrom);
    // What the board draws stands while its records are read again — after a Save, or another session's: a gesture finds
    // the row it changes there, so it is taken at once (a Save never stops the editing).
    useAllocationStanding(editing, current ? data.bookings : undefined, current ? data.period : undefined, periodId);
    const periodDrafts = editing?.periods ?? NO_PERIOD_DRAFTS;
    const heldPeriod = useMemo(() => periodOf(value, current ? data.period : undefined), [value, current, data.period]);
    const period = useMemo(() => periodDrafts.has(periodId) ? periodOf(value, periodDrafts.get(periodId)) : heldPeriod, [periodDrafts, periodId, value, heldPeriod]);
    const plan = useMemo((): Day => ({ status: period.status, bookings: planBookings }), [period.status, planBookings]);
    const held = useMemo((): Day => ({ status: heldPeriod.status, bookings: heldBookings }), [heldPeriod.status, heldBookings]);
    const [selection, setSelection] = useState<Selection>();
    // A selected link (A68) is its booking's allocation on a resource; any other selection lets it go.
    const [link, setLink] = useState<SelectedLink>();
    // What the viewer picked in the Library (A9, A10): a selection, or a command, lets it go, as the mock's does.
    const [pick, setPick] = useState<Pick>();
    // A booking with no free slot left (A36): its banner, until the next gesture.
    const [notice, setNotice] = useState<Refusal>();
    // A refused drop's reason (A40): it adds no banner; the inspector shows it at its top until the next action.
    const [refusal, setRefusal] = useState<Refusal>();
    // The booking whose resource Chooser is open in the inspector (A8, A21, A64).
    const [chooser, setChooser] = useState<string>();
    // Find a fit (A74): the booking whose unallocated quantity the Library's Resources tab shows the fits for, until its chip clears it —
    // the tab's, not a filter, so neither a selection nor the rail lets it go.
    const [find, setFind] = useState<string>();
    // Selecting follows the selection (A12); a selection a command makes after a drop follows it softly.
    const [follow, setFollow] = useState<TimelineFollow>({ nonce: 0, soft: false });
    const select = useCallback((next: Selection | undefined, soft = false) => {
        setSelection(next);
        setLink(undefined);
        setPick(undefined);
        setNotice(undefined);
        setRefusal(undefined);
        setChooser(undefined);
        if (next !== undefined) setFollow(before => ({ nonce: before.nonce + 1, soft }));
    }, []);
    // A booking that goes on under another key — one a gesture moved under the key its fields build (east-workspace#1709), a
    // new one's from the key made for it — stays selected under it, its link with it: each move followed once.
    const selectionNow = useRef(selection); selectionNow.current = selection;
    const renumbered = editing?.schedule.renumbered, bookingSlot = value.booking.kind.key;
    useLayoutEffect(() => {
        const under = renumbered?.get(bookingSlot);
        const held = selectionNow.current;
        const to = held?.type === "booking" ? under?.get(held.id) : undefined;
        if (to !== undefined) setSelection({ type: "booking", id: to });
        setLink(was => { const booking = was === undefined ? undefined : under?.get(was.booking); return was === undefined || booking === undefined ? was : { ...was, booking }; });
    }, [renumbered, bookingSlot]);
    // The inspector's open tab (A55): an explicit inspection opens Details; a selection a command makes keeps it (A8).
    const { state: inspectorTab, setState: setInspectorTab } = usePersistedState<{ tab: string }>(`${key}.inspector.tab`, { tab: "details" }, readTab);
    const inspect = useCallback((next: Selection | undefined, soft = false) => {
        select(next, soft);
        if (next !== undefined) setInspectorTab({ tab: "details" });
    }, [select, setInspectorTab]);
    const selectLink = useCallback((next: SelectedLink) => { inspect({ type: "booking", id: next.booking }); setLink(next); }, [inspect]);
    const [error, setError] = useState<string>();
    // The narrowing chooses which lanes, resources and requests show, read from the slice itself (#1336, #1339); fits, checks and totals read every one.
    const lanesShown = useNarrowed(value, "lanes", value.lanes);
    const resourcesShown = useNarrowed(value, "resources", value.resources);
    const requestsShown = useNarrowed(value, "requests", value.requests);
    const narrowing = [lanesShown, resourcesShown, requestsShown];
    // What the rail shows of each Library tab's source, and how that source alone clears (A98).
    const requestsSource = useSourceShown(requestsShown, narrowingPart(value, "requests"));
    const resourcesSource = useSourceShown(resourcesShown, narrowingPart(value, "resources"));
    const narrowingLoading = narrowing.some(n => n.loading), narrowingFailed = narrowing.some(n => n.error !== undefined);
    // The sources a choice of the viewer's narrows, which an empty board's Clear filters clears (#1621: a page's scope is no choice).
    const lanesChosen = lanesShown.chosen, resourcesChosen = resourcesShown.chosen, requestsChosen = requestsShown.chosen;
    const narrowed = useMemo(() => allocationNarrowed(value, { lanes: lanesChosen, resources: resourcesChosen, requests: requestsChosen }),
        [value, lanesChosen, resourcesChosen, requestsChosen]);
    const root = useRef<HTMLDivElement>(null), main = useRef<HTMLDivElement>(null);
    // The booking a gesture was refused on for its lock, and why (east-workspace#2079): said at its card or its row, whichever
    // the layout draws, once the line that says it too is drawn, which moves the board down.
    const [refusedAt, setRefusedAt] = useState<{ readonly id: string; readonly why: string }>();
    useLayoutEffect(() => {
        if (refusedAt === undefined) return;
        refuseRow(main.current, ["data-allocation-card", "data-allocation-card-booking"], refusedAt.id, refusedAt.why);
        refuseRow(main.current, ["data-allocation-row", "data-allocation-row-card"], `booking:${refusedAt.id}`, refusedAt.why);
    }, [refusedAt]);
    const onRefused = useCallback((why: string, id?: string) => { setError(why); if (id !== undefined) setRefusedAt({ id, why }); }, []);
    // The frame's panes, as the board's own controls open them: a booking's Chooser, the issues chip's Issues, Find a fit's Resources.
    const panes = useRef<BuilderFramePanes>(null);
    const narrow = useContainerBelow(main, NARROW_WIDTH);
    // Another day: its own selection, pick and refusal, and no find — a find is its booking's, on the day it was asked of.
    const dayEpoch = day.getTime();
    useEffect(() => {
        setSelection(undefined); setLink(undefined); setPick(undefined); setNotice(undefined); setError(undefined); setRefusal(undefined); setChooser(undefined); setFind(undefined);
    }, [dayEpoch]);
    // Another layout closes the selected link (A7), and shows the selection there.
    useEffect(() => { setLink(undefined); setFollow(before => before.nonce === 0 ? before : { nonce: before.nonce + 1, soft: false }); }, [window.view.layout]);
    const recipe = useSlotRecipe({ key: "allocationBuilder" });
    const styles = useMemo(() => recipe({}) as unknown as AllocationStyles, [recipe]);
    // What a drag draws has its classes already, made as the board is drawn, ahead of the first drag (#1594).
    useMoveGhostClasses(styles);
    useClassesAhead(styles, BOARD_DRAG_SLOTS);
    useClassesAhead(useSlotStyles("allocationInspector") as unknown as AllocationStyles, INSPECTOR_DRAG_SLOTS);
    // The board's words: its message table — the editing session's, and its own — in the app's locale.
    const format = useFormatters(), words = useMemo((): AllocationWords => ({ ...format, m: allocationMessages }), [format]);
    // The day, as the footer's line, the eye and the banner name it (#1398, CL3; #1409).
    const dayWords = format.weekdayDate(day);
    // What each source the rail narrows shows, as the layout shown draws a booking (#1398): the Table — on a phone its cards too —
    // hides a booking by its lane, its request and every one of its resources; the Timeline's lanes by its lane and its request;
    // a phone's Timeline, a card per resource, by its resources.
    const table = window.view.layout === "table";
    const shownKeys = useMemo((): BookingShown => ({
        lanes: table || !narrow ? lanesShown.keys : none,
        resources: table || narrow ? resourcesShown.keys : none,
        requests: table || !narrow ? requestsShown.keys : none,
    }), [table, narrow, lanesShown.keys, resourcesShown.keys, requestsShown.keys]);
    const hiddenBookings = useHiddenBookings(value, shownKeys);
    // Search Records (#1398): a booking found by its key steps the board to its day, where — once the day is read, after the
    // step's own clearing above, and once the narrowing draws it — it is selected, and the board follows it into view, at
    // its time; a pick gives it the keyboard there, once the box has let it go: the element that stands for it in the
    // layout shown takes the focus (`bin-focus.ts`). A booking the rail's narrowing hides is drawn by clearing just the
    // choices that hide it, each source's (the shared hidden pick).
    const [bookingFocus, setBookingFocus] = useState<string>();
    const hiddenPick = useHiddenPick<string>({
        onError: setError, uncleared: `The filters hiding the ${one(value.labels.booking)} could not be cleared`,
        landing: {
            drawn: (key) => {
                const booking = current ? plan.bookings.get(key) : undefined;
                if (booking === undefined || narrowingLoading) return false;
                const hides = rowHiding(booking.lane, { request: booking.request.type === "some" ? booking.request.value : undefined, allocations: booking.allocations.keys() },
                    shownKeys.lanes, shownKeys.resources, shownKeys.requests);
                return !hides.lanes && !hides.resources && !hides.requests;
            },
            selects: (key) => inspect({ type: "booking", id: key }),
            focus: setBookingFocus,
        },
    });
    // Where the author leaves Search Records out of the toolbar (#1885) it seeks no booking, so nothing of it is read or asked of
    // e3: the toolbar stands as a board's with no bookings to seek.
    const finder = useAllocationFind({ value, domain, part: value.settings.searchRecords ? bookingsPart : undefined, words, hidden: hiddenBookings, onPick: (booking: FoundBooking, hidden) => {
        hiddenPick.pick(hidden, booking.key, () => { window.setView({ ...window.view, date: dayStart(booking.at).getTime() }); });
    } });
    const search = useMemo(() => (finder === undefined ? undefined : hiddenPick.search(finder)), [finder, hiddenPick]);
    // The booking given the keyboard waits for its element only while it is the one selected (`useBookingFocusTarget`), and until
    // the viewer does something else (the root's captures below).
    useEffect(() => {
        if (bookingFocus !== undefined && !(selection?.type === "booking" && keyEqual(selection.id, bookingFocus))) setBookingFocus(undefined);
    }, [selection, bookingFocus]);
    const bookingFocused = useMemo<BookingFocus>(() => ({ id: bookingFocus, done: () => setBookingFocus(undefined) }), [bookingFocus]);
    const dropBookingFocus = bookingFocus === undefined ? undefined : () => setBookingFocus(undefined);
    // Where the Table's view rests (#1398): saved under the board's key, so the Table comes back to it as it mounts.
    const { state: anchor, setState: setAnchor } = usePersistedState<{ table?: RowAnchor | undefined }>(`${key}.anchor`, NO_ANCHOR, readAnchor);
    const onTableAnchor = useCallback((at: RowAnchor) => setAnchor(was => ({ ...was, table: at })), [setAnchor]);
    const context = useMemo(() => allocationContext(value), [value]);
    const loads = useMemo(() => domain.loads(day, plan, context), [domain, day, plan, context]);
    const builtIn = useMemo(() => domain.check(day, plan, context), [domain, day, plan, context]);
    const slots = useMemo(() => domain.slots(day, plan, context), [domain, day, plan, context]);
    const focus = focusOf(selection, plan);
    // Each booking's row checked against its form's bounds (#1585) — those its Save holds it to, a reservation's quantity none
    // of them (`bookingBounds`) — once a row's bytes, a draft's as it holds it, else the stored row: a booking breaking one wears the
    // warn ring, stored or changed, and a stored booking's breach is a warning among the day's issues, holding no Save — a
    // changed booking's is the refusal its session's readiness raises, which holds Save.
    const bookingKind = value.booking.kind.key, bookingFields = value.booking.kind.fields;
    const breachesOf = useMemo(() => rowBreaches(bookingFields, domain.rowType, bookingBounds(value.booking)), [bookingFields, domain, value.booking]);
    const draftedBookings = editing?.bookings;
    const bookingBreaches = useMemo(() => {
        const out = new Map<string, readonly FieldBreach[]>();
        for (const id of plan.bookings.keys()) {
            const bytes = draftedBookings?.get(id)?.bytes ?? stored.get(id)?.bytes;
            const found = bytes === undefined ? [] : breachesOf(bytes);
            if (found.length > 0) out.set(id, found);
        }
        return out;
    }, [plan.bookings, draftedBookings, stored, breachesOf]);
    const bounded = useCallback((id: string) => bookingBreaches.has(id), [bookingBreaches]);
    const refused = scheduleRefusals(editing?.schedule.sessions ?? []);
    const storedBreaches = useDataStable([...bookingBreaches].flatMap(([id, breaches]): Issue[] => {
        const booking = plan.bookings.get(id)!;
        return breaches.flatMap((breach): Issue[] => refused.some(({ kind, issue }) => keyEqual(kind, bookingKind) && keyEqual(issue.entry, id)
            && issue.field.type === "some" && keyEqual(issue.field.value, breach.key)) ? [] : [{
            kind: variant("custom", "Out of range"), tone: variant("warning", null), title: bookingCode(context, booking, value.labels),
            detail: refusalText(fieldBreachIssue(breach, { entry: id }), bookingFields), booking: some(id), resource: none, flag: none, fix: none,
        }]);
    }), sameIssues);
    // The app's check, after the built-in ones and the stored bookings' breaches wherever issues show; a check that fails leaves
    // them shown. A day not read yet has no issue: what its bookings break is not known until they land (#1398, CL13). Over a
    // reference record (#1551), it is given the record's rows overlapping the day, read with the day.
    const referenceType = value.reference.type === "some" ? value.reference.value.rowType : undefined;
    const encodeReference = useMemo(() => referenceType === undefined ? undefined : allocationReferenceCheckEncoder(value.booking.rowType, referenceType),
        [value.booking.rowType, referenceType]);
    const referenceRows = current ? data.reference : undefined;
    const readCheck = useCallback((): Issue[] => {
        if (!current || value.check.type !== "some") return NO_ISSUES;
        if (encodeReference === undefined) return value.check.value(domain.encodeCheckContext({ day, plan, context, loads }));
        return referenceRows === undefined ? NO_ISSUES : value.check.value(encodeReference({ day, plan, context, loads, reference: referenceRows.rows }));
    }, [current, value.check, domain, encodeReference, referenceRows, day, plan, context, loads]);
    const custom = useTrackedEvaluation(readCheck);
    const issues = useMemo(() => current ? [...builtIn, ...storedBreaches, ...(custom.result.ok ? custom.result.value : [])] : NO_ISSUES,
        [current, builtIn, storedBreaches, custom.result]);
    // Publish (B7): Save, then once every record reads back as saved, the status of the period holding the day — the day's,
    // or its week's (#1550) — over its row as last saved. The period is the one shown as Publish is pressed: a day stepped
    // to while the Save settles is not the one published.
    const [publishing, setPublishing] = useState(false);
    const publishingNow = useRef(false);
    const latest = useRef({ change: () => undefined as ReturnType<typeof publishChange> });
    latest.current = { change: () => publishChange(value, periodFrom, new Date()) };
    const publish = useCallback(() => {
        if (editing === undefined || publishingNow.current) return;
        publishingNow.current = true; setPublishing(true);
        const { change } = latest.current;
        void publishPeriod(editing.history, () => { const published = change(); return published === undefined ? [] : [published]; },
            changes => editing.schedule.record(changes, "typed", `Publish ${unit}`))
            .finally(() => { publishingNow.current = false; setPublishing(false); });
    }, [editing, unit]);
    // A narrowing read while the day it filters stands in — the bookings' own, the lanes', the resources' or the requests' —
    // keeps the day's bookings in their cells, stale (#1398, CL5): their words in the third ink, the cells' rules dashed. While a
    // narrowing is read or failed, what main shows is retained (CL8): readable, focusable and selectable, aria-disabled,
    // its controls in place and every gesture refused until it lands.
    const stale = current && (data.filtering || narrowingLoading);
    const retained = stale || narrowingLoading || narrowingFailed;
    // Commands update what is selected without changing the panes or their tabs.
    const unlocked = allocationCommands({ value, domain, day, plan, held, period, heldPeriod, read: stored, editing, ready: current && !publishing, retained }, select, publish, onRefused);
    // The app's optimiser (#1409, #1420, east-workspace#1622): one run over the day in view — asked the day and the rail's
    // narrowing, the board's unsaved edits sent as drafts — its answer's patch landed on the bookings as one edit, and what it
    // left on them until Apply — the landing and the highlight over the whole frame.
    const landing = useLanding(root);
    const landingStyles = useLandingStyles();
    // The bookings' own key type: the optimiser's answer's patch is read at it, and the fit asked in it (east-workspace#1709) — a
    // number key as a number.
    const bookingKeys = value.booking.kind.editing.keyType;
    const bookingKeyType = useMemo(() => bookingKeys.type === "some" ? fromEastTypeValue(bookingKeys.value) as EastType : StringType, [bookingKeys]);
    const optimiseTypes = useMemo(() => allocationOptimiseTypes(bookingKeyType, domain.rowType), [bookingKeyType, domain]);
    // What the runs left on the bookings (R17), each mark under the key its booking stands under now, whoever moved it there — a
    // gesture since, its Undo or its Redo, or the run's own (ruling 16 of east-workspace#1709).
    const bookingMarksUnder = useCallback((marks: AllocationOptimised, follow: OptimiseFollow) => allocationMarksUnder(marks, follow, bookingSlot), [bookingSlot]);
    const { marks: optimised, keep: keepOptimised, clear: clearOptimised } = useOptimiseMarks<AllocationOptimised, SchedulePoint>(editing?.schedule, editing?.schedule.version ?? 0, bookingMarksUnder);
    const landAfter = useRef<(run: number) => void>(() => undefined);
    // Whether the day takes edits: its period's status, stored and drafted (rule 11).
    const dayOpen = editableStatus(heldPeriod.status) && editableStatus(period.status);
    const latestRun = useRef({ plan, context, editing, optimised, dayWords, current, dayOpen });
    latestRun.current = { plan, context, editing, optimised, dayWords, current, dayOpen };
    // Each record's session, by the record it edits — the bookings' and the periods': what the run takes its drafts from, and
    // waits on before its answer lands.
    const optimiseSessions = useMemo(() => {
        const records = new Map([[value.booking.kind.key, value.booking.kind.editing.sourceId] as const,
            ...(value.periods.type === "some" ? [[PERIODS, value.periods.value.editing.sourceId] as const] : [])]);
        return scheduleOptimiseSessions(() => latestRun.current.editing?.schedule, kind => records.get(kind), words);
    }, [value, words]);
    const run = useOptimise<AllocationOptimiseRequest, AllocationOptimiseResult>({
        name: value.optimise.type === "some" ? value.optimise.value.name : null,
        binding: value.optimise.type === "some" ? value.optimise.value : PLAIN_FUNC_BINDING,
        // The day's read moves it too: an answer waits for the day, as the page holds it, before it lands.
        sessions: optimiseSessions, settleKey: `${editing?.schedule.version ?? 0}\u0000${current ? "read" : "reading"}`,
        // The bookings an answer touches that the page does not hold, read by their keys before it lands (rule 8).
        rowsByKey: editing?.schedule.rowsByKey ?? NO_OPTIMISE_ROWS,
        requestType: optimiseTypes.request, resultType: optimiseTypes.result, scope: dayId, storageKey: key,
        onLanded: (result, request, n, read) => {
            const now = latestRun.current;
            if (now.editing === undefined) return undefined;
            // The day not read yet: neither its bookings nor whether it takes edits is known, and the answer waits for it (rule 11).
            if (!now.current) return { waiting: true };
            const runText = format.number(n);
            const schedule = now.editing.schedule;
            const landed = landAllocationOptimise({ value, domain, types: optimiseTypes, editing: now.editing,
                held: (kind, id) => schedule.row(kind, id) ?? read(kind, id), request, result, label: optimiseMessages.step({ run: runText }),
                runText, period: now.dayWords, plan: now.plan, context: now.context, before: now.optimised, open: now.dayOpen, unit, m: words.m });
            // Bookings the page does not hold are read by their keys, and the answer lands once they are (rule 8).
            return optimiseLandedCounts(landed, (left) => { keepOptimised(left); landAfter.current(n); });
        },
    });
    // While a run is out (R2) the day takes no gesture: every command refused, the drags off, the history locked.
    const locked = run.running;
    const commands = locked ? lockAllocationCommands(unlocked) : unlocked;
    // The eye is listed only where the day can be optimised (ruled 25 Oct 2026): never read only, never over a published
    // day; while a Publish is under way it waits, disabled, in its place. It waits on none of the day's reads: the
    // function reads the bookings itself, and its answer lands on what the page holds then.
    const optimiseParts = useOptimiseParts<AllocationOptimiseRequest>({
        run, landing, period: dayWords,
        readOnly: value.settings.readOnly || editing === undefined || (current && (!editableStatus(heldPeriod.status) || !editableStatus(period.status))), busy: publishing,
        request: n => allocationOptimiseRequest(day, optimiseSlice(value.slice.type === "some" ? value.slice.value : undefined), n), landKey: plan,
    });
    landAfter.current = optimiseParts.landAfter;
    // What a run left on the bookings goes with the drafts (R17): once nothing is pending — Save, Discard — nothing is
    // marked. An Undo leaves nothing pending too, but its Redo brings the run's step back (R9): what the run left is
    // kept while that step is the next to redo.
    const pendingSteps = editing?.history.pending ?? 0;
    useEffect(() => {
        if (pendingSteps === 0 && editing?.history.redoOrigin !== "optimise") clearOptimised();
    }, [pendingSteps, editing?.schedule.version, editing, clearOptimised]);
    // The app's fit (§12, east-workspace#1624): every verdict a drag or a pick shows is its answer — asked the day, the
    // question and the page's scope, the board's unsaved edits sent as drafts.
    const fit = useAllocationFit(value, domain, bookingKeyType, day, plan, context, { sessions: optimiseSessions, drafts: editing?.schedule.drafts ?? NO_FIT_DRAFTS });
    const { ask: askFit } = fit;
    // The day without a reservation, one per reservation for these drafts: what a fill asks the fit of (A38). Each derived
    // day goes to the fit as one more draft of the bookings' record, laid after the pending Save (rule 10): its change from
    // the drafts, so each of its bookings holds the row the record would. The drafts are the cache's key: new drafts, a new cache.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const withouts = useMemo(() => new Map<string, Day>(), [plan]);
    const without = (booking: string) => {
        let derived = withouts.get(booking);
        if (derived === undefined) { derived = domain.copyDay(plan); derived.bookings.delete(booking); withouts.set(booking, derived); }
        return derived;
    };
    // A free slot's question of a probe reservation in it, its row made as a reservation's is (B13), and the day with it on:
    // what a free slot's Reserve list and a free Table row's resource Chooser ask the fit (A48, A60). Over bookings keyed by
    // String it stands under a text no booking holds. Over bookings keyed by any other type it stands under the key Reserve there
    // would make (east-workspace#1709, ruling 13), so the fit answers for it as for any booking: the key its row builds, where
    // the bookings' kind builds keys from rows; else the one the kind's rule makes, made once for the drafts and what a key is
    // made past — the record as its session holds it, and its largest key as last read, which another session's Save
    // moves — however often a list draws; a record read a window at a time makes its first once its largest key is read.
    // None made yet, it is asked once one is; none to be made — the rule refuses, the key its row builds fails or is
    // another booking's of the day, or the board is read only — the lists say so. The drafts are the probes' key: new drafts,
    // new probes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const reservings = useMemo(() => new Map<string, ReserveProbe>(), [plan]);
    const madePast = editing?.schedule.version, largest = editing?.schedule.lastKeys;
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const probeKeys = useMemo((): { made?: { readonly id: string | undefined } } => ({}), [plan, madePast, largest]);
    const reservation = value.labels.reservation;
    const unkeyed = useMemo(() => ({ unkeyed: `${a(reservation)} here has no key until it is made` }), [reservation]);
    const reserving = (lane: string, at: Date): ReserveProbe => {
        const kind = value.booking.kind;
        let id: string | undefined = bookingKeyType.type === "String" ? RESERVE_PROBE : undefined;
        if (id === undefined && kind.rowKey.type !== "some") {
            if (probeKeys.made === undefined) {
                const schedule = editing?.schedule;
                const minted = schedule?.mint(kind.key, "", NONE_MINTED);
                if (minted === undefined && schedule !== undefined && schedule.keyRefusal() === undefined) return undefined;
                probeKeys.made = { id: minted };
            }
            id = probeKeys.made.id;
            if (id === undefined) return unkeyed;
        }
        const slot = `${lane}|${dayKey(at)}|${id ?? ""}`;
        const kept = reservings.get(slot);
        if (kept !== undefined) return kept;
        // A probe the app's `values` fail to make draws none, as the Reserve it stands for makes none.
        const bytes = madeFromValues("Allocation", `a probe ${one(reservation)}`, () => value.booking.create({ at, lane, request: none, quantity: 0, kind: none,
            hold: variant("days", 0), allocations: new SortedMap<string, number>([], compareString) }, none));
        if (id === undefined && bytes !== undefined && kind.rowKey.type === "some") {
            try {
                id = kind.rowKey.value(bytes);
            } catch (error) {
                console.error(`[Allocation] a probe ${one(reservation)}'s key could not be built from its row:`, error);
            }
            if (id !== undefined && plan.bookings.has(id)) id = undefined;
        }
        let probe: ReserveProbe = unkeyed;
        if (id !== undefined) {
            const derived = domain.copyDay(plan);
            const made = bytes === undefined ? none : domain.bookingOf(value.booking.read(bytes), domain.decodeRow(bytes), day);
            if (made.type === "some") derived.bookings.set(id, made.value);
            probe = { ask: variant("place", { subject: variant("booking", id), quantity: 0 }), of: derived };
        }
        reservings.set(slot, probe);
        return probe;
    };
    // The day with a committed booking the drafts removed back on it, unlinked (and without a reservation it fills): what booking it
    // again asks the fit of (A51). The drafts are the cache's key: new drafts, a new cache.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const restorings = useMemo(() => new Map<string, Day | undefined>(), [plan, held]);
    const restoring = (booking: string, reservation?: string) => {
        const at = `${booking}|${reservation ?? ""}`;
        if (restorings.has(at)) return restorings.get(at);
        let derived: Day | undefined;
        if (held.bookings.has(booking) && !plan.bookings.has(booking)) {
            derived = domain.copyDay(reservation === undefined ? plan : without(reservation));
            // The booking as it was saved, unlinked: its row written with no allocations, as unlinking it writes it — the row the
            // fit's function reads of the bookings' record.
            const was = held.bookings.get(booking)!;
            const bytes = value.booking.write(domain.encodeRow(was.row), { ...rolesOf(was), allocations: new SortedMap<string, number>([], compareString) });
            const back = domain.bookingOf(value.booking.read(bytes), domain.decodeRow(bytes), day);
            if (back.type === "some") derived.bookings.set(booking, back.value);
        }
        restorings.set(at, derived);
        return derived;
    };
    // The day's first free slot, by time then lane, of the lanes that show: where booking onto a resource lands (A36).
    const firstFree = () => {
        const free = slots.find(s => s.status.type === "free" && (lanesShown.keys.type === "none" || lanesShown.keys.value.has(s.lane)));
        return free === undefined ? undefined : { lane: free.lane, at: free.at };
    };
    const nouns = value.labels;
    const scene: DropScene = { day, plan, held, context, slots, fit, commands, without, restoring, firstFree, notice: setNotice,
        laneLabel: lane => value.lanes.find(l => l.key === lane)?.label ?? lane, nouns };
    // The picked card's grip: its fits show as a drag's do, and its click books as its drop would (A11).
    const pickGrip: LibraryGrip | undefined = pick?.kind === "request" || pick?.kind === "removed" ? pick : undefined;
    const drag = useAllocationDrag(key, commands.canEdit() && !narrow, scene, setRefusal, pickGrip);
    // A resource the board names on its own that the narrowing leaves out — its focus, the fit it ranks first — says why
    // (#1621): beyond the page's scope, or hidden by the filters; e3 is asked which as the board names it.
    const resourcesLeft = resourcesShown.keys;
    const leftOut = useCallback((resource: string | undefined): resource is string =>
        resource !== undefined && resourcesLeft.type === "some" && !resourcesLeft.value.has(resource), [resourcesLeft]);
    const bestFit = drag.ranks[0];
    const { askResources, whyResource } = hiddenBookings;
    useEffect(() => { askResources([focus, bestFit].filter(leftOut)); }, [focus, bestFit, leftOut, askResources]);
    // A verdict a click ran (A11, A53): its refusal shown as a drop's is, else its command.
    const runVerdict = useCallback((verdict: Verdict) => {
        if (verdict.pending) return;
        if (!verdict.allowed) { setRefusal(verdict.refusal); return; }
        setRefusal(undefined);
        verdict.run?.();
    }, []);
    const bookPicked = (target: Target) => { if (pickGrip !== undefined && commands.canEdit()) runVerdict(drag.verdict(pickGrip, target)); };
    const highlight = pick?.kind === "bookings" ? pick.request : undefined;
    // The Library (A50–A54): its open tab kept, as the pane keeps its own.
    const { state: libraryTab, setState: setLibraryTab } = usePersistedState<{ tab: string }>(`${key}.library.tab`, { tab: "requests" }, readTab);
    const lines = useMemo(() => new Map(value.resources.map(r => [r.key, allocationWords().line(day, r, loads.get(r.key)!, context.unit, lower(nouns.reserved))] as const)),
        [value.resources, loads, day, context.unit, nouns.reserved]);
    // A find's question (A73, A74): the booking's unallocated quantity placed, asked of the drafts as they are and again as they change (F1).
    // A find whose booking is gone, or wholly allocated, is done.
    const findBooking = find === undefined ? undefined : plan.bookings.get(find);
    const findAsk = find === undefined || findBooking === undefined || compareFloat(remainderOf(findBooking), 0) <= 0 ? undefined : placeAsk(plan, { kind: "port", booking: find });
    const findKey = findAsk === undefined ? "" : `${find}|${findAsk.quantity}`;
    useEffect(() => { if (findAsk !== undefined) askFit(findAsk.ask); },
        // The question stands for its booking, its quantity and the drafts.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [findKey, plan, askFit]);
    useEffect(() => { if (find !== undefined && findKey === "") setFind(undefined); }, [find, findKey]);
    const findAnswer = findAsk === undefined ? undefined : fit.answer(findAsk.ask);
    // While its answer for the drafts as they are is on its way, the find's buttons read `Finding…` and its tab is busy (F2).
    const finding = useCallback((booking: string) => booking === find && findKey !== "" && findAnswer === undefined && fit.error === undefined,
        [find, findKey, findAnswer, fit.error]);
    const libraryFind: ResourceFind | undefined = find === undefined || findAsk === undefined || findBooking === undefined ? undefined
        : { booking: find, label: `${bookingCode(context, findBooking, nouns)} · ${allocationWords().quantity(findAsk.quantity, context.unit)}`, shown: findAnswer, busy: finding(find) };
    // Find a fit opens the Library's Resources tab, where its result is: with no such tab, nothing offers it.
    const findable = value.library.some(tab => tab.type === "resources");
    const onFind = (booking: string) => {
        setFind(booking); setLibraryTab({ tab: "resources" }); panes.current?.open("start");
        // Pressed again after the fit failed, a find is asked again.
        if (fit.error !== undefined) fit.retry();
    };
    const start = useAllocationLibrary({
        value, context, day, plan, held, loads, lines, styles, layout: window.view.layout, narrow, drag, commands, selection, pick,
        tab: libraryTab.tab, onTab: tab => setLibraryTab({ tab }), onVerdict: runVerdict,
        shown: { requests: requestsSource, resources: resourcesSource }, find: libraryFind, onClearFind: () => setFind(undefined),
        requestsFlash: landing.lit && optimised?.requestsChanged === true,
        // A9: a request's card picks it, again unpicks it; a selected free slot or reservation stays selected. A pick's fits are Details' (A34).
        onRequest: grip => {
            const same = pick !== undefined && pick.kind === grip.kind && (grip.kind === "request" ? pick.kind === "request" && pick.request === grip.request : pick.kind === "removed" && pick.booking === grip.booking);
            const keep = selection?.type === "slot" || (selection?.type === "booking" && plan.bookings.get(selection.id)?.request.type === "none") ? selection : undefined;
            setSelection(keep); setLink(undefined); setNotice(undefined); setRefusal(undefined); setChooser(undefined);
            setPick(same ? undefined : grip);
            if (!same) setInspectorTab({ tab: "details" });
        },
        // A9: a resource card picks it for the selected free slot; otherwise it selects the resource, or unselects it.
        onResource: resource => {
            if (selection?.type === "slot") { setPick(pick?.kind === "resource" && pick.resource === resource ? undefined : { kind: "resource", resource }); return; }
            inspect(selection?.type === "resource" && selection.key === resource ? undefined : { type: "resource", key: resource });
        },
        // A10: an Allocated card selects the request's first booking, and highlights every booking of it; again, it clears.
        onAllocated: (request, bookings) => {
            if (pick?.kind === "bookings" && pick.request === request) { select(undefined); return; }
            inspect({ type: "booking", id: bookings[0]! });
            if (bookings.length > 1) setPick({ kind: "bookings", request });
        },
    });
    // Nothing above the board comes or goes during a drag (A22): a failed fit's banner waits for the drop.
    const [fitError, setFitError] = useState<string>();
    useEffect(() => { if (drag.grip === undefined) setFitError(fit.error); }, [drag.grip, fit.error]);
    // The selected booking is the board's subject at rest: its connector's question is asked before a drag needs it (A23, F1).
    const selectedBooking = selection?.type === "booking" ? selection.id : undefined;
    useEffect(() => {
        const asked = selectedBooking === undefined ? undefined : placeAsk(plan, { kind: "port", booking: selectedBooking });
        if (asked !== undefined) askFit(asked.ask);
    }, [selectedBooking, plan, askFit]);
    // The issues chip opens Inspector › Issues (A64).
    const onIssues = () => { setInspectorTab({ tab: "issues" }); panes.current?.open("end"); };
    const history = editing?.history;
    const { acted } = optimiseParts;
    // The history's acts: a field typed into lets go first, committing what it holds — the history's buttons take no
    // focus from it. Anything else keeps the focus, the board or a booking on it, so the next key — a Redo after an Undo —
    // reaches the frame too, never the page.
    const onAction = useCallback((action: HistoryAction) => {
        if (locked) return;
        const active = document.activeElement; if (active instanceof HTMLElement && typedInto(active)) active.blur();
        // A run's highlight ends with Undo, Apply and Discard; a Redo of its step replays its landing (R9, R16).
        acted(action, history?.redoOrigin);
        history?.act(action);
    }, [history, locked, acted]);
    // The keyboard stays on the board as the booking it was on goes, as the Calendar's does: Delete takes away the booking the focus
    // is on — its card, its Table row or its narrow card — and the board takes the focus, never the page's body, where the
    // history's keys, the Undo that brings the booking back, go unheard.
    const keepOnBoard = (booking: string) => {
        const board = main.current;
        const active = board?.ownerDocument.activeElement;
        if (board === null || !(active instanceof HTMLElement) || !board.contains(active)) return;
        const card = active.closest("[data-allocation-card]")?.getAttribute("data-allocation-card");
        const row = active.closest("[data-allocation-row], [data-allocation-row-card]");
        const rowKey = row?.getAttribute("data-allocation-row") ?? row?.getAttribute("data-allocation-row-card");
        if ((card !== null && card !== undefined && keyEqual(card, booking)) || (rowKey !== null && rowKey !== undefined && keyEqual(rowKey, `booking:${booking}`))) {
            board.focus({ preventScroll: true });
        }
    };
    // What the footer's loading line says (#1398, CL3): the day being read; a new narrowing — the bookings' own, the lanes',
    // the resources' or the requests' — which is the board waiting for which of its bookings show, so `Filtering bookings…`
    // whichever it is, the coordinator's word for them (23 Oct 2026); or why one could not be read, by its source, with
    // Retry — the day's asking again each record the day reads.
    const retryDay = useCallback(() => retryPeriod([
        { entries: value.booking.kind.entries, part: bookingsPart },
        ...(value.periods.type === "some" ? [{ entries: value.periods.value.entries }] : []),
        // The reference record the check reads (#1551), through its source of the slice.
        ...(value.reference.type === "some" ? [{ entries: none, part: sourcePart(value.slice.type === "some" ? value.slice.value : undefined, SCHEDULE_REFERENCE) }] : [])]),
        [value, bookingsPart]);
    const line = useMemo(() => {
        const state = periodLoading({ loading: data.loading && !data.filtering, error: data.error, retry: retryDay }, [
            { noun: other(nouns.booking), ready: true, loading: data.filtering, error: undefined, retry: retryDay },
            { noun: other(nouns.lane), ...lanesShown }, { noun: other(nouns.resource), ...resourcesShown }, { noun: other(nouns.request), ...requestsShown },
        ]);
        return periodLoadingLine(state?.kind === "filtering" ? { kind: "filtering", noun: other(nouns.booking) } : state, dayWords);
    }, [data.loading, data.filtering, data.error, retryDay, nouns, lanesShown, resourcesShown, requestsShown, dayWords]);
    // What the views draw of the day (#1398): the day as read; a day not read yet, its lanes, slots and resources at once
    // and its placeholders, unseen until the frame's one reveal clock says so (CL5, CL2, CL4: `LoadingReveal` below, which
    // the footer's line and each placeholder read where they show, so its flip renders them and never this frame); or one
    // whose read failed, its geometry and the failure said once in its first row in view (CL11) — never "Allocation
    // unavailable" over the board.
    const read = useMemo(() => periodRead({ current, error: data.error, name: dayWords, retry: retryDay }), [current, data.error, dayWords, retryDay]);
    // A booking of a day not in view, as its draft holds it — its draft removing it, as their save left it — read on its own
    // day: what a conflict's card names it by, and where its Go to goes.
    const elsewhere = (id: string): Booking | undefined => {
        let booking = editing?.bookings.get(id);
        if (booking === undefined) {
            const theirs = editing?.schedule.sessions.find((held) => held.kind === value.booking.kind.key)?.session.conflicts.get(id)?.source;
            const row = theirs?.type === "some" && isVariant(theirs.value) && theirs.value.type === "value" ? theirs.value.value : undefined;
            if (row === undefined) return undefined;
            const bytes = domain.encodeRow(row);
            booking = { bytes, roles: value.booking.read(bytes), row };
        }
        const read = domain.bookingOf(booking.roles, booking.row, dayStart(booking.roles.at));
        return read.type === "some" ? read.value : undefined;
    };
    /** An entry's key as its kind's rows draw it, never as East prints it (east-workspace#2079). */
    const drawnKey = (kind: string, id: string): string => editing?.schedule.drawnKey(kind, id) ?? id;
    /** A session's issue's place: a booking by its request and its slot, a day's row by its key. */
    const where = (kind: string) => (issue: { entry: string }) => {
        const booking = bookingOf(kind, issue.entry)?.booking;
        return booking === undefined ? drawnKey(kind, issue.entry) : `${bookingCode(context, booking, nouns)} · ${value.lanes.find(l => l.key === booking.lane)?.label ?? booking.lane} ${formatDatePattern("HH:mm", booking.at)}`;
    };
    // A conflict's item in the history bar's popover, named as its session's banners name its issues.
    const historyWhere = (issue: EditIssue) => {
        const key = history?.sourceOf(issue);
        const part = key === undefined ? undefined : editing?.schedule.sessions.find((held) => keyEqual(held.key, key));
        return part === undefined ? issue.entry : where(part.kind)(issue);
    };
    // A booking holding a conflict not yet chosen wears the warn ring: asked again as the history moves, which every choice and
    // every carry-over moves.
    const scheduleSessions = editing?.schedule.sessions;
    const scheduleVersion = editing?.schedule.version;
    const conflicted = useCallback((id: string) => scheduleSessions?.some((held) => held.kind !== PERIODS && held.session.conflicts.has(id)) === true,
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the sessions are mutable: the history's version says they moved
        [scheduleSessions, scheduleVersion]);
    // A Go to onto another day: its booking, inspected once that day's bookings are read — another day clears a selection. The
    // reader moving to another day drops it.
    const [going, setGoing] = useState<{ readonly id: string; readonly day: number }>();
    useEffect(() => {
        if (going === undefined) return;
        if (going.day !== dayEpoch) { setGoing(undefined); return; }
        if (!current) return;
        setGoing(undefined);
        inspect({ type: "booking", id: going.id });
    }, [going, dayEpoch, current, inspect]);
    /**
     * A booking of a session's, where its draft places it: on the day in view (`here`), else on its own day — a booking its draft
     * moved off the day is named, and gone to, where it now stands. One its draft removes, or holds where the board can't
     * read it, is where the record holds it. `undefined` for none of these.
     */
    const bookingOf = (kind: string | undefined, entry: string): { readonly booking: Booking; readonly here: boolean } | undefined => {
        if (kind === undefined || keyEqual(kind, PERIODS)) return undefined;
        const here = plan.bookings.get(entry);
        if (here !== undefined) return { booking: here, here: true };
        const moved = editing?.bookings.get(entry) === undefined ? undefined : elsewhere(entry);
        if (moved !== undefined) return { booking: moved, here: false };
        const stored = held.bookings.get(entry);
        if (stored !== undefined) return { booking: stored, here: true };
        const there = elsewhere(entry);
        return there === undefined ? undefined : { booking: there, here: false };
    };
    // The field a refusal gone to names, asked of its booking's form: ringed there, it takes the keyboard as the form draws
    // it, and so comes into view (`../shared/schedule/field-ask.tsx`).
    const fieldAsks = useFieldAsks();
    // A booking shown on its day and selected, as its issue's Show does — on its own day, where it is a booking of another: a
    // conflict's Go to, a refusal's Show, and the warning button's first issue (#1525), whose field (`field`) its form
    // gives the keyboard. A day's, or a booking the board can't read, opens the Issues tab.
    const goTo = (kind: string | undefined, entry: string, field: option<string> = none) => {
        const found = bookingOf(kind, entry);
        if (found === undefined) { onIssues(); return; }
        const on = dayStart(found.booking.at).getTime();
        window.setView({ ...window.view, date: on });
        fieldAsks.request(value.booking.kind.key, entry, field);
        if (found.here) inspect({ type: "booking", id: entry });
        else setGoing({ id: entry, day: on });
    };
    const onConflict = (issue: EditIssue) => {
        const key = history?.sourceOf(issue);
        goTo(key === undefined ? undefined : editing?.schedule.sessions.find((held) => keyEqual(held.key, key))?.kind, issue.entry);
    };
    const onIssue = (issue: EditIssue) => {
        const key = history?.sourceOf(issue);
        goTo(key === undefined ? undefined : editing?.schedule.sessions.find((held) => keyEqual(held.key, key))?.kind, issue.entry, issue.field);
    };
    // Each refusal holding Save, of every day's drafts, in the board's words (#1525): a booking by its code, or by its key for
    // one the board can't read, and its field by its form's label.
    const refusals = refused.map(({ kind, issue }): AllocationRefusal => {
        const found = bookingOf(kind, issue.entry);
        return { kind, issue, title: found === undefined ? drawnKey(kind, issue.entry) : bookingCode(context, found.booking, nouns),
            text: refusalText(issue, keyEqual(kind, value.booking.kind.key) ? value.booking.kind.fields : []) };
    });
    // The Inspector (A55–A64): the end pane, its edits the same commands, its fits the same answers.
    const end = useAllocationInspector({
        value, domain, context, day, plan, held, loads, lines, slots, issues, layout: window.view.layout, selection, inspect, drag, fit, commands, retained,
        without, reserving, shown: { lanes: lanesShown.keys, resources: resourcesShown.keys, requests: requestsShown.keys },
        refusal, dismissRefusal: () => setRefusal(undefined), chooser, setChooser, book: bookPicked, firstFree,
        tab: inspectorTab.tab, onTab: tab => setInspectorTab({ tab }), storageKey: key, onFind: findable ? onFind : undefined, finding, m: words.m,
        refusals, onRefusal: refusal => goTo(refusal.kind, refusal.issue.entry, refusal.issue.field), read,
    });
    const toolbar = useAllocationToolbar({ ...window, value, styles, commands, editing, words, issues, refused: refusals.length, onIssues, onIssue, onConflict,
        where: historyWhere, onAction, onPickerWeeks: setPickerWeeks,
        status: value.periods.type === "some" ? statusText(heldPeriod) : undefined, published: heldPeriod.status.type === "published", unread: !current, publishing, picker: data.picker,
        optimise: optimiseParts.toolbarItem, optimiseEntry: optimiseParts.entry, locked, issuesFlash: landing.lit && optimised !== undefined,
        focus: focus === undefined ? undefined : { resource: context.resources.get(focus)!, load: loads.get(focus)!, hidden: leftOut(focus) ? whyResource(focus) : undefined },
        onClearFocus: () => { setSelection(undefined); setLink(undefined); setChooser(undefined); }, nouns, search });
    // The app's own items in their places (east-workspace#1844): a start item leads the row, which has no title, and an
    // end item stands before the eye and the history — the board's own Publish, which follows the history, still last.
    // The board's own items themselves while the app gives none.
    const row = useAppToolbar(toolbar, value.toolbarItems, `${key}.frame`);
    const readOnly = value.settings.readOnly || (current && !editableStatus(heldPeriod.status));
    const notStarted = current && plan.bookings.size === 0 && (value.periods.type === "none" || !started(period));
    // A started day with no bookings, once read (#1398, CL13): said once, in the Timeline's first row in view — with how to
    // book one where the day takes edits — never before its read lands, and never as the narrowing's empty state.
    const empty = current && plan.bookings.size === 0 && !notStarted
        ? { message: `No ${other(nouns.booking)} on ${dayWords}`, hint: commands.canEdit() ? `Drag ${a(nouns.request)} onto ${a(nouns.lane)} hour` : undefined } : undefined;
    const sessionName = (kind: string) => kind === PERIODS ? (weekly ? "Weeks" : "Days") : value.booking.kind.name;
    // Cold load (#1398, CL5): no day read yet, nor a narrowing's first membership — the frame's skeleton covers it, at the
    // board's own row pitch. After it nothing covers: a day step, a narrowing or a new revision leave the frame live.
    const cold = (!data.landed && data.error === undefined) || narrowing.some(n => !n.ready && n.loading);
    // After cold load a read in flight — the day, a narrowing — leaves the frame live, main busy.
    const busy = data.loading || narrowingLoading;
    // The board's narrowing, and whether its rows are in (#1398): across a new one the Table keeps the line at the top of
    // its view where the narrowing holds it — by its key, and the px into it — and else starts at its top, as the Sheet
    // keeps its own.
    const narrowingQuery = narrowingText(value, bookingChoices);
    const narrowingSettled = !data.filtering && !narrowingLoading && !narrowingFailed;
    const tableNarrowing = useMemo(() => ({ query: narrowingQuery, settled: narrowingSettled }), [narrowingQuery, narrowingSettled]);
    return <NounsContext.Provider value={nouns}><BookingFocusContext.Provider value={bookingFocused}><FieldAskProvider value={fieldAsks.asks}><Box ref={root} css={[styles.root, landingStyles.main]} data-allocation-frame=""
        data-allocation-readonly={readOnly ? "" : undefined} onPointerDownCapture={dropBookingFocus} onKeyDownCapture={dropBookingFocus} {...landing.attributes}>
        <AllocationDataReader value={value} day={day} pickerDays={picker} choices={bookingChoices} onData={setData} />
        <LoadingReveal waiting={line?.kind === "loading"}>
        <BuilderFrame storageKey={`${key}.frame`} label={value.settings.title} loading={cold} loadingPitch={ROW_H} busy={busy} liveFooter phonePanel toolbar={row}
            start={start} end={end} panesRef={panes} onKeyDown={event => {
            // The keys, never while typing (A6); each it acts on goes no further than the board (#1398).
            if (event.defaultPrevented || typedInto(event.target)) return;
            const action = historyShortcut(event);
            if (action !== undefined && history !== undefined && !value.settings.readOnly && !locked && (commands.canEdit() || history.pending > 0)) { takeKey(event); onAction(action); }
            else if (event.key === "[" || event.key === "]") { takeKey(event); window.step(event.key === "[" ? -1 : 1); }
            // Esc closes the inspector's Chooser, else clears the pick, else the selection (A6) — none to let go of, it goes on.
            else if (event.key === "Escape" && chooser !== undefined) { takeKey(event); setChooser(undefined); }
            else if (event.key === "Escape" && pick !== undefined) { takeKey(event); setPick(undefined); }
            else if (event.key === "Escape" && (selection !== undefined || link !== undefined || notice !== undefined || error !== undefined || refusal !== undefined)) {
                takeKey(event);
                setSelection(undefined); setLink(undefined); setNotice(undefined); setError(undefined); setRefusal(undefined);
            }
            // Delete unlinks the selected link, else removes the selected booking (A6, A68).
            else if ((event.key === "Delete" || event.key === "Backspace") && link !== undefined && commands.canEdit()) { takeKey(event); commands.unlink(link.booking, link.resource); }
            else if ((event.key === "Delete" || event.key === "Backspace") && selection?.type === "booking" && commands.canEdit()) {
                takeKey(event);
                // A locked booking stays, and keeps the keyboard.
                if (commands.bookingLocked(selection.id) === undefined) keepOnBoard(selection.id);
                commands.remove(selection.id);
            }
        }} rootProps={CLICK_FOCUS} banners={<>
            {optimiseParts.banner}
            {editing?.schedule.sessions.map(part => <SessionBanners key={part.key} session={part.session} words={words} name={sessionName(part.kind)} where={where(part.kind)}
                onAction={action => editing.history.actOn(part.key, action)} />)}
            {/* A published period — the day, or its week (#1550): every day of a published week is read-only. */}
            {current && heldPeriod.status.type === "published" && <BannerView status="info" title={`Published ${unit}`} description="Read-only view of the published plan." />}
            {current && heldPeriod.status.type === "other" && <BannerView status="info" title={`${heldPeriod.status.value} ${unit}`} description={`This ${unit} is read-only.`} />}
            {notStarted && <BannerView status="info" title="Day not started" description={`Book ${a(nouns.request)} or reserve a slot to start this day's plan.`} />}
            {/* A booking onto a resource with no free slot left (A36). */}
            {notice !== undefined && <BannerView status="warning" title={notice.word} description={notice.text} dismissible onDismiss={() => setNotice(undefined)} />}
            {!custom.result.ok && <BannerView status="warning" title="Additional checks unavailable" description="The plan's additional checks could not run. Built-in checks are still shown." />}
            {lanesShown.error !== undefined && <BannerView status="error" title={`${nouns.lane.one} results unavailable`} description={lanesShown.error} actions={<Button size="xs" variant="outline" onClick={lanesShown.retry}>Retry</Button>} />}
            {resourcesShown.error !== undefined && <BannerView status="error" title={`${nouns.resource.one} results unavailable`} description={resourcesShown.error} actions={<Button size="xs" variant="outline" onClick={resourcesShown.retry}>Retry</Button>} />}
            {requestsShown.error !== undefined && <BannerView status="error" title={`${nouns.request.one} results unavailable`} description={requestsShown.error} actions={<Button size="xs" variant="outline" onClick={requestsShown.retry}>Retry</Button>} />}
            {/* A fit that failed (F3): its message, and Retry; a drop meanwhile is refused with `fits unavailable`. */}
            {fitError !== undefined && <BannerView status="error" title="Fits couldn't be checked" description={fitError} actions={<Button size="xs" variant="outline" onClick={fit.retry}>Retry</Button>} />}
            {rangeError !== undefined && <BannerView status="error" title="Day unavailable" description={rangeError} />}
            {/* A gesture's error; a read's is said once, in the board and on the footer's line (#1398, CL11). */}
            {error !== undefined && <Box css={styles.error} role="alert">{error}</Box>}
        </>} footer={<AllocationFooter styles={styles} layout={window.view.layout} line={line} optimise={{ line: optimiseParts.line, legend: optimiseParts.legend }} />}>
            {/* The board: the keyboard's surface and its anchor, never a tab stop, as the Calendar's is — a click on a part of
                it that holds nothing focusable puts the keyboard here, where `[` and `]` step the day, and a booking Delete takes
                away leaves it here. */}
            <Box ref={main} css={styles.main} data-allocation-main="" tabIndex={-1} data-allocation-layout={window.view.layout} data-allocation-day={dayEpoch}
                aria-disabled={retained && read.state !== "failed" ? true : undefined} data-allocation-stale={stale ? "" : undefined}
                data-allocation-narrow={narrow ? "" : undefined}>
                {/* Below 480px of main, cards with explicit actions, each one of the board's commands (A78); resizing keeps the layout, the
                    selection and the drafts, which are the frame's. */}
                {narrow ? <AllocationCards value={value} context={context} styles={styles} day={day} plan={plan} held={held}
                        sameBooking={domain.sameBooking} conflicted={conflicted} bounded={bounded} loads={loads} lines={lines} slots={slots} layout={window.view.layout} surface={drag.surface}
                        selection={selection} select={inspect} follow={follow} editable={commands.canEdit()} commands={commands} fit={fit}
                        without={without} reserving={reserving} visibleLanes={lanesShown.keys} visibleResources={resourcesShown.keys}
                        visibleRequests={requestsShown.keys} narrowed={narrowed} read={read} optimised={optimised} lit={landing.lit}
                        bookOnto={(request, resource) => { setRefusal(undefined); bookOnto(scene, { kind: "request", request }, resource); }} />
                    : window.view.layout === "timeline" ? <AllocationTimeline value={value} context={context} styles={styles} format={format} day={day} plan={plan}
                        held={held} sameBooking={domain.sameBooking} conflicted={conflicted} bounded={bounded} loads={loads} slots={slots} issues={issues} visible={resourcesShown.keys} visibleLanes={lanesShown.keys}
                        visibleRequests={requestsShown.keys} read={read} empty={empty} optimised={optimised} lit={landing.lit}
                        narrowed={narrowed} selection={selection} focus={focus} highlight={highlight} picked={pickGrip !== undefined} book={bookPicked}
                        editable={commands.canEdit()} bookingLocked={commands.bookingLocked} bookingOrigin={commands.bookingOrigin} bookingSays={commands.bookingSays} select={inspect} choose={id => { inspect({ type: "booking", id }); setChooser(id); panes.current?.reveal("end"); }} follow={follow}
                        link={link} selectLink={selectLink} unlink={(booking, resource) => commands.unlink(booking, resource)} drag={drag} candidates={domain.candidates}
                        whyResource={whyResource} />
                    : <AllocationTable value={value} domain={domain} context={context} styles={styles} format={format} day={day} plan={plan} held={held}
                        sameBooking={domain.sameBooking} conflicted={conflicted} bounded={bounded} loads={loads} slots={slots} selection={selection} editable={commands.canEdit()} select={inspect} follow={follow}
                        drag={drag} commands={commands} fit={fit} without={without} reserving={reserving} highlight={highlight} book={bookPicked} read={read}
                        visibleLanes={lanesShown.keys} visibleResources={resourcesShown.keys} visibleRequests={requestsShown.keys} narrowed={narrowed}
                        anchor={anchor.table} onAnchor={onTableAnchor} narrowing={tableNarrowing} optimised={optimised} lit={landing.lit} />}
            </Box>
        </BuilderFrame>
        </LoadingReveal>
    </Box></FieldAskProvider></BookingFocusContext.Provider></NounsContext.Provider>;
}

/** The board over the app's records: its key, its day — written into the bookings' source — and its editing, around the frame. */
function AllocationRoot({ value, storageKey }: EastChakraAllocationProps) {
    const key = `${storageKey}.${value.id.type === "some" ? value.id.value : "allocation"}`;
    const window = useAllocationWindow(value, key);
    // The bookings' source of the slice holds the day, which the board's own navigation writes (D9), so the rail's count and a Save's notice
    // read the window it reads.
    const chrome = value.slice.type === "some" ? value.slice.value : undefined;
    const next = new Date(window.day.getTime() + DAY);
    const bookingError = useSourceWindow(chrome, value.booking.kind.key, window.day, next, "The day could not be applied");
    // The reference record's source (#1551) holds the day too, as the bookings' does: the check reads the day's rows of it beside them.
    const referenceError = useSourceWindow(chrome, SCHEDULE_REFERENCE, window.day, next, "The day could not be applied to the reference record");
    const rangeError = bookingError ?? referenceError;
    const frame = { value, storageKey: key, window, rangeError };
    return value.settings.readOnly ? <AllocationFrame {...frame} editing={undefined} /> : <EditableAllocation {...frame} />;
}

/** The e3 renderer owns the frame; callers author only the Allocation tag and its bound data. */
export function EastChakraAllocation(props: EastChakraAllocationProps) {
    const error = configError(props.value);
    return error === undefined ? <AllocationRoot {...props} /> : <BannerView status="error" title="Allocation configuration" description={error} />;
}
implementUIComponent(AllocationComponent, EastChakraAllocation);
