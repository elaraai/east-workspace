/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Table of the board (#2096): each open panel a table of its own,
 * with its own scroll, its columns by what its bookings do.
 *
 * A panel that books lists the plan day's bookings in the board's time bands
 * (`panel-table-rows.ts`): a row a booking, a 36px line an allocation — its
 * resource, when it lands or what is there as it is drawn, and what is there
 * with it — a line for what they leave, and a row for each run of a lane's free
 * bins. A panel that holds is a ledger (`ledger-rows.ts`) over the period: a row
 * a resource, opened to what was there and each move with what is there after.
 *
 * Rows, bands, chips, placeholders and their words are `table.tsx`'s,
 * and so is what a drag or a pick says in a cell; the
 * verdicts, the figures and the commands are the board's (`panels-board.ts`,
 * `panels-drag.ts`). Nothing joins two tables but the rings of what shares the
 * selection's allocation. While Colour by is on (east-workspace#2172) a
 * booking's chip, in either table, is filled with its colour, a swatch before
 * its code; an unsaved one has the swatch alone.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactElement, type ReactNode } from "react";
import { Box, chakra } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faChevronDown, faChevronRight, faChevronUp, faGripVertical, faLink, faPlus, faXmark } from "@fortawesome/free-solid-svg-icons";
import { StringType, equalFor } from "@elaraai/east";
import { useDragEventChip, useDropCell, usePersistedState, useTrackedEvaluation, type DragPayload } from "@elaraai/east-ui-components";
import {
    LoadingFailedLine, PlaceholderShape, VirtualRows, keptRead, useRefusedDrag, useRowsTop, useSlotStyles, type PlaceholderKind,
} from "@elaraai/east-ui-components/internal";
import { ColorWords, useItemDescription } from "../shared/color/describe.js";
import type { PeriodRead } from "../shared/loading.js";
import { SourceTag } from "../shared/source-tag.js";
import { GroupHeading, useGroupCollapse } from "../shared/schedule/group-heading.js";
import { MoveGhost } from "../shared/schedule/move-ghost.js";
import { readRowAnchor, useRowAnchor, type RowAnchor } from "../shared/schedule/row-anchor.js";
import { sourcePart } from "../shared/schedule/visibility.js";
import { remainderOf } from "./actions.js";
import { LandingChooser, ResourceChooser } from "./allocations.js";
import { useBookingFocusTarget } from "./bin-focus.js";
import { bookingChoicesOf } from "./data.js";
import { bookingCode, codeOf } from "./inspector-model.js";
import { binLength } from "./lane-time.js";
import { ledgerKey, ledgerPlace, ledgerRows, ledgerTotals, meterFill, sameMost, type LedgerRow } from "./ledger-rows.js";
import { DAY, allocationWords, compareDate, compareFloat, type AllocationStyles, type Booking, type ResourceRow } from "./model.js";
import { NarrowedEmpty, allocationNarrowed, narrowingText } from "./narrowed.js";
import { NounsContext, a, counted, lower, one } from "./nouns.js";
import type { AllocationBookingOp } from "./optimise.js";
import { askRequests, requestAsk, requestSections, requestsReply } from "./panel-table-choices.js";
import { acrossLine, allocationDrafted, allocationLines, dayBands, landingText, panelBandLine, panelBands, panelRows, rowLines, rowTroubles, type AllocationLine } from "./panel-table-rows.js";
import {
    binNoun, bookingFocusId, bookingLook, colorTitle, dayText, lengthText, opOf, quantityText, resourceRun, runMark, runTitle, startText, timeText, troubleText, whenText, type HolderBoard, type KindBoard, type PanelsBoard,
} from "./panels-board.js";
import { holdsFor, panelDropTarget, panelGripCoord, panelTargetCoord, type PanelGrip, type PanelTarget } from "./panels-drag.js";
import { useRunPlace } from "./run-landing.js";
import type { StockView } from "./stock.js";
import { SummaryLine } from "./summary-band.js";
import { ChooserPopover, Placeholder, UnreadRow, firstUnreadInView, rowOf, sayOf, type Say } from "./table.js";
import { rowStatus, type TableBand, type TableRow } from "./table-rows.js";

const sameKey = equalFor(StringType);

/** The least its columns take, by what a panel's bookings do, or for the ledger (px): the recipe's, under 860px. */
const LEAST = { in: 704, out: 632, across: 690, holds: 648 } as const;
/** Which of its looks a panel that books has: across, its bookings' bins; else what they land, or draw. */
const lookOf = ({ across, flow }: Pick<KindBoard, "across" | "flow">): "in" | "out" | "across" => across ? "across" : flow;
/** What each of the app's columns adds, and the scrollbar every virtual pane keeps the room of (px). */
const APP_COLUMN = 72, SCROLLBAR = 12;
/** A band's and a line's height, and the column heads', the recipe's: the rows are virtualised by them. */
const BAND_H = 38, LINE_H = 36;

/**
 * The least width a panel's table takes: its columns', the app's among them, and its scrollbar's.
 *
 * @param kind - The kind that books into the panel; `undefined` for the panel that holds, whose table is the ledger
 * @param gutter - A scrollbar's width as the browser lays one out (px)
 * @returns The width (px)
 */
export function tableLeast(kind: Pick<KindBoard, "flow" | "value" | "across"> | undefined, gutter: number): number {
    const columns = kind === undefined ? LEAST.holds : LEAST[lookOf(kind)] + kind.value.columns.filter(column => column.table).length * APP_COLUMN;
    return columns + Math.max(SCROLLBAR, gutter);
}

/** One panel's table: its kind's bookings, or its resources' ledger. It fills its parent, and scrolls by itself. */
export function PanelTable({ board, slot }: { readonly board: PanelsBoard; readonly slot: string }) {
    const kind = board.kinds.find(({ lanes }) => sameKey(lanes, slot)), holder = board.holderOf(kind?.holder ?? slot);
    if (holder === undefined) return null;
    return <Box css={board.styles.panelTable} data-allocation-panel-table={slot}>
        <SummaryLine board={board} slot={slot} />
        <NounsContext.Provider value={(kind ?? holder.kinds[0]!).value.labels}>
            {kind === undefined ? <Ledger board={board} holder={holder} /> : <Bookings board={board} kind={kind} holder={holder} />}
        </NounsContext.Provider>
    </Box>;
}

// ── The pane both tables are drawn in ──

const readAnchor = keptRead.record<{ rows?: RowAnchor | undefined }>({ rows: keptRead.optional(readRowAnchor) });
const NO_ANCHOR: { rows?: RowAnchor | undefined } = {};

/** Props of {@link Pane}. */
interface PaneProps {
    readonly board: PanelsBoard;
    /** The panel's slot, its table's kind, and a kind whose narrowing it is under. */
    readonly slot: string;
    readonly look: "in" | "out" | "across" | "holds";
    readonly kind: KindBoard;
    /** How many of the app's columns it has. */
    readonly shown: number;
    readonly head: ReactElement;
    readonly rows: readonly { readonly key: string }[];
    readonly sizes: readonly number[];
    /** The row the board's follow is at; `-1` for none. */
    readonly place: number;
    /** Whether that row may still come: its time is being read, or its band is opening. */
    readonly awaited: boolean;
    /** Whether a run of the app's optimiser changed what a row says, by its index. */
    readonly changed: (index: number) => boolean;
    /** Clears the narrowing that leaves nothing to show; `undefined` where none does. */
    readonly clear: (() => void) | undefined;
    readonly renderRow: (index: number) => ReactNode;
}

