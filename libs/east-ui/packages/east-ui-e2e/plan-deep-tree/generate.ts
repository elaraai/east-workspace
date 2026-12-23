/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * Deterministic generator for the `plan-deep-tree` 2-record lab.
 *
 * Usage:
 *   `tsx plan-deep-tree/generate.ts <nodes.beast2> <events.beast2> [events] [groups] [years]`
 *
 * Defaults match target scale:
 * - 3 top-level roots (`Assets`, `Utilities`, `Fleet`)
 * - `groups = 50` under `Assets` (skewed: Group 00 holds ~700 resources / ~5,600 work-type rows + ~3,500 channels;
 *   12 medium groups hold ~110 resources each; remaining groups hold ~42 resources each -> ~3,600 resources total)
 * - ~200 sets, ~18,000 telemetry channels x 5 years daily `{ dailyMin, dailyMean, dailyMax }`
 * - ~28,800 work-type rows, `events = 1_000_000` over `years = 5`
 *
 * Pass smaller arguments (e.g. `10000 8 1`) for fast smoke/CI workspaces.
 *
 * @packageDocumentation
 */

import { closeSync, openSync, statSync, writeSync } from "node:fs";
import {
    Beast2ElementWriter,
    DateTimeType,
    SortedMap,
    StringType,
    compareFor,
    none,
    some,
    variant,
    type ValueTypeOf,
} from "@elaraai/east";
import {
    DEEP_CATEGORIES,
    DEEP_CHANNELS,
    DEEP_CREWS,
    DEEP_DEFAULT_YEARS,
    DEEP_FROM,
    DEEP_NOW,
    DEEP_WORK_TYPES,
    DeepEvents,
    DeepNodeKey,
    DeepNodes,
    type DeepEvent,
    type DeepNode,
} from "./types.ts";

const [nodesOut, eventsOut, eventsArg, groupsArg, yearsArg] = process.argv.slice(2);
if (nodesOut === undefined || eventsOut === undefined) {
    console.error("usage: tsx generate.ts <nodes.beast2> <events.beast2> [events=1000000] [groups=50] [years=5]");
    process.exit(2);
}

