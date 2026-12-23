/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Table (`Allocation Spec.md` §8, A41–A49, A84, #1329): one row per lane
 * slot of the day and one per extra booking of a batch, in foldable time bands
 * (the app's, four by default), narrowed by the lanes, the resources and the
 * requests the slice shows (#1336, #1339) and never reordered by an
 * allocation. Each row's request and resource are a chip or a dashed
 * placeholder; a chip's × removes or unlinks, and a cell's chevron opens the
 * shared Chooser, every section of it the app's fit's answer. A booking's chip
 * drags onto a free row's request cell (A47). A split or partly allocated booking lists its allocations as resource chips
 * with their quantities across the Resource and Load columns, each its own
 * chevron and ×, and `+ resource` for its remainder (A71, #1332). Every
 * figure and word is e3-ui's; every size the `allocationBuilder` recipe's. A
 * day not read yet draws its column heads and its bands at once, each band's
 * count a placeholder and one placeholder row in it (#1398, CL2); a day whose
 * read failed says so once, in the first of those rows in view, with Retry
 * (CL11). A row whose booking a load wrote says which source it came from
 * (east-workspace#2079) at the end of its request's cell, the first that names
 * the booking and has room for a tag: in its chip, in the place of the chevron and
 * the ×, or in a reservation's placeholder. A drag of a locked booking's chip says
 * why at its row, and the chip keeps the room of the grip it has none of, so the
 * column's codes share an edge, on a day that draws a grip.
 *
 * @packageDocumentation
 */

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from "react";
import { Box, chakra } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
    faArrowDown, faChevronDown, faChevronUp, faCircleExclamation, faGripVertical, faInbox, faLink, faLinkSlash, faPlus, faTriangleExclamation, faXmark,
} from "@fortawesome/free-solid-svg-icons";
import { variant, type SortedMap, type option } from "@elaraai/east";
import { SliceEditPopover, useDragEventChip, useDropCell, useTrackedEvaluation, type Formatters } from "@elaraai/east-ui-components";
import {
    Chooser, LoadingFailedLine, PlaceholderShape, VirtualRows, formatDatePattern, useRefusedDrag, useRowsTop, type ChooserSection, type PlaceholderKind, type RefusedDragHandle,
} from "@elaraai/east-ui-components/internal";
import type { PeriodRead } from "../shared/loading.js";
import { SourceTag } from "../shared/source-tag.js";
import { GroupHeading, useGroupCollapse } from "../shared/schedule/group-heading.js";
import { MoveGhost } from "../shared/schedule/move-ghost.js";
import { useRowAnchor, type RowAnchor, type RowNarrowing } from "../shared/schedule/row-anchor.js";
import { linkedQuantity, remainderOf, type AllocationCommands } from "./actions.js";
import { useBookingFocusTarget } from "./bin-focus.js";
import { requestChoices, resourceChoices, type ChoiceWords } from "./choices.js";
import { dropTarget, gripCoord, laneCoord, resourceCellCoord, type AllocationDrag, type Grip, type Target } from "./drag.js";
import { fitFailure, type AllocationFit } from "./fit.js";
import { bandLine, narrowBands, ownsRow, rowStatus, tableBands, tableRows, type TableBand, type TableRow } from "./table-rows.js";
import { NarrowedEmpty, type AllocationNarrowed } from "./narrowed.js";
import { a, lower, one, useNouns } from "./nouns.js";
import type { AllocationBookingOp, AllocationOptimised } from "./optimise.js";
import type { TimelineFollow } from "./timeline.js";
import {
    allocationWords, compareFloat, allocationsOf, type AllocationDomain, type AllocationStyles, type AllocationValue, type Booking, type Context, type Day, type FitAsk,
    type Load, type ResourceLine, type Selection, type Slot,
} from "./model.js";

/** A band's and a row's height, the recipe's: the rows are virtualised by them. */
const BAND_H = 38;
const ROW_H = 36;
/** The probe reservation a free slot asks the fit about, over bookings keyed by String: a text no booking's key is. */
export const RESERVE_PROBE = "\u0000reserve";
/**
 * What a free slot asks the fit (A48, A60): the place of a reservation imagined in it, and the day with it on — under
 * {@link RESERVE_PROBE} over bookings keyed by String, else under the key Reserve there would make (east-workspace#1709,
 * ruling 13); why no such reservation has a key, in the board's words; or `undefined` while its key is still to be made.
 */
export type ReserveProbe = { readonly ask: FitAsk; readonly of: Day } | { readonly unkeyed: string } | undefined;

/** The Table's props. */
export interface TableProps {
    value: AllocationValue;
    domain: AllocationDomain;
    context: Context;
    styles: AllocationStyles;
    format: Formatters;
    day: Date;
    plan: Day;
    held: Day | undefined;
    sameBooking: (a: Booking, b: Booking) => boolean;
    /** Whether a booking holds a conflict not yet chosen: it wears the warn ring. None by default. */
    conflicted?: ((id: string) => boolean) | undefined;
    /** Whether a booking's row breaks its form's bounds (#1585), stored or changed: it wears the warn ring too. None by default. */
    bounded?: ((id: string) => boolean) | undefined;
    loads: SortedMap<string, Load>;
    slots: readonly Slot[];
    selection: Selection | undefined;
    editable: boolean;
    select: (next: Selection | undefined, soft?: boolean) => void;
    follow: TimelineFollow;
    drag: AllocationDrag;
    commands: AllocationCommands;
    fit: AllocationFit;
    /** The day without a booking, and a free slot's question with the day it is asked of: what a cell's Chooser asks the fit. */
    without: (booking: string) => Day;
    reserving: (lane: string, at: Date) => ReserveProbe;
    /** The lanes, the resources and the requests the narrowing shows, by key; `none` for every one (#1336, #1339). */
    visibleLanes: option<Set<string>>;
    visibleResources: option<Set<string>>;
    visibleRequests: option<Set<string>>;
    /** The sources a choice of the viewer's narrows, and its Clear filters, where nothing shows; `undefined` with no choice (#1621). */
    narrowed: AllocationNarrowed | undefined;
    /** The request whose every booking the Library's Allocated card highlights (A10). */
    highlight: string | undefined;
    /** Books the picked request where a click lands, as its drop would (A11). */
    book: (target: Target) => void;
    /**
     * What it draws of the day's read (#1398): the day as read; a day not read yet — the day without its bookings handed in
     * as `plan`, its bands real, a placeholder row in each once the reveal says so; or one whose read failed — the failure
     * said once, in the first of those rows in view.
     */
    read: PeriodRead;
    /** Where the Table's view last rested (#1398): its top line, by key, which it comes back to as it mounts. */
    anchor?: RowAnchor | undefined;
    /** Told where the Table's view rests as its scroll settles. */
    onAnchor?: ((at: RowAnchor) => void) | undefined;
    /**
     * The board's narrowing, as text, and whether its rows are in (#1398): across a new one the Table keeps the line at the
     * top of its view where the narrowing holds it — by its key, and the px into it — and else starts at its top.
     */
    narrowing?: RowNarrowing | undefined;
    /** What the runs of the app's optimiser left on the day's bookings (#1409): each booking's operation, drawn on its row's chip, and its provenance on hover. */
    optimised?: AllocationOptimised | undefined;
    /** Whether a run's highlight is on (#1409): a band's count flashes where the run changed its rows. */
    lit?: boolean | undefined;
}

/**
 * A row's cell a Chooser is open on: its request, or its resource — the
 * row's, one allocation of a split booking's (`part`, its resource), or the remainder's
 * (`part: null`, `+ resource`, A71). A narrow card's actions open the same
 * Choosers (A78).
 */
export interface Open { row: string; side: "request" | "resource"; part?: string | null | undefined }

/** A Chooser's identity in its row, as a row's memo compares it: `request`, `resource`, `resource:K-203`, `resource:+`. */
export const openKey = (side: Open["side"], part: Open["part"]) => part === undefined ? side : `${side}:${part ?? "+"}`;

/** One flattened line of the virtualised Table: a band's head, a row, or a band's placeholder row while the day is not read (#1398). */
type Line = { kind: "band"; band: TableBand } | { kind: "row"; band: TableBand; row: TableRow } | { kind: "unread"; band: TableBand };

/** What a placeholder row draws in each of the Table's columns, in their order (#1398): Time, Lane, Request, Quantity, the app's, Resource, Load, Status. */
function unreadColumns(shown: number): PlaceholderKind[] {
    return ["date", "label", "chip", "number", ...Array.from({ length: shown }, (): PlaceholderKind => "text"), "chip", "aggregate", "enum"];
}

/**
 * The line a failed day says so in (#1398, CL11): the first placeholder row at or below the row at the top of the view,
 * else the last one above it.
 *
 * @param lines - The Table's lines
 * @param top - The line at the top of the view; `undefined` before the lines are placed
 * @returns The line's index; `undefined` with no placeholder row
 */
export function firstUnreadInView(lines: readonly { readonly kind: string }[], top: number | undefined): number | undefined {
    const from = Math.max(0, top ?? 0);
    for (let i = from; i < lines.length; i++) if (lines[i]!.kind === "unread") return i;
    for (let i = Math.min(from, lines.length) - 1; i >= 0; i--) if (lines[i]!.kind === "unread") return i;
    return undefined;
}

/**
 * A band's placeholder row of a day not read, or whose read failed (#1398, CL2, CL11): a placeholder in each column — or,
 * the first of them in view of a failed day, the failure said across the row. It reads which line is at the top of the
 * view itself, drawn again only as it becomes or stops being the one that says it (CL9). A table with other columns than the
 * Table's says what each holds (`kinds`: a panel's, `panel-table.tsx`).
 */
export function UnreadRow({ styles, band, index, lines, read, shown, kinds = unreadColumns(shown) }: {
    styles: AllocationStyles; band: Pick<TableBand, "key">; index: number; lines: readonly { readonly kind: string }[]; read: PeriodRead; shown: number;
    kinds?: readonly PlaceholderKind[] | undefined;
}) {
    const says = useRowsTop(top => read.state === "failed" && index === firstUnreadInView(lines, top));
    const failure = says && read.state === "failed" ? read : undefined;
    return <Box css={styles.tableRow} data-allocation-unread-row={band.key} data-columns={shown === 0 ? "none" : undefined}
        aria-hidden={failure === undefined ? true : undefined}>
        {failure !== undefined
            ? <Box css={styles.tableReadLine} data-allocation-read-line="failed"><LoadingFailedLine message={failure.message} retry={{ onRetry: failure.retry }} /></Box>
            : kinds.map((kind, i) => <Box key={i} as="span" css={styles.tableUnreadCell} data-align={kind === "number" ? "end" : undefined}>
                {read.state === "pending" && <PlaceholderShape kind={kind} index={index + i} />}
            </Box>)}
    </Box>;
}

/**
 * The Table (see the module docs).
 *
 * @param props - See {@link TableProps}
 * @returns Its bands and rows under their column heads
 */
export function AllocationTable(props: TableProps) {
    const { value, domain, plan, slots, day, context, styles, drag } = props;
    const words = allocationWords();
    const nouns = useNouns();
    const unit = context.unit;
    // A row a hidden lane holds, whose every resource is hidden, or whose request is, goes; a band the narrowing empties goes with it.
    const { visibleLanes, visibleResources, visibleRequests } = props;
    const bands = useMemo(() => narrowBands(tableBands(tableRows(slots, plan), plan, day, value.table.bands), plan, visibleLanes, visibleResources, visibleRequests),
        [slots, plan, day, value.table.bands, visibleLanes, visibleResources, visibleRequests]);
    const rows = useMemo(() => bands.flatMap(band => band.rows), [bands]);
    const { collapsed, toggle } = useGroupCollapse(`${drag.surface}.table`);
    // A day not read yet, or whose read failed (#1398): its bands, known from its slots, and one placeholder row in each
    // that holds a slot — how many rows it has waits on its bookings.
    const { read } = props;
    const unread = read.state !== "held";
    // Not read yet, a placeholder where each figure goes, unseen until the frame's reveal says so, which each reads itself (CL4).
    const pending = read.state === "pending";
    const lines = useMemo((): Line[] => bands.flatMap(band => [{ kind: "band" as const, band },
        ...(collapsed.includes(band.key) ? [] : unread ? band.rows.length === 0 ? [] : [{ kind: "unread" as const, band }]
            : band.rows.map(row => ({ kind: "row" as const, band, row })))]), [bands, collapsed, unread]);
    const sizes = useMemo(() => lines.map(l => l.kind === "band" ? BAND_H : ROW_H), [lines]);
    const getItemKey = useCallback((index: number) => {
        const l = lines[index]!;
        return l.kind === "band" ? `band:${l.band.key}` : l.kind === "unread" ? `unread:${l.band.key}` : l.row.key;
    }, [lines]);
    // Where the Table's view rests (#1398): its top line by key and the px into it, saved as a scroll settles and brought
    // back once its lines are laid out — the line it left, wherever the lines above it moved — and kept across a new
    // narrowing where the narrowing holds it, else the Table starts at its top.
    const keyed = useMemo(() => lines.map((_, i) => ({ key: getItemKey(i) })), [lines, getItemKey]);
    const { restore, onAnchorChange } = useRowAnchor(keyed, props.anchor, props.onAnchor, true, props.narrowing);
    // The app's columns shown in the Table, each booking's text and tone over its row, through its callbacks (§6).
    const shown = useMemo(() => value.columns.filter(c => c.table), [value.columns]);
    const readColumns = useCallback(() => {
        const out = new Map<string, { text: string; warn: boolean }[]>();
        for (const [id, booking] of plan.bookings) {
            if (booking.request.type !== "some") continue;
            const bytes = domain.encodeRow(booking.row);
            out.set(id, shown.map(c => {
                const tone = c.tone.type === "some" ? c.tone.value(bytes) : undefined;
                return { text: c.text(bytes), warn: tone?.type === "some" && (tone.value.type === "warning" || tone.value.type === "danger") };
            }));
        }
        return out;
    }, [plan, domain, shown]);
    const columns = useTrackedEvaluation(readColumns);
    const cells = columns.result.ok ? columns.result.value : undefined;
    const resourceLines = useMemo(() => new Map(value.resources.map(r => [r.key, words.line(day, r, props.loads.get(r.key)!, unit, lower(nouns.reserved))] as const)), [value.resources, props.loads, day, unit, words, nouns.reserved]);
    // Whether a booking of the day is one a drag takes: its chip draws a grip, and one that draws none keeps its room.
    const { commands } = props;
    const grips = useMemo(() => drag.enabled && rows.some(row => row.kind === "booking" && row.booking !== undefined && commands.bookingLocked(row.booking) === undefined), [drag.enabled, rows, commands]);
    const [open, setOpen] = useState<Open>();
    // Another day, or the drafts' row gone: its Chooser closes.
    useEffect(() => { if (open !== undefined && !rows.some(r => r.key === open.row)) setOpen(undefined); }, [rows, open]);
    const vars = { "--allocation-columns": shown.length, "--allocation-request-span": 2 + shown.length } as CSSProperties;

    // Selecting follows the selection (A12): its row scrolls into view a third from the top.
    const pane = useRef<HTMLDivElement | null>(null);
    const selectionRef = useRef(props.selection);
    selectionRef.current = props.selection;
    useLayoutEffect(() => {
        const el = pane.current, selection = selectionRef.current;
        if (props.follow.nonce === 0 || el === null || selection === undefined) return;
        const index = lines.findIndex(l => l.kind === "row" && selects(selection, l.row, plan, props.highlight) === "row");
        if (index < 0) return;
        const y = sizes.slice(0, index).reduce((a, b) => a + b, 0), view = el.clientHeight - ROW_H;
        if (y < el.scrollTop || y + ROW_H > el.scrollTop + view) el.scrollTop = Math.max(0, Math.round((y - view / 3) / ROW_H) * ROW_H);
        // The follow request is the trigger.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [props.follow.nonce]);

    // A picked request's question of each reservation, asked once the Table has rendered: its request cell says whether it fits (A11, A45).
    const pickKey = drag.grip === undefined && drag.subject !== undefined && (drag.subject.kind === "request" || drag.subject.kind === "removed") ? `${drag.subject.kind}|${drag.subject.kind === "request" ? drag.subject.request : drag.subject.booking}` : "";
    const { verdict } = drag;
    useEffect(() => {
        const subject = drag.subject;
        if (pickKey === "" || subject === undefined) return;
        for (const row of rows) if (row.kind === "reserved") verdict(subject, requestTarget(row));
        // The pick and the rows are the question.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pickKey, rows]);

    const choiceWords: ChoiceWords = useMemo(() => ({
        quantity: v => words.quantity(v, unit), number: v => words.quantity(v, ""), lane: key => value.lanes.find(l => l.key === key)?.label ?? key, nouns,
    }), [words, unit, value.lanes, nouns]);
    const head = <Box css={styles.tableHead} data-columns={shown.length === 0 ? "none" : undefined} data-allocation-table-head="">
        <span>Time</span><span title={nouns.lane.one}>{nouns.lane.one}</span><span title={nouns.request.one}>{nouns.request.one}</span>
        <Box as="span" data-align="end" title={nouns.quantity}>{nouns.quantity}</Box>
        {shown.map(c => <span key={c.key} title={c.label}>{c.label}</span>)}<span title={nouns.resource.one}>{nouns.resource.one}</span><span>Load</span><span>Status</span>
    </Box>;
    // The narrowing's empty state only under a choice of the viewer's (#1398, CL13; a page's scope is none, #1621).
    const { narrowed } = props;
    return <Box css={styles.table} style={vars} data-allocation-table="" data-allocation-drag={drag.grip?.kind} data-allocation-unread={unread ? read.state : undefined}>
        {/* Its rows as wide as the recipe's least width for its tracks: no cell past a row's edge. */}
        {lines.length === 0 ? <>{head}{narrowed !== undefined && <NarrowedEmpty styles={styles} clear={narrowed.clear} />}</> : <VirtualRows fillParent height={undefined} maxHeight={undefined} rootCss={styles.tablePane} minWidth="var(--allocation-table-least)" scrollElRef={pane}
            headerZIndex={4} header={head} count={lines.length} getItemKey={getItemKey} sizes={sizes} measureRows={false}
            onAnchorChange={onAnchorChange} restoreAnchor={restore}
            renderRow={index => {
                const line = lines[index]!;
                if (line.kind === "band") {
                    const folded = collapsed.includes(line.band.key);
                    // A day not read yet: its band's count a placeholder, its line said once its rows land.
                    return <GroupHeading scope="allocation" group={{ key: line.band.key, label: line.band.label }} styles={styles} collapsed={folded} toggle={toggle}>
                        {unread ? pending && <PlaceholderShape kind="count" index={index} /> : <>
                            <Box as="span" css={styles.bandCount} data-allocation-band-count=""
                                data-opn={props.lit === true && line.band.rows.some(r => r.booking !== undefined && props.optimised?.ops.has(r.booking) === true) ? "" : undefined}>{line.band.rows.length}</Box>
                            <Box as="span" css={styles.groupMeta}>{bandLine(line.band, words.quantity(Math.round(line.band.quantity), unit), folded, nouns)}</Box>
                        </>}
                    </GroupHeading>;
                }
                if (line.kind === "unread") return <UnreadRow styles={styles} band={line.band} index={index} lines={lines} read={read} shown={shown.length} />;
                return <Row props={props} row={line.row} columns={cells?.get(line.row.booking ?? "")} shown={shown.length} lines={resourceLines} grips={grips}
                    open={open?.row === line.row.key ? openKey(open.side, open.part) : undefined} setOpen={setOpen} words={choiceWords} />;
            }} />}
    </Box>;
}

/** A row's request cell, as a drop or a pick names it: its slot, the reservation it holds, on the Table. */
const requestTarget = (row: TableRow): Target => ({ kind: "lane", lane: row.lane, at: row.slotAt, card: row.kind === "reserved" ? row.booking : undefined, table: true });

/** How a selection marks a row (A44): as its own, as one of the selected resource's, or as one of the bookings the Library highlights (A10). */
function selects(selection: Selection | undefined, row: TableRow, plan: Day, highlight?: string): "row" | "resource" | undefined {
    const shown = row.booking === undefined ? undefined : plan.bookings.get(row.booking);
    if (highlight !== undefined && shown?.request.type === "some" && shown.request.value === highlight) return "row";
    if (selection === undefined) return undefined;
    if (selection.type === "booking" || selection.type === "slot") return ownsRow(selection, row) ? "row" : undefined;
    const booking = row.booking === undefined ? undefined : plan.bookings.get(row.booking);
    return booking?.allocations.has(selection.key) === true ? "resource" : undefined;
}

interface RowProps {
    props: TableProps; row: TableRow; columns: readonly { text: string; warn: boolean }[] | undefined; shown: number;
    lines: ReadonlyMap<string, ResourceLine>;
    /** Whether a request's chip of the day draws a grip: one that draws none keeps its room then. */
    grips: boolean;
    /** The row's open Chooser, by its key (`openKey`). */
    open: string | undefined;
    setOpen: (open: Open | undefined) => void; words: ChoiceWords;
}

/**
 * What an empty cell says during a drag or a pick (A45): it takes the drop
 * (`fits`, its words under the pointer), it refuses it (`doesn't fit`, the
 * reason as its tooltip and, under the pointer, the reason itself), or — a
 * pick — a click books it there.
 */
export interface Say { state: "fits" | "refused" | "pick"; drop: string; reason: string | undefined; pick: string | undefined }

/** A chip's row: what a drag of a locked booking's is refused at. */
export const rowOf = (chip: Element): Element | null => chip.closest("[data-allocation-row]");

/** A verdict as a cell says it; nothing while the fit's answer is on its way, or where nothing drops. */
export function sayOf(verdict: { allowed: boolean; pending: boolean; caption: string; reason?: string | undefined }, drop: string, pick: string | undefined): Say | undefined {
    if (verdict.pending || (!verdict.allowed && verdict.caption === "")) return undefined;
    if (!verdict.allowed) return { state: "refused", drop, reason: verdict.reason ?? verdict.caption, pick: undefined };
    return pick === undefined ? { state: "fits", drop, reason: undefined, pick: undefined } : { state: "pick", drop, reason: undefined, pick };
}

/**
 * A row (A43): the drag hooks here — its request chip's handle, its request
 * and resource cells' targets — outside its body, so pointer motion repaints
 * nothing in it (A35).
 */
function Row(args: RowProps) {
    const { props, row } = args;
    const { drag, plan, context, styles } = props;
    const booking = row.booking === undefined ? undefined : plan.bookings.get(row.booking);
    const words = allocationWords();
    const code = booking?.request.type === "some" ? context.requests.get(booking.request.value)?.label ?? booking.request.value : undefined;
    const label = useMemo(() => code === undefined || booking === undefined ? "" : `${code} · ${words.quantity(booking.quantity, context.unit)}`, [code, booking, words, context.unit]);
    const ghost = useMemo(() => <MoveGhost styles={styles} label={label} />, [styles, label]);
    const rowLock = row.booking === undefined ? undefined : props.commands.bookingLocked(row.booking);
    const chipAt = useMemo(() => drag.enabled && row.kind === "booking" && row.booking !== undefined && rowLock === undefined ? gripCoord(drag.surface, { kind: "body", booking: row.booking }) : null, [drag.enabled, drag.surface, row.kind, row.booking, rowLock]);
    const chip = useDragEventChip(chipAt, ghost, false, label);
    // Where nothing but its lock stops a drag, a drag of the chip says so at the row.
    const refused = useRefusedDrag(drag.enabled && row.kind === "booking" ? rowLock : undefined, rowOf);
    // A free row's request cell takes a booking to its slot; a reserved row's, a booking into the reservation (A37, A38): each the board's one drop target (§10).
    const takes = row.kind !== "booking";
    const request = dropTarget(drag, { kind: "lane", lane: row.lane, at: row.slotAt, card: row.kind === "reserved" ? row.booking : undefined, table: true });
    const requestDrop = useDropCell(drag.enabled && takes ? laneCoord(drag.surface, row.lane, row.slotAt, row.kind === "reserved" ? row.booking : undefined, true) : null, false, request.veto, undefined, request.options);
    const resource = dropTarget(drag, { kind: "cell", row: row.key });
    const resourceDrop = useDropCell(drag.enabled ? resourceCellCoord(drag.surface, row.key) : null, false, resource.veto, undefined, resource.options);
    // What the cells say while something is dragged, or a request picked (A11, A32, A45): the board's one verdict, asked nothing here.
    const subject = drag.subject, dragging = drag.grip !== undefined;
    const pickedCode = !dragging && subject !== undefined && (subject.kind === "request" || subject.kind === "removed") ? libraryCode(props, subject) : undefined;
    const requestVerdict = takes && subject !== undefined && subject.kind !== "resource" && (dragging ? subject.kind !== "port" && subject.kind !== "link" : pickedCode !== undefined)
        ? drag.peek(subject, requestTarget(row)) : undefined;
    const resourceVerdict = dragging && subject?.kind === "resource" ? drag.peek(subject, { kind: "cell", row: row.key }) : undefined;
    const requestSay = requestVerdict === undefined ? undefined : sayOf(requestVerdict, subject?.kind === "body" ? "drop to move here" : "drop to book here",
        pickedCode === undefined ? undefined : `click to book ${pickedCode} here`);
    const resourceSay = resourceVerdict === undefined || resourceVerdict.caption === "already on it" ? undefined
        : sayOf(resourceVerdict, row.kind === "free" ? "drop to reserve" : "drop to link", undefined);
    // What a run of the optimiser did to the row's booking (#1409, R7, R17), while it is still the run's draft.
    const op = row.booking === undefined ? undefined : props.optimised?.ops.get(row.booking);
    return <RowBody {...args} booking={booking} code={code} chip={chip} refused={refused} requestDrop={requestDrop} resourceDrop={resourceDrop} op={op}
        requestState={requestSay?.state} requestWords={requestSay?.drop} requestReason={requestSay?.reason} requestPick={requestSay?.pick}
        resourceState={resourceSay?.state} resourceWords={resourceSay?.drop} resourceReason={resourceSay?.reason} />;
}

/** A Library card's code, as a cell's words name it. */
function libraryCode(props: TableProps, grip: Extract<Grip, { kind: "request" | "removed" }>): string {
    if (grip.kind === "request") return props.context.requests.get(grip.request)?.label ?? grip.request;
    const request = props.held?.bookings.get(grip.booking)?.request;
    return request?.type === "some" ? props.context.requests.get(request.value)?.label ?? request.value : grip.booking;
}

/** A row's body: its cells, from the drafts, the loads and the app's columns. */
const RowBody = memo(function RowBody({ props, row, columns, shown, lines, grips, open, setOpen, words, booking, code, chip, refused, requestDrop, resourceDrop, op: marked,
    requestState, requestWords, requestReason, requestPick, resourceState, resourceWords, resourceReason }: RowProps & {
    booking: Booking | undefined; code: string | undefined; chip: ReturnType<typeof useDragEventChip>; refused: RefusedDragHandle | undefined;
    requestDrop: (el: HTMLElement | null) => void; resourceDrop: (el: HTMLElement | null) => void;
    /** What a run of the optimiser did to the row's booking (#1409): its mark on the row's chip, and its provenance on hover. */
    op: AllocationBookingOp | undefined;
    /** What the request and the resource cells say during a drag or a pick, as primitives, so pointer motion repaints nothing (A35). */
    requestState: Say["state"] | undefined; requestWords: string | undefined; requestReason: string | undefined; requestPick: string | undefined;
    resourceState: Say["state"] | undefined; resourceWords: string | undefined; resourceReason: string | undefined;
}) {
    const { styles, context, plan, held, commands, drag } = props;
    const rowLock = row.booking === undefined ? undefined : commands.bookingLocked(row.booking);
    const editable = props.editable && rowLock === undefined;
    // The source its booking came from, if a load wrote it, at the end of its request's cell (east-workspace#2079).
    const origin = row.booking === undefined ? undefined : commands.bookingOrigin(row.booking), says = row.booking === undefined ? undefined : commands.bookingSays(row.booking);
    const source = origin === undefined ? undefined
        : <Box as="span" css={styles.tableSource} data-allocation-source=""><SourceTag origin={origin} says={says} size="item" /></Box>;
    const board = allocationWords();
    const nouns = useNouns();
    const unit = context.unit;
    const allocations = booking === undefined ? [] : allocationsOf(booking);
    const resource = allocations[0] === undefined ? undefined : context.resources.get(allocations[0].key);
    const line = resource === undefined ? undefined : lines.get(resource.key);
    const load = resource === undefined ? undefined : props.loads.get(resource.key);
    const committed = row.booking === undefined ? undefined : held?.bookings.get(row.booking);
    const draft = booking !== undefined && (committed === undefined || !props.sameBooking(committed, booking));
    // A run's mark holds while the booking is still the run's draft (R17): an Undo that takes the run back leaves none.
    const op = draft ? marked : undefined;
    const selectedAs = selects(props.selection, row, plan, props.highlight);
    const requestSay: Say | undefined = requestState === undefined ? undefined : { state: requestState, drop: requestWords ?? "", reason: requestReason, pick: requestPick };
    const resourceSay: Say | undefined = resourceState === undefined ? undefined : { state: resourceState, drop: resourceWords ?? "", reason: resourceReason, pick: undefined };
    const time = formatDatePattern("HH:mm", row.at);
    const lane = words.lane(row.lane);
    const meta = booking?.request.type === "some" ? context.requests.get(booking.request.value)?.meta : undefined;
    // A split or partly allocated booking (A71): its allocations' chips, and `+ resource` for what they leave, across the Resource and Load columns.
    const remainder = booking === undefined ? 0 : remainderOf(booking);
    const split = row.kind === "booking" && allocations.length > 0 && (allocations.length > 1 || compareFloat(remainder, 0) > 0);
    // Its status (A43): what it holds, and whether a resource of it needs a look.
    const check = allocations.some(part => { const l = lines.get(part.key); return l !== undefined && (l.over || l.overlap); });
    const status = rowStatus(row.kind, allocations.length > 0, check, draft);
    const select = () => props.select(row.booking !== undefined ? { type: "booking", id: row.booking } : { type: "slot", lane: row.lane, at: row.slotAt.getTime() });
    // A booking's row takes the keyboard a pick in Search Records gives its booking (#1398): focusable for that, no tab stop of its own.
    const given = useBookingFocusTarget<HTMLDivElement>(row.booking);
    const loadText = resource !== undefined && load !== undefined ? board.load(load.fill, resource, unit) : undefined;
    const into = line?.overlap === true && line.next.type === "some" && load?.hold.type === "some"
        ? (load.hold.value.to.getTime() - line.next.value.start.getTime()) / 86_400_000 : undefined;
    // A chip's chevron, and a placeholder whole, open its cell's Chooser.
    const chevron = (label: string) => (isOpen: boolean) => <chakra.button type="button" css={styles.tableChipButton} aria-label={label} title={label} aria-haspopup="listbox"
        onPointerDown={event => event.stopPropagation()}><FontAwesomeIcon icon={isOpen ? faChevronUp : faChevronDown} /></chakra.button>;
    const placeholder = (side: "request" | "resource") => (isOpen: boolean) => <Placeholder props={props} side={side} reserved={row.kind === "reserved"} open={isOpen} button
        say={side === "request" ? requestSay : resourceSay} />;
    const chooser = (side: "request" | "resource", trigger: (isOpen: boolean) => ReactElement, part?: string | null) => editable
        ? <ChoiceCell props={props} row={row} side={side} part={part} open={open === openKey(side, part)} setOpen={setOpen} words={words} trigger={trigger} /> : null;
    const requestLabel = row.kind === "booking" ? `Replace ${code} with another ${one(nouns.request)}` : `Choose ${a(nouns.request)}`;
    const resourceLabel = resource !== undefined ? `Change the ${one(nouns.resource)}` : row.kind === "booking" ? `Choose ${a(nouns.resource)}` : `Reserve ${a(nouns.resource)}`;
    // A resource's marks (A43): ⚠ overlapping, ● over max, ↓ under min.
    const marksOf = (of: ResourceLine | undefined) => <>
        {of?.overlap === true && !of.over && <Box as="span" css={styles.cardMark} data-mark="overlap"><FontAwesomeIcon icon={faTriangleExclamation} aria-label="Overlaps the next job" /></Box>}
        {of?.over === true && <Box as="span" css={styles.cardMark} data-mark="over"><FontAwesomeIcon icon={faCircleExclamation} aria-label="Over max" /></Box>}
        {of?.under === true && !of.over && <Box as="span" css={styles.cardMark} data-mark="under"><FontAwesomeIcon icon={faArrowDown} aria-label="Under minimum" /></Box>}
    </>;
    // A split booking's allocation (A71): its resource and what it holds there — one button, which opens the Chooser that moves it — and its ×.
    // Two allocations and `+ resource` share the Resource and Load columns, 176 + 144px at the Table's least width, so an allocation has no chevron
    // of its own and no marks: its tooltip is its resource's load line, as the Load cell's is (A84), and the row's Status says Check
    // for any resource of it over max or held into its next job (A43).
    const partChip = (part: { key: string; quantity: number }) => {
        const of = context.resources.get(part.key), at = props.loads.get(part.key);
        const name = of?.label ?? part.key, figure = board.quantity(part.quantity, unit);
        const loadLine = of === undefined || at === undefined ? undefined : board.load(at.fill, of, unit);
        const was = committed?.allocations.get(part.key);
        const title = `${name} · ${figure}${loadLine === undefined ? "" : ` · ${loadLine}`}`;
        const inside = <><Box as="span" css={styles.tableChipCode}>{name}</Box><Box as="span" css={styles.tableChipQty}>{figure}</Box></>;
        const face = (isOpen: boolean) => <chakra.button type="button" css={styles.tablePartFace} aria-haspopup="listbox" data-open={isOpen ? "" : undefined}
            aria-label={`Move the ${figure} on ${name} to another ${one(nouns.resource)}`} title={title} onPointerDown={event => event.stopPropagation()}>{inside}</chakra.button>;
        return <Box key={part.key} css={[styles.tableChip, styles.tablePart]} data-allocation-chip="part" data-allocation-part={part.key}
            data-draft={was === undefined || compareFloat(was, part.quantity) !== 0 ? "" : undefined}>
            {chooser("resource", face, part.key) ?? <Box as="span" css={styles.tablePartFace} title={title}>{inside}</Box>}
            {editable && <chakra.button type="button" css={styles.tableChipButton} data-allocation-chip-remove="" aria-label={`Unlink ${code} from ${name}`} title={`Unlink ${code} from ${name}`}
                onPointerDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); if (row.booking !== undefined) commands.unlink(row.booking, part.key); }}>
                <FontAwesomeIcon icon={faXmark} />
            </chakra.button>}
        </Box>;
    };
    // `+ resource` for what the allocations leave (A71): its Chooser links the remainder.
    const remainderWords = `Choose ${a(nouns.resource)} for the ${board.quantity(remainder, unit)} unallocated`;
    const remainderInside = <>
        <Box as="span" css={styles.tableChipIcon} data-icon-role="idle"><FontAwesomeIcon icon={faPlus} /></Box>
        <Box as="span" css={styles.tablePlaceholderText} data-say="idle">{one(nouns.resource)}</Box>
    </>;
    const remainderTrigger = (isOpen: boolean) => <chakra.button type="button" css={styles.tablePlaceholder} data-allocation-placeholder="remainder" data-open={isOpen ? "" : undefined}
        title={remainderWords} aria-label={remainderWords} aria-haspopup="listbox" onPointerDown={event => event.stopPropagation()}>{remainderInside}</chakra.button>;
    return <Box ref={given} css={styles.tableRow} role="row" tabIndex={row.booking !== undefined ? -1 : undefined} data-allocation-row={row.key} data-kind={row.kind}
        data-locked={says !== undefined ? "" : undefined}
        data-columns={shown === 0 ? "none" : undefined} data-selected={selectedAs !== undefined ? "" : undefined} data-draft={draft ? "" : undefined}
        data-conflict={row.booking !== undefined && props.conflicted?.(row.booking) === true ? "" : undefined}
        data-bounds={row.booking !== undefined && props.bounded?.(row.booking) === true ? "" : undefined} onClick={select}>
        <Box as="span" css={styles.tableTime} data-holds={booking !== undefined ? "" : undefined}>{time}</Box>
        <Box as="span" css={styles.tableLane}>{lane}</Box>
        {row.kind === "booking" && booking !== undefined ? <>
            <Box css={styles.tableCell} data-allocation-cell-side="request">
                <Box {...chip} css={styles.tableChip} data-scope="allocation" data-allocation-chip="request" data-draft={draft ? "" : undefined} data-draggable={chip !== undefined ? "" : undefined}
                    data-op={op?.op} data-fill={op === undefined ? undefined : "own"}
                    title={`${op === undefined ? "" : `${op.provenance} · `}${code}${meta?.type === "some" ? ` · ${meta.value}` : ""} · ${board.quantity(booking.quantity, unit)} · ${says ?? "drag onto an empty row to move it"}`}
                    onPointerDown={event => { if (row.booking !== undefined) drag.arm({ kind: "body", booking: row.booking }); chip?.onPointerDown?.(event); refused?.onPointerDown(event); }}>
                    {chip !== undefined ? <Box as="span" css={styles.tableChipIcon} data-icon-role="grip"><FontAwesomeIcon icon={faGripVertical} /></Box>
                        : grips && <Box as="span" css={styles.tableChipIcon} data-icon-role="grip-room" aria-hidden="true" />}
                    <Box as="span" css={styles.tableChipCode}>{code}</Box>
                    {meta?.type === "some" && <Box as="span" css={styles.tableChipMeta}>{meta.value}</Box>}
                    {chooser("request", chevron(requestLabel))}
                    {editable && <chakra.button type="button" css={styles.tableChipButton} data-allocation-chip-remove=""
                        aria-label={committed !== undefined ? `Remove ${code} from the plan · it moves to ${nouns.request.other}` : `Return ${code} to ${nouns.request.other}`}
                        title={committed !== undefined ? `Remove ${code} from the plan · it moves to ${nouns.request.other}` : `Return ${code} to ${nouns.request.other}`}
                        onPointerDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); if (row.booking !== undefined) commands.remove(row.booking); }}>
                        <FontAwesomeIcon icon={faXmark} />
                    </chakra.button>}
                    {source}
                </Box>
            </Box>
            <Box as="span" css={styles.tableUnits}>{board.quantity(booking.quantity, unit)}</Box>
            {Array.from({ length: shown }, (_, i) => { const cell = columns?.[i]; return <Box as="span" key={i} css={styles.tableValue} data-tone={cell?.warn === true ? "warning" : undefined}>{cell?.text}</Box>; })}
        </> : <Box ref={requestDrop} css={[styles.tableCell, styles.tableSpan]} data-allocation-cell-side="request">
            {/* With a request picked, a cell that takes it books it there on a click (A11); its Chooser waits. */}
            {requestSay?.state === "pick" && editable
                ? <Placeholder props={props} side="request" reserved={row.kind === "reserved"} open={false} button say={requestSay} onBook={() => props.book(requestTarget(row))} />
                : chooser("request", placeholder("request")) ?? <Placeholder props={props} side="request" reserved={row.kind === "reserved"} open={false} button={false} say={requestSay} source={source} />}
        </Box>}
        {split && row.booking !== undefined ? <Box ref={resourceDrop} css={[styles.tableCell, styles.tableResourceSpan, styles.tableParts]} data-allocation-cell-side="resource"
            data-allocation-parts="">
            {allocations.map(partChip)}
            {compareFloat(remainder, 0) > 0 && (chooser("resource", remainderTrigger, null)
                ?? <Box css={styles.tablePlaceholder} data-allocation-placeholder="remainder" title={`${board.quantity(remainder, unit)} unallocated`}>{remainderInside}</Box>)}
        </Box> : resource !== undefined && row.booking !== undefined ? <>
            <Box ref={resourceDrop} css={styles.tableCell} data-allocation-cell-side="resource">
                <Box css={styles.tableChip} data-allocation-chip="resource" data-draft={draft ? "" : undefined} data-verdict={resourceSay?.state}
                    data-op={row.kind === "reserved" ? op?.op : undefined} data-fill={row.kind === "reserved" && op !== undefined ? "own" : undefined}
                    title={resourceSay?.state === "refused" && resourceSay.reason !== undefined ? resourceSay.reason
                        : `${row.kind === "reserved" && op !== undefined ? `${op.provenance} · ` : ""}${resource.label}${resource.meta.type === "some" ? ` · ${resource.meta.value}` : ""}`}>
                    <Box as="span" css={styles.tableChipIcon}><FontAwesomeIcon icon={faLink} /></Box>
                    <Box as="span" css={styles.tableChipCode}>{resource.label}</Box>
                    {chooser("resource", chevron(resourceLabel))}
                    {editable && <chakra.button type="button" css={styles.tableChipButton} data-allocation-chip-remove=""
                        aria-label={row.kind === "reserved" ? `Remove the ${one(nouns.reservation)}` : `Unlink ${code} from ${resource.label}`}
                        title={row.kind === "reserved" ? `Remove the ${one(nouns.reservation)}` : `Unlink ${code} from ${resource.label}`}
                        onPointerDown={event => event.stopPropagation()}
                        onClick={event => { event.stopPropagation(); if (row.kind === "reserved") commands.remove(row.booking!); else commands.unlink(row.booking!, resource.key); }}>
                        <FontAwesomeIcon icon={faXmark} />
                    </chakra.button>}
                </Box>
            </Box>
            <Box as="span" css={styles.tableLoad} data-tone={line?.over === true ? "danger" : line?.overlap === true || line?.under === true ? "warning" : undefined}
                title={`${resource.label} · ${loadText}${into === undefined ? "" : ` · ${board.quantity(into, "")} d into the next job`}`}>
                <span>{loadText}</span>
                {marksOf(line)}
            </Box>
        </> : <Box ref={resourceDrop} css={[styles.tableCell, styles.tableResourceSpan]} data-allocation-cell-side="resource">
            {chooser("resource", placeholder("resource")) ?? <Placeholder props={props} side="resource" reserved={false} open={false} button={false} say={resourceSay} />}
        </Box>}
        <Box as="span" css={styles.tableStatus} data-status={status}><Box as="span" css={styles.tableStatusDot} />{status === "Reserved" ? nouns.reserved : status}</Box>
    </Box>;
});

/**
 * A dashed placeholder (A45): `no request` (`no request · reserved`) or `no
 * resource`, in the board's nouns; editable, it is its cell's Chooser's
 * button, the chevron at its end. During a drag it says what a drop does. A
 * panel's table (`panel-table.tsx`) gives its own words, at rest and as its title.
 */
export function Placeholder({ props, side, reserved, open, button, say, onBook, source, words, ...trigger }: {
    props: Pick<TableProps, "styles">; side: "request" | "resource"; reserved: boolean; open: boolean; button: boolean;
    /** What it says at rest, and its title, in place of its own. */
    words?: { readonly idle: string; readonly choose: string } | undefined;
    /** What it says during a drag or a pick (A45). */
    say?: Say | undefined;
    /** With a request picked, its click books it here (A11). */
    onBook?: (() => void) | undefined;
    /** The source a loaded reservation came from, at its end (east-workspace#2079). */
    source?: ReactElement | undefined;
}) {
    const { styles } = props;
    const nouns = useNouns();
    const idle = words?.idle ?? (side === "request" ? `no ${one(nouns.request)}${reserved ? ` · ${lower(nouns.reserved)}` : ""}` : `no ${one(nouns.resource)}`);
    const choose = words?.choose ?? (side === "request" ? `Choose ${a(nouns.request)}, or drag one here from ${nouns.request.other}` : `Choose ${a(nouns.resource)}, or drag one here from ${nouns.resource.other}`);
    // Refused, its reason is its tooltip (A45).
    const title = say?.state === "refused" && say.reason !== undefined ? say.reason : say?.state === "pick" && say.pick !== undefined ? say.pick : choose;
    const inside = <>
        <Box as="span" css={styles.tableChipIcon} data-icon-role="idle"><FontAwesomeIcon icon={side === "request" ? faInbox : faLinkSlash} /></Box>
        <Box as="span" css={styles.tableChipIcon} data-icon-role="refused"><FontAwesomeIcon icon={faXmark} /></Box>
        <Box as="span" css={styles.tablePlaceholderText} data-say="idle">{idle}</Box>
        <Box as="span" css={styles.tablePlaceholderText} data-say="drop">{say?.drop ?? "drop to move here"}</Box>
        <Box as="span" css={styles.tablePlaceholderText} data-say="refused">doesn’t fit</Box>
        {say?.reason !== undefined && <Box as="span" css={styles.tablePlaceholderText} data-say="reason">{say.reason}</Box>}
        {say?.pick !== undefined && <Box as="span" css={styles.tablePlaceholderText} data-say="pick">{say.pick}</Box>}
        {button && onBook === undefined && <Box as="span" css={styles.tableChipIcon} data-icon-role="chevron"><FontAwesomeIcon icon={open ? faChevronUp : faChevronDown} /></Box>}
        {source}
    </>;
    if (onBook !== undefined) {
        return <chakra.button type="button" css={styles.tablePlaceholder} data-allocation-placeholder={side} data-verdict={say?.state} title={title} aria-label={title}
            onClick={event => { event.stopPropagation(); onBook(); }}>{inside}</chakra.button>;
    }
    return button
        ? <chakra.button type="button" {...trigger} css={styles.tablePlaceholder} data-allocation-placeholder={side} data-verdict={say?.state} data-open={open ? "" : undefined} title={title} aria-label={title} aria-haspopup="listbox">{inside}</chakra.button>
        : <Box css={styles.tablePlaceholder} data-allocation-placeholder={side} data-verdict={say?.state} title={title}>{inside}</Box>;
}

/**
 * A Chooser in the shared anchored popover (A48): its trigger, the sections
 * its question was answered with, and what a choice does; its search takes the
 * focus as it opens.
 *
 * @param args - Its identity (`data-allocation-choices`), its label, its trigger, whether it is open, its sections, its search's words and what a choice does
 * @returns The popover
 */
export function ChooserPopover({ id, label, trigger, open, onOpenChange, sections, placeholder, onChoose }: {
    id: string; label: string; trigger: ReactElement; open: boolean; onOpenChange: (open: boolean) => void;
    sections: ChooserSection[]; placeholder: string; onChoose: (key: string) => void;
}) {
    return <SliceEditPopover trigger={trigger} open={open} onOpenChange={onOpenChange} flush label={label}
        initialFocusEl={() => document.querySelector<HTMLElement>(`[data-allocation-choices="${id}"] input`)}>
        <Box data-allocation-choices={id}>
            {open && <Chooser sections={sections} placeholder={placeholder} onChoose={onChoose} />}
        </Box>
    </SliceEditPopover>;
}

/** What a cell's Chooser reads of the board: the day, every request and resource, the fit, the commands, the days it asks of, and what the narrowing shows. */
export type ChoiceScene = Pick<TableProps, "plan" | "context" | "day" | "fit" | "commands" | "without" | "reserving" | "visibleRequests" | "visibleResources">;

/**
 * A cell's chevron and its Chooser (A48, A49): the question the cell asks the
 * fit, its answer's sections, and what a choice does. A split booking's allocation
 * chip moves that allocation, and `+ resource` links the remainder, each asked
 * for the quantity it places (A71, A73). A narrow card's `Book…`, `Reserve…`,
 * `Allocate…` and `Move` are these Choosers on its own trigger (A78).
 *
 * @param args - The board, the row, its side and part, whether it is open, the words and its trigger
 * @returns The Chooser's popover on its trigger
 */
export function ChoiceCell({ props, row, side, part, open, setOpen, words, trigger }: {
    props: ChoiceScene; row: TableRow; side: "request" | "resource";
    /** A resource Chooser's allocation: the row's (`undefined`, its booking's first), an allocation's resource, or the remainder (`null`). */
    part?: string | null | undefined;
    open: boolean; setOpen: (open: Open | undefined) => void; words: ChoiceWords;
    trigger: (open: boolean) => ReactElement;
}) {
    const { plan, context, day, fit, commands } = props;
    const nouns = useNouns();
    const booking = row.booking === undefined ? undefined : plan.bookings.get(row.booking);
    const current = booking === undefined ? undefined : allocationsOf(booking)[0]?.key;
    // The allocation a resource Chooser moves: the row's first, a chip's own, or none for the remainder, which it links.
    const from = part === undefined ? current : part ?? undefined;
    // A free slot's reservation, imagined in it while its Chooser is open (A48): under the key Reserve there would make
    // (ruling 13), made at each asking — the same question while the drafts and the key hold.
    const probe = open && side === "resource" && row.booking === undefined ? props.reserving(row.lane, row.slotAt) : undefined;
    // The question (F1): a request cell takes its row's resource, of the day without its booking; a resource cell places what it moves of
    // its booking — the allocation, or the remainder (A73) — or a reservation in its free slot.
    const question = useMemo((): { ask: FitAsk; of: Day | undefined } | undefined => {
        if (side === "request") {
            if (current === undefined || row.booking === undefined) return undefined;
            return { ask: variant("take", { resource: current }), of: props.without(row.booking) };
        }
        if (row.booking === undefined) return probe === undefined || "unkeyed" in probe ? undefined : probe;
        const quantity = booking === undefined ? 0 : booking.request.type === "none" ? 0 : linkedQuantity(booking, from)?.quantity ?? booking.quantity;
        return { ask: variant("place", { subject: variant("booking", row.booking), quantity }), of: undefined };
        // The question stands for the row's cell and the drafts.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [side, row.booking, current, from, plan, probe]);
    const { ask } = fit;
    useEffect(() => { if (open && question !== undefined) ask(question.ask, question.of); }, [open, question, ask]);
    const answer = question === undefined ? undefined : fit.answer(question.ask, question.of);
    // None coming: a reservation in the slot has no key (ruling 13), the board's fit failed, or the record refused the day this
    // question is asked of (rule 10).
    const failure = probe !== undefined && "unkeyed" in probe ? probe.unkeyed : question === undefined ? undefined : fitFailure(fit, question.ask, question.of);
    // `+ resource` offers the resources its booking is not on: each it is on is an allocation of its own (A71).
    const except = part === null && booking !== undefined ? new Set(booking.allocations.keys()) : undefined;
    const sections: ChooserSection[] = !open ? [] : side === "request"
        ? requestChoices({ plan, context, day, words, booking: row.booking, resource: current, answer, failure, shown: props.visibleRequests })
        : resourceChoices({ context, words, bookingRow: row.kind === "booking", current: from, answer, failure, shown: props.visibleResources, except });
    const close = () => setOpen(undefined);
    const choose = (key: string) => {
        close();
        if (side === "request") {
            if (booking?.request.type === "some" && key === booking.request.value) return;
            if (row.kind === "booking" && row.booking !== undefined) commands.replace(row.booking, key);
            else if (row.kind === "reserved" && row.booking !== undefined) commands.fillWith(row.booking, key);
            else commands.book(key, row.lane, row.slotAt, undefined);
            return;
        }
        if (key === from) return;
        if (row.booking !== undefined) commands.link(row.booking, key, from);
        else commands.reserve(row.lane, row.slotAt, key);
    };
    return <ChooserPopover id={`${row.key}|${openKey(side, part)}`} trigger={trigger(open)} open={open} onOpenChange={next => setOpen(next ? { row: row.key, side, part } : undefined)}
        label={`${side === "request" ? nouns.request.one : nouns.resource.one} · ${words.lane(row.lane)} ${formatDatePattern("HH:mm", row.at)}`}
        sections={sections} placeholder={`Find ${a(side === "request" ? nouns.request : nouns.resource)}`} onChoose={choose} />;
}
