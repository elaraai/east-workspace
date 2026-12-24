/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * How a run of the app's optimiser lands on the board, one thing after
 * another, so what it did can be followed (#2098): each open panel first
 * scrolls to what changed in it, the bookings added held back unseen; the
 * bookings come in one by one, across the panels and down each; a booking's
 * links then draw themselves from end to end; and what a resource holds fills
 * as the first of them reaches it. A summary's bar follows the bookings under
 * it.
 *
 * A panel says where its changes are from its own rows ({@link useRunPlace}),
 * drawn or not: one that draws the rows near the view alone is scrolled to
 * its changes all the same. When each thing comes in is written over the
 * cascade's delays (`--optimise-delay`), which the recipes draw from. Under
 * reduced motion a panel goes to its changes at once, and nothing is staged.
 *
 * @packageDocumentation
 */

import { useLayoutEffect, useRef, type RefObject } from "react";
import { StringType, equalFor } from "@elaraai/east";
import { ROW_H } from "./timeline-layout.js";

const sameKey = equalFor(StringType);

/** How often a panel that is scrolling is looked at, how long it has to start, and how long it is waited for at most (ms). */
const LOOK_MS = 40, START_MS = 160, SCROLL_MOST_MS = 880;
/** How long a banner that comes back as another leaves takes to grow (ms): `--dur-base`, and a frame. */
const BANNER_MS = 200;
/** The time between two bookings, at most, and what all of them take, at most (ms). */
export const RUN_STEP_MS = 170, RUN_BOOKINGS_MS = 1300;
/** How long after its booking a link starts, and how long it takes to draw (ms). */
export const RUN_LINK_AFTER_MS = 260, RUN_LINK_MS = 560;
/** The most links that draw themselves: measuring more would hold the landing up, so they fade in together. */
const LINKS_MOST = 80;
/** The variable an entry's delay is written to, the `optimise` recipe's. */
const DELAY = "--optimise-delay";

/** What a run added or changed; the bookings among it, a card or a Table's chip; what a resource holds; and a summary's bar. */
const CHANGED = ":is([data-op=add], [data-op=chg])";
const BOOKING = ":is([data-allocation-card], [data-allocation-chip])", SUMMARY = "[data-allocation-summary]";
const HELD = "[data-allocation-plot]";

/** Whether the viewer asked for less motion. */
const still = (): boolean => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// ── Where the changes are ──

/** A stretch of a panel's rows: how far down it starts, and how tall it is (px). */
export interface RunStretch { readonly top: number; readonly height: number }

/** A panel as a run lands on it: what scrolls its rows, how much of that is pinned over them (px), and the stretches the run changed. */
export interface RunPlace { readonly pane: RefObject<HTMLElement | null>; readonly pinned: number; readonly changed: () => readonly RunStretch[] }

/** Every open panel's place, read as a run is about to land. */
export class RunPlaces {
    private readonly panels = new Map<string, () => RunPlace>();

    /** Holds a panel's place, by its slot; what is returned lets it go. */
    add(slot: string, read: () => RunPlace): () => void {
        this.panels.set(slot, read);
        return () => { if (this.panels.get(slot) === read) this.panels.delete(slot); };
    }

    /** The open panels' places, as they are now. */
    read(): readonly RunPlace[] { return [...this.panels.values()].map(read => read()); }
}

/**
 * Tells the board where a panel's changes are, for as long as the panel is open.
 *
 * @param places - The board's
 * @param slot - The panel's slot
 * @param place - The panel, as this render has it: its changes are worked out only as a run lands
 */
export function useRunPlace(places: RunPlaces, slot: string, place: RunPlace): void {
    const latest = useRef(place);
    latest.current = place;
    useLayoutEffect(() => places.add(slot, () => latest.current), [places, slot]);
}

/**
 * Where a panel scrolls to so what changed in it is in view: all of it in the middle of the room, or, where it is taller than
 * the room, its first row at the top.
 *
 * @param changed - The stretches that changed
 * @param at - How far the panel has scrolled (px)
 * @param view - The room its rows show in (px)
 * @returns Where to, on a row's edge; `undefined` where nothing changed, or all of it is in view
 */
export function runScroll(changed: readonly RunStretch[], at: number, view: number): number | undefined {
    if (changed.length === 0 || view <= 0) return undefined;
    let top = Number.POSITIVE_INFINITY, bottom = 0;
    for (const stretch of changed) { top = Math.min(top, stretch.top); bottom = Math.max(bottom, stretch.top + stretch.height); }
    if (top >= at && bottom <= at + view) return undefined;
    const spare = view - (bottom - top);
    return spare < 0 ? top : Math.max(0, Math.min(top, Math.max(bottom - view, Math.round((top - spare / 2) / ROW_H) * ROW_H)));
}

/**
 * What comes before a run lands: once its banner is as tall as it will be, each open panel scrolls to its changes.
 *
 * @param places - The open panels
 * @param frame - The board's frame, whose banner says what the run did
 * @param ready - Called once every panel is at rest: at once where none has to move
 * @returns What stops it, before it is ready
 */
export function bringRunIntoView(places: RunPlaces, frame: HTMLElement | null, ready: () => void): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined, frames: number | undefined;
    const held = new Set<HTMLElement>(), rest = () => { for (const el of held) el.removeAttribute("data-snap-suspended"); held.clear(); };
    const scroll = () => {
        const moves = places.read().flatMap(({ pane: { current: el }, pinned, changed }) => {
            const to = el === null ? undefined : runScroll(changed(), el.scrollTop, el.clientHeight - pinned), end = el === null || to === undefined ? 0 : Math.min(to, el.scrollHeight - el.clientHeight);
            return el === null || to === undefined || Math.abs(end - el.scrollTop) < 1 ? [] : [{ el, to: end }];
        });
        if (moves.length === 0) { ready(); return; }
        // A panel snaps to its rows once they are drawn where it stops, never on its way.
        for (const { el } of moves) { held.add(el); el.setAttribute("data-snap-suspended", ""); }
        if (still()) {
            for (const { el, to } of moves) el.scrollTop = to;
            frames = requestAnimationFrame(() => { frames = requestAnimationFrame(rest); });
            ready();
            return;
        }
        for (const { el, to } of moves) el.scrollTo({ top: to, behavior: "smooth" });
        let waited = 0, was = moves.map(({ el }) => el.scrollTop);
        const look = () => {
            waited += LOOK_MS;
            const now = moves.map(({ el }) => el.scrollTop), rests = now.every((top, i) => top === was[i]);
            was = now;
            if (waited < SCROLL_MOST_MS && (waited < START_MS || !rests)) { timer = setTimeout(look, LOOK_MS); return; }
            rest();
            ready();
        };
        timer = setTimeout(look, LOOK_MS);
    };
    const banner = frame?.querySelector<HTMLElement>("[data-optimise-banner]"), full = banner?.firstElementChild?.scrollHeight ?? 0;
    if (banner == null || full - banner.offsetHeight < 2 || still()) scroll(); else timer = setTimeout(scroll, BANNER_MS);
    return () => { clearTimeout(timer); if (frames !== undefined) cancelAnimationFrame(frames); rest(); };
}

