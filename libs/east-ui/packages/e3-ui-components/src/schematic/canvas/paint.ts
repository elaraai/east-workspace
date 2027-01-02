/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Pure Canvas2D paint layer for the Schematic. Given a 2D context, the East
 * value, a camera, the (already culled / LOD-decided) visible set, and a
 * theme-resolved palette, it draws the **bulk shapes** — zones (rect
 * outline / hatch + circle / polyline / polygon geometry, arcs included), links,
 * item footprints, and the dot / pin LOD markers. Rich item *cards* stay DOM
 * (the React layer draws
 * those at close zoom); this module never touches React, Chakra, or the DOM, so
 * it is unit-testable under any Canvas2D implementation (browser or node-skia).
 *
 * Every colour it draws is a design-system token the theme bridge resolved
 * (`theme.tsx`, #1387): its own marks' roles, and each entity's colour by its
 * id — its colour token, its tone, or its status's, resolved as the cards
 * resolve theirs (D14). Its labels draw in the font the bridge read from the
 * recipe: the design system's mono face, each letter in a cell of its own —
 * the page turns the face's joins off, which a canvas's text need not take, so
 * every text it draws or measures turns them off itself: `textRendering`, and a
 * non-joiner in each pair the face would join (`unjoined`) for Safari, whose
 * canvas has no `textRendering`. A marker whose colour is its status's while
 * its status is unread — its details row read — draws in the placeholders'
 * fill once the builder's reveal says so, and is unseen before (#1398): never a
 * status it has not read. While what it draws stands in for a new narrowing,
 * its words — a labelled pin's and a link's caption — draw in the third ink, as
 * a zone's eyebrow always does; every mark and edge is as it was (the loading
 * design's retained card).
 *
 * While Colour by is on (east-workspace#2172) an item's marks take its colour,
 * and never its tone: its dot, which says warm, hot and tentative by its edge
 * (`dots.ts`), its pin's fill and its footprint; and the legend's entry held up
 * dims every item not its own. A zone, a link, a net, an item drained as
 * context and every ring about a marker draw as ever.
 *
 * Its links and nets draw in the shared links look (#1403), through the shared
 * Canvas2D painter (`shared/links/canvas.ts`) the Plan's and the Allocation's
 * look is drawn by on SVG: each routed between the items it joins — orthogonal
 * or direct, through its bends, two of one pair fanned into lanes, a net as its
 * bus — its ends on the items' edges where they draw at the zoom (a card's
 * side, a labelled pin's edge, a dot's rim), its head where it arrives, a net's
 * on each of its destination legs; cased in the paper, in the muted ink or its
 * style's tone, a caption on its knockout at its route's middle, and the lit
 * and the selected ones in the strong ink, their ends ringed. Its colours and
 * its caption's font are the shared part's (`linkRibbons`), as the bridge
 * reads them. Its routes are pure too, in `routes.ts` (`linkRoutes`,
 * `netRoutes`), and its markers' geometry in `markers.ts` (`markerHitbox`), so
 * the hit-tests and a selected link's handles take the routes and the markers
 * the painter draws.
 *
 * @packageDocumentation
 */

import { match, type option, type ValueTypeOf } from "@elaraai/east";
import { Schematic } from "@elaraai/e3-ui/internal";
import { arrive, paintLinks, traceHead, traceRoute, unjoined, type CanvasLink, type CanvasLinkLook } from "../../shared/links/canvas.js";
import { placeCaptions, type RibbonCaption } from "../../shared/links/captions.js";
import { LINK_CAPTION_DROP, LINK_CORNER } from "../../shared/links/look.js";
import type { SchematicDensity } from "../area.js";
import { type Bbox, bboxOverlaps, pointsBbox, viewportWorldBbox } from "./camera";
import {
    DOT_COLOR, DOT_INSIDE, DOT_PAPER, DOT_RING, batchDot, coloredDot, coloredPinDot, dotReach, lastDrawn, paintDot, paintDots, type DotBatch, type DotInks, type DotPart,
} from "./dots";
import { statusUnread, type DrawnItem, type DrawnLink, type DrawnNet, type DrawnZone, type SchematicDrawn } from "./drawn";
import { litAlpha, type ItemPaint } from "./item-paints";
import { MARKER_DOT_RADIUS, markerHitbox } from "./markers";
import { PIN_DOT_W, PIN_GAP, PIN_PAD_X } from "./model";
import {
    edgeWeight, leaveShape, linkRoutes, meetShape, netBox, netRoutes, orthogonalize, parallelLanes, routeEnv, type EdgeGeometry, type EdgeRun,
} from "./routes";

/** An Option's value, or `undefined` — East's `match`, as east-ui-components'
 *  `getSomeorUndefined` reads one, without loading that package's renderers:
 *  this module stays free of React, Chakra and the DOM (#1384). */
const getSomeorUndefined = <T,>(opt: option<T>): T | undefined => match(opt, { some: (value) => value }, undefined);

type SchematicGeometryValue = ValueTypeOf<typeof Schematic.Types.Geometry>;
type Pt = { x: number; y: number };
/** A screen-space shape vertex carrying its DXF bulge (0 = straight to next). */
type Vert = { x: number; y: number; bulge: number };

/** Per-item LOD tier (mirrors the React layer). */
export type LodTier = "card" | "label" | "dot";

/** An `[r, g, b]` triple in 0–255. */
export type RGB = [number, number, number];

/**
 * What the paint layer draws with, resolved by the theme bridge
 * (`theme.tsx`) from the design system's tokens through the recipe, once per
 * theme: its own marks' colours, each a role named after its token, and its
 * fonts. The paint layer is colour-system-agnostic and consumes RGB and font
 * strings.
 */
export interface SchematicPalette {
    /** `brandMark`: marks and dots — a match's ring, a connection's flash. */
    brandMark: RGB;
    /** `brand.solid`: the brand's line — a selected zone's and link's edge, a draft, a frame. */
    brandSolid: RGB;
    /** `brandTint`: the brand's area fill — a selected zone's wash. */
    brandTint: RGB;
    /** `fg`: ink — a selected marker's ring, a label. */
    fg: RGB;
    /** `fg.strong`: strong secondary ink. */
    fgStrong: RGB;
    /** `fg.muted`: secondary ink — a metric, an eyebrow, a context mark. */
    fgMuted: RGB;
    /** `fg.subtle`: labels and captions. */
    fgSubtle: RGB;
    /** `fg.faint`: muted marks. */
    fgFaint: RGB;
    /** `bg.surface`: paper — a pill's and a handle's fill, a dot's ring. */
    bgSurface: RGB;
    /** `bg.canvas`: the canvas's paper — an eyebrow's halo. */
    bgCanvas: RGB;
    /** `border.subtle`: a pill's rule. */
    borderSubtle: RGB;
    /** `border.strong`: a pin's rule. */
    borderStrong: RGB;
    /** `status.pos`. */
    statusPos: RGB;
    /** `status.neg`: a refused connection. */
    statusNeg: RGB;
    /** `status.warn`. */
    statusWarn: RGB;
    /** `status.info`. */
    statusInfo: RGB;
    /** `bg.subtle`: the placeholders' fill — a marker whose status is unread (#1398). */
    bgSubtle: RGB;
    /** `heat.1` … `heat.5`, lightest first: a density cell's steps (#1393). */
    heat1: RGB;
    heat2: RGB;
    heat3: RGB;
    heat4: RGB;
    heat5: RGB;
    /** The labels' font — a labelled pin's and a link's pill — in the design system's mono face, as `ctx.font` takes it. */
    labelFont: string;
    /** A zone's eyebrow's font, in the mono face. */
    eyebrowFont: string;
    /**
     * What links and nets draw in (#1403): the colours and the caption's font the page computes for the shared links
     * part's elements (`linkRibbons`), which the Plan's and the Allocation's links draw with too.
     */
    links: SchematicLinkLook;
}

/**
 * What the Schematic's links draw in (#1403): the shared look's colours and caption font, and a link drag's new line
 * and a moved link's `was` line, each with its width — every one the page computes for the shared links part's
 * elements.
 */
export interface SchematicLinkLook extends CanvasLinkLook {
    /** A link drag's new line: Connect's draft. */
    readonly preview: string;
    /** Its width (px). */
    readonly previewWidth: number;
    /** A moved link's line while a retarget drags its end. */
    readonly was: string;
    /** Its width (px). */
    readonly wasWidth: number;
}

/** The pan/zoom transform in CSS pixels: `screen = world × ppu + t`. */
export interface PaintCamera {
    ppu: number;
    tx: number;
    ty: number;
}

/**
 * What the rail's narrowing paints (#1392, §10.3): the rows it leaves out drawn
 * as context, and its matches emphasised and framed. Absent from
 * {@link PaintInput} ⇒ nothing narrows. A narrowed-out row that is hidden is
 * never drawn, so `excluded` holds only what draws as context.
 */
export interface SchematicPaintEffect {
    /** What draws as context, by id — items, zones, links and nets — faded, and greyed when `excludedDesaturate`; a net's leg to a context item too. */
    excluded: ReadonlySet<string>;
    /** Context's alpha (0–1); `1` ⇒ no fade. */
    excludedOpacity: number;
    /** Drain context's colour to the muted ink. */
    excludedDesaturate: boolean;
    /** The matches, by id: what `emphasis` rings — an item's marker, a zone's edge, a link's or a net's line. */
    matches: ReadonlySet<string>;
    /** The matches' emphasis — a ring, or one that breathes; `undefined` ⇒ none. */
    emphasis: "halo" | "pulse" | undefined;
    /** Animated pulse phase in `[0, 1)`; only read when `emphasis === "pulse"`. */
    pulsePhase: number;
    /** World-coordinate bbox framing the matches; `undefined` ⇒ no frame. */
    frame: Bbox | undefined;
}

/** Everything {@link paintSchematic} needs for one frame. */
export interface PaintInput {
    ctx: CanvasRenderingContext2D;
    /** What the canvas draws: each kind's entities, the local edits in place. */
    value: SchematicDrawn;
    cam: PaintCamera;
    /** Canvas size in CSS px (the ctx is pre-scaled by devicePixelRatio). */
    width: number;
    height: number;
    /** Viewport-culled items (the React layer's `visibleItems`). */
    visibleItems: readonly DrawnItem[];
    /** Per-item LOD tier after declutter. */
    tiers: ReadonlyMap<string, LodTier>;
    /** The set of selected item keys (single/multiple/range all share it). */
    selected: ReadonlySet<string>;
    /**
     * The items holding a conflict not yet chosen, by key: each marker wears the conflicts' warn ring, a 1px ring just
     * outside it — a card's is its element's. None by default.
     */
    conflicted?: ReadonlySet<string>;
    /** The set of selected ZONE keys (#177); absent/empty ⇒ no zone highlight. */
    selectedZones?: ReadonlySet<string>;
    /** Item key → world centre, for link endpoints. */
    centers: ReadonlyMap<string, Pt>;
    palette: SchematicPalette;
    /**
     * Each entity's colour, by its id: an item's (its markers' and its
     * footprint's), a zone's, a link's and a net's — its colour token, else
     * its tone, else its status's or its pattern's, as the bridge resolved it
     * (`theme.tsx`). An entity it lacks draws in its kind's ground colour.
     */
    tints: ReadonlyMap<string, RGB>;
    /** What the rail's narrowing paints: context, emphasis and a frame (#1392). */
    effect?: SchematicPaintEffect;
    /** Entity keys in a hidden layer — zones / links with a hidden-layer key are
     * skipped (items are already pre-filtered out of `visibleItems`). Empty ⇒ no
     * layer filtering. */
    layerHiddenKeys?: ReadonlySet<string>;
    /** Item key → layer opacity (0–1), for items in a dimmed layer. Multiplies
     * the item marker / footprint alpha. Absent / missing key ⇒ full. */
    layerAlpha?: ReadonlyMap<string, number>;
    /**
     * The in-flight connect draft (#176): the shared drag preview from the item it runs from — `from` its centre, in
     * world coords, `fromKey` its id — to the pointer (`to`), or once `snapped`, to the item `toKey` names, ending on
     * each one's edge, with a head (#1403); `forbiddenKey` the target the veto refuses, the draft in the danger ink and
     * its marker ringed.
     */
    draftLink?: { from: Pt; to: Pt; fromKey: string; toKey?: string; snapped: boolean; forbiddenKey?: string };
    /** One-shot connect commit flash (#176); `phase` 0..1. Endpoints may be
     * undefined when an item vanished mid-flash — the painter skips then. */
    connectFlash?: { from: Pt | undefined; to: Pt | undefined; phase: number };
    /** The selected link (#176): halo stroke; `editable` also draws the
     * endpoint connector handles for re-targeting. A net LEG selection
     * narrows the halo to that one stub (#189 follow-up). */
    selectedLink?: { key: string; editable: boolean; leg?: { end: "source" | "destination"; item: string } };
    /**
     * Where a library card's drop lands while its drag rests there (#1390):
     * the point a template's item or a backlog row lands at, in world units —
     * a ring there — or the entity a card lands on, by its id: a zone's
     * dashed brand edge, a link's or a net's brand wash, a marker's brand
     * ring. A card-tier item's mark is its DOM card's (`data-drop-target`).
     */
    dropMark?: { kind: "point"; x: number; y: number } | { kind: "entity"; id: string };
    /**
     * Each card's size as the page lays it out, by its item's id (#1403): what a link's end meets at card zoom. A card
     * it lacks is reckoned as the declutter reckons it (`tierSize`).
     */
    cardSizes?: ReadonlyMap<string, { readonly w: number; readonly h: number }>;
    /** The link or the net under the pointer, by its id (#1403): drawn last, in the strong ink, its ends ringed. */
    lit?: string;
    /** The link whose end a retarget drags, by its id (#1403): drawn as its `was` line until the drag lets go. */
    was?: string;
    /**
     * Each kind read by area drawing its density in place of its items (#1393, D25), by its slot: its raster's cells,
     * each in its heat step by how many rows it holds, under the zones and every link and item.
     */
    density?: ReadonlyMap<string, SchematicDensity>;
    /**
     * Whether the placeholders show (#1398, CL4): a marker — or a footprint — whose colour is its status's while its status
     * is unread draws in the placeholders' fill once the builder's reveal says so, and is unseen before, its place kept.
     * Absent, they show.
     */
    placeholders?: boolean;
    /**
     * Whether what it draws stands in for a new narrowing while that is read (#1398, the loading design's retained card):
     * its words — a labelled pin's and a link's caption — in the third ink (`fg.muted`), every mark and edge as it is.
     * Absent, it draws as itself.
     */
    stale?: boolean;
    /**
     * The theme's colour tokens (D14): a dot whose colour token names none of them draws in its tone's colour, and is
     * stacked by its tone ({@link drawnSeverity}). Absent, every token is the theme's.
     */
    colours?: ReadonlySet<string>;
    /**
     * Each item's colour while Colour by is on (east-workspace#2172), by its id: what its markers and its footprint draw
     * in, its own alarm — warm or hot, by the colour it draws in otherwise ({@link drawnSeverity}) — their edge. Absent,
     * nothing colours them.
     */
    colored?: ReadonlyMap<string, ItemPaint>;
    /** The legend's entry held up, by its key: every other item draws at {@link litAlpha}'s. Absent, none is. */
    litEntry?: string;
}

/** What {@link planMarkers} reads of a frame: what the painter draws the markers not drawn as cards by. */
export type MarkerInput = Pick<PaintInput,
    "visibleItems" | "tiers" | "selected" | "dropMark" | "tints" | "effect" | "layerAlpha" | "placeholders" | "colours" | "colored" | "litEntry" | "cam" | "palette">;

/** One layer of the dots' colours, bottom to top: the edges under them, the filled dots', the open rings', and the alarms' edges. */
export interface MarkerLayer {
    /** A number's and its ring's 1px edge, each under its own colour. */
    readonly unders: DotBatch;
    /** The filled dots' colours. */
    readonly fills: DotBatch;
    /** The open and the hollow dots' rings. */
    readonly rings: DotBatch;
    /** The edges that say warm and hot, which no colour of the layer covers. */
    readonly edges: DotBatch;
}

/**
 * How the markers not drawn as cards paint in a frame (#1393, ruled 26 Oct 2026, "Legible dots"), bottom to top:
 * every dot's paper — an open dot's inside, a filled dot's ring of it — then every dot's colour a layer at a time, by
 * the severity of the colour each is drawn in, each layer's filled dots then its open rings, each look's dots in the
 * order they came, an item Colour by colours in the layer its own colour has, its alarm's edge over that layer's
 * colours; then what draws on its own — a labelled pin, the marker a drop lands on — and what is selected
 * last, over them all. The painter draws by it, and a tap finds the marker drawn on top by it ({@link topMarker}), so
 * the paint and the hit agree (invariant 9).
 */
export interface MarkerPlan {
    /** Every open dot's inside, in the paper. */
    readonly paperInsides: DotBatch;
    /** Every filled dot's ring of paper. */
    readonly paperRings: DotBatch;
    /** Each layer's colours, bottom to top. */
    readonly layers: readonly MarkerLayer[];
    /** What draws on its own after the dots, bottom to top: the pins and a drop's target, then what is selected. */
    readonly alone: readonly DrawnItem[];
    /**
     * A marker's colour, as its words: its own as the bridge resolved it; drained as context, the muted ink; its status
     * unread, the placeholders' fill.
     *
     * @param item - The item
     * @param unread - Whether its status is unread
     * @returns Its colour
     */
    readonly tintOf: (item: DrawnItem, unread: boolean) => string;
    /**
     * A marker's colour by Colour by (east-workspace#2172).
     *
     * @param item - The item
     * @returns Its colour; `undefined` with nothing on, and for an item drained as context, which draws as ever
     */
    readonly paintOf: (item: DrawnItem) => ItemPaint | undefined;
}

/** An alarm's tone, as its words, by the severity of the colour an item draws in otherwise: warm's, or hot's; `undefined` for neither. */
const alarmOf = (severity: StatusTone | undefined, palette: SchematicPalette): string | undefined =>
    (severity === "warning" ? css(palette.statusWarn) : severity === "danger" ? css(palette.statusNeg) : undefined);

/** What the coloured dots draw in beside their colours. */
const dotInks = (palette: SchematicPalette): DotInks => ({ paper: css(palette.bgSurface), line: css(palette.borderStrong) });

/**
 * How the markers not drawn as cards paint in a frame (see {@link MarkerPlan}).
 *
 * @param input - The frame: the items in view, what each draws as, what is selected, a drop's mark, each entity's
 *   colour, the narrowing's context, the layers' fades, whether the placeholders show, the theme's colour tokens, the
 *   camera and the palette
 * @returns The plan
 */
export function planMarkers(input: MarkerInput): MarkerPlan {
    const { visibleItems, tiers, selected, tints, effect, layerAlpha, cam, palette: p } = input;
    const placeholders = input.placeholders ?? true;
    const dropOn = input.dropMark?.kind === "entity" ? input.dropMark.id : undefined;
    const isExcluded = (key: string): boolean => effect?.excluded.has(key) ?? false;
    // An item's colour by Colour by: none drained as context, which draws, and fades, as ever.
    const paintFor = (key: string): ItemPaint | undefined => (effect !== undefined && isExcluded(key) && effect.excludedDesaturate ? undefined : input.colored?.get(key));
    const alphaOf = (key: string): number => (effect !== undefined && isExcluded(key) ? effect.excludedOpacity : 1) * (layerAlpha?.get(key) ?? 1)
        * litAlpha(paintFor(key), input.litEntry);
    const paintOf = (item: DrawnItem): ItemPaint | undefined => paintFor(item.key);
    const surface = css(p.bgSurface), placeholder = css(p.bgSubtle), muted = css(p.fgMuted);
    const words = new Map<RGB, string>();
    const tintOf = (item: DrawnItem, unread: boolean): string => {
        if (effect !== undefined && isExcluded(item.key) && effect.excludedDesaturate) return muted;
        if (unread) return placeholder;
        const own = tints.get(item.key);
        if (own === undefined) return muted;
        let said = words.get(own);
        if (said === undefined) words.set(own, said = css(own));
        return said;
    };
    // The layer each dot's colour draws in: what the narrowing leaves out, a status unread, then the severity of the colour
    // it is drawn in.
    const layerOf = (item: DrawnItem, unread: boolean, severity: StatusTone | undefined): number => {
        if (isExcluded(item.key)) return DOT_CONTEXT_LAYER;
        if (unread) return DOT_UNREAD_LAYER;
        return severity === undefined ? DOT_NO_STATUS_LAYER : DOT_STATUS_LAYER[severity];
    };
    // A coloured dot's parts, made once a frame for the dots that share them: thousands of dots, a few looks.
    const inks = dotInks(p), made = new Map<ItemPaint, Map<string, readonly DotPart[]>>();
    const partsOf = (paint: ItemPaint, ring: boolean, alarm: string | undefined): readonly DotPart[] => {
        const look = `${ring ? "ring" : "round"} ${alarm ?? ""}`;
        let looks = made.get(paint);
        if (looks === undefined) made.set(paint, looks = new Map());
        let parts = looks.get(look);
        if (parts === undefined) looks.set(look, parts = coloredDot(paint, ring, alarm, inks));
        return parts;
    };
    const paperInsides: DotBatch = new Map(), paperRings: DotBatch = new Map();
    const layers: MarkerLayer[] = Array.from({ length: DOT_LAYERS }, () => ({ unders: new Map(), fills: new Map(), rings: new Map(), edges: new Map() }));
    const alone: DrawnItem[] = [];
    for (const item of visibleItems) {
        const tier = tiers.get(item.key) ?? "dot";
        if (tier === "card") continue; // rich card rendered by the React layer
        if (tier !== "dot" || selected.has(item.key) || dropOn === item.key) { alone.push(item); continue; }
        const alpha = alphaOf(item.key);
        const x = item.x * cam.ppu + cam.tx, y = item.y * cam.ppu + cam.ty;
        // Coloured (east-workspace#2172): in its colour at once, its status read or not, and its alarm's edge with its status.
        const paint = paintOf(item), severity = drawnSeverity(item, input.colours);
        if (paint !== undefined) {
            const layer = layers[layerOf(item, false, severity)]!;
            for (const { place, shape, style } of partsOf(paint, statusRing(item.status), alarmOf(severity, p))) {
                const batch = place === "inside" ? paperInsides : place === "paper" ? paperRings : place === "under" ? layer.unders
                    : place === "color" ? layer.fills : place === "ring" ? layer.rings : layer.edges;
                batchDot(batch, style, shape, alpha, x, y, item.key);
            }
            continue;
        }
        // Its status unread (#1398): its dot in the placeholders' fill once revealed, unseen before — never a status.
        const unread = statusUnread(item);
        if (unread && !placeholders) continue;
        const tint = tintOf(item, unread);
        const colour = layers[layerOf(item, unread, severity)]!;
        // A ring status — a tentative one — is an open ring in its tone, the paper inside it; any other a filled dot, ringed
        // in the paper.
        if (statusRing(item.status)) {
            batchDot(paperInsides, surface, DOT_INSIDE, alpha, x, y, item.key);
            batchDot(colour.rings, tint, DOT_RING, alpha, x, y, item.key);
        } else {
            batchDot(paperRings, surface, DOT_PAPER, alpha, x, y, item.key);
            batchDot(colour.fills, tint, DOT_COLOR, alpha, x, y, item.key);
        }
    }
    // What is selected draws last, over its neighbours: the declutter keeps every other pin clear of every mark, but a
    // selected item takes its form whatever it covers.
    const marked = selected.size === 0 ? alone
        : [...alone.filter((item) => !selected.has(item.key)), ...alone.filter((item) => selected.has(item.key))];
    return { paperInsides, paperRings, layers, alone: marked, tintOf, paintOf };
}

/**
 * Which of some markers draws on top in a frame (invariant 9): the last of them its plan draws — each layer's
 * colours, bottom to top, each look's dots in the order they came, then what draws on its own. A marker the plan
 * draws not at all — its status unread, unseen until the reveal — is none of them.
 *
 * @param plan - The frame's plan ({@link planMarkers})
 * @param ids - The markers, by their items' ids
 * @returns The one drawn on top; `undefined` where the plan draws none of them
 */
export function topMarker(plan: MarkerPlan, ids: ReadonlySet<string>): string | undefined {
    let top: string | undefined;
    for (const layer of plan.layers) top = lastDrawn(layer.rings, ids) ?? lastDrawn(layer.fills, ids) ?? top;
    for (const item of plan.alone) if (ids.has(item.key)) top = item.key;
    return top;
}

/**
 * A density raster's cell's heat step (#1393, ruled 23 Oct 2026): one of the
 * theme's five, by its share of the fullest cell on halving steps — over half
 * the fullest the fifth, over a quarter the fourth, over an eighth the third,
 * over a sixteenth the second, the first below — so cells that differ by a
 * row or two of a uniform block read alike, and a cell the rows fill in part
 * reads a step or two lighter.
 *
 * @param count - The rows the cell holds
 * @param most - The rows the fullest cell holds
 * @returns Its step, 1 to 5; `0` for an empty cell
 */
export function densityStep(count: number, most: number): 0 | 1 | 2 | 3 | 4 | 5 {
    if (count <= 0 || most <= 0) return 0;
    const halvings = Math.floor(Math.log2(most / Math.min(count, most)));
    return Math.max(1, 5 - halvings) as 1 | 2 | 3 | 4 | 5;
}

const css = (c: RGB, a = 1): string =>
    a >= 1 ? `rgb(${c[0]},${c[1]},${c[2]})` : `rgba(${c[0]},${c[1]},${c[2]},${a})`;

/** Whether an item's status draws as an open ring, as a tentative one does. */
function statusRing(status: DrawnItem["status"]): boolean {
    return status.type === "some" && status.value.ring;
}

/**
 * Geometry's vertices in world units: each an offset from its entity's anchor
 * — an item's centre, a zone's box centre (D22) — placed about it.
 *
 * @param anchor - The entity's anchor, in world units
 * @param vertices - The geometry's vertices, offsets from the anchor
 * @returns The vertices placed in the world
 */
export function placedVertices<V extends { x: number; y: number; bulge: number }>(anchor: Pt, vertices: readonly V[]): Vert[] {
    return vertices.map(v => ({ x: anchor.x + v.x, y: anchor.y + v.y, bulge: v.bulge }));
}

/** A zone's anchor: its box's centre, what its geometry is drawn about. */
export function zoneAnchor(zone: { x: number; y: number; width: number; height: number }): Pt {
    return { x: zone.x + zone.width / 2, y: zone.y + zone.height / 2 };
}

/** Trace `pts` into `ctx`, rounding corners by up to `radius` (rounded cable-tray look). */
function traceRounded(ctx: CanvasRenderingContext2D, pts: Pt[], radius: number): void {
    if (pts.length === 0) return;
    ctx.moveTo(pts[0]!.x, pts[0]!.y);
    for (let i = 1; i < pts.length - 1; i++) {
        const p = pts[i]!, a = pts[i - 1]!, b = pts[i + 1]!;
        const inLen = Math.hypot(p.x - a.x, p.y - a.y);
        const outLen = Math.hypot(b.x - p.x, b.y - p.y);
        const r = Math.min(radius, inLen / 2, outLen / 2);
        if (r < 0.5) { ctx.lineTo(p.x, p.y); continue; }
        const inU = { x: (p.x - a.x) / inLen, y: (p.y - a.y) / inLen };
        ctx.lineTo(p.x - inU.x * r, p.y - inU.y * r);
        ctx.quadraticCurveTo(p.x, p.y, p.x + (b.x - p.x) / outLen * r, p.y + (b.y - p.y) / outLen * r);
    }
    const last = pts[pts.length - 1]!;
    if (pts.length > 1) ctx.lineTo(last.x, last.y);
}

/** Centre / radius / sweep of a DXF bulge arc, ready for `CanvasRenderingContext2D.arc`. */
export interface BulgeArc {
    cx: number;
    cy: number;
    radius: number;
    startAngle: number;
    endAngle: number;
    anticlockwise: boolean;
}

/**
 * Pure geometry of the circular arc a DXF `bulge` encodes for the edge
 * `p1`→`p2` (`bulge = tan(includedAngle / 4)`; sign = turn direction). Returns
 * `null` for a straight or degenerate edge (`|bulge|` ~ 0, or a zero-length
 * chord). Screen space: the caller has already transformed the vertices, and
 * the uniform camera scale preserves the bulge (it is the tangent of an angle).
 * Exported so the arc maths is unit-testable without a Canvas2D context.
 */
export function arcFromBulge(p1: Pt, p2: Pt, bulge: number): BulgeArc | null {
    const dx = p2.x - p1.x, dy = p2.y - p1.y;
    const chord = Math.hypot(dx, dy);
    if (Math.abs(bulge) < 1e-4 || chord < 1e-9) return null;
    const theta = 4 * Math.atan(bulge);            // signed swept angle
    const radius = Math.abs(chord / (2 * Math.sin(theta / 2)));
    const mx = (p1.x + p2.x) / 2, my = (p1.y + p2.y) / 2;
    const d = (chord / 2) / Math.tan(theta / 2);   // signed midpoint→centre distance
    const cx = mx - (dy / chord) * d, cy = my + (dx / chord) * d;
    // A large-magnitude bulge drives `theta → ±2π`, so `sin(theta/2)` and
    // `tan(theta/2) → 0` and both `radius` and `d` diverge — treat the
    // resulting non-finite centre/radius as a straight edge (issue #57, P9).
    if (!Number.isFinite(radius) || !Number.isFinite(d) || !Number.isFinite(cx) || !Number.isFinite(cy)) return null;
    return {
        cx, cy, radius,
        startAngle: Math.atan2(p1.y - cy, p1.x - cx),
        endAngle: Math.atan2(p2.y - cy, p2.x - cx),
        anticlockwise: theta < 0,
    };
}

/**
 * Append the edge `p1`→`p2` to the current path: a straight `lineTo` when the
 * edge is straight, else the circular arc its DXF bulge encodes (see
 * {@link arcFromBulge}).
 */
function traceBulge(ctx: CanvasRenderingContext2D, p1: Pt, p2: Pt, bulge: number): void {
    const arc = arcFromBulge(p1, p2, bulge);
    if (arc === null) { ctx.lineTo(p2.x, p2.y); return; }
    ctx.arc(arc.cx, arc.cy, arc.radius, arc.startAngle, arc.endAngle, arc.anticlockwise);
}

/**
 * Trace an arc-aware vertex list (screen space, each `{x,y,bulge}`) into the
 * current path. When `closed`, the last vertex's bulge curves the edge back to
 * the first and the subpath is closed (polygon); otherwise it is left open
 * (polyline). The caller sets stroke / fill and calls `beginPath` first.
 */
function traceVertices(ctx: CanvasRenderingContext2D, pts: Vert[], closed: boolean): void {
    if (pts.length === 0) return;
    ctx.moveTo(pts[0]!.x, pts[0]!.y);
    for (let i = 1; i < pts.length; i++) traceBulge(ctx, pts[i - 1]!, pts[i]!, pts[i - 1]!.bulge);
    if (closed) {
        const last = pts[pts.length - 1]!;
        traceBulge(ctx, last, pts[0]!, last.bulge);
        ctx.closePath();
    }
}

/**
 * Where a zone's eyebrow stands, in world units (#1546): on the outline its `geometry` draws, at the outline's point
 * nearest its box's top-left — of a polygon's edges, the last vertex's bulge curving the edge back to the first; of a
 * polyline's run, along its middle; on a circle, toward the corner — and for a zone with no geometry, a `rect` or a
 * shape of no vertices, its box's top-left itself. Its words run to the right of it.
 *
 * @param zone - The zone's box, in world units
 * @param geom - Its drawn shape, if it has one
 * @returns The point its eyebrow stands at, in world units
 */
export function zoneEyebrowAnchor(zone: { x: number; y: number; width: number; height: number }, geom: SchematicGeometryValue | undefined): Pt {
    const corner = { x: zone.x, y: zone.y };
    if (geom === undefined || geom.type === "rect") return corner;
    const centre = zoneAnchor(zone);
    if (geom.type === "circle") {
        const r = geom.value.radius, dx = corner.x - centre.x, dy = corner.y - centre.y, d = Math.hypot(dx, dy);
        // A box of no size has its corner at its centre: the circle's top stands for the point toward it.
        return d < 1e-9 ? { x: centre.x, y: centre.y - r } : { x: centre.x + dx / d * r, y: centre.y + dy / d * r };
    }
    return nearestOnVertices(corner, placedVertices(centre, geom.value.vertices), geom.type === "polygon") ?? corner;
}

/**
 * The point of an arc-aware vertex run nearest `p`, as {@link traceVertices} draws it: each edge straight, or the arc
 * its DXF bulge encodes — and, `closed`, the last vertex's edge back to the first.
 *
 * @param p - The point
 * @param pts - The run's vertices, placed
 * @param closed - Whether the run closes, a polygon's
 * @returns The run's point nearest `p`; `undefined` for a run of no vertices
 */
function nearestOnVertices(p: Pt, pts: readonly Vert[], closed: boolean): Pt | undefined {
    if (pts.length === 0) return undefined;
    let best: Pt = { x: pts[0]!.x, y: pts[0]!.y };
    let bestDist = Math.hypot(p.x - best.x, p.y - best.y);
    const edges = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < edges; i++) {
        const from = pts[i]!;
        const q = nearestOnEdge(p, from, pts[(i + 1) % pts.length]!, from.bulge);
        const d = Math.hypot(p.x - q.x, p.y - q.y);
        if (d < bestDist) { best = q; bestDist = d; }
    }
    return best;
}

/**
 * The point of the edge `a`→`b` nearest `p`, as {@link traceBulge} draws it: of the segment, or of the arc its DXF bulge
 * encodes — swept from its start the way `CanvasRenderingContext2D.arc` turns, the point toward `p` where the sweep
 * reaches it, else the nearer end.
 *
 * @param p - The point
 * @param a - The edge's start
 * @param b - The edge's end
 * @param bulge - Its DXF bulge, `a`'s
 * @returns The edge's point nearest `p`
 */
function nearestOnEdge(p: Pt, a: Pt, b: Pt, bulge: number): Pt {
    const arc = arcFromBulge(a, b, bulge);
    if (arc === null) {
        const dx = b.x - a.x, dy = b.y - a.y, length2 = dx * dx + dy * dy;
        const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2));
        return { x: a.x + dx * t, y: a.y + dy * t };
    }
    const TAU = Math.PI * 2;
    const norm = (angle: number) => ((angle % TAU) + TAU) % TAU;
    const toward = Math.atan2(p.y - arc.cy, p.x - arc.cx);
    const sweep = arc.anticlockwise ? norm(arc.startAngle - arc.endAngle) : norm(arc.endAngle - arc.startAngle);
    const into = arc.anticlockwise ? norm(arc.startAngle - toward) : norm(toward - arc.startAngle);
    if (into <= sweep) return { x: arc.cx + arc.radius * Math.cos(toward), y: arc.cy + arc.radius * Math.sin(toward) };
    return Math.hypot(p.x - a.x, p.y - a.y) <= Math.hypot(p.x - b.x, p.y - b.y) ? { x: a.x, y: a.y } : { x: b.x, y: b.y };
}