/** A panel's table: its heads over its rows, virtualised, resting where it was left, and following what the board brings into view. */
function Pane({ board, slot, look, kind, shown, head, rows, sizes, place, awaited, changed, clear, renderRow }: PaneProps) {
    const { styles, follow, read, drag, storageKey } = board;
    const { state: anchor, setState: setAnchor } = usePersistedState<{ rows?: RowAnchor | undefined }>(`${storageKey}.${slot}.anchor`, NO_ANCHOR, readAnchor);
    const onAnchor = useCallback((rested: RowAnchor) => setAnchor(was => ({ ...was, rows: rested })), [setAnchor]);
    // A table opened to show a row of its does not go back to where it was left.
    const [saved] = useState(() => follow.nonce > 0 && place >= 0 ? undefined : anchor.rows);
    const chrome = kind.value.slice.type === "some" ? kind.value.slice.value : undefined;
    const query = narrowingText(kind.value, bookingChoicesOf(sourcePart(chrome, kind.slot))), settled = !board.retained;
    const narrowing = useMemo(() => ({ query, settled }), [query, settled]);
    const { restore, onAnchorChange } = useRowAnchor(rows, saved, onAnchor, true, narrowing);
    const getItemKey = useCallback((index: number) => rows[index]!.key, [rows]);
    // What the board brings into view is a third from the top, once: a row in view stays where it is (A12).
    const pane = useRef<HTMLDivElement | null>(null), served = useRef(0);
    useLayoutEffect(() => {
        const el = pane.current;
        if (el === null || follow.nonce <= served.current || (place < 0 && awaited)) return;
        served.current = follow.nonce;
        if (place < 0) return;
        const y = sizes.slice(0, place).reduce((sum, size) => sum + size, 0), view = el.clientHeight - LINE_H;
        if (y < el.scrollTop || y + sizes[place]! > el.scrollTop + view) el.scrollTop = Math.max(0, Math.round((y - view / 3) / LINE_H) * LINE_H);
    }, [follow.nonce, place, awaited, sizes]);
    useRunPlace(board.runPlaces, slot, { pane, pinned: LINE_H, changed: () => {
        let top = 0;
        return sizes.flatMap((height, i) => { const at = top; top += height; return changed(i) ? [{ top: at, height }] : []; });
    } });
    const vars = { "--allocation-columns": shown, "--allocation-request-span": 2 + shown } as CSSProperties;
    return <Box css={styles.table} style={vars} data-allocation-table="" data-panel-table={look} data-columns={shown === 0 ? "none" : undefined}
        data-allocation-drag={drag.grip?.type} data-allocation-unread={read.state === "held" ? undefined : read.state}>
        {rows.length === 0 ? <>{head}{clear !== undefined && <NarrowedEmpty styles={styles} clear={clear} />}</>
            : <VirtualRows fillParent height={undefined} maxHeight={undefined} rootCss={styles.tablePane} minWidth="var(--allocation-table-least)" scrollElRef={pane}
                headerZIndex={4} header={head} count={rows.length} getItemKey={getItemKey} sizes={sizes} measureRows={false}
                onAnchorChange={onAnchorChange} restoreAnchor={restore} renderRow={renderRow} />}
    </Box>;
}

/** The column heads: each its words, ending in an ellipsis where they are longer than their column. */
function Heads({ styles, columns }: { styles: AllocationStyles; columns: readonly { readonly text: string; readonly end?: boolean; readonly status?: boolean; readonly wide?: boolean }[] }) {
    return <Box css={styles.tableHead} data-allocation-table-head="">
        {columns.map(({ text, end, status, wide }, i) => <Box as="span" key={i} css={wide === true ? styles.tableResourceSpan : undefined} data-align={end === true ? "end" : undefined} title={text}>
            {status === true ? <Box as="span" data-status-word="">{text}</Box> : text}
        </Box>)}
    </Box>;
}

/** Whether a press is on the row itself: one in a popover a cell of it opened reaches the row through React's tree alone. */
const onRow = (event: MouseEvent<HTMLElement>): boolean => event.target instanceof Node && event.currentTarget.contains(event.target);

/** Whether a kind's allocations say one thing of their resource, its day's load: it keeps no stock, and nothing lands at a time of its own. */
const loadAlone = (kind: KindBoard, holder: HolderBoard): boolean => !holder.stocked && !kind.value.booking.landing;

/** A lane's name. */
const laneName = (kind: KindBoard, lane: string): string => kind.value.lanes.find(({ key }) => sameKey(key, lane))?.label ?? lane;

/** Whether a booking takes an edit in its row: the board does, its own day does, and nothing locks it. */
const takesEdit = (board: PanelsBoard, kind: KindBoard, id: string): boolean => board.editable && kind.commands.canEdit(id) && kind.commands.bookingLocked(id) === undefined;

// ── A panel that books ──

type Line = { readonly kind: "band"; readonly key: string; readonly band: TableBand } | { readonly kind: "unread"; readonly key: string; readonly band: TableBand }
    | { readonly kind: "row"; readonly key: string; readonly band: TableBand; readonly row: TableRow };

/** Whether what the board brings into view is a row of this kind's table: the booking, or the free run holding the place selected. */
function wanted({ follow, selection }: PanelsBoard, kind: KindBoard, row: TableRow): boolean {
    if (follow.thing !== undefined) return sameKey(follow.thing.slot, kind.lanes) && row.booking !== undefined && sameKey(row.booking, follow.thing.key);
    return selects(selection, kind, row);
}

/** Whether a row is the selection's own: its booking's, or the free run holding the place selected. */
function selects(selection: PanelsBoard["selection"], kind: KindBoard, row: TableRow): boolean {
    if (selection === undefined || selection.type === "resource" || !sameKey(selection.kind, kind.slot)) return false;
    if (selection.type === "booking") return row.booking !== undefined && sameKey(row.booking, selection.id);
    return row.until !== undefined && sameKey(row.lane, selection.lane) && compareDate(row.at, selection.at) <= 0 && compareDate(selection.at, row.until) < 0;
}

/** When a row starts, in its cell: a time of day; across, its day, or in bins under a day, which its band names, its time. */
const cellTime = (kind: KindBoard, at: Date, range: PanelsBoard["range"]): string => !kind.across || (kind.bin < DAY && compareDate(at, range.from) >= 0) ? timeText(at) : dayText(at);

