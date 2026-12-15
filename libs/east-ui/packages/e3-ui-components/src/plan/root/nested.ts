/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * A Plan's paged rows' collections, read a cell at a time through their
 * nested series index (#1438): the reader beside the canvas's paging, in a
 * component of its own as the event kinds' is (`events.ts`), and the wrapper
 * that draws each window of lean rows with what it read.
 *
 * # What it reads
 *
 * The blocks of {@link SCHEDULE_CELL_BLOCK} of the canvas's rows meeting those
 * in view, and the next block the way the view last went (#1797) — the one
 * after them where it went on down the rows, the one before them where it went
 * back up; none beside them for a view that has gone no way — top rows and
 * child rows alike, in the canvas's order. A folded row's children are no rows
 * of it, and their items are not read. For each row, each collection its series reads
 * (the seam's `uses`) and each level the collection's items are filed at, one
 * range over that level's run of tiles (#1433): `[place, row, path, .items,
 * level, from]` to `[…, to]`, every literal as the index's key prints it. A row
 * with children whose series subtotals them reads its subtotals too, one range
 * at the resolution's level, and never its descendants' cells for them; one
 * whose children's span series rolls them up into bands reads its subtree's
 * items, one range a level — which e3's fill puts back in the descendants that
 * hold them, so the bands roll up from them as over rows read whole.
 *
 * Every search it does not hold goes in one request, which counts each one's
 * entries first; the entries it does not hold go in one more. A request on its
 * way is asked again as it was — every one while the next read's searches are
 * still counted, what that read wants not known until they are; once they are,
 * each the read still wants a part of — so a view that moves on before it lands
 * never has it given up and asked once more; one the counted read wants no
 * part of is let go (#1797, the one rule every reader of a record Slice's cells
 * asks by, east-ui-components' `recordSliceBatchesAsked`). A read of other
 * parts over rows a request on its way, or a landed one, holds — a change of
 * period's, whose tiles widen a run — reads them through it, asked in the very
 * pass the request is let go, and asks e3 for the rest alone
 * (`platform/paged/batches.ts`). What it
 * holds is kept at the record's revision: a pan or a scroll within what it holds reads
 * nothing, and a commit reads what is wanted again, the last standing in until
 * it lands. Of the runs a view has left it keeps the most recently wanted
 * while they fit — the one rule every reader of a schedule's events keeps them
 * by (#1797, `shared/schedule/kept-spans.ts`) — so a view going back to rows it
 * has left reads nothing; they are none of the cells it hands on.
 *
 * # The cap
 *
 * While a collection's items in the cells wanted are at most
 * {@link SCHEDULE_EVENT_CAP}, they draw. Past it, no item of it is read, and the
 * rows of the series reading it shade from their totals — a parent rolling it
 * up into bands from its subtree's — at the canvas's bucket's own period where
 * the index keeps each row's totals at it, an item counted once as e3 counts
 * it, else at the coarsest period it keeps them at that divides the bucket, its
 * tiles inside each bucket added up: the share of each bucket booked, how many
 * items touch it, or its values folded as the series folds them. Where it keeps
 * them at no period that divides the bucket, the rows are hatched, and the
 * reader names the collection among its notices, with how many items there are
 * and the periods its totals are kept at, beside the resolution it read at:
 * the canvas's columns take the finest coarser period one of them divides
 * (#1799, `shared/schedule/fallback-period.ts`), and where it offers none, the
 * frame's one line says so.
 *
 * # What it hands on
 *
 * The cells, encoded as the binding's fill takes them; the shading; each
 * parent's subtotals by its row's key, which the derivation draws in place of
 * its children's (`derivePlan`); and a version that moves when any of them
 * does, so the canvas's paged source, which draws each window through the
 * seam's `rows`, is read again. Beside them, while a read is in flight, the
 * rows waiting on it — each row with a run of tiles not held, as a pan, a
 * zoom, a scroll or a commit asks — which wash as a paged kind's unread rows
 * do (#1398, CL2) until their cells land.
 *
 * @packageDocumentation
 */

import { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
    ArrayType, BlobType, FloatType, IntegerType, SortedMap, SortedSet, StringType, applyFor, compareFor, encodeBeast2For, equalFor, equivalentFor, none,
    printFor, some, variant,
    type EastType, type StructType, type ValueTypeOf, type option,
} from "@elaraai/east";
import type { SeekQueryType } from "@elaraai/east-ui";
import { levelRuns, summaryRun, tileNext, type RecordTile } from "@elaraai/east-ui/internal";
import { nestedPathCases, nestedPathValue, nestedSpanName, type RecordNestedTotals } from "@elaraai/e3-types";
import {
    Plan, PlanNestedShadeType, PlanNestedShadingType, PlanNestedType, SCHEDULE_EVENT_CAP, planNestedCut, type PlanFoldsType, type PlanNestedLevelType,
} from "@elaraai/e3-ui/internal";
import { useSliceReactivity, useTrackedEvaluation } from "@elaraai/east-ui-components";
import { getStore, recordSliceBatchesAsked, windowedSourceOf } from "@elaraai/east-ui-components/internal";
import { indexedBindingOf, type IndexedBindingRead } from "../../platform/indexed-paged.js";
import { keyReaderOf } from "../../platform/key-text.js";
import { useRecordDrafts, type PreviewedRow, type RecordDraftsSession } from "../../shared/records/drafts.js";
import type { EditSession } from "@elaraai/east-ui-components";
import { SCHEDULE_CELL_BLOCK, dividingTiles, wantedBlocks, type ScheduleCellBucket, type ScheduleCellTravel } from "../../shared/schedule/cells.js";
import { scheduleSpansKept } from "../../shared/schedule/kept-spans.js";
import {
    pinnedRows, rowIdOfKey, type PlanParentSubtotal, type PlanParentSubtotals, type PlanRootValue, type PlanRowIndex, type PlanRowValue, type PlanWireBlock,
    type PlanWireRow,
} from "../model.js";
import type { PlanResolution, PlanScale } from "../scale.js";
import type { PlanPagedSourceValue } from "../use-plan-paging.js";
import { pagedSourceEquivalent } from "../controller/paging.js";
import type { PlanFolds } from "../controller/index.js";
import { bucketsOver } from "./cells.js";
import { eventReadRange } from "./events.js";
import {
    KEPT_AS_IT_IS, NestedMovedSteps, entryOfRow, movedNothing, nestedGrafted, nestedPatched, nestedRefillPlan, nestedWindowIndex, type PlanNestedMoved,
    type PlanNestedWindowIndex,
} from "./nested-refill.js";
import { noteGrafted, noteRefilled, ownRefresh, ownSnapshot, trimKept, usePagedRoots, usePagedWrapper } from "./wrapped-source.js";

/** The seam a Plan's root carries over paged rows beside their nested series index, decoded. */
export type PlanNestedValue = ValueTypeOf<typeof PlanNestedType>;
/** One series' read of one collection, as the seam carries it. */
type Use = PlanNestedValue["uses"][number];
/** The rows' shading past the cap, as the seam's window takes it. */
export type PlanNestedShadingValue = ValueTypeOf<typeof PlanNestedShadingType>;
type SeekQuery = ValueTypeOf<SeekQueryType>;
/** One search's bounds in the index, as a batch of searches answers them. */
type Range = { readonly found: boolean; readonly row: bigint; readonly count: bigint };
/** An entry of the index, as the binding's fill takes it. */
type Entry = { readonly ik: unknown; readonly value: unknown };
/** One shade of a row's bucket. */
type Shade = ValueTypeOf<typeof PlanNestedShadeType>;

/** A collection past the cap that no totals shade at this resolution. */
export interface PlanNestedNotice {
    /** Its place: its field names from the row down. */
    readonly place: readonly string[];
    /** How many of its items the cells wanted hold. */
    readonly items: number;
    /**
     * The periods the index keeps each row's totals at, the finest first: its rows shade at a resolution one of them
     * divides, which the canvas's columns take in its place where they offer one (`shared/schedule/fallback-period.ts`).
     * None where it keeps them at none.
     */
    readonly shades: readonly RecordTile[];
}

/** What the reader hands the canvas (see the module docs). */
export interface PlanNestedLead {
    /** The items read, encoded as the binding's fill takes them: a beast2 Array of the index's `{ ik, value }` entries. */
    readonly cells: Uint8Array;
    /** The rows' shading past the cap: by series, then by the row's path as East prints it, its buckets. */
    readonly shading: PlanNestedShadingValue;
    /** Each parent's subtotals as e3 keeps them, by its row's key. */
    readonly parents: PlanParentSubtotals;
    /** The collections past the cap that no totals shade at this resolution. */
    readonly notices: readonly PlanNestedNotice[];
    /**
     * The canvas's resolution the read was made at (#1799): what its notices say no totals shade — the canvas acts on
     * them only at that resolution, since what stands while a read is in flight is the last resolution's. Where there are
     * none, the resolution of a read that drew the same before.
     */
    readonly resolution: PlanResolution | undefined;
    /** Moves each time the cells, the shading or the subtotals do: the canvas reads its windows again then. */
    readonly version: number;
    /** This version's stamp: a number no lead of any reader had before, moving with {@link PlanNestedLead.version}. */
    readonly stamp: number;
    /**
     * Where what the windows are drawn with moved from the lead stamped `from` to this one (#1438): the paths whose own
     * items or shading moved, those whose subtree's items moved, and the series every row of which moved — one whose
     * largest shade moved, or that the shading comes to name or names no more — in every step between the two, which the
     * reader keeps as it reads (`NestedMovedSteps`). So a window made at any earlier lead takes them all, whichever of
     * the leads between the canvas was handed: two that land in one render hand it the later alone. Nothing from a lead
     * to itself. `undefined` where a step between them is not kept, or not known — the drafts previewed into the cells
     * moved — and from a stamp that is no earlier lead of this reader's. A parent's subtotals moving moves no path: no
     * window is drawn with them.
     */
    readonly since: (from: number) => PlanNestedMoved | undefined;
    /** Whether a read is in flight: what stands was read before it. */
    readonly reading: boolean;
    /** Row keys covered by this read (used by `Plan.series.tree` to avoid a blank frame before newly expanded rows fetch their nested tiles). */
    readonly covered: ReadonlySet<string>;
}

// ============================================================================
// The rows in view
// ============================================================================

/** A stretch of the walk the view shows: its first and its last row, by their keys, and how many rows it takes of the walk. */
export interface PlanNestedWalked {
    readonly first: string;
    readonly last: string;
    /**
     * How many rows the walk laid out from its first to its last as the view showed them: the most the reader takes
     * from the first. The view is told again only as the scroll rests, so rows an unfold lays out between its first
     * and its last are none of those it showed.
     */
    readonly count: number;
}

/** The rows the view shows as its scroll rests. */
export interface PlanNestedView {
    /** The stretch of the walk it shows; `undefined` where it shows none of the walk's rows in their places. */
    readonly walked: PlanNestedWalked | undefined;
    /**
     * The rows it shows apart from the walk, by their keys: those a links focus gathers under its bands (#1680), which
     * the walk lays out anywhere — hundreds of rows from one another — or, under a folded parent, nowhere. Each is
     * read by itself, never by its place in the walk.
     */
    readonly apart: readonly string[];
}

/**
 * The view the canvas reports as its scroll rests (#1438): the stretch of the walk it shows, and the rows it shows
 * apart from the walk.
 *
 * @param walked - The rows it shows in their places in the walk, in order
 * @param apart - The keys of the rows it shows apart from the walk: a links focus's gathered rows
 * @param among - The walk, where it lays out rows among those shown that the view draws elsewhere — a links focus,
 *   whose other rows close over the rows it gathers — so the stretch counts them; `undefined` where the rows shown are
 *   next to one another in the walk
 * @returns The view
 * @internal
 */
export function nestedViewShown(
    walked: readonly { readonly key: string }[], apart: readonly string[], among?: readonly { readonly key: string }[],
): PlanNestedView {
    if (walked.length === 0) return { walked: undefined, apart };
    const first = walked[0]!.key;
    const last = walked[walked.length - 1]!.key;
    const from = among === undefined ? -1 : among.findIndex((row) => stringEqual(row.key, first));
    const to = among === undefined ? -1 : among.findIndex((row) => stringEqual(row.key, last));
    return { walked: { first, last, count: from >= 0 && to >= from ? to - from + 1 : walked.length }, apart };
}

/** Whether two views show the same rows. */
function sameView(a: PlanNestedView, b: PlanNestedView): boolean {
    const walked = a.walked === undefined || b.walked === undefined
        ? a.walked === b.walked
        : stringEqual(a.walked.first, b.walked.first) && stringEqual(a.walked.last, b.walked.last) && a.walked.count === b.walked.count;
    return walked && a.apart.length === b.apart.length && a.apart.every((key, i) => stringEqual(key, b.apart[i]!));
}

/** Where the canvas's rows in view are, as it reports them to the reader: a store of one view. */
export interface PlanNestedViewStore {
    /** The view last reported; `undefined` before any is. */
    get(): PlanNestedView | undefined;
    /** Reports the rows in view: a view the store holds already moves nothing. */
    set(view: PlanNestedView | undefined): void;
    /** Listens for a view that moves; returns the unsubscribe. */
    subscribe(listener: () => void): () => void;
}

const stringEqual = equalFor(StringType);

/**
 * A store of the canvas's rows in view: the canvas writes it as its scroll
 * comes to rest, and the reader, a component of its own, reads it.
 *
 * @returns The store
 */
export function createNestedViewStore(): PlanNestedViewStore {
    let view: PlanNestedView | undefined;
    const listeners = new Set<() => void>();
    return {
        get: () => view,
        set(next) {
            if (next === view || (next !== undefined && view !== undefined && sameView(next, view))) return;
            view = next;
            for (const listener of [...listeners]) listener();
        },
        subscribe(listener) {
            listeners.add(listener);
            return () => { listeners.delete(listener); };
        },
    };
}

// ============================================================================
// The literals an index's key prints
// ============================================================================

/** The `.east` literals a search of the nested series index names its bounds in, made once for a binding. */
interface Literals {
    /** A collection's place: its field names, as the key's place prints. */
    place(names: readonly string[]): string;
    /**
     * A node's path, as the key's path prints (#1540): the child rows' keys from the row down, each read from its text
     * at its own type and held under the case of the rows it is a key of, along the collection's place; `undefined`
     * for a key's text its type cannot read, or a path longer than the place has child rows for.
     */
    node(place: readonly string[], keys: readonly string[]): string | undefined;
    /** A row's key's leaves, from its id's text; `undefined` for text the key's type cannot read. */
    row(id: string): readonly string[] | undefined;
    /** A run of a node's entries. */
    run(run: unknown): string;
    /** A level. */
    level(level: RecordTile): string;
    /** A tile's start. */
    tile(at: Date): string;
    /** Entries, encoded as the binding's fill takes them. */
    encode(entries: readonly Entry[]): Uint8Array;
    /** An entry's key, as text: what names it among its run's entries. */
    key(ik: unknown): string;
    /** The prefix of the run an entry's key falls in: its place, its row, its path, its run and its level. */
    prefixOf(ik: unknown): string;
    /** An entry's value with its update applied, as e3 applies an index's patch. */
    update(value: unknown, patch: unknown): unknown;
}


/**
 * The child rows' keys from a row down to a node, each as the index's id (#1540): read from its text at the type its
 * rows are keyed by — a String as it is, any other as East prints it — and held under its rows' case of the index's
 * ids. The rows on the way to a collection are its place's fields but the last, each one's case its place so far; a
 * path longer than those is a tree's, whose rows are keyed as the rows listing them are, under the same case.
 *
 * @param ids - The index's ids: each collection of child rows and of items, by its case, and its key type
 * @param place - The collection's place: its field names from the row down
 * @param keys - The keys' texts, from the row down
 * @returns The ids; `undefined` for a text its type cannot read, or keys where the place has no child rows
 */
function nodeIds(ids: Readonly<Record<string, EastType>>, place: readonly string[], keys: readonly string[]): unknown[] | undefined {
    const cases = nestedPathCases(place);
    const out: unknown[] = [];
    for (const [i, text] of keys.entries()) {
        const idCase = cases[Math.min(i, cases.length - 1)];
        const type = idCase === undefined ? undefined : ids[idCase];
        if (idCase === undefined || type === undefined) return undefined;
        const id = keyReaderOf(type)(text);
        if (id === undefined) return undefined;
        out.push(variant(idCase, id));
    }
    return out;
}

/** A value's leaves as a search's bounds flatten them: a struct's fields in order, recursed; any other value printed. */
function leavesOf(type: EastType): (value: unknown) => string[] {
    if (type.type === "Struct") {
        const fields = Object.entries(type.fields as Record<string, EastType>).map(([name, field]) => [name, leavesOf(field)] as const);
        return (value) => fields.flatMap(([name, leaves]) => leaves((value as Record<string, unknown>)[name]));
    }
    const print = printFor(type);
    return (value) => [print(value as never)];
}

const literalsOf = new WeakMap<object, Literals>();

/** The literals of a binding's nested series index, made once for its entry type. */
function literals(binding: IndexedBindingRead): Literals {
    const nested = binding.nested!;
    let made = literalsOf.get(nested.entry);
    if (made !== undefined) return made;
    const fields = (nested.entry.fields.ik as StructType).fields as Record<string, EastType>;
    const printPlace = printFor(fields["collection"]!);
    const printPath = printFor(fields["path"]!);
    // The index's ids, off its key's path: a step's key is one of them.
    const ids = (fields["path"] as { readonly node: { readonly cases: { readonly step: StructType } } }).node.cases.step.fields["key"] as
        EastType & { readonly cases: Readonly<Record<string, EastType>> };
    const printRun = printFor(fields["run"]!);
    const printLevel = printFor(fields["level"]!);
    const printTile = printFor(fields["tile"]!);
    const keyLeaves = leavesOf(binding.key);
    const readKey = keyReaderOf(binding.key);
    const encode = encodeBeast2For(ArrayType(nested.entry)) as (entries: readonly Entry[]) => Uint8Array;
    const printKey = printFor(nested.entry.fields.ik);
    const apply = applyFor(nested.entry.fields.value) as (value: unknown, patch: unknown) => unknown;
    made = {
        place: (names) => printPlace(nestedPathValue(names) as never),
        node: (place, keys) => {
            const steps = nodeIds(ids.cases, place, keys);
            return steps === undefined ? undefined : printPath(nestedPathValue(steps) as never);
        },
        row: (id) => {
            const key = readKey(id);
            return key === undefined ? undefined : keyLeaves(key);
        },
        run: (run) => printRun(run as never),
        level: (level) => printLevel(variant(level, null) as never),
        tile: (at) => printTile(at as never),
        encode,
        key: (ik) => printKey(ik as never),
        prefixOf: (ik) => {
            const k = ik as { readonly collection: unknown; readonly row: unknown; readonly path: unknown; readonly run: unknown; readonly level: unknown };
            return [printPlace(k.collection as never), ...keyLeaves(k.row), printPath(k.path as never), printRun(k.run as never), printLevel(k.level as never)].join("\u0001");
        },
        update: apply,
    };
    literalsOf.set(nested.entry, made);
    return made;
}

// ============================================================================
// What a view wants
// ============================================================================

/** One run of a node's entries at one level, over a run of its tiles, and what it is read for. */
interface Cell {
    /** The run's literals but its tiles': what names the tiles held of it. */
    readonly prefix: string;
    /** The same, as a search's bounds lead with them. */
    readonly leading: readonly string[];
    /** Its first tile's start. */
    readonly from: Date;
    /** The start of the tile after its last. */
    readonly to: Date;
    /** What it reads: a node's own items, a parent's subtree's, a parent's subtotals, or a node's or a subtree's totals. */
    readonly kind: "items" | "subtree" | "subtotals" | "totals";
    /** The collection's place, as its key prints it: what the cap counts by. */
    readonly place: string;
    /** The canvas's row it is read for. */
    readonly row: PlanRowValue;
    /** Which of the seam's uses it serves, by its place among them. */
    readonly use: number;
}

/** What the reader reads over, as the canvas gives it. */
export interface PlanNestedArgs {
    /** The seam. */
    readonly seam: PlanNestedValue;
    /** The canvas's rows the body lays out, in order: a folded row's children are none of them. */
    readonly visible: readonly PlanRowValue[];
    /** Every row the canvas holds, by key, with each one's children. */
    readonly index: PlanRowIndex;
    /** The rows in view, as the canvas reports them at rest; `undefined` before it does, for the first block. */
    readonly view: PlanNestedView | undefined;
    /** The range the canvas reads: its window and the periods laid out beyond it. */
    readonly range: { readonly from: Date; readonly to: Date } | undefined;
    /** The canvas's buckets over the range. */
    readonly buckets: readonly ScheduleCellBucket[] | undefined;
    /** The canvas's resolution. */
    readonly resolution: PlanResolution | undefined;
    /** Each drafted row's Save, previewed (#1437): what it changes in the index, put into what is held. */
    readonly previews?: ReadonlyMap<string, PreviewedRow> | undefined;
    /**
     * Optional record primary-key resolver (`Plan.series.tree`): when it returns a record key for `row`,
     * the nested series lookup queries that top-level record entry directly (`keys = []`) instead of `row.id.value.path`.
     */
    readonly recordKeyOf?: ((row: PlanRowValue) => string | undefined) | undefined;
    /**
     * Optional predicate (`Plan.series.tree`) returning `true` for currently expanded group rows whose
     * collapsed-only `summary` heat strip is hidden so `wantedCells` skips wasted summary fetches for open groups.
     */
    readonly isExpandedGroup?: ((rowKey: string) => boolean) | undefined;
}

/** The levels a subtotal is kept at: a tile's, from the index's tile up. */
const TILES: readonly RecordTile[] = ["day", "week", "month", "quarter", "year"];

/** The level a parent's subtotals are read at: the resolution's, where the index keeps them there. */
function subtotalLevel(resolution: PlanResolution | undefined, tile: RecordTile): RecordTile | undefined {
    const level = TILES.find((candidate) => candidate === resolution);
    return level === undefined || TILES.indexOf(level) < TILES.indexOf(tile) ? undefined : level;
}

/** Whether a row draws its children's subtotals: a heat or a table parent declaring an aggregate, or a group's strip. */
function subtotals(row: PlanRowValue): boolean {
    const kind = row.kind;
    return (kind.type === "heat" && kind.value.aggregate.type === "some") || (kind.type === "table" && kind.value.aggregate.type === "some")
        || (kind.type === "group" && kind.value.summary.type === "aggregate");
}

/** Whether a row rolls its children's runs up into bands: a span declaring a rollup. */
const rollsUp = (row: PlanRowValue): boolean => row.kind.type === "span" && row.kind.value.rollup.type === "some";

/** How a parent row derives its numbers from its children's: its subtotals, or its subtree's runs rolled up into bands. */
interface Derives {
    readonly subtotals: boolean;
    readonly rollsUp: boolean;
}
const DERIVES_NOTHING: Derives = { subtotals: false, rollsUp: false };

/**
 * The stretch of the walk in view, as places among the rows laid out; the first block's before the canvas reports any,
 * and where its first row is laid out no more. Never more rows from the first than the view showed: the view is told
 * again only as the scroll rests, and an unfold read before then lays out rows between its first and its last — every
 * row of a group of hundreds, or of every group at Expand all — that it never showed. Its last row laid out no more,
 * or before its first, as many rows as it showed from the first. A view that shows none of the walk's rows in their
 * places — a links focus's gathered rows alone, which the reader takes by themselves — has no place: its last is before
 * its first.
 *
 * @param view - The rows in view, as the canvas last told them
 * @param visible - The rows laid out now, in order
 * @returns The places of the first and the last row of the walk in view
 * @internal
 */
export function nestedViewOf(view: PlanNestedView | undefined, visible: readonly { readonly key: string }[]): { first: number; last: number } {
    if (view === undefined) return { first: 0, last: 0 };
    const walked = view.walked;
    if (walked === undefined) return { first: 0, last: -1 };
    const first = visible.findIndex((row) => stringEqual(row.key, walked.first));
    if (first < 0) return { first: 0, last: 0 };
    const most = Math.min(visible.length - 1, first + Math.max(1, walked.count) - 1);
    const last = visible.findIndex((row) => stringEqual(row.key, walked.last));
    return { first, last: last < first ? most : Math.min(last, most) };
}

/**
 * Every search a view wants (see the module docs): each row of the blocks
 * meeting it and of the next the way it went, each collection its series reads
 * at each level it is filed at; each parent's subtotals or subtree; and, past
 * the cap, each row's totals.
 *
 * @param args - What the reader reads over
 * @param lit - The index's literals
 * @param capped - The places past the cap, as their key prints them: their rows read totals in place of items
 * @param derives - How a row derives its numbers from its children's: as it was drawn before the reader shaded it
 * @param summary - The period the rows past the cap read their totals at; `undefined` where the index keeps them at none that divides the canvas's bucket
 * @param way - The way the rows in view last went (#1797); `undefined` for a view that has gone none
 * @returns The runs, each node's at a level once
 */
function wantedCells(args: PlanNestedArgs, lit: Literals, capped: ReadonlySet<string>, summary: RecordTile | undefined,
    derives: (row: PlanRowValue) => Derives, way: ScheduleCellTravel | undefined): Cell[] {
    const { seam, visible, index, range, resolution } = args;
    if (range === undefined) return [];
    const tile = seam.tile.type as RecordTile;
    const runs = new Map(levelRuns(tile, range.from, range.to).map((run) => [run.level, run] as const));
    const level = subtotalLevel(resolution, tile);
    const subtotalRun = level === undefined ? undefined : summaryRun(level, range.from, range.to);
    const totalsRun = summary === undefined ? undefined : summaryRun(summary, range.from, range.to);
    const places = seam.uses.map((use) => lit.place(use.place));
    const out = new Map<string, Cell>();
    const add = (kind: Cell["kind"], use: number, row: PlanRowValue, leaves: readonly string[], keys: readonly string[], run: unknown, at: RecordTile,
        from: Date, to: Date) => {
        // The node, by its keys along the collection's place: one whose keys the index cannot read holds nothing to read.
        const node = lit.node(seam.uses[use]!.place, keys);
        if (node === undefined) return;
        const leading = [places[use]!, ...leaves, node, lit.run(run), lit.level(at)];
        const prefix = leading.join("\u0001");
        if (!out.has(prefix)) out.set(prefix, { prefix, leading, from, to, kind, place: places[use]!, row, use });
    };
    // What one row wants: its own items, and what it derives from the rows beneath it.
    const want = (row: PlanRowValue): void => {
        if (row.id.type !== "entry") return;
        const treeRecordKey = args.recordKeyOf?.(row);
        const id = treeRecordKey ?? row.id.value.path[0];
        const keys = treeRecordKey !== undefined ? [] : row.id.value.path.slice(1);
        const leaves = id === undefined ? undefined : lit.row(id);
        if (leaves === undefined) return;
        const series = row.id.value.series;
        // Expanded group rows hide their collapsed-only summary heat strip, so skip fetching their own strip tiles.
        const skipOwnStrip = row.kind.type === "group" && args.isExpandedGroup?.(row.key) === true;
        // Its own items, a level at a time — past the cap its totals.
        if (!skipOwnStrip) {
            seam.uses.forEach((use, u) => {
                if (!stringEqual(use.series, series)) return;
                if (capped.has(places[u]!)) {
                    if (totalsRun !== undefined) add("totals", u, row, leaves, keys, variant("totals", null), summary!, totalsRun.from, totalsRun.to);
                    return;
                }
                for (const at of use.levels) {
                    const run = runs.get(at.type as RecordTile);
                    if (run !== undefined) add("items", u, row, leaves, keys, variant("items", null), run.level, run.from, run.to);
                }
            });
        }
        // As a parent whose row derives its numbers from its children's: its subtotals, or its subtree's items — past the
        // cap its subtree's totals.
        const children = index.children.get(row.key) ?? [];
        const beneath = new Set(children.flatMap((child) => (child.id.type === "entry" ? [child.id.value.series] : [])));
        seam.uses.forEach((use, u) => {
            if (use.parents.type !== "some" || ![...beneath].some((s) => stringEqual(s, use.series))) return;
            const parents = use.parents.value;
            const how = derives(row);
            if (!(parents.type === "subtotals" ? how.subtotals : how.rollsUp)) return;
            if (parents.type === "subtotals") {
                if (level !== undefined && subtotalRun !== undefined) {
                    add("subtotals", u, row, leaves, keys, variant("subtotals", parents.value), level, subtotalRun.from, subtotalRun.to);
                }
                return;
            }
            if (capped.has(places[u]!)) {
                if (totalsRun !== undefined) add("totals", u, row, leaves, keys, variant("subtreeTotals", null), summary!, totalsRun.from, totalsRun.to);
                return;
            }
            for (const at of use.levels) {
                const run = runs.get(at.type as RecordTile);
                if (run !== undefined) add("subtree", u, row, leaves, keys, variant("subtree", null), run.level, run.from, run.to);
            }
        });
    };
    const view = nestedViewOf(args.view, visible);
    for (const block of wantedBlocks(view, visible.length, way)) {
        for (let i = block * SCHEDULE_CELL_BLOCK; i < Math.min((block + 1) * SCHEDULE_CELL_BLOCK, visible.length); i++) want(visible[i]!);
    }
    // The rows in view apart from the walk — a links focus's gathered rows (#1680) — each by itself: the walk lays them
    // out anywhere, or under a folded parent nowhere, so no stretch of it holds them.
    for (const key of args.view?.apart ?? []) {
        const row = index.byKey.get(key);
        if (row !== undefined) want(row);
    }
    // A pinned row stands under the ruler wherever the view rests, and is none of the rows laid out: its cells are
    // always wanted.
    for (const row of pinnedRows(index)) want(row);
    return [...out.values()];
}

// ============================================================================
// The reader
// ============================================================================

/** A read whose counts or entries are still in flight: the rows waiting on it, by their keys. */
interface Waiting {
    readonly waiting: ReadonlySet<string>;
}

/** No row waiting on a read. */
const NOTHING_WAITING: ReadonlySet<string> = new Set();

/** The rows of some runs not held, waiting on their read. */
const waitingOn = (cells: readonly Cell[]): Waiting => ({ waiting: new Set(cells.map((cell) => cell.row.key)) });

/** Whether a read is in flight. */
const isWaiting = (read: Read | Waiting): read is Waiting => "waiting" in read;

/** What a read lands: what the canvas draws. */
interface Read {
    readonly cells: Uint8Array;
    readonly shading: PlanNestedShadingValue;
    readonly parents: PlanParentSubtotals;
    readonly notices: readonly PlanNestedNotice[];
    readonly resolution: PlanResolution | undefined;
    readonly covered: ReadonlySet<string>;
    /** What the cells were made from, by path: what tells which rows two reads draw differently (#1438). */
    readonly basis: ReadBasis;
}

/**
 * What a read's cells were made from, by the path of the node each is filled into (#1438): the drafts previewed into
 * them, and the entries each node's runs held — the very arrays, which the reader keeps while a run's tiles hold.
 */
export interface ReadBasis {
    /** The drafts' Saves previewed into the cells. */
    readonly previews: PlanNestedArgs["previews"];
    /** Each node's own items, by its path's text: every run's entries, in the order the runs were wanted. */
    readonly items: ReadonlyMap<string, readonly (readonly unknown[])[]>;
    /** Each parent's subtree's items, by its path's text, which the fill puts back in its descendants. */
    readonly subtree: ReadonlyMap<string, readonly (readonly unknown[])[]>;
    /** Each path named here or in the shading, by its text. */
    readonly paths: ReadonlyMap<string, readonly string[]>;
}

/** The tiles held of a run: their span, and their entries. */
interface Span {
    /** Its first tile's start, in ms. */
    readonly from: number;
    /** The start of the tile after its last, in ms. */
    readonly to: number;
    /** The entries of its tiles. */
    readonly entries: readonly Entry[];
}

/** A part of a run whose tiles are not held: what it searches, and its bounds in the index once counted. */
interface Part {
    /** Its text: the run's prefix and its tiles' bounds. */
    readonly text: string;
    /** The run it is part of. */
    readonly cell: Cell;
    /** The search. */
    readonly query: SeekQuery;
}

const compareString = compareFor(StringType);
const printPathText = printFor(ArrayType(StringType));
const shadingEqual = equalFor(PlanNestedShadingType);
const blobEqual = equalFor(BlobType);
const instantEqual = equalFor(Plan.Types.Instant);

/** Whether two answers' subtotals are the same: each parent's, each collection's, each bucket's. */
function sameParents(a: PlanParentSubtotals, b: PlanParentSubtotals): boolean {
    if (a.size !== b.size) return false;
    for (const [key, series] of a) {
        const other = b.get(key);
        if (other === undefined || other.length !== series.length) return false;
        for (let i = 0; i < series.length; i++) {
            const x = series[i]!;
            const y = other[i]!;
            if (x.length !== y.length || x.some((s, j) => !instantEqual(s.at, y[j]!.at) || !Object.is(s.value, y[j]!.value))) return false;
        }
    }
    return true;
}

/** Whether two places are one: the same names, in order. */
const samePlace = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((name, i) => stringEqual(name, b[i]!));

/** Whether two row-key sets hold the exact same keys. */
function sameKeySet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
    if (a.size !== b.size) return false;
    for (const k of a) if (!b.has(k)) return false;
    return true;
}

/**
 * Whether two reads draw the same — their notices at the same resolution too, which the canvas acts on only at theirs
 * (#1799). Two with none are the same at any: a new read for a new resolution alone would read every window again.
 */
function sameRead(a: Read, b: Read): boolean {
    return blobEqual(a.cells, b.cells) && shadingEqual(a.shading, b.shading) && sameParents(a.parents, b.parents)
        && sameKeySet(a.covered, b.covered)
        && a.notices.length === b.notices.length && (a.notices.length === 0 || a.resolution === b.resolution) && a.notices.every((n, i) => {
            const m = b.notices[i]!;
            return n.items === m.items && n.shades.length === m.shades.length && n.shades.every((tile, t) => tile === m.shades[t])
                && samePlace(n.place, m.place);
        });
}

const shadesEqual = equalFor(PlanNestedShadingType.value.value);
const compareFloat = compareFor(FloatType);
const floatEqual = equalFor(FloatType);

/** A series' largest shade, as the seam works it out (`planNestedShaded`): every row of the series shades on it. */
function shadingTop(byRow: ValueTypeOf<typeof PlanNestedShadingType.value>): number {
    let top = 0;
    for (const shades of byRow.values()) {
        for (const shade of shades) if (shade.value.type === "some" && compareFloat(shade.value.value, top) > 0) top = shade.value.value;
    }
    return top;
}

/** Whether two lists of a node's runs' entries are the very same arrays, in order: what the reader keeps while their tiles hold. */
function sameRuns(a: readonly (readonly unknown[])[] | undefined, b: readonly (readonly unknown[])[] | undefined): boolean {
    if (a === undefined || b === undefined) return a === b;
    return a.length === b.length && a.every((runs, i) => Object.is(runs, b[i]));
}

/**
 * Where two reads draw the windows differently (#1438, `nested-refill.ts`): the paths whose own items' runs are other
 * arrays or other runs — a node read now and not before, or the other way round, among them — and those whose subtree's
 * are; the paths a series' shading moved at, arrived at or left; and the series every row of which moved — one whose
 * largest value moved, which every row of it shades on, and one the shading comes to name or names no more, whose rows
 * draw their heat in place of what they draw, or the other way round. Not known where the drafts previewed into the
 * cells moved: they move entries the runs hold. A parent's subtotals no window is drawn with: they move no path.
 *
 * @param was - The read the last lead was made from
 * @param now - The read the next is
 * @returns What moved; `undefined` where it is not known
 * @internal
 */
export function nestedMoved(was: NestedReadDrawn, now: NestedReadDrawn): PlanNestedMoved | undefined {
    const a = was.basis;
    const b = now.basis;
    if (!Object.is(a.previews, b.previews)) return undefined;
    const pathOf = (text: string): readonly string[] | undefined => b.paths.get(text) ?? a.paths.get(text);
    const at = new Map<string, readonly string[]>();
    const under = new Map<string, readonly string[]>();
    const mark = (into: Map<string, readonly string[]>, text: string): boolean => {
        const path = pathOf(text);
        if (path === undefined) return false;
        into.set(text, path);
        return true;
    };
    for (const [own, into] of [[[a.items, b.items], at], [[a.subtree, b.subtree], under]] as const) {
        const [before, after] = own;
        for (const [text, runs] of after) if (!sameRuns(before.get(text), runs) && !mark(into, text)) return undefined;
        for (const text of before.keys()) if (!after.has(text) && !mark(into, text)) return undefined;
    }
    // The series every row of which moved: one the shading names now and did not, or the other way round, and one whose
    // largest shade moved — every row of a series the shading names is shaded, on the largest value it holds of the series.
    const series = new Set<string>();
    for (const key of now.shading.keys()) if (!was.shading.has(key)) series.add(key);
    for (const [key, before] of was.shading) {
        const after = now.shading.get(key);
        if (after !== undefined && Object.is(before, after)) continue;
        if (after === undefined || !floatEqual(shadingTop(before), shadingTop(after))) {
            series.add(key);
            continue;
        }
        for (const [text, shades] of after) {
            const then = before.get(text);
            if ((then === undefined || !shadesEqual(then, shades)) && !mark(at, text)) return undefined;
        }
        for (const text of before.keys()) if (!after.has(text) && !mark(at, text)) return undefined;
    }
    return { at, under, series };
}

/** What {@link nestedMoved} compares of a read: its shading, and what its cells were made from. */
export interface NestedReadDrawn {
    readonly shading: PlanNestedShadingValue;
    readonly basis: ReadBasis;
}

/** One category key's numeric aggregates in a summary tile (#1983). */
interface KeyTotals {
    readonly count: number;
    readonly positive: number;
    readonly sum: number;
    readonly min: number;
    readonly max: number;
    readonly last: number;
    readonly atLast: boolean;
}

/** A tile's totals, as numbers: how many items touch it, the ms of it they cover, and scalar or per-key numeric aggregates. */
interface Totals {
    readonly count: number;
    readonly ms: number;
    readonly values: { readonly sum: number; readonly min: number; readonly max: number; readonly last: number } | undefined;
    readonly byKey?: ReadonlyMap<string, KeyTotals> | undefined;
}

/**
 * Ranks a nested series use's shade kind so multi-use series (e.g. split-float
 * `Plan.band({ lo, hi })` paired with a `mean` line on one chart) pick the
 * representative central summary (`mean`/`sum`) over boundary uses (`min`/`max`)
 * rather than mixing their totals.
 *
 * @param shade - The use's declared shade kind
 * @returns Higher rank for preferred representative shade uses
 */
export function shadeUsePriority(shade: Use["shade"]): number {
    if (shade.type === "bars") return 4;
    if (shade.type === "fold") {
        const fold = shade.value.type;
        if (fold === "mean" || fold === "sum") return 3;
        return 2;
    }
    return 1;
}

/**
 * Selects the single representative use index from a multi-use series's per-use
 * totals map (preferring `mean`/`sum` over `min`/`max` and `count`/`booked`) so
 * distinct places such as `dailyMin`, `dailyMax`, and `dailyMean` are never
 * merged into one bucket.
 *
 * @param uses - The nested seam's declared uses
 * @param useIndexes - Use indexes that produced totals for a series
 * @returns Winning use index, or `undefined` when empty
 */
export function selectPrimaryShadeUse(uses: readonly Pick<Use, "shade">[], useIndexes: Iterable<number>): number | undefined {
    let bestUseIndex: number | undefined;
    let bestRank = -1;
    for (const u of useIndexes) {
        const use = uses[u];
        if (use === undefined) continue;
        const rank = shadeUsePriority(use.shade);
        if (rank > bestRank) { bestRank = rank; bestUseIndex = u; }
    }
    return bestUseIndex;
}

/**
 * One row's shading over the buckets: the totals of the summary tiles inside
 * each bucket — a tile that divides the bucket lies wholly inside it — as the
 * share booked, how many items touch it, or their values folded. For a count
 * shade, empty buckets (`count === 0`) are omitted so columns with nothing in
 * them draw nothing (#1816).
 *
 * @internal
 */
export function nestedShadesOf(tiles: ReadonlyMap<number, Totals>, buckets: readonly ScheduleCellBucket[], shade: Use["shade"]): Shade[] {
    const out: Shade[] = [];
    for (const { start, end } of buckets) {
        let count = 0;
        let ms = 0;
        let sum = 0;
        let min = Infinity;
        let max = -Infinity;
        let last: number | undefined;
        let lastAt = -Infinity;
        let valueCount = 0;
        if (shade.type === "bars") {
            let anyByKey = false;
            const byKey = new Map<string, { count: number; positive: number; sum: number; min: number; max: number }>();
            let lastTileAt = -Infinity;
            let lastTileKeys: ReadonlyMap<string, KeyTotals> | undefined;
            for (const [at, t] of tiles) {
                if (at < start || at >= end) continue;
                count += t.count;
                if (t.byKey !== undefined) {
                    anyByKey = true;
                    if (t.count > 0 && at > lastTileAt) {
                        lastTileAt = at;
                        lastTileKeys = t.byKey;
                    }
                    for (const [k, kt] of t.byKey) {
                        const prev = byKey.get(k);
                        if (prev === undefined) {
                            byKey.set(k, { count: kt.count, positive: kt.positive, sum: kt.sum, min: kt.min, max: kt.max });
                        } else {
                            prev.count += kt.count;
                            prev.positive += kt.positive;
                            prev.sum += kt.sum;
                            if (kt.min < prev.min) prev.min = kt.min;
                            if (kt.max > prev.max) prev.max = kt.max;
                        }
                    }
                }
            }
            if (count === 0) continue;
            if (!anyByKey) {
                // Non-dict values collection (e.g. custom struct mapped in `draw`): fall back to count heat.
                out.push({ at: new Date(start), value: some(count), bars: none });
                continue;
            }
            const fold = shade.value.type;
            const folded = new SortedMap<string, number>([], compareString);
            for (const [k, acc] of byKey) {
                let v: number;
                if (fold === "sum") v = acc.sum;
                else if (fold === "mean") v = acc.sum / count;
                else if (fold === "count") v = acc.positive;
                else if (fold === "min") v = acc.count === count ? acc.min : Math.min(0, acc.min);
                else if (fold === "max") v = acc.count === count ? acc.max : Math.max(0, acc.max);
                else {
                    const lastEntry = lastTileKeys?.get(k);
                    v = lastEntry !== undefined && lastEntry.atLast ? lastEntry.last : 0;
                }
                if (Number.isFinite(v)) folded.set(k, v);
            }
            out.push({ at: new Date(start), value: none, bars: some(folded) });
            continue;
        }
        for (const [at, t] of tiles) {
            if (at < start || at >= end) continue;
            count += t.count;
            ms += t.ms;
            if (t.values !== undefined) {
                valueCount += t.count;
                sum += t.values.sum;
                min = Math.min(min, t.values.min);
                max = Math.max(max, t.values.max);
                if (at > lastAt) { lastAt = at; last = t.values.last; }
            }
        }
        if (shade.type === "booked") {
            out.push({ at: new Date(start), value: some(Math.min(1, ms / (end - start))), bars: none });
            continue;
        }
        if (shade.type === "count") {
            if (count > 0) out.push({ at: new Date(start), value: some(count), bars: none });
            continue;
        }
        if (count === 0) {
            out.push({ at: new Date(start), value: none, bars: none });
            continue;
        }
        const fold = shade.value.type;
        if (fold !== "count" && valueCount === 0) {
            out.push({ at: new Date(start), value: none, bars: none });
            continue;
        }
        const value = fold === "count" ? count : fold === "sum" ? sum : fold === "mean" ? sum / valueCount : fold === "min" ? min : fold === "max" ? max : last;
        out.push({ at: new Date(start), value: value === undefined || !Number.isFinite(value) ? none : some(value), bars: none });
    }
    return out;
}

/** The no-data hatch over the buckets: a row past the cap that no totals shade at this resolution. */
function hatchOf(buckets: readonly ScheduleCellBucket[]): Shade[] {
    return buckets.map(({ start }) => ({ at: new Date(start), value: none, bars: none }));
}

/** A tile's start out of an entry's key. */
const tileOf = (entry: Entry): Date => (entry.ik as { readonly tile: Date }).tile;

/** One previewed change of an entry: its key, and its op — an `insert` of its value, a `delete`, an `update` by its value's patch. */
interface Change {
    readonly ik: unknown;
    readonly op: { readonly type: string; readonly value: unknown };
}

/**
 * Every previewed drafted row's changes to the nested series index, by the
 * run each falls in and the entry's key; none for a row still read, or one
 * whose change does not apply.
 */
function previewedChanges(previews: ReadonlyMap<string, PreviewedRow> | undefined, index: string, lit: Literals): ReadonlyMap<string, ReadonlyMap<string, Change>> {
    const out = new Map<string, Map<string, Change>>();
    for (const row of previews?.values() ?? []) {
        if (row.state !== "previewed") continue;
        // Each change is keyed as the index keys its entries: the nested key, beside the row's own key.
        for (const [key, op] of row.changes.get(index) ?? []) {
            const ik = (key as { readonly ik: unknown }).ik;
            const prefix = lit.prefixOf(ik);
            let ops = out.get(prefix);
            if (ops === undefined) { ops = new Map(); out.set(prefix, ops); }
            ops.set(lit.key(ik), { ik, op: op as Change["op"] });
        }
    }
    return out;
}

/** A run's entries with its previewed changes in place, over the tiles it holds. */
function withChanges(entries: readonly Entry[], ops: ReadonlyMap<string, Change>, cell: Cell, lit: Literals): Entry[] {
    const from = cell.from.getTime();
    const to = cell.to.getTime();
    const byKey = new Map(entries.map((entry) => [lit.key(entry.ik), entry] as const));
    for (const [key, { ik, op }] of ops) {
        const at = tileOf({ ik, value: null }).getTime();
        if (op.type === "delete") byKey.delete(key);
        else if (op.type === "insert") { if (at >= from && at < to) byKey.set(key, { ik, value: op.value }); }
        else if (op.type === "update") {
            const was = byKey.get(key);
            if (was !== undefined) byKey.set(key, { ik, value: lit.update(was.value, op.value) });
        }
    }
    return [...byKey.values()];
}

/**
 * The reader's state across reads: the tiles it holds of each run at a
 * revision, the bounds of the parts it has counted and not yet read, and the
 * last cells it encoded.
 */
class NestedCellsReader {
    /**
     * The tiles held of each run, by its prefix, at a revision — the runs the
     * latest read wants last, and before them those it wants no more, kept
     * while they fit, the least recently wanted first (#1797); each part's
     * bounds counted and its entries once read; and the batches of searches and
     * of reads in flight, each asked again until it lands — every read while the
     * next view's searches are counted — so a part is asked in one batch
     * however the wanted runs move meanwhile, and a batch no counted view wants
     * is given up (#1797).
     */
    private held: {
        revision: string; spans: Map<string, Span>; found: Map<string, Range>; read: Map<string, readonly Entry[]>;
        counting: Part[][]; reading: Part[][];
    } | undefined;
    /** The last cells encoded, and the entries and previews they were made from. */
    private encoded: { from: readonly (readonly Entry[])[]; previews: PlanNestedArgs["previews"]; bytes: Uint8Array } | undefined;
    /**
     * How each row derives its numbers from its children's, as it was last
     * drawn unshaded, by its key; and the rows the last read shaded. A row the
     * reader shades is drawn as heat — a group's as its strip (#1828) — so what it reads for the row as a parent
     * — its subtree past the cap, its subtotals — is decided by what the row
     * was before it shaded: else it would read less, fall under the cap, and
     * shade no longer, over and over.
     */
    private derived = new Map<string, Derives>();
    private shadedRows: ReadonlySet<string> = new Set();
    /**
     * The first row in view the way was last told from, by its key, and the way the view had gone through the rows laid
     * out by then (#1797): none for a view that has gone no way. `undefined` before the canvas reports a view.
     */
    private went: { readonly first: string; readonly way: ScheduleCellTravel | undefined } | undefined;

    /**
     * The way the rows in view last went through the rows laid out (#1797): on where the view's first row stands after
     * the one the way was last told from, back where it stands before it — and as it stood while the view begins at the
     * same row, or that row is laid out no more. A read made again over the same view is told the same.
     *
     * @returns The way; `undefined` for a view that has gone none — before the canvas reports one, the first it reports,
     *   one whose first row is laid out no more, which reads the first block alone, and one that shows none of the
     *   walk's rows in their places
     */
    private wayOf(args: PlanNestedArgs): ScheduleCellTravel | undefined {
        const view = args.view?.walked;
        if (view === undefined) return undefined;
        const went = this.went;
        if (went !== undefined && stringEqual(went.first, view.first)) return went.way;
        const now = args.visible.findIndex((row) => stringEqual(row.key, view.first));
        if (now < 0) return undefined;
        const was = went === undefined ? -1 : args.visible.findIndex((row) => stringEqual(row.key, went.first));
        const way = was < 0 ? went?.way : was < now ? "forward" : "back";
        this.went = { first: view.first, way };
        return way;
    }

    /** How a row derives its numbers from its children's: as drawn, or, while this reader shades it, as it was. */
    private derivesOf = (row: PlanRowValue): Derives => {
        if (this.shadedRows.has(row.key)) return this.derived.get(row.key) ?? DERIVES_NOTHING;
        const how = { subtotals: subtotals(row), rollsUp: rollsUp(row) };
        this.derived.set(row.key, how);
        return how;
    };

    /**
     * What the view wants, read: every part of a run whose tiles are not
     * held, counted in one request and read in one more, then — the places
     * past the cap found — their rows' totals, the same way.
     *
     * @param args - What the reader reads over
     * @returns What the canvas draws; while a revision, a count or a read is in flight, the rows waiting on it
     * @throws {Error} When no runtime here built the binding the seam names, or it lists no nested series index
     */
    read(args: PlanNestedArgs): Read | Waiting {
        const binding = indexedBindingOf(args.seam.source);
        if (binding?.nested === undefined) {
            throw new Error(`The Plan's rows are read through '${args.seam.source}', which no indexed runtime here built with a nested series index`);
        }
        const lit = literals(binding);
        // The way the rows in view last went: the next block that way is read beside those they meet (#1797).
        const way = this.wayOf(args);
        const revision = binding.handle.revision();
        if (revision.type !== "some") return waitingOn(wantedCells(args, lit, new Set(), undefined, this.derivesOf, way));
        if (this.held === undefined || !stringEqual(this.held.revision, revision.value)) {
            this.held = { revision: revision.value, spans: new Map(), found: new Map(), read: new Map(), counting: [], reading: [] };
        }
        const index = binding.nested.index;
        // The periods the index keeps each row's totals at. Past the cap a row shades at the canvas's bucket's own where
        // that is one of them, else at the coarsest of them that divides the bucket: those that divide it come coarsest first.
        const kept = new Set(args.seam.summary.map((period) => period.type as RecordTile));
        const summary = dividingTiles(args.resolution).find((tile) => kept.has(tile));
        // The runs wanted, their parts not held counted; then the places past the cap, whose rows read their totals instead.
        const first = wantedCells(args, lit, new Set(), undefined, this.derivesOf, way);
        const firstParts = this.partsOf(first, lit);
        if (!this.counted(binding, index, firstParts)) {
            // While these are counted, every read on its way is asked again (#1797): what this view wants is not known
            // until they are, and unread, a read's request is given up, and asked again whole once the count lands.
            this.entries(binding, index, firstParts, false);
            return waitingOn(firstParts.map((part) => part.cell));
        }
        const items = new Map<string, number>();
        for (const cell of first) {
            if (cell.kind !== "items" && cell.kind !== "subtree") continue;
            items.set(cell.place, (items.get(cell.place) ?? 0) + this.countOf(cell, firstParts));
        }
        const capped = new Set([...items].filter(([, n]) => n > SCHEDULE_EVENT_CAP).map(([place]) => place));
        const wanted = capped.size === 0 ? first : wantedCells(args, lit, capped, summary, this.derivesOf, way);
        const parts = capped.size === 0 ? firstParts : this.partsOf(wanted, lit);
        if (!this.counted(binding, index, parts)) {
            this.entries(binding, index, parts, false);
            return waitingOn(parts.map((part) => part.cell));
        }
        // Every part's entries not held, in one request: their runs in the index's order, which a read of runs asks.
        const read = this.held.read;
        if (!this.entries(binding, index, parts)) return waitingOn(parts.filter((part) => !read.has(part.text)).map((part) => part.cell));
        // Each run's tiles held now: those it held in its span, and its parts'. A run wanted stands last among the spans:
        // the most recently wanted.
        const spans = this.held.spans;
        const byCell = new Map<string, Part[]>();
        for (const part of parts) {
            const list = byCell.get(part.cell.prefix);
            if (list === undefined) byCell.set(part.cell.prefix, [part]); else list.push(part);
        }
        for (const cell of wanted) {
            const from = cell.from.getTime();
            const to = cell.to.getTime();
            const span = spans.get(cell.prefix);
            const kept = span === undefined ? [] : span.entries.filter((entry) => { const t = tileOf(entry).getTime(); return t >= from && t < to; });
            const added = (byCell.get(cell.prefix) ?? []).flatMap((part) => read.get(part.text) ?? []);
            spans.delete(cell.prefix);
            spans.set(cell.prefix, { from, to, entries: added.length === 0 && span !== undefined && span.from === from && span.to === to ? span.entries : [...kept, ...added] });
        }
        // Of the runs wanted no more, the most recently wanted are kept while they fit, so a view going back to them
        // reads nothing (#1797) — the rest let go; and every part counted and read is held now.
        if (spans.size > wanted.length) {
            const prefixes = new Set(wanted.map((cell) => cell.prefix));
            const unwanted = [...spans].filter(([prefix]) => !prefixes.has(prefix));
            const staying = new Set(scheduleSpansKept(unwanted, (left) => left.entries.length).map(([prefix]) => prefix));
            for (const [prefix] of unwanted) if (!staying.has(prefix)) spans.delete(prefix);
        }
        this.held.found.clear();
        read.clear();
        return this.drawn(args, wanted, spans, capped, items, summary, TILES.filter((tile) => kept.has(tile)));
    }

    /**
     * The parts of each run whose tiles are not held: before its span held,
     * and after it — the whole run where none of it is.
     */
    private partsOf(cells: readonly Cell[], lit: Literals): Part[] {
        const spans = this.held!.spans;
        const parts: Part[] = [];
        for (const cell of cells) {
            const from = cell.from.getTime();
            const to = cell.to.getTime();
            const span = spans.get(cell.prefix);
            const pieces: [number, number][] = span === undefined || span.to <= from || span.from >= to ? [[from, to]]
                : [...(from < span.from ? [[from, span.from] as [number, number]] : []), ...(to > span.to ? [[span.to, to] as [number, number]] : [])];
            for (const [low, high] of pieces) {
                const a = lit.tile(new Date(low));
                const b = lit.tile(new Date(high));
                parts.push({ text: `${cell.prefix}\u0002${a}\u0002${b}`, cell, query: variant("range", { from: [...cell.leading, a], to: [...cell.leading, b] }) });
            }
        }
        return parts;
    }

    /**
     * Every part counted, by the one rule every reader of a record Slice's cells
     * asks by (east-ui-components' `recordSliceBatchesAsked`): each batch in
     * flight holding one asked again, and the parts in none counted in one more
     * request.
     *
     * @returns Whether every part is counted; `false` while a count is in flight
     */
    private counted(binding: IndexedBindingRead, index: string, parts: readonly Part[]): boolean {
        const held = this.held!;
        const found = held.found;
        return recordSliceBatchesAsked(parts, (part) => part.text, (part) => found.has(part.text), held.counting, (batch) => {
            const answer = binding.batches.seekAll(index, batch.map((part) => part.query));
            if (answer.type !== "some") return false;
            batch.forEach((part, i) => found.set(part.text, answer.value[i]!));
            return true;
        });
    }

    /**
     * Every counted part's entries read, by the same rule: each batch in flight
     * holding one asked again, and the parts in none read in one more request,
     * their runs in the index's order — or, while some of the parts are still
     * counted (`fresh` false, #1797), every batch on its way asked again and
     * nothing more.
     *
     * @param fresh - Whether the parts no batch holds are read; `false` while some of the parts are still counted
     * @returns Whether every part's entries are read; `false` while a read is in flight, or the parts are still counted
     */
    private entries(binding: IndexedBindingRead, index: string, parts: readonly Part[], fresh = true): boolean {
        const held = this.held!;
        const { found, read } = held;
        // Those counted: a part counted holding no entry is read already. While the rest are counted, these alone are asked of.
        const counted = parts.filter((part) => {
            const range = found.get(part.text);
            if (range === undefined) return false;
            if (range.count > 0n) return true;
            read.set(part.text, []);
            return false;
        }).sort((a, b) => Number(found.get(a.text)!.row - found.get(b.text)!.row));
        return recordSliceBatchesAsked(counted, (part) => part.text, (part) => read.has(part.text), held.reading, (batch) => {
            const runs = binding.batches.runsAll(index, batch.map((part) => found.get(part.text)!));
            if (runs.type !== "some") return false;
            let at = 0;
            for (const part of batch) {
                const n = Number(found.get(part.text)!.count);
                read.set(part.text, (runs.value.slice(at, at + n) as { ik: { value: unknown }; value: option<unknown> }[])
                    .map((entry): Entry => ({ ik: entry.ik.value, value: entry.value.type === "some" ? entry.value.value : null })));
                at += n;
            }
            return true;
        }, fresh);
    }

    /** How many entries a run holds over its tiles: those held of them, and its parts' counted. */
    private countOf(cell: Cell, parts: readonly Part[]): number {
        const from = cell.from.getTime();
        const to = cell.to.getTime();
        const span = this.held!.spans.get(cell.prefix);
        let n = span === undefined ? 0 : span.entries.filter((entry) => { const t = tileOf(entry).getTime(); return t >= from && t < to; }).length;
        for (const part of parts) if (part.cell === cell) n += Number(this.held!.found.get(part.text)!.count);
        return n;
    }

    /**
     * What the cells held draw: the items encoded, the parents' subtotals, and the rows past the cap shaded or hatched —
     * `summary` the period their totals were read at, `kept` the periods the index keeps them at, the finest first, which
     * a notice names.
     */
    private drawn(args: PlanNestedArgs, cells: readonly Cell[], held: ReadonlyMap<string, Span>, capped: ReadonlySet<string>,
        items: ReadonlyMap<string, number>, summary: RecordTile | undefined, kept: readonly RecordTile[]): Read {
        const binding = indexedBindingOf(args.seam.source)!;
        const lit = literals(binding);
        // Each drafted row's Save, previewed (#1437), put into what is held: an entry's insert or update where a held run's
        // tiles hold it, its delete dropping it — so every number e3 keeps draws with the drafts in place.
        const changes = previewedChanges(args.previews, binding.nested!.index, lit);
        const entriesOf = (cell: Cell): readonly Entry[] => {
            const entries = held.get(cell.prefix)!.entries;
            const ops = changes.get(cell.prefix);
            return ops === undefined ? entries : withChanges(entries, ops, cell, lit);
        };
        // The items, each cell's entries in the order wanted; the fill keeps an item filed in several tiles once.
        const itemCells = cells.filter((cell) => cell.kind === "items" || cell.kind === "subtree");
        const from = itemCells.map((cell) => held.get(cell.prefix)!.entries);
        const last = this.encoded;
        const bytes = last !== undefined && Object.is(last.previews, args.previews) && last.from.length === from.length
            && last.from.every((part, i) => Object.is(part, from[i])) ? last.bytes : lit.encode(itemCells.flatMap(entriesOf));
        this.encoded = { from, previews: args.previews, bytes };
        // What each node's items were made from, by its path (#1438): the fill puts a run's items in the node at its row's
        // path, and a subtree's in the descendants of that row's.
        const paths = new Map<string, readonly string[]>();
        const textOf = new Map<string, string>();
        const pathOf = (row: PlanRowValue & { readonly id: { readonly type: "entry" } }): string => {
            let text = textOf.get(row.key);
            if (text === undefined) {
                text = printPathText(row.id.value.path);
                textOf.set(row.key, text);
                paths.set(text, row.id.value.path);
            }
            return text;
        };
        const own = new Map<string, (readonly Entry[])[]>();
        const subtree = new Map<string, (readonly Entry[])[]>();
        itemCells.forEach((cell, i) => {
            if (cell.row.id.type !== "entry") return;
            const byPath = cell.kind === "items" ? own : subtree;
            const text = pathOf(cell.row as PlanRowValue & { readonly id: { readonly type: "entry" } });
            const runs = byPath.get(text);
            if (runs === undefined) byPath.set(text, [from[i]!]);
            else runs.push(from[i]!);
        });
        // Each parent's subtotals: a series a use, in the uses' order.
        const byRow = new Map<string, Map<number, PlanParentSubtotal[]>>();
        for (const cell of cells) {
            if (cell.kind !== "subtotals") continue;
            let uses = byRow.get(cell.row.key);
            if (uses === undefined) { uses = new Map(); byRow.set(cell.row.key, uses); }
            uses.set(cell.use, entriesOf(cell).map((entry): PlanParentSubtotal => ({
                at: variant("time", tileOf(entry)) as PlanParentSubtotal["at"],
                value: (entry.value as { readonly value: number }).value,
            })));
        }
        const parents: PlanParentSubtotals = new Map([...byRow].map(([key, uses]) => [key, [...uses].sort(([a], [b]) => a - b).map(([, series]) => series)] as const));
        // The rows past the cap: their totals at the period read, or the hatch where the index keeps them at none that divides the bucket.
        // Keep totals separate per `(series, use)` so multi-use series (e.g. split band `{ lo, hi }` + `mean` line) never sum distinct places into one bucket.
        const shadesByUse = new Map<string, Map<number, Map<string, Map<number, Totals>>>>();
        for (const cell of cells) {
            if (cell.kind !== "totals" || cell.row.id.type !== "entry") continue;
            const key = cell.row.id.value.series;
            let byUse = shadesByUse.get(key);
            if (byUse === undefined) { byUse = new Map(); shadesByUse.set(key, byUse); }
            let rows = byUse.get(cell.use);
            if (rows === undefined) { rows = new Map(); byUse.set(cell.use, rows); }
            const path = pathOf(cell.row as PlanRowValue & { readonly id: { readonly type: "entry" } });
            let tiles = rows.get(path);
            if (tiles === undefined) { tiles = new Map(); rows.set(path, tiles); }
            for (const entry of entriesOf(cell)) {
                const totals = (entry.value as { readonly value: RecordNestedTotals }).value;
                const at = tileOf(entry).getTime();
                const was = tiles.get(at);
                const curCount = Number(totals.count);
                const values = totals.values.type === "some" ? totals.values.value : undefined;
                let byKey: ReadonlyMap<string, KeyTotals> | undefined = was?.byKey;
                if (totals.byKey.type === "some") {
                    const merged = new Map<string, KeyTotals>();
                    if (was?.byKey !== undefined) {
                        for (const [k, prev] of was.byKey) {
                            merged.set(k, curCount > 0 ? { ...prev, atLast: false } : prev);
                        }
                    }
                    for (const [k, kt] of totals.byKey.value) {
                        const prev = merged.get(k);
                        const cur: KeyTotals = {
                            count: Number(kt.count), positive: Number(kt.positive),
                            sum: kt.sum, min: kt.min, max: kt.max, last: kt.last, atLast: kt.atLast,
                        };
                        merged.set(k, prev === undefined ? cur : {
                            count: prev.count + cur.count,
                            positive: prev.positive + cur.positive,
                            sum: prev.sum + cur.sum,
                            min: Math.min(prev.min, cur.min),
                            max: Math.max(prev.max, cur.max),
                            last: cur.last,
                            atLast: cur.atLast,
                        });
                    }
                    byKey = merged;
                }
                tiles.set(at, {
                    count: (was?.count ?? 0) + curCount, ms: (was?.ms ?? 0) + Number(totals.ms),
                    values: values === undefined ? was?.values : was?.values === undefined ? values
                        : { sum: was.values.sum + values.sum, min: Math.min(was.values.min, values.min), max: Math.max(was.values.max, values.max), last: values.last },
                    byKey,
                });
            }
        }
        const buckets = args.buckets ?? [];
        const shading = new SortedMap<string, SortedMap<string, Shade[]>>([], compareString);
        for (const [key, byUse] of shadesByUse) {
            const bestUseIndex = selectPrimaryShadeUse(args.seam.uses, byUse.keys());
            if (bestUseIndex === undefined) continue;
            const use = args.seam.uses[bestUseIndex]!;
            const rows = byUse.get(bestUseIndex)!;
            shading.set(key, new SortedMap([...rows].map(([path, tiles]) => [path, nestedShadesOf(tiles, buckets, use.shade)] as const), compareString));
        }
        // A place past the cap no totals shade at this resolution: its rows hatched, and the notice — the rows laid out, and the pinned.
        const shown = [...pinnedRows(args.index), ...args.visible];
        const notices: PlanNestedNotice[] = [];
        if (summary === undefined && capped.size > 0) {
            for (const use of args.seam.uses) {
                const place = lit.place(use.place);
                if (!capped.has(place) || notices.some((n) => samePlace(n.place, use.place))) continue;
                notices.push({ place: use.place, items: items.get(place) ?? 0, shades: kept });
                const rows = shading.get(use.series) ?? new SortedMap<string, Shade[]>([], compareString);
                for (const row of shown) {
                    if (row.id.type === "entry" && stringEqual(row.id.value.series, use.series)) {
                        rows.set(pathOf(row as PlanRowValue & { readonly id: { readonly type: "entry" } }), hatchOf(buckets));
                    }
                }
                shading.set(use.series, rows);
            }
        }
        // The rows shaded now: their totals read, or hatched.
        const shadedRows = new Set(cells.flatMap((cell) => (cell.kind === "totals" ? [cell.row.key] : [])));
        for (const notice of notices) {
            for (const row of shown) {
                if (row.id.type === "entry" && args.seam.uses.some((use) => samePlace(use.place, notice.place) && stringEqual(use.series, row.id.value.series))) shadedRows.add(row.key);
            }
        }
        this.shadedRows = shadedRows;
        const covered = new Set<string>();
        for (const cell of cells) covered.add(cell.row.key);
        return {
            cells: bytes, shading: shading as unknown as PlanNestedShadingValue, parents, notices, resolution: args.resolution, covered,
            basis: { previews: args.previews, items: own, subtree, paths },
        };
    }
}

