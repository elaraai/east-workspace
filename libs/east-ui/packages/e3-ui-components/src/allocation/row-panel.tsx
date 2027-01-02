/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A panel that books across: the period across, a row a lane, a card a
 * booking over the bins it takes, how much of it is in each written there —
 * a delivery's window over a warehouse's days, tonnes a day. Bookings that
 * overlap stand one under another, the row as tall as they need. Its bins
 * share the panel's width down to 96px each (`panel-across.tsx`).
 *
 * - An amount is typed where it is written: a double click on it, or Enter,
 *   F2 or a digit on the card, opens the field a Plan's cells are typed in
 *   (`amount-field.tsx`) over its bin; Tab moves along the booking's
 *   bins. A bin takes from nothing to what the others leave.
 * - A card's drag moves it, the bin it was picked up by under the pointer; a
 *   drag of either end stretches it, a whole bin at a time. Where it would
 *   land is drawn, with the amounts it would have there.
 * - What is over a lane's most in a bin is flagged there, and never refused.
 * - While Colour by is on (east-workspace#2172) a card is filled with its
 *   booking's colour, a swatch before its code; an unsaved one, or the one
 *   selected, has the swatch alone. Its total gives way before its code is
 *   cut: each bin says its own amount.
 *
 * @packageDocumentation
 */

import {
    memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject,
} from "react";
import { Box, chakra } from "@chakra-ui/react";
import { StringType, equalFor } from "@elaraai/east";
import { takeKey, useDragEventChip, useDragEventEdge, useDropCell, type CellCoord, type DragPayload } from "@elaraai/east-ui-components";
import { VirtualRows, useRefusedDrag, useSlotStyles } from "@elaraai/east-ui-components/internal";
import type { CellFieldMove } from "../shared/cell-field.js";
import { useItemDescription } from "../shared/color/describe.js";
import { MoveGhost } from "../shared/schedule/move-ghost.js";
import { SourceTag } from "../shared/source-tag.js";
import { NowLine } from "../shared/time/now-line.js";
import { AmountField, typedKey, useTypedInView } from "./amount-field.js";
import { amountsOf, laneTotals, mostIn, overBins, quantityStep, shareOut, stretched, type OverBin } from "./amounts.js";
import { remainderOf } from "./actions.js";
import { amountOver, amountRange } from "./allocations-model.js";
import { cardStyle } from "./bin-bar.js";
import { useBookingFocusTarget } from "./bin-focus.js";
import { bookingCode } from "./inspector-model.js";
import { binsOf } from "./lane-time.js";
import type { ShownLanes } from "./lane-panel.js";
import { WeekGround } from "./load-row.js";
import { compareDate, compareFloat, type Booking } from "./model.js";
import { NarrowedEmpty } from "./narrowed.js";
import { a, lower } from "./nouns.js";
import { AcrossHead, DayColumn, PendingBar, useAcross, type DaySpan } from "./panel-across.js";
import type { PanelPlaces } from "./panel-places.js";
import { acrossRows, acrossSpan, freeStack, type AcrossCard, type AcrossRow } from "./panel-rows.js";
import { binNoun, binText, bookingFocusId, bookingLook, colorTitle, mostText, opOf, quantityText, runMark, runTitle, startText, type HolderBoard, type KindBoard, type PanelsBoard } from "./panels-board.js";
import { binsOfRequest, panelDropTarget, panelGripCoord, panelLaneCoord, panelLaneDrop, panelTargetCoord, type PanelGrip, type PanelTarget } from "./panels-drag.js";
import { CardBar } from "./panels-over.js";
import { ReadLine } from "./read-line.js";
import { SummaryBand } from "./summary-band.js";
import { LABEL_W, ROW_H } from "./timeline-layout.js";

const sameKey = equalFor(StringType);
/** A bin at its least: the panel scrolls sideways before its bins are narrower (px). */
export const ROW_BIN_LEAST = 96;

/** Props of {@link RowPanel}. */
export interface RowPanelProps {
    readonly board: PanelsBoard;
    readonly kind: KindBoard;
    /** Its lanes, as what they take. */
    readonly holder: HolderBoard;
    readonly shown: ShownLanes;
    /** Whether what the period's read says is said here: a failure, or a period with nothing in it. */
    readonly says: boolean;
    readonly root: RefObject<HTMLElement | null>;
    readonly places: PanelPlaces;
}

/** The amount being typed: whose, in which of its bins, and the key that opened the field. */
interface Typing { readonly id: string; readonly bin: number; readonly seed: string | undefined }

/** What every row reads of its panel. */
interface RowScope {
    readonly board: PanelsBoard; readonly kind: KindBoard; readonly holder: HolderBoard; readonly now: number | undefined; readonly today: DaySpan | undefined;
    readonly typing: Typing | undefined; readonly type: (next: Typing | undefined) => void;
    /** Gives a booking's card the keyboard back. */
    readonly home: (id: string) => void;
    /** The first lane drawn, whose bar has no room over it, and the last, whose field has none under it for what it refuses. */
    readonly first: string | undefined; readonly last: string | undefined;
}

/** The panel (see the module docs). */
export function RowPanel({ board, kind, holder, shown, says, root, places }: RowPanelProps) {
    const { styles, read, period, follow, selection } = board, { bins, scale } = holder, { labels } = kind.value;
    const requests = kind.requestsShown.keys;
    const rows = useMemo(() => acrossRows({ lanes: shown.keys, bookings: kind.today.plan.bookings, bins, bin: kind.bin,
        shows: ({ request }) => requests.type !== "some" || request.type === "none" || requests.value.has(request.value) }), [shown.keys, kind, bins, requests]);
    const tops = useMemo(() => { let top = 0; return rows.map(({ stacks }) => { const at = top; top += stacks * ROW_H; return at; }); }, [rows]);
    // What is followed into view (A12): the booking selected, or what a search named; else the lane selected.
    const wanted = follow.thing !== undefined ? (sameKey(follow.thing.slot, kind.lanes) ? follow.thing.key : undefined)
        : selection?.type === "booking" && sameKey(selection.kind, kind.slot) ? selection.id : selection?.type === "resource" ? selection.key : undefined;
    const at = wanted === undefined ? -1 : rows.findIndex(({ key, cards }) => sameKey(key, wanted) || cards.some(({ id }) => sameKey(id, wanted))), card = rows[at]?.cards.find(({ id }) => sameKey(id, wanted!));
    const to = at < 0 ? undefined : { top: tops[at]! + (card?.stack ?? 0) * ROW_H, height: ROW_H };
    const { pane, room, plot, now, today, start } = useAcross({ board, slot: kind.lanes, bins, scale, least: ROW_BIN_LEAST, root, places, to, when: card === undefined ? undefined : bins[card.from]?.from,
        changed: () => rows.flatMap(({ cards }, i) => cards.flatMap(({ id, stack }) => opOf(board, kind, id) === undefined ? [] : [{ top: tops[i]! + stack * ROW_H, height: ROW_H }])) });

    const [typing, type] = useState<Typing>();
    // A field whose booking has gone, or takes no edit any more, closes.
    const open = typing !== undefined && kind.commands.canEdit(typing.id) && kind.commands.bookingLocked(typing.id) === undefined && rows.some(({ cards }) => cards.some(({ id }) => sameKey(id, typing.id))) ? typing : undefined;
    const home = useCallback((id: string) => {
        const el = [...(pane.current?.querySelectorAll<HTMLElement>("[data-allocation-card]") ?? [])].find(of => sameKey(of.dataset.allocationCard ?? "", id));
        el?.focus({ preventScroll: true });
    }, [pane]);
    // The bin typed in is brought into view, clear of the labels.
    const typed = open === undefined ? undefined : rows.flatMap(({ cards }) => cards).find(({ id }) => sameKey(id, open.id)), typedBin = typed === undefined ? -1 : typed.from + open!.bin - typed.first;
    useTypedInView({ pane, room, plot }, bins.length, typedBin);

    const sizes = useMemo(() => rows.map(({ stacks }) => stacks * ROW_H), [rows]), getItemKey = useCallback((index: number) => rows[index]!.key, [rows]);
    const chosen = board.slots.get(kind.lanes)?.source, names = useMemo(() => bins.map(bin => binText(bins, bin)), [bins]);
    if (rows.length === 0 && chosen?.chosen === true && chosen.clear !== undefined) return <NarrowedEmpty styles={styles} clear={chosen.clear} />;
    const nothing = read.state === "held" && !board.notStarted && kind.today.plan.bookings.size === 0, under = kind.bin < 86_400_000;
    const scope: RowScope = { board, kind, holder, now, today, typing: open, type, home, first: rows[0]?.key, last: rows.length > 1 ? rows[rows.length - 1]?.key : undefined };
    return <VirtualRows fillParent height={undefined} maxHeight={undefined} rootCss={styles.resourcePane} minWidth={`calc(${LABEL_W}px + ${bins.length * ROW_BIN_LEAST}px)`} scrollElRef={pane} headerZIndex={6}
        count={rows.length} getItemKey={getItemKey} sizes={sizes} measureRows={false}
        header={<><AcrossHead board={board} slot={kind.lanes} bins={bins} scale={scale} start={start} captions={[under || period === "day" ? "Day" : "Week", labels.lane.one]} units={under || period === "day" ? "day" : "week"} />
            <SummaryBand board={board} slot={kind.lanes} columns={names} beside="labels"><DayColumn board={board} today={today} /></SummaryBand></>}
        overlay={says ? <ReadLine board={board} pane={pane} across empty={!nothing ? undefined : { message: `No ${labels.booking.other.toLowerCase()} here yet`,
            hint: board.editable && !board.narrow ? `Drag ${a(labels.request)} onto ${a(labels.lane)}` : undefined }} /> : undefined}
        renderRow={index => <LaneRow scope={scope} row={rows[index]!} ghosts={shown.run.ghosts} />} />;
}

/** How many bins into a lane a point is, and the bin under it: the panel's own, however far it has scrolled. */
const binsAt = (el: HTMLElement, x: number, count: number): number => { const box = el.getBoundingClientRect(); return (x - box.left) / box.width * count; };
const binUnder = (el: HTMLElement, x: number, count: number): number => Math.max(0, Math.min(count - 1, Math.floor(binsAt(el, x, count))));

/** What a panel shows of a booking: how many of its bins, and how many are before the period. */
function shownSpan(booking: Booking, bins: HolderBoard["bins"], bin: number): { readonly wide: number; readonly hidden: number } {
    const { from, bins: takes } = acrossSpan(booking, bins, bin), hidden = Math.max(0, -from);
    return { wide: Math.max(1, Math.min(bins.length, from + takes) - Math.max(0, from)), hidden };
}

/** A lane's row: its name and what it takes in a bin, or how far one is over it; its bookings; and one drop cell under them all. */
function LaneRow({ scope, row, ghosts }: { readonly scope: RowScope; readonly row: AcrossRow; readonly ghosts: ShownLanes["run"]["ghosts"] }) {
    const { board, kind, holder, now, today, typing } = scope, { styles, drag, pick, selection } = board, { bins, unit } = holder, { bin } = kind;
    const resource = holder.byKey.get(row.key), plot = useRef<HTMLDivElement | null>(null), max = resource?.max ?? 0;
    const totals = useMemo(() => laneTotals(kind.today.plan.bookings.values(), row.key, bins, bin), [kind, row.key, bins, bin]), over = useMemo(() => overBins(totals, max), [totals, max]);
    const said = over[0] === undefined ? mostText(kind, max, unit) : overText(scope, over);
    // In full in its title, each bin of them, after the most it takes.
    const inFull = over.length === 0 ? said : [mostText(kind, max, unit), ...over.map(({ bin: at, by }) => `${quantityText(by, unit)} over on ${startText(kind, bins[at]!.from)}`)].join(" · ");
    const selected = selection?.type === "resource" && sameKey(selection.slot, kind.lanes) && sameKey(selection.key, row.key);
    const select = () => board.inspect({ type: "resource", slot: kind.lanes, key: row.key });
    const from = bins[0]?.from.getTime() ?? 0;
    // One cell under every booking of the lane: a drop's bin is the one under the pointer, less the bins of the card before it —
    // or, with the keyboard, which carries a card by its middle, the one its middle leaves it starting in.
    const coordOf = (x: number, payload: DragPayload, keyboard: boolean): CellCoord => {
        const grip = drag.gripOfPayload(payload), el = plot.current, under = el === null ? 0 : binUnder(el, x, bins.length);
        const booking = grip?.type === "body" ? kind.plan.bookings.get(grip.booking) : undefined, span = booking === undefined ? undefined : shownSpan(booking, bins, bin);
        // One that starts in the period stays in it.
        const at = span === undefined ? under : keyboard && el !== null ? Math.round(binsAt(el, x, bins.length) - span.wide / 2) - span.hidden : Math.max(under - drag.pickedAt(), Math.min(0, -span.hidden));
        return panelLaneCoord(drag.surface, kind.slot, row.key, new Date(from + at * bin));
    };
    const { veto, options } = panelLaneDrop(drag);
    // Where an arrow key takes a drag: a card a bin on, by its middle; an end of one a bin on, by its grip; what is booked here, the next bin.
    const stops = (): number[] => {
        const el = plot.current, box = el?.getBoundingClientRect(), { grip } = drag;
        if (el === null || box === undefined) return [];
        const wide = box.width / bins.length, booking = grip?.type === "body" ? kind.plan.bookings.get(grip.booking) : undefined;
        if (booking !== undefined) { const half = shownSpan(booking, bins, bin).wide / 2; return bins.flatMap((_, i) => i + half < bins.length ? [box.left + (i + half) * wide] : []); }
        const held = grip?.type === "stretch" ? el.querySelector(`[data-stretching] [data-allocation-edge="${grip.edge}"]`)?.getBoundingClientRect() : undefined;
        const into = held === undefined ? 0.5 * wide : (held.left + held.width / 2 - box.left) % wide;
        return bins.map((_, i) => box.left + i * wide + into);
    };
    const drop = useDropCell(drag.enabled && bins.length > 0 ? panelLaneCoord(drag.surface, kind.slot, row.key, bins[0]!.from) : null, false, veto, (x, _y, payload, keyboard) => coordOf(x, payload, keyboard), { ...options, stops, stopAxis: "x" });
    // The plot is read by the drop's own place too, so the cell takes it once it is there.
    useEffect(() => { drop(plot.current); return () => drop(null); }, [drop]);
    // An end is dragged along its own lane wherever the pointer strays: the lane then reaches over the others.
    const stretching = drag.grip?.type === "stretch" && sameKey(drag.grip.kind, kind.slot) && sameKey(drag.grip.lane, row.key);
    const press = (event: MouseEvent<HTMLElement>) => {
        const books = board.editable && (pick?.type === "request" || pick?.type === "removed") && sameKey(pick.kind, kind.slot);
        if (books) board.drop(pick, { type: "lane", kind: kind.slot, lane: row.key, at: bins[binUnder(event.currentTarget, event.clientX, bins.length)]!.from }); else board.select(undefined);
    };
    const own = selection?.type === "booking" && sameKey(selection.kind, kind.slot) ? selection.id : undefined, acted = own === undefined ? undefined : row.cards.find(({ id }) => sameKey(id, own));
    return <Box css={[styles.resourceRow, styles.acrossRow]} style={{ "--row-stacks": row.stacks, "--row-bins": bins.length } as CSSProperties} data-allocation-resource={row.key} data-selected={selected ? "" : undefined} data-stretched={stretching ? "" : undefined}>
        <Box css={styles.resourceLabel} role="button" tabIndex={0} aria-label={`${resource?.label ?? row.key}, ${inFull}`} aria-pressed={selected} onClick={select}
            onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { takeKey(event); select(); } }}>
            <Box css={styles.resourceText}>
                <Box as="span" css={styles.resourceName}>{resource?.label ?? row.key}</Box>
                <Box as="span" css={styles.resourceLine} data-tone={over.length > 0 ? "danger" : undefined} data-allocation-line="" title={inFull}>{said}</Box>
            </Box>
        </Box>
        <Box ref={plot} css={styles.plot} data-allocation-plot="" data-allocation-across={row.key} onClick={press}>
            <WeekGround styles={styles} bins={bins} weeks={false} />
            <DayColumn board={board} today={today} />
            <Box css={styles.rowBins} aria-hidden="true" />
            {over.map(({ bin: at, by }) => <Box key={at} css={styles.overBin} style={{ left: `${at / bins.length * 100}%`, width: `${100 / bins.length}%` }} data-allocation-over-bin={at} title={`over max by ${quantityText(by, unit)}`} />)}
            {board.read.state === "pending" && <PendingBar board={board} />}
            {ghosts.map((ghost, i) => {
                const { from: at, bins: takes } = acrossSpan(ghost.booking, bins, bin), start = Math.max(0, at), end = Math.min(bins.length, at + takes);
                return !sameKey(ghost.lane, row.key) || end <= start ? null : <Box key={`ghost:${i}`} css={styles.rowCard} data-allocation-ghost={ghost.id} data-op={ghost.op} aria-hidden="true" title={`${ghost.title} · ${ghost.where}`}
                    style={cardStyle({ from: start, to: end, stack: 0 }, bins.length)}><Box as="span" css={styles.cardTop}><Box as="span" css={styles.cardCode}>{ghost.label}</Box></Box></Box>;
            })}
            {row.cards.map(card => <WindowCard key={card.id} scope={scope} card={card} over={over} />)}
            <Landing scope={scope} row={row} />
            {typing !== undefined && row.cards.filter(({ id }) => sameKey(id, typing.id)).map(card => <WindowField key={`${card.id}|${typing.bin}`} scope={scope} card={card} typing={typing} above={scope.last !== undefined && sameKey(scope.last, row.key)} />)}
            {acted !== undefined && drag.grip === undefined && typing === undefined && <SelectedBar scope={scope} card={acted} below={acted.stack === 0 && scope.first !== undefined && sameKey(scope.first, row.key)} />}
            {now !== undefined && <NowLine styles={styles} at={now} data-allocation-now="" />}
            {stretching && <Box css={styles.rowReach} aria-hidden="true" />}
        </Box>
    </Box>;
}

