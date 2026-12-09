/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0-or-later. See LICENSE for details.
 */

/**
 * Tier 2 scorecard diff & regression gate: compares `baseline.json` against
 * `candidate.json` from `bench/run.ts`, prints a markdown comparison table, and
 * exits non-zero if any structural loading invariant or regression budget fails.
 *
 * Usage:
 *   tsx bench/diff.ts baseline.json candidate.json
 *
 * @packageDocumentation
 */

import { readFileSync } from "node:fs";
import type { BenchScorecard, JourneyMetrics } from "./run.js";

const [basePath, candPath] = process.argv.slice(2);
if (basePath === undefined || candPath === undefined) {
    console.error("Usage: tsx bench/diff.ts <baseline.json> <candidate.json>");
    process.exit(2);
}

const base = JSON.parse(readFileSync(basePath, "utf8")) as BenchScorecard;
const cand = JSON.parse(readFileSync(candPath, "utf8")) as BenchScorecard;
const baseByName = new Map<string, JourneyMetrics>(base.journeys.map((j) => [j.journey, j]));

const failures: string[] = [];
const rows: string[] = [
    "| Journey | Metric | Baseline | Candidate | Delta |",
    "|---|---|---:|---:|---:|",
];

const fmtDelta = (b: number, c: number): string => {
    if (b === 0) return c === 0 ? "0%" : `+${c}`;
    const pct = ((c - b) / b) * 100;
    return `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`;
};

const checkRatio = (journey: string, label: string, b: number, c: number, maxRatio: number, minAbs = 0): void => {
    if (!Number.isFinite(b) || !Number.isFinite(c)) {
        rows.push(`| ${journey} | ${label} | ${b} | ${c} | invalid |`);
        failures.push(`${journey}: ${label} has non-finite metric (baseline=${b}, candidate=${c})`);
        return;
    }
    rows.push(`| ${journey} | ${label} | ${b} | ${c} | ${fmtDelta(b, c)} |`);
    if (c > Math.max(b * maxRatio, b + minAbs)) {
        failures.push(`${journey}: ${label} regressed ${b} -> ${c} (${fmtDelta(b, c)})`);
    }
};

const candByName = new Map<string, JourneyMetrics>(cand.journeys.map((j) => [j.journey, j]));
for (const b of base.journeys) {
    if (!candByName.has(b.journey)) {
        failures.push(`${b.journey}: missing from candidate scorecard`);
    }
}

const LOAD_JOURNEYS = new Set(["cold_load", "sheet_cold_load", "out_of_order_chaos"]);

for (const c of cand.journeys) {
    const b = baseByName.get(c.journey);
    // Hard zero-tolerance UX invariants on candidate
    if (c.blankFlashesMax > 0) failures.push(`${c.journey}: blankFlashesMax=${c.blankFlashesMax} (must be 0)`);
    if (c.stuckLoadingMax > 0) failures.push(`${c.journey}: stuckLoadingMax=${c.stuckLoadingMax} (must be 0)`);
    if (c.quietWindowRequestsMax > 0) failures.push(`${c.journey}: quietWindowRequestsMax=${c.quietWindowRequestsMax} (must be 0)`);
    if (b === undefined) continue;

    // Network hygiene must never regress past baseline (and stays 0 on interaction journeys)
    if (c.duplicateRequestsMax > b.duplicateRequestsMax) {
        failures.push(`${c.journey}: duplicateRequestsMax regressed ${b.duplicateRequestsMax} -> ${c.duplicateRequestsMax}`);
    }
    if (c.overlappingRangeRequestsMax > b.overlappingRangeRequestsMax) {
        failures.push(`${c.journey}: overlappingRangeRequestsMax regressed ${b.overlappingRangeRequestsMax} -> ${c.overlappingRangeRequestsMax}`);
    }

    if (LOAD_JOURNEYS.has(c.journey)) {
        checkRatio(c.journey, "tFirstRowMs (med)", b.tFirstRowMsMedian, c.tFirstRowMsMedian, 1.25, 40);
        checkRatio(c.journey, "tStripsMs (med)", b.tStripsMsMedian, c.tStripsMsMedian, 1.25, 60);
    }
    checkRatio(c.journey, "httpRequests (med)", b.httpRequestsMedian, c.httpRequestsMedian, 1.10, 1);
    checkRatio(c.journey, "httpBytesDown (med)", b.httpBytesDownMedian, c.httpBytesDownMedian, 1.15, 2048);
    if (c.journey !== "out_of_order_chaos") {
        checkRatio(c.journey, "waterfallWaves (max)", b.waterfallWavesMax, c.waterfallWavesMax, 1.0, 0);
    }
    checkRatio(c.journey, "TBT ms (med)", b.totalBlockingTimeMsMedian, c.totalBlockingTimeMsMedian, 1.30, 50);
    if (c.journey !== "cold_load" && c.journey !== "sheet_cold_load") {
        checkRatio(c.journey, "longTasks (med)", b.longTaskCountMedian, c.longTaskCountMedian, 1.25, 0);
        checkRatio(c.journey, "p95FrameMs (med)", b.p95FrameMsMedian, c.p95FrameMsMedian, 1.25, 8);
    }
}

console.log(rows.join("\n"));
if (failures.length > 0) {
    console.error("\nREGRESSIONS DETECTED:\n- " + failures.join("\n- "));
    process.exit(1);
}
console.log("\nAll Tier 2 benchmark budgets passed.");
