/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** Preserve index order while the existing Plan series and editing use primary keys. */
import {
    ArrayType, BlobType, DictType, East, Expr, IntegerType, OptionType, SetType, StringType, StructType, type BlockBuilder, type EastType, type ExprType,
    type FunctionType, none, some,
} from "@elaraai/east";
import { CarriedEntryType, CarriedWindowType, type ResolvedRowSource } from "@elaraai/east-ui/internal";
import { orderedRowSource } from "../utils/ordered-source.js";
import { PlanBlocksType, PlanEditingType, PlanRowsCollectionType } from "./types.js";
import type { PlanBlocksValue } from "./types.js";
import { PlanFoldsType, PlanNestedShadingType, PlanRefillType, PlanWalkType, type planNestedShaded } from "./nested-read.js";

type Ordered = Extract<ResolvedRowSource, { kind: "ordered" }>;

/**
 * A canvas's series over a collection of its rows: its blocks, what the canvas
 * leaves out left out — the one function its root holds, called wherever its
 * rows are made (`seriesApplyFn`, #1541).
 */
export type PlanSeriesApply = (rows: ExprType<EastType>) => PlanBlocksValue;

/**
 * A canvas's series over a collection of its rows by their one walk (#1847):
 * its blocks of the rows the walk asks for — every row, the rows a refill
 * names, or the rows under the page's folds — what the canvas leaves out left
 * out (`seriesWalkFn`).
 */
export type PlanSeriesWalk = (rows: ExprType<EastType>, walk: ExprType<PlanWalkType>) => PlanBlocksValue;

/**
 * A window's blocks in its index's order: `(blocks, the texts of its entries'
 * keys in the index's order)` → each block that is not fixed with its rows
 * visited root by root in that order, a root's complete subtree together —
 * the root a row's path starts with — and fixed section and header blocks in
 * their place. Each root's subtree is grouped once: O(rows log rows), with no
 * scan per entry nor a series derived again per record. What the `rows`
 * source's windows are drawn in, and a paged resource kind's narrowed by its
 * source (#1344).
 */
export const planIndexOrder = East.function([PlanBlocksType, ArrayType(StringType)], PlanBlocksType, (_$, blocks, ids) => blocks.map((_$2, block) => ({
    fixed: block.fixed, parent: block.parent, charts: block.charts, rows: block.fixed.ifElse(() => block.rows, ($3) => {
        const grouped = $3.const(block.rows.groupToArrays((_$4, r) => r.id.match({
            entry: (_$5, id) => id.path.get(0n), section: (_$5, id) => id.path.get(0n),
        })));
        return ids.flatMap((_$4, id) => grouped.get(id, () => East.value([], PlanRowsCollectionType)));
    }),
})));