/** What the row says where a bin has more than its lane takes, short enough for its label: the first, and how many more. */
function overText({ kind, holder }: RowScope, over: readonly OverBin[]): string {
    const first = over[0]!, more = over.length - 1;
    return `${quantityText(first.by, holder.unit)} over ${startText(kind, holder.bins[first.bin]!.from)}${more === 0 ? "" : ` +${more}`}`;
}

/** What a card says of its bins: a tick at each edge between them, and how much is in each. */
function CardBins({ scope: { board: { styles }, holder }, amounts, first = 0, over, open }: {
    readonly scope: RowScope; readonly amounts: readonly number[]; readonly first?: number; readonly over?: (at: number) => boolean; readonly open?: ((at: number) => void) | undefined;
}) {
    return <Box as="span" css={styles.rowAmounts}>
        {amounts.map((amount, i) => <Box key={first + i} as="span" css={styles.rowAmount} data-allocation-amount={first + i} data-empty={compareFloat(amount, 0) === 0 ? "" : undefined} data-over={over?.(i) === true ? "" : undefined}
            data-typed={open === undefined ? undefined : ""} title={open === undefined ? undefined : `${quantityText(amount, holder.unit)} · double-click to type another`}
            {...(open === undefined ? {} : { onDoubleClick: (event: MouseEvent) => { event.stopPropagation(); open(first + i); } })}>{quantityText(amount, "")}</Box>)}
    </Box>;
}

