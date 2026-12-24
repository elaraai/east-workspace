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
 * Or a BUS an element (`bus`): what leaves it is one line that splits, and joins
 * no other element's, wherever the two go — each on a riser of its own, and
 * apart from the lines beside it where they leave, and enter, at one height.
 *
 * What a host asks for in place of the ports (`ports.ts`), which spread the
 * links at an end apart: `routeTrunks` beside `routeLinks` (`route.ts`). The
 * Allocation asks for it, an optimiser's links there a bus an element; the
 * Plan's links keep their ports. Pure: no React, no DOM.
 *
 * @packageDocumentation
 */

import { LINK_CORNER, LINK_HEAD_LEN, linkHeadHalf } from "./look.js";

/** Between two risers in the channel, while it has room for that (px); with more of them, what it has shared out. */
export const TRACK_PITCH = 10;
/** The least a riser stands clear of either side of its channel: the tightest corner onto it, or off it (px). */
export const TRACK_CLEAR = 5;
/** How far a stretch starts back over the one before it, so no hairline shows where two meet at part of a pixel (px). */
const LAP = 1;
/** The most groups an order is searched over whole. */
const ORDER_SEARCH_MAX = 6;

/** A link as its group and track are worked out: the elements it joins, and where their centre lines lie. */
export interface TrunkLink { readonly fromAt: string; readonly toAt: string; readonly y1: number; readonly y2: number; /** Whether an end is out of view: its height is then the view's edge, which a head stands on. */ readonly fromOff?: boolean | undefined; readonly toOff?: boolean | undefined; /** Whether it is on its element's own bus, which joins no other's. */ readonly bus?: boolean | undefined }

/** Where the risers stand: a lone link's, and the channel they keep inside — from where the links leave to the base of their heads (px). */
export interface TrunkChannel { readonly riser: number; readonly left: number; readonly right: number }

/** Links on one riser: where it stands, how far off the next one is (`undefined` for one alone), and the most each corner on it may be, onto it and off it. */
export interface TrunkGroup {
    readonly members: readonly number[];
    readonly shared: "exit" | "entry" | "none";
    readonly riser: number;
    readonly pitch: number | undefined;
    readonly corners: { readonly exit: number; readonly entry: number };
}

/** A stretch links run together on: its path and its weight, and the joined line it is a stretch of. */
export interface Trunk { readonly stroke: string; readonly width: number; readonly members: readonly number[]; readonly line: number; /** Links that join: the one head they enter by. */ readonly head?: string | undefined }

const f = (n: number) => n.toFixed(1);

