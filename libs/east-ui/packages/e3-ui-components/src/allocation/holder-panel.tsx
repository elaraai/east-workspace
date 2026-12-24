/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A panel that holds (#2094): the period across, a row a resource, its bar
 * what it has in each bin — and, open, a row under it for what was there and
 * for each move, in time order. Its bins share the panel's width down to 48px
 * each (`panel-across.tsx`).
 *
 * A move's bar is what its booking has there. Its amount is typed in it
 * (`amount-field.tsx`), held to what the booking has left; where it lands, it
 * is dragged to land later, or earlier again, a bin at a time. It has no end
 * to drag: what lands is there until it is drawn.
 *
 * Over resources that keep no stock a row is the plan day's load, for as long
 * as it is held (`load-row.tsx`), and the panel reaches some days either side
 * of the plan day. While something a fit judges is dragged or picked, what
 * refuses it is labelled over its rows, and a best fit out of view marked at
 * the panel's edge (`fit-marks.tsx`).
 *
 * @packageDocumentation
 */

import { memo, useCallback, useMemo, useState, type CSSProperties, type RefObject } from "react";
import { Box, chakra } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCaretDown, faCaretRight, faXmark } from "@fortawesome/free-solid-svg-icons";
import { StringType, equalFor } from "@elaraai/east";
import { takeKey, useDragEventChip, useDropCell } from "@elaraai/east-ui-components";
import { VirtualRows } from "@elaraai/east-ui-components/internal";
import { MoveGhost } from "../shared/schedule/move-ghost.js";
import { sameDay } from "../shared/schedule/window.js";
import { NowLine } from "../shared/time/now-line.js";
import { amountRange, amountRefusal, mostOf } from "./allocations-model.js";
import { AmountField, typedKey, useTypedInView } from "./amount-field.js";
import { quantityStep } from "./amounts.js";
import { BinBar } from "./bin-bar.js";
import { FitMarks } from "./fit-marks.js";
import { bookingCode } from "./inspector-model.js";
import { LoadBars, WeekGround, drawsWeeks, useLoadPreviews, type LoadPreview } from "./load-row.js";
import { DAY, allocationWords, compareFloat } from "./model.js";
import { NarrowedEmpty } from "./narrowed.js";
import { lower, useNouns } from "./nouns.js";
import { AcrossHead, DayColumn, PendingBar, useAcross, type DaySpan } from "./panel-across.js";
import type { PanelPlaces } from "./panel-places.js";
import { barStretches, moveStretch, type BinWindow, type HolderRow, type HolderRows } from "./panel-rows.js";
import { binText, dayText, loadLine, opOf, quantityText, resourceRun, runMark, severalDays, signed, timeText, troubleText, type HolderBoard, type PanelsBoard } from "./panels-board.js";
import { panelDropTarget, panelGripCoord, panelTargetCoord, type PanelTarget } from "./panels-drag.js";
import { ReadLine } from "./read-line.js";
import { binAt, landsOn } from "./stock.js";
import { SummaryBand } from "./summary-band.js";
import { LABEL_W, ROW_H } from "./timeline-layout.js";

const sameKey = equalFor(StringType);
/** A bin at its least, and one of a day that holds no figure, only what is held across it (px). */
const BIN_LEAST = 48, DAY_LEAST = 24;
/** How narrow a panel's bins go: it scrolls sideways before they are narrower (px). */
export const holderBinLeast = ({ stocked, bins }: Pick<HolderBoard, "stocked" | "bins">): number => !stocked && bins[0] !== undefined && bins[0].to.getTime() - bins[0].from.getTime() >= DAY ? DAY_LEAST : BIN_LEAST;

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

/** The amount being typed: whose, on which resource, over which bin of the panel, and the key that opened the field. */
interface Typing { readonly resource: string; readonly kind: string; readonly id: string; readonly bin: number; readonly seed: string | undefined }