/** A booking's card over its bins: its code and its total, how much is in each bin, and a grip at either end. */
const WindowCard = memo(function WindowCard({ scope, card, over }: { readonly scope: RowScope; readonly card: AcrossCard; readonly over: readonly OverBin[] }) {
    const { board, kind, holder, type } = scope, { drag, styles, selection } = board, { id, booking, from, to, first, after } = card, { slot, commands, value: { labels } } = kind, { unit } = holder;
    const code = bookingCode(kind.context, booking, labels), total = quantityText(booking.quantity, unit), says = booking.request.type === "none" ? code : `${code} · ${total}`;
    const locked = commands.bookingLocked(id), movable = drag.enabled && locked === undefined && commands.canEdit(id), editable = locked === undefined && commands.canEdit(id);
    const ghost = useMemo(() => <MoveGhost styles={styles} label={says} />, [styles, says]);
    const bodyAt = useMemo(() => movable ? panelGripCoord(drag.surface, { type: "body", kind: slot, booking: id }) : null, [movable, drag.surface, slot, id]), body = useDragEventChip(bodyAt, ghost, false, says);
    const refused = useRefusedDrag(drag.enabled ? locked : undefined);
    // A lane's own card from the Library is dropped on a booking to move it there; every other drag passes through to the lane.
    const target: PanelTarget = { type: "booking", kind: slot, booking: id }, { veto, options } = panelDropTarget(drag, target);
    const drop = useDropCell(drag.enabled && drag.grip?.type === "resource" ? panelTargetCoord(drag.surface, target) : null, false, veto, undefined, options);
    const given = useBookingFocusTarget<HTMLElement>(bookingFocusId(slot, id)), el = useRef<HTMLElement | null>(null), bodyRef = body?.ref;
    const attach = useCallback((node: HTMLElement | null) => { el.current = node; bodyRef?.(node); given.current = node; }, [bodyRef, given]);
    useEffect(() => { drop(el.current); return () => drop(null); }, [drop]);
    const was = kind.held.bookings.get(id), draft = was === undefined || !kind.domain.sameBooking(was, booking), selected = selection?.type === "booking" && sameKey(selection.kind, slot) && sameKey(selection.id, id);
    const amounts = amountsOf(booking, kind.bin).slice(first, first + to - from), left = remainderOf(booking), some = compareFloat(left, 0) > 0;
    const cut = board.cut !== undefined && sameKey(board.cut.kind, slot) && sameKey(board.cut.id, id) ? board.cut : undefined, cutBin = cut === undefined ? 0 : Math.round((cut.at.getTime() - booking.at.getTime()) / kind.bin) - first;
    const origin = commands.bookingOrigin(id), why = commands.bookingSays(id) ?? locked;
    const lane = kind.value.lanes.find(({ key }) => sameKey(key, booking.lane))?.label ?? booking.lane, held = quantityText(booking.quantity - left, "");
    const tip = `${says} · ${lane} from ${startText(kind, booking.at)}${some ? ` · ${quantityText(left, unit)} unallocated` : ""}${editable ? ` · drag to move it, or an end to change its ${lower(binNoun(kind.bin).other)}` : why === undefined ? "" : ` · ${why}`}`;
    const op = opOf(board, kind, id), stretching = drag.grip?.type === "stretch" && sameKey(drag.grip.kind, slot) && sameKey(drag.grip.booking, id);
    const look = bookingLook(board, kind, id, draft || selected), worn = useSlotStyles("itemColor"), swatch = look?.swatch !== undefined && <Box as="span" css={worn.swatch} {...look.swatch} />;
    const title = colorTitle(runTitle(op, tip), look), described = useItemDescription(look?.said, body, title);
    const select = () => board.inspect({ type: "booking", kind: slot, id });
    const flags: ReactNode[] = board.issues.flatMap(({ kind: of, issue }, i) => issue.flag.type === "some" && issue.booking.type === "some" && sameKey(of, slot) && sameKey(issue.booking.value, id)
        ? [<Box key={i} as="span" css={styles.cardMark} data-mark="flag" title={issue.title}>{issue.flag.value}</Box>] : []);
    const open = (bin: number, seed?: string) => { if (!selected) select(); type({ id, bin, seed }); };
    const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
        if (event.target !== event.currentTarget) return;
        // Enter, F2 or a digit types its first bin's amount; Space picks it up.
        const typed = editable ? typedKey(event) : undefined;
        if (typed !== undefined) { takeKey(event); open(first, typed.seed); return; }
        if (event.key === "Enter") { takeKey(event); select(); return; }
        if (event.key === " ") drag.arm({ type: "body", kind: slot, booking: id }, first + Math.floor((to - from) / 2));
        body?.onKeyDown?.(event);
    };
    return <Box {...body} {...look?.props} aria-describedby={described.describedBy} ref={attach} css={look === undefined ? styles.rowCard : [styles.rowCard, worn.card]} role="button" tabIndex={0} title={title} aria-label={tip} aria-pressed={selected} data-scope="allocation" data-allocation-card={id} data-allocation-kind={slot}
        data-locked={why !== undefined ? "" : undefined} data-draft={draft ? "" : undefined} data-conflict={kind.conflicted(id) ? "" : undefined} data-bounds={kind.bounded(id) ? "" : undefined} data-selected={selected ? "" : undefined}
        data-before={first > 0 ? "" : undefined} data-after={after ? "" : undefined} data-stretching={stretching ? "" : undefined} {...runMark(op)} data-draggable={body === undefined ? undefined : ""} style={{ ...look?.props.style, ...cardStyle(card, holder.bins.length) }}
        onPointerDown={event => {
            const box = event.currentTarget.getBoundingClientRect(), under = Math.floor((event.clientX - box.left) / Math.max(1, box.width) * (to - from));
            drag.arm({ type: "body", kind: slot, booking: id }, first + Math.max(0, Math.min(to - from - 1, under)));
            body?.onPointerDown?.(event); refused?.onPointerDown(event);
        }}
        onClick={event => { event.stopPropagation(); select(); }} onKeyDown={onKeyDown}>
        {cut !== undefined && cutBin > 0 && cutBin < to - from ? [{ from: 0, bins: cutBin, quantity: booking.quantity - cut.quantity }, { from: cutBin, bins: to - from - cutBin, quantity: cut.quantity }].map(part =>
            <Box key={part.from} as="span" css={styles.rowCutPart} data-allocation-cut-part="" style={{ "--part-from": part.from, "--part-bins": part.bins } as CSSProperties}>
                {swatch}<Box as="span" css={styles.cardCode}>{code}</Box><Box as="span" css={styles.cardQty}>{quantityText(part.quantity, unit)}</Box>
            </Box>) : <Box as="span" css={styles.cardTop}>
            {swatch}
            <Box as="span" css={styles.cardCode} data-allocation-code="">{code}</Box>
            {flags}
            {origin !== undefined && <Box as="span" css={styles.cardSource} data-allocation-source=""><SourceTag origin={origin} says={why} size="bare" /></Box>}
            {booking.request.type === "some" && <Box as="span" css={some ? [styles.cardQty, styles.cardLeft] : styles.cardQty} data-allocation-left={some ? "" : undefined}>{some ? `${held} of ${total}` : total}</Box>}
        </Box>}
        <CardBins scope={scope} amounts={amounts} first={first} over={i => over.some(({ bin }) => bin === from + i)} open={editable ? bin => open(bin) : undefined} />
        {cut !== undefined && cutBin > 0 && cutBin < to - from && <Box as="span" css={styles.rowCut} data-allocation-cut="" style={{ "--cut-bin": cutBin } as CSSProperties} />}
        {movable && first === 0 && <CardEnd scope={scope} id={id} lane={booking.lane} edge="start" ghost={ghost} says={says} />}
        {movable && !after && <CardEnd scope={scope} id={id} lane={booking.lane} edge="end" ghost={ghost} says={says} />}
        {described.words}
    </Box>;
});

