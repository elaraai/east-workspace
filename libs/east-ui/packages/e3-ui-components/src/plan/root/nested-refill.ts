/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * A window of rows paged beside their nested series index, made again in the
 * rows its cells moved alone (#1438): the pure half of the nested series'
 * wrapper (`nested.ts`). The reader says, between one read and the next, at
 * which paths the cells or the shading the window is drawn with moved
 * ({@link PlanNestedMoved}); the wrapper keeps each window it made, and, where
 * what it was made under holds, asks the seam's `refill` for the rows standing
 * at those paths alone and patches them in by id, every other row the very
 * object it was. The refill is told the entries those rows stand in, and
 * reads and fills them alone: it costs what it makes, never the window.
 *
 * # Which rows a move reaches
 *
 * A window's rows are made from its lean rows filled with the cells read (e3's
 * fill): an item read for a node is put back in that node, and a parent's
 * subtree read in the descendants that hold its items. A row is made from its
 * own entry — every series' row at its path, a resource's own series too — and
 * an entry's value holds every entry beneath it. So a node whose items moved
 * moves the rows at its path and at each path above it; a parent whose subtree
 * read moved moves those, and every row beneath it. A series' shading moves
 * the rows at the paths whose buckets moved. Every row of a series moves — its
 * own, whatever stands above or beside it — where its largest shade moves,
 * which each of its rows shades on, and where the shading comes to name the
 * series or names it no more: its rows then draw their heat in place of what
 * they draw, or the other way round, as a collection passes the cap or comes
 * back under it when a row is folded or unfolded. Which rows
 * there are is the lean rows', the drafts' and what the viewer hides — none of
 * which a cell moves (a series' functions of the row read no collection a page
 * carries empty, `checkPlanNested`) — so a window made under the same of them
 * holds the same rows, in the same places, each with the same rows beneath it.
 *
 * # A window made under the page's folds (#1847)
 *
 * Over lean rows whose series make their rows by one walk, a window holds the
 * rows that show and the rows directly beneath them (the seam's `lazy`): a row
 * beneath a row that does not show is not made. So a path the reader says
 * moved may stand at no row the window holds — the row was read, its parent
 * was folded, and it is read no more. Such a window takes the move at the rows
 * it holds above that path, each made from its own entry, whose value holds
 * every entry beneath it; and nothing where it holds none of them. A fold
 * opened makes the rows beneath it again entry by entry ({@link nestedGrafted}):
 * each entry's rows are put where its old rows stood, every other entry's the
 * very objects they were.
 *
 * @packageDocumentation
 */

import { ArrayType, OptionType, SortedMap, SortedSet, StringType, compareFor, equalFor, printFor, type ValueTypeOf } from "@elaraai/east";
import { Plan, type PlanRefillType } from "@elaraai/e3-ui/internal";
import type { PlanWireBlock, PlanWireRow } from "../model.js";

/**
 * Where what a window is drawn with moved between two reads of the nested
 * series (#1438), by path — each path as East prints it, beside the path
 * itself.
 */
export interface PlanNestedMoved {
    /** The paths whose own items or shading moved: every row standing there, of any series, and at each path above it. */
    readonly at: ReadonlyMap<string, readonly string[]>;
    /** The paths whose subtree's items moved: every row there, above it, and beneath it. */
    readonly under: ReadonlyMap<string, readonly string[]>;
    /**
     * The series every row of which moved, by their keys: one whose largest shade moved, and one the shading comes to
     * name or names no more. Its own rows alone: a row's shading is its own, so none above or beside one moves with it.
     */
    readonly series: ReadonlySet<string>;
}

/** Nothing moved. */
export const NOTHING_MOVED: PlanNestedMoved = { at: new Map(), under: new Map(), series: new Set() };

/**
 * Whether a move moved nothing: no path, no subtree and no series — what a window kept takes as it is, whatever it holds
 * (#1847), so its rows' index need not be worked out for it.
 *
 * @param moved - The move
 * @returns Whether it moved nothing
 */
export function movedNothing(moved: PlanNestedMoved): boolean {
    return moved.at.size === 0 && moved.under.size === 0 && moved.series.size === 0;
}

const stringEqual = equalFor(StringType);
const printPath = printFor(ArrayType(StringType));
const compareString = compareFor(StringType);
const rowEqual = equalFor(Plan.Types.Row);
const parentEqual = equalFor(OptionType(Plan.Types.RowId));

/** The rows of a refill, as {@link PlanRefillType} holds them. */
type RefillValue = ValueTypeOf<typeof PlanRefillType>;

/**
 * Every move of some steps together: a path that moved in any of them moved.
 *
 * @param steps - Each step's moves, in any order
 * @returns The union; `undefined` where any step's is not known
 */
export function movedUnion(steps: readonly (PlanNestedMoved | undefined)[]): PlanNestedMoved | undefined {
    if (steps.length === 1) return steps[0];
    const at = new Map<string, readonly string[]>();
    const under = new Map<string, readonly string[]>();
    const series = new Set<string>();
    for (const step of steps) {
        if (step === undefined) return undefined;
        for (const [text, path] of step.at) at.set(text, path);
        for (const [text, path] of step.under) under.set(text, path);
        for (const key of step.series) series.add(key);
    }
    return { at, under, series };
}

/** How many of the latest steps of a reader's reads a wrapper keeps: a window made before them is made again whole. */
export const NESTED_STEPS_KEPT = 16;

/**
 * The latest steps of a reader's reads (#1438), each by the stamp of the read it led to, with the stamp of the read
 * before it and what moved between them: a window made at an earlier read takes every step since, a path that moved in
 * any of them moved.
 */
export class NestedMovedSteps {
    private readonly steps = new Map<number, { readonly after: number | undefined; readonly moved: PlanNestedMoved | undefined }>();

    /**
     * Keeps a step, once: the read stamped `stamp`, after the one stamped `after`.
     *
     * @param stamp - The read's stamp
     * @param after - The stamp of the read before it; `undefined` for a reader's first
     * @param moved - What moved between the two; `undefined` where it is not known
     */
    record(stamp: number, after: number | undefined, moved: PlanNestedMoved | undefined): void {
        if (this.steps.has(stamp)) return;
        this.steps.set(stamp, { after, moved });
        if (this.steps.size > NESTED_STEPS_KEPT) this.steps.delete(this.steps.keys().next().value!);
    }

    /**
     * What moved from one read to a later one: every step between them.
     *
     * @param from - The stamp of the read a window was made at
     * @param to - The stamp of the read it is asked at now
     * @returns What moved; `undefined` where some step between them is not kept, or not known
     */
    since(from: number, to: number): PlanNestedMoved | undefined {
        if (from === to) return NOTHING_MOVED;
        const taken: (PlanNestedMoved | undefined)[] = [];
        let at: number | undefined = to;
        while (at !== from) {
            if (at === undefined) return undefined;
            const step = this.steps.get(at);
            if (step === undefined || step.moved === undefined) return undefined;
            taken.push(step.moved);
            at = step.after;
        }
        return movedUnion(taken);
    }
}

/** A row of a window, where it stands. */
interface Placed {
    /** Its series' key. */
    readonly series: string;
    /** Its block's place among the window's. */
    readonly block: number;
    /** Its place among its block's rows. */
    readonly row: number;
}

/**
 * A window's rows by where they stand (#1438), made once for the blocks a
 * whole build gave — a window patched holds its rows at the same places, with
 * the same ids and parents, so it keeps its index.
 */
export interface PlanNestedWindowIndex {
    /** Each path a row stands at, as East prints it, and the rows there. */
    readonly at: ReadonlyMap<string, readonly Placed[]>;
    /** Each of those paths, by its text. */
    readonly paths: ReadonlyMap<string, readonly string[]>;
    /** Each series' rows, by its key: the texts of the paths they stand at. */
    readonly series: ReadonlyMap<string, readonly string[]>;
    /** The rows some row of the window names as its parent: its series' key and its path's text, `\u0000` between them. */
    readonly parents: ReadonlySet<string>;
    /** The texts of the one-key paths the window's rows start with: the entries of the rows' source it holds. */
    readonly tops: ReadonlySet<string>;
    /** Whether every row is an entry's, and no two share an id: what a refill names its rows by. */
    readonly named: boolean;
}

/** A row's place in {@link PlanNestedWindowIndex.parents}: its series' key and its path's text. */
const rowName = (series: string, text: string): string => `${series}\u0000${text}`;

/**
 * Indexes a window's rows by where they stand ({@link PlanNestedWindowIndex}).
 *
 * @param blocks - The window's blocks, as a whole build gave them
 * @returns The index
 */
export function nestedWindowIndex(blocks: readonly PlanWireBlock[]): PlanNestedWindowIndex {
    const at = new Map<string, Placed[]>();
    const paths = new Map<string, readonly string[]>();
    const bySeries = new Map<string, string[]>();
    const parents = new Set<string>();
    const tops = new Set<string>();
    const topOf = new Map<string, string>();
    const names = new Set<string>();
    let named = true;
    blocks.forEach((block, b) => {
        block.rows.forEach((row, r) => {
            // Record parent entry linkage even when the child is an inner section header, so a parent whose only
            // direct children are inner sections keeps `hasChildren = true` across refills.
            if (row.parent.type === "some" && row.parent.value.type === "entry") {
                parents.add(rowName(row.parent.value.value.series, printPath(row.parent.value.value.path)));
            }
            if (row.id.type !== "entry") return;
            const { series, path } = row.id.value;
            const text = printPath(path);
            const name = rowName(series, text);
            if (names.has(name)) named = false;
            names.add(name);
            const there = at.get(text);
            if (there === undefined) { at.set(text, [{ series, block: b, row: r }]); paths.set(text, path); }
            else there.push({ series, block: b, row: r });
            const mine = bySeries.get(series);
            if (mine === undefined) bySeries.set(series, [text]);
            else mine.push(text);
            const first = path[0];
            if (first !== undefined) {
                let top = topOf.get(first);
                if (top === undefined) { top = printPath([first]); topOf.set(first, top); }
                tops.add(top);
            }
        });
    });
    return { at, paths, series: bySeries, parents, tops, named };
}

/** Whether a path starts with another, key by key. */
function startsWith(path: readonly string[], prefix: readonly string[]): boolean {
    if (path.length < prefix.length) return false;
    for (let i = 0; i < prefix.length; i++) if (!stringEqual(path[i]!, prefix[i]!)) return false;
    return true;
}

/** What a kept window takes of a move: nothing, a refill of some of its rows, or a whole build. */
export type PlanNestedRefillPlan =
    | { readonly kind: "kept" }
    | { readonly kind: "whole" }
    | {
        readonly kind: "refill";
        /** What the seam's `refill` is asked. */
        readonly refill: RefillValue;
        /** The rows asked for, by their series' key, then their paths' texts. */
        readonly asked: ReadonlyMap<string, ReadonlySet<string>>;
        /** How many rows are asked for. */
        readonly count: number;
    };

/** A window kept as it is: what a move that moved nothing makes of any window ({@link movedNothing}). */
export const KEPT_AS_IT_IS: PlanNestedRefillPlan = { kind: "kept" };

/**
 * What a window kept takes of a move (#1438, see the module docs): the rows at
 * each moved path it holds, at every path above them, and beneath each path
 * whose subtree moved, and each row of a series all of whose rows moved — or
 * nothing, where it holds none or nothing moved; a whole build where it
 * holds a row no refill names, or where a moved path is of an entry it holds
 * and it holds no row there (which the rows it was made with did not say).
 * A window made under the page's folds (`lazy`, #1847) holds no row beneath a
 * row that does not show: a moved path it holds no row at moves the rows it
 * holds at the paths above it, and nothing where it holds none of them.
 *
 * @param index - The kept window's index
 * @param moved - What moved since it was made
 * @param lazy - Whether the window was made under the page's folds, by the seam's `lazy`; else by its `rows`, every row
 * @returns What it takes
 */
export function nestedRefillPlan(index: PlanNestedWindowIndex, moved: PlanNestedMoved, lazy = false): PlanNestedRefillPlan {
    if (movedNothing(moved)) return KEPT_AS_IT_IS;
    if (!index.named) return { kind: "whole" };
    // The paths whose rows are made again, by text.
    const targets = new Map<string, readonly string[]>();
    const take = (text: string, path: readonly string[], beneath: boolean): boolean => {
        const first = path[0];
        if (first === undefined) return false;
        // Another window's entry: none of its rows are this one's.
        if (!index.tops.has(printPath([first]))) return true;
        if (!index.at.has(text)) {
            if (!lazy) return false;
            // A row not made, beneath one that does not show: the rows held above it, each made from its own entry.
            for (let depth = path.length - 1; depth >= 1; depth--) {
                const above = path.slice(0, depth);
                const at = printPath(above);
                if (index.at.has(at)) targets.set(at, above);
            }
        } else targets.set(text, path);
        if (beneath) for (const [t, p] of index.paths) if (p.length > path.length && startsWith(p, path)) targets.set(t, p);
        return true;
    };
    for (const [text, path] of moved.at) if (!take(text, path, false)) return { kind: "whole" };
    for (const [text, path] of moved.under) if (!take(text, path, true)) return { kind: "whole" };
    // The paths the rows stand at, and every one above them: the entries stepped down through — and the entries of the
    // rows' source they stand in, the first key of each path, which are all a refill reads and fills.
    const at = new SortedSet<string>([], compareString);
    const through = new SortedSet<string>([], compareString);
    const roots = new SortedSet<string>([], compareString);
    for (const [text, path] of targets) {
        at.add(text);
        roots.add(path[0]!);
        for (let depth = 1; depth < path.length; depth++) {
            const above = printPath(path.slice(0, depth));
            at.add(above);
            through.add(above);
        }
    }
    // Each row asked for, once, told whether a row of the window nests beneath it.
    const rows: RefillValue["rows"] = new SortedMap([], compareString);
    const asked = new Map<string, Set<string>>();
    let count = 0;
    const ask = (series: string, text: string): void => {
        let names = asked.get(series);
        if (names === undefined) { names = new Set(); asked.set(series, names); }
        if (names.has(text)) return;
        names.add(text);
        let mine = rows.get(series);
        if (mine === undefined) { mine = new SortedMap<string, boolean>([], compareString); rows.set(series, mine); }
        mine.set(text, index.parents.has(rowName(series, text)));
        count += 1;
    };
    // Every row standing at a path whose cells moved, or above one.
    for (const text of at) for (const placed of index.at.get(text) ?? []) ask(placed.series, text);
    // And each row of a series all of whose rows moved: its own alone, wherever it stands, stepped down to through the
    // paths above it — the rows of other series standing at those are none of them.
    for (const series of moved.series) {
        for (const text of index.series.get(series) ?? []) {
            ask(series, text);
            at.add(text);
            const path = index.paths.get(text)!;
            roots.add(path[0]!);
            for (let depth = path.length - 1; depth >= 1; depth--) {
                const above = printPath(path.slice(0, depth));
                // A path stepped through has every path above it stepped through already.
                if (through.has(above)) break;
                through.add(above);
            }
        }
    }
    if (count === 0) return { kind: "kept" };
    return { kind: "refill", refill: { rows, at, through, roots }, asked, count };
}

/** A window patched: its blocks, and the rows replaced in them, by block. */
export interface PlanNestedPatched {
    /** The blocks: a block a new object only where a row of it was replaced, every other the very block it was. */
    readonly blocks: readonly PlanWireBlock[];
    /** The rows replaced, by their block's place, each block's ascending. */
    readonly replaced: ReadonlyMap<number, readonly number[]>;
}

/**
 * A kept window with the rows a refill made patched in by id (#1438): each
 * asked row exactly once, at the place the window holds it, under the same
 * parent — else none, and the window is made again whole. A row made again
 * that is the row it was, by East's equality, stays the very object it was.
 *
 * @param blocks - The kept window's blocks
 * @param index - Their index
 * @param plan - What was asked
 * @param made - What the refill made
 * @returns The window patched — the same blocks where no row changed; `undefined` where the refill made other rows than
 *   it was asked for, or one of them more than once, or in another place
 */
export function nestedPatched(blocks: readonly PlanWireBlock[], index: PlanNestedWindowIndex,
    plan: Extract<PlanNestedRefillPlan, { kind: "refill" }>, made: readonly PlanWireRow[]): PlanNestedPatched | undefined {
    if (made.length !== plan.count) return undefined;
    const seen = new Set<string>();
    const byBlock = new Map<number, Map<number, PlanWireRow>>();
    for (const row of made) {
        if (row.id.type !== "entry") return undefined;
        const { series, path } = row.id.value;
        const text = printPath(path);
        const name = rowName(series, text);
        if (plan.asked.get(series)?.has(text) !== true || seen.has(name)) return undefined;
        seen.add(name);
        const placed = index.at.get(text)?.find((one) => stringEqual(one.series, series));
        if (placed === undefined) return undefined;
        const was = blocks[placed.block]?.rows[placed.row];
        if (was === undefined || !parentEqual(was.parent, row.parent)) return undefined;
        // The row as it was: the same object, so whatever holds it holds it still.
        if (rowEqual(was, row)) continue;
        let rows = byBlock.get(placed.block);
        if (rows === undefined) { rows = new Map(); byBlock.set(placed.block, rows); }
        rows.set(placed.row, row);
    }
    if (byBlock.size === 0) return { blocks, replaced: new Map() };
    const replaced = new Map<number, readonly number[]>();
    const out = blocks.map((block, b) => {
        const rows = byBlock.get(b);
        if (rows === undefined) return block;
        replaced.set(b, [...rows.keys()].sort((x, y) => x - y));
        return { ...block, rows: block.rows.map((row, r) => rows.get(r) ?? row) };
    });
    return { blocks: out, replaced };
}

/** The entry a row stands in: the first key of its path; `undefined` for a top-level section or row that is no entry's. */
export const entryOfRow = (row: PlanWireRow): string | undefined => (row.id.value.path.length > 0 ? row.id.value.path[0] : undefined);
/** A row's identity key within an entry's graft: kind, series key and printed path (distinguishing sibling inner sections at one path). */
const nameOfRow = (row: PlanWireRow): string => `${row.id.type}\u0000${row.id.value.series}\u0000${printPath(row.id.value.path)}`;

/**
 * A window's blocks with some of its entries' rows made again (#1847, see the module docs): a fold opened or closed, or
 * a path the page asks the walk to step through, makes the rows of the entries it stands in again, under the folds as
 * they are now. In each block an entry's rows stand together, the entries in the index's order: the graft's rows of
 * each entry are put where its old rows stood. A row made again that is the row it was, by East's equality, stays the
 * very object it was, as {@link nestedPatched} keeps it, and every other entry's rows are the very objects they were.
 *
 * @param blocks - The window's blocks
 * @param entries - The entries made again, each the first key of its rows' paths
 * @param made - What the graft made: the window's blocks, in the same layout, holding those entries' rows alone
 * @returns The blocks — a block a new object only where a row of it is, and the very array where none is; `undefined`
 *   where the graft made another number of blocks, a row of an entry not asked for, or rows of an entry in a block that
 *   held none of it, where their place is not known
 */
export function nestedGrafted(blocks: readonly PlanWireBlock[], entries: ReadonlySet<string>, made: readonly PlanWireBlock[]): readonly PlanWireBlock[] | undefined {
    if (made.length !== blocks.length) return undefined;
    const asked = (entry: string | undefined): entry is string => entry !== undefined && entries.has(entry);
    let refused = false;
    const out = blocks.map((block, b) => {
        // Fixed header blocks (top-level sections) carry no entry rows and stay unchanged verbatim across grafts.
        if (block.fixed !== made[b]!.fixed) { refused = true; return block; }
        if (block.fixed) return block;
        // The graft's rows of each entry, in the order it made them.
        const fresh = new Map<string, PlanWireRow[]>();
        for (const row of made[b]!.rows) {
            const entry = entryOfRow(row);
            if (!asked(entry)) { refused = true; return block; }
            const mine = fresh.get(entry);
            if (mine === undefined) fresh.set(entry, [row]);
            else mine.push(row);
        }
        const rows: PlanWireRow[] = [];
        const placed = new Set<string>();
        for (let i = 0; i < block.rows.length;) {
            const row = block.rows[i]!;
            const entry = entryOfRow(row);
            if (!asked(entry)) {
                rows.push(row);
                i += 1;
                continue;
            }
            // The entry's old rows, together; an entry whose rows stand apart in a block is no window this lays out.
            const old: PlanWireRow[] = [];
            for (; i < block.rows.length; i++) {
                const next = entryOfRow(block.rows[i]!);
                if (next === undefined || !stringEqual(next, entry)) break;
                old.push(block.rows[i]!);
            }
            if (placed.has(entry)) refused = true;
            placed.add(entry);
            const was = new Map(old.map((one) => [nameOfRow(one), one] as const));
            for (const one of fresh.get(entry) ?? []) {
                const before = was.get(nameOfRow(one));
                rows.push(before !== undefined && rowEqual(before, one) ? before : one);
            }
        }
        // Rows of an entry the block held none of: where they stand is not known.
        for (const entry of fresh.keys()) if (!placed.has(entry)) refused = true;
        return rows.length === block.rows.length && rows.every((one, r) => Object.is(one, block.rows[r])) ? block : { ...block, rows };
    });
    if (refused) return undefined;
    return out.every((block, b) => Object.is(block, blocks[b])) ? blocks : out;
}
