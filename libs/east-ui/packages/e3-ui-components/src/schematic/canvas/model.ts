/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Pure derived-model helpers for the Schematic renderer (#183 WS3): the
 * navigator tree (zones nest by containment, items live in their smallest
 * outline host), the semantic-zoom LOD machinery (per-item tier sizing —
 * no card or pin wider than {@link SCHEMATIC_CARD_MAX_PX} — the centre
 * R-tree, and the symmetric neighbour-fit declutter), which cards have room for
 * their source's tag (east-workspace#2079) and the box the narrowing's matches
 * span (#1392). React-free data-in / data-out — unit-tested in `model.test.ts`.
 */

import RBush from "rbush";
import { type DrawnItem as SchematicItemValue, type DrawnZone as SchematicZoneValue, type SchematicDrawn } from "./drawn";

export interface NavZone {
    zone: SchematicZoneValue;
    children: NavZone[];
    items: SchematicItemValue[];
}

/**
 * Labels in natural order — `A2` before `A10`, `Cage 2` before `Cage 10` — as
 * the Index lists zones and items and the steps walk them.
 *
 * @param a - One labelled entity
 * @param b - Another
 * @returns Below zero where `a`'s label comes first, above where `b`'s does, else zero
 */
export function byLabel(a: { readonly label: string }, b: { readonly label: string }): number {
    return a.label.localeCompare(b.label, undefined, { numeric: true });
}

/** Whether a zone's box holds a world point, its edges among it. */
const contains = (outer: SchematicZoneValue, x: number, y: number): boolean =>
    x >= outer.x && x <= outer.x + outer.width && y >= outer.y && y <= outer.y + outer.height;

/**
 * The zones that host items, smallest first: the outline zones — a hatched
 * one is an annotation (an aisle, an exclusion zone), never a container.
 *
 * @param zones - The zones
 * @returns The hosts, by their boxes' areas, smallest first
 */
export function hostZones(zones: readonly SchematicZoneValue[]): SchematicZoneValue[] {
    return [...zones].sort((a, b) => (a.width * a.height) - (b.width * b.height)).filter(z => z.pattern.type === "outline");
}

/**
 * The zone an item at a world point is filed under: the smallest host whose
 * box holds the point — the Index's, and the zone a drop's words say a card
 * lands in (#1390).
 *
 * @param hosts - The hosts, smallest first ({@link hostZones})
 * @param x - The point's world x
 * @param y - The point's world y
 * @returns The zone, or `undefined` for a point no host holds
 */
export function zoneHolding(hosts: readonly SchematicZoneValue[], x: number, y: number): SchematicZoneValue | undefined {
    return hosts.find(z => contains(z, x, y));
}

/** Nest zones by smallest-containing-rect and place items into their
 * smallest containing zone — the drawing IS the hierarchy. Hatch zones
 * are annotations (aisles, exclusion zones), not containers: they
 * never host items. */
export function buildNavTree(zones: readonly SchematicZoneValue[], items: readonly SchematicItemValue[]): { roots: NavZone[]; floor: SchematicItemValue[]; zoneOf: Map<string, string>; parentOf: Map<string, string> } {
    const nodes = new Map<string, NavZone>();
    const sorted = [...zones].sort((a, b) => (a.width * a.height) - (b.width * b.height));
    for (const zone of zones) nodes.set(zone.key, { zone, children: [], items: [] });

    const roots: NavZone[] = [];
    const parentOf = new Map<string, string>();
    for (const zone of zones) {
        const parent = sorted.find(p => p.key !== zone.key
            && p.width * p.height > zone.width * zone.height
            && contains(p, zone.x + zone.width / 2, zone.y + zone.height / 2));
        if (parent !== undefined) {
            nodes.get(parent.key)!.children.push(nodes.get(zone.key)!);
            parentOf.set(zone.key, parent.key);
        } else roots.push(nodes.get(zone.key)!);
    }
    const hosts = hostZones(zones);
    const floor: SchematicItemValue[] = [];
    const zoneOf = new Map<string, string>();
    for (const item of items) {
        const host = zoneHolding(hosts, item.x, item.y);
        if (host !== undefined) {
            nodes.get(host.key)!.items.push(item);
            zoneOf.set(item.key, host.key);
        } else floor.push(item);
    }
    return { roots, floor, zoneOf, parentOf };
}

export type LodTier = "card" | "label" | "dot";

/**
 * The widest an item's card or labelled pin draws, in screen px, whatever its
 * words (#1393): a longer label, sublabel or figure ends in an ellipsis. A card
 * drawn at its item's own width — its `width` role, a box in the world — is
 * held to that instead. Past the viewport a card reaches no more than half of
 * it, which is what a kind read by area pads its window by (`area.ts`).
 */
export const SCHEMATIC_CARD_MAX_PX = 200;

/** The most a loaded item's source tag takes of its card, in screen px (east-workspace#2079). */
export const SCHEMATIC_TAG_MAX_PX = 72;
/** The least a tag is drawn at, its first letters and an ellipsis (the `sourceTag` recipe's), and the gap before it, in screen px. */
const TAG_LEAST_PX = 28, TAG_GAP_PX = 4;
/** A letter's width on a card's second line, its spacing among it, in screen px: what a tag after it is reckoned past. */
const SUBLABEL_CHAR_PX = 6.8;

/** A labelled pin's parts, in screen px (#1393): its inline padding, its dot's width, the gap after the dot, and its height. */
export const PIN_PAD_X = 6, PIN_DOT_W = 7, PIN_GAP = 4, PIN_H = 16;

/** How far a labelled pin starts before its item's point, in screen px: its dot stands on the point, the words after it (#1393). */
export const PIN_LEAD_PX = PIN_PAD_X + PIN_DOT_W / 2;

/** A dot's radius as the declutter keeps clear of it, in screen px: the painter's dot (5) and its rule. */
const DOT_CLEAR_PX = 6;

/** The room kept between two items' marks, in screen px. */
const MARK_GAP_PX = 6;

/** How far short of its words a card may fall and still draw whole, in screen px: the float error of a zoom worked out to draw it whole. */
const WHOLE_SLACK_PX = 1e-6;

/**
 * What a colour's swatch takes of a card's head while Colour by colours the items by a category (east-workspace#2172), in
 * screen px: its 9, and the 8 before the label. Every card is reckoned with it, one with no value too, so a uniform row
 * of them draws as one.
 */
export const CARD_SWATCH_PX = 17;

/** The width a card's head takes for its words, in screen px: its label, its icon, its swatch and its dot beside it, and the card's padding. */
function headWidth(item: SchematicItemValue, swatch: number): number {
    return item.label.length * 6.6 + swatch + (item.icon.type === "some" ? 16 : 0) + (item.status.type === "some" ? 13 : 0) + 20;
}

/**
 * The width a card takes for its words, in screen px (#1393): its label with
 * its icon and its dot beside it, or its sublabel, whichever is wider — no
 * narrower than a card's least and no wider than
 * {@link SCHEMATIC_CARD_MAX_PX}.
 *
 * @param item - The item
 * @param swatch - What its colour's swatch takes of its head ({@link CARD_SWATCH_PX}); none by default
 * @returns Its card's width for its words
 */
export function cardContentWidth(item: SchematicItemValue, swatch = 0): number {
    const sublabel = item.sublabel.type === "some" ? item.sublabel.value : undefined;
    return Math.min(SCHEMATIC_CARD_MAX_PX, Math.max(
        88,
        headWidth(item, swatch),
        (sublabel?.length ?? 0) * 5.4 + 20,
    ));
}

/**
 * Whether an item's card draws whole at a zoom (#1393): a card held to its
 * item's own width — a box in the world — draws whole once that width holds
 * its words; any other card is as wide as its words. A zoom worked out to draw
 * it whole — the zoom's limit, a fly to it — draws it whole, its float error
 * among it.
 *
 * @param item - The item
 * @param ppu - The zoom, in px per world unit
 * @param swatch - What its colour's swatch takes of its head; none by default
 * @returns Whether its card draws whole
 */
export function cardWhole(item: SchematicItemValue, ppu: number, swatch = 0): boolean {
    return item.width.type !== "some" || item.width.value * ppu + WHOLE_SLACK_PX >= cardContentWidth(item, swatch);
}

/** Screen-px footprint of an item rendered at `tier` — a card or a labelled pin, no wider than
 * {@link SCHEMATIC_CARD_MAX_PX}, but a card at its item's own width. A card is centred on its item; a pin's dot stands
 * on it, its words after ({@link PIN_LEAD_PX}). `swatch` is what its colour's takes of a card's head, none by default.
 * Translation-invariant, so collisions depend on ppu alone. */
export function tierSize(item: SchematicItemValue, tier: LodTier, ppu: number, swatch = 0): { w: number; h: number } {
    if (tier === "label") return { w: Math.min(SCHEMATIC_CARD_MAX_PX, item.label.length * 6.6 + 2 * PIN_PAD_X + PIN_DOT_W + PIN_GAP), h: PIN_H };
    const sublabel = item.sublabel.type === "some" ? item.sublabel.value : undefined;
    const w = item.width.type === "some" ? item.width.value * ppu : cardContentWidth(item, swatch);
    const h = 24
        + (sublabel !== undefined ? 13 : 0)
        + (item.meter.type === "some" ? 8 : 0)
        + (item.metric.type === "some" ? 15 : 0);
    return { w, h };
}

/** An item by its centre in the world: what the declutter searches an item's neighbours in. */
export type CenterBox = { minX: number; minY: number; maxX: number; maxY: number; item: SchematicItemValue };

/** World-coordinate R-tree over item centres — built over every item drawn, so an item's neighbours past the viewport
 * count too; zooming only changes the (1/ppu-scaled) query boxes. */
export function buildCenterTree(items: readonly SchematicItemValue[]): RBush<CenterBox> {
    const tree = new RBush<CenterBox>();
    tree.load(items.map(item => ({ minX: item.x, minY: item.y, maxX: item.x, maxY: item.y, item })));
    return tree;
}

/** A box in screen px about an item's point: how far it reaches each way. */
interface Reach { readonly left: number; readonly right: number; readonly up: number; readonly down: number }

/** Whether two items' boxes, each about its own point, overlap with `gap` between them. */
function boxesMeet(a: SchematicItemValue, ra: Reach, b: SchematicItemValue, rb: Reach, ppu: number, gap: number): boolean {
    const ax = a.x * ppu, ay = a.y * ppu, bx = b.x * ppu, by = b.y * ppu;
    return ax - ra.left < bx + rb.right + gap && bx - rb.left < ax + ra.right + gap
        && ay - ra.up < by + rb.down + gap && by - rb.up < ay + ra.down + gap;
}

/** The forms the items may take at a zoom, each decided from where every item drawn stands. */
interface Forms {
    /** Whether the zoom's band and its own width let an item draw as a card, whatever stands about it. */
    readonly mayCard: (item: SchematicItemValue) => boolean;
    /** Whether an item draws as a card: clear of every other item's dot, and of every other card that could draw. */
    readonly isCard: (item: SchematicItemValue) => boolean;
    /** Whether an item that draws as no card draws as a pin: clear of every other item's mark, and of every other pin that could draw. */
    readonly isPin: (item: SchematicItemValue) => boolean;
    /** Whether a card so wide, about an item, is clear of every other item's mark, a card of one as wide as `widthOf` says. */
    readonly clearAt: (item: SchematicItemValue, width: number, widthOf: (item: SchematicItemValue) => number) => boolean;
}

/** The forms the items may take at a zoom (see {@link Forms}): what the declutter and the tags' room both read. */
function formsAt(tree: RBush<CenterBox>, baseLod: LodTier, ppu: number, swatch: number): Forms {
    // How far any card or pin reaches, in world units: what an item's neighbours are searched within.
    let widest = SCHEMATIC_CARD_MAX_PX, tallest = PIN_H;
    for (const { item } of tree.all()) {
        const card = tierSize(item, "card", ppu, swatch);
        widest = Math.max(widest, card.w);
        tallest = Math.max(tallest, card.h);
    }
    const dotReach: Reach = { left: DOT_CLEAR_PX, right: DOT_CLEAR_PX, up: DOT_CLEAR_PX, down: DOT_CLEAR_PX };
    const cardReach = (item: SchematicItemValue, width?: number): Reach => {
        const { w, h } = tierSize(item, "card", ppu, swatch);
        const half = (width ?? w) / 2;
        return { left: half, right: half, up: h / 2, down: h / 2 };
    };
    const pinReach = (item: SchematicItemValue): Reach => {
        const { w, h } = tierSize(item, "label", ppu);
        return { left: PIN_LEAD_PX, right: w - PIN_LEAD_PX, up: h / 2, down: h / 2 };
    };
    const near = (item: SchematicItemValue, across = widest): SchematicItemValue[] => {
        const rx = (across + MARK_GAP_PX + DOT_CLEAR_PX) / ppu, ry = (tallest + MARK_GAP_PX + DOT_CLEAR_PX) / ppu;
        return tree.search({ minX: item.x - rx, minY: item.y - ry, maxX: item.x + rx, maxY: item.y + ry })
            .map((hit) => hit.item).filter((other) => other.key !== item.key);
    };
    const mayCard = (item: SchematicItemValue): boolean => baseLod === "card" && cardWhole(item, ppu, swatch);
    const cards = new Map<string, boolean>();
    const isCard = (item: SchematicItemValue): boolean => {
        const known = cards.get(item.key);
        if (known !== undefined) return known;
        let card = mayCard(item);
        if (card) {
            const reach = cardReach(item);
            for (const other of near(item)) {
                if (boxesMeet(item, reach, other, dotReach, ppu, MARK_GAP_PX) || (mayCard(other) && boxesMeet(item, reach, other, cardReach(other), ppu, MARK_GAP_PX))) {
                    card = false;
                    break;
                }
            }
        }
        cards.set(item.key, card);
        return card;
    };
    const isPin = (item: SchematicItemValue): boolean => {
        const reach = pinReach(item);
        for (const other of near(item)) {
            const card = isCard(other);
            if (boxesMeet(item, reach, other, card ? cardReach(other) : dotReach, ppu, MARK_GAP_PX)) return false;
            if (!card && boxesMeet(item, reach, other, pinReach(other), ppu, MARK_GAP_PX)) return false;
        }
        return true;
    };
    const clearAt = (item: SchematicItemValue, width: number, widthOf: (item: SchematicItemValue) => number): boolean => {
        const reach = cardReach(item, width);
        // A pin's words reach their whole width to its right, past half a card's.
        return near(item, 1.5 * widest).every((other) => {
            const mark = isCard(other) ? cardReach(other, widthOf(other)) : isPin(other) ? pinReach(other) : dotReach;
            return !boxesMeet(item, reach, other, mark, ppu, MARK_GAP_PX);
        });
    };
    return { mayCard, isCard, isPin, clearAt };
}

/**
 * Each visible item's tier at the zoom (#1393): a card, a labelled pin or a
 * dot. The zoom's band picks the richest form an item may take, and it takes
 * it only where it draws whole and clear of the items about it — decided from
 * where every item drawn stands, never from the order they come in nor which
 * of them the viewport holds, so a pan never changes what an item draws as,
 * and a uniformly dense row draws as one block rather than checkerboarding:
 *
 * - **a card** where the band is the card's and it draws whole
 *   ({@link cardWhole}), clear of every other item's dot and of every other
 *   card that could draw;
 * - **else a pin** where the band reaches the pin's, clear of every other
 *   item's mark — the card it draws as, or its dot — and of every other pin
 *   that could draw: no pin covers another item's status;
 * - **else a dot.**
 *
 * A selected item is an explicit pointer: it takes the richest form the band
 * gives that draws whole, whatever it covers.
 *
 * @param items - The items to decide: the viewport's
 * @param tree - Every item drawn, by its centre ({@link buildCenterTree}): what an item keeps clear of
 * @param baseLod - The zoom's band
 * @param ppu - The zoom, in px per world unit
 * @param selected - What is selected, by id
 * @param swatch - What a colour's swatch takes of a card's head ({@link CARD_SWATCH_PX}); none by default
 * @returns Each item's tier, by its id
 */
export function declutterTiers(
    items: readonly SchematicItemValue[], tree: RBush<CenterBox>, baseLod: LodTier, ppu: number, selected: ReadonlySet<string>, swatch = 0,
): Map<string, LodTier> {
    const tiers = new Map<string, LodTier>();
    if (baseLod === "dot" || !(ppu > 0)) {
        for (const item of items) tiers.set(item.key, "dot");
        return tiers;
    }
    const { mayCard, isCard, isPin } = formsAt(tree, baseLod, ppu, swatch);
    for (const item of items) {
        if (selected.has(item.key)) tiers.set(item.key, mayCard(item) ? "card" : "label");
        else tiers.set(item.key, isCard(item) ? "card" : isPin(item) ? "label" : "dot");
    }
    return tiers;
}

/**
 * The width a card draws at with its source's tag after its label
 * (east-workspace#2079), in screen px: at its item's own width, that; any other
 * grows by its tag, no wider than {@link SCHEMATIC_CARD_MAX_PX}.
 *
 * @param item - The item
 * @param ppu - The zoom, in px per world unit
 * @param swatch - What its colour's swatch takes of its head
 * @returns The width; `undefined` where the card holds no tag beside its label
 */
function taggedWidth(item: SchematicItemValue, ppu: number, swatch: number): number | undefined {
    const { w } = tierSize(item, "card", ppu, swatch);
    const boxed = item.width.type === "some";
    const label = headWidth(item, swatch) + TAG_GAP_PX;
    if (label + TAG_LEAST_PX > (boxed ? w + WHOLE_SLACK_PX : SCHEMATIC_CARD_MAX_PX)) return undefined;
    return boxed ? w : Math.min(SCHEMATIC_CARD_MAX_PX, Math.max(w, label + SCHEMATIC_TAG_MAX_PX));
}

/**
 * Whether a card has room for its source's tag at the end of its second line,
 * the card no wider for it (east-workspace#2079): one at its item's own width,
 * for the least a tag is drawn at; any other, whose width its words set, for
 * the widest.
 *
 * @param item - The item
 * @param ppu - The zoom, in px per world unit
 * @param swatch - What its colour's swatch takes of its head
 * @returns Whether its second line holds the tag; never without one
 */
function sublabelHoldsTag(item: SchematicItemValue, ppu: number, swatch: number): boolean {
    if (item.sublabel.type === "none") return false;
    const left = tierSize(item, "card", ppu, swatch).w - item.sublabel.value.length * SUBLABEL_CHAR_PX - 20 - TAG_GAP_PX;
    return left >= (item.width.type === "some" ? TAG_LEAST_PX : SCHEMATIC_TAG_MAX_PX);
}

/** The line of a card its source's tag stands on: after its label, or at the end of its second line. */
export type SchematicTagLine = "label" | "sublabel";

/**
 * The cards that draw their source's tag (east-workspace#2079), and on which
 * line. After its label: each loaded item's drawn as a card that holds the tag
 * beside its label, the label whole, and — grown by it, a card as wide as its
 * words — still stands clear of every other item's mark, by the declutter's own
 * rule ({@link declutterTiers}). Else at the end of its second line, where that
 * has room for it as the card stands; else none. A tag so never changes what an
 * item draws as, nor covers another; and it is decided from where the items
 * stand, so a pan never changes it, and a row of loaded items evenly close
 * draws its tags alike. A selected card, which draws whatever it covers, draws
 * its tag so too.
 *
 * @param items - The items to decide: the viewport's
 * @param tree - Every item drawn, by its centre ({@link buildCenterTree})
 * @param tiers - What each draws as ({@link declutterTiers})
 * @param ppu - The zoom, in px per world unit
 * @param selected - What is selected, by id
 * @param loaded - Whether a load wrote an item's row, by the item's id
 * @param swatch - What a colour's swatch takes of a card's head ({@link CARD_SWATCH_PX}); none by default
 * @returns The line each card that draws its tag draws it on, by its item's id
 */
export function taggedCards(
    items: readonly SchematicItemValue[], tree: RBush<CenterBox>, tiers: ReadonlyMap<string, LodTier>, ppu: number, selected: ReadonlySet<string>,
    loaded: (key: string) => boolean, swatch = 0,
): ReadonlyMap<string, SchematicTagLine> {
    const tagged = new Map<string, SchematicTagLine>();
    let forms: Forms | undefined;
    const widthOf = (item: SchematicItemValue): number => (loaded(item.key) ? taggedWidth(item, ppu, swatch) : undefined) ?? tierSize(item, "card", ppu, swatch).w;
    const besideLabel = (item: SchematicItemValue): boolean => {
        const width = taggedWidth(item, ppu, swatch);
        if (width === undefined) return false;
        // One no wider for its tag covers nothing it did not.
        if (width <= tierSize(item, "card", ppu, swatch).w || selected.has(item.key)) return true;
        forms ??= formsAt(tree, "card", ppu, swatch);
        return forms.clearAt(item, width, widthOf);
    };
    for (const item of items) {
        if (tiers.get(item.key) !== "card" || !loaded(item.key)) continue;
        if (besideLabel(item)) tagged.set(item.key, "label");
        else if (sublabelHoldsTag(item, ppu, swatch)) tagged.set(item.key, "sublabel");
    }
    return tagged;
}

/** A world box: its least and its greatest corner. */
export interface WorldBox { minX: number; minY: number; maxX: number; maxY: number }

/**
 * The world box the narrowing's matches span (#1392, §10.3): each matched
 * item drawn — by its centre grown by `reach`, and by its footprint about it
 * (D22) — each matched zone's box and its shape about the box's centre, and
 * each matched link's or net's members drawn and its bends. What the frame
 * boxes, and what fit flies to.
 *
 * @param drawn - What the canvas draws: its items where a Move's preview has them, a hidden layer's left out
 * @param matches - The matches, by id
 * @param hidden - What a hidden layer holds, by id: never drawn, so spanning nothing
 * @param centers - Each item drawn's centre, by id
 * @param reach - An item's half-extent about its centre, in world units
 * @returns The box, and how many matches it spans; `undefined` while none is drawn
 */
export function matchesExtent(
    drawn: SchematicDrawn, matches: ReadonlySet<string>, hidden: ReadonlySet<string>, centers: ReadonlyMap<string, { x: number; y: number }>,
    reach: (item: SchematicItemValue) => { readonly w: number; readonly h: number },
): { box: WorldBox; count: number } | undefined {
    if (matches.size === 0) return undefined;
    const box: WorldBox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    const take = (x: number, y: number) => {
        box.minX = Math.min(box.minX, x); box.minY = Math.min(box.minY, y);
        box.maxX = Math.max(box.maxX, x); box.maxY = Math.max(box.maxY, y);
    };
    /** A shape about an anchor: a circle's radius every way, a polygon's or a polyline's vertices. */
    const shape = (anchor: { x: number; y: number }, geometry: SchematicItemValue["footprint"]) => {
        if (geometry.type !== "some") return;
        const g = geometry.value;
        if (g.type === "circle") {
            take(anchor.x - g.value.radius, anchor.y - g.value.radius);
            take(anchor.x + g.value.radius, anchor.y + g.value.radius);
        } else if (g.type !== "rect") {
            for (const v of g.value.vertices) take(anchor.x + v.x, anchor.y + v.y);
        }
    };
    let count = 0;
    for (const item of drawn.items) {
        const c = matches.has(item.key) ? centers.get(item.key) : undefined;
        if (c === undefined) continue;
        count++;
        const r = reach(item);
        take(c.x - r.w, c.y - r.h);
        take(c.x + r.w, c.y + r.h);
        shape(c, item.footprint);
    }
    for (const zone of drawn.zones) {
        if (!matches.has(zone.key) || hidden.has(zone.key)) continue;
        count++;
        take(zone.x, zone.y);
        take(zone.x + zone.width, zone.y + zone.height);
        shape({ x: zone.x + zone.width / 2, y: zone.y + zone.height / 2 }, zone.geometry);
    }
    // A link or a net spans its members drawn and its bends: one drawn nowhere spans nothing.
    const edge = (key: string, members: readonly string[], via: readonly { x: number; y: number }[], whole: boolean) => {
        if (!matches.has(key) || hidden.has(key)) return;
        const at = members.flatMap((member) => { const c = centers.get(member); return c === undefined ? [] : [c]; });
        if (at.length === 0 || (whole && at.length < members.length)) return;
        count++;
        for (const p of [...at, ...via]) take(p.x, p.y);
    };
    for (const link of drawn.links) edge(link.key, [link.from, link.to], link.via, true);
    for (const net of drawn.nets) edge(net.key, [...net.sources, ...net.destinations], net.via, false);
    return count === 0 ? undefined : { box, count };
}
