/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0-or-later. See LICENSE for details.
 */

/**
 * Tier 2 benchmark gateway in front of `e3-api-server`: injects deterministic
 * network RTT/jitter and optional out-of-order burst delays, cleanly aborts
 * upstream requests when the browser cancels, and records per-request timing,
 * byte sizes, body hashes, waterfall wave depth, duplicate requests, and
 * unbatched burst counts.
 *
 * Control endpoints (JSON):
 * - `POST /__bench/reset`    — clears recorded requests for the next journey
 * - `POST /__bench/snapshot` — returns summary metrics + raw request entries
 * - `POST /__bench/config`   — updates `{ latencyMs, jitterMs, outOfOrderMs }` live
 * - `GET  /__bench/health`   — returns `{ ok: true }`
 *
 * Usage:
 *   tsx bench/gateway.ts --listen=3301 --upstream=3300 --latencyMs=40 --jitterMs=15 --seed=42
 *
 * @packageDocumentation
 */

import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import http from "node:http";

/** One recorded HTTP exchange through the benchmark gateway. */
export interface GatewayRecord {
    readonly id: number;
    readonly method: string;
    readonly route: string;
    readonly startMs: number;
    readonly endMs: number;
    readonly durationMs: number;
    readonly status: number | "cancelled" | "504" | "502";
    readonly reqBytes: number;
    readonly resBytes: number;
    readonly bodyHash: string;
    readonly cancelled: boolean;
}

/** Aggregated network telemetry for one benchmark journey. */
export interface GatewaySnapshot {
    readonly totalRequests: number;
    readonly pollRequests: number;
    readonly failedRequests: number;
    readonly cancelledRequests: number;
    readonly duplicateRequests: number;
    readonly unbatchedBursts: number;
    readonly overlappingRangeRequests: number;
    readonly waterfallWaves: number;
    readonly bytesUp: number;
    readonly bytesDown: number;
    readonly maxResponseBytes: number;
    readonly byRoute: Readonly<Record<string, number>>;
    readonly records: readonly GatewayRecord[];
}

function argOf(name: string, fallback: string): string {
    const prefix = `--${name}=`;
    const found = process.argv.slice(2).find((a) => a.startsWith(prefix));
    return found === undefined ? fallback : found.slice(prefix.length);
}

function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a |= 0;
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** Cluster overlapping `[startMs, endMs]` intervals into sequential RTT waves. */
export function countWaterfallWaves(records: readonly GatewayRecord[]): number {
    if (records.length === 0) return 0;
    const sorted = [...records].sort((a, b) => a.startMs - b.startMs);
    let waves = 1;
    let waveEnd = sorted[0]!.endMs;
    for (let i = 1; i < sorted.length; i++) {
        const rec = sorted[i]!;
        if (rec.startMs > waveEnd + 2) {
            waves += 1;
            waveEnd = rec.endMs;
        } else if (rec.endMs > waveEnd) {
            waveEnd = rec.endMs;
        }
    }
    return waves;
}

/** Count bursts where > 4 small requests hit the same route within 50 ms. */
export function countUnbatchedBursts(records: readonly GatewayRecord[]): number {
    const byRoute = new Map<string, number[]>();
    for (const r of records) {
        const list = byRoute.get(r.route) ?? [];
        list.push(r.startMs);
        byRoute.set(r.route, list);
    }
    let bursts = 0;
    for (const times of byRoute.values()) {
        times.sort((a, b) => a - b);
        let i = 0;
        while (i < times.length) {
            let j = i;
            while (j < times.length && times[j]! - times[i]! <= 50) j += 1;
            if (j - i > 4) {
                bursts += 1;
                i = j;
            } else {
                i += 1;
            }
        }
    }
    return bursts;
}

/**
 * Count pairs of concurrent (in-flight overlapping) paginated requests to the same route/index/filter whose
 * `[offset, offset + limit)` windows strictly overlap (catching off-by-one window thrashing without flagging
 * legitimate later revisits on repeated scroll passes).
 */
export function countOverlappingRangeRequests(records: readonly GatewayRecord[]): number {
    const byRoute = new Map<string, Array<{ a: number; b: number; startMs: number; endMs: number }>>();
    for (const r of records) {
        const qIdx = r.route.indexOf("?");
        if (qIdx === -1) continue;
        const base = r.route.slice(0, qIdx);
        const params = new URLSearchParams(r.route.slice(qIdx + 1));
        const offset = params.get("offset");
        const limit = params.get("limit");
        if (offset !== null && limit !== null) {
            const a = Number(offset);
            const len = Number(limit);
            if (Number.isFinite(a) && Number.isFinite(len) && len > 0) {
                // Keep all non-pagination query params (index, filter/where, etc.) + bodyHash in the scope key.
                const scopeParams = new URLSearchParams(params);
                scopeParams.delete("offset");
                scopeParams.delete("limit");
                scopeParams.sort();
                const key = `${base}|${scopeParams.toString()}|${r.bodyHash}`;
                const list = byRoute.get(key) ?? [];
                list.push({ a, b: a + len, startMs: r.startMs, endMs: r.endMs });
                byRoute.set(key, list);
            }
        }
    }
    let overlaps = 0;
    for (const ranges of byRoute.values()) {
        for (let i = 0; i < ranges.length; i++) {
            for (let j = i + 1; j < ranges.length; j++) {
                const x = ranges[i]!;
                const y = ranges[j]!;
                const inFlightOverlap = x.startMs <= y.endMs && y.startMs <= x.endMs;
                if (inFlightOverlap && x.a < y.b && y.a < x.b) overlaps += 1;
            }
        }
    }
    return overlaps;
}

