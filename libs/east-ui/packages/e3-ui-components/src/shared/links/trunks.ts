/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Links that share an end drawn as one line that splits, or joins (#2092): a
 * family's links in groups — every link out of one element together, then of
 * the rest every link into one — each group on a riser of its own in the
 * channel, the risers in the order that crosses least, and the stretches a
 * group's links run together on, each as heavy as what it still carries.
 *
 * What a host asks for in place of the ports (`ports.ts`), which spread the
 * links at an end apart: `routeTrunks` beside `routeLinks` (`route.ts`). The
 * Allocation's linked panels ask for it; the Plan's links, and an
 * Allocation's with no panels, keep their ports. Pure: no React, no DOM.
 *
 * @packageDocumentation
 */

import { LINK_CORNER, LINK_HEAD_LEN, linkHeadHalf } from "./look.js";

/** Between two risers in the channel (px). */
export const TRACK_PITCH = 10;
/** The most the risers of one channel spread either side of the lone link's (px). */
const TRACK_SPREAD = 10;
/** The most groups an order is searched over whole. */
const ORDER_SEARCH_MAX = 6;

/** A link as its group and track are worked out: the elements it joins, and where their centre lines lie. */
export interface TrunkLink { readonly fromAt: string; readonly toAt: string; readonly y1: number; readonly y2: number }

/** Links on one riser. */
export interface TrunkGroup { readonly members: readonly number[]; readonly shared: "exit" | "entry" | "none"; readonly riser: number }

/** A stretch links run together on: its path and its weight. */
export interface Trunk { readonly stroke: string; readonly width: number; readonly members: readonly number[]; /** Links that join: the one head they enter by. */ readonly head?: string | undefined }

const f = (n: number) => n.toFixed(1);

/** The links in their groups, in the order given. */
function groupsOf(links: readonly TrunkLink[]): Omit<TrunkGroup, "riser">[] {
    const by = (key: (l: TrunkLink) => string, of: readonly number[]) => {
        const out = new Map<string, number[]>();
        for (const i of of) out.set(key(links[i]!), [...(out.get(key(links[i]!)) ?? []), i]);
        return [...out.values()];
    };
    const all = links.map((_, i) => i), exits = by(l => l.fromAt, all);
    const split = exits.filter(g => g.length > 1), rest = exits.filter(g => g.length === 1).map(g => g[0]!);
    return [...split.map(members => ({ members, shared: "exit" as const })),
        ...by(l => l.toAt, rest).map(members => ({ members, shared: members.length > 1 ? "entry" as const : "none" as const }))];
}

/** How many times two groups cross, `a`'s riser left of `b`'s. One running on along the other's line counts twice: it reads as one link. */
function crossings(links: readonly TrunkLink[], a: readonly number[], b: readonly number[]): number {
    const span = (g: readonly number[]) => { const ys = g.flatMap(i => [links[i]!.y1, links[i]!.y2]); return [Math.min(...ys), Math.max(...ys)] as const; };
    const [a0, a1] = span(a), [b0, b1] = span(b), inside = (y: number, lo: number, hi: number) => y > lo + 0.5 && y < hi - 0.5;
    const distinct = (ys: number[]) => [...new Set(ys)];
    const enters = distinct(a.map(i => links[i]!.y2)), leaves = distinct(b.map(i => links[i]!.y1));
    const along = enters.filter(y => leaves.some(z => Math.abs(y - z) < LINK_CORNER)).length;
    return enters.filter(y => inside(y, b0, b1)).length + leaves.filter(y => inside(y, a0, a1)).length + 2 * along;
}

/**
 * The links' groups, and where each one's riser stands.
 *
 * @param links - The links
 * @param riser - Where a lone link's riser stands
 * @returns The groups; every link is in one
 */
export function trunkGroups(links: readonly TrunkLink[], riser: number): TrunkGroup[] {
    const groups = groupsOf(links);
    // A group whose links all run level has no riser, and takes no track.
    const turns = groups.map((g, i) => ({ g, i })).filter(({ g }) => g.members.some(m => Math.abs(links[m]!.y1 - links[m]!.y2) >= 0.5));
    let order = turns.map(t => t.i);
    if (order.length > 1 && order.length <= ORDER_SEARCH_MAX) {
        const cost = (o: readonly number[]) => { let n = 0; for (let i = 0; i < o.length; i++) for (let j = i + 1; j < o.length; j++) n += crossings(links, groups[o[i]!]!.members, groups[o[j]!]!.members); return n; };
        let best = cost(order);
        const permute = (head: number[], tail: number[]) => {
            if (tail.length === 0) { const c = cost(head); if (c < best) { best = c; order = head; } return; }
            tail.forEach((t, i) => permute([...head, t], [...tail.slice(0, i), ...tail.slice(i + 1)]));
        };
        permute([], order);
    }
    const pitch = order.length < 2 ? 0 : Math.min(TRACK_PITCH, 2 * TRACK_SPREAD / (order.length - 1));
    return groups.map((g, i) => ({ ...g, riser: riser + (order.includes(i) ? (order.indexOf(i) - (order.length - 1) / 2) * pitch : 0) }));
}

/** What a group draws: the stretches, and each link's own line from where it leaves (or joins) them. */
export interface TrunkLines { readonly trunks: Trunk[]; readonly own: ReadonlyMap<number, string> }

/**
 * A group's line: the level run at the shared end, then the riser link by link, each stretch as heavy as what it still
 * carries and ending where the next link leaves (or joins) it; and each link's own line past that.
 *
 * @param group - The group, sharing an end
 * @param links - Every link
 * @param edges - Each link's two ends across the page: where it leaves its source, and the base of its head
 * @param weigh - The weight of several links together
 * @returns The stretches and the links' own lines; none for a group that shares no end
 */
export function trunksOf(group: TrunkGroup, links: readonly TrunkLink[], edges: (i: number) => { readonly from: number; readonly to: number }, weigh: (members: readonly number[]) => number): TrunkLines {
    const trunks: Trunk[] = [], own = new Map<number, string>();
    if (group.shared === "none" || group.members.length < 2) return { trunks, own };
    const exit = group.shared === "exit", first = links[group.members[0]!]!, y = exit ? first.y1 : first.y2, far = (i: number) => exit ? links[i]!.y2 : links[i]!.y1;
    // The shared end's edge, and each link's own.
    const near = (i: number) => exit ? edges(i).from : edges(i).to, tip = (i: number) => exit ? edges(i).to : edges(i).from;
    const x = group.riser, edge = near(group.members[0]!), away = exit ? -1 : 1, all = weigh(group.members);
    const level = group.members.filter(i => Math.abs(far(i) - y) < 0.5);
    trunks.push({ stroke: `M ${f(edge)} ${f(y)} L ${f(level.length > 0 ? x : x + away * LINK_CORNER)} ${f(y)}`, width: all, members: group.members,
        head: exit ? undefined : `M ${f(edge)} ${f(y - linkHeadHalf(all))} L ${f(edge + LINK_HEAD_LEN)} ${f(y)} L ${f(edge)} ${f(y + linkHeadHalf(all))} Z` });
    for (const i of level) own.set(i, `M ${f(x)} ${f(y)} L ${f(tip(i))} ${f(y)}`);
    for (const side of [-1, 1]) {
        const on = group.members.filter(i => side * (far(i) - y) >= 0.5).sort((a, b) => side * (far(a) - far(b)));
        let from: number | undefined;
        on.forEach((i, k) => {
            const past = on.slice(k), y2 = far(i), r = Math.min(LINK_CORNER, Math.abs(y2 - y) / 2), turn = y2 - side * r;
            trunks.push({ stroke: from === undefined
                ? `M ${f(x + away * LINK_CORNER)} ${f(y)} L ${f(x + away * r)} ${f(y)} A ${f(r)} ${f(r)} 0 0 ${(side > 0) === exit ? 1 : 0} ${f(x)} ${f(y + side * r)} L ${f(x)} ${f(turn)}`
                : `M ${f(x)} ${f(from)} L ${f(x)} ${f(turn)}`, width: weigh(past), members: past });
            from = turn;
            own.set(i, `M ${f(x)} ${f(turn)} A ${f(r)} ${f(r)} 0 0 ${(side > 0) === exit ? 0 : 1} ${f(x - away * r)} ${f(y2)} L ${f(tip(i))} ${f(y2)}`);
        });
    }
    return { trunks, own };
}