/** The plan day's bookings of a kind, by band; or, of a panel run across, the period's, by the day they start. */
function Bookings({ board, kind, holder }: { board: PanelsBoard; kind: KindBoard; holder: HolderBoard }) {
    const { payload, styles, day, read, follow, drag, storageKey } = board, { value, domain, context, commands, today } = kind, { labels } = value;
    const { across, bin } = kind, { from, to } = board.range, panel = payload.panels.find(({ slot }) => sameKey(slot, kind.lanes))!, count = holder.bins.length;
    const starts = useMemo(() => across ? dayBands(from, to) : payload.table.bands, [across, from, to, payload.table.bands]), opens = across ? from : day;
    const rows = useMemo(() => panelRows({
        day, hours: panel.hours, bin, lanes: value.lanes.map(({ key, offset }) => ({ key, offset: across ? 0 : binLength(offset) })), today: today.plan.bookings, plan: kind.plan.bookings, bands: starts,
        ...(across ? { across: { from, count } } : {}),
    }), [day, panel, bin, across, from, count, value.lanes, today.plan, kind.plan, starts]);
    const lanes = kind.lanesShown.keys, resources = holder.shown.keys, requests = kind.requestsShown.keys;
    const bands = useMemo(() => panelBands(rows, today.plan, opens, starts, { lanes, resources, requests }), [rows, today.plan, opens, starts, lanes, resources, requests]);
    const { collapsed, toggle, open } = useGroupCollapse(`${storageKey}.${kind.lanes}.table`);
    // A day not read yet, or whose read failed (#1398): its bands, and one placeholder row in each.
    const unread = read.state !== "held";
    const lines = useMemo((): Line[] => bands.flatMap((band): Line[] => [{ kind: "band", key: `band:${band.key}`, band }, ...(collapsed.includes(band.key) ? []
        : unread ? [{ kind: "unread" as const, key: `unread:${band.key}`, band }] : band.rows.map(row => ({ kind: "row" as const, key: row.key, band, row })))]), [bands, collapsed, unread]);
    const sizes = useMemo(() => lines.map(line => line.kind === "band" ? BAND_H : line.kind === "unread" ? LINE_H
        : LINE_H * (across ? 1 : rowLines(line.row.booking === undefined ? undefined : today.plan.bookings.get(line.row.booking)))), [lines, today.plan, across]);
    // The app's columns, each booking's text and tone over its row, through its callbacks (§6).
    const shown = useMemo(() => value.columns.filter(column => column.table), [value.columns]);
    const readColumns = useCallback(() => {
        const out = new Map<string, { text: string; warn: boolean }[]>();
        for (const [id, booking] of today.plan.bookings) {
            if (booking.request.type !== "some") continue;
            const bytes = domain.encodeRow(booking.row);
            out.set(id, shown.map(({ text, tone }) => {
                const said = tone.type === "some" ? tone.value(bytes) : undefined;
                return { text: text(bytes), warn: said?.type === "some" && (said.value.type === "warning" || said.value.type === "danger") };
            }));
        }
        return out;
    }, [today.plan, domain, shown]);
    const { result } = useTrackedEvaluation(readColumns), cells = result.ok ? result.value : undefined;
    // Whether a drag takes one of the day's chips: they draw a grip, and one that draws none keeps its room.
    const grips = drag.enabled && [...today.plan.bookings].some(([id, booking]) => booking.request.type === "some" && commands.bookingLocked(id) === undefined);
    // A thing brought into view is shown whatever band it is in: its band opens for it, once.
    const place = lines.findIndex(line => line.kind === "row" && wanted(board, kind, line.row)), opened = useRef(0);
    const folded = place >= 0 || unread || follow.thing === undefined ? undefined : bands.find(band => collapsed.includes(band.key) && band.rows.some(row => wanted(board, kind, row)))?.key;
    useEffect(() => {
        if (unread || follow.nonce <= opened.current) return;
        opened.current = follow.nonce;
        if (folded !== undefined) open(folded);
    }, [unread, follow.nonce, folded, open]);
    const lands = kind.flow === "in";
    const tail = across ? [{ text: `Per ${one(binNoun(bin))}` }, { text: binNoun(bin).other }, { text: "Left over" }] : [
        { text: labels.resource.one }, ...(loadAlone(kind, holder) ? [{ text: "Load", wide: true }] : [{ text: lands ? payload.stock.in : "There" }, { text: !lands ? "Leaves" : holder.stocked ? payload.stock.name : "Load" }])];
    const head = <Heads styles={styles} columns={[{ text: across ? "From" : "Time" }, { text: labels.lane.one }, { text: labels.request.one }, { text: labels.quantity, end: true }, ...shown.map(({ label }) => ({ text: label })),
        ...tail, { text: "Status", status: true }]} />;
    const unreadKinds: PlaceholderKind[] = ["date", "label", "chip", "number", ...shown.map((): PlaceholderKind => "text"), "chip", "text", "aggregate", "enum"];
    const narrowed = allocationNarrowed(value, { lanes: kind.lanesShown.chosen, resources: holder.shown.chosen, requests: kind.requestsShown.chosen });
    return <Pane board={board} slot={kind.lanes} look={lookOf(kind)} kind={kind} shown={shown.length} head={head} rows={lines} sizes={sizes} place={place} awaited={unread || folded !== undefined} clear={narrowed?.clear}
        changed={index => { const line = lines[index]!; return line.kind === "row" && line.row.booking !== undefined && opOf(board, kind, line.row.booking) !== undefined; }}
        renderRow={index => {
            const line = lines[index]!, { band } = line;
            if (line.kind === "band") {
                const isFolded = collapsed.includes(band.key), run = board.lit && band.rows.some(row => row.booking !== undefined && opOf(board, kind, row.booking) !== undefined);
                return <GroupHeading scope="allocation" group={{ key: band.key, label: band.label }} styles={styles} collapsed={isFolded} toggle={toggle}>
                    {unread ? read.state === "pending" && <PlaceholderShape kind="count" index={index} /> : <>
                        <Box as="span" css={styles.bandCount} data-allocation-band-count="" data-opn={run ? "" : undefined}>{band.bookings + band.reserved}</Box>
                        <Box as="span" css={styles.groupMeta}>{panelBandLine(band, context.unit, isFolded, labels.reserved)}</Box>
                    </>}
                </GroupHeading>;
            }
            if (line.kind === "unread") return <UnreadRow styles={styles} band={band} index={index} lines={lines} read={read} shown={shown.length} kinds={unreadKinds} />;
            const booking = line.row.booking === undefined ? undefined : today.plan.bookings.get(line.row.booking);
            return line.row.booking === undefined || booking === undefined ? <FreeRow board={board} kind={kind} row={line.row} shown={shown.length} />
                : across ? <AcrossRow board={board} kind={kind} holder={holder} row={line.row} id={line.row.booking} booking={booking} columns={cells?.get(line.row.booking)} shown={shown.length} grips={grips} />
                : <BookingRow board={board} kind={kind} holder={holder} row={line.row} id={line.row.booking} booking={booking} columns={cells?.get(line.row.booking)} shown={shown.length} grips={grips} />;
        }} />;
}

/** What a row of a panel that books is drawn from. */
interface RowPart { readonly board: PanelsBoard; readonly kind: KindBoard; readonly row: TableRow }

/** A cell a drop is taken at: the target it stands for, and the drags it is no place for. */
function DropCell({ board, target, side, refuses, span, line, children }: {
    board: PanelsBoard; target: PanelTarget; side: "request" | "resource";
    /** The drags the cell is no destination of. */
    refuses?: PanelGrip["type"] | undefined;
    span?: boolean; line?: CSSProperties | undefined; children: ReactNode;
}) {
    const { drag, styles } = board, { veto, options } = panelDropTarget(drag, target);
    const accepts = (payload: DragPayload) => { const grip = drag.gripOfPayload(payload); return grip !== undefined && grip.type !== refuses; };
    const ref = useDropCell(drag.enabled ? panelTargetCoord(drag.surface, target) : null, false, veto, undefined, { ...options, accepts });
    return <Box ref={ref} css={span === true ? [styles.tableCell, styles.tableSpan] : styles.tableCell} style={line} data-allocation-cell-side={side}>{children}</Box>;
}

/** A row's status: its word under a dot, and in its title what is wrong with it. */
function Status({ styles, status, word, troubles, style }: { styles: AllocationStyles; status: string; word: string; troubles?: readonly string[]; style?: CSSProperties }) {
    return <Box css={styles.tableStatus} data-status={status} style={style} title={[word, ...troubles ?? []].join(" · ")}>
        <Box as="span" css={styles.tableStatusDot} /><Box as="span" data-status-word="">{word}</Box>
    </Box>;
}

/** What a lane takes: a booking moved, or a request or a booking the drafts removed from the Library. */
type Booked = { readonly type: "body"; readonly kind: string; readonly booking: string } | Extract<PanelGrip, { type: "request" | "removed" }>;
/** Whether what is dragged, or the card picked, is something a kind books: its bookings and its requests, never another kind's. */
const booksHere = (grip: PanelGrip | undefined, kind: KindBoard): grip is Booked =>
    grip !== undefined && (grip.type === "body" || grip.type === "request" || grip.type === "removed") && sameKey(grip.kind, kind.slot);

/** The code of a Library card, as a cell's words name it. */
function cardCode(kind: KindBoard, grip: Extract<PanelGrip, { type: "request" | "removed" }>): string {
    if (grip.type === "request") return codeOf(kind.context, grip.request);
    const booking = kind.held.bookings.get(grip.booking);
    return booking === undefined ? grip.booking : bookingCode(kind.context, booking, kind.value.labels);
}