/** An end of a card: a drag of it takes the booking to the bin under the pointer, along its own lane. */
function CardEnd({ scope: { board: { drag, styles }, kind }, id, lane, edge, ghost, says }: {
    readonly scope: RowScope; readonly id: string; readonly lane: string; readonly edge: "start" | "end"; readonly ghost: ReactNode; readonly says: string;
}) {
    const { slot } = kind, grip = useMemo((): PanelGrip => ({ type: "stretch", kind: slot, booking: id, lane, edge }), [slot, id, lane, edge]);
    const at = useMemo(() => panelGripCoord(drag.surface, grip), [drag.surface, grip]), label = `${edge === "start" ? "Start" : "End"} of ${says}`, handle = useDragEventEdge(at, edge, ghost, false, label);
    return <chakra.button type="button" {...handle} css={styles.rowEdge} data-edge={edge} aria-label={`${label} · drag to change its ${lower(binNoun(kind.bin).other)}`} title={`Drag to change its ${lower(binNoun(kind.bin).other)}`} data-allocation-edge={edge}
        onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()} onPointerDown={event => { event.stopPropagation(); drag.arm(grip); handle?.onPointerDown?.(event); }}
        onKeyDown={event => { event.stopPropagation(); if (event.key === " " || event.key === "Enter") drag.arm(grip); handle?.onKeyDown?.(event); }} />;
}