const totalEvents = Number(eventsArg ?? 1_000_000);
const groupCount = Number(groupsArg ?? 50);
const years = Number(yearsArg ?? DEEP_DEFAULT_YEARS);
if (!Number.isInteger(totalEvents) || totalEvents < 0 || !Number.isInteger(groupCount) || groupCount < 1 || !Number.isInteger(years) || years < 1) {
    console.error("Invalid numeric arguments for events, groups, or years");
    process.exit(2);
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const days = years * 365;
const spanMs = days * DAY;
const nowMs = DEEP_NOW.getTime();
// Anchor the horizon so `DEEP_NOW` sits at ~80% of the span (leaving >= 60 days ahead even when `years === 1`),
// matching `DEEP_FROM` (`2022-01-01`) at the default 5-year scale.
const fromMs = years === DEEP_DEFAULT_YEARS
    ? DEEP_FROM.getTime()
    : Math.floor((nowMs - Math.floor(days * 0.8) * DAY) / DAY) * DAY;

const compareDate = compareFor(DateTimeType);
const compareString = compareFor(StringType);
const compareNodeKey = compareFor(DeepNodeKey);
const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** Deterministic PRNG (mulberry32). */
function seeded(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6D2B79F5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
const random = seeded(2026_1208);

const dates = Array.from({ length: days }, (_, d) => new Date(fromMs + d * DAY));
const emptyDates = (): Map<Date, number> => new SortedMap([], compareDate);
const emptyComposition = (): Map<Date, Map<string, number>> => new SortedMap([], compareDate);

type NodeKeyVal = ValueTypeOf<typeof DeepNodeKey>;
type NodeVal = ValueTypeOf<typeof DeepNode>;
type EventVal = ValueTypeOf<typeof DeepEvent>;

function makeOccupancySeries(seed: number): Map<Date, number> {
    const out = new SortedMap<Date, number>([], compareDate);
    const phase = (seed % 31) * 0.2;
    const base = 35 + (seed % 45);
    for (let d = 0; d < days; d++) {
        const wave = Math.sin(d * 0.08 + phase) * 18 + Math.cos(d * 0.017 + phase) * 12;
        const val = Math.max(0, Math.min(100, Math.round((base + wave) * 10) / 10));
        out.set(dates[d]!, val);
    }
    return out;
}

function makeCompositionSeries(seed: number, capacity: number): Map<Date, Map<string, number>> {
    const out = new SortedMap<Date, Map<string, number>>([], compareDate);
    const phase = (seed % 37) * 0.27;
    const baseLoad = 0.56 + (seed % 7) * 0.04;
    for (let d = 0; d < days; d++) {
        const wave = Math.sin(d * 0.16 + phase) * 0.2 + Math.cos(d * 0.045 + phase * 0.7) * 0.12;
        const spike = (d + seed) % 19 === 0 ? 0.18 : 0;
        const load = Math.max(0.18, Math.min(1.08, baseLoad + wave + spike));
        const total = capacity * load;
        const w0 = 0.34 + 0.1 * Math.sin(d * 0.11 + phase);
        const w1 = 0.24 + 0.1 * Math.cos(d * 0.13 + phase * 1.3);
        const w2 = 0.22 + 0.08 * Math.sin(d * 0.09 + phase * 2.1);
        const w3 = 0.2 + 0.08 * Math.cos(d * 0.07 + phase * 0.5);
        const wSum = w0 + w1 + w2 + w3;
        const weights = [w0 / wSum, w1 / wSum, w2 / wSum, w3 / wSum];
        const dayMap = new SortedMap<string, number>([], compareString);
        for (let c = 0; c < DEEP_CATEGORIES.length; c++) {
            dayMap.set(DEEP_CATEGORIES[c]!, Math.round(total * weights[c]! * 10) / 10);
        }
        out.set(dates[d]!, dayMap);
    }
    return out;
}

function makeChannelSeries(seed: number, base: number, spread: number): {
    readonly dailyMin: Map<Date, number>;
    readonly dailyMean: Map<Date, number>;
    readonly dailyMax: Map<Date, number>;
} {
    const dailyMin = new SortedMap<Date, number>([], compareDate);
    const dailyMean = new SortedMap<Date, number>([], compareDate);
    const dailyMax = new SortedMap<Date, number>([], compareDate);
    const phase = (seed % 97) * 0.13;
    for (let d = 0; d < days; d++) {
        const seasonal = Math.sin((d / 365) * Math.PI * 2 + phase) * spread * 0.7;
        const drift = Math.cos(d * 0.11 + phase) * spread * 0.35;
        const mean = Math.round((base + seasonal + drift) * 10) / 10;
        const half = Math.round((spread * (0.35 + ((seed + d) % 7) * 0.08)) * 10) / 10;
        dailyMin.set(dates[d]!, Math.round((mean - half) * 10) / 10);
        dailyMean.set(dates[d]!, mean);
        dailyMax.set(dates[d]!, Math.round((mean + half) * 10) / 10);
    }
    return { dailyMin, dailyMean, dailyMax };
}

interface ResourceRef {
    readonly root: string;
    readonly group: string;
    readonly set: string;
    readonly resource: string;
    readonly worktypes: readonly string[];
}

const began = performance.now();

// Plan the structural hierarchy first so we know exact counts and stream all nodes in sorted `DeepNodeKey` order.
// Variant order of `DeepNodeKey` is alphabetical by case name: `own` < `structure` < `telemetry`!
// So we build `structure` keys (sorted by string) first, then stream `telemetry` keys (sorted by string)!
const structureIds: { readonly key: NodeKeyVal; readonly build: () => NodeVal }[] = [];
const telemetryJobs: {
    readonly key: NodeKeyVal;
    readonly id: string;
    readonly parent: string;
    readonly order: string;
    readonly path: string[];
    readonly label: string;
    readonly root: string;
    readonly group: string;
    readonly set: string;
    readonly resource: string;
    readonly seed: number;
    readonly base: number;
    readonly spread: number;
}[] = [];

const resources: ResourceRef[] = [];
const allBranches = new Set<string>(["telemetry", "work"]);
const allWorktypes = new Set<string>(DEEP_WORK_TYPES);

// Sibling top-level roots (`Assets`, `Utilities`, `Fleet`).
structureIds.push({
    key: variant("structure", "assets"),
    build: () => ({
        id: "assets", parent: none, order: "00-assets", level: 0n,
        path: ["assets"], rowPath: ["assets"],
        kind: variant("root", null), label: "Assets",
        hasChildren: true, childCount: some(BigInt(groupCount)),
        root: "assets", group: none, set: none, resource: none,
        branches: allBranches, worktypes: allWorktypes,
        occupancy: makeOccupancySeries(1),
        capacity: 500, composition: makeCompositionSeries(1, 500),
        dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
    }),
});

for (const [rIdx, sibling] of [
    { id: "utilities", order: "01-utilities", label: "Utilities", sets: 2, resPerSet: 4 },
    { id: "fleet", order: "02-fleet", label: "Fleet", sets: 2, resPerSet: 4 },
].entries()) {
    structureIds.push({
        key: variant("structure", sibling.id),
        build: () => ({
            id: sibling.id, parent: none, order: sibling.order, level: 0n,
            path: [sibling.id], rowPath: [sibling.id],
            kind: variant("root", null), label: sibling.label,
            hasChildren: true, childCount: some(1n),
            root: sibling.id, group: none, set: none, resource: none,
            branches: allBranches, worktypes: allWorktypes,
            occupancy: makeOccupancySeries(10 + rIdx),
            capacity: 120 + rIdx * 40, composition: makeCompositionSeries(10 + rIdx, 120 + rIdx * 40),
            dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
        }),
    });
    const gId = `${sibling.id}-g00`;
    structureIds.push({
        key: variant("structure", gId),
        build: () => ({
            id: gId, parent: some(sibling.id), order: gId, level: 1n,
            path: [sibling.id, gId], rowPath: [sibling.id, gId],
            kind: variant("group", null), label: `${sibling.label} Group 00`,
            hasChildren: true, childCount: some(BigInt(sibling.sets)),
            root: sibling.id, group: some(gId), set: none, resource: none,
            branches: allBranches, worktypes: allWorktypes,
            occupancy: makeOccupancySeries(20 + rIdx),
            capacity: 80 + rIdx * 20, composition: makeCompositionSeries(20 + rIdx, 80 + rIdx * 20),
            dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
        }),
    });
    for (let s = 0; s < sibling.sets; s++) {
        const sId = `${gId}-s${pad(s)}`;
        structureIds.push({
            key: variant("structure", sId),
            build: () => ({
                id: sId, parent: some(gId), order: sId, level: 2n,
                path: [sibling.id, gId, sId], rowPath: [sibling.id, gId, sId],
                kind: variant("set", null), label: `${sibling.label} Set ${pad(s)}`,
                hasChildren: true, childCount: some(BigInt(sibling.resPerSet)),
                root: sibling.id, group: some(gId), set: some(sId), resource: none,
                branches: allBranches, worktypes: allWorktypes,
                occupancy: emptyDates(),
                capacity: 40 + s * 10, composition: makeCompositionSeries(30 + rIdx * 10 + s, 40 + s * 10),
                dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
            }),
        });
        for (let r = 0; r < sibling.resPerSet; r++) {
            const rId = `${sId}-r${pad(r)}`;
            const resWts = DEEP_WORK_TYPES.slice(0, 4);
            const wtSet = new Set<string>(resWts);
            resources.push({ root: sibling.id, group: gId, set: sId, resource: rId, worktypes: resWts });
            structureIds.push({
                key: variant("structure", rId),
                build: () => ({
                    id: rId, parent: some(sId), order: rId, level: 3n,
                    path: [sibling.id, gId, sId, rId], rowPath: [sibling.id, gId, sId, rId],
                    kind: variant("resource", null), label: `${sibling.label} Unit ${pad(s)}-${pad(r)}`,
                    hasChildren: true, childCount: some(2n),
                    root: sibling.id, group: some(gId), set: some(sId), resource: some(rId),
                    branches: allBranches, worktypes: wtSet,
                    occupancy: makeOccupancySeries(100 + rIdx * 50 + s * 10 + r),
                    capacity: 0, composition: emptyComposition(),
                    dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
                }),
            });
            const telId = `${rId}/telemetry`;
            structureIds.push({
                key: variant("structure", telId),
                build: () => ({
                    id: telId, parent: some(rId), order: "0-telemetry", level: 4n,
                    path: [sibling.id, gId, sId, rId, telId], rowPath: [sibling.id, gId, sId, rId, telId],
                    kind: variant("branch", null), label: "Telemetry",
                    hasChildren: true, childCount: none,
                    root: sibling.id, group: some(gId), set: some(sId), resource: some(rId),
                    branches: new Set(["telemetry"]), worktypes: new Set(),
                    occupancy: emptyDates(), capacity: 0, composition: emptyComposition(), dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
                }),
            });
            for (let c = 0; c < 3; c++) {
                const ch = DEEP_CHANNELS[c]!;
                const chId = `${rId}/${ch.key}`;
                telemetryJobs.push({
                    key: variant("telemetry", chId),
                    id: chId, parent: telId, order: `${pad(c)}-${ch.key}`,
                    path: [sibling.id, gId, sId, rId, telId, chId],
                    label: ch.label, root: sibling.id, group: gId, set: sId, resource: rId,
                    seed: rIdx * 1000 + s * 100 + r * 10 + c, base: ch.base, spread: ch.spread,
                });
            }
            const workId = `${rId}/work`;
            structureIds.push({
                key: variant("structure", workId),
                build: () => ({
                    id: workId, parent: some(rId), order: "1-work", level: 4n,
                    path: [sibling.id, gId, sId, rId, workId], rowPath: [sibling.id, gId, sId, rId, workId],
                    kind: variant("branch", null), label: "Work",
                    hasChildren: true, childCount: some(BigInt(resWts.length)),
                    root: sibling.id, group: some(gId), set: some(sId), resource: some(rId),
                    branches: new Set(["work"]), worktypes: wtSet,
                    occupancy: emptyDates(), capacity: 0, composition: emptyComposition(), dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
                }),
            });
            for (const wt of resWts) {
                const wtId = `${rId}/wt-${wt}`;
                structureIds.push({
                    key: variant("structure", wtId),
                    build: () => ({
                        id: wtId, parent: some(workId), order: wt, level: 5n,
                        path: [sibling.id, gId, sId, rId, workId, wtId],
                        rowPath: [sibling.id, gId, sId, rId, wt],
                        kind: variant("work_type", null), label: wt[0]!.toUpperCase() + wt.slice(1),
                        hasChildren: false, childCount: some(0n),
                        root: sibling.id, group: some(gId), set: some(sId), resource: some(rId),
                        branches: new Set(["work"]), worktypes: new Set([wt]),
                        occupancy: emptyDates(), capacity: 0, composition: emptyComposition(), dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
                    }),
                });
            }
        }
    }
}

// Primary `Assets` tree: skewed distribution matching target scale when `groupCount === 50`.
let setCount = 0;
let resSeq = 0;
const scaleFactor = groupCount >= 50 ? 1 : Math.max(0.05, groupCount / 50);

for (let g = 0; g < groupCount; g++) {
    const gId = `g${pad(g)}`;
    const setsInGroup = g === 0 ? Math.max(2, Math.round(8 * scaleFactor))
        : g < 12 ? Math.max(2, Math.round(5 * scaleFactor))
            : Math.max(2, Math.round(3 * scaleFactor));
    const resPerSet = g === 0 ? Math.max(4, Math.round(88 * scaleFactor)) // ~704 resources in largest group at full scale
        : g < 12 ? Math.max(3, Math.round(22 * scaleFactor))
            : Math.max(2, Math.round(14 * scaleFactor));

    structureIds.push({
        key: variant("structure", gId),
        build: () => ({
            id: gId, parent: some("assets"), order: gId, level: 1n,
            path: ["assets", gId], rowPath: ["assets", gId],
            kind: variant("group", null), label: `Group ${pad(g)}`,
            hasChildren: true, childCount: some(BigInt(setsInGroup)),
            root: "assets", group: some(gId), set: none, resource: none,
            branches: allBranches, worktypes: allWorktypes,
            occupancy: makeOccupancySeries(g + 50),
            capacity: Math.max(40, setsInGroup * resPerSet * 4),
            composition: makeCompositionSeries(g + 50, Math.max(40, setsInGroup * resPerSet * 4)),
            dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
        }),
    });

    for (let s = 0; s < setsInGroup; s++) {
        setCount += 1;
        const sId = `${gId}-s${pad(s)}`;
        structureIds.push({
            key: variant("structure", sId),
            build: () => ({
                id: sId, parent: some(gId), order: sId, level: 2n,
                path: ["assets", gId, sId], rowPath: ["assets", gId, sId],
                kind: variant("set", null), label: `Set ${pad(g)}.${pad(s)}`,
                hasChildren: true, childCount: some(BigInt(resPerSet)),
                root: "assets", group: some(gId), set: some(sId), resource: none,
                branches: allBranches, worktypes: allWorktypes,
                occupancy: emptyDates(),
                capacity: Math.max(20, resPerSet * 4),
                composition: makeCompositionSeries(g * 17 + s + 200, Math.max(20, resPerSet * 4)),
                dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
            }),
        });

        for (let r = 0; r < resPerSet; r++) {
            resSeq += 1;
            const rId = `r${pad(resSeq, 4)}`;
            const rSeed = resSeq;
            resources.push({ root: "assets", group: gId, set: sId, resource: rId, worktypes: DEEP_WORK_TYPES });

            structureIds.push({
                key: variant("structure", rId),
                build: () => ({
                    id: rId, parent: some(sId), order: rId, level: 3n,
                    path: ["assets", gId, sId, rId], rowPath: ["assets", gId, sId, rId],
                    kind: variant("resource", null), label: `Resource ${rId}`,
                    hasChildren: true, childCount: some(2n),
                    root: "assets", group: some(gId), set: some(sId), resource: some(rId),
                    branches: allBranches, worktypes: allWorktypes,
                    occupancy: makeOccupancySeries(1000 + rSeed),
                    capacity: 0, composition: emptyComposition(),
                    dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
                }),
            });

            // Telemetry branch (`childCount: none` — cross-source ready!)
            const telId = `${rId}/telemetry`;
            structureIds.push({
                key: variant("structure", telId),
                build: () => ({
                    id: telId, parent: some(rId), order: "0-telemetry", level: 4n,
                    path: ["assets", gId, sId, rId, telId], rowPath: ["assets", gId, sId, rId, telId],
                    kind: variant("branch", null), label: "Telemetry",
                    hasChildren: true, childCount: none,
                    root: "assets", group: some(gId), set: some(sId), resource: some(rId),
                    branches: new Set(["telemetry"]), worktypes: new Set(),
                    occupancy: emptyDates(), capacity: 0, composition: emptyComposition(), dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
                }),
            });

            for (let c = 0; c < DEEP_CHANNELS.length; c++) {
                const ch = DEEP_CHANNELS[c]!;
                const chId = `${rId}/${ch.key}`;
                telemetryJobs.push({
                    key: variant("telemetry", chId),
                    id: chId, parent: telId, order: `${pad(c)}-${ch.key}`,
                    path: ["assets", gId, sId, rId, telId, chId],
                    label: ch.label, root: "assets", group: gId, set: sId, resource: rId,
                    seed: rSeed * 13 + c, base: ch.base, spread: ch.spread,
                });
            }

            // Work branch + 8 work types
            const workId = `${rId}/work`;
            structureIds.push({
                key: variant("structure", workId),
                build: () => ({
                    id: workId, parent: some(rId), order: "1-work", level: 4n,
                    path: ["assets", gId, sId, rId, workId], rowPath: ["assets", gId, sId, rId, workId],
                    kind: variant("branch", null), label: "Work",
                    hasChildren: true, childCount: some(BigInt(DEEP_WORK_TYPES.length)),
                    root: "assets", group: some(gId), set: some(sId), resource: some(rId),
                    branches: new Set(["work"]), worktypes: allWorktypes,
                    occupancy: emptyDates(), capacity: 0, composition: emptyComposition(), dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
                }),
            });

            for (const wt of DEEP_WORK_TYPES) {
                const wtId = `${rId}/wt-${wt}`;
                structureIds.push({
                    key: variant("structure", wtId),
                    build: () => ({
                        id: wtId, parent: some(workId), order: wt, level: 5n,
                        path: ["assets", gId, sId, rId, workId, wtId],
                        rowPath: ["assets", gId, sId, rId, wt],
                        kind: variant("work_type", null), label: wt[0]!.toUpperCase() + wt.slice(1),
                        hasChildren: false, childCount: some(0n),
                        root: "assets", group: some(gId), set: some(sId), resource: some(rId),
                        branches: new Set(["work"]), worktypes: new Set([wt]),
                        occupancy: emptyDates(), capacity: 0, composition: emptyComposition(), dailyMin: emptyDates(), dailyMean: emptyDates(), dailyMax: emptyDates(),
                    }),
                });
            }
        }
    }
}

// Sort structure entries and telemetry entries in exact East `DeepNodeKey` order and stream directly to BEAST2!
structureIds.sort((a, b) => compareNodeKey(a.key, b.key));
telemetryJobs.sort((a, b) => compareNodeKey(a.key, b.key));

const nodesFd = openSync(nodesOut, "w");
const nodesWriter = new Beast2ElementWriter(DeepNodes, (bytes) => { writeSync(nodesFd, bytes); });
for (const entry of structureIds) {
    nodesWriter.add([entry.key, entry.build()]);
}
for (const ch of telemetryJobs) {
    const series = makeChannelSeries(ch.seed, ch.base, ch.spread);
    nodesWriter.add([ch.key, {
        id: ch.id, parent: some(ch.parent), order: ch.order, level: 5n,
        path: ch.path, rowPath: ch.path,
        kind: variant("channel", null), label: ch.label,
        hasChildren: false, childCount: none,
        root: ch.root, group: some(ch.group), set: some(ch.set), resource: some(ch.resource),
        branches: new Set(["telemetry"]), worktypes: new Set(),
        occupancy: emptyDates(),
        capacity: 0,
        composition: emptyComposition(),
        dailyMin: series.dailyMin,
        dailyMean: series.dailyMean,
        dailyMax: series.dailyMax,
    }]);
}
nodesWriter.finish();
closeSync(nodesFd);

const totalNodes = structureIds.length + telemetryJobs.length;
console.log(`${nodesOut}: ${totalNodes.toLocaleString("en")} nodes (${groupCount} groups, ${setCount} sets, ${resources.length} resources, ` +
    `${telemetryJobs.length} channels x ${days} days), ${(statSync(nodesOut).size / 1e6).toFixed(1)} MB, ${((performance.now() - began) / 1000).toFixed(1)} s`);

// Stream events in sorted `EV-00000000` key order.
const lifecycleOf = (startMs: number, endMs: number): EventVal["lifecycle"] => {
    if (endMs <= nowMs) return variant("actual", null);
    if (startMs <= nowMs) return variant("in-progress", null);
    if (startMs < nowMs + 14 * DAY) return variant("confirmed", null);
    return variant("estimated", null);
};
const stateOf = (startMs: number, endMs: number): EventVal["state"] => {
    if (endMs <= nowMs) return variant("done", null);
    if (startMs <= nowMs) return variant("running", null);
    if (startMs < nowMs + 14 * DAY) return variant("planned", null);
    return variant("draft", null);
};

const eventsFd = openSync(eventsOut, "w");
const eventsWriter = new Beast2ElementWriter(DeepEvents, (bytes) => { writeSync(eventsFd, bytes); });
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)]!;