/** What a request cell with nothing booked in it says of a drag or a pick, and what a click with a card picked does there. */
function sayAt(board: PanelsBoard, kind: KindBoard, target: PanelTarget): { say: Say | undefined; onBook: (() => void) | undefined } {
    const { drag } = board, { subject } = drag;
    // A resource holds a free run's first bin for no request yet, as it does a free bin of the panel.
    if (target.type === "lane" && holdsFor(kind, subject)) {
        const picked = drag.grip === undefined ? board.holderOf(subject.slot)?.byKey.get(subject.resource)?.label ?? subject.resource : undefined;
        const say = sayOf(drag.verdict(subject, target), "drop to reserve here", picked === undefined ? undefined : `click to reserve ${picked} here`);
        return { say, onBook: say?.state === "pick" ? () => { board.drop(subject, target); } : undefined };
    }
    if (!booksHere(subject, kind) || (subject.type === "body" && drag.grip === undefined)) return { say: undefined, onBook: undefined };
    const verdict = drag.verdict(subject, target), picked = drag.grip === undefined && subject.type !== "body" ? cardCode(kind, subject) : undefined;
    const say = sayOf(verdict, subject.type === "body" ? "drop to move here" : "drop to book here", picked === undefined ? undefined : `click to book ${picked} here`);
    return { say, onBook: say?.state === "pick" ? () => { verdict.run?.(); } : undefined };
}

/** A chip's chevron: it opens its cell's Chooser. */
const chevron = (styles: AllocationStyles, label: string) => (isOpen: boolean) => <chakra.button type="button" css={styles.tableChipButton} aria-label={label} title={label} aria-haspopup="listbox"
    onPointerDown={event => event.stopPropagation()}><FontAwesomeIcon icon={isOpen ? faChevronUp : faChevronDown} /></chakra.button>;

/** A chip's ×. */
function Remove({ styles, label, onRemove }: { styles: AllocationStyles; label: string; onRemove: () => void }) {
    return <chakra.button type="button" css={styles.tableChipButton} data-allocation-chip-remove="" aria-label={label} title={label}
        onPointerDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); onRemove(); }}><FontAwesomeIcon icon={faXmark} /></chakra.button>;
}

/** The Chooser of a row's request: a free run's books there, a booking's replaces it, a reservation's fills it. */
function RequestChooser({ board, kind, row, trigger }: RowPart & { trigger: (open: boolean) => ReactElement }) {
    const { fit, commands, value } = kind, [open, setOpen] = useState(false);
    // The question stands for the row's booking and the kind as drafted.
    const ask = useMemo(() => open ? requestAsk(kind, row.booking) : undefined, [open, kind, row.booking]);
    useEffect(() => { if (ask !== undefined) askRequests(fit, ask); }, [ask, fit]);
    const booking = row.booking === undefined ? undefined : kind.plan.bookings.get(row.booking);
    const sections = open ? requestSections(kind, { lane: row.lane, at: row.at, booking: row.booking }, board.day, ask, ask === undefined ? undefined : requestsReply(fit, ask)) : [];
    const choose = (key: string) => {
        setOpen(false);
        if (row.booking === undefined) commands.book(key, row.lane, row.at, undefined);
        else if (booking?.request.type === "none") commands.fillWith(row.booking, key);
        else if (booking?.request.type === "some" && !sameKey(key, booking.request.value)) commands.replace(row.booking, key);
    };
    return <ChooserPopover id={`${kind.slot}|${row.key}|request`} trigger={trigger(open)} open={open} onOpenChange={setOpen}
        label={`${value.labels.request.one} · ${laneName(kind, row.lane)} ${startText(kind, row.at)}`} sections={sections} placeholder={`Find ${a(value.labels.request)}`} onChoose={choose} />;
}

/** A run of a lane's free bins: a drop, a pick's click and its Chooser each book there. */
function FreeRow({ board, kind, row, shown }: RowPart & { shown: number }) {
    const { styles } = board, { labels } = kind.value, lane = laneName(kind, row.lane), time = startText(kind, row.at), long = row.until!.getTime() - row.at.getTime();
    const target: PanelTarget = { type: "lane", kind: kind.slot, lane: row.lane, at: row.at }, { say, onBook } = sayAt(board, kind, target);
    const words = { idle: `free for ${kind.across ? counted(Math.round(long / kind.bin), binNoun(kind.bin)) : lengthText(long)}`, choose: `Choose ${a(labels.request)} for ${lane} ${kind.across ? "from" : "at"} ${time}${board.narrow ? "" : ", or drag one here"}` };
    const placeholder = (isOpen: boolean, button: boolean) => <Placeholder styles={styles} side="request" reserved={false} open={isOpen} button={button} say={say} words={words} />;
    const editable = board.editable && kind.commands.canEdit();
    return <Box css={styles.tableRow} role="row" data-allocation-row={row.key} data-kind="free" data-selected={selects(board.selection, kind, row) ? "" : undefined}
        onClick={event => { if (onRow(event)) board.inspect({ type: "slot", kind: kind.slot, lane: row.lane, at: row.at }); }}>
        <Box css={styles.tableTime}>{cellTime(kind, row.at, board.range)}</Box>
        <Box css={styles.tableLane} title={lane}>{lane}</Box>
        <DropCell board={board} target={target} side="request" refuses={kind.across || kind.fit.takes === undefined ? "resource" : undefined} span>
            {!editable ? placeholder(false, false) : onBook !== undefined
                ? <Placeholder styles={styles} side="request" reserved={false} open={false} button say={say} words={words} onBook={onBook} />
                : <RequestChooser board={board} kind={kind} row={row} trigger={isOpen => placeholder(isOpen, true)} />}
        </DropCell>
        <Status styles={styles} status="Free" word="Free" style={{ gridColumn: 8 + shown }} />
    </Box>;
}

/** A booking's request: a chip that drags its booking, its Chooser, and × to take it off the plan. */
function RequestChip({ board, kind, row, id, booking, draft, grips, meta, op }: RowPart & { id: string; booking: Booking; draft: boolean; grips: boolean; meta: string | undefined; op: AllocationBookingOp | undefined }) {
    const { styles, drag } = board, { commands, context, value: { labels } } = kind, code = bookingCode(context, booking, labels), quantity = quantityText(booking.quantity, context.unit);
    const lock = commands.bookingLocked(id), editable = takesEdit(board, kind, id), draggable = drag.enabled && editable, label = `${code} · ${quantity}`;
    const ghost = useMemo(() => <MoveGhost styles={styles} label={label} />, [styles, label]);
    const from = useMemo(() => draggable ? panelGripCoord(drag.surface, { type: "body", kind: kind.slot, booking: id }) : null, [draggable, drag.surface, kind.slot, id]);
    const chip = useDragEventChip(from, ghost, false, label);
    // Where nothing but its lock stops a drag, a drag of the chip says so at the row.
    const refused = useRefusedDrag(drag.enabled ? lock : undefined, rowOf);
    const origin = commands.bookingOrigin(id), says = commands.bookingSays(id), committed = kind.held.bookings.has(id), look = bookingLook(board, kind, id, draft), worn = useSlotStyles("itemColor");
    const title = colorTitle(runTitle(op, `${code}${meta === undefined ? "" : ` · ${meta}`} · ${quantity}${says !== undefined ? ` · ${says}` : board.narrow ? "" : " · drag onto an empty row to move it"}`), look);
    const described = useItemDescription(look?.said, chip, title, true);
    return <Box {...chip} {...look?.props} aria-describedby={described.describedBy} css={look === undefined ? styles.tableChip : [styles.tableChip, worn.card]} data-scope="allocation" data-allocation-chip="request" data-draft={draft ? "" : undefined} data-draggable={chip !== undefined ? "" : undefined}
        data-linked={board.linked(kind.slot, id)} {...runMark(op)} title={title}
        onPointerDown={event => { drag.arm({ type: "body", kind: kind.slot, booking: id }); chip?.onPointerDown?.(event); refused?.onPointerDown(event); }}>
        {chip !== undefined ? <Box as="span" css={styles.tableChipIcon} data-icon-role="grip"><FontAwesomeIcon icon={faGripVertical} /></Box>
            : grips && <Box as="span" css={styles.tableChipIcon} data-icon-role="grip-room" aria-hidden="true" />}
        {look?.swatch !== undefined && <Box as="span" css={worn.swatch} {...look.swatch} />}
        <Box as="span" css={styles.tableChipCode}>{code}</Box>
        {meta !== undefined && <Box as="span" css={styles.tableChipMeta}>{meta}</Box>}
        {editable && <RequestChooser board={board} kind={kind} row={row} trigger={chevron(styles, `Replace ${code} with another ${one(labels.request)}`)} />}
        {editable && <Remove styles={styles} label={committed ? `Remove ${code} from the plan · it moves to ${labels.request.other}` : `Return ${code} to ${labels.request.other}`} onRemove={() => commands.remove(id)} />}
        {origin !== undefined && <Box as="span" css={styles.tableSource} data-allocation-source=""><SourceTag origin={origin} says={says} size="item" /></Box>}
        {described.words}
    </Box>;
}

