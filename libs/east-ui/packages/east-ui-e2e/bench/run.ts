/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0-or-later. See LICENSE for details.
 */

/**
 * Tier 2 real-Chromium Playwright benchmark runner for `<Plan>` surfaces served
 * over `e3-api-server` + `bench/gateway.ts`.
 *
 * Measures user-perceived loading UX (time to first row, strips settled, blank
 * flashes, stuck loading indicators), main-thread health (long tasks, TBT, p95
 * scroll frame time, CDP GC heap delta), and network efficiency (total
 * requests, bytes down, waterfall waves, duplicates, bursts, post-settle
 * quiet-window chatter).
 *
 * Usage:
 *   tsx bench/run.ts --page=http://127.0.0.1:4300/#nested-600000 --gateway=http://127.0.0.1:3301 --trials=3 --out=scorecard.json [--shotsDir=shots]
 *
 * @packageDocumentation
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { GatewaySnapshot } from "./gateway.js";

/** Metrics captured for one journey across N trials (aggregated as median & p95). */
export interface JourneyMetrics {
    readonly journey: string;
    readonly trials: number;
    readonly durationMsMedian: number;
    readonly durationMsP95: number;
    readonly tFirstRowMsMedian: number;
    readonly tStripsMsMedian: number;
    readonly blankFlashesMax: number;
    readonly stuckLoadingMax: number;
    readonly longTaskCountMedian: number;
    readonly totalBlockingTimeMsMedian: number;
    readonly p95FrameMsMedian: number;
    readonly heapDeltaMBMedian: number;
    readonly httpRequestsMedian: number;
    readonly httpBytesDownMedian: number;
    readonly waterfallWavesMax: number;
    readonly duplicateRequestsMax: number;
    readonly unbatchedBurstsMax: number;
    readonly overlappingRangeRequestsMax: number;
    readonly quietWindowRequestsMax: number;
}

/** Complete JSON scorecard produced by one benchmark run. */
export interface BenchScorecard {
    readonly timestamp: string;
    readonly pageUrl: string;
    readonly gatewayUrl: string;
    readonly latencyMs: number;
    readonly trials: number;
    readonly journeys: readonly JourneyMetrics[];
}

interface TrialSample {
    durationMs: number;
    tFirstRowMs: number;
    tStripsMs: number;
    blankFlashes: number;
    stuckLoading: number;
    longTaskCount: number;
    totalBlockingTimeMs: number;
    p95FrameMs: number;
    heapDeltaMB: number;
    net: GatewaySnapshot;
    quietReqs: number;
}

interface BenchCdpSession {
    send(method: string): Promise<{ usedSize?: number }>;
}

interface BenchPage {
    addInitScript(script: string): Promise<void>;
    goto(url: string, opts: { waitUntil: "domcontentloaded" }): Promise<void>;
    waitForSelector(selector: string, opts: { timeout: number }): Promise<void>;
    waitForTimeout(ms: number): Promise<void>;
    evaluate<T>(fn: () => T): Promise<T>;
    evaluate<T, A>(fn: (arg: A) => T, arg: A): Promise<T>;
    screenshot(opts: { path: string }): Promise<void>;
    readonly mouse: {
        move(x: number, y: number): Promise<void>;
        down(): Promise<void>;
        up(): Promise<void>;
        wheel(dx: number, dy: number): Promise<void>;
    };
}

interface BenchContext {
    newPage(): Promise<BenchPage>;
    newCDPSession(page: BenchPage): Promise<BenchCdpSession>;
    close(): Promise<void>;
}

interface BenchBrowser {
    newContext(opts: { viewport: { width: number; height: number } }): Promise<BenchContext>;
    close(): Promise<void>;
}

interface BenchWindowTelemetry {
    longTasks: { start: number; duration: number }[];
    frames: number[];
    blankFlashes: number;
    everHadRows: boolean;
    lastRowCount: number;
    lastFrameAt: number;
    reset(): void;
}

function argOf(name: string, fallback: string): string {
    const prefix = `--${name}=`;
    const found = process.argv.slice(2).find((a) => a.startsWith(prefix));
    return found === undefined ? fallback : found.slice(prefix.length);
}

function percentile(values: readonly number[], p: number): number {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
    return Number(sorted[idx]!.toFixed(2));
}

