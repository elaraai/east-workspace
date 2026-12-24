/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { describe, expect, test } from "vitest";
import {
    HOURS_W, LANE_LEAST, LANE_MOST, LANE_NARROW, PANEL_RAIL, ROWS_LEAST, fitPanels, laneWidths, openPanel, panelSide, panelsAcross, panelsLeast, showPanels, shownPanels, togglePanel,
    type PanelLayout, type PanelRoom, type PanelsRoom, type PanelsView,
} from "./panels.js";

/** Three lanes, twelve rows, three lanes: a lane panel either side of the one that holds. */
const THREE: readonly PanelRoom[] = [{ id: "west", lanes: 3, table: 716 }, { id: "rows", lanes: undefined, table: 660 }, { id: "east", lanes: 3, table: 644 }];
const TWO = THREE.slice(0, 2);
const GUTTER = 12, NONE = () => false;
/** Every set of panels with one in it. */
const sets = (panels: readonly PanelRoom[]) => Array.from({ length: (1 << panels.length) - 1 }, (_, i) => panels.filter((_p, k) => ((i + 1) >> k) & 1).map(p => p.id));
const LAYOUTS: readonly PanelLayout[] = ["timeline", "table"];
const WIDTHS = Array.from({ length: 60 }, (_, i) => 300 + 40 * i);
const lanesOf = (n: number) => HOURS_W + n * LANE_LEAST + GUTTER;

describe("what a set of panels takes", () => {
    test("a lane panel its hours, its lanes and its scrollbar; the panel that holds its labels and four bins; a rail for a folded one, a channel between two open", () => {
        expect(panelsLeast(THREE, ["west"], "timeline", GUTTER)).toBe(lanesOf(3) + 2 * PANEL_RAIL);
        expect(panelsLeast(THREE, ["west", "rows"], "timeline", GUTTER)).toBe(lanesOf(3) + PANEL_RAIL + ROWS_LEAST + PANEL_RAIL);
        expect(panelsLeast(THREE, ["west", "rows", "east"], "timeline", GUTTER)).toBe(2 * lanesOf(3) + 2 * PANEL_RAIL + ROWS_LEAST);
        // Two that are not neighbours have the rail between them, and no channel.
        expect(panelsLeast(THREE, ["west", "east"], "timeline", GUTTER)).toBe(2 * lanesOf(3) + PANEL_RAIL);
    });
    test("in the Table, the columns' own least widths, and no channel", () => {
        expect(panelsLeast(THREE, ["west", "rows"], "table", GUTTER)).toBe(716 + 660 + PANEL_RAIL);
    });
});

