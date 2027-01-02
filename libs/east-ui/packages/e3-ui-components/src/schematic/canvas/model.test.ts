/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * Pure derived-model tests (#183 WS3/WS5): the navigator tree's
 * containment nesting + item hosting rules, the symmetric
 * neighbour-fit declutter that drives semantic zoom, the swatch a colour puts
 * on a card counted in it (east-workspace#2172), which cards have room for
 * their source's tag (east-workspace#2079), and the box the narrowing's matches
 * span (#1392).
 */

import { describe, test, expect } from "vitest";
import { defaultValue, variant, some, none } from "@elaraai/east";
import { SchematicDrawnItemType, SchematicDrawnLinkType, SchematicDrawnZoneType, type DrawnItem, type DrawnZone } from "./drawn";
import {
    CARD_SWATCH_PX, PIN_DOT_W, PIN_GAP, PIN_PAD_X, SCHEMATIC_CARD_MAX_PX, buildCenterTree, buildNavTree, cardContentWidth, cardWhole, declutterTiers, matchesExtent, taggedCards,
    tierSize,
} from "./model";

type ItemValue = DrawnItem;
type ZoneValue = DrawnZone;

/** An item at (x, y): the drawn item type's default value, keyed and placed. */
function item(key: string, x: number, y: number, label = key): ItemValue {
    return { ...defaultValue<typeof SchematicDrawnItemType>(SchematicDrawnItemType), key, x, y, label };
}

/** A zone over a rect: the drawn zone type's default value, keyed, placed and patterned. */
function zone(key: string, x: number, y: number, width: number, height: number, pattern: "outline" | "hatch" = "outline"): ZoneValue {
    return {
        ...defaultValue<typeof SchematicDrawnZoneType>(SchematicDrawnZoneType),
        key, label: key, x, y, width, height,
        pattern: pattern === "hatch"
            ? variant("hatch", { tone: none, spacing: none, angle: none })
            : variant("outline", { tone: none }),
    };
}

describe("buildNavTree", () => {
    test("nests zones by smallest containing rect and hosts items in their smallest outline zone", () => {
        const hall = zone("hall", 0, 0, 20, 10);
        const cage = zone("cage", 1, 1, 5, 4);
        const rack = item("R1", 2, 2);         // inside cage (and hall) → cage wins
        const pdu = item("P1", 15, 5);         // inside hall only
        const generator = item("G1", 30, 30);  // outside every zone → floor
        const { roots, floor, zoneOf, parentOf } = buildNavTree([hall, cage], [rack, pdu, generator]);
        expect(roots.map(r => r.zone.key)).toEqual(["hall"]);
        expect(roots[0]!.children.map(c => c.zone.key)).toEqual(["cage"]);
        expect(parentOf.get("cage")).toBe("hall");
        expect(zoneOf.get("R1")).toBe("cage");
        expect(zoneOf.get("P1")).toBe("hall");
        expect(floor.map(f => f.key)).toEqual(["G1"]);
    });

    test("hatch zones are annotations — they never host items and never parent", () => {
        const aisle = zone("aisle", 0, 0, 20, 10, "hatch");
        const inside = item("R1", 5, 5);
        const { roots, floor, zoneOf } = buildNavTree([aisle], [inside]);
        expect(roots.map(r => r.zone.key)).toEqual(["aisle"]);  // still listed…
        expect(zoneOf.has("R1")).toBe(false);                    // …but hosts nothing
        expect(floor.map(f => f.key)).toEqual(["R1"]);
    });
});

describe("declutterTiers", () => {
    test("dot band ⇒ every item is a dot (no neighbour work)", () => {
        const items = [item("A", 1, 1), item("B", 1.1, 1)];
        const tiers = declutterTiers(items, buildCenterTree(items), "dot", 8, new Set());
        expect([...tiers.values()]).toEqual(["dot", "dot"]);
    });

    test("isolated items keep the band's richest form; a dense pair degrades together", () => {
        const isolated = item("LONE", 50, 50);
        const a = item("A", 1, 1), b = item("B", 1.2, 1);   // ~0.2 world units apart
        const items = [a, b, isolated];
        const tiers = declutterTiers(items, buildCenterTree(items), "card", 30, new Set());
        expect(tiers.get("LONE")).toBe("card");
        // At 30 ppu two cards ~6 px apart can never both fit — neither keeps a card.
        expect(tiers.get("A")).not.toBe("card");
        expect(tiers.get("B")).not.toBe("card");
    });

    test("a selected item never demotes below the band's richest form", () => {
        const a = item("A", 1, 1), b = item("B", 1.2, 1);
        const items = [a, b];
        const tiers = declutterTiers(items, buildCenterTree(items), "card", 30, new Set(["A"]));
        expect(tiers.get("A")).toBe("card");
    });

    /** Two rows of racks: a dense one, 0.7 apart, and a sparse one, 6 apart — as a floor's are. */
    const floor = [
        ...Array.from({ length: 12 }, (_, i) => item(`D${String(i).padStart(2, "0")}`, i * 0.7, 0, `R1000${String(i).padStart(2, "0")}`)),
        ...Array.from({ length: 6 }, (_, i) => item(`S${i}`, i * 6, 10, `R2000${i}`)),
    ];

    test("what an item draws as follows where the items stand: never the order they come in, nor which of them the viewport holds (#1393)", () => {
        const tree = buildCenterTree(floor);
        for (const [band, ppu] of [["label", 20], ["label", 60], ["card", 120]] as const) {
            const all = declutterTiers(floor, tree, band, ppu, new Set());
            // Shuffled, the same.
            const shuffled = [...floor].reverse();
            expect(declutterTiers(shuffled, tree, band, ppu, new Set()), `${band} at ${ppu}`).toEqual(all);
            // The viewport holding only some of them — each decided as when all are held, its neighbours past the viewport counted.
            const view = floor.filter((it) => it.x >= 2 && it.x <= 18);
            const viewed = declutterTiers(view, tree, band, ppu, new Set());
            for (const it of view) expect(viewed.get(it.key), `${it.key}, ${band} at ${ppu}`).toBe(all.get(it.key));
        }
    });

    test("no pin covers another item's mark: a row closer than a pin's words draws its dots, a row spaced wider its pins (#1393)", () => {
        const tree = buildCenterTree(floor);
        // At 20 px a unit the dense row's racks stand 14 px apart: no pin there; the sparse row's, 120 apart, each a pin.
        const near = declutterTiers(floor, tree, "label", 20, new Set());
        expect(floor.filter((it) => it.key.startsWith("D")).map((it) => near.get(it.key))).toEqual(Array(12).fill("dot"));
        expect(floor.filter((it) => it.key.startsWith("S")).map((it) => near.get(it.key))).toEqual(Array(6).fill("label"));
        // At 120 the dense row's racks stand 84 px apart, room for each one's pin before the next one's dot.
        const far = declutterTiers(floor, tree, "label", 120, new Set());
        expect(floor.filter((it) => it.key.startsWith("D")).map((it) => far.get(it.key))).toEqual(Array(12).fill("label"));
    });

    test("a card held to its item's own width draws only once that width holds its words, and then clear of its neighbours (#1393)", () => {
        const rack = (key: string, x: number): ItemValue => ({ ...item(key, x, 0, "R109432"), width: some(0.6), sublabel: some("48U · 12 kW") });
        const row = Array.from({ length: 8 }, (_, i) => rack(`K${i}`, i * 0.7));
        const tree = buildCenterTree(row);
        // The least whole zoom at which 0.6 units hold the card's words.
        const needed = Math.ceil(cardContentWidth(row[0]!) / 0.6);
        expect(cardWhole(row[0]!, needed - 1)).toBe(false);
        expect(cardWhole(row[0]!, needed)).toBe(true);
        // In the card's band but too narrow for its words: a pin, or its dot.
        expect([...declutterTiers(row, tree, "card", needed - 1, new Set()).values()].includes("card")).toBe(false);
        // Wide enough: every rack a card, the 0.1 units between each two wider than the gap a card keeps.
        expect([...declutterTiers(row, tree, "card", needed, new Set()).values()]).toEqual(Array(8).fill("card"));
        // Selected, too narrow for its words: its pin, never a card that cuts its name.
        expect(declutterTiers(row, tree, "card", needed - 1, new Set(["K3"])).get("K3")).toBe("label");
    });
});

describe("a category's swatch on a card (east-workspace#2172)", () => {
    test("is counted in the card's width: one that no longer draws whole with it is a pin, with none it is the card it was", () => {
        const rack = { ...item("K", 0, 0, "Rack R109432"), width: some(1) }, tree = buildCenterTree([rack]), whole = Math.ceil(cardContentWidth(rack));
        const tier = (ppu: number, swatch?: number) => declutterTiers([rack], tree, "card", ppu, new Set(), swatch).get("K");
        expect(cardContentWidth(rack, CARD_SWATCH_PX) - cardContentWidth(rack)).toBe(CARD_SWATCH_PX);
        expect([tier(whole), tier(whole, CARD_SWATCH_PX), tier(whole + CARD_SWATCH_PX, CARD_SWATCH_PX)]).toEqual(["card", "label", "card"]);
    });
});

describe("taggedCards (east-workspace#2079)", () => {
    const every = () => true;
    /** The line each card that draws its tag draws it on, of some items at a zoom. */
    const lines = (items: readonly ItemValue[], ppu: number, loaded: (key: string) => boolean = every, selected: ReadonlySet<string> = new Set()) => {
        const tree = buildCenterTree(items);
        return taggedCards(items, tree, declutterTiers(items, tree, "card", ppu, selected), ppu, selected, loaded);
    };
    /** The cards that draw their tag after their label. */
    const tagged = (...args: Parameters<typeof lines>): string[] => [...lines(...args)].flatMap(([key, line]) => (line === "label" ? [key] : [])).sort();

    test("a card at its item's own width draws its tag once that width holds it after the label, and never a card that draws whole the less", () => {
        const rack: ItemValue = { ...item("K", 0, 0, "R109432"), width: some(1) };
        const whole = Math.ceil(cardContentWidth(rack));
        expect([cardWhole(rack, whole), tagged([rack], whole)]).toEqual([true, []]);
        expect(tagged([rack], whole + 40)).toEqual(["K"]);
        // A wider second line leaves the label's its room: the tag stands from the zoom the card does.
        const two: ItemValue = { ...rack, sublabel: some("48U · 12 kW · 3 phase") };
        expect(tagged([two], Math.ceil(cardContentWidth(two)))).toEqual(["K"]);
    });

    test("a card as wide as its words grows by its tag only where that keeps it clear of the items about it, and all of a row or none", () => {
        const row = (apart: number) => Array.from({ length: 5 }, (_, i) => item(`K${i}`, i * apart, 0, "R109432"));
        // Room for the cards and not their tags; room for both.
        const close = row(1);
        expect([...declutterTiers(close, buildCenterTree(close), "card", 100, new Set()).values()]).toEqual(Array(5).fill("card"));
        expect(tagged(close, 100)).toEqual([]);
        expect(tagged(row(2), 100)).toEqual(["K0", "K1", "K2", "K3", "K4"]);
        // Selected, it takes its richest form whatever it covers, as its card does.
        expect(tagged(close, 100, every, new Set(["K2"]))).toEqual(["K2"]);
    });

    test("only a loaded item's card has one: never a pin, a dot, nor a card whose label fills the widest a card draws", () => {
        const far = [item("A", 0, 0), item("B", 50, 0)];
        expect(tagged(far, 100, (key) => key === "A")).toEqual(["A"]);
        const tree = buildCenterTree(far);
        expect([...taggedCards(far, tree, declutterTiers(far, tree, "label", 30, new Set()), 30, new Set(), every)]).toEqual([]);
        expect([...lines([item("L", 0, 0, "A".repeat(40))], 100)]).toEqual([]);
    });

    test("a card whose label leaves it no room draws it at the end of its second line, where that has room; else none", () => {
        /** A rack 152 px wide at 100 px a unit, as the sources' example draws one. */
        const rack = (label: string, sublabel: string | undefined): ItemValue =>
            ({ ...item("K", 0, 0, label), width: some(1.52), icon: some("server"), sublabel: sublabel === undefined ? none : some(sublabel) });
        const at = (it: ItemValue) => lines([it], 100).get("K");
        expect(at(rack("A01", "42U · 8 kW"))).toBe("label");
        expect(at(rack("Core switch rack", "48U · 12 kW"))).toBe("sublabel");
        expect(at(rack("Core switch rack", "48U · 12 kW · 3 ph"))).toBeUndefined();
        expect(at(rack("Core switch rack", undefined))).toBeUndefined();
    });

    test("a card as wide as its words never grows for a tag on its second line: it draws one there only where the widest tag fits", () => {
        const row = (sublabel: string) => Array.from({ length: 3 }, (_, i): ItemValue => ({ ...item(`K${i}`, i * 1.7, 0, "Core switch rack"), icon: some("server"), sublabel: some(sublabel) }));
        // The tag after the label would grow each card onto the next one.
        expect([...lines(row("48U"), 100).values()]).toEqual(Array(3).fill("sublabel"));
        expect([...lines(row("48U · 12 kW"), 100).values()]).toEqual([]);
    });
});

describe("tierSize", () => {
    test("label tier scales with label length; card tier honours an explicit width", () => {
        expect(tierSize(item("X", 0, 0, "AB"), "label", 30).w)
            .toBeLessThan(tierSize(item("Y", 0, 0, "A MUCH LONGER LABEL"), "label", 30).w);
        const wide: ItemValue = { ...item("W", 0, 0), width: some(4) };
        expect(tierSize(wide, "card", 30).w).toBe(120);   // 4 world units × 30 ppu
    });

    test("a pin or a card is no wider than the widest card, however long its words; a card at its item's own width is that width (#1393)", () => {
        const long = "A".repeat(80);
        expect(tierSize(item("L", 0, 0, long), "label", 30).w).toBe(SCHEMATIC_CARD_MAX_PX);
        expect(tierSize(item("L", 0, 0, long), "card", 30).w).toBe(SCHEMATIC_CARD_MAX_PX);
        expect(tierSize({ ...item("S", 0, 0), sublabel: some("B".repeat(80)) }, "card", 30).w).toBe(SCHEMATIC_CARD_MAX_PX);
        // Short words keep their own width: the pin's padding, its dot and the gap after it about them.
        expect(tierSize(item("X", 0, 0, "AB"), "label", 30).w).toBeCloseTo(2 * 6.6 + 2 * PIN_PAD_X + PIN_DOT_W + PIN_GAP);
        // 10 world units × 30 ppu: wider than the widest card, and drawn so.
        expect(tierSize({ ...item("W", 0, 0, long), width: some(10) }, "card", 30).w).toBe(300);
    });
});

describe("matchesExtent (#1392)", () => {
    const a = item("A", 2, 2);
    const b: ItemValue = { ...item("B", 10, 4), footprint: some(variant("circle", { radius: 3 })) };
    const c = item("C", 40, 40);
    const cage = zone("cage", 20, 0, 4, 4);
    const run = (key: string, from: string, to: string, via: { x: number; y: number }[] = []) => ({
        ...defaultValue<typeof SchematicDrawnLinkType>(SchematicDrawnLinkType), key, from, to, via,
    });
    const drawn = { items: [a, b, c], zones: [cage], links: [run("u1", "A", "B", [{ x: 6, y: 9 }]), run("u9", "A", "GONE")], nets: [] };
    const centers = new Map([a, b, c].map((i) => [i.key, { x: i.x, y: i.y }] as const));
    const reach = () => ({ w: 1, h: 0.5 });

    test("spans each matched item's centre grown by its reach and its footprint about it, and counts them", () => {
        expect(matchesExtent(drawn, new Set(["A", "B"]), new Set(), centers, reach)).toEqual({ box: { minX: 1, minY: 1, maxX: 13, maxY: 7 }, count: 2 });
    });

    test("a matched zone spans its box, and a matched link its ends and its bends — but only while both its ends are drawn", () => {
        expect(matchesExtent(drawn, new Set(["cage"]), new Set(), centers, reach)).toEqual({ box: { minX: 20, minY: 0, maxX: 24, maxY: 4 }, count: 1 });
        expect(matchesExtent(drawn, new Set(["u1"]), new Set(), centers, reach)).toEqual({ box: { minX: 2, minY: 2, maxX: 10, maxY: 9 }, count: 1 });
        expect(matchesExtent(drawn, new Set(["u9"]), new Set(), centers, reach)).toBeUndefined();
    });

    test("what is unmatched, on a hidden layer or drawn nowhere spans nothing; no match spans no box", () => {
        expect(matchesExtent(drawn, new Set(), new Set(), centers, reach)).toBeUndefined();
        expect(matchesExtent(drawn, new Set(["cage"]), new Set(["cage"]), centers, reach)).toBeUndefined();
        // An item off the working set — its layer hidden — has no centre.
        expect(matchesExtent(drawn, new Set(["A", "C"]), new Set(), new Map([["A", { x: 2, y: 2 }]]), reach)?.count).toBe(1);
    });
});