async function gwPost<T>(gatewayUrl: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${gatewayUrl}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) {
        throw new Error(`Gateway POST ${path} failed with HTTP ${res.status}: ${await res.text()}`);
    }
    return res.json() as Promise<T>;
}

/** Resolve Playwright from the workspace (`e3-ui-components` owns the devDependency). */
async function loadPlaywright(): Promise<{ chromium: { launch: (opts: { headless: boolean }) => Promise<BenchBrowser> } }> {
    const req = createRequire(new URL("../../e3-ui-components/package.json", import.meta.url));
    return req("playwright") as { chromium: { launch: (opts: { headless: boolean }) => Promise<BenchBrowser> } };
}

/** Browser-side telemetry injected before page scripts run. */
const TELEMETRY_INIT = `
(() => {
    window.__planBench = {
        longTasks: [],
        frames: [],
        blankFlashes: 0,
        everHadRows: false,
        lastRowCount: 0,
        lastFrameAt: 0,
        reset() {
            this.longTasks = [];
            this.frames = [];
            this.blankFlashes = 0;
        }
    };
    try {
        const po = new PerformanceObserver((list) => {
            for (const e of list.getEntries()) {
                window.__planBench.longTasks.push({ start: e.startTime, duration: e.duration });
            }
        });
        po.observe({ type: "longtask", buffered: true });
    } catch {}
    const tick = (now) => {
        const b = window.__planBench;
        if (b.lastFrameAt > 0) b.frames.push(now - b.lastFrameAt);
        b.lastFrameAt = now;
        const rows = document.querySelectorAll("[data-plan-item], [data-slot='row'][data-row-id], [data-band-row], [data-slot='runBand'], [data-unloaded-run]").length;
        if (rows > 0) b.everHadRows = true;
        if (b.everHadRows && b.lastRowCount >= 4 && rows === 0) b.blankFlashes += 1;
        b.lastRowCount = rows;
        requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
})();
`;

/** Wait for at least one frame and two consecutive idle polls with zero `[aria-busy="true"]` / `[data-plan-unread]` nodes. */
async function waitIdle(page: BenchPage, timeoutMs = 30_000): Promise<void> {
    await page.waitForTimeout(40);
    const deadline = Date.now() + timeoutMs;
    let cleanStreak = 0;
    while (Date.now() < deadline) {
        const busy = await page.evaluate(() => document.querySelectorAll('[aria-busy="true"], [data-plan-unread], [data-unloaded-run][data-filled]').length);
        if (busy === 0) {
            cleanStreak += 1;
            if (cleanStreak >= 2) return;
        } else {
            cleanStreak = 0;
        }
        await page.waitForTimeout(50);
    }
    throw new Error(`waitIdle timed out after ${timeoutMs}ms with loading indicators still active`);
}

/** Scroll the Plan's actual overflow-y ancestor container (falling back to document.scrollingElement) to fraction `frac`. */
async function scrollPlanToFraction(page: BenchPage, frac: number): Promise<void> {
    await page.evaluate((f: number) => {
        let p: HTMLElement | null = document.querySelector<HTMLElement>("[data-plan-group]");
        while (p !== null && p !== document.body) {
            const oy = getComputedStyle(p).overflowY;
            if ((oy === "auto" || oy === "scroll" || oy === "overlay") && p.scrollHeight > p.clientHeight) break;
            p = p.parentElement;
        }
        const scroller = p !== null && p.scrollHeight > p.clientHeight ? p : document.scrollingElement as HTMLElement;
        scroller.scrollTop = Math.round((scroller.scrollHeight - scroller.clientHeight) * f);
    }, frac);
}

/** Scroll the Sheet's virtual-rows container to fraction `frac`. */
async function scrollSheetToFraction(page: BenchPage, frac: number): Promise<void> {
    const ok = await page.evaluate((f: number) => {
        const scroller = document.querySelector<HTMLElement>('[data-frame-slot="main"] [data-virtual-rows]');
        if (scroller === null || scroller.scrollHeight <= scroller.clientHeight) return false;
        scroller.scrollTop = Math.round((scroller.scrollHeight - scroller.clientHeight) * f);
        return true;
    }, frac);
    if (!ok) throw new Error(`scrollSheetToFraction(${frac}): Sheet virtual-rows scroller not found or not scrollable`);
}

