/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * React integration for a sheet's editing — the shared editing session's hook
 * (`useEditSession`, #879) with the sheet's own gestures (its wire edits,
 * composed into one transaction, with any writes to the drafts' fields a
 * builder's inspector makes beside them, #1188, and the seeds a dropped
 * template's new entry takes, #1187) and its local layer over the resident
 * rows — what a Save landed among it, over the rows read before the Save,
 * until their source reads them again; and a row changed here that the rows,
 * read again, hold no more — another session removed it — standing where it
 * stood until its session has read it by its key (`standing-rows.ts`). Over a
 * record whose rows' keys the app builds from them (`rowKey`,
 * east-workspace#1709), each gesture leaves every row it made or changed under
 * the key its row builds — a row it moved standing in the place of the row it
 * was, until its source reads it again.
 *
 * @packageDocumentation
 */
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
    OptionType, StringType, decodeBeast2For, defaultValue, encodeBeast2For, equalFor, fromEastTypeValue, isVariant, none, some, variant,
    type EastType, type ValueTypeOf, type option,
} from "@elaraai/east";
import { Sheet, SheetEditingType } from "@elaraai/e3-ui/internal";
import type { RecordSliceBindType } from "@elaraai/east-ui/internal";
import { fieldBreachIssue, getSomeorUndefined, useEditSession, type EntryKeys } from "@elaraai/east-ui-components";
import { boundedReadiness, editWindow, normalizeDraft, prepareRecordSliceSave, recordSliceReadEntries, standingBeforeSave } from "@elaraai/east-ui-components/internal";
import { authorReadiness } from "./readiness.js";
import { createDraftCodec, shownDrafts, type ShownDrafts } from "./shown-drafts.js";
import { entryBreaches, type SheetBounds } from "./bounds.js";
import { sheetDayOf } from "./day.js";
import { noteDraftDays } from "./draft-days.js";
import { SHEET_PAGE_SIZE } from "./paging.js";
import { entriesByKeyOf, readSinceAnswerOf } from "../platform/paged-runtime.js";
import { builtKeyOrigins, settleBuiltKeys, type TouchedEntry } from "../shared/built-keys.js";
import { newsOf, useLatestOf } from "../shared/use-latest.js";
import { SheetRefused, prepareCreation, unsetField } from "./creation.js";
import { useSheetKeys } from "./key-order.js";
import { rowLock } from "../shared/lock.js";
import { closedOver } from "./standing-rows.js";
import { drawnRows, type DrawnRows, type Lay } from "./drawn-drafts.js";
import type { EntryVersion, EntryUpdate, Origin, Placement, SheetTransactions } from "./transactions.js";
import type { SheetEditValue, SheetPagedSourceValue, SheetRowValue } from "./values.js";

type Editing = ValueTypeOf<typeof SheetEditingType>;
const stringEqual = equalFor(StringType);
const encodeWire = encodeBeast2For(Sheet.Types.Row);
const NO_ROWS: readonly SheetRowValue[] = [];
const NO_POSITIONS: readonly number[] = [];
const NO_MOVES: ReadonlyMap<string, string> = new Map();
/** A row as the Sheet's `project` answers it. */
const decodeRow = decodeBeast2For(Sheet.Types.Row);
const absent: EntryVersion = { draft: undefined, wire: undefined, place: none };
const samePlace = equalFor(OptionType(Sheet.Types.EntryPlacement));
/** A wire row's id — the entry it projects. */
const sheetRowId = (row: SheetRowValue): string => row.id;

/** A projection of the transaction session over currently resident source rows. */
export interface LocalLayer {
    edits: ReadonlyMap<string, SheetRowValue>;
    appended: readonly SheetRowValue[];
    removed: ReadonlySet<string>;
    placements: ReadonlyMap<string, Placement>;
}
export const EMPTY_LAYER: LocalLayer = { edits: new Map(), appended: [], removed: new Set(), placements: new Map() };

/**
 * How the rows a sheet draws were read: the revision their source is read at
 * now, and which rows were read before it — standing in until their own read
 * lands (#851). What a Save landed is drawn over such rows as it left them
 * (`EditSession.landed`), never as they were before it.
 */
export interface SheetRowsRead {
    /** The revision the source is read at now; `undefined` while it names none. */
    readonly revision: string | undefined;
    /** Whether the row drawn at a source position was read before that revision — given none, any row that may yet be drawn. */
    readonly before: (position: number | undefined) => boolean;
    /**
     * How many rows the source holds, counted at that revision; `undefined` while its count there is not known. What
     * tells a source's last row, gone from it, from a row whose page was let go (`standing-rows.ts`).
     */
    readonly total?: number | undefined;
}

/**
 * One entry, rewritten in the gesture that writes its cells (#1188) — given
 * the entry's version as the gesture's wire events left it, its new version:
 * a field no column shows, set on its draft; a duplicate's whole draft
 * copied, beside the wire row it was copied with.
 */
export type DraftEdit = (version: EntryVersion) => EntryVersion;

/**
 * The seeds a gesture's new entries take in place of `newRow`'s and
 * `newGroup`'s (#1187): a dropped template's — the constructor's defaults with
 * the template's fields over them, built by the same code.
 */
export interface SheetSeeds {
    /** A new row's (a new line's) seed. */
    newRow?: Editing["newRow"] | undefined;
    /** A new group's seed, with its lines. */
    newGroup?: Editing["newGroup"] | undefined;
}

