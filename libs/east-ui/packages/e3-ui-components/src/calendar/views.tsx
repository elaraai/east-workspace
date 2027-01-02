/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The mock's desktop views and the non-draggable narrow agenda. A period not
 * read yet draws its own grid at once — never the period before's events under
 * its labels — each region whose events have no known place yet washed, a
 * timeline row's plot a skeleton bar across it (#1764), each
 * count a placeholder (#1398, CL2, CL5, CL13); a period whose read failed keeps
 * its grid, its cells blank, and says so once: the time and month grids in a
 * box at their top-left in view, the timeline and the agenda in a line in their
 * first row (CL11).
 *
 * The timeline shows the period chosen and scrolls only within it (ruled 9 Nov
 * 2026), as the Roster's grid does (`timeline.ts`): a scroll never moves the
 * period. It opens its period on the working hours at Day and on the view's
 * date at Week and Month, keeps its place along the period across a step, and
 * brings the now line into view as Today is pressed.
 *
 * A kind past the cap draws none of its events but its drafts (#1424): a
 * resource's row on the timeline, or its column in the Resources view, of a
 * kind it is placed on draws its shading in their place — over each of the
 * view's periods, a bar along the period as long as the share of it the
 * resource's events book, or the no-data hatch where no summary shades at that
 * period (`shading`) — and its booked hours, like a day's count, say they do
 * not count those events (`uncounted`), never 0.
 *
 * A paged resource kind (#1424) is laid out as the stretches of its places
 * (`pages.ts`' `pagedSegments`), never a line or a column a place, so a
 * million resources cost a view what the windows it holds do. On the timeline
 * each held window's resources are rows, and the places between are runs — the
 * shared unloaded run (`UnloadedRun`), as the Plan's and the Sheet's rows not
 * read are: one virtualizer item however long, at its first place's position,
 * its rows drawn at their pitch only where it meets the view, keyed by the
 * places it stands for and their pitch (`run:<result>:<from>-<to>@<pitch>`), so
 * a run a window lands inside is another item and never keeps the height
 * measured for the last; a
 * window whose read failed is a run that says so once, in its first row in
 * view. The view rests in a run on the place there (`useRowAnchor`'s runs). The
 * Resources view places each column it draws at its own offset in a content box
 * as wide as all of them (`--calendar-column-at`), drawing those around the
 * view alone: no grid holds a track a column.
 *
 * While Colour by is on (east-workspace#2172) an event wears its colour in
 * every layout (`look`): a block, a month's chip and a timeline's bar its
 * swatch before its kind's icon and a light fill, an agenda card its swatch
 * before its title, each a number's step its step's fill. Its marks — the
 * overlap's ring, a conflict's, the selection's, a refusal's — stand round it
 * as they do with none on; an unsaved event keeps its own fill and line, its
 * swatch alone showing the colour; and its tooltip ends by saying it. A run's
 * ghosts take none.
 */
import {
    Fragment, createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent,
    type ReactNode, type RefObject,
} from "react";
import { flushSync } from "react-dom";
import { Box, Button, chakra, type SystemStyleObject } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faTriangleExclamation } from "@fortawesome/free-solid-svg-icons";
import type { IconName } from "@fortawesome/fontawesome-svg-core";
import { DateTimeType, SortedSet, compareFor, equalFor, none } from "@elaraai/east";
import { Schedule } from "@elaraai/e3-ui/internal";
import { tileNext } from "@elaraai/east-ui/internal";
import { optimiseMessages, takeKey, useDragEventChip, useDragEventEdge, useDragMessages, useDropCell, type CellCoord, type DragPayload, type Formatters } from "@elaraai/east-ui-components";
import {
    LoadingFailedBox, LoadingFailedLine, LoadingRowBar, LoadingWash, PlaceholderShape, UnloadedRun, VirtualRows, devicePixels, loadingLineText, useRowsTop, useSlotClass,
    useRefusedDrag, useSlotStyles, useSurfaceGestures, type RowRuns, type RunCell, type RunFailure, keptRead
} from "@elaraai/east-ui-components/internal";
import { useItemDescription } from "../shared/color/describe.js";
import type { ItemLook } from "../shared/color/look.js";
import { pagedLoadingMessages, type PeriodRead } from "../shared/loading.js";
import { scheduleCellId, type ScheduleCellShade, type ScheduleCellShading } from "../shared/schedule/cells.js";
import { eventsNotCounted, lowerWord } from "../shared/schedule/words.js";
import { meetsWindow, sameDay } from "../shared/schedule/window.js";
import type { CalendarBucket } from "./cells.js";
import { NowChip, NowLine } from "../shared/time/now-line.js";
import { drawSpan } from "../shared/time/drag.js";
import { timeScale, timeWords } from "../shared/time/scale.js";
import { TimeRulerRow, createViewStart, timeRulerUnits } from "../shared/time/ruler.js";
import { packLanes } from "../shared/time/lanes.js";
import { shadeBands } from "../shared/time/shading.js";
import type { ScheduleOverlaps } from "../shared/schedule/overlaps.js";
import type { ScheduleEditing } from "../shared/schedule/editing.js";
import { TIMELINE_GUTTER, timelineDayWidth, timelineDays, timelineLanes, timelineOpensAt, timelinePixels, timelineScrollTo, timelineVisible, type TimelineLanes } from "./timeline.js";
import { GroupHeading, useGroupCollapse } from "../shared/schedule/group-heading.js";
import type { RowOrigin } from "../shared/lock.js";
import { SourceTag } from "../shared/source-tag.js";
import { MoveGhost, useMoveGhostClasses } from "../shared/schedule/move-ghost.js";
import { readRowAnchor, useRowAnchor, type RowAnchor } from "../shared/schedule/row-anchor.js";
import { useAgendaLanding } from "./agenda-focus.js";
import { EventActions, type CalendarShownResources } from "./controls.js";
import { calendarCoord, type CalendarDrag } from "./drag.js";
import { useEventFocus } from "./event-focus.js";
import { UNMEASURED, fitsIn, sameFits, type EventFits } from "./fits.js";
import { eventLock, eventOrigin } from "./locks.js";
import { calendarOpOf, type CalendarOptimised } from "./optimise.js";
import { opKey } from "../shared/func/optimise-diff.js";
import type { CalendarCommands, CalendarPlacement } from "./actions.js";
import { CALENDAR_PAGE_SIZE, pagedFailureAt, pagedPlaces, pagedRowAt, pagedSegments, type CalendarPagedDemand, type CalendarPages } from "./pages.js";
import { DAY, NOTHING_UNCOUNTED, QUARTER, chronological, dateText, dayStart, eventKey, inWindow, itemEnd, itemStart, onResource, resourceKey, resourceLabel, sameResource,
    type CalendarItem, type CalendarKind, type CalendarRange, type CalendarRow, type CalendarStyles, type CalendarUncounted, type CalendarValue,
    type CalendarView } from "./model.js";

/**
 * The views share selection, commands, drafts and overlap state. `rows` are every resource, what an event's label
 * names; `shownRows` are the ones the rail shows (#1343), each layout's columns and rows, and `shown` each kind's.
 */
export interface CalendarViewsProps {
    value: CalendarValue; view: CalendarView; setView: (view: CalendarView) => void; range: CalendarRange; format: Formatters;
    items: readonly CalendarItem[]; rows: readonly CalendarRow[]; shownRows: readonly CalendarRow[]; shown: CalendarShownResources;
    now: Date; narrow: boolean; styles: CalendarStyles;
    selected: ReadonlySet<string>; select: (item: CalendarItem, additive?: boolean) => void; clear: () => void;
    overlaps: ScheduleOverlaps<CalendarItem>; commands: CalendarCommands | undefined; drag: CalendarDrag;
    /**
     * What the views draw of the period's read (#1398): the period as read; a period not read yet — `items` none, its
     * regions washed and its counts placeholders, unseen until the frame's reveal says so; or one whose read failed — the
     * failure said once, its cells blank.
     */
    read: PeriodRead;
    /** Moves each time Today is pressed: the time grid and the timeline bring the now line into view (#1398). */
    nowRevision?: number | undefined;
    /** Where each layout's view last rested (#1398): what it comes back to as it mounts. */
    anchor?: CalendarAnchor | undefined;
    /** Told where a layout's view rests as it settles. */
    onAnchor?: ((next: Partial<CalendarAnchor>) => void) | undefined;
    /** The event a pick asks to be shown (#1398), by its printed key: the timeline brings its row and its time into view. */
    reveal?: string | undefined;
    /** Told once the event to show is drawn, with its element. */
    onRevealed?: ((element: HTMLElement) => void) | undefined;
    /** Opens the selection's Details — Enter on an event, as the Schematic's Enter does (retest C5); `undefined` with no inspector. */
    onOpen?: (() => void) | undefined;
    /** What the figures leave out (#1424): the kinds past the cap, which neither a day's count nor a resource's booked hours counts. */
    uncounted?: CalendarUncounted | undefined;
    /**
     * The resources' shading (#1424): by a resource kind's slot, then its resource's key, the share of each of the view's
     * periods the events of a kind past the cap book there — or none, the no-data hatch.
     */
    shading?: ScheduleCellShading | undefined;
    /** The periods the shading is cut into: the timeline's by its period, the Resources view's day. */
    bucket?: CalendarBucket | undefined;
    /**
     * The paged resource kind's windows the frame holds (#1424): its rows on the timeline and its columns in the
     * Resources view, laid out at their places in its order — those not read yet as placeholders, read a window at a
     * time around what the view shows.
     */
    pages?: CalendarPages | undefined;
    /** Where the views report the paged kind's places they show, as their scroll rests: what its windows and cells are read around. */
    demand?: CalendarPagedDemand | undefined;
    /**
     * The paged kind's resources whose cells the reader holds (#1424), each by its slot and key (`scheduleCellId`): any
     * other's row or column draws the wash under what it holds, and its booked hours a placeholder, until they land;
     * `undefined` where no kind is read by its cells.
     */
    drawnRows?: ReadonlySet<string> | undefined;
    /**
     * What a run of the app's optimiser left on the events (#1409, R7, R17): each event's operation, which its block
     * carries (`data-op`) and its hover says, and where a removed or a moved event stood, where its ghost goes.
     */
    optimised?: CalendarOptimised | undefined;
    /** Whether the run's highlight is on (R15, R16): the ghosts show for it alone. */
    lit?: boolean | undefined;
    /**
     * The editing (#1398): what an event draws of it — its draft, and the optimiser's marks and ghosts — and whether its
     * kind takes a gesture, whatever a read in flight holds back; `undefined` read only. What edits is `commands`'.
     */
    editing?: ScheduleEditing | undefined;
    /**
     * The events whose rows break their kind's bounds (#1585), by their element keys: each wears the warn ring, stored or
     * changed, as one holding a conflict does.
     */
    bounded?: ReadonlySet<string> | undefined;
    /**
     * Whether the events carry their drag handles and edges (#1398, CL9): wherever the board takes edits — an editing, no
     * run of the optimiser out, its read not failed — through a read in flight too. Retained content refuses the gesture
     * itself — the shared drag sensors pick nothing up inside the `aria-disabled` main (CL8) — and its `commands` are
     * withheld meanwhile, so an event draws the same through a read and as it lands.
     */
    grips?: boolean | undefined;
    /** An event's look while Colour by is on, by whether its own state fills it (east-workspace#2172); `undefined` for one drawn as with none on. */
    look: CalendarLook;
}

/**
 * An event's look while Colour by is on (east-workspace#2172): one object for every event that shares it.
 *
 * @param item - The event
 * @param filled - Whether its own state fills it — an unsaved event, a card chosen — which keeps that fill, its swatch alone showing the colour
 * @returns Its look; `undefined` with nothing on, until its values are known, and for a kind past the cap
 */
export type CalendarLook = (item: CalendarItem, filled: boolean) => ItemLook | undefined;

/** A ghost a run left (R15): an event removed, struck through where it stood, or moved, dashed where it was — and the run that did it. */
interface CalendarGhost {
    readonly item: CalendarItem;
    readonly op: "del" | "from";
    readonly run: string;
}

/** Two instants in order, and whether they are one: East's own ordering and equality (#1650). */
const compareDate = compareFor(DateTimeType);
const sameDate = equalFor(DateTimeType);

/**
 * The ghosts a run's highlight shows (R15): where an event the run removed stood, struck through; where one it moved
 * stood, dashed — among the events as they stand now, while each is still the run's draft.
 *
 * @param props - The views' props: the run's operations, the events now, and the drafts
 * @returns The ghosts
 */
function ghostsOf(props: Pick<CalendarViewsProps, "optimised" | "lit" | "items" | "editing">): CalendarGhost[] {
    const { optimised, lit, items, editing } = props;
    if (optimised === undefined || lit !== true) return [];
    const ghosts: CalendarGhost[] = [];
    for (const [key, was] of optimised.previous) {
        const op = optimised.ops.get(key);
        const wasStart = itemStart(was);
        const wasEnd = itemEnd(was);
        if (op === undefined || wasStart === undefined || !draftedIn(editing, was)) continue;
        const now = items.find(item => item.kind === was.kind && item.key === was.key);
        if (op.op === "del" || now === undefined) { ghosts.push({ item: was, op: "del", run: op.run }); continue; }
        const nowStart = itemStart(now);
        const nowEnd = itemEnd(now);
        const moved = nowStart === undefined || !sameDate(nowStart, wasStart)
            || (nowEnd !== undefined && wasEnd !== undefined && !sameDate(nowEnd, wasEnd)) || !sameResourceOf(now, was);
        if (moved) ghosts.push({ item: was, op: "from", run: op.run });
    }
    return ghosts;
}

/** Whether two events are on one resource: the record contract's equality of their references. */
function sameResourceOf(a: CalendarItem, b: CalendarItem): boolean {
    return a.resource.type === "none" ? b.resource.type === "none" : b.resource.type === "some" && sameResource(a.resource.value, b.resource.value);
}

/**
 * Whether an event is drafted (#1398): its kind's drafts hold it — read from the editing's drafts, whatever a read in
 * flight holds back of the gestures, so a draft keeps its look while what it is drawn in is retained.
 *
 * @param editing - The editing; `undefined` read only
 * @param event - The event: its kind and its key
 * @returns Whether a draft of it is held
 */
function draftedIn(editing: ScheduleEditing | undefined, event: { readonly kind: string; readonly key: string }): boolean {
    return editing?.drafts.get(event.kind)?.has(event.key) === true;
}

/**
 * The days a run changed (§9.5): the day of every event it added or changed, now and before — whose heads' counts flash.
 *
 * @param props - The views' props
 * @returns Each day, by its start, in East's order
 */
function changedDaysOf(props: Pick<CalendarViewsProps, "optimised" | "items">): SortedSet<Date> {
    const days = new SortedSet<Date>([], compareDate);
    const { optimised, items } = props;
    if (optimised === undefined) return days;
    for (const [key] of optimised.ops) {
        const was = optimised.previous.get(key);
        const wasStart = was !== undefined ? itemStart(was) : undefined;
        if (wasStart !== undefined) days.add(dayStart(wasStart));
        const now = items.find(item => opKey(item.kind, item.key) === key);
        const nowStart = now !== undefined ? itemStart(now) : undefined;
        if (nowStart !== undefined) days.add(dayStart(nowStart));
    }
    return days;
}

/** How an event stood before a run, as its provenance says it: its day and time, and its resource, or the backlog. */
function previousWords(was: CalendarItem, props: Pick<CalendarViewsProps, "format" | "rows" | "value">): string {
    const start = itemStart(was);
    if (start === undefined) return lowerWord(props.value.vocabulary.backlog);
    const end = itemEnd(was);
    return `${props.format.weekdayDate(start)} ${props.format.time(start)}${end !== undefined ? `–${props.format.time(end)}` : ""} · ${resourceLabel(was, props.rows)}`;
}

/** A ghost's block (R15, R17): decorative, named for what the run did to the event — drawn as an event's block is, of its slots' classes. */
function GhostBlock({ ghost, props, geometry, along = "y", chip = false }: { ghost: CalendarGhost; props: EventView; geometry?: CSSProperties; along?: "x" | "y"; chip?: boolean }) {
    const { styles, format } = props;
    const slot = useSlotClass();
    const { item, run } = ghost;
    const start = itemStart(item) ?? props.range.from;
    const end = itemEnd(item);
    const title = ghost.op === "del" ? optimiseMessages.ghostRemoved({ run }) : optimiseMessages.ghostMoved({ run });
    return <div className={slot(styles.event)} style={geometry} data-along={along} data-chip={chip ? "" : undefined} data-compact={chip || along === "x" ? "" : undefined}
        data-op={ghost.op} data-calendar-ghost={eventKey(item)} aria-hidden="true" title={title}>
        <div className={slot(styles.eventDetail)} data-calendar-event-detail="">{format.time(start)}{end !== undefined ? `–${format.time(end)}` : ""}</div>
        <div className={slot(styles.eventTitle)} data-calendar-event-title="">{item.title}</div>
    </div>;
}

/**
 * Where each layout's view rests (#1398): the time grid's hour at its top, and the timeline's top line, by its key, with
 * the px scrolled into it — never a pixel offset of the whole, which the rows above it would move.
 */
export interface CalendarAnchor {
    readonly gridHour?: number | undefined;
    readonly timeline?: RowAnchor | undefined;
}

/** Where each layout's view rests, as storage keeps it. */
export const readCalendarAnchor = keptRead.record<CalendarAnchor>({ gridHour: keptRead.optional(keptRead.number), timeline: keptRead.optional(readRowAnchor) });
const HOURS = Array.from({ length: 24 }, (_, i) => i);
/** The hour the time grid opens at, the first time: half past five, the working day just above the fold. */
const OPENING_HOUR = 5.5;
/** How long a scroll of the time grid rests before where it rests is saved. */
const ANCHOR_REST_MS = 150;

/**
 * An hour's height in the time grid, by the Calendar's density: the pitch its cold load's cover stands at too (#1398, CL1).
 *
 * @param density - The Calendar's density
 * @returns The hour's height, in px
 */
export function calendarHour(density: CalendarValue["settings"]["density"]): number {
    return density.type === "compact" ? 36 : density.type === "spacious" ? 64 : 48;
}

/**
 * Whether placeholders go where the period's content goes: a period not read yet. Each is unseen at its footprint until
 * the frame's one reveal clock says so (CL4), reading it itself.
 */
function pendingOf(read: PeriodRead): boolean {
    return read.state === "pending";
}

/** A count or a figure the period's read gives: the words once read, its placeholder while it is read, nothing where it failed. */
function Counted({ props, index, children }: { props: CalendarViewsProps; index: number; children: ReactNode }) {
    if (props.read.state === "held") return <>{children}</>;
    return pendingOf(props.read) ? <PlaceholderShape kind="aggregate" index={index} /> : null;
}

/**
 * Where a grid says its failure, read off its laid-out grid (#1398, CL11): just inside the corner its sticky head and
 * its sticky hour column leave of the scroll's view — in the scroll's own box, so it stays in view however the grid
 * scrolls — or, in a month, under the first week's dates.
 *
 * @param scroll - The grid's scroll box
 * @param failed - Whether the period's read failed
 * @returns Where the box sits, from the scroll box's top-left; `undefined` while nothing failed or before layout
 */
function useFailureCorner(scroll: RefObject<HTMLElement | null>, failed: boolean): { top: number; left: number } | undefined {
    const [at, setAt] = useState<{ top: number; left: number }>();
    useLayoutEffect(() => {
        const el = scroll.current;
        if (!failed || el === null) { setAt(undefined); return; }
        const box = el.getBoundingClientRect();
        const below = el.querySelector("[data-calendar-day-number]") ?? el.querySelector("[data-calendar-header]");
        const beside = el.querySelector("[data-calendar-gutter]");
        const next = {
            top: Math.round((below === null ? 0 : below.getBoundingClientRect().bottom - box.top) + 8),
            left: Math.round((beside === null ? 0 : beside.getBoundingClientRect().right - box.left) + 8),
        };
        setAt(before => before?.top === next.top && before.left === next.left ? before : next);
    }, [failed, scroll]);
    return at;
}

/** A failed period's box at its grid's top-left in view (#1398, CL11): its words and its Retry. */
function FailureBox({ props, at }: { props: CalendarViewsProps; at: { top: number; left: number } | undefined }) {
    if (props.read.state !== "failed" || at === undefined) return null;
    return <LoadingFailedBox message={props.read.message} retry={{ onRetry: props.read.retry }} at={at} />;
}
/** Whether a resource's row or column draws what is known of its events (#1424): a paged kind's, once its cells land. */
function rowDrawn(row: CalendarRow, pagedKind: string | undefined, drawnRows: ReadonlySet<string> | undefined): boolean {
    return drawnRows === undefined || row.resource.type !== "some" || row.resource.value.kind !== pagedKind
        || drawnRows.has(scheduleCellId(pagedKind, row.resource.value.key));
}

/**
 * Test-only probe — lets "a scroll of the timeline sums none of a row's events again" be asserted as the sums of a row's
 * events run (#1398, CL9). `undefined` outside tests.
 */
let bookedProbe: (() => void) | undefined;
/**
 * Install (or clear) the booked-hours probe. Test use only.
 *
 * @param fn - Called each time a resource's events are summed event by event; `undefined` clears it
 */
export function setBookedProbe(fn: (() => void) | undefined): void {
    bookedProbe = fn;
}

/** Booked time is measured within the labelled view, including overnight events only once. */
function booked(items: readonly CalendarItem[], row: CalendarRow, from: Date, to: Date): number {
    bookedProbe?.();
    return items.reduce((hours, item) => {
        const start = itemStart(item);
        const end = itemEnd(item);
        return start !== undefined && end !== undefined && onResource(item, row)
            ? hours + Math.max(0, Math.min(end.getTime(), to.getTime()) - Math.max(start.getTime(), from.getTime())) / 3_600_000 : hours;
    }, 0);
}

/**
 * A resource's line under its name: its meta and its booked hours over a span — or, where a kind past the cap is placed
 * on its kind, that its hours are not counted (#1424), never a sum that leaves those events out unsaid. A resource with
 * no meta says its hours alone: no separator stands before nothing, taking room its hours then lack in a narrow column.
 *
 * @param props - The views' props: what is uncounted, and the app's formatters
 * @param row - The resource's row
 * @param hours - Its booked hours over the span, asked only where they are said
 * @returns The line
 */
function bookedWords(props: Pick<CalendarViewsProps, "uncounted" | "format">, row: CalendarRow, hours: (row: CalendarRow) => number): string {
    const uncounted = props.uncounted ?? NOTHING_UNCOUNTED;
    const said = row.resource.type === "some" && uncounted.resources.has(row.resource.value.kind) ? "hours not counted" : `${props.format.number(hours(row))} h booked`;
    return row.meta.length === 0 ? said : `${row.meta} · ${said}`;
}

/**
 * A day's count of events: the events drawn on it — or, with a kind past the cap, those and the kinds it counts none of
 * (#1424), never a count that leaves them out unsaid.
 *
 * @param props - The views' props: what is uncounted, and the app's formatters
 * @param n - The events drawn on the day
 * @returns The count's words
 */
function dayCountWords(props: Pick<CalendarViewsProps, "uncounted" | "format">, n: number): string {
    const uncounted = props.uncounted ?? NOTHING_UNCOUNTED;
    if (uncounted.names.length === 0) return `${n} events`;
    // Every kind past the cap: no event is counted, so no number is said.
    return eventsNotCounted({ n, count: uncounted.all ? undefined : props.format.number(n), kinds: uncounted.names });
}

/**
 * A resource's shading in place of the events of a kind past the cap (#1424): over each of the view's periods, a bar
 * from the period's start along it, as long as the share of it the resource's events book — the Plan's booked-vs-free
 * bar — or the no-data hatch across a period no summary shades. Each drawn within the span shown, its geometry a share
 * of it; a period nothing books draws nothing.
 *
 * @param props - The resource's shades, the periods they are cut into, the span shown, which way it runs, the styles and the app's formatters
 * @returns The marks
 */
function ShadeMarks({ shades, bucket, from, to, along, styles, format }: {
    shades: readonly ScheduleCellShade[]; bucket: CalendarBucket; from: number; to: number; along: "x" | "y"; styles: CalendarStyles;
    format: Pick<Formatters, "percent">;
}) {
    const span = to - from;
    const place = (start: number, end: number): CSSProperties | undefined => {
        const first = Math.max(start, from), last = Math.min(end, to);
        if (last <= first) return undefined;
        const offset = `${(first - from) / span * 100}%`, size = `${(last - first) / span * 100}%`;
        return along === "x" ? { left: offset, width: size } : { top: offset, height: size };
    };
    return <>{shades.map(shade => {
        const start = shade.at.getTime();
        const end = tileNext(bucket, shade.at).getTime();
        if (shade.value.type === "none") {
            const at = place(start, end);
            return at === undefined ? null : <Box key={start} css={styles.shadeHatch} data-calendar-shade="" data-nodata="" data-along={along} style={at} />;
        }
        const share = Math.max(0, Math.min(1, shade.value.value));
        const at = place(start, start + share * (end - start));
        const said = `${format.percent(share)} booked`;
        return at === undefined ? null : <Box key={start} css={styles.shadeBar} data-calendar-shade="" data-along={along} style={at} role="img" aria-label={said} title={said} />;
    })}</>;
}

/**
 * What an event and a cell read of the views' props: the same object, in the timeline, while what they draw holds (#1398,
 * CL9) — so a scroll draws none of them again.
 */
type EventView = Pick<CalendarViewsProps, "styles" | "drag" | "selected" | "overlaps" | "commands" | "range" | "view" | "value" | "format" | "rows" | "select" | "clear"
    | "reveal" | "onRevealed" | "onOpen" | "optimised" | "lit" | "editing" | "bounded" | "grips" | "look">;

/**
 * Test-only render probe — lets "a scroll of the timeline draws no event again, and a step draws each event of the period
 * once" be asserted as the events' blocks' own renders (#1398, CL9), as `setCalendarFrameRenderProbe` asserts the frame's.
 * `undefined` outside tests.
 */
let eventBlockRenderProbe: ((id: string) => void) | undefined;
/**
 * Install (or clear) the event block render probe. Test use only.
 *
 * @param fn - Called with an event's key each time its block renders; `undefined` clears it
 */
export function setEventBlockRenderProbe(fn: ((id: string) => void) | undefined): void {
    eventBlockRenderProbe = fn;
}

/**
 * Test-only render probe — lets "a drag starting or ending draws no event's face again" be asserted as the faces' own
 * renders (#1594), the block around each hearing the drag. `undefined` outside tests.
 */
let eventFaceRenderProbe: ((id: string) => void) | undefined;
/**
 * Install (or clear) the event face render probe. Test use only.
 *
 * @param fn - Called with an event's key each time its face renders; `undefined` clears it
 */
export function setEventFaceRenderProbe(fn: ((id: string) => void) | undefined): void {
    eventFaceRenderProbe = fn;
}

/**
 * Test-only render probe — lets "a drop draws again the row it lands on and no other" be asserted as the timeline's rows'
 * own renders (#1594). `undefined` outside tests.
 */
let timelineRowRenderProbe: ((row: string) => void) | undefined;
/**
 * Install (or clear) the timeline row render probe. Test use only.
 *
 * @param fn - Called with a resource row's key each time its row renders; `undefined` clears it
 */
export function setTimelineRowRenderProbe(fn: ((row: string) => void) | undefined): void {
    timelineRowRenderProbe = fn;
}

/**
 * Test-only probe — lets "a block is measured as the browser hands its box over, never in the commit that mounts it" be
 * asserted as the measures of the events' blocks' fits (#1398, CL9). `undefined` outside tests.
 */
let fitMeasureProbe: ((id: string) => void) | undefined;
/**
 * Install (or clear) the fit measure probe. Test use only.
 *
 * @param fn - Called with an event's key each time its block's fit is measured; `undefined` clears it
 */
export function setFitMeasureProbe(fn: ((id: string) => void) | undefined): void {
    fitMeasureProbe = fn;
}

/** Each event's element key, printed once an event (#1398, CL9): what its block, its row's plot and its facts name it by. */
const printedKeys = new WeakMap<CalendarItem, string>();
/**
 * An event's element key: the text East prints of its `Schedule.Types.EventRef`, printed once for each event read.
 *
 * @param item - The event
 * @returns Its key
 */
function keyOf(item: CalendarItem): string {
    let key = printedKeys.get(item);
    if (key === undefined) {
        key = eventKey(item);
        printedKeys.set(item, key);
    }
    return key;
}

/**
 * What an event's block draws (#1398, CL9), read of the views and of the window it is drawn in: every fact it shows and
 * the handlers it calls. A block draws again only as one of them, its event or where it stands moves: a scroll and a window
 * landing that leave them as they were draw no event again.
 */
interface EventFacts {
    /** Its element's key: the text East prints of its `Schedule.Types.EventRef`. */
    readonly id: string;
    readonly styles: CalendarStyles;
    readonly format: Formatters;
    /** Its kind: its icon, and its name in the Resources view. */
    readonly kind: CalendarKind | undefined;
    /** The layout it is drawn in, and its period: the timeline's bars at Month carry no edges. */
    readonly layout: CalendarView["layout"];
    readonly period: CalendarView["period"];
    /** The name of the resource it is on. */
    readonly resource: string;
    /** The drag's surface — where its handle's coordinate is — and whether it takes a drag: its handle, and its edges where it shows them. */
    readonly surface: string;
    readonly draggable: boolean;
    /** Why it takes no edit, in the Calendar's words (`locks.ts`); `undefined` for one that does. */
    readonly locked: string | undefined;
    /** Where it came from, if a load wrote it: what its tag says. */
    readonly origin: RowOrigin | undefined;
    /** Why it takes no drag, where nothing but its lock stops one: what a drag of it says — never read only, nor while a run is out. */
    readonly refuses: string | undefined;
    /** Its selection ring, its overlap mark and its draft. */
    readonly selected: boolean;
    readonly overlap: boolean;
    readonly drafted: boolean;
    /** Whether it holds a conflict not yet chosen: the warn ring. */
    readonly conflict: boolean;
    /** Whether its row breaks its kind's bounds (#1585): the warn ring too. */
    readonly bounds: boolean;
    /** Its look while Colour by is on (east-workspace#2172); `undefined` for one drawn as with none on. */
    readonly look: ItemLook | undefined;
    /** What a run of the optimiser did to it while it is the run's draft (#1409, R7, R17): its mark, and its provenance on hover. */
    readonly op: "add" | "chg" | undefined;
    readonly provenance: string | undefined;
    /** Whether a pick asks it to be shown (#1398), and what is told once it is drawn. */
    readonly revealing: boolean;
    readonly onRevealed: ((element: HTMLElement) => void) | undefined;
    /** Its start as it is drawn, as an epoch: its own, or the window's for one with none. */
    readonly start: number;
    /** Whether it starts before the window it is drawn in (`↳`), and which of its edges fall inside the window. */
    readonly continued: boolean;
    readonly startEdge: boolean;
    readonly endEdge: boolean;
    /** What a click or Enter selects it by, and what a press or Space grabs it by. */
    readonly select: CalendarViewsProps["select"];
    readonly grab: CalendarDrag["grab"];
    /** What opens its Details as Enter selects it (retest C5); `undefined` with no inspector. */
    readonly open: (() => void) | undefined;
}

/**
 * An event's facts in a view (see {@link EventFacts}).
 *
 * @param view - What it reads of the views
 * @param item - The event
 * @param window - The window its block is drawn in — a time grid's day, the timeline's window; none for a month's chip
 * @returns Its facts
 */
function eventFacts(view: EventView, item: CalendarItem, window: { readonly from: Date; readonly to: Date } | undefined): EventFacts {
    const id = keyOf(item);
    const rawStart = itemStart(item);
    const rawEnd = itemEnd(item);
    const startAt = rawStart ?? view.range.from;
    const drafted = draftedIn(view.editing, item);
    // What a run of the optimiser did to the event (#1409, R7, R17), while it is still the run's draft.
    const op = drafted ? calendarOpOf(view.optimised, item) : undefined;
    const marked = op?.op === "add" || op?.op === "chg" ? op.op : undefined;
    const was = marked === "chg" ? view.optimised?.previous.get(opKey(item.kind, item.key)) : undefined;
    const run = op?.run ?? "";
    const kind = view.value.events.find(kind => kind.key === item.kind);
    const locked = eventLock(kind, item);
    const drags = view.grips === true && view.editing?.available(item.kind) === true;
    return {
        id, styles: view.styles, format: view.format, kind,
        layout: view.view.layout, period: view.view.period, resource: resourceLabel(item, view.rows),
        surface: view.drag.surface, draggable: drags && locked === undefined, locked,
        origin: eventOrigin(kind, item), refuses: drags ? locked : undefined,
        selected: view.selected.has(id), overlap: view.overlaps.peers.has(id), drafted, op: marked,
        conflict: view.editing?.conflicted(item.kind, item.key) === true, bounds: view.bounded?.has(id) === true,
        look: view.look(item, drafted),
        provenance: marked === "add" ? optimiseMessages.entryAdded({ run })
            : marked === "chg" && was !== undefined ? optimiseMessages.entryChanged({ previous: previousWords(was, view), run }) : undefined,
        revealing: view.reveal !== undefined && view.reveal === id, onRevealed: view.onRevealed,
        // Its start as an epoch, a primitive its block's memo compares; where it stands against the window, by East's ordering.
        start: startAt.getTime(), continued: window !== undefined && rawStart !== undefined && compareDate(rawStart, window.from) < 0,
        startEdge: window === undefined || compareDate(startAt, window.from) >= 0,
        endEdge: window === undefined || (rawEnd !== undefined && compareDate(rawEnd, window.to) <= 0),
        select: view.select, grab: view.drag.grab, open: view.onOpen,
    };
}

/** An event's block: the event, its facts, and where it stands in its cell. */
interface EventBlockProps {
    readonly item: CalendarItem;
    readonly facts: EventFacts;
    readonly geometry?: CSSProperties | undefined;
    /**
     * Its box, px, where its view places it before it is laid out — a timeline bar's (#1398, CL9): what it guesses its fit
     * from as it mounts, less what a bar laid out showed its measure takes off its box (`chromeOf`), so a bar whose guess
     * its measure keeps draws once. Measured, the fit is the measure's.
     */
    readonly size?: { readonly width: number; readonly height: number } | undefined;
    readonly along?: "x" | "y" | undefined;
    readonly chip?: boolean | undefined;
}
/**
 * What an event block's measure takes off its box, px, by the views' styles, as a timeline bar the browser laid out shows
 * it (#1398, CL9): across, its rule and its padding; down, its rule. A bar's guess takes it off the box its plot gives it,
 * so the guess reads the recipe's rule and padding off a bar laid out, never repeats them.
 */
const chromeOf = new WeakMap<CalendarStyles, { readonly width: number; readonly height: number }>();
/**
 * What the views' event blocks measure their fits by (#1398, CL9): one ResizeObserver for every block they draw, each
 * block measured as the browser hands its box over — once it has laid the frame out, as the block mounts or as its words
 * move, then as it resizes — so the commit that mounts a block forces no style or layout of its own; and every fit one
 * delivery moves is applied in one render, before the frame paints.
 */
interface BlockBoxes {
    /** Measures a block each time the browser hands its box over: from the next it hands over on. */
    readonly observe: (element: Element, measure: () => void) => void;
    /** Measures it no more. */
    readonly unobserve: (element: Element) => void;
}

/**
 * The views' {@link BlockBoxes}: the one observer made as the first block is measured, and let go with the views.
 *
 * @returns The boxes, and what lets them go
 */
function createBlockBoxes(): BlockBoxes & { readonly disconnect: () => void } {
    const measures = new Map<Element, () => void>();
    let observer: ResizeObserver | undefined;
    return {
        observe(element, measure) {
            measures.set(element, measure);
            observer ??= new ResizeObserver(entries => {
                // Every fit this delivery moves, in one render before the frame paints.
                flushSync(() => { for (const entry of entries) measures.get(entry.target)?.(); });
            });
            observer.observe(element);
        },
        unobserve(element) {
            measures.delete(element);
            observer?.unobserve(element);
        },
        disconnect() {
            measures.clear();
            observer?.disconnect();
            observer = undefined;
        },
    };
}

/** The views' {@link BlockBoxes}, which their event blocks are measured by. */
const BlockBoxesContext = createContext<BlockBoxes | undefined>(undefined);

const itemEqual = equalFor(Schedule.Types.Item);
/**
 * Whether two objects hold the same values, field by field — each by identity, as a memo keeps them.
 *
 * @param a - One
 * @param b - The other
 * @returns Whether they hold the same values
 */
function sameFields<T extends object>(a: T | undefined, b: T | undefined): boolean {
    if (a === b) return true;
    if (a === undefined || b === undefined) return false;
    const keys = Object.keys(a) as (keyof T)[];
    return keys.length === Object.keys(b).length && keys.every(key => Object.is(a[key], b[key]));
}
/**
 * Whether an event's block draws as it did (#1398, CL9): its facts and where it stands, field by field, and its event as
 * East compares it — a window read again hands the views its events anew, and those it read as they were draw nothing.
 */
function sameEventBlock(a: EventBlockProps, b: EventBlockProps): boolean {
    return a.along === b.along && a.chip === b.chip && sameFields(a.facts, b.facts) && sameFields(a.geometry, b.geometry) && sameFields(a.size, b.size)
        && (Object.is(a.item, b.item) || itemEqual(a.item, b.item));
}
/** What an event's face draws. */
interface EventFaceProps {
    readonly item: EventBlockProps["item"];
    readonly facts: EventBlockProps["facts"];
    readonly fits: EventFits;
    readonly timeText: string;
    readonly resourceText: string;
    readonly coord: Required<CellCoord>;
    readonly along: "x" | "y";
    readonly chip: boolean;
    readonly enabled: boolean;
    readonly time: RefObject<HTMLDivElement | null>;
    readonly title: RefObject<HTMLDivElement | null>;
    readonly resource: RefObject<HTMLDivElement | null>;
}
/** A face's props kept as they are, each the same value or object while it holds. */
const FACE_HELD = ["fits", "timeText", "resourceText", "along", "chip", "enabled", "time", "title", "resource"] as const;
/**
 * Whether an event's face draws as it did (#1594), as {@link sameEventBlock} holds its block: its facts and its handle's
 * place field by field, and its event as East compares it. A block whose bar has moved draws again, a lane taken beside
 * it — a row of hundreds, as a drop lands among them — and its row hands it its event and its facts anew: what its face
 * shows has not moved.
 */
function sameEventFace(a: EventFaceProps, b: EventFaceProps): boolean {
    return FACE_HELD.every(prop => Object.is(a[prop], b[prop])) && sameFields(a.coord, b.coord) && sameFields(a.facts, b.facts)
        && (Object.is(a.item, b.item) || itemEqual(a.item, b.item));
}
/**
 * What an event's block shows inside it, apart from the block itself, which is its drag handle. Every draggable draws
 * again as any drag starts or ends (dnd-kit's `useDraggable` reads the drag in flight), and a busy timeline has a
 * thousand of them: so the block alone does (#1594), nothing here hearing the drag and its props holding across those
 * draws.
 */
const EventBlockFace = memo(function EventBlockFace({ item, facts, fits, timeText, resourceText, coord, along, chip, enabled, time, title, resource }: EventFaceProps) {
    const { styles, kind, id } = facts;
    eventFaceRenderProbe?.(id);
    const slot = useSlotClass(), worn = useSlotStyles("itemColor");
    const swatch = facts.look?.swatch;
    return <>
        <div className={slot(styles.eventTop)}>
            {swatch !== undefined && <span className={slot(worn.swatch)} {...swatch} />}
            {fits.icon && kind !== undefined && <span className={slot(styles.eventIcon)} data-calendar-event-icon=""><FontAwesomeIcon icon={["fas", kind.icon as IconName]} /></span>}
            <div ref={time} className={slot(styles.eventDetail)} data-calendar-event-detail="" data-calendar-event-time="" data-measure={!fits.time ? "" : undefined}>{timeText}</div>
            {fits.tag && <SourceTag origin={facts.origin} says={facts.locked} size="item" />}
            {fits.icon && facts.overlap && <div className={slot(styles.eventWarning)}><FontAwesomeIcon icon={faTriangleExclamation} /></div>}
        </div>
        <div ref={title} className={slot(styles.eventTitle)} data-calendar-event-title="" data-wrap={fits.wrap ? "" : undefined} data-measure={!fits.title ? "" : undefined}>{item.title}</div>
        <div ref={resource} className={slot(styles.eventResource)} data-calendar-event-detail="" data-calendar-event-resource="" data-measure={!fits.resource ? "" : undefined}>{resourceText}</div>
        {enabled && !chip && !(along === "x" && facts.period === "month") && <>
            {facts.startEdge && <EventEdge coord={coord} edge="start" label={item.title} styles={styles} along={along} />}
            {facts.endEdge && <EventEdge coord={coord} edge="end" label={item.title} styles={styles} along={along} />}
        </>}
    </>;
}, sameEventFace);
/**
 * The same full event facts, in a card, a block, a month chip or a timeline bar — drawn again only as what it shows
 * moves (#1398, CL9: `sameEventBlock`), its handle, its edges, its fit measured again as it resizes, its ring, its marks,
 * its focus a pick hands it and its reveal.
 */
const EventBlock = memo(function EventBlock({ item, facts, geometry, size, along = "y", chip = false }: EventBlockProps) {
    const { styles, format, id } = facts;
    eventBlockRenderProbe?.(id);
    const start = new Date(facts.start);
    const coord = useMemo(() => ({ ...calendarCoord(facts.surface, new Date(facts.start), facts.layout === "calendar" ? none : item.resource), event: id }) as Required<CellCoord>,
        [facts.surface, facts.start, facts.layout, item.resource, id]);
    const enabled = facts.draggable;
    const ghost = useMemo(() => <MoveGhost styles={styles} label={item.title} />, [styles, item.title]);
    const handle = useDragEventChip(enabled ? coord : null, ghost, !enabled, item.title);
    const refused = useRefusedDrag(facts.refuses);
    const tagged = facts.origin !== undefined;
    const { look } = facts;
    const swatched = look?.swatch !== undefined;
    const block = useRef<HTMLDivElement>(null);
    // It takes the keyboard a pick in Search Records gives its event (#1398): where its ring is drawn.
    useEventFocus(id, block);
    const dragRef = handle?.ref;
    const attachEvent = useCallback((element: HTMLDivElement | null) => { block.current = element; dragRef?.(element); }, [dragRef]);
    const title = useRef<HTMLDivElement>(null);
    const time = useRef<HTMLDivElement>(null);
    const resource = useRef<HTMLDivElement>(null);
    // Guessed from its box where its view places it — a timeline bar's — less what a bar laid out showed its measure takes
    // off its box; else, and before any bar is laid out, every line but the title's taken to fit nowhere until measured, and
    // a source's tag to fit: a bar's, where its box has the room.
    const bar = size !== undefined;
    const [fits, setFits] = useState((): EventFits => {
        const chrome = size === undefined ? undefined : chromeOf.get(styles);
        return size === undefined || chrome === undefined
            ? { title: true, tag: size === undefined ? tagged : fitsIn(size.width, size.height, chip, along, tagged, UNMEASURED, swatched).tag,
                time: false, resource: false, icon: true, wrap: false, compact: chip || along === "x" }
            : fitsIn(Math.round(size.width) - chrome.width, size.height - chrome.height, chip, along, tagged, UNMEASURED, swatched);
    });
    const endAt = itemEnd(item);
    const timeText = `${facts.continued ? "↳ " : ""}${format.time(start)}${endAt !== undefined ? `–${format.time(endAt)}` : ""}`;
    const resourceText = facts.layout === "resources" ? facts.kind?.name ?? item.kind : facts.resource;
    // Measure whole secondary lines — again as they, its swatch or the block's size move — as the browser hands its box
    // over, once it has laid the frame out (CL9): never in the commit that mounts it. Hidden measurement spans never
    // change the event's geometry.
    const boxes = useContext(BlockBoxesContext);
    useLayoutEffect(() => {
        const element = block.current; if (element === null || boxes === undefined) return;
        const measure = () => {
            fitMeasureProbe?.(id);
            const width = element.clientWidth - 12, height = element.clientHeight;
            // A bar laid out says what the measure takes off its box, for the guesses of the bars after it.
            if (bar && element.offsetWidth > 0) chromeOf.set(styles, { width: element.offsetWidth - width, height: element.offsetHeight - height });
            const next = fitsIn(width, height, chip, along, tagged, {
                time: time.current?.scrollWidth ?? Infinity, title: title.current?.scrollWidth ?? 0, resource: resource.current?.scrollWidth ?? Infinity,
            }, swatched);
            setFits(before => sameFits(before, next) ? before : next);
        };
        boxes.observe(element, measure);
        return () => boxes.unobserve(element);
    }, [boxes, id, item.title, timeText, resourceText, along, chip, bar, tagged, swatched, styles]);
    // The event a pick asks to be shown (#1398): drawn — as a timeline brings it into its view — it tells the frame.
    const { revealing, onRevealed } = facts;
    useLayoutEffect(() => { if (revealing && block.current !== null) onRevealed?.(block.current); }, [revealing, onRevealed]);
    const said = `${item.title}, ${format.weekdayDate(start)} ${timeText}, ${facts.resource}${item.status.type === "some" ? `, ${item.status.value.label}` : ""}`;
    const label = facts.locked === undefined ? said : `${said}, ${facts.locked}`;
    const { selected, drafted, provenance, select, grab, open } = facts;
    const choose = (event: MouseEvent) => { event.stopPropagation(); select(item, event.shiftKey || event.metaKey || event.ctrlKey); };
    // Plain elements of its slots' classes, each made once a theme (#1398, CL9): a month of a busy timeline mounts a
    // thousand blocks, and Chakra's styled element works its styles out again at each element it draws.
    const slot = useSlotClass(), worn = useSlotStyles("itemColor");
    // Its hover text leads with what a run did to it, else with why it takes no edit: said once, never again after the
    // event; and ends, on a line of its own, with its colour in words.
    const says = provenance !== undefined ? `${provenance} · ${label}` : facts.locked !== undefined ? `${facts.locked} · ${said}` : said;
    const tip = look?.said === undefined ? says : `${says}\n${look.said}`, described = useItemDescription(look?.said, handle, tip);
    return <div {...handle} aria-describedby={described.describedBy} ref={attachEvent} className={look === undefined ? slot(styles.event) : slot(styles.event, worn.card)} {...look?.props}
        style={look === undefined ? geometry : { ...geometry, ...look.props.style }} data-along={along} data-chip={chip ? "" : undefined} data-compact={fits.compact ? "" : undefined}
        tabIndex={0} role="button" aria-label={provenance === undefined ? label : `${label}. ${provenance}`} title={tip} aria-pressed={selected}
        data-calendar-event={id} data-selected={selected ? "" : undefined} data-overlap={facts.overlap ? "" : undefined} data-op={facts.op}
        data-locked={facts.locked !== undefined ? "" : undefined}
        data-draft={drafted ? "" : undefined} data-drafted={drafted ? "" : undefined} data-conflict={facts.conflict ? "" : undefined} data-bounds={facts.bounds ? "" : undefined} data-draggable={enabled ? "" : undefined}
        onPointerDown={event => {
            const cell = event.currentTarget.closest<HTMLElement>("[data-calendar-cell]");
            if (cell !== null) {
                const rect = cell.getBoundingClientRect();
                const from = Number(cell.dataset.calendarFrom); const to = Number(cell.dataset.calendarTo);
                const fraction = along === "x" ? (event.clientX - rect.left) / rect.width : (event.clientY - rect.top) / rect.height;
                const snap = Number(cell.dataset.calendarSnap) || QUARTER;
                const instant = chip ? start : new Date(from + Math.floor(fraction * (to - from) / snap) * snap);
                grab(item, instant);
            }
            handle?.onPointerDown?.(event);
            refused?.onPointerDown(event);
        }} onClick={choose} onKeyDown={event => {
            // Enter selects it and opens its Details, as the Schematic's Enter does (retest C5), the key going no further
            // than the Calendar (#1398); Space picks it up, the drag's to take.
            if (event.key === "Enter") { takeKey(event); select(item, event.shiftKey); open?.(); }
            else {
                if (event.key === " ") {
                    const cell = event.currentTarget.closest<HTMLElement>("[data-calendar-cell]");
                    const rect = cell?.getBoundingClientRect(); const mark = event.currentTarget.getBoundingClientRect();
                    const from = Number(cell?.dataset.calendarFrom); const to = Number(cell?.dataset.calendarTo); const snap = Number(cell?.dataset.calendarSnap) || QUARTER;
                    const fraction = rect === undefined ? 0 : along === "x" ? (mark.left + mark.width / 2 - rect.left) / rect.width : (mark.top + mark.height / 2 - rect.top) / rect.height;
                    grab(item, chip || rect === undefined ? start : new Date(from + Math.floor(fraction * (to - from) / snap) * snap));
                }
                handle?.onKeyDown?.(event);
                refused?.onKeyDown(event);
            }
        }}>
        <EventBlockFace item={item} facts={facts} fits={fits} timeText={timeText} resourceText={resourceText} coord={coord} along={along} chip={chip} enabled={enabled} time={time} title={title} resource={resource} />
        {described.words}
    </div>;
}, sameEventBlock);
function EventEdge({ coord, edge, label, styles, along }: { coord: Required<CellCoord>; edge: "start" | "end"; label: string; styles: CalendarStyles; along: "x" | "y" }) {
    const handle = useDragEventEdge(coord, edge, <MoveGhost styles={styles} label={label} />, false, `${edge === "start" ? "Start" : "End"} of ${label}`);
    const slot = useSlotClass();
    return <button {...handle} type="button" className={slot(styles.resize)} data-edge={edge} data-along={along} aria-label={`Resize ${edge} of ${label}`}
        onClick={event => event.stopPropagation()} onPointerDown={event => { event.stopPropagation(); handle?.onPointerDown?.(event); }} />;
}

/**
 * A continuous cell uses the shared drop grammar and the Calendar's quarter-hour snap. A column of a paged kind's
 * Resources view says its place among the columns (`column`), which places it (#1424).
 */
function DropLane({ props, from, to, resource, along = "y", wholeDay = false, children, css, style, draw = true, elementRef, outside = false, unassigned = false, column }: {
    props: EventView; from: Date; to: Date; resource: CalendarItem["resource"]; along?: "x" | "y";
    wholeDay?: boolean; children: ReactNode; css: CalendarStyles[string] | undefined; style?: CSSProperties; draw?: boolean; elementRef?: RefObject<HTMLDivElement | null>; outside?: boolean; unassigned?: boolean;
    column?: number | undefined;
}) {
    const ref = useRef<HTMLDivElement>(null);
    const resolution = along === "y" || props.view.period === "day" ? "hour" : props.view.period === "week" ? "day" : "month";
    const scale = useMemo(() => timeScale({ window: { min: from, max: to }, resolution })!, [from, to, resolution]);
    const snap = scale.fineUnit ?? QUARTER;
    const [drawing, setDrawing] = useState<{ start: Date; end: Date }>();
    const [landing, setLanding] = useState<CalendarPlacement>();
    // Its preview's class, made as the lane is drawn, ahead of the drag that first shows it (see `useSlotClass`).
    const ghostClass = useSlotClass()(props.styles.ghost);
    const down = useRef<{ start: Date; x: number; y: number } | undefined>(undefined);
    // The span a draw stands at: what its release creates, whether or not the render that shows it has committed.
    const drawn = useRef<{ start: Date; end: Date } | undefined>(undefined);
    /** Lets go of a press on the lane and of what it drew. */
    const letGo = () => { down.current = undefined; drawn.current = undefined; setDrawing(undefined); };
    const coordinate = (x: number, y: number, payload?: DragPayload) => {
        const rect = ref.current?.getBoundingClientRect();
        const fraction = rect === undefined ? 0 : along === "x" ? (x - rect.left) / rect.width : (y - rect.top) / rect.height;
        const time = wholeDay ? props.drag.wholeDay(from, payload) : new Date(Math.max(from.getTime(), Math.min(to.getTime(), from.getTime() + Math.floor(fraction * (to.getTime() - from.getTime()) / snap) * snap)));
        const element = typeof document.elementFromPoint === "function" ? document.elementFromPoint(x, y)?.closest("[data-calendar-event]") : undefined;
        const coord = calendarCoord(props.drag.surface, wholeDay ? time : props.drag.adjust(time, payload), resource, element?.getAttribute("data-calendar-event") ?? undefined);
        return unassigned ? { ...coord, row: "unassigned" } : coord;
    };
    // What the drag layer says of the lane to a screen reader, in its words for a cell: its resource by its name — the
    // Unassigned row's, or none in a view of no resources — and the time the drag rests at, never their keys.
    const words = useDragMessages();
    const name = (coord: CellCoord): string => {
        const at = props.drag.readTime(coord.slot);
        const when = at === undefined ? "" : props.format.dateTime(at);
        if (unassigned) return words.cell({ row: props.value.vocabulary.unassigned, slot: when });
        if (resource.type === "none") return words.cell({ row: when, slot: "" });
        const own = resource.value;
        return words.cell({ row: props.rows.find(row => row.resource.type === "some" && sameResource(row.resource.value, own))?.label ?? own.key, slot: when });
    };
    const drop = useDropCell(props.drag.enabled ? calendarCoord(props.drag.surface, from, resource) : null, !props.drag.enabled,
        event => props.drag.run(event, true) === undefined, (x, y, payload) => coordinate(x, y, payload), {
            caption: props.drag.caption, name,
            onHover: (x, y, payload) => {
                const next = props.drag.preview(coordinate(x, y, payload), payload);
                setLanding(before => before !== undefined && next !== undefined && sameDate(before.start, next.start) && sameDate(before.end, next.end) ? before : next);
            },
            // A drag resting elsewhere, or let go or cancelled, leaves no preview behind: a lane rested on again shows
            // where the drop lands now, never first where it landed before (#1594).
            onLeave: () => setLanding(undefined),
            stopAxis: along,
            stops: () => {
                const rect = ref.current?.getBoundingClientRect();
                const count = Math.ceil((to.getTime() - from.getTime()) / snap);
                return rect === undefined ? [] : Array.from({ length: count }, (_, i) => (along === "x" ? rect.left : rect.top) + (i + 0.01) * (along === "x" ? rect.width : rect.height) / count);
            },
        });
    const attach = useCallback((element: HTMLDivElement | null) => { ref.current = element; if (elementRef !== undefined) elementRef.current = element; drop(element); }, [drop, elementRef]);
    const timeAt = (event: PointerEvent) => {
        const coord = coordinate(event.clientX, event.clientY);
        const offset = coord.slot;
        // The slot is produced here from an instant; the shared reader uses the same codec.
        const parsed = props.drag.readTime(offset); return parsed ?? from;
    };
    // A new event drawn on the lane, a surface of the shared pointer core (`useSurfaceGestures`): a press off an event
    // begins it, the pressing pointer's drag past 4px draws its span, and that pointer's release creates it — a
    // release with nothing drawn a click on the lane, which lets go of the selection. The draw is its pointer's: no
    // other pointer's move draws it and no other's lift creates it, and a second finger, the browser taking the
    // pointer back, the lane losing its capture and the window losing the page each let go of it, creating nothing.
    const drawGestures = useSurfaceGestures({
        press: event => { down.current = { start: timeAt(event), x: event.clientX, y: event.clientY }; },
        drag: event => {
            const pressed = down.current; if (pressed === undefined || Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < 4) return;
            const span = drawSpan(scale, scale.fracOf(pressed.start), scale.fracOf(timeAt(event)), true);
            drawn.current = span; setDrawing(span);
        },
        release: () => {
            const span = drawn.current;
            if (span !== undefined) props.drag.create(span.start, span.end, resource); else if (down.current !== undefined) props.clear();
            letGo();
        },
        drop: letGo,
    }, { accepts: event => (event.target as Element).closest("[data-calendar-event]") === null });
    return <Box ref={attach} css={css} style={style} data-calendar-cell="" data-calendar-column={column} data-outside={outside ? "" : undefined} data-calendar-from={from.getTime()} data-calendar-to={to.getTime()} data-calendar-snap={snap}
        onClick={event => { if (!(event.target as Element).closest("[data-calendar-event], button")) props.clear(); }}
        // Esc lets a draw under way go, the key going no further (#1398); with none, it goes on to the frame.
        onKeyDown={event => { if (event.key === "Escape" && (down.current !== undefined || drawing !== undefined)) { takeKey(event); letGo(); } }}
        {...(props.drag.enabled && draw && !wholeDay ? drawGestures : {})}>
        {children}
        {[{ span: drawing, ghost: false }, { span: landing, ghost: true }].map(({ span, ghost }, i) => {
            if (span === undefined) return null;
            const first = Math.max(from.getTime(), span.start.getTime());
            const last = Math.min(to.getTime(), span.end.getTime());
            return <div key={i} className={ghostClass} data-calendar-landing={ghost ? "" : undefined} data-calendar-draw={!ghost ? "" : undefined} data-along={along} data-whole-day={wholeDay ? "" : undefined}
                style={wholeDay ? undefined : along === "x"
                    ? { left: `${(first - from.getTime()) / (to.getTime() - from.getTime()) * 100}%`, width: `${(last - first) / (to.getTime() - from.getTime()) * 100}%` }
                    : { top: `${(first - from.getTime()) / (to.getTime() - from.getTime()) * 100}%`, height: `${(last - first) / (to.getTime() - from.getTime()) * 100}%` }}>
                {props.format.time(span.start)}–{props.format.time(span.end)}
            </div>;
        })}
    </Box>;
}

/**
 * A column of the time grid: a day's, a resource's, or a place of the paged resource kind (#1424) — its resource's
 * once its window is held, a placeholder until then — keyed by what it is.
 */
interface GridColumn {
    readonly day: Date;
    readonly row: CalendarRow | undefined;
    /** Its place in the paged kind's order, for one of its places. */
    readonly at: number | undefined;
    readonly key: string;
}

/**
 * A grid's columns, by their place: how many there are, and each as it draws — made as it is drawn, never every one of
 * them a render (#1424), so a paged kind of a million resources costs the grid what the columns around its view do.
 */
interface GridColumns {
    readonly count: number;
    readonly at: (i: number) => GridColumn;
}

/**
 * The time grid's columns over days: each day of the period.
 *
 * @param days - The period's days
 * @returns The columns
 */
function dayColumns(days: readonly Date[]): GridColumns {
    return { count: days.length, at: i => ({ day: days[i]!, row: undefined, at: undefined, key: String(days[i]!.getTime()) }) };
}

/**
 * The Resources view's columns (#1424): each resource the rail shows, the paged kind's places among them in the
 * kinds' order — before the first column of a kind after it, or the unassigned one — each made by its place.
 *
 * @param shownRows - The resources the rail shows, in the kinds' order, the unassigned one last
 * @param kinds - The resource kinds, in order
 * @param pages - What the frame holds of the paged kind; `undefined` with none
 * @param day - The view's day
 * @returns The columns
 */
function resourceColumns(shownRows: readonly CalendarRow[], kinds: CalendarValue["resources"], pages: CalendarPages | undefined, day: Date): GridColumns {
    const own = (row: CalendarRow): GridColumn => ({ day, row, at: undefined, key: `row:${row.key}` });
    if (pages === undefined) return { count: shownRows.length, at: i => own(shownRows[i]!) };
    const after = kinds.slice(kinds.findIndex(kind => kind.key === pages.kind) + 1).map(kind => kind.key);
    const found = shownRows.findIndex(row => row.resource.type === "none" || after.includes(row.resource.value.kind));
    const before = found < 0 ? shownRows.length : found;
    const places = pagedPlaces(pages);
    return {
        count: shownRows.length + places,
        at: i => i < before ? own(shownRows[i]!)
            : i < before + places ? { day, row: pagedRowAt(pages, i - before), at: i - before, key: `paged:${pages.result}:${i - before}` }
            : own(shownRows[i - places]!),
    };
}

/** The columns drawn either side of those in view, when the Resources view lays a paged kind out (#1424). */
const COLUMN_OVERSCAN = 6;
/** How long the Resources view's scroll rests before the paged places it shows are reported (#1398, CL6). */
const COLUMN_DWELL_MS = 100;

function TimeGrid(props: CalendarViewsProps) {
    const hour = calendarHour(props.value.settings.density);
    const height = hour * 24;
    const scroll = useRef<HTMLDivElement>(null);
    // Where the grid's view rests (#1398): the hour at its top — half past five the first time, then wherever it was left,
    // across a step, a layout or a remount, never back to half past five — saved as a scroll rests. Today brings the now
    // line into view, a third of the way down.
    const { onAnchor } = props;
    const topHour = useRef(props.anchor?.gridHour ?? OPENING_HOUR);
    const resting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const save = useRef(onAnchor);
    save.current = onAnchor;
    useLayoutEffect(() => { if (scroll.current !== null) scroll.current.scrollTop = topHour.current * hour; }, [hour]);
    // A scroll still resting as the grid goes — a layout switched, the Calendar unmounted — is saved then.
    useEffect(() => () => {
        if (resting.current === undefined) return;
        clearTimeout(resting.current);
        save.current?.({ gridHour: topHour.current });
    }, []);
    const keep = useCallback((el: HTMLElement) => {
        topHour.current = el.scrollTop / hour;
        if (resting.current !== undefined) clearTimeout(resting.current);
        resting.current = setTimeout(() => { resting.current = undefined; save.current?.({ gridHour: topHour.current }); }, ANCHOR_REST_MS);
    }, [hour]);
    const seenNow = useRef(props.nowRevision);
    useLayoutEffect(() => {
        const el = scroll.current;
        if (props.nowRevision === seenNow.current || el === null) return;
        seenNow.current = props.nowRevision;
        el.scrollTop = Math.max(0, (props.now.getUTCHours() + props.now.getUTCMinutes() / 60) * hour - el.clientHeight / 3);
        keep(el);
        // Today pressed is the trigger.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [props.nowRevision]);
    const resources = props.view.layout === "resources";
    // The columns: the days, or each resource the rail shows — a paged kind's places among them (#1424), drawn only around
    // what the view shows, its windows and its cells read around the places it shows once its scroll rests. Each column is
    // made as it is drawn, by its place: never every one a render.
    const { pages, demand, drawnRows } = props;
    const paged = resources ? pages : undefined;
    const pagedResult = paged?.result;
    const day = dayStart(props.view.date);
    const columns: GridColumns = resources ? resourceColumns(props.shownRows, props.value.resources, paged, day) : dayColumns(props.range.days);
    const gutter = useRef<HTMLDivElement>(null);
    const [drawnColumns, setDrawnColumns] = useState({ from: 0, to: COLUMN_OVERSCAN * 4 });
    const dwell = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => () => { if (dwell.current !== undefined) clearTimeout(dwell.current); }, []);
    // The columns the view shows, from its scroll: every column as wide as the others, beside the hour column.
    const shownColumns = (el: HTMLElement): { first: number; last: number } | undefined => {
        const aside = gutter.current?.getBoundingClientRect().width ?? 0;
        const track = (el.scrollWidth - aside) / Math.max(1, columns.count);
        if (!(track > 0) || columns.count === 0) return undefined;
        return { first: Math.max(0, Math.floor(el.scrollLeft / track)), last: Math.min(columns.count - 1, Math.floor((el.scrollLeft + el.clientWidth - aside - 1) / track)) };
    };
    // The paged places among the columns shown, reported once the scroll rests (CL6).
    const report = (shown: { first: number; last: number }) => {
        if (demand === undefined || pagedResult === undefined) return;
        let first: number | undefined;
        let last: number | undefined;
        for (let i = shown.first; i <= shown.last; i++) {
            const at = columns.at(i).at;
            if (at === undefined) continue;
            first ??= at;
            last = at;
        }
        if (first !== undefined && last !== undefined) demand.set({ first, last, result: pagedResult });
    };
    const follow = (el: HTMLElement, rested: boolean) => {
        if (paged === undefined) return;
        const shown = shownColumns(el);
        if (shown === undefined) return;
        setDrawnColumns(was => shown.first >= was.from + 2 && shown.last <= was.to - 2 ? was
            : { from: Math.max(0, shown.first - COLUMN_OVERSCAN), to: Math.min(columns.count - 1, shown.last + COLUMN_OVERSCAN) });
        if (dwell.current !== undefined) clearTimeout(dwell.current);
        if (rested) report(shown);
        else dwell.current = setTimeout(() => { dwell.current = undefined; report(shown); }, COLUMN_DWELL_MS);
    };
    // A new narrowing starts its places again, at the grid's start; a mount or new columns place what is drawn at once.
    useLayoutEffect(() => {
        const el = scroll.current;
        if (el === null || paged === undefined) return;
        follow(el, true);
        // The columns and their result are the trigger.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [paged === undefined, columns.count, pagedResult]);
    const seenResult = useRef(pagedResult);
    useLayoutEffect(() => {
        if (pagedResult === undefined) return;
        if (seenResult.current !== undefined && seenResult.current !== pagedResult && scroll.current !== null) scroll.current.scrollLeft = 0;
        seenResult.current = pagedResult;
    }, [pagedResult]);
    const span = paged === undefined ? { from: 0, to: columns.count - 1 } : { from: drawnColumns.from, to: Math.min(drawnColumns.to, columns.count - 1) };
    const drawn = Array.from({ length: Math.max(0, span.to - span.from + 1) }, (_, n) => ({ column: columns.at(span.from + n), i: span.from + n }));
    // A paged kind's window the view shows that could not be read: said once, at the grid's top-left (#1398, CL11).
    const failedAt = paged === undefined ? undefined : drawn.find(({ column }) => column.at !== undefined && pagedFailureAt(paged, column.at) !== undefined)?.column.at;
    const pagedFailure = paged === undefined || failedAt === undefined ? undefined : (() => {
        const w = Math.floor(failedAt / CALENDAR_PAGE_SIZE);
        const to = Math.min(paged.total ?? Infinity, (w + 1) * CALENDAR_PAGE_SIZE);
        return loadingLineText(pagedLoadingMessages.lineFailed({ noun: paged.group.toLocaleLowerCase(props.format.locale), from: props.format.number(w * CALENDAR_PAGE_SIZE + 1), to: props.format.number(to) }));
    })();
    const pagedCorner = useFailureCorner(scroll, pagedFailure !== undefined);
    // A paged kind's columns are each placed at its own offset among them (the recipe's, by its place): no grid line a column.
    const place = (i: number): CSSProperties | undefined => paged === undefined ? undefined : { "--calendar-column-at": i } as CSSProperties;
    const placed = (i: number): number | undefined => paged === undefined ? undefined : i;
    const failure = useFailureCorner(scroll, props.read.state === "failed");
    // A run's ghosts and the days it changed (#1409): drawn in their columns, the changed days' counts flashing.
    const ghosts = ghostsOf(props);
    const changedDays = changedDaysOf(props);
    // Whether the now line's chip shows in the hour column: today among the grid's days — the Resources view's one day.
    const today = resources ? columns.count > 0 && sameDay(day, props.now) : props.range.days.some(column => sameDay(column, props.now));
    return <><Box ref={scroll} css={props.styles.scroll} data-calendar-time-grid="" data-calendar-unread={props.read.state === "held" ? undefined : props.read.state}
        onScroll={event => { keep(event.currentTarget); follow(event.currentTarget, false); }}>
        <Box css={props.styles.timeGridContent} data-resources={resources ? "" : undefined} data-single={!resources && columns.count === 1 ? "" : undefined} style={{ "--calendar-columns": columns.count } as CSSProperties}>
            <Box css={props.styles.head} data-calendar-header="" data-resources={resources ? "" : undefined} data-paged={paged === undefined ? undefined : ""}><Box css={props.styles.timeGutter} />{drawn.map(({ column, i }) => column.row === undefined && column.at !== undefined
                // A paged kind's place whose window is not held (#1424): its name a placeholder — none where its read failed.
                ? <Box key={column.key} css={props.styles.columnHead} style={place(i)} data-calendar-column={placed(i)} data-calendar-unread-column={column.at}>
                    <Box css={props.styles.resourceHeading}>{pagedFailureAt(paged!, column.at) === undefined && <PlaceholderShape kind="label" index={column.at} />}</Box>
                </Box>
                : <chakra.button type="button" key={column.key} css={props.styles.columnHead} style={place(i)} data-calendar-column={placed(i)}
                data-today={sameDay(column.day, props.now) ? "" : undefined} onClick={() => !resources && props.setView({ ...props.view, period: "day", date: column.day.getTime() })}>
                {column.row === undefined ? <>
                    <Box css={props.styles.dayHeading} data-calendar-day-heading=""><Box as="span" css={props.styles.weekday}>{props.format.weekday(column.day)}</Box><Box as="span" css={props.styles.dayDate}>{column.day.getUTCDate()}</Box></Box>
                    <Box css={props.styles.columnMeta} data-calendar-day-count="" data-opn={changedDays.has(dayStart(column.day)) ? "" : undefined}>
                        <Counted props={props} index={i}>{dayCountWords(props, props.items.filter(item => inWindow(item, column.day, new Date(column.day.getTime() + DAY))).length)}</Counted>
                    </Box>
                </> : <>
                    <Box css={props.styles.resourceHeading} data-calendar-resource-title="">{column.row.icon !== undefined && <FontAwesomeIcon icon={["fas", column.row.icon as IconName]} />} {column.row.label}</Box>
                    <Box css={props.styles.columnMeta} data-calendar-booked="">{props.read.state === "held" && rowDrawn(column.row, pages?.kind, drawnRows)
                        ? bookedWords(props, column.row, row => booked(props.items, row, column.day, new Date(column.day.getTime() + DAY)))
                        : <Box as="span" css={props.styles.unreadMeta}>{column.row.meta}<Counted props={props} index={i}>{props.read.state === "held" ? <PlaceholderShape kind="aggregate" index={i} /> : null}</Counted></Box>}</Box>
                </>}
            </chakra.button>)}</Box>
            <Box css={props.styles.columns} style={{ height }} data-paged={paged === undefined ? undefined : ""}>
                <Box ref={gutter} css={props.styles.timeGutter} data-calendar-gutter="">{today && <NowChip styles={props.styles} at={(props.now.getUTCHours() + props.now.getUTCMinutes() / 60) / 24} along="y">{props.format.time(props.now)}</NowChip>}{HOURS.slice(1).map(h => <Box key={h} css={props.styles.timeLabel} style={{ top: h * hour }}>{String(h).padStart(2, "0")}:00</Box>)}</Box>
                {drawn.map(({ column, i }) => {
                    const from = column.day; const to = new Date(from.getTime() + DAY);
                    // A paged kind's place whose window is not held (#1424): its column washed until it lands — blank where its
                    // window's read failed, which the box at the grid's top-left says.
                    if (column.row === undefined && column.at !== undefined) {
                        return <Box key={column.key} css={props.styles.column} style={{ height, ...place(i) }} data-calendar-column={placed(i)} data-calendar-unread-column={column.at}>
                            {pagedFailureAt(paged!, column.at) === undefined && <LoadingWash />}
                        </Box>;
                    }
                    const row = column.row;
                    const items = props.items.filter(item => inWindow(item, from, to) && (row === undefined || onResource(item, row)));
                    const spans = items.map(item => {
                        const s = itemStart(item);
                        const e = itemEnd(item);
                        return { start: Math.max(from.getTime(), s !== undefined ? s.getTime() : 0), end: Math.min(to.getTime(), e !== undefined ? e.getTime() : 0) };
                    });
                    const lanes = packLanes(spans);
                    // A resource's column of a kind past the cap: its shading in place of those events (#1424).
                    const ref = row?.resource;
                    const shades = ref?.type === "some" ? props.shading?.get(ref.value.kind)?.get(ref.value.key) : undefined;
                    return <DropLane key={column.key} props={props} from={from} to={to} resource={row?.resource ?? none} unassigned={row?.resource.type === "none"} css={props.styles.column} style={{ height, ...place(i) }}
                        column={placed(i)}>
                        {/* A period not read yet: the column washed, under its hour rules, shading and now line (#1398) — and a paged
                            kind's resource whose cells have not landed (#1424). */}
                        {(pendingOf(props.read) || (props.read.state === "held" && row !== undefined && !rowDrawn(row, pages?.kind, drawnRows))) && <LoadingWash />}
                        {shades !== undefined && props.bucket !== undefined && props.read.state === "held"
                            && <ShadeMarks shades={shades} bucket={props.bucket} from={from.getTime()} to={to.getTime()} along="y" styles={props.styles} format={props.format} />}
                        {shadeBands({ min: from, max: to }, { hours: { from: Number(props.value.settings.hours.from), to: Number(props.value.settings.hours.to) } }).map((band, i) => <Box key={i} css={props.styles.shade} data-along="y" style={{ top: `${band.start * 100}%`, height: `${band.width * 100}%` }} />)}
                        {HOURS.map(h => <Fragment key={h}><Box css={props.styles.hour} style={{ top: h * hour }} />{hour >= 48 && <Box css={props.styles.hour} data-half="" style={{ top: (h + 0.5) * hour }} />}</Fragment>)}
                        {items.map((item, i) => <EventBlock key={keyOf(item)} item={item} facts={eventFacts(props, item, { from, to })} geometry={{ top: (spans[i]!.start - from.getTime()) / DAY * height, height: (spans[i]!.end - spans[i]!.start) / DAY * height,
                            left: `calc(${lanes[i]!.lane / lanes[i]!.lanes * 100}% + 2px)`, width: `calc(${lanes[i]!.span / lanes[i]!.lanes * 100}% - 4px)` }} />)}
                        {ghosts.filter(ghost => inWindow(ghost.item, from, to) && (column.row === undefined || onResource(ghost.item, column.row))).map(ghost => {
                            const gsDate = itemStart(ghost.item);
                            const geDate = itemEnd(ghost.item);
                            const gs = Math.max(from.getTime(), gsDate !== undefined ? gsDate.getTime() : 0);
                            const ge = Math.min(to.getTime(), geDate !== undefined ? geDate.getTime() : gs);
                            return <GhostBlock key={`ghost:${eventKey(ghost.item)}`} ghost={ghost} props={props} geometry={{ top: (gs - from.getTime()) / DAY * height, height: Math.max(16, (ge - gs) / DAY * height), left: "2px", width: "calc(100% - 4px)" }} />;
                        })}
                        {sameDay(from, props.now) && <NowLine styles={props.styles} at={(props.now.getTime() - from.getTime()) / DAY} along="y" dot data-calendar-now="" />}
                    </DropLane>;
                })}
            </Box>
        </Box>
    </Box><FailureBox props={props} at={failure} />
    {pagedFailure !== undefined && pagedCorner !== undefined && <LoadingFailedBox message={pagedFailure} retry={{ onRetry: paged!.retry }} at={pagedCorner} />}</>;
}

function MonthDay({ props, day }: { props: CalendarViewsProps; day: Date }) {
    const ref = useRef<HTMLDivElement>(null);
    const [limit, setLimit] = useState(3);
    const next = new Date(day.getTime() + DAY);
    // The events starting on the day, and the ghosts of those that did: the day's half-open window, the shared test.
    const items = chronological(props.items.filter(item => { const s = itemStart(item); return s !== undefined && meetsWindow(s, undefined, day, next); }));
    const ghosts = ghostsOf(props).filter(ghost => { const s = itemStart(ghost.item); return s !== undefined && meetsWindow(s, undefined, day, next); });
    useLayoutEffect(() => {
        const element = ref.current; if (element === null) return;
        const measure = () => {
            const available = element.clientHeight - 12 - 28;
            const all = Math.max(0, Math.floor(available / 25));
            setLimit(items.length <= all ? all : Math.max(0, Math.floor((available - 28) / 25)));
        };
        measure(); const observer = new ResizeObserver(measure); observer.observe(element); return () => observer.disconnect();
    }, [items.length]);
    return <DropLane props={props} from={day} to={next} resource={none} wholeDay css={props.styles.monthDay} elementRef={ref} outside={day.getUTCMonth() !== new Date(props.view.date).getUTCMonth()}>
        <chakra.button type="button" css={props.styles.dayNumber} data-calendar-day-number="" data-today={sameDay(day, props.now) ? "" : undefined} onClick={() => props.setView({ ...props.view, period: "day", date: day.getTime() })}>{day.getUTCDate() === 1 ? props.format.monthDay(day) : day.getUTCDate()}{sameDay(day, props.now) && " · TODAY"}</chakra.button>
        {/* A period not read yet: the cell washed below its date, and no "+N more" (#1398). */}
        {pendingOf(props.read) && <Box css={props.styles.monthWash}><LoadingWash /></Box>}
        {items.slice(0, limit).map(item => <EventBlock key={keyOf(item)} item={item} facts={eventFacts(props, item, undefined)} chip />)}
        {ghosts.map(ghost => <GhostBlock key={`ghost:${eventKey(ghost.item)}`} ghost={ghost} props={props} chip />)}
        {items.length > limit && <chakra.button type="button" css={props.styles.more} onClick={() => props.setView({ ...props.view, period: "day", date: day.getTime() })}>+{items.length - limit} more</chakra.button>}
    </DropLane>;
}
function MonthGrid(props: CalendarViewsProps) {
    const columns = props.value.settings.weekends ? 7 : 5;
    const scroll = useRef<HTMLDivElement>(null);
    const failure = useFailureCorner(scroll, props.read.state === "failed");
    return <><Box ref={scroll} css={props.styles.scroll} data-calendar-month-grid="" data-calendar-unread={props.read.state === "held" ? undefined : props.read.state}
        style={{ "--calendar-month-columns": columns, "--calendar-month-rows": props.range.days.length / columns } as CSSProperties}>
        <Box css={props.styles.head} data-calendar-header="" data-month="">{props.range.days.slice(0, columns).map(day => <Box key={day.getTime()} css={props.styles.columnHead}><Box css={props.styles.weekday}>{props.format.weekday(day)}</Box></Box>)}</Box>
        <Box css={props.styles.month}>
            {props.range.days.map(day => <MonthDay key={day.getTime()} props={props} day={day} />)}
        </Box>
    </Box><FailureBox props={props} at={failure} /></>;
}

/**
 * A line of the timeline: a group's band, a resource's row, a resource of the paged resource kind whose window is held
 * (#1424) — keyed by its place, the key a run gives the place before its window lands — or a run of the kind's places
 * not read yet, or of a window whose read failed: one line however many places, keyed by the places it stands for.
 */
type TimelineLine = { kind: "group"; key: string; group: string; count: number } | { kind: "row"; key: string; row: CalendarRow; r: number }
    | { kind: "paged"; key: string; at: number; r: number } | { kind: "run"; key: string; from: number; to: number; failed: boolean };

/**
 * A place of the paged kind's key among the timeline's lines: its row's once its window is held, and what the view
 * resting in a run on it keeps (`useRowAnchor`'s runs).
 *
 * @param result - The result its places are of
 * @param at - The place
 * @returns Its key
 */
function placeKey(result: number | undefined, at: number): string {
    return `paged:${result}:${at}`;
}

/**
 * The place a key of {@link placeKey} names, under the result its places are of.
 *
 * @param key - The key
 * @param result - The result read now
 * @returns The place; `undefined` for a key that names none of this result's
 */
function placeOfKey(key: string, result: number | undefined): number | undefined {
    const prefix = `paged:${result}:`;
    if (result === undefined || !key.startsWith(prefix)) return undefined;
    const at = Number(key.slice(prefix.length));
    return Number.isSafeInteger(at) && at >= 0 ? at : undefined;
}
/**
 * A resource row's events laid out once a read (#1398, CL9): the events, their spans, their lanes, the plot's least
 * height and where each lane's bars stand in it (`timelineLanes`), and its booked hours over the period, its events summed
 * once, as they are first said.
 */
interface TimelineLayout {
    readonly items: readonly CalendarItem[];
    readonly spans: readonly { readonly start: number; readonly end: number }[];
    readonly lanes: ReturnType<typeof packLanes>;
    /** The plot's least height, and each lane's bars' place in it: their block in its middle. */
    readonly geometry: TimelineLanes;
    readonly hours: () => number;
}
/** What a timeline row reads, the same object while what the rows draw holds (CL9). */
interface TimelineContext {
    readonly view: EventView;
    readonly read: PeriodRead;
    readonly duration: number;
    /** The plot's width, px: the period's days at the day's width (`timelineDayWidth`). */
    readonly plotWidth: number;
    readonly now: Date;
    readonly shades: ReturnType<typeof shadeBands>;
    readonly lines: readonly TimelineLine[];
    /** What its figures leave out (#1424): the kinds past the cap, which a resource's booked hours do not count. */
    readonly uncounted: CalendarUncounted;
    /** The resources' shading in place of the events of a kind past the cap (#1424), by kind and resource. */
    readonly shading: ScheduleCellShading | undefined;
    /** The periods the shading is cut into: the timeline's by its period. */
    readonly bucket: CalendarBucket | undefined;
    /** The paged resource kind's slot (#1424), when one pages. */
    readonly pagedKind: string | undefined;
    /** Its resources whose cells the reader holds: any other's row draws the wash under what it holds. */
    readonly drawnRows: ReadonlySet<string> | undefined;
    /** Each event's facts, made once while what they read holds: a row drawn again makes none again. */
    readonly facts: (item: CalendarItem) => EventFacts;
}
/**
 * The timeline's events' facts, each made once while what they read holds (#1398, CL9): a row drawn again — its group
 * folded and opened, a row of the paged kind mounted again — makes none of them again.
 *
 * @param view - What the events read of the views
 * @returns Each event's facts, in the timeline's period
 */
function timelineFacts(view: EventView): (item: CalendarItem) => EventFacts {
    const made = new WeakMap<CalendarItem, EventFacts>();
    return item => {
        let facts = made.get(item);
        if (facts === undefined) {
            facts = eventFacts(view, item, view.range);
            made.set(item, facts);
        }
        return facts;
    };
}
/** A resource row's key among the events: the resource's, or none's — the unassigned row. */
function rowResource(row: CalendarRow): string { return row.resource.type === "some" ? resourceKey(row.resource.value) : ""; }
/**
 * The resource row a failed period says so in (#1398, CL11): the first at or below the line at the top of the view,
 * else the last above it — a resource's row, never a group's band or a run of places not read, which hold no events.
 *
 * @param lines - The timeline's lines
 * @param top - The line at the top of the view; `undefined` before they are placed
 * @returns The line's index; `undefined` with no resource row
 */
function firstRowInView(lines: readonly TimelineLine[], top: number | undefined): number | undefined {
    const from = Math.max(0, top ?? 0);
    const isRow = (line: TimelineLine) => line.kind === "row" || line.kind === "paged";
    for (let i = from; i < lines.length; i++) if (isRow(lines[i]!)) return i;
    for (let i = Math.min(from, lines.length) - 1; i >= 0; i--) if (isRow(lines[i]!)) return i;
    return undefined;
}
/** What a resource row's plot is drawn from. */
interface TimelinePlotProps {
    readonly ctx: TimelineContext;
    readonly row: CalendarRow;
    readonly layout: TimelineLayout;
    readonly index: number;
}
/** What a resource's row is drawn from: its plot's, what measures it and its place among the resources. */
interface TimelineRowProps extends TimelinePlotProps {
    readonly r: number;
    readonly measure: (el: HTMLElement | null) => void;
}
/** A resource's shading in place of the events of a kind past the cap (#1424), if it has one. */
function shadesOfRow(ctx: TimelineContext, row: CalendarRow): readonly ScheduleCellShade[] | undefined {
    return row.resource.type === "some" ? ctx.shading?.get(row.resource.value.kind)?.get(row.resource.value.key) : undefined;
}
/** Whether a row's events are laid out alike: the same events, as East compares them, at the same places in its plot. */
function sameLayout(a: TimelineLayout, b: TimelineLayout): boolean {
    return a === b || (a.geometry.height === b.geometry.height && a.geometry.bar === b.geometry.bar && a.items.length === b.items.length && a.items.every((item, i) => {
        const other = b.items[i]!, was = a.spans[i]!, now = b.spans[i]!;
        return (Object.is(item, other) || itemEqual(item, other)) && was.start === now.start && was.end === now.end && a.lanes[i]!.lane === b.lanes[i]!.lane;
    }));
}
/**
 * Whether a resource's plot draws as it did (#1594): what it reads of the views and the period, its own events laid out
 * alike and each drawn from the same facts — so a drop draws the row it lands on again, and no other, whatever else the
 * views' objects moved. The drag it hands its lane is the same object throughout, answering from the verdicts of now.
 */
function sameTimelinePlot(a: TimelinePlotProps, b: TimelinePlotProps): boolean {
    const before = a.ctx, after = b.ctx, drew = before.view, draws = after.view;
    return Object.is(a.row, b.row) && sameLayout(a.layout, b.layout)
        && before.read.state === after.read.state && (after.read.state !== "failed" || (Object.is(before.read, after.read) && a.index === b.index && Object.is(before.lines, after.lines)))
        && before.duration === after.duration && before.plotWidth === after.plotWidth && Object.is(before.now, after.now) && Object.is(before.shades, after.shades)
        && before.bucket === after.bucket && before.pagedKind === after.pagedKind
        && rowDrawn(a.row, before.pagedKind, before.drawnRows) === rowDrawn(b.row, after.pagedKind, after.drawnRows)
        && Object.is(shadesOfRow(before, a.row), shadesOfRow(after, b.row))
        && Object.is(drew.styles, draws.styles) && Object.is(drew.range, draws.range) && drew.view.period === draws.view.period && Object.is(drew.format, draws.format)
        && Object.is(drew.value, draws.value) && Object.is(drew.rows, draws.rows) && Object.is(drew.drag, draws.drag) && Object.is(drew.clear, draws.clear)
        && Object.is(drew.optimised, draws.optimised) && drew.lit === draws.lit && (draws.optimised === undefined || draws.lit !== true || Object.is(drew.editing, draws.editing))
        && a.layout.items.every((item, i) => sameFields(before.facts(item), after.facts(b.layout.items[i]!)));
}
/** Whether a resource's row draws as it did: its plot, and what its head says beside it. */
function sameTimelineRow(a: TimelineRowProps, b: TimelineRowProps): boolean {
    return a.r === b.r && Object.is(a.measure, b.measure) && Object.is(a.ctx.uncounted, b.ctx.uncounted) && sameTimelinePlot(a, b);
}
/**
 * A resource's booked hours over the period, its events summed once a read (CL9); while the period is read, or a paged
 * kind's resource whose cells have not landed (#1424), its meta and a placeholder, never 0.
 */
function TimelineRowMeta({ ctx, row, layout, r }: { ctx: TimelineContext; row: CalendarRow; layout: TimelineLayout; r: number }) {
    const { styles, format } = ctx.view;
    if (ctx.read.state !== "held" || !rowDrawn(row, ctx.pagedKind, ctx.drawnRows)) {
        return <Box css={styles.columnMeta} data-calendar-booked=""><Box as="span" css={styles.unreadMeta}>{row.meta}{ctx.read.state !== "failed" && <PlaceholderShape kind="aggregate" index={r} />}</Box></Box>;
    }
    return <Box css={styles.columnMeta} data-calendar-booked="">{bookedWords({ uncounted: ctx.uncounted, format }, row, layout.hours)}</Box>;
}
/**
 * A row's plot's shading — its weekends, or at Day its hours off — drawn once while its bands and the styles hold, plain
 * elements of the shade slot's class (#1398, CL9): a plot drawn again as its events move draws none of it again.
 */
const PlotShading = memo(function PlotShading({ shades, styles }: { shades: ReturnType<typeof shadeBands>; styles: CalendarStyles }) {
    const shade = useSlotClass()(styles.shade);
    return <>{shades.map((band, i) => <div key={i} className={shade} data-along="x" style={{ left: `${band.start * 100}%`, width: `${band.width * 100}%` }} />)}</>;
});
/**
 * A resource row's plot: its events in the period — every one of them, as the Roster's week draws its duties (ruled 9 Nov
 * 2026) — a skeleton bar across it while the period is read (#1764), its shading and its now line; and, the first row in view of a failed period,
 * the failure, which it reads itself (#1398, CL9, CL11). Drawn again only as its events move, never by a scroll, and each
 * event only as what it shows moves (`sameTimelinePlot`). It fills its row, as tall as its lanes or its head makes it, and
 * its lanes' bars — and a shade bar, a lane's bars' height (`--calendar-bar`) — are a block in its middle (`timelineLanes`).
 */
const TimelinePlot = memo(function TimelinePlot({ ctx, row, layout, index }: TimelinePlotProps) {
    const { view, read, duration, plotWidth, now, shades, lines, bucket, facts } = ctx;
    const { styles, range } = view;
    const { geometry } = layout;
    const from = range.from.getTime(), to = range.to.getTime();
    const says = useRowsTop(top => read.state === "failed" && index === firstRowInView(lines, top));
    // A resource's row of a kind past the cap: its shading in place of those events (#1424).
    const rowShades = shadesOfRow(ctx, row);
    return <DropLane props={view} from={range.from} to={range.to} resource={row.resource} unassigned={row.resource.type === "none"} along="x" css={styles.rowPlot}
        style={{ minHeight: geometry.height, "--calendar-bar": `${geometry.bar}px` } as CSSProperties} draw={view.view.period !== "month"}>
        {/* A period not read yet, or a paged kind's resource whose cells have not landed (#1424): a skeleton bar across the
            row's plot, under what it holds, its shading and its now line (#1398, #1764) — one bar through both, so the period
            landing before the row's cells keeps the bar shown, never draws another that waits out its delay again. */}
        {(read.state === "pending" || (read.state === "held" && !rowDrawn(row, ctx.pagedKind, ctx.drawnRows))) && <LoadingRowBar />}
        {read.state === "held" && rowShades !== undefined && bucket !== undefined
            && <ShadeMarks shades={rowShades} bucket={bucket} from={range.from.getTime()} to={range.to.getTime()} along="x" styles={styles} format={view.format} />}
        {read.state === "failed" && says && <Box css={styles.readLine} data-calendar-read-line="">
            <LoadingFailedLine message={read.message} retry={{ onRetry: read.retry }} /></Box>}
        <PlotShading shades={shades} styles={styles} />
        {layout.items.map((item, i) => {
            const at = layout.spans[i]!;
            // Out of the period, by the period's own rule — over the plot's spans, a month's rounded to whole days: arithmetic on
            // the plot's numbers, never an ordering of East DateTimes (#1650).
            if (!(at.start < to && (at.end > from || at.start >= from))) return null;
            // Clipped to the period.
            const first = Math.max(from, at.start), last = Math.min(to, at.end);
            return <EventBlock key={keyOf(item)} item={item} facts={facts(item)} along="x" geometry={{ top: geometry.top(layout.lanes[i]!.lane), height: geometry.bar,
                left: `${(first - from) / duration * 100}%`, width: `${(last - first) / duration * 100}%` }}
                size={{ width: (last - first) / duration * plotWidth, height: geometry.bar }} />;
        })}
        {ghostsOf({ ...view, items: layout.items }).filter(ghost => onResource(ghost.item, row)).map(ghost => {
            const gsDate = itemStart(ghost.item);
            const geDate = itemEnd(ghost.item);
            const gs = gsDate !== undefined ? gsDate.getTime() : range.from.getTime();
            const ge = geDate !== undefined ? geDate.getTime() : gs;
            return <GhostBlock key={`ghost:${eventKey(ghost.item)}`} ghost={ghost} props={view} along="x" geometry={{ top: geometry.top(0), height: geometry.bar,
                left: `${Math.max(0, gs - range.from.getTime()) / duration * 100}%`, width: `${Math.max(0, Math.min(range.to.getTime(), ge) - Math.max(range.from.getTime(), gs)) / duration * 100}%` }} />;
        })}
        {meetsWindow(now, undefined, range.from, range.to) && <NowLine styles={styles} at={(now.getTime() - range.from.getTime()) / duration} data-calendar-now="" />}
    </DropLane>;
}, sameTimelinePlot);
/** A resource's row: its head, its booked hours and its plot — drawn again only as what it shows moves (CL9, `sameTimelineRow`). */
const TimelineRow = memo(function TimelineRow({ ctx, row, layout, index, r, measure }: TimelineRowProps) {
    timelineRowRenderProbe?.(row.key);
    const { styles } = ctx.view;
    return <Box ref={measure} css={styles.timelineRow} data-calendar-resource-row={row.key} data-calendar-row-group={row.group}>
        <Box css={styles.rowHead} data-calendar-row-head=""><Box css={styles.rowTitle} data-calendar-resource-title="">{row.label}</Box><TimelineRowMeta ctx={ctx} row={row} layout={layout} r={r} /></Box>
        <TimelinePlot ctx={ctx} row={row} layout={layout} index={index} />
    </Box>;
}, sameTimelineRow);
/** A recipe slot's styles, as the shared run merges them over its own. */
const slotOf = (styles: CalendarStyles, name: string): SystemStyleObject | undefined => styles[name] as SystemStyleObject | undefined;
/** A run's rows' tracks: the resource column, as wide as its cell's recipe makes it, then the plot. */
const RUN_COLUMNS = "auto minmax(0, 1fr)";

/**
 * A run of the paged resource kind's places not read yet (#1424), or of a window whose read failed: the shared unloaded
 * run (`UnloadedRun`), as the Plan's and the Sheet's rows not read are — one item of the timeline however many places, as
 * tall as their rows at their pitch, drawing a row only where it meets the view: its name a placeholder in the sticky
 * resource column and a skeleton bar across its plot (#1764). A failed window says so once, in its first row in view, with Retry (#1398, CL11).
 */
const TimelineRun = memo(function TimelineRun({ styles, from, to, pitch, failure, retryName, retry }: {
    styles: CalendarStyles; from: number; to: number; pitch: number; failure: string | undefined; retryName: string | undefined; retry: (() => void) | undefined;
}) {
    const cells = useMemo((): RunCell[] => [{ kind: "label", css: slotOf(styles, "runHead") }, { kind: "rowBar", css: slotOf(styles, "runPlot") }], [styles]);
    const failed = useMemo((): RunFailure | undefined => failure === undefined || retry === undefined ? undefined
        : { message: failure, retry: { onRetry: retry, name: retryName }, from: 1 }, [failure, retry, retryName]);
    return <Box data-calendar-run={`${from}-${to}`} data-calendar-run-failed={failed === undefined ? undefined : ""}>
        <UnloadedRun height={(to - from + 1) * pitch} pitch={pitch} columns={RUN_COLUMNS} cells={cells} first={from} rowCss={slotOf(styles, "runRow")} failed={failed} />
    </Box>;
});
/** The estimate of a group's band before one has mounted: the shared band's height. */
const BAND_FLOOR = 38;
/**
 * Every timeline line may anchor the view: none is a placeholder whose edge moves as rows land beside it — a run a window
 * lands in is another line, keyed by the places it then stands for, and the view rests in a run on the place there.
 */
const ANCHOR_EVERY_LINE = () => true;

/**
 * The timeline (#1398, CL9; ruled 9 Nov 2026): its resources' rows virtualised in their groups — only those in view
 * mounted, each drawn again only as what it shows moves — and on each its events in the period, every one, so a scroll
 * draws none of them again. It draws its period and scrolls only within it (`timeline.ts`), a day at least the period's
 * own width and wider where the view leaves room, so a period narrower than the view fills it. Its view opens the period
 * on the working hours at Day and on the view's date at Week and Month, as it mounts and as its period changes; keeps
 * where it is along the period across a step, a date picked and a resize; and brings the now line a third of the way
 * across as Today is pressed.
 */
function Timeline(props: CalendarViewsProps) {
    const { collapsed, toggle } = useGroupCollapse(props.drag.surface);
    const { styles, range, view } = props;
    const laneHeight = props.value.settings.density.type === "compact" ? 26 : props.value.settings.density.type === "spacious" ? 40 : 32;
    const scroll = useRef<HTMLDivElement | null>(null);
    // The view's width as the browser lays it out, heard as it changes: a day takes the view beside the resource column
    // where that is wider than the period's own (`timelineDayWidth`).
    const [viewWidth, setViewWidth] = useState(0);
    const pixelsPerDay = timelineDayWidth(range, view.period, viewWidth);
    const duration = range.to.getTime() - range.from.getTime();
    const width = timelineDays(range) * pixelsPerDay;
    // What the rows and the ruler take at least: the period's days at their own width, the view stretching them further
    // where it is wider — one of a few widths, never one a resize makes (a style prop's class each).
    const leastWidth = timelineDays(range) * timelinePixels(view.period);
    // Each resource's events, the read's events indexed by resource once — never a search of every event a row.
    const byResource = useMemo(() => {
        const by = new Map<string, CalendarItem[]>();
        for (const item of props.items) {
            const key = item.resource.type === "some" ? resourceKey(item.resource.value) : "";
            const theirs = by.get(key);
            if (theirs === undefined) by.set(key, [item]);
            else theirs.push(item);
        }
        return by;
    }, [props.items]);
    // The paged resource kind (#1424): its places, its rows a window at a time, and the result its places are of.
    const { pages, demand } = props;
    const places = pages === undefined ? 0 : pagedPlaces(pages);
    const pagedKey = pages?.kind;
    const pagedGroup = pages?.group;
    const pagesResult = pages?.result;
    const pagedWindows = pages?.windows;
    const pagedFailed = pages?.failed;
    const pagedRows = useMemo(() => pagedWindows === undefined ? [] : [...pagedWindows.values()].flat(), [pagedWindows]);
    // Each kind of line's estimate, from the first of it to mount: a band's own height, a row's its plot's or its head's.
    const [rowFloor, setRowFloor] = useState(0);
    const [bandFloor, setBandFloor] = useState(BAND_FLOOR);
    // A place not read yet's pitch: a row of one lane — or as tall as a row's head, if that is taller — and its rule. A run
    // of places is as tall as its places at it.
    const oneLane = timelineLanes(1, laneHeight).height;
    const pitch = Math.max(oneLane, rowFloor) + 1;
    // Each row's events laid out once a read: their spans, their lanes and the plot's height — however its events fall —
    // and its booked hours over the period, summed as they are first said.
    const periodFrom = range.from, periodTo = range.to;
    const layouts = useMemo(() => new Map([...props.shownRows, ...pagedRows].map(row => {
        const items = byResource.get(rowResource(row)) ?? [];
        const spans = items.map(item => {
            const s = itemStart(item);
            const e = itemEnd(item);
            const start = s !== undefined ? s.getTime() : 0;
            const end = e !== undefined ? e.getTime() : 0;
            return view.period === "month" ? { start: Math.floor(start / DAY) * DAY, end: Math.ceil(end / DAY) * DAY } : { start, end };
        });
        // A period not read yet: one lane a row, which grows below the row in view as its events land.
        const lanes = packLanes(spans);
        let hours: number | undefined;
        const layout: TimelineLayout = { items, spans, lanes, geometry: timelineLanes(lanes.reduce((n, lane) => Math.max(n, lane.lanes), 1), laneHeight),
            hours: () => (hours ??= booked(items, row, periodFrom, periodTo)) };
        return [row.key, layout] as const;
    })), [props.shownRows, pagedRows, byResource, view.period, laneHeight, periodFrom, periodTo]);
    // The lines: each group's band, and its rows unless it is folded — the paged kind's, among the groups in the kinds'
    // order (#1424), the stretches of its places: a row each of the windows held, keyed by its place under the result its
    // places are of, and a run each of the places between not read yet or of a window that failed, keyed by the places it
    // stands for — never a line a place.
    const { resources } = props.value;
    const lines = useMemo((): TimelineLine[] => {
        const groups = [...new Set(props.shownRows.map(row => row.group))];
        if (pagedGroup !== undefined) {
            const after = resources.slice(resources.findIndex(kind => kind.key === pagedKey) + 1).map(kind => kind.name);
            const at = groups.findIndex(group => group === "" || after.includes(group));
            groups.splice(at < 0 ? groups.length : at, 0, pagedGroup);
        }
        let r = 0;
        return groups.flatMap((group): TimelineLine[] => {
            if (group === pagedGroup) {
                const band: TimelineLine = { kind: "group", key: `group:${group}`, group, count: places };
                if (collapsed.includes(group) || pagedWindows === undefined || pagedFailed === undefined) return [band];
                const base = r;
                r += places;
                return [band, ...pagedSegments({ windows: pagedWindows, failed: pagedFailed }, places).flatMap((segment): TimelineLine[] => segment.kind === "held"
                    ? segment.rows.map((_, i): TimelineLine => ({ kind: "paged", key: placeKey(pagesResult, segment.from + i), at: segment.from + i, r: base + segment.from + i }))
                    : [{ kind: "run", key: `${segment.kind === "failed" ? "failed" : "run"}:${pagesResult}:${segment.from}-${segment.to}@${pitch}`,
                        from: segment.from, to: segment.to, failed: segment.kind === "failed" }])];
            }
            const rows = props.shownRows.filter(row => row.group === group);
            return [{ kind: "group" as const, key: `group:${group}`, group, count: rows.length },
                ...(collapsed.includes(group) ? [] : rows.map(row => ({ kind: "row" as const, key: `row:${row.key}`, row, r: r++ })))];
        });
    }, [props.shownRows, collapsed, resources, pagedKey, pagedGroup, places, pagesResult, pagedWindows, pagedFailed, pitch]);
    const shades = useMemo(() => shadeBands({ min: range.from, max: range.to }, { hours: view.period === "day" ? { from: Number(props.value.settings.hours.from), to: Number(props.value.settings.hours.to) } : undefined }),
        [range.from, range.to, view.period, props.value.settings.hours]);
    // What an event and a cell read, held while it holds.
    const { drag, selected, overlaps, commands, value, format, rows, select, clear, reveal, onRevealed, onOpen, optimised, lit, editing, bounded, grips, look } = props;
    const eventView = useMemo((): EventView => ({ styles, drag, selected, overlaps, commands, range, view, value, format, rows, select, clear, reveal, onRevealed, onOpen,
        optimised, lit, editing, bounded, grips, look }),
    [styles, drag, selected, overlaps, commands, range, view, value, format, rows, select, clear, reveal, onRevealed, onOpen, optimised, lit, editing, bounded, grips, look]);
    // Each event's facts, made once while what they read holds: a row drawn again makes none again (CL9).
    const facts = useMemo(() => timelineFacts(eventView), [eventView]);
    const uncounted = props.uncounted ?? NOTHING_UNCOUNTED;
    const ctx = useMemo((): TimelineContext => ({ view: eventView, read: props.read, duration, plotWidth: width,
        now: props.now, shades, lines, uncounted, shading: props.shading, bucket: props.bucket, pagedKind: pagedKey, drawnRows: props.drawnRows, facts }),
    [eventView, props.read, duration, width, props.now, shades, lines, uncounted, props.shading, props.bucket, pagedKey, props.drawnRows, facts]);
    // Where the view starts, published as it scrolls to the ruler's bands alone (CL9): the caption of the period it starts
    // in sticks beside the resource column, and only that one and its neighbours are sticky. Nothing else hears a scroll.
    const [viewStart] = useState(createViewStart);
    const publish = () => {
        const element = scroll.current;
        if (element === null || element.clientWidth <= 0) return;
        viewStart.set(timelineVisible(range, element.scrollLeft, element.clientWidth, timelineDayWidth(range, view.period, element.clientWidth)).from.getTime());
    };
    // Where the view opens its period (ruled 9 Nov 2026): as the timeline mounts — a layout switched to it, a remount — and
    // as its period changes, on the working hours at Day and on the view's date at Week and Month (`timelineOpensAt`),
    // once the view is laid out. A step, a date picked and a resize place nothing: the view keeps where it is along the
    // period, as the Roster's does, the browser holding it within a shorter period.
    const opened = useRef<CalendarView["period"] | undefined>(undefined);
    const hours = props.value.settings.hours;
    const open = () => {
        const element = scroll.current;
        if (element === null || element.clientWidth <= 0 || opened.current === view.period) return;
        opened.current = view.period;
        const at = timelineOpensAt(view, range, { from: Number(hours.from), to: Number(hours.to) });
        element.scrollLeft = timelineScrollTo(range, at, 1 / 2, timelineDayWidth(range, view.period, element.clientWidth), element.clientWidth);
    };
    useLayoutEffect(() => {
        const element = scroll.current; if (element === null) return;
        setViewWidth(element.clientWidth);
        open(); publish();
        // A period drawn, or another of them, is the trigger.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [range.from.getTime(), range.to.getTime(), view.period]);
    useLayoutEffect(() => {
        const element = scroll.current; if (element === null) return;
        const observer = new ResizeObserver(() => { setViewWidth(element.clientWidth); open(); publish(); });
        observer.observe(element); return () => observer.disconnect();
        // Rebound as the period moves, so it publishes what the view shows of the period drawn.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [range.from.getTime(), range.to.getTime(), view.period]);
    // Today pressed (#1398): the now line brought into view a third of the way across, as the time grid brings it a third
    // of the way down — once the period drawn holds it.
    const seenNow = useRef(props.nowRevision);
    useLayoutEffect(() => {
        const element = scroll.current;
        const at = props.now.getTime();
        if (props.nowRevision === seenNow.current || element === null || element.clientWidth <= 0 || !meetsWindow(props.now, undefined, range.from, range.to)) return;
        seenNow.current = props.nowRevision;
        element.scrollLeft = timelineScrollTo(range, at, 1 / 3, timelineDayWidth(range, view.period, element.clientWidth), element.clientWidth);
        publish();
        // Today pressed, or the period it went to drawn, is the trigger.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [props.nowRevision, range.from.getTime(), range.to.getTime()]);
    const onScroll = () => publish();
    const measured = useRef({ band: false, row: false });
    const measureBand = useCallback((el: HTMLElement | null) => {
        if (el === null || measured.current.band) return;
        const px = devicePixels(el.getBoundingClientRect().height);
        if (px <= 0) return;
        measured.current.band = true;
        setBandFloor(px);
    }, []);
    const measureRow = useCallback((el: HTMLElement | null) => {
        if (el === null || measured.current.row) return;
        const head = el.firstElementChild;
        const px = head === null ? 0 : devicePixels(head.getBoundingClientRect().height);
        if (px <= 0) return;
        measured.current.row = true;
        setRowFloor(px);
    }, []);
    const getItemKey = useCallback((i: number) => lines[i]!.key, [lines, rowFloor, bandFloor]); // eslint-disable-line react-hooks/exhaustive-deps -- a new floor re-keys the places
    // A line's row: a resource's, or a paged kind's place whose window is held (#1424).
    const rowOf = useCallback((line: TimelineLine): CalendarRow | undefined =>
        line.kind === "row" ? line.row : line.kind === "paged" && pages !== undefined ? pagedRowAt(pages, line.at) : undefined, [pages]);
    const estimateSize = useCallback((i: number) => {
        const line = lines[i]!;
        if (line.kind === "group") return bandFloor;
        // A run of places not read, as many rows of one lane as it stands for (#1424).
        if (line.kind === "run") return (line.to - line.from + 1) * pitch;
        // A row as tall as its plot or its head, whichever is taller, and its rule.
        const row = rowOf(line);
        return Math.max((row === undefined ? undefined : layouts.get(row.key)?.geometry.height) ?? oneLane, rowFloor) + 1;
    }, [lines, rowOf, layouts, oneLane, rowFloor, bandFloor, pitch]);
    // A paged kind's window that could not be read, as its run's first row in view says it (#1398, CL11), its Retry named
    // by what it asks again.
    const noun = pagedGroup?.toLocaleLowerCase(format.locale);
    const failedRange = useCallback((at: number) => {
        const w = Math.floor(at / CALENDAR_PAGE_SIZE);
        return { noun: noun ?? "", from: format.number(w * CALENDAR_PAGE_SIZE + 1), to: format.number(Math.min(pages?.total ?? Infinity, (w + 1) * CALENDAR_PAGE_SIZE)) };
    }, [pages?.total, noun, format]);
    const pagedRetry = pages?.retry;
    const renderRow = useCallback((i: number) => {
        const line = lines[i]!;
        if (line.kind === "group") return <GroupHeading scope="calendar" group={{ key: line.group, label: line.group || value.vocabulary.unassigned }} styles={styles} collapsed={collapsed.includes(line.group)} toggle={toggle} measure={measureBand}>
            <Box as="span" css={styles.groupMeta}>{format.number(line.count)} {lowerWord(line.count === 1 ? value.vocabulary.resources.one : value.vocabulary.resources.other)}</Box>
        </GroupHeading>;
        if (line.kind === "run") {
            const failed = line.failed ? failedRange(line.from) : undefined;
            return <TimelineRun styles={styles} from={line.from} to={line.to} pitch={pitch} retry={pagedRetry}
                failure={failed === undefined ? undefined : loadingLineText(pagedLoadingMessages.lineFailed(failed))}
                retryName={failed === undefined ? undefined : pagedLoadingMessages.retryRange(failed)} />;
        }
        const row = rowOf(line);
        return row === undefined ? null : <TimelineRow ctx={ctx} row={row} layout={layouts.get(row.key)!} index={i} r={line.r} measure={measureRow} />;
    }, [lines, styles, collapsed, toggle, measureBand, ctx, layouts, measureRow, rowOf, failedRange, pagedRetry, pitch, format, value.vocabulary]);
    // The paged kind's places the view shows, reported as its scroll rests (#1424, CL6): what its windows and the cells of
    // the events on it are read around — each row of it shown, and of a run under the view's centre the places from the
    // view's top to its foot, read from the px of it the centre is at; of a run beside that one, the place it meets the
    // view at. A view of no place of it leaves the last report standing.
    const onRangeChange = useCallback((_range: { startIndex: number; endIndex: number }, isScrolling: boolean, center?: { index: number; withinPx: number },
        shown?: { startIndex: number; endIndex: number }) => {
        if (demand === undefined || pagesResult === undefined || isScrolling || shown === undefined) return;
        // The view's height, and what of its top the pinned head covers: the frame's own measures of them.
        const element = scroll.current;
        const height = element?.clientHeight ?? 0;
        const head = element?.querySelector<HTMLElement>("[data-calendar-header]")?.offsetHeight ?? 0;
        let first: number | undefined;
        let last: number | undefined;
        const take = (from: number, to: number) => {
            first = first === undefined ? from : Math.min(first, from);
            last = last === undefined ? to : Math.max(last, to);
        };
        for (let i = shown.startIndex; i <= shown.endIndex; i++) {
            const line = lines[i];
            if (line?.kind === "paged") take(line.at, line.at);
            else if (line?.kind === "run") {
                if (center !== undefined && center.index === i) {
                    const place = (px: number) => line.from + Math.min(line.to - line.from, Math.max(0, Math.floor(px / pitch)));
                    take(place(center.withinPx - height / 2 + head), place(center.withinPx + height / 2 - 1));
                } else {
                    // Above the item under the centre, a run meets the view at its last place; below it, at its first.
                    const edge = center !== undefined && i < center.index ? line.to : line.from;
                    take(edge, edge);
                }
            }
        }
        if (first !== undefined && last !== undefined) demand.set({ first, last, result: pagesResult });
    }, [demand, pagesResult, lines, pitch]);
    // A new narrowing of the paged kind is a new result (#1424): its places start again, and so does the view, at the top.
    const seenResult = useRef(pagesResult);
    useLayoutEffect(() => {
        if (pagesResult === undefined) return;
        if (seenResult.current !== undefined && seenResult.current !== pagesResult && scroll.current !== null) scroll.current.scrollTop = 0;
        seenResult.current = pagesResult;
    }, [pagesResult]);
    // Where the timeline's view rests (#1398): its top line by key and the px into it, saved as a scroll settles, and
    // brought back once its lines are laid out — the line it left, wherever the lines above it moved. Resting in a run of
    // the paged kind's places (#1424), it rests on the place there, by the key its row takes once read, and comes back to
    // that place: in the run that holds it while it is not read, on its row once it is. The frame anchors its scroll on
    // that place too, so a window landing in the run, or above it, keeps it where it was on screen.
    const { onAnchor } = props;
    const save = useCallback((at: RowAnchor) => onAnchor?.({ timeline: at }), [onAnchor]);
    const runs = useMemo((): RowRuns | undefined => pagesResult === undefined ? undefined : {
        rowAt: (index, offset) => {
            const line = lines[index];
            if (line?.kind !== "run") return undefined;
            const k = Math.min(line.to - line.from, Math.max(0, Math.floor(offset / pitch)));
            return { key: placeKey(pagesResult, line.from + k), offset: offset - k * pitch };
        },
        find: (at) => {
            const place = placeOfKey(at.key, pagesResult);
            if (place === undefined) return undefined;
            const index = lines.findIndex(line => line.kind === "run" && line.from <= place && place <= line.to);
            const line = lines[index];
            return line?.kind === "run" ? { index, offset: (place - line.from) * pitch + at.offset } : undefined;
        },
    }, [lines, pagesResult, pitch]);
    const { restore, onAnchorChange } = useRowAnchor(lines, props.anchor?.timeline, save, true, undefined, runs);
    // An event a pick asks to be shown (#1398): its row brought into the view's middle — its group opened, if folded —
    // and its time to the view's centre, which mounts the events there; drawn, the event tells the frame.
    const [scrollTo, setScrollTo] = useState<{ index: number; nonce: number }>();
    useLayoutEffect(() => {
        if (reveal === undefined) return;
        const item = props.items.find(event => eventKey(event) === reveal);
        const start = item !== undefined ? itemStart(item) : undefined;
        if (item === undefined || start === undefined) return;
        const at = lines.findIndex(line => { const row = rowOf(line); return row !== undefined && onResource(item, row); });
        if (at < 0) {
            const row = props.shownRows.find(shown => onResource(item, shown));
            if (row !== undefined && collapsed.includes(row.group)) toggle(row.group);
            return;
        }
        const element = scroll.current;
        if (element !== null && element.clientWidth > 0) {
            element.scrollLeft = timelineScrollTo(range, start.getTime(), 1 / 2, timelineDayWidth(range, view.period, element.clientWidth), element.clientWidth);
            publish();
        }
        setScrollTo(was => ({ index: at, nonce: (was?.nonce ?? 0) + 1 }));
        // A reveal asked, or the events and the lines it is found among landing, is the trigger.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [reveal, props.items, lines]);
    const words = useMemo(() => timeWords(format.locale), [format.locale]);
    const ticks = useMemo(() => timeScale({ window: { min: range.from, max: range.to }, resolution: view.period === "day" ? "hour" : "day", words })!, [range.from, range.to, view.period, words]);
    const units = useMemo(() => timeRulerUnits(ticks, words, view.period === "day" ? "day" : view.period === "week" ? "week" : "month")!, [ticks, words, view.period]);
    const header = <Box css={styles.head} data-calendar-header="" data-timeline=""><Box css={styles.headerCaption} data-calendar-header-caption="">{value.vocabulary.resources.other}</Box><Box css={styles.ruler}>
        <TimeRulerRow scale={units} styles={styles} band="units" owner="calendar" sticky={viewStart} />
        <TimeRulerRow scale={ticks} styles={styles} band="ticks" owner="calendar" sticky={viewStart} />
    </Box></Box>;
    return <VirtualRows fillParent height={undefined} maxHeight={undefined} rootCss={styles.scroll} scrollElRef={scroll} onScroll={onScroll}
        rootProps={{ "data-calendar-timeline": "", "data-calendar-unread": props.read.state === "held" ? undefined : props.read.state } as Record<string, string | undefined>}
        minWidth={`${leastWidth + TIMELINE_GUTTER}px`} headerZIndex={5} header={header} count={lines.length} getItemKey={getItemKey} estimateSize={estimateSize}
        anchorable={ANCHOR_EVERY_LINE} runs={runs} renderRow={renderRow} onAnchorChange={onAnchorChange} restoreAnchor={restore}
        onRangeChange={demand === undefined || pages === undefined ? undefined : onRangeChange}
        scrollToIndex={scrollTo?.index} scrollNonce={scrollTo?.nonce} scrollAlign="center" />;
}

/**
 * The narrow layout mounts no drag sources, edges, cells or pointer gestures. A period not read yet: each day's group,
 * real, and one placeholder card in it; a period whose read failed says so once, in the first day's card (#1398). A
 * card's action that takes its card away — Delete, Return to backlog, a Move to another day — leaves the keyboard on
 * the card drawn in its place, else the next card, never on the page's body (`agenda-focus.ts`).
 */
function Agenda(props: CalendarViewsProps) {
    const { read } = props;
    const landing = useAgendaLanding();
    return <Box ref={landing.ref} css={props.styles.scroll} data-calendar-agenda="" data-calendar-unread={read.state === "held" ? undefined : read.state}
        onFocus={landing.onFocus} onBlur={landing.onBlur}><Box css={props.styles.agenda}>
        {props.range.days.map((day, d) => {
            const next = new Date(day.getTime() + DAY);
            const items = chronological(props.items.filter(item => inWindow(item, day, next)));
            if (read.state !== "held") return <Box key={day.getTime()} css={props.styles.agendaGroup} data-calendar-day={dateText(day)}>
                <Box css={props.styles.agendaHead} data-calendar-agenda-heading="">{props.format.weekdayDate(day)}</Box>
                <Box css={props.styles.card} data-calendar-unread-card="" data-blank={read.state === "failed" ? "" : undefined} aria-hidden={read.state === "failed" && d === 0 ? undefined : true}>
                    {read.state === "failed" && d === 0 ? <LoadingFailedLine message={read.message} retry={{ onRetry: read.retry }} /> : <Box css={props.styles.cardHead}>
                        <Box css={props.styles.cardTitle}><PlaceholderShape kind="label" index={d} /></Box>
                        <Box css={props.styles.detail}><PlaceholderShape kind="text" index={d + 1} /></Box>
                    </Box>}
                </Box>
            </Box>;
            // The run's ghosts of the day (#1409, R15): each a card, decorative, named for what the run did.
            const ghosts = ghostsOf(props).filter(ghost => inWindow(ghost.item, day, next));
            return <Box key={day.getTime()} css={props.styles.agendaGroup} data-calendar-day={dateText(day)}>
                <Box css={props.styles.agendaHead} data-calendar-agenda-heading="">{props.format.weekdayDate(day)}</Box>
                {items.length === 0 && ghosts.length === 0 && <Box css={props.styles.empty}>Nothing scheduled</Box>}
                {items.map(item => <AgendaCard key={eventKey(item)} props={props} item={item} day={day} />)}
                {ghosts.map(ghost => {
                    const gs = itemStart(ghost.item);
                    const ge = itemEnd(ghost.item);
                    return <Box key={`ghost:${eventKey(ghost.item)}`} css={props.styles.card} data-calendar-ghost={eventKey(ghost.item)} data-op={ghost.op} aria-hidden="true"
                        title={ghost.op === "del" ? optimiseMessages.ghostRemoved({ run: ghost.run }) : optimiseMessages.ghostMoved({ run: ghost.run })}>
                        <Box css={props.styles.cardHead}>
                            <Box css={props.styles.cardTitle}>{ghost.item.title}</Box>
                            <Box css={props.styles.detail}>{gs !== undefined && props.format.time(gs)}–{ge !== undefined && props.format.time(ge)} · {resourceLabel(ghost.item, props.rows)}</Box>
                        </Box>
                    </Box>;
                })}
            </Box>;
        })}
    </Box></Box>;
}
/**
 * An agenda card: its head selects the event — and takes the keyboard a pick in Search Records gives it (#1398), where
 * the card's ring is drawn — its explicit actions below.
 */
function AgendaCard({ props, item, day }: { props: CalendarViewsProps; item: CalendarItem; day: Date }) {
    const id = eventKey(item);
    const head = useRef<HTMLButtonElement>(null);
    useEventFocus(id, head);
    const drafted = draftedIn(props.editing, item);
    // What a run of the optimiser did to the event (#1409, R7, R17), while it is still the run's draft: its mark, and its provenance on hover.
    const op = drafted ? calendarOpOf(props.optimised, item) : undefined;
    const marked = op?.op === "add" || op?.op === "chg" ? op.op : undefined;
    const was = marked === "chg" ? props.optimised?.previous.get(opKey(item.kind, item.key)) : undefined;
    const run = op?.run ?? "";
    const provenance = marked === "add" ? optimiseMessages.entryAdded({ run }) : marked === "chg" && was !== undefined ? optimiseMessages.entryChanged({ previous: previousWords(was, props), run }) : undefined;
    const start = itemStart(item);
    const end = itemEnd(item);
    const kind = props.value.events.find(kind => kind.key === item.kind);
    const look = props.look(item, drafted), worn = useSlotStyles("itemColor");
    // What a run did to it, then its colour in words; which its head says too, the one part of it a screen reader stops at.
    const tip = [provenance, look?.said].filter(line => line !== undefined).join("\n"), described = useItemDescription(look?.said, undefined, undefined);
    return <Box css={look === undefined ? props.styles.card : [props.styles.card, worn.card]} {...look?.props}
        data-calendar-card={id} data-selected={props.selected.has(id) ? "" : undefined} data-op={marked} title={tip === "" ? undefined : tip}
        data-draft={drafted ? "" : undefined} data-drafted={drafted ? "" : undefined} data-overlap={props.overlaps.peers.has(id) ? "" : undefined}
        data-conflict={props.editing?.conflicted(item.kind, item.key) === true ? "" : undefined} data-bounds={props.bounded?.has(id) === true ? "" : undefined}>
        <chakra.button ref={head} type="button" css={props.styles.cardHead} onClick={event => props.select(item, event.shiftKey || event.metaKey || event.ctrlKey)} aria-pressed={props.selected.has(id)} aria-describedby={described.describedBy}>
            {look?.swatch === undefined ? <Box css={props.styles.cardTitle}>{item.title}</Box>
                : <Box css={props.styles.cardTitleRow}><Box as="span" css={worn.swatch} {...look.swatch} /><Box css={props.styles.cardTitle}>{item.title}</Box></Box>}
            <SourceTag origin={eventOrigin(kind, item)} says={eventLock(kind, item)} size="item" />
            <Box css={props.styles.detail}>{start !== undefined && props.format.time(start)}–{end !== undefined && props.format.time(end)} · {resourceLabel(item, props.rows)}</Box>
            <Box css={props.styles.detail}>{kind?.name}{item.status.type === "some" && ` · ${item.status.value.label}`}{props.overlaps.peers.has(id) && " · Overlap"}</Box>
            {described.words}
        </chakra.button>
        <Button size="xs" variant="ghost" aria-pressed={props.selected.has(id)} onClick={() => props.select(item, true)}>{props.selected.has(id) ? "Remove from selection" : "Add to selection"}</Button>
        {props.commands !== undefined && <EventActions item={item} value={props.value} shown={props.shown} commands={props.commands} day={day} styles={props.styles} colored={look !== undefined} />}
    </Box>;
}
/** Calendar's main view; the narrow branch contains no drag hooks. Its event blocks are measured by one observer of its own. */
export function CalendarViews(props: CalendarViewsProps) {
    useMoveGhostClasses(props.styles);
    const [boxes] = useState(createBlockBoxes);
    useEffect(() => () => boxes.disconnect(), [boxes]);
    return <BlockBoxesContext.Provider value={boxes}>{props.narrow ? <Agenda {...props} />
        : props.view.layout === "timeline" ? <Timeline {...props} />
        : props.view.layout === "calendar" && props.view.period === "month" ? <MonthGrid {...props} />
        : <TimeGrid {...props} />}</BlockBoxesContext.Provider>;
}