/** Whether a request is the ReactiveDatasetProvider workspace poll heartbeat (`GET`/`POST .../datasets` with no dataset path). */
function isWorkspacePoll(r: GatewayRecord): boolean {
    if (r.method !== "GET" && r.method !== "POST") return false;
    const base = r.route.split("?")[0] ?? r.route;
    return base === "datasets" || base.endsWith("/datasets");
}

/** Aggregate raw captured gateway records into a {@link GatewaySnapshot} scorecard (excluding CORS preflights and workspace polls). */
export function summarizeRecords(records: readonly GatewayRecord[]): GatewaySnapshot {
    const byRoute: Record<string, number> = {};
    const seen = new Set<string>();
    const dataRecords: GatewayRecord[] = [];
    let pollRequests = 0;
    let duplicateRequests = 0;
    let failedRequests = 0;
    let cancelledRequests = 0;
    let bytesUp = 0;
    let bytesDown = 0;
    let maxResponseBytes = 0;
    for (const r of records) {
        if (r.method === "OPTIONS") continue;
        if (isWorkspacePoll(r)) { pollRequests += 1; continue; }
        dataRecords.push(r);
        const routeKey = r.route.split("?")[0] ?? r.route;
        byRoute[routeKey] = (byRoute[routeKey] ?? 0) + 1;
        bytesUp += r.reqBytes;
        bytesDown += r.resBytes;
        if (r.resBytes > maxResponseBytes) maxResponseBytes = r.resBytes;
        if (r.cancelled) cancelledRequests += 1;
        else if (typeof r.status !== "number" || r.status >= 400) failedRequests += 1;
        const sig = `${r.method} ${r.route} ${r.bodyHash}`;
        if (seen.has(sig)) duplicateRequests += 1;
        else seen.add(sig);
    }
    return {
        totalRequests: dataRecords.length,
        pollRequests,
        failedRequests,
        cancelledRequests,
        duplicateRequests,
        unbatchedBursts: countUnbatchedBursts(dataRecords),
        overlappingRangeRequests: countOverlappingRangeRequests(dataRecords),
        waterfallWaves: countWaterfallWaves(dataRecords),
        bytesUp,
        bytesDown,
        maxResponseBytes,
        byRoute,
        records: dataRecords,
    };
}

const isMain = process.argv[1]?.endsWith("gateway.ts") || process.argv[1]?.endsWith("gateway.js");

