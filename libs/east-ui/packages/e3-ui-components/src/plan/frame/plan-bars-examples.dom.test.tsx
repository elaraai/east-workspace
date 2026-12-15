/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Stacked vertical bar cells (`Plan.barCells`, #1983) mounted on real e3:
 * - `planBarCells` (whole-record): collapsed depot groups render outlined
 *   stacked bar cells with proportional slices, warn/over rings, accessible
 *   breakdown labels, and a deduplicated docked bottom legend whose hover
 *   highlights matching stages across mounted bars; opening a depot hides its
 *   summary strip and reveals its child bay rows' stacked bars.
 * - `planPagedBarCells` (paged + `index.nestedSeries.values()`): renders the
 *   same stacked bars scaled per row against each depot/bay's `capacity` while
 *   never reading the record whole.
 */

import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";
import type { TreePath } from "@elaraai/e3-types";
import * as ex from "@elaraai/e3-ui/examples/plan/plan-bars";
import { boundFrame, frameScrolls } from "../../sheet/frame.test-utils.js";
import { entry, planHarness, rowAt, settle, slot } from "./harness.test-utils.js";

const h = planHarness({ "plan/plan-bars": ex });

let restore: (() => void)[] = [];
beforeEach(() => { restore = [boundFrame(700), frameScrolls()]; });
afterEach(() => { for (const undo of restore.reverse()) undo(); });

const bandOf = (main: HTMLElement, name: string) => [...main.querySelectorAll<HTMLElement>("[data-plan-group]")]
    .find((band) => band.querySelector("[data-plan-gutter='label']")?.textContent === name);

const barCellsOf = (el: Element | null | undefined) =>
    [...(el?.querySelectorAll<HTMLElement>("[data-plan-bar-cell]") ?? [])];

describe("Plan.barCells on e3 (#1983)", () => {
    test("planBarCells: collapsed depot groups draw outlined stacked bars with warn/over rings, docked legend hover highlighting, and expand to bay stacked bars", async () => {
        const { container: c } = await h.mount(ex.planBarCells);
        await settle();
        const main = slot(c, "main") ?? c;
        expect([...c.querySelectorAll("[data-plan-diagnostic],[data-plan-error],[role='alert']")].map((el) => el.textContent ?? "")).toEqual([]);

        // Folded to start: all three depots render 14 daily stacked bar cells.
        await waitFor(() => {
            for (const name of ["North depot", "Central depot", "South depot"]) {
                expect(barCellsOf(bandOf(main, name)).length, name).toBeGreaterThanOrEqual(14);
            }
        }, { timeout: 10_000 });

        const north = bandOf(main, "North depot")!;
        const northBars = barCellsOf(north);
        // Capacity outline is enabled when max is provided.
        expect(northBars.every((bar) => bar.hasAttribute("data-outline"))).toBe(true);
        // Day index 3 has both N1 and N2 at 106% of capacity -> over ring on North depot.
        expect(northBars.some((bar) => bar.hasAttribute("data-over"))).toBe(true);
        // Every cell renders all 4 ordered stage slices bottom-to-top.
        const firstSlices = [...northBars[0]!.querySelectorAll<HTMLElement>("[data-bar-stage]")].map((s) => s.getAttribute("data-bar-stage"));
        expect(firstSlices).toEqual(["paper", "board", "ink", "packaging"]);
        // Accessible label carries the breakdown (total, capacity, percentage, stages).
        const label = northBars[0]!.getAttribute("aria-label") ?? "";
        expect(label).toContain("Paper");
        expect(label).toContain("Board");
        expect(label).toContain("Ink");
        expect(label).toContain("Packaging");
        expect(label).toContain("200");

        // Docked bottom legend mounts once with deduplicated stages and title.
        const legend = main.querySelector<HTMLElement>("[data-plan-bar-legend]");
        expect(legend).not.toBeNull();
        expect(legend!.querySelector("[data-plan-bar-legend-title]")?.textContent).toBe("Stock by material");
        const legendButtons = [...legend!.querySelectorAll<HTMLElement>("[data-plan-bar-stage]")];
        expect(legendButtons.map((b) => b.getAttribute("data-plan-bar-stage"))).toEqual(["paper", "board", "ink", "packaging"]);

        // Hovering a legend stage dims non-matching slices and highlights the matching stage.
        fireEvent.pointerEnter(legendButtons[0]!);
        expect(northBars[0]!.querySelector("[data-bar-stage='paper']")?.hasAttribute("data-dim")).toBe(false);
        expect(northBars[0]!.querySelector("[data-bar-stage='board']")?.hasAttribute("data-dim")).toBe(true);
        expect(northBars[0]!.querySelector("[data-bar-stage='ink']")?.hasAttribute("data-dim")).toBe(true);
        expect(northBars[0]!.querySelector("[data-bar-stage='packaging']")?.hasAttribute("data-dim")).toBe(true);
        fireEvent.pointerLeave(legendButtons[0]!);
        expect(northBars[0]!.querySelectorAll("[data-bar-stage][data-dim]").length).toBe(0);

        // Expanding North depot hides its summary strip and reveals its child bay rows' stacked bars.
        fireEvent.click(north);
        await settle();
        const bayN1 = () => main.querySelector(rowAt(entry("bays", "Z-1", "N1")));
        await waitFor(() => expect(barCellsOf(bayN1()).length).toBeGreaterThanOrEqual(14), { timeout: 10_000 });
        expect(barCellsOf(bandOf(main, "North depot"))).toEqual([]);
        // Bay N1's cells are interactive data cells (`data-cell`) with `data-plan-bar-cell`.
        expect(barCellsOf(bayN1())[0]!.hasAttribute("data-cell")).toBe(true);
        expect(barCellsOf(bayN1())[0]!.getAttribute("aria-label")).toContain("120");
    });

    test("planPagedBarCells: paged record reads cells through nestedSeries without reading the record whole, scaling per row", async () => {
        const { container: c } = await h.mount(ex.planPagedBarCells);
        await settle();
        const main = slot(c, "main") ?? c;
        expect([...c.querySelectorAll("[data-plan-diagnostic],[data-plan-error],[role='alert']")].map((el) => el.textContent ?? "")).toEqual([]);

        await waitFor(() => {
            for (const name of ["North depot", "Central depot", "South depot"]) {
                expect(barCellsOf(bandOf(main, name)).length, name).toBeGreaterThanOrEqual(14);
            }
        }, { timeout: 10_000 });

        const north = bandOf(main, "North depot")!;
        expect(barCellsOf(north).some((bar) => bar.hasAttribute("data-over"))).toBe(true);
        expect(barCellsOf(north)[0]!.getAttribute("aria-label")).toContain("200");

        // Never read whole: paged record reads only pages + nestedSeries index cells.
        const depots = (ex.planPagedDepotZones.path as TreePath).map((step) => step.value).join(".");
        const inTime = ex.planPagedDepotZones.indexes.plan_paged_depot_zones_in_time.name;
        expect(h.readKinds(depots)).not.toContain("read");
        expect(h.readKinds(depots, inTime)).toEqual(expect.arrayContaining(["find", "runs"]));

        // Expand North depot and verify Bay N1 loads its per-bay stacked bars (capacity 120) without whole read.
        fireEvent.click(north);
        await settle();
        const bayN1 = () => main.querySelector(rowAt(entry("bays", "Z-1", "N1")));
        await waitFor(() => expect(barCellsOf(bayN1()).length).toBeGreaterThanOrEqual(14), { timeout: 10_000 });
        expect(barCellsOf(bayN1())[0]!.getAttribute("aria-label")).toContain("120");
        expect(h.readKinds(depots)).not.toContain("read");
    });
});
