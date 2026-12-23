/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A panel that holds (#2094): the period across, a row a resource, its bar
 * what it has in each bin — and, open, a row under it for what was there and
 * for each move, in time order. Its bins share the panel's width down to 48px
 * each; narrower than that it scrolls sideways under its labels.
 *
 * It draws a board of one day's own parts — the resource pane, its head and
 * its ruler, a resource's row and its bar — from the `allocationBuilder`
 * recipe. Over resources that keep no stock a row is that board's: its load
 * and its hold.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type RefObject } from "react";
import { Box, chakra } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCaretDown, faCaretRight, faXmark } from "@fortawesome/free-solid-svg-icons";
import { StringType, equalFor } from "@elaraai/east";
import { takeKey, useDragEventChip, useDropCell } from "@elaraai/east-ui-components";
import { LoadingFailedLine, VirtualRows, useRevealed } from "@elaraai/east-ui-components/internal";
import { useScrollLeft } from "../shared/links/scroll.js";
import { MoveGhost } from "../shared/schedule/move-ghost.js";
import { sameDay } from "../shared/schedule/window.js";
import { NowLine, useNow } from "../shared/time/now-line.js";
import { TimeRulerRow, createViewStart, timeRulerUnits } from "../shared/time/ruler.js";
import { timeWords } from "../shared/time/scale.js";
import { BinBar } from "./bin-bar.js";
import { allocationWords, compareDate } from "./model.js";
import { NarrowedEmpty } from "./narrowed.js";
import { lower, useNouns } from "./nouns.js";
import { PANEL_HEAD, usePanelPlace, type PanelPlaces } from "./panel-places.js";
import { barStretches, binsInView, moveStretch, type BinWindow, type HolderRow, type HolderRows } from "./panel-rows.js";
import { dayText, opOf, quantityText, resourceRun, runMark, signed, timeText, troubleText, type HolderBoard, type PanelsBoard } from "./panels-board.js";
import { panelDropTarget, panelGripCoord, panelTargetCoord, type PanelTarget } from "./panels-drag.js";
import { binAt, landsOn } from "./stock.js";
import { LABEL_W, ROW_H } from "./timeline-layout.js";

const sameKey = equalFor(StringType);
/** A bin at its least: the panel scrolls sideways before its bins are narrower (px). */
export const BIN_LEAST = 48;

/** Props of {@link HolderPanel}. */
export interface HolderPanelProps {
    readonly board: PanelsBoard;
    readonly holder: HolderBoard;
    readonly rows: HolderRows;
    /** Whether a read that failed is said here. */
    readonly says: boolean;
    readonly root: RefObject<HTMLElement | null>;
    readonly places: PanelPlaces;
}

/** What every row reads of its panel. */
interface RowScope { readonly board: PanelsBoard; readonly holder: HolderBoard; readonly drawn: BinWindow; readonly now: number | undefined; readonly drafted: ReadonlySet<string>; /** Where a fit's reason ends: 22px in from the end of the bins in view, off the plot's own end (px). */ readonly reason: number }

/** The resources a draft changed: a drafted booking's own, and those it left. */
function draftedOn(holder: HolderBoard): Set<string> {
    const keys = new Set<string>();
    for (const { drafted, plan, held, domain } of holder.kinds) for (const id of drafted?.keys() ?? []) {
        const now = plan.bookings.get(id), was = held.bookings.get(id);
        if (now !== undefined && was !== undefined && domain.sameBooking(now, was)) continue;
        for (const booking of [now, was]) for (const key of booking?.allocations.keys() ?? []) keys.add(key);
    }
    return keys;
}

