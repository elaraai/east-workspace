/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * Row-spanning cells on SnapGrid and Studio (#1868), measured in a real browser:
 *
 * - At 1440 px and 1024 px (≥ 960 px): the spanning cell's top aligns with its
 *   row's top and its bottom aligns with the last spanned row's bottom (±0.5 px);
 *   cells beside it start at its right edge + 12 px; rows sit 12 px apart; no
 *   cells overlap.
 * - At 768 px and 600 px (480–959 px): the spanning cell drops its row span and
 *   lays out identically to normal medium-tier flow (no overlap, 12 px gaps).
 * - At 390 px (< 480 px) and on the mobile project: every cell is full width,
 *   stacked in reading order with 12 px gaps and no overlap.
 * - A grid with no `through` draws no `[data-snap-grid-run]`.
 * - Studio's `studioSupportDesk` example renders its row-spanning list beside
 *   stacked detail visuals on desktop, and stacks them cleanly on mobile.
 *
 * Run: `pnpm exec playwright test snap-grid-reach --project desktop --project mobile`.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { test } from "./kept-page";
import { settled } from "./settle";

interface CellBox { x: number; y: number; w: number; h: number }

const spanWidth = (width: number, span: number, gap = 12) => Math.round((((width - 11 * gap) / 12) * span + (span - 1) * gap) * 10) / 10;
const overlap = (a: CellBox, b: CellBox) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
const anyOverlap = (list: readonly CellBox[]) => list.some((a, i) => list.slice(i + 1).some((b) => overlap(a, b)));

async function openExampleGrid(page: Page, hash: string): Promise<Locator> {
    await page.goto(`/?theme=light#${hash}`);
    await page.waitForSelector("header", { timeout: 20_000 });
    const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${hash}"]`) });
    await entry.scrollIntoViewIfNeeded();
    const grid = entry.locator("[data-snap-grid]").first();
    await expect(grid).toBeVisible({ timeout: 20_000 });
    await settled(page);
    return grid;
}

function measure(grid: Locator): Promise<{ bodyW: number; runs: number; cells: Record<string, CellBox> }> {
    return grid.evaluate((root) => {
        const body = root.querySelector("[data-snap-grid-body]")!.getBoundingClientRect();
        const round = (n: number) => Math.round(n * 10) / 10;
        const cells = Object.fromEntries([...root.querySelectorAll("[data-snap-grid-cell]")].map((el) => {
            const b = el.getBoundingClientRect();
            return [el.getAttribute("data-snap-grid-cell")!, { x: round(b.left - body.left), y: round(b.top - body.top), w: round(b.width), h: round(b.height) }];
        }));
        return { bodyW: round(body.width), runs: root.querySelectorAll("[data-snap-grid-run]").length, cells };
    });
}

function setBodyWidth(grid: Locator, px: number): Promise<void> {
    return grid.evaluate((root, w) => {
        const body = root.querySelector("[data-snap-grid-body]") as HTMLElement;
        body.style.width = `${w}px`;
        body.style.maxWidth = `${w}px`;
    }, px);
}

test.describe("SnapGrid row-spanning cells (#1868) — desktop", () => {
    test.skip(({ isMobile }) => isMobile, "wide/medium tier measurements run on desktop");

    test("at 1440px and 1024px the spanning cell aligns top-to-bottom across its run, neighbours start +12px right, and rows sit 12px apart", async ({ page }) => {
        const grid = await openExampleGrid(page, "layout/snap-grid/snapGridReach");
        for (const width of [1440, 1024]) {
            await setBodyWidth(grid, width);
            await expect.poll(async () => {
                const { runs, cells } = await measure(grid);
                const t = cells["open-tickets"]!;
                const m = cells["ticket-messages"]!;
                const r = cells["response-times"]!;
                return {
                    runs,
                    tX: Math.abs(t.x) <= 0.5,
                    tW: Math.abs(t.w - spanWidth(width, 3)) <= 0.5,
                    topAligned: Math.abs(t.y - m.y) <= 0.5,
                    bottomAligned: Math.abs((t.y + t.h) - (r.y + r.h)) <= 0.5,
                    mX: Math.abs(m.x - (t.x + t.w + 12)) <= 0.5,
                    rX: Math.abs(r.x - (t.x + t.w + 12)) <= 0.5,
                    mW: Math.abs(m.w - spanWidth(width, 9)) <= 0.5,
                    rW: Math.abs(r.w - spanWidth(width, 9)) <= 0.5,
                    rowGap: Math.abs((r.y - (m.y + m.h)) - 12) <= 0.5,
                    overlaps: anyOverlap([t, m, r]),
                };
            }, `width ${width}px`).toEqual({
                runs: 1,
                tX: true,
                tW: true,
                topAligned: true,
                bottomAligned: true,
                mX: true,
                rX: true,
                mW: true,
                rW: true,
                rowGap: true,
                overlaps: false,
            });
        }
    });

    test("at 768px and 600px the spanning cell drops its row span and stacks in normal medium-tier flow with 12px gaps", async ({ page }) => {
        const grid = await openExampleGrid(page, "layout/snap-grid/snapGridReach");
        for (const width of [768, 600]) {
            await setBodyWidth(grid, width);
            await expect.poll(async () => {
                const { cells } = await measure(grid);
                const t = cells["open-tickets"]!;
                const m = cells["ticket-messages"]!;
                const r = cells["response-times"]!;
                return {
                    tW: Math.abs(t.w - spanWidth(width, 6)) <= 0.5,
                    mW: Math.abs(m.w - width) <= 0.5,
                    rW: Math.abs(r.w - width) <= 0.5,
                    mBelowT: Math.abs((m.y - (t.y + t.h)) - 12) <= 0.5,
                    rBelowM: Math.abs((r.y - (m.y + m.h)) - 12) <= 0.5,
                    overlaps: anyOverlap([t, m, r]),
                };
            }, `width ${width}px`).toEqual({
                tW: true,
                mW: true,
                rW: true,
                mBelowT: true,
                rBelowM: true,
                overlaps: false,
            });
        }
    });

    test("at 390px every cell is full width, stacked in reading order; a grid without through draws no run", async ({ page }) => {
        const grid = await openExampleGrid(page, "layout/snap-grid/snapGridReach");
        await setBodyWidth(grid, 390);
        await expect.poll(async () => {
            const { cells } = await measure(grid);
            const order = [cells["open-tickets"]!, cells["ticket-messages"]!, cells["response-times"]!];
            return {
                fullWidth: order.every((c) => Math.abs(c.w - 390) <= 0.5 && Math.abs(c.x) <= 0.5),
                gaps: order.slice(1).every((c, i) => Math.abs((c.y - (order[i]!.y + order[i]!.h)) - 12) <= 0.5),
                overlaps: anyOverlap(order),
            };
        }).toEqual({ fullWidth: true, gaps: true, overlaps: false });

        const plain = await openExampleGrid(page, "layout/snap-grid/snapGridPage");
        expect((await measure(plain)).runs).toBe(0);
    });

    test("Studio support desk page draws its row-spanning list from messages top to response chart bottom", async ({ page }) => {
        const grid = await openExampleGrid(page, "e3/studio/studio/studioSupportDesk");
        await expect.poll(() => grid.evaluate((root) => ({
            list: root.querySelectorAll("[data-studio-list]").length,
            records: root.querySelectorAll('[data-studio-records=""]').length,
            chart: root.querySelectorAll("[data-studio-chart]").length,
        })), { timeout: 60_000 }).toEqual({ list: 1, records: 1, chart: 1 });
        await setBodyWidth(grid, 1200);
        await settled(page);
        await expect.poll(async () => {
            const { runs, cells } = await measure(grid);
            const t = cells["d-tickets"]!;
            const m = cells["d-messages"]!;
            const r = cells["d-response"]!;
            return {
                runs,
                topAligned: Math.abs(t.y - m.y) <= 0.5,
                bottomAligned: Math.abs((t.y + t.h) - (r.y + r.h)) <= 0.5,
                mRightOfT: Math.abs(m.x - (t.x + t.w + 12)) <= 0.5,
                rRightOfT: Math.abs(r.x - (t.x + t.w + 12)) <= 0.5,
                rowGap: Math.abs((r.y - (m.y + m.h)) - 12) <= 0.5,
                overlaps: anyOverlap([t, m, r]),
            };
        }).toEqual({
            runs: 1,
            topAligned: true,
            bottomAligned: true,
            mRightOfT: true,
            rRightOfT: true,
            rowGap: true,
            overlaps: false,
        });
    });
});

test.describe("SnapGrid row-spanning cells (#1868) — mobile", () => {
    test.skip(({ isMobile }) => !isMobile, "mobile viewport verification");

    test("snapGridReach and Studio support desk stack every cell full width in reading order on mobile", async ({ page }) => {
        const grid = await openExampleGrid(page, "layout/snap-grid/snapGridReach");
        await expect.poll(async () => {
            const { bodyW, cells } = await measure(grid);
            const order = [cells["open-tickets"]!, cells["ticket-messages"]!, cells["response-times"]!];
            return {
                fullWidth: bodyW > 0 && order.every((c) => Math.abs(c.w - bodyW) <= 0.5 && Math.abs(c.x) <= 0.5),
                gaps: order.slice(1).every((c, i) => Math.abs((c.y - (order[i]!.y + order[i]!.h)) - 12) <= 0.5),
                overlaps: anyOverlap(order),
            };
        }).toEqual({ fullWidth: true, gaps: true, overlaps: false });

        const desk = await openExampleGrid(page, "e3/studio/studio/studioSupportDesk");
        await expect.poll(() => desk.evaluate((root) => ({
            list: root.querySelectorAll("[data-studio-list]").length,
            records: root.querySelectorAll('[data-studio-records=""]').length,
            chart: root.querySelectorAll("[data-studio-chart]").length,
        })), { timeout: 60_000 }).toEqual({ list: 1, records: 1, chart: 1 });
        await settled(page);
        await expect.poll(async () => {
            const { bodyW, cells } = await measure(desk);
            const order = [cells["d-tickets"]!, cells["d-messages"]!, cells["d-response"]!];
            return {
                fullWidth: bodyW > 0 && order.every((c) => Math.abs(c.w - bodyW) <= 0.5 && Math.abs(c.x) <= 0.5),
                gaps: order.slice(1).every((c, i) => Math.abs((c.y - (order[i]!.y + order[i]!.h)) - 12) <= 0.5),
                overlaps: anyOverlap(order),
            };
        }).toEqual({ fullWidth: true, gaps: true, overlaps: false });
    });
});
