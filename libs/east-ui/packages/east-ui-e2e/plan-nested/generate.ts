/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The plan-nested lab's generator: writes the rows record's and the jobs record's first states to two beast2 files,
 * which `e3 seed` commits as each record's `$init`.
 *
 * Usage: `tsx generate.ts <rows.beast2> <jobs.beast2> [jobs]`
 *
 * The works: forty groups — the finishing room's machines by kind, the presses no hall holds, the shared store, and
 * thirty-seven halls of one to a dozen lines each — holding some thousands of presses, a few to a few dozen a line and
 * one line of them several hundred long. Every press states what it held on the days it held something over six
 * years, and that as a share of what it holds; every hall and line how many of its presses held something each day,
 * and that as a share. The finishing room's machines state nothing they hold, so they, their lines and the room draw
 * no share: rows with no figures among rows that have them. Beneath each press a row for each kind of step its jobs
 * land on. The jobs (600,000 unless asked otherwise, fewer than 100,000,000) are shared over the presses' step rows,
 * each a few hours to a few days long, carrying what an inspector reads. A job that ended before the Plan's now is
 * done; any other wears one of the four states, drawn, so the rail's State narrows the jobs across and after now to
 * a share of them at every date.
 *
 * The same counts write the same files on the same Node: a press's kinds of step are drawn by sorting with a random
 * comparator, whose draws follow the engine's sort.
 *
 * @packageDocumentation
 */

import { closeSync, openSync, statSync, writeSync } from "node:fs";
import { Beast2ElementWriter, DateTimeType, SortedMap, StringType, compareFor, none, some, variant } from "@elaraai/east";
import type { ValueTypeOf } from "@elaraai/east";
import { NEST_FROM, NEST_NOW, NEST_TO, NestHallKey, NestJobs, NestLanding, NestLine, NestLineKey, NestPress, NestRows, NestStep } from "./types.ts";

const [rowsOut, jobsOut, count] = process.argv.slice(2);
// An order's number is eight digits, so that the orders' keys come in the order they are written.
if (rowsOut === undefined || jobsOut === undefined || (count !== undefined && !/^\d{1,8}$/.test(count))) {
    console.error("usage: tsx generate.ts <rows.beast2> <jobs.beast2> [jobs, fewer than 100,000,000]");
    process.exit(2);
}
const totalJobs = Number(count ?? 600_000);

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const from = NEST_FROM.getTime();
const days = Math.round((NEST_TO.getTime() - from) / DAY);
const now = NEST_NOW.getTime();

/** A seeded stream of numbers in [0, 1) — mulberry32 — so the same counts write the same files. */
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
const random = seeded(1_832);

type HallKey = ValueTypeOf<typeof NestHallKey>;
type LineKey = ValueTypeOf<typeof NestLineKey>;
type Step = ValueTypeOf<typeof NestStep>;

const WORK = [
    "Plate change", "Wash up", "Proof", "Make ready", "Print", "Varnish", "Dry", "Cut", "Fold", "Stitch", "Trim", "Pack",
    "Inspect", "Ink top-up", "Blanket change", "Calibrate", "Clean", "Count", "Label", "Move",
];
const STOCKS = ["Board", "Gloss", "Kraft", "Silk", "Uncoated"];
const TEAMS = ["Day crew", "Night crew", "Swing crew", "Relief", "Maintenance", "Dispatch"];
const CAPABILITIES = ["Press operator", "Finisher", "Fitter", "Checker", "Driver", "Lead hand"];
const STATES = ["done", "running", "planned", "draft"] as const;

/** The finishing room's kinds of machine. */
const FINISHING_KINDS = 6;
/** The most lines a hall holds. */
const MOST_LINES = 12;
/** Which line, in the order they are written, is the long one, and how many presses it holds. */
const LONG_LINE = 24;
const LONG_LINE_PRESSES = 440;

/** How many lines a group holds: the finishing room a line a kind of machine, the store and the loose presses one, a hall one to a dozen, most of them few. */
const linesOf = (hall: HallKey): number => hall.type === "finishing" ? FINISHING_KINDS
    : hall.type === "shared" || hall.value.type === "none" ? 1
        : Math.min(MOST_LINES, 1 + Math.floor(-Math.log(1 - random()) * 2.4));

interface PressPlan { code: string; hall: HallKey; line: LineKey; on: "press" | "machine" | "shared"; steps: Step[] }
const presses: PressPlan[] = [];

