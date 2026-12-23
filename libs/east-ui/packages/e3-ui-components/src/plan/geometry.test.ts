/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the Plan's modules load east-ui-components' entry,
 * which needs one as it loads (#1177).
 */

/**
 * The Plan's ONE geometry table (#817): the model computes row heights from
 * it, and the recipe reads the same numbers as the CSS variables the canvas
 * writes — so a height can no longer be one number in the model and another
 * in the recipe.
 */

import { describe, test, expect } from "vitest";
import { none, variant } from "@elaraai/east";
import { planSlotRecipe } from "@elaraai/east-ui-components/internal";
import { PLAN_GEOMETRY, PLAN_GUTTER_VAR, planGeometry, planGeometryStyle, planGeometryVar, type PlanGeometry } from "./geometry.js";
import { rowHeight, type PlanRowValue } from "./model.js";

/** Every `var(--plan-…)` a style object reads, however deep. */
function varsIn(style: unknown, out = new Set<string>()): Set<string> {
    if (typeof style === "string") {
        for (const m of style.matchAll(/var\((--plan-[a-z-]+)\)/g)) out.add(m[1]!);
    } else if (style !== null && typeof style === "object") {
        for (const v of Object.values(style)) varsIn(v, out);
    }
    return out;
}

const v = (key: keyof PlanGeometry) => `var(${planGeometryVar(key)})`;
const slot = (name: string) => (planSlotRecipe.base as Record<string, Record<string, unknown>>)[name]!;

describe("the Plan geometry table (#817)", () => {
    test("the canvas writes every entry as its variable, in px", () => {
        const style = planGeometryStyle(PLAN_GEOMETRY.default);
        expect(Object.keys(style)).toHaveLength(Object.keys(PLAN_GEOMETRY.default).length);
        expect(style["--plan-row-h"]).toBe("32px");
        expect(style["--plan-strip-mark-h"]).toBe("7px");
        expect(style["--plan-heat-inset-h"]).toBe("3px");
        expect(planGeometryStyle(PLAN_GEOMETRY.dense)["--plan-row-h"]).toBe("24px");
        // A width — its key ends `Width` — is written `-w` (#1258); a bar shrinks to its real duration down to 4px (#1816).
        expect(style["--plan-bar-min-w"]).toBe("4px");
        expect(style["--plan-mark-dot-w"]).toBe("10px");
        expect(style["--plan-mark-triangle-h"]).toBe("9px");
        expect([planGeometryVar("chipMinWidth"), planGeometryVar("markTriangle")]).toEqual(["--plan-chip-min-w", "--plan-mark-triangle-h"]);
    });

    test("every geometry variable the recipe reads is one the canvas writes", () => {
        // The table's, and the gutter's width beside it (#1680's review), which its rule and the rows' template read.
        const written = new Set([...Object.keys(planGeometryStyle(PLAN_GEOMETRY.default)), PLAN_GUTTER_VAR]);
        const read = varsIn(planSlotRecipe.base);
        expect(read.size).toBeGreaterThan(15);
        expect([...read].filter((name) => !written.has(name))).toEqual([]);
        // The gutter's handle lies inside the gutter, its right edge the gutter's, under either pointer: never over the
        // plot, whose cells keep their taps to their first pixel (#1680's review).
        const handle = slot("gutterHandle");
        const coarse = handle._coarse as Record<string, unknown>;
        expect(handle.left).toBe(`calc(var(${PLAN_GUTTER_VAR}) - ${String(handle.width)})`);
        expect(coarse.left).toBe(`calc(var(${PLAN_GUTTER_VAR}) - ${String(coarse.width)})`);
    });

    test("each height the model also computes is drawn from its variable, never a pixel literal", () => {
        // The rule under a row sits inside its height — its plot cell, where
        // the link ribbons centre on its bars, is the row less it (#818).
        expect(slot("row").borderBottomWidth).toBe(v("rule"));
        // A group band — and a links focus's band, which wears its look (#1680's review).
        expect(slot("groupBand").minHeight).toBe(v("group"));
        expect(slot("toneCell").height).toBe(v("stripMark"));
        // A span bar — a parent's folded or open, what it rolls up its bands — and one in a strip (#1258).
        expect(slot("bar").height).toBe(v("bar"));
        expect(slot("bar")["&[data-rolled]"]).toBeUndefined();
        expect((slot("bar")["&[data-ctx]"] as Record<string, unknown>).height).toBe(v("stripMark"));
        expect((slot("tile")["&[data-ctx]"] as Record<string, unknown>).height).toBe(v("stripMark"));
        expect((slot("cardChip")["&[data-ctx]"] as Record<string, unknown>).height).toBe(v("stripMark"));
        expect((slot("heatCell")["&[data-ctx]"] as Record<string, unknown>).height).toBe(v("stripMark"));
        expect(slot("rollBand").height).toBe(v("rollBar"));
        expect(slot("heatCell").top).toBe(v("heatInset"));
        expect(slot("heatCell").bottom).toBe(v("heatInset"));
        expect(slot("heatCell").minHeight).toBe(v("heatCellMin"));
        expect(slot("tile").height).toBe(v("tile"));
        expect(slot("cardChip").height).toBe(v("chip"));
        expect(slot("weightBar").height).toBe(v("weight"));
        expect(slot("weightBar").background).toBe("bg.subtle");
        expect(slot("weightFill").left).toBe(0);
        expect(slot("weightLabel").fontSize).toBe("10.5px");
        expect(slot("segmentTrack").height).toBe(v("segment"));
        expect(slot("brushRow").height).toBe(v("brush"));
        expect(slot("horizonLens").height).toBe(v("lens"));
        expect(slot("ruler").height).toBe(v("ruler"));
        expect(slot("narrowRuler").height).toBe(v("ruler"));
        // Two-band time ruler keeps period names at the top, day headers at the bottom, and seam chips compact (#1818).
        expect(slot("rulerTick")["[data-slot='ruler'][data-time] [data-plan-ruler='units'] > &"]).toMatchObject({ alignItems: "flex-start" });
        expect(slot("rulerTick")["[data-slot='ruler'][data-time] [data-plan-ruler='ticks'] > &"]).toMatchObject({ alignItems: "flex-end" });
        expect(slot("cursorChip").lineHeight).toBe("11px");
        expect(slot("nowChip")["&[data-yielded]"]).toEqual({ visibility: "hidden" });
        // The footer is the frame's, every builder's 28px rail (east-workspace#1748): the Plan draws none of its own, and
        // its table holds no height for one.
        expect((planSlotRecipe.base as Record<string, unknown>).footer).toBeUndefined();
        expect("footer" in PLAN_GEOMETRY.default).toBe(false);
        // An unloaded run's rows are the canvas's rows (#1398, CL2): the rule inside their height, as a row's.
        expect(slot("runRow").borderBottomWidth).toBe(v("rule"));
    });

    test("each width a link's end meets an element by is drawn from its variable, never a pixel literal (#1258)", () => {
        // The narrowest bar and chip; a bucket cell has none, its day's room on whole pixels, which the links share (#1735).
        expect(slot("bar").minWidth).toBe(v("barMinWidth"));
        expect(slot("cardChip").minWidth).toBe(v("chipMinWidth"));
        expect(slot("cell").minWidth).toBeUndefined();
        // A tile's padding gives way to its slot, first to its icon — drawn at the table's width — so a tile at its
        // floor holds it; a `+n`'s to its count, and with none given to the least a tile draws, which its slots read too
        // (#1276). The table's width is the tile's own icon's: a loaded one's source's tag may hold one of its own size
        // (east-workspace#2079).
        const tile = slot("tile");
        expect(String(tile.paddingInline)).toContain(v("tileIconWidth"));
        expect(tile["& > svg"]).toMatchObject({ width: v("tileIconWidth"), height: v("tileIconWidth") });
        expect(String(slot("tileMore").paddingInline)).toContain(`var(--plan-count-w, ${v("tileLeastWidth")})`);
        // A tile at its floor has room for its icon between its state's borders, and a `+n` there for a count of one figure.
        const g = PLAN_GEOMETRY.default;
        expect(g.tileMinWidth).toBeGreaterThanOrEqual(g.tileIconWidth + g.tileLeastWidth);
        expect(g.tileMinWidth).toBeGreaterThanOrEqual(2 * g.tileGlyphWidth);
        // Each mark's glyph: the dot, an event row's diamond, the triangle (its
        // borders are its size), and the icon's box.
        expect([slot("milestoneDot").width, slot("milestoneDot").height]).toEqual([v("markDotWidth"), v("markDotWidth")]);
        const markDiamond = slot("diamond")["&[data-mark]"] as Record<string, unknown>;
        expect([markDiamond.width, markDiamond.height]).toEqual([v("markDiamondWidth"), v("markDiamondWidth")]);
        const half = `calc(${v("markTriangleWidth")} / 2)`;
        expect([slot("exceptionTri").borderLeftWidth, slot("exceptionTri").borderRightWidth, slot("exceptionTri").borderBottomWidth])
            .toEqual([half, half, v("markTriangle")]);
        expect([slot("markIcon").width, slot("markIcon").height]).toEqual([v("markIconWidth"), v("markIconWidth")]);
    });

    test("a bar's label is laid out from the table as the recipe draws it: its padding gives way below twice its width so short runs draw at real width, keeping state edges invariant and expanding the hit halo on narrow bars (#1680's review, #1816)", () => {
        const g = PLAN_GEOMETRY.default;
        const bar = slot("bar");
        // The padding gives way to half the drawn bar width below twice the full padding, and gives up a state's border
        // (`--state-edge`), so short runs draw at their real width down to `--plan-bar-min-w` while keeping the interior
        // room invariant across resting/drafted/proposed states.
        const pad = `max(0px, calc(min(${v("barPadWidth")}, max(${v("barMinWidth")}, var(--bar-w, 100%)) / 2) - var(--state-edge, 0px)))`;
        expect(bar.paddingBlock).toBe(0);
        expect(bar.paddingInline).toBe(pad);
        expect(bar.columnGap).toBe(`${g.barGapWidth}px`);
        expect(bar["&[data-locked]"]).toEqual({ cursor: "default" });
        // A narrow bar keeps its visual box at its true width while its transparent `::before` halo stays pointer-hittable
        // inside its own row and its resize edges shift outward beside the bar ends so the centre stays clickable/movable.
        const narrow = bar["&[data-narrow]"] as Record<string, unknown>;
        expect(narrow.overflow).toBe("visible");
        expect(narrow["&::before"]).toMatchObject({
            left: "calc(-1 * var(--bar-hit-l, 0px))",
            right: "calc(-1 * var(--bar-hit-r, 0px))",
            height: `max(100%, calc(${v("row")} - ${v("rule")}))`,
        });
        const narrowEdge = slot("moveEdge")["[data-narrow] > &"] as Record<string, unknown>;
        expect(narrowEdge).toMatchObject({ width: "5px" });
        expect(narrowEdge["&[data-plan-edge='start']"]).toMatchObject({ left: "-4px" });
        expect(narrowEdge["&[data-plan-edge='end']"]).toMatchObject({ right: "-4px" });
        expect((planSlotRecipe.base as Record<string, unknown>).lock).toBeUndefined();
        expect(slot("barLabel")["[data-locked] > &"]).toBeUndefined();
        expect(Object.keys(slot("barLabel")).filter((k) => k.startsWith("@container"))).toEqual(["@container (width < 2ch)"]);
    });

    test("a standalone +n chip draws solid from theme tokens while a +n beside tiles stays faint, and wears the selection ring when holding a selected event (#1814)", () => {
        const more = slot("tileMore");
        expect({ background: more.background, color: more.color }).toEqual({ background: "bg.surface", color: "fg.muted" });
        expect(more["&[data-alone]"]).toMatchObject({ background: "fg.subtle", color: "bg.surface" });
        expect(more["&[data-no-room]"]).toMatchObject({ insetInline: 0, paddingInline: 0 });
        expect(more["&[data-selected]"]).toEqual({ outline: "1.5px solid", outlineColor: "brand.solid", outlineOffset: "0.5px" });
        expect(more["&[data-no-room][data-selected]"]).toEqual({ outlineOffset: "-1.5px" });
    });

    test("density is geometry — the recipe carries no density variant", () => {
        expect(planSlotRecipe.variants).toBeUndefined();
        expect(planSlotRecipe.defaultVariants).toBeUndefined();
    });

    test("dense tightens the shared row, the heat row with it and the bars in it; every other height holds", () => {
        const differ = (Object.keys(PLAN_GEOMETRY.default) as (keyof PlanGeometry)[])
            .filter((key) => PLAN_GEOMETRY.default[key] !== PLAN_GEOMETRY.dense[key]);
        expect(differ.sort()).toEqual(["bar", "heatRow", "row"]);
        // A heat row is the standard single-line row at either density (#949).
        expect(PLAN_GEOMETRY.default.heatRow).toBe(PLAN_GEOMETRY.default.row);
        expect(PLAN_GEOMETRY.dense.heatRow).toBe(PLAN_GEOMETRY.dense.row);
        expect(planGeometry(true)).toBe(PLAN_GEOMETRY.dense);
        expect(planGeometry(false)).toBe(PLAN_GEOMETRY.default);
    });

    test("rowHeight reads the density's table", () => {
        const row = {
            key: "r", parent: none,
            gutter: { label: "R", id: false, sub: none, value: none, meta: none, stacked: false, swatches: [] },
            kind: variant("span", { runs: [], decisions: [], ports: [], rollup: none }),
            collapsed: false, pinned: false, height: none, status: none, expand: none,
        } as unknown as PlanRowValue;
        const at = (dense: boolean) => rowHeight({ row, depth: 0, collapsed: false }, dense, new Set());
        expect(at(false)).toBe(PLAN_GEOMETRY.default.row);
        expect(at(true)).toBe(PLAN_GEOMETRY.dense.row);
    });
});