/**
 * How far a dot's drawn shape reaches from its centre, in px (invariant 9): a filled dot's ring of paper half its
 * width past its radius, an open dot's ring half its own; a coloured one's, what it is made of (`dots.ts`). What a tap
 * lands on the dot by, where dots overlap.
 *
 * @param item - The item, drawn as a dot
 * @param input - The items' colours, the theme's colour tokens and the palette, as the frame draws by them
 * @returns Its reach
 */
export function dotDrawnRadius(item: DrawnItem, input: Pick<PaintInput, "colored" | "colours" | "palette">): number {
    const paint = input.colored?.get(item.key);
    if (paint !== undefined) return dotReach(coloredDot(paint, statusRing(item.status), alarmOf(drawnSeverity(item, input.colours), input.palette), dotInks(input.palette)));
    return MARKER_DOT_RADIUS + (statusRing(item.status) ? DOT_RING : DOT_PAPER).width / 2;
}

/** A status's tone, as an item's status names it: what a dot's colour is stacked by. */
export type StatusTone = Extract<DrawnItem["status"], { type: "some" }>["value"]["tone"]["type"];

/**
 * The valence a theme colour token names, by its group: the design system's status bases (`status.pos` …), their
 * text steps (`fg.success` …), their washes and their palettes (`success.solid` …).
 */