const dayDate = (d: number): Date => new Date(from + d * DAY);
const dates = Array.from({ length: days }, (_, d) => dayDate(d));
const compareDate = compareFor(DateTimeType);
const compareStep = compareFor(NestStep);
const compareLine = compareFor(NestLineKey);
const compareHall = compareFor(NestHallKey);
const compareString = compareFor(StringType);

/** The groups' keys, in key order. */
const hallKeys: HallKey[] = [variant("finishing", null), variant("hall", none)];
for (let h = 0; h < 37; h++) hallKeys.push(variant("hall", some(`H${String(100 + h)}`)));
hallKeys.push(variant("shared", "S1"));
hallKeys.sort(compareHall);

const began = performance.now();
const rowsFd = openSync(rowsOut, "w");
const rowsWriter = new Beast2ElementWriter(NestRows, (bytes) => { writeSync(rowsFd, bytes); });
let pressNo = 10_000;
let lineAt = 0;
for (const hallKey of hallKeys) {
    const lineCount = linesOf(hallKey);
    const lineKeys: LineKey[] = [];
    for (let l = 0; l < lineCount; l++) {
        lineKeys.push(hallKey.type === "finishing" ? variant("kind", `Kind ${l + 1}`)
            : l === 0 && lineCount > 2 ? variant("line", none) : variant("line", some(`L${String(lineAt + l).padStart(3, "0")}`)));
    }
    lineKeys.sort(compareLine);
    const hallHolding = new Int32Array(days);
    let hallPresses = 0;
    const lines = new SortedMap<LineKey, ValueTypeOf<typeof NestLine>>([], compareLine);
    for (const lineKey of lineKeys) {
        lineAt += 1;
        // One long line; the rest a few to a few dozen.
        const size = hallKey.type === "shared" ? 1 : hallKey.type === "finishing" ? 3 + Math.floor(random() * 4)
            : lineAt === LONG_LINE ? LONG_LINE_PRESSES : 5 + Math.floor(random() * 60);
        const lineHolding = new Int32Array(days);
        const rowsOfLine = new SortedMap<string, ValueTypeOf<typeof NestPress>>([], compareString);
        for (let p = 0; p < size; p++) {
            pressNo += 1;
            const code = hallKey.type === "finishing" ? `M${pressNo}` : hallKey.type === "shared" ? "S1" : `P${pressNo}`;
            const on: PressPlan["on"] = hallKey.type === "finishing" ? "machine" : hallKey.type === "shared" ? "shared" : "press";
            const capacity = hallKey.type === "finishing" ? undefined : Math.round(5 + random() * 115) * 1000;
            // The days it held something: runs of busy and idle days.
            const load = new SortedMap<Date, number>([], compareDate);
            const utilisation = new SortedMap<Date, number>([], compareDate);
            let busy = random() < 0.6;
            let left = 3 + Math.floor(random() * 40);
            const level = 0.3 + random() * 0.7;
            for (let d = 0; d < days; d++) {
                if (left-- <= 0) { busy = !busy; left = 3 + Math.floor(random() * (busy ? 60 : 30)); }
                if (!busy || capacity === undefined) continue;
                const held = Math.round(capacity * Math.min(1, level * (0.8 + random() * 0.4)));
                load.set(dates[d]!, held);
                utilisation.set(dates[d]!, Math.round(1000 * held / capacity) / 10);
                lineHolding[d]! += 1;
            }
            // Its step rows: a kind of work each, or an intake and an output by stock on a machine.
            const steps: Step[] = [];
            if (on === "machine") {
                for (const stock of STOCKS) { steps.push(variant("intake", some(stock))); steps.push(variant("output", some(stock))); }
                steps.push(variant("intake", none));
            } else {
                const n = 8 + Math.floor(random() * 8);
                const pool = [...WORK].sort(() => random() - 0.5).slice(0, n);
                for (const w of pool) steps.push(variant("work", w));
            }
            steps.sort(compareStep);
            presses.push({ code, hall: hallKey, line: lineKey, on, steps });
            rowsOfLine.set(code, {
                capacity: capacity === undefined ? none : some(capacity),
                load,
                landing: new SortedMap<string, ValueTypeOf<typeof NestLanding>>([[code, {
                    what: lineKey.type === "kind" ? variant("machine", lineKey.value) : on === "shared" ? variant("shared", null) : variant("press", null),
                    steps: new SortedMap(steps.map((s) => [s, {}] as const), compareStep),
                }]], compareString),
                utilisation,
            });
        }
        const holding = new SortedMap<Date, bigint>([], compareDate);
        const occupancy = new SortedMap<Date, number>([], compareDate);
        for (let d = 0; d < days; d++) {
            holding.set(dates[d]!, BigInt(lineHolding[d]!));
            occupancy.set(dates[d]!, Math.round(1000 * lineHolding[d]! / size) / 10);
            hallHolding[d]! += lineHolding[d]!;
        }
        hallPresses += size;
        lines.set(lineKey, {
            name: lineKey.type === "line" ? lineKey.value : none, presses: BigInt(size), holding, rows: rowsOfLine, occupancy,
        });
    }
    const holding = new SortedMap<Date, bigint>([], compareDate);
    const occupancy = new SortedMap<Date, number>([], compareDate);
    for (let d = 0; d < days; d++) {
        holding.set(dates[d]!, BigInt(hallHolding[d]!));
        occupancy.set(dates[d]!, Math.round(1000 * hallHolding[d]! / hallPresses) / 10);
    }
    rowsWriter.add([hallKey, {
        name: hallKey.type === "hall" ? hallKey.value : none, presses: BigInt(hallPresses), holding, lines, occupancy,
    }]);
}
rowsWriter.finish();
closeSync(rowsFd);
console.log(`${rowsOut}: ${hallKeys.length} groups, ${lineAt} lines, ${presses.length} presses, ${days} days, ` +
    `${(statSync(rowsOut).size / 1e6).toFixed(0)} MB, ${((performance.now() - began) / 1000).toFixed(0)} s`);