/** The panel (see the module docs). */
export function HolderPanel({ board, holder, rows, says, root, places }: HolderPanelProps) {
    const { styles, read, day, period, range, follow, selection } = board, { bins, scale } = holder;
    const pane = useRef<HTMLDivElement | null>(null);
    usePanelPlace(places, holder.slot, root, pane);
    const across = useScrollLeft(pane, true), [room, setRoom] = useState(0);
    useLayoutEffect(() => {
        const el = pane.current;
        if (el === null) return undefined;
        const measure = () => setRoom(Math.max(0, el.clientWidth - LABEL_W));
        measure();
        if (typeof ResizeObserver === "undefined") return undefined;
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, []);
    const plot = Math.max(room, bins.length * BIN_LEAST), drawn = binsInView(bins.length, across, room, plot);
    const [start] = useState(createViewStart);
    const span = range.to.getTime() - range.from.getTime(), from = bins[0]?.from.getTime() ?? range.from.getTime(), to = bins[bins.length - 1]?.to.getTime() ?? range.to.getTime();
    useEffect(() => { start.set(from + (plot > 0 ? across / plot : 0) * (to - from)); }, [start, from, to, across, plot]);
    const clock = useNow(undefined).getTime(), now = clock >= from && clock < to ? (clock - from) / (to - from) : undefined;
    const drafted = useMemo(() => draftedOn(holder), [holder]);

    // What is followed into view (A12): the booking selected's own row under its resource, else the resource's.
    const own = selection?.type === "booking" ? selection : undefined, booking = own === undefined ? undefined : board.kindOf(own.kind)?.plan.bookings.get(own.id);
    const first = follow.thing !== undefined ? (sameKey(follow.thing.slot, holder.slot) ? follow.thing.key : undefined)
        : board.focus !== undefined && sameKey(board.focus.slot, holder.slot) ? [...board.focus.keys].find(key => rows.row(key) !== undefined) : undefined;
    const row = first === undefined ? undefined : (own === undefined ? undefined : rows.move(first, own.kind, own.id)) ?? rows.row(first);
    const landing = booking === undefined || first === undefined ? undefined : landsOn(booking, first);
    const aim = useRef({ row, bin: -1 });
    aim.current = { row, bin: binAt(bins, landing ?? (now === undefined ? day : new Date(clock))) };
    useLayoutEffect(() => {
        const el = pane.current, { row: at } = aim.current;
        if (follow.nonce === 0 || el === null || at === undefined) return;
        const view = el.clientHeight - PANEL_HEAD, top = at * ROW_H;
        if (top >= el.scrollTop && top + ROW_H <= el.scrollTop + view) return;
        el.setAttribute("data-snap-suspended", "");
        el.scrollTop = Math.max(0, Math.round((top - view / 3) / ROW_H) * ROW_H);
        const settle = requestAnimationFrame(() => requestAnimationFrame(() => el.removeAttribute("data-snap-suspended")));
        return () => { cancelAnimationFrame(settle); el.removeAttribute("data-snap-suspended"); };
    }, [follow.nonce]);
    // Across, it opens at the period's start where the landing shows whole there, else a bin before it.
    const measured = room > 0;
    useLayoutEffect(() => {
        const el = pane.current, { bin } = aim.current;
        if (el === null || !measured || bin < 0) return;
        const wide = Math.max(el.clientWidth - LABEL_W, bins.length * BIN_LEAST) / bins.length, seen = el.clientWidth - LABEL_W;
        if (bin * wide >= el.scrollLeft && (bin + 1) * wide <= el.scrollLeft + seen) return;
        el.scrollLeft = (bin + 1) * wide <= seen ? 0 : Math.max(0, (bin - 1) * wide);
        // A new period, a new selection and the first layout are the triggers.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [follow.nonce, period, range.from.getTime(), measured]);

    const time = useMemo(() => timeWords(board.format.locale), [board.format.locale]);
    const units = useMemo(() => scale === undefined ? undefined : timeRulerUnits(scale, time, period === "day" ? "day" : "week"), [scale, time, period]);
    const nouns = useNouns(), today = scale === undefined || period === "day" ? undefined : { left: (day.getTime() - from) / (to - from), width: 86_400_000 / (to - from) };
    const sizes = useMemo(() => rows.rows.map(() => ROW_H), [rows]);
    const getItemKey = useCallback((index: number) => {
        const at = rows.rows[index]!;
        return at.type === "resource" ? at.key : at.type === "before" ? `${at.key}\u0000before` : `${at.key}\u0000${at.step.move.kind}\u0000${at.step.move.booking}`;
    }, [rows]);
    if (rows.rows.length === 0 && holder.source.chosen === true && holder.source.clear !== undefined) return <NarrowedEmpty styles={styles} clear={holder.source.clear} />;
    // A press on the ruler makes the day there the plan day (§5.5); a day's own ruler has one day.
    const pickDay = (event: MouseEvent<HTMLElement>) => {
        if (period === "day" || span <= 0) return;
        const box = event.currentTarget.getBoundingClientRect(), at = scale?.bucketAtFrac((event.clientX - box.left) / box.width) ?? -1;
        if (at >= 0) board.toDay(bins[at]!.from);
    };
    const scope: RowScope = { board, holder, drawn, now, drafted, reason: Math.max(0, plot - across - room) + 22 };
    return <VirtualRows fillParent height={undefined} maxHeight={undefined} rootCss={styles.resourcePane} minWidth={`calc(${LABEL_W}px + ${bins.length * BIN_LEAST}px)`} scrollElRef={pane} headerZIndex={6}
        count={rows.rows.length} getItemKey={getItemKey} sizes={sizes} measureRows={false}
        header={<Box css={[styles.head, styles.resourceHead]} data-allocation-resource-head="" data-allocation-panel={holder.slot}>
            <Box data-head-caption="" css={styles.headCaption}><span>{period === "day" ? "Day" : "Week"}</span><span>{holder.noun.one ?? nouns.resource.one}</span></Box>
            <Box css={styles.ruler} data-allocation-days={period === "day" ? undefined : ""} onClick={pickDay}>
                {units !== undefined && <TimeRulerRow scale={units} styles={styles} band="units" owner="allocation" sticky={start} />}
                {scale !== undefined && <TimeRulerRow scale={scale} styles={styles} band="ticks" owner="allocation" sticky={start} highlight={period === "day" ? undefined : binAt(bins, day)} />}
            </Box>
        </Box>}
        overlay={says && read.state === "failed" ? <Box css={styles.readLine} style={{ "--band-row": 0 } as CSSProperties} data-allocation-read-line="failed"><LoadingFailedLine message={read.message} retry={{ onRetry: read.retry }} /></Box> : undefined}
        renderRow={index => {
            const at = rows.rows[index]!;
            return at.type === "resource" ? <ResourceRow scope={scope} resource={at.key} today={today} /> : <MoveRow scope={scope} row={at} today={today} />;
        }} />;
}

/** The plan day's column, over a week or a month. */
function DayColumn({ board, today }: { readonly board: PanelsBoard; readonly today: { readonly left: number; readonly width: number } | undefined }) {
    return today === undefined ? null : <Box css={board.styles.span} style={{ left: `${today.left * 100}%`, width: `${today.width * 100}%` }} data-allocation-span="" />;
}

/** The bins of time not read yet: one bar across them, unseen until the frame's reveal says so (#1398, CL4). */
function PendingBar({ board }: { readonly board: PanelsBoard }) {
    const hidden = useRevealed() === false ? "" : undefined;
    return <Box css={board.styles.bar} style={{ left: 0, width: "100%" }} data-kind="pending" data-allocation-load-pending="" data-unrevealed={hidden} aria-hidden="true" />;
}

/** A resource's row: its name and what its kind says of it, or its trouble; and what it has in each bin. */
function ResourceRow({ scope, resource: key, today }: { readonly scope: RowScope; readonly resource: string; readonly today: { readonly left: number; readonly width: number } | undefined }) {
    const { board, holder, drawn, now, drafted, reason } = scope, { styles, drag, pick, focus, selection, period } = board;
    const resource = holder.byKey.get(key)!, view = holder.stock(key), open = board.isOpen(holder.slot, key), moves = view?.steps.length ?? 0;
    const target: PanelTarget = { type: "resource", slot: holder.slot, resource: key }, { veto, options } = panelDropTarget(drag, target);
    const drop = useDropCell(drag.enabled ? panelTargetCoord(drag.surface, target) : null, false, veto, undefined, options);
    const focused = focus !== undefined && sameKey(focus.slot, holder.slot) && focus.keys.has(key), trouble = troubleText(view, holder.unit, period);
    const fit = drag.subject === undefined ? undefined : drag.fits.get(key), rank = drag.ranks.indexOf(key), ranked = fit?.type === "fits" && rank >= 0;
    const load = holder.loads?.get(key), line = load === undefined ? undefined : allocationWords().line(board.day, resource, load, holder.unit, lower(holder.kinds[0]!.value.labels.reserved));
    const said = trouble ?? line?.text ?? (resource.meta.type === "some" ? resource.meta.value : ""), tone = trouble !== undefined ? "danger" : line === undefined || line.tone.type === "neutral" ? undefined : line.tone.type;
    // With a request picked, a press on a resource it fits books it there; else it selects the resource.
    const act = () => { if (pick !== undefined && pick.type !== "resource" && ranked && board.editable) board.drop(pick, target); else board.inspect({ type: "resource", slot: holder.slot, key }); };
    const stretches = view === undefined ? [] : barStretches(view, drawn), loaded = stretches.some(({ look }) => look === "load");
    // The resource's own bar is ringed while a booking on it is selected; an open one's is not: that booking's own row is.
    const ringed = focused && selection?.type === "booking" && !open;
    // A run of the optimiser that added or changed an allocation on it (#1409): its bar lands and glows with the cards, its own fill kept.
    const run = resourceRun(board, holder, key) ? { op: "chg" as const } : undefined;
    const says = view === undefined ? said : `${said === "" ? "" : `${said}, `}${quantityText(view.opening, holder.unit)} ${lower(board.payload.stock.before)}, ${moves === 1 ? "1 move" : `${moves} moves`}`;
    return <Box ref={drop} css={styles.resourceRow} role="button" tabIndex={0} aria-label={`${resource.label}, ${says}`} aria-pressed={focused} data-allocation-resource={key} data-selected={focused ? "" : undefined}
        data-refused={fit?.type === "refused" ? "" : undefined} data-ranked={ranked ? "" : undefined} onClick={act} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { takeKey(event); act(); } }}>
        <Box css={styles.resourceLabel}>
            {moves > 0 && <chakra.button type="button" css={styles.rowCaret} aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} what moves on ${resource.label}`} data-allocation-caret={key}
                onClick={event => { event.stopPropagation(); board.toggleRow(holder.slot, key); }} onKeyDown={event => event.stopPropagation()}><FontAwesomeIcon icon={open ? faCaretDown : faCaretRight} /></chakra.button>}
            {open && moves > 0 && <Box as="span" css={styles.rowStem} aria-hidden="true" />}
            {ranked && <Box as="span" css={styles.rank} data-allocation-rank="">{rank + 1}</Box>}
            <Box css={styles.resourceText}>
                <Box as="span" css={styles.resourceName}>{resource.label}</Box>
                {said !== "" && <Box as="span" css={styles.resourceLine} data-tone={tone} data-allocation-line="" title={said}>{said}</Box>}
            </Box>
        </Box>
        <Box css={styles.plot} data-allocation-plot="">
            <DayColumn board={board} today={today} />
            {view === undefined && load === undefined && board.read.state === "pending" && <PendingBar board={board} />}
            {stretches.map(stretch => <BinBar key={`${stretch.look}:${stretch.from}`} styles={styles} stretch={stretch} bins={holder.bins.length} words={figure => signed(allocationWords().quantity(figure, ""))}
                marks={{ "data-allocation-load": stretch.look === "load" ? "" : undefined, "data-over": stretch.look === "load" && view?.issue !== undefined ? "" : undefined,
                    "data-draft": stretch.look === "load" && drafted.has(key) ? "" : undefined, "data-linked": ringed && (stretch.look === "load" || !loaded) ? "direct" : undefined, ...(stretch.look === "load" || !loaded ? runMark(run) : {}) }} />)}
            {load !== undefined && line !== undefined && <LoadBar scope={scope} resource={key} over={line.over} draft={drafted.has(key)} ringed={ringed} run={run} />}
            {now !== undefined && <NowLine styles={styles} at={now} data-allocation-now="" />}
            {fit !== undefined && <Box as="span" css={styles.reason} style={{ "--reason-end": `${reason}px` } as CSSProperties} data-allocation-reason="" data-refused={fit.type === "refused" ? "" : undefined}>
                {fit.type === "refused" ? <><FontAwesomeIcon icon={faXmark} aria-label="Doesn't fit" /> {fit.value.reason}</> : fit.value.why}
            </Box>}
        </Box>
    </Box>;
}

/** What a resource that keeps no stock holds: the plan day's load, for as long as it is held, and the work before and after it. */
function LoadBar({ scope: { board, holder }, resource: key, over, draft, ringed, run }: { readonly scope: RowScope; readonly resource: string; readonly over: boolean; readonly draft: boolean; readonly ringed: boolean; readonly run: Parameters<typeof runMark>[0] }) {
    const { styles } = board, resource = holder.byKey.get(key)!, load = holder.loads!.get(key)!, { bins } = holder;
    const from = bins[0]?.from.getTime() ?? 0, to = bins[bins.length - 1]?.to.getTime() ?? 1;
    const span = (a: Date, b: Date) => {
        const x0 = Math.max(0, (a.getTime() - from) / (to - from)), x1 = Math.min(1, (b.getTime() - from) / (to - from));
        return x1 <= x0 ? undefined : { left: `${x0 * 100}%`, width: `${(x1 - x0) * 100}%` };
    };
    const held = load.hold.type === "some" ? span(load.hold.value.from, load.hold.value.to) : undefined;
    return <>
        {resource.jobs.map((job, i) => {
            const at = span(job.start, job.end);
            return at === undefined ? null : <Box key={i} css={styles.bar} style={at} data-kind={compareDate(job.start, board.day) <= 0 ? "prior" : "next"}><Box as="span" css={styles.barLabel}>{job.label}</Box></Box>;
        })}
        {held !== undefined && <Box css={styles.bar} style={held} data-kind="load" data-allocation-load="" data-over={over ? "" : undefined} data-draft={draft ? "" : undefined} data-linked={ringed ? "direct" : undefined} {...runMark(run)}>
            <Box as="span" css={styles.barLabel}>{quantityText(load.fill, holder.unit)}</Box>
        </Box>}
    </>;
}

/** A row under an open resource: what was there, or one move, with its own bar. */
function MoveRow({ scope: { board, holder, drawn, now }, row, today }: { readonly scope: RowScope; readonly row: Exclude<HolderRow, { type: "resource" }>; readonly today: { readonly left: number; readonly width: number } | undefined }) {
    const { styles, period, selection, day, drag } = board, view = holder.stock(row.key)!, { stock } = board.payload;
    const move = row.type === "move" ? row.step.move : undefined, kind = move === undefined ? undefined : board.kindOf(move.kind), booking = move === undefined ? undefined : kind?.plan.bookings.get(move.booking);
    const own = move !== undefined && selection?.type === "booking" && sameKey(selection.kind, move.kind) && sameKey(selection.id, move.booking);
    const lane = kind?.value.lanes.find(({ key }) => booking !== undefined && sameKey(key, booking.lane))?.label ?? "";
    const name = move === undefined ? stock.before : move.label;
    const when = move === undefined ? (period === "day" ? sameDay(day, board.range.from) ? "before today" : "before the day" : "before the period")
        : period === "day" ? `${move.flow.type === "in" ? "from" : "to"} ${lane} · ${timeText(move.at)}` : `${dayText(move.at)} · ${lane}`;
    const stretch = moveStretch(row, view, holder.bins, drawn), was = move === undefined ? undefined : kind?.held.bookings.get(move.booking);
    const draft = kind !== undefined && booking !== undefined && (was === undefined || !kind.domain.sameBooking(was, booking));
    // What a run of the optimiser did to the booking (#1409), on its own row's bar, and how it came to be here on hover.
    const op = kind === undefined || move === undefined ? undefined : opOf(board, kind, move.booking);
    // The landing of the booking selected is a grip: it moves along its row, a bin at a time.
    const movable = own && move.flow.type === "in" && kind!.value.booking.landing && drag.enabled && kind!.commands.canEdit(move.booking) && kind!.commands.bookingLocked(move.booking) === undefined;
    const says = move === undefined ? "" : `${move.label} · ${quantityText(move.quantity, holder.unit)}`, ghost = useMemo(() => <MoveGhost styles={styles} label={says} />, [styles, says]);
    const slot = move?.kind, id = move?.booking;
    const grip = useMemo(() => movable && slot !== undefined && id !== undefined ? { type: "land" as const, kind: slot, booking: id, resource: row.key } : undefined, [movable, slot, id, row.key]);
    const from = useMemo(() => grip === undefined ? null : panelGripCoord(drag.surface, grip), [grip, drag.surface]), handle = useDragEventChip(from, ghost, false, says);
    const held: typeof handle = handle === undefined || grip === undefined ? undefined : { ...handle,
        onPointerDown: event => { drag.arm(grip); handle.onPointerDown?.(event); }, onKeyDown: event => { event.stopPropagation(); if (event.key === " ") drag.arm(grip); handle.onKeyDown?.(event); } };
    const select = move === undefined ? undefined : () => board.inspect({ type: "booking", kind: move.kind, id: move.booking });
    return <Box css={[styles.resourceRow, styles.subRow]} data-allocation-item={move === undefined ? `${row.key}|before` : `${row.key}|${move.booking}`} data-selected={own ? "" : undefined} title={op?.provenance}
        {...(select === undefined ? {} : { role: "button", tabIndex: 0, "aria-label": `${name}, ${when}, ${quantityText(move!.quantity, holder.unit)}`, "aria-pressed": own, onClick: select,
            onKeyDown: (event: React.KeyboardEvent) => { if (event.key === "Enter" || event.key === " ") { takeKey(event); select(); } } })}>
        <Box css={[styles.resourceLabel, styles.subRowLabel]} data-last={row.last ? "" : undefined}>
            <Box css={styles.resourceText}>
                <Box as="span" css={styles.resourceName}>{name}</Box>
                <Box as="span" css={styles.resourceLine}>{when}</Box>
            </Box>
        </Box>
        <Box css={styles.plot} data-allocation-plot="">
            <DayColumn board={board} today={today} />
            {grip !== undefined && holder.bins.slice(drawn.from, drawn.to).map((bin, i) => <LandingBin key={bin.from.getTime()} board={board} count={holder.bins.length} index={drawn.from + i}
                target={{ type: "bin", slot: holder.slot, resource: row.key, at: bin.from }} />)}
            {stretch !== undefined && <BinBar styles={styles} stretch={stretch} bins={holder.bins.length} words={figure => signed(allocationWords().quantity(figure, ""))}
                handle={held} says={held === undefined ? undefined : `${says}, ${when} · drag to change when it ${lower(stock.in)}`}
                marks={{ "data-allocation-landing": own ? `${row.key}|${move.booking}` : undefined, "data-draggable": held === undefined ? undefined : "", "data-draft": draft && stretch.look === "load" ? "" : undefined, "data-linked": own ? "direct" : undefined, ...runMark(op) }} />}
            {now !== undefined && <NowLine styles={styles} at={now} data-allocation-now="" />}
        </Box>
    </Box>;
}

/** A bin a landing may be moved to, under its bar. */
function LandingBin({ board, target, index, count }: { readonly board: PanelsBoard; readonly target: Extract<PanelTarget, { type: "bin" }>; readonly index: number; readonly count: number }) {
    const { drag, styles } = board, { veto, options } = panelDropTarget(drag, target);
    const ref = useDropCell(drag.enabled ? panelTargetCoord(drag.surface, target) : null, false, veto, undefined, options);
    return <Box ref={ref} css={styles.landingBin} style={{ left: `${index / count * 100}%`, width: `${100 / count}%` }} data-allocation-landing-bin={target.at.getTime()} />;
}
