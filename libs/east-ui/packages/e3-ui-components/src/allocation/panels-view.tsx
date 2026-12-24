/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The panels of a board, side by side (#2093, #2094): each open panel on its
 * own time axis, each folded one a rail, and the links between them.
 *
 * @packageDocumentation
 */

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { Box } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faLink } from "@fortawesome/free-solid-svg-icons";
import { StringType, equalFor } from "@elaraai/east";
import { DockPane } from "@elaraai/east-ui-components";
import type { OptimiseSessions } from "../shared/func/use-optimise.js";
import { Seg } from "../shared/schedule/segments.js";
import { HolderPanel, holderBinLeast } from "./holder-panel.js";
import { LanePanel, lanesShown, type ShownLanes } from "./lane-panel.js";
import { compareString } from "./model.js";
import type { LinkedPanel, PanelPlace } from "./panel-links.js";
import type { OptimiseAim } from "./optimise-runs.js";
import { PanelPlaces } from "./panel-places.js";
import { holderRows, panelLanes, type HolderRows } from "./panel-rows.js";
import { PanelTable, tableLeast } from "./panel-table.js";
import { RowPanel } from "./row-panel.js";
import { panelRange, panelRun, railBoxes, type HolderBoard, type KindBoard, type PanelsBoard } from "./panels-board.js";
import { PanelsOver, useSlide } from "./panels-over.js";
import { LANE_LEAST, LANE_NARROW, PANEL_RAIL, laneWidths, panelSide, type PanelsRoom } from "./panels.js";
import { RailBoxes } from "./rail-boxes.js";
import { LABEL_W } from "./timeline-layout.js";

const sameKey = equalFor(StringType);
/** The room the panels are laid out in before main has been measured (px). */
const UNMEASURED = 1280;
/** The rule a panel draws at its edge, the recipe's (px). */
const PANEL_RULE = 1;

/** The least width a panel's table takes. */
export const panelLeast = (kind: Pick<KindBoard, "flow" | "value" | "across"> | undefined, gutter: number): number => tableLeast(kind, gutter);

/**
 * What a panel's width holds beside what it draws: its own rule, and a scrollbar as the browser lays one out in the board, under
 * the page's own rules — none where it draws them over what scrolls.
 *
 * @param ref - An element of the board, whose document it is measured in
 * @returns The width (px); the rule's alone until the scrollbar is measured
 */
export function useScrollGutter(ref: RefObject<HTMLElement | null>): number {
    const [gutter, setGutter] = useState(PANEL_RULE);
    useLayoutEffect(() => {
        const host = ref.current;
        if (host === null) return;
        // Kept room for as a panel keeps it: what is laid out in it is narrower by the scrollbar, drawn or not.
        const probe = host.ownerDocument.createElement("div"), within = host.ownerDocument.createElement("div");
        probe.style.cssText = "position:absolute;visibility:hidden;overflow-y:auto;scrollbar-gutter:stable;width:60px;height:60px";
        probe.append(within);
        host.append(probe);
        setGutter(PANEL_RULE + probe.offsetWidth - within.offsetWidth);
        probe.remove();
    }, [ref]);
    return gutter;
}

/** Props of {@link PanelsView}. */
export interface PanelsViewProps {
    readonly board: PanelsBoard;
    readonly room: PanelsRoom;
    /** The open panels' slots, in the board's order. */
    readonly open: readonly string[];
    readonly toggle: (slot: string) => void;
    readonly sessions: OptimiseSessions;
    /** What a run of the optimiser would change, or is changing. */
    readonly aim?: (OptimiseAim & { readonly running: boolean }) | undefined;
}

/**
 * Outlines the bookings on the resource a drag rests on, for its verdict (A29), as the drag moves: marked on their cards, so no
 * card is drawn again for the pointer (A35).
 *
 * @param root - The panels
 * @param board - The board
 */
function useRestMarks(root: RefObject<HTMLElement | null>, board: PanelsBoard): void {
    const { rest, grip } = board.drag, latest = useRef(board);
    latest.current = board;
    const mark = useCallback(() => {
        const box = root.current, at = rest.get();
        if (box === null) return;
        for (const el of box.querySelectorAll("[data-drop-target]")) el.removeAttribute("data-drop-target");
        const on = at?.target.type === "resource" || at?.target.type === "bin" ? at.target : undefined;
        if (at === undefined || on === undefined) return;
        for (const el of box.querySelectorAll<HTMLElement>("[data-allocation-card]")) {
            const kind = latest.current.kindOf(el.dataset.allocationKind ?? "");
            if (kind !== undefined && sameKey(kind.holder, on.slot) && kind.plan.bookings.get(el.dataset.allocationCard ?? "")?.allocations.has(on.resource) === true) el.setAttribute("data-drop-target", at.allowed ? "fits" : "refused");
        }
    }, [root, rest]);
    useEffect(() => { mark(); return rest.subscribe(mark); }, [rest, mark]);
    // What is drawn while the drag rests is marked as it is drawn.
    useLayoutEffect(() => { if (grip !== undefined) mark(); });
}