/** The lifecycle a job wears, by where it stands to now. */
const lifecycleOf = (start: number, end: number) => end <= now ? variant("actual", null)
    : start <= now ? variant("in-progress", null)
        : start < now + 14 * DAY ? variant("confirmed", null)
            : variant("estimated", null);

// The jobs, one an order and the orders numbered in the order they are written, so their keys come in key order.
const jobsFd = openSync(jobsOut, "w");
const jobsWriter = new Beast2ElementWriter(NestJobs, (bytes) => { writeSync(jobsFd, bytes); });
const span = NEST_TO.getTime() - from;
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)]!;
const opt = <T>(x: T, p: number) => (random() < p ? some(x) : none);
/**
 * The state a job wears: done where it ended before now, as its lifecycle is actual; else any of the four, drawn. A
 * job whose work is over but whose last quarter hour crosses now is running, as its lifecycle is in progress, and
 * draws nothing, so the draws after it are the ones they were.
 */
const stateOf = (end: number, over: boolean): typeof STATES[number] => end <= now ? "done" : over ? "running" : pick(STATES);
for (let j = 0; j < totalJobs; j++) {
    const press = presses[Math.floor(random() * presses.length)]!;
    const step = pick(press.steps);
    const start = from + Math.floor((random() * span) / (HOUR / 4)) * (HOUR / 4);
    const hours = random() < 0.8 ? 1 + random() * 10 : 12 + random() * 96;
    const end = Math.min(from + span, start + Math.ceil(hours * 4) * (HOUR / 4));
    const legs = Array.from({ length: 1 + Math.floor(random() * 3) }, () => ({ press: pick(presses).code, sheets: Math.round(random() * 50_000) }));
    const others = Array.from({ length: Math.floor(random() * 3) }, () => ({ press: pick(presses).code, sheets: Math.round(random() * 50_000) }));
    const notes = Array.from({ length: Math.floor(random() * 3) }, () => `${pick(WORK)} checked by ${pick(TEAMS)}`);
    const work = step.type === "work" ? step.value : step.type === "intake" ? "Intake" : "Output";
    const on = variant(press.on, press.code);
    jobsWriter.add([{ order: `O-${String(j).padStart(8, "0")}`, on }, {
        on, hall: press.hall, line: press.line, holder: press.code, step,
        plan: `PL-${Math.floor(j / 40)}`, state: variant(stateOf(end, start + hours * HOUR <= now), null),
        worktype: opt(work, 0.95), capability: opt(pick(CAPABILITIES), 0.8), team: opt(pick(TEAMS), 0.8),
        start: new Date(start), end: new Date(end), lifecycle: lifecycleOf(start, end),
        title: `${work} ${press.code}`, legs, others, sheets: opt(Math.round(random() * 100_000), 0.7), notes,
    }]);
}
jobsWriter.finish();
closeSync(jobsFd);
console.log(`${jobsOut}: ${totalJobs.toLocaleString("en")} jobs, ${(statSync(jobsOut).size / 1e6).toFixed(0)} MB, ` +
    `${((performance.now() - began) / 1000).toFixed(0)} s in all`);