/** What the reader hands on: what it read, and the rows waiting on a read in flight. */
export interface PlanNestedCells {
    /** What it read; `undefined` before the first read lands. */
    readonly lead: PlanNestedLead | undefined;
    /** The rows waiting on a read in flight, by their keys: the same set while they are the same rows. */
    readonly waiting: ReadonlySet<string>;
    /** Why the last read failed, and what asks it again; `undefined` while it has not. The same object while it fails alike. */
    readonly failure: PlanNestedFailure | undefined;
}

/**
 * A read of the rows' nested series that failed (#1438): said as a window that could not be read is, once, on the
 * footer's line, with Retry — what was read before it standing.
 */
export interface PlanNestedFailure {
    /** Why it failed, in the read's own words. */
    readonly reason: string;
    /** Asks every read of the rows' record that failed again, at once. */
    readonly retry: () => void;
}

/**
 * The last lead as a read leaves it (#1438): in flight, or failed or landing the same as the last — what was read
 * standing either way, the lead saying whether a read is in flight. Where the lead says so already it is the last
 * itself; else the same lead saying so, beside the same read, which is kept as the last from then on. So the reader,
 * recomputed while nothing moves — a page evaluated again, a poll heard, a window landing — hands the canvas the very
 * lead it holds: a new one each time draws the canvas again for nothing, and where that draw recomputes the reader,
 * again without end (React's update-depth limit, minified error 185).
 *
 * @typeParam R - What the lead was made from
 * @param last - The last lead the reader handed on, and what it was made from
 * @param reading - Whether a read is in flight
 * @returns `last` itself where its lead says `reading` already; else its lead saying it, beside the same read
 * @internal
 */