/** What a drag would leave where it rests: the booking over its bins there, with the amounts it would have. */
function Landing({ scope, row }: { readonly scope: RowScope; readonly row: AcrossRow }) {
    const { board, kind, holder } = scope, { drag, styles } = board, { rest: store, grip } = drag, at = useSyncExternalStore(store.subscribe, store.get, store.get);
    if (grip === undefined || at === undefined || !at.allowed || at.target.type !== "lane" || !sameKey(at.target.kind, kind.slot) || !sameKey(at.target.lane, row.key)) return null;
    const placed = landingOf(kind, grip, at.target.at);
    if (placed === undefined) return null;
    const { bins } = holder, { from, bins: takes } = acrossSpan({ at: placed.at, end: { type: "some", value: new Date(placed.at.getTime() + placed.amounts.length * kind.bin) } as Booking["end"] }, bins, kind.bin);
    const start = Math.max(0, from), end = Math.min(bins.length, from + takes);
    if (end <= start) return null;
    const own = placed.id === undefined ? undefined : row.cards.find(({ id }) => sameKey(id, placed.id!));
    return <Box css={styles.rowCard} data-allocation-landing-card="" data-draft="" aria-hidden="true" style={cardStyle({ from: start, to: end, stack: own !== undefined && grip.type === "stretch" ? own.stack : freeStack(row, start, end, placed.id) }, bins.length)}>
        <Box as="span" css={styles.cardTop}><Box as="span" css={styles.cardCode}>{placed.code}</Box><Box as="span" css={styles.cardQty}>{quantityText(placed.quantity, holder.unit)}</Box></Box>
        <CardBins scope={scope} amounts={placed.amounts.slice(start - from, end - from)} />
    </Box>;
}