describe("every set of open panels, at every width, in both layouts", () => {
    for (const layout of LAYOUTS) {
        test(`${layout}: what is left fits or is one panel, keeps the one opened, and folds nothing that fitted`, () => {
            for (const panels of [TWO, THREE]) for (const open of sets(panels)) for (const keep of open) for (const room of WIDTHS) {
                const left = fitPanels(panels, open, keep, room, layout, GUTTER, NONE);
                expect(left).toContain(keep);
                expect(left.every(id => open.includes(id))).toBe(true);
                expect(left.length === 1 || panelsLeast(panels, left, layout, GUTTER) <= room).toBe(true);
                if (panelsLeast(panels, open, layout, GUTTER) <= room) expect(left).toEqual(open);
            }
        });
    }
    test("the open panels, the rails and the channels fill the room exactly, wherever they fit it", () => {
        for (const panels of [TWO, THREE]) for (const open of sets(panels)) for (const room of WIDTHS) {
            if (panelsLeast(panels, open, "timeline", GUTTER) > room) continue;
            const widths = laneWidths(panels, open, room, GUTTER), holds = open.includes("rows");
            const lanes = panels.filter(p => p.lanes !== undefined && open.includes(p.id)).reduce((n, p) => n + HOURS_W + p.lanes! * widths.get(p.id)! + GUTTER, 0);
            const channels = panels.filter((p, i) => i > 0 && open.includes(p.id) && open.includes(panels[i - 1]!.id)).length * PANEL_RAIL;
            // The panel that holds has the rest of the room, never under its least; with none open the others fill it.
            const rest = room - lanes - channels - (panels.length - open.length) * PANEL_RAIL;
            if (holds) expect(rest).toBeGreaterThanOrEqual(ROWS_LEAST - 1e-6); else expect(rest).toBeCloseTo(0, 6);
            for (const w of widths.values()) expect(w >= LANE_LEAST && (!holds || w <= LANE_MOST)).toBe(true);
            // Every lane is as wide, whichever panel it is in.
            expect(new Set(widths.values()).size).toBeLessThanOrEqual(1);
        }
    });
    test("a panel alone, with no folded one to draw a rail beside it, fills the room by itself", () => {
        for (const panel of THREE.filter(p => p.lanes !== undefined)) for (const room of WIDTHS) {
            if (lanesOf(panel.lanes!) > room) continue;
            expect(HOURS_W + panel.lanes! * laneWidths([panel], [panel.id], room, GUTTER).get(panel.id)! + GUTTER).toBeCloseTo(room, 6);
            // Folded ones beside it take their rails off its lanes.
            const beside = HOURS_W + panel.lanes! * laneWidths(THREE, [panel.id], room, GUTTER).get(panel.id)! + GUTTER;
            if (lanesOf(panel.lanes!) + 2 * PANEL_RAIL <= room) expect(beside).toBeCloseTo(room - 2 * PANEL_RAIL, 6);
        }
    });
    test("where one shows at a time, its lanes share a room too narrow for them at 96px, down to 72 each; under that they scroll", () => {
        for (const lanes of [1, 2, 3, 5]) for (let room = 200; room < 480; room += 7) {
            const width = laneWidths([{ id: "west", lanes, table: 716 }], ["west"], room, GUTTER, LANE_NARROW).get("west")!, share = (room - HOURS_W - GUTTER) / lanes;
            expect(width).toBeCloseTo(Math.max(LANE_NARROW, share), 6);
        }
    });
});

describe("what folds first", () => {
    const tight = panelsLeast(THREE, ["west", "rows"], "timeline", GUTTER);
    test("the panel farthest from the one kept", () => {
        expect(fitPanels(THREE, ["west", "rows", "east"], "west", tight, "timeline", GUTTER, NONE)).toEqual(["west", "rows"]);
        expect(fitPanels(THREE, ["west", "rows", "east"], "east", tight, "timeline", GUTTER, NONE)).toEqual(["rows", "east"]);
    });
    test("of two as far, the one without the selection; then the right one", () => {
        const from = (selected: (id: string) => boolean) => fitPanels(THREE, ["west", "rows", "east"], "rows", tight, "timeline", GUTTER, selected);
        expect(from(NONE)).toEqual(["west", "rows"]);
        expect(from(id => id === "west")).toEqual(["west", "rows"]);
        expect(from(id => id === "east")).toEqual(["rows", "east"]);
    });
});

describe("the side a panel folds to: away from the open ones", () => {
    test.each([
        [["west"], ["start", "end", "end"]], [["rows"], ["start", "end", "end"]], [["east"], ["start", "start", "end"]],
        [["west", "rows"], ["start", "end", "end"]], [["rows", "east"], ["start", "start", "end"]], [["west", "rows", "east"], ["start", "end", "end"]],
    ])("%j open: %j", (open, sides) => {
        expect(THREE.map((_, i) => panelSide(THREE, open, i))).toEqual(sides);
    });
});