/** A booking: its request, and a line an allocation. */
function BookingRow({ board, kind, holder, row, id, booking, columns, shown, grips }: RowPart & {
    holder: HolderBoard; id: string; booking: Booking; columns: readonly { text: string; warn: boolean }[] | undefined; shown: number; grips: boolean;
}) {
    const { styles, day, drag } = board, { commands, context, value: { labels }, domain, held } = kind, { unit } = context;
    const committed = held.bookings.get(id), draft = committed === undefined || !domain.sameBooking(committed, booking), reserved = booking.request.type === "none";
    const lines = allocationLines(kind, holder, id, booking, day), remainder = remainderOf(booking), rest = compareFloat(remainder, 0) > 0, troubles = rowTroubles(holder, booking, day, labels.reserved);
    // Its Status says Check where one of its resources is in trouble that day, or its own line is, whichever day it lands.
    const check = troubles.length > 0 || lines.some(({ figure }) => figure.tone === "danger");
    const status = rowStatus(row.kind, lines.length > 0, check, draft), count = rowLines(booking), says = commands.bookingSays(id), editable = takesEdit(board, kind, id);
    const selected = selects(board.selection, kind, row), code = bookingCode(context, booking, labels), given = useBookingFocusTarget<HTMLDivElement>(bookingFocusId(kind.slot, id));
    const request = booking.request.type === "some" ? context.requests.get(booking.request.value) : undefined, target: PanelTarget = { type: "booking", kind: kind.slot, booking: id };
    // What a resource's drag does to it, marked where it does it: on what is unallocated, else on its largest allocation.
    const verdict = drag.grip?.type === "resource" ? drag.verdict(drag.grip, target) : undefined, say = verdict === undefined || verdict.caption === "already on it" ? undefined : sayOf(verdict, "drop to link", undefined);
    // A line's cells stand in its own columns: the first line's fall into them in order.
    const at = (line: number, column: number): CSSProperties | undefined => line === 0 ? undefined : { "--cell-line": line + 1, gridColumnStart: column + shown } as CSSProperties;
    // One cell over the two columns after its resource.
    const wide = (line: number): CSSProperties | undefined => line === 0 ? undefined : { "--cell-line": line + 1, gridColumn: `${6 + shown} / span 2` } as CSSProperties, alone = loadAlone(kind, holder);
    // What a run of the optimiser did to it (#1409), while it is still the run's draft: on its request's chip, or a reservation's resource's.
    const op = opOf(board, kind, id);
    const part = { board, kind, id, code, editable, split: lines.length > 1 || (lines.length > 0 && rest), selected };
    const cells = (line: AllocationLine, i: number): ReactElement[] => [
        <DropCell key={`${line.key}:resource`} board={board} target={target} side="resource" line={at(i, 5)}><ResourceChip {...part} holder={holder} line={line} say={i === 0 && !rest ? say : undefined} op={reserved && i === 0 ? op : undefined} /></DropCell>,
        ...(alone ? [] : [kind.flow === "in" ? <Lands key={`${line.key}:lands`} {...part} holder={holder} line={line} style={at(i, 6)} />
            : <Box key={`${line.key}:there`} css={styles.tableLoad} style={at(i, 6)} data-tone={line.there?.tone} data-quiet={line.there?.quiet === true ? "" : undefined} data-allocation-there=""><span>{line.there?.text}</span></Box>]),
        <Box key={`${line.key}:figure`} css={alone ? [styles.tableLoad, styles.tableResourceSpan] : styles.tableLoad} style={alone ? wide(i) : at(i, 7)} data-tone={line.figure.tone} data-quiet={line.figure.quiet ? "" : undefined} data-allocation-figure="" title={`${line.name}: ${line.figure.text}`}>
            <span>{line.figure.text}</span></Box>,
    ];
    const left = `${quantityText(remainder, unit)} unallocated`, choose = `Choose ${a(labels.resource)} for the ${left}`;
    const restCells = (line: number): ReactElement[] => [
        <DropCell key="rest:resource" board={board} target={target} side="resource" line={at(line, 5)}><Rest {...part} linked={lines.length > 0} choose={rest ? choose : `Choose ${a(labels.resource)}`} say={say} /></DropCell>,
        <Box key="rest:text" css={[styles.tableLoad, styles.tableResourceSpan]} style={wide(line)} data-tone="warning"
            data-allocation-rest="" title={rest ? left : undefined}><span>{rest ? left : ""}</span></Box>,
    ];
    return <Box ref={given} css={styles.tableRow} role="row" tabIndex={-1} style={count > 1 ? { "--row-lines": count } as CSSProperties : undefined} data-lines={count > 1 ? count : undefined}
        data-allocation-row={row.key} data-kind={row.kind} data-locked={says !== undefined ? "" : undefined} data-selected={selected ? "" : undefined} data-draft={draft ? "" : undefined}
        data-conflict={kind.conflicted(id) ? "" : undefined} data-bounds={kind.bounded(id) ? "" : undefined}
        onClick={event => { if (onRow(event)) board.inspect({ type: "booking", kind: kind.slot, id }); }}>
        <Box css={styles.tableTime} data-holds="">{timeText(row.at)}</Box>
        <Box css={styles.tableLane}>{laneName(kind, row.lane)}</Box>
        {reserved ? <DropCell board={board} target={target} side="request" span><ReservedRequest board={board} kind={kind} row={row} id={id} editable={editable} target={target} /></DropCell> : <>
            <DropCell board={board} target={target} side="request">
                <RequestChip board={board} kind={kind} row={row} id={id} booking={booking} draft={draft} grips={grips} meta={request?.meta.type === "some" ? request.meta.value : undefined} op={op} />
            </DropCell>
            <Box css={styles.tableUnits}>{quantityText(booking.quantity, unit)}</Box>
            {Array.from({ length: shown }, (_, i) => <Box key={i} css={styles.tableValue} data-tone={columns?.[i]?.warn === true ? "warning" : undefined}>{columns?.[i]?.text}</Box>)}
        </>}
        {lines[0] === undefined ? restCells(0) : cells(lines[0], 0)}
        <Status styles={styles} status={status} word={status === "Reserved" ? labels.reserved : status} troubles={troubles} />
        {lines.slice(1).flatMap((line, i) => cells(line, i + 1))}
        {lines.length > 0 && rest && restCells(lines.length)}
    </Box>;
}