/** What every row reads of its panel. */
interface RowScope { readonly board: PanelsBoard; readonly holder: HolderBoard; readonly drawn: BinWindow; readonly now: number | undefined; readonly drafted: ReadonlySet<string>;
    readonly previews: ReadonlyMap<string, LoadPreview>; /** Whether its weekends are shaded and its weeks ruled. */ readonly weeks: boolean;
    readonly typing: Typing | undefined; readonly type: (next: Typing | undefined) => void; /** Gives a move's row the keyboard back. */ readonly home: (resource: string, id: string) => void; /** Where a fit's reason ends: 22px in from the end of the bins in view, off the plot's own end (px). */ readonly reason: number }

/** A move's row, by its resource and its booking: what the tests, and the keyboard's way back, find it by. */
const moveMark = (resource: string, id: string): string => `${resource}|${id}`;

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
    const { styles, follow, selection } = board, { bins, scale } = holder;
    const drafted = useMemo(() => draftedOn(holder), [holder]);

    // What is followed into view (A12): the booking selected's own row under its resource, else the resource's.
    const own = selection?.type === "booking" ? selection : undefined, booking = own === undefined ? undefined : board.kindOf(own.kind)?.plan.bookings.get(own.id);
    const first = follow.thing !== undefined ? (sameKey(follow.thing.slot, holder.slot) ? follow.thing.key : undefined)
        : board.focus !== undefined && sameKey(board.focus.slot, holder.slot) ? [...board.focus.keys].find(key => rows.row(key) !== undefined) : undefined;
    const row = first === undefined ? undefined : (own === undefined ? undefined : rows.move(first, own.kind, own.id)) ?? rows.row(first);
    const landing = booking === undefined || first === undefined ? undefined : landsOn(booking, first);
    const to = useMemo(() => row === undefined ? undefined : { top: row * ROW_H, height: ROW_H }, [row]);
    const least = holderBinLeast(holder), { pane, across, room, plot, drawn, now, today, start } = useAcross({ board, slot: holder.slot, bins, scale, least, root, places, to, when: landing,
        changed: () => rows.rows.flatMap((at, i) => at.type === "resource" && resourceRun(board, holder, at.key) ? [{ top: i * ROW_H, height: ROW_H }] : []) });
    // What is selected is held for some days from the plan day on: they are its band, over every row, and in ink on the ruler (A13).
    const kept = board.focus !== undefined && sameKey(board.focus.slot, holder.slot) ? holder.loads?.get([...board.focus.keys][0] ?? "")?.hold : undefined, hold = kept?.type === "some" ? kept.value : undefined;
    const days = useMemo(() => {
        if (today === undefined || hold === undefined) return today;
        const from = bins[0]!.from.getTime(), to = bins[bins.length - 1]!.to.getTime();
        return { left: today.left, width: Math.max(today.width, (Math.min(hold.to.getTime(), to) - from) / (to - from) - today.left) };
    }, [today, hold, bins]);
    const previews = useLoadPreviews(board, holder), several = severalDays(bins);
    const [typing, type] = useState<Typing>();
    // A field whose move has gone, or takes no edit any more, closes.
    const typed = typing === undefined ? undefined : board.kindOf(typing.kind)?.commands;
    const open = typing !== undefined && typed?.canEdit(typing.id) === true && typed.bookingLocked(typing.id) === undefined && rows.move(typing.resource, typing.kind, typing.id) !== undefined ? typing : undefined;
    useTypedInView({ pane, room, plot }, bins.length, open?.bin ?? -1);
    const home = useCallback((resource: string, id: string) => {
        const el = [...(pane.current?.querySelectorAll<HTMLElement>("[data-allocation-item]") ?? [])].find(of => sameKey(of.dataset.allocationItem ?? "", moveMark(resource, id)));
        el?.focus({ preventScroll: true });
    }, [pane]);
    const nouns = useNouns(), names = useMemo(() => bins.map(bin => binText(bins, bin)), [bins]);
    const sizes = useMemo(() => rows.rows.map(() => ROW_H), [rows]);
    const getItemKey = useCallback((index: number) => {
        const at = rows.rows[index]!;
        return at.type === "resource" ? at.key : at.type === "before" ? `${at.key}\u0000before` : `${at.key}\u0000${at.step.move.kind}\u0000${at.step.move.booking}`;
    }, [rows]);
    if (rows.rows.length === 0 && holder.source.chosen === true && holder.source.clear !== undefined) return <NarrowedEmpty styles={styles} clear={holder.source.clear} />;
    const reason = Math.max(0, plot - across - room) + 22;
    const scope: RowScope = { board, holder, drawn, now, drafted, previews, weeks: drawsWeeks(holder), typing: open, type, home, reason };
    return <VirtualRows fillParent height={undefined} maxHeight={undefined} rootCss={styles.resourcePane} minWidth={`calc(${LABEL_W}px + ${bins.length * least}px)`} scrollElRef={pane} headerZIndex={6}
        count={rows.rows.length} getItemKey={getItemKey} sizes={sizes} measureRows={false}
        header={<><AcrossHead board={board} slot={holder.slot} bins={bins} scale={scale} start={start} captions={[several ? "Week" : "Day", holder.noun.one ?? nouns.resource.one]} units={several ? "week" : "day"}
            wide={plot / Math.max(1, bins.length)} marked={several && hold !== undefined ? { from: board.day, to: hold.to } : undefined} />
            <SummaryBand board={board} slot={holder.slot} columns={names} beside="labels"><DayColumn board={board} today={today} /></SummaryBand></>}
        overlay={<>
            {says && <ReadLine board={board} pane={pane} across />}
            <FitMarks board={board} holder={holder} rows={rows} pane={pane} across={across} end={reason} />
        </>}
        renderRow={index => {
            const at = rows.rows[index]!;
            return at.type === "resource" ? <ResourceRow scope={scope} resource={at.key} today={days} /> : <MoveRow scope={scope} row={at} today={today} last={index > 0 && index === rows.rows.length - 1} />;
        }} />;
}