describe("what the viewer opened", () => {
    const wide = 4000;
    const at = (room: number, layout: PanelLayout = "timeline", selected: (id: string) => boolean = NONE): PanelsRoom => ({ panels: THREE, layout, room, gutter: GUTTER, selected, single: false });
    const view: PanelsView = { timeline: ["west", "rows"], table: ["west"], last: "rows" };

    test("a press opens a folded panel and folds an open one; the only one open stays", () => {
        const three = togglePanel(view, "east", at(wide));
        expect([shownPanels(three, at(wide)), three.last]).toEqual([["west", "rows", "east"], "east"]);
        const one = togglePanel(togglePanel(three, "east", at(wide)), "west", at(wide));
        expect(shownPanels(one, at(wide))).toEqual(["rows"]);
        expect(togglePanel(one, "rows", at(wide))).toBe(one);
    });

    test("one opened without room folds the farthest for good; a narrower room folds only while it lasts", () => {
        const two = panelsLeast(THREE, ["west", "rows"], "timeline", GUTTER);
        const moved = openPanel(view, "east", at(two));
        expect(moved.timeline).toEqual(["rows", "east"]);
        expect(shownPanels(moved, at(wide))).toEqual(["rows", "east"]);
        const narrowed = shownPanels(view, at(ROWS_LEAST));
        expect(narrowed).toEqual(["rows"]);
        expect(shownPanels(view, at(wide))).toEqual(["west", "rows"]);
    });

    test("a press while a panel is folded for want of room starts from what shows", () => {
        // `west` does not fit here; folding is refused for `rows`, the only one the viewer sees open.
        expect(togglePanel(view, "rows", at(ROWS_LEAST))).toBe(view);
    });

    test("where one shows at a time, a press shows another in its place, and what was open is open again with room for it", () => {
        const one: PanelsRoom = { ...at(400), single: true };
        expect(shownPanels(view, one)).toEqual(["rows"]);
        const west = togglePanel(view, "west", one);
        expect([shownPanels(west, one), shownPanels(west, at(wide))]).toEqual([["west"], ["west", "rows"]]);
        // One that was folded is open beside them from then on.
        const east = openPanel(west, "east", one);
        expect([shownPanels(east, one), shownPanels(east, at(wide))]).toEqual([["east"], ["west", "rows", "east"]]);
        expect(togglePanel(east, "east", one)).toBe(east);
    });

    test("each layout keeps its own, the panel opened last open in both", () => {
        const across = panelsAcross(view, "table");
        expect([shownPanels(across, at(wide, "table")), shownPanels(across, at(wide))]).toEqual([["west", "rows"], ["west", "rows"]]);
        expect(panelsAcross(across, "timeline")).toBe(across);
    });

    test("a panel the board no longer has is dropped, and with none left the first is open", () => {
        expect(shownPanels({ timeline: ["gone", "rows"], table: [], last: "gone" }, at(wide))).toEqual(["rows"]);
        expect(shownPanels({ timeline: ["gone"], table: [], last: "gone" }, at(wide))).toEqual(["west"]);
    });
});

describe("the panels something is about to change, shown before it does", () => {
    const at = (room: number, layout: PanelLayout = "timeline", panels = THREE): PanelsRoom => ({ panels, layout, room, gutter: GUTTER, selected: NONE, single: false });
    /** A view with these open, whichever the layout. */
    const having = (open: readonly string[]): PanelsView => ({ timeline: open, table: open, last: open[0]! });

    test("whatever is open, and however much room there is, what was asked for shows wherever it fits by itself, and what was open beside it stays where there is room for both", () => {
        for (const layout of LAYOUTS) for (const panels of [TWO, THREE]) for (const open of sets(panels)) for (const ids of sets(panels)) for (const room of WIDTHS) {
            const where = at(room, layout, panels), now = showPanels(having(open), ids, where), shown = shownPanels(now, where), said = `${layout} ${open.join()} → ${ids.join()} in ${room}`;
            if (panelsLeast(panels, ids, layout, GUTTER) <= room) for (const id of ids) expect(shown, said).toContain(id);
            if (panelsLeast(panels, [...new Set([...open, ...ids])], layout, GUTTER) <= room) for (const id of open) expect(shown, said).toContain(id);
            expect(shown.length, said).toBeGreaterThan(0);
        }
    });

    test("showing already, or none of the board's, the view is the one it was; the other layout's is kept", () => {
        const view = having(["west", "rows"]);
        expect(showPanels(view, ["rows"], at(3000))).toBe(view);
        expect(showPanels(view, ["gone"], at(3000))).toBe(view);
        expect(showPanels(view, ["east"], at(3000)).table).toBe(view.table);
    });

    test("one panel, or a pair, folds what was open rather than give way to it; the whole board opens what fits beside what is open", () => {
        const pair = panelsLeast(THREE, ["rows", "east"], "timeline", GUTTER);
        expect(shownPanels(showPanels(having(["west"]), ["rows", "east"], at(pair)), at(pair))).toEqual(["rows", "east"]);
        expect(shownPanels(showPanels(having(["west"]), ["west", "rows", "east"], at(pair)), at(pair))).toContain("west");
    });
});