export function nestedLeadReading<R>(last: { readonly read: R; readonly lead: PlanNestedLead }, reading: boolean): { readonly read: R; readonly lead: PlanNestedLead } {
    return last.lead.reading === reading ? last : { read: last.read, lead: { ...last.lead, reading } };
}

/**
 * The rows' collections, read a cell at a time (see the module docs), in a
 * tracked evaluation: a search that lands reads again. A read in flight
 * leaves the last standing, and says which rows wait on it; one that throws
 * leaves it too, and says why.
 *
 * @param args - What it reads over
 * @returns What it read, and the rows waiting on a read in flight
 */
export function usePlanNestedCells(args: PlanNestedArgs): PlanNestedCells {
    const [reader] = useState(() => new NestedCellsReader());
    const { seam, visible, index, view, range, buckets, resolution, previews, recordKeyOf, isExpandedGroup } = args;
    const from = range?.from.getTime();
    const to = range?.to.getTime();
    const read = useCallback(() => reader.read({
        seam, visible, index, view, buckets, resolution, previews, recordKeyOf, isExpandedGroup,
        range: from === undefined || to === undefined ? undefined : { from: new Date(from), to: new Date(to) },
    }), [reader, seam, visible, index, view, buckets, resolution, previews, recordKeyOf, isExpandedGroup, from, to]);
    const { result } = useTrackedEvaluation(read);
    const last = useRef<{ read: Read; lead: PlanNestedLead } | undefined>(undefined);
    const waited = useRef(NOTHING_WAITING);
    // The failure last said, and the rows' binding its Retry asks again.
    const failed = useRef<{ readonly failure: PlanNestedFailure; readonly source: string } | undefined>(undefined);
    // What each read moved from the one before it (#1438), kept as it is read: a lead answers what moved since any
    // earlier one from these, whichever of them the canvas was handed.
    const [steps] = useState(() => new NestedMovedSteps());
    const source = seam.source;
    const refills = seam.refill.type === "some" || recordKeyOf !== undefined;
    return useMemo((): PlanNestedCells => {
        if (!result.ok) console.error("[Plan] the rows' nested series could not be read:", result.error);
        const pending = result.ok && isWaiting(result.value) ? result.value.waiting : NOTHING_WAITING;
        // The rows waiting kept as they were while they are the same rows, so the canvas washes them once.
        const waiting = pending.size === waited.current.size && [...pending].every((key) => waited.current.has(key)) ? waited.current : pending;
        waited.current = waiting;
        const was = last.current;
        if (!result.ok) {
            // Said once, with Retry, which asks the failed reads of the rows' record again (#1438): the same failure while
            // it fails alike over the same binding, so the canvas is handed nothing new for it. Rows bound to another
            // source failing alike are another failure: its Retry asks that binding's reads again, never the last one's.
            const reason = result.error instanceof Error ? result.error.message : String(result.error);
            const held = failed.current;
            const failure = held !== undefined && stringEqual(held.source, source) && stringEqual(held.failure.reason, reason) ? held.failure
                : { reason, retry: () => { indexedBindingOf(source)?.askAgain(); } };
            failed.current = { failure, source };
            if (was === undefined) return { lead: undefined, waiting, failure };
            last.current = nestedLeadReading(was, false);
            return { lead: last.current.lead, waiting, failure };
        }
        failed.current = undefined;
        // A read in flight after one has landed: the lead that landed, saying so — kept as the last, so every recompute
        // while it is in flight hands on the same object.
        if (isWaiting(result.value)) {
            if (was === undefined) return { lead: undefined, waiting, failure: undefined };
            last.current = nestedLeadReading(was, true);
            return { lead: last.current.lead, waiting, failure: undefined };
        }
        const next = result.value;
        if (was !== undefined && sameRead(was.read, next)) {
            last.current = nestedLeadReading(was, false);
            return { lead: last.current.lead, waiting, failure: undefined };
        }
        // What moved since the read the last lead was made from (#1438): every read that bumps the version is compared with
        // the one before it and the step kept here, so a window made at any earlier lead misses none — though the canvas
        // was handed only some of the leads between.
        const { basis: _basis, ...drawn } = next;
        const stamp = ++nestedStamps;
        // A seam whose series cannot make their rows alone makes every window whole, whatever moved: its steps are kept
        // unknown, and the two reads are not compared a second time for it.
        steps.record(stamp, was?.lead.stamp, was === undefined || !refills ? undefined : nestedMoved(was.read, next));
        const lead: PlanNestedLead = {
            ...drawn, version: (was?.lead.version ?? 0) + 1, reading: false, stamp, since: (from) => steps.since(from, stamp),
        };
        last.current = { read: next, lead };
        return { lead, waiting, failure: undefined };
    }, [result, source, refills, steps]);
}