if (isMain) {
    const listenPort = Number(argOf("listen", "3301"));
    const upstreamPort = Number(argOf("upstream", "3300"));
    const host = argOf("host", "127.0.0.1");
    const limitMs = Number(argOf("limitMs", "30000"));
    const reportPath = argOf("report", "");
    let latencyMs = Number(argOf("latencyMs", "0"));
    let jitterMs = Number(argOf("jitterMs", "0"));
    let outOfOrderMs = Number(argOf("outOfOrderMs", "0"));
    let rng = mulberry32(Number(argOf("seed", "42")));

    let nextId = 1;
    let burstSeq = 0;
    let lastBurstMs = 0;
    let records: GatewayRecord[] = [];
    const originMs = performance.now();

    const readBody = (req: http.IncomingMessage): Promise<Buffer> => new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => resolve(Buffer.concat(chunks)));
        req.on("error", reject);
    });

    const server = http.createServer(async (req, res) => {
        const corsHeaders = {
            "content-type": "application/json",
            "access-control-allow-origin": req.headers.origin ?? "*",
            "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
            "access-control-allow-headers": "*",
        };
        if (req.url?.startsWith("/__bench/") && req.method === "OPTIONS") {
            res.writeHead(204, corsHeaders);
            res.end();
            return;
        }
        if (req.url === "/__bench/health") {
            res.writeHead(200, corsHeaders);
            res.end(JSON.stringify({ ok: true }));
            return;
        }
        if (req.url === "/__bench/reset" && req.method === "POST") {
            records = [];
            burstSeq = 0;
            res.writeHead(200, corsHeaders);
            res.end(JSON.stringify({ ok: true }));
            return;
        }
        if (req.url === "/__bench/snapshot" && req.method === "POST") {
            res.writeHead(200, corsHeaders);
            res.end(JSON.stringify(summarizeRecords(records)));
            return;
        }
        if (req.url === "/__bench/config" && req.method === "POST") {
            try {
                const body = await readBody(req);
                const cfg = JSON.parse(body.toString("utf8") || "{}") as Partial<{ latencyMs: number; jitterMs: number; outOfOrderMs: number; seed: number }>;
                if (cfg.latencyMs !== undefined) latencyMs = cfg.latencyMs;
                if (cfg.jitterMs !== undefined) jitterMs = cfg.jitterMs;
                if (cfg.outOfOrderMs !== undefined) outOfOrderMs = cfg.outOfOrderMs;
                if (cfg.seed !== undefined) rng = mulberry32(cfg.seed);
                res.writeHead(200, corsHeaders);
                res.end(JSON.stringify({ latencyMs, jitterMs, outOfOrderMs }));
            } catch {
                if (!res.headersSent) {
                    res.writeHead(400, corsHeaders);
                    res.end(JSON.stringify({ message: "Invalid JSON body" }));
                }
            }
            return;
        }

        const id = nextId++;
        const startMs = performance.now() - originMs;
        const route = (req.url ?? "").replace(/^\/api\/repos\/[^/]+\/workspaces\/[^/]+\//, "");
        let body: Buffer;
        try {
            body = await readBody(req);
        } catch {
            return;
        }
        const bodyHash = createHash("sha256").update(body).digest("hex").slice(0, 16);

        // Compute deterministic artificial RTT + optional out-of-order delay (skipping CORS OPTIONS preflights)
        let delayMs = 0;
        if (req.method !== "OPTIONS") {
            if (startMs - lastBurstMs > 80) burstSeq = 0;
            lastBurstMs = startMs;
            const seqInBurst = burstSeq++;
            const jitter = jitterMs > 0 ? Math.round((rng() * 2 - 1) * jitterMs) : 0;
            const reversePenalty = outOfOrderMs > 0 ? Math.max(0, outOfOrderMs - seqInBurst * Math.round(outOfOrderMs / 4)) : 0;
            delayMs = Math.max(0, latencyMs + jitter + reversePenalty);
        }

        let done = false;
        let up: http.ClientRequest | undefined;
        let delayTimer: NodeJS.Timeout | undefined;
        const finish = (status: GatewayRecord["status"], resBytes: number, cancelled: boolean) => {
            if (done) return;
            done = true;
            clearTimeout(timeoutTimer);
            if (delayTimer !== undefined) clearTimeout(delayTimer);
            const endMs = performance.now() - originMs;
            records.push({
                id, method: req.method ?? "GET", route, startMs, endMs,
                durationMs: Math.round(endMs - startMs), status,
                reqBytes: body.byteLength, resBytes, bodyHash, cancelled,
            });
        };

        const timeoutTimer = setTimeout(() => {
            if (done) return;
            up?.destroy();
            if (!res.headersSent) {
                res.writeHead(504, corsHeaders);
                res.end(JSON.stringify({ message: "Gateway timeout" }));
            } else {
                res.destroy();
            }
            finish("504", 0, false);
        }, limitMs);

        // Cleanly abort upstream whenever the client disconnects before response finishes
        res.on("close", () => {
            if (!res.writableEnded && !done) {
                up?.destroy();
                finish("cancelled", 0, true);
            }
        });

        const forward = () => {
            if (done) return;
            up = http.request(
                { host: "127.0.0.1", port: upstreamPort, path: req.url, method: req.method, headers: req.headers },
                (ur) => {
                    if (done) { ur.resume(); return; }
                    const status = ur.statusCode ?? 502;
                    res.writeHead(status, ur.headers);
                    let resBytes = 0;
                    ur.on("data", (chunk: Buffer) => { resBytes += chunk.byteLength; });
                    ur.on("end", () => finish(status, resBytes, false));
                    ur.on("error", () => finish(status, resBytes, true));
                    ur.pipe(res);
                },
            );
            up.on("error", () => {
                if (done) return;
                if (!res.headersSent) {
                    res.writeHead(502, corsHeaders);
                    res.end(JSON.stringify({ message: "Upstream unreachable" }));
                } else {
                    res.destroy();
                }
                finish("502", 0, false);
            });
            up.end(body);
        };

        if (delayMs > 0) delayTimer = setTimeout(forward, delayMs);
        else forward();
    });

    const flushAndExit = () => {
        if (reportPath.length > 0) writeFileSync(reportPath, JSON.stringify(summarizeRecords(records), null, 2));
        server.close(() => process.exit(0));
    };
    process.on("SIGTERM", flushAndExit);
    process.on("SIGINT", flushAndExit);

    server.listen(listenPort, host, () => {
        console.log(`bench-gateway ${host}:${listenPort} -> :${upstreamPort} (latency=${latencyMs}ms, jitter=${jitterMs}ms, outOfOrder=${outOfOrderMs}ms)`);
    });
}
