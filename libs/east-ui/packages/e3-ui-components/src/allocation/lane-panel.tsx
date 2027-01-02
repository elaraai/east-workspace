/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A panel that books (#2093): the plan day down, a lane a resource, a card a
 * booking over its whole bins — ticked at each — or a batch's rows where its
 * bookings have no end. To the right of the panel its allocations are on it is
 * mirrored: its hours at its right edge, its cards and their connectors
 * pointing left. The hour at its top stays there as the day's bins change.
 *
 * While Colour by is on (east-workspace#2172) a card is filled with its
 * booking's colour, under its ticks, a swatch before its code; one its state
 * fills — unsaved, selected, refusing a resource — has the swatch alone. Where
 * the swatch leaves its amount no room beside its code, the amount stands at
 * the end of its second line, where that has room.
 *
 * Its parts — the lane pane, its cells, its cards — are the
 * `allocationBuilder` recipe's, its lanes as wide as the board gives them.
 *
 * @packageDocumentation
 */

import { memo, useCallback, useLayoutEffect, useMemo, useRef, type CSSProperties, type ReactNode, type RefObject } from "react";
import { Box, chakra } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowDown, faArrowLeft, faArrowRight, faCircleExclamation, faLinkSlash, faTriangleExclamation } from "@fortawesome/free-solid-svg-icons";
import { StringType, equalFor } from "@elaraai/east";
import { takeKey, useDragEventChip, useDropCell } from "@elaraai/east-ui-components";
import { LoadingWash, PlaceholderShape, useRefusedDrag, useSlotStyles } from "@elaraai/east-ui-components/internal";
import { useItemDescription } from "../shared/color/describe.js";
import { MoveGhost } from "../shared/schedule/move-ghost.js";
import { SourceTag } from "../shared/source-tag.js";
import { remainderOf } from "./actions.js";
import { useBookingFocusTarget } from "./bin-focus.js";
import { bookingCode } from "./inspector-model.js";
import { binLength } from "./lane-time.js";
import { allocationWords, allocationsOf, compareFloat, sameAllocations } from "./model.js";
import { NarrowedEmpty } from "./narrowed.js";
import { a, counted, one } from "./nouns.js";
import type { AllocationGhost } from "./optimise.js";
import { PANEL_HEAD, usePanelPlace, type PanelPlaces } from "./panel-places.js";
import { heldScroll, type DayBands, type PanelCard, type PanelGhost, type PanelLanes } from "./panel-rows.js";
import { binNoun, bookingFocusId, bookingLook, colorTitle, loadLine, opOf, quantityText, runMark, runTitle, timeText, type KindBoard, type PanelRun, type PanelsBoard } from "./panels-board.js";
import { holdsFor, panelDropTarget, panelGripCoord, panelTargetCoord, type PanelTarget } from "./panels-drag.js";
import { ReadLine } from "./read-line.js";
import { useRunPlace } from "./run-landing.js";
import { SummaryBand } from "./summary-band.js";
import { ROW_H } from "./timeline-layout.js";

const sameKey = equalFor(StringType);

/** A panel's lanes as they show: the lanes, where their bookings are, and what a run of the app's optimiser draws there for its highlight. */
export interface ShownLanes { readonly keys: readonly { readonly key: string; readonly label: string; readonly offset: number }[]; readonly lanes: PanelLanes; readonly run: PanelRun }

/** Props of {@link LanePanel}. */
export interface LanePanelProps {
    readonly board: PanelsBoard;
    readonly kind: KindBoard;
    readonly shown: ShownLanes;
    /** A lane's width (px). */
    readonly lane: number;
    readonly mirrored: boolean;
    /** Whether what the day's read says is said here: a failure, or a day with nothing on it. */
    readonly says: boolean;
    readonly root: RefObject<HTMLElement | null>;
    readonly places: PanelPlaces;
}

/** A bin of a lane: where a request, or a booking of the kind, is dropped. */
function LaneBin({ board, target, free, wash, style }: { readonly board: PanelsBoard; readonly target: Extract<PanelTarget, { type: "lane" }>; readonly free: boolean; readonly wash: boolean; readonly style: CSSProperties }) {
    const { drag, styles, pick } = board, { veto, options } = panelDropTarget(drag, target);
    const ref = useDropCell(drag.enabled ? panelTargetCoord(drag.surface, target) : null, false, veto, undefined, options);
    // A picked request's bins book it where they are clicked, and a picked resource's hold it there; any other click lets the selection go.
    const kind = board.kindOf(target.kind), holds = kind !== undefined && holdsFor(kind, pick);
    const books = free && board.editable && pick !== undefined && (pick.type === "resource" ? holds : sameKey(pick.kind, target.kind));
    return <Box ref={ref} css={styles.laneCell} data-allocation-cell={`${target.lane}|${target.at.getTime()}`} data-free={free ? "" : undefined} style={style}
        onClick={() => { if (books) board.drop(pick, target); else board.select(undefined); }}>
        {wash && <LoadingWash />}
        {free && (pick === undefined || books) && <Box as="span" css={styles.lanePlaceholder} data-allocation-placeholder="" />}
    </Box>;
}

/** The panel (see the module docs). */
export function LanePanel({ board, kind, shown, lane, mirrored, says, root, places }: LanePanelProps) {
    const { styles, read, day, follow } = board, { keys, lanes, run } = shown, { labels } = kind.value, { unit } = kind.context;
    const pane = useRef<HTMLDivElement | null>(null), grid = useRef<HTMLDivElement | null>(null);
    const under = board.summaries.of(kind.lanes)?.height ?? 0;
    usePanelPlace(places, kind.lanes, root, pane, under, grid);
    const unread = read.state !== "held", pending = read.state === "pending";
    // What is followed into view (A12): the booking selected, the first of its joined to it, or what a rail's box named.
    const wanted = follow.thing !== undefined ? (sameKey(follow.thing.slot, kind.lanes) ? follow.thing.key : undefined)
        : board.selection?.type === "booking" && sameKey(board.selection.kind, kind.slot) ? board.selection.id : lanes.cards.find(({ id }) => board.linked(kind.slot, id) !== undefined)?.id;
    const card = wanted === undefined ? undefined : lanes.cards.find(({ id }) => sameKey(id, wanted));
    const at = useRef({ card, under });
    at.current = { card, under };
    // The hour at the top of the view holds as the bins change (#1398, CL8); what is followed, after it, wins.
    const drawn = useRef<DayBands | undefined>(undefined);
    useLayoutEffect(() => {
        const el = pane.current, was = drawn.current, now = { day, bands: lanes.bands };
        drawn.current = now;
        if (el === null || was === undefined) return;
        const held = heldScroll(was, now, el.scrollTop, ROW_H);
        if (held !== el.scrollTop) el.scrollTop = held;
    }, [day, lanes.bands]);
    const found = card !== undefined;
    useLayoutEffect(() => {
        const el = pane.current, { card: to, under: pinned } = at.current;
        if (follow.nonce === 0 || el === null || to === undefined) return;
        const top = to.row * ROW_H, height = to.bins * ROW_H, view = el.clientHeight - PANEL_HEAD - pinned;
        if (top >= el.scrollTop && top + height <= el.scrollTop + view) return;
        el.scrollTop = Math.max(0, Math.round((top - view / 3) / ROW_H) * ROW_H);
        // The follow request, and what it follows coming to be drawn, are the triggers.
    }, [follow.nonce, found]);
    // What a run changed here: the bookings it added or changed, and where those it took off the plan stood.
    useRunPlace(board.runPlaces, kind.lanes, { pane, pinned: PANEL_HEAD + under, changed: () => [...lanes.cards.filter(({ id }) => opOf(board, kind, id) !== undefined),
        ...(lanes.ghosts ?? []).filter(({ ghost }) => run.ghosts[ghost]!.op === "del")].map(({ row, bins }) => ({ top: row * ROW_H, height: bins * ROW_H })) });
    const chosen = board.slots.get(kind.lanes)?.source, names = useMemo(() => keys.map(({ label }) => label), [keys]);
    if (keys.length === 0 && chosen?.chosen === true && chosen.clear !== undefined) return <NarrowedEmpty styles={styles} clear={chosen.clear} />;
    const vars = { "--allocation-lanes": keys.length, "--allocation-rows": lanes.rows, "--allocation-lane": `${lane}px` } as CSSProperties;
    const caption = <Box data-head-caption="" css={styles.headCaption}><span>{labels.lane.one}</span><span>Time</span></Box>;
    const nothing = read.state === "held" && !board.notStarted && kind.today.plan.bookings.size === 0;
    return <Box ref={pane} css={styles.lanePane} style={vars} data-allocation-lanes="" data-allocation-panel={kind.lanes} data-in-panel="" data-mirrored={mirrored ? "" : undefined} data-edge-scroll-row={ROW_H}>
        <Box css={styles.laneContent}>
            <Box css={[styles.head, styles.laneHead]}>
                {!mirrored && caption}
                {keys.map(({ key, label, offset }, i) => {
                    const { bookings, quantity } = lanes.heads[i]!, past = offset === 0 ? undefined : timeText(new Date(day.getTime() + offset)).slice(-3);
                    return <Box key={key} css={styles.laneHeadCell} data-allocation-lane={key}>
                        <Box as="span" css={styles.laneName} title={past === undefined ? undefined : `${label} takes one ${one(labels.booking)} at ${past} past each ${one(binNoun(kind.bin))}`}>{label}{past !== undefined && <Box as="span" css={styles.laneOffset}> at {past}</Box>}</Box>
                        <Box as="span" css={styles.laneMeta} title={`${counted(bookings, labels.booking)} in this ${one(labels.lane)} on ${board.words.weekdayDate(day)}`} data-pending={unread ? "" : undefined} data-opn={run.lanes.has(key) ? "" : undefined}>
                            {unread ? pending && <PlaceholderShape kind="aggregate" index={i} /> : <>{bookings} · {quantityText(quantity, unit)}</>}
                        </Box>
                    </Box>;
                })}
                {mirrored && caption}
            </Box>
            <SummaryBand board={board} slot={kind.lanes} columns={names} beside={mirrored ? "timesAfter" : "times"} />
            <Box ref={grid} css={styles.laneGrid} data-allocation-grid="" data-allocation-unread={unread ? read.state : undefined}>
                {keys.map(({ key, offset }, i) => lanes.bands.map((band, k) => <LaneBin key={`${key}:${k}`} board={board} free={!unread && lanes.free(i, k)} wash={pending}
                    target={{ type: "lane", kind: kind.slot, lane: key, at: new Date(band.at.getTime() + offset) }}
                    style={{ "--cell-lane": i, "--cell-row": band.row, "--cell-span": band.span } as CSSProperties} />))}
                {lanes.bands.map(band => <Box key={band.row} css={styles.laneBand} data-allocation-band="" style={{ "--band-row": band.row, "--band-span": band.span } as CSSProperties}>
                    <Box as="span" css={styles.laneHour}>{timeText(band.at)}</Box>
                </Box>)}
                {lanes.ghosts?.map(place => <GhostCard key={`ghost:${run.ghosts[place.ghost]!.id}`} board={board} ghost={run.ghosts[place.ghost]!} place={place} />)}
                {lanes.cards.map(placed => <BookingCard key={placed.id} board={board} kind={kind} card={placed} mirrored={mirrored} />)}
                {says && <ReadLine board={board} pane={pane} across={false} empty={!nothing ? undefined : { message: `No ${labels.booking.other.toLowerCase()} on ${board.words.weekdayDate(day)}`,
                    hint: board.editable && !board.narrow ? `Drag ${a(labels.request)} onto ${a(labels.lane)} ${one(binNoun(kind.bin))}` : undefined }} />}
            </Box>
        </Box>
    </Box>;
}

/** Where a booking a run moved or removed stood (#1409, R15), for the highlight: a dashed card of its words over its bins, under any card there now, which nothing drags or selects. */
function GhostCard({ board: { styles }, ghost, place }: { readonly board: PanelsBoard; readonly ghost: AllocationGhost; readonly place: PanelGhost }) {
    return <Box css={styles.card} data-allocation-ghost={ghost.id} data-op={ghost.op} data-bins={place.bins > 1 ? place.bins : undefined} aria-hidden="true" title={`${ghost.title} · ${ghost.where}`}
        style={{ "--card-lane": place.lane, "--card-row": place.row, "--card-bins": place.bins } as CSSProperties}>
        <Box as="span" css={styles.cardTop}><Box as="span" css={styles.cardCode}>{ghost.label}</Box></Box>
        <Box as="span" css={styles.cardLine}><Box as="span" css={styles.cardTo}>{ghost.where}</Box></Box>
    </Box>;
}

interface CardProps { readonly board: PanelsBoard; readonly kind: KindBoard; readonly card: PanelCard; readonly mirrored: boolean }

/** A booking's card: its drags and its drop here, outside its body, so the pointer moving repaints nothing in it (A35). */
function BookingCard({ board, kind, card, mirrored }: CardProps) {
    const { drag, styles } = board, { id, booking } = card, { slot } = kind, { labels } = kind.value;
    const says = useMemo(() => { const code = bookingCode(kind.context, booking, labels); return booking.request.type === "none" ? code : `${code} · ${quantityText(booking.quantity, kind.context.unit)}`; }, [kind.context, booking, labels]);
    const locked = kind.commands.bookingLocked(id), movable = drag.enabled && locked === undefined && kind.commands.canEdit(id);
    const ghost = useMemo(() => <MoveGhost styles={styles} label={says} />, [styles, says]);
    const bodyAt = useMemo(() => movable ? panelGripCoord(drag.surface, { type: "body", kind: slot, booking: id }) : null, [movable, drag.surface, slot, id]);
    const portAt = useMemo(() => movable ? panelGripCoord(drag.surface, { type: "port", kind: slot, booking: id }) : null, [movable, drag.surface, slot, id]);
    const body = useDragEventChip(bodyAt, ghost, false, says), port = useDragEventChip(portAt, ghost, false, says);
    const refused = useRefusedDrag(drag.enabled ? locked : undefined);
    const target: PanelTarget = { type: "booking", kind: slot, booking: id }, { veto, options } = panelDropTarget(drag, target);
    const drop = useDropCell(drag.enabled ? panelTargetCoord(drag.surface, target) : null, false, veto, undefined, options);
    const given = useBookingFocusTarget<HTMLElement>(bookingFocusId(slot, id)), bodyRef = body?.ref;
    const attach = useCallback((el: HTMLElement | null) => { bodyRef?.(el); drop(el); given.current = el; }, [bodyRef, drop, given]);
    // While a resource is dragged, a booking it will not take says so (A32).
    const taking = drag.grip?.type === "resource" && sameKey(drag.grip.slot, kind.holder) && !booking.allocations.has(drag.grip.resource) ? drag.verdict(drag.grip, target) : undefined;
    return <CardBody board={board} kind={kind} card={card} mirrored={mirrored} refuses={taking !== undefined && !taking.pending && !taking.allowed} body={body} port={port} refused={refused} attach={attach} />;
}

type DragHandle = ReturnType<typeof useDragEventChip>;

/** What a card says of the load its resource holds that day. */
const LOAD_MARKS = {
    over: { mark: "over", says: "Over max", icon: faCircleExclamation }, overlap: { mark: "overlap", says: "Overlaps the next job", icon: faTriangleExclamation },
    under: { mark: "under", says: "Under minimum", icon: faArrowDown },
} as const;

/** A card's body: what it says, its bins' ticks, where it is about to be cut, and its connector. */
const CardBody = memo(function CardBody({ board, kind, card, mirrored, refuses, body, port, refused, attach }: CardProps & {
    readonly refuses: boolean; readonly body: DragHandle; readonly port: DragHandle; readonly refused: ReturnType<typeof useRefusedDrag>; readonly attach: (el: HTMLElement | null) => void;
}) {
    const { styles, selection, drag } = board, { id, booking, bins } = card, { slot, commands, value: { labels } } = kind, { unit } = kind.context, holder = board.holderOf(kind.holder);
    const reserved = booking.request.type === "none", code = bookingCode(kind.context, booking, labels), allocations = allocationsOf(booking);
    const nameOf = (key: string) => holder?.byKey.get(key)?.label ?? key;
    const was = kind.held.bookings.get(id), draft = was === undefined || !kind.domain.sameBooking(was, booking), linkDraft = draft && (was === undefined || !sameAllocations(was.allocations, booking.allocations));
    const selected = selection?.type === "booking" && sameKey(selection.kind, slot) && sameKey(selection.id, id), linked = board.linked(slot, id);
    const dim = (selection?.type === "booking" || selection?.type === "resource") && !selected && linked === undefined;
    const locked = commands.bookingLocked(id), origin = commands.bookingOrigin(id), says = commands.bookingSays(id) ?? locked, editable = commands.canEdit(id) && locked === undefined;
    const lane = kind.value.lanes.find(({ key }) => sameKey(key, booking.lane))?.label ?? booking.lane, until = booking.end.type === "some" ? `–${timeText(booking.end.value)}` : "";
    const cut = board.cut !== undefined && sameKey(board.cut.kind, slot) && sameKey(board.cut.id, id) ? board.cut : undefined, cutBin = cut === undefined ? 0 : Math.round((cut.at.getTime() - booking.at.getTime()) / kind.bin);
    const quantity = quantityText(cut === undefined ? booking.quantity : booking.quantity - cut.quantity, unit);
    const to = allocations[0] === undefined ? undefined : `${nameOf(allocations[0].key)}${allocations.length > 1 ? ` + ${allocations.length - 1}` : ""}`;
    const remainder = reserved ? 0 : remainderOf(booking), left = to !== undefined && compareFloat(remainder, 0) > 0 ? `${quantityText(remainder, unit)} unallocated` : undefined;
    const request = booking.request.type === "some" ? kind.context.requests.get(booking.request.value) : undefined, meta = request?.meta.type === "some" ? ` · ${request.meta.value}` : "";
    const tip = `${code}${reserved ? "" : `${meta} · ${quantityText(booking.quantity, unit)}`} · ${lane} ${timeText(booking.at)}${until}${to === undefined ? " · not linked" : ` ${kind.flow === "in" ? "on" : "from"} ${to}`}${left === undefined ? "" : ` · ${left}`}`
        + (reserved ? ` · no ${one(labels.request)} yet` : "") + (editable ? board.narrow ? "" : ` · drag to another ${one(labels.lane)} ${one(binNoun(kind.bin))} to move it` : says === undefined ? "" : ` · ${says}`);
    const marks: ReactNode[] = [];
    for (const { kind: of, issue } of board.issues) {
        if (issue.booking.type !== "some" || !sameKey(of, slot) || !sameKey(issue.booking.value, id)) continue;
        if (issue.flag.type === "some") marks.push(<Box key={`flag:${marks.length}`} as="span" css={styles.cardMark} data-mark="flag" title={issue.title}>{issue.flag.value}</Box>);
        else if (issue.kind.type === "over" || issue.kind.type === "short") marks.push(<Box key={`stock:${marks.length}`} as="span" css={styles.cardMark} data-mark="over" title={`${issue.title} · ${issue.detail}`}><FontAwesomeIcon icon={faCircleExclamation} aria-label={issue.detail} /></Box>);
        else if (issue.kind.type === "overlap") marks.push(<Box key={`overlap:${marks.length}`} as="span" css={styles.cardMark} data-mark="overlap" title={issue.detail}><FontAwesomeIcon icon={faTriangleExclamation} aria-label={issue.detail} /></Box>);
    }
    // Over resources that hold a day's load, what its own says of the day: over its most, into its next job, under its least.
    const on = holder === undefined || allocations[0] === undefined ? undefined : loadLine(holder, board.day, allocations[0].key), mark = on === undefined ? undefined : on.over ? LOAD_MARKS.over : on.overlap ? LOAD_MARKS.overlap : on.under ? LOAD_MARKS.under : undefined;
    if (mark !== undefined) marks.push(<Box key="load" as="span" css={styles.cardMark} data-mark={mark.mark} title={mark === LOAD_MARKS.under ? `${nameOf(allocations[0]!.key)} is under its minimum: ${allocationWords().load(holder!.loads!.get(allocations[0]!.key)!.fill, holder!.byKey.get(allocations[0]!.key)!, unit)}` : mark.says}><FontAwesomeIcon icon={mark.icon} aria-label={mark.says} /></Box>);
    // What a run of the optimiser did to it (#1409), while it is still the run's draft: its mark, and on hover how it came to be here.
    const op = opOf(board, kind, id);
    const look = bookingLook(board, kind, id, draft || selected || refuses), worn = useSlotStyles("itemColor");
    const title = colorTitle(runTitle(op, tip), look), described = useItemDescription(look?.said, body, title);
    const select = () => board.inspect({ type: "booking", kind: slot, id });
    const what = reserved ? `this ${one(labels.reservation)}` : code, holds = to === undefined ? "" : `${kind.flow === "in" ? `${labels.groups.allocated} to` : `${board.payload.stock.out} from`} ${to}`;
    const connector = to === undefined ? board.narrow ? `Choose ${a(labels.resource)} for ${what}` : `Drag the connector onto ${a(labels.resource)} to allocate ${what} · click to choose one`
        : board.narrow ? `${holds} · choose another` : `${holds} · drag the connector onto ${a(labels.resource)} to move it · click to choose another`;
    const swatch = look?.swatch !== undefined && <Box as="span" css={worn.swatch} {...look.swatch} />, amount = !reserved && <Box as="span" css={styles.cardQty}>{quantity}</Box>;
    const line = <Box as="span" css={styles.cardLine}>
        <Box as="span" css={styles.cardTo} data-allocation-to="">
            {to === undefined ? <><FontAwesomeIcon icon={faLinkSlash} /><span data-unlinked="">not linked</span></>
                : <><FontAwesomeIcon icon={mirrored ? faArrowLeft : faArrowRight} />{to}{left !== undefined && <> · <Box as="span" css={styles.cardLeft} data-allocation-left="">{left}</Box></>}</>}
        </Box>
        {marks}
        {origin !== undefined && <Box as="span" css={styles.cardSource} data-allocation-source=""><SourceTag origin={origin} says={says} size="bare" /></Box>}
    </Box>;
    const top = <Box as="span" css={styles.cardTop}>{swatch}<Box as="span" css={styles.cardCode} data-allocation-code="">{code}</Box>{swatch === false && amount}</Box>;
    return <Box {...body} {...look?.props} aria-describedby={described.describedBy} ref={attach} css={look === undefined ? styles.card : [styles.card, worn.card]} role="button" tabIndex={0} title={title} aria-label={tip} aria-pressed={selected} data-scope="allocation" data-allocation-card={id} data-allocation-kind={slot}
        data-resources={allocations.map(({ key }) => key).join(" ")} data-reserved={reserved ? "" : undefined} data-locked={says !== undefined ? "" : undefined} data-draft={draft ? "" : undefined}
        data-conflict={kind.conflicted(id) ? "" : undefined} data-bounds={kind.bounded(id) ? "" : undefined} data-selected={selected ? "" : undefined} data-linked={linked} data-dim={dim ? "" : undefined}
        data-refuses={refuses ? "" : undefined} {...runMark(op)} data-bins={bins > 1 ? bins : undefined} data-draggable={body === undefined ? undefined : ""} style={{ ...look?.props.style, "--card-lane": card.lane, "--card-row": card.row, "--card-bins": bins } as CSSProperties}
        onPointerDown={event => { drag.arm({ type: "body", kind: slot, booking: id }); body?.onPointerDown?.(event); refused?.onPointerDown(event); }} onClick={select}
        onKeyDown={event => { if (event.key === "Enter") { takeKey(event); select(); } else { if (event.key === " ") drag.arm({ type: "body", kind: slot, booking: id }); body?.onKeyDown?.(event); } }}>
        {/* A tick at each bin's edge, but where it is about to be cut. */}
        {Array.from({ length: bins - 1 }, (_, i) => i + 1).filter(at => cut === undefined || at !== cutBin).flatMap(at => (["start", "end"] as const).map(edge =>
            <Box key={`${at}:${edge}`} as="span" css={styles.binTick} data-edge={edge} style={{ "--tick-bin": at } as CSSProperties} />))}
        {/* Coloured, its amount comes after both lines, to stand beside the first with room for it. */}
        {swatch === false ? <>{top}{line}</> : <Box as="span" css={styles.cardFlow} data-allocation-flow="">{top}{line}{amount}</Box>}
        {cut !== undefined && <>
            <Box as="span" css={styles.cut} data-allocation-cut="" style={{ "--cut-bin": cutBin } as CSSProperties} />
            <Box as="span" css={styles.cutAmount} style={{ "--cut-bin": cutBin } as CSSProperties}>{quantityText(cut.quantity, unit)}</Box>
        </>}
        {editable && <chakra.button type="button" {...port} css={styles.connector} aria-label={connector} title={connector} data-allocation-connector={id}
            onPointerDown={event => { event.stopPropagation(); drag.arm({ type: "port", kind: slot, booking: id }); port?.onPointerDown?.(event); }}
            onKeyDown={event => { event.stopPropagation(); if (event.key === " ") { drag.arm({ type: "port", kind: slot, booking: id }); port?.onKeyDown?.(event); } }}
            onClick={event => { event.stopPropagation(); board.choose({ kind: slot, id }); }}>
            <Box as="span" css={styles.connectorMark} data-state={to === undefined ? "unlinked" : linkDraft ? "draft" : undefined} />
        </chakra.button>}
        {described.words}
    </Box>;
});

/** The lanes a panel shows, each with how far its bins are offset. */
export const lanesShown = (kind: KindBoard): ShownLanes["keys"] => kind.value.lanes.flatMap(lane => kind.lanesShown.keys.type === "some" && !kind.lanesShown.keys.value.has(lane.key) ? []
    : [{ key: lane.key, label: lane.label, offset: binLength(lane.offset) }]);
