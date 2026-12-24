/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Which of a board's panels are open, and how wide each is (#2093).
 *
 * At least one panel is open, and any set of them may be, if it fits the main
 * area. The least a panel takes is its axis' own: a lane panel's hours and its
 * lanes at 96px, or a holding panel's labels and four bins; in the Table, its
 * columns' least widths. A folded one is a rail, and between two open
 * neighbours of the Timeline their links have a channel as wide.
 *
 * What the viewer opened is kept (`PanelsView`) apart from what fits
 * (`shownPanels`): opening a panel that does not fit folds the one farthest
 * from it, and that is what is kept; a dock opened beside the board, or a
 * narrower window, folds panels only while it lasts, and never the one opened
 * last. A room for one panel at a time shows the one opened last, and a press
 * there shows another without folding what was open; its lanes, narrower there,
 * share the room before they scroll. Each layout keeps its own.
 *
 * Pure: no React, no DOM.
 *
 * @packageDocumentation
 */

/** One panel as its room is worked out. `lanes` is a lane panel's lane count; `undefined`, the panel that holds. */
export interface PanelRoom { readonly id: string; readonly lanes: number | undefined; readonly table: number }
export type PanelLayout = "timeline" | "table";

/** A folded panel's rail, and the link channel between two open ones (px). */
export const PANEL_RAIL = 48;
/** The hour column, a lane at its least and at its most beside the panel that holds, and the labels and four bins (px). */
export const HOURS_W = 48, LANE_LEAST = 96, LANE_MOST = 120, ROWS_LEAST = 152 + 4 * 48;
/** A lane at its least where one panel shows at a time (px): a card's code whole in it, and its resource. */
export const LANE_NARROW = 72;

const laneWidth = (lanes: number, lane: number, gutter: number) => HOURS_W + lanes * lane + gutter;

/** The least width a set of open panels takes, the rails and the channels among it. */
export function panelsLeast(panels: readonly PanelRoom[], open: readonly string[], layout: PanelLayout, gutter: number): number {
    const is = (i: number) => panels[i] !== undefined && open.includes(panels[i].id);
    return panels.reduce((n, p, i) => n + (!is(i) ? PANEL_RAIL
        : layout === "table" ? p.table
            : (p.lanes === undefined ? ROWS_LEAST : laneWidth(p.lanes, LANE_LEAST, gutter)) + (is(i - 1) ? PANEL_RAIL : 0)), 0);
}

/** Folds until the open panels fit: the panel farthest from `keep`; of two as far, the one without the selection; then the right one. */
export function fitPanels(panels: readonly PanelRoom[], open: readonly string[], keep: string, room: number, layout: PanelLayout, gutter: number,
    selected: (id: string) => boolean): string[] {
    const at = (id: string) => panels.findIndex(p => p.id === id);
    let left = panels.map(p => p.id).filter(id => open.includes(id));
    while (left.length > 1 && panelsLeast(panels, left, layout, gutter) > room) {
        const go = left.filter(id => id !== keep).sort((a, b) => Math.abs(at(b) - at(keep)) - Math.abs(at(a) - at(keep))
            || Number(selected(a)) - Number(selected(b)) || at(b) - at(a))[0]!;
        left = left.filter(id => id !== go);
    }
    return left;
}

/** The side a panel folds to, where its control stands: the start with every open neighbour after it, else the end. The first panel's is the start with none open beside it. */
export function panelSide(panels: readonly PanelRoom[], open: readonly string[], index: number): "start" | "end" {
    const before = panels.some((p, i) => i < index && open.includes(p.id)), after = panels.some((p, i) => i > index && open.includes(p.id));
    return before ? "end" : after || index === 0 ? "start" : "end";
}

/**
 * Each open lane panel's lane width: with the panel that holds folded, every lane shares the room; beside it, 96 to 120 px once
 * it has its least.
 *
 * @param panels - The panels laid out
 * @param open - The open ones
 * @param room - The main area's width (px)
 * @param gutter - What a panel's width holds beside what it draws (px)
 * @param least - The least a lane that shares the room is; past it, the panel scrolls across
 * @returns The width of a lane, by its panel
 */
export function laneWidths(panels: readonly PanelRoom[], open: readonly string[], room: number, gutter: number, least: number = LANE_LEAST): ReadonlyMap<string, number> {
    const shown = panels.filter(p => open.includes(p.id)), lanePanels = shown.filter(p => p.lanes !== undefined);
    const beside = shown.some(p => p.lanes === undefined), total = lanePanels.reduce((n, p) => n + p.lanes!, 0);
    const spare = room - panelsLeast(panels, open, "timeline", gutter);
    const lane = beside ? Math.max(LANE_LEAST, Math.min(LANE_MOST, LANE_LEAST + Math.floor(spare / Math.max(1, total)))) : Math.max(least, LANE_LEAST + spare / Math.max(1, total));
    return new Map(lanePanels.map(p => [p.id, lane]));
}