/** What {@link useSheetEditing} hands a sheet: its session, the layer over its rows, and its gesture recorder. */
export interface SheetEditingResult {
    /** The session. */
    session: SheetTransactions;
    /** The session's edits over the resident rows. */
    layer: LocalLayer;
    /**
     * Each entry the layer draws as a Save sent it — committed and not yet read back, or landed — by the revision it was
     * drafted at: a count read there holds nothing of it, and one read since holds it already (#1536). `undefined` for
     * one held from no revision (`LandedEntry.from`): a count read at a revision is the source's own.
     */
    savedFrom: ReadonlyMap<string, string | undefined>;
    /**
     * Aggregate a gesture's wire edits, the draft edits beside them (by
     * entry), and the seeds its new entries take, into one transaction.
     * Answers whether the session recorded it. A gesture that names itself — an action taken (#1477), `Mark Done` —
     * gives its `label`; else the label is the origin's. A gesture that `joins` the last one — recorded with the same
     * key — is one step with it (a phone's cell editor, `Mobile Sheet Spec.md` SH10.1). A gesture with a new entry, or
     * a new line, the app left a field of empty that no person can set (#1536) throws {@link SheetRefused}, and nothing
     * is drafted; so does one that would leave a row under a key another row stands under, or whose key fails as it is
     * built, where the app builds a row's key from the row (`rowKey`). An entry the sheet no longer draws — scrolled out of the rows read, or out of a narrowing's — begins
     * from the version a host `held` of it while it was drawn (#1579): what removing a row ticked there takes.
     */
    record: (events: readonly SheetEditValue[], placements?: ReadonlyMap<string, Placement>, originOverride?: Origin, draftEdits?: ReadonlyMap<string, DraftEdit>, seeds?: SheetSeeds, label?: string, joins?: string, held?: ReadonlyMap<string, EntryVersion>) => boolean;
    /**
     * Record entry versions a gesture computed whole — the optimiser's answer
     * (#1409), each entry's draft and wire row given — as one transaction of
     * the origin and label named. Answers whether the session recorded it.
     * They are an edit like any other (east-workspace#1709, ruling 14): where the app builds a row's key from the row
     * (`rowKey`), each stands under the key its row builds — an answer that changes what a row's key reads moves the row —
     * and versions that would leave a row under a key another row stands under, or whose key fails as it is built, throw
     * {@link SheetRefused}, and nothing is drafted, as for a gesture's.
     */
    recordVersions: (updates: readonly EntryUpdate[], origin: Origin, label: string) => boolean;
    /**
     * An entry's version before any gesture: the session's; else, for one a Save landed that the rows have still to read,
     * the version the Save left (#1583); else the source's, lifted into its draft.
     */
    original: (id: string) => EntryVersion;
    /** Each drafted entry's draft, encoded. */
    drafts: Map<string, Uint8Array>;
    /**
     * Each entry the layer draws from a draft, and its draft encoded: the session's, and what a Save landed among the
     * rows read before it — what a sheet's cells from data are read over (#1559).
     */
    layerDrafts: { readonly entries: ReadonlyMap<string, EntryVersion>; readonly drafts: ReadonlyMap<string, Uint8Array> };
    /** What the sheet remembers of its rows as they are drawn (`drawn-drafts.ts`); `undefined` for one that lists no colourings. */
    rowsDrawn: DrawnRows | undefined;
    /**
     * Whether an entry is drawn from the session's version of it, drafted or as a Save landed it: else as its source's
     * row, one it holds none of, or drafted and Saved, or took back.
     */
    isDrafted: (id: string) => boolean;
    /**
     * The drafts an author's callbacks read the rows over (#1599): each row as its person sees it — the layer's draft of
     * it, else the entry its window was read with — never an entry read on its own at the revision now.
     */
    shown: ShownDrafts;
    /**
     * An entry's wire row as the record would show its draft — the Sheet's own `project` (#1475): what a gesture whose
     * cells a rule reads (an action's summary) draws at once; `prior` while the draft is not complete.
     */
    project: (id: string, draft: unknown, prior: SheetRowValue | undefined) => SheetRowValue | undefined;
    /**
     * Several entries of the source's record read by their keys, as a Save's confirmation reads them (#1596) — what an
     * optimiser's answer reads a row the sheet does not hold by, before its change lands (east-workspace#1622, rule 8).
     * A tracked read: each entry, `none` for one the record does not hold, by its id; none while the read is on its way;
     * `undefined` from a reader that reads none together. `undefined` for a source whose rows the sheet holds whole,
     * which holds every row there is.
     */
    readByKeys: ((ids: readonly string[]) => option<ReadonlyMap<string, option<unknown>>> | undefined) | undefined;
    /**
     * Each entry the last gesture to move one put under another key, by the key it left — over a record whose rows' keys
     * the app builds from them (`rowKey`), where the gesture made a row or changed what a row's key reads — or the last
     * Undo or Redo of such a gesture put back under the key it had, whichever came last. What the ring keeps to its row
     * by.
     */
    moved: ReadonlyMap<string, string>;
    /**
     * The key an entry stands under since the last gesture recorded: another than `id` where that gesture put it there
     * — a row it made under a made-up key, which stood under it for the gesture alone — else `id` itself.
     */
    under: (id: string) => string;
    /** Editing is available now. */
    available: boolean;
    /** The session's version. */
    version: number;
}

