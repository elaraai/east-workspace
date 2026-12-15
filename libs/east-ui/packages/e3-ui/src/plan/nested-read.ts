/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a Plan over paged rows reads of their nested series index (#1438): the
 * seam between the Plan's build and the reader that reads the index a cell at
 * a time.
 *
 * The build says which index, its tiles, the binding it is read through, and
 * what each series reads of it: each collection's place, the levels its items
 * are filed at, how its rows shade past the cap, and how its parents read. The
 * reader hands back, a window at a time, the cells it read, the drafted rows
 * and the shading; the seam draws the window's rows from them with the same
 * series and the same East as over inline rows (#1436) — each lean row, or a
 * drafted row whole in its place, filled with the items read of it (e3's own
 * fill, which the binding carries), the series run over them, in the index's
 * order — and a series past the cap shades.
 *
 * @packageDocumentation
 */

import {
    ArrayType, BooleanType, DateTimeType, DictType, East, FloatType, NullType, OptionType, SetType, StringType, StructType, VariantType, none, some, variant,
    type BlockBuilder, type EastType, type ExprType, type ValueTypeOf, BlobType, FunctionType, IntegerType,
} from "@elaraai/east";
import { RecordRollupType } from "@elaraai/e3-types";
import { RecordSliceTileType } from "@elaraai/east-ui/internal";
import { makeShadedKind } from "./shade.js";
import type { PlanNestedIndex, PlanNestedRead } from "./nested-checks.js";
import { PlanBarCellType, PlanBlockType, PlanBlocksType, PlanFoldType, PlanHeatCellsType, PlanRowKindType, PlanRowsCollectionType } from "./types.js";

// ============================================================================
// The seam's types
// ============================================================================

/**
 * One series' read of one collection of its rows' nested series index (#1438).
 *
 * @property series - The series' key
 * @property place - The collection's place in the index: its field names from the row down (`["jobs"]`, `["members", "load"]`)
 * @property levels - The levels its items are filed at (#1433): every level from the index's tile for items timed
 *   `{ from, to }`; the tile alone for values and items timed `{ at }`, which are instants
 * @property shade - How its rows draw past the cap: `bars`, per-key stacked bar totals folded as the series folds them (#1983);
 *   `booked`, the share of each bucket its items cover (runs, chips); `count`, how many touch it (tiles, marks, decisions,
 *   a value's element); `fold`, its values folded as the series folds them (heat, weight, table, chart)
 * @property parents - How the series' parent rows read: `subtotals`, by the rollup its fold and aggregate make (a
 *   table's subtotals, a heat parent's aggregate, a group's strip); `bands`, its subtree's items (a span's rollup);
 *   none where its parents derive nothing
 */
export const PlanNestedUseType = StructType({
    series: StringType,
    place: ArrayType(StringType),
    levels: ArrayType(RecordSliceTileType),
    shade: VariantType({ bars: PlanFoldType, booked: NullType, count: NullType, fold: PlanFoldType }),
    parents: OptionType(VariantType({ subtotals: RecordRollupType, bands: NullType })),
});

/** Type representing {@link PlanNestedUseType}. */
export type PlanNestedUseType = typeof PlanNestedUseType;

/**
 * One bucket of a nested series row's shading past the cap (#1438, #1983):
 * scalar heat/booked/count shading (`value`), keyed stacked-bar shading
 * (`bars`), or neither (`value: none, bars: none`) for the no-data hatch.
 */
export const PlanNestedShadeType = StructType({
    at: DateTimeType,
    value: OptionType(FloatType),
    bars: OptionType(DictType(StringType, FloatType)),
});

/** Type representing {@link PlanNestedShadeType}. */
export type PlanNestedShadeType = typeof PlanNestedShadeType;

/**
 * The rows' shading past the cap (#1438): by the key of the series whose rows
 * it stands in for, then by the row's path — its entry's key and the keys down
 * to its node — as East prints the path, its buckets.
 */
export const PlanNestedShadingType = DictType(StringType, DictType(StringType, ArrayType(PlanNestedShadeType)));

/** Type representing {@link PlanNestedShadingType}. */
export type PlanNestedShadingType = typeof PlanNestedShadingType;

/**
 * The rows of a window to make again (#1438): what a reader that keeps a
 * window's rows asks for when some of their cells change — those rows alone,
 * each made by the same series and the same East as the whole window's, so
 * each is the row the window would make. A row is named by its series' key and
 * its path, as East prints the path (`East.print` of its id's
 * `Array<String>`), and a series steps down only through the entries `through`
 * names, so the rows beneath every other entry are never made.
 *
 * @property rows - The rows to make, by their series' key, then by their path's text: whether the row has rows beneath
 *   it, as it was last made — what a row with children draws by (a span's bands), so its children need not be made to
 *   tell
 * @property at - The path texts some row to make stands at, of any series: an entry at one of them is taken, and the
 *   series beneath it at the same path (a resource's own series) asked for theirs
 * @property through - The path texts some row to make stands beneath: the entries to step down through
 * @property roots - The ids of the source's entries some row to make stands in — the first key of its path: the
 *   entries of the window a refill reads its rows of, fills and runs the series over. Every other entry of the window
 *   is left as it is, unread, so a refill costs what it makes: a window of twelve halls holding some twenty thousand
 *   rows was read and filled whole, 80 to 150 ms, to make two of them again — or none
 */
export const PlanRefillType = StructType({
    rows: DictType(StringType, DictType(StringType, BooleanType)),
    at: SetType(StringType),
    through: SetType(StringType),
    roots: SetType(StringType),
});

/** Type representing {@link PlanRefillType}. */
export type PlanRefillType = typeof PlanRefillType;

/**
 * The folds a window's rows are made under (#1847): what the page holds of
 * them, so that the rows beneath a folded row are made as it is opened. A row
 * is folded as the viewer toggled it; else, where Collapse all or Expand all
 * left levels standing, by its depth; else as it declares.
 *
 * @property toggled - Each row the viewer folded (true) or opened (false), by its key: East's print of its id
 * @property standing - What Collapse all or Expand all left standing: how many levels are open from the top. `some(0)`
 *   folds every row with rows beneath it, a number past the deepest level opens every one; `none`, each row follows what
 *   it declares
 * @property through - East's print of each path the page asks the walk to step beneath, whatever the folds say: what a
 *   jump to a row beneath folded rows, or the rows a links focus gathers, reach without opening anything
 */
export const PlanFoldsType = StructType({
    toggled: DictType(StringType, BooleanType),
    standing: OptionType(IntegerType),
    through: SetType(StringType),
});

/** Type representing {@link PlanFoldsType}. */
export type PlanFoldsType = typeof PlanFoldsType;

/**
 * How a walk makes a window's rows (#1847): every row, as the series' emitters
 * make them (`named` and `folds` none); the rows a refill names (#1438); or
 * the rows that stand under the page's folds — a row is made where the row
 * above it shows, or the folds step through its path. `named` and `folds` are
 * never both `some`.
 *
 * @property named - The rows a refill names, where it makes them
 * @property folds - The page's folds, where it makes the rows that stand under them
 * @property depth - How many drawn rows stand above the rows this call makes
 * @property shows - Whether the rows this call makes show: every row above them open
 */
export const PlanWalkType = StructType({
    named: OptionType(PlanRefillType),
    folds: OptionType(PlanFoldsType),
    depth: IntegerType,
    shows: BooleanType,
});

/** Type representing {@link PlanWalkType}. */
export type PlanWalkType = typeof PlanWalkType;

/**
 * A series whose rows stand beneath the top, as the walk makes them (#1847): the series whose rows they nest under, and
 * how the walk makes them beneath one of its rows — what a page holding the rows made under some folds reads to tell
 * which of them stand under others, and which it must make.
 *
 * @property under - The key of the series whose rows they nest under
 * @property whole - Whether they are made whole beneath a row of it that descends — every row beneath them made too,
 *   whatever is folded — that row deriving from them (a span's bands, a heat's or a table's aggregate, a group's
 *   `summaryAggregate`): such a row says whether any rows were made beneath it
 * @property pins - Whether they are made beneath a row of it that does not descend: a series that can pin a row stands
 *   among the series made with them, or beneath one of them
 */
export const PlanNestedLevelType = StructType({
    under: StringType,
    whole: BooleanType,
    pins: BooleanType,
});

/** Type representing {@link PlanNestedLevelType}. */
export type PlanNestedLevelType = typeof PlanNestedLevelType;

/**
 * What a Plan over paged rows reads of their nested series index (#1438): the
 * index, the binding it is read through, its tiles, what each series reads of
 * it, and the function that draws a window of lean rows with what was read.
 *
 * @property index - The nested series index the cells are read through, by name
 * @property source - The binding they are read through, by its id: the record's, whatever a Slice narrows of it — what
 *   a reader reads the cells, the drafts' preview (#1437) and the rows by key through
 * @property tile - The index's finest level
 * @property summary - The periods it keeps each node's totals at, finest first: a row past the cap shades from the one
 *   its column is, where the index keeps it, else from the coarsest of them that divides the column — never a finer
 *   period added up where the column's own is kept, as each period counts an item once in each of its tiles the item
 *   touches
 * @property totals - The periods it keeps the record's totals at, finest first: the horizon's bars are read at the one
 *   they count by
 * @property uses - What each series reads of it
 * @property rows - A window's blocks: `(offset, limit, the cells read, the drafted rows by id, the shading)` → the
 *   window's rows, each lean row — or a drafted row whole in its place — filled with the items the cells hold of it,
 *   the series run over them, in the index's order, and each row of a series past the cap shaded; `none` while the
 *   window is in flight. The cells are a beast2 Array of the index's `{ ik, value }` entries, each drafted row a
 *   beast2 of the record's row.
 * @property refill - Some rows of a window made again: `(offset, limit, the cells read, the drafted rows by id, the
 *   shading, the rows to make)` → the rows {@link PlanRefillType} names, in the order the window makes them, each made
 *   from the window read as `rows` reads it and shaded as `rows` shades it, so each equals the row `rows` makes with
 *   that id; `none` while the window is in flight. What a reader holding a window's rows makes again of the rows whose
 *   cells changed, patching them in by id, rather than the whole window. None where a series of the Plan cannot make
 *   its rows alone — a tree, a `views`, or hand-built rows, in any place — and the reader makes the window
 *   again with `rows`.
 * @property lazy - A window's rows made a level at a time (#1847): `rows`, `(offset, limit, the cells read, the drafted
 *   rows by id, the shading, the folds, only)` → the window read exactly as `rows` reads it, its rows those that stand
 *   under the folds ({@link PlanFoldsType}) — a row made where the row above it shows, or the folds step through its
 *   path, and wherever a series that can pin a row stands — in the index's order and shaded as `rows` shades them; `only`
 *   empty, the whole window, holding entries' ids — the first key of a row's path — those entries alone, read, filled
 *   and walked: what the page grafts in as a fold is opened. `series`, `()` → the keys of the series `uses` names that
 *   the canvas shows as it is called, a series left out where what it hides holds its key or that of a series it is
 *   nested in: what the horizon counts its bars over, where the rows held no longer hold a row of each. `levels`, `()` →
 *   for each depth beneath the top, as the walk counts it — how many drawn rows stand above — each series whose rows
 *   stand there that the canvas shows as it is called, by its key, with the key of the series whose rows they nest
 *   under and how the walk makes them beneath its rows ({@link PlanNestedLevelType}): what the page counts and names
 *   the levels it can be open down to by, where the rows it holds are only those that show and the rows directly
 *   beneath them, and what it cuts the rows it holds to new folds by. None where a series of the Plan cannot make its
 *   rows a level at a time, as `refill`
 */
export const PlanNestedType = StructType({
    index: StringType,
    source: StringType,
    tile: RecordSliceTileType,
    summary: ArrayType(RecordSliceTileType),
    totals: ArrayType(RecordSliceTileType),
    uses: ArrayType(PlanNestedUseType),
    rows: FunctionType([IntegerType, IntegerType, BlobType, DictType(StringType, BlobType), PlanNestedShadingType], OptionType(PlanBlocksType)),
    refill: OptionType(FunctionType(
        [IntegerType, IntegerType, BlobType, DictType(StringType, BlobType), PlanNestedShadingType, PlanRefillType],
        OptionType(PlanRowsCollectionType))),
    lazy: OptionType(StructType({
        rows: FunctionType(
            [IntegerType, IntegerType, BlobType, DictType(StringType, BlobType), PlanNestedShadingType, PlanFoldsType, SetType(StringType)],
            OptionType(PlanBlocksType)),
        series: FunctionType([], SetType(StringType)),
        levels: FunctionType([], ArrayType(DictType(StringType, PlanNestedLevelType))),
    })),
});

/** Type representing {@link PlanNestedType}. */
export type PlanNestedType = typeof PlanNestedType;

// ============================================================================
// What each series reads
// ============================================================================

/** The levels a time axis files at, finest first. */
const TILES = ["day", "week", "month", "quarter", "year"] as const;

/** The element fields of a read of items that draw the share of a bucket booked: a span's runs, a card's chips. */
const BOOKED = new Set(["runs", "chips"]);

/**
 * How a read's rows shade past the cap: its values folded as its consumer
 * folds them; items as the share booked, where they draw runs or chips, else
 * how many; a value drawn as an element, how many.
 */
function shadeOf(read: PlanNestedRead): ValueTypeOf<PlanNestedUseType>["shade"] {
    const fold = read.read?.fold;
    const cell = read.read?.cell;
    if (read.kind === "values" && fold !== undefined) {
        if (cell === "bar") return variant("bars", variant(fold, null));
        if (cell !== "segment") return variant("fold", variant(fold, null));
    }
    return read.kind === "items" && BOOKED.has(read.read?.via ?? "") ? variant("booked", null) : variant("count", null);
}

/**
 * Each read by name of a Plan's series, as the seam carries it (#1438): its
 * place, its levels, how it shades and how its parents read.
 *
 * @param reads - What the series read, as the build held them to the index (`checkPlanNested`)
 * @param index - The index
 * @returns Each read of items or values, in the series' order
 */
export function planNestedUses(reads: readonly PlanNestedRead[], index: PlanNestedIndex): ValueTypeOf<ArrayType<PlanNestedUseType>> {
    const from = TILES.indexOf(index.tile as typeof TILES[number]);
    return reads.filter((read) => read.kind === "items" || read.kind === "values").map((read) => {
        const spans = read.read?.read.kind === "items" && !("at" in read.read.read.times);
        return {
            series: read.series,
            place: [...read.place],
            levels: (spans ? TILES.slice(from) : [index.tile]).map((tile) => variant(tile, null)) as ValueTypeOf<PlanNestedUseType>["levels"],
            shade: shadeOf(read),
            parents: read.subtotal !== undefined
                ? some(variant("subtotals", { fold: variant(read.subtotal.fold, null), aggregate: variant(read.subtotal.aggregate, null) }))
                : read.rolledUp !== undefined ? some(variant("bands", null)) : none,
        } as ValueTypeOf<PlanNestedUseType>;
    });
}

// ============================================================================
// The rows past the cap
// ============================================================================

/**
 * A window's blocks with the shading in place (#1438), `(blocks, shading, the
 * keys of the series that draw bars or chips, the keys of the series that
 * shade their values folded)`: every row of a series the shading names draws
 * its heat in place of its elements — one whose row it holds no shading of yet
 * draws none, at the height it will draw it at — the counts of one series on
 * one scale, the largest it holds. Every other row stands.
 *
 * A group's row stays its group's (#1828): its band, its name and its count
 * as they were, the shading its strip's cells. A heat row in its place stood
 * taller than the band and dropped its count, so every row of a view moved
 * each time a series crossed the cap — as a hall was opened or closed, or as
 * a scroll brought more of the series' rows into view.
 *
 * A row of a series that shades its values folded keeps its own heat (#1828)
 * — a group's strip, or a heat row's cells — and takes the shading's buckets
 * alone: its scale, its `warnAt` ring, its fold and its `format` as it gives
 * them, so an occupancy out of 100 reads `63` on the same depth either side of
 * the cap, ringed at 90, never `62.5` on a scale that moves with the largest
 * value in view. What it leaves out is left out past the cap as under it: a
 * `min` or a `max` it does not give is the least or the greatest of its own
 * buckets, as its renderer resolves it, and with no `format` it prints none —
 * the shading's `0` and its compact print would paint a row of 40 to 60 out of
 * 100 at another depth than its own values do. Its buckets are folded already,
 * one a column: a fold that counts its values adds the buckets' counts up
 * where a zoom lays several in a column before they are read again, and every
 * other fold folds them as it folds the values. A row of any other series, or
 * one that declares no heat of its own, shades as the shading says.
 */
const shadedNestedKind = makeShadedKind(PlanNestedShadeType);

function makePlanNestedShaded(withBars: boolean) {
    return East.function([PlanBlocksType, PlanNestedShadingType, SetType(StringType), SetType(StringType)], PlanBlocksType, ($, blocks, shading, booked, folded) => {
        const kindOf = $.const(shadedNestedKind);
        const noShades = $.const([], ArrayType(PlanNestedShadeType));
        const tops = $.let(new Map(), DictType(StringType, FloatType));
        $.for(shading, ($2, byRow, series) => {
            const top = $2.let(0, FloatType);
            $2.for(byRow, ($3, shades) => {
                $3.for(shades, ($4, shade) => {
                    $4.match(shade.value, { some: ($5, v) => { $5.if(East.greater(v, top), ($6) => { $6.assign(top, v); }); } });
                });
            });
            $2(tops.insert(series, top));
        });
        return blocks.map(($2, b) => East.value({
            fixed: b.fixed,
            parent: b.parent,
            charts: b.charts,
            rows: b.rows.map(($3, row) => row.id.match({
                section: (_$4, _at) => row,
                entry: (_$4, at) => shading.tryGet(at.series).match({
                    none: (_$5) => row,
                    some: ($5, byRow) => {
                        if (!withBars) {
                            const heat = $5.let(kindOf(byRow.get(East.print(at.path), () => noShades), tops.get(at.series), booked.has(at.series)));
                            const declared = $5.let(none, OptionType(PlanHeatCellsType.cases.heat));
                            $5.if(folded.has(at.series), ($6) => {
                                $6.match(row.kind, {
                                    group: ($7, group) => {
                                        $7.match(group.summary, { cells: ($8, own) => { $8.match(own, { heat: ($9, arm) => { $9.assign(declared, some(arm)); } }); } });
                                    },
                                    heat: ($7, own) => { $7.match(own.cells, { heat: ($8, arm) => { $8.assign(declared, some(arm)); } }); },
                                });
                            });
                            const cells = $5.let(heat.unwrap("heat").cells, PlanHeatCellsType);
                            $5.match(declared, {
                                some: ($6, arm) => {
                                    $6.match(cells, {
                                        heat: ($7, shaded) => {
                                            $7.assign(cells, East.value(variant("heat", {
                                                cells: shaded.cells,
                                                scale: arm.scale,
                                                fold: arm.fold.hasTag("count").ifElse(() => shaded.fold, () => arm.fold),
                                                format: arm.format,
                                            }), PlanHeatCellsType));
                                        },
                                    });
                                },
                            });
                            const kind = $5.let(East.value(variant("heat", { cells, aggregate: none, scale: none }), PlanRowKindType), PlanRowKindType);
                            $5.match(row.kind, {
                                group: ($6, _group) => {
                                    $6.assign(kind, East.value(variant("group", { summary: variant("cells", cells) }), PlanRowKindType));
                                },
                            });
                            return East.withField(row, "kind", kind);
                        }
                        const rowShades = $5.let(byRow.get(East.print(at.path), () => noShades));
                        const heat = $5.let(kindOf(rowShades, tops.get(at.series), booked.has(at.series)));
                        // The heat or stacked bars the row's own series declares, where it shades its values folded (#1828, #1983).
                        const cells = $5.let(heat.unwrap("heat").cells, PlanHeatCellsType);
                        const declared = $5.let(none, OptionType(PlanHeatCellsType));
                        $5.if(folded.has(at.series), ($6) => {
                            $6.match(row.kind, {
                                group: ($7, group) => {
                                    $7.match(group.summary, {
                                        cells: ($8, own) => { $8.assign(declared, some(own)); },
                                    });
                                },
                                heat: ($7, own) => { $7.assign(declared, some(own.cells)); },
                            });
                        });
                        $5.match(declared, {
                            some: ($6, own) => {
                                $6.match(own, {
                                    heat: ($7, arm) => {
                                        $7.match(cells, {
                                            heat: ($8, shaded) => {
                                                $8.assign(cells, East.value(variant("heat", {
                                                    cells: shaded.cells,
                                                    scale: arm.scale,
                                                    fold: arm.fold.hasTag("count").ifElse(() => shaded.fold, () => arm.fold),
                                                    format: arm.format,
                                                }), PlanHeatCellsType));
                                            },
                                        });
                                    },
                                    bars: ($7, arm) => {
                                        const barCells = $7.let(rowShades.filterMap((_$8, shade) => shade.bars.match({
                                            none: () => East.value(none, OptionType(PlanBarCellType)),
                                            some: (_$9, values) => East.value(some(East.value({ at: variant("time", shade.at), values, label: none }, PlanBarCellType)), OptionType(PlanBarCellType)),
                                        })));
                                        $7.if(rowShades.some((_$8, shade) => shade.value.hasTag("some")).not()
                                            .and(() => East.greater(barCells.size(), 0n).or(() => East.equal(rowShades.size(), 0n))), ($8) => {
                                            $8.assign(cells, East.value(variant("bars", {
                                                cells: barCells,
                                                stages: arm.stages,
                                                max: arm.max,
                                                warnAt: arm.warnAt,
                                                outline: arm.outline,
                                                fold: arm.fold.hasTag("count").ifElse(() => variant("sum", null), () => arm.fold),
                                                format: arm.format,
                                                legend: arm.legend,
                                                legendTitle: arm.legendTitle,
                                            }), PlanHeatCellsType));
                                        });
                                    },
                                });
                            },
                        });
                        const kind = $5.let(East.value(variant("heat", { cells, aggregate: none, scale: none }), PlanRowKindType), PlanRowKindType);
                        $5.match(row.kind, {
                            group: ($6, _group) => {
                                $6.assign(kind, East.value(variant("group", { summary: variant("cells", cells) }), PlanRowKindType));
                            },
                        });
                        return East.withField(row, "kind", kind);
                    },
                }),
            })),
        }, PlanBlockType));
    });
}

export const planNestedShaded = makePlanNestedShaded(true);

/**
 * Scalar-only shading function for Plans without `Plan.barCells` uses — avoids
 * emitting stacked-bar shading IR into Plans that only shade scalar heat/counts.
 */
export const planNestedShadedScalar = makePlanNestedShaded(false);

/**
 * Some rows of a window shaded through a shading function held elsewhere
 * (#1438): the rows as one block, shaded exactly as {@link planNestedShaded}
 * shades it in its window's blocks — a row's heat reads its own buckets, its
 * series' largest count, which the shading holds whatever rows stand beside
 * it, and what the row itself declares — so a row made again shades as the
 * window's. A Plan's root holds the shading function once, and its window's
 * `rows` and `refill` both call that one: each writing it out again made the
 * largest example's program 372 nodes larger, and past what an example's may
 * hold (`test/examples-package.spec.ts`).
 *
 * @param $ - The block the rows are shaded in
 * @param shade - {@link planNestedShaded}, bound where both callers reach it
 * @param rows - The rows
 * @param shading - The rows' shading past the cap
 * @param booked - The keys of the series that draw bars or chips
 * @param folded - The keys of the series that shade their values folded
 * @returns The rows, shaded
 */
export function planNestedShadedRowsWith<B extends EastType>(
    $: BlockBuilder<B>, shade: typeof planNestedShaded, rows: ExprType<PlanRowsCollectionType>,
    shading: ExprType<PlanNestedShadingType>, booked: ExprType<SetType<StringType>>, folded: ExprType<SetType<StringType>>,
): ExprType<PlanRowsCollectionType> {
    const one = $.let([{ fixed: false, parent: none, charts: none, rows }], PlanBlocksType);
    return shade(one, shading, booked, folded).get(0n).rows;
}

/**
 * Some rows of a window with the shading in place (#1438), `(rows, shading, the
 * keys of the series that draw bars or chips, the keys of the series that shade
 * their values folded)`: {@link planNestedShadedRowsWith} over
 * {@link planNestedShaded} itself, as a function of its own — what a test holds
 * a row made again to.
 */
export const planNestedShadedRows = East.function([PlanRowsCollectionType, PlanNestedShadingType, SetType(StringType), SetType(StringType)],
    PlanRowsCollectionType, ($, rows, shading, booked, folded) => {
        const shade = $.const(planNestedShaded);
        return planNestedShadedRowsWith($, shade, rows, shading, booked, folded);
    });