interface ResourceRowProps { readonly scope: RowScope; readonly resource: string; readonly today: DaySpan | undefined }

/** A resource's row, as a drop target: outside its body, so the pointer moving draws nothing in it again (A35). */
function ResourceRow(props: ResourceRowProps) {
    const { scope: { board: { drag }, holder }, resource } = props;
    const target: PanelTarget = { type: "resource", slot: holder.slot, resource }, { veto, options } = panelDropTarget(drag, target);
    const drop = useDropCell(drag.enabled ? panelTargetCoord(drag.surface, target) : null, false, veto, undefined, options);
    return <ResourceRowBody {...props} drop={drop} />;
}

/** What a resource's row says: its name and what its kind says of it, or its trouble; and what it has in each bin. */
const ResourceRowBody = memo(function ResourceRowBody({ scope, resource: key, today, drop }: ResourceRowProps & { readonly drop: ReturnType<typeof useDropCell> }) {
    const { board, holder, drawn, now, drafted, reason } = scope, { styles, drag, pick, focus, selection, period } = board;
    const resource = holder.byKey.get(key)!, view = holder.stock(key), open = board.isOpen(holder.slot, key), moves = view?.steps.length ?? 0;
    const target: PanelTarget = { type: "resource", slot: holder.slot, resource: key };
    const focused = focus !== undefined && sameKey(focus.slot, holder.slot) && focus.keys.has(key), trouble = troubleText(view, holder.unit, period);
    const fit = drag.subject === undefined ? undefined : drag.fits.get(key), rank = drag.ranks.indexOf(key), ranked = fit?.type === "fits" && rank >= 0;
    const line = loadLine(holder, board.day, key);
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
            {scope.weeks && <WeekGround styles={styles} bins={holder.bins} weeks />}
            <DayColumn board={board} today={today} />
            {/* A load of resources that keep no stock starts on the plan day, however long it is held. */}
            {view === undefined && line === undefined && board.read.state === "pending" && <PendingBar board={board} over={holder.stocked ? undefined : today} />}
            {stretches.map(stretch => <BinBar key={`${stretch.look}:${stretch.from}`} styles={styles} stretch={stretch} bins={holder.bins.length} words={figure => signed(allocationWords().quantity(figure, ""))}
                marks={{ "data-allocation-load": stretch.look === "load" ? "" : undefined, "data-over": stretch.look === "load" && view?.issue !== undefined ? "" : undefined,
                    "data-draft": stretch.look === "load" && drafted.has(key) ? "" : undefined, "data-linked": ringed && (stretch.look === "load" || !loaded) ? "direct" : undefined, ...(stretch.look === "load" || !loaded ? runMark(run) : {}) }} />)}
            {line !== undefined && <LoadBars board={board} holder={holder} resource={key} draft={drafted.has(key)} ringed={ringed} run={run} fit={fit} preview={ranked ? scope.previews.get(key) : undefined} />}
            {now !== undefined && <NowLine styles={styles} at={now} data-allocation-now="" />}
            {fit !== undefined && <Box as="span" css={styles.reason} style={{ "--reason-end": `${reason}px` } as CSSProperties} data-allocation-reason="" data-refused={fit.type === "refused" ? "" : undefined}>
                {fit.type === "refused" ? <><FontAwesomeIcon icon={faXmark} aria-label="Doesn't fit" /> {fit.value.reason}</> : fit.value.why}
            </Box>}
        </Box>
    </Box>;
});