/**
 * Bind decoded callbacks and retain unresolved requests through remounts.
 *
 * @param declared - The decoded editing declaration
 * @param source - The windowed source — a session edits it only when it is pinned
 * @param rows - The source's resident rows
 * @param positions - Each resident row's source position — a failed window before it does not move it (#853)
 * @param storageKey - The view's key
 * @param recordSlice - The record query's primary-entry reader, independent of its narrowed windows
 * @param replacing - Displayed rows belong to the previous query and cannot be edited
 * @param retained - Displayed rows stand in while a key's far jump is read (#1398, CL10): the source's own rows, which
 *   the session still holds, but they take no gesture until the jump's rows replace them
 * @param mint - On a sheet with loose rows between its groups (#846), mints a new line's id field — the field a loose row is identified by
 * @param noun - The host's word for a group: what a refused new group is called (#1536)
 * @param day - The day a column from data writes its cells at (#1559) — the sheet's, which it reads them at; else the
 *   day each gesture is made on
 * @param rowsRead - How the rows were read, where they are read apart from a Save's confirmation — a paged source's
 *   pages, read again at the revision it committed: what the Save landed is drawn over the rows read before it until
 *   they are read again. Without it the rows are the source's as it is, and a Save's entries are theirs at once.
 * @param keys - How a new row is keyed (#1583): the rule the session makes each new row's key by, and makes it another
 *   by where another write adds its own row under it meanwhile; a key the session did not make keeps the two rows a
 *   conflict to choose between
 * @param bounds - The inspector's numbers held to bounds (#1585): an entry a draft changed waits for Save while one is
 *   outside them, as while a field is still missing; `undefined` holds none
 * @param rowsId - The id of the windowed source that gives the rows, no narrowing printed into it: what a Save's entries
 *   are read back by key through where no record Slice gives them (#1596)
 * @param autosave - Whether the builder's Autosave begins on, as its author says; off unless given
 * @param entryOf - The stored entry the window standing at a row's source position read with it (#1599), where the
 *   sheet's windows carry theirs — the pages', or the lens's: what a gesture on a row the sheet shows begins from while
 *   its window is read again, after a Save or another session's write, never a read at the revision the source reads
 *   at now, which is on its way
 * @param notesDays - Whether the host picks the day the sheet reads its cells at, and says where a draft stands at a day
 *   it does not show (east-workspace#1844): each gesture's entries are noted at the day it was made at, and an answer's
 *   at the day it landed (`draft-days.ts`); off unless given
 * @param colored - Whether the sheet lists colourings (east-workspace#2172), which read each row as it is drawn: what
 *   it was drawn from is remembered for them, and for a sheet that lists none nothing is; off unless given
 * @returns The session, its layer and gesture recorder, the drafts, and whether editing is available
 */
