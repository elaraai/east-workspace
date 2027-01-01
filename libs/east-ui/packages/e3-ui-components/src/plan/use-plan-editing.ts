/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Plan's editing session (#880) — the session every editable collection
 * shares (`useEditSession`, #879), over the canvas's top-level ENTRIES.
 *
 * A gesture on a row — a card dropped on it, an element moved or resized on
 * it (#825) — drafts the entry the row came from, whole: the canvas hands the
 * entry and the gesture to the series that made the row (`editing.write`),
 * which writes the fields it declares, and the session records the entry
 * before and after as one undoable transaction.
 *
 * The canvas draws the drafted entries by deriving their rows again, so a
 * draft looks exactly as the saved batch will: inline, the whole canvas with
 * the drafts in their entries' place (`editing.derive`); paged, a source whose
 * windows are derived with the drafts in them — ONE wrapper per source
 * (`root/wrapped-source.ts`) that reads the latest drafts and names a new
 * revision per drafts version, which the paging driver reads as its snapshot
 * moving: it keeps the rows it has as stand-ins until the drafted windows land
 * (#821). A drafted row that differs from its entry's rows as the source holds
 * them carries the Sheet's marks — pending, and incomplete or invalid while a
 * check refuses its entry.
 *
 * Beside a Plan's event kinds (#1194), the session joins the Plan's one
 * history (`edit/events.ts`): its gestures are steps of it, in the order they
 * were made among the kinds', and Undo, Redo, Discard and Save are the
 * history's.
 *
 * When the rows are the `rows` source of the Plan's slice (#1344), the session
 * is the record's — its editing identity the source's record, whatever its
 * narrowing — an entry is read back by its key outside every narrowing, and a
 * Save that moves entries out of it says so (`prepareRecordSliceSave`).
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
    DateTimeType, NullType, StringType, decodeBeast2For, encodeBeast2For, equalFor, fromEastTypeValue, none, parseFor, printFor, some,
    toEastTypeValue, unchangedFor, variant, type PatchPath, type ValueTypeOf,
} from "@elaraai/east";
import { Plan } from "@elaraai/e3-ui/internal";
import {
    EntryRefType, historyKeyOf, useEditSession, useTrackedEvaluation, type EditHistory, type EditingValue, type EditSession, type EditSessionBinding, type EntryUpdate, type EntryVersion,
    type Origin, type HistoryAction, type DragEventValue,
} from "@elaraai/east-ui-components";
import { type EditSource, kindOfIssue, standingBeforeSave, wholeEntryReadiness, windowedSourceOf, prepareRecordSliceSave, recordSliceReadEntries } from "@elaraai/east-ui-components/internal";
import { fromPlanSlot } from "./slot.js";
import type { PlanMoveRequest } from "./edit/use-carry.js";
import { rowIdOfKey, rowKeyOf, type PlanRootValue, type PlanRowId, type PlanRowValue, type PlanWireBlock } from "./model.js";
import type { RowKey } from "./plan-state.js";
import { planPart, planSlices, ROWS_SOURCE } from "./root/sources.js";
import { ownRefresh, usePagedWrapper, wrappedRows } from "./root/wrapped-source.js";
import { rowOrigin, sourceLock, useRecordLocks, type LockedRecord, type RowOrigin } from "../shared/lock.js";
import { mintKey } from "../shared/schedule/records.js";
import { entriesByKeyOf, readSinceAnswerOf } from "../platform/paged-runtime.js";
import { normalizeRecordName } from "../platform/record-runtime.js";
import type { PlanWholeRows } from "./root/nested.js";
import type { PlanTypedValue } from "./edit/typing.js";

/** The decoded Plan editing declaration (the root's `editing` some-value). */
export type PlanEditingValue = ValueTypeOf<typeof Plan.Types.Editing>;
/** A gesture — what a draft is made by. */
type PlanGesture = ValueTypeOf<typeof Plan.Types.Gesture>;

/** One entry as the session holds it — its id. What it draws is derived when a mark needs it. */
export interface PlanEntryRef {
    /** The entry's id — its key's text, the first segment of its rows' paths. */
    readonly id: string;
}

/** A drafted row's mark — the Sheet's (#879). */
export type PlanDraftMark = "pending" | "incomplete" | "invalid";

/** The lock of the canvas's own rows (east-workspace#2063): a new one as a redeploy moves the sources loads write. */
export interface PlanEntryLock {
    /** The version of what locks the record's rows. */
    readonly version: number;
    /**
     * Why a row's entry takes no edit.
     *
     * @param id - The row's id
     * @returns The lock's reason; `undefined` for a row whose entry takes edits, and for a row of no entry
     */
    readonly of: (id: PlanRowId) => string | undefined;
}

/** What {@link usePlanEditing} hands the canvas. */
export interface PlanEditing {
    /** Whether the root declares editing at all. */
    enabled: boolean;
    /** The session — the history bar reads it. */
    session: EditSession<PlanEntryRef>;
    /** The session's key in the Plan's one history, beside its event kinds' (#1194). */
    historyKey: string;
    /** Whether a gesture can be drafted now: a base observed, the session writable. */
    available: boolean;
    /** The lock of its rows; `undefined` where the root declares no editing. */
    lock: PlanEntryLock | undefined;
    /**
     * Where a row's entry came from (east-workspace#2079), on a Plan read only too: what the row's tag names. A new
     * function as a redeploy moves the sources loads write.
     *
     * @returns Its record and source; `undefined` for a row whose entry no load wrote, for a row of no entry, and on a Plan
     *   read only whose rows name no record — inline ones — or one no `Record.bind` of the page says the sources of
     */
    origin: (id: PlanRowId) => RowOrigin | undefined;
    /** The session's version — moves with every change to it. */
    version: number;
    /** The root with the drafted entries in place — what the canvas draws. */
    value: PlanRootValue;
    /** Its data-stable twin: a new identity only when the data or the drafts moved. */
    data: PlanRootValue;
    /** Moves when the drafted entries do — a paged canvas reads its windows again then. */
    draftsVersion: number;
    /** The drafted entries, each whole, by id, and their version: what a window over rows read lean draws in their place (#1438). */
    drafted: { readonly drafts: ReadonlyMap<string, Uint8Array>; readonly version: number };
    /** Each drafted row's mark, by row key. */
    marks: ReadonlyMap<RowKey, PlanDraftMark>;
    /**
     * A card dropped on a row — drafted into its entry. Stable.
     *
     * @returns Whether it was drafted — `false` when the session cannot take
     *   it or the row's series refused it (a job the row's list already
     *   holds, #825)
     */
    drop(event: DragEventValue): boolean;
    /**
     * A run, chip, tile or mark moved or resized (#825) — drafted into the
     * entry its row came from, and, when it lands on a row of another entry,
     * that entry too, as ONE gesture. Stable.
     *
     * @returns Whether it was drafted — `false` when the session cannot take
     *   it or no series wrote it (the item is never taken without being put)
     */
    move(request: PlanMoveRequest): boolean;
    /**
     * A number typed into a table cell, or the cell cleared (#1436, #1438) —
     * drafted into the entry its row came from as one step, labelled as the
     * history names it. Stable.
     *
     * @returns Whether it was drafted — `false` when the session cannot take
     *   it or the row's series wrote nothing (a fraction where its values are
     *   whole, a cleared cell holding none)
     */
    typeValue(typed: PlanTypedValue, label: string): boolean;
    /**
     * The rows a gesture waits on, being read whole (#1438): the canvas draws
     * them, and the rows above them, as in flight until they land and the
     * gesture is drafted.
     */
    inFlight: ReadonlySet<RowKey>;
    /** A history bar action. Stable. */
    action(action: HistoryAction): void;
}

/** What {@link usePlanEditing} reads. */
export interface PlanEditingArgs {
    /** The latest root, as the host gave it. */
    value: PlanRootValue;
    /** Its data-stable twin. */
    data: PlanRootValue;
    /**
     * Over rows read lean beside their nested series index (#1438), the rows
     * read whole by key: a gesture drafts each row it touches read whole, and
     * a Save is confirmed by them.
     */
    whole?: PlanWholeRows | undefined;
    /** The canvas rows the source holds — inline, every row; paged, the resident windows'. */
    rows: readonly PlanRowValue[];
    /** Which window each paged row came from. */
    origin: ReadonlyMap<RowKey, { w: number }>;
    /** The view's key. */
    storageKey: string;
    /** A row's name, for a transaction's label — its gutter label. */
    labelOf: (key: RowKey) => string;
    /**
     * The Plan's one history (#1194), once it holds this session beside its
     * event kinds': a gesture is one step of it, and the history actions are
     * its. Without it — or before it holds the session — the session's own.
     */
    history?: { readonly current: EditHistory<PlanEntryRef> | undefined } | undefined;
    /**
     * The stored entry the window the canvas draws at a source position read with the entry of an id (#1599, the
     * paging driver's): what a gesture on a row the canvas shows begins from while its window is read again — after a
     * Save, or another session's write — never a read at the revision the source reads at now, which is on its way.
     */
    entryOf?: ((id: string, at: number) => Uint8Array | undefined) | undefined;
    /**
     * Whether the window the canvas draws at a source position has landed at the revision it reads at (#1599, the
     * paging driver's): what a Save landed of an entry there is drawn over its window until then, and is the window's
     * own to draw from then on.
     */
    landedAt?: ((at: number) => boolean) | undefined;
}

/**
 * Every element key the rows hold (#1436) — a run's, a decision's, a tile's, a
 * chip's or a mark's, each its item's id: what a dropped card's new item is
 * minted apart from.
 *
 * @param rows - The canvas rows the source holds
 * @returns Their elements' keys
 */
function elementKeysOf(rows: readonly PlanRowValue[]): Set<string> {
    const keys = new Set<string>();
    for (const row of rows) {
        const kind = row.kind;
        if (kind.type === "span") {
            for (const run of kind.value.runs) keys.add(run.key);
            for (const decision of kind.value.decisions) keys.add(decision.key);
        } else if (kind.type === "buckets") {
            for (const tile of kind.value.events) keys.add(tile.key);
        } else if (kind.type === "cards") {
            for (const chip of kind.value.chips) keys.add(chip.key);
        } else if (kind.type === "events") {
            for (const mark of kind.value.marks) keys.add(mark.key);
        }
    }
    return keys;
}

/** A canvas without editing still runs the hook — against a session nothing ever reaches. */
const INERT: EditingValue = {
    sourceId: "plan:no-editing", entryType: toEastTypeValue(NullType), idField: none,
    draftType: toEastTypeValue(NullType), children: none, keyType: none, snapshot: none,
    readEntry: () => none, onPatch: none, onApply: none, toDraft: none,
};

const rowEqual = equalFor(Plan.Types.Row);
const NO_MARKS: ReadonlyMap<RowKey, PlanDraftMark> = new Map();
const NO_ROWS: ReadonlySet<RowKey> = new Set();
const NO_IDS: readonly string[] = [];
const NO_DRAFTS: ReadonlyMap<string, Uint8Array> = new Map();

/** The entry a row came from — the first segment of its id's path; none for a top-level section's header. */
export function entryOf(id: PlanRowId): string | undefined {
    return id.value.path[0];
}

const textEqual = equalFor(StringType);
const printText = printFor(StringType);
const readInstant = parseFor(DateTimeType);

/** Where a conflict is among the Plan's rows ({@link conflictPlaceOf}). */
export interface PlanConflictPlace {
    /** The rows down to it, its entry's first: a works' row, then a crew's below it. */
    readonly rows: readonly PlanRowValue[];
    /** How many of its path's keys and places those rows name, below its entry. */
    readonly keys: number;
    /** The instant a key past them names — the cell of a table row that holds it (#1438); `undefined` for none. */
    readonly at: Date | undefined;
}

/**
 * Where a conflict is among the Plan's rows: the deepest row its path's keys
 * lead to from its entry — a crew's below its works', a measure's below its
 * ledger's — with every row above it, and the instant a key past it names.
 * A row's id names each step below its entry by the key itself (a String) or
 * its text; a path names it by its text, a String's quoted.
 *
 * @param rows - The rows the session's entries placed
 * @param entry - The conflict's entry
 * @param path - Its path in the entry's draft
 * @returns Its place; `undefined` where no row is the entry's
 */
export function conflictPlaceOf(rows: readonly PlanRowValue[], entry: string, path: PatchPath): PlanConflictPlace | undefined {
    const keys = path.flatMap((step) => (step.kind === "key" ? [step.key] : step.kind === "index" ? [String(step.index)] : []));
    const names = (segment: string, key: string) => textEqual(segment, key) || textEqual(printText(segment), key);
    const byKey = new Map(rows.map((row) => [row.key, row] as const));
    for (let depth = keys.length; depth >= 0; depth--) {
        const deepest = rows.find((row) => {
            if (row.id.type !== "entry") return false;
            const segments = row.id.value.path;
            return segments.length === depth + 1 && textEqual(segments[0]!, entry) && keys.slice(0, depth).every((key, i) => names(segments[i + 1]!, key));
        });
        if (deepest === undefined) continue;
        const chain = [deepest];
        for (let up = deepest.parent; up.type === "some";) {
            const row = byKey.get(up.value);
            if (row === undefined) break;
            chain.unshift(row);
            up = row.parent;
        }
        const instant = keys.slice(depth).map((key) => readInstant(key)).find((read) => read.success);
        return { rows: chain, keys: depth, at: instant?.success === true ? instant.value : undefined };
    }
    return undefined;
}

const idOfRef = (ref: PlanEntryRef): string => ref.id;

/** Two drafted-entry maps hold the same bytes. */
function sameDrafts(a: ReadonlyMap<string, Uint8Array>, b: ReadonlyMap<string, Uint8Array>): boolean {
    if (a.size !== b.size) return false;
    for (const [id, bytes] of b) {
        const held = a.get(id);
        if (held === undefined || held.length !== bytes.length) return false;
        for (let i = 0; i < bytes.length; i++) if (held[i] !== bytes[i]) return false;
    }
    return true;
}

/** An entry version's value — a Plan draft is always a whole entry. */
function entryValueOf(version: EntryVersion<PlanEntryRef> | undefined): { value: unknown } | undefined {
    const draft = version?.draft as { type: string; value: unknown } | undefined;
    return draft?.type === "value" ? { value: draft.value } : undefined;
}

/**
 * The Plan's editing session and gestures, and the canvas with its drafts.
 *
 * @param args - The root, its rows as the source holds them, and the view
 * @returns The session, the drafted canvas, its marks and the gestures
 */
export function usePlanEditing(args: PlanEditingArgs): PlanEditing {
    const { value, data, rows, origin, storageKey, whole } = args;
    // Over rows read lean (#1438) a window holds no whole entry: a gesture reads its row whole, by key.
    const shownEntry = whole === undefined ? args.entryOf : undefined;
    const landedAt = args.landedAt;
    const declared = value.editing.type === "some" ? value.editing.value : undefined;
    // The `rows` source's part, when the slice gives the canvas its rows (#1344).
    const recordSlice = useMemo(() => planPart(planSlices(value), ROWS_SOURCE), [value]);
    const editing = useMemo(() => {
        if (declared === undefined) return undefined;
        const sourced = recordSlice === undefined ? declared : { ...declared, sourceId: recordSlice.sourceId };
        // Over rows read lean (#1438), an entry is its row read whole by key: a window's holds none of its collections.
        return whole === undefined ? sourced : {
            ...sourced,
            readEntry: (id: string): ReturnType<PlanEditingValue["readEntry"]> => {
                const row = whole.read(id);
                return row.type === "some" && row.value.type === "some" ? some(row.value.value) : none;
            },
        };
    }, [declared, recordSlice, whole]);
    const paged = windowedSourceOf(value.rows);
    // How many entries each window of the root's holds (#1714): an entry's position is its window's start and its place in it.
    const windowEntries = Number(value.windowEntries);
    const entryTypeValue = editing?.entryType;
    const codec = useMemo(() => (entryTypeValue === undefined ? undefined : {
        encode: encodeBeast2For(entryTypeValue),
        decode: decodeBeast2For(entryTypeValue),
        equal: unchangedFor(entryTypeValue),
    }), [entryTypeValue]);

    // ── The resident entries ─────────────────────────────────────────────
    // Every entry a canvas row came from, in order. A paged entry's position
    // is its element index — its window's start and its place among the
    // window's ids — which is where a reconcile reads it after a Save; the
    // entry itself is read back from the very window the canvas paged it in.
    const resident = useMemo(() => {
        const ids: string[] = [];
        const windowOf = new Map<string, number>();
        for (const row of rows) {
            const id = entryOf(row.id);
            if (id === undefined || windowOf.has(id)) continue;
            windowOf.set(id, origin.get(row.key)?.w ?? 0);
            ids.push(id);
        }
        if (editing === undefined || paged === undefined) {
            return { refs: ids.map((id): PlanEntryRef => ({ id })), positions: ids.map(() => 0) };
        }
        const placeIn = new Map<number, ReadonlyMap<string, number>>();
        const positionOf = (id: string): number => {
            const w = windowOf.get(id) ?? 0;
            let at = placeIn.get(w);
            if (at === undefined) {
                let read: ReturnType<PlanEditingValue["entryIds"]> = none;
                try { read = editing.entryIds(BigInt(w * windowEntries), BigInt(windowEntries)); }
                catch (err) { console.error("[Plan] a window's entries could not be read:", err); }
                at = new Map(read.type === "some" ? read.value.map((x, i) => [x, i] as const) : []);
                placeIn.set(w, at);
            }
            return w * windowEntries + (at.get(id) ?? 0);
        };
        return { refs: ids.map((id): PlanEntryRef => ({ id })), positions: ids.map(positionOf) };
    }, [rows, origin, editing, paged, windowEntries]);

    // ── The author's check, over the entries a draft changed ─────────────
    const sessionRef = useRef<EditSession<PlanEntryRef> | undefined>(undefined);
    const ready = useMemo<EditSessionBinding<PlanEntryRef>["ready"]>(() => {
        const check = editing?.ready.type === "some" ? editing.ready.value : undefined;
        if (check === undefined || entryTypeValue === undefined) return undefined;
        return wholeEntryReadiness(check, () => sessionRef.current?.originals, entryTypeValue);
    }, [editing, entryTypeValue]);

    // ── The paged source a reconcile reads ───────────────────────────────
    // Where no slice gives the rows, a Save's entries are read by key from the source's own rows (#1596).
    const pagedId = paged?.id;
    const entriesKeyType = editing?.keyType;
    const entriesByKey = useMemo(() => pagedId === undefined || entriesKeyType?.type !== "some" || entryTypeValue === undefined ? undefined
        : entriesByKeyOf(pagedId, fromEastTypeValue(entriesKeyType.value), fromEastTypeValue(entryTypeValue)), [pagedId, entriesKeyType, entryTypeValue]);
    // Only a PINNED source names the revision a session's base is (#880): an
    // unpinned one leaves the session without a base, so no gesture drafts —
    // and the factory refuses editing over such a source.
    const source = useMemo<EditSource<PlanEntryRef> | undefined>(() => {
        if (editing === undefined || paged === undefined || codec === undefined) return undefined;
        const { revision, refresh } = paged;
        if (revision === undefined || refresh === undefined) return undefined;
        return {
            page: (offset, count) => {
                const ids = editing.entryIds(offset, count);
                return ids.type === "some" ? some({ rows: ids.value.map((id): PlanEntryRef => ({ id })) }) : none;
            },
            revision: () => revision(),
            refresh: (target) => refresh(target),
            // Whether the workspace has read the rows' record since its last write from here was answered: a Save's
            // answer that comes after its pages have moved on never puts them back at the revision it names (#1599).
            followed: readSinceAnswerOf(paged.id),
            seek: paged.seek,
            // A Save's entries read back by key outside every narrowing: over rows read lean, whole (#1438) — a lean binding
            // pages no row whole, so its slice's read of one would be refused — else through the slice, when it gives the rows.
            readCurrent: whole !== undefined ? (id: string) => whole.read(id) : recordSlice?.readEntry,
            // Every entry a Save wrote, in one read (#1596), each decoded: over rows read lean, the rows read whole are held as bytes.
            readCurrentAll: whole !== undefined ? (ids: readonly string[]) => {
                const read = whole.readAll(ids);
                return read.type !== "some" ? none
                    : some(new Map([...read.value].map(([id, row]) => [id, row.type === "some" ? some(codec.decode(row.value)) : none] as const)));
            } : recordSlice === undefined ? entriesByKey : (ids: readonly string[]) => recordSliceReadEntries(recordSlice, ids),
        };
    }, [editing, paged, recordSlice, whole, entriesByKey, codec]);

    const prepare = useMemo(() => prepareRecordSliceSave(recordSlice, source?.revision), [recordSlice, source]);
    // The canvas's windows are read apart from a Save's confirmation, which reads its entries by key: what a Save landed
    // is drawn over the windows read before it until they are read again (`EditSession.landed`), and a gesture on an
    // entry a Save has just written begins from what the Save left.
    const carries = paged !== undefined && whole === undefined;
    const { session, observed, original, available, version, rowIndex } = useEditSession<PlanEntryRef>(
        editing ?? INERT, source, resident.refs, resident.positions, storageKey,
        { idOf: idOfRef, ready, prepare, wireType: EntryRefType, entryOf: shownEntry, drawsLanded: carries });
    sessionRef.current = session;
    // The session's key in the Plan's one history (#1194): its source, the view and its schema.
    const historyKey = useMemo(() => historyKeyOf(storageKey, editing ?? INERT), [storageKey, editing]);
    /** The Plan's one history, while it holds this session. */
    const joinedHistory = (): EditHistory<PlanEntryRef> | undefined => {
        const history = args.history?.current;
        return history !== undefined && Object.is(history.session(historyKey), session) ? history : undefined;
    };

    // ── The drafted entries ──────────────────────────────────────────────
    // Only the entries a draft changed: an entry undone to the source's own
    // is the source's again, and draws from it.
    const fresh = useMemo(() => {
        if (editing === undefined || codec === undefined) return NO_DRAFTS;
        const out = new Map<string, Uint8Array>();
        for (const [id, entry] of session.entries) {
            const now = entryValueOf(entry);
            if (now === undefined) continue;
            const was = entryValueOf(session.originals.get(id));
            if (was !== undefined && codec.equal(was.value, now.value)) continue;
            out.set(id, codec.encode(now.value));
        }
        return out;
        // The session's maps are mutable; its version records each change.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editing, codec, session, version]);
    // Held while the bytes hold: a status change moves the version, not the drafts.
    const held = useRef<{ drafts: ReadonlyMap<string, Uint8Array>; version: number }>({ drafts: NO_DRAFTS, version: 0 });
    const drafts = useMemo(() => {
        const previous = held.current;
        if (sameDrafts(previous.drafts, fresh)) return previous;
        const next = { drafts: fresh, version: previous.version + 1 };
        held.current = next;
        return next;
    }, [fresh]);
    // What the canvas's windows are drawn with (#1599): the drafts, and — under them — each entry a Save landed that its
    // window has still to read, as the Save left it. A window read before the Save holds the entry as it stood before.
    const landedDrafts = useMemo(() => {
        if (!carries || codec === undefined || session.landed.size === 0) return NO_DRAFTS;
        const out = new Map<string, Uint8Array>();
        for (const [id, saved] of session.landed) {
            const left = entryValueOf(saved.after);
            if (left !== undefined) out.set(id, codec.encode(left.value));
        }
        return out;
        // The session's maps are mutable; its version records each change.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [carries, codec, session, version]);
    const heldDrawn = useRef<{ drafts: ReadonlyMap<string, Uint8Array>; version: number }>({ drafts: NO_DRAFTS, version: 0 });
    const drawn = useMemo(() => {
        const next = landedDrafts.size === 0 ? fresh : new Map([...landedDrafts, ...fresh]);
        const previous = heldDrawn.current;
        if (sameDrafts(previous.drafts, next)) return previous;
        const out = { drafts: next, version: previous.version + 1 };
        heldDrawn.current = out;
        return out;
    }, [fresh, landedDrafts]);
    // A landed entry its window has read again is the source's to draw: the session lets it go — in the commit that
    // draws the window, so no frame draws the entry as it stood before its Save. One the canvas holds no row of any
    // longer is read afresh when it does.
    useLayoutEffect(() => {
        if (!carries || session.landed.size === 0) return;
        const now = observed?.base.type === "revision" ? observed.base.value : undefined;
        const read: string[] = [];
        for (const [id, saved] of session.landed) {
            const index = rowIndex.get(id);
            const at = index === undefined ? undefined : resident.positions[index];
            const landedNow = at === undefined || landedAt?.(at) === true;
            if (!standingBeforeSave(!landedNow, now, saved.from)) read.push(id);
        }
        if (read.length > 0) session.shown(read);
    });

    // ── The canvas with the drafts in place ──────────────────────────────
    // Inline: the whole canvas derived with the drafts in their entries' place.
    const inlineBlocks = useMemo((): readonly PlanWireBlock[] | undefined => {
        if (editing === undefined || data.rows.type !== "inline" || drafts.drafts.size === 0) return undefined;
        try {
            const out = editing.derive(0n, 0n, new Map(drafts.drafts));
            return out.type === "some" ? out.value.rows : undefined;
        } catch (err) {
            console.error("[Plan] the drafted canvas could not be derived:", err);
            return undefined;
        }
    }, [editing, data.rows, drafts]);
    // Paged: one wrapper per source, reading the latest source and what its windows are drawn with; none without editing.
    const wrapped = usePagedWrapper(editing === undefined ? undefined : paged, { editing, drafts: drawn }, (_source, latest) => ({
        page: (offset, limit) => {
            const l = latest();
            if (l.src === undefined) return none;
            return l.editing === undefined || l.drafts.drafts.size === 0
                ? l.src.page(offset, limit)
                : l.editing.derive(offset, limit, new Map(l.drafts.drafts));
        },
        // A new drafts version is a new revision: the driver reads its
        // windows again, the rows it has standing in until they land.
        revision: () => {
            const l = latest();
            const r = l.src?.revision?.() ?? none;
            if (l.drafts.drafts.size === 0) return r;
            return some(`${r.type === "some" ? r.value : ""}#drafts-${l.drafts.version}`);
        },
        refresh: ownRefresh(latest),
        // A window standing in while it is read again is drawn from the entries it carried, the drafts and what a Save
        // landed in their place (#1599), reading nothing: a change made meanwhile is drawn at once.
        redraft: (entries) => {
            const l = latest();
            return l.editing === undefined ? undefined : l.editing.deriveWindow([...entries], new Map(l.drafts.drafts));
        },
        redrafted: () => String(latest().drafts.version),
    }));
    // The wrapper rides the source's own arm: a pinned source stays pinned, a live one live.
    const shownData = useMemo((): PlanRootValue => {
        if (inlineBlocks !== undefined) return { ...data, rows: variant("inline", inlineBlocks) as PlanRootValue["rows"] };
        if (wrapped !== undefined) return { ...data, rows: wrappedRows(data, wrapped) };
        return data;
    }, [data, inlineBlocks, wrapped]);
    const shownValue = useMemo((): PlanRootValue => {
        if (inlineBlocks !== undefined) return { ...value, rows: variant("inline", inlineBlocks) as PlanRootValue["rows"] };
        if (wrapped !== undefined) return { ...value, rows: wrappedRows(value, wrapped) };
        return value;
    }, [value, inlineBlocks, wrapped]);

    // ── The marks ────────────────────────────────────────────────────────
    // A row of a drafted entry that the draft added or changed: its entry's
    // rows derived from the draft, against the same from the source's entry.
    // Derived as a tracked read: an entry's rows are the series that show, which
    // the Series tab's pick holds as state — a series switched on since a draft
    // was made draws its changed rows marked, the root unmoved.
    const readMarks = useCallback((): ReadonlyMap<RowKey, PlanDraftMark> => {
        if (editing === undefined || codec === undefined || drafts.drafts.size === 0) return NO_MARKS;
        const readiness = session.readiness;
        const out = new Map<RowKey, PlanDraftMark>();
        const rowsOf = (id: string, bytes: Uint8Array): Map<RowKey, ValueTypeOf<typeof Plan.Types.Row>> => {
            const by = new Map<RowKey, ValueTypeOf<typeof Plan.Types.Row>>();
            try {
                for (const block of editing.deriveEntry(id, bytes)) for (const row of block.rows) by.set(rowKeyOf(row.id), row);
            } catch (err) {
                console.error("[Plan] a drafted entry's rows could not be derived:", err);
            }
            return by;
        };
        for (const [id, bytes] of drafts.drafts) {
            const was = entryValueOf(session.originals.get(id));
            const before = was !== undefined ? rowsOf(id, codec.encode(was.value)) : new Map<RowKey, ValueTypeOf<typeof Plan.Types.Row>>();
            // The entry's OWN issues decide its mark — never another entry's.
            const own = readiness.type !== "ready" ? readiness.value.filter((issue) => issue.entry === id) : [];
            const mark: PlanDraftMark = readiness.type === "ready" || own.length === 0 ? "pending"
                : own.some((issue) => kindOfIssue(issue, readiness) === "invalid") ? "invalid" : "incomplete";
            for (const [key, row] of rowsOf(id, bytes)) {
                const prior = before.get(key);
                if (prior !== undefined && rowEqual(prior, row)) continue;
                out.set(key, mark);
            }
        }
        return out;
        // The session's readiness moves under its version.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editing, codec, drafts, session, version]);
    const { result: marksRead } = useTrackedEvaluation(readMarks);
    const marks = marksRead.ok ? marksRead.value : NO_MARKS;

    // ── A source moving under the drafts (#1438) ─────────────────────────
    // Over rows read whole by key beside their nested series index, another planner's change of what no draft changed
    // stands beside the drafts: each drafted row is read whole at the source's new revision — every one in one request —
    // and the drafts are carried over to it (`EditSession.merge`): what combines at once, and a part another planner
    // changed differently a conflict, the draft's value standing until it is settled.
    const staleIds = useMemo(() => (whole !== undefined && session.carrying ? [...session.entries.keys()] : NO_IDS),
        // The session is mutable; its version says when it moved.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [whole, session, version]);
    const staleRead = useCallback(() => (whole === undefined || staleIds.length === 0 ? undefined : whole.readAll(staleIds)), [whole, staleIds]);
    const { result: staleRows } = useTrackedEvaluation(staleRead);
    useEffect(() => {
        if (staleIds.length === 0 || observed === undefined || codec === undefined || !staleRows.ok) return;
        const read = staleRows.value;
        if (read === undefined || read.type !== "some") return;
        session.merge(observed.base, (id) => {
            const row = read.value.get(id);
            return row === undefined ? undefined : row.type === "some" ? some(codec.decode(row.value)) : none;
        });
    }, [staleIds, staleRows, observed, codec, session]);

    // ── The lock (east-workspace#2063) ───────────────────────────────────
    // An entry of a source loads write takes no edit, whatever its series edits: the lock every builder asks, over the
    // record the session edits.
    const lockedRecord = useMemo((): LockedRecord | undefined => (editing === undefined ? undefined
        : { sourceId: editing.sourceId, keyType: editing.keyType, externalSources: editing.externalSources }), [editing]);
    // The record a Plan read only pages its rows from, by its name: its payload names no key type.
    const readRecord = useMemo(() => {
        const read = lockedRecord !== undefined ? undefined : recordSlice?.sourceId ?? windowedSourceOf(value.rows)?.id;
        return read === undefined ? undefined : normalizeRecordName(read);
    }, [lockedRecord, recordSlice, value.rows]);
    const readFrom = lockedRecord?.sourceId ?? readRecord;
    const lockVersion = useRecordLocks(readFrom === undefined ? NO_IDS : [readFrom]);
    const lock = useMemo((): PlanEntryLock | undefined => (lockedRecord === undefined ? undefined : {
        version: lockVersion,
        of: (id) => {
            const entry = entryOf(id);
            return entry === undefined ? undefined : sourceLock(lockedRecord, entry);
        },
    }), [lockedRecord, lockVersion]);
    // Where a row came from, asked the same rule read only too: of an entry whose key's type is not named, as of a
    // collection inside it (`LockedRecord`), which is of the entry's own source.
    const origins = useMemo(() => ({
        version: lockVersion,
        of: (id: PlanRowId): RowOrigin | undefined => {
            const entry = entryOf(id);
            if (entry === undefined) return undefined;
            if (lockedRecord !== undefined) return rowOrigin(lockedRecord, entry);
            return readRecord === undefined ? undefined : rowOrigin({ sourceId: `${readRecord}#${entry}`, keyType: none, externalSources: NO_IDS }, entry);
        },
    }), [lockedRecord, readRecord, lockVersion]);

    // ── The gestures ─────────────────────────────────────────────────────
    // Over rows read lean (#1438), a gesture on a row the session does not hold waits for the row read whole — every row
    // it touches asked in one request — and is drafted once they land.
    const waiting = useRef<{ requests: readonly { id: string; rows: PlanRowId[] }[]; gesture: PlanGesture; origin: Origin; label: string }[]>([]);
    const [waits, setWaits] = useState(0);
    const waitingIds = useMemo(() => [...new Set(waiting.current.flatMap((w) => w.requests.map((r) => r.id)))],
        // The queue is a ref; its count says when it moved.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [waits]);
    const landedRead = useCallback(() => whole === undefined || waitingIds.length === 0 || whole.readAll(waitingIds).type === "some", [whole, waitingIds]);
    // The rows the queue waits on.
    const inFlight = useMemo((): ReadonlySet<RowKey> => (waiting.current.length === 0 ? NO_ROWS
        : new Set(waiting.current.flatMap((w) => w.requests.flatMap((r) => r.rows.map(rowKeyOf))))),
    // The queue is a ref; its count says when it moved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [waits]);
    const { result: landed } = useTrackedEvaluation(landedRead);
    /** Write one gesture into the entries it touches, and record it as one transaction. */
    const record = (requests: readonly { id: string; rows: PlanRowId[] }[], gesture: PlanGesture, origin: Origin, label: string): boolean => {
        if (editing === undefined || codec === undefined || observed === undefined || !session.writable) return false;
        // What drew the gesture said why before it got here: an entry loads write is never drafted.
        if (lockedRecord !== undefined && requests.some((request) => sourceLock(lockedRecord, request.id) !== undefined)) return false;
        // Every row it touches not drafted yet is read whole, all of them in one request.
        const unheld = requests.filter((r) => !session.entries.has(r.id)).map((r) => r.id);
        if (whole !== undefined && unheld.length > 0 && whole.readAll(unheld).type !== "some") {
            waiting.current.push({ requests, gesture, origin, label });
            setWaits((n) => n + 1);
            return true;
        }
        session.observeBase(observed.base);
        const befores: EntryVersion<PlanEntryRef>[] = [];
        const wire: { id: string; entry: Uint8Array; rows: PlanRowId[]; gesture: PlanGesture }[] = [];
        for (const request of requests) {
            let before: EntryVersion<PlanEntryRef>;
            try { before = original(request.id); }
            catch (err) {
                console.error("[Plan] a gesture's entry could not be read:", err);
                continue;
            }
            const now = entryValueOf(before);
            if (now === undefined) continue;
            befores.push(before);
            wire.push({ id: request.id, entry: codec.encode(now.value), rows: request.rows, gesture });
        }
        if (wire.length === 0) return false;
        let written: ReturnType<PlanEditingValue["write"]>;
        try { written = editing.write(wire); }
        catch (err) {
            console.error("[Plan] a gesture could not be written:", err);
            return false;
        }
        const updates: EntryUpdate<PlanEntryRef>[] = [];
        written.forEach((out, i) => {
            if (out.type !== "some") return;
            const before = befores[i]!;
            updates.push({
                id: wire[i]!.id, before,
                after: { draft: variant("value", codec.decode(out.value)), wire: before.wire, place: before.place },
            });
        });
        if (updates.length === 0) return false;
        // One step of the Plan's one history, once it holds this session (#1194).
        const history = joinedHistory();
        return history !== undefined ? history.record([{ key: historyKey, updates }], origin, label) : session.record(updates, origin, label);
    };
    const gestures = {
        drop(event: DragEventValue): boolean {
            if (event.type !== "add") return false;
            const { from, into, duplicate } = event.value;
            const id = rowIdOfKey(into.row);
            const entry = id !== undefined ? entryOf(id) : undefined;
            const at = fromPlanSlot(value.axis.type, into.slot);
            if (id === undefined || entry === undefined || at === undefined) return false;
            // The new item's id, minted here and unique among every id the canvas holds (#1436).
            const held = elementKeysOf(args.rows);
            const item = mintKey((key) => held.has(key));
            return record([{ id: entry, rows: [id] }], variant("drop", { from, row: id, at, duplicate, id: item }), "drop",
                `Drop ${from.key} on ${args.labelOf(into.row)}`);
        },
        move(request: PlanMoveRequest): boolean {
            const from = rowIdOfKey(request.from);
            const to = rowIdOfKey(request.to);
            const source = from !== undefined ? entryOf(from) : undefined;
            const target = to !== undefined ? entryOf(to) : undefined;
            if (from === undefined || to === undefined || source === undefined || target === undefined) return false;
            // The row it leaves is written first: its write takes the item,
            // the target's puts it (#825). One entry holding both rows is one
            // request over both, in that order.
            const requests = source === target
                ? [{ id: source, rows: request.from === request.to ? [from] : [from, to] }]
                : [{ id: source, rows: [from] }, { id: target, rows: [to] }];
            const gesture = variant("move", { key: request.key, from, to, start: request.span.start, end: request.span.end });
            const label = request.origin === "resize"
                ? `Resize ${request.label}`
                : request.from === request.to ? `Move ${request.label}` : `Move ${request.label} to ${args.labelOf(request.to)}`;
            return record(requests, gesture, request.origin, label);
        },
        typeValue(typed: PlanTypedValue, label: string): boolean {
            const id = rowIdOfKey(typed.rowKey);
            const entry = id !== undefined ? entryOf(id) : undefined;
            if (id === undefined || entry === undefined) return false;
            const gesture = variant("value", {
                row: id, position: BigInt(typed.position), at: typed.at, value: typed.value === undefined ? none : some(typed.value),
            });
            return record([{ id: entry, rows: [id] }], gesture, "typed", label);
        },
        action(action: HistoryAction): void {
            // The history's, across every source, once it holds this session (#1194).
            const history = joinedHistory();
            if (history !== undefined) history.act(action);
            else if (action === "apply") void session.apply();
            else if (action === "refresh") session.refresh();
            else session[action]();
        },
    };
    // Stable to the rows and the drag layer: each runs the latest render's.
    const current = useRef(gestures);
    current.current = gestures;
    const recordNow = useRef(record);
    recordNow.current = record;
    // The gestures waiting on rows read whole, drafted once they land, in the order they were made.
    useLayoutEffect(() => {
        if (!landed.ok || landed.value !== true || waiting.current.length === 0) return;
        const queued = waiting.current;
        waiting.current = [];
        for (const w of queued) recordNow.current(w.requests, w.gesture, w.origin, w.label);
        // Nothing in flight now.
        setWaits((n) => n + 1);
    }, [landed]);
    const drop = useCallback((event: DragEventValue) => current.current.drop(event), []);
    const move = useCallback((request: PlanMoveRequest) => current.current.move(request), []);
    const typeValue = useCallback((typed: PlanTypedValue, label: string) => current.current.typeValue(typed, label), []);
    const action = useCallback((a: HistoryAction) => current.current.action(a), []);

    return {
        enabled: editing !== undefined,
        session,
        historyKey,
        available: editing !== undefined && available,
        lock,
        origin: origins.of,
        version,
        value: shownValue,
        data: shownData,
        draftsVersion: drafts.version,
        drafted: drafts,
        marks,
        drop,
        move,
        typeValue,
        inFlight,
        action,
    };
}