// ── One thing after another ──

/** One link a run made or changed: its booking and the booking's kind, the resource it is on and that one's slot, and whether it lands there. */
export interface LandedLink { readonly kind: string; readonly booking: string; readonly slot: string; readonly resource: string; readonly lands: boolean }

/** A booking of a kind, as one key. */
const bookingKey = (kind: string, booking: string): string => `${kind}\u0000${booking}`;

/** What of an open resource's own rows a link's is found by: its resource and its booking, as the row says them. */
const itemMark = ({ resource, booking }: LandedLink): string => `${resource}|${booking}`;

/**
 * Stages a landing: writes when each thing the run changed comes in, over the cascade's own delays, and starts the links.
 *
 * @param root - The board's panels
 * @param links - The links the run made or changed
 * @returns When the last thing starts (ms)
 */
export function stageRun(root: HTMLElement | null, links: readonly LandedLink[]): number {
    if (root === null) return 0;
    const at = new Map<HTMLElement, number>(), set = (el: HTMLElement, ms: number) => { at.set(el, ms); el.style.setProperty(DELAY, `${Math.round(ms)}ms`); };
    const panels = [...root.querySelectorAll<HTMLElement>("[data-allocation-panel-box]")];
    // The bookings: across the panels as the links run, down each by when they are, whatever their lane.
    const bookings = panels.flatMap((panel, i) => [...panel.querySelectorAll<HTMLElement>(`${BOOKING}${CHANGED}`)].map(el => ({ el, panel: i, box: el.getBoundingClientRect() })))
        .sort((a, b) => a.panel - b.panel || a.box.top - b.box.top || a.box.left - b.box.left);
    const step = Math.min(RUN_STEP_MS, RUN_BOOKINGS_MS / Math.max(1, bookings.length)), starts = new Map<string, number>();
    bookings.forEach(({ el }, i) => {
        set(el, i * step);
        const { allocationCard: id, allocationKind: kind } = el.dataset;
        if (id !== undefined && kind !== undefined) starts.set(bookingKey(kind, id), i * step);
    });
    // A link starts after its booking; one whose booking is not drawn, with the first.
    const leaves = (link: LandedLink): number => (starts.get(bookingKey(link.kind, link.booking)) ?? 0) + RUN_LINK_AFTER_MS;
    for (const panel of panels) {
        const { allocationPanelBox: slot } = panel.dataset, on = links.filter(link => sameKey(link.slot, slot ?? ""));
        // What a resource holds: as a link reaches it, or, where it is only drawn from, as one leaves it.
        for (const el of panel.querySelectorAll<HTMLElement>(`${HELD} ${CHANGED}:not(${BOOKING})`)) {
            const resource = el.closest<HTMLElement>("[data-allocation-resource]")?.dataset.allocationResource, item = el.closest<HTMLElement>("[data-allocation-item]")?.dataset.allocationItem;
            const own = on.filter(link => item !== undefined ? sameKey(itemMark(link), item) : resource !== undefined && sameKey(link.resource, resource));
            if (own.length > 0) set(el, Math.min(...own.map(link => leaves(link) + (link.lands ? RUN_LINK_MS * 0.85 : 0))));
        }
        // A summary's bar: after what is under it, else after all its panel's.
        const below = [...at].filter(([el]) => panel.contains(el)).map(([el, ms]) => ({ ms, box: el.getBoundingClientRect() }));
        for (const el of panel.querySelectorAll<HTMLElement>(`${SUMMARY} ${CHANGED}`)) {
            const box = el.getBoundingClientRect(), under = below.filter(({ box: b }) => b.left < box.right - 2 && b.right > box.left + 2);
            set(el, Math.max(0, ...(under.length > 0 ? under : below).map(({ ms }) => ms)) + 120);
        }
    }
    drawLinks(root, links, leaves);
    return Math.max(0, ...at.values());
}