/** Return the viewport midpoint of the Sheet's virtual-rows container for wheel events. */
async function sheetScrollerCenter(page: BenchPage): Promise<{ x: number; y: number }> {
    const center = await page.evaluate(() => {
        const scroller = document.querySelector<HTMLElement>('[data-frame-slot="main"] [data-virtual-rows]');
        if (scroller === null) return null;
        const r = scroller.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    });
    if (center === null) throw new Error("sheetScrollerCenter: Sheet virtual-rows scroller not found");
    return center;
}

const KNOWN_JOURNEYS = new Set([
    "cold_load",
    "wheel_scroll",
    "fast_thumb_drag",
    "drill_down",
    "zoom_sweep",
    "out_of_order_chaos",
    "calendar_cold_load",
    "calendar_timeline_scroll",
    "calendar_resource_scroll",
    "sheet_cold_load",
    "sheet_wheel_scroll",
    "sheet_fast_thumb_drag",
]);

function parseFiniteArg(name: string, raw: string, min = 0): number {
    const value = Number(raw);
    if (!Number.isFinite(value) || value < min) {
        console.error(`Invalid --${name}=${raw} (expected finite number >= ${min})`);
        process.exit(2);
    }
    return value;
}

async function run(): Promise<void> {
    const pageUrl = argOf("page", "http://127.0.0.1:4300/#nested-600000");
    const gatewayUrl = argOf("gateway", "http://127.0.0.1:3301");
    const trials = Math.floor(parseFiniteArg("trials", argOf("trials", "3"), 1));
    const latencyMs = parseFiniteArg("latencyMs", argOf("latencyMs", "40"), 0);
    const jitterMs = parseFiniteArg("jitterMs", argOf("jitterMs", "15"), 0);
    const outPath = argOf("out", "");
    const shotsDir = argOf("shotsDir", "");
    const journeysArg = argOf("journeys", "cold_load,wheel_scroll,fast_thumb_drag,drill_down,zoom_sweep,out_of_order_chaos");
    const enabledJourneys = new Set(journeysArg.split(",").map((s) => s.trim()).filter((s) => s.length > 0));
    if (enabledJourneys.size === 0) {
        console.error("Invalid --journeys: must name at least one journey");
        process.exit(2);
    }
    for (const j of enabledJourneys) {
        if (!KNOWN_JOURNEYS.has(j)) {
            console.error(`Unknown journey "${j}" in --journeys (known: ${[...KNOWN_JOURNEYS].join(", ")})`);
            process.exit(2);
        }
    }
    const maxLongTasksArg = argOf("maxLongTasks", "");
    const maxTbtMsArg = argOf("maxTbtMs", "");
    const maxP95FrameMsArg = argOf("maxP95FrameMs", "");
    const maxLongTasks = maxLongTasksArg.length > 0 ? parseFiniteArg("maxLongTasks", maxLongTasksArg, 0) : undefined;
    const maxTbtMs = maxTbtMsArg.length > 0 ? parseFiniteArg("maxTbtMs", maxTbtMsArg, 0) : undefined;
    const maxP95FrameMs = maxP95FrameMsArg.length > 0 ? parseFiniteArg("maxP95FrameMs", maxP95FrameMsArg, 0) : undefined;
    if (shotsDir.length > 0) mkdirSync(shotsDir, { recursive: true });

    const { chromium } = await loadPlaywright();
    const browser = await chromium.launch({ headless: true });

    const aggregate = (journey: string, samples: readonly TrialSample[]): JourneyMetrics => ({
        journey,
        trials: samples.length,
        durationMsMedian: percentile(samples.map((s) => s.durationMs), 0.5),
        durationMsP95: percentile(samples.map((s) => s.durationMs), 0.95),
        tFirstRowMsMedian: percentile(samples.map((s) => s.tFirstRowMs), 0.5),
        tStripsMsMedian: percentile(samples.map((s) => s.tStripsMs), 0.5),
        blankFlashesMax: Math.max(0, ...samples.map((s) => s.blankFlashes)),
        stuckLoadingMax: Math.max(0, ...samples.map((s) => s.stuckLoading)),
        longTaskCountMedian: percentile(samples.map((s) => s.longTaskCount), 0.5),
        totalBlockingTimeMsMedian: percentile(samples.map((s) => s.totalBlockingTimeMs), 0.5),
        p95FrameMsMedian: percentile(samples.map((s) => s.p95FrameMs), 0.5),
        heapDeltaMBMedian: percentile(samples.map((s) => s.heapDeltaMB), 0.5),
        httpRequestsMedian: percentile(samples.map((s) => s.net.totalRequests), 0.5),
        httpBytesDownMedian: percentile(samples.map((s) => s.net.bytesDown), 0.5),
        waterfallWavesMax: Math.max(0, ...samples.map((s) => s.net.waterfallWaves)),
        duplicateRequestsMax: Math.max(0, ...samples.map((s) => s.net.duplicateRequests)),
        unbatchedBurstsMax: Math.max(0, ...samples.map((s) => s.net.unbatchedBursts)),
        overlappingRangeRequestsMax: Math.max(0, ...samples.map((s) => s.net.overlappingRangeRequests)),
        quietWindowRequestsMax: Math.max(0, ...samples.map((s) => s.quietReqs)),
    });

    interface TrialHelpers {
        /** Reset timing, heap baseline, gateway counters, and browser telemetry after initial page warm-up. */
        readonly startMeasure: () => Promise<void>;
    }

    const runTrial = async (
        journey: string,
        trialIdx: number,
        fn: (page: BenchPage, helpers: TrialHelpers) => Promise<{ tFirstRowMs: number; tStripsMs: number }>,
        gwCfg: { latencyMs: number; jitterMs: number; outOfOrderMs: number },
    ): Promise<TrialSample> => {
        await gwPost(gatewayUrl, "/__bench/config", { ...gwCfg, seed: 42 + trialIdx });
        await gwPost(gatewayUrl, "/__bench/reset");
        const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        try {
            const page = await context.newPage();
            const cdp = await context.newCDPSession(page);
            await page.addInitScript(TELEMETRY_INIT);

            await cdp.send("HeapProfiler.collectGarbage");
            let heapBefore = (await cdp.send("Runtime.getHeapUsage")).usedSize ?? 0;
            let t0 = performance.now();

            const helpers: TrialHelpers = {
                async startMeasure() {
                    await gwPost(gatewayUrl, "/__bench/reset");
                    await page.evaluate(() => { (window as unknown as { __planBench: BenchWindowTelemetry }).__planBench.reset(); });
                    await cdp.send("HeapProfiler.collectGarbage");
                    heapBefore = (await cdp.send("Runtime.getHeapUsage")).usedSize ?? 0;
                    t0 = performance.now();
                },
            };

            const marks = await fn(page, helpers);
            const durationMs = performance.now() - t0;

            const net = await gwPost<GatewaySnapshot>(gatewayUrl, "/__bench/snapshot");
            // Quiet-window check (1,500 ms after settle: zero background refetch chatter)
            await gwPost(gatewayUrl, "/__bench/reset");
            await page.waitForTimeout(1_500);
            const quiet = await gwPost<GatewaySnapshot>(gatewayUrl, "/__bench/snapshot");

            const stuckLoading = await page.evaluate(() => document.querySelectorAll('[aria-busy="true"], [data-plan-failed], [data-sheet-error], [data-run-failed]').length);
            const stats = await page.evaluate(() => {
                const b = (window as unknown as { __planBench: BenchWindowTelemetry }).__planBench;
                const tbt = b.longTasks.reduce((s, e) => s + Math.max(0, e.duration - 50), 0);
                return {
                    longTaskCount: b.longTasks.length,
                    totalBlockingTimeMs: tbt,
                    frames: b.frames,
                    blankFlashes: b.blankFlashes,
                };
            });
            await cdp.send("HeapProfiler.collectGarbage");
            const heapAfter = (await cdp.send("Runtime.getHeapUsage")).usedSize ?? 0;

            if (shotsDir.length > 0 && trialIdx === 0) {
                await page.screenshot({ path: join(shotsDir, `${journey}.png`) });
            }
            return {
                durationMs,
                tFirstRowMs: marks.tFirstRowMs,
                tStripsMs: marks.tStripsMs,
                blankFlashes: stats.blankFlashes,
                stuckLoading,
                longTaskCount: stats.longTaskCount,
                totalBlockingTimeMs: stats.totalBlockingTimeMs,
                p95FrameMs: percentile(stats.frames, 0.95),
                heapDeltaMB: Number(((heapAfter - heapBefore) / (1024 * 1024)).toFixed(2)),
                net,
                quietReqs: quiet.totalRequests,
            };
        } finally {
            await context.close();
        }
    };

    const journeys: JourneyMetrics[] = [];
    const standardGw = { latencyMs, jitterMs, outOfOrderMs: 0 };

    const runJourney = async (
        name: string,
        count: number,
        gwCfg: { latencyMs: number; jitterMs: number; outOfOrderMs: number },
        fn: (page: BenchPage, helpers: TrialHelpers) => Promise<{ tFirstRowMs: number; tStripsMs: number }>,
    ): Promise<void> => {
        if (!enabledJourneys.has(name)) return;
        const samples: TrialSample[] = [];
        for (let t = 0; t < count; t++) {
            samples.push(await runTrial(name, t, fn, gwCfg));
        }
        journeys.push(aggregate(name, samples));
    };

    try {
        // 1. Cold load
        await runJourney("cold_load", trials, standardGw, async (page) => {
            const t0 = performance.now();
            await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
            await page.waitForSelector("[data-plan-group]", { timeout: 30_000 });
            const tFirstRowMs = performance.now() - t0;
            await page.waitForSelector("[data-plan-bucket]", { timeout: 30_000 });
            const tStripsMs = performance.now() - t0;
            await waitIdle(page);
            return { tFirstRowMs, tStripsMs };
        });

        // 2. Wheel scroll (incremental wheel ticks down & up over the Plan scroll container)
        await runJourney("wheel_scroll", trials, standardGw, async (page, helpers) => {
            await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
            await page.waitForSelector("[data-plan-bucket]", { timeout: 30_000 });
            await waitIdle(page);
            await helpers.startMeasure();
            await page.mouse.move(720, 450);
            for (let i = 0; i < 15; i++) { await page.mouse.wheel(0, 180); await page.waitForTimeout(50); }
            await waitIdle(page);
            for (let i = 0; i < 15; i++) { await page.mouse.wheel(0, -180); await page.waitForTimeout(50); }
            await waitIdle(page);
            return { tFirstRowMs: 0, tStripsMs: 0 };
        });

        // 3. Fast thumb drag (jump 0% -> 40% -> 85% -> 0% on the actual scroll container)
        await runJourney("fast_thumb_drag", trials, standardGw, async (page, helpers) => {
            await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
            await page.waitForSelector("[data-plan-bucket]", { timeout: 30_000 });
            await waitIdle(page);
            await helpers.startMeasure();
            for (const frac of [0.4, 0.85, 0.0]) {
                await scrollPlanToFraction(page, frac);
                await page.waitForTimeout(60);
            }
            await waitIdle(page);
            return { tFirstRowMs: 0, tStripsMs: 0 };
        });

        // 4. Drill-down open (click the first collapsed group at each of 3 levels, skipping open section headers)
        await runJourney("drill_down", trials, standardGw, async (page, helpers) => {
            await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
            await page.waitForSelector("[data-plan-bucket]", { timeout: 30_000 });
            await waitIdle(page);
            await helpers.startMeasure();
            for (let depth = 0; depth < 3; depth++) {
                const clicked = await page.evaluate(() => {
                    const el = document.querySelector<HTMLElement>('[data-plan-group][aria-expanded="false"]');
                    if (el === null) return false;
                    el.click();
                    return true;
                });
                if (!clicked) break;
                await waitIdle(page);
            }
            return { tFirstRowMs: 0, tStripsMs: 0 };
        });

        // 5. Zoom sweep (day -> week -> month -> day)
        await runJourney("zoom_sweep", trials, standardGw, async (page, helpers) => {
            await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
            await page.waitForSelector("[data-plan-bucket]", { timeout: 30_000 });
            await waitIdle(page);
            await helpers.startMeasure();
            for (const label of ["week", "month", "day"]) {
                const ok = await page.evaluate((res: string) => {
                    const seg = document.querySelector<HTMLElement>("[data-plan-seg='resolution']");
                    const opt = [...(seg?.querySelectorAll<HTMLElement>("[role='radio']") ?? [])]
                        .find((el) => (el.textContent ?? "").trim().toLowerCase() === res);
                    if (opt === undefined) return false;
                    opt.click();
                    return true;
                }, label);
                if (ok) await waitIdle(page);
            }
            return { tFirstRowMs: 0, tStripsMs: 0 };
        });

        // 6. Expand all (opt-in when toolbar exposes expand-all control)
        await runJourney("expand_all", Math.min(2, trials), standardGw, async (page, helpers) => {
            await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
            await page.waitForSelector("[data-plan-bucket]", { timeout: 30_000 });
            await waitIdle(page);
            await helpers.startMeasure();
            await page.evaluate(() => {
                const btn = [...document.querySelectorAll<HTMLElement>("button")]
                    .find((b) => /expand all/i.test(b.getAttribute("aria-label") ?? b.textContent ?? ""));
                btn?.click();
            });
            await waitIdle(page);
            return { tFirstRowMs: 0, tStripsMs: 0 };
        });

        // 7. Scroll memory soak (3 full scroll sweeps on the actual overflow container)
        await runJourney("scroll_memory_soak", 1, standardGw, async (page, helpers) => {
            await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
            await page.waitForSelector("[data-plan-bucket]", { timeout: 30_000 });
            await waitIdle(page);
            await helpers.startMeasure();
            for (let pass = 0; pass < 3; pass++) {
                for (const frac of [0.25, 0.5, 0.75, 1.0, 0.5, 0.0]) {
                    await scrollPlanToFraction(page, frac);
                    await waitIdle(page);
                }
            }
            return { tFirstRowMs: 0, tStripsMs: 0 };
        });

        // 8. Out-of-order chaos (180ms RTT + reverse burst delay)
        await runJourney("out_of_order_chaos", Math.min(2, trials), { latencyMs: 180, jitterMs: 40, outOfOrderMs: 250 }, async (page) => {
            const t0 = performance.now();
            await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
            await page.waitForSelector("[data-plan-group]", { timeout: 30_000 });
            const tFirstRowMs = performance.now() - t0;
            await page.waitForSelector("[data-plan-bucket]", { timeout: 30_000 });
            const tStripsMs = performance.now() - t0;
            await waitIdle(page);
            await page.mouse.move(720, 450);
            await page.mouse.wheel(0, 800);
            await page.waitForTimeout(100);
            await page.mouse.wheel(0, -800);
            await waitIdle(page);
            return { tFirstRowMs, tStripsMs };
        });

        // 9. Standing deep-tree scroll at Resource level with wide (2-year) brush + mid/tail thumb jumps
        await runJourney("standing_tree_scroll", Math.min(2, trials), standardGw, async (page, helpers) => {
            await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
            await page.waitForSelector("[data-plan-bucket]", { timeout: 30_000 });
            await waitIdle(page);
            // Widen the horizon brush to ~2 years if a brush handle exists, else switch to MONTH resolution.
            const loRect = await page.evaluate(() => {
                const el = document.querySelector<HTMLElement>('[data-brush-handle="lo"]');
                if (el === null) return null;
                const r = el.getBoundingClientRect();
                return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
            });
            if (loRect !== null) {
                await page.mouse.move(loRect.x, loRect.y);
                await page.mouse.down();
                for (let step = 1; step <= 6; step++) {
                    await page.mouse.move(loRect.x - (300 * step) / 6, loRect.y);
                    await page.waitForTimeout(20);
                }
                await page.mouse.up();
                await waitIdle(page);
            }
            // Open 3 standing levels (Roots -> Groups -> Sets -> Resources).
            for (let lvl = 0; lvl < 3; lvl++) {
                const clicked = await page.evaluate(() => {
                    const btn = document.querySelector<HTMLElement>('button[aria-label="Open a level"]');
                    if (btn === null) return false;
                    btn.click();
                    return true;
                });
                if (!clicked) break;
                await waitIdle(page);
            }
            await helpers.startMeasure();
            await page.mouse.move(720, 450);
            for (let i = 0; i < 20; i++) {
                await page.mouse.wheel(0, 320);
                await page.waitForTimeout(60);
            }
            await waitIdle(page);
            for (const frac of [0.5, 0.9, 0.0]) {
                await scrollPlanToFraction(page, frac);
                await waitIdle(page);
            }
            return { tFirstRowMs: 0, tStripsMs: 0 };
        });

        // 10. Sheet cold load (east-workspace#1946: flat `sheet_record_indexes` or grouped `sheet_record_nested_indexes`)
        await runJourney("sheet_cold_load", trials, standardGw, async (page) => {
            const t0 = performance.now();
            await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
            await page.waitForSelector('[data-sheet-card] [data-slot="row"][data-row-id], [data-sheet-card] [data-band-row]', { timeout: 30_000 });
            const tFirstRowMs = performance.now() - t0;
            await waitIdle(page);
            return { tFirstRowMs, tStripsMs: performance.now() - t0 };
        });

        // 11. Sheet wheel scroll (240 px wheel steps down & up over loaded and landing segments, east-workspace#1946)
        await runJourney("sheet_wheel_scroll", trials, standardGw, async (page, helpers) => {
            await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
            await page.waitForSelector('[data-sheet-card] [data-slot="row"][data-row-id], [data-sheet-card] [data-band-row]', { timeout: 30_000 });
            await waitIdle(page);
            await helpers.startMeasure();
            const center = await sheetScrollerCenter(page);
            await page.mouse.move(center.x, center.y);
            for (let i = 0; i < 20; i++) { await page.mouse.wheel(0, 240); await page.waitForTimeout(40); }
            await waitIdle(page);
            const scrolledTop = await page.evaluate(() => document.querySelector<HTMLElement>('[data-frame-slot="main"] [data-virtual-rows]')?.scrollTop ?? 0);
            if (scrolledTop <= 0) throw new Error("sheet_wheel_scroll: wheel events did not advance Sheet scrollTop");
            for (let i = 0; i < 20; i++) { await page.mouse.wheel(0, -240); await page.waitForTimeout(40); }
            await waitIdle(page);
            return { tFirstRowMs: 0, tStripsMs: 0 };
        });

        // 12. Sheet fast thumb drag (jump 30% -> 80% -> 0% across unread segments, east-workspace#1946)
        await runJourney("sheet_fast_thumb_drag", trials, standardGw, async (page, helpers) => {
            await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
            await page.waitForSelector('[data-sheet-card] [data-slot="row"][data-row-id], [data-sheet-card] [data-band-row]', { timeout: 30_000 });
            await waitIdle(page);
            await helpers.startMeasure();
            for (const frac of [0.3, 0.8, 0.0]) {
                await scrollSheetToFraction(page, frac);
                await waitIdle(page);
            }
            return { tFirstRowMs: 0, tStripsMs: 0 };
        });
    } finally {
        await browser.close();
    }

    const scorecard: BenchScorecard = {
        timestamp: new Date().toISOString(),
        pageUrl,
        gatewayUrl,
        latencyMs,
        trials,
        journeys,
    };
    const json = JSON.stringify(scorecard, null, 2);
    if (outPath.length > 0) writeFileSync(outPath, json);
    console.log(json);

    // Optional absolute scroll/main-thread budget gate (e.g. `--maxLongTasks=0 --maxP95FrameMs=50`).
    const hasBudgetGate = maxLongTasks !== undefined || maxTbtMs !== undefined || maxP95FrameMs !== undefined;
    const budgetFailures: string[] = [];
    if (hasBudgetGate) {
        for (const j of journeys) {
            if (j.blankFlashesMax > 0) budgetFailures.push(`${j.journey}: blankFlashesMax=${j.blankFlashesMax} (must be 0)`);
            if (j.stuckLoadingMax > 0) budgetFailures.push(`${j.journey}: stuckLoadingMax=${j.stuckLoadingMax} (must be 0)`);
            if (j.quietWindowRequestsMax > 0) budgetFailures.push(`${j.journey}: quietWindowRequestsMax=${j.quietWindowRequestsMax} (must be 0)`);
            if (j.journey === "cold_load" || j.journey === "sheet_cold_load") continue;
            if (maxLongTasks !== undefined && j.longTaskCountMedian > maxLongTasks) {
                budgetFailures.push(`${j.journey}: longTaskCountMedian=${j.longTaskCountMedian} > ${maxLongTasks}`);
            }
            if (maxTbtMs !== undefined && j.totalBlockingTimeMsMedian > maxTbtMs) {
                budgetFailures.push(`${j.journey}: totalBlockingTimeMsMedian=${j.totalBlockingTimeMsMedian} > ${maxTbtMs}`);
            }
            if (maxP95FrameMs !== undefined && j.p95FrameMsMedian > maxP95FrameMs) {
                budgetFailures.push(`${j.journey}: p95FrameMsMedian=${j.p95FrameMsMedian} > ${maxP95FrameMs}`);
            }
        }
    }
    if (budgetFailures.length > 0) {
        console.error("\nSCROLL BUDGET GATE FAILED:\n- " + budgetFailures.join("\n- "));
        process.exit(1);
    }
}

run().catch((err) => {
    console.error(err);
    process.exit(1);
});