/** Build one bounded window adapter; its primary-key map is never a predicate. */
export function orderedPlanSource(source: Ordered) {
    const { resolved, entries: _entries, window, rows, keys, idOf, valueOf } = orderedRowSource(source, "Plan");
    const order = planIndexOrder;
    // A window's stored entries, each under its key's text, in the index's order (#1599).
    const carriedOf = East.function([_entries], ArrayType(CarriedEntryType), (_$, values) =>
        values.map((_$2, value) => ({ id: idOf(value.key!), entry: East.Blob.encodeBeast(valueOf(value), "v2") })));
    // A window's blocks, in the index's order: the canvas's series over its rows (`apply`, #1541).
    const make = (apply: PlanSeriesApply, values: ExprType<EastType>): ExprType<PlanBlocksType> => {
        const input = values as ExprType<typeof _entries>;
        return order(apply(rows(input)), keys(input));
    };
    // The canvas's editing session, its window's entry ids and its blocks put in the index's order. The session is held
    // once: a field read of the expression itself would write the whole session out again for each field it keeps.
    const editing = (input: ExprType<PlanEditingType>): ExprType<PlanEditingType> => Expr.block(($session) => {
        const session = $session.const(input);
        const entryIds = East.function([IntegerType, IntegerType], OptionType(ArrayType(StringType)), ($, offset, limit) => {
            const read = $.const(window);
            const ids = $.const(keys);
            return read(offset, limit).match({ some: (_$2, values) => East.value(some(ids(values)), OptionType(ArrayType(StringType))), none: () => East.value(none, OptionType(ArrayType(StringType))) });
        });
        const WindowType = CarriedWindowType(PlanBlocksType);
        const derive = East.function([IntegerType, IntegerType, DictType(StringType, BlobType)], OptionType(WindowType), ($, offset, limit, drafts) => {
            const read = $.const(window);
            const ids = $.const(keys);
            const stored = $.const(carriedOf);
            const sort = $.const(order);
            const build = $.const(session.derive);
            // The window's blocks in the index's order, and its entries in that order too, as the canvas's own windows carry them.
            return read(offset, limit).match({
                some: (_$2, values) => build(offset, limit, drafts).match({
                    some: (_$3, built) => East.value(some({ rows: sort(built.rows, ids(values)), entries: stored(values) }), OptionType(WindowType)),
                    none: () => East.value(none, OptionType(WindowType)),
                }),
                none: () => East.value(none, OptionType(WindowType)),
            });
        });
        // A window's blocks from the entries it carried, in the order it carried them: the index's.
        const deriveWindow = East.function([ArrayType(CarriedEntryType), DictType(StringType, BlobType)], PlanBlocksType, ($, entries, drafts) => {
            const sort = $.const(order);
            const build = $.const(session.deriveWindow);
            return sort(build(entries, drafts), entries.map((_$2, entry) => entry.id));
        });
        const own: Record<string, unknown> = { entryIds, derive, deriveWindow };
        return East.value(Object.fromEntries(Object.keys(PlanEditingType.fields).map(field => [field, own[field] ?? (session as unknown as ExprType<StructType>)[field]])) as never, PlanEditingType);
    }) as ExprType<PlanEditingType>;
    /**
     * A window's blocks over the rows' nested series index (#1438), the seam's `rows`: `(offset, limit, cells,
     * drafted, shading)` → the window's lean rows, each drafted row whole in its place, filled with the items the
     * cells hold of it by the binding's fill, the series run over them, in the index's order, the shading in place.
     *
     * @param apply - The canvas's series over a collection of its rows
     * @param fill - The binding's fill of a page, `(Dict<K, R>, Blob) → Dict<K, R>`
     * @param booked - The keys of the series whose rows shade by the share booked
     * @param folded - The keys of the series whose rows shade by their values folded: each row keeps the scale, ring and
     *   format its own heat declares (#1828)
     * @param shade - The shading (`planNestedShaded`), bound once where the root is built: this and the shading of
     *   every other window function call the one function
     * @returns The function
     */
    const nestedRows = (apply: PlanSeriesApply, fill: ExprType<EastType>, booked: ReadonlySet<string>, folded: ReadonlySet<string>,
        shade: typeof planNestedShaded) => {
        const rowType: EastType = resolved.elementType;
        const filling = fill as unknown as ExprType<FunctionType<[DictType<EastType, EastType>, BlobType], DictType<EastType, EastType>>>;
        return East.function([IntegerType, IntegerType, BlobType, DictType(StringType, BlobType), PlanNestedShadingType], OptionType(PlanBlocksType),
            ($, offset, limit, cells, drafted, shading) => {
                const read = $.const(window);
                const lean = $.const(rows);
                const ids = $.const(keys);
                const id = $.const(idOf);
                const fillPage = $.const(filling);
                const sort = $.const(order);
                const bars = $.let(new Set(booked), SetType(StringType));
                const folds = $.let(new Set(folded), SetType(StringType));
                return read(offset, limit).match({
                    some: ($2, values) => {
                        // Each drafted row whole in its lean row's place: the fill gives every collection the items read of it either way.
                        const held = $2.let(lean(values).map((_$3, row, key) => drafted.tryGet(id(key)).match({
                            some: (_$4, bytes) => bytes.decodeBeast(rowType, "v2"),
                            none: () => row,
                        })));
                        const filled = $2.let(fillPage(held, cells));
                        const blocks = $2.let(sort(apply(filled), ids(values)));
                        const shaded = $2.let(some(shade(blocks, shading, bars, folds)), OptionType(PlanBlocksType));
                        return shaded;
                    },
                    none: ($2) => $2.let(none, OptionType(PlanBlocksType)),
                });
            });
    };
    /**
     * A window's rows over the rows' nested series index by the series' one walk (#1847): the seam's `rows`, its
     * `refill` (#1438) and its `lazy.rows`, each reading its window through one reader held in the root's block, as
     * {@link nestedRows} reads it — the window's lean rows, or those of the entries it names alone, each drafted row
     * whole in its place, filled with the items the cells hold of it by the binding's fill — the walk run over them and
     * the shading in place as it is in the window's blocks. `rows`, `(offset, limit, cells, drafted, shading)`: every
     * row, in the index's order. `refill`, the same and the rows to make: those rows, of the entries they stand in alone
     * (`refill.roots`) — a row is made from its own entry, and the fill and the walk cost by the entries they are given —
     * in the order the walk makes them: the reader patches them in by id. `lazy`, the same and the page's folds and the
     * entries to make, `only`: the rows under the folds, in the index's order, of the window's entries, or of those
     * `only` names where it names any. Where each wrote its reader out, the one is written once.
     *
     * @param $ - The root's block: the reader, the index's order and the shading's keys are held in it once
     * @param apply - The canvas's series over a collection of its rows, every row: the walk, made whole
     * @param walk - The canvas's series' walk over a collection of its rows
     * @param fill - The binding's fill of a page, `(Dict<K, R>, Blob) → Dict<K, R>`
     * @param booked - The keys of the series whose rows shade by the share booked
     * @param folded - The keys of the series whose rows shade by their values folded: each row keeps the scale, ring and
     *   format its own heat declares (#1828)
     * @param shade - The shading (`planNestedShaded`), bound once where the root is built
     * @returns The seam's `rows`, `refill` and `lazy.rows`
     */
    const nestedWalked = <B extends EastType>($: BlockBuilder<B>, apply: PlanSeriesApply, walk: PlanSeriesWalk, fill: ExprType<EastType>,
        booked: ReadonlySet<string>, folded: ReadonlySet<string>, shade: typeof planNestedShaded) => {
        const rowType: EastType = resolved.elementType;
        const collection = resolved.collectionType as DictType<EastType, EastType>;
        const filling = fill as unknown as ExprType<FunctionType<[DictType<EastType, EastType>, BlobType], DictType<EastType, EastType>>>;
        const ReadType = StructType({ filled: collection, ids: ArrayType(StringType) });
        const OnlyType = OptionType(SetType(StringType));
        // The window read, its entries filled — every one, or those `only` names alone — and its entries' ids in the
        // index's order: each drafted row whole in its lean row's place, as the window's own are made.
        const reader = $.const(East.function([IntegerType, IntegerType, BlobType, DictType(StringType, BlobType), OnlyType], OptionType(ReadType),
            ($2, offset, limit, cells, drafted, only) => {
                const read = $2.const(window);
                const lean = $2.const(rows);
                const ids = $2.const(keys);
                const id = $2.const(idOf);
                const fillPage = $2.const(filling);
                return read(offset, limit).match({
                    some: ($3, values) => {
                        // The entries it names alone, where it names any: no other is projected to its lean row, filled
                        // or run.
                        const wanted = $3.let(only.match({ some: (_$4, named) => values.filter((_$5, value) => named.has(id(value.key!))), none: () => values }));
                        const held = $3.let(lean(wanted).map((_$4, row, key) => drafted.tryGet(id(key)).match({
                            some: (_$5, bytes) => bytes.decodeBeast(rowType, "v2"),
                            none: () => row,
                        })), collection);
                        return $3.let(some({ filled: fillPage(held, cells), ids: ids(values) }), OptionType(ReadType));
                    },
                    none: ($3) => $3.let(none, OptionType(ReadType)),
                });
            }));
        const sort = $.const(order);
        const bars = $.const(new Set(booked), SetType(StringType));
        const valued = $.const(new Set(folded), SetType(StringType));
        const windowRows = East.function([IntegerType, IntegerType, BlobType, DictType(StringType, BlobType), PlanNestedShadingType], OptionType(PlanBlocksType),
            (_$2, offset, limit, cells, drafted, shading) => reader(offset, limit, cells, drafted, East.value(none, OnlyType)).match({
                some: (_$3, read) => East.value(some(shade(sort(apply(read.filled), read.ids), shading, bars, valued)), OptionType(PlanBlocksType)),
                none: () => East.value(none, OptionType(PlanBlocksType)),
            }));
        const refill = East.function([IntegerType, IntegerType, BlobType, DictType(StringType, BlobType), PlanNestedShadingType, PlanRefillType],
            OptionType(PlanRowsCollectionType),
            (_$2, offset, limit, cells, drafted, shading, wanted) => reader(offset, limit, cells, drafted, East.value(some(wanted.roots), OnlyType)).match({
                some: (_$3, read) => East.value(some(shade(walk(read.filled, East.value({ named: some(wanted), folds: none, depth: 0n, shows: true }, PlanWalkType)),
                    shading, bars, valued).flatMap((_$4, block) => block.rows)), OptionType(PlanRowsCollectionType)),
                none: () => East.value(none, OptionType(PlanRowsCollectionType)),
            }));
        const lazy = East.function([IntegerType, IntegerType, BlobType, DictType(StringType, BlobType), PlanNestedShadingType, PlanFoldsType, SetType(StringType)],
            OptionType(PlanBlocksType),
            (_$2, offset, limit, cells, drafted, shading, folds, only) => reader(offset, limit, cells, drafted,
                only.size().equal(0n).ifElse(() => East.value(none, OnlyType), () => East.value(some(only), OnlyType))).match({
                some: (_$3, read) => East.value(some(shade(sort(walk(read.filled, East.value({ named: none, folds: some(folds), depth: 0n, shows: true }, PlanWalkType)),
                    read.ids), shading, bars, valued)), OptionType(PlanBlocksType)),
                none: () => East.value(none, OptionType(PlanBlocksType)),
            }));
        return { rows: windowRows, refill, lazy };
    };
    /**
     * A window's stored entries, each under its id, in the index's order (#1599): what the canvas's windows carry
     * beside their rows where it edits rows it pages whole.
     *
     * @param values - The window's index entries
     * @returns Each one's row as the record holds it, encoded, under its key's text
     */
    const carried = (values: ExprType<EastType>): ExprType<ArrayType<CarriedEntryType>> => carriedOf(values as ExprType<typeof _entries>);
    return { resolved, make, editing, nestedRows, nestedWalked, carried };
}