/** Where a grip's booking would stand, dropped at a bin, and how much would be in each of its bins; `undefined` for one that stands nowhere there. */
function landingOf(kind: KindBoard, grip: PanelGrip, to: Date): { readonly id: string | undefined; readonly at: Date; readonly amounts: readonly number[]; readonly code: string; readonly quantity: number } | undefined {
    if (grip.type === "request") {
        const request = kind.context.requests.get(grip.request), shared = request === undefined ? undefined : shareOut(kind.value, request.quantity, to, binsOfRequest(kind, grip.request), kind.bin);
        return request === undefined || shared === undefined || "why" in shared ? undefined : { id: undefined, at: to, amounts: shared.amounts, code: request.label, quantity: request.quantity };
    }
    if (grip.type !== "body" && grip.type !== "removed" && grip.type !== "stretch") return undefined;
    const booking = grip.type === "removed" ? kind.held.bookings.get(grip.booking) : kind.plan.bookings.get(grip.booking);
    if (booking === undefined) return undefined;
    const of = { id: grip.booking, code: bookingCode(kind.context, booking, kind.value.labels), quantity: booking.quantity };
    if (grip.type !== "stretch") return { ...of, at: to, amounts: amountsOf(booking, kind.bin) };
    const stand = stretched(booking, kind.bin, grip.edge, to);
    // Back where it was, it keeps the amounts it has.
    if (stand.bins === binsOf(booking, kind.bin) && compareDate(stand.at, booking.at) === 0) return { ...of, at: booking.at, amounts: amountsOf(booking, kind.bin) };
    const shared = shareOut(kind.value, booking.quantity, stand.at, stand.bins, kind.bin);
    return "why" in shared ? undefined : { ...of, at: stand.at, amounts: shared.amounts };
}