/** The stamps given to leads so far, by every reader: each lead's is one more. */
let nestedStamps = 0;

/**
 * Test-only probe of each lead the nested series' reader hands the canvas (#1438) — lets "a read in flight after one has
 * landed hands the canvas one lead, however often the page is evaluated again meanwhile" be asserted. `undefined`
 * outside tests.
 */
let leadProbe: ((lead: PlanNestedLead | undefined) => void) | undefined;
/** Install (or clear) the test probe of the leads the nested series' reader hands on. Test use only. */
export function setNestedLeadProbe(fn: ((lead: PlanNestedLead | undefined) => void) | undefined): void {
    leadProbe = fn;
}

/** Props of {@link PlanNestedReader}. */
export interface PlanNestedReaderProps {
    /** The seam. */
    seam: PlanNestedValue;
    /** The canvas's rows the body lays out, in order. */
    visible: readonly PlanRowValue[];
    /** Every row the canvas holds. */
    index: PlanRowIndex;
    /** The shared scale. */
    scale: PlanScale | undefined;
    /** The rows in view, as the canvas reports them at rest. */
    views: PlanNestedViewStore;
    /** The canvas's editing session, when it edits: each drafted row's Save previewed in what is read (#1437). */
    session?: (RecordDraftsSession & Pick<EditSession<unknown>, "subscribe" | "getSnapshot">) | undefined;
    /** Where what it read goes: called only when it moves. */
    onLead: (lead: PlanNestedLead | undefined) => void;
    /** Where the rows waiting on a read in flight go, by their keys: called only when they move, and with none as it unmounts. */
    onWaiting: (rows: ReadonlySet<string>) => void;
    /** Where a read that failed goes, and `undefined` once one lands: called only when it moves, and with none as it unmounts. */
    onFailure: (failure: PlanNestedFailure | undefined) => void;
    /** Where the span of the collections the series read, and the read of what those shown hold in each period, go (#1438): called only when they move. */
    onSpan: (span: PlanNestedSpanRead | typeof SPAN_READING | undefined) => void;
    /** Optional record primary-key resolver (`Plan.series.tree`) for flat-node `nestedSeries` lookups. */
    recordKeyOf?: ((row: PlanRowValue) => string | undefined) | undefined;
    /** Optional predicate (`Plan.series.tree`) returning `true` for expanded group rows whose summary strip is hidden. */
    isExpandedGroup?: ((rowKey: string) => boolean) | undefined;
}

