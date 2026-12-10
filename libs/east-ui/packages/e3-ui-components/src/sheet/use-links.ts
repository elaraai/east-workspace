/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The link columns' wiring (P3 — `Sheet Spec.md` §6.3 "Links"): one
 * vocabulary per link / set column, the per-driver halves and locks, the
 * checks run once per row value (a `WeakMap` over the immutable row), and the
 * link editor's context — candidates over the vocabulary, resolution, the
 * prediction from the column's pending fill, the cell for the halves — built
 * by one pure function (`link/context.ts`), which a phone's tags editor
 * resolves its members through too (east-workspace#1741). What a row is
 * OFFERED may be narrower than what it may hold: a column's `options` rule
 * (#844) narrows the candidates, never the resolution of typed text.
 */

import { useCallback, useMemo, useRef } from "react";
import { none, some, variant } from "@elaraai/east";
import { getSomeorUndefined } from "@elaraai/east-ui-components";
import { driverKeyOf, type SheetBodyItem, type SheetColumnIndex, type SheetColumnMeta, type SheetRegisterIndex } from "./model.js";
import { linkVocabulary, narrowVocabulary, type LinkVocabulary } from "./link/grammar.js";
import { halvesFor, sidesDeclOf, type LinkHalves, type SidesDecl } from "./link/sides.js";
import { linkEditCtx } from "./link/context.js";
import { checksOf, checkLink, NO_FLAGS, type CheckDecl, type LinkFlags } from "./link/checks.js";
import { subcellMetaOf, variantKindOf, variantValueToCell } from "./variant.js";
import type { LinkCellContext } from "./cells/Cell.js";
import type { LinkEditCtx } from "./sheet-types.js";
import type { ShownDrafts } from "./shown-drafts.js";
import type { SheetArityValue, SheetDriverValue, SheetLinkValue, SheetRowValue } from "./values.js";
import type { SheetWords } from "./words.js";

/** One link column's decoded declaration. */
export interface LinkColumn {
    vocab: LinkVocabulary;
    sides: SidesDecl | undefined;
    checks: readonly CheckDecl[];
    /** The arity rule on the wire — the half it counts and the bridged rule. */
    arity: SheetArityValue | undefined;
}

export interface UseSheetLinksArgs {
    /** Each drafted entry's draft, and each one a Save landed that the rows have still to read. */
    drafts: Map<string, Uint8Array>;
    /** Each row's own draft, for a row those hold none of (#1599): what its checks read it over. */
    shown: ShownDrafts;
    columns: SheetColumnIndex;
    registers: SheetRegisterIndex;
    driver: SheetDriverValue | undefined;
    driverColumn: string | undefined;
    body: readonly SheetBodyItem[];
    rowAt: (r: number) => SheetBodyItem | undefined;
    /** The copilot's pending fill for a link cell — what the editor predicts from (`undefined` = none). */
    predictedLink: (r: number, key: string) => SheetLinkValue | undefined;
    /** The member keys a row is OFFERED on a link column — its `options` rule (`undefined` = the whole register). */
    allowedFor?: ((r: number, meta: SheetColumnMeta) => ReadonlySet<string> | undefined) | undefined;
    /** The sheet's words (#861): the candidates' metas and the `exists` flag speak them. */
    words: SheetWords;
}

export interface SheetLinks {
    linkVocabularies: ReadonlyMap<string, LinkVocabulary>;
    linkColumns: ReadonlyMap<string, LinkColumn>;
    /** The row's driver member's name — `undefined` when the row names none (the words then say "this row", #861). */
    driverName: (row: SheetRowValue | undefined) => string | undefined;
    linkCellCtx: (row: SheetRowValue | undefined, meta: SheetColumnMeta) => LinkCellContext | undefined;
    linkCtxFor: (r: number, c: number) => LinkEditCtx | undefined;
}

/** The link columns' vocabularies, halves, checks and editor contexts. */
export function useSheetLinks({ drafts, shown, columns, registers, driver, driverColumn, body, rowAt, predictedLink, allowedFor, words }: UseSheetLinksArgs): SheetLinks {
    const linkTargets = useMemo(() => {
        const out: { meta: SheetColumnMeta; cellKey: string }[] = [];
        for (const meta of columns.list) {
            if (meta.kind === "link" || meta.kind === "set") {
                out.push({ meta, cellKey: meta.key });
            } else if (meta.kind === "variant") {
                const kind = variantKindOf(meta);
                if (kind === undefined) continue;
                for (const c of kind.cases) {
                    if (c.subcell.type === "link" || c.subcell.type === "set") {
                        out.push({ meta: subcellMetaOf(meta, c), cellKey: meta.key });
                    }
                }
            }
        }
        return out;
    }, [columns]);
    const cellKeyOf = useMemo(() => new Map(linkTargets.map((t) => [t.meta.key, t.cellKey])), [linkTargets]);
    const linkVocabularies = useMemo(() => {
        const out = new Map<string, LinkVocabulary>();
        for (const { meta } of linkTargets) {
            out.set(meta.key, linkVocabulary(meta, meta.register !== undefined ? registers.byName.get(meta.register) ?? [] : []));
        }
        return out;
    }, [linkTargets, registers]);
    const linkColumns = useMemo(() => {
        const out = new Map<string, LinkColumn>();
        for (const { meta } of linkTargets) {
            const members = meta.register !== undefined ? registers.byName.get(meta.register) ?? [] : [];
            out.set(meta.key, {
                vocab: linkVocabularies.get(meta.key) ?? linkVocabulary(meta, members),
                sides: sidesDeclOf(meta),
                checks: checksOf(meta),
                arity: meta.raw.kind.type === "link" ? getSomeorUndefined(meta.raw.kind.value.arity) : undefined,
            });
        }
        return out;
    }, [linkTargets, registers, linkVocabularies]);
    const driverName = useCallback((row: SheetRowValue | undefined): string | undefined => {
        const key = driverKeyOf(row, driverColumn);
        if (key === undefined) return undefined;
        const member = driver?.members.find((m) => m.key === key);
        return member?.label ?? key;
    }, [driverColumn, driver]);
    // A provider may inspect hidden drafts or group fields while the visible
    // child row stays identical. Reset the memoized results for either input —
    // and for a new message table, whose words the `exists` flag speaks (#861).
    const messages = words.m;
    const flagCache = useMemo(() => new WeakMap<SheetRowValue, Map<string, LinkFlags>>(),
        // These inputs invalidate the cache consumed by flagsFor below.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [drafts, linkColumns, messages]);
    const flagsFor = useCallback((item: SheetBodyItem, meta: SheetColumnMeta): LinkFlags => {
        if (item.kind !== "real") return NO_FLAGS;
        const lc = linkColumns.get(meta.key);
        const rawCell = item.row.cells.get(cellKeyOf.get(meta.key) ?? meta.key);
        const cell = rawCell?.type === "Variant" ? variantValueToCell(rawCell.value.value) : rawCell;
        if (lc === undefined || lc.checks.length === 0 || cell === undefined || cell.type !== "Link") return NO_FLAGS;
        let byKey = flagCache.get(item.row);
        if (byKey === undefined) { byKey = new Map(); flagCache.set(item.row, byKey); }
        const known = byKey.get(meta.key);
        if (known !== undefined) return known;
        // A line's check context names its GROUP and its line key (#740); a
        // loose row's (#846) its place among the loose rows. The row is read as the grid shows it (#1599): over its
        // draft, else over the entry it — a line's group — was read with.
        const over = shown.of(item.group !== undefined ? item.group.row.id : item.row.id, item.position, drafts);
        const flags = checkLink(cell.value, lc.checks, lc.vocab, (half, member) => ({
            drafts: over, group: item.group !== undefined ? some(item.group.row) : none,
            rowIndex: BigInt(item.group !== undefined ? item.group.index : item.loose ?? item.residentIndex),
            rowId: item.group !== undefined ? item.group.row.id : item.row.id,
            offset: BigInt(item.position),
            line: item.group !== undefined ? some(item.group.key) : none,
            row: item.row.cells, half: variant(half, null), member,
        }), messages);
        byKey.set(meta.key, flags);
        return flags;
    }, [linkColumns, cellKeyOf, drafts, shown, flagCache, messages]);
    // The body as it is now, and its real items by their rows, made once a body as a cell first asks: what a cell's link
    // context finds its row's item in. Read through a ref, so the context is the same function while what it is made
    // of holds — a window landing draws no row again for it (#1398, CL9); a row that moves is drawn again for its
    // place, and reads the body it is in.
    const items = useRef<{ body: readonly SheetBodyItem[]; byRow: WeakMap<SheetRowValue, SheetBodyItem> | undefined }>({ body, byRow: undefined });
    if (items.current.body !== body) items.current = { body, byRow: undefined };
    const linkCellCtx = useCallback((row: SheetRowValue | undefined, meta: SheetColumnMeta): LinkCellContext | undefined => {
        const lc = linkColumns.get(meta.key);
        if (lc === undefined) return undefined;
        let item: SheetBodyItem | undefined;
        if (row !== undefined) {
            const held = items.current;
            if (held.byRow === undefined) {
                // The first real item of each row, as a scan of the body finds it.
                held.byRow = new WeakMap();
                for (const it of held.body) if (it.kind === "real" && !held.byRow.has(it.row)) held.byRow.set(it.row, it);
            }
            item = held.byRow.get(row);
        }
        return {
            halves: halvesFor(lc.sides, driverKeyOf(row, driverColumn)),
            vocab: lc.vocab,
            flags: item !== undefined ? flagsFor(item, meta) : NO_FLAGS,
            driverName: driverName(row),
        };
    }, [linkColumns, driverColumn, flagsFor, driverName]);
    const linkCtxFor = useCallback((r: number, c: number): LinkEditCtx | undefined => {
        const meta = columns.list[c];
        if (meta === undefined) return undefined;
        const lc = linkColumns.get(meta.key);
        if (lc === undefined) return undefined;
        const it = rowAt(r);
        const row = it !== undefined && it.kind === "real" ? it.row : undefined;
        const cell = row?.cells.get(meta.key);
        const current = cell !== undefined && cell.type === "Link" ? cell.value : undefined;
        const halves: LinkHalves = meta.kind === "set"
            ? { from: { live: false, lock: "" }, to: { live: true, lock: "" }, isIn: false, sides: "to" }
            : halvesFor(lc.sides, driverKeyOf(row, driverColumn));
        const vocab = lc.vocab;
        const allowed = allowedFor?.(r, meta);
        const offer = allowed !== undefined ? narrowVocabulary(vocab, allowed) : vocab;
        return linkEditCtx({ vocab, offer, current, halves, predicted: () => predictedLink(r, meta.key), driverName: driverName(row), words });
    }, [columns, linkColumns, rowAt, driverColumn, driverName, predictedLink, allowedFor, words]);
    return { linkVocabularies, linkColumns, driverName, linkCellCtx, linkCtxFor };
}
