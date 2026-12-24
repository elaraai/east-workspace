/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The links of the board (#2094), pure: which are drawn — each of the
 * plan day's allocations that the selection is on, or is joined to — and where
 * each runs, in the channel between two open neighbours. Links of one resource
 * are one line that splits or joins (`shared/links/trunks.ts`).
 *
 * Every place is worked out from where the panels rest — a panel's edge, how
 * far it has scrolled, its rows — and none is measured off a card, so a panel
 * that is still sliding to its place draws no link askew.
 *
 * Under an open resource each link has a row of its own, so those share no end:
 * they split and join only at a closed one's row, or at a card.
 *
 * @packageDocumentation
 */

import { StringType, equalFor } from "@elaraai/east";
import { ribbonWeight } from "../shared/links/captions.js";
import { RIBBON_CORNER, RIBBON_RISER, rounded, type RibbonEnd } from "../shared/links/geometry.js";
import { LINK_HEAD_LEN } from "../shared/links/look.js";
import type { LinkClip, LinkLine, LinkRibbon, LinkTrunk } from "../shared/links/layer.js";
import { routeTrunks, type LinkToRoute } from "../shared/links/route.js";
import { sameDay, type Range } from "../shared/schedule/window.js";
import { allocationsOf, compareDate, compareFloat, compareString } from "./model.js";
import type { KindBoard, PanelsBoard } from "./panels-board.js";
import type { HolderRows, PanelLanes } from "./panel-rows.js";
import { binAt, landsOn } from "./stock.js";
import { CARD_INSET, HOUR_W, LABEL_W, ROW_H } from "./timeline-layout.js";

const sameKey = equalFor(StringType);

/** Whether an allocation lands when it did, or both as their booking starts. */
const sameLanding = (a: Date | undefined, b: Date | undefined): boolean => a === undefined || b === undefined ? a === b : compareDate(a, b) === 0;

/** One link: a booking's allocation on a resource. */
export interface PanelLink {
    /** Its identity in the layer: the same whatever else is drawn. */
    readonly id: number;
    readonly kind: string;
    readonly booking: string;
    readonly resource: string;
    /** Its quantity; `undefined` for a booking of no request, which draws thin and has no caption. */
    readonly quantity: number | undefined;
    /** Whether the drafts changed it. */
    readonly draft: boolean;
    /** Set for one a run of the app's optimiser added or changed, while its highlight is on (#1409): drawn outlined, whatever is selected. */
    readonly run?: true;
}

/** An allocation, as a selected link names it. */
export type PanelLinkRef = Pick<PanelLink, "kind" | "booking" | "resource">;

/** Whether two allocations are the same one. */
export const sameLink = (a: PanelLinkRef | undefined, b: PanelLinkRef | undefined): boolean =>
    a !== undefined && b !== undefined && sameKey(a.kind, b.kind) && sameKey(a.booking, b.booking) && sameKey(a.resource, b.resource);

/**
 * The links the selection draws (§5.4): the booking selected, to each resource it is on; and every booking of the plan day
 * joined to it, or on the resource selected, to the resources in focus. While a run's highlight is on (#1409), so do the
 * allocations the runs added or changed of the plan day's bookings, each kind's by its own keys.
 *
 * @param board - The board: its kinds, the selection and its focus, and what the runs left
 * @returns The links, a kind at a time, its bookings by time
 */
export function panelLinks(board: Pick<PanelsBoard, "kinds" | "selection" | "focus" | "linked" | "day" | "optimised" | "lit">): PanelLink[] {
    const { selection, focus } = board, out: PanelLink[] = [];
    let next = 0;
    for (const kind of board.kinds) {
        const bookings = [...kind.today.plan.bookings].sort(([a, x], [b, y]) => compareDate(x.at, y.at) || compareString(a, b));
        const touched = board.lit ? board.optimised?.get(kind.slot)?.links : undefined;
        for (const [id, booking] of bookings) {
            const among = selection?.type === "booking" && sameKey(selection.kind, kind.slot), own = among && sameKey(selection.id, id);
            // Another booking of the selected one's kind is lit where it is of its request, and has no link of the selection's.
            const joined = own || (!among && sameDay(booking.at, board.day) && board.linked(kind.slot, id) !== undefined), was = kind.held.bookings.get(id);
            for (const part of allocationsOf(booking)) {
                const link = next++;
                const run = touched?.get(id)?.has(part.key) === true;
                if (!run && (!joined || focus === undefined || !focus.keys.has(part.key))) continue;
                const before = was?.allocations.get(part.key);
                out.push({ id: link, kind: kind.slot, booking: id, resource: part.key, quantity: booking.request.type === "none" ? undefined : part.quantity,
                    draft: before === undefined || compareFloat(before, part.quantity) !== 0 || !sameLanding(was?.lands.get(part.key), booking.lands.get(part.key)),
                    ...(run ? { run } : {}) });
            }
        }
    }
    return out;
}

/** Where an open panel rests in the board, in the links' layer's px, and how far it has scrolled. */
export interface PanelPlace {
    /** Its left edge — its lanes' own, past a scrollbar before them — and the width of what it shows. */
    readonly left: number;
    readonly width: number;
    /** The panel's own left edge: where the channel before it ends. */
    readonly edge: number;
    /** Its rows' height in view, and how far under the layer's top they start: its summary's height. */
    readonly height: number;
    readonly under: number;
    /** How far its rows have scrolled, down and across. */
    readonly top: number;
    readonly across: number;
}

/** An open panel as its links meet it. */
export type LinkedPanel =
    | { readonly type: "lanes"; readonly slot: string; readonly place: PanelPlace; readonly kind: string; readonly lanes: PanelLanes; readonly lane: number; readonly count: number; readonly mirrored: boolean }
    | { readonly type: "holds"; readonly slot: string; readonly place: PanelPlace; readonly rows: HolderRows; readonly bins: readonly Range[]; /** Its bins' whole width. */ readonly plot: number };

/** A box in the layer. */
export interface PanelRect { readonly left: number; readonly top: number; readonly width: number; readonly height: number }

/** Where a row of a panel stands, in the layer's px. */
const rowTop = ({ under, top }: PanelPlace, row: number): number => under + row * ROW_H - top;

/** A card's box, in the layer's px. */
export function cardRect(panel: Extract<LinkedPanel, { type: "lanes" }>, id: string): PanelRect | undefined {
    const card = panel.lanes.cards.find(c => sameKey(c.id, id));
    if (card === undefined) return undefined;
    const { place, lane } = panel;
    return { left: place.left - place.across + (panel.mirrored ? 0 : HOUR_W) + card.lane * lane + CARD_INSET, top: rowTop(place, card.row) + CARD_INSET,
        width: lane - 2 * CARD_INSET, height: card.bins * ROW_H - 2 * CARD_INSET };
}

/** What a panel's own bar for one allocation spans, under its open resource; `undefined` where the row is closed or the period does not hold it. */
export function moveRect(panel: Extract<LinkedPanel, { type: "holds" }>, link: PanelLinkRef, at: Date, flow: KindBoard["flow"]): PanelRect | undefined {
    const row = panel.rows.move(link.resource, link.kind, link.booking), bin = binAt(panel.bins, at);
    if (row === undefined || bin < 0) return undefined;
    const { place, plot } = panel, wide = plot / panel.bins.length, from = place.left + LABEL_W + bin * wide - place.across;
    return { left: from, top: rowTop(place, row), width: flow === "in" ? place.left + LABEL_W + plot - place.across - from : wide, height: ROW_H };
}

/** What an optimiser's link weighs (px), whatever it carries: a run's links are a bus a booking, outlined, which splits whole only between lines of one weight; its amount is on its caption. */
const RUN_WEIGHT = 2;
/** The least room a head takes past a panel's labels: with less, a link ends at the row's own edge (px). */
const HEAD_ROOM = 12;

/** Where a link meets a panel: what it meets there, which links of one end share, and whether that lies inside the panel. */
interface LinkEnd { readonly end: RibbonEnd; readonly inside: boolean; readonly key: string }

/** Where a link meets a panel, on the side that faces the channel. */
function endOf(panel: LinkedPanel, link: PanelLink, at: Date, flow: KindBoard["flow"], side: "left" | "right"): LinkEnd | undefined {
    const { place } = panel, from = place.under, to = place.under + place.height;
    const seen = (end: RibbonEnd): RibbonEnd => end.bottom <= from ? { ...end, top: from, bottom: from, off: "above" }
        : end.top >= to ? { ...end, top: to, bottom: to, off: "below" } : end;
    if (panel.type === "lanes") {
        const card = cardRect(panel, link.booking);
        return card === undefined ? undefined : { inside: true, key: link.booking, end: seen({ leftX: card.left, rightX: card.left + card.width, top: card.top, bottom: card.top + card.height }) };
    }
    const row = panel.rows.row(link.resource);
    if (row === undefined) return undefined;
    const right = place.left + place.width, edge = side === "left" ? place.edge : right, own = moveRect(panel, link, at, flow);
    if (own === undefined) { const top = rowTop(place, row); return { inside: false, key: link.resource, end: seen({ leftX: edge, rightX: edge, top, bottom: top + ROW_H }) }; }
    const labels = place.left + LABEL_W, y = { top: own.top, bottom: own.top + own.height }, key = `${link.resource}\u0000${link.booking}`;
    if (side === "right") { const x = Math.min(Math.max(own.left + own.width, labels), right); return { inside: true, key, end: seen({ leftX: x, rightX: x, ...y }) }; }
    // No room for its head past the labels: it is at the row's own edge. Past the panel's end, it runs out of it.
    if (own.left - labels < HEAD_ROOM) return { inside: false, key, end: seen({ leftX: edge, rightX: edge, ...y }) };
    return { inside: true, key, end: seen({ leftX: Math.min(own.left, right + 20), rightX: Math.min(own.left + own.width, right + 40), ...y }) };
}

/** What the links' layer draws. */
export interface PanelLinksLayout {
    readonly ribbons: readonly (LinkRibbon & { readonly link: PanelLink })[];
    readonly trunks: readonly LinkTrunk[];
    /** Where they may draw: the channels and what the links run into, never a panel's labels. */
    readonly clip: readonly LinkClip[];
    readonly width: number;
}

/** What a layout is worked out from beside the links and the panels. */
export interface PanelLinksArgs {
    readonly board: Pick<PanelsBoard, "kindOf">;
    /** The link selected, and the one under the pointer: each says its quantity however many lines turn in the channel. */
    readonly selected: number | undefined;
    readonly lit: number | undefined;
    /** A quantity in words, with its unit and without. */
    readonly words: (quantity: number, unit: string) => string;
}

/**
 * Lays the links out, a channel at a time: each pair of open neighbours, the booking kind that joins them, and its links from
 * the left panel to the right one.
 *
 * @param links - The links
 * @param panels - Every panel of the board, left to right; a folded one `undefined`
 * @param args - The board, the links that say their quantity, and the words
 * @returns The links routed, the stretches they share, and where they may draw
 */
export function layoutPanelLinks(links: readonly PanelLink[], panels: readonly (LinkedPanel | undefined)[], { board, selected, lit, words }: PanelLinksArgs): PanelLinksLayout {
    const ribbons: (LinkRibbon & { link: PanelLink })[] = [], trunks: LinkTrunk[] = [], clip: LinkClip[] = [];
    // The joined lines of every channel before this one: each is drawn whole.
    let lines = 0;
    for (let i = 0; i + 1 < panels.length; i++) {
        const a = panels[i], b = panels[i + 1];
        if (a === undefined || b === undefined) continue;
        const books = a.type === "lanes" ? a : b.type === "lanes" ? b : undefined, kind = books === undefined ? undefined : board.kindOf(books.kind);
        if (kind === undefined || a.type === b.type) continue;
        const kept = links.flatMap(link => {
            const booking = sameKey(link.kind, kind.slot) ? kind.plan.bookings.get(link.booking) : undefined;
            if (booking === undefined) return [];
            const at = landsOn(booking, link.resource), from = endOf(a, link, at, kind.flow, "right"), to = endOf(b, link, at, kind.flow, "left");
            // A link whose ends lie past one edge has nothing in view to draw.
            return from === undefined || to === undefined || (from.end.off !== undefined && from.end.off === to.end.off) ? []
                : [{ link, from: from.end, to: to.end, inside: from.inside, into: to.inside, ends: { from: from.key, to: to.key } }];
        });
        if (kept.length === 0) continue;
        const startsIn = a.type === "holds" && kept.some(({ inside }) => inside), runsInto = b.type === "holds" && kept.some(({ into }) => into);
        const left = a.type === "lanes" ? a.place.left - a.place.across + (a.mirrored ? 0 : HOUR_W) : startsIn ? a.place.left + LABEL_W : a.place.left + a.place.width;
        const right = b.type === "lanes" ? Math.min(b.place.left + b.place.width, b.place.left - b.place.across + (b.mirrored ? 0 : HOUR_W) + b.count * b.lane) : runsInto ? b.place.left + b.place.width : b.place.edge;
        clip.push({ left, width: Math.max(0, (runsInto ? b.place.edge : right) - left) });
        if (runsInto) clip.push({ left: b.place.left + LABEL_W, width: Math.max(0, right - b.place.left - LABEL_W) });
        // Links sharing an end are as heavy together as what they carry: the largest of those is the measure.
        type Kept = typeof kept[number];
        const total = (end: "from" | "to") => {
            const sums = new Map<string, number>();
            for (const { link, ends } of kept) sums.set(ends[end], (sums.get(ends[end]) ?? 0) + (link.quantity ?? 0));
            return Math.max(...sums.values());
        };
        const largest = Math.max(total("from"), total("to"));
        const mid = (end: RibbonEnd) => (end.top + end.bottom) / 2, together = (end: "from" | "to", { ends }: Kept) => kept.filter(k => sameKey(k.ends[end], ends[end])).length;
        // How many lines turn in the channel: with more than one, a caption rests until its link is under the pointer or selected.
        const turning = new Set(kept.flatMap((k, n) => together("from", k) > 1 ? [`exit ${k.ends.from}`] : together("to", k) > 1 ? [`entry ${k.ends.to}`]
            : Math.abs(mid(k.from) - mid(k.to)) < 0.5 ? [] : [`alone ${n}`]));
        const unit = kind.context.unit, shares = (k: Kept) => together("from", k) > 1 || together("to", k) > 1;
        const label = (k: Kept): string | undefined => {
            const { link, from, to, into } = k;
            if (link.quantity === undefined) return undefined;
            const says = link.id === selected || link.id === lit;
            if (!says && ((into && b.type === "holds") || (turning.size > 1 && (shares(k) || Math.abs(mid(from) - mid(to)) >= 0.5)))) return undefined;
            return words(link.quantity, shares(k) ? "" : unit);
        };
        const weigh = (of: readonly PanelLink[], more = 0) => of.every(link => link.run === true) ? RUN_WEIGHT : ribbonWeight(of.length === 1 ? of[0]!.quantity : of.reduce((n, link) => n + (link.quantity ?? 0), 0), largest) + more;
        const line = lines, routed = routeTrunks(kept.map((k): LinkToRoute => ({ from: k.from, to: k.to, fromAt: k.ends.from, toAt: k.ends.to,
            weight: weigh([k.link], k.link.id === selected ? 1 : 0), label: label(k), bus: k.link.run === true })), { left, right },
        { riser: b.place.edge - RIBBON_RISER, left: a.place.left + a.place.width, right: b.place.edge - LINK_HEAD_LEN, weigh: members => weigh(members.map(m => kept[m]!.link)) });
        routed.links.forEach((r, n) => {
            const { link } = kept[n]!;
            // A level link's caption stands over it, in the channel.
            const level = r.route === "feed" && r.beside === undefined ? { lx: (a.place.left + a.place.width + b.place.edge) / 2, ly: mid(r.to) - r.width / 2 - 4 } : {};
            ribbons.push({ ...r, ...level, id: link.id, link, line: line + (r.line ?? 0), tone: link.run === true ? "elara" : link.draft ? "draft" : undefined });
        });
        trunks.push(...routed.trunks.map(trunk => ({ ...trunk, line: line + trunk.line, members: trunk.members.map(m => kept[m]!.link.id) })));
        lines += kept.length;
    }
    return { ribbons, trunks, clip, width: clip.reduce((most, window) => Math.max(most, window.left + window.width), 0) };
}

/** How far past its card the pointer must be before a drag's line shows, and the least the line runs out before it turns (px). */
const LINE_CLEAR = 16, LINE_OUT = 12;

/**
 * The line a link's, or a connector's, drag draws from its card to the pointer, to either side: from the card's connector, at its middle.
 *
 * @param card - The card, in the layer's px
 * @param at - The pointer
 * @param height - The rows' height in view
 * @returns The line; `undefined` while the pointer is on the card, or off the rows
 */
export function pointerLine(card: PanelRect, at: { readonly x: number; readonly y: number }, height: number): LinkLine | undefined {
    const out = at.x > card.left + card.width / 2 ? 1 : -1, x1 = out > 0 ? card.left + card.width : card.left, y1 = card.top + card.height / 2;
    if ((at.x - x1) * out <= LINE_CLEAR || at.y <= 0 || at.y >= height) return undefined;
    const turn = x1 + out * Math.max(LINE_OUT, Math.abs(at.x - x1) / 2);
    const points = ([[x1, y1], [turn, y1], [turn, at.y], [at.x - out * 8, at.y]] as const).filter((p, i, all) => i === 0 || Math.abs(p[0] - all[i - 1]![0]) + Math.abs(p[1] - all[i - 1]![1]) > 0.5);
    const f = (n: number) => n.toFixed(1);
    return { stroke: rounded(points, RIBBON_CORNER), head: `M ${f(at.x - out * 9)} ${f(at.y - 6)} L ${f(at.x)} ${f(at.y)} L ${f(at.x - out * 9)} ${f(at.y + 6)} Z` };
}