/**
 * The rows' collections, read in a component of its own: each search that
 * lands re-runs it alone, and it hands the canvas what it read, and the rows
 * waiting on a read in flight, only when they move.
 *
 * @param props - What it reads over, and where it goes
 * @returns Nothing: it reads
 */
export function PlanNestedReader({ seam, visible, index, scale, views, session, onLead, onWaiting, onFailure, onSpan, recordKeyOf, isExpandedGroup }: PlanNestedReaderProps): null {
    const view = useSyncExternalStore(views.subscribe, views.get);
    const rawRange = useMemo(() => eventReadRange(scale), [scale]);
    const range = useMemo(
        () => (rawRange !== undefined && rawRange.from.type === "time" && rawRange.to.type === "time"
            ? { from: rawRange.from.value, to: rawRange.to.value } : undefined),
        [rawRange]);
    const buckets = useMemo(() => (scale === undefined || rawRange === undefined ? undefined : bucketsOver(scale, rawRange.from, rawRange.to)), [scale, rawRange]);
    const handle = indexedBindingOf(seam.source)?.handle;
    const previews = useRecordDrafts(session === undefined ? undefined : handle, session);
    const { lead, waiting, failure } = usePlanNestedCells({ seam, visible, index, view, range, buckets, resolution: scale?.resolution, previews, recordKeyOf, isExpandedGroup });
    const reported = useRef<PlanNestedCells>({ lead: undefined, waiting: NOTHING_WAITING, failure: undefined });
    useLayoutEffect(() => {
        const was = reported.current;
        if (was.lead === lead && was.waiting === waiting && was.failure === failure) return;
        reported.current = { lead, waiting, failure };
        if (was.lead !== lead) {
            leadProbe?.(lead);
            onLead(lead);
        }
        if (was.waiting !== waiting) onWaiting(waiting);
        if (was.failure !== failure) onFailure(failure);
    });
    // Gone, no row waits on it, and no read of it has failed.
    useLayoutEffect(() => () => onWaiting(NOTHING_WAITING), [onWaiting]);
    useLayoutEffect(() => () => onFailure(undefined), [onFailure]);
    // The span of what the series shown read, apart: it moves with the series and a commit, never with the view.
    const span = usePlanNestedSpan(seam, index);
    useLayoutEffect(() => { onSpan(span); }, [span, onSpan]);
    return null;
}

// ============================================================================
// The span of what the series read
// ============================================================================

/** The span of the collections a Plan's series read (#1438): `[from, to)`, in ms. */
export type PlanNestedSpan = readonly [number, number];

/**
 * How much the collections a Plan's series shown read hold in each period
 * (#1438), as e3 keeps it in the index's span at the period: what the
 * horizon's bars count. An item is in the count of each period it touches,
 * once — a quarter's count is e3's own, never its months' added up.
 */
export interface PlanNestedTotals {
    /** The period they are counted by. */
    readonly unit: RecordTile;
    /** Each period's count, by its start in ms: a period nothing touches has none. */
    readonly tiles: ReadonlyMap<number, number>;
}

/**
 * The span's read (#1438): the span of what every series reads — the horizon,
 * whichever are shown (#1440) — the periods the horizon's bars may count by,
 * and the read of their counts.
 */
export interface PlanNestedSpanRead {
    /** `[from, to)`, in ms: from the first period any collection of any series touches to the end of the last, by the finest period the index keeps the record's totals at. */
    readonly span: PlanNestedSpan;
    /** The periods the index keeps the record's totals at, finest first: those the horizon's bars may count by. */
    readonly periods: readonly RecordTile[];
    /**
     * How much the collections the series shown read hold in each period, at one of
     * {@link PlanNestedSpanRead.periods} — nothing while none is shown. A tracked read: an evaluation that reads it runs
     * again when it lands. While a read again is in flight — a commit's, another period's — it answers the last read,
     * at the period that was read by, so the bars hold still until the new counts land; {@link SPAN_READING} before the
     * first lands.
     */
    readonly totals: (period: RecordTile) => PlanNestedTotals | typeof SPAN_READING;
}

/** A span whose read is in flight. */
export const SPAN_READING = "reading";

/** An entry of a nested series index's span, as a read of its runs gives it: its tile, and its totals. */
type SpanEntry = { readonly ik: { readonly value: { readonly tile: Date } }; readonly value: option<{ readonly count: bigint }> };

/** A collection's place, printed as its key. */
const placeKey = (place: readonly string[]): string => place.join("\u0001");

/**
 * Where each collection's tiles at a period are in the index's span (#1438):
 * one batch of searches, each an exact match on a collection's place and the
 * period, which lead its key — the collection's tiles at the period follow, in
 * time order.
 *
 * @param binding - The binding the rows are read through
 * @param places - The collections' places, each by its field names from the row down
 * @param period - The period: one the index keeps the record's totals at
 * @returns Each collection's run, in the places' order, one holding no tile empty; {@link SPAN_READING} while the searches are in flight
 */
function spanRuns(binding: IndexedBindingRead, places: readonly (readonly string[])[], period: RecordTile): readonly Range[] | typeof SPAN_READING {
    const lit = literals(binding);
    const level = lit.level(period);
    const found = binding.batches.seekAll(nestedSpanName(binding.nested!.index),
        places.map((place) => variant("fields", { values: [lit.place(place), level], prefix: none })));
    return found.type === "some" ? found.value : SPAN_READING;
}

/** Two runs in the index's order: a read of runs asks them ascending and disjoint. */
const byRow = (a: Range, b: Range): number => (a.row < b.row ? -1 : a.row > b.row ? 1 : 0);

/**
 * The span of some collections, as the index's span keeps it at a period
 * (#1438): from the first period any of them touches across the record's rows
 * to the end of the last — one batch of searches, and one read of each
 * collection's first tile and its last.
 *
 * @param binding - The binding the rows are read through
 * @param places - The collections' places, each by its field names from the row down
 * @param period - The period: the finest the index keeps the record's totals at
 * @returns `[from, to)`, in ms; {@link SPAN_READING} while a read is in flight; undefined where none holds an item
 */
function spanOf(binding: IndexedBindingRead, places: readonly (readonly string[])[], period: RecordTile): PlanNestedSpan | typeof SPAN_READING | undefined {
    if (places.length === 0) return undefined;
    const runs = spanRuns(binding, places, period);
    if (runs === SPAN_READING) return SPAN_READING;
    const ends = runs.filter((run) => run.count > 0n).sort(byRow).flatMap((run): Range[] => {
        const first = { found: true, row: run.row, count: 1n };
        return run.count > 1n ? [first, { found: true, row: run.row + run.count - 1n, count: 1n }] : [first];
    });
    if (ends.length === 0) return undefined;
    const read = binding.batches.runsAll(nestedSpanName(binding.nested!.index), ends);
    if (read.type !== "some") return SPAN_READING;
    let first = Infinity;
    let last = -Infinity;
    for (const entry of read.value as readonly SpanEntry[]) {
        const at = entry.ik.value.tile.getTime();
        first = Math.min(first, at);
        last = Math.max(last, at);
    }
    return [first, tileNext(period, new Date(last)).getTime()];
}

/**
 * A collection's periods' counts, as the index's span keeps them at a period: each period's start, in ms, and the items
 * and values touching it across the rows, in order.
 */
type SpanCounts = readonly (readonly [number, number])[];

/**
 * How much each collection holds in each period, as the index's span keeps it
 * at the period (#1438): one batch of searches, and one read of their entries,
 * each collection's the next of them in the window that read answers.
 *
 * @param binding - The binding the rows are read through
 * @param places - The collections' places, each by its field names from the row down
 * @param period - The period: one the index keeps the record's totals at
 * @returns Each collection holding an item's periods' counts, by its place's key; {@link SPAN_READING} while a read is in flight
 */
function spanCounts(binding: IndexedBindingRead, places: readonly (readonly string[])[], period: RecordTile): ReadonlyMap<string, SpanCounts> | typeof SPAN_READING {
    const byPlace = new Map<string, SpanCounts>();
    if (places.length === 0) return byPlace;
    const runs = spanRuns(binding, places, period);
    if (runs === SPAN_READING) return SPAN_READING;
    const held = runs.map((run, i) => ({ run, key: placeKey(places[i]!) })).filter(({ run }) => run.count > 0n).sort((a, b) => byRow(a.run, b.run));
    if (held.length === 0) return byPlace;
    const read = binding.batches.runsAll(nestedSpanName(binding.nested!.index), held.map(({ run }) => ({ found: true, row: run.row, count: run.count })));
    if (read.type !== "some") return SPAN_READING;
    const entries = read.value as readonly SpanEntry[];
    let at = 0;
    for (const { run, key } of held) {
        const n = Number(run.count);
        byPlace.set(key, entries.slice(at, at + n).map((entry) => [entry.ik.value.tile.getTime(), entry.value.type === "some" ? Number(entry.value.value.count) : 0] as const));
        at += n;
    }
    return byPlace;
}

/** Whether two reads of a span say the same: its ends, the periods its bars may count by, and the read of their counts. */
function sameSpanRead(a: PlanNestedSpanRead, b: PlanNestedSpanRead): boolean {
    return a.span[0] === b.span[0] && a.span[1] === b.span[1] && a.totals === b.totals
        && a.periods.length === b.periods.length && a.periods.every((period, i) => period === b.periods[i]);
}

/**
 * The span of what every series the canvas lays out reads — the horizon,
 * whichever are shown — and the read of what the series shown hold in each
 * period (#1438, #1440), read again at each revision. The span is read by the
 * finest period the index keeps the record's totals at, each collection's
 * first tile and its last; the counts by the period the horizon draws its bars
 * by, every series' collections together, so switching a series asks nothing:
 * its collections leave the bars, and with none shown the strip still spans
 * what they hold, its bars empty, where it once fell back to the window alone
 * and moved with every drag. While a read again is in flight it is the last
 * read, so the horizon and its bars hold still until the new one lands.
 *
 * The series shown are those the rows held are of; over lean rows whose series
 * make their rows a level at a time (the seam's `lazy`, #1847), whose rows
 * beneath a folded row are not made, those the seam says the canvas shows
 * (`lazy.series`, a tracked read of what the viewer hides), so a series whose
 * rows all stand beneath folded rows is counted still.
 *
 * @param seam - The root's seam
 * @param index - Every row the canvas holds: its rows' series are the ones shown, where the seam does not say them
 * @returns The span's read; {@link SPAN_READING} while the first read is in flight; undefined where no collection holds
 *   an item, or the index keeps the record's totals at no period
 */
export function usePlanNestedSpan(seam: PlanNestedValue, index: PlanRowIndex): PlanNestedSpanRead | typeof SPAN_READING | undefined {
    // Every place a series reads: one read for them all, whichever series are shown.
    const places = useMemo(() => {
        const out = new Map<string, readonly string[]>();
        for (const use of seam.uses) out.set(placeKey(use.place), use.place);
        return [...out.values()];
    }, [seam]);
    // The series the canvas shows, as the seam says them where it makes its rows a level at a time (#1847).
    const lazy = seam.lazy.type === "some" ? seam.lazy.value : undefined;
    const readShown = useCallback(() => (lazy === undefined ? undefined : [...lazy.series()]), [lazy]);
    const { result: shownRead } = useTrackedEvaluation(readShown);
    // The places the shown series read, printed as their key: what the bars count.
    const shownKey = useMemo(() => {
        const series = new Set<string>();
        if (shownRead.ok && shownRead.value !== undefined) for (const key of shownRead.value) series.add(key);
        else for (const row of index.byKey.values()) if (row.id.type === "entry") series.add(row.id.value.series);
        // In the uses' own order, which a seam keeps: the same places print the same key.
        const keys: string[] = [];
        for (const use of seam.uses) {
            const key = placeKey(use.place);
            if (series.has(use.series) && !keys.includes(key)) keys.push(key);
        }
        return keys.join("\u0002");
    }, [seam, index, shownRead]);
    const shown = useMemo(() => new Set(shownKey === "" ? [] : shownKey.split("\u0002")), [shownKey]);
    // The periods the index keeps the record's totals at, finest first: the span is read by the finest.
    const periods = useMemo(() => {
        const kept = new Set(seam.totals.map((period) => period.type as RecordTile));
        return TILES.filter((tile) => kept.has(tile));
    }, [seam]);
    const finest = periods[0];
    const read = useCallback(() => {
        const binding = indexedBindingOf(seam.source);
        return binding?.nested === undefined || finest === undefined ? undefined : spanOf(binding, places, finest);
    }, [seam.source, places, finest]);
    const { result } = useTrackedEvaluation(read);
    // What the series shown hold in each period, as the horizon asks it: the last read stands while one again is in flight.
    const counted = useRef<PlanNestedTotals | undefined>(undefined);
    const totals = useCallback((period: RecordTile): PlanNestedTotals | typeof SPAN_READING => {
        const binding = indexedBindingOf(seam.source);
        // No binding to read through holds nothing to count, as it holds no span.
        const byPlace = binding?.nested === undefined ? new Map<string, SpanCounts>() : spanCounts(binding, places, period);
        if (byPlace === SPAN_READING) return counted.current ?? SPAN_READING;
        const tiles = new Map<number, number>();
        for (const [key, counts] of byPlace) {
            if (!shown.has(key)) continue;
            for (const [at, n] of counts) tiles.set(at, (tiles.get(at) ?? 0) + n);
        }
        counted.current = { unit: period, tiles };
        return counted.current;
    }, [seam.source, places, shown]);
    const last = useRef<PlanNestedSpanRead | typeof SPAN_READING | undefined>(SPAN_READING);
    return useMemo(() => {
        if (!result.ok) {
            console.error("[Plan] the span of the rows' nested series could not be read:", result.error);
            return undefined;
        }
        const span = result.value;
        const next = span === SPAN_READING || span === undefined ? span : { span, periods, totals };
        const was = last.current;
        // Read again, the last read holds until the new one lands; the same read as the last is the last, so a reader of
        // it draws once.
        if (next === SPAN_READING && was !== SPAN_READING && was !== undefined) return was;
        if (next !== SPAN_READING && next !== undefined && was !== SPAN_READING && was !== undefined && sameSpanRead(was, next)) return was;
        last.current = next;
        return next;
    }, [result, periods, totals]);
}

// ============================================================================
// Rows read whole
// ============================================================================

/**
 * Rows read whole by their keys (#1438): what a gesture drafts — a row read
 * whole once, on its first change — and what a Save is confirmed by.
 */
export interface PlanWholeRows {
    /**
     * A row whole, encoded as the record holds it, by its id, at the record's
     * revision: `some(some(bytes))`, `some(none)` for a key the record holds no
     * row under, `none` while it is read — asked with every row asked and not
     * yet read, in one request. A tracked read: an evaluation that reads it
     * runs again when it lands.
     */
    read(id: string): option<option<Uint8Array>>;
    /**
     * Several rows whole, each as {@link PlanWholeRows.read} answers it, every
     * one not yet read asked in one request: `none` while any of them is read.
     * A tracked read.
     */
    readAll(ids: readonly string[]): option<ReadonlyMap<string, option<Uint8Array>>>;
}

const encodersOf = new WeakMap<object, (row: unknown) => Uint8Array>();

/** The rows a binding reads whole by key, kept at the record's revision. */
class WholeRows implements PlanWholeRows {
    private held: { revision: string; rows: Map<string, option<Uint8Array>>; asking: Set<string> } | undefined;

    constructor(private readonly source: string) {}

    read(id: string): option<option<Uint8Array>> {
        const all = this.readAll([id]);
        return all.type === "some" ? some(all.value.get(id)!) : none;
    }

    readAll(ids: readonly string[]): option<ReadonlyMap<string, option<Uint8Array>>> {
        const binding = indexedBindingOf(this.source);
        if (binding === undefined) return none;
        const revision = binding.handle.revision();
        if (revision.type !== "some") return none;
        if (this.held === undefined || !stringEqual(this.held.revision, revision.value)) {
            this.held = { revision: revision.value, rows: new Map(), asking: new Set() };
        }
        const held = this.held;
        // Every row asked and not yet read is asked again with these, in one request.
        for (const id of ids) if (!held.rows.has(id)) held.asking.add(id);
        if (held.asking.size > 0) {
            const asking = [...held.asking];
            const read = binding.batches.rowsAll(asking.map((asked) => keyOf(binding, asked)));
            if (read.type !== "some") return none;
            let encode = encodersOf.get(binding.row);
            if (encode === undefined) { encode = encodeBeast2For(binding.row) as (row: unknown) => Uint8Array; encodersOf.set(binding.row, encode); }
            asking.forEach((asked, i) => {
                const row = read.value[i]!;
                held.rows.set(asked, row.type === "some" ? some(encode(row.value)) : none);
                held.asking.delete(asked);
            });
        }
        return some(new Map(ids.map((id) => [id, held.rows.get(id)!])));
    }
}

/** A row's key from its id: a String key as it is, any other read back from its `.east` text. */
function keyOf(binding: IndexedBindingRead, id: string): unknown {
    const key = keyReaderOf(binding.key)(id);
    if (key === undefined) throw new Error(`The row id '${id}' is no key of the record's`);
    return key;
}