/** A row under an open resource: what was there, or one move, with its own bar; `last`, the panel's last, whose field has nothing under it to say a refusal over. */
function MoveRow({ scope, row, today, last }: { readonly scope: RowScope; readonly row: Exclude<HolderRow, { type: "resource" }>; readonly today: DaySpan | undefined; readonly last: boolean }) {
    const { board, holder, drawn, now, typing, type } = scope;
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
    // Its amount is typed in its bar; and a landing is a grip: it moves along its row, a bin at a time.
    const editable = move !== undefined && kind !== undefined && booking?.allocations.has(row.key) === true && kind.commands.canEdit(move.booking) && kind.commands.bookingLocked(move.booking) === undefined;
    const movable = editable && move.flow.type === "in" && kind.value.booking.landing && drag.enabled;
    const says = move === undefined ? "" : `${move.label} · ${quantityText(move.quantity, holder.unit)}`, ghost = useMemo(() => <MoveGhost styles={styles} label={says} />, [styles, says]);
    const slot = move?.kind, id = move?.booking;
    const grip = useMemo(() => movable && slot !== undefined && id !== undefined ? { type: "land" as const, kind: slot, booking: id, resource: row.key } : undefined, [movable, slot, id, row.key]);
    const from = useMemo(() => grip === undefined ? null : panelGripCoord(drag.surface, grip), [grip, drag.surface]), handle = useDragEventChip(from, ghost, false, says);
    const held: typeof handle = handle === undefined || grip === undefined ? undefined : { ...handle,
        onPointerDown: event => { drag.arm(grip); handle.onPointerDown?.(event); }, onKeyDown: event => { event.stopPropagation(); if (event.key === " ") drag.arm(grip); handle.onKeyDown?.(event); } };
    const select = move === undefined ? undefined : () => board.inspect({ type: "booking", kind: move.kind, id: move.booking });
    const open = !editable ? undefined : (bin: number, seed?: string) => { if (!own) select!(); type({ resource: row.key, kind: move.kind, id: move.booking, bin, seed }); };
    const typed = open !== undefined && typing !== undefined && sameKey(typing.resource, row.key) && sameKey(typing.kind, move!.kind) && sameKey(typing.id, move!.booking) ? typing : undefined;
    // The bins it may land in take it while it is selected, or being dragged.
    const lands = grip !== undefined && (own || (drag.grip?.type === "land" && sameKey(drag.grip.kind, grip.kind) && sameKey(drag.grip.booking, grip.booking) && sameKey(drag.grip.resource, grip.resource)));
    return <Box css={[styles.resourceRow, styles.subRow]} data-allocation-item={moveMark(row.key, move === undefined ? "before" : move.booking)} data-selected={own ? "" : undefined} title={op?.provenance}
        {...(select === undefined ? {} : { role: "button", tabIndex: 0, "aria-label": `${name}, ${when}, ${quantityText(move!.quantity, holder.unit)}`, "aria-pressed": own, onClick: select,
            onKeyDown: (event: React.KeyboardEvent) => {
                if (event.target !== event.currentTarget) return;
                // Enter, F2 or a digit types its amount, as on a booking's own bar; Space selects it.
                const key = open === undefined ? undefined : typedKey(event);
                if (key !== undefined) { takeKey(event); open!(Math.max(0, binAt(holder.bins, move!.at)), key.seed); return; }
                if (event.key === "Enter" || event.key === " ") { takeKey(event); select(); }
            } })}>
        <Box css={[styles.resourceLabel, styles.subRowLabel]} data-last={row.last ? "" : undefined}>
            <Box css={styles.resourceText}>
                <Box as="span" css={styles.resourceName}>{name}</Box>
                <Box as="span" css={styles.resourceLine}>{when}</Box>
            </Box>
        </Box>
        <Box css={styles.plot} data-allocation-plot="">
            <DayColumn board={board} today={today} />
            {lands && holder.bins.slice(drawn.from, drawn.to).map((bin, i) => <LandingBin key={bin.from.getTime()} board={board} count={holder.bins.length} index={drawn.from + i}
                target={{ type: "bin", slot: holder.slot, resource: row.key, at: bin.from }} />)}
            {stretch !== undefined && <BinBar styles={styles} stretch={stretch} bins={holder.bins.length} words={figure => signed(allocationWords().quantity(figure, ""))}
                handle={held} type={open === undefined ? undefined : { open, says: `${quantityText(move!.quantity, holder.unit)} · double-click to type another` }} says={held === undefined ? undefined : `${says}, ${when} · drag to change when it ${lower(stock.in)}`}
                marks={{ "data-allocation-landing": own || held !== undefined ? moveMark(row.key, move!.booking) : undefined, "data-draggable": held === undefined ? undefined : "", "data-draft": draft && stretch.look === "load" ? "" : undefined, "data-linked": own ? "direct" : undefined, ...runMark(op) }} />}
            {typed !== undefined && <MoveField key={typed.bin} scope={scope} typing={typed} above={last} />}
            {now !== undefined && <NowLine styles={styles} at={now} data-allocation-now="" />}
        </Box>
    </Box>;
}