const TOKEN_SEVERITIES: readonly (readonly [StatusTone, RegExp])[] = [
    ["success", /^(status\.pos|fg\.success|bg\.success|success(\.|$))/],
    ["neutral", /^neutral(\.|$)/],
    ["info", /^(status\.info|fg\.info|bg\.info|info(\.|$))/],
    ["warning", /^(status\.warn|fg\.warning|bg\.warning|warning(\.|$))/],
    ["danger", /^(status\.neg|fg\.(danger|error)|bg\.(danger|error)|danger(\.|$))/],
];

/** The severity an item's tone names: its valence's — brand, ink and muted name none. */
const TONE_SEVERITY: Readonly<Record<string, StatusTone>> = { success: "success", warning: "warning", danger: "danger" };

/**
 * The severity of the colour a dot is drawn in (ruled 26 Oct 2026, "Legible dots"; D14): its colour token's — the
 * token's valence, while the theme holds it, as the colour chain draws it — else its tone's, else its status's. A
 * colour of no valence — a heat step, the brand's, an ink — names none, and stacks with the dots showing no status.
 *
 * @param item - The item
 * @param colours - The theme's colour tokens: one naming none of them draws its tone, and stacks by it; absent, every token is the theme's
 * @returns The severity; `undefined` for none
 */