/**
 * The rows a Plan over paged rows beside their nested series index reads
 * whole (#1438): what its editing session drafts from.
 *
 * @param seam - The root's seam; `undefined` for a root reading no nested series index
 * @returns The rows read whole; `undefined` without a seam
 */
export function usePlanWholeRows(seam: PlanNestedValue | undefined): PlanWholeRows | undefined {
    const source = seam?.source;
    return useMemo(() => (source === undefined ? undefined : new WholeRows(source)), [source]);
}

// ============================================================================
// The windows drawn with what was read
// ============================================================================

/** No drafted rows. */
const NOTHING_DRAFTED = { drafts: new Map<string, Uint8Array>(), version: 0 };
/** No rows read whole for their links. */
const NO_ROWS_WHOLE: ReadonlyMap<string, Uint8Array> = new Map();

/**
 * How many windows the wrapper keeps beside those its reader says it holds (`retain`, #1712), each with what it was made
 * under: the one asked longest ago is let go first. As many as the layer over it keeps beside them (`kept.ts`).
 */
export const NESTED_WINDOWS_KEPT = 8;

/** No window held: before a reader has said which it holds. */
const NONE_HELD: ReadonlySet<string> = new Set();

/** Whether two seams draw the same windows: what they read, and their functions by their IR and what they capture (#1865). */
const seamEquivalent = equivalentFor(PlanNestedType);

/** The seam the windows are drawn with, and how many seams have stood in its place before it. */
interface DrawnSeam {
    readonly seam: PlanNestedValue | undefined;
    readonly count: number;
}

/**
 * The seam the windows are drawn with (#1865): the latest root's, never its data-stable twin's, which holds while the
 * roots compare equal — and two roots that differ only inside a function compare equal, so a series' `match` over a
 * value the page's block read drew with the first payload's function however that value moved. The very seam held is
 * kept while the latest is equivalent to it — a page evaluated again over the same values hands a seam decoded anew,
 * the same by East's equivalence — so every window made stands; a seam whose functions differ is the next, its count
 * one more, and each window is made again with it. The seam held is the one the last render committed drew with, set
 * as that render commits: a render React throws away moves nothing, so the next is never compared with a seam no window
 * was drawn with.
 *
 * @param seam - The latest root's seam; `undefined` for a root reading no nested series index
 * @returns The seam held, and its count
 */
function useDrawnSeam(seam: PlanNestedValue | undefined): DrawnSeam {
    const committed = useRef<DrawnSeam>({ seam, count: 0 });
    const drawn = useMemo(() => {
        const was = committed.current;
        if (Object.is(was.seam, seam) || (was.seam !== undefined && seam !== undefined && seamEquivalent(was.seam, seam))) return was;
        return { seam, count: was.count + 1 };
    }, [seam]);
    useLayoutEffect(() => { committed.current = drawn; }, [drawn]);
    return drawn;
}

const printInteger = printFor(IntegerType);
/** Whether two of a source's texts are one: none being none. */
const sameText = (a: string | undefined, b: string | undefined): boolean => (a === undefined || b === undefined ? a === b : stringEqual(a, b));

/** The paged source under the nested series' wrapper. */
type NestedSource = PlanPagedSourceValue;

/**
 * What a window was made under (#1438): everything its rows are made from but the cells, the shading and the folds —
 * the seam, the source under the wrapper, its revision and narrowing, the drafted rows and the rows read whole, which
 * series the viewer shows, as the store holds it when the window is asked, and whether its rows were made under the
 * page's folds (#1847).
 */
interface NestedUnder {
    readonly seam: PlanNestedValue;
    readonly src: NestedSource | undefined;
    readonly revision: string | undefined;
    readonly query: string | undefined;
    readonly version: number;
    readonly rows: object;
    readonly whole: string;
    readonly picked: number;
    readonly lazy: boolean;
}

/** Whether a window made under one may be patched under another: the same in all of it, the source deriving the same rows. */
function sameUnder(a: NestedUnder, b: NestedUnder): boolean {
    const sources = a.src === undefined || b.src === undefined ? a.src === b.src : Object.is(a.src, b.src) || pagedSourceEquivalent(a.src, b.src);
    return Object.is(a.seam, b.seam) && sources && sameText(a.revision, b.revision) && sameText(a.query, b.query) && a.version === b.version
        && Object.is(a.rows, b.rows) && stringEqual(a.whole, b.whole) && a.picked === b.picked && a.lazy === b.lazy;
}

/** A window the wrapper made, what it was made under, the stamp of the read it was made at, and its rows' index once made. */
interface NestedKept {
    readonly under: NestedUnder;
    readonly stamp: number;
    readonly blocks: readonly PlanWireBlock[];
    /** Its offset, as East prints it: what the reader names a window it holds by. */
    readonly offset: string;
    index: PlanNestedWindowIndex | undefined;
    /**
     * The folds its rows were made under, where the seam's `lazy` made them (#1847); `undefined` where its `rows` did. Of a
     * window Expand all has yet to open, the folds its entries not opened were made under.
     */
    readonly folds: PlanFolds | undefined;
    /** The entries it holds, by their keys — the first key of each row's path — once asked. */
    entries: ReadonlySet<string> | undefined;
    /**
     * Of a window Expand all has yet to open (#1847): the entries it opened, their rows made under the folds then and
     * grafted in, and those folds; `undefined` for none.
     */
    readonly open: { readonly entries: ReadonlySet<string>; readonly folds: PlanFolds } | undefined;
    /** Of a window Expand all has yet to open (#1847): the rows of entries made ahead, not handed on, by their entries —
     *  the entries made together sharing one making. */
    readonly ahead: ReadonlyMap<string, NestedAhead>;
}

/** Some entries' rows made ahead of a window Expand all opens (#1847), together: kept beside the window, handed on by nothing. */
interface NestedAhead {
    /** The window's blocks, in its layout, holding those entries' rows alone. */
    readonly blocks: readonly PlanWireBlock[];
    /** The entries, by their keys. */
    readonly entries: ReadonlySet<string>;
    /** The folds they were made under. */
    readonly folds: PlanFolds;
    /** The stamp of the read they were made at. */
    readonly stamp: number;
}

/** No rows made ahead. */
const NOTHING_AHEAD: ReadonlyMap<string, NestedAhead> = new Map();

/** How the wrapper made a window: whole — through the seam's `rows`, or its `lazy` under the folds — kept as it was, some
 *  of its rows made again, the rows of the entries a fold moved made again under it, or — none made again — those
 *  entries' rows cut to it from the rows held (#1847). */
export type PlanNestedPagedHow = "whole" | "kept" | "refilled" | "grafted" | "cut";

/** The folds a window's rows are made under, as the seam's `lazy` takes them (#1847). */
export type PlanNestedFoldsValue = ValueTypeOf<PlanFoldsType>;

/** A window the wrapper handed on, and what it was made from: what a test holds equal to a whole build of the same. */
export interface PlanNestedPaged {
    readonly offset: bigint;
    readonly limit: bigint;
    readonly how: PlanNestedPagedHow;
    /** How many rows the seam made for it. */
    readonly built: number;
    readonly blocks: readonly PlanWireBlock[];
    readonly seam: PlanNestedValue;
    readonly lead: PlanNestedLead;
    readonly rows: ReadonlyMap<string, Uint8Array>;
    /** The entries whose rows a fold moved made again under it, by their keys, where it did (#1847): none else. */
    readonly grafted: readonly string[];
    /** Of {@link PlanNestedPaged.grafted}, those whose rows the walk made for it now, by their keys (#1847): the rest were
     *  made ahead and taken. */
    readonly made: readonly string[];
    /** The entries whose rows a fold moved cut to it from the rows held, none made again, by their keys (#1847): none else. */
    readonly cut: readonly string[];
    /** The folds its rows were made under, as the seam's `lazy` takes them (#1847) — of a window still waiting, the rows of
     *  every entry not opened; `undefined` where the seam's `rows` made every row. */
    readonly folds: PlanNestedFoldsValue | undefined;
    /**
     * Whether it waits for Expand all to open it (#1847): handed on mixed — the window as the seam's `lazy` makes it under
     * `folds`, the rows of each entry `opened` names put where theirs stood, as it makes them under `now`.
     */
    readonly waiting: boolean;
    /** Of a window still waiting, the entries opened, by their keys, in the window's order; none for any other. */
    readonly opened: readonly string[];
    /** The page's folds now, as the seam's `lazy` takes them: what a waiting window's entries opened were made under. */
    readonly now: PlanNestedFoldsValue | undefined;
}

/** Some entries' rows the nested series' wrapper made ahead of a window Expand all opens (#1847), together, handing nothing on. */
export interface PlanNestedAhead {
    readonly offset: bigint;
    readonly limit: bigint;
    /** The entries, by their keys, in the order they were asked for. */
    readonly entries: readonly string[];
    /** How many rows the seam made for them. */
    readonly built: number;
}

/**
 * Test-only probe of each slice the nested series' wrapper makes ahead (#1847) — lets "a slice made ahead hands nothing
 * on, and makes about as many rows as asked" be asserted. `undefined` outside tests.
 */
let aheadProbe: ((ahead: PlanNestedAhead) => void) | undefined;
/** Install (or clear) the test probe of the slices the nested series' wrapper makes ahead. Test use only. */
export function setNestedAheadProbe(fn: ((ahead: PlanNestedAhead) => void) | undefined): void {
    aheadProbe = fn;
}

/**
 * Test-only probe of each window the nested series' wrapper hands on — lets "every window equals a whole build of the
 * same, and a fold makes only the rows at the paths it moved" be asserted. `undefined` outside tests.
 */
let pagedProbe: ((paged: PlanNestedPaged) => void) | undefined;
/** Install (or clear) the test probe of the windows the nested series' wrapper hands on. Test use only. */
export function setNestedPagedProbe(fn: ((paged: PlanNestedPaged) => void) | undefined): void {
    pagedProbe = fn;
}

/**
 * Test-only: every window made whole through the seam's `rows`, whatever the seam offers (#1847) — the twin a Plan's
 * windows made under the folds are held to. `false` outside tests.
 */
let everyRow = false;
/** Make every window of lean rows through the seam's `rows`, or under the folds again (#1847). Test use only. */
export function setNestedEveryRow(on: boolean): void {
    everyRow = on;
}

/** Expand all, left standing (#1847): a number of levels past any depth a Plan's rows nest to, every one open. */
export const NESTED_EVERY_LEVEL = 2n ** 32n;
/** No entry named: a window under the folds made whole. */
const NO_ENTRIES: readonly string[] = [];
/** Every entry of a window: the seam's `lazy` asked for the whole of it. */
const EVERY_ENTRY = new SortedSet<string>([], compareString);
const rowIdEqual = equalFor(Plan.Types.RowId);

/**
 * The folds as the seam's `lazy` takes them (#1847): each row the viewer toggled by its key, what Collapse all, Expand
 * all or a number of open levels left standing as the levels it opens — none for Collapse all, {@link NESTED_EVERY_LEVEL}
 * for Expand all, the number itself for a number — and the paths the walk steps beneath, by their texts.
 *
 * Made once a folds object: the controller hands the same object while they are the same.
 *
 * @param folds - The folds, as the controller holds them
 * @returns Their value
 */
function foldsValueOf(folds: PlanFolds): PlanNestedFoldsValue {
    let value = foldsValues.get(folds);
    if (value === undefined) {
        value = {
            toggled: new SortedMap([...folds.overrides], compareString),
            standing: folds.standing === undefined ? none
                : some(folds.standing === true ? 0n : folds.standing === false ? NESTED_EVERY_LEVEL : BigInt(folds.standing)),
            through: new SortedSet([...folds.through.keys()], compareString),
        } as PlanNestedFoldsValue;
        foldsValues.set(folds, value);
    }
    return value;
}

/** Each folds' value, as the seam's `lazy` takes them, by the folds. */
const foldsValues = new WeakMap<PlanFolds, PlanNestedFoldsValue>();

/** The series beneath the top, as the seam says how the walk makes each (`lazy.levels`, #1847): what the cut reads. */
type PlanNestedLevels = readonly ReadonlyMap<string, ValueTypeOf<typeof PlanNestedLevelType>>[];

/** An entry's rows in a window's layout (#1847): each block's rows of it, in their order — none in a block holding none of it. */
type EntryRows = readonly (readonly PlanWireRow[])[];

/** An entry's rows cut to new folds (#1847): each block's rows the walk makes under them, the very rows held. */
interface EntryCut {
    readonly rows: EntryRows;
}

/** Each entry's rows in some blocks, by its key, by the blocks: worked out once a blocks array. */
const entryRowsKept = new WeakMap<readonly PlanWireBlock[], ReadonlyMap<string, EntryRows>>();

/**
 * Each entry's rows in some blocks, by its key (#1847): what an entry's rows are cut from.
 *
 * @param blocks - The blocks
 * @returns Each entry's rows, block by block
 */
function rowsByEntry(blocks: readonly PlanWireBlock[]): ReadonlyMap<string, EntryRows> {
    let byEntry = entryRowsKept.get(blocks);
    if (byEntry === undefined) {
        const out = new Map<string, PlanWireRow[][]>();
        blocks.forEach((block, b) => {
            for (const row of block.rows) {
                const entry = entryOfRow(row);
                if (entry === undefined) continue;
                let rows = out.get(entry);
                if (rows === undefined) {
                    rows = blocks.map(() => []);
                    out.set(entry, rows);
                }
                rows[b]!.push(row);
            }
        });
        byEntry = out;
        entryRowsKept.set(blocks, byEntry);
    }
    return byEntry;
}

/**
 * An entry's rows cut to new folds (#1847): in each block, the rows the walk makes under them of those it made under the
 * old, by the walk's own rule (e3-ui's `planNestedCut`) — or none, where in any block the walk is to make the entry.
 *
 * @param rows - The entry's rows, block by block, as the walk made them under `was`
 * @param levels - The series beneath the top, as the seam says how the walk makes each
 * @param was - The folds they were made under
 * @param now - The new folds
 * @returns The rows cut; `undefined` where the walk makes the entry
 */
function cutEntry(
    rows: EntryRows,
    levels: PlanNestedLevels,
    was: PlanNestedFoldsValue,
    now: PlanNestedFoldsValue,
    fixedHeaders?: readonly PlanWireRow[],
): EntryCut | undefined {
    const out: (readonly PlanWireRow[])[] = [];
    for (const block of rows) {
        if (block.length === 0) {
            out.push(block);
            continue;
        }
        const cut = planNestedCut(block, levels, was, now, fixedHeaders);
        if (cut.type === "make") return undefined;
        out.push(cut.rows);
    }
    return { rows: out };
}

/** Whether two folds make the same rows of the rows held: the same toggles, the same left standing, the same paths
 *  stepped through — all the cut reads of them. */
function sameFolding(a: PlanFolds, b: PlanFolds): boolean {
    return a === b || (a.overrides === b.overrides && a.standing === b.standing
        && (a.through === b.through || (a.through.size === b.through.size && [...a.through.keys()].every((text) => b.through.has(text)))));
}

/**
 * The entries' rows cut so far, by the rows they were cut from, then by the entry: each with the folds it was cut
 * between — asked again between the same, the same answer, worked out once (#1847).
 */
const cutsKept = new WeakMap<readonly PlanWireBlock[], Map<string, { readonly was: PlanFolds; readonly now: PlanFolds; readonly cut: EntryCut | undefined }>>();

/**
 * An entry's rows in some blocks, made under one set of folds, cut to another (#1847, {@link cutEntry}): worked out once
 * while the blocks are the same and the folds make the same rows of them ({@link sameFolding}).
 *
 * @param blocks - The blocks: a window's, or rows made ahead of it
 * @param entry - The entry, by its key
 * @param was - The folds its rows there were made under
 * @param now - The folds they are cut to
 * @param levels - The series beneath the top, as the seam says how the walk makes each: asked only where a cut is worked out
 * @returns The rows cut; `undefined` where the walk makes the entry, or the blocks hold none of it
 */
function entryCutOf(blocks: readonly PlanWireBlock[], entry: string, was: PlanFolds, now: PlanFolds, levels: () => PlanNestedLevels): EntryCut | undefined {
    let byEntry = cutsKept.get(blocks);
    if (byEntry === undefined) {
        byEntry = new Map();
        cutsKept.set(blocks, byEntry);
    }
    const held = byEntry.get(entry);
    if (held !== undefined && sameFolding(held.was, was) && sameFolding(held.now, now)) return held.cut;
    const rows = rowsByEntry(blocks).get(entry);
    const fixedHeaders = rows === undefined ? undefined : blocks.filter((b) => b.fixed).flatMap((b) => b.rows);
    const cut = rows === undefined ? undefined
        : cutEntry(rows, levels(), foldsValueOf(was), foldsValueOf(now), fixedHeaders !== undefined && fixedHeaders.length > 0 ? fixedHeaders : undefined);
    byEntry.set(entry, { was, now, cut });
    return cut;
}

/**
 * An entry's rows made ahead under other folds, cut to the folds now (#1847): where they are in the window's layout and
 * every step of the cells since they were made is kept, as a piece that holds must be ({@link aheadHolds}).
 *
 * @param piece - The rows made ahead
 * @param entry - Their entry, by its key
 * @param folds - The folds now
 * @param lead - The lead now
 * @param blocks - How many blocks the window holds
 * @param levels - The series beneath the top, as the seam says how the walk makes each
 * @returns The rows cut; `undefined` where the walk makes the entry, or they may not be taken
 */
function aheadCut(piece: NestedAhead, entry: string, folds: PlanFolds, lead: PlanNestedLead, blocks: number, levels: () => PlanNestedLevels): EntryCut | undefined {
    return piece.blocks.length === blocks && lead.since(piece.stamp) !== undefined ? entryCutOf(piece.blocks, entry, piece.folds, folds, levels) : undefined;
}

/**
 * A window's blocks with some entries' rows cut (#1847): of each, the rows the cut keeps standing where they stood, the
 * rest gone; every other row as it was — a block a new object only where a row of it went, and the very array where
 * none did.
 *
 * @param blocks - The window's blocks
 * @param cuts - Each entry cut: its rows held, block by block, and those the cut keeps
 * @returns The blocks
 */
function cutBlocks(blocks: readonly PlanWireBlock[], cuts: Iterable<{ readonly held: EntryRows; readonly kept: EntryRows }>): readonly PlanWireBlock[] {
    const gone = new Set<PlanWireRow>();
    for (const { held, kept } of cuts) {
        held.forEach((rows, b) => {
            const keep = kept[b]!;
            if (keep.length === rows.length) return;
            const stays = new Set(keep);
            for (const row of rows) if (!stays.has(row)) gone.add(row);
        });
    }
    if (gone.size === 0) return blocks;
    return blocks.map((block) => (block.rows.some((row) => gone.has(row)) ? { ...block, rows: block.rows.filter((row) => !gone.has(row)) } : block));
}