/** A path every 4px, as points: what a piece of a link is found on. */
const pointsOn = (path: SVGPathElement, length: number): DOMPoint[] => Array.from({ length: Math.ceil(length / 4) + 1 }, (_, i) => path.getPointAtLength(Math.min(length, i * 4)));

/** Draws each of a run's links along its path from when it leaves its booking, a stretch several share with the first of them, and its heads and its caption as it ends. */
function drawLinks(root: HTMLElement, landed: readonly LandedLink[], leaves: (link: LandedLink) => number): void {
    const layer = root.querySelector<SVGSVGElement>("[data-allocation-links] svg"), paths = [...layer?.querySelectorAll<SVGPathElement>("[data-tone=elara] > path[data-allocation-link]") ?? []];
    if (layer === null || paths.length === 0 || paths.length > LINKS_MOST || still() || typeof paths[0]!.getTotalLength !== "function" || typeof paths[0]!.animate !== "function") return;
    const links = paths.flatMap(path => {
        const link = landed.find(of => sameKey(of.kind, path.dataset.allocationLinkKind ?? "") && sameKey(`${of.booking}|${of.resource}`, path.dataset.allocationLink ?? "")), length = path.getTotalLength();
        return link === undefined || length === 0 ? [] : [{ id: path.dataset.link ?? "", length, points: pointsOn(path, length), from: leaves(link) }];
    });
    const timing = (delay: number, duration: number): KeyframeAnimationOptions => ({ delay, duration: Math.max(1, duration), easing: "linear", fill: "backwards" });
    for (const piece of layer.querySelectorAll<SVGPathElement>("[data-tone=elara] :is([data-plan-ribbon-band], [data-plan-casing=band])")) {
        const length = piece.getTotalLength();
        if (length === 0) continue;
        const start = piece.getPointAtLength(0), firsts = links.flatMap(link => {
            const i = link.points.findIndex(point => Math.hypot(point.x - start.x, point.y - start.y) < 4);
            return i < 0 ? [] : [{ begins: link.from + RUN_LINK_MS * Math.min(1, i * 4 / link.length), takes: RUN_LINK_MS * length / link.length }];
        }), first = firsts.length === 0 ? undefined : firsts.reduce((a, b) => b.begins < a.begins ? b : a), dash = `${length} ${length}`;
        if (first !== undefined) piece.animate([{ strokeDasharray: dash, strokeDashoffset: length }, { strokeDasharray: dash, strokeDashoffset: 0 }], timing(first.begins, first.takes));
    }
    const of = (mark: string, id: string) => [...layer.querySelectorAll(`[${mark}]`)].filter(el => sameKey(el.getAttribute(mark) ?? "", id)), appears = [{ opacity: 0 }, { opacity: 1 }];
    for (const { id, from } of links) {
        const heads = [...of("data-plan-link", id), ...of("data-plan-ribbon-casing", id)].flatMap(el => [...el.querySelectorAll("[data-plan-ribbon-head], [data-plan-casing=head]")]);
        for (const head of heads) head.animate(appears, timing(from + RUN_LINK_MS * 0.9, 90));
        for (const caption of of("data-plan-ribbon-label", id)) caption.animate(appears, timing(from + RUN_LINK_MS, 200));
    }
}
