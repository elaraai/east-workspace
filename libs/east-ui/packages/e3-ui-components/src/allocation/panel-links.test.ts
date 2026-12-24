/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the board's modules load east-ui-components' entry, which needs one as it loads.
 *
 * The links of the board (#2094): which the selection draws, where each meets its card and its resource — the row, or
 * its own row under an open one — and how those of one end split or join, however far a panel has scrolled.
 */
import { describe, expect, test } from "vitest";
import { DateTimeType, SortedMap, StringType, compareFor, none, some, variant } from "@elaraai/east";
import type { Booking } from "./model.js";
import { cardRect, layoutPanelLinks, moveRect, panelLinks, pointerLine, sameLink, type LinkedPanel, type PanelPlace } from "./panel-links.js";
import { holderRows, panelLanes } from "./panel-rows.js";
import type { KindBoard, PanelsBoard } from "./panels-board.js";
import { focusesOf, linkedOf, type BookingsByKind, type PanelSelection } from "./panels-model.js";
import { movesByResource, movesOf, stockView } from "./stock.js";

const byString = compareFor(StringType), byDate = compareFor(DateTimeType), DAY = new Date("2027-05-11T00:00:00Z"), HOUR = 3_600_000;
const at = (hour: number) => new Date(DAY.getTime() + hour * HOUR);
const booking = (lane: string, from: number, to: number, allocations: [string, number][]): Booking => ({
    lane, at: at(from), end: some(at(to)), request: some("R"), quantity: allocations.reduce((n, [, q]) => n + q, 0), kind: none, hold: variant("days", 1),
    allocations: new SortedMap(allocations, byString), lands: new SortedMap<string, Date>([], byString), amounts: new SortedMap<Date, number>([], byDate), row: null,
}) as unknown as Booking;
const INS = new SortedMap<string, Booking>([["a", booking("L1", 9, 11, [["S1", 16], ["S2", 8]])], ["b", booking("L2", 8, 9, [["S1", 10]])], ["c", booking("L2", 10, 11, [["S3", 5]])]], byString);
const OUTS = new SortedMap<string, Booking>([["x", booking("M1", 12, 13, [["S1", 6]])], ["y", booking("M1", 7, 8, [["S1", 4]])], ["z", booking("M2", 14, 15, [["S2", 8], ["S3", 1]])]], byString);
const kind = (slot: string, lanes: string, flow: "in" | "out", bookings: SortedMap<string, Booking>): KindBoard => ({
    slot, lanes, holder: "S", flow, context: { unit: "pal" }, plan: { bookings }, held: { bookings }, today: { plan: { bookings }, held: { bookings } },
}) as unknown as KindBoard;
const kinds = [kind("ins", "L", "in", INS), kind("outs", "M", "out", OUTS)];
const byKind: BookingsByKind = new Map(kinds.map(k => [k.slot, { slot: k.slot, lanes: k.lanes, holder: k.holder, flow: k.flow, across: false, bin: HOUR, bookings: k.plan.bookings }] as const));
const board = (selection: PanelSelection | undefined) => ({
    kinds, selection, day: DAY, focus: focusesOf(selection, byKind), linked: (k: string, id: string) => linkedOf(k, id, selection, byKind), kindOf: (slot: string) => kinds.find(k => k.slot === slot),
}) as unknown as PanelsBoard;
const bins = Array.from({ length: 6 }, (_, i) => ({ from: at(i * 4), to: at(i * 4 + 4) }));
const moves = movesByResource(kinds.flatMap(k => movesOf({ kind: { key: k.slot }, flow: variant(k.flow, null) } as never, k.plan.bookings, (_, id) => id)));
const views = new Map(["S1", "S2", "S3"].map(key => [key, stockView({ stock: { at: at(0), quantity: 10 }, max: 60, bins, moves: moves.get(key) ?? [] })] as const));
const place = (left: number, width: number, more: Partial<PanelPlace> = {}): PanelPlace => ({ left, width, edge: left, height: 500, under: 0, top: 0, across: 0, ...more });
const lanes = (slot: string, k: string, left: number, mirrored: boolean, more: Partial<PanelPlace> = {}): LinkedPanel => {
    const of = kinds.find(({ slot: s }) => s === k)!, keys = slot === "L" ? ["L1", "L2"] : ["M1", "M2"];
    return { type: "lanes", slot, kind: k, place: place(left, 240, more), lane: 96, count: 2, mirrored,
        lanes: panelLanes({ day: DAY, hours: { from: 6, to: 18 }, bin: HOUR, span: true, lanes: keys.map(key => ({ key, offset: 0 })), bookings: of.plan.bookings, shows: () => true }) };
};
const holds = (left: number, open: string[] = [], more: Partial<PanelPlace> = {}): LinkedPanel => ({ type: "holds", slot: "S", place: place(left, 752, more), bins, plot: 600, rows: holderRows(["S1", "S2", "S3"], key => open.includes(key), key => views.get(key)) });
const words = (n: number, unit: string) => `${n}${unit === "" ? "" : ` ${unit}`}`;
const lay = (selection: PanelSelection, panels: (LinkedPanel | undefined)[], says: { selected?: number; lit?: number | undefined } = {}) => {
    const of = board(selection), links = panelLinks(of);
    return { links, ...layoutPanelLinks(links, panels, { board: of, selected: says.selected, lit: says.lit, words }) };
};
const A: PanelSelection = { type: "booking", kind: "ins", id: "a" };
const named = (links: readonly { kind: string; booking: string; resource: string }[]) => links.map(l => `${l.kind}:${l.booking}:${l.resource}`);

describe("which links the selection draws", () => {
    test("the booking selected to each resource it is on, and each of the other kind its stock could have moved on to", () => {
        // `y` is drawn at 07:00, before `a` lands: none of `a` is in it. `z` is on S3 too, which `a` is not.
        expect(named(panelLinks(board(A)))).toEqual(["ins:a:S1", "ins:a:S2", "outs:x:S1", "outs:z:S2"]);
    });
    test("with a resource selected, every booking on it, to it alone; with nothing, none", () => {
        expect(named(panelLinks(board({ type: "resource", slot: "S", key: "S1" })))).toEqual(["ins:b:S1", "ins:a:S1", "outs:y:S1", "outs:x:S1"]);
        expect(panelLinks(board(undefined))).toEqual([]);
    });
    test("a link the drafts changed — its quantity, or when it lands — is in the drafts' ink", () => {
        const drafts = (change: (a: Booking) => Booking) => {
            const now = new SortedMap([...INS].map(([id, b]): [string, Booking] => [id, id === "a" ? change(b) : b]), byString), drafted = [{ ...kinds[0]!, plan: { bookings: now }, today: { plan: { bookings: now }, held: { bookings: INS } } }, kinds[1]!];
            return panelLinks({ ...board(A), kinds: drafted } as unknown as PanelsBoard).filter(({ kind: k }) => k === "ins").map(({ resource, draft }) => [resource, draft]);
        };
        expect(drafts(b => b)).toEqual([["S1", false], ["S2", false]]);
        expect(drafts(b => ({ ...b, allocations: new SortedMap([["S1", 12], ["S2", 8]], byString) }))).toEqual([["S1", true], ["S2", false]]);
        expect(drafts(b => ({ ...b, lands: new SortedMap([["S2", at(16)]], byString) }))).toEqual([["S1", false], ["S2", true]]);
        // Moved as a whole, each still lands as it starts: no link of it changed.
        expect(drafts(b => ({ ...b, at: at(10), end: some(at(12)) }))).toEqual([["S1", false], ["S2", false]]);
    });
    test("a run of the app's optimiser: the allocations it added or changed, by kind and key, outlined for its highlight with nothing selected; beside the selection's own, each once; none once the highlight ends", () => {
        // Each kind has a booking `a`: the run touched the drawn one's allocation, not the landed one's.
        const both = [kinds[0]!, kind("outs", "M", "out", new SortedMap([["a", booking("M1", 12, 13, [["S1", 6], ["S3", 2]])]], byString))], ran = { lit: true, optimised: new Map([["outs", { links: new Map([["a", new Set(["S1"])]]) }]]) };
        const of = (selection: PanelSelection | undefined, more: object = ran) => ({ ...board(selection), kinds: both, kindOf: (slot: string) => both.find(k => k.slot === slot), ...more }) as unknown as PanelsBoard;
        expect(named(panelLinks(of(undefined)))).toEqual(["outs:a:S1"]);
        expect(panelLinks(of(A)).map(({ kind: k, booking: b, resource, run }) => [k, b, resource, run])).toEqual([["ins", "a", "S1", undefined], ["ins", "a", "S2", undefined], ["outs", "a", "S1", true]]);
        expect(panelLinks(of(undefined, { ...ran, lit: false }))).toEqual([]);
        const panels = [undefined, holds(48), { ...lanes("M", "outs", 848, true), lanes: panelLanes({ day: DAY, hours: { from: 6, to: 18 }, bin: HOUR, span: true, lanes: [{ key: "M1", offset: 0 }], bookings: both[1]!.plan.bookings, shows: () => true }) } as LinkedPanel];
        expect(layoutPanelLinks(panelLinks(of(undefined)), panels, { board: of(undefined), selected: undefined, lit: undefined, words }).ribbons.map(({ tone, label }) => [tone, label])).toEqual([["elara", "6 pal"]]);
        // A run's links are a bus a booking: what leaves it is one line that splits, of one weight whatever each part carries, so that outlined it splits whole.
        const more = { ...ran, optimised: new Map([["outs", { links: new Map([["a", new Set(["S1", "S3"])]]) }]]) }, laid = layoutPanelLinks(panelLinks(of(undefined, more)), panels, { board: of(undefined, more), selected: undefined, lit: undefined, words });
        expect([laid.ribbons.map(({ width }) => width), laid.trunks.every(({ width }) => width === 2)]).toEqual([[2, 2], true]);
        // With no run under review a link says nothing of one.
        expect(panelLinks(board(A)).every(link => !Object.hasOwn(link, "run"))).toBe(true);
    });
    test("a link is the same one whatever is selected, and two allocations are told apart by all three names", () => {
        const id = (selection: PanelSelection) => panelLinks(board(selection)).find(link => sameLink(link, { kind: "ins", booking: "a", resource: "S1" }))!.id;
        expect(id(A)).toBe(id({ type: "resource", slot: "S", key: "S1" }));
        expect(sameLink({ kind: "ins", booking: "a", resource: "S1" }, { kind: "outs", booking: "a", resource: "S1" })).toBe(false);
        expect(sameLink(undefined, undefined)).toBe(false);
    });
});

describe("where they run", () => {
    test("a card's box, by its lane, its bin and how far its panel has scrolled; mirrored, its hours are after it", () => {
        const left = lanes("L", "ins", 100, false, { top: 36 });
        if (left.type !== "lanes") throw new Error();
        expect(cardRect(left, "a")).toEqual({ left: 100 + 48 + 4, top: 3 * 36 + 4 - 36, width: 88, height: 64 });
        const right = lanes("M", "outs", 900, true);
        if (right.type !== "lanes") throw new Error();
        expect(cardRect(right, "z")).toMatchObject({ left: 900 + 96 + 4, height: 28 });
        expect(cardRect(right, "nobody")).toBeUndefined();
    });
    test("a bin grown for a ghost moves the cards after it down, and their links with them: both are placed by the same rows", () => {
        // Bookings with no end, a row each: `b` at 08:00 in one lane, and the ghost of one a run moved away beside it in that bin.
        const instant = new SortedMap([...INS].map(([id, b]): [string, Booking] => [id, { ...b, end: none }]), byString), ghost = { lane: "L2", at: at(8.25), end: none };
        const panel = (ghosts: readonly (typeof ghost)[]): LinkedPanel => ({ type: "lanes", slot: "L", kind: "ins", place: place(0, 240), lane: 96, count: 2, mirrored: false,
            lanes: panelLanes({ day: DAY, hours: { from: 6, to: 18 }, bin: HOUR, span: false, lanes: ["L1", "L2"].map(key => ({ key, offset: 0 })), bookings: instant, shows: () => true, ghosts }) });
        const boxes = (of: LinkedPanel) => { if (of.type !== "lanes") throw new Error(); return ["b", "a", "c"].map(id => cardRect(of, id)!.top); }, ends = (of: LinkedPanel) => lay(A, [of, holds(288), undefined]).ribbons.map(({ from, to }) => [from.top, from.bottom, to.top]);
        const [was, now] = [panel([]), panel([ghost])];
        expect(boxes(now).map((top, i) => top - boxes(was)[i]!)).toEqual([0, 36, 36]);
        expect(ends(now)).toEqual(ends(was).map(([top, bottom, to]) => [top! + 36, bottom! + 36, to]));
        // Its card's own box, less its inset, is still where each link leaves it.
        expect(ends(now).every(([top]) => top! >= boxes(now)[1]! && top! < boxes(now)[1]! + 28)).toBe(true);
    });
    test("from the card to the closed row's edge, those of one card on one line that splits", () => {
        const { ribbons, trunks, clip } = lay(A, [lanes("L", "ins", 0, false), holds(288), undefined]);
        expect(named(ribbons.map(r => r.link))).toEqual(["ins:a:S1", "ins:a:S2"]);
        for (const r of ribbons) expect([r.from.rightX, r.to.leftX]).toEqual([48 + 4 + 88, 288]);
        expect(ribbons.map(r => (r.to.top + r.to.bottom) / 2)).toEqual([18, 54]);
        expect(trunks[0]!.members).toEqual(ribbons.map(r => r.id));
        // They stop at the panel that holds: none crosses its labels.
        expect(clip).toEqual([{ left: 48, width: 240 }]);
    });
    test("into its own row under an open resource, past the labels, which nothing is drawn over", () => {
        const { ribbons, clip } = lay(A, [lanes("L", "ins", 0, false), holds(288, ["S1"]), undefined]), own = ribbons.find(r => r.link.resource === "S1")!;
        // S1's rows: itself, what was there, y, b, then a — its bar from 08:00's bin.
        expect(own.to).toMatchObject({ top: 4 * 36, leftX: 288 + 152 + 2 * 100 });
        expect(clip).toEqual([{ left: 48, width: 240 }, { left: 440, width: 600 }]);
        const panel = holds(288, ["S1"]);
        if (panel.type !== "holds") throw new Error();
        expect(moveRect(panel, { kind: "outs", booking: "x", resource: "S1" }, at(12), "out")).toEqual({ left: 440 + 300, top: 5 * 36, width: 100, height: 36 });
        expect(moveRect(panel, { kind: "ins", booking: "a", resource: "S2" }, at(9), "in")).toBeUndefined();
    });
    test("across all three, what is drawn goes on from the row's far edge to the card, which its panel mirrors", () => {
        const { ribbons } = lay(A, [lanes("L", "ins", 0, false), holds(288), lanes("M", "outs", 1088, true)]), on = ribbons.find(r => r.link.kind === "outs" && r.link.booking === "x")!;
        expect([on.from.rightX, on.to.leftX]).toEqual([288 + 752, 1088 + 4]);
        expect(ribbons).toHaveLength(4);
        // Each channel's joined lines are its own: none is drawn as part of another channel's.
        const lines = (k: string) => new Set(ribbons.filter(r => r.link.kind === k).map(r => r.line));
        expect([...lines("ins")].some(line => lines("outs").has(line))).toBe(false);
    });
    test("an end scrolled out of view meets the edge it is past; a link with both past one edge is not drawn", () => {
        const { ribbons } = lay(A, [lanes("L", "ins", 0, false), holds(288, [], { top: 40, height: 100 }), undefined]);
        expect(ribbons.map(r => [r.link.resource, r.to.off])).toEqual([["S1", "above"], ["S2", undefined]]);
        const gone = lay(A, [lanes("L", "ins", 0, false, { top: 400 }), holds(288, [], { top: 200 }), undefined]);
        expect(gone.ribbons).toEqual([]);
    });
    test("a panel's summary stands over its rows: its cards, its rows and its landings are that much lower, and an end scrolled up behind it meets its foot (#2113)", () => {
        const ends = (under: number, top = 0) => lay(A, [lanes("L", "ins", 0, false), holds(288, [], { under, top }), undefined]).ribbons.map(r => [r.link.resource, (r.to.top + r.to.bottom) / 2, r.to.off]);
        expect([ends(0), ends(96)]).toEqual([[["S1", 18, undefined], ["S2", 54, undefined]], [["S1", 114, undefined], ["S2", 150, undefined]]]);
        // Scrolled a row and a bit: the first is behind the summary, not past the top of the layer.
        expect(ends(96, 40)).toEqual([["S1", expect.any(Number), "above"], ["S2", 110, undefined]]);
        expect(ends(96, 40)[0]![1]).toBeGreaterThanOrEqual(96);
        const left = lanes("L", "ins", 0, false, { under: 96 }), plain = lanes("L", "ins", 0, false);
        if (left.type !== "lanes" || plain.type !== "lanes") throw new Error();
        expect(cardRect(left, "a")!.top - cardRect(plain, "a")!.top).toBe(96);
        const open = holds(288, ["S1"], { under: 28 });
        if (open.type !== "holds") throw new Error();
        expect(moveRect(open, { kind: "outs", booking: "x", resource: "S1" }, at(12), "out")!.top).toBe(28 + 5 * 36);
    });
    test("with a neighbour folded there is no channel, and no link", () => {
        expect(lay(A, [lanes("L", "ins", 0, false), undefined, lanes("M", "outs", 400, true)]).ribbons).toEqual([]);
        expect(lay(A, [undefined, holds(48), undefined]).ribbons).toEqual([]);
    });
    test("a lone line says its quantity; with several turning in the channel only the one selected or under the pointer does", () => {
        const C: PanelSelection = { type: "booking", kind: "ins", id: "c" };
        expect(lay(C, [lanes("L", "ins", 0, false), holds(288), undefined]).ribbons.map(r => r.label)).toEqual(["5 pal"]);
        const S1: PanelSelection = { type: "resource", slot: "S", key: "S1" }, panels = [lanes("L", "ins", 0, false), holds(288), undefined], { links } = lay(S1, panels);
        // Two that join are one line: each says its own, the unit left to the panel.
        expect(lay(S1, panels).ribbons.map(r => r.label)).toEqual(["10", "16"]);
        expect(lay(S1, panels, { lit: links[0]!.id }).ribbons.map(r => r.label)).toEqual(["10", "16"]);
        const both = lay({ type: "resource", slot: "S", key: "S1" }, [lanes("L", "ins", 0, false), holds(288, ["S1"]), undefined]);
        expect(both.ribbons.map(r => r.label)).toEqual([undefined, undefined]);
        expect(lay(S1, [lanes("L", "ins", 0, false), holds(288, ["S1"]), undefined], { selected: links[1]!.id }).ribbons.map(r => r.label)).toEqual([undefined, "16 pal"]);
    });
    test("from an open resource each runs from its own row: they share nothing, and rest until one is lit or selected", () => {
        const S1: PanelSelection = { type: "resource", slot: "S", key: "S1" }, at = (open: string[], lit?: number) => lay(S1, [undefined, holds(48, open), lanes("M", "outs", 848, true)], { lit });
        const closed = at([]), own = at(["S1"]);
        expect([closed.trunks.length > 0, closed.ribbons.map(r => r.label)]).toEqual([true, ["4", "6"]]);
        expect([own.trunks.length, own.ribbons.map(r => r.label)]).toEqual([0, [undefined, undefined]]);
        expect(at(["S1"], own.links.find(({ booking }) => booking === "x")!.id).ribbons.map(r => r.label)).toEqual([undefined, "6 pal"]);
    });
    test("a drag's line runs from the card's near side to the pointer, either way; none while the pointer is on the card or off the rows", () => {
        const card = { left: 100, top: 40, width: 88, height: 64 };
        expect(pointerLine(card, { x: 300, y: 200 }, 500)!.stroke.startsWith("M 188.0 72.0")).toBe(true);
        expect(pointerLine(card, { x: 20, y: 200 }, 500)!.stroke.startsWith("M 100.0 72.0")).toBe(true);
        expect([pointerLine(card, { x: 195, y: 74 }, 500), pointerLine(card, { x: 300, y: -5 }, 500), pointerLine(card, { x: 300, y: 505 }, 500)]).toEqual([undefined, undefined, undefined]);
    });
});
