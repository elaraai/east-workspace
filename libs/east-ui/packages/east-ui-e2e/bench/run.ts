/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0-or-later. See LICENSE for details.
 */

/**
 * Tier 2 real-Chromium Playwright benchmark runner for `<Plan>` surfaces served
 * over `e3-api-server` + `bench/gateway.ts`.
 *
 * Measures user-perceived loading UX (time to first row, strips settled, blank
 * flashes, scroll-anchor drift, stuck loading indicators), main-thread health
 * (long tasks, TBT, p95 scroll frame time, CDP GC heap delta), and network
 * efficiency (total requests, bytes down, waterfall waves, duplicates, bursts,
 * post-settle quiet-window chatter).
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
    readonly scrollDriftPxMax: number;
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
    scrollDriftPx: number;
    longTaskCount: number;
    totalBlockingTimeMs: number;
    p95FrameMs: number;
    heapDeltaMB: number;
    net: GatewaySnapshot;
    quietReqs: number;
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
    return res.json() as Promise<T>;
}

/** Resolve Playwright from the workspace (`e3-ui-components` owns the devDependency). */
async function loadPlaywright(): Promise<{ chromium: { launch: (opts: { headless: boolean }) => Promise<unknown> } }> {
    const req = createRequire(new URL("../../e3-ui-components/package.json", import.meta.url));
    return req("playwright") as { chromium: { launch: (opts: { headless: boolean }) => Promise<unknown> } };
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
        scrollDriftPx: 0,
        expectedScrollY: null,
        reset() {
            this.longTasks = [];
            this.frames = [];
            this.blankFlashes = 0;
            this.scrollDriftPx = 0;
            this.expectedScrollY = null;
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
        const rows = document.querySelectorAll("[data-plan-item]").length;
        if (rows > 0) b.everHadRows = true;
        if (b.everHadRows && b.lastRowCount >= 4 && rows === 0) b.blankFlashes += 1;
        b.lastRowCount = rows;
        if (b.expectedScrollY !== null) {
            const drift = Math.abs(window.scrollY - b.expectedScrollY);
            if (drift > b.scrollDriftPx) b.scrollDriftPx = drift;
        }
        requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
})();
`;

async function waitIdle(page: { evaluate: <T>(fn: () => T) => Promise<T>; waitForTimeout: (ms: number) => Promise<void> }, timeoutMs = 30_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const busy = await page.evaluate(() => document.querySelectorAll('[aria-busy="true"], [data-plan-unread]').length);
        if (busy === 0) return;
        await page.waitForTimeout(50);
    }
}

async function run(): Promise<void> {
    const pageUrl = argOf("page", "http://127.0.0.1:4300/#nested-600000");
    const gatewayUrl = argOf("gateway", "http://127.0.0.1:3301");
    const trials = Math.max(1, Number(argOf("trials", "3")));
    const latencyMs = Number(argOf("latencyMs", "40"));
    const jitterMs = Number(argOf("jitterMs", "15"));
    const outPath = argOf("out", "");
    const shotsDir = argOf("shotsDir", "");
    const journeysArg = argOf("journeys", "cold_load,wheel_scroll,fast_thumb_drag,drill_down,zoom_sweep,out_of_order_chaos");
    const enabledJourneys = new Set(journeysArg.split(",").map((s) => s.trim()).filter((s) => s.length > 0));
    if (shotsDir.length > 0) mkdirSync(shotsDir, { recursive: true });

    const { chromium } = await loadPlaywright();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const browser = await chromium.launch({ headless: true }) as any;

    const aggregate = (journey: string, samples: readonly TrialSample[]): JourneyMetrics => ({
        journey,
        trials: samples.length,
        durationMsMedian: percentile(samples.map((s) => s.durationMs), 0.5),
        durationMsP95: percentile(samples.map((s) => s.durationMs), 0.95),
        tFirstRowMsMedian: percentile(samples.map((s) => s.tFirstRowMs), 0.5),
        tStripsMsMedian: percentile(samples.map((s) => s.tStripsMs), 0.5),
        blankFlashesMax: Math.max(0, ...samples.map((s) => s.blankFlashes)),
        stuckLoadingMax: Math.max(0, ...samples.map((s) => s.stuckLoading)),
        scrollDriftPxMax: Math.max(0, ...samples.map((s) => s.scrollDriftPx)),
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

    const runTrial = async (
        journey: string,
        trialIdx: number,
        fn: (page: unknown, cdp: unknown) => Promise<{ tFirstRowMs: number; tStripsMs: number }>,
        gwCfg: { latencyMs: number; jitterMs: number; outOfOrderMs: number },
    ): Promise<TrialSample> => {
        await gwPost(gatewayUrl, "/__bench/config", { ...gwCfg, seed: 42 + trialIdx });
        await gwPost(gatewayUrl, "/__bench/reset");
        const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const page = await context.newPage();
        const cdp = await context.newCDPSession(page);
        await page.addInitScript(TELEMETRY_INIT);

        await cdp.send("HeapProfiler.collectGarbage");
        const heapBefore = (await cdp.send("Runtime.getHeapUsage")).usedSize as number;
        const t0 = performance.now();
        const marks = await fn(page, cdp);
        const durationMs = performance.now() - t0;

        const net = await gwPost<GatewaySnapshot>(gatewayUrl, "/__bench/snapshot");
        // Quiet-window check (1,500 ms after settle: zero background refetch chatter)
        await gwPost(gatewayUrl, "/__bench/reset");
        await page.waitForTimeout(1_500);
        const quiet = await gwPost<GatewaySnapshot>(gatewayUrl, "/__bench/snapshot");

        const stuckLoading = await page.evaluate(() => document.querySelectorAll('[aria-busy="true"]').length) as number;
        const stats = await page.evaluate(() => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const b = (window as any).__planBench;
            const tbt = b.longTasks.reduce((s: number, e: { duration: number }) => s + Math.max(0, e.duration - 50), 0);
            return {
                longTaskCount: b.longTasks.length as number,
                totalBlockingTimeMs: tbt as number,
                frames: b.frames as number[],
                blankFlashes: b.blankFlashes as number,
                scrollDriftPx: b.scrollDriftPx as number,
            };
        });
        await cdp.send("HeapProfiler.collectGarbage");
        const heapAfter = (await cdp.send("Runtime.getHeapUsage")).usedSize as number;

        if (shotsDir.length > 0 && trialIdx === 0) {
            await page.screenshot({ path: join(shotsDir, `${journey}.png`) });
        }
        await context.close();
        return {
            durationMs,
            tFirstRowMs: marks.tFirstRowMs,
            tStripsMs: marks.tStripsMs,
            blankFlashes: stats.blankFlashes,
            stuckLoading,
            scrollDriftPx: stats.scrollDriftPx,
            longTaskCount: stats.longTaskCount,
            totalBlockingTimeMs: stats.totalBlockingTimeMs,
            p95FrameMs: percentile(stats.frames, 0.95),
            heapDeltaMB: Number(((heapAfter - heapBefore) / (1024 * 1024)).toFixed(2)),
            net,
            quietReqs: quiet.totalRequests,
        };
    };

    const journeys: JourneyMetrics[] = [];
    const standardGw = { latencyMs, jitterMs, outOfOrderMs: 0 };

    const runJourney = async (
        name: string,
        count: number,
        gwCfg: { latencyMs: number; jitterMs: number; outOfOrderMs: number },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        fn: (page: any) => Promise<{ tFirstRowMs: number; tStripsMs: number }>,
    ): Promise<void> => {
        if (!enabledJourneys.has(name)) return;
        const samples: TrialSample[] = [];
        for (let t = 0; t < count; t++) {
            samples.push(await runTrial(name, t, fn, gwCfg));
        }
        journeys.push(aggregate(name, samples));
    };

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
    await runJourney("wheel_scroll", trials, standardGw, async (page) => {
        await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
        await page.waitForSelector("[data-plan-bucket]", { timeout: 30_000 });
        await waitIdle(page);
        await gwPost(gatewayUrl, "/__bench/reset");
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await page.evaluate(() => { (window as any).__planBench.reset(); });
        await page.mouse.move(720, 450);
        for (let i = 0; i < 15; i++) { await page.mouse.wheel(0, 180); await page.waitForTimeout(50); }
        await waitIdle(page);
        for (let i = 0; i < 15; i++) { await page.mouse.wheel(0, -180); await page.waitForTimeout(50); }
        await waitIdle(page);
        return { tFirstRowMs: 0, tStripsMs: 0 };
    });

    // 3. Fast thumb drag (jump 0% -> 40% -> 85% -> 0% on the actual scroll container)
    await runJourney("fast_thumb_drag", trials, standardGw, async (page) => {
        await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
        await page.waitForSelector("[data-plan-bucket]", { timeout: 30_000 });
        await waitIdle(page);
        await gwPost(gatewayUrl, "/__bench/reset");
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await page.evaluate(() => { (window as any).__planBench.reset(); });
        for (const frac of [0.4, 0.85, 0.0]) {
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
            await page.waitForTimeout(60);
        }
        await waitIdle(page);
        return { tFirstRowMs: 0, tStripsMs: 0 };
    });

    // 4. Drill-down open (click the first collapsed group at each of 3 levels, skipping open section headers)
    await runJourney("drill_down", trials, standardGw, async (page) => {
        await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
        await page.waitForSelector("[data-plan-bucket]", { timeout: 30_000 });
        await waitIdle(page);
        await gwPost(gatewayUrl, "/__bench/reset");
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await page.evaluate(() => { (window as any).__planBench.reset(); });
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
    await runJourney("zoom_sweep", trials, standardGw, async (page) => {
        await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
        await page.waitForSelector("[data-plan-bucket]", { timeout: 30_000 });
        await waitIdle(page);
        await gwPost(gatewayUrl, "/__bench/reset");
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await page.evaluate(() => { (window as any).__planBench.reset(); });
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
    await runJourney("expand_all", Math.min(2, trials), standardGw, async (page) => {
        await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
        await page.waitForSelector("[data-plan-bucket]", { timeout: 30_000 });
        await waitIdle(page);
        await gwPost(gatewayUrl, "/__bench/reset");
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await page.evaluate(() => { (window as any).__planBench.reset(); });
        await page.evaluate(() => {
            const btn = [...document.querySelectorAll<HTMLElement>("button")]
                .find((b) => /expand all/i.test(b.getAttribute("aria-label") ?? b.textContent ?? ""));
            btn?.click();
        });
        await waitIdle(page);
        return { tFirstRowMs: 0, tStripsMs: 0 };
    });

    // 7. Scroll memory soak (3 full scroll sweeps)
    await runJourney("scroll_memory_soak", 1, standardGw, async (page) => {
        await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
        await page.waitForSelector("[data-plan-bucket]", { timeout: 30_000 });
        await waitIdle(page);
        await gwPost(gatewayUrl, "/__bench/reset");
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await page.evaluate(() => { (window as any).__planBench.reset(); });
        for (let pass = 0; pass < 3; pass++) {
            for (const frac of [0.25, 0.5, 0.75, 1.0, 0.5, 0.0]) {
                await page.evaluate((f: number) => {
                    const scroller = document.querySelector<HTMLElement>("[data-plan-scroll]") ?? document.scrollingElement as HTMLElement;
                    scroller.scrollTop = Math.round((scroller.scrollHeight - scroller.clientHeight) * f);
                }, frac);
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
        await page.mouse.wheel(0, 800);
        await page.waitForTimeout(100);
        await page.mouse.wheel(0, -800);
        await waitIdle(page);
        return { tFirstRowMs, tStripsMs };
    });

    await browser.close();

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
}

run().catch((err) => {
    console.error(err);
    process.exit(1);
});
