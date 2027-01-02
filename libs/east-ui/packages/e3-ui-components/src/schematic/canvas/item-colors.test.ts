/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What the canvas is told to paint while Colour by is on
 * (east-workspace#2172): an item's dot, its named pin and its footprint, in
 * every form each takes — a value's colour, a number's step, no value; at
 * rest, warm and hot; filled and tentative; selected; its status not read yet;
 * drained as context — read as a page shows it, from a dot's middle out. That
 * an alarm is never lost is asked of every one of them at once. Over them, how
 * packed dots overlap and what a tap on them picks; what is painted under the
 * links; what the legend dims; that thousands of dots stay a few paths; and
 * that with nothing on not one stroke moves.
 */

import { describe, expect, it } from "vitest";
import { defaultValue, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import { Schematic } from "@elaraai/e3-ui/internal";
import { dotReach, coloredDot } from "./dots";
import { drawnItem, drawnLink, type DrawnItem, type SchematicDrawn } from "./drawn";
import { LEGEND_DIM, type ItemPaint } from "./item-paints";
import { dotDrawnRadius, paintSchematic, paintsOthers, planMarkers, topMarker, type LodTier, type PaintInput, type RGB } from "./paint";
import { LINKS, PALETTE, recorder, seenAt, type Drawn } from "./paint.test-utils";

const T = Schematic.Types;
type Roles = ValueTypeOf<typeof T.Item>;

const css = ([r, g, b]: RGB) => `rgb(${r},${g},${b})`;
const PAPER = css(PALETTE.bgSurface), LINE = css(PALETTE.borderStrong), INK = css(PALETTE.fg), WARM = css(PALETTE.statusWarn), HOT = css(PALETTE.statusNeg);
const MUTED = css(PALETTE.fgMuted);

/** What each colouring gives an item: a value's, a number's step, one of Others, none. */
const OWNER: ItemPaint = { form: "value", color: "owner", fill: "owner-light", ink: "owner-ink", entry: "harbour", others: false };
const OTHER: ItemPaint = { form: "value", color: "others", fill: "others-light", ink: "others-ink", entry: "others", others: true };
const POWER: ItemPaint = { form: "step", color: "power", fill: "power", ink: "power-ink", entry: "step 3", others: false };
const UNSET: ItemPaint = { form: "unset", entry: "unset", others: false };
const PAINTS = { value: OWNER, others: OTHER, step: POWER, unset: UNSET };

/** What makes an item warm, hot or neither, each way it may be: its own colour, its tone, its status. */
const ALARMS: readonly { readonly name: string; readonly alarm: string | undefined; readonly roles: (ring: boolean) => Partial<Roles> }[] = [
    { name: "ok by its status", alarm: undefined, roles: (ring) => ({ status: some({ label: "OK", tone: variant("success", null), ring }) }) },
    { name: "warm by its status", alarm: WARM, roles: (ring) => ({ status: some({ label: "Warm", tone: variant("warning", null), ring }) }) },
    { name: "hot by its status", alarm: HOT, roles: (ring) => ({ status: some({ label: "Hot", tone: variant("danger", null), ring }) }) },
    { name: "warm by its tone", alarm: WARM, roles: (ring) => ({ tone: some(variant("warning", null)), status: some({ label: "OK", tone: variant("success", null), ring }) }) },
    { name: "hot by its own colour", alarm: HOT, roles: (ring) => ({ color: some("status.neg"), tone: some(variant("warning", null)), status: some({ label: "OK", tone: variant("success", null), ring }) }) },
];
const ALARM = { none: ALARMS[0]!, warm: ALARMS[1]!, hot: ALARMS[2]! };

const PPU = 20;
/** A rack at a point of the world. */
const rack = (key: string, roles: Partial<Roles> = {}, x = 2, y = 2): DrawnItem =>
    drawnItem({ kind: "racks", key }, { ...defaultValue<typeof T.Item>(T.Item), position: some({ x, y }), label: key, ...roles }, undefined)!;
const on = (items: readonly DrawnItem[], paint: ItemPaint): ReadonlyMap<string, ItemPaint> => new Map(items.map((item) => [item.key, paint]));

/** What the canvas draws of some items. */
function frame(items: readonly DrawnItem[], tier: LodTier, over: Partial<PaintInput> = {}) {
    const { ctx, drawn, texts } = recorder();
    const input: PaintInput = {
        ctx, value: { items: [...items], zones: [], links: [], nets: [] }, cam: { ppu: PPU, tx: 0, ty: 0 }, width: 800, height: 500, visibleItems: items,
        tiers: new Map(items.map((item) => [item.key, tier])), selected: new Set(), selectedZones: new Set(),
        centers: new Map(items.map((item) => [item.key, { x: item.x, y: item.y }])), palette: PALETTE, tints: new Map(items.map((item): [string, RGB] => [item.key, [9, 99, 9]])),
        ...over,
    };
    paintSchematic(input);
    return { input, drawn, texts };
}

/** The rings seen about a point from its middle out: each colour, and how far it reaches, in px. */
function rings(drawn: readonly Drawn[], x = 2 * PPU, y = 2 * PPU, to = 12): (readonly [string | undefined, number])[] {
    const out: [string | undefined, number][] = [];
    for (let r = 0; r <= to; r += 0.25) {
        // A quarter px back, so what ends at a radius is read as ending there.
        const seen = seenAt(drawn, x, y + Math.max(0, r - 0.125)), last = out.at(-1);
        if (last !== undefined && last[0] === seen) last[1] = r;
        else out.push([seen, r]);
    }
    return out.filter(([seen], i) => i < out.length - 1 || seen !== undefined);
}

describe("an item's dot", () => {
    const dot = (paint: ItemPaint, { roles }: (typeof ALARMS)[number], ring = false, over: Partial<PaintInput> = {}) => {
        const one = rack("A01", roles(ring));
        return rings(frame([one], "dot", { colored: on([one], paint), ...over }).drawn);
    };

    it("is the colour in its ring of paper; a number's step in a 1px line; hollow, in that line, with no value", () => {
        expect([dot(OWNER, ALARM.none), dot(POWER, ALARM.none), dot(UNSET, ALARM.none)]).toEqual([
            [["owner", 4.25], [PAPER, 5.75]],
            [["power", 4.5], [LINE, 5.5]],
            [[PAPER, 4.5], [LINE, 5.5]],
        ]);
    });

    it("warm or hot, is edged 1.5px in that tone, whatever it is filled with", () => {
        for (const [alarm, tone] of [[ALARM.warm, WARM], [ALARM.hot, HOT]] as const) {
            expect([dot(OWNER, alarm), dot(POWER, alarm), dot(UNSET, alarm)], tone).toEqual([
                [["owner", 4.25], [tone, 5.75]], [["power", 4.25], [tone, 5.75]], [[PAPER, 4.25], [tone, 5.75]],
            ]);
        }
    });

    it("tentative, is an open ring in the colour, its edge outside it", () => {
        expect([dot(OWNER, ALARM.none, true), dot(POWER, ALARM.none, true), dot(UNSET, ALARM.none, true)]).toEqual([
            [[PAPER, 4], ["owner", 6], [PAPER, 7.5]],
            [[PAPER, 4], ["power", 6], [LINE, 7]],
            [[PAPER, 4], [LINE, 6]],
        ]);
        expect([dot(OWNER, ALARM.hot, true), dot(POWER, ALARM.warm, true), dot(UNSET, ALARM.hot, true)]).toEqual([
            [[PAPER, 4], ["owner", 6], [HOT, 7.5]],
            [[PAPER, 4], ["power", 6], [WARM, 7.5]],
            [[PAPER, 4], [LINE, 6], [HOT, 7.5]],
        ]);
    });

    it("selected, wears the ring in the ink where it did, and 1.5px further out around a tentative one's alarm", () => {
        const one = rack("A01"), selected = { selected: new Set([one.key]) };
        const gap = undefined;
        expect(dot(OWNER, ALARM.hot, false, selected)).toEqual([["owner", 4.25], [HOT, 5.75], [gap, 6.5], [INK, 8.5]]);
        expect(dot(POWER, ALARM.none, false, selected)).toEqual([["power", 4.5], [LINE, 5.5], [gap, 6.5], [INK, 8.5]]);
        expect(dot(OWNER, ALARM.hot, true, selected)).toEqual([[PAPER, 4], ["owner", 6], [HOT, 7.5], [gap, 8], [INK, 10]]);
    });

    it("is coloured at once while its status is read, edged as one that is not warm or hot, the placeholders shown or not", () => {
        const pending = { status: true, meter: false, metric: false, sublabel: false };
        const one = drawnItem({ kind: "racks", key: "A01" }, { ...defaultValue<typeof T.Item>(T.Item), position: some({ x: 2, y: 2 }), label: "A01" }, undefined, pending)!;
        const seen = (colored: PaintInput["colored"], placeholders: boolean) => rings(frame([one], "dot", { placeholders, ...(colored === undefined ? {} : { colored }) }).drawn);
        for (const placeholders of [true, false]) {
            expect(seen(on([one], OWNER), placeholders)).toEqual([["owner", 4.25], [PAPER, 5.75]]);
            expect(seen(on([one], UNSET), placeholders)).toEqual([[PAPER, 4.5], [LINE, 5.5]]);
        }
        // With nothing on, as ever: unseen, then the placeholders' fill.
        expect([seen(undefined, false), seen(undefined, true)]).toEqual([[], [[css(PALETTE.bgSubtle), 4.25], [PAPER, 5.75]]]);
    });

    it("drained as context, draws as with nothing on; faded and no more, keeps its colour and its alarm", () => {
        const effect = (excludedDesaturate: boolean) => ({ effect: { excluded: new Set([rack("A01").key]), excludedOpacity: 0.35, excludedDesaturate, matches: new Set<string>(), emphasis: undefined, pulsePhase: 0, frame: undefined } });
        expect(dot(OWNER, ALARM.hot, false, effect(true))).toEqual([[MUTED, 4.25], [PAPER, 5.75]]);
        expect(dot(OWNER, ALARM.hot, false, effect(false))).toEqual([["owner", 4.25], [HOT, 5.75]]);
    });
});

describe("an item's named pin", () => {
    /** The pin of one item: its fill, its dot as it is seen from its middle out to where its words begin, and its words. */
    const pin = (paint: ItemPaint | undefined, { roles }: (typeof ALARMS)[number], ring = false, over: Partial<PaintInput> = {}) => {
        const one = rack("A01", roles(ring));
        const { drawn, texts } = frame([one], "label", { ...(paint === undefined ? {} : { colored: on([one], paint) }), ...over });
        const [fill, line] = drawn.filter((d) => d.pills.length > 0);
        return { fill: fill!.style, line: line!.style, box: fill!.pills[0]!, dot: rings(drawn, 2 * PPU, 2 * PPU, 7), words: texts[0]! };
    };

    it("by a category is filled at 12% of its colour, with its dot as the canvas draws it", () => {
        const at = (alarm: (typeof ALARMS)[number], ring = false) => { const { fill, line, dot, words } = pin(OWNER, alarm, ring); return { fill, line, dot, words: words.style }; };
        expect(at(ALARM.none)).toEqual({ fill: "owner-light", line: LINE, dot: [["owner", 3.5], [PAPER, 5], ["owner-light", 7]], words: INK });
        expect(at(ALARM.hot).dot).toEqual([["owner", 3.5], [HOT, 5], ["owner-light", 7]]);
        expect(at(ALARM.none, true).dot).toEqual([[PAPER, 2], ["owner", 3.5], [PAPER, 5], ["owner-light", 7]]);
        expect(at(ALARM.warm, true).dot).toEqual([[PAPER, 2], ["owner", 3.5], [WARM, 5], ["owner-light", 7]]);
    });

    it("by a number is filled with its step, its words in the step's ink, with a dot only where it is warm, hot or tentative", () => {
        const at = (alarm: (typeof ALARMS)[number], ring = false) => pin(POWER, alarm, ring);
        expect([at(ALARM.none).fill, at(ALARM.none).words.style, at(ALARM.none).dot]).toEqual(["power", "power-ink", [["power", 7]]]);
        expect(at(ALARM.warm).dot).toEqual([[WARM, 3.5], [PAPER, 5], ["power", 7]]);
        expect(at(ALARM.hot, true).dot).toEqual([[PAPER, 2], [HOT, 3.5], [PAPER, 5], ["power", 7]]);
        expect(at(ALARM.none, true).dot).toEqual([["power", 2], ["power-ink", 3.5], ["power", 7]]);
    });

    it("with no value is as it is today, its dot hollow, an alarm its edge", () => {
        const at = (alarm: (typeof ALARMS)[number], ring = false) => { const { fill, dot, words } = pin(UNSET, alarm, ring); return [fill, words.style, dot]; };
        expect(at(ALARM.none)).toEqual([PAPER, INK, [[PAPER, 2.5], [LINE, 3.5], [PAPER, 7]]]);
        expect(at(ALARM.hot)).toEqual([PAPER, INK, [[PAPER, 3.5], [HOT, 5], [PAPER, 7]]]);
        expect(at(ALARM.none, true)).toEqual([PAPER, INK, [[PAPER, 2], [LINE, 3.5], [PAPER, 7]]]);
    });

    it("is the same pill whatever colours it, its words after its dot, or in its middle where it has none", () => {
        const plain = pin(undefined, ALARM.none);
        for (const paint of Object.values(PAINTS)) expect(pin(paint, ALARM.none).box, paint.form).toEqual(plain.box);
        for (const paint of [OWNER, OTHER, UNSET]) expect(pin(paint, ALARM.none).words.x).toBe(plain.words.x);
        const { box, words } = pin(POWER, ALARM.none), wide = "A01".length * 6;
        expect(words.x - box.x).toBeCloseTo(box.x + box.w - (words.x + wide));
        expect(pin(POWER, ALARM.hot).words.x).toBe(plain.words.x);
    });

    it("selected, takes the ink's line, its colour kept", () => {
        const one = rack("A01");
        expect([OWNER, POWER, UNSET].map((paint) => { const { fill, line } = pin(paint, ALARM.none, false, { selected: new Set([one.key]) }); return [fill, line]; }))
            .toEqual([["owner-light", INK], ["power", INK], [PAPER, INK]]);
    });
});

describe("an alarm", () => {
    it("is seen on every form an item is drawn in by the canvas, by each way it may be one, whichever colouring is on", () => {
        const forms: readonly { readonly name: string; readonly tier: LodTier; readonly selected: boolean }[] = [
            { name: "a dot", tier: "dot", selected: false }, { name: "a selected dot", tier: "dot", selected: true },
            { name: "a pin", tier: "label", selected: false }, { name: "a selected pin", tier: "label", selected: true },
        ];
        let asked = 0;
        for (const form of forms) for (const ring of [false, true]) for (const [colouring, paint] of Object.entries(PAINTS)) for (const { name, alarm, roles } of ALARMS) {
            const one = rack("A01", roles(ring));
            const { drawn } = frame([one], form.tier, { colored: on([one], paint), selected: new Set(form.selected ? [one.key] : []) });
            const seen = rings(drawn).map(([style]) => style), what = `${form.name}, ${ring ? "tentative" : "filled"}, by ${colouring}, ${name}`;
            expect([WARM, HOT].filter((tone) => seen.includes(tone)), what).toEqual(alarm === undefined ? [] : [alarm]);
            asked += 1;
        }
        expect(asked).toBe(4 * 2 * 4 * 5);
    });
});

describe("packed dots", () => {
    // Three racks 4px apart, each over the next's middle.
    const packed = (order: readonly string[]) => order.map((key) => rack(key, (key === "hot" ? ALARM.hot : key === "warm" ? ALARM.warm : ALARM.none).roles(false), { ok: 2, warm: 2.2, hot: 2.4 }[key]));

    it("overlap with the worst alarm on top, whatever colours them and whatever order they come in", () => {
        for (const order of [["ok", "warm", "hot"], ["hot", "warm", "ok"], ["warm", "hot", "ok"]]) {
            const items = packed(order);
            for (const paint of Object.values(PAINTS)) {
                const { drawn } = frame(items, "dot", { colored: on(items, paint) });
                expect(rings(drawn, 2.4 * PPU, 2 * PPU).at(-1), `${order.join()}, ${paint.form}`).toEqual([HOT, 5.75]);
            }
        }
    });

    it("are picked as they are seen: the one whose colour is at the point", () => {
        // One colour each, so what is seen names its rack; three of one severity, two of another, close enough to overlap.
        const items = [["a", 2, ALARM.none], ["b", 2.2, ALARM.hot], ["c", 2.4, ALARM.hot], ["d", 2.3, ALARM.none], ["e", 2.1, ALARM.none]]
            .map(([key, x, alarm]) => rack(key as string, (alarm as (typeof ALARMS)[number]).roles(false), x as number));
        // Two share a look, so their dots draw in one path, which is where the order they came in is not the order they draw in.
        const names = ["a", "b", "b", "d", "a"];
        const colored = new Map(items.map((item, i): [string, ItemPaint] => [item.key, { ...OWNER, color: names[i]! }]));
        const { input, drawn } = frame(items, "dot", { colored });
        const plan = planMarkers(input);
        let asked = 0;
        for (let x = 1.7 * PPU; x <= 2.7 * PPU; x += 0.5) for (let y = 1.7 * PPU; y <= 2.3 * PPU; y += 0.5) {
            const seen = seenAt(drawn, x, y), owner = items.filter((_, i) => names[i] === seen);
            if (owner.length === 0) continue;
            const under = new Set(items.filter((item) => Math.hypot(item.x * PPU - x, item.y * PPU - y) <= dotDrawnRadius(item, input)).map((item) => item.key));
            expect(owner.map((item) => item.key), `${x},${y}`).toContain(topMarker(plan, under));
            asked += 1;
        }
        expect(asked).toBeGreaterThan(100);
    });

    it("reach as far as they are drawn", () => {
        const inks = { paper: PAPER, line: LINE };
        for (const paint of Object.values(PAINTS)) for (const ring of [false, true]) for (const { alarm, roles } of ALARMS) {
            const one = rack("A01", roles(ring)), { input, drawn } = frame([one], "dot", { colored: on([one], paint) });
            const reach = dotDrawnRadius(one, input);
            expect(reach).toBe(dotReach(coloredDot(paint, ring, alarm, inks)));
            expect([seenAt(drawn, 2 * PPU + reach - 0.01, 2 * PPU) !== undefined, seenAt(drawn, 2 * PPU + reach + 0.01, 2 * PPU)]).toEqual([true, undefined]);
        }
    });

    it("thousands of them stay a few paths, one a look", () => {
        // 5,000 racks of eight colours, each a tenth warm, hot and tentative.
        const items = Array.from({ length: 5000 }, (_, i) => rack(`R${i}`, (i % 10 === 1 ? ALARM.warm : i % 10 === 2 ? ALARM.hot : ALARM.none).roles(i % 10 === 3), i % 100, Math.floor(i / 100)));
        const paints = Array.from({ length: 8 }, (_, i): ItemPaint => ({ ...OWNER, color: `colour ${i}`, entry: `value ${i}` }));
        const { drawn } = frame(items, "dot", { colored: new Map(items.map((item, i) => [item.key, paints[i % 8]!])) });
        expect(drawn.length).toBeLessThanOrEqual(50);
        expect(drawn.reduce((n, d) => n + (d.style.startsWith("colour") ? d.arcs.length : 0), 0)).toBe(5000);
    });
});

describe("an item's footprint", () => {
    const circle = (roles: Partial<Roles> = {}) => rack("A01", { ...ALARM.hot.roles(false), footprint: some(variant("circle", { radius: 1 })), ...roles });
    const polygon = some(variant("polygon", { vertices: [{ x: -1, y: -1, bulge: 0 }, { x: 1, y: -1, bulge: 0 }, { x: 1, y: 1, bulge: 0 }] }));
    const open = some(variant("polyline", { vertices: [{ x: -1, y: 0, bulge: 0 }, { x: 1, y: 0, bulge: 0 }], width: none }));
    /** What a footprint draws: each fill and stroke, its style, its strength and its line's width. */
    const marks = (item: DrawnItem, paint: ItemPaint | undefined, selected = false) => frame([item], "card", {
        selected: new Set(selected ? [item.key] : []), ...(paint === undefined ? {} : { colored: on([item], paint) }),
    }).drawn.map((d) => (d.op === "fill" ? [d.op, d.style, d.alpha] : [d.op, d.style, d.width]));

    it("by a category keeps its strength and its line, in the colour", () => {
        expect(marks(circle(), undefined)).toEqual([["fill", "rgb(9,99,9)", 0.12], ["stroke", "rgb(9,99,9)", 1.5]]);
        expect(marks(circle(), OWNER)).toEqual([["fill", "owner", 0.12], ["stroke", "owner", 1.5]]);
        expect(marks(circle(), OWNER, true)).toEqual([["fill", "owner", 0.24], ["stroke", "owner", 2.5]]);
        expect(marks(circle({ footprint: polygon, fillOpacity: some(0.6), weight: some(3) }), OWNER)).toEqual([["fill", "owner", 0.6], ["stroke", "owner", 3]]);
        expect(marks(circle({ footprint: open }), OWNER)).toEqual([["stroke", "owner", 1.5]]);
    });

    it("by a number is filled with its step, whole or at the app's own strength, in the strong rule; an open one's line is the step, edged in it", () => {
        expect(marks(circle(), POWER)).toEqual([["fill", "power", 1], ["stroke", LINE, 1.5]]);
        expect(marks(circle({ footprint: polygon }), POWER, true)).toEqual([["fill", "power", 1], ["stroke", LINE, 2.5]]);
        expect(marks(circle({ fillOpacity: some(0.3) }), POWER)).toEqual([["fill", "power", 0.3], ["stroke", LINE, 1.5]]);
        expect(marks(circle({ footprint: open }), POWER)).toEqual([["stroke", LINE, 3.5], ["stroke", "power", 1.5]]);
    });

    it("with no value is its line alone", () => {
        expect([marks(circle(), UNSET), marks(circle({ fillOpacity: some(0.5) }), UNSET), marks(circle({ footprint: open }), UNSET)])
            .toEqual([[["stroke", LINE, 1.5]], [["stroke", LINE, 1.5]], [["stroke", LINE, 1.5]]]);
    });

    describe("among what else is drawn", () => {
        const a = circle(), b = rack("B01", { footprint: some(variant("circle", { radius: 1 })) }, 8, 2);
        const link = drawnLink({ kind: "fibre", key: "F1" }, { ...defaultValue<typeof T.Link>(T.Link), from: { kind: "racks", key: "A01" }, to: { kind: "racks", key: "B01" } });
        const value: SchematicDrawn = { items: [a, b], zones: [], links: [link], nets: [] };
        const effect = {
            excluded: new Set<string>(), excludedOpacity: 1, excludedDesaturate: false, matches: new Set([a.key, b.key]), emphasis: undefined, pulsePhase: 0,
            frame: { minX: 0, minY: 0, maxX: 10, maxY: 4 },
        };
        /** What each thing drawn is, in order: the link, the box a narrowing draws, and each footprint. */
        const order = (colored?: PaintInput["colored"]) => {
            const { drawn } = frame([a, b], "card", { value, effect, ...(colored === undefined ? {} : { colored }) });
            const names = drawn.map((d) => (d.arcs.length > 0 && d.arcs.some((arc) => arc.r === PPU) ? `footprint ${d.style}` : d.style === css(PALETTE.brandTint) || d.style === css(PALETTE.brandSolid) ? "box"
                : d.style === LINKS.ink || d.style === LINKS.casing ? "link" : d.style));
            return names.filter((name, i) => name !== names[i - 1]);
        };
        const plain = ["link", "box", "footprint rgb(9,99,9)"];

        it("a solid step is painted under the links, over the box a narrowing draws; any other, and the box with none of them, where they were", () => {
            expect(order()).toEqual(plain);
            expect(order(new Map([[a.key, OWNER], [b.key, OWNER]]))).toEqual(["link", "box", "footprint owner"]);
            expect(order(new Map([[a.key, UNSET], [b.key, UNSET]]))).toEqual(["link", "box", `footprint ${LINE}`]);
            expect(order(new Map([[a.key, POWER], [b.key, OWNER]]))).toEqual(["box", "footprint power", `footprint ${LINE}`, "link", "footprint owner"]);
        });
    });
});

describe("the legend holding a colour up", () => {
    const a = rack("A01", ALARM.hot.roles(false)), b = rack("B01", {}, 6), c = rack("C01", {}, 10), plain = rack("P01", {}, 14);
    const items = [a, b, c, plain];
    // `plain` is of a kind drawn as with nothing on: no colour of it is known.
    const colored = new Map<string, ItemPaint>([[a.key, OWNER], [b.key, POWER], [c.key, UNSET]]);
    const alphas = (tier: LodTier, litEntry?: string, effect?: PaintInput["effect"]) => {
        const { drawn } = frame(items, tier, { colored, ...(litEntry === undefined ? {} : { litEntry }), ...(effect === undefined ? {} : { effect }) });
        const at = (d: Drawn, x: number) => d.arcs.some((arc) => arc.x === x) || d.pills.some((pill) => x > pill.x && x < pill.x + pill.w);
        return items.map((item) => [...new Set(drawn.filter((d) => at(d, item.x * PPU)).map((d) => d.alpha))]);
    };

    it("leaves its own items as they are and dims every other, a dot and a pin alike; an item nothing colours stands", () => {
        for (const tier of ["dot", "label"] as const) {
            expect(alphas(tier), tier).toEqual([[1], [1], [1], [1]]);
            expect(alphas(tier, "harbour"), tier).toEqual([[1], [LEGEND_DIM], [LEGEND_DIM], [1]]);
        }
    });

    it("is taken of an item's own strength", () => {
        const faded = { excluded: new Set([b.key]), excludedOpacity: 0.5, excludedDesaturate: false, matches: new Set<string>(), emphasis: undefined, pulsePhase: 0, frame: undefined };
        expect(alphas("dot", "harbour", faded)[1]).toEqual([0.5 * LEGEND_DIM]);
        // Drained, it draws and fades as ever.
        expect(alphas("dot", "harbour", { ...faded, excludedDesaturate: true })[1]).toEqual([0.5]);
    });
});

describe("one of Others", () => {
    it("is told of while a marker of it is painted: not a card, which says so itself, and none drained as context", () => {
        const a = rack("A01"), b = rack("B01", {}, 6), items = [a, b];
        const colored = new Map([[a.key, OWNER], [b.key, OTHER]]);
        const tiers = (tier: LodTier) => new Map(items.map((item) => [item.key, tier]));
        expect([paintsOthers(items, tiers("dot"), colored), paintsOthers(items, tiers("label"), colored), paintsOthers(items, tiers("card"), colored), paintsOthers([a], tiers("dot"), colored)])
            .toEqual([true, true, false, false]);
        const drained = (excludedDesaturate: boolean) => paintsOthers(items, tiers("dot"), colored, { excluded: new Set([b.key]), excludedDesaturate });
        expect([drained(true), drained(false)]).toEqual([false, true]);
    });
});

describe("with nothing on", () => {
    it("every form draws, to the stroke, what a frame told of no colours draws, and the legend dims nothing", () => {
        const items = ALARMS.flatMap(({ roles }, i) => [rack(`R${i}`, { ...roles(false), footprint: some(variant("circle", { radius: 1 })) }, 3 * i + 2), rack(`T${i}`, roles(true), 3 * i + 2, 8)]);
        for (const tier of ["dot", "label", "card"] as const) {
            const bare = frame(items, tier);
            expect(frame(items, tier, { litEntry: "harbour" }).drawn).toEqual(bare.drawn);
            expect(frame(items, tier, { colored: new Map() }).drawn).toEqual(bare.drawn);
        }
    });
});