/** One panel of the board, and what it draws on the Timeline. */
interface Drawn { readonly slot: string; readonly name: string; readonly icon: string; readonly kind: KindBoard | undefined; readonly holder: HolderBoard | undefined; readonly lanes: ShownLanes | undefined; readonly rows: HolderRows | undefined }

/** The panels (see the module docs). */
export function PanelsView({ board, room, open, toggle, aim }: PanelsViewProps) {
    const { styles, payload, window, kinds, holders, day, range, drag } = board, root = useRef<HTMLDivElement | null>(null), [places] = useState(() => new PanelPlaces());
    const timeline = window.view.layout === "timeline";
    const { isOpen, optimised, lit } = board;
    const drawn = useMemo(() => payload.panels.map(({ slot, name, icon, hours }): Drawn => {
        const kind = kinds.find(k => sameKey(k.lanes, slot)), holder = holders.find(h => sameKey(h.slot, slot)), keys = kind === undefined ? undefined : lanesShown(kind);
        const requests = kind?.requestsShown.keys, run = kind === undefined ? undefined : panelRun({ optimised, lit, day, range }, kind);
        return {
            slot, name, icon, kind, holder,
            lanes: kind === undefined || keys === undefined || run === undefined ? undefined : { keys, run, lanes: panelLanes({ ghosts: run.ghosts.map(({ booking }) => booking),
                day, hours, bin: kind.bin, span: kind.value.booking.span, lanes: keys, bookings: kind.today.plan.bookings,
                shows: ({ request }) => requests?.type !== "some" || request.type === "none" || requests.value.has(request.value) }) },
            rows: holder === undefined ? undefined : holderRows(holder.resources.flatMap(({ key }) => holder.shown.keys.type === "some" && !holder.shown.keys.value.has(key) ? [] : [key]), key => isOpen(slot, key), holder.stock),
        };
    }), [payload.panels, kinds, holders, day, range, isOpen, optimised, lit]);
    // Too narrow for two, one panel shows at a time, a strip over it to switch them: it has all the room, and no folded one draws a rail beside it.
    const { narrow } = board;
    const across = Number.isFinite(room.room) ? room.room : UNMEASURED, widths = laneWidths(narrow ? room.panels.filter(({ id }) => open.includes(id)) : room.panels, open, across, room.gutter, narrow ? LANE_NARROW : LANE_LEAST);
    useSlide(root, open);
    useRestMarks(root, board);
    // While a resource is dragged, whether a free bin would hold it (A32).
    const held = drag.grip?.type === "resource" ? drag.grip : undefined, take = held === undefined ? undefined : kinds.find(kind => sameKey(kind.holder, held.slot) && kind.fit.takes !== undefined)?.fit.takes?.reply(held.resource);
    const unheld = take?.state === "judged" && take.reserve?.type === "refused";
    const books = (slot: string) => drawn.find(panel => sameKey(panel.slot, slot))?.kind !== undefined;
    // To the right of the panel its allocations are on, a panel that books is mirrored.
    const mirrored = (kind: KindBoard, i: number) => payload.panels.findIndex(({ slot }) => sameKey(slot, kind.holder)) < i;
    // The panels a run is about say so on their own labels, and the channel between two on its link: never what is in them.
    const litChannel = (left: string, right: string) => aim?.links.some(([a, b]) => sameKey(a, left) && sameKey(b, right)) === true ? (aim.running ? "running" : "") : undefined;
    const litPanel = (slot: string) => aim !== undefined && (aim.panels.has(slot) || aim.links.some(pair => pair.includes(slot))) ? (aim.running ? "running" : "") : undefined;
    const alone = open.length === 1, holds = open.some(slot => !books(slot)), says = open[0];
    const pane = ({ slot, name, icon, kind, holder, lanes, rows }: Drawn, i: number) => {
        const isShown = open.includes(slot), lane = widths.get(slot) ?? LANE_LEAST, { boxes, total, totalSays } = railBoxes(board, slot), range = panelRange(board, slot);
        // A panel's summary is as tall as this says, wherever it is drawn; on the panel's rail its words are after the panel's total.
        const summary = board.summaries.of(slot), sized = (style?: CSSProperties): CSSProperties | undefined => summary === undefined ? style : { ...style, "--allocation-summary": `${summary.height}px` } as CSSProperties;
        const sums = summary?.made?.note === undefined ? totalSays : `${totalSays} · ${summary.made.note.text}`;
        const body = !isShown ? null : !timeline ? <PanelTable board={board} slot={slot} />
            : kind?.across === true && lanes !== undefined && holder !== undefined ? <RowPanel board={board} kind={kind} holder={holder} shown={lanes} says={says === slot} root={root} places={places} />
            : kind !== undefined && lanes !== undefined ? <LanePanel board={board} kind={kind} shown={lanes} lane={lane} mirrored={mirrored(kind, i)} says={says === slot} root={root} places={places} />
                : holder !== undefined && rows !== undefined ? <HolderPanel board={board} holder={holder} rows={rows} says={says === slot} root={root} places={places} /> : null;
        // The board's one panel is its main area, and where one shows at a time the strip over it names it: no row of its own
        // says so again, and there is nothing to fold it beside.
        if (drawn.length === 1 || narrow) return <Box css={styles.panel} style={sized()} data-allocation-panel-box={slot} data-fill="" data-bare="" data-optimise-aim={litPanel(slot)}>{body}</Box>;
        // Beside a panel that holds, a panel that books is as wide as its lanes; else, as in the Table, the open panels share the room.
        const fixed = timeline && holds && kind !== undefined, width = `${48 + (lanes?.keys.length ?? 0) * lane + room.gutter}px`;
        return <Box css={styles.panel} style={!isShown ? { width: `${PANEL_RAIL}px` } : sized(fixed ? { width } : undefined)} data-allocation-panel-box={slot} data-fill={isShown && !fixed ? "" : undefined} data-optimise-aim={litPanel(slot)}>
            <DockPane storageKey={`${board.storageKey}.panel.${slot}`} tabs={[{ key: slot, label: name, count: range, body }]} label={name} icon={icon} surface="shell" railSize={`${PANEL_RAIL}px`}
                expandedSize="100%" side={panelSide(room.panels, open, i)} collapsible={!alone || !isShown} tabCollapses collapsed={!isShown} onCollapsedChange={() => toggle(slot)} keepMounted={false}
                badge={boxes.length > 0 ? boxes.length : total} active={boxes.length > 0} detail={boxes.length > 0 ? undefined : sums} railBody={boxes.length === 0 ? undefined : <RailBoxes styles={styles} boxes={boxes} onBox={key => board.reveal(slot, key)} />} />
        </Box>;
    };
    if (narrow && drawn.length > 1) {
        const at = drawn.findIndex(({ slot }) => sameKey(slot, open[0]!));
        return <Box ref={root} css={styles.panels} data-allocation-panels="" data-allocation-timeline={timeline ? "" : undefined} data-narrow="">
            <Box css={styles.panelSwitch}><Seg label="Panels" name="panel" scope="allocation" fullWidth active={open[0]!} onPick={slot => { if (compareString(slot, open[0]!) !== 0) toggle(slot); }}
                items={drawn.map(({ slot, name }) => ({ key: slot, label: name }))} /></Box>
            {pane(drawn[at]!, at)}
        </Box>;
    }
    const linked = drawn.map(({ kind, holder, lanes, rows, slot }, i) => (place: PanelPlace): LinkedPanel => kind !== undefined && lanes !== undefined
        ? { type: "lanes", slot, place, kind: kind.slot, lanes: lanes.lanes, lane: widths.get(slot) ?? LANE_LEAST, count: lanes.keys.length, mirrored: mirrored(kind, i) }
        : { type: "holds", slot, place, rows: rows!, bins: holder!.bins, plot: Math.max(place.width - LABEL_W, holder!.bins.length * holderBinLeast(holder!)) });
    return <Box ref={root} css={styles.panels} data-allocation-panels="" data-allocation-timeline={timeline ? "" : undefined} data-allocation-drag={drag.grip?.type}
        data-allocation-pick={board.pick !== undefined && drag.grip === undefined ? "" : undefined} data-reserve={unheld ? "refused" : undefined}>
        {drawn.map((panel, i) => <Fragment key={panel.slot}>
            {timeline && i > 0 && open.includes(panel.slot) && open.includes(drawn[i - 1]!.slot) && <Box css={styles.panelChannel} data-allocation-channel="" data-optimise-aim={litChannel(drawn[i - 1]!.slot, panel.slot)}>
                <Box css={styles.panelChannelHead} />
                <Box css={styles.channelHead} title="Links run through this channel"><span /><span><FontAwesomeIcon icon={faLink} aria-hidden="true" /></span></Box>
            </Box>}
            {pane(panel, i)}
        </Fragment>)}
        {timeline && drawn.length > 1 && <PanelsOver board={board} panels={linked} slots={drawn.map(({ slot }) => slot)} open={open} places={places} root={root} />}
    </Box>;
}