/** How many rows some blocks hold. */
const rowsIn = (blocks: readonly PlanWireBlock[]): number => blocks.reduce((n, block) => n + block.rows.length, 0);

/**
 * The entries of a window made under the folds whose rows the folds moved (#1847): of each row toggled, folded or
 * opened since — a toggle added, removed or changed — that the window holds, the entry it stands in; and of each path
 * the walk steps beneath, or stepped beneath, the entry it stands in where the window holds it. A toggle naming no row
 * of the window moves nothing here. So of any rows made under the folds: a window's, or an entry's made ahead.
 *
 * @param blocks - The rows, as they were made under `was`
 * @param entries - Their entries, by their keys: only these are named
 * @param was - The folds they were made under
 * @param now - The folds now
 * @returns The entries, by their keys
 */
function foldedEntries(blocks: readonly PlanWireBlock[], entries: ReadonlySet<string>, was: PlanFolds, now: PlanFolds): ReadonlySet<string> {
    const out = new Set<string>();
    if (!Object.is(was.overrides, now.overrides)) {
        for (const key of new Set([...was.overrides.keys(), ...now.overrides.keys()])) {
            if (was.overrides.get(key) === now.overrides.get(key)) continue;
            const id = rowIdOfKey(key);
            if (id === undefined) continue;
            if (id.value.path.length > 0) {
                const entry = id.value.path[0]!;
                if (out.has(entry) || !entries.has(entry)) continue;
                if (blocks.some((block) => block.rows.some((row) => rowIdEqual(row.id, id)))) out.add(entry);
            } else if (id.type === "section") {
                const fixedRows = blocks.filter((b) => b.fixed).flatMap((b) => b.rows);
                if (!fixedRows.some((row) => rowIdEqual(row.id, id))) continue;
                const affected: PlanWireRow["id"][] = [id];
                let grew = true;
                while (grew) {
                    grew = false;
                    for (const row of fixedRows) {
                        if (row.parent.type !== "some") continue;
                        const parentId = row.parent.value;
                        if (affected.some((a) => rowIdEqual(a, parentId))
                            && !affected.some((a) => rowIdEqual(a, row.id))) {
                            affected.push(row.id);
                            grew = true;
                        }
                    }
                }
                for (const block of blocks) {
                    if (block.fixed) continue;
                    for (const row of block.rows) {
                        if (row.parent.type !== "some") continue;
                        const parentId = row.parent.value;
                        if (affected.some((a) => rowIdEqual(a, parentId))) {
                            const entry = entryOfRow(row);
                            if (entry !== undefined && entries.has(entry)) out.add(entry);
                        }
                    }
                }
            }
        }
    }
    for (const [from, to] of [[was.through, now.through], [now.through, was.through]] as const) {
        for (const [text, path] of from) if (!to.has(text) && path[0] !== undefined && entries.has(path[0])) out.add(path[0]);
    }
    return out;
}

/**
 * Of some entries whose rows were made under one set of folds, those whose rows the folds now make otherwise (#1847):
 * every one where what Collapse all or Expand all left standing moved, else those a fold moved ({@link foldedEntries}).
 *
 * @param blocks - The rows, as they were made under `was`
 * @param entries - Their entries, by their keys
 * @param was - The folds they were made under
 * @param now - The folds now
 * @returns The entries, by their keys
 */
function staleEntries(blocks: readonly PlanWireBlock[], entries: ReadonlySet<string>, was: PlanFolds, now: PlanFolds): ReadonlySet<string> {
    if (was === now || entries.size === 0) return NONE_HELD;
    if (was.standing !== now.standing) return entries;
    return foldedEntries(blocks, entries, was, now);
}

/** The entries a window holds, by their keys — the first key of each row's path — in its order, worked out once a window. */
function entriesHeld(kept: NestedKept): ReadonlySet<string> {
    return kept.entries ??= new Set(kept.blocks.flatMap((block) => (block.fixed ? [] : block.rows.flatMap((row) => {
        const entry = entryOfRow(row);
        return entry !== undefined ? [entry] : [];
    }))));
}

/**
 * Whether an entry's rows made ahead are still what the seam makes of it now (#1847): made under what Collapse all or
 * Expand all left standing now, no fold of a row of it moved since, in the window's layout — and every step of the
 * cells since they were made kept, so what moved since is made again over them with the window's own.
 *
 * @param piece - The rows made ahead
 * @param entry - Their entry, by its key
 * @param folds - The folds now
 * @param lead - The lead now
 * @param blocks - How many blocks the window holds
 * @returns Whether they may be taken as they are
 */
function aheadHolds(piece: NestedAhead, entry: string, folds: PlanFolds, lead: PlanNestedLead, blocks: number): boolean {
    return piece.blocks.length === blocks && lead.since(piece.stamp) !== undefined
        && staleEntries(piece.blocks, new Set([entry]), piece.folds, folds).size === 0;
}

/**
 * About how many rows an entry makes, by what the entries made ahead of a window made (#1847): what a slice made ahead
 * asks for as many entries of as come to the rows it is to make.
 *
 * @param ahead - The rows made ahead, by their entries
 * @returns The rows an entry made, on average; `undefined` where none was made ahead
 */
function rowsAnEntry(ahead: ReadonlyMap<string, NestedAhead>): number | undefined {
    let rows = 0;
    let entries = 0;
    for (const piece of new Set(ahead.values())) {
        rows += piece.blocks.reduce((n, block) => n + (block.fixed ? 0 : block.rows.length), 0);
        entries += piece.entries.size;
    }
    return entries === 0 ? undefined : rows / entries;
}

/**
 * The rows made ahead that a graft takes (#1847): each making once, as it was made where every entry of it is taken,
 * else holding the rows of those taken alone — and the makings as made, which the graft says it took rows from.
 *
 * @param pieces - What is taken, by the entries taken
 * @returns The rows, a window's blocks a making; and the makings
 */
function takenAhead(pieces: ReadonlyMap<string, NestedAhead>): { readonly parts: readonly (readonly PlanWireBlock[])[]; readonly made: readonly (readonly PlanWireBlock[])[] } {
    const parts: (readonly PlanWireBlock[])[] = [];
    const made: (readonly PlanWireBlock[])[] = [];
    for (const piece of new Set(pieces.values())) {
        made.push(piece.blocks);
        const whole = [...piece.entries].every((entry) => Object.is(pieces.get(entry), piece));
        parts.push(whole ? piece.blocks : piece.blocks.map((block) => ({
            ...block,
            rows: block.rows.filter((row) => {
                const entry = entryOfRow(row);
                return entry !== undefined && Object.is(pieces.get(entry), piece);
            }),
        })));
    }
    return { parts, made };
}

/**
 * The rows of entries made apart as one (#1847): each block's rows of each in turn, every one in the window's layout —
 * what {@link nestedGrafted} puts where each entry's rows stood, by their entry.
 *
 * @param layout - The window's blocks
 * @param made - Each making's blocks, as many as the window's
 * @returns The blocks
 */
function mergedBlocks(layout: readonly PlanWireBlock[], made: readonly (readonly PlanWireBlock[])[]): readonly PlanWireBlock[] {
    if (made.length === 1) return made[0]!;
    return layout.map((block, b) => ({ ...block, rows: made.flatMap((blocks) => blocks[b]!.rows) }));
}

/**
 * The root with its paged rows drawn through the seam (#1438): ONE wrapper per
 * source, as the event kinds' is (`wrapped-source.ts`), each window its lean rows filled with the
 * cells read and the series run over them, the shading in place — its
 * revision naming the reader's version beside the source's own, so the driver
 * reads its windows again when what was read moves, the rows it holds
 * standing in. A window carries no entries (`CarriedWindowType`): its rows are
 * lean, and a gesture drafts from the row read whole by its key
 * ({@link usePlanWholeRows}).
 *
 * Where every series can make its rows alone (the seam's `refill`), the
 * wrapper keeps each window it made — those its reader says it holds
 * (`retain`, #1712), however many, since the paging driver reads every one of
 * them again at each new revision, and {@link NESTED_WINDOWS_KEPT} beside them —
 * with what it was made under and the read it was made at; asked for it again
 * under the same, it takes what moved since from the lead (`since`: every step
 * the reader kept between the two, whichever leads the canvas was handed) and
 * makes only the rows at the paths that moved, patched in by id
 * (`nested-refill.ts`): a window nothing moved in is the same blocks, and a
 * window patched is new blocks only where a row of theirs was made again, every
 * other row the object it was — said to the event kinds' join
 * (`noteRefilled`), which joins again only those rows. Made under something
 * else, a step not kept or not known, a row the refill cannot name, or a refill
 * that makes other rows than asked, the window is made whole.
 *
 * The seam each window is drawn with is the latest root's, held while it is the same by East's equivalence
 * ({@link useDrawnSeam}, #1865): a series' function that moved — a `match` over a value the page's block read — makes
 * each window again, and a page evaluated again over the same values makes none.
 *
 * Over lean rows whose series make their rows a level at a time (the seam's
 * `lazy`, #1847), and while the canvas draws its wide layout, a window holds
 * the rows that show and the rows directly beneath them, made under the page's
 * folds as the controller holds them ({@link PlanFolds}, read as the window is
 * asked: a fold moved in an action's batch is seen by the windows that batch
 * reads again), each window kept with the folds it was made under, and the
 * folds' version named in the revision. Asked again under the same of
 * everything else, each entry the folds moved — a row toggled that it holds, a
 * path the walk steps beneath, or what Collapse all, Expand all or a number of
 * open levels left standing anew — stands under them now. Where the rows it
 * holds of the entry hold every row the walk makes under them, they are cut
 * to them by the walk's own rule (e3-ui's `planNestedCut`, over what the seam
 * says of each series, `lazy.levels`): the very rows, in their order, the rest
 * gone, none made — so a level folded or Collapse all over rows held makes no
 * row. Else the entry's rows are made again alone, put where theirs stood
 * ({@link nestedGrafted}). Every other entry's rows are the objects they were
 * — a cut or a graft, which is no refill: rows change places, so it is said to
 * the event kinds' join as a graft (`noteGrafted`), which takes each row it
 * joined already, of the window or of what was made ahead, as it joined it and
 * joins the rest — and then what the cells moved since is made again as above;
 * where nothing moved, the window is kept as it is, its rows' index not worked
 * out for it. Where no entry cuts and the rows of every one are to be made,
 * the window is made whole.
 *
 * A window what stands anew has yet to open ({@link PlanFolds}' `waiting`) is
 * an entry at a time: handed on mixed — each entry the folds name opened
 * standing under the folds now, every other as it was made, under the folds
 * kept with the window — until the folds no longer name the window, when every
 * entry is made under them and it is handed on whole. Asked what it holds with
 * no rows to make (`ahead`), it says the entries whose rows held, or made ahead,
 * cut to the folds now, making none: the page opens those at once, and lands at
 * once a window every entry of which stands so. An entry it opened that the
 * page opens no more — what stands moved again — stands under the folds now
 * where its rows cut to them, else back under the window's where they cut to
 * those, else is made under the folds now. Between, the page
 * has the wrapper make ahead the rows of entries not yet opened (`ahead`), a
 * slice at a time — one call of the seam a slice, as many entries together as
 * come to about the rows asked for by what the window's entries made ahead came
 * to, since each call reads the window and orders its every entry whatever it
 * makes — kept beside the window and handed on by nothing, so no revision moves
 * for them, and handed back to the layers over it, which do to them what they do
 * to a window's rows; an entry opened, or the window, takes them as they are,
 * and the seam makes only the rest. What was made ahead is taken only
 * where it is still what the folds now make — what Collapse all or Expand all
 * left standing the same, no fold it holds a row of moved since — and its
 * read's steps are kept, so what the cells moved since it was made is made
 * again over it with the window's own, from the older stamp of the two; and it
 * goes with the window wherever the window is made again from nothing. A
 * window still waiting that is made again from nothing — the source moved under
 * it, or a step not kept — is made under the folds kept with it, and its
 * entries opened under the folds now, never whole.
 * What is known to differ from a whole build, and holds: a window let go by
 * the paging driver keeps the heights of the rows it held, so after Expand all a
 * band standing for it is as tall as it was until it is read again; a row's
 * problems (another axis's instants, a repeated id) are found once the row above
 * it is first opened; and the phone's cards, which walk every row a group nests,
 * ask the seam's `rows`, as before — a change between the two layouts makes a
 * window whole again.
 *
 * @param value - The latest root: its seam draws the windows
 * @param data - Its data-stable twin
 * @param lead - What the reader read; `undefined` before it first lands, or for a root reading no nested series index
 * @param drafted - The session's drafted rows, whole, by id, and their version: each draws in its lean row's place
 * @param readWhole - Rows read whole for the link ends the cells do not hold, by id: each draws whole in its lean
 *   row's place, its runs where their times put them — a drafted row before it
 * @param folds - What the windows of lean rows are made under, read as a window is asked (the controller's
 *   {@link PlanFolds}); none, every row is made
 * @returns The two roots the canvas draws
 */
