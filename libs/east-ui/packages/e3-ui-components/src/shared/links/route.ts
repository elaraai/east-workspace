/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A family of links laid out together, the logic every builder that draws
 * links shares (#1680's review): a host resolves each link's two ends from its
 * own model — where each element draws, in its own px — and its weight, and
 * this lays the family out:
 *
 * 1. **Ports.** Links that share an element's end, or its start, stack their
 *    ports about its centre line (`ports.ts`). An end out of view meets the
 *    view's edge, and takes no port.
 * 2. **Routes.** Each link is routed by the grammar (`geometry.ts`), from its
 *    ports, on the lane and with the caption its host planned for it, where
 *    it planned one (`lanes.ts`).
 * 3. **Captions.** Each caption kept inside the bounds and stepped clear of
 *    an earlier one (`captions.ts`).
 *
 * A host whose links split and join lays its family out with
 * {@link routeTrunks} instead (#2092): no ports, one line where links share an
 * end (`trunks.ts`).
 *
 * The render layer draws what this returns: the SVG layer (`layer.tsx`) the
 * Plan's and the Allocation's links draw on. Pure: no React, no DOM.
 *
 * @packageDocumentation
 */

import { placeCaptions } from "./captions.js";
import { routeRibbon, type RibbonBounds, type RibbonEnd, type RibbonPath, type RibbonRouteOptions } from "./geometry.js";
import { LINK_CASING, LINK_HEAD_LEN } from "./look.js";
import { linkPorts, portSize, type LinkPort } from "./ports.js";
import { trunkGroups, trunkPorts, trunksOf, type Trunk, type TrunkChannel, type TrunkLink } from "./trunks.js";

/** One link as its host hands it over: its ends as they draw, the elements they meet, its weight and its caption. */
export interface LinkToRoute {
    readonly from: RibbonEnd;
    readonly to: RibbonEnd;
    /** The element the link leaves, as a key: links leaving one element's end share it, and spread there. */
    readonly fromAt: string;
    /** The element the link enters, as a key: links entering one element's start share it. */
    readonly toAt: string;
    /** Its weight: its stroke's width, as the host weighs it. */
    readonly weight: number;
    /** Its caption; `undefined` for none. */
    readonly label: string | undefined;
    /** Whether it is on its element's own bus: one line with the rest of what leaves it, which joins no other element's (`trunks.ts`). */
    readonly bus?: boolean | undefined;
    /** Its planned lane and caption, where its host lays bands out for them (`lanes.ts`). */
    readonly plan?: RibbonRouteOptions | undefined;
}

/** A routed link: its paths, its ends with their ports, and its caption where it is placed. */
export interface RoutedLink extends RibbonPath {
    readonly from: RibbonEnd;
    readonly to: RibbonEnd;
    readonly label: string | undefined;
    /** Which side of its riser its caption stands on, off its line: it takes no knockout. Left out, it is on its line. */
    readonly beside?: "left" | "right" | undefined;
    /** Its own line, past the stretches it shares: what it draws at rest. Its `stroke` is its whole line, which it is hit on. Left out, the two are one. */
    readonly own?: string | undefined;
    /** The joined line it is part of (`trunks.ts`), which the layer draws whole, over or under every other. Left out, the family is one. */
    readonly line?: number | undefined;
}

/** The centre line of an end. */
const centreOf = (end: RibbonEnd): number => (end.top + end.bottom) / 2;

/**
 * Lays a family of links out: each one's ports, its route and its caption.
 *
 * @param links - The links, in drawing order
 * @param bounds - The edges nothing of a link crosses
 * @returns Each link routed, in the order given
 */
export function routeLinks(links: readonly LinkToRoute[], bounds: RibbonBounds): RoutedLink[] {
    // Each end in view is a port at its element's end or start; one out of view meets the view's edge, as it is.
    const ports: LinkPort[] = [];
    const portOf: { from: number | undefined; to: number | undefined }[] = links.map((link) => {
        const from = link.from.off === undefined ? ports.push({
            at: `${link.fromAt}\u0000exit`, centre: centreOf(link.from), size: portSize(link.weight, "exit"), other: centreOf(link.to),
        }) - 1 : undefined;
        const to = link.to.off === undefined ? ports.push({
            at: `${link.toAt}\u0000entry`, centre: centreOf(link.to), size: portSize(link.weight, "entry"), other: centreOf(link.from),
        }) - 1 : undefined;
        return { from, to };
    });
    const ys = linkPorts(ports);
    const out = links.map((link, i): RoutedLink => {
        const at = portOf[i]!;
        // A port on its element's centre line is no port: the end meets it as it always has.
        const ported = (end: RibbonEnd, p: number | undefined): RibbonEnd =>
            p === undefined || Math.abs(ys[p]! - centreOf(end)) < 1e-9 ? end : { ...end, port: ys[p]! };
        const from = ported(link.from, at.from);
        const to = ported(link.to, at.to);
        return { ...routeRibbon(from, to, link.weight, bounds, link.plan), from, to, label: link.label };
    });
    placeCaptions(out, bounds.left, bounds.right);
    return out;
}

/** What a host whose links split and join gives: its channel, and how it weighs links together. */
export interface TrunkOptions extends TrunkChannel {
    /** The weight of several links drawn as one. */
    readonly weigh: (members: readonly number[]) => number;
}

/** The clear between a riser and a caption beside it (px). */
const CAPTION_BESIDE = 5;
/** What a caption's letter advances (px): mono 10. */
const CAPTION_CHAR = 6;
/** The most a bus stands from its element's centre line, where another is at its height (px): inside a 28px card, clear of its corners. */
const PORT_REACH = 9;
/** The least a link weighs, however close its channel's risers stand (px): one with no quantity's. */
const WEIGHT_LEAST = 1.5;

/**
 * Lays a family out with its shared ends as one line that splits or joins: the
 * groups and their risers (`trunks.ts`), each link's own route on them, the stretches they share, and each caption. A lone
 * link's caption is where it always is. A link of a group has its caption beside the riser at its own turn, on the side
 * nothing runs: outside a split, inside a join. No link is heavier than its channel's risers leave clear between them.
 *
 * @param links - The links, in drawing order
 * @param bounds - The edges nothing of a link crosses
 * @param options - The channel, and how links weigh together
 * @returns Each link routed, in the order given, and the shared stretches, drawn under them
 */
export function routeTrunks(links: readonly LinkToRoute[], bounds: RibbonBounds, options: TrunkOptions): { links: RoutedLink[]; trunks: Trunk[] } {
    const rows: TrunkLink[] = links.map(l => ({ fromAt: l.fromAt, toAt: l.toAt, y1: centreOf(l.from), y2: centreOf(l.to), fromOff: l.from.off !== undefined, toOff: l.to.off !== undefined, bus: l.bus }));
    const groups = trunkGroups(rows, options), out: RoutedLink[] = [], trunks: Trunk[] = [], pitch = groups[0]?.pitch;
    const fitted = (weight: number) => pitch === undefined ? weight : Math.min(weight, Math.max(WEIGHT_LEAST, pitch - 2 * LINK_CASING));
    // Buses at one height stand apart, as far as the heaviest of them needs with its casing and the clear between two.
    const gap = Math.max(0, ...links.map(l => fitted(l.weight))) + 2 * LINK_CASING + 2;
    const leaves = trunkPorts(rows, groups, "from", gap, PORT_REACH), enters = trunkPorts(rows, groups, "to", gap, PORT_REACH);
    const ends = rows.map((l, i): TrunkLink => ({ ...l, y1: l.y1 + leaves[i]!, y2: l.y2 + enters[i]! }));
    const ported = (end: RibbonEnd, by: number, y: number): RibbonEnd => by === 0 ? end : { ...end, port: y };
    groups.forEach((group, line) => {
        const shared = group.shared !== "none";
        for (const i of group.members) {
            const link = links[i]!, { y1, y2 } = ends[i]!, from = ported(link.from, leaves[i]!, y1), to = ported(link.to, enters[i]!, y2);
            const route = routeRibbon(from, to, fitted(link.weight), bounds, { ...link.plan, riser: group.riser, corners: group.corners });
            const exit = group.shared === "exit", half = ((link.label?.length ?? 0) * CAPTION_CHAR) / 2;
            const beside = (side: "left" | "right") => ({ beside: side, lx: group.riser + (side === "left" ? -1 : 1) * (route.width / 2 + CAPTION_BESIDE + half) });
            const at = !shared ? {} : route.route === "feed" ? { ...beside("right"), ly: y2 - route.width / 2 - CAPTION_BESIDE }
                : link.to.off !== undefined ? { ...beside("left"), ly: y2 + (link.to.off === "below" ? -14 : 20) }
                : { ...beside(exit ? "left" : "right"), ly: (exit ? y2 : y1) + 3 };
            out[i] = { ...route, ...at, from, to, label: link.label, line };
        }
        const lines = trunksOf(group, line, ends, i => ({ from: links[i]!.from.rightX, to: links[i]!.to.leftX - LINK_HEAD_LEN }), members => fitted(options.weigh(members)));
        trunks.push(...lines.trunks);
        for (const [i, own] of lines.own) out[i] = { ...out[i]!, own };
    });
    placeCaptions(out.filter(l => l.beside === undefined), bounds.left, bounds.right);
    return { links: out, trunks };
}