/** A booking of a panel run across: its request, how much is in each of its bins, how many it has, and what is in none. */
function AcrossRow({ board, kind, holder, row, id, booking, columns, shown, grips }: RowPart & {
    holder: HolderBoard; id: string; booking: Booking; columns: readonly { text: string; warn: boolean }[] | undefined; shown: number; grips: boolean;
}) {
    const { styles } = board, { commands, context, value: { labels }, domain, held } = kind, committed = held.bookings.get(id), draft = committed === undefined || !domain.sameBooking(committed, booking);
    const line = acrossLine(kind, holder, booking), status = rowStatus(row.kind, true, line.over.length > 0, draft), reserved = booking.request.type === "none", says = commands.bookingSays(id), lane = laneName(kind, row.lane);
    const request = booking.request.type === "some" ? context.requests.get(booking.request.value) : undefined, target: PanelTarget = { type: "booking", kind: kind.slot, booking: id };
    const given = useBookingFocusTarget<HTMLDivElement>(bookingFocusId(kind.slot, id));
    return <Box ref={given} css={styles.tableRow} role="row" tabIndex={-1} data-allocation-row={row.key} data-kind={row.kind} data-locked={says !== undefined ? "" : undefined} data-selected={selects(board.selection, kind, row) ? "" : undefined}
        data-draft={draft ? "" : undefined} data-conflict={kind.conflicted(id) ? "" : undefined} data-bounds={kind.bounded(id) ? "" : undefined}
        onClick={event => { if (onRow(event)) board.inspect({ type: "booking", kind: kind.slot, id }); }}>
        <Box css={styles.tableTime} data-holds="">{cellTime(kind, row.at, board.range)}</Box>
        <Box css={styles.tableLane} title={lane}>{lane}</Box>
        {reserved ? <DropCell board={board} target={target} side="request" span><ReservedRequest board={board} kind={kind} row={row} id={id} editable={takesEdit(board, kind, id)} target={target} /></DropCell> : <>
            <DropCell board={board} target={target} side="request">
                <RequestChip board={board} kind={kind} row={row} id={id} booking={booking} draft={draft} grips={grips} meta={request?.meta.type === "some" ? request.meta.value : undefined} op={opOf(board, kind, id)} />
            </DropCell>
            <Box css={styles.tableUnits}>{quantityText(booking.quantity, context.unit)}</Box>
            {Array.from({ length: shown }, (_, i) => <Box key={i} css={styles.tableValue} data-tone={columns?.[i]?.warn === true ? "warning" : undefined}>{columns?.[i]?.text}</Box>)}
        </>}
        <Box css={styles.tableLoad} data-tone={line.over.length > 0 ? "danger" : undefined} data-allocation-amounts="" title={[line.amounts, ...line.over].join(" · ")}><span>{line.amounts}</span></Box>
        <Box css={styles.tableLoad} data-allocation-length=""><span>{line.length}</span></Box>
        <Box css={styles.tableLoad} data-tone={line.left === undefined ? undefined : "warning"} data-allocation-rest=""><span>{line.left}</span></Box>
        <Status styles={styles} status={status} word={status === "Reserved" ? labels.reserved : status} troubles={line.over} />
    </Box>;
}

/** A reservation's request cell: nothing booked in it yet, its Chooser and a drop each fill it. */
function ReservedRequest({ board, kind, row, id, editable, target }: RowPart & { id: string; editable: boolean; target: PanelTarget }) {
    const { styles } = board, { say, onBook } = sayAt(board, kind, target), origin = kind.commands.bookingOrigin(id);
    const source = origin === undefined ? undefined : <Box as="span" css={styles.tableSource} data-allocation-source=""><SourceTag origin={origin} says={kind.commands.bookingSays(id)} size="item" /></Box>;
    if (!editable) return <Placeholder styles={styles} side="request" reserved open={false} button={false} say={say} source={source} />;
    if (onBook !== undefined) return <Placeholder styles={styles} side="request" reserved open={false} button say={say} onBook={onBook} />;
    return <RequestChooser board={board} kind={kind} row={row} trigger={isOpen => <Placeholder styles={styles} side="request" reserved open={isOpen} button say={say} />} />;
}

/** What a line of a booking's row is drawn from. */
interface LinePart { readonly board: PanelsBoard; readonly kind: KindBoard; readonly id: string; readonly code: string; readonly editable: boolean; readonly split: boolean; readonly selected: boolean }

/** An allocation's resource: its Chooser moves it, its × unlinks it, and with others beside it, it says how much is there. */
function ResourceChip({ board, kind, id, code, editable, split, selected, holder, line, say, op }: LinePart & { holder: HolderBoard; line: AllocationLine; say: Say | undefined; op: AllocationBookingOp | undefined }) {
    const { styles } = board, { labels } = kind.value, quantity = quantityText(line.quantity, holder.unit), meta = holder.byKey.get(line.key)?.meta;
    const title = say?.state === "refused" && say.reason !== undefined ? say.reason : `${line.name}${meta?.type === "some" ? ` · ${meta.value}` : ""}${split ? ` · ${quantity}` : ""}`;
    const change = split ? `Move the ${quantity} on ${line.name} to another ${one(labels.resource)}` : `Change the ${one(labels.resource)}`;
    return <Box css={styles.tableChip} data-allocation-chip={split ? "part" : "resource"} data-allocation-part={line.key} data-draft={line.draft ? "" : undefined} data-linked={selected ? "direct" : undefined}
        data-verdict={say?.state} {...runMark(op)} title={runTitle(op, title)}>
        {!split && <Box as="span" css={styles.tableChipIcon}><FontAwesomeIcon icon={faLink} /></Box>}
        <Box as="span" css={styles.tableChipCode}>{line.name}</Box>
        {split && <Box as="span" css={styles.tableChipQty}>{quantity}</Box>}
        {editable && <ResourceChooser board={board} kind={kind} id={id} from={line.key} trigger={chevron(styles, change)} />}
        {editable && <Remove styles={styles} label={`Unlink ${code} from ${line.name}`} onRemove={() => kind.commands.unlink(id, line.key)} />}
    </Box>;
}

/** When something lands, or moves: a button that sets a later landing, where its kind has one, else its words. */
function LandsButton({ board, kind, id, code, editable, resource, name, text, title }: Pick<LinePart, "board" | "kind" | "id" | "code" | "editable"> & { resource: string; name: string; text: string; title: string }) {
    if (!editable || !kind.value.booking.landing) return <span title={title}>{text}</span>;
    const { styles, payload } = board, label = `${code} ${lower(payload.stock.in)} on ${name} ${title} · choose a later bin`;
    return <LandingChooser board={board} kind={kind} id={id} resource={resource} trigger={() => <chakra.button type="button" css={styles.tableLands} data-allocation-lands={resource} aria-haspopup="listbox"
        aria-label={label} title={label}><span>{text}</span><FontAwesomeIcon icon={faChevronDown} /></chakra.button>} />;
}

/** The cell that says when an allocation lands, by its bin. */
function Lands({ holder, line, style, ...part }: LinePart & { holder: HolderBoard; line: AllocationLine; style: CSSProperties | undefined }) {
    const { board } = part, text = landingText(holder, line.at, board.day, board.period);
    return <Box css={board.styles.tableLoad} style={style} data-allocation-landing=""><LandsButton {...part} resource={line.key} name={line.name} text={text} title={text} /></Box>;
}

/** What a booking has on no resource: `+ resource` after its allocations, or `no resource` for a booking on none. */
function Rest({ board, kind, id, editable, linked, choose, say }: LinePart & { linked: boolean; choose: string; say: Say | undefined }) {
    const { styles } = board, { labels } = kind.value;
    if (!linked) {
        const trigger = (isOpen: boolean, button: boolean) => <Placeholder styles={styles} side="resource" reserved={false} open={isOpen} button={button} say={say} words={{ idle: `no ${one(labels.resource)}`, choose }} />;
        return editable ? <ResourceChooser board={board} kind={kind} id={id} from={undefined} trigger={isOpen => trigger(isOpen, true)} /> : trigger(false, false);
    }
    const inside = <><Box as="span" css={styles.tableChipIcon} data-icon-role="idle"><FontAwesomeIcon icon={faPlus} /></Box><Box as="span" css={styles.tablePlaceholderText} data-say="idle">{one(labels.resource)}</Box></>;
    const title = say?.state === "refused" && say.reason !== undefined ? say.reason : choose;
    return editable ? <ResourceChooser board={board} kind={kind} id={id} from={undefined} trigger={isOpen => <chakra.button type="button" css={styles.tablePlaceholder} data-allocation-placeholder="remainder"
        data-verdict={say?.state} data-open={isOpen ? "" : undefined} title={title} aria-label={choose} aria-haspopup="listbox">{inside}</chakra.button>} />
        : <Box css={styles.tablePlaceholder} data-allocation-placeholder="remainder">{inside}</Box>;
}