export function useSheetEditing(declared: Editing, source: SheetPagedSourceValue | undefined, rows: readonly SheetRowValue[], positions: readonly number[], storageKey: string, mint?: () => string, recordSlice?: ValueTypeOf<RecordSliceBindType>, replacing = false, retained = false, noun?: string, day?: Date, rowsRead?: SheetRowsRead, keys?: EntryKeys, bounds?: SheetBounds, rowsId?: string, autosave?: boolean, entryOf?: (id: string, at: number) => Uint8Array | undefined, notesDays = false, colored = false): SheetEditingResult {
    const currentRows = replacing ? NO_ROWS : rows;
    const currentPositions = replacing ? NO_POSITIONS : positions;
    const editing = useMemo(() => recordSlice === undefined ? declared : { ...declared, sourceId: recordSlice.sourceId }, [declared, recordSlice]);
    // The session the bounds read each entry's original through, once it is made.
    const sessionRef = useRef<SheetTransactions | undefined>(undefined);
    // The entry-to-draft codec and per-entry lifted memo stay alive across window updates for one editing declaration (east-workspace#1946).
    const draftCodec = useMemo(() => createDraftCodec(editing), [editing]);
    // The entry of a row the sheet shows, by its place among the rows it shows: its own window's. None while the rows
    // shown are another query's, which the session holds none of.
    const shownEntry = useMemo(() => (entryOf === undefined || replacing ? undefined : entryOf), [entryOf, replacing]);
    // Each row's own draft, for the callbacks that read the rows around the one they are for (#1599).
    const shown = useMemo(() => shownDrafts(editing, shownEntry, draftCodec), [editing, shownEntry, draftCodec]);
    // What a Save landed that the rows have still to read, as a check asks for it: set below, once the session is made.
    const landedRef = useRef<() => Iterable<readonly [string, { readonly after: EntryVersion }]>>(() => []);
    // The author's checks, and each changed entry's numbers outside their bounds (#1585), each named at its cell. They
    // read every row as the grid shows it: the entry its window was read with, and what a Save landed over the rows
    // read before it.
    const ready = useMemo(() => {
        const author = authorReadiness(editing, currentRows, currentPositions, source !== undefined, shown.base, () => landedRef.current());
        if (bounds === undefined) return author;
        const lines = getSomeorUndefined(editing.children);
        return boundedReadiness(fromEastTypeValue(editing.draftType), (id, held) => entryBreaches(bounds, held, lines).map(({ line, at, breach }) =>
            fieldBreachIssue(breach, { entry: id, row: line === undefined ? undefined : BigInt(line), field: at })), () => sessionRef.current?.originals, author);
    }, [editing, currentRows, currentPositions, source, bounds, shown]);
    // What the rows are drawn from, for the colourings that read them so (`drawn-drafts.ts`): the one switch of it.
    const rowsDrawn = useMemo(() => (colored ? drawnRows(fromEastTypeValue(editing.draftType)) : undefined), [colored, editing]);
    // A draft the session made itself — carried over to the record's newer value, or settled — drawn as the record
    // would show its entry (the Sheet's own `project`); a draft not yet complete keeps the row it had.
    const wireOf = useMemo(() => {
        const draftType = fromEastTypeValue(editing.draftType);
        const encodeEntry = encodeBeast2For(editing.entryType) as (entry: unknown) => Uint8Array;
        return (id: string, draft: unknown, prior: SheetRowValue | undefined): SheetRowValue | undefined => {
            const entry = normalizeDraft(draftType, draft, id).domain;
            if (entry === undefined) {
                if (prior !== undefined) rowsDrawn?.kept(prior, draft);
                return prior;
            }
            const row = decodeRow(editing.project(encodeEntry(entry), id)) as SheetRowValue;
            rowsDrawn?.made(row, draft);
            return row;
        };
    }, [editing, rowsDrawn]);
    // An entry under a key, over a record whose entries hold their own key in a field: its draft and its row with the
    // key there, as the sheet's own `underKey` gives them. None where the record has no such field.
    const keyedAs = useMemo(() => {
        const under = getSomeorUndefined(editing.underKey);
        if (under === undefined) return undefined;
        const draftType = fromEastTypeValue(editing.draftType);
        const [encodeDraft, decodeDraft] = [encodeBeast2For(draftType), decodeBeast2For(draftType)];
        return (id: string, version: EntryVersion): EntryVersion => {
            if (version.draft === undefined || version.wire === undefined) return version;
            const keyed = under(encodeDraft(version.draft), encodeWire(version.wire), id);
            const moved: EntryVersion = { draft: decodeDraft(keyed.draft), wire: decodeRow(keyed.row) as SheetRowValue, place: version.place };
            rowsDrawn?.moved(version, moved);
            return moved;
        };
    }, [editing, rowsDrawn]);
    // A new row the session makes another key — another write having added its own under the first (#1583) — goes on
    // under it whole: its draft's identity field, where its draft holds one, its record's key field, and its row with it.
    const underKey = useMemo(() => {
        const idField = editing.idField.type === "some" ? editing.idField.value : undefined;
        return (next: string, version: EntryVersion): EntryVersion => {
            const held = version.draft;
            const fields = (isVariant(held) ? held.value : held) as Record<string, unknown>;
            const renamed = idField !== undefined && idField in fields ? { ...fields, [idField]: variant("value", next) } : fields;
            const draft = isVariant(held) ? variant(held.type, renamed) : renamed;
            const prior = version.wire === undefined ? undefined : { ...version.wire, id: next };
            rowsDrawn?.moved(version, { draft, wire: prior, place: version.place });
            const moved: EntryVersion = { draft, wire: wireOf(next, draft, prior), place: version.place };
            return keyedAs?.(next, moved) ?? moved;
        };
    }, [editing, wireOf, keyedAs, rowsDrawn]);
    // The key an entry's row builds, where the app builds a row's key from the row (`rowKey`): from the entry as far as its
    // draft holds it, each field still empty read as its type's empty value — so a row is keyed from the gesture that
    // makes it, whatever of it is typed first.
    const builtKey = useMemo(() => {
        const build = getSomeorUndefined(editing.rowKey);
        if (build === undefined) return undefined;
        const draftType = fromEastTypeValue(editing.draftType);
        const entryType = fromEastTypeValue(editing.entryType);
        const encodeEntry = encodeBeast2For(editing.entryType) as (entry: unknown) => Uint8Array;
        const filled = (type: EastType, held: unknown): unknown => {
            if (held === undefined) return defaultValue(type);
            if (type.type === "Struct") return Object.fromEntries(Object.entries(type.fields).map(([name, field]) => [name, filled(field, (held as Record<string, unknown>)[name])]));
            if (type.type === "Array") return (held as unknown[]).map((item) => filled(type.value, item));
            return held;
        };
        return (id: string, draft: unknown): string => build(encodeEntry(filled(entryType, normalizeDraft(draftType, draft, id).held)));
    }, [editing]);
    const rowKeys = useSheetKeys(editing);
    // Each entry a gesture leaves goes under the key its row builds, in the gesture, by the one rule every builder
    // follows (`../shared/built-keys.ts`). A key another row stands under, and one that fails as it is built, refuse the
    // whole gesture, and the footer says why, naming the entry refused, which the grid marks where it draws it. Answers
    // each entry moved, by the key it left.
    const rekey = useCallback((updates: Map<string, TouchedEntry<SheetRowValue>>, startOf: (id: string) => EntryVersion): ReadonlyMap<string, string> => {
        if (builtKey === undefined) return NO_MOVES;
        const settled = settleBuiltKeys(updates, {
            holds: (version) => version.draft !== undefined,
            build: (id, version) => builtKey(id, version.draft),
            original: startOf,
            underKey,
        });
        if (!("refused" in settled)) return settled.all;
        const { id, why } = settled.refused;
        if ("failed" in why) console.error("[Sheet] a row's key could not be built from the row:", why.failed);
        // The entry refused, where it stood before the gesture: one its fields would have moved. A row the gesture would
        // have added stood nowhere, and names none.
        const row = updates.get(id)?.before.draft !== undefined ? id : undefined;
        throw new SheetRefused({ id: "keyRefused", what: editing.children.type === "some" ? "group" : "row", noun, why: "taken" in why ? { taken: rowKeys.drawnOfText(why.taken) } : why, row });
    }, [builtKey, underKey, noun, editing, rowKeys]);
    // What the last gesture recorded moved, for a caller that holds a row by the key it made it under; and the last
    // gesture's that moved any, which the ring follows.
    const lastMoves = useRef<ReadonlyMap<string, string>>(NO_MOVES);
    const [moved, setMoved] = useState<ReadonlyMap<string, string>>(NO_MOVES);
    const under = useCallback((id: string): string => lastMoves.current.get(id) ?? id, []);
    // Where no record Slice gives the rows, a Save's entries are read by key from the source's own rows (#1596).
    const entriesByKey = useMemo(() => (rowsId === undefined || editing.keyType.type !== "some" ? undefined
        : entriesByKeyOf(rowsId, fromEastTypeValue(editing.keyType.value), fromEastTypeValue(editing.entryType))), [rowsId, editing.keyType, editing.entryType]);
    // Whether the workspace has read the source's record since its last write from here was answered: a Save's answer
    // that comes after its pages have moved on never puts them back at the revision it names (#1599).
    const sourceId = source?.id;
    const followed = useMemo(() => (sourceId === undefined ? undefined : readSinceAnswerOf(sourceId)), [sourceId]);
    // Only a PINNED source names the revision a session's base is (#880): an
    // unpinned one leaves the session without a base, so nothing is drafted —
    // and the factory refuses such a source an apply.
    const pinned = useMemo(() => {
        if (source === undefined) return undefined;
        const { revision, refresh } = source;
        return revision !== undefined && refresh !== undefined ? {
            ...source, revision, refresh, followed, readCurrent: recordSlice?.readEntry, pageSize: SHEET_PAGE_SIZE,
            // A window read back is its rows and the entries it carried beside them: one read (#1599).
            page: (offset: bigint, count: bigint) => {
                const window = source.page(offset, count);
                return window.type === "some" ? some(editWindow(window.value.rows, window.value.entries)) : none;
            },
            readCurrentAll: recordSlice === undefined ? entriesByKey : (ids: readonly string[]) => recordSliceReadEntries(recordSlice, ids),
        } : undefined;
    }, [source, recordSlice, entriesByKey, followed]);
    const prepare = useMemo(() => prepareRecordSliceSave(recordSlice, source?.revision), [recordSlice, source]);
    // An entry's version before any gesture is the session's to say (`EditSession.startOf`, asked by the hook): its own;
    // else, for one a Save landed that the rows have still to read, what the Save left (#1583) — never the rows read
    // before it, nor nothing for one it added; else the row drawn. The session holds a landed entry exactly while its
    // rows have still to read it: the effect below lets it go as they do.
    const { session, observed, draftType, codecs, rowIndex, original, drafts, available, version } =
        useEditSession<SheetRowValue>(editing, pinned, currentRows, currentPositions, storageKey, { idOf: sheetRowId, ready, prepare, wireOf, drawsLanded: true, wireType: Sheet.Types.Row, keys, underKey, autosave, entryOf: shownEntry });
    sessionRef.current = session;
    // What the ring follows: the entries the last gesture moved under another key, or the last Undo or Redo put back
    // under the key each had (`EditSession.rekeyed`) — whichever came last. Of an Undo, only one since the session was
    // first heard here (`newsOf`): one kept from before says still what its last Undo moved.
    const heardRekeyed = useRef(new WeakMap<SheetTransactions, ReadonlyMap<string, string>>());
    const stepped = useRef(NO_MOVES);
    const said = newsOf(heardRekeyed.current, session, session.rekeyed);
    if (said !== undefined && said.size > 0) stepped.current = said;
    const rekeyed = useLatestOf([moved, stepped.current], NO_MOVES);
    // Each row's copies past its first: a window read again at a new revision beside one still standing from before it
    // holds a row twice where a change moved it from the one to the other.
    const copies = useMemo(() => {
        const later = new Map<string, number[]>();
        currentRows.forEach((row, i) => {
            if (rowIndex.get(row.id) === i) return;
            const held = later.get(row.id);
            if (held === undefined) later.set(row.id, [i]);
            else held.push(i);
        });
        return later;
    }, [currentRows, rowIndex]);
    // What a Save landed is drawn over the rows as it left them until they read it (`EditSession.landed`), by the one
    // rule every host asks (east-ui-components' `standingBeforeSave`): while the page its entry's row is on — any page,
    // for one not drawn — stands from before the revision its source reads at now, or its source still reads at the
    // revision it was drafted at. And while the rows are another query's, or held by a key's jump.
    const awaiting = useCallback((id: string, from: string | undefined): boolean => {
        if (rowsRead === undefined) return false;
        if (replacing || retained) return true;
        const before = (position: number | undefined): boolean => standingBeforeSave(rowsRead.before(position), rowsRead.revision, from);
        const at = rowIndex.get(id);
        if (at === undefined) return before(undefined);
        // A copy read since the Save never lets the Save's version go while another copy was read before it (#1583).
        return before(currentPositions[at]) || (copies.get(id)?.some((i) => before(currentPositions[i])) ?? false);
    }, [rowsRead, replacing, retained, rowIndex, copies, currentPositions]);
    landedRef.current = () => {
        const waiting: (readonly [string, { readonly after: EntryVersion }])[] = [];
        for (const [id, saved] of session.landed) if (awaiting(id, saved.from)) waiting.push([id, saved]);
        return waiting;
    };
    /** Whether a version is the one its entry began from: the entry is drawn as its source's row, never from the session's. */
    const unchanged = useCallback((before: EntryVersion, entry: EntryVersion): boolean =>
        codecs.draftEqual(before.draft === undefined ? none : some(before.draft), entry.draft === undefined ? none : some(entry.draft)) && samePlace(before.place, entry.place), [codecs]);
    const isDrafted = useCallback((id: string): boolean => {
        const entry = session.entries.get(id);
        return entry === undefined ? session.landed.has(id) : !unchanged(session.originals.get(id) ?? absent, entry);
    }, [session, unchanged]);
    /** Aggregate the renderer's writes — the draft edits beside them, its new entries seeded as it says — into one transaction at the effect boundary. */
    const record = useCallback((events: readonly SheetEditValue[], placements?: ReadonlyMap<string, Placement>, originOverride?: Origin, draftEdits?: ReadonlyMap<string, DraftEdit>, seeds?: SheetSeeds, named?: string, joins?: string, held?: ReadonlyMap<string, EntryVersion>): boolean => {
        if (replacing || retained || (!events.length && !draftEdits?.size) || !observed || !session.writable) return false;
        session.observeBase(observed.base);
        // A dropped template's new entry starts as its seed says, in place of the constructors' (#1187).
        const seeded: Editing = seeds === undefined ? editing : { ...editing, newRow: seeds.newRow ?? editing.newRow, newGroup: seeds.newGroup ?? editing.newGroup };
        const updates = new Map<string, TouchedEntry<SheetRowValue>>();
        const inputs = new Map<string, SheetRowValue>();
        const at = day ?? sheetDayOf(new Date());
        const gesture = rowsDrawn?.gesture();
        let origin: Origin = "typed";
        // What an entry began from: the session's or the drawn rows' — else, for one the sheet no longer draws, what a
        // host held of it while it was drawn (#1579).
        const originalOf = (id: string): EntryVersion => {
            const version = original(id);
            return version.draft === undefined && version.wire === undefined ? held?.get(id) ?? version : version;
        };
        const update = (id: string, row: SheetRowValue | undefined, placement?: Placement) => {
            const before = updates.get(id)?.before ?? originalOf(id);
            const current = updates.get(id)?.after ?? before;
            if (row === undefined) {
                gesture?.removed(id);
                updates.set(id, { before, after: absent });
                return;
            }
            const input = inputs.get(id);
            inputs.set(id, row);
            const lay: Lay = (from) => {
                const prepared = prepareCreation(row, from, input, placement ?? from.place, seeded, draftType, mint);
                return {
                    draft: codecs.decodeDraft(editing.decode(encodeWire(prepared.row), prepared.draft === undefined ? none : some(codecs.encodeDraft(prepared.draft)), prepared.previous === undefined ? none : some(encodeWire(prepared.previous)), at)),
                    wire: prepared.row, place: placement ?? from.place,
                };
            };
            const after = lay(current);
            gesture?.laid(id, current, after, lay);
            updates.set(id, { before, after });
        };
        for (const event of events) {
            switch (event.type) {
                case "remove": origin = "remove"; for (const id of event.value.rowIds) update(id, undefined); break;
                case "insert": {
                    origin = event.value.source.type;
                    const place: Placement = placements?.get(event.value.row.id) ?? (editing.keyType.type === "some" ? some(variant("keyOrder", null)) : some(variant("ordered", event.value.afterRowId.type === "some" ? variant("after", event.value.afterRowId.value) : variant("end", null))));
                    update(event.value.row.id, event.value.row, place); break;
                }
                case "lineRemove": origin = "remove"; update(event.value.rowId, event.value.row); break;
                default: origin = event.value.source.type; update(event.value.rowId, event.value.row);
            }
        }
        // The draft edits, over each entry as the wire events left it: a field no column shows, a duplicate's copy.
        for (const [id, edit] of draftEdits ?? []) {
            const before = updates.get(id)?.before ?? originalOf(id);
            const current = updates.get(id)?.after ?? before;
            if (current.draft === undefined) continue;
            const after = edit(current);
            gesture?.laid(id, current, after, edit);
            updates.set(id, { before, after });
        }
        gesture?.left(updates, isDrafted);
        // Where the app builds a row's key from the row, each entry stands under the key it builds.
        const moves = rekey(updates, originalOf);
        const arrived = new Set(moves.values());
        // A new entry holds its key in its record's key field from the gesture that makes it — a duplicate its own, never
        // the key of the row it copies. One just moved under the key it builds holds it there already.
        if (keyedAs !== undefined) {
            for (const [id, { before, after }] of updates) if (before.draft === undefined && !arrived.has(id)) updates.set(id, { before, after: keyedAs(id, after) });
        }
        // Fail-closed unified per-row lock check: block edits/deletes of already-locked rows and any write to an external source
        // (including inserts and post-rekey moves), while allowing unlocked→locked transitions and writable solution-source inserts.
        for (const [id, { before }] of updates) {
            const lockedReason = rowLock(editing, id, before.wire?.locked ?? none);
            if (lockedReason !== undefined) {
                throw new SheetRefused({ id: "editRefused", word: { why: "locked", words: lockedReason } });
            }
        }
        // A new entry, or a new line, the app left a field of empty — one no person can set — is never drafted (#1536):
        // the whole gesture is refused, and the footer names the field.
        for (const { before, after } of updates.values()) {
            const unset = unsetField(before, after, editing, draftType);
            if (unset !== undefined) throw new SheetRefused({ id: "cantAdd", ...unset, noun });
        }
        const gestureOrigin = originOverride ?? origin;
        const label = named !== undefined ? named : gestureOrigin === "insert" ? "Insert row" : gestureOrigin === "drop" ? "Drop" : gestureOrigin === "move" ? "Move"
            : origin === "pasted" ? "Paste cells" : origin === "remove" ? "Remove rows" : origin === "pattern" ? "Accept proposed rows" : events.length === 0 ? "Edit fields" : "Edit cells";
        // Where each row it moved came from, which the session follows it by (ruling 16 of east-workspace#1709).
        const came = builtKeyOrigins(moves, updates);
        const recorded = session.record([...updates].map(([id, versions]): EntryUpdate => ({ id, ...versions, from: came.get(id) })), gestureOrigin, label, joins);
        if (recorded) {
            lastMoves.current = moves;
            if (moves.size > 0) setMoved(moves);
            // The day it drafted each entry at, under the key it left the entry under (east-workspace#1844).
            if (notesDays) noteDraftDays(session, updates.keys(), at);
        }
        return recorded;
    }, [session, observed, original, rowsDrawn, isDrafted, codecs, editing, draftType, mint, replacing, retained, noun, day, keyedAs, rekey, notesDays]);
    const recordVersions = useCallback((updates: readonly EntryUpdate[], origin: Origin, label: string): boolean => {
        if (replacing || updates.length === 0 || !observed || !session.writable) return false;
        session.observeBase(observed.base);
        // Each entry the versions leave stands under the key its row builds, as a gesture's does: an answer is an edit like
        // any other.
        const touched = new Map(updates.map(({ id, before, after }) => [id, { before, after }] as const));
        const moves = rekey(touched, original);
        const arrived = new Set(moves.values());
        // An entry the versions add holds its key in its record's key field, as one a gesture adds does; one just moved
        // under the key it builds holds it there already.
        if (keyedAs !== undefined) {
            for (const [id, { before, after }] of touched) if (before.draft === undefined && !arrived.has(id)) touched.set(id, { before, after: keyedAs(id, after) });
        }
        if (rowsDrawn !== undefined) for (const { after } of touched.values()) if (after.wire !== undefined) rowsDrawn.made(after.wire, after.draft);
        // Fail-closed unified per-row lock check for optimiser / version updates: unconditionally blocks external sources
        // on add/chg/del and blocks chg/del on already-locked rows, while allowing brand-new writable solution-source adds.
        for (const [id, { before }] of touched) {
            const lockedReason = rowLock(editing, id, before.wire?.locked ?? none);
            if (lockedReason !== undefined) {
                throw new SheetRefused({ id: "editRefused", word: { why: "locked", words: lockedReason } });
            }
        }
        const came = builtKeyOrigins(moves, touched);
        const recorded = session.record([...touched].map(([id, versions]): EntryUpdate => ({ id, ...versions, from: came.get(id) })), origin, label);
        if (recorded) {
            lastMoves.current = moves;
            if (moves.size > 0) setMoved(moves);
            // An answer's entries, at the day it landed (east-workspace#1844).
            if (notesDays) noteDraftDays(session, touched.keys(), day ?? sheetDayOf(new Date()));
        }
        return recorded;
    }, [editing, session, observed, replacing, rowsDrawn, keyedAs, rekey, original, notesDays, day]);
    // The source position each drafted row the rows draw stood at as the layer was last made: what stands through a
    // carry-over (`standing-rows.ts`).
    const stoodRef = useRef<ReadonlyMap<string, number>>(new Map());
    // Each row the layer last drew in the place of another — one a gesture moved under another key, in the place of the
    // row it was — by the key of the row whose place it is: what stands through its Save, whose landing ends the move
    // (`EditSession.moved`) while the rows, read before it, hold the row under the key it began under still.
    const stoodInRef = useRef<ReadonlyMap<string, string>>(new Map());
    const { layer, savedFrom } = useMemo((): { layer: LocalLayer; savedFrom: ReadonlyMap<string, string | undefined> } => {
        const edits = new Map<string, SheetRowValue>();
        const appended: SheetRowValue[] = [];
        const removed = new Set<string>();
        const placements = new Map<string, Placement>();
        // The entries drafted away from the source: what a Save landed of one is not drawn while it is.
        const drafted = new Set<string>();
        // A Save's entries, by the revision they were drafted at: while the source's commit is read back, each entry its
        // request changes — one drafted again since among them — at the base the session holds still. An entry first
        // drafted since the request was sent is a draft as any other.
        const savedFrom = new Map<string, string | undefined>();
        const committedFrom = session.status === "reconciling" ? session.drafts.revision : undefined;
        // Whether the rows draw an entry: while another query's rows stand in, theirs — which the session indexes none
        // of, and which may have read a Save's new entry already (#1583).
        const drawnIds = replacing ? new Set(rows.map(sheetRowId)) : undefined;
        const drawn = (id: string): boolean => drawnIds?.has(id) ?? rowIndex.has(id);
        // Whether the session has yet to judge its drafts where its source reads now: carrying them over to a record that
        // moved — or, from the very render the record moves in, before the session is told, standing at another revision
        // with no request of its own out. Its word of a drafted row — that the record holds it — is then of the record as
        // it was. (A session whose Save is out reads its own commit back, and carries nothing over meanwhile.)
        const drafting = session.drafts.revision;
        const carrying = rowsRead !== undefined && !replacing && !retained
            && (session.carrying || (!session.locked && drafting !== undefined && rowsRead.revision !== undefined && !stringEqual(drafting, rowsRead.revision)));
        // Whether the rows are their source's whole collection, as it is read now: one that holds no row of a drafted
        // entry is the record holding none — nothing narrows it, and no page of it is still to land.
        const whole = rowsRead === undefined && !replacing && !retained;
        // The row drawn at a source position: asked of the few rows that stood, so made as the first is.
        let placed: Map<number, string> | undefined;
        const idAt = (position: number): string | undefined => {
            if (placed === undefined) {
                placed = new Map();
                currentRows.forEach((row, i) => { const at = currentPositions[i]; if (at !== undefined && !placed!.has(at)) placed!.set(at, row.id); });
            }
            return placed.get(position);
        };
        const stood = stoodRef.current;
        const stands = new Map<string, number>();
        // A row a gesture moved under another key (`rowKey`, east-workspace#1709) is the row it was: where the rows drawn hold
        // it under the key it began under, it stands in that row's place under its new one, until its source reads it
        // again — never at the end of the rows, where a row the drafts add stands, off a paged sheet's view. Each such
        // row's key, by the key of the row whose place it stands in.
        const standsIn = new Map<string, string>();
        // Its Save lands it under its new key, and takes the row it was off the record: a move no more, while the rows,
        // read before that Save, hold the row under the key it began under still. It stands there on, as the layer last
        // drew it, until they are read again — never at the rows' end for that one read, the rows under the ring changing
        // places with it — whether it is edited again meanwhile or moved on under another key. Each such row's place, by
        // its key: the key of the row the rows hold still.
        const landedIn = new Map<string, string>();
        for (const [at, id] of stoodInRef.current) {
            const left = session.landed.get(at);
            const arrived = session.landed.get(id);
            if (left === undefined || arrived === undefined || left.after.wire !== undefined) continue;
            if (!drawn(at) || drawn(id) || !awaiting(at, left.from) || !awaiting(id, arrived.from)) continue;
            landedIn.set(id, at);
            // A row drafted under the key again has its own place there; and a row removed since stands nowhere.
            if (session.entries.get(at)?.wire !== undefined) continue;
            if ((session.entries.get(id) ?? arrived.after).wire !== undefined) standsIn.set(at, id);
        }
        for (const [id, began] of session.moved) {
            const at = drawn(began) ? began : landedIn.get(began);
            if (at !== undefined && !drawn(id) && session.entries.get(id)?.wire !== undefined) standsIn.set(at, id);
        }
        // Each row that stands in another's place, to the key of the row whose place it is.
        const placeOf = new Map([...standsIn].map(([at, id]) => [id, at] as const));
        for (const [id, entry] of session.entries) {
            const before = session.originals.get(id) ?? absent;
            if (unchanged(before, entry)) {
                // The acknowledged source uses fresh positional child keys.
                // Preserve the session's internal keys by position at this
                // checked base, so the next edit still finds its hidden fields.
                const at = rowIndex.get(id);
                const authoritative = at !== undefined ? rows[at] : undefined;
                if (authoritative && entry.wire && authoritative.lines.some((line, i) => !stringEqual(line.key, entry.wire!.lines[i]?.key ?? line.key))) {
                    edits.set(id, { ...authoritative, lines: authoritative.lines.map((line, i) => ({ ...line, key: entry.wire!.lines[i]?.key ?? line.key })) });
                }
                continue;
            }
            drafted.add(id);
            if (committedFrom !== undefined && session.sends(id)) savedFrom.set(id, committedFrom);
            // A draft over what a Save landed is drawn over the rows as that Save's version is, against what they hold
            // of it from before the Save (#1583): one the Save added stands where it placed it, never off the rows.
            const saved = session.landed.get(id);
            const landed = saved !== undefined && awaiting(id, saved.from) ? saved : undefined;
            const held = landed?.before ?? before;
            const was = stood.get(id);
            // A row its draft removes is drawn nowhere, and remembered where it stood: the removal taken back finds it so. One
            // a gesture moved under another key is not removed: its row is drawn there, under that key.
            if (entry.wire === undefined) { if (!standsIn.has(id)) removed.add(id); if (was !== undefined) stands.set(id, was); continue; }
            const inPlaceOf = placeOf.get(id);
            if (inPlaceOf !== undefined) {
                // The moved row, in the place of the row it was.
                edits.set(inPlaceOf, entry.wire);
                continue;
            }
            if (held.draft === undefined && !drawn(id)) {
                appended.push(entry.wire);
                // The Save's new entry still: a count read since that Save holds it.
                if (landed !== undefined) savedFrom.set(id, landed.from);
            } else if (!drawn(id) && whole) {
                // A row changed here that the whole collection, read again, holds no more: another session removed it,
                // and its session is told only after the render that reads the collection (the shared hook carries
                // the drafts over once drawn). It is drawn from its draft, at its place, as it is once its session
                // has judged it a row its draft adds. Left to the session's word of it — that its record holds it —
                // it left the grid for that one commit: unseen, but the frame took its scroll anchor there, on the
                // next row, and scrolled the changed row out of view as it came back.
                appended.push(entry.wire);
                placements.set(id, entry.place);
            } else if (!drawn(id) && carrying && was !== undefined && closedOver(was, idAt, (position) => !rowsRead.before(position), rowsRead.total)) {
                // A row changed here that the rows, read again, hold no more — another session removed it — while its
                // session has yet to read it by its key: it stands where it stood, never off the grid until that read
                // lands. One the sheet no longer draws because its page was let go is told from it by the rows that
                // closed over its place (`standing-rows.ts`).
                appended.push(entry.wire);
                stands.set(id, was);
            } else {
                edits.set(id, entry.wire);
                const at = rowIndex.get(id);
                const position = at === undefined ? undefined : currentPositions[at];
                if (position !== undefined) stands.set(id, position);
            }
            if (!samePlace(held.place, entry.place)) placements.set(id, entry.place);
        }
        stoodRef.current = stands;
        stoodInRef.current = new Map([...[...landedIn].map(([id, at]) => [at, id] as const), ...standsIn]);
        // What a Save landed, over the rows read before it: an entry it removed stays off them, one it added stands where
        // it placed it until a row read again brings it, and one the rows hold is drawn as the Save left it. A row it
        // moved under another key stands in the place of the row it was, which is then not removed.
        for (const [id, saved] of session.landed) {
            if (drafted.has(id) || !awaiting(id, saved.from)) continue;
            savedFrom.set(id, saved.from);
            const { before, after } = saved;
            if (after.wire === undefined) { if (!standsIn.has(id)) removed.add(id); continue; }
            const inPlaceOf = placeOf.get(id);
            if (inPlaceOf !== undefined) { edits.set(inPlaceOf, after.wire); continue; }
            if (before.draft === undefined && !drawn(id)) appended.push(after.wire); else edits.set(id, after.wire);
            if (!samePlace(before.place, after.place)) placements.set(id, after.place);
        }
        return { layer: { edits, appended, removed, placements }, savedFrom };
        // The version tracks mutations to the session's maps.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [session, codecs, version, rows, rowIndex, awaiting, replacing, retained, currentRows, currentPositions, rowsRead]);
    // A landed entry its rows have read again is the source's to draw: the session lets it go.
    useLayoutEffect(() => {
        const read: string[] = [];
        for (const [id, saved] of session.landed) if (!awaiting(id, saved.from)) read.push(id);
        if (read.length > 0) session.shown(read);
    }, [session, version, awaiting]);
    // A landed entry the session holds no draft of — one read back otherwise, its drafts gone with the Save — has its
    // cells from data read over the version it landed as.
    const layerDrafts = useMemo(() => {
        let entries: Map<string, EntryVersion> | undefined;
        let encoded: Map<string, Uint8Array> | undefined;
        for (const [id, saved] of session.landed) {
            if (session.entries.has(id) || saved.after.draft === undefined || !awaiting(id, saved.from)) continue;
            entries ??= new Map(session.entries);
            encoded ??= new Map(drafts);
            entries.set(id, saved.after);
            encoded.set(id, codecs.encodeDraft(saved.after.draft));
        }
        return { entries: entries ?? session.entries, drafts: encoded ?? drafts };
        // The version tracks mutations to the session's maps.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [session, version, drafts, codecs, awaiting]);
    return { session, layer, savedFrom, record, recordVersions, original, drafts, layerDrafts, rowsDrawn, isDrafted, shown, project: wireOf, readByKeys: pinned?.readCurrentAll,
        moved: rekeyed, under, available: available && !replacing && !retained, version };
}