for (let i = 0; i < totalEvents; i++) {
    const evId = `EV-${pad(i, 8)}`;
    // Guarantee deterministic benchmark targets at well-known Event IDs:
    // EV-00000000: in-window event on first resource of Group 00
    // EV-00000001: far-horizon event on the last resource of the last group (for deep Event-ID jump benchmarks)
    const res = i === 0 ? resources.find((r) => r.root === "assets")!
        : i === 1 ? resources[resources.length - 1]!
            : resources[Math.floor(random() * resources.length)]!;
    const wt = i <= 1 ? "inspect" : pick(res.worktypes);
    const startMs = i === 0 ? nowMs - 2 * DAY
        : i === 1 ? nowMs + 60 * DAY
            : fromMs + Math.floor((random() * spanMs) / HOUR) * HOUR;
    const durHours = i <= 1 ? 12 : (random() < 0.8 ? 2 + Math.floor(random() * 10) : 12 + Math.floor(random() * 72));
    const endMs = Math.min(fromMs + spanMs, startMs + durHours * HOUR);
    const cat = pick(DEEP_CATEGORIES);
    const crew = pick(DEEP_CREWS);
    eventsWriter.add([evId, {
        title: `${wt[0]!.toUpperCase() + wt.slice(1)} ${res.resource}`,
        start: some(new Date(startMs)),
        end: some(new Date(endMs)),
        state: stateOf(startMs, endMs),
        lifecycle: lifecycleOf(startMs, endMs),
        category: variant(cat, null),
        root: res.root,
        group: res.group,
        set: res.set,
        resource: some(res.resource),
        worktype: some(wt),
        crew,
        notes: `${cat} ${wt} assigned to ${crew}`,
    }]);
}
eventsWriter.finish();
closeSync(eventsFd);
console.log(`${eventsOut}: ${totalEvents.toLocaleString("en")} events, ${(statSync(eventsOut).size / 1e6).toFixed(1)} MB, ` +
    `${((performance.now() - began) / 1000).toFixed(1)} s total`);