/** The links in their groups, in the order given. */
function groupsOf(links: readonly TrunkLink[]): Pick<TrunkGroup, "members" | "shared">[] {
    const by = (key: (l: TrunkLink) => string, of: readonly number[]) => {
        const out = new Map<string, number[]>();
        for (const i of of) out.set(key(links[i]!), [...(out.get(key(links[i]!)) ?? []), i]);
        return [...out.values()];
    };
    const all = links.map((_, i) => i), on = (bus: boolean) => by(l => l.fromAt, all.filter(i => (links[i]!.bus === true) === bus)), exits = on(false);
    const split = exits.filter(g => g.length > 1), rest = exits.filter(g => g.length === 1).map(g => g[0]!);
    return [...on(true).map(members => ({ members, shared: members.length > 1 ? "exit" as const : "none" as const })), ...split.map(members => ({ members, shared: "exit" as const })),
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
 * The links' groups, and where each one's riser stands: a pitch apart about the lone link's, moved over where the channel
 * ends, and closer together only once the channel is full.
 *
 * @param links - The links
 * @param channel - Where a lone link's riser stands, and the channel
 * @returns The groups; every link is in one
 */
export function trunkGroups(links: readonly TrunkLink[], channel: TrunkChannel): TrunkGroup[] {
    const groups = groupsOf(links);
    // A group whose links all run level has no riser, and takes no track.
    const turns = groups.map((g, i) => ({ g, i })).filter(({ g }) => g.members.some(m => Math.abs(links[m]!.y1 - links[m]!.y2) >= 0.5));
    let order = turns.map(t => t.i);
    // What each pair crosses, the first's riser left of the second's: worked out once, however many orders are tried.
    const pairs = groups.map((a, i) => groups.map((b, j) => order.length < 2 || i === j || !order.includes(i) || !order.includes(j) ? 0 : crossings(links, a.members, b.members)));
    if (order.length > ORDER_SEARCH_MAX) {
        // Too many to try whole: two beside each other change places while that crosses less.
        for (let moved = true; moved;) {
            moved = false;
            for (let i = 0; i + 1 < order.length; i++) {
                const [a, b] = [order[i]!, order[i + 1]!];
                if (pairs[b]![a]! < pairs[a]![b]!) { order = [...order.slice(0, i), b, a, ...order.slice(i + 2)]; moved = true; }
            }
        }
    } else if (order.length > 1) {
        const cost = (o: readonly number[]) => { let n = 0; for (let i = 0; i < o.length; i++) for (let j = i + 1; j < o.length; j++) n += pairs[o[i]!]![o[j]!]!; return n; };
        let best = cost(order);
        const permute = (head: number[], tail: number[]) => {
            if (tail.length === 0) { const c = cost(head); if (c < best) { best = c; order = head; } return; }
            tail.forEach((t, i) => permute([...head, t], [...tail.slice(0, i), ...tail.slice(i + 1)]));
        };
        permute([], order);
    }
    const n = order.length, first = channel.left + TRACK_CLEAR, last = channel.right - TRACK_CLEAR;
    const pitch = n < 2 ? undefined : Math.min(TRACK_PITCH, Math.max(0, last - first) / (n - 1)), half = ((pitch ?? 0) * (n - 1)) / 2;
    const middle = n < 2 ? channel.riser : Math.max(first + half, Math.min(last - half, channel.riser));
    const corner = (room: number) => Math.max(0, Math.min(LINK_CORNER, room));
    return groups.map((g, i) => {
        const riser = order.includes(i) ? middle - half + order.indexOf(i) * (pitch ?? 0) : channel.riser;
        return { ...g, riser, pitch, corners: { exit: corner(riser - channel.left), entry: corner(channel.right - riser) } };
    });
}

/**
 * How far each bus's line stands from its element's centre line where it leaves it, or enters one: apart from the other
 * buses at that height, so one that passes behind an element beside its own is not taken for that one's, and two into one
 * element are two. One with a level link keeps the centre line, which that link runs along; the others stand either side
 * of it by where they turn, in the order that crosses least.
 *
 * @param links - The links
 * @param groups - Their groups, on their risers
 * @param end - Which end of the links
 * @param gap - Between two lines (px)
 * @param reach - The most a line may stand from the centre line (px)
 * @returns Each link's place from its element's centre line, in the order given; 0 for one alone at its height, and off a bus
 */
export function trunkPorts(links: readonly TrunkLink[], groups: readonly TrunkGroup[], end: "from" | "to", gap: number, reach: number): number[] {
    const out = links.map(() => 0), y = (i: number) => end === "from" ? links[i]!.y1 : links[i]!.y2, other = (i: number) => end === "from" ? links[i]!.y2 : links[i]!.y1;
    const rows = new Map<string, Map<number, number[]>>();
    groups.forEach((g, line) => g.members.forEach(i => {
        const l = links[i]!;
        if (l.bus !== true || (end === "from" ? l.fromOff : l.toOff) === true) return;
        const row = rows.get(f(y(i))) ?? new Map<number, number[]>();
        rows.set(f(y(i)), row.set(line, [...(row.get(line) ?? []), i]));
    }));
    for (const row of rows.values()) {
        if (row.size < 2) continue;
        const lines = [...row].map(([line, of]) => ({ of, riser: groups[line]!.riser, turns: of.reduce((n, i) => n + other(i) - y(i), 0), level: of.some(i => Math.abs(other(i) - y(i)) < 0.5) }));
        // Leaving, the line that turns first is nearest the way it turns; entering, the one that turned last.
        const by = (side: -1 | 1) => lines.filter(l => !l.level && (side < 0 ? l.turns < 0 : l.turns >= 0)).sort((a, b) => (a.riser - b.riser) * (end === "from" ? -side : side));
        const up = by(-1), down = by(1), held = lines.filter(l => l.level), order = [...up.map(l => [l]), ...(held.length > 0 ? [held] : []), ...down.map(l => [l])];
        const middle = held.length > 0 ? up.length : (order.length - 1) / 2, most = Math.max(middle, order.length - 1 - middle), step = most === 0 ? 0 : Math.min(gap, reach / most);
        order.forEach((at, k) => { for (const i of at.flatMap(l => l.of)) out[i] = (k - middle) * step; });
    }
    return out;
}

/** What a group draws: the stretches, and each link's own line from where it leaves (or joins) them. */
export interface TrunkLines { readonly trunks: Trunk[]; readonly own: ReadonlyMap<number, string> }

/**
 * A group's line: the level run at the shared end, then the riser link by link, each stretch as heavy as what it still
 * carries and ending where the next link leaves (or joins) it; and each link's own line past that. An end out of view is a
 * head on the riser, at the view's edge: a shared one has no level run, and a link's own no line of its own.
 *
 * @param group - The group, sharing an end
 * @param line - The joined line's number, which its stretches carry
 * @param links - Every link
 * @param edges - Each link's two ends across the page: where it leaves its source, and the base of its head
 * @param weigh - The weight of several links together
 * @returns The stretches and the links' own lines; none for a group that shares no end
 */
export function trunksOf(group: TrunkGroup, line: number, links: readonly TrunkLink[], edges: (i: number) => { readonly from: number; readonly to: number }, weigh: (members: readonly number[]) => number): TrunkLines {
    const trunks: Trunk[] = [], own = new Map<number, string>();
    if (group.shared === "none" || group.members.length < 2) return { trunks, own };
    const exit = group.shared === "exit", first = links[group.members[0]!]!, y = exit ? first.y1 : first.y2, far = (i: number) => exit ? links[i]!.y2 : links[i]!.y1;
    const gone = (exit ? first.fromOff : first.toOff) === true, away = (i: number) => (exit ? links[i]!.toOff : links[i]!.fromOff) === true;
    // The corner between the shared end's level run and the riser, and the one between the riser and a link's own.
    const [near, off] = exit ? [group.corners.exit, group.corners.entry] : [group.corners.entry, group.corners.exit];
    // The shared end's edge, and each link's own.
    const edge = exit ? edges(group.members[0]!).from : edges(group.members[0]!).to, tip = (i: number) => exit ? edges(i).to : edges(i).from;
    const x = group.riser, back = exit ? -1 : 1, all = weigh(group.members);
    const level = group.members.filter(i => Math.abs(far(i) - y) < 0.5);
    if (!gone) {
        trunks.push({ stroke: `M ${f(edge)} ${f(y)} L ${f(level.length > 0 ? x : x + back * near)} ${f(y)}`, width: all, members: group.members, line,
            head: exit ? undefined : `M ${f(edge)} ${f(y - linkHeadHalf(all))} L ${f(edge + LINK_HEAD_LEN)} ${f(y)} L ${f(edge)} ${f(y + linkHeadHalf(all))} Z` });
        for (const i of level) own.set(i, `M ${f(x + back * LAP)} ${f(y)} L ${f(tip(i))} ${f(y)}`);
    }
    for (const side of [-1, 1]) {
        const on = group.members.filter(i => side * (far(i) - y) >= 0.5).sort((a, b) => side * (far(a) - far(b)));
        let from: number | undefined;
        on.forEach((i, k) => {
            const past = on.slice(k), y2 = far(i), half = Math.abs(y2 - y) / 2, r1 = Math.min(near, half), r2 = Math.min(off, half), start = gone ? y + side * LINK_HEAD_LEN : y + side * r1;
            const turn = side * Math.max(side * (y2 - side * (away(i) ? LINK_HEAD_LEN : r2)), side * (from ?? start));
            trunks.push({ stroke: from !== undefined ? `M ${f(x)} ${f(from - side * LAP)} L ${f(x)} ${f(turn)}` : gone ? `M ${f(x)} ${f(start)} L ${f(x)} ${f(turn)}`
                : `M ${f(x + back * (near + LAP))} ${f(y)} L ${f(x + back * r1)} ${f(y)} A ${f(r1)} ${f(r1)} 0 0 ${(side > 0) === exit ? 1 : 0} ${f(x)} ${f(start)} L ${f(x)} ${f(turn)}`, width: weigh(past), members: past, line });
            from = turn;
            own.set(i, away(i) ? "" : `M ${f(x)} ${f(turn - side * LAP)} L ${f(x)} ${f(y2 - side * r2)} A ${f(r2)} ${f(r2)} 0 0 ${(side > 0) === exit ? 0 : 1} ${f(x - back * r2)} ${f(y2)} L ${f(tip(i))} ${f(y2)}`);
        });
    }
    return { trunks, own };
}