/** What the viewer opened, a layout at a time, and the panel opened last. */
export interface PanelsView {
    /** The panels open in the Timeline, by slot. */
    readonly timeline: readonly string[];
    /** The panels open in the Table. */
    readonly table: readonly string[];
    /** The panel opened last: what a narrower room never folds, and what stays open across a switch of layout. */
    readonly last: string;
}

/** The room a board's panels are laid out in. */
export interface PanelsRoom {
    readonly panels: readonly PanelRoom[];
    readonly layout: PanelLayout;
    /** The main area's width (px). */
    readonly room: number;
    /** What a panel's width holds beside what it draws: its rule, and a scrollbar's width (px). */
    readonly gutter: number;
    /** Whether the selection is in a panel. */
    readonly selected: (id: string) => boolean;
    /** Whether it shows one panel at a time (#2097). */
    readonly single: boolean;
}

/** The panel a narrower room keeps: the one opened last where it is open, else the first open. */
const keptOf = (open: readonly string[], last: string): string => open.includes(last) ? last : open[0]!;

/**
 * The panels a layout shows: those the viewer opened there, folded until they fit, or to the one opened last where one shows
 * at a time. One the board no longer has is dropped; with none left, the first panel is open.
 *
 * @param view - What the viewer opened
 * @param at - The room they are laid out in
 * @returns The open panels, in the board's order; at least one
 */
export function shownPanels(view: PanelsView, at: PanelsRoom): string[] {
    const known = at.panels.map(p => p.id).filter(id => view[at.layout].includes(id));
    const open = known.length > 0 ? known : at.panels.slice(0, 1).map(p => p.id);
    if (open.length < 2) return open;
    return at.single ? [keptOf(open, view.last)] : fitPanels(at.panels, open, keptOf(open, view.last), at.room, at.layout, at.gutter, at.selected);
}

/**
 * Opens a panel, or folds it: what a press on its row, or on its rail, does. The only one open does not fold. What is
 * kept is what then shows, so the next press starts from what the viewer sees.
 *
 * @param view - What the viewer opened
 * @param id - The panel pressed
 * @param at - The room they are laid out in
 * @returns What is open now; `view` itself where nothing changes
 */
export function togglePanel(view: PanelsView, id: string, at: PanelsRoom): PanelsView {
    const shown = shownPanels(view, at);
    if (!shown.includes(id)) return openPanel(view, id, at);
    if (shown.length === 1) return view;
    const open = shown.filter(other => other !== id);
    return { ...view, [at.layout]: open, last: keptOf(open, view.last) };
}

/**
 * Opens a panel, folding the farthest from it until the rest fit; where one shows at a time, in place of the one that shows,
 * which stays open for when there is room for both.
 *
 * @param view - What the viewer opened
 * @param id - The panel to open
 * @param at - The room they are laid out in
 * @returns What is open now; `view` itself where it is open already
 */
export function openPanel(view: PanelsView, id: string, at: PanelsRoom): PanelsView {
    const shown = shownPanels(view, at);
    if (shown.includes(id) || !at.panels.some(p => p.id === id)) return view;
    if (at.single) return { ...view, [at.layout]: view[at.layout].includes(id) ? view[at.layout] : [...view[at.layout], id], last: id };
    return { ...view, [at.layout]: fitPanels(at.panels, [...shown, id], id, at.room, at.layout, at.gutter, at.selected), last: id };
}

/**
 * Opens the panels something is about to change, before it does: those named, and of the others open as many as still fit.
 *
 * @param view - What the viewer opened
 * @param ids - The panels to show, left to right
 * @param at - The room they are laid out in
 * @returns What is open now; `view` itself where they show already
 */
export function showPanels(view: PanelsView, ids: readonly string[], at: PanelsRoom): PanelsView {
    const shown = shownPanels(view, at), known = at.panels.map(p => p.id).filter(id => ids.includes(id));
    if (known.length === 0 || known.every(id => shown.includes(id))) return view;
    // The whole board opens what fits beside what is open already; a panel or a pair comes before what was.
    const all = known.length === at.panels.length && known.length > 1;
    let open: readonly string[] = all ? shown : known;
    for (const id of all ? known : shown) if (!open.includes(id) && panelsLeast(at.panels, [...open, id], at.layout, at.gutter) <= at.room) open = [...open, id];
    return { ...view, [at.layout]: open, last: all ? view.last : known[0]! };
}

/**
 * Takes the view to another layout: its own panels, the one opened last among them.
 *
 * @param view - What the viewer opened
 * @param layout - The layout switched to
 * @returns What is open there
 */
export function panelsAcross(view: PanelsView, layout: PanelLayout): PanelsView {
    return view[layout].includes(view.last) ? view : { ...view, [layout]: [...view[layout], view.last] };
}