export function drawnSeverity(item: DrawnItem, colours?: ReadonlySet<string>): StatusTone | undefined {
    const token = getSomeorUndefined(item.color);
    if (token !== undefined && (colours === undefined || colours.has(token))) {
        return TOKEN_SEVERITIES.find(([, pattern]) => pattern.test(token))?.[0];
    }
    const tone = getSomeorUndefined(item.tone);
    if (tone !== undefined) return TONE_SEVERITY[tone.type];
    return getSomeorUndefined(item.status)?.tone.type;
}

/**
 * The layers the dots' colours draw in, bottom to top: what the narrowing leaves out, as context; a status not read
 * yet, in the placeholders' fill; a dot whose colour names no severity; then each severity, from success to danger
 * ({@link DOT_STATUS_LAYER}) — the severity of the colour each is drawn in ({@link drawnSeverity}). Packed dots overlap
 * by it, never by the order they come in, so the worst colour drawn is never hidden under a healthier one ("Legible
 * dots").
 */
const DOT_CONTEXT_LAYER = 0, DOT_UNREAD_LAYER = 1, DOT_NO_STATUS_LAYER = 2;

/** The layer each severity draws its dots' colour in: over context, a status unread and none, danger the top. */
const DOT_STATUS_LAYER: Readonly<Record<StatusTone, number>> = { success: 3, neutral: 4, info: 5, warning: 6, danger: 7 };

/** How many layers the dots' colours draw in. */
const DOT_LAYERS = 8;

/** Links hide their mid-path label below this zoom (px per world unit) —
 *  aligned with the item labelled-pin band. */
export const LINK_LABEL_MIN_PPU = 16;

/** Clamp a hatch `spacing` to a positive, finite minimum so the line sweep
 * always advances and terminates — a `0` / negative / NaN spacing would
 * otherwise hard-hang or stall the render thread (issue #57, P3). */
export function hatchSpacing(rawSpacing: number): number {
    return Number.isFinite(rawSpacing) ? Math.max(1, rawSpacing) : 1;
}

/**
 * The bounded offset range `[oStart, oEnd)` for the diagonal hatch sweep of a
 * zone whose screen rect is `(x, y, w, h)` on an `width × height` canvas, for a
 * line family of direction `(dx, dy)` spaced `spacing` apart, with `diag` the
 * sweep half-length. The full sweep is `-diag … diag`; this narrows it to the
 * offsets whose line can reach the on-screen portion of the zone, so the step
 * count is O(visible area / spacing) not O(zone area / spacing) (issue #57,
 * 1e). `oStart` is snapped onto the SAME `{ -diag + k·spacing }` phase grid the
 * full sweep uses, so the bounded sweep draws the identical lines — fewer of
 * them, never phase-shifted. A horizontal family (`dy ≈ 0`, so the line normal
 * has no x-component) can't be solved this way and falls back to the full
 * `-diag … diag` range: fully off-screen zones are already culled upstream, so
 * the only cost case is an on-screen zone far taller than the viewport, which
 * then pays the full-height sweep (it still terminates — `spacing ≥ 1`; this
 * degenerate orientation renders as collinear lines and is rarely authored).
 *
 * @returns the inclusive-exclusive offset range to sweep
 */