export function usePlanNestedRoot(value: PlanRootValue, data: PlanRootValue, lead: PlanNestedLead | undefined,
    drafted: { readonly drafts: ReadonlyMap<string, Uint8Array>; readonly version: number } = NOTHING_DRAFTED,
    readWhole: ReadonlyMap<string, Uint8Array> = NO_ROWS_WHOLE,
    folds?: () => PlanFolds): { value: PlanRootValue; data: PlanRootValue } {
    // The latest root's seam, held while it is the same by East's equivalence (#1865): a series' function that moved
    // is drawn with, and one evaluated again with nothing moved makes no window again.
    const { seam, count: seams } = useDrawnSeam(value.nested.type === "some" ? value.nested.value : undefined);
    const paged = seam !== undefined && lead !== undefined ? windowedSourceOf(value.rows) : undefined;
    const rows = useMemo(() => new SortedMap([...readWhole, ...drafted.drafts], compareString), [readWhole, drafted.drafts]);
    // Which rows are read whole for their links names the revision too, so the windows are read again as they land.
    const whole = useMemo(() => [...readWhole.keys()].join("|"), [readWhole]);
    // A pick's series switched on or off names it too: the window function reads which are on as it draws a window.
    const pick = data.pick.type === "some" ? data.pick.value.key : undefined;
    const picked = useSliceReactivity(pick);
    const wrapped = usePagedWrapper(paged, { lead, seam, seams, rows, version: drafted.version, whole, picked, pick, folds }, (_source, latest) => {
        // Each window made, by its offset and size, the one asked last at the end: dropped with the wrapper.
        const kept = new Map<string, NestedKept>();
        // Whether a refill that threw has been said: once a wrapper, however many windows it throws for — and a graft's.
        let saidThrown = false;
        let saidGraftThrown = false;
        // The windows the reader says it holds, by their offsets: kept while it names them.
        let reading = NONE_HELD;
        const keep = (at: string, window: NestedKept): void => {
            kept.delete(at);
            kept.set(at, window);
            trimKept(kept, reading, NESTED_WINDOWS_KEPT);
        };
        // The folds as the seam's `lazy` takes them, made once a version (#1847).
        let foldsMade: { readonly of: PlanFolds; readonly value: PlanNestedFoldsValue } | undefined;
        /** The seam's `lazy` and the folds its rows are made under now, where it makes them so: the seam has it, the wide
         *  layout draws, and no test asks for every row (#1847). */
        const underFolds = (l: ReturnType<typeof latest>) => {
            if (l.seam === undefined || l.seam.lazy.type !== "some" || everyRow) return undefined;
            const now = l.folds?.();
            if (now === undefined || !now.wide) return undefined;
            if (foldsMade?.of !== now) foldsMade = { of: now, value: foldsValueOf(now) };
            return { lazy: l.seam.lazy.value, folds: now, value: foldsMade.value };
        };
        type Lazy = NonNullable<ReturnType<typeof underFolds>>;
        /** What a window is made under now: what it was made under must be the same for it to be patched. */
        const underOf = (l: ReturnType<typeof latest>, seam: PlanNestedValue, lazy: boolean): NestedUnder => {
            const r = l.src?.revision?.();
            return {
                seam, src: l.src, revision: r?.type === "some" ? r.value : undefined, query: l.src?.query?.(), version: l.version,
                rows: l.rows, whole: l.whole, picked: l.pick === undefined ? 0 : getStore().getKeyVersion(l.pick), lazy,
            };
        };
        /**
         * A window Expand all has yet to open, as it stands to be opened further (#1847): as it is — an entry it opened that
         * the page opens no more among it, its rows cut or made again as the page asks — or, the source moved under it or a
         * step of the cells since it was made not kept, made again from nothing under the folds kept with it, nothing opened
         * and nothing made ahead.
         */
        const waitingFrom = (held: NestedKept, base: PlanFolds, under: NestedUnder, lead: PlanNestedLead,
            l: ReturnType<typeof latest>, lazy: Lazy, offset: bigint, limit: bigint): NestedKept | undefined => {
            if (sameUnder(held.under, under) && lead.since(held.stamp) !== undefined) return held;
            const read = lazy.lazy.rows(offset, limit, lead.cells, l.rows, lead.shading, foldsValueOf(base), EVERY_ENTRY);
            if (read.type !== "some") return undefined;
            return { under, stamp: lead.stamp, blocks: read.value, offset: held.offset, index: undefined, folds: base, entries: undefined, open: undefined, ahead: NOTHING_AHEAD };
        };
        return {
            page: (offset, limit) => {
                const l = latest();
                if (l.seam === undefined || l.lead === undefined) return none;
                const now = l.lead;
                const nested = l.seam;
                const lazy = underFolds(l);
                // A window handed on while it waits for Expand all to open it (#1847): the folds it was made under, the
                // entries opened under the folds now, and its entries in its order.
                let mixed: { readonly under: PlanFolds; readonly opened: ReadonlySet<string>; readonly order: ReadonlySet<string> } | undefined;
                const handed = (how: PlanNestedPagedHow, built: number, blocks: readonly PlanWireBlock[], grafted: readonly string[] = NO_ENTRIES,
                    cut: readonly string[] = NO_ENTRIES, walked: readonly string[] = NO_ENTRIES) => {
                    pagedProbe?.({
                        offset, limit, how, built, blocks, seam: nested, lead: now, rows: l.rows, grafted, made: walked, cut,
                        folds: mixed !== undefined ? foldsValueOf(mixed.under) : lazy?.value, waiting: mixed !== undefined,
                        opened: mixed === undefined ? NO_ENTRIES : [...mixed.order].filter((entry) => mixed!.opened.has(entry)), now: lazy?.value,
                    });
                    // A window of lean rows carries no entry: none of them is a row whole, and an edit reads its row whole by key.
                    return some({ rows: blocks as PlanWireBlock[], entries: [] });
                };
                // The whole window: every row, or those that stand under the folds.
                const build = () => (lazy === undefined ? nested.rows(offset, limit, now.cells, l.rows, now.shading)
                    : lazy.lazy.rows(offset, limit, now.cells, l.rows, now.shading, lazy.value, EVERY_ENTRY));
                const made = (): ReturnType<NestedSource["page"]> => {
                    const read = build();
                    if (read.type !== "some") return none;
                    return handed("whole", rowsIn(read.value), read.value);
                };
                // A seam whose series cannot make their rows alone makes each window whole, as ever.
                if (nested.refill.type !== "some") return made();
                const place = printInteger(offset);
                const at = `${place}\u0000${printInteger(limit)}`;
                const under = underOf(l, nested, lazy !== undefined);
                const madeWhole = (): ReturnType<NestedSource["page"]> => {
                    mixed = undefined;
                    const read = build();
                    if (read.type !== "some") return none;
                    keep(at, { under, stamp: now.stamp, blocks: read.value, offset: place, index: undefined, folds: lazy?.folds, entries: undefined, open: undefined, ahead: NOTHING_AHEAD });
                    return handed("whole", rowsIn(read.value), read.value);
                };
                let held = kept.get(at);
                if (held === undefined) return madeWhole();
                // Expand all opening the windows an entry at a time (#1847): the entries the page opened of this one while it
                // waits — made under folds of which Collapse all or Expand all left another standing, or returning to its
                // base standing while some entries were already opened or moved by overrides.
                const base = held.folds;
                const waitingFor = lazy !== undefined && base !== undefined ? lazy.folds.waiting.get(Number(offset)) : undefined;
                const opening = waitingFor !== undefined
                    && (base!.standing !== lazy!.folds.standing || held.open !== undefined
                        || staleEntries(held.blocks, entriesHeld(held), base!, lazy!.folds).size > 0)
                    ? waitingFor : undefined;
                if (lazy !== undefined && base !== undefined && opening !== undefined) {
                    const from = waitingFrom(held, base, under, now, l, lazy, offset, limit);
                    if (from === undefined) return none;
                    held = from;
                } else if (!sameUnder(held.under, under) || now.since(held.stamp) === undefined) return madeWhole();
                // The folds it was made under moved (#1847): a row toggled, a path stepped beneath, or Collapse all, Expand
                // all or a number of open levels left standing anew. Each entry they moved stands under them now: its rows
                // held cut to them where those hold every row they stand — the very rows, none made again — else what was
                // made ahead of it under them taken, or what was made ahead under other folds cut, else its rows made again
                // alone, with the cells as they stand; what moved in the cells since then made again over them all. A window
                // still waiting stands so only the entries the page opened — those whose rows held cut to the folds now among
                // them, which `ahead` says — and those it opened before; one that waits no more, every entry.
                let grafted = NO_ENTRIES;
                let cut = NO_ENTRIES;
                let walked = NO_ENTRIES;
                let graftBuilt = 0;
                let stamp = held.stamp;
                if (lazy !== undefined && base !== undefined) {
                    const window = held;
                    const all = entriesHeld(window);
                    const open = window.open;
                    // The series beneath the top as the seam says it makes each: asked once, and only where rows are cut.
                    let levels: PlanNestedLevels | undefined;
                    const levelsNow = (): PlanNestedLevels => (levels ??= lazy.lazy.levels());
                    // The folds each entry's rows in the window were made under: an entry opened, those it was opened under;
                    // any other, the window's.
                    const madeUnder = (entry: string): PlanFolds => (open?.entries.has(entry) === true ? open.folds : base);
                    // An entry's rows in the window cut to the folds now — or to the window's — and its rows made ahead
                    // under other folds cut to the folds now: none where the walk makes it.
                    const cutHere = (entry: string, to: PlanFolds = lazy.folds): EntryCut | undefined => entryCutOf(window.blocks, entry, madeUnder(entry), to, levelsNow);
                    const cutAhead = (entry: string): EntryCut | undefined => {
                        const piece = window.ahead.get(entry);
                        return piece === undefined ? undefined : aheadCut(piece, entry, lazy.folds, now, window.blocks.length, levelsNow);
                    };
                    // The entries that stand under the folds now: those the page opened. An entry opened before that the
                    // page opens no more — what stands moved, and the opening started anew — stands under them where its
                    // rows cut to them, none made; else, where they cut to the window's folds, it goes back under those,
                    // to be opened as the entries never opened are — where the view shows it, or a slice made ahead —
                    // and else it is made under the folds now.
                    let target: ReadonlySet<string> = all;
                    const back = new Map<string, EntryCut>();
                    if (opening !== undefined) {
                        const standing = new Set<string>();
                        for (const entry of all) {
                            if (opening.has(entry)) standing.add(entry);
                            else if (open?.entries.has(entry) === true) {
                                const down = cutHere(entry) === undefined ? cutHere(entry, base) : undefined;
                                if (down !== undefined) back.set(entry, down);
                                else standing.add(entry);
                            }
                        }
                        target = standing;
                    }
                    // Each entry's rows stand as they were made: an entry opened under the folds it was opened under, the rest
                    // under the window's.
                    const need = new Set<string>();
                    if (open !== undefined || base !== lazy.folds) {
                        const openStale = open === undefined ? NONE_HELD : staleEntries(window.blocks, open.entries, open.folds, lazy.folds);
                        const rest = open === undefined ? target : new Set([...target].filter((entry) => !open.entries.has(entry)));
                        const restStale = staleEntries(window.blocks, rest, base, lazy.folds);
                        for (const entry of target) if (open?.entries.has(entry) === true ? openStale.has(entry) : restStale.has(entry)) need.add(entry);
                    }
                    let ahead = window.ahead;
                    if (need.size > 0 || back.size > 0) {
                        // Each entry's rows held cut where they hold every row the folds now stand, the window's own first;
                        // what was made ahead under them and still holds taken as it is; the seam makes only the rest.
                        const here = new Map<string, EntryCut>();
                        const pieces = new Map<string, NestedAhead>();
                        const trimmed = new Map<string, { readonly piece: NestedAhead; readonly cut: EntryCut }>();
                        const left: string[] = [];
                        for (const entry of need) {
                            const own = cutHere(entry);
                            if (own !== undefined) {
                                here.set(entry, own);
                                continue;
                            }
                            const piece = window.ahead.get(entry);
                            if (piece !== undefined && aheadHolds(piece, entry, lazy.folds, now, window.blocks.length)) {
                                pieces.set(entry, piece);
                                continue;
                            }
                            const there = cutAhead(entry);
                            if (piece !== undefined && there !== undefined) trimmed.set(entry, { piece, cut: there });
                            else left.push(entry);
                        }
                        if (opening === undefined && here.size === 0 && pieces.size === 0 && trimmed.size === 0 && need.size === all.size) return madeWhole();
                        // The window's own rows cut: those the folds stand where they stood, every other row as it was.
                        const byEntry = rowsByEntry(window.blocks);
                        let blocks = cutBlocks(window.blocks, [...here, ...back].map(([entry, kept]) => ({ held: byEntry.get(entry)!, kept: kept.rows })));
                        const taken = takenAhead(pieces);
                        if (pieces.size > 0 || trimmed.size > 0 || left.length > 0) {
                            const parts = [...taken.parts];
                            // What was made ahead under other folds, cut: each entry's rows the cut keeps, in the window's layout.
                            if (trimmed.size > 0) parts.push(window.blocks.map((block, b) => ({ ...block, rows: [...trimmed.values()].flatMap(({ cut: kept }) => kept.rows[b]!) })));
                            if (left.length > 0) {
                                let read;
                                try {
                                    read = lazy.lazy.rows(offset, limit, now.cells, l.rows, now.shading, lazy.value, new SortedSet(left, compareString));
                                } catch (error) {
                                    // As a refill that throws: the whole build says it as it would have, and that the rows a fold
                                    // moved were made whole instead is said once a wrapper, however many windows it throws for.
                                    if (!saidGraftThrown) {
                                        saidGraftThrown = true;
                                        console.error("[Plan] the rows a fold moved could not be made again alone, so their window is made whole:", error);
                                    }
                                    return madeWhole();
                                }
                                if (read.type !== "some") return none;
                                if (read.value.length !== window.blocks.length) return madeWhole();
                                parts.push(read.value);
                                graftBuilt = rowsIn(read.value);
                            }
                            const into = nestedGrafted(blocks, new Set([...pieces.keys(), ...trimmed.keys(), ...left]), mergedBlocks(window.blocks, parts));
                            if (into === undefined) return madeWhole();
                            blocks = into;
                        }
                        // Said to the event kinds' join: the rows it joined of the window, and of what was made ahead, are
                        // taken as it joined them.
                        if (blocks !== window.blocks) {
                            noteGrafted(blocks, [window.blocks, ...taken.made, ...new Set([...trimmed.values()].map(({ piece }) => piece.blocks))]);
                        }
                        grafted = [...pieces.keys(), ...left];
                        walked = left;
                        cut = [...here.keys(), ...trimmed.keys(), ...back.keys()];
                        // Rows made ahead at an earlier read: what the cells moved since the oldest is made again over all.
                        for (const piece of [...pieces.values(), ...[...trimmed.values()].map(({ piece }) => piece)]) stamp = Math.min(stamp, piece.stamp);
                        held = { ...window, blocks, index: blocks === window.blocks ? window.index : undefined };
                    }
                    if (opening !== undefined) {
                        // Still waiting: the entries that stand under the folds now so, every other as the window was made,
                        // and what was made ahead of one standing so goes.
                        if (target.size > 0 && ahead.size > 0) ahead = new Map([...ahead].filter(([entry]) => !target.has(entry)));
                        held = { ...held, open: target.size === 0 ? undefined : { entries: target, folds: lazy.folds }, ahead };
                        mixed = { under: base, opened: target, order: all };
                    } else held = { ...held, folds: lazy.folds, open: undefined, ahead: NOTHING_AHEAD };
                }
                const how = (other: PlanNestedPagedHow): PlanNestedPagedHow => (grafted.length > 0 ? "grafted" : cut.length > 0 ? "cut" : other);
                // Every step from the read it was made at to this one, as the reader kept them: the leads between that the
                // canvas was never handed among them.
                const moved = now.since(stamp);
                if (moved === undefined) return madeWhole();
                // Nothing moved: kept as it is, its rows' index not worked out for it — that of a window a graft opened
                // is its every row's, and a landing under Expand all would pay for it whole (#1847).
                const index = movedNothing(moved) ? undefined : held.index ??= nestedWindowIndex(held.blocks);
                const plan = index === undefined ? KEPT_AS_IT_IS : nestedRefillPlan(index, moved, lazy !== undefined);
                if (plan.kind === "whole") return madeWhole();
                if (plan.kind === "kept" || index === undefined) {
                    keep(at, { ...held, under, stamp: now.stamp });
                    return handed(how("kept"), graftBuilt, held.blocks, grafted, cut, walked);
                }
                let refilled;
                try {
                    refilled = nested.refill.value(offset, limit, now.cells, l.rows, now.shading, plan.refill);
                } catch (error) {
                    // Whatever made it throw, the whole build says it as it would have. That the windows are made whole
                    // from here on is said once: they draw as they should, so nothing else shows the refill gave way.
                    if (!saidThrown) {
                        saidThrown = true;
                        console.error("[Plan] a window's rows could not be made again alone, so each window is made whole:", error);
                    }
                    return madeWhole();
                }
                if (refilled.type !== "some") return none;
                const patched = nestedPatched(held.blocks, index, plan, refilled.value);
                if (patched === undefined) return madeWhole();
                if (patched.replaced.size > 0) noteRefilled(patched.blocks, held.blocks, patched.replaced);
                keep(at, { ...held, under, stamp: now.stamp, blocks: patched.blocks });
                return handed(how("refilled"), graftBuilt + refilled.value.length, patched.blocks, grafted, cut, walked);
            },
            // What the reader holds now (#1712): those kept while it names them, the rest as many as the wrapper keeps beside
            // them — and said on to the source under it, where that one keeps what it made for each.
            retain: (offsets) => {
                reading = new Set(offsets.map((offset) => printInteger(offset)));
                trimKept(kept, reading, NESTED_WINDOWS_KEPT);
                latest().src?.retain?.(offsets);
            },
            // The rows of entries of a window still waiting for Expand all made ahead under the folds now (#1847), as many
            // entries together as come to about the rows asked for — by what its entries made ahead came to, one entry at
            // first — kept beside the window and handed on by nothing: no revision moves for them, and the window is
            // handed on as it was until the page opens those entries, or it. What it holds already made under the folds
            // now — the entries opened, those whose rows held, the window's or made ahead, cut to them, and what was made
            // ahead that still holds — is not made again. One call of the seam a slice: each call reads the window and
            // orders its every entry, whatever it makes. No rows asked for makes none: what it holds is said alone.
            ahead: (offset, limit, order, rows) => {
                const l = latest();
                if (l.seam === undefined || l.lead === undefined || l.seam.refill.type !== "some") return undefined;
                const lazy = underFolds(l);
                if (lazy === undefined) return undefined;
                const now = l.lead;
                const at = `${printInteger(offset)}\u0000${printInteger(limit)}`;
                const held = kept.get(at);
                const base = held?.folds;
                if (held === undefined || base === undefined) return undefined;
                const under = underOf(l, l.seam, true);
                if (base.standing === lazy.folds.standing && held.open === undefined) {
                    // Made under what the folds now leave standing: nothing is left to make ahead once the source holds
                    // and no override or through path moved any entry.
                    if (!sameUnder(held.under, under)) return undefined;
                    const all = entriesHeld(held);
                    if (staleEntries(held.blocks, all, base, lazy.folds).size === 0) return { made: all, rest: 0 };
                }
                let window: NestedKept | undefined;
                try {
                    window = waitingFrom(held, base, under, now, l, lazy, offset, limit);
                } catch (error) {
                    if (!saidGraftThrown) {
                        saidGraftThrown = true;
                        console.error("[Plan] the rows a fold moved could not be made again alone, so their window is made whole:", error);
                    }
                    return undefined;
                }
                if (window === undefined) return undefined;
                const all = entriesHeld(window);
                const shown = lazy.folds;
                const lead = now;
                let levels: PlanNestedLevels | undefined;
                const levelsNow = (): PlanNestedLevels => (levels ??= lazy.lazy.levels());
                // What it holds made under the folds now, none of it to make: the entries opened that no fold moved since,
                // each entry whose rows in the window cut to them, and what was made ahead that still holds, or cuts to them.
                const made = new Set<string>();
                const ahead = new Map<string, NestedAhead>();
                // Of those, what was made ahead under the folds now: what a slice is weighed by.
                const holding = new Map<string, NestedAhead>();
                try {
                    const open = window.open;
                    const stale = open === undefined ? NONE_HELD : staleEntries(window.blocks, open.entries, open.folds, shown);
                    for (const entry of all) {
                        const opened = open?.entries.has(entry) === true;
                        if (opened && !stale.has(entry)) made.add(entry);
                        else if (entryCutOf(window.blocks, entry, opened ? open!.folds : base, shown, levelsNow) !== undefined) made.add(entry);
                    }
                    for (const [entry, piece] of window.ahead) {
                        if (made.has(entry) || !all.has(entry)) continue;
                        if (aheadHolds(piece, entry, shown, lead, window.blocks.length)) holding.set(entry, piece);
                        else if (aheadCut(piece, entry, shown, lead, window.blocks.length, levelsNow) === undefined) continue;
                        ahead.set(entry, piece);
                        made.add(entry);
                    }
                } catch (error) {
                    if (!saidGraftThrown) {
                        saidGraftThrown = true;
                        console.error("[Plan] the rows a fold moved could not be made again alone, so their window is made whole:", error);
                    }
                    return undefined;
                }
                // The entries named first, in their order, then the window's others in its own: as many as come to about
                // the slice's rows, one at least — none where no rows are asked for.
                const asked = new Set(order.filter((entry) => all.has(entry)));
                const queue = [...asked, ...[...all].filter((entry) => !asked.has(entry))].filter((entry) => !made.has(entry));
                const each = rowsAnEntry(holding);
                const slice = rows <= 0 ? NO_ENTRIES : queue.slice(0, each === undefined ? 1 : Math.max(1, Math.floor(rows / each)));
                let blocks: readonly PlanWireBlock[] | undefined;
                if (slice.length > 0) {
                    let read;
                    try {
                        read = lazy.lazy.rows(offset, limit, now.cells, l.rows, now.shading, lazy.value, new SortedSet(slice, compareString));
                    } catch (error) {
                        if (!saidGraftThrown) {
                            saidGraftThrown = true;
                            console.error("[Plan] the rows a fold moved could not be made again alone, so their window is made whole:", error);
                        }
                        return undefined;
                    }
                    if (read.type === "some" && read.value.length === window.blocks.length) {
                        const piece: NestedAhead = { blocks: read.value, entries: new Set(slice), folds: lazy.folds, stamp: now.stamp };
                        for (const entry of slice) {
                            ahead.set(entry, piece);
                            made.add(entry);
                        }
                        blocks = read.value;
                        aheadProbe?.({ offset, limit, entries: slice, built: rowsIn(read.value) });
                    }
                }
                // Kept where it stood among the windows: nothing was asked of it.
                kept.set(at, { ...window, ahead });
                return { made, rest: all.size - made.size, blocks };
            },
            // What was read moving is a new revision: the driver reads its windows again, the rows it holds standing in. So
            // is a seam whose functions moved (#1865), as a source that derives its rows another way is (#809) — and, made
            // under the folds, the folds moving (#1847).
            revision: () => {
                const l = latest();
                const r = l.src?.revision?.() ?? none;
                const lazy = underFolds(l);
                return some(`${r.type === "some" ? r.value : ""}#nested-${l.lead?.version ?? 0}-${l.version}-${l.whole}-${l.picked}-${l.seams}`
                    + (lazy === undefined ? "" : `-folds-${lazy.folds.version}`));
            },
            refresh: ownRefresh(latest),
            // The snapshot of the rows themselves, which what is read of them leaves.
            snapshot: ownSnapshot(latest),
        };
    });
    return usePagedRoots(value, data, wrapped);
}
