/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The SnapGrid's editing session (#990) — the session every editable collection
 * shares (`useEditSession`, #879), over the SnapGrid's rows.
 *
 * The rows are one tree of tiles and groups (#1962): a row's `parent` names
 * the group it sits in, and its `width` and `height` are its sizes, each in
 * the field `edit` names. A gesture is an edit of that tree by the layout
 * model (`layout.ts`) — a tile placed beside a node, taken out, resized, a
 * group turned or its shares made equal — and the canvas writes what the edit
 * changed ({@link SnapGridEditing}): each row whose group or sizes moved, a
 * group the edit made (built by the author's `edit.group`) and a group it
 * dissolved, removed — several rows written and several removed, as one step.
 * A row's place in the tree among its siblings is the order of `data`: every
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
 * @packageDocumentation
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import {
    ArrayType, OptionType, StringType, decodeBeast2For, encodeBeast2For, equalFor, fromEastTypeValue, none, some, unchangedFor, variant,
    type EastType,
} from "@elaraai/east";
import { EditingPlacementType, SnapGrid } from "@elaraai/east-ui/internal";
import { useEditSession, type EditingValue } from "../../editing/use-edit-session.js";
import { EntryRefType } from "../../editing/keep.js";
import type { EditHistory } from "../../editing/history.js";
import { historyKeyOf } from "../../editing/kept.js";
import type { EditIssue, EditSession, EditSessionBinding, EntryUpdate, EntryVersion, Origin, Placement } from "../../editing/session.js";
import { kindOfIssue, wholeEntryReadiness } from "../../editing/draft.js";
import type { HistoryAction } from "../../editing/HistoryBar.js";
import {
    equalShares, find, landedTile, landingOf, placeTile, removeTile, share, turn, walk,
    type LayoutDirection, type LayoutDrop, type LayoutGroup, type LayoutNode, type LayoutPrefer, type LayoutSize, type PageLayout,
} from "./layout.js";
import { layoutSize, leastOf, pageTree, sizeValue, type SnapGridSizeValue } from "./page-layout.js";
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

/** A node of the page, as the canvas names it: its row's identity, its name, and whether it is a group. */
export interface SnapGridNode {
    /** The cell's key — the node's identity on the canvas. */
    readonly key: string;
    /** Its row's identity — what the session and `Editing.apply` address it by. */
    readonly id: string;
    /** Its name: its label, else its key. */
    readonly label: string;
    /** Whether it is a group. */
    readonly group: boolean;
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
    /** The page the drafted cells describe (L1, L10's reader rule); `null` for none. */
    tree: LayoutNode | null;
    /** Every node, by its key, in the drafted rows' order. */
    nodes: ReadonlyMap<string, SnapGridNode>;
    /** Whether a card lands — the author gave `edit.create`. */
    creates: boolean;
    /** Whether the canvas makes and turns groups — the author gave `edit.group`. */
    groups: boolean;
    /** Each drafted tile's mark, by its key. */
    marks: ReadonlyMap<string, SnapGridDraftMark>;
    /**
     * Whether a drop would be drafted: a place for what is dragged (L11), and a
     * group it would make one the canvas can make (`edit.group`). Stable.
     */
    lands(drop: LayoutDrop, moving?: string): boolean;
    /** Move a tile to a drop (L12 to L14). Stable. @returns Whether it was drafted */
    move(key: string, drop: LayoutDrop): boolean;
    /**
     * Add a card's new row at a drop, its sizes the ones `edit.create` returns
     * (L13) — but for a height that fills a column with no room for it, as
     * `laid`, the page as the canvas lays it out, tells: that one is given in
     * px (`landedTile`). Stable.
     * @returns The new tile's key, when it was drafted
     */
    add(card: { library: string; key: string }, drop: LayoutDrop, laid?: PageLayout): string | undefined;
    /**
     * Write a node's new sizes, and its group's: `sizes` is the page as
     * `sizeBy`, `sizeAs` or `sizeTo` left it (L15 to L17). Steps under one
     * `joins` are one step of the history. Stable.
     * @returns Whether it was drafted: not for a page that changed nothing
     */
    size(key: string, sizes: LayoutNode | null, joins?: string): boolean;
    /** Turn a group across or down — its entry built again by `edit.group`. Stable. @returns Whether it was drafted */
    turn(key: string, direction: LayoutDirection): boolean;
    /** Make a group's shares equal. Stable. @returns Whether it was drafted */
    equal(key: string): boolean;
    /** Remove a tile (L14); a group goes when its tiles do. Stable. @returns Whether it was drafted */
    remove(key: string): boolean;
    /**
     * Set a field of a node's entry, by name, to the value its bytes hold at
     * the field's type — what it shows, edited (#1672). Never its identity,
     * its group or its sizes: those are the other gestures', by their rules.
     * Stable.
     * @returns Whether it was drafted: not for a field the entry lacks, one of
     *   those, bytes of a value of another type, or the value it holds
     */
    field(key: string, name: string, bytes: Uint8Array, joins?: string): boolean;
    /** Copy a tile's entry under a fresh key, to its right (#1672). Stable. @returns The copy's key, when it was drafted */
    duplicate(key: string): string | undefined;
    /**
     * Add an entry a host built, below a tile (#1673): its bytes the entry's at
     * the entries' type; its identity a fresh key made from the one it holds,
     * and its group the canvas's — never the host's. Stable.
     * @returns The new tile's key and its name, when it was drafted: not for bytes that are no entry, or below a tile the canvas does not hold
     */
    insert(after: string, bytes: Uint8Array, joins?: string): { readonly key: string; readonly label: string } | undefined;
    /** A history item action. Stable. */
    action(action: HistoryAction): void;
}

const placementEqual = equalFor(OptionType(EditingPlacementType));
const parentEqual = equalFor(OptionType(StringType));
const sizeEqual = equalFor(SnapGrid.Types.Size);
const NO_MARKS: ReadonlyMap<string, SnapGridDraftMark> = new Map();
const idOfRef = (ref: SnapGridEntryRef): string => ref.id;
const isGroup = (node: LayoutNode): node is LayoutGroup => "children" in node;
const AXIS = { across: "w", down: "h" } as const;

/**
 * A key no row holds: `base-1`, `base-2`, … — the first one free.
 *
 * @param base - What the key is made from
 * @param taken - The keys held
 * @returns The key
 */
export function freshKey(base: string, taken: ReadonlySet<string>): string {
    for (let n = 1; ; n++) {
        const key = `${base}-${n}`;
        if (!taken.has(key)) return key;
    }
}

/** Whether the page's root is the column several roots make (L10): a `down` group keyed `""` that fills its room. */
const isImplicit = (tree: LayoutNode | null): boolean => tree !== null && tree.key === "" && isGroup(tree) && tree.dir === "down"
    && tree.w.kind === "share" && tree.w.p >= 99.999 && tree.h.kind === "share" && tree.h.p >= 99.999;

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
            equal: unchangedFor(editing.entryType),
            decodeEntry: decodeBeast2For(editing.entryType),
            encodeRows: encodeBeast2For(rowsType),
            decodeRows: decodeBeast2For(rowsType),
        };
    }, [editing.entryType]);
    const idOf = useCallback((row: Entry): string => row[fields.key] as string, [fields.key]);
    // Each field of an entry a host may set, by name: how its value is read, and told from the one it holds (#1672) —
    // every field but the identity, the group and the sizes, which are the other gestures'.
    const fieldCodecs = useMemo(() => {
        const entry = fromEastTypeValue(editing.entryType);
        const types: Record<string, EastType> = entry.type === "Struct" ? entry.fields : {};
        const placed = new Set([fields.key, fields.parent, fields.width, fields.height]);
        return new Map(Object.entries(types).filter(([name]) => !placed.has(name))
            .map(([name, type]) => [name, { decode: decodeBeast2For(type), equal: unchangedFor(type) }] as const));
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
        return check === undefined ? undefined : wholeEntryReadiness(check, () => sessionRef.current?.originals, editing.entryType);
    }, [editing.ready, editing.entryType]);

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
    const tree = useMemo(() => pageTree(cells), [cells]);
    // A cell is its row's, in the same order: `derive` maps every row to its cell.
    const nodes = useMemo((): ReadonlyMap<string, SnapGridNode> => new Map(cells.map((cell, i) => [cell.key, {
        key: cell.key,
        id: drafted[i] !== undefined ? idOf(drafted[i]!) : cell.key,
        label: cell.label.type === "some" ? cell.label.value : cell.key,
        group: cell.direction.type === "some",
    }] as const)), [cells, drafted, idOf]);

    // ── The marks: a tile whose row a draft changed or placed ───────────
    const marks = useMemo((): ReadonlyMap<string, SnapGridDraftMark> => {
        if (session.pending === 0) return NO_MARKS;
        const readiness = session.readiness;
        const keyOf = new Map([...nodes.values()].map((n) => [n.id, n.key]));
        const out = new Map<string, SnapGridDraftMark>();
        for (const [id, now] of session.entries) {
            const nodeKey = keyOf.get(id);
            const was = session.originals.get(id);
            if (nodeKey === undefined || now.draft === undefined) continue;
            const same = was !== undefined && was.draft !== undefined
                && codec.equal((was.draft as { value: unknown }).value, (now.draft as { value: unknown }).value)
                && placementEqual(was.place, now.place);
            if (same) continue;
            // The row's OWN issues decide its mark — never another row's.
            const own = readiness.type !== "ready" ? readiness.value.filter((issue) => issue.entry === id) : [];
            out.set(nodeKey, readiness.type === "ready" || own.length === 0 ? "pending"
                : own.some((issue) => kindOfIssue(issue, readiness) === "invalid") ? "invalid" : "incomplete");
        }
        return out;
        // The session's entries and readiness move under its version.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [session, version, nodes, codec]);

    // ── The gestures ─────────────────────────────────────────────────────
    const groupOf = editing.group.type === "some" ? editing.group.value : undefined;
    /** Every key and identity held: what a fresh key avoids. */
    const takenKeys = (): Set<string> => new Set([...nodes.keys(), ...[...nodes.values()].map((n) => n.id)]);
    /** Fresh keys for the groups an edit makes: `group-1`, `group-2`, …, in the order it asks. */
    const groupKeys = (): (() => string) => {
        const taken = takenKeys();
        return () => {
            const k = freshKey("group", taken);
            taken.add(k);
            return k;
        };
    };
    /**
     * The tree an edit leaves, as rows hold it: the column several roots make
     * stays a column of roots; a `""` group that is no longer that column —
     * turned, sized, or nested beside another — takes a fresh key, to be
     * written as a group of its own (L10).
     */
    const normalize = (next: LayoutNode | null, fresh: () => string): LayoutNode | null => {
        if (next === null || isImplicit(next)) return next;
        const found = find(next, "");
        if (found !== null) found.node.key = fresh();
        return next;
    };
    /** Whether an edit's tree holds a group the rows do not: one the canvas must make. */
    const makesGroup = (next: LayoutNode | null): boolean => {
        let makes = false;
        walk(next, (node) => {
            if (isGroup(node) && !(next === node && isImplicit(node)) && !nodes.has(node.key)) makes = true;
        });
        return makes;
    };
    /**
     * Record an edit's tree as one transaction: every row whose group or sizes
     * it changed, the groups it made (`edit.group`'s entries) and turned, the
     * rows it took out, and every row whose place among its siblings moved —
     * each stated after the row before it in the order the tree leaves.
     * `made` holds rows written whole, by their node's key: a card's, a copy's
     * or a host's new row, or a row with a field set.
     */
    const commit = (next: LayoutNode | null, origin: Origin, label: string, made?: ReadonlyMap<string, Entry>, joins?: string): boolean => {
        if (observed === undefined || !session.writable) return false;
        const byId = new Map(drafted.map((row) => [idOf(row), row] as const));
        const cellOf = new Map(cells.map((cell) => [cell.key, cell] as const));
        const implicit = isImplicit(next);
        // Each node the tree holds, in reading order, a group before its children: its row, written.
        const order: string[] = [];
        const written = new Map<string, Entry>();
        let refused = false;
        const visit = (node: LayoutNode, parent: LayoutGroup | null): void => {
            if (refused) return;
            if (!(parent === null && implicit)) {
                const known = nodes.get(node.key);
                const id = known?.id ?? (made?.get(node.key) !== undefined ? idOf(made.get(node.key)!) : node.key);
                const parentId = parent === null || (implicit && parent === next) ? undefined : nodes.get(parent.key)?.id ?? parent.key;
                const parentValue = parentId === undefined ? none : some(parentId);
                const width: SnapGridSizeValue = sizeValue(node.w);
                const height: SnapGridSizeValue = sizeValue(node.h);
                let base = made?.get(node.key) ?? (known === undefined ? undefined : byId.get(known.id));
                let whole = made?.has(node.key) === true;
                if (isGroup(node)) {
                    const was = cellOf.get(node.key);
                    const turned = was !== undefined && was.direction.type === "some" && was.direction.value.type !== node.dir;
                    if (known === undefined || turned) {
                        // A group made, or turned: its entry is the author's.
                        if (groupOf === undefined) { refused = true; return; }
                        try {
                            base = codec.decodeEntry(groupOf({ key: id, parent: parentValue, direction: variant(node.dir, null), width, height })) as Entry;
                        } catch (err) {
                            console.error("[SnapGrid] a group's row could not be built:", err);
                            refused = true;
                            return;
                        }
                        if (known === undefined && byId.has(idOf(base)) && idOf(base) !== id) {
                            console.error(`[SnapGrid] edit.group returned a row whose ${fields.key} "${idOf(base)}" another row holds — nothing was drafted`);
                            refused = true;
                            return;
                        }
                        whole = true;
                    }
                }
                if (base === undefined) { refused = true; return; }
                const row: Entry = { ...base, [fields.key]: id, [fields.parent]: parentValue, [fields.width]: width, [fields.height]: height };
                const changed = whole || !parentEqual(base[fields.parent] as typeof parentValue, parentValue)
                    || !sizeEqual(base[fields.width] as SnapGridSizeValue, width) || !sizeEqual(base[fields.height] as SnapGridSizeValue, height);
                if (changed) written.set(id, row);
                order.push(id);
            }
            if (isGroup(node)) for (const child of node.children) visit(child, node);
        };
        if (next !== null) visit(next, null);
        if (refused) return false;
        session.observeBase(observed.base);
        const kept = new Set(order);
        const removed = drafted.map(idOf).filter((id) => !kept.has(id));
        // The rows placed: a row new to the page, a row whose neighbour before it among the rows the page held and
        // keeps moved — a row only inserted before is not moved — and every row placed before.
        const held = drafted.map(idOf).filter((id) => kept.has(id));
        const before = new Map<string, string | undefined>();
        held.forEach((id, i) => before.set(id, i === 0 ? undefined : held[i - 1]));
        const placed = new Set<string>();
        const stays = order.filter((id) => before.has(id));
        order.forEach((id) => { if (!before.has(id)) placed.add(id); });
        stays.forEach((id, i) => { if (before.get(id) !== (i === 0 ? undefined : stays[i - 1])) placed.add(id); });
        for (const [id, now] of session.entries) {
            if (now.draft !== undefined && kept.has(id) && !placementEqual(now.place, session.originals.get(id)?.place ?? none)) placed.add(id);
        }
        const touched = new Set([...written.keys(), ...placed, ...removed]);
        const updates: EntryUpdate<SnapGridEntryRef>[] = [];
        for (const id of touched) {
            // A row the source does not hold — a card's — reads as absent.
            let was: EntryVersion<SnapGridEntryRef>;
            try { was = original(id); }
            catch (err) {
                console.error("[SnapGrid] a gesture's row could not be read:", err);
                return false;
            }
            if (!kept.has(id)) {
                updates.push({ id, before: was, after: { draft: undefined, wire: undefined, place: none } });
                continue;
            }
            const entry = written.get(id) ?? byId.get(id);
            if (entry === undefined) continue;
            // A placed row stands after the row before it in the order the edit leaves.
            const at = order.indexOf(id);
            const alreadyStart = at === 0 && order.length > 1
                && was.place.type === "some" && was.place.value.type === "ordered"
                && was.place.value.value.type === "before" && was.place.value.value.value === order[1];
            const place: Placement = !placed.has(id) || alreadyStart ? was.place
                : at <= 0 ? some(variant("ordered", variant("start", null)))
                    : some(variant("ordered", variant("after", order[at - 1]!)));
            updates.push({ id, before: was, after: { draft: variant("value", entry), wire: { id }, place } });
        }
        if (updates.length === 0) return false;
        // A step of the one history where the host's sessions join it, else of the session's own.
        return history === undefined ? session.record(updates, origin, label, joins) : history.record([{ key, updates }], origin, label, joins);
    };
    /**
     * A new row's tile: its own cell's key, name and least sizes, at the sizes
     * given. `undefined` when its cell cannot be drawn, which is said.
     */
    const tileFor = (entry: Entry, what: string, named: string, w: LayoutSize, h: LayoutSize): { node: LayoutNode; label: string } | undefined => {
        let cell: SnapGridEditorCell | undefined;
        try { cell = editing.derive(codec.encodeRows([entry]))[0]; }
        catch (err) {
            console.error(`[SnapGrid] ${what} could not be drawn:`, err);
            return undefined;
        }
        return {
            node: { key: cell?.key ?? idOf(entry), w, h, least: cell === undefined ? { w: 20, h: 20 } : leastOf(cell) },
            label: cell?.label.type === "some" ? cell.label.value : named,
        };
    };
    /** A tile's sizes kept along the group it lands in, where they are not a share; the drop's otherwise (L13). */
    const keeping = (w: LayoutSize, h: LayoutSize): LayoutPrefer => (_node, axis) => {
        const along = AXIS[axis] === "w" ? w : h;
        return along.kind === "share" ? null : along;
    };
    /**
     * A new tile placed beside a node, on the first side whose place the canvas can draft: a side that would make a
     * group, where the canvas makes none, gives way to the next.
     */
    const placeNew = (node: LayoutNode, target: string, sides: readonly ("right" | "below")[], prefer: LayoutPrefer | undefined): LayoutNode | null | undefined => {
        for (const side of sides) {
            const fresh = groupKeys();
            const next = normalize(placeTile(tree, node, { target, side, edge: false }, undefined, prefer, fresh), fresh);
            if (groupOf !== undefined || !makesGroup(next)) return next;
        }
        return undefined;
    };
    const labelOf = (nodeKey: string): string => nodes.get(nodeKey)?.label ?? (nodeKey === "" ? "Page" : nodeKey);
    const gestures = {
        lands(drop: LayoutDrop, moving?: string): boolean {
            if (landingOf(tree, drop, moving).kind !== "place") return false;
            if (groupOf !== undefined) return true;
            const fresh = groupKeys();
            const probe: LayoutNode = moving !== undefined ? find(tree, moving)?.node ?? { key: "\u0000", w: share(), h: share(), least: { w: 20, h: 20 } }
                : { key: "\u0000", w: share(), h: share(), least: { w: 20, h: 20 } };
            return !makesGroup(normalize(placeTile(tree, probe, drop, moving, undefined, fresh), fresh));
        },
        move(nodeKey: string, drop: LayoutDrop): boolean {
            const found = find(tree, nodeKey);
            if (found === null || isGroup(found.node)) return false;
            if (landingOf(tree, drop, nodeKey).kind !== "place") return false;
            const fresh = groupKeys();
            const next = normalize(placeTile(tree, found.node, drop, nodeKey, undefined, fresh), fresh);
            return commit(next, "move", `Move ${labelOf(nodeKey)}`);
        },
        add(card: { library: string; key: string }, drop: LayoutDrop, laid?: PageLayout): string | undefined {
            if (editing.create.type !== "some") return undefined;
            if (landingOf(tree, drop, undefined).kind !== "place") return undefined;
            const id = freshKey(card.key, takenKeys());
            // Where it lands, and the sizes the drop gives it (L12, L13): what `create` is told.
            const fresh = groupKeys();
            const probe: LayoutNode = { key: id, w: share(), h: share(), least: { w: 20, h: 20 } };
            const first = normalize(placeTile(tree, probe, drop, undefined, undefined, fresh), fresh);
            const at = find(first, id);
            if (at === null) return undefined;
            const parent = at.parent === null || (at.parent === first && isImplicit(first)) ? undefined : at.parent;
            const direction: LayoutDirection = at.parent?.dir ?? "down";
            const parentId = parent === undefined ? none : some(nodes.get(parent.key)?.id ?? parent.key);
            let entry: Entry;
            try {
                entry = codec.decodeEntry(editing.create.value(card, {
                    key: id, parent: parentId, direction: variant(direction, null), edge: drop.edge, width: sizeValue(at.node.w), height: sizeValue(at.node.h),
                })) as Entry;
            } catch (err) {
                console.error("[SnapGrid] a dropped card's row could not be built:", err);
                return undefined;
            }
            // A row whose identity another row holds would be that row.
            if (takenKeys().has(idOf(entry)) && idOf(entry) !== id) {
                console.error(`[SnapGrid] edit.create returned a row whose ${fields.key} "${idOf(entry)}" another row holds — nothing was added`);
                return undefined;
            }
            entry = { ...entry, [fields.key]: id, [fields.parent]: parentId };
            // The sizes its author gives it: along its group, placed again at it; across, its own (L13).
            const w = layoutSize(entry[fields.width] as SnapGridSizeValue);
            const h = layoutSize(entry[fields.height] as SnapGridSizeValue);
            const tile = tileFor(entry, "a dropped card's tile", card.key, w, h);
            if (tile === undefined) return undefined;
            const axis = AXIS[direction];
            const along = axis === "w" ? w : h;
            const given = axis === "w" ? at.node.w : at.node.h;
            const prefer: LayoutPrefer = () => (sizeEqual(sizeValue(along), sizeValue(given)) ? null : along);
            const again = groupKeys();
            const next = normalize(placeTile(tree, tile.node, drop, undefined, prefer, again), again);
            const placedAt = find(next, tile.node.key);
            if (placedAt !== null) placedAt.node[axis === "w" ? "h" : "w"] = axis === "w" ? h : w;
            // In the room it lands in: the fill of a column that is full is given a height instead (L13).
            const landed = laid === undefined ? next : landedTile(next, tile.node.key, laid);
            return commit(landed, "drop", `Add ${tile.label}`, new Map([[tile.node.key, entry]])) ? tile.node.key : undefined;
        },
        size(nodeKey: string, sizes: LayoutNode | null, joins?: string): boolean {
            if (sizes === tree || !nodes.has(nodeKey)) return false;
            const fresh = groupKeys();
            return commit(normalize(sizes, fresh), "resize", `Resize ${labelOf(nodeKey)}`, undefined, joins);
        },
        turn(nodeKey: string, direction: LayoutDirection): boolean {
            if (tree === null || groupOf === undefined) return false;
            const next = turn(tree, nodeKey, direction);
            if (next === tree) return false;
            const fresh = groupKeys();
            return commit(normalize(next, fresh), "typed", `Turn ${labelOf(nodeKey)}`);
        },
        equal(nodeKey: string): boolean {
            if (tree === null) return false;
            const next = equalShares(tree, nodeKey);
            if (next === tree) return false;
            const fresh = groupKeys();
            return commit(normalize(next, fresh), "resize", `Resize ${labelOf(nodeKey)}`);
        },
        remove(nodeKey: string): boolean {
            const found = find(tree, nodeKey);
            if (found === null || isGroup(found.node)) return false;
            const fresh = groupKeys();
            return commit(normalize(removeTile(tree, nodeKey), fresh), "remove", `Remove ${labelOf(nodeKey)}`);
        },
        field(nodeKey: string, name: string, bytes: Uint8Array, joins?: string): boolean {
            const node = nodes.get(nodeKey);
            const held = fieldCodecs.get(name);
            if (node === undefined || held === undefined) return false;
            const row = drafted.find((r) => idOf(r) === node.id);
            if (row === undefined) return false;
            let read: unknown;
            try { read = held.decode(bytes); }
            catch (err) {
                console.error(`[SnapGrid] the value asked for "${name}" could not be read:`, err);
                return false;
            }
            if (held.equal(row[name], read)) return false;
            return commit(tree, "typed", `Edit ${node.label}`, new Map([[nodeKey, { ...row, [name]: read }]]), joins);
        },
        duplicate(nodeKey: string): string | undefined {
            const found = find(tree, nodeKey);
            const node = nodes.get(nodeKey);
            const row = node === undefined ? undefined : drafted.find((r) => idOf(r) === node.id);
            if (found === null || isGroup(found.node) || node === undefined || row === undefined) return undefined;
            const id = freshKey(node.id, takenKeys());
            const entry: Entry = { ...row, [fields.key]: id };
            const copy = tileFor(entry, "a copied tile", node.label, found.node.w, found.node.h);
            if (copy === undefined) return undefined;
            // To its right; where that would make a group the canvas cannot make, below it.
            const next = placeNew(copy.node, nodeKey, ["right", "below"], keeping(found.node.w, found.node.h));
            if (next === undefined) return undefined;
            return commit(next, "insert", `Duplicate ${node.label}`, new Map([[copy.node.key, entry]])) ? copy.node.key : undefined;
        },
        insert(after: string, bytes: Uint8Array, joins?: string): { readonly key: string; readonly label: string } | undefined {
            const found = find(tree, after);
            if (found === null || isGroup(found.node)) return undefined;
            let given: Entry;
            try { given = codec.decodeEntry(bytes) as Entry; }
            catch (err) {
                console.error("[SnapGrid] the entry asked to be added could not be read:", err);
                return undefined;
            }
            // Its identity and its group are the canvas's: a fresh key from the one it holds, and the group it lands in.
            const id = freshKey(idOf(given), takenKeys());
            const entry: Entry = { ...given, [fields.key]: id };
            const w = layoutSize(given[fields.width] as SnapGridSizeValue);
            const h = layoutSize(given[fields.height] as SnapGridSizeValue);
            const tile = tileFor(entry, "an added tile", id, w, h);
            if (tile === undefined) return undefined;
            // Below it; where that would make a group the canvas cannot make, to its right.
            const next = placeNew(tile.node, after, ["below", "right"], keeping(w, h));
            if (next === undefined) return undefined;
            return commit(next, "insert", `Add ${tile.label}`, new Map([[tile.node.key, entry]]), joins) ? { key: tile.node.key, label: tile.label } : undefined;
        },
        action(act: HistoryAction): void {
            if (history !== undefined) history.act(act);
            else if (act === "apply") void session.apply();
            else if (act === "refresh") session.refresh();
            else session[act]();
        },
    };
    // Stable to the canvas and the drag layer: each runs the latest render's.
    const current = useRef(gestures);
    current.current = gestures;
    const lands = useCallback((drop: LayoutDrop, moving?: string) => current.current.lands(drop, moving), []);
    const move = useCallback((nodeKey: string, drop: LayoutDrop) => current.current.move(nodeKey, drop), []);
    const add = useCallback((card: { library: string; key: string }, drop: LayoutDrop, laid?: PageLayout) => current.current.add(card, drop, laid), []);
    const size = useCallback((nodeKey: string, sizes: LayoutNode | null, joins?: string) => current.current.size(nodeKey, sizes, joins), []);
    const turnGesture = useCallback((nodeKey: string, direction: LayoutDirection) => current.current.turn(nodeKey, direction), []);
    const equal = useCallback((nodeKey: string) => current.current.equal(nodeKey), []);
    const remove = useCallback((nodeKey: string) => current.current.remove(nodeKey), []);
    const field = useCallback((nodeKey: string, name: string, bytes: Uint8Array, joins?: string) => current.current.field(nodeKey, name, bytes, joins), []);
    const duplicate = useCallback((nodeKey: string) => current.current.duplicate(nodeKey), []);
    const insert = useCallback((after: string, bytes: Uint8Array, joins?: string) => current.current.insert(after, bytes, joins), []);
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
        session, subject: history ?? session, key, available, version, cells, tree, nodes, marks,
        creates: editing.create.type === "some",
        groups: groupOf !== undefined,
        lands, move, add, size, turn: turnGesture, equal, remove, field, duplicate, insert, action,
    };
}