// ── A panel that holds: its ledger ──

/** The meter's two looks: what is there, and more than the most. */
interface Meters { readonly brand: AllocationStyles; readonly danger: AllocationStyles }
/** What a row of the ledger is drawn from. */
interface LedgerPart { readonly board: PanelsBoard; readonly holder: HolderBoard; readonly meters: Meters }

/** A figure's tone in the ledger: none there to have, or more than its most. */
const figureTone = (value: number, max: number): "danger" | undefined => compareFloat(value, 0) < 0 || compareFloat(value, max) > 0 ? "danger" : undefined;

/** A resource's figures through the period: its bookings as they land and are drawn, and what is there after each. */
function Ledger({ board, holder }: { board: PanelsBoard; holder: HolderBoard }) {
    const { styles, payload, read, follow, focus, selection } = board, { slot, unit, resources, stocked } = holder, kind = holder.kinds[0]!, unread = read.state !== "held";
    const brand = useSlotStyles("meter", { thickness: "md", tone: "brand" }) as unknown as AllocationStyles, danger = useSlotStyles("meter", { thickness: "md", tone: "danger" }) as unknown as AllocationStyles;
    const visible = holder.shown.keys, shown = resources.filter(({ key }) => visible.type === "none" || visible.value.has(key));
    const views = new Map(shown.flatMap(({ key }): [string, StockView][] => { const view = holder.stock(key); return view === undefined ? [] : [[key, view]]; }));
    const rows = ledgerRows(shown.map(({ key }) => key), new Set(shown.flatMap(({ key }) => board.isOpen(slot, key) ? [key] : [])), views);
    // Not read yet, a row for each resource all the same: its name is known, its figures are placeholders.
    const lines = rows.map(row => ({ kind: unread ? "unread" as const : row.kind, key: ledgerKey(row), row })), sizes = useMemo(() => Array<number>(rows.length).fill(LINE_H), [rows.length]);
    const { thing } = follow, booking = thing === undefined && selection?.type === "booking" ? selection : undefined;
    const at: Iterable<string> = thing !== undefined ? (sameKey(thing.slot, slot) ? [thing.key] : []) : focus !== undefined && sameKey(focus.slot, slot) ? focus.keys : [];
    const most = sameMost(resources), narrowed = allocationNarrowed(kind.value, { lanes: false, resources: holder.shown.chosen, requests: false });
    const head = <Heads styles={styles} columns={[{ text: holder.noun.one }, { text: "When" }, { text: "Booked" }, { text: "In", end: true }, { text: "Out", end: true }, { text: stocked ? payload.stock.name : "Load", end: true },
        { text: `Of ${most === undefined ? "max" : quantityText(most, unit)}` }]} />;
    const part: LedgerPart = { board, holder, meters: { brand, danger } };
    return <Pane board={board} slot={slot} look="holds" kind={kind} shown={0} head={head} rows={lines} sizes={sizes} place={ledgerPlace(rows, at, booking)} awaited={unread} clear={narrowed?.clear}
        changed={index => { const { row } = lines[index]!; return row.kind === "resource" && resourceRun(board, holder, row.key); }} renderRow={index => {
        const { row } = lines[index]!;
        if (row.kind === "resource") {
            const resource = holder.byKey.get(row.key)!;
            return unread ? <LedgerUnread {...part} resource={resource} index={index} lines={lines} read={read} />
                : stocked ? <ResourceLedger {...part} resource={resource} row={row} view={views.get(row.key)} /> : <ResourceLoad {...part} resource={resource} />;
        }
        return row.kind === "before" ? <BeforeRow {...part} row={row} /> : <MoveRow {...part} row={row} />;
    }} />;
}

/** How full a resource is, of its most. */
function Meter({ board, holder, meters, value, max, says }: LedgerPart & { value: number; max: number; says: string }) {
    const { styles } = board, meter = compareFloat(value, max) > 0 ? meters.danger : meters.brand, label = `${says}: ${quantityText(value, "")} of ${quantityText(max, holder.unit)}`;
    return <Box css={[styles.tableCell, styles.ledgerMeter]} role="img" aria-label={label} title={label} data-allocation-meter="">
        <Box css={meter.track}><Box css={meter.fill} style={{ width: `${meterFill(value, max) * 100}%` }} /></Box>
    </Box>;
}

/** A resource's name, after its caret where it has moves to open to. */
function LedgerName({ board, holder, resource, open }: Omit<LedgerPart, "meters"> & { resource: ResourceRow; open: boolean | undefined }) {
    const { styles, focus, selection } = board, focused = focus !== undefined && sameKey(focus.slot, holder.slot) && focus.keys.has(resource.key), says = `${open === true ? "Close" : "Open"} ${resource.label}`;
    // Closed, it stands for the selected booking's own move; open, that move's row has the ring.
    const linked = focused && selection?.type === "booking" && open !== true;
    return <Box css={[styles.tableCell, styles.ledgerName]}>
        {open === undefined ? <Box css={styles.ledgerCaret} aria-hidden="true" /> : <chakra.button type="button" css={styles.ledgerCaret} data-allocation-caret="" aria-expanded={open} aria-label={says} title={says}
            onClick={event => { event.stopPropagation(); board.toggleRow(holder.slot, resource.key); }}><FontAwesomeIcon icon={open ? faChevronDown : faChevronRight} /></chakra.button>}
        <Box as="span" css={styles.resourceName} data-linked={linked ? "direct" : undefined} title={resource.label}>{resource.label}</Box>
    </Box>;
}

/** The row of a resource: what every one of them is drawn on. */
function ResourceShell({ board, holder, resource, children }: Omit<LedgerPart, "meters"> & { resource: ResourceRow; children: ReactNode }) {
    const { focus } = board, focused = focus !== undefined && sameKey(focus.slot, holder.slot) && focus.keys.has(resource.key);
    return <Box css={board.styles.tableRow} role="row" data-allocation-resource={resource.key} data-kind="resource" data-selected={focused ? "" : undefined}
        onClick={event => { if (onRow(event)) board.inspect({ type: "resource", slot: holder.slot, key: resource.key }); }}>{children}</Box>;
}

/** What a resource is, in its row's second cell: its trouble, else its own line. */
const metaOf = (resource: ResourceRow): string => resource.meta.type === "some" ? resource.meta.value : "";

/** A resource of the ledger: what landed on it and was drawn over the period, and what it has as the period ends. */
function ResourceLedger({ resource, row, view, ...part }: LedgerPart & { resource: ResourceRow; row: Extract<LedgerRow, { kind: "resource" }>; view: StockView | undefined }) {
    const { board, holder } = part, { styles } = board, { unit } = holder, totals = view === undefined ? undefined : ledgerTotals(view), trouble = troubleText(view, unit, board.period);
    const line = trouble ?? metaOf(resource), booked = totals === undefined ? "" : holder.kinds.flatMap(kind => { const n = totals.kinds.get(kind.slot); return n === undefined ? [] : [counted(n, kind.value.labels.request)]; }).join(" · ");
    const end = board.period === "day" ? "day" : board.period;
    return <ResourceShell board={board} holder={holder} resource={resource}>
        <LedgerName board={board} holder={holder} resource={resource} open={row.moves === 0 ? undefined : row.open} />
        <Box css={styles.tableLoad} data-tone={trouble === undefined ? undefined : "danger"} title={line} data-allocation-ledger-line=""><span>{line}</span></Box>
        <Box css={styles.tableLoad} title={booked}><span>{row.moves === 0 ? "nothing booked" : booked}</span></Box>
        <Box css={styles.tableUnits}>{totals !== undefined && compareFloat(totals.in, 0) > 0 ? `+${quantityText(totals.in, "")}` : ""}</Box>
        <Box css={styles.tableUnits}>{totals !== undefined && compareFloat(totals.out, 0) > 0 ? quantityText(-totals.out, "") : ""}</Box>
        <Box css={styles.tableUnits} data-tone={view === undefined ? undefined : figureTone(view.left, resource.max)} data-opn={resourceRun(board, holder, resource.key) ? "" : undefined}>{view === undefined ? "" : quantityText(view.left, "")}</Box>
        {view === undefined ? <Box /> : <Meter {...part} value={view.left} max={resource.max} says={`${resource.label} at the ${end}’s end`} />}
    </ResourceShell>;
}