export function hatchSweepBounds(
    x: number, y: number, w: number, h: number, width: number, height: number,
    dx: number, dy: number, diag: number, spacing: number,
): { oStart: number; oEnd: number } {
    const nx = -dy, ny = dx;                       // unit line normal
    if (Math.abs(nx) <= 1e-6) return { oStart: -diag, oEnd: diag };
    const cx0 = Math.max(x, 0), cy0 = Math.max(y, 0);
    const cx1 = Math.min(x + w, width), cy1 = Math.min(y + h, height);
    // A line's normal-coordinate `c = X·n` is constant along it;
    // `c(o) = (x+o)·nx + (y - diag·dy)·ny`. Solve for the `o` whose `c` spans
    // the visible rect's `c` range.
    const cs = [cx0 * nx + cy0 * ny, cx1 * nx + cy0 * ny, cx0 * nx + cy1 * ny, cx1 * nx + cy1 * ny];
    const oOfC = (c: number) => (c - x * nx - (y - diag * dy) * ny) / nx;
    const oA = oOfC(Math.min(...cs)), oB = oOfC(Math.max(...cs));
    return {
        oStart: Math.max(-diag, -diag + Math.floor((Math.min(oA, oB) + diag) / spacing) * spacing - spacing),
        oEnd: Math.min(diag, Math.max(oA, oB) + spacing),
    };
}

/**
 * An upper bound on the number of hatch lines swept across an `w × h` (screen
 * px) region at `rawSpacing`. Finite for any input because {@link hatchSpacing}
 * floors the spacing at 1 (issue #57, P3); the painter further bounds the sweep
 * to the on-screen portion of the zone (1e).
 *
 * @param w - region width in screen px
 * @param h - region height in screen px
 * @param rawSpacing - the raw (possibly zero/negative) spacing
 * @returns a finite line-count upper bound
 */
export function hatchLineCount(w: number, h: number, rawSpacing: number): number {
    return Math.ceil((2 * Math.hypot(w, h)) / hatchSpacing(rawSpacing)) + 1;
}

/** World-space cull bbox for a zone: the declared `x/y/width/height` rect
 * unioned with the actual geometry's extent (circle centre±radius, polygon /
 * polyline vertex bounds, each vertex about the box's centre), mirroring the
 * item-footprint union — so a shape that bows outside its declared rect is
 * never wrongly culled (issue #57, 1e). */
function zoneWorldBbox(zone: DrawnZone, geom: SchematicGeometryValue | undefined): Bbox {
    const bb: Bbox = { minX: zone.x, minY: zone.y, maxX: zone.x + zone.width, maxY: zone.y + zone.height };
    if (geom !== undefined && geom.type === "circle") {
        const cx = zone.x + zone.width / 2, cy = zone.y + zone.height / 2, r = geom.value.radius;
        bb.minX = Math.min(bb.minX, cx - r); bb.minY = Math.min(bb.minY, cy - r);
        bb.maxX = Math.max(bb.maxX, cx + r); bb.maxY = Math.max(bb.maxY, cy + r);
    } else if (geom !== undefined && geom.type !== "rect") {
        // Vertex bounds per issue #57 1e ("min/max over geom.value.vertices").
        // A DXF bulge arc bows past the vertex AABB by up to chord/2 for a
        // semicircle (more for a reflex bulge); that bow is intentionally NOT
        // added here, so a heavily-bulged edge whose apex is the only on-screen
        // part (its vertices, chord, and declared rect all off screen) can cull
        // a frame early — a rare, transient gap while zoomed in and panning, not
        // a persistent error, accepted to keep the cull cheap per 1e.
        const g = pointsBbox(placedVertices(zoneAnchor(zone), geom.value.vertices));
        if (g !== null) {
            bb.minX = Math.min(bb.minX, g.minX); bb.minY = Math.min(bb.minY, g.minY);
            bb.maxX = Math.max(bb.maxX, g.maxX); bb.maxY = Math.max(bb.maxY, g.maxY);
        }
    }
    return bb;
}

/** A caption's text: a link's label and its metric (`uplink · 100G`), either alone, or none. */
export function captionText(label: string | undefined, metric: string | undefined): string | undefined {
    return label !== undefined && metric !== undefined ? `${label} · ${metric}` : label ?? metric;
}

/**
 * Whether a marker a frame paints is one of Others, which the colours' legend names while one is drawn
 * (east-workspace#2172): none drained as context, and no card, which says so itself.
 *
 * @param visibleItems - The items in view
 * @param tiers - What each draws as
 * @param colored - Each item's colour, by its id
 * @param effect - What the narrowing draws as context, and whether drained; absent, none
 * @returns Whether one is
 */
export function paintsOthers(
    visibleItems: readonly DrawnItem[], tiers: ReadonlyMap<string, LodTier>, colored: ReadonlyMap<string, ItemPaint>,
    effect?: Pick<SchematicPaintEffect, "excluded" | "excludedDesaturate">,
): boolean {
    return visibleItems.some(({ key }) => colored.get(key)?.others === true && tiers.get(key) !== "card" && !(effect?.excludedDesaturate === true && effect.excluded.has(key)));
}

