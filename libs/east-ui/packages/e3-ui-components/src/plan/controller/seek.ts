/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * The paged canvas's key search (#574), framework-free (#815).
 *
 * # Bridging a tracked read to a promise
 *
 * `<DatasetKeySearch>` is promise-based (`onFind` returns a `Promise`), while
 * `seek` is a tracked platform read: `none` means "still searching" and the
 * channel re-fires when it lands. The two meet here — the query is held, the
 * read runs as a tracked read so its channel is registered, and the pending
 * promise settles on the read that lands the answer — for a query that names
 * no one key (east-workspace#1696), once its first match's own key is read
 * too, which the canvas then goes to.
 *
 * # Matches in several runs
 *
 * The source is searched through the one search of a paged source
 * (`seekKeyRuns`), which finds a run for each source of a composite record the
 * text starts keys of (east-workspace#2063). The box is answered the matches
 * as one stretch of rows from the first run's start, as one run's are: its row
 * `k` past that start is the `k`-th match, which {@link SeekDriver.elementAt}
 * says the place of.
 *
 * @packageDocumentation
 */

import { StringType, equalFor, none } from "@elaraai/east";
import type { DatasetKeyMatchRange, DatasetKeyQuery, DatasetKeySearchProps } from "@elaraai/east-ui-components";
import { seekKeyRuns } from "@elaraai/east-ui/internal";
import { createTrackedRead } from "@elaraai/east-ui-components/internal";
import type { PlanRootValue, PlanRowValue } from "../model.js";
import type { PlanPagedSourceValue } from "../use-plan-paging.js";
import { soughtKeyOf } from "../use-seek.js";
import { STRING_KEYS, editedKeysOf, kindKeys, type KindKeys } from "../../shared/schedule/kind-keys.js";
import { foundRange, stretchesAt } from "../../shared/schedule/match-runs.js";

const stringEqual = equalFor(StringType);

/**
 * The keys a canvas's rows name their elements by (east-workspace#1696): the
 * type of the keys its `data` holds its entries by, as its root carries it. A
 * row's id starts with its element's key's text — a String key as itself, any
 * other as East prints it (#822) — so a key typed into a search is read at
 * that type, and the keys a search finds are ordered by it, never by their
 * text. String's for a canvas with no `data`, whose rows no search reads.
 *
 * @param keyType - The root's `rowsKeyType`
 * @returns The rows' keys
 */
export function planRowKeys(keyType: PlanRootValue["rowsKeyType"]): KindKeys {
    return keyType.type === "some" ? kindKeys(keyType.value) : STRING_KEYS;
}

/** No source of `data`'s is known to be one loads write. */
const NO_SOURCES: readonly string[] = [];

/**
 * How a Plan says the key of an entry of its `data` where it has no row to name it by (east-workspace#2079): as its rows
 * draw it, a composite record's inside its source, which the row's tag names — of one the Plan saves through, whose
 * editing names the sources loads write. Any other is said by its label, its case with it.
 *
 * @param root - The root's key type and its editing
 * @returns An entry's key in words, from its text
 */
export function planRowKeyText({ rowsKeyType, editing }: Pick<PlanRootValue, "rowsKeyType" | "editing">): (key: string) => string {
    const externalSources = editing.type === "some" ? editing.value.externalSources : NO_SOURCES;
    return editedKeysOf({ editing: { keyType: rowsKeyType }, externalSources, solutionSource: none }).drawnOfText;
}

/**
 * The key of the element a row came from — its id's first path segment — or
 * `undefined` for a row no element placed (a section header).
 *
 * @param row - A canvas row
 * @returns The element key
 */
export function elementKeyOf(row: PlanRowValue): string | undefined {
    return row.id.type === "entry" ? row.id.value.path[0] : undefined;
}

/** The decoded `seek` capability of a paged source. */
export type PlanSeekFn = Extract<PlanPagedSourceValue["seek"], { type: "some" }>["value"];

/** What the canvas renders from the search. */
export interface PlanSeekSnapshot {
    /** The key the last query sought, and where its run started in the source
     *  — `null` between searches. */
    sought: { key: string; row: number } | null;
    /** Why the last search failed — its `seek` threw — until the next search
     *  or a clear (#811: the toolbar states it; the canvas carries on). */
    searchError: string | undefined;
    /** Counts the snapshots of the source's data a standing query was asked
     *  again in (#821, #1199): the search control asks the query it holds again
     *  as it moves, its text kept, so its matches index the new snapshot. */
    again: number;
}

export const NO_SEEK: PlanSeekSnapshot = { sought: null, searchError: undefined, again: 0 };

/** Options for {@link createSeekDriver}. */
export interface SeekDriverOptions {
    /** Drop the paging driver's pending jump pin — a cleared search has no target (#614). */
    clearJump: () => void;
    /** Called once per change to the snapshot. */
    onChange: () => void;
    /** The rows' keys as the canvas's root names them now ({@link planRowKeys}): what a query's sought key is read at. */
    keys: () => KindKeys;
}

/** The search's handle. */
export interface SeekDriver {
    getSnapshot(): PlanSeekSnapshot;
    /** The source whose seek and bounded pages answer the search. */
    setSource(source: PlanPagedSourceValue | undefined): void;
    /** Locate a query — resolves when the tracked search lands. */
    find(query: DatasetKeyQuery): Promise<DatasetKeyMatchRange>;
    /** Read the bounded head of the match run, whether or not its canvas window is resident. */
    listRange: DatasetKeySearchProps["onListRange"];
    /**
     * The source position of a match, by the row the box names it by: that row
     * itself where the matches are one run, and with no search standing.
     *
     * @param row - The box's row: the first match's, and one more for each after it
     * @returns The position; `undefined` past the last match of several runs
     */
    elementAt(row: number): number | undefined;
    /** A previously labelled match's key, by the box's row, for an exact jump. */
    keyAt(row: number): string | undefined;
    /** Drop the query and its jump target. */
    clear(): void;
    /**
     * The source's data moved to another snapshot (#821, #1199): a standing
     * query's match positions index the previous snapshot's rows, so it is
     * asked again — `again` moves, and the control asks the query it holds
     * once more, its text kept. Nothing without a query. A pending jump keeps
     * its pin: its window lands at the new snapshot like any other.
     */
    askAgain(): void;
    /** Ask again — a pending search re-subscribes to its answer (after a
     *  {@link SeekDriver.disconnect}), and settles if it has landed. */
    refresh(): void;
    /** Stop listening for the pending answer until the next `refresh`. The
     *  query and its promise are kept. */
    disconnect(): void;
}

/**
 * Where a search positions the canvas, and where its labels start: the first
 * loaded row that SHOWS the sought element — its key, else, over String keys,
 * the first whose key the sought text begins — and, when no block shows one,
 * the first row whose element sorts at-or-after it, in East's order at the
 * rows' key type (east-workspace#1696), each element's text read back once.
 *
 * @remarks
 * Each block's windows land in the source's key order, and each series places
 * its rows in element order, so within a block the rows at-or-after the key
 * start the match run (#822). A jump moves every block to the target window
 * (#823), and a block whose series skips the element shows its neighbours
 * there: the first block that shows the element itself wins, not the first
 * block. A parent precedes its subtree, so the row found is the element's own,
 * never a child's (for `views`, its first view row).
 *
 * @param rows - The loaded canvas rows, stream order
 * @param key - The sought key's text: a String key as itself, any other as East prints it
 * @param keys - The rows' keys ({@link planRowKeys}); String's by default
 * @returns The index, or `-1` when no loaded row's element sorts at or after it
 */
export function firstAtOrAfter(rows: readonly PlanRowValue[], key: string, keys: KindKeys = STRING_KEYS): number {
    const elements = rows.map(elementKeyOf);
    let exact = -1;
    let prefixed = -1;
    elements.forEach((element, i) => {
        if (element === undefined) return;
        if (exact < 0 && stringEqual(element, key)) exact = i;
        // A key's start is a String key's: the text of a key of another type begins nothing.
        if (keys.text && prefixed < 0 && element.startsWith(key)) prefixed = i;
    });
    if (exact >= 0) return exact;
    if (prefixed >= 0) return prefixed;
    // Each element's place in their keys' order beside the sought key's, which is none of theirs: a text no key prints
    // as sorts after every key.
    const ranks = keys.ranks([key, ...elements.filter((element): element is string => element !== undefined)]);
    const sought = ranks.get(key)!;
    return elements.findIndex((element) => element !== undefined && ranks.get(element)! > sought);
}

/**
 * Create the key search.
 *
 * @param options - See {@link SeekDriverOptions}
 * @returns The driver
 */
export function createSeekDriver(options: SeekDriverOptions): SeekDriver {
    let source: PlanPagedSourceValue | undefined;
    let seekFn: PlanSeekFn | undefined;
    const labels = new Map<number, string | undefined>();
    type Labels = { row: number; label: string; text?: string }[];
    const labelRequests = new Set<{
        lines: readonly { readonly row: number; readonly element: number }[]; raw?: boolean; resolve: (labels: Labels) => void; reject: (error: unknown) => void;
    }>();
    // The runs the standing search's matches are in, where they are in several.
    let runs: readonly { readonly row: number; readonly count: number }[] = [];
    const labelRead = createTrackedRead(() => readLabels());

    function elementAt(row: number): number | undefined {
        const first = runs[0];
        if (first === undefined) return row;
        const [stretch] = stretchesAt(runs, row - first.row, 1);
        return stretch === undefined ? undefined : stretch.run.row + stretch.offset;
    }

    /** The matches the box's rows `[row, row + limit)` name, each with its source position. */
    function linesOf(row: number, limit: number): { row: number; element: number }[] {
        const lines: { row: number; element: number }[] = [];
        for (let i = row; i < row + limit; i++) {
            const element = elementAt(i);
            if (element !== undefined) lines.push({ row: i, element });
        }
        return lines;
    }

    function dropLabels(error: unknown): void {
        labelRead.release();
        for (const request of labelRequests) request.reject(error);
        labelRequests.clear();
        labels.clear();
    }

    function readLabels(): void {
        const current = source;
        if (current === undefined || labelRequests.size === 0) return;
        const out = labelRead.run(() => {
            const needed = new Set<number>();
            for (const request of labelRequests) {
                for (const { element } of request.lines) if (!labels.has(element)) needed.add(element);
            }
            for (const row of needed) {
                // One source element can emit many canvas rows, or none. Read
                // each requested element at its real position, never infer it
                // by counting rendered rows. The platform shares page caches;
                // only the popup's bounded head is requested, not a prefix.
                const page = current.page(BigInt(row), 1n);
                if (page.type !== "some") continue;
                let key: string | undefined;
                for (const block of page.value.rows) {
                    if (block.fixed) continue;
                    for (const item of block.rows) {
                        if (item.id.type === "entry") key = item.id.value.path[0];
                        if (key !== undefined) break;
                    }
                    if (key !== undefined) break;
                }
                labels.set(row, key);
            }
        });
        if (!out.ok) {
            dropLabels(out.error);
            publish({ ...snapshot, searchError: out.error instanceof Error ? out.error.message : String(out.error) });
            return;
        }
        for (const request of labelRequests) {
            const result: Labels = [];
            let complete = true;
            const keys = request.raw ? undefined : options.keys();
            for (const { row, element } of request.lines) {
                if (!labels.has(element)) { complete = false; break; }
                const key = labels.get(element);
                if (key !== undefined) {
                    if (keys === undefined || keys.text) {
                        result.push({ row, label: key });
                    } else {
                        const label = keys.labelOfText(key);
                        result.push({ row, label, text: keys.complex ? label : key });
                    }
                }
            }
            if (complete) {
                labelRequests.delete(request);
                request.resolve(result);
            }
        }
        if (labelRequests.size === 0) labelRead.release();
    }
    let query: DatasetKeyQuery | null = null;
    // The sought key is written SYNCHRONOUSLY in `find()`: the control awaits
    // `onFind` and then calls `onListRange`, and the labels must answer for
    // THIS search, not the previous one (#614).
    let soughtKey = "";
    // Whether the query names no one key the canvas could go to by itself: over keys of another type than String, a
    // range, or a struct key's leading parts (east-workspace#1696). Its first match's own key is read before it answers.
    let namesNone = false;
    let pending: { resolve: (r: DatasetKeyMatchRange) => void; reject: (e: unknown) => void } | null = null;
    let snapshot: PlanSeekSnapshot = NO_SEEK;

    const publish = (next: PlanSeekSnapshot) => {
        if (next.sought === snapshot.sought && next.searchError === snapshot.searchError && next.again === snapshot.again) return;
        snapshot = next;
        options.onChange();
    };

    /** Forget the query and its answer — the control's promise rejects. */
    function drop(why: string): void {
        pending?.reject(new Error(why));
        pending = null;
        soughtKey = "";
        query = null;
        runs = [];
        tracked.release();
        dropLabels(new Error(why));
    }

    const tracked = createTrackedRead(() => read());

    /** Ask `seek` (tracked); settle the pending promise when the answer lands. */
    function read(): void {
        if (source === undefined || seekFn === undefined || query === null) return;
        const { keyType } = options.keys();
        // An answer indexes the snapshot of the data alone, which stands where the windows are read again over it.
        const from = { seek: seekFn, revision: source.snapshot ?? source.revision };
        const q = query;
        const out = tracked.run(() => seekKeyRuns(keyType, q, from));
        const waiting = pending;
        if (waiting === null) return;
        if (!out.ok) {
            pending = null;
            // The search's own failure — stated in the toolbar, never the
            // canvas's (#811). The control's promise rejects as before.
            publish({ ...snapshot, searchError: out.error instanceof Error ? out.error.message : String(out.error) });
            waiting.reject(out.error);
            return;
        }
        const answer = out.value;
        // `none` = still searching: the channel is tracked, and its landing
        // runs this read again.
        if (answer.type !== "some") return;
        pending = null;
        const found = answer.value.runs.map((run) => ({ row: Number(run.row), count: Number(run.count) }));
        runs = found.length > 1 ? found : [];
        const answered: DatasetKeyMatchRange = { ...foundRange(found), row: Number(answer.value.row) };
        const settle = (key: string) => {
            if (snapshot.sought !== null) publish({ ...snapshot, sought: { key, row: answered.row } });
            waiting.resolve(answered);
        };
        if (!namesNone || !answered.found) {
            settle(snapshot.sought?.key ?? soughtKey);
            return;
        }
        // The first match's own key, read before the search answers: what the canvas goes to — never a sought key no row's
        // text sorts beside, which places nothing.
        labelRequests.add({
            lines: linesOf(answered.row, 1), raw: true, reject: waiting.reject,
            resolve: (resolved) => {
                soughtKey = resolved[0]?.label ?? soughtKey;
                settle(soughtKey);
            },
        });
        readLabels();
    }

    return {
        getSnapshot: () => snapshot,
        setSource(next) {
            if (source?.id !== next?.id) drop("search source changed");
            source = next;
            seekFn = next?.seek.type === "some" ? next.seek.value : undefined;
        },
        find(q) {
            return new Promise<DatasetKeyMatchRange>((resolve, reject) => {
                // A superseded search is dropped, not left dangling — the
                // control's own sequence guard ignores a late answer anyway.
                pending?.reject(new Error("superseded by a newer query"));
                dropLabels(new Error("superseded by a newer query"));
                pending = { resolve, reject };
                const named = soughtKeyOf(q, options.keys());
                namesNone = named === undefined;
                soughtKey = named ?? "";
                query = q;
                runs = [];
                publish({ sought: { key: soughtKey, row: 0 }, searchError: undefined, again: snapshot.again });
                read();
            });
        },
        listRange(row, limit) {
            return new Promise<Labels>((resolve, reject) => {
                if (source === undefined) { resolve([]); return; }
                labelRequests.add({ lines: linesOf(row, Math.min(20, Math.max(0, limit))), resolve, reject });
                readLabels();
            });
        },
        elementAt,
        keyAt(row) {
            const element = elementAt(row);
            return element === undefined ? undefined : labels.get(element);
        },
        clear() {
            drop("search cleared");
            publish({ ...NO_SEEK, again: snapshot.again });
            // The driver's pin protects the jump target until it lands; a
            // cleared search has no target, so its pin goes with it (#614).
            options.clearJump();
        },
        askAgain() {
            if (query === null) return;
            dropLabels(new Error("search snapshot changed"));
            publish({ ...snapshot, again: snapshot.again + 1 });
        },
        refresh() {
            read();
            readLabels();
        },
        disconnect() {
            tracked.release();
            labelRead.release();
        },
    };
}