/** A resource that keeps no stock: what it holds on the plan day. */
function ResourceLoad({ resource, ...part }: LedgerPart & { resource: ResourceRow }) {
    const { board, holder } = part, { styles, day } = board, kind = holder.kinds[0]!, load = holder.loads?.get(resource.key), fill = load?.fill ?? 0, n = Number(load?.bookings ?? 0n);
    const line = load === undefined ? undefined : allocationWords().line(day, resource, load, holder.unit, lower(kind.value.labels.reserved)), text = line?.text ?? metaOf(resource);
    return <ResourceShell board={board} holder={holder} resource={resource}>
        <LedgerName board={board} holder={holder} resource={resource} open={undefined} />
        <Box css={styles.tableLoad} data-tone={line?.over === true ? "danger" : line?.overlap === true || line?.under === true ? "warning" : undefined} title={text} data-allocation-ledger-line=""><span>{text}</span></Box>
        <Box css={styles.tableLoad}><span>{n === 0 ? "nothing booked" : counted(n, kind.value.labels.booking)}</span></Box>
        <Box /><Box />
        <Box css={styles.tableUnits} data-tone={figureTone(fill, resource.max)} data-opn={resourceRun(board, holder, resource.key) ? "" : undefined}>{quantityText(fill, "")}</Box>
        <Meter {...part} value={fill} max={resource.max} says={`${resource.label} on ${dayText(day)}`} />
    </ResourceShell>;
}

/** What each of the ledger's columns after the name draws while its time is not read. */
const LEDGER_UNREAD: readonly PlaceholderKind[] = ["text", "text", "number", "number", "number", "aggregate"];

/** A resource whose time is not read yet: its name, and its figures' placeholders; or, the first in view, why the read failed. */
function LedgerUnread({ board, holder, resource, index, lines, read }: LedgerPart & { resource: ResourceRow; index: number; lines: readonly { readonly kind: string }[]; read: PeriodRead }) {
    const { styles } = board, says = useRowsTop(top => read.state === "failed" && index === firstUnreadInView(lines, top)), failure = says && read.state === "failed" ? read : undefined;
    return <ResourceShell board={board} holder={holder} resource={resource}>
        <LedgerName board={board} holder={holder} resource={resource} open={undefined} />
        {failure !== undefined ? <Box css={styles.tableReadLine} style={{ gridColumn: "2 / -1" }} data-allocation-read-line="failed"><LoadingFailedLine message={failure.message} retry={{ onRetry: failure.retry }} /></Box>
            : LEDGER_UNREAD.map((kind, i) => <Box key={i} css={styles.tableUnreadCell} data-align={kind === "number" ? "end" : undefined}>{read.state === "pending" && <PlaceholderShape kind={kind} index={index + i} />}</Box>)}
    </ResourceShell>;
}

/** When a move is, seen from the period: its time in a day, its day in a week or a month. */
const momentText = (board: PanelsBoard, at: Date): string => board.period === "day" ? whenText(at, board.day) : dayText(at);

/** What an open resource had before anything moved in the period. */
function BeforeRow({ row, ...part }: LedgerPart & { row: Extract<LedgerRow, { kind: "before" }> }) {
    const { board, holder } = part, { styles, payload } = board, max = holder.byKey.get(row.resource)?.max ?? 0, from = holder.bins[0]?.from;
    return <Box css={[styles.tableRow, styles.ledgerRow]} role="row" data-kind="before" data-allocation-before={row.resource}
        onClick={event => { if (onRow(event)) board.inspect({ type: "resource", slot: holder.slot, key: row.resource }); }}>
        <Box css={styles.ledgerTree} />
        <Box css={styles.tableLoad}><span>{from === undefined ? "" : momentText(board, from)}</span></Box>
        <Box css={styles.tableLoad} data-quiet=""><span>{payload.stock.before}</span></Box>
        <Box /><Box />
        <Box css={styles.tableUnits} data-tone={figureTone(row.quantity, max)}>{quantityText(row.quantity, "")}</Box>
        <Meter {...part} value={row.quantity} max={max} says={payload.stock.before} />
    </Box>;
}

/** One move of an open resource: when, its booking, how much, and what is there after it. */
function MoveRow({ row, ...part }: LedgerPart & { row: Extract<LedgerRow, { kind: "move" }> }) {
    const worn = useSlotStyles("itemColor");
    const { board, holder } = part, { styles, selection } = board, { move, after, resource } = row, kind = board.kindOf(move.kind), booking = kind?.plan.bookings.get(move.booking);
    if (kind === undefined || booking === undefined) return null;
    const id = move.booking, { commands } = kind, row_ = holder.byKey.get(resource), max = row_?.max ?? 0, name = row_?.label ?? resource, lands = move.flow.type === "in", editable = takesEdit(board, kind, id);
    const selected = selection?.type === "booking" && sameKey(selection.kind, kind.slot) && sameKey(selection.id, id), lane = laneName(kind, booking.lane), when = whenText(booking.at, move.at);
    const origin = commands.bookingOrigin(id), says = commands.bookingSays(id), quantity = quantityText(move.quantity, holder.unit), text = momentText(board, move.at), op = opOf(board, kind, id);
    const draft = allocationDrafted(kind.held, id, booking, resource), look = bookingLook(board, kind, id, draft);
    return <Box css={[styles.tableRow, styles.ledgerRow]} role="row" data-kind="move" data-allocation-move={ledgerKey(row)} data-locked={says !== undefined ? "" : undefined} data-selected={selected ? "" : undefined}
        onClick={event => { if (onRow(event)) board.inspect({ type: "booking", kind: kind.slot, id }); }}>
        <Box css={styles.ledgerTree} data-last={row.last ? "" : undefined} />
        <Box css={styles.tableLoad}>{lands ? <LandsButton board={board} kind={kind} id={id} code={move.label} editable={editable} resource={resource} name={name} text={text} title={landingText(holder, move.at, board.day, board.period)} />
            : <span>{text}</span>}</Box>
        <Box css={styles.tableCell}>
            <Box {...look?.props} css={look === undefined ? styles.tableChip : [styles.tableChip, worn.card]} data-allocation-chip="request" data-draft={draft ? "" : undefined} data-linked={selected ? "direct" : board.linked(kind.slot, id)}
                {...runMark(op)} title={colorTitle(runTitle(op, says ?? `${move.label} · ${quantity} · ${lands ? "from" : "to"} ${lane} ${when}`), look)}>
                {look?.swatch !== undefined && <Box as="span" css={worn.swatch} {...look.swatch} />}
                <Box as="span" css={styles.tableChipCode}>{move.label}</Box>
                <Box as="span" css={styles.tableChipMeta}>{`${lane} · ${when}`}</Box>
                {editable && <Remove styles={styles} label={`Unlink ${move.label} from ${name}`} onRemove={() => commands.unlink(id, resource)} />}
                {origin !== undefined && <Box as="span" css={styles.tableSource} data-allocation-source=""><SourceTag origin={origin} says={says} size="item" /></Box>}
                <ColorWords said={look?.said} />
            </Box>
        </Box>
        <Box css={styles.tableUnits}>{lands ? `+${quantityText(move.quantity, "")}` : ""}</Box>
        <Box css={styles.tableUnits}>{lands ? "" : quantityText(-move.quantity, "")}</Box>
        <Box css={styles.tableUnits} data-tone={figureTone(after, max)}>{quantityText(after, "")}</Box>
        <Meter {...part} value={after} max={max} says={`After ${move.label}`} />
    </Box>;
}