/** Draw the schematic's bulk-shape layer for one frame. Clears first. */
export function paintSchematic(input: PaintInput): void {
    const { ctx, value, cam, width, height, visibleItems, tiers, selected, selectedZones, centers, palette: p, tints, effect, layerHiddenKeys, layerAlpha, draftLink, connectFlash, selectedLink, dropMark } = input;
    // An entity's colour by its id, as the bridge resolved it; else its kind's ground.
    const tintOf = (key: string, ground: RGB): string => css(tints.get(key) ?? ground);
    // Whether a status unread draws its placeholder now: once the builder's reveal says so (#1398, CL4).
    const placeholders = input.placeholders ?? true;
    // The ink its words draw in: the third while what it draws stands in for a new narrowing (#1398), else the ink.
    const wordsInk = css(input.stale === true ? p.fgMuted : p.fg);
    // The entity a library card's drop lands on, by its id (#1390).
    const dropOn = dropMark?.kind === "entity" ? dropMark.id : undefined;
    const wx = (x: number) => x * cam.ppu + cam.tx;
    const wy = (y: number) => y * cam.ppu + cam.ty;
    const ppu = cam.ppu;
    // Render alpha / tint. `contextAlpha` is the narrowing's fade of what draws as context (#1392); `alphaOf` folds an
    // item's layer dim into it (multiplicative) — a layer dims its items alone; `desatOf` drains context to the muted ink.
    const isExcluded = (key: string): boolean => effect?.excluded.has(key) ?? false;
    const layerHidden = (key: string): boolean => layerHiddenKeys?.has(key) ?? false;
    const contextAlpha = (key: string): number => ((effect !== undefined && isExcluded(key)) ? effect.excludedOpacity : 1);
    // The colours' legend holding one up dims every other item (east-workspace#2172).
    const alphaOf = (key: string): number => contextAlpha(key) * (layerAlpha?.get(key) ?? 1) * litAlpha(desatOf(key) ? undefined : input.colored?.get(key), input.litEntry);
    const desatOf = (key: string): boolean => (effect !== undefined && isExcluded(key) && effect.excludedDesaturate);
    // The matches' emphasis (§10.3): a ring of the brand's mark about a match — steady for `halo`, breathing for
    // `pulse` (0..1 sinusoid) — on an item's marker, a zone's edge, or under a link's or a net's line.
    const pulse = effect?.emphasis === "pulse";
    const breath = pulse ? Math.sin(effect!.pulsePhase * Math.PI * 2) * 0.5 + 0.5 : 1;
    const emphasised = (key: string): boolean => effect !== undefined && effect.emphasis !== undefined && effect.matches.has(key);
    const ringAlpha = pulse ? 0.14 + 0.30 * (1 - breath) : 0.34;
    const ringGrow = pulse ? breath * 7 : 4;
    const surface = css(p.bgSurface), muted = css(p.fgMuted), inks = dotInks(p);
    // How the markers draw (`planMarkers`), and each item's colour by Colour by, which its footprint takes too.
    const plan = planMarkers(input);
    // The world rect currently on screen — zones / links whose geometry bbox
    // misses it are culled (issue #57, P6). Items are already viewport-culled
    // into `visibleItems` by the React layer's rbush.
    const viewBbox = viewportWorldBbox(cam, width, height);

    // Clear the FULL backing store in device space, independent of the dpr
    // transform — clearing in CSS px under a fractional-dpr transform leaves a
    // sub-pixel fringe on the right/bottom edge across pan frames (issue #57,
    // P7). The caller's transform still applies to subsequent drawing.
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.restore();
    ctx.lineJoin = "round";

    // ---- the density at overview (#1393, D25): each kind's raster, under the zones -------
    // Each cell holding rows a square in its heat step (`densityStep`); a cell off screen is culled. The zones draw over
    // it, so a hall's outline and its eyebrow stand over the racks' shading.
    if (input.density !== undefined && input.density.size > 0) {
        const steps = [p.heat1, p.heat2, p.heat3, p.heat4, p.heat5].map((c) => css(c));
        ctx.save();
        for (const raster of input.density.values()) {
            const side = raster.side * ppu;
            for (const cell of raster.cells) {
                const step = densityStep(cell.count, raster.most);
                if (step === 0) continue;
                const x = wx(cell.minX), y = wy(cell.minY);
                if (x > width || y > height || x + side < 0 || y + side < 0) continue;
                ctx.fillStyle = steps[step - 1]!;
                ctx.fillRect(x, y, side, side);
            }
        }
        ctx.restore();
    }

    // ---- zones: rect outline / hatch + polyline / polygon geometry ----------
    // Each zone's eyebrow is drawn after the dots, over them (`eyebrows`): a hall its racks pack keeps its name.
    const eyebrows: { readonly x: number; readonly y: number; readonly label: string; readonly alpha: number }[] = [];
    for (const zone of value.zones) {
        if (layerHidden(zone.key)) continue;   // zone in a hidden layer
        const geom = getSomeorUndefined(zone.geometry);
        if (!bboxOverlaps(zoneWorldBbox(zone, geom), viewBbox)) continue;
        const pattern = zone.pattern;
        // Its colour token, else its tone, else its pattern's (§4.2); as context, drained to its ground (#1392).
        const tint = desatOf(zone.key) ? css(p.borderStrong) : tintOf(zone.key, p.borderStrong);
        // A zone is unfilled unless its `fillOpacity` says how much: then it is filled in its tint.
        const zFillAlpha = getSomeorUndefined(zone.fillOpacity);
        const zWeight = getSomeorUndefined(zone.weight);
        const x = wx(zone.x), y = wy(zone.y), w = zone.width * ppu, h = zone.height * ppu;
        const anchor = zoneAnchor(zone);
        // Its whole drawing faded as context, each alpha of its own times it.
        const za = contextAlpha(zone.key);
        ctx.save();
        ctx.globalAlpha = za;
        // Its shape's path, in screen space: its circle, its polygon, or its box.
        const traceShape = () => {
            ctx.beginPath();
            if (geom !== undefined && geom.type === "circle") {
                ctx.arc(x + w / 2, y + h / 2, geom.value.radius * ppu, 0, Math.PI * 2);
            } else if (geom !== undefined && geom.type === "polygon") {
                traceVertices(ctx, placedVertices(anchor, geom.value.vertices).map(q => ({ x: wx(q.x), y: wy(q.y), bulge: q.bulge })), true);
            } else {
                ctx.rect(x, y, w, h);
            }
        };
        const fillShape = () => {
            if (zFillAlpha === undefined) return;
            ctx.save();
            ctx.globalAlpha = zFillAlpha * za;
            ctx.fillStyle = tint;
            ctx.fill();
            ctx.restore();
        };

        if (geom !== undefined && geom.type !== "rect") {
            if (geom.type === "circle") {
                ctx.beginPath();
                ctx.arc(x + w / 2, y + h / 2, geom.value.radius * ppu, 0, Math.PI * 2);
                fillShape();
                ctx.setLineDash([4, 3]);
                ctx.lineWidth = zWeight ?? 1;
                ctx.strokeStyle = tint;
                ctx.stroke();
                ctx.setLineDash([]);
            } else {
                const pts = placedVertices(anchor, geom.value.vertices).map(q => ({ x: wx(q.x), y: wy(q.y), bulge: q.bulge }));
                if (pts.length > 0) {
                    ctx.beginPath();
                    if (geom.type === "polygon") {
                        traceVertices(ctx, pts, true);
                        fillShape();
                        ctx.setLineDash([4, 3]);
                        ctx.lineWidth = zWeight ?? 1;
                        ctx.strokeStyle = tint;
                        ctx.stroke();
                        ctx.setLineDash([]);
                    } else {
                        traceVertices(ctx, pts, false);
                        const band = geom.value.width.type === "some" ? geom.value.width.value * ppu : undefined;
                        ctx.setLineDash([]);
                        ctx.lineCap = "round";
                        ctx.lineWidth = zWeight ?? band ?? 1.5;
                        ctx.save();
                        ctx.globalAlpha = 0.55 * za;
                        ctx.strokeStyle = tint;
                        ctx.stroke();
                        ctx.restore();
                        ctx.lineCap = "butt";
                    }
                }
            }
        } else if (pattern.type === "hatch") {
            // `spacing` floored at 1 so the sweep always advances (no hang on
            // `spacing: 0`/negative — issue #57, P3).
            const spacing = hatchSpacing(getSomeorUndefined(pattern.value.spacing) ?? 8);
            const angle = (getSomeorUndefined(pattern.value.angle) ?? 45) * Math.PI / 180;
            ctx.save();
            ctx.beginPath();
            ctx.rect(x, y, w, h);
            ctx.clip();
            if (zFillAlpha !== undefined) {
                ctx.save();
                ctx.globalAlpha = zFillAlpha * za;
                ctx.fillStyle = tint;
                ctx.fillRect(x, y, w, h);
                ctx.restore();
            }
            ctx.globalAlpha = 0.3 * za;
            ctx.strokeStyle = tint;
            ctx.lineWidth = zWeight ?? 1;
            const dx = Math.cos(angle), dy = Math.sin(angle);
            const diag = Math.hypot(w, h);
            // Bound the sweep to the offsets whose line reaches the on-screen
            // portion of the zone — phase-locked to the full sweep's grid so the
            // visible hatch is identical, just cheaper (issue #57, 1e).
            const { oStart, oEnd } = hatchSweepBounds(x, y, w, h, width, height, dx, dy, diag, spacing);
            ctx.beginPath();
            for (let o = oStart; o < oEnd; o += spacing) {
                ctx.moveTo(x + o, y - diag * dy);
                ctx.lineTo(x + o + dx * 2 * diag, y - diag * dy + dy * 2 * diag);
            }
            ctx.stroke();
            ctx.restore();
        } else {
            if (zFillAlpha !== undefined) {
                ctx.save();
                ctx.globalAlpha = zFillAlpha * za;
                ctx.fillStyle = tint;
                ctx.fillRect(x, y, w, h);
                ctx.restore();
            }
            ctx.setLineDash([5, 4]);
            ctx.lineWidth = zWeight ?? 1;
            ctx.strokeStyle = tint;
            ctx.strokeRect(x, y, w, h);
            ctx.setLineDash([]);
        }

        // Selected-zone highlight (#177): the brand's area fill — the design
        // system's `brandTint` at 0.7 — and a solid 2px `brand.solid` stroke
        // over the zone's actual shape, drawn above its pattern.
        if (selectedZones?.has(zone.key) ?? false) {
            ctx.save();
            traceShape();
            ctx.globalAlpha = 0.7 * za;
            ctx.fillStyle = css(p.brandTint);
            ctx.fill();
            ctx.globalAlpha = za;
            ctx.setLineDash([]);
            ctx.lineWidth = 2;
            ctx.strokeStyle = css(p.brandSolid);
            ctx.stroke();
            ctx.restore();
        }

        // The zone a card's drop lands on (#1390): the brand's wash, under a dashed brand edge — a selection's is solid.
        if (dropOn === zone.key) {
            ctx.save();
            traceShape();
            ctx.globalAlpha = 0.5 * za;
            ctx.fillStyle = css(p.brandTint);
            ctx.fill();
            ctx.globalAlpha = za;
            ctx.setLineDash([6, 4]);
            ctx.lineWidth = 2;
            ctx.strokeStyle = css(p.brandSolid);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.restore();
        }

        // A matched zone's emphasis (#1392): the brand's mark rings its edge.
        if (emphasised(zone.key)) {
            ctx.save();
            traceShape();
            ctx.setLineDash([]);
            ctx.lineWidth = 2 + ringGrow;
            ctx.strokeStyle = css(p.brandMark, ringAlpha);
            ctx.stroke();
            ctx.restore();
        }

        // Its eyebrow on its outline, at the point nearest its box's top-left — at that corner for a zone with no shape or
        // a rect (#1546) — where its box has room: drawn over the dots, below. Its room, like the minimap's anchor and
        // Fit's margin, is its box's.
        if (w >= zone.label.length * 6.2 + 24) {
            const at = zoneEyebrowAnchor(zone, geom);
            eyebrows.push({ x: wx(at.x), y: wy(at.y), label: zone.label.toUpperCase(), alpha: za });
        }
        ctx.restore();
    }

    // ---- what a number's colour fills (east-workspace#2172) ----------------------
    // A footprint a number's step fills solid hides what is under it, so it draws here: under the links and the nets that
    // run over it, and over the box a narrowing draws, which draws first then. With none the box and every footprint keep
    // their places below.
    const paintFrame = () => {
        if (effect?.frame === undefined) return;
        const pad = 10;
        const fx = wx(effect.frame.minX) - pad, fy = wy(effect.frame.minY) - pad;
        const fw = (effect.frame.maxX - effect.frame.minX) * ppu + pad * 2;
        const fh = (effect.frame.maxY - effect.frame.minY) * ppu + pad * 2;
        ctx.save();
        ctx.beginPath();
        ctx.rect(fx, fy, fw, fh);
        ctx.globalAlpha = 0.7;
        ctx.fillStyle = css(p.brandTint);
        ctx.fill();
        ctx.restore();
        ctx.save();
        ctx.setLineDash([7, 5]);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = css(p.brandSolid);
        ctx.strokeRect(fx, fy, fw, fh);
        ctx.setLineDash([]);
        ctx.restore();
    };
    // An item's footprint, under its card. Wrapped in save/restore so one drawn as context can fade (globalAlpha) /
    // desaturate (grey tint) without leaking state to the next.
    const paintFootprint = (item: DrawnItem) => {
        const footprint = getSomeorUndefined(item.footprint);
        if (footprint === undefined || footprint.type === "rect") return;
        if ((tiers.get(item.key) ?? "dot") !== "card") return;
        const isSel = selected.has(item.key);
        // Its colour by Colour by: a value's in place of its own; a number's step its inside, whole unless the app says how
        // strong, in a line of the strong rule; no value's the line alone.
        const paint = plan.paintOf(item);
        // Its status unread, its colour is the placeholders' fill, once revealed; unseen before (#1398).
        const unread = paint === undefined && statusUnread(item);
        if (unread && !placeholders) return;
        // Its colour token, else its tone, else its status's — the colour its card's dot is.
        let tint = paint === undefined ? unread ? css(p.bgSubtle) : tintOf(item.key, p.fgMuted) : paint.form === "unset" ? css(p.borderStrong) : paint.color;
        if (desatOf(item.key)) tint = css(p.fgMuted);
        const line = paint?.form === "step" ? css(p.borderStrong) : tint;
        const a = alphaOf(item.key);
        const fillAlpha = paint?.form === "unset" ? 0 : getSomeorUndefined(item.fillOpacity) ?? (paint?.form === "step" ? 1 : isSel ? 0.24 : 0.12);
        const stroke = getSomeorUndefined(item.weight) ?? (isSel ? 2.5 : 1.5);
        const fillShape = () => {
            if (paint?.form === "unset") return;
            ctx.save();
            ctx.globalAlpha = fillAlpha * a;
            ctx.fillStyle = tint;
            ctx.fill();
            ctx.restore();
        };

        ctx.save();
        ctx.globalAlpha = a;
        if (footprint.type === "circle") {
            ctx.beginPath();
            ctx.arc(wx(item.x), wy(item.y), footprint.value.radius * ppu, 0, Math.PI * 2);
            fillShape();
            ctx.lineWidth = stroke;
            ctx.strokeStyle = line;
            ctx.stroke();
        } else {
            const pts = placedVertices(item, footprint.value.vertices).map(q => ({ x: wx(q.x), y: wy(q.y), bulge: q.bulge }));
            if (pts.length > 0) {
                ctx.beginPath();
                if (footprint.type === "polygon") {
                    traceVertices(ctx, pts, true);
                    fillShape();
                    ctx.lineWidth = stroke;
                    ctx.strokeStyle = line;
                } else {
                    traceVertices(ctx, pts, false);
                    const band = footprint.value.width.type === "some" ? footprint.value.width.value * ppu : undefined;
                    const width = getSomeorUndefined(item.weight) ?? band ?? (isSel ? 2.5 : 1.5);
                    ctx.lineCap = "round";
                    // An open one has no inside: its line is the step, edged 1px either side.
                    if (paint?.form === "step") {
                        ctx.lineWidth = width + 2;
                        ctx.strokeStyle = line;
                        ctx.stroke();
                    }
                    ctx.lineWidth = width;
                    ctx.strokeStyle = tint;
                }
                ctx.stroke();
                ctx.lineCap = "butt";
            }
        }
        ctx.restore();
    };
    const solid = input.colored === undefined ? [] : visibleItems.filter((item) => {
        const footprint = getSomeorUndefined(item.footprint);
        return (footprint?.type === "circle" || footprint?.type === "polygon") && (tiers.get(item.key) ?? "dot") === "card"
            && plan.paintOf(item)?.form === "step" && (getSomeorUndefined(item.fillOpacity) ?? 1) >= 1;
    });
    if (solid.length > 0) {
        paintFrame();
        for (const item of solid) paintFootprint(item);
    }

    // ---- links and nets, in the shared links look (#1403) ------------------------
    // Each routed between the items it joins, its ends on their edges where they
    // draw at the zoom; culled by the box over every item it joins and its bends,
    // so one whose ends sit off screen but which crosses it draws (issue #57, 1e).
    // Parallel links (#180) fan into lanes, so N runs of one pair read as N.
    const lanes = parallelLanes(value.links, l =>
        !layerHidden(l.key) && centers.has(l.from) && centers.has(l.to) && l.via.length === 0);
    const itemsById = new Map(value.items.map((item) => [item.key, item] as const));
    // A pin's label, measured in the pins' font, as the marker pass and a tap measure it.
    const measure = (text: string): number => {
        ctx.save();
        ctx.font = p.labelFont;
        ctx.textRendering = "optimizeSpeed";
        const w = ctx.measureText(unjoined(text)).width;
        ctx.restore();
        return w;
    };
    const env = routeEnv({ cam, centers, items: itemsById, tiers, cardSizes: input.cardSizes, lanes, measure });
    const edges: { readonly drawn: DrawnLink | DrawnNet; readonly net: boolean; readonly geometry: EdgeGeometry }[] = [];
    for (const link of value.links) {
        if (layerHidden(link.key)) continue;   // a link in a hidden layer
        const from = centers.get(link.from), to = centers.get(link.to);
        if (!from || !to) continue;   // an end hidden (a layer, or the narrowing): no centre
        const box = pointsBbox([from, ...link.via, to]);
        if (box !== null && !bboxOverlaps(box, viewBbox)) continue;
        const geometry = linkRoutes(link, env);
        if (geometry !== undefined) edges.push({ drawn: link, net: false, geometry });
    }
    // A net (#189): one entity, many members — a hidden member drops its leg, and the whole net goes while a side has
    // none drawn or its layer is hidden. Culled by the box its bus spans (`netBox`), a bar standing off its members
    // among it, which the links' R-tree files it under too: it draws, and takes a tap, wherever its bus is (invariant 9).
    for (const net of value.nets) {
        if (layerHidden(net.key)) continue;
        const box = netBox(net, centers);
        if (box === null || !bboxOverlaps(box, viewBbox)) continue;
        const geometry = netRoutes(net, env);
        if (geometry !== undefined) edges.push({ drawn: net, net: true, geometry });
    }
    // Under every line: a match's emphasis — the brand's mark, wide (#1392) — and where a card's drop lands, the
    // brand's wash (#1390), along each run to its head's tip.
    const underline = (geometry: EdgeGeometry, width: number, style: string, alpha: number) => {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.setLineDash([]);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.lineWidth = width;
        ctx.strokeStyle = style;
        for (const run of geometry.runs) {
            ctx.beginPath();
            traceRoute(ctx, run.route, run.corner);
            ctx.stroke();
        }
        ctx.restore();
    };
    for (const edge of edges) {
        const key = edge.drawn.key, weight = edgeWeight(edge.drawn.style);
        if (emphasised(key)) underline(edge.geometry, weight + (edge.net ? 5 : 4) + ringGrow, css(p.brandMark, ringAlpha), contextAlpha(key));
        if (dropOn === key) underline(edge.geometry, weight + 10, css(p.brandSolid, 0.3), contextAlpha(key));
    }
    // Each caption — a link's label and its metric — at its route's middle, from the label zoom, kept inside the
    // canvas and stepped clear of an earlier one (`placeCaptions`).
    const captions = new Map<string, RibbonCaption>();
    if (ppu >= LINK_LABEL_MIN_PPU) {
        for (const edge of edges) {
            const text = captionText(getSomeorUndefined(edge.drawn.label), getSomeorUndefined(edge.drawn.metric));
            const middle = edge.geometry.middle;
            if (text !== undefined && middle !== undefined) captions.set(edge.drawn.key, { label: text, lx: middle.x, ly: middle.y + LINK_CAPTION_DROP });
        }
        placeCaptions([...captions.values()], 0, width);
    }
    // The links as the shared painter draws them: the muted ink — or its style's tone, drained as context — cased in
    // the paper; the selected one, then the lit one, in the strong ink, their ends ringed; a net's selected leg in the
    // strong ink; a retarget's link its `was` line while its end is dragged. Standing in for a new narrowing, each
    // caption's words draw in the third ink, its line as it is (#1398).
    const look = input.stale === true ? { ...p.links, caption: css(p.fgMuted) } : p.links;
    const selectedLeg = selectedLink?.leg;
    paintLinks(ctx, edges.map(({ drawn, geometry }): CanvasLink => {
        const key = drawn.key;
        const moved = input.was === key;
        const selected = !moved && selectedLink !== undefined && selectedLink.key === key && selectedLeg === undefined;
        const lit = !moved && input.lit === key;
        const tint = tints.get(key);
        // A leg to an item drawn as context fades with it, the net itself drawing as itself (#1392); the net's selected leg is strong.
        const own = (leg: EdgeRun["leg"]) => {
            const faded = leg !== undefined && isExcluded(leg.item) && !isExcluded(key);
            const strong = selectedLeg !== undefined && selectedLink?.key === key && leg !== undefined && leg.end === selectedLeg.end && leg.item === selectedLeg.item;
            return {
                ...(faded ? { alpha: effect!.excludedOpacity, ...(effect!.excludedDesaturate ? { ink: look.ink } : {}) } : {}),
                ...(strong ? { strong: true } : {}),
            };
        };
        const caption = captions.get(key);
        return {
            id: key,
            strokes: geometry.runs.map((run) => ({ points: run.line, width: moved ? look.wasWidth : run.width, corner: run.corner, ...own(run.leg) })),
            heads: geometry.runs.flatMap((run) => (run.head === undefined ? [] : [{ ...run.head, ...own(run.leg) }])),
            dots: geometry.dots,
            dash: drawn.style.type === "dashed" ? [6, 5] : [],
            ink: moved ? look.was : desatOf(key) || tint === undefined ? undefined : css(tint),
            alpha: contextAlpha(key),
            lit, selected,
            ends: lit || selected ? geometry.ends : [],
            caption: caption === undefined || caption.label === undefined ? undefined : { text: caption.label, x: caption.lx, y: caption.ly },
        };
    }), look);
    // A selected link's handles (#176, SC10), over it at its ends' edges, while it writes: a press there that moves
    // retargets that end.
    if (selectedLink?.editable === true) {
        const handles = edges.find((edge) => edge.drawn.key === selectedLink.key)?.geometry.handles;
        if (handles !== undefined) {
            ctx.save();
            for (const q of [handles.from, handles.to]) {
                ctx.beginPath();
                ctx.arc(q.x, q.y, 5, 0, Math.PI * 2);
                ctx.fillStyle = css(p.bgSurface);
                ctx.fill();
                ctx.lineWidth = 2;
                ctx.strokeStyle = css(p.brandSolid);
                ctx.stroke();
            }
            ctx.restore();
        }
    }

    // ---- connect-tool overlays (#176): the draft edge and the flash ----------
    // Drawn above real links, below the narrowing's frame and rings and the
    // markers. Routed through the SAME orthogonal painter as real links (shape
    // constraints). A Connect session's links and its net are drafts the
    // drawing holds (#1388), drawn as the links and nets they are.
    const routeScreen = (a: Pt, b: Pt): Pt[] =>
        orthogonalize([{ x: wx(a.x), y: wy(a.y) }, { x: wx(b.x), y: wy(b.y) }]);
    if (draftLink !== undefined) {
        // The shared drag preview (#1403): the brand's line from the item the draft runs from — off its edge — to the
        // pointer, or to the item it snaps to, onto its edge, with a head. A canConnect veto turns it DANGER, and rings
        // the forbidden marker (a card's ring is the recipe's `data-forbidden`; here the dot and label tiers').
        const vetoed = draftLink.forbiddenKey !== undefined;
        const ink = vetoed ? css(p.statusNeg) : look.preview;
        const fromShape = env.shapeOf(draftLink.fromKey);
        const toShape = draftLink.snapped && draftLink.toKey !== undefined ? env.shapeOf(draftLink.toKey) : undefined;
        let route = routeScreen(draftLink.from, draftLink.to);
        if (fromShape !== undefined) route = leaveShape(route, fromShape);
        if (toShape !== undefined) route = meetShape(route, toShape);
        const arrived = arrive(route, look.previewWidth);
        ctx.save();
        if (arrived !== undefined) {
            ctx.setLineDash([]);
            ctx.lineJoin = "round";
            ctx.lineCap = "butt";
            ctx.lineWidth = look.previewWidth;
            ctx.strokeStyle = ink;
            ctx.beginPath();
            traceRoute(ctx, arrived.line, LINK_CORNER);
            ctx.stroke();
            ctx.fillStyle = ink;
            ctx.beginPath();
            traceHead(ctx, arrived.head);
            ctx.fill();
        }
        if (vetoed) {
            const fc = centers.get(draftLink.forbiddenKey!);
            const tier = tiers.get(draftLink.forbiddenKey!) ?? "dot";
            if (fc !== undefined && tier !== "card") {
                const r = (tier === "label" ? 18 : 11) + 4;
                ctx.beginPath();
                ctx.arc(wx(fc.x), wy(fc.y), r, 0, Math.PI * 2);
                ctx.lineWidth = 2;
                ctx.strokeStyle = css(p.statusNeg, 0.75);
                ctx.stroke();
            }
        }
        ctx.restore();
    }
    if (connectFlash !== undefined && connectFlash.from !== undefined && connectFlash.to !== undefined) {
        const t = connectFlash.phase;
        const pts = routeScreen(connectFlash.from, connectFlash.to);
        ctx.save();
        ctx.lineCap = "round";
        // Draw-in: the dash offset sweeps the edge; the whole flash fades out.
        ctx.setLineDash([10, 6]);
        ctx.lineDashOffset = -t * 32;
        ctx.lineWidth = 3;
        ctx.strokeStyle = css(p.brandSolid, 0.9 * (1 - t));
        ctx.beginPath();
        traceRounded(ctx, pts, 8);
        ctx.stroke();
        // Endpoint pulse rings expand + fade on BOTH items.
        ctx.setLineDash([]);
        for (const q of [pts[0]!, pts[pts.length - 1]!]) {
            ctx.beginPath();
            ctx.arc(q.x, q.y, 6 + t * 12, 0, Math.PI * 2);
            ctx.lineWidth = 2;
            ctx.strokeStyle = css(p.brandMark, 0.8 * (1 - t));
            ctx.stroke();
        }
        ctx.restore();
    }

    // ---- the narrowing (#1392): frame the matches, then ring the matched items ---
    // Drawn between links and items so the frame sits under the markers and the
    // emphasis rings glow behind them. Card-tier emphasis is a DOM concern (the
    // React layer styles the card element); here we ring only dot / label markers.
    // A zone's, a link's and a net's are drawn with them, above.
    if (effect !== undefined) {
        if (solid.length === 0) paintFrame();
        if (effect.emphasis !== undefined) {
            for (const item of visibleItems) {
                if (!effect.matches.has(item.key)) continue;           // matched only
                const tier = tiers.get(item.key) ?? "dot";
                if (tier === "card") continue;                         // card ring is CSS
                const baseR = tier === "label" ? 18 : 11;
                ctx.save();
                ctx.beginPath();
                ctx.arc(wx(item.x), wy(item.y), baseR + ringGrow, 0, Math.PI * 2);
                ctx.lineWidth = 2;
                ctx.strokeStyle = css(p.brandMark, ringAlpha);
                ctx.stroke();
                ctx.restore();
            }
        }
    }

    // ---- the conflicts' rings: 1px of warn at the edge of each marker holding a conflict not yet chosen, and a soft
    // glow, as a card's CSS draws its own: round a dot, the edge it draws; round a labelled pin, its pill's border. ----
    const conflicted = input.conflicted;
    if (conflicted !== undefined && conflicted.size > 0) {
        ctx.save();
        ctx.font = p.labelFont;
        ctx.textRendering = "optimizeSpeed";
        ctx.lineWidth = 1;
        ctx.strokeStyle = css(p.statusWarn);
        ctx.shadowColor = css(p.statusWarn, 0.45);
        ctx.shadowBlur = 8;
        for (const item of visibleItems) {
            if (!conflicted.has(item.key)) continue;
            const tier = tiers.get(item.key) ?? "dot";
            if (tier === "card") continue;
            ctx.beginPath();
            if (tier === "dot") {
                ctx.arc(wx(item.x), wy(item.y), dotDrawnRadius(item, input) + 0.5, 0, Math.PI * 2);
            } else {
                const box = markerHitbox(item, "label", cam, (t) => ctx.measureText(unjoined(t)).width);
                if (box.kind !== "rect") continue;
                if (ctx.roundRect) ctx.roundRect(box.left - 1, box.top - 1, box.w + 2, box.h + 2, box.h / 2 + 1);
                else ctx.rect(box.left - 1, box.top - 1, box.w + 2, box.h + 2);
            }
            ctx.stroke();
        }
        ctx.restore();
    }

    // ---- item footprints (close zoom only — semantic zoom) ------------------
    const under = new Set(solid);
    for (const item of visibleItems) if (!under.has(item)) paintFootprint(item);

    // ---- item LOD markers: dots + labelled pins (cards are DOM) --------------
    // The dots not selected draw in batches (#1393), one path a look — its style, its line's width and its alpha — never
    // a save, a fill and a stroke a dot, as thousands land at the dots' zoom: first every dot's paper — a filled dot's
    // ring of it, an open dot's inside — then every dot's colour — a filled dot's, within its ring, and an open dot's
    // ring — so no dot's paper covers a neighbour's colour (ruled 26 Oct 2026, "Legible dots"). Dots packed closer than
    // their paper reaches — a hall's racks at Fit, a metre or two apart — read as their colours, the paper showing only
    // between them, never merging into a block of it; a dot on its own draws as it ever did. The colours draw a layer at
    // a time, by the severity of the colour each is drawn in (`DOT_LAYERS`, `drawnSeverity`): context under a status
    // unread, under a colour of no severity, under success, neutral, info, warning and danger, so packed dots overlap
    // with the worst colour drawn on top, never in the order they came in. Then each zone's eyebrow, over the dots, so a
    // hall they pack keeps its name. A pin draws on its own, its save and restore keeping its fade and its font from the
    // next; and what is selected draws last, over its neighbours, each on its own: the declutter keeps every other pin
    // clear of every mark, but a selected item takes its form whatever it covers. The marker a card's drop lands on
    // draws on its own too, its ring about it. Its tint — its status unread (#1398), the placeholders' fill; drained as
    // context, the muted ink — each colour's words made once a frame. The order is the plan's (`planMarkers`), which a
    // tap finds the marker drawn on top by (invariant 9).
    ctx.save();
    paintDots(ctx, plan.paperInsides);
    paintDots(ctx, plan.paperRings);
    for (const { unders, fills, rings, edges } of plan.layers) for (const batch of [unders, fills, rings, edges]) paintDots(ctx, batch);
    ctx.restore();
    // Each zone's eyebrow, over the dots, in the mono face: its words in the third ink on the canvas's paper.
    for (const brow of eyebrows) {
        ctx.save();
        ctx.globalAlpha = brow.alpha;
        ctx.font = p.eyebrowFont;
        ctx.textRendering = "optimizeSpeed";
        const label = unjoined(brow.label);
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = css(p.bgCanvas);
        ctx.fillRect(brow.x + 6, brow.y - 7, tw + 6, 12);
        ctx.fillStyle = muted;
        ctx.textBaseline = "middle";
        ctx.fillText(label, brow.x + 9, brow.y);
        ctx.restore();
    }
    for (const item of plan.alone) {
        const tier = tiers.get(item.key) ?? "dot";
        // Its status unread (#1398): its dot in the placeholders' fill once revealed, unseen before — never a status.
        const unread = statusUnread(item);
        const tint = plan.tintOf(item, unread);
        // Coloured (east-workspace#2172): in its colour at once, its alarm its edge (`dots.ts`).
        const paint = plan.paintOf(item), alarm = alarmOf(drawnSeverity(item, input.colours), p);
        const isSel = selected.has(item.key);
        const x = wx(item.x), y = wy(item.y);

        ctx.save();
        ctx.globalAlpha = alphaOf(item.key);
        const ring = statusRing(item.status);
        if (tier === "dot") {
            if (paint !== undefined) paintDot(ctx, coloredDot(paint, ring, alarm, inks), x, y);
            else if (!unread || placeholders) {
                ctx.beginPath();
                ctx.arc(x, y, MARKER_DOT_RADIUS, 0, Math.PI * 2);
                // A ring status — a tentative one — is an open ring in its tone; any other a filled dot.
                ctx.fillStyle = ring ? surface : tint;
                ctx.fill();
                ctx.lineWidth = (ring ? DOT_RING : DOT_PAPER).width;
                ctx.strokeStyle = ring ? tint : surface;
                ctx.stroke();
            }
            if (isSel) {
                // Clear of a coloured tentative one's alarm, which stands outside its ring.
                ctx.beginPath();
                ctx.arc(x, y, paint !== undefined && ring && alarm !== undefined ? 9 : 7.5, 0, Math.PI * 2);
                ctx.lineWidth = 2;
                ctx.strokeStyle = css(p.fg);
                ctx.stroke();
            }
        } else {
            // labelled pin — bounds and words come from the SHARED markerHitbox so the
            // drawn pill and the click target are identical (issue #57, P11), a long
            // label cut before an ellipsis (#1393).
            ctx.font = p.labelFont;
            ctx.textRendering = "optimizeSpeed";
            const box = markerHitbox(item, "label", cam, t => ctx.measureText(unjoined(t)).width);
            if (box.kind === "rect") {
                const { left, top, w, h, text } = box;
                ctx.beginPath();
                ctx.roundRect?.(left, top, w, h, h / 2);
                if (!ctx.roundRect) ctx.rect(left, top, w, h);
                // Its paper, or its colour's light fill, or its number's step.
                ctx.fillStyle = paint === undefined || paint.form === "unset" ? surface : paint.fill;
                ctx.fill();
                ctx.lineWidth = 1;
                ctx.strokeStyle = isSel ? css(p.fg) : css(p.borderStrong);
                ctx.stroke();
                const dot = paint === undefined ? undefined : coloredPinDot(paint, ring, alarm, inks);
                // Its dot on its item's point — its status unread, the placeholders' fill once revealed, unseen before.
                if (dot !== undefined) paintDot(ctx, dot, x, y);
                else if (!unread || placeholders) {
                    ctx.beginPath();
                    ctx.arc(x, y, ring ? PIN_DOT_W / 2 - 0.75 : PIN_DOT_W / 2, 0, Math.PI * 2);
                    if (ring) {
                        ctx.lineWidth = 1.5;
                        ctx.strokeStyle = tint;
                        ctx.stroke();
                    } else {
                        ctx.fillStyle = tint;
                        ctx.fill();
                    }
                }
                // Its words after its dot, in the ink its step takes; with no dot, in the middle of the pill, which is no narrower.
                const words = unjoined(text), lead = dot?.length === 0 ? (w - ctx.measureText(words).width) / 2 : PIN_PAD_X + PIN_DOT_W + PIN_GAP;
                ctx.fillStyle = paint?.form === "step" ? paint.ink : wordsInk;
                ctx.textBaseline = "middle";
                ctx.fillText(words, left + lead, y);
            }
        }
        ctx.restore();
        // The marker a card's drop lands on (#1390): a brand ring about it, wider than a selection's.
        if (dropOn === item.key) {
            ctx.save();
            ctx.beginPath();
            ctx.arc(x, y, (tier === "label" ? 18 : 11) + 4, 0, Math.PI * 2);
            ctx.lineWidth = 2.5;
            ctx.strokeStyle = css(p.brandSolid);
            ctx.stroke();
            ctx.restore();
        }
    }

    // ---- where a template's item or a backlog row lands (#1390) --------------
    // A ring at the drop point, over every marker: the item's centre once it lands.
    if (dropMark?.kind === "point") {
        const x = wx(dropMark.x), y = wy(dropMark.y);
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, 8, 0, Math.PI * 2);
        ctx.lineWidth = 2;
        ctx.strokeStyle = css(p.brandSolid);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, y, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = css(p.brandSolid);
        ctx.fill();
        ctx.restore();
    }
}