/** The field an amount is typed in, over its bin at its card's height: Tab along the booking's bins, Enter back to its card. */
function WindowField({ scope: { board, kind, holder, type, home }, card, typing, above }: { readonly scope: RowScope; readonly card: AcrossCard; readonly typing: Typing; readonly above: boolean }) {
    const { id, booking, from, to, first } = card, { bin: at, seed } = typing, { unit } = holder, count = to - from, step = quantityStep(kind.value);
    const amounts = amountsOf(booking, kind.bin), now = amounts[at] ?? 0, most = mostIn(booking, kind.bin, at), starts = new Date(booking.at.getTime() + at * kind.bin);
    const write = (next: number, move: CellFieldMove) => {
        if (compareFloat(next, now) !== 0) kind.commands.setAmount(id, at, next);
        const to = move === "next" ? at + 1 : move === "previous" ? at - 1 : -1;
        if (to >= first && to < first + count) { type({ id, bin: to, seed: undefined }); return; }
        type(undefined);
        if (move !== "leave") home(id);
    };
    return <AmountField board={board} over={card} count={holder.bins.length} at={at - first} now={now} seed={seed} step={step} above={above}
        name={`${bookingCode(kind.context, booking, kind.value.labels)} on ${startText(kind, starts)}, ${amountRange(most, step, unit)}`}
        refuse={amount => amountOver(amount, most, booking.quantity, unit)} onWrite={write} onCancel={() => { type(undefined); home(id); }} />;
}

/** The bar on the card selected, with what can be done to it. */
function SelectedBar({ scope: { board, kind, holder }, card, below }: { readonly scope: RowScope; readonly card: AcrossCard; readonly below: boolean }) {
    const box = useRef<HTMLDivElement | null>(null), hangFrom = useCallback(() => box.current?.getBoundingClientRect() ?? null, []);
    if (!kind.commands.canEdit(card.id) || kind.commands.bookingLocked(card.id) !== undefined) return null;
    return <Box ref={box} css={board.styles.rowTyping} data-allocation-selected-bar="" style={cardStyle(card, holder.bins.length)} onClick={event => event.stopPropagation()}>
        <CardBar board={board} kind={kind} id={card.id} below={below} hangFrom={hangFrom} />
    </Box>;
}
