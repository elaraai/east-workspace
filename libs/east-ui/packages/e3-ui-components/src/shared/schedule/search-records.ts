/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Search Records (#1398, #1621, #1812): every builder's toolbar search over the
 * records it draws, by primary key — and, where no key of a source sought
 * through e3 matches, by the names its rail searches — never what the builder
 * draws. One engine seeks, lists and picks for every
 * builder — the Plan's rows, the Calendar's event kinds, the Allocation's bins,
 * the Roster's people, the Flowchart's states, the Schematic's kinds and the
 * Sheet's rows; a builder names its sources, how a found row reads as its item,
 * its line's words and what a pick does, and renders.
 *
 * - **A source sought through e3** is sought in its record with no choice of
 *   the viewer's: `recordSliceKeySearch` places the query's matches among the
 *   rows the page holds of the record — the record's own, or, on a page whose
 *   source holds a scope, the scope's alone, a block for each of its values
 *   that holds one — and `recordSliceBasePage` reads the rows a list shows by
 *   their place there, which each row it reads carries.
 * - **By name, where no key matches.** Text that starts no key of such a source
 *   is asked of the fields its rail searches by their start (its config's
 *   `search`), each through the index the rail's own search of it reads
 *   ({@link namedBy}): the rows whose value of the field starts with the text,
 *   among the rows the page holds, in that index's order — a run a field
 *   ({@link FoundRun.named}), counted by the index alone and read a window at
 *   a time. Each row read is placed among the rows the page holds, so a builder
 *   goes to it as to a row a key found. A key that matches is the answer: a
 *   row is listed once, and the count is exact. As any text may start a name,
 *   the box of a builder with such a source parses at String
 *   ({@link searchBox}), a source keyed otherwise reading the text at its own.
 * - **A paged source** — a host's `Data.bindPaged` that a Sheet draws — is
 *   sought by its own `seek`, which places the query's matches in one run among
 *   its rows, and a list reads them by their place there.
 * - **A source read whole** is sought among its rows, their keys in East's
 *   order at its key type, as the server finds a key (`findKeyInline`), or as
 *   the source matches them; on a page whose source holds a scope, among the
 *   rows its scope holds alone, asked of e3 ({@link scopeHeld}).
 *
 * The box parses typed text at the sources' key type where they share one and
 * none names its rows, else at String ({@link searchBox}), a source keyed
 * otherwise reading the text as typed at its own ({@link kindQuery}); an empty
 * box lists the first matches where the sources' keys parse at String. The
 * matches are one list: each source's in its keys' order, the sources in the
 * builder's order, each block after the one before ({@link stretchesAt}), and
 * a row keeps its place in it — one a source lists nothing of leaves a gap.
 *
 * A line says what hides its row, as the shared hidden pick words it
 * (`hidden.ts`): a source sought through e3 asks e3 which of the rows a list
 * shows its narrowing holds — over the rows the list read, where they carry
 * them, else by their keys — and which choices hide those it does not; beside
 * it, the builder names the sources it reads as hiding a row (the resource a
 * layout lays an event on, a bin's lane, the people the rail shows), which are
 * asked the same. A pick reads its row again and hands it to the builder, the
 * latest pick alone: a newer pick, a new query or a clear leaves one on its way
 * behind, and a query asked again leaves it standing. A builder that takes
 * places, and names no other source as hiding a row — the Sheet, which reads
 * its window where it goes, shows one that cannot be read there, and clears
 * the filters hiding a row its narrowing hides there — is told every pick at
 * once, with nothing read: a row the box listed as hidden, under the narrowing
 * as it stands, as the list read it, what hides it with it; any other by its
 * place ({@link pickPlace}), save a match by name, which reads its row and goes
 * through `onPick` with its place. The box
 * asks its query again as a source's record moves to another revision, as its
 * page's scope moves, as a paged source moves to another snapshot, and as what
 * else the builder says its matches are read from moves;
 * and lists its lines again as e3 says what hides a row, as a source's
 * narrowing moves, and as what else the builder's lines read moves. A box the
 * builder names as another (`resetKey`) starts again: what the last one found
 * is let go, a find or a pick of its on their way is left behind, and the
 * builder is told its pick stands no more.
 *
 * A builder that goes to a row by its key alone — the Sheet's Go to issue —
 * asks where it is among its rows as the box would seek it
 * ({@link useSeekPlace}), the latest ask alone answering, and none asked
 * before those rows moved.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import {
    EastTypeType, IntegerType, OptionType, SortedMap, StringType, compareFor, equalFor, isValueOf, none, parseFor, printFor, some, variant, type EastTypeValue, type ValueTypeOf, type option,
} from "@elaraai/east";
import type { SeekQueryType, SeekRangeType } from "@elaraai/east-ui";
import {
    RecordSliceWhereType, expandKeyQueries, findKeysInline, parseKeyInput, recordPlanIndex, recordSliceBase, recordSliceScoped, toSeekQuery, variantKeyCases, variantStringCases,
    type DatasetKeyMatchRange, type DatasetKeyQuery, type RecordSliceBindType, type RecordSliceChoiceType, type RecordSliceEntry,
} from "@elaraai/east-ui/internal";
import { useTrackedEvaluation, type KeySearchJump, type KeySearchSource } from "@elaraai/east-ui-components";
import {
    awaitTracked, recordSliceBasePage, recordSliceKeySearch, recordSlicePage, recordSlicePosition, recordSliceRevision, recordSliceRows,
    recordSliceSetPrefixCanSearch, recordSliceSetPrefixCount, recordSliceSetPrefixPage, recordSliceWithin, snapshotOf,
} from "@elaraai/east-ui-components/internal";
import { askHiding, hiddenOf, useMoves, useRelist, type RowHidden, type RowHiding, type SourceHidden } from "./hidden.js";
import { STRING_KEYS, type KindKeys } from "./kind-keys.js";

const OptionalStringType = OptionType(StringType);
const sameType = equalFor(EastTypeType);
const stringEqual = equalFor(StringType);
const compareString = compareFor(StringType);
const readString = parseFor(StringType);
const printString = printFor(StringType);
const printWhere = printFor(RecordSliceWhereType);

/** A record Slice's part: a source of the slice. */
type RecordPart = ValueTypeOf<RecordSliceBindType>;
/** A narrowing of a source's rows. */
type Where = ValueTypeOf<typeof RecordSliceWhereType>;

/** An empty box lists the first of the matches where it parses at String. */
const BROWSE_QUERY: DatasetKeyQuery = { prefix: "" };

/**
 * Whether a query is the browse an empty box lists as it opens ({@link BROWSE_QUERY}): the start of every key, which no
 * text the viewer typed asks — the box asks an emptied box's clear, never a query.
 *
 * @param query - The query the box asked
 * @returns Whether it is the browse
 */
function browsing(query: DatasetKeyQuery): boolean {
    return "prefix" in query && stringEqual(query.prefix, "");
}
/** No source hides a row. */
const NO_HIDINGS: readonly RowHiding[] = [];
/** Nothing else the box reads. */
const NOTHING: readonly unknown[] = [];

/** Each value a tracked read answered, numbered: what tells the box it was read again. */
const readIds = new WeakMap<object, number>();
let nextReadId = 0;

/**
 * A token that moves as a tracked read answers another value: what tells the
 * box a source read whole was read again ({@link WholeSought.token}), where
 * the builder reads its rows through a binding — a read that answers the value
 * it answered before moves nothing.
 *
 * @param read - What the read answered; `none` while it is pending
 * @returns The token: `-` while the read is pending
 */
export function readToken(read: option<object>): string {
    if (read.type === "none") return "-";
    let id = readIds.get(read.value);
    if (id === undefined) {
        id = nextReadId++;
        readIds.set(read.value, id);
    }
    return `read:${id}`;
}

/**
 * Which of some rows of a source a narrowing holds, asked of e3 by their keys:
 * their rows read in one request, and which of them the narrowing holds in one
 * more — a tracked read, which answers once both have. What a builder asks of
 * rows it names by key and holds no page of: the rows of a source read whole
 * against its page's scope ({@link scopeHolds}), the resources a Calendar's
 * events are laid on against their source's narrowing.
 *
 * @param part - The source's part of the slice
 * @param where - The narrowing
 * @param ids - The rows' keys' texts, each once
 * @param keys - The rows' keys: each text read back at the record's key type; String's by default
 * @returns Whether the narrowing holds each row the record holds, by its key's text — none for a key the record holds no
 *   row by, or a text no key prints as; `none` while e3 has not said
 */
export function rowsWithin(part: RecordPart, where: ValueTypeOf<typeof RecordSliceWhereType>, ids: readonly string[],
    keys: KindKeys = STRING_KEYS): option<ReadonlyMap<string, boolean>> {
    const asked = ids.flatMap((id) => {
        const key = keys.keyOf(id);
        return key === undefined ? [] : [{ id, key }];
    });
    if (asked.length === 0) return some(new Map());
    const rows = recordSliceRows(part, asked.map(({ key }) => key));
    if (rows.type === "none") return none;
    const stored = asked.flatMap(({ id, key }, i) => {
        const row = rows.value[i]!;
        return row.type === "some" ? [{ id, key, row: row.value }] : [];
    });
    const held = stored.length === 0 ? some<boolean[]>([]) : recordSliceWithin(part, where, stored.map(({ key, row }) => ({ key, row })));
    return held.type === "none" ? none : some(new Map(stored.map(({ id }, i) => [id, held.value[i]!] as const)));
}

/**
 * Which of some rows of a source its page's scope holds (#1621), asked of e3
 * by their keys ({@link rowsWithin}): a key the record holds no row by is held
 * by none, as is a text no key prints as.
 *
 * @param part - The source's part of the slice, which holds a scope
 * @param ids - The rows' keys' texts, each once
 * @param keys - The rows' keys: each text read back at the record's key type; String's by default
 * @returns The texts of the keys the scope holds; `none` while e3 has not said
 */
export function scopeHolds(part: RecordPart, ids: readonly string[], keys: KindKeys = STRING_KEYS): option<ReadonlySet<string>> {
    const held = rowsWithin(part, recordSliceBase(part), ids, keys);
    return held.type === "none" ? none : some(new Set(ids.filter((id) => held.value.get(id) === true)));
}

/**
 * {@link scopeHolds}, awaited: which of some rows of a source its page's scope
 * holds, once e3 has said.
 *
 * @param part - The source's part of the slice; `undefined` with none
 * @param ids - The rows' keys' texts, each once
 * @param keys - The rows' keys; String's by default
 * @returns The texts of the keys the scope holds; `undefined` with no part, or a page with no scope, which holds every row
 */
export async function scopeHeld(part: RecordPart | undefined, ids: readonly string[], keys: KindKeys = STRING_KEYS): Promise<ReadonlySet<string> | undefined> {
    if (part === undefined || !recordSliceScoped(part)) return undefined;
    return awaitTracked(() => scopeHolds(part, ids, keys));
}

/** A row a list shows of a source sought through e3, as the binding read it: what a builder reads its item from. */
export interface RecordRow {
    /** Its key's text: a String key as itself, any other as East prints it (#1549). */
    readonly id: string;
    /** Its key, at the record's key type. */
    readonly key: unknown;
    /** Its row, joined; `undefined` where the binding read none — a lean binding's, or a row the record holds no more. */
    readonly row: unknown;
    /** Its entry, as the binding read it: the key of the index the row was read through among it. */
    readonly entry: RecordSliceEntry;
    /**
     * Its place among the rows the page holds of the record — the record's own, or its scope's (#1621): where a builder
     * whose rows are those rows, in their order, goes to it (the Sheet).
     */
    readonly place: bigint;
    /** When matched via a Set search field (`index.keys`, #1904): the matched field id and string value. */
    readonly setMatch?: { readonly field: string; readonly value: string } | undefined;
}

/**
 * A source Search Records seeks through e3 (see the module docs): its part of
 * the slice, whose record a query is placed in.
 *
 * @typeParam T - What the builder reads a found row as
 */
export interface RecordSought<T> {
    /** Its part of the slice: the record sought, and the page's scope. */
    readonly part: RecordPart;
    /** Its keys (#1549): the key type a query is read at, and each key's text. */
    readonly keys: KindKeys;
    /**
     * Its hidden pick (`hidden.ts`): what asks e3 which choices hide a row a list shows that its narrowing leaves out;
     * none for a source whose own narrowing hides no row the builder lists, which asks nothing.
     */
    readonly pick?: SourceHidden | undefined;
    /**
     * Whether typed queries also search indexed Set String fields declared in `part.config.search` (`index.keys`, #1904);
     * `false` by default.
     */
    readonly searchSets?: boolean | undefined;
    /**
     * A row a list shows, as the builder reads it: a tracked read — `none` while it is pending; then `some(none)` for a
     * row it lists nothing of, whose place the list keeps, else `some(some(item))`.
     */
    readonly read: (row: RecordRow) => option<option<T>>;
}

/**
 * A source's read of the rows a list shows from the rows themselves
 * ({@link RecordSought.read}): a row the list read no row of — a lean
 * binding's, or one the record holds no more — lists nothing, its place kept;
 * any other is the builder's item.
 *
 * @param item - The builder's item, from a row's key's text and its row
 * @returns The read
 */
export function readsRows<T>(item: (id: string, row: unknown) => T): RecordSought<T>["read"] {
    return ({ id, row }) => some(row === undefined ? none : some(item(id, row)));
}

/**
 * A source Search Records seeks among rows held whole (see the module docs).
 *
 * @typeParam T - What the builder reads a found row as
 */
export interface WholeSought<T> {
    /** Every row it holds, as the builder reads it: a tracked read, `none` while it is pending. */
    readonly rows: () => option<readonly T[]>;
    /** A row's key's text: a String key as itself, any other as East prints it. */
    readonly idOf: (row: T) => string;
    /** Its keys: the key type a query is read at, each text read back at it, and their order. */
    readonly keys: KindKeys;
    /** The part of the slice its rows are narrowed through, whose page's scope they are listed under (#1621); none with none. */
    readonly scope?: RecordPart | undefined;
    /** What a query finds among its rows, in their keys' order; by default, those whose keys it finds ({@link keyMatches}). */
    readonly matches?: ((rows: readonly T[], query: DatasetKeyQuery) => readonly T[]) | undefined;
    /**
     * What tells the box its rows were read again, tracked: a token that moves then — {@link readToken} of what a
     * binding answers; none for rows the builder holds, whose moves it names itself ({@link SearchRecordsOptions.requeryBy}).
     */
    readonly token?: (() => string) | undefined;
}

/** A paged source as Search Records seeks it: its id, its key search, and the snapshot it serves where it names one. */
export interface SeekingSource {
    /** Its id: what tells it from another source. */
    readonly id: string;
    /** Its key search, as the source answers it: a tracked read, `none` while it is pending. */
    readonly seek: (query: ValueTypeOf<SeekQueryType>) => option<ValueTypeOf<SeekRangeType>>;
    /** The snapshot it serves — a pinned or live source's — tracked; absent on a `paged` source, whose rows are its id's. */
    readonly revision?: (() => option<string>) | undefined;
    /** The narrowing it serves — a live source's — tracked. */
    readonly query?: (() => string) | undefined;
}

/**
 * A paged source Search Records seeks by its own key search (see the module
 * docs): a host's `Data.bindPaged` a builder reads its rows from by their
 * place — the Sheet's — whose `seek` places a query's matches in one run among
 * them.
 *
 * @typeParam T - What the builder reads a found row as
 */
export interface PagedSought<T> {
    /** Its keys: the key type a query is read at. */
    readonly keys: KindKeys;
    /** The source: what a query is sought through, and what tells the box it moved to another snapshot. */
    readonly paged: SeekingSource;
    /** Its rows `[from, from + count)` by their place, as the builder reads them: a tracked read, `none` while it is pending. */
    readonly page: (from: bigint, count: bigint) => option<readonly T[]>;
}

/** A source Search Records seeks: through e3, by its own key search, or among rows held whole. */
export type SoughtSource<T> = RecordSought<T> | PagedSought<T> | WholeSought<T>;

/** A source whose matches have places among the rows a builder draws of it: one sought through e3, or a paged source. */
export type PlacedSource<T> = RecordSought<T> | PagedSought<T>;

/** Whether a source is sought through e3. */
function throughE3<T>(source: SoughtSource<T>): source is RecordSought<T> {
    return "part" in source;
}

/** Whether a source is sought by its own key search. */
function bySeek<T>(source: SoughtSource<T>): source is PagedSought<T> {
    return "paged" in source;
}

/**
 * What a source's matches are read from, as it stands, tracked: its record's
 * revision and its page's scope; a paged source's id, and the snapshot it
 * serves where it names one (`snapshotOf`) — its revision, and a live source's
 * narrowing with it; a source read whole's token.
 *
 * @param source - The source
 * @returns Its token; `none` while its record, or the snapshot it serves, has not said
 */
function soughtToken<T>(source: SoughtSource<T>): option<string> {
    if (bySeek(source)) {
        const at = snapshotOf(source.paged);
        if (at === undefined) return some(source.paged.id);
        return at.type === "none" ? none : some(`${source.paged.id}\u0000${at.value}`);
    }
    if (!throughE3(source)) return some(source.token?.() ?? "");
    const revision = recordSliceRevision(source.part);
    return revision.type === "none" ? none : some(`${revision.value}\u0000${printWhere(recordSliceBase(source.part))}`);
}

/**
 * What every source's matches are read from, as it stands, tracked ({@link soughtToken}).
 *
 * @param sources - The sources
 * @returns Their tokens, in order; `none` while any has not said
 */
function soughtAt<T>(sources: readonly SoughtSource<T>[]): option<string> {
    const tokens: string[] = [];
    for (const source of sources) {
        const token = soughtToken(source);
        if (token.type === "none") return none;
        tokens.push(token.value);
    }
    return some(tokens.join("\n"));
}

/**
 * What every source's matches are read from ({@link soughtAt}): as it stands
 * as this is called, or, while a source has not said, as it stands once each
 * has.
 *
 * @param sources - The sources
 * @returns Their tokens, in order
 */
async function soughtAtNow<T>(sources: readonly SoughtSource<T>[]): Promise<string> {
    const now = soughtAt(sources);
    return now.type === "some" ? now.value : awaitTracked(() => soughtAt(sources));
}

/** A row Search Records found: its place in the list, the builder's item, and what hides it. */
export interface Found<T> {
    /** Its place in the list. */
    readonly at: number;
    /** The row, as the builder reads it. */
    readonly item: T;
    /**
     * What hides it, as far as e3 has said — each source the builder reads as hiding it, its own first, with what e3 said
     * hides it there; `undefined` for a row nothing hides.
     */
    readonly hidden: readonly RowHidden[] | undefined;
}

/** A pick, as the builder takes it: how the box asked it, and whether it is the latest still. */
export interface PickTurn {
    /** How the box asked it: a `pick` hands the keyboard to the builder's view, a `step` leaves it in the box. */
    readonly how: KeySearchJump;
    /** Whether it is the box's latest pick still: a newer pick, a new query or a clear leaves it behind. */
    readonly current: () => boolean;
}

/** What a builder's Search Records is made of (see the module docs). */
export interface SearchRecordsOptions<T> {
    /** Who seeks, as the console names it when a read fails: `Calendar`, `Schematic`. */
    readonly name: string;
    /** What tells this box from another a toolbar holds. */
    readonly resetKey: string;
    /** The sources, in the builder's order: their matches are listed in it. */
    readonly sources: readonly SoughtSource<T>[];
    /**
     * A found row's line: its words, and the text the box shows once it is picked — canonical key text for scalar keys,
     * or the display heading for complex keys (#1903). The full listed page is passed as `page` for collision disambiguation.
     */
    readonly line: (found: Found<T>, page: readonly Found<T>[]) => { readonly label: string; readonly text: string };
    /** Told the row a pick lands on, and the pick's turn. */
    readonly onPick: (found: Found<T>, turn: PickTurn) => void;
    /**
     * Told the place a pick lands on, among the rows its source's page holds ({@link pickPlace}), and the pick's turn — at
     * once, with nothing read — by a builder that names no other source as hiding a row ({@link hidings}): every pick of
     * a match of a source that places its matches, but a row the box listed as hidden under the narrowing as it stands,
     * which goes to {@link onPick} as the list read it. What a builder that goes to a row by its place gives (the Sheet):
     * its window is read where it goes, one that cannot be read is shown there, and a row its narrowing hides there is
     * its own to reveal. Without it a pick reads its row again ({@link onPick}).
     */
    readonly onPickPlace?: ((place: bigint, turn: PickTurn) => void) | undefined;
    /**
     * Told the last pick stands no more: the search cleared, a new query asked in its place — never one asked again — or
     * the box named as another (`resetKey`).
     */
    readonly onCleared?: (() => void) | undefined;
    /** What the box says where no key matches. */
    readonly noMatchesText?: string | undefined;
    /**
     * The sources the builder reads as hiding each of some found rows, beside a source's own — the resource a layout lays
     * an event on, a bin's lane, the people the rail shows — each with the row of it the found row stands on.
     */
    readonly hidings?: ((items: readonly T[]) => readonly (readonly RowHiding[])[] | Promise<readonly (readonly RowHiding[])[]>) | undefined;
    /** Whether the builder knows that each source it names hides the row it stands on, so a line says so at once; by default it does. */
    readonly hidingsKnown?: boolean | undefined;
    /** What else the matches are read from, each another object as it moves: the box asks its query again then. */
    readonly requeryBy?: readonly unknown[] | undefined;
    /** What else the lines read — the hidden picks the builder names, a layout, its words — each another object as it moves. */
    readonly relistBy?: readonly unknown[] | undefined;
}

/**
 * A run of a source's matches: a block of them among the rows its page holds,
 * or a source read whole's matches.
 */
export interface FoundRun<T> {
    /** The source. */
    readonly source: SoughtSource<T>;
    /**
     * Where it starts among the rows the source's page holds — the record's own, or its scope's (#1621) — or among a paged
     * source's rows; 0 for a source read whole.
     */
    readonly start: bigint;
    /** How many matches it holds. */
    readonly count: number;
    /** A source read whole's matches, in order; `undefined` for a block of a source sought through e3. */
    readonly rows: readonly T[] | undefined;
    /**
     * The narrowing whose rows a run of matches by name is, in its order ({@link namedBy}): the run starts at its first
     * row. None for a block of matches by key, whose rows stand together among the rows the page holds.
     */
    readonly named?: Where | undefined;
    /**
     * The Set String search field and typed prefix for a fan-out run ({@link namedSetFields}, #1904): each entry pairs
     * a matched child value with its owning top-level row.
     */
    readonly setField?: { readonly field: string; readonly text: string } | undefined;
}

/** A field a source names its rows by, and the narrowing that holds the rows a text names by it. */
export interface NamedBy {
    /** The field. */
    readonly field: string;
    /** The rows whose value of the field starts with the text, among the rows the source's page holds: its scope, and the field's start. */
    readonly where: Where;
}

/**
 * Whether another listed row on the same page (in the same group, when `sameGroup` is given)
 * shares `found`'s non-empty display heading (#1903): lets complex-key builders show `name`
 * alone when unambiguous and append ` · <keyLabel>` only where two listed rows collide.
 *
 * @param found - The row being formatted
 * @param page - The listed page containing `found`
 * @param nameOf - Extracts the row's effective display heading (`undefined` / `""` for unnamed rows)
 * @param sameGroup - Optional scope predicate (e.g. same kind in multi-kind lists) so rows already distinguished by kind do not trigger false collisions
 * @returns `true` when at least one sibling row in `page` has the same non-empty heading
 */
export function hasNameCollision<T>(
    found: Found<T>,
    page: readonly Found<T>[],
    nameOf: (row: Found<T>) => string | undefined,
    sameGroup?: (a: Found<T>, b: Found<T>) => boolean,
): boolean {
    const name = nameOf(found);
    if (name === undefined || stringEqual(name, "")) return false;
    return page.some((other) => {
        if (other.at === found.at) return false;
        if (sameGroup !== undefined && !sameGroup(found, other)) return false;
        const otherName = nameOf(other);
        return otherName !== undefined && stringEqual(otherName, name);
    });
}

/**
 * Formats the heading part(s) and input-box text of a Search Records match (#1903):
 *
 * - **Scalar key** (`!keys.complex`): preserves the existing order (`nameFirst`: `Name · Key`,
 *   otherwise `Key · Name`), deduplicating when equal, and keeps canonical `id` in the box
 *   (unless `boxText` overrides, e.g. a lean unscoped Plan binding).
 * - **Complex key** (`keys.complex` — Variant, Option, Struct, collection, Blob, Vector, Matrix, Recursive):
 *   - When `name` is non-empty: shows `name` alone (or `name · keyLabel` only when `collides`
 *     is true and `name !== keyLabel`), and puts `name` in the box (`text: name`).
 *   - When unnamed: shows `keyLabel` (human-formatted, never raw `.east` syntax) and puts
 *     `keyLabel` in the box (`text: keyLabel`).
 *
 * `text` never depends on `collides`, so `DatasetKeySearch.holdsAt(row, text)` stays stable
 * across single-row `onListRange(row, 1)` requery checks.
 *
 * @param options - Formatting inputs (`boxText` applies to scalar keys only)
 * @returns Heading `parts` to join with `" · "` and input-box `text`
 */
export function searchHeading(options: {
    readonly keys: KindKeys;
    readonly id: string;
    readonly keyLabel: string;
    readonly name: string | undefined;
    readonly nameFirst?: boolean | undefined;
    readonly collides?: boolean | undefined;
    /** Optional input-box override for scalar keys only (e.g. a lean unscoped Plan binding). */
    readonly boxText?: string | undefined;
}): { readonly parts: readonly string[]; readonly text: string } {
    const { keys, id, keyLabel, name, nameFirst = false, collides = false, boxText } = options;
    const named = name !== undefined && !stringEqual(name, "") ? name : undefined;
    if (keys.complex) {
        if (named !== undefined) {
            const parts = collides && !stringEqual(named, keyLabel) ? [named, keyLabel] : [named];
            return { parts, text: named };
        }
        return { parts: [keyLabel], text: keyLabel };
    }
    const shownKey = keys.text ? id : keyLabel;
    const parts = named === undefined || stringEqual(named, shownKey)
        ? [shownKey]
        : nameFirst ? [named, shownKey] : [shownKey, named];
    return { parts, text: boxText ?? id };
}

/**
 * The narrowings that hold the rows a text names in a source sought through e3
 * (see the module docs): for each field its rail searches by its start (its
 * config's `search`) — a String field, never one that fans out over a Set —
 * that a listed index reads by a start beside the page's scope, the rows whose
 * value of it starts with the text. A field no listed index reads so names no
 * row here: the rail's own search of it says which index to declare.
 *
 * @param part - The source's part of the slice
 * @param text - The text
 * @returns Each such field and its narrowing, in the order the rail searches them
 */
export function namedBy(part: RecordPart, text: string): NamedBy[] {
    const { fields, indexes, search } = part.config;
    return search.flatMap((name): NamedBy[] => {
        const field = fields.find((candidate) => stringEqual(candidate.fieldId, name));
        if (field === undefined || !stringEqual(field.kind, "string") || field.set) return [];
        const where: Where = new SortedMap<string, ValueTypeOf<RecordSliceChoiceType>>([...recordSliceBase(part), [name, variant("prefix", text)]], compareString);
        return recordPlanIndex(indexes, where) === undefined ? [] : [{ field: name, where }];
    });
}

/**
 * The text a query names rows by (see the module docs): what was typed, where
 * the box read it at String as a key's start or as one quoted key — a name may
 * start with either. A range names none, nor does the browse an empty box
 * lists, nor a query the box read at another key type.
 *
 * @param query - The query the box parsed
 * @param box - The key type the box parses at
 * @returns The text; `undefined` where the query names no row
 */
function nameText(query: DatasetKeyQuery, box: EastTypeValue): string | undefined {
    if (!sameType(box, STRING_KEYS.keyType) || "fields" in query) return undefined;
    let text: string | undefined;
    if ("prefix" in query) text = query.prefix;
    else if ("key" in query) {
        const read = readString(query.key);
        text = read.success ? read.value : undefined;
    }
    return text === undefined || stringEqual(text, "") ? undefined : text;
}

/**
 * The runs of the rows a text names in a source sought through e3
 * ({@link namedBy}): a run for each field that names one, counted by its index
 * alone — every field's count asked in one turn.
 *
 * @param source - The source
 * @param text - The text
 * @returns Each run, in the order the rail searches the fields: none for a field that names no row
 */
async function namedRuns<T>(source: RecordSought<T>, text: string): Promise<FoundRun<T>[]> {
    const by = namedBy(source.part, text);
    if (by.length === 0) return [];
    const counts = await awaitTracked(() => {
        const asked = by.map(({ where }) => source.part.countWhere({ where, area: none }));
        const counted: bigint[] = [];
        for (const count of asked) {
            if (count.type === "none") return none;
            counted.push(count.value);
        }
        return some(counted);
    });
    return by.flatMap(({ where }, i): FoundRun<T>[] => (counts[i] === 0n ? [] : [{ source, start: 0n, count: Number(counts[i]), rows: undefined, named: where }]));
}

/**
 * The Set String search fields of a source that support base-scoped fan-out prefix
 * search (`index.keys`, #1904), in the order `part.config.search` declares them.
 *
 * @param part - The source's part of the slice
 * @returns The eligible Set field ids
 */
export function namedSetFields(part: RecordPart): string[] {
    const { fields, search } = part.config;
    return search.filter((name) => {
        const field = fields.find((candidate) => stringEqual(candidate.fieldId, name));
        return field !== undefined && stringEqual(field.kind, "string") && field.set && recordSliceSetPrefixCanSearch(part, name);
    });
}

/** Extracts the matched string value of a Set field from a fan-out index entry's `ik`. */
function setMatchValue(part: RecordPart, entry: RecordSliceEntry, field: string): string | undefined {
    const index = part.config.indexes.find((candidate) => stringEqual(candidate.name, entry.ik.type));
    const raw = index?.structured === true ? (entry.ik.value as Record<string, unknown>)[field] : entry.ik.value;
    if (isValueOf(raw, StringType)) return raw as string;
    if (isValueOf(raw, OptionalStringType)) {
        const opt = raw as option<string>;
        return opt.type === "some" ? opt.value : undefined;
    }
    return undefined;
}

/**
 * The runs of fan-out Set String search matches for `text` ({@link namedSetFields}, #1904):
 * one run per eligible Set field with at least one match, counted together in one tracked turn.
 */
async function namedSetRuns<T>(source: RecordSought<T>, text: string): Promise<FoundRun<T>[]> {
    const fields = namedSetFields(source.part);
    if (fields.length === 0) return [];
    const counts = await awaitTracked(() => {
        const asked = fields.map((field) => recordSliceSetPrefixCount(source.part, field, text));
        const counted: bigint[] = [];
        for (const count of asked) {
            if (count.type === "none") return none;
            counted.push(count.value);
        }
        return some(counted);
    });
    return fields.flatMap((field, i): FoundRun<T>[] => (counts[i] === 0n ? [] : [{ source, start: 0n, count: Number(counts[i]), rows: undefined, setField: { field, text } }]));
}

/**
 * The key type a builder's box parses typed text at: its sources' keys'
 * ({@link boxKeyType}) — or String, where a source sought through e3 names its
 * rows ({@link namedBy} or {@link namedSetFields}), as any text may start a name;
 * a source keyed otherwise then reads the text as typed at its own key type
 * ({@link kindQuery}).
 *
 * @param sources - The builder's sources
 * @returns The key type
 */
export function searchBox<T>(sources: readonly SoughtSource<T>[]): EastTypeValue {
    return sources.some((source) => throughE3(source)
        && (namedBy(source.part, "").length > 0 || (source.searchSets === true && namedSetFields(source.part).length > 0)))
        ? STRING_KEYS.keyType
        : boxKeyType(sources.map((source) => source.keys));
}

/** A stretch of a list's rows, read from one run. */
export interface Stretch<R> {
    /** The run. */
    readonly run: R;
    /** The first of the run's matches it reads. */
    readonly offset: number;
    /** How many. */
    readonly n: number;
    /** The list's row it starts at. */
    readonly at: number;
}

/**
 * The stretches a list's rows `[row, row + limit)` are read in, its matches one
 * run after another.
 *
 * @param runs - The runs, in the list's order, each with how many matches it holds
 * @param row - The list's first row
 * @param limit - How many rows it reads
 * @returns Each stretch, in the list's order
 */
export function stretchesAt<R extends { readonly count: number }>(runs: readonly R[], row: number, limit: number): Stretch<R>[] {
    const out: Stretch<R>[] = [];
    let base = 0;
    for (const run of runs) {
        const from = Math.max(row, base), to = Math.min(row + limit, base + run.count);
        if (from < to) out.push({ run, offset: from - base, n: to - from, at: from });
        base += run.count;
    }
    return out;
}

/**
 * The rows a query finds among rows held whole, by their keys, in East's order
 * at their key type (#1549): as the server finds a key in a record's own order
 * (`findKeyInline`) — a key's start, a quoted key, a range. A text no key
 * prints as is no key a query finds; of rows whose key's text repeats, the
 * last stands for them.
 *
 * @param rows - The rows, in any order
 * @param idOf - A row's key's text
 * @param query - The query, as the source seeks it ({@link kindQuery})
 * @param keys - The rows' keys: each text read back at their key type, and their order; String's by default
 * @returns The rows it finds, in their keys' order
 */
export function keyMatches<T>(rows: readonly T[], idOf: (row: T) => string, query: DatasetKeyQuery, keys: KindKeys = STRING_KEYS): T[] {
    const byId = new Map(rows.map((row) => [idOf(row), row] as const));
    const sought = keys.order(byId.keys()).filter(({ key }) => key !== undefined);
    const ranges = findKeysInline(keys.keyType, sought.map(({ key }) => key), query);
    return ranges.flatMap((range) => sought.slice(range.row, range.row + range.count).map(({ text }) => byId.get(text)!));
}

/**
 * The key type a box parses typed text at: the sources' where they share one,
 * else String — a source keyed otherwise reading the text as typed at its own
 * ({@link kindQuery}).
 *
 * @param keys - Each source's keys
 * @returns The key type
 */
export function boxKeyType(keys: readonly KindKeys[]): EastTypeValue {
    const first = keys[0]?.keyType;
    return first !== undefined && keys.every((k) => sameType(k.keyType, first)) ? first : STRING_KEYS.keyType;
}

/**
 * The text a query the box parsed at String was typed as: a key's start as itself, a quoted key as its literal, a range
 * by its ends' texts — what a source keyed by another type reads as typed.
 *
 * @param query - The query, parsed at String
 * @returns The text
 */
function typedText(query: DatasetKeyQuery): string {
    if ("key" in query) return query.key;
    if ("from" in query || "to" in query) {
        const end = (literals: readonly string[] | undefined): string => {
            const literal = literals?.[0];
            const read = literal === undefined ? undefined : readString(literal);
            return read?.success === true ? read.value : "";
        };
        return `${end(query.from)}..${end(query.to)}`;
    }
    return "prefix" in query ? query.prefix : "";
}

/**
 * A query the box parsed, as one source seeks it (#1549): as it is where the
 * box parses at the source's key type; else — the box at String, over sources
 * keyed by several types — the text as typed, read at the source's as the
 * shared key search reads it (`parseKeyInput`): `10` the key 10 of a source
 * keyed by Integer, `2..9` a range of them.
 *
 * @param query - The query the box parsed
 * @param box - The key type the box parses at
 * @param keyed - The source's keys
 * @returns The query the source is sought by; `undefined` where the text reads as no key of the source's, which finds
 *   none of its rows
 */
export function kindQuery(query: DatasetKeyQuery, box: EastTypeValue, keyed: KindKeys): DatasetKeyQuery | undefined {
    if (sameType(box, keyed.keyType)) return query;
    const parsed = parseKeyInput(keyed.keyType, typedText(query));
    return parsed.kind === "query" ? parsed.query : undefined;
}

/** A block of a record source's matches among the rows its page holds: where it starts there, and how many it holds. */
export interface MatchBlock {
    /** Where it starts among the rows the page holds of the record — the record's own, or its scope's (#1621). */
    readonly start: bigint;
    /** How many matches it holds. */
    readonly count: number;
}

/**
 * The blocks of a record source's matches of a query among the rows its page
 * holds — the record's own, or its scope's (#1621), a block for each of the
 * scope's values that holds one — through the source's own key search
 * (`recordSliceKeySearch`): none empty.
 *
 * @param part - The source's part of the slice
 * @param query - The query, as the source seeks it
 * @returns Each block, in the order of the rows the page holds
 */
export async function recordMatchBlocks(part: RecordPart, query: DatasetKeyQuery): Promise<MatchBlock[]> {
    const blocks = await awaitTracked(() => recordSliceKeySearch(part, query));
    return blocks.flatMap((block) => (block.count === 0n ? [] : [{ start: block.row, count: Number(block.count) }]));
}

/**
 * What a find answers the box: whether its runs hold a match, and how many —
 * the list's rows, from its first.
 *
 * @param runs - The find's runs, in the list's order, each with how many matches it holds
 * @returns The box's match range
 */
export function foundRange(runs: readonly { readonly count: number }[]): DatasetKeyMatchRange {
    const count = runs.reduce((sum, run) => sum + run.count, 0);
    return { found: count > 0, row: 0, count };
}

/**
 * Seeks a query in each source, in order (see the module docs): a source
 * sought through e3 a block of matches at a time — one with no scope, one for
 * each of the scope's values that holds one — and, where `named` is true and no
 * key matches, by the names its rail searches ({@link namedRuns}); a paged
 * source the one run its own key search answers; and a source read whole its
 * matches, on a scoped page those its scope holds alone.
 *
 * @param sources - The sources, in the builder's order
 * @param query - The query the box parsed
 * @param box - The key type the box parses at ({@link searchBox} or {@link boxKeyType})
 * @param named - Whether a source sought through e3 falls back to its rail's name lookup when no key matches; `false` by default
 * @returns Each run of matches, in the list's order: none for a source the query finds nothing of
 */
export async function searchRuns<T>(sources: readonly SoughtSource<T>[], query: DatasetKeyQuery, box: EastTypeValue, named = false): Promise<FoundRun<T>[]> {
    const text = named ? nameText(query, box) : undefined;
    const runs = await Promise.all(sources.map(async (source): Promise<FoundRun<T>[]> => {
        // Text that reads as no key of the source's finds none of its rows by key — a source sought through e3 may
        // still match it by name where asked.
        const asked = kindQuery(query, box, source.keys);
        if (throughE3(source)) {
            const topPromise = (async (): Promise<FoundRun<T>[]> => {
                const blocks = asked === undefined ? [] : await recordMatchBlocks(source.part, asked);
                return blocks.length > 0
                    ? blocks.map((block): FoundRun<T> => ({ source, start: block.start, count: block.count, rows: undefined }))
                    : text === undefined ? [] : await namedRuns(source, text);
            })();
            const [top, sets] = await Promise.all([
                topPromise,
                source.searchSets === true && text !== undefined ? namedSetRuns(source, text) : Promise.resolve([]),
            ]);
            return [...top, ...sets];
        }
        if (asked === undefined) return [];
        if (bySeek(source)) {
            // The query as the key search's East value: fan out across String-keyed Variant cases atomically at one revision.
            const parts = expandKeyQueries(source.keys.keyType, asked);
            if (parts.length === 0) return [];
            const cmpInt = compareFor(IntegerType);
            return await awaitTracked((): option<FoundRun<T>[]> => {
                const revBefore = source.paged.revision?.();
                if (revBefore !== undefined && revBefore.type === "none") return none;
                const found: FoundRun<T>[] = [];
                let pending = false;
                for (const part of parts) {
                    const range = source.paged.seek(toSeekQuery(part));
                    if (range.type === "none") { pending = true; continue; }
                    if (range.value.found && range.value.count > 0n) {
                        found.push({ source, start: range.value.row, count: Number(range.value.count), rows: undefined });
                    }
                }
                if (pending) return none;
                const revAfter = source.paged.revision?.();
                if (revBefore !== undefined && (revAfter === undefined || revAfter.type === "none" || !stringEqual(revBefore.value, revAfter.value))) {
                    return none;
                }
                found.sort((a, b) => cmpInt(a.start, b.start));
                return some(found);
            });
        }
        const rows = await awaitTracked(source.rows);
        const all = source.matches === undefined ? keyMatches(rows, source.idOf, asked, source.keys) : source.matches(rows, asked);
        // On a scoped page, the rows its scope holds alone (#1621): the rest are no row of this page's.
        const held = await scopeHeld(source.scope, all.map(source.idOf), source.keys);
        const found = held === undefined ? all : all.filter((row) => held.has(source.idOf(row)));
        return found.length === 0 ? [] : [{ source, start: 0n, count: found.length, rows: found }];
    }));
    return runs.flat();
}

/** A found row as a list read it: its place, the builder's item, and its own source, where that source's narrowing hides it. */
interface Listed<T> {
    readonly at: number;
    readonly item: T;
    readonly own: readonly RowHiding[];
}

/** What a list reads beside what a find found ({@link listFound}). */
export interface ListOptions<T> {
    /**
     * The sources as the builder names them now: a run of a source sought through e3 is read through the one sought
     * through the same part — its hidden pick, and so its narrowing, and its read the latest, as a narrowing that moved
     * since the find lists its lines again; by default, the sources the find sought.
     */
    readonly sources?: readonly SoughtSource<T>[] | undefined;
    /** The sources the builder reads as hiding each found row, beside a source's own ({@link SearchRecordsOptions.hidings}). */
    readonly hidings?: SearchRecordsOptions<T>["hidings"];
    /** Whether the builder knows each source it names hides the row it stands on; by default it does. */
    readonly known?: boolean | undefined;
}

/**
 * A run's source, as the builder names it now: the one sought through the same part, else the one the find sought.
 *
 * @param source - The source the find sought
 * @param current - The sources as the builder names them now
 * @returns The source to read the run through
 */
function sourceNow<T>(source: RecordSought<T>, current: readonly SoughtSource<T>[] | undefined): RecordSought<T> {
    return current?.find((now): now is RecordSought<T> => throughE3(now) && Object.is(now.part, source.part)) ?? source;
}

/**
 * Where a list's row is among the rows its source's page holds, known with
 * nothing read (see the module docs): the row is a match of a source that
 * places its matches — a paged source, whose `seek` placed it, or one sought
 * through e3 by key, whose record placed it — whatever its narrowing hides. A
 * row held whole, or a match by name ({@link FoundRun.named}), has no place
 * known without reading it.
 *
 * @param runs - What the find found
 * @param row - The list's row
 * @returns Its place; `undefined` for a row the find did not find, a row held whole, and a match by name
 */
export function pickPlace<T>(runs: readonly FoundRun<T>[], row: number): bigint | undefined {
    const [stretch] = stretchesAt(runs, row, 1);
    if (stretch === undefined || stretch.run.named !== undefined || stretch.run.setField !== undefined || !(bySeek(stretch.run.source) || throughE3(stretch.run.source))) return undefined;
    return stretch.run.start + BigInt(stretch.offset);
}

/**
 * The narrowings the sources' hidden picks hold, as East prints them: what
 * tells a list's rows shown hidden under them from those of a narrowing since.
 *
 * @param sources - The sources, as the builder names them
 * @returns Their narrowings, in order
 */
function narrowingsOf<T>(sources: readonly SoughtSource<T>[]): string {
    return sources.map((source) => {
        const where = throughE3(source) ? source.pick?.where : undefined;
        return where === undefined ? "-" : printWhere(where);
    }).join("\n");
}

/** What the box last listed of a find: each line's row, by its place in the list, as the sources' narrowings stood. */
interface Shown<T> {
    /** The find. */
    readonly runs: readonly FoundRun<T>[];
    /** The narrowings the sources' hidden picks held as it was listed ({@link narrowingsOf}). */
    readonly narrowings: string;
    /** The rows, by their place in the list. */
    readonly rows: Map<number, Found<T>>;
}

/**
 * Which of the rows a list read of a source its narrowing hides, as far as is
 * known, asked of e3 with which choices hide those it does (its hidden pick):
 * over the rows the list read, where they carry them (`askListed` for a key
 * run, whose rows stand together in the base page, or `askIds(..., true)` for
 * a named run, whose rows stand apart there) — known at once — else by their
 * keys (`askIds`), known once the answers land, which move the pick. Nothing
 * is asked with no pick, or a narrowing that holds no choice.
 *
 * @param source - The source
 * @param from - The list's first row of it, among the rows its page holds (for a key run)
 * @param rows - The rows read
 * @param named - Whether the rows were read from a named run rather than the base page
 * @returns For each row, whether its narrowing hides it: `undefined` while it is not known
 */
async function hidesListed<T>(source: RecordSought<T>, from: bigint, rows: readonly RecordRow[], named = false): Promise<readonly (boolean | undefined)[]> {
    const { pick, part } = source;
    const where = pick?.where;
    if (pick === undefined || where === undefined || where.size === 0) return rows.map(() => false);
    // Deduplicate joined rows by primary key so Set fan-out runs with multiple matches on one record ask e3 once per record.
    const uniqueJoined: { readonly key: unknown; readonly row: unknown }[] = [];
    const joinedIndex = new Map<string, number>();
    for (const { id, key, row } of rows) {
        if (row === undefined || joinedIndex.has(id)) continue;
        joinedIndex.set(id, uniqueJoined.length);
        uniqueJoined.push({ key, row });
    }
    const within = uniqueJoined.length === 0 ? [] : await awaitTracked(() => recordSliceWithin(part, where, uniqueJoined));
    // Whether the narrowing holds each row read, in order: one the list read no row of is asked of by its key.
    const holds = rows.map(({ id, row }) => (row === undefined ? true : within[joinedIndex.get(id)!]!));
    if (named) {
        // Named rows stand apart in the base page, so ask by their ids rather than re-reading a contiguous base stretch.
        const hiddenIds = [...new Set(rows.flatMap(({ id, row }, i) => (row !== undefined && !holds[i] ? [id] : [])))];
        if (hiddenIds.length > 0) pick.rows.askIds(hiddenIds, true);
    } else {
        pick.rows.askListed(Number(from), rows.map(({ id }) => id), holds);
    }
    const unread = [...new Set(rows.flatMap(({ id, row }) => (row === undefined ? [id] : [])))];
    if (unread.length > 0) pick.rows.askIds(unread);
    return rows.map(({ id, row }, i) => (row === undefined ? pick.rows.stateOf(id)?.hidden : !holds[i]));
}

/**
 * Each entry's place among the rows its source's page holds — the record's own,
 * or its scope's (#1621) — every entry asked in one turn.
 *
 * @param source - The source
 * @param entries - The entries read from a named run
 * @returns Each entry's place, in order
 */
async function placedOf<T>(source: RecordSought<T>, entries: readonly RecordSliceEntry[]): Promise<bigint[]> {
    if (entries.length === 0) return [];
    const { part, keys } = source;
    const scoped = recordSliceScoped(part);
    const base = recordSliceBase(part);
    // Deduplicate by primary key so Set fan-out runs matching several elements on one record place it once.
    const unique: { readonly id: string; readonly entry: RecordSliceEntry }[] = [];
    const indexById = new Map<string, number>();
    const entryIds = entries.map((entry) => {
        const id = keys.textOf(entry.key);
        if (!indexById.has(id)) {
            indexById.set(id, unique.length);
            unique.push({ id, entry });
        }
        return id;
    });
    const uniquePlaces = await awaitTracked(() => {
        const asked = unique.map(({ id, entry }): option<bigint> => {
            if (!scoped) {
                const place = recordSlicePosition(part, base, entry.key, entry.row?.type === "some" ? entry.row.value : undefined);
                return place.type === "none" ? none : some(place.value ?? 0n);
            }
            const blocks = recordSliceKeySearch(part, { key: keys.text ? printString(id) : id });
            return blocks.type === "none" ? none : some(blocks.value[0]?.row ?? 0n);
        });
        const places: bigint[] = [];
        for (const place of asked) {
            if (place.type === "none") return none;
            places.push(place.value);
        }
        return some(places);
    });
    return entryIds.map((id) => uniquePlaces[indexById.get(id)!]!);
}

/**
 * Reads the rows `[row, row + limit)` of what a find found, as a list shows them
 * (see the module docs): a source sought through e3 a page of the rows its page
 * holds at a time — or of a named run's narrowing, placing each row among the
 * page's rows — each read as the builder reads it now, its place there with
 * it, and which its narrowing now hides asked of e3; a paged source a page of
 * its rows at a time, by their place; a source read whole's matches as they
 * were found; and what hides each row, the builder's sources beside a source's
 * own.
 *
 * @param runs - What the find found
 * @param row - The list's first row
 * @param limit - How many rows
 * @param options - The sources as the builder names them now, and the sources it reads as hiding a row
 * @returns Each row found, at its place in the list, in order: one a source lists nothing of leaves its place
 */
export async function listFound<T>(runs: readonly FoundRun<T>[], row: number, limit: number, options: ListOptions<T> = {}): Promise<Found<T>[]> {
    const { sources: current, hidings, known = true } = options;
    const stretches = await Promise.all(stretchesAt(runs, row, limit).map(async ({ run, offset, n, at }): Promise<Listed<T>[]> => {
        const { source: sought, named, setField } = run;
        const from = run.start + BigInt(offset);
        if (bySeek(sought)) {
            const page = await awaitTracked(() => sought.page(from, BigInt(n)));
            return page.slice(0, n).map((item, i) => ({ at: at + i, item, own: NO_HIDINGS }));
        }
        if (!throughE3(sought)) return (run.rows ?? []).slice(offset, offset + n).map((item, i) => ({ at: at + i, item, own: NO_HIDINGS }));
        const source = sourceNow(sought, current);
        const indirect = named !== undefined || setField !== undefined;
        const entries = setField !== undefined
            ? await awaitTracked(() => recordSliceSetPrefixPage(source.part, setField.field, setField.text, from, BigInt(n)))
            : named === undefined
                ? await awaitTracked(() => recordSliceBasePage(source.part, from, BigInt(n)))
                : await awaitTracked(() => recordSlicePage(source.part, { where: named, area: none }, from, BigInt(n))) as readonly RecordSliceEntry[];
        const places = indirect ? await placedOf(source, entries) : undefined;
        const rows = entries.map((entry, i): RecordRow => {
            const matched = setField === undefined ? undefined : setMatchValue(source.part, entry, setField.field);
            return {
                id: source.keys.textOf(entry.key), key: entry.key, row: entry.row?.type === "some" ? entry.row.value : undefined, entry,
                place: places === undefined ? from + BigInt(i) : places[i]!,
                ...(setField !== undefined && matched !== undefined ? { setMatch: { field: setField.field, value: matched } } : {}),
            };
        });
        const hides = await hidesListed(source, from, rows, indirect);
        const items = await Promise.all(rows.map((listed) => awaitTracked(() => source.read(listed))));
        return items.flatMap((item, i): Listed<T>[] => (item.type === "none" ? [] : [{
            at: at + i, item: item.value, own: hides[i] === true && source.pick !== undefined ? [{ pick: source.pick, id: rows[i]!.id }] : NO_HIDINGS,
        }]));
    }));
    const listed = stretches.flat();
    const more = hidings === undefined ? undefined : await hidings(listed.map(({ item }) => item));
    if (more !== undefined) askHiding(more.flat(), known);
    return listed.map(({ at, item, own }, i) => ({ at, item, hidden: hiddenOf([...own, ...(more?.[i] ?? NO_HIDINGS)]) }));
}

/**
 * What tells the box its matches are read from another state (see the module
 * docs): each source's record's revision and its page's scope, each paged
 * source's snapshot, each source read whole's token — tracked, so a window the
 * builder reads moves none of it — and what else the builder names.
 *
 * @param sources - The sources
 * @param by - What else the matches are read from, each another object as it moves
 * @returns A number that moves as any of them does
 */
function useSoughtMoves<T>(sources: readonly SoughtSource<T>[], by: readonly unknown[]): number {
    // A source that has not said is `-`: what it says then moves the box, as any move does.
    const readTokens = useCallback(() => sources.map((source): string => {
        const token = soughtToken(source);
        return token.type === "some" ? token.value : "-";
    }).join("\n"), [sources]);
    const { result } = useTrackedEvaluation(readTokens);
    return useMoves([result.ok ? result.value : "", ...by]);
}

/**
 * Where a key is among a builder's rows, as the box seeks it (see the module
 * docs), for a builder that goes to a row by its key alone — the Sheet's Go to
 * issue: the place of the first match, among the rows its page holds of a
 * source sought through e3, or among a paged source's own rows. The latest ask
 * alone answers: an older one, one whose sources moved between the ask and
 * the answer — their records' revisions or their pages' scopes, a paged
 * source's snapshot, as each stood once it had said — and one the builder let
 * go of as it unmounted answer `undefined`, as one that finds nothing does.
 *
 * @param sources - The sources, in the builder's order
 * @returns What seeks a query, answering its first match's place; `undefined` with no source to seek
 */
export function useSeekPlace<T>(sources: readonly PlacedSource<T>[]): ((query: DatasetKeyQuery) => Promise<bigint | undefined>) | undefined {
    // What an ask reads, and what it is checked against as it answers: the sources as the builder names them now.
    const sourcesNow = useRef(sources);
    useLayoutEffect(() => { sourcesNow.current = sources; });
    const asked = useRef(0);
    useEffect(() => () => { asked.current++; }, []);
    const seek = useCallback(async (query: DatasetKeyQuery): Promise<bigint | undefined> => {
        const mine = ++asked.current;
        const sought = sourcesNow.current;
        const at = await soughtAtNow(sought);
        const [first] = await searchRuns(sought, query, boxKeyType(sought.map((source) => source.keys)));
        const now = await soughtAtNow(sourcesNow.current);
        return mine !== asked.current || !stringEqual(now, at) ? undefined : first?.start;
    }, []);
    return sources.length === 0 ? undefined : seek;
}

/**
 * A builder's Search Records, for the shared key search's toolbar item (see
 * the module docs).
 *
 * @param options - The builder's sources, its lines, its pick and what else its matches and lines read
 * @returns The box's source; `undefined` with no source to seek
 */
export function useSearchRecords<T>(options: SearchRecordsOptions<T>): KeySearchSource | undefined {
    const { resetKey, sources, noMatchesText, requeryBy, relistBy } = options;
    // What a find reads, and whom a pick tells: the latest — the box calls what it captured before a find answered.
    const latest = useRef(options);
    useLayoutEffect(() => { latest.current = options; });
    const box = useMemo(() => searchBox(sources), [sources]);
    const keyBox = useMemo(() => boxKeyType(sources.map((source) => source.keys)), [sources]);
    // What the last find found; a find answered after a newer one was asked finds nothing here.
    const found = useRef<readonly FoundRun<T>[]>([]);
    const asked = useRef(0);
    // The latest pick: a newer pick, a new query or a clear leaves one on its way behind.
    const picked = useRef(0);
    const find = useCallback(async (query: DatasetKeyQuery, again?: boolean): Promise<DatasetKeyMatchRange> => {
        // A new query takes the last pick's place; one asked again, as what its matches are read from moved, leaves it —
        // and so does the browse an empty box lists as it opens, which asks nothing of the viewer's: a phone's view of the
        // box opened again before a pick's row lands leaves the pick on its way.
        if (again !== true && !browsing(query)) {
            picked.current++;
            latest.current.onCleared?.();
        }
        const mine = ++asked.current;
        const sought = latest.current.sources;
        const runs = await searchRuns(sought, query, searchBox(sought), true);
        if (mine === asked.current) found.current = runs;
        return foundRange(runs);
    }, []);
    // What the box last listed of the find, as the narrowings stood: a pick of a row it showed hidden goes as it showed it.
    const shown = useRef<Shown<T> | undefined>(undefined);
    // A list reads each source as the builder names it now: a narrowing that moved since the find is the one asked.
    const listed = useCallback((runs: readonly FoundRun<T>[], row: number, limit: number): Promise<Found<T>[]> => {
        const { sources: now, hidings, hidingsKnown } = latest.current;
        return listFound(runs, row, limit, { sources: now, hidings, known: hidingsKnown });
    }, []);
    const listRange = useCallback(async (row: number, limit: number) => {
        const runs = found.current;
        const narrowings = narrowingsOf(latest.current.sources);
        const rows = await listed(runs, row, limit);
        // Kept while the find and the narrowings it was listed under stand, each listing of them adding its rows.
        if (Object.is(found.current, runs) && stringEqual(narrowingsOf(latest.current.sources), narrowings)) {
            let kept = shown.current;
            if (kept === undefined || !Object.is(kept.runs, runs) || !stringEqual(kept.narrowings, narrowings)) {
                kept = { runs, narrowings, rows: new Map() };
                shown.current = kept;
            }
            for (const hit of rows) kept.rows.set(hit.at, hit);
        }
        const { line } = latest.current;
        return rows.map((hit) => ({ row: hit.at, ...line(hit, rows) }));
    }, [listed]);
    const jump = useCallback((row: number, how: KeySearchJump) => {
        const turn = ++picked.current;
        const current = () => turn === picked.current;
        // A builder that goes to a row by its place, naming no other source as hiding one: told at once, with nothing read —
        // a row the box showed hidden under the narrowing as it stands as the list read it, what hides it with it; any
        // other by its place, where the builder shows a row its narrowing hides there, and a window it cannot read.
        const { onPickPlace, hidings, sources: now } = latest.current;
        if (onPickPlace !== undefined && hidings === undefined) {
            const was = shown.current;
            const hit = was !== undefined && Object.is(was.runs, found.current) && stringEqual(was.narrowings, narrowingsOf(now)) ? was.rows.get(row) : undefined;
            if (hit?.hidden !== undefined) {
                latest.current.onPick(hit, { how, current });
                return;
            }
            const place = pickPlace(found.current, row);
            if (place !== undefined) {
                onPickPlace(place, { how, current });
                return;
            }
        }
        void listed(found.current, row, 1).then(([hit]) => {
            if (hit !== undefined && current()) latest.current.onPick(hit, { how, current });
        }).catch((error: unknown) => { console.error(`[${latest.current.name}] Search Records could not read the row it found:`, error); });
    }, [listed]);
    const clear = useCallback(() => {
        asked.current++;
        picked.current++;
        found.current = [];
        shown.current = undefined;
        latest.current.onCleared?.();
    }, []);
    // A box the builder names as another starts again, empty: what the last one found, and a find or a pick of its on
    // their way, are the last one's.
    const boxOf = useRef(resetKey);
    useLayoutEffect(() => {
        if (stringEqual(boxOf.current, resetKey)) return;
        boxOf.current = resetKey;
        clear();
    }, [resetKey, clear]);
    // The box asks its query again as what its matches are read from moves.
    const requery = useSoughtMoves(sources, requeryBy ?? NOTHING);
    // It lists its lines again as e3 says what hides a row and as a source's narrowing moves — each pick another object
    // then — and as what else the builder's lines read moves.
    const picks = sources.flatMap((source) => (throughE3(source) && source.pick !== undefined ? [source.pick] : []));
    const relist = useRelist(picks, relistBy ?? NOTHING);
    const allCases = variantKeyCases(keyBox);
    const allStringVariant = allCases !== null && allCases.length > 0 && variantStringCases(keyBox).length === allCases.length;
    const browse = (sameType(keyBox, STRING_KEYS.keyType) || allStringVariant) ? BROWSE_QUERY : undefined;
    const any = sources.length > 0;
    return useMemo(() => (any ? {
        resetKey, requery, relist, keyType: box, find, listRange, jump, clear, browseQuery: browse, noMatchesText,
    } : undefined), [any, resetKey, requery, relist, box, find, listRange, jump, clear, browse, noMatchesText]);
}
