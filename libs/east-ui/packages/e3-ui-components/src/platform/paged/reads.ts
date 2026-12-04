/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The paging runtime's second layer: single reads. A window, fetched pinned or
 * answered from a landed one that covers it (#1217); one key search, its answer
 * re-firing its channel with the rest of its burst (#1360); and the rows reads
 * by key hold at a revision, by key and by position, which a later search or
 * one-row window is answered from (#1351).
 *
 * @packageDocumentation
 */

import { SortedMap, compareFor, fromEastTypeValue, decodeBeast2For, none, parseFor, printFor, some, type EastTypeValue } from "@elaraai/east";
import type { DatasetPage, DatasetFindQuery, DatasetFindResult } from "@elaraai/e3-api-client";
import type { TreePath } from "@elaraai/e3-types";

import type { PagedSelector, PagedRow, PagedRun } from "./api.js";
import { pagedWindowFamily, pagedTotalKey } from "./keys.js";
import { isPermanentPageError, failureOf } from "./errors.js";
import { type PageEntry, type Snapshot, type HeldRows, type RunSpans, MAX_HELD_ROWS } from "./state.js";
import { coveringAt, elementCount, cutWindow } from "./windows.js";
import { PagedChannels } from "./channels.js";

/**
 * What a spec watches a paging runtime by (test use only), as the Calendar's
 * frame is watched by its render probe: each landed channel a read looks at as
 * it seeks one that answers it — a window covering the window it reads
 * (#1217), or one holding the key it reads the row of (#1351) — and the
 * stretches of its runs a read of runs takes from the landed reads that hold
 * them, which e3 is never asked for (#1797).
 */
export interface PagedRuntimeProbe {
    /** Called for each landed channel a read looks at. */
    readonly looked?: () => void;
    /** Called with how many stretches of a read's runs it takes from landed reads, for a read that takes any. */
    readonly took?: (stretches: number) => void;
}

/**
 * A stretch of one of a read's runs (#1797): its rows, and where they are had
 * from — a landed read that holds them (its channel, and where they start in
 * its window), a read on its way that asks them (its channel), or e3.
 */
export type RunStretch =
    | { readonly from: "held"; readonly row: number; readonly count: number; readonly key: string; readonly at: number }
    | { readonly from: "coming"; readonly row: number; readonly count: number; readonly key: string }
    | { readonly from: "e3"; readonly row: number; readonly count: number };

/** A read of a family's rows that holds some, landed, or asks them on its way: its channel, and its runs, ascending, each where it sits in its window. */
interface RunsHolder {
    readonly key: string;
    readonly landed: boolean;
    readonly runs: RunSpans["runs"];
}

/** The last of some ascending runs that starts at or before `row`: its index, or -1 where none does. */
function runAtOrBefore(runs: RunSpans["runs"], row: number): number {
    let lo = 0;
    let hi = runs.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (runs[mid]!.row <= row) lo = mid + 1;
        else hi = mid;
    }
    return lo - 1;
}

/** The probe a spec installed; `undefined` outside tests. */
let pagedRuntimeProbe: PagedRuntimeProbe | undefined;

/**
 * Install (or clear) the probe every paging runtime is watched by. Test use only.
 *
 * @param probe - What watches the runtimes; `undefined` clears it
 */
export function setPagedRuntimeProbe(probe: PagedRuntimeProbe | undefined): void {
    pagedRuntimeProbe = probe;
}

/**
 * Single windows and searches over the channels, and the rows reads by key hold: the paging runtime's second layer.
 */
export class PagedReads extends PagedChannels {
    /** Each key type's printer and parser, and each landed Dict window's keys
     *  in order — what reads by key look keys up by (#1351). */
    protected readonly printers = new WeakMap<EastTypeValue, (key: unknown) => string>();
    protected readonly parsers = new WeakMap<EastTypeValue, ReturnType<typeof parseFor>>();
    protected readonly keysOfWindows = new WeakMap<object, readonly unknown[]>();

    // ----- window loading --------------------------------------------------

    /** Start the pinned fetch for a window if it is due one, returning its
     *  channel. */
    protected ensureWindow(
        sourceType: EastTypeValue,
        workspace: string,
        path: TreePath,
        snapshot: Snapshot,
        revision: string,
        offset: number,
        limit: number,
        selector: PagedSelector,
        key: string,
    ): PageEntry {
        const entry = this.channel(snapshot, key);
        if (!this.due(entry)) return entry;
        const { seq, signal } = this.launchFetch(key, entry);
        // Where it asked: a read inside it waits on it while it is in flight (#1596).
        entry.asking = { family: pagedWindowFamily(workspace, path, revision, selector), offset, count: limit };
        const api = this.api;

        void (async () => {
            let page: DatasetPage;
            try {
                if (api === null) throw new Error("no PagedApi installed");
                page = await api.getPage(workspace, path, {
                    offset, limit, hash: revision,
                    ...(selector.index !== null && { index: selector.index, join: selector.join }),
                }, signal);
            } catch (err) {
                // Aborted: no read waits on it any longer, and its channel is idle again (CL6).
                if (signal.aborted) return;
                if (this.followed(workspace, path, snapshot, revision, err)) return;
                this.fail(key, seq, failureOf(path, err), isPermanentPageError(err));
                console.error(`Data.bindPaged: fetch failed for ${key}:`, err);
                return;
            }
            if (signal.aborted || !this.pinnedTo(snapshot, revision)) return;
            let decoded: unknown;
            try {
                decoded = decodeBeast2For(sourceType)(page.data);
            } catch (err) {
                // A window of this content that does not decode as the
                // source's type never will.
                this.fail(key, seq, `${failureOf(path, err)} (the window does not decode as the source's type)`, true);
                console.error(`Data.bindPaged: decode failed for ${key}:`, err);
                return;
            }
            const count = elementCount(sourceType, decoded);
            const landed = this.apply(key, seq, (e) => {
                e.status = "loaded";
                e.window = decoded;
                e.total = page.totalElements;
                // Where it sits, by what it holds — a read it covers is answered from it (#1217).
                if (count !== undefined) e.span = { family: pagedWindowFamily(workspace, path, revision, selector), offset, count };
                delete e.error;
            });
            if (!landed) return;
            this.touchWindow(key);
            // Any landed window teaches the revision's total — publish it on
            // the total's channel so a reader watching `total()` re-fires.
            const totalKey = this.publishTotal(workspace, path, snapshot, revision, selector, page.totalElements);
            // Its readers hear with the burst it lands in, once a frame (CL9).
            this.notifyLanded(totalKey !== undefined ? [key, totalKey] : [key]);
        })();
        return entry;
    }

    /**
     * Record a source's total elements learned from any landed read (window,
     * runs, rows, or join), returning its total channel key when it moved so
     * readers watching `total()` re-fire.
     *
     * @param workspace - The workspace
     * @param path - The dataset's path
     * @param snapshot - The dataset's snapshot
     * @param revision - The pinned revision
     * @param selector - The rows the total counts
     * @param totalElements - The total reported by `X-Total-Elements`, if known
     * @returns The total channel key if the total moved, else `undefined`
     */
    protected publishTotal(
        workspace: string,
        path: TreePath,
        snapshot: Snapshot,
        revision: string,
        selector: PagedSelector,
        totalElements: number | undefined,
    ): string | undefined {
        if (totalElements === undefined) return undefined;
        const totalKey = pagedTotalKey(workspace, path, revision, selector);
        const totalEntry = this.channel(snapshot, totalKey);
        if (totalEntry.total === totalElements) return undefined;
        totalEntry.total = totalElements;
        totalEntry.status = "loaded";
        delete totalEntry.error;
        return totalKey;
    }

    /**
     * Answer a window from a landed one of its family that covers it — the
     * same rows at the same revision (#1217), a window's or one run of a runs
     * read's (#1351): the cut lands in the window's own channel, so it keeps
     * one identity, and nothing is fetched. The channel is the snapshot's, so
     * a move drops the cut with every window. Only the landed windows are
     * looked at — at most {@link MAX_RETAINED_WINDOWS}, or past it what its
     * readers hold — never every channel of the revision.
     *
     * @param sourceType - The source's type
     * @param family - The window's family
     * @param offset - The window's first element
     * @param limit - How many elements it asks for
     * @param key - The window's channel's key
     * @param into - The window's channel, not loaded
     */
    protected cutFromCovering(
        sourceType: EastTypeValue, family: string, offset: number, limit: number, key: string, into: PageEntry,
    ): void {
        for (const landed of this.loadedWindows.keys()) {
            pagedRuntimeProbe?.looked?.();
            const covering = this.entries.get(landed);
            if (covering === undefined || covering === into || covering.status !== "loaded" || covering.window === undefined) continue;
            const from = coveringAt(covering, family, offset, limit);
            if (from === undefined) continue;
            const cut = cutWindow(sourceType, covering.window, from, limit);
            if (cut === undefined) return;
            this.landFromCache(key, into, (e) => {
                e.window = cut;
                if (covering.total !== undefined) e.total = covering.total;
                e.span = { family, offset, count: limit };
            });
            // A one-row cut is kept apart from the windows it is cut from (#1596); one of more rows is a window of the cap's.
            if (limit === 1) this.keepCut(key);
            // The covering window was read, through its cut.
            this.touchWindow(landed);
            return;
        }
    }

    /**
     * A read's runs cut into stretches at the edges of what the reads of its
     * family hold (#1797): a stretch a landed read holds — a window's, or a
     * run of a runs read's (#1217, #1351) — is had from it; one a read on its
     * way asks — a window's (#1596), or a runs read's — waits on it; the rest
     * are e3's to ask. Of the reads holding a row, a landed one is taken
     * before one on its way, and of two alike the one holding more of what
     * follows. So a read of rows a read before it brought, or is bringing,
     * under other searches — a change of period's cells, a run a period's
     * tiles widen — asks e3 only for what no read holds or asks. Only the
     * landed windows and the reads in flight are looked at, never every
     * channel of the revision.
     *
     * @param family - The read's family
     * @param runs - Its runs: ascending, disjoint, each inside the source
     * @param into - The read's own channel, never one a stretch is had from
     * @returns The stretches, in order: together the runs, each had wholly from one place
     */
    protected stretchesOf(family: string, runs: readonly PagedRun[], into: PageEntry): RunStretch[] {
        const holders: RunsHolder[] = [];
        for (const key of this.loadedWindows.keys()) {
            pagedRuntimeProbe?.looked?.();
            const entry = this.entries.get(key);
            if (entry === undefined || entry === into || entry.status !== "loaded" || entry.window === undefined) continue;
            if (entry.span !== undefined) {
                if (entry.span.family === family) holders.push({ key, landed: true, runs: [{ row: entry.span.offset, count: entry.span.count, at: 0 }] });
            } else if (entry.runSpans !== undefined && entry.runSpans.family === family) {
                holders.push({ key, landed: true, runs: entry.runSpans.runs });
            }
        }
        for (const key of this.fetching.keys()) {
            const entry = this.entries.get(key);
            if (entry === undefined || entry === into || entry.status !== "running") continue;
            if (entry.askingRuns !== undefined && entry.askingRuns.family === family) {
                holders.push({ key, landed: false, runs: entry.askingRuns.runs });
            } else if (entry.asking !== undefined && entry.asking.family === family) {
                holders.push({ key, landed: false, runs: [{ row: entry.asking.offset, count: entry.asking.count, at: 0 }] });
            }
        }
        const stretches: RunStretch[] = [];
        for (const [row, count] of runs) {
            const end = row + count;
            for (let at = row; at < end;) {
                // The read to have row `at` from, and — none holding it — where the rows the next one holds begin.
                let by: { readonly holder: RunsHolder; readonly run: RunSpans["runs"][number] } | undefined;
                let next = end;
                for (const holder of holders) {
                    const i = runAtOrBefore(holder.runs, at);
                    const run = holder.runs[i];
                    if (run !== undefined && at < run.row + run.count) {
                        if (by === undefined || (holder.landed !== by.holder.landed ? holder.landed : run.row + run.count > by.run.row + by.run.count)) {
                            by = { holder, run };
                        }
                        continue;
                    }
                    const after = holder.runs[i + 1];
                    if (after !== undefined && after.row < next) next = after.row;
                }
                if (by === undefined) {
                    stretches.push({ from: "e3", row: at, count: next - at });
                    at = next;
                    continue;
                }
                const upto = Math.min(end, by.run.row + by.run.count);
                stretches.push(by.holder.landed
                    ? { from: "held", row: at, count: upto - at, key: by.holder.key, at: by.run.at + (at - by.run.row) }
                    : { from: "coming", row: at, count: upto - at, key: by.holder.key });
                at = upto;
            }
        }
        return stretches;
    }

    /**
     * A read's stretches cut from where they are had (#1797), in order, once
     * none waits on a read on its way: each one a landed read holds cut from
     * it, and those asked of e3 cut in turn from the window e3 answered for
     * them all. Each landed read cut from was read, through its cut — touched
     * once every cut is made, so none goes before it is.
     *
     * @param sourceType - The source's type
     * @param stretches - The read's stretches
     * @param fetched - The window e3 answered for the stretches asked of it, in order; `undefined` where none was
     * @returns Each stretch's cut, in order; `undefined` while one waits on a read on its way, or where a read no longer holds its stretch
     */
    protected cutStretches(sourceType: EastTypeValue, stretches: readonly RunStretch[], fetched: unknown): unknown[] | undefined {
        const cuts: unknown[] = [];
        const read = new Set<string>();
        let taken = 0;
        // Where the next stretch asked of e3 starts in the window it answered.
        let into = 0;
        for (const stretch of stretches) {
            if (stretch.from === "coming") return undefined;
            if (stretch.from === "e3") {
                const cut = fetched === undefined ? undefined : cutWindow(sourceType, fetched, into, stretch.count);
                if (cut === undefined) return undefined;
                cuts.push(cut);
                into += stretch.count;
                continue;
            }
            const entry = this.entries.get(stretch.key);
            if (entry === undefined || entry.status !== "loaded" || entry.window === undefined) return undefined;
            const cut = cutWindow(sourceType, entry.window, stretch.at, stretch.count);
            if (cut === undefined) return undefined;
            cuts.push(cut);
            read.add(stretch.key);
            taken += 1;
        }
        for (const key of read) this.touchWindow(key);
        if (taken > 0) pagedRuntimeProbe?.took?.(taken);
        return cuts;
    }

    /**
     * A window in flight that covers a read of `[offset, offset + limit)` of a
     * family (#1596): the read waits on it, its rows cut from that window once
     * it lands, rather than asking for them on its own. Only the reads in
     * flight are looked at, never every channel of the revision.
     *
     * @param family - The read's family
     * @param offset - The read's first element
     * @param limit - How many elements it asks for
     * @param key - The read's own channel
     * @returns The covering window's channel; `undefined` when no window in flight covers it
     */
    protected coveringInFlight(family: string, offset: number, limit: number, key: string): string | undefined {
        for (const candidate of this.fetching.keys()) {
            if (candidate === key) continue;
            const entry = this.entries.get(candidate);
            const asked = entry?.status === "running" ? entry.asking : undefined;
            if (asked !== undefined && asked.family === family && asked.offset <= offset && offset + limit <= asked.offset + asked.count) return candidate;
        }
        return undefined;
    }

    /** Start the pinned fence search for one key query if it is due one,
     *  returning its channel — the seek sibling of {@link ensureWindow}. Its
     *  answer re-fires its channel with the rest of its burst (#1360). */
    protected ensureSeek(
        workspace: string,
        path: TreePath,
        snapshot: Snapshot,
        revision: string,
        selector: PagedSelector,
        query: DatasetFindQuery,
        key: string,
    ): PageEntry {
        const entry = this.channel(snapshot, key);
        if (!this.due(entry)) return entry;
        const { seq, signal } = this.launchFetch(key, entry);
        const api = this.api;
        const burst = this.joinBurst(pagedWindowFamily(workspace, path, revision, selector));

        void (async () => {
            let answered = false;
            try {
                let range: DatasetFindResult;
                try {
                    if (api === null) throw new Error("no PagedApi installed");
                    range = await api.findKey(workspace, path, { ...query, hash: revision }, signal);
                } catch (err) {
                    if (signal.aborted) return;
                    if (this.followed(workspace, path, snapshot, revision, err)) return;
                    answered = this.apply(key, seq, this.failure(failureOf(path, err), isPermanentPageError(err)));
                    console.error(`Data.bindPaged: key search failed for ${key}:`, err);
                    return;
                }
                if (!this.pinnedTo(snapshot, revision)) return;
                answered = this.apply(key, seq, (e) => {
                    e.status = "loaded";
                    e.range = range;
                    delete e.error;
                });
            } finally {
                // Every way out leaves the burst, so its last member re-fires the rest.
                this.leaveBurst(burst, answered ? key : undefined);
            }
        })();
        return entry;
    }

    /** A printer of a key type's East text, built once per type. */
    protected printerOf(keyType: EastTypeValue): (key: unknown) => string {
        let print = this.printers.get(keyType);
        if (print === undefined) {
            print = printFor(keyType) as (key: unknown) => string;
            this.printers.set(keyType, print);
        }
        return print;
    }

    /** A parser of a key type's East text, built once per type. */
    protected parserOf(keyType: EastTypeValue): (text: string) => ReturnType<ReturnType<typeof parseFor>> {
        let parse = this.parsers.get(keyType);
        if (parse === undefined) {
            parse = parseFor(keyType);
            this.parsers.set(keyType, parse);
        }
        return parse;
    }

    /** The rows a family's reads by key hold, made empty on first use. */
    protected heldRowsOf(snapshot: Snapshot, family: string, keyType: EastTypeValue): HeldRows {
        let held = snapshot.held.get(family);
        if (held === undefined) {
            held = { byKey: new SortedMap<unknown, PagedRow>(undefined, compareFor(fromEastTypeValue(keyType))), byPosition: new Map() };
            snapshot.held.set(family, held);
        }
        return held;
    }

    /** Hold a read's rows, each by its key and the dataset's by position too;
     *  past {@link MAX_HELD_ROWS}, the family's older rows go first. */
    protected hold(snapshot: Snapshot, family: string, keyType: EastTypeValue, rows: readonly PagedRow[]): void {
        let held = this.heldRowsOf(snapshot, family, keyType);
        if (held.byKey.size + rows.length > MAX_HELD_ROWS) {
            snapshot.held.delete(family);
            held = this.heldRowsOf(snapshot, family, keyType);
        }
        for (const row of rows) {
            held.byKey.set(row.key, row);
            if (row.row.type === "some") held.byPosition.set(row.position, row);
        }
    }

    /** The row a landed Dict window of a family holds under a key — or the
     *  key's absence, when the window's span takes it in — and its position.
     *  Only the landed windows are looked at, never every channel of the
     *  revision. */
    protected rowInWindows(family: string, keyType: EastTypeValue, key: unknown): PagedRow | undefined {
        const cmp = compareFor(fromEastTypeValue(keyType)) as (a: unknown, b: unknown) => number;
        for (const channelKey of this.loadedWindows.keys()) {
            pagedRuntimeProbe?.looked?.();
            const entry = this.entries.get(channelKey);
            const span = entry?.span;
            if (entry === undefined || entry.status !== "loaded" || entry.window === undefined || span === undefined || span.family !== family) continue;
            const keys = this.windowKeys(entry.window as ReadonlyMap<unknown, unknown>);
            if (keys.length === 0 || cmp(key, keys[0]) < 0 || cmp(key, keys[keys.length - 1]) > 0) continue;
            let lo = 0;
            let hi = keys.length;
            while (lo < hi) {
                const mid = (lo + hi) >> 1;
                if (cmp(keys[mid], key) < 0) lo = mid + 1;
                else hi = mid;
            }
            const window = entry.window as ReadonlyMap<unknown, unknown>;
            return cmp(keys[lo], key) === 0
                ? { key: keys[lo], row: some(window.get(keys[lo])), position: span.offset + lo }
                : { key, row: none, position: span.offset + lo };
        }
        return undefined;
    }

    /** A Dict window's keys, in order, listed once per window. */
    protected windowKeys(window: ReadonlyMap<unknown, unknown>): readonly unknown[] {
        let keys = this.keysOfWindows.get(window);
        if (keys === undefined) {
            keys = [...window.keys()];
            this.keysOfWindows.set(window, keys);
        }
        return keys;
    }

    /** The row a family's reads by key hold under a key's East text, when they
     *  hold one — what a search by the key answers from (#1351). */
    protected heldRow(snapshot: Snapshot, family: string, sourceType: EastTypeValue, literal: string): PagedRow | undefined {
        if (sourceType.type !== "Dict") return undefined;
        const held = snapshot.held.get(family);
        if (held === undefined) return undefined;
        const parsed = this.parserOf((sourceType.value as { key: EastTypeValue }).key)(literal);
        return parsed.success ? held.byKey.get(parsed.value) : undefined;
    }
}