/** The field a move's amount is typed in, over a bin of its bar: from nothing, which unlinks it, to its own and what its booking has unallocated. */
function MoveField({ scope: { board, holder, type, home }, typing: { resource, kind: slot, id, bin, seed }, above }: { readonly scope: RowScope; readonly typing: Typing; readonly above: boolean }) {
    const kind = board.kindOf(slot)!, booking = kind.plan.bookings.get(id)!, { labels } = kind.value, now = booking.allocations.get(resource) ?? 0, step = quantityStep(kind.value), code = bookingCode(kind.context, booking, labels);
    const close = (stays: boolean) => { type(undefined); if (stays) home(resource, id); };
    return <AmountField board={board} over={{ from: bin, to: bin + 1, stack: 0 }} count={holder.bins.length} at={0} now={now} seed={seed} step={step} above={above}
        name={`${code} on ${holder.byKey.get(resource)?.label ?? resource}, ${amountRange(mostOf(booking, resource), step, holder.unit)}`}
        refuse={amount => amountRefusal({ booking, resource, amount, code, noun: labels.resource, unit: holder.unit })}
        onWrite={(amount, move) => { if (compareFloat(amount, now) !== 0) kind.commands.setAllocation(id, resource, amount); close(move !== "leave"); }} onCancel={() => close(true)} />;
}

/** A bin a landing may be moved to, under its bar. */
function LandingBin({ board, target, index, count }: { readonly board: PanelsBoard; readonly target: Extract<PanelTarget, { type: "bin" }>; readonly index: number; readonly count: number }) {
    const { drag, styles } = board, { veto, options } = panelDropTarget(drag, target);
    const ref = useDropCell(drag.enabled ? panelTargetCoord(drag.surface, target) : null, false, veto, undefined, options);
    return <Box ref={ref} css={styles.landingBin} style={{ left: `${index / count * 100}%`, width: `${100 / count}%` }} data-allocation-landing-bin={target.at.getTime()} />;
}
