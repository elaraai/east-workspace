/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The SnapGrid's editing session (#990) — the session every editable collection
 * shares (`useEditSession`, #879), over the SnapGrid's rows.
 *
 * A gesture writes the rows it changes, whole — a tile's row, span or height —
 * and PLACES the rows it moves: a tile's place is the order of `data`. Every
 * placed row states its place against the order the drafts leave, restated at
 * each gesture while it stays placed, and the session applies placements
 * anchors first, so Apply leaves exactly the order the canvas shows. The
 * canvas draws the drafted rows through the same `Editing.apply` Apply runs
 * (`EditSession.applied`), so a draft looks exactly as Apply will leave it —
 * and hands them to the author's `editing.onDrafted` whenever they change
 * (#996), so a pane beside the canvas reads what it shows.
 *
 * A host whose own sessions are edited beside the tiles — a page's starting
 * filters (#1673) — joins them to the canvas's under one history it keeps
 * ({@link SnapGridJoined}): the canvas's gestures are steps of that history,
 * and Undo, Redo, Discard and Save its own.
 *
 * Where `edit.through` names the field a tile's reach down the grid is held in
 * (#1868), a reach is a gesture of its own ({@link SnapGridEditing.reach}),
 * held so every row it reaches keeps room; a tile moved out of its row, a
 * copy and a tile added reach no row; and every gesture that takes the last
 * row of a tile's reach writes, in the same step, the reach it keeps
 * (`keptReach`).
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import {
    ArrayType, OptionType, decodeBeast2For, encodeBeast2For, equalFor, fromEastTypeValue, none, some, variant, type EastType,
} from "@elaraai/east";
import { EditingPlacementType } from "@elaraai/east-ui/internal";
import { useEditSession, type EditingValue } from "../../editing/use-edit-session.js";
import { EntryRefType } from "../../editing/keep.js";
import type { EditHistory } from "../../editing/history.js";
import { historyKeyOf } from "../../editing/kept.js";
import type { EditIssue, EditSession, EditSessionBinding, EntryUpdate, EntryVersion, Origin, Placement } from "../../editing/session.js";
import { kindOfIssue, wholeEntryReadiness } from "../../editing/draft.js";
import type { HistoryAction } from "../../editing/HistoryBar.js";
import {
    MAX_TILES, SNAP_GRID_COLUMNS, heldReach, heldSpan, keptReach, landingOf, newRowKey, freshKey, placeTile, roomsOf, rowDrop, rowsOf,
    type SnapGridDrop, type SnapGridEdit, type SnapGridTile, type SnapGridWrite,
} from "./model.js";
import type { SnapGridEditorCell, SnapGridEditorValue } from "./index.js";

/** One row as the session holds it — its identity. */
export interface SnapGridEntryRef {
    /** The row's identity — its `edit.key` field. */
    readonly id: string;
}

/** A drafted tile's mark — the Sheet's (#879). */
export type SnapGridDraftMark = "pending" | "incomplete" | "invalid";

/** A host's own session, edited beside the canvas's tiles (#1673): its gestures are steps of the canvas's history. */
export interface SnapGridJoinedSession {
    /** Its key in the history. */
    readonly key: string;
    /** The session. */
    readonly session: EditSession<SnapGridEntryRef>;
    /** What its banners call it — `Starting filters`. */
    readonly name: string;
    /** Where an issue of its is, in the host's words; the issue's entry by default. */
    readonly where?: ((issue: EditIssue) => string) | undefined;
}

/**
 * A host's sessions under one history with the canvas's (#1673): the history
 * the host keeps (`useKeptHistory`) and records its own gestures through,
 * which the canvas syncs its session and these into, its own first.
 */
export interface SnapGridJoined {
    /** The history. */
    readonly history: EditHistory<SnapGridEntryRef>;
    /** The host's sessions, after the canvas's. */
    readonly sessions: readonly SnapGridJoinedSession[];
}

/** No history to hear: a canvas whose session is its own history. */
const NO_SUBSCRIBE = (): (() => void) => () => undefined;
const NO_VERSION = (): number => 0;

/** A row, decoded — a struct of the author's fields. */
type Entry = Record<string, unknown>;

/** What {@link useSnapGridEditing} hands the canvas. */
export interface SnapGridEditing {
    /** The session: the tiles' drafts, marks and conflicts. */
    session: EditSession<SnapGridEntryRef>;
    /**
     * What the history item, the keys and a screen's Apply act on: the one
     * history over the session and its host's (#1673), else the session itself.
     */
    subject: EditSession<SnapGridEntryRef> | EditHistory<SnapGridEntryRef>;
    /** The session's key in that history. */
    key: string;
    /** Whether a gesture can be drafted now: a base observed, the session writable. */
    available: boolean;
    /** The session's version — moves with every change to it. */
    version: number;
    /** The cells the canvas draws — the drafts in place. */
    cells: readonly SnapGridEditorCell[];
    /** The tiles, in the drafted rows' order. */
    tiles: readonly SnapGridTile[];
    /** Whether a card lands — the author gave `edit.create`. */
    creates: boolean;
    /** Whether a tile's height is edited — `edit.height` names a field. */
    heights: boolean;
    /** Whether a tile's alignment is edited — `edit.align` names a field. */
    aligns: boolean;
    /** Whether a tile's reach down the grid is edited — `edit.through` names a field (#1868). */
    reaches: boolean;
    /** Each drafted tile's mark, by its key. */
    marks: ReadonlyMap<string, SnapGridDraftMark>;
    /** Move a tile to a drop, narrowed to `narrows` when given (a phone's slot, D4). Stable. @returns Whether it was drafted */
    move(key: string, drop: SnapGridDrop, narrows?: number): boolean;
    /** Move a tile into row `row`, counting from 1 — a full row's, or a row past the last, is a new row after it. Stable. @returns Whether it was drafted */
    rowTo(key: string, row: number): boolean;
    /** Set where a tile sits in a taller row. Stable. @returns Whether it was drafted */
    align(key: string, align: "top" | "center" | "stretch"): boolean;
    /** Add a card's new row at a drop, narrowed to `narrows` when given (a phone's slot, D4). Stable. @returns The new tile's key, when it was drafted */
    add(card: { library: string; key: string }, drop: SnapGridDrop, narrows?: number): string | undefined;
    /** Set a tile's span, held to its row's room; steps under one `joins` are one step of the history. Stable. @returns Whether it was drafted */
    resize(key: string, span: number, joins?: string): boolean;
    /** Set a tile's height — `null` its content's own. Stable. @returns Whether it was drafted */
    height(key: string, height: number | null, span?: number): boolean;
    /**
     * Set how far a tile reaches down the grid (#1868): the key of the last row it reaches, `null` its own row alone —
     * held so every row it reaches keeps room for its own tiles (`heldReach`); with it, as one gesture, its span, held to
     * the room of the rows it then reaches, and its height. Stable.
     * @returns Whether it was drafted: not without `edit.through`, nor for a reach, span and height it holds already
     */
    reach(key: string, through: string | null, span?: number, height?: number | null): boolean;
    /** Remove a tile. Stable. @returns Whether it was drafted */
    remove(key: string): boolean;
    /**
     * Set a field of a tile's entry, by name, to the value its bytes hold at the
     * field's type — what it shows, edited (#1672). Never its identity or its
     * place: its key, row, span, height and alignment are the other gestures',
     * by their rules. Stable.
     * @returns Whether it was drafted: not for a field the entry lacks, one of
     *   those, bytes of a value of another type, or the value it holds
     */
    field(key: string, name: string, bytes: Uint8Array): boolean;
    /**
     * Copy a tile's entry under a fresh key, after it in its row while the row
     * has room for it at its span — else in a new row after its row (#1672).
     * Stable.
     * @returns The copy's key, when it was drafted
     */
    duplicate(key: string): string | undefined;
    /**
     * Add an entry a host built, in a new row after a tile's row (#1673): its
     * bytes the entry's at the entries' type; its identity a fresh key made
     * from the one it holds, and its row the new row's — never the host's.
     * Stable.
     * @returns The new tile's key and its name, when it was drafted: not for bytes that are no entry, or after a tile the canvas does not hold
     */
    insert(after: string, bytes: Uint8Array): { readonly key: string; readonly label: string } | undefined;
    /** A history item action. Stable. */
    action(action: HistoryAction): void;
}

const placementEqual = equalFor(OptionType(EditingPlacementType));
const NO_MARKS: ReadonlyMap<string, SnapGridDraftMark> = new Map();
const idOfRef = (ref: SnapGridEntryRef): string => ref.id;

/**
 * The SnapGrid's editing session, its drafted cells and its gestures.
 *
 * @param value - The canvas's value, its `editing` declared
 * @param storageKey - The view's key
 * @param joined - A host's sessions under one history with the canvas's (#1673); omitted, the session is its own history
 * @returns The session, what acts on it, what the canvas draws, and the gestures
 */
export function useSnapGridEditing(value: SnapGridEditorValue, storageKey: string, joined?: SnapGridJoined): SnapGridEditing {
    const editing = value.editing.type === "some" ? value.editing.value : undefined;
    if (editing === undefined) throw new Error("SnapGrid: the editing canvas needs its editing declaration");
    const fields = editing.fields;
    const codec = useMemo(() => {
        const rowsType = ArrayType(fromEastTypeValue(editing.entryType));
        return {
            encode: encodeBeast2For(editing.entryType),
            equal: equalFor(editing.entryType),
            decodeEntry: decodeBeast2For(editing.entryType),
            encodeRows: encodeBeast2For(rowsType),
            decodeRows: decodeBeast2For(rowsType),
        };
    }, [editing.entryType]);
    const idOf = useCallback((row: Entry): string => row[fields.key] as string, [fields.key]);
    // Each field of an entry a host may set, by name: how its value is read, and told from the one it holds (#1672) —
    // every field but the identity and the place, which are the other gestures'.
    const fieldCodecs = useMemo(() => {
        const entry = fromEastTypeValue(editing.entryType);
        const types: Record<string, EastType> = entry.type === "Struct" ? entry.fields : {};
        const placed = new Set([fields.key, fields.row, fields.span,
            ...(fields.height.type === "some" ? [fields.height.value] : []), ...(fields.align.type === "some" ? [fields.align.value] : []),
            ...(fields.through.type === "some" ? [fields.through.value] : [])]);
        return new Map(Object.entries(types).filter(([name]) => !placed.has(name))
            .map(([name, type]) => [name, { decode: decodeBeast2For(type), equal: equalFor(type) }] as const));
    }, [editing.entryType, fields]);

    // ── The source's rows — the base every batch checks ─────────────────
    const rows = useMemo(
        () => (editing.snapshot.type === "some" ? codec.decodeRows(editing.snapshot.value) as Entry[] : []),
        [editing.snapshot, codec]);
    const refs = useMemo(() => rows.map((row): SnapGridEntryRef => ({ id: idOf(row) })), [rows, idOf]);
    const positions = useMemo(() => rows.map((_row, i) => i), [rows]);

    // ── The author's check, over the rows a draft changed ───────────────
    const sessionRef = useRef<EditSession<SnapGridEntryRef> | undefined>(undefined);
    const ready = useMemo<EditSessionBinding<SnapGridEntryRef>["ready"]>(() => {
        const check = editing.ready.type === "some" ? editing.ready.value : undefined;
        return check === undefined ? undefined : wholeEntryReadiness(check, () => sessionRef.current?.originals, codec);
    }, [editing.ready, codec]);

    const { session, observed, original, available, version } = useEditSession<SnapGridEntryRef>(
        editing as unknown as EditingValue, undefined, refs, positions, storageKey, { idOf: idOfRef, ready, wireType: EntryRefType });
    sessionRef.current = session;

    // ── One history over it and its host's own (#1673) ─────────────────
    // The session's key names it as the history's keys do: its source, its view and its schema.
    const key = useMemo(() => historyKeyOf(storageKey, editing as unknown as EditingValue),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- what names it, not the declaration's every field
        [storageKey, editing.sourceId, editing.entryType, editing.draftType]);
    const history = joined?.history;
    useLayoutEffect(() => {
        if (joined === undefined) return;
        joined.history.sync([[key, session], ...joined.sessions.map((held) => [held.key, held.session] as const)]);
    }, [joined, key, session]);
    // What the history says moves the canvas's bar: a gesture of the host's, as of its own.
    useSyncExternalStore(history?.subscribe ?? NO_SUBSCRIBE, history?.getSnapshot ?? NO_VERSION, history?.getSnapshot ?? NO_VERSION);

    // ── The drafted rows, and the cells they draw ───────────────────────
    const drafted = useMemo((): Entry[] => {
        if (session.pending === 0) return rows;
        const applied = session.applied() as Entry[] | undefined;
        return applied ?? rows;
        // The session is mutable; its version records each change.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [session, version, rows]);
    const cells = useMemo((): readonly SnapGridEditorCell[] => {
        if (drafted === rows) return value.cells;
        try {
            return editing.derive(codec.encodeRows(drafted));
        } catch (err) {
            console.error("[SnapGrid] the drafted tiles could not be drawn:", err);
            return value.cells;
        }
    }, [drafted, rows, value.cells, editing, codec]);
    // A cell is its row's, in the same order: `derive` maps every row to its cell.
    const tiles = useMemo((): SnapGridTile[] => cells.map((cell, i) => ({
        key: cell.key,
        id: drafted[i] !== undefined ? idOf(drafted[i]!) : cell.key,
        row: cell.row,
        through: cell.through.type === "some" ? cell.through.value : undefined,
        span: Number(cell.span),
        height: cell.height.type === "some" ? Number(cell.height.value) : undefined,
        minHeight: cell.minHeight.type === "some" ? Number(cell.minHeight.value) : undefined,
        label: cell.label.type === "some" ? cell.label.value : cell.key,
    })), [cells, drafted, idOf]);

    // ── The marks: a tile whose row a draft changed or placed ───────────
    const marks = useMemo((): ReadonlyMap<string, SnapGridDraftMark> => {
        if (session.pending === 0) return NO_MARKS;
        const readiness = session.readiness;
        const keyOf = new Map(tiles.map((t) => [t.id, t.key]));
        const out = new Map<string, SnapGridDraftMark>();
        for (const [id, now] of session.entries) {
            const key = keyOf.get(id);
            const was = session.originals.get(id);
            if (key === undefined || now.draft === undefined) continue;
            const same = was !== undefined && was.draft !== undefined
                && codec.equal((was.draft as { value: unknown }).value, (now.draft as { value: unknown }).value)
                && placementEqual(was.place, now.place);
            if (same) continue;
            // The row's OWN issues decide its mark — never another row's.
            const own = readiness.type !== "ready" ? readiness.value.filter((issue) => issue.entry === id) : [];
            out.set(key, readiness.type === "ready" || own.length === 0 ? "pending"
                : own.some((issue) => kindOfIssue(issue, readiness) === "invalid") ? "invalid" : "incomplete");
        }
        return out;
        // The session's entries and readiness move under its version.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [session, version, tiles, codec]);

    // ── The gestures ─────────────────────────────────────────────────────
    /**
     * Record a gesture as one transaction: every row it writes or removes,
     * the rows it places, and every row placed before whose place moved with
     * it — each stated after the row before it in the order the gesture
     * leaves. `written` is a row the gesture writes whole, in place of the
     * one drafted: a card's or a copy's new row, or a row with a field set.
     * A tile whose last row the gesture takes is written, in the same step,
     * to reach the rows of its run still there (#1868).
     */
    const record = (edit: SnapGridEdit, origin: Origin, label: string, removed?: string, written?: Entry, joins?: string): boolean => {
        if (observed === undefined || !session.writable) return false;
        session.observeBase(observed.base);
        const byId = new Map(drafted.map((row) => [idOf(row), row] as const));
        if (written !== undefined) byId.set(idOf(written), written);
        if (fields.through.type === "some") {
            const after = edit.order.map((id) => {
                const was = tiles.find((t) => t.id === id);
                const w = edit.writes.get(id);
                return { id, row: w?.row ?? was?.row ?? "", through: w?.through !== undefined ? w.through ?? undefined : was?.through };
            });
            for (const [id, kept] of keptReach(tiles, after)) edit.writes.set(id, { ...edit.writes.get(id), through: kept });
        }
        // The rows placed before: a draft stands elsewhere than its original.
        const placed = new Set(edit.placed);
        for (const [id, now] of session.entries) {
            if (now.draft !== undefined && !placementEqual(now.place, session.originals.get(id)?.place ?? none)) placed.add(id);
        }
        const touched = new Set([...edit.writes.keys(), ...placed, ...(removed !== undefined ? [removed] : [])]);
        const updates: EntryUpdate<SnapGridEntryRef>[] = [];
        for (const id of touched) {
            // A row the source does not hold — a card's — reads as absent.
            let before: EntryVersion<SnapGridEntryRef>;
            try { before = original(id); }
            catch (err) {
                console.error("[SnapGrid] a gesture's row could not be read:", err);
                return false;
            }
            if (id === removed) {
                updates.push({ id, before, after: { draft: undefined, wire: undefined, place: none } });
                continue;
            }
            const entry = byId.get(id);
            if (entry === undefined) continue;
            // The gesture's fields, written into the whole row.
            const next = { ...entry };
            const w = edit.writes.get(id);
            if (w?.row !== undefined) next[fields.row] = w.row;
            if (w?.span !== undefined) next[fields.span] = BigInt(w.span);
            if (w?.height !== undefined && fields.height.type === "some") {
                next[fields.height.value] = w.height === null ? none : some(BigInt(w.height));
            }
            if (w?.align !== undefined && fields.align.type === "some") next[fields.align.value] = variant(w.align, null);
            if (w?.through !== undefined && fields.through.type === "some") next[fields.through.value] = w.through === null ? none : some(w.through);
            // A placed row stands after the row before it in the order the gesture leaves.
            const at = edit.order.indexOf(id);
            const place: Placement = !placed.has(id) ? before.place
                : at <= 0 ? some(variant("ordered", variant("start", null)))
                    : some(variant("ordered", variant("after", edit.order[at - 1]!)));
            updates.push({ id, before, after: { draft: variant("value", next), wire: { id }, place } });
        }
        if (updates.length === 0) return false;
        // A step of the one history where the host's sessions join it, else of the session's own.
        return history === undefined ? session.record(updates, origin, label, joins) : history.record([{ key, updates }], origin, label, joins);
    };
    /**
     * A new row's tile: its own cell's — the key and the name the author maps
     * it to — at its entry's span, or at the span and height of the tile it
     * copies. `undefined` when its cell cannot be drawn, which is said.
     */
    const tileFor = (entry: Entry, what: string, named: string, like?: SnapGridTile): SnapGridTile | undefined => {
        let cell: SnapGridEditorCell | undefined;
        try { cell = editing.derive(codec.encodeRows([entry]))[0]; }
        catch (err) {
            console.error(`[SnapGrid] ${what} could not be drawn:`, err);
            return undefined;
        }
        return {
            key: cell?.key ?? idOf(entry), id: idOf(entry), row: entry[fields.row] as string, through: undefined, span: like?.span ?? Number(entry[fields.span] as bigint),
            height: like?.height, minHeight: like?.minHeight, label: cell?.label.type === "some" ? cell.label.value : named,
        };
    };
    /** A new row's entry reaches no row (#1868): a card's, a copy's or a host's, whatever it held. */
    const reachingNone = (entry: Entry): Entry => (fields.through.type === "some" ? { ...entry, [fields.through.value]: none } : entry);
    const gestures = {
        move(key: string, drop: SnapGridDrop, narrows?: number): boolean {
            const tile = tiles.find((t) => t.key === key);
            if (tile === undefined) return false;
            const landing = landingOf(rowsOf(tiles), drop, key);
            if (landing.kind !== "place") return false;
            // Placed at the narrowed span, so its row never rebalances; the span written with its place.
            const edit = placeTile(tiles, narrows === undefined ? tile : { ...tile, span: narrows }, landing.drop);
            if (narrows !== undefined) edit.writes.set(tile.id, { ...edit.writes.get(tile.id), span: narrows });
            return record(edit, "move", `Move ${tile.label}`);
        },
        rowTo(key: string, row: number): boolean {
            const drop = rowDrop(rowsOf(tiles), key, row);
            return drop !== undefined && gestures.move(key, drop);
        },
        align(key: string, align: "top" | "center" | "stretch"): boolean {
            const tile = tiles.find((t) => t.key === key);
            if (tile === undefined || fields.align.type !== "some") return false;
            const now = drafted.find((row) => idOf(row) === tile.id)?.[fields.align.value] as { type: string } | undefined;
            if (now?.type === align) return false;
            return record({ order: tiles.map((t) => t.id), writes: new Map([[tile.id, { align }]]), placed: [] },
                "typed", `Align ${tile.label}`);
        },
        add(card: { library: string; key: string }, drop: SnapGridDrop, narrows?: number): string | undefined {
            if (editing.create.type !== "some") return undefined;
            const landing = landingOf(rowsOf(tiles), drop, undefined);
            if (landing.kind !== "place") return undefined;
            const rowKey = drop.kind === "join" ? rowsOf(tiles)[drop.row]!.key : newRowKey(tiles);
            const id = freshKey(card.key, new Set(tiles.map((t) => t.id)));
            let entry: Entry;
            try { entry = codec.decodeEntry(editing.create.value(card, { key: id, row: rowKey })) as Entry; }
            catch (err) {
                console.error("[SnapGrid] a dropped card's row could not be built:", err);
                return undefined;
            }
            // A row whose identity another row holds would be that row.
            if (tiles.some((t) => t.id === idOf(entry))) {
                console.error(`[SnapGrid] edit.create returned a row whose ${fields.key} "${idOf(entry)}" another row holds — nothing was added`);
                return undefined;
            }
            entry = reachingNone({ ...entry, [fields.row]: rowKey });
            const tile = tileFor(entry, "a dropped card's tile", card.key);
            if (tile === undefined) return undefined;
            if (narrows !== undefined) tile.span = narrows;
            const edit = placeTile(tiles, tile, landing.drop);
            // The new row is written whole: the row it lands in, and its fitted span.
            edit.writes.set(tile.id, { ...edit.writes.get(tile.id), row: rowKey, ...(narrows !== undefined ? { span: narrows } : {}) });
            return record(edit, "drop", `Add ${tile.label}`, undefined, entry) ? tile.key : undefined;
        },
        resize(key: string, span: number, joins?: string): boolean {
            const tile = tiles.find((t) => t.key === key);
            if (tile === undefined) return false;
            const held = heldSpan(tiles, key, span);
            if (held === tile.span) return false;
            return record({ order: tiles.map((t) => t.id), writes: new Map([[tile.id, { span: held }]]), placed: [] },
                "resize", `Resize ${tile.label}`, undefined, undefined, joins);
        },
        height(key: string, height: number | null, span?: number): boolean {
            const tile = tiles.find((t) => t.key === key);
            if (tile === undefined || fields.height.type !== "some") return false;
            const w: SnapGridWrite = {};
            if ((tile.height ?? null) !== height) w.height = height;
            if (span !== undefined) {
                const held = heldSpan(tiles, key, span);
                if (held !== tile.span) w.span = held;
            }
            if (w.height === undefined && w.span === undefined) return false;
            return record({ order: tiles.map((t) => t.id), writes: new Map([[tile.id, w]]), placed: [] },
                "resize", `Resize ${tile.label}`);
        },
        reach(key: string, through: string | null, span?: number, height?: number | null): boolean {
            const tile = tiles.find((t) => t.key === key);
            if (tile === undefined || fields.through.type !== "some") return false;
            const rows = rowsOf(tiles);
            const own = rows.findIndex((r) => r.key === tile.row);
            const asked = through === null ? own : rows.findIndex((r) => r.key === through);
            if (asked < 0) return false;
            const candidate = span === undefined
                ? tiles
                : tiles.map((t) => (t.key === key ? { ...t, span: heldSpan(tiles, key, span) } : t));
            const held = heldReach(candidate, key, asked);
            const next = held > own ? rows[held]!.key : null;
            const w: SnapGridWrite = {};
            if (next !== (tile.through ?? null)) w.through = next;
            if (span !== undefined) {
                const spanned = heldSpan(tiles.map((t) => (t.key === key ? { ...t, through: next ?? undefined } : t)), key, span);
                if (spanned !== tile.span) w.span = spanned;
            }
            if (height !== undefined && fields.height.type === "some" && (tile.height ?? null) !== height) w.height = height;
            if (w.through === undefined && w.span === undefined && w.height === undefined) return false;
            return record({ order: tiles.map((t) => t.id), writes: new Map([[tile.id, w]]), placed: [] },
                "resize", `Resize ${tile.label}`);
        },
        remove(key: string): boolean {
            const tile = tiles.find((t) => t.key === key);
            if (tile === undefined) return false;
            return record({ order: tiles.map((t) => t.id).filter((id) => id !== tile.id), writes: new Map(), placed: [] },
                "remove", `Remove ${tile.label}`, tile.id);
        },
        field(key: string, name: string, bytes: Uint8Array): boolean {
            const tile = tiles.find((t) => t.key === key);
            const held = fieldCodecs.get(name);
            if (tile === undefined || held === undefined) return false;
            const row = drafted.find((r) => idOf(r) === tile.id);
            if (row === undefined) return false;
            let value: unknown;
            try { value = held.decode(bytes); }
            catch (err) {
                console.error(`[SnapGrid] the value asked for "${name}" could not be read:`, err);
                return false;
            }
            if (held.equal(row[name], value)) return false;
            return record({ order: tiles.map((t) => t.id), writes: new Map([[tile.id, {}]]), placed: [] },
                "typed", `Edit ${tile.label}`, undefined, { ...row, [name]: value });
        },
        duplicate(key: string): string | undefined {
            const tile = tiles.find((t) => t.key === key);
            const row = tile === undefined ? undefined : drafted.find((r) => idOf(r) === tile.id);
            if (tile === undefined || row === undefined) return undefined;
            const rows = rowsOf(tiles);
            const at = rows.findIndex((r) => r.tiles.some((t) => t.key === key));
            const own = rows[at]!;
            // After it in its row while the row has room for it at its span — nothing in the row narrows, what reaches into
            // the row counted (#1868) — else in a new row after its row.
            const free = (roomsOf(tiles)[at] ?? SNAP_GRID_COLUMNS) - own.tiles.reduce((sum, t) => sum + t.span, 0);
            const drop: SnapGridDrop = free >= tile.span && own.tiles.length < MAX_TILES
                ? { kind: "join", row: at, pos: own.tiles.findIndex((t) => t.key === key) + 1 }
                : { kind: "gap", at: at + 1 };
            const rowKey = drop.kind === "join" ? rows[at]!.key : newRowKey(tiles);
            const id = freshKey(tile.id, new Set(tiles.map((t) => t.id)));
            const entry: Entry = reachingNone({ ...row, [fields.key]: id, [fields.row]: rowKey });
            const copy = tileFor(entry, "a copied tile", tile.label, tile);
            if (copy === undefined) return undefined;
            const edit = placeTile(tiles, copy, drop);
            edit.writes.set(id, { ...edit.writes.get(id), row: rowKey });
            return record(edit, "insert", `Duplicate ${tile.label}`, undefined, entry) ? copy.key : undefined;
        },
        insert(after: string, bytes: Uint8Array): { readonly key: string; readonly label: string } | undefined {
            const at = rowsOf(tiles).findIndex((r) => r.tiles.some((t) => t.key === after));
            if (at < 0) return undefined;
            let given: Entry;
            try { given = codec.decodeEntry(bytes) as Entry; }
            catch (err) {
                console.error("[SnapGrid] the entry asked to be added could not be read:", err);
                return undefined;
            }
            // Its identity and its row are the canvas's: a fresh key from the one it holds, and the new row's.
            const rowKey = newRowKey(tiles);
            const id = freshKey(idOf(given), new Set(tiles.map((t) => t.id)));
            const entry: Entry = reachingNone({ ...given, [fields.key]: id, [fields.row]: rowKey });
            const tile = tileFor(entry, "an added tile", id);
            if (tile === undefined) return undefined;
            const edit = placeTile(tiles, tile, { kind: "gap", at: at + 1 });
            edit.writes.set(id, { ...edit.writes.get(id), row: rowKey });
            return record(edit, "insert", `Add ${tile.label}`, undefined, entry) ? { key: tile.key, label: tile.label } : undefined;
        },
        action(action: HistoryAction): void {
            if (history !== undefined) history.act(action);
            else if (action === "apply") void session.apply();
            else if (action === "refresh") session.refresh();
            else session[action]();
        },
    };
    // Stable to the canvas and the drag layer: each runs the latest render's.
    const current = useRef(gestures);
    current.current = gestures;
    const move = useCallback((key: string, drop: SnapGridDrop, narrows?: number) => current.current.move(key, drop, narrows), []);
    const rowTo = useCallback((key: string, row: number) => current.current.rowTo(key, row), []);
    const align = useCallback((key: string, a: "top" | "center" | "stretch") => current.current.align(key, a), []);
    const add = useCallback((card: { library: string; key: string }, drop: SnapGridDrop, narrows?: number) => current.current.add(card, drop, narrows), []);
    const resize = useCallback((key: string, span: number, joins?: string) => current.current.resize(key, span, joins), []);
    const height = useCallback((key: string, h: number | null, span?: number) => current.current.height(key, h, span), []);
    const reach = useCallback((key: string, through: string | null, span?: number, h?: number | null) => current.current.reach(key, through, span, h), []);
    const remove = useCallback((key: string) => current.current.remove(key), []);
    const field = useCallback((key: string, name: string, bytes: Uint8Array) => current.current.field(key, name, bytes), []);
    const duplicate = useCallback((key: string) => current.current.duplicate(key), []);
    const insert = useCallback((after: string, bytes: Uint8Array) => current.current.insert(after, bytes), []);
    const action = useCallback((a: HistoryAction) => current.current.action(a), []);

    // ── The rows the canvas draws, heard by the author (#996) ──────────
    // As it mounts and whenever they change — a gesture, an undo or a redo,
    // a Discard, a source that moved; the same rows twice are heard once.
    const heard = useRef<Uint8Array | undefined>(undefined);
    useEffect(() => {
        const hear = editing.onDrafted.type === "some" ? editing.onDrafted.value : undefined;
        if (hear === undefined) return;
        let bytes: Uint8Array;
        try { bytes = codec.encodeRows(drafted); }
        catch (err) {
            console.error("[SnapGrid] the drafted rows could not be encoded:", err);
            return;
        }
        const last = heard.current;
        if (last !== undefined && last.length === bytes.length && last.every((b, i) => b === bytes[i])) return;
        heard.current = bytes;
        try { hear(bytes); }
        catch (err) { console.error("[SnapGrid] editing.onDrafted failed:", err); }
    }, [drafted, editing.onDrafted, codec]);

    return {
        session, subject: history ?? session, key, available, version, cells, tiles, marks,
        creates: editing.create.type === "some",
        heights: fields.height.type === "some",
        aligns: fields.align.type === "some",
        reaches: fields.through.type === "some",
        move, rowTo, align, add, resize, height, reach, remove, field, duplicate, insert, action,
    };
}
