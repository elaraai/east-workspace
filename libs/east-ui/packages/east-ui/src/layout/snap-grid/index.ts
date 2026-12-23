/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * SnapGrid — a page of tiles laid out as rows and columns that nest, on a px
 * grid (#989, #1962), its editing (#990), and the editing canvas's chrome
 * (#995).
 *
 * `SnapGrid.Root(data, config)` lays the host's rows out as a tree of tiles
 * and groups, every tile and group sized in px, as a share of its room, by
 * its content, or to the room left: the canvas under the Studio's builder, a
 * published page, and —
 * `variant: "wireframe"` — the page library's thumbnails. The host's
 * collection is the source, as for the Sheet and the Plan: `cell` maps one row
 * to its {@link SnapGridCellType} — a tile with `SnapGrid.cell`, a group with
 * `SnapGrid.group` — reified once into an East function and called for every
 * row, never spliced.
 *
 * Declared with `edit` and `editing`, the SnapGrid is the builder's canvas: a
 * tile moves, resizes and drops as a draft of the shared editing session, and
 * Apply sends every draft as one checked batch — from its history item, or
 * when a host asks through a bound `apply` (#998).
 *
 * @packageDocumentation
 */

import {
    type BlockBuilder,
    type EastType,
    type ExprType,
    type SubtypeExprOrValue,
    type TypeOf,
    ArrayType,
    BlobType,
    BooleanType,
    DictType,
    East,
    FloatType,
    FunctionType,
    IntegerType,
    NullType,
    OptionType,
    StringType,
    StructType,
    isTypeEqual,
    none,
    some,
    toEastTypeValue,
    variant,
} from "@elaraai/east";

import { UIComponentType } from "../../component.js";
import { resolveRowSource, type ResolvedRowSource } from "../../contracts/source.js";
import { DragEventType, LibraryRefType } from "../../contracts/drag.js";
import {
    EditingApplyResultType,
    EditingChangeSetTypeFor,
    EditingDraftFieldType,
    EditingPatchEventTypeWith,
    EditingReadinessType,
    EditingWireApplyType,
    buildInlineApply,
    buildWireApply,
    buildWireObserver,
    checkedEditingCallback,
    withEditingSave,
    type EditingSaveExpr,
} from "../../contracts/editing.js";
import {
    SnapGridApplyBindType,
    SnapGridApplyStateType,
    SnapGridCellOf,
    SnapGridDirectionType,
    SnapGridEditingOf,
    SnapGridGroupPlaceType,
    SnapGridPlaceType,
    SnapGridReadyEntryType,
    SnapGridRequestType,
    SnapGridRootOf,
    SnapGridSizeKindType,
    SnapGridSizeType,
    SnapGridSurfaceType,
    SnapGridUiBindType,
    SnapGridUiStateType,
    SnapGridVariantType,
    SnapGridViewBindType,
    SnapGridViewStateType,
    SnapGridWidthType,
    type SnapGridDirectionLiteral,
    type SnapGridSurfaceLiteral,
    type SnapGridVariantLiteral,
} from "./types.js";

export {
    SnapGridApplyBindType,
    SnapGridApplyStateType,
    SnapGridDirectionType,
    SnapGridGroupPlaceType,
    SnapGridPlaceType,
    SnapGridRequestType,
    SnapGridSizeKindType,
    SnapGridSizeType,
    SnapGridSurfaceType,
    SnapGridUiBindType,
    SnapGridUiStateType,
    SnapGridVariantType,
    SnapGridViewBindType,
    SnapGridViewStateType,
    SnapGridWidthType,
    type SnapGridDirectionLiteral,
    type SnapGridSurfaceLiteral,
    type SnapGridVariantLiteral,
} from "./types.js";

// ============================================================================
// Types
// ============================================================================

/**
 * One node of the page — a tile or a group: its identity, the group it sits
 * in, its sizes, and what it shows (#1962).
 *
 * @remarks
 * A node's children are the cells whose `parent` names it, in their order in
 * the SnapGrid's `data`. A cell whose `parent` is `none`, or names no group,
 * is a root; several roots are a column.
 *
 * @property key - The cell's identity
 * @property parent - The key of the group it sits in; `none`, the page itself
 * @property width - Its width: a share of its room, fixed px, its content's, or the room left
 * @property height - Its height: a share of its room, fixed px, its content's, or the room left
 * @property direction - `some` for a group — across or down; `none` for a tile
 * @property minWidth - The visible tile's least width in px; `none`, one grid cell
 * @property minHeight - The visible tile's least height in px; `none`, one grid cell
 * @property frame - Drawn in a tile frame, or bare
 * @property label - Its name — the drag ghost's, the announcements' and the history's; `none` names it by its key
 * @property icon - A Font Awesome solid icon name, which the editing canvas's selection bar shows beside its name
 * @property meta - A line the selection bar shows after its name
 * @property content - What a tile shows; `none` for a group
 */
export const SnapGridCellType = SnapGridCellOf(UIComponentType);

/** Type representing a SnapGrid cell. */
export type SnapGridCellType = typeof SnapGridCellType;

/**
 * A SnapGrid's editing declaration, on the wire (#990) — the shared session's
 * fields, the entry fields a gesture writes, the drafted collection's cells,
 * a dropped card's new entry and the author's readiness check.
 *
 * @internal
 */
export const SnapGridEditingType = SnapGridEditingOf(UIComponentType);

/** Type representing a SnapGrid's editing declaration. */
export type SnapGridEditingType = typeof SnapGridEditingType;

/**
 * A SnapGrid's value — the named twin of the inline `SnapGrid` arm of
 * `UIComponentType`, built by the same {@link SnapGridRootOf} over
 * `UIComponentType`, where the arm's cells spell their content with the
 * recursion node.
 *
 * @property cells - Every cell, in the order `data` holds them
 * @property variant - Tiles (the default) or a wireframe
 * @property width - The design width, a CSS length
 * @property height - A pinned height, a CSS length; the grid scrolls within
 * @property maxHeight - A height cap, a CSS length; the grid scrolls past it
 * @property zoom - The scale the canvas draws at (`1.0` actual size)
 * @property guides - Draw the px grid behind the tiles
 * @property editing - The editing session (#990); `none` takes no gesture
 * @property ui - The bound selection; `none` keeps it in the canvas
 * @property view - The bound design width and zoom (#995); `none` keeps them in the canvas
 * @property apply - The bound Apply request (#998); `none` takes none
 * @property id - The drag surface's name in a drop's cell refs; `none` names one of its own
 * @property sources - The library ids whose cards land on the canvas
 * @property canDrop - The veto over a drop where the drag rests (the shared grammar)
 * @property widths - The design widths the editing canvas's toolbar offers (#995)
 * @property toolbar - The host's items in the editing canvas's toolbar: `start` leads the row, `end` closes it (#995)
 * @property panes - The panes beside the editing canvas, under its toolbar (#995)
 * @property surface - The editing canvas's frame (`card`, the default) or none (`shell`) (#995)
 */
export const SnapGridRootType = SnapGridRootOf(UIComponentType);

/** Type representing a SnapGrid's value. */
export type SnapGridRootType = typeof SnapGridRootType;

/**
 * What a SnapGrid's `editing.onPatch` receives for rows of `R` (#990) — the
 * shared patch event over the SnapGrid's drafts, which are whole entries
 * (`Editing.Types.DraftField(R)`): every gesture writes a complete entry.
 *
 * @typeParam R - The row type
 * @param entryType - The SnapGrid's row type
 * @returns The patch event type
 */
export function SnapGridPatchEventTypeFor<R extends EastType>(entryType: R) {
    return EditingPatchEventTypeWith(entryType, EditingDraftFieldType(entryType));
}

// ============================================================================
// Authoring
// ============================================================================

/**
 * A whole-value bind handle (`State.bind` / `Data.bind`) over a SnapGrid's rows
 * — accepted as `data`, read where the SnapGrid renders, and written through by
 * `editing.onUpdate`.
 *
 * @typeParam C - The collection it holds: an `Array` or a `Dict` of rows
 */
export interface SnapGridBindHandle<C extends EastType> {
    /** The handle's read. */
    read: (...args: never[]) => ExprType<C>;
}

/**
 * What a SnapGrid's `data` takes: an `Array` or a `Dict` of rows, inline or
 * through a bound handle ({@link SnapGridBindHandle}). The handle's read is
 * checked where it resolves — an expression's type is invariant in its rows,
 * so no one handle type here admits them all.
 */
export type SnapGridData =
    | SubtypeExprOrValue<ArrayType<EastType>>
    | SubtypeExprOrValue<DictType<EastType, EastType>>
    | { read: (...args: never[]) => unknown };

/** The row a collection type holds — an `Array`'s element, or a `Dict`'s value. */
type SnapGridElementOf<C> =
    C extends ArrayType<infer R extends EastType> ? R
    : C extends DictType<EastType, infer R extends EastType> ? R
    : never;

/**
 * The row a SnapGrid's `data` holds — an `Array`'s element, or a `Dict`'s
 * value, read through a bound handle when it is one.
 *
 * @typeParam T - The `data` passed
 */
export type SnapGridRowOf<T> = T extends { read: (...args: never[]) => infer E } ? SnapGridElementOf<TypeOf<E>> : SnapGridElementOf<TypeOf<T>>;

/**
 * The names of the fields of row type `R` whose type is `T` — what `edit`
 * names a field by.
 *
 * @typeParam R - The row type
 * @typeParam T - The field type wanted
 */
export type SnapGridFieldOf<R, T> = R extends StructType<infer F>
    ? { [K in keyof F & string]: F[K] extends T ? K : never }[keyof F & string]
    : never;

/**
 * The fields of one tile, as {@link SnapGrid.cell} takes them.
 *
 * @property key - The cell's identity
 * @property parent - The key of the group it sits in; omitted or `none`, the page itself
 * @property width - Its width; `share(100)` when omitted
 * @property height - Its height; `share(100)` when omitted
 * @property minWidth - The visible tile's least width in px; omitted or `none`, one grid cell
 * @property minHeight - The visible tile's least height in px; omitted or `none`, one grid cell
 * @property frame - Drawn in a tile frame (the default), or bare
 * @property label - Its name, for the drag ghost, the announcements and the history; omitted, its key
 * @property icon - A Font Awesome solid icon name, beside its name in the editing canvas's selection bar
 * @property meta - A line after its name in the selection bar — what it is, what it reads
 * @property content - What it shows
 */
export interface SnapGridCellFields {
    /** The cell's identity. */
    key: SubtypeExprOrValue<StringType>;
    /** The key of the group it sits in — a cell built with {@link SnapGrid.group}; omitted or `none`, the page itself. */
    parent?: SubtypeExprOrValue<OptionType<StringType>>;
    /**
     * Its width — `variant("share", 40.0)` for 40 percent of its room, `variant("fixed", 320n)` for 320 px,
     * `variant("content", null)` for its content's, `variant("fill", null)` for the room left; `share(100)` when
     * omitted.
     */
    width?: SubtypeExprOrValue<SnapGridSizeType>;
    /** Its height, as `width` is given; `share(100)` when omitted. */
    height?: SubtypeExprOrValue<SnapGridSizeType>;
    /** The visible tile's least width in px — a table's columns, say: nothing lays it out narrower; omitted or `none`, one grid cell. */
    minWidth?: SubtypeExprOrValue<OptionType<IntegerType>>;
    /** The visible tile's least height in px — a chart's plot, say: nothing lays it out shorter, and a fixed height gives way to a short screen no lower; omitted or `none`, one grid cell. */
    minHeight?: SubtypeExprOrValue<OptionType<IntegerType>>;
    /** Drawn in a tile frame (the default), or bare. */
    frame?: SubtypeExprOrValue<BooleanType>;
    /** Its name, for the drag ghost, the announcements and the history; omitted, its key. */
    label?: SubtypeExprOrValue<OptionType<StringType>>;
    /** A Font Awesome solid icon name, beside its name in the editing canvas's selection bar; omitted, none. */
    icon?: SubtypeExprOrValue<OptionType<StringType>>;
    /** A line after its name in the selection bar — what it is, what it reads; omitted, none. */
    meta?: SubtypeExprOrValue<OptionType<StringType>>;
    /** What it shows. */
    content: SubtypeExprOrValue<UIComponentType>;
}

/**
 * The fields of one group, as {@link SnapGrid.group} takes them (#1962).
 *
 * @property key - The group's identity
 * @property parent - The key of the group it sits in; omitted or `none`, the page itself
 * @property direction - How it lays its children out: `across`, side by side, or `down`, one under another
 * @property width - Its width; `share(100)` when omitted
 * @property height - Its height; `share(100)` when omitted
 * @property label - Its name, for the announcements and the history; omitted, its key
 */
export interface SnapGridGroupFields {
    /** The group's identity — what its children's `parent` names. */
    key: SubtypeExprOrValue<StringType>;
    /** The key of the group it sits in; omitted or `none`, the page itself. */
    parent?: SubtypeExprOrValue<OptionType<StringType>>;
    /** How it lays its children out, in their order in `data`: `across`, side by side, or `down`, one under another. */
    direction: SnapGridDirectionLiteral | SubtypeExprOrValue<SnapGridDirectionType>;
    /** Its width, as a tile's is given; `share(100)` when omitted. */
    width?: SubtypeExprOrValue<SnapGridSizeType>;
    /** Its height, as a tile's is given; `share(100)` when omitted. */
    height?: SubtypeExprOrValue<SnapGridSizeType>;
    /** Its name, for the announcements and the history; omitted, its key. */
    label?: SubtypeExprOrValue<OptionType<StringType>>;
}

/**
 * What a gesture writes into the SnapGrid's rows (#990, #1962) — the fields it
 * names, the new row a dropped card becomes, and the row a group the canvas
 * makes becomes.
 *
 * @typeParam R - The row type
 */
export interface SnapGridEditConfig<R extends EastType> {
    /** The String identity field — what the session and `Editing.apply` address a row by. */
    key: SnapGridFieldOf<R, StringType>;
    /** The `Option<String>` field holding the key of the group a row sits in — what its cell's `parent` reads. */
    parent: SnapGridFieldOf<R, OptionType<StringType>>;
    /** The `SnapGrid.Types.Size` field holding a row's width — what its cell's `width` reads. */
    width: SnapGridFieldOf<R, SnapGridSizeType>;
    /** The `SnapGrid.Types.Size` field holding a row's height — what its cell's `height` reads. */
    height: SnapGridFieldOf<R, SnapGridSizeType>;
    /**
     * A dropped card's new row, built in the block `$` — bind a lookup once with
     * `$.let`, as in any East function body: `card` is the drag grammar's
     * `{ library, key }`, `at` a fresh key, the group it lands in and the sizes
     * the drop gives it ({@link SnapGridPlaceType}). The canvas then writes
     * `at.key` into `key` and `at.parent` into `parent`, and keeps the sizes
     * the row holds — `at.width` and `at.height`, or the author's own — but
     * for a height that fills a column with no room left for it, which it
     * writes as 240 px ({@link SnapGridPlaceType}). Omitted, no card lands.
     */
    create?: ($: BlockBuilder<R>, card: ExprType<LibraryRefType>, at: ExprType<SnapGridPlaceType>) => SubtypeExprOrValue<R>;
    /**
     * A group's row, built in the block `$` (#1962): `at` is its key, the group
     * it sits in, its direction and its sizes ({@link SnapGridGroupPlaceType}).
     * The canvas calls it to make a group — where a tile lands beside a node
     * whose group does not run that way — and to turn one across or down, and
     * writes `at.key`, `at.parent`, `at.width` and `at.height` into the fields
     * named above. The row's cell must be a group of `at.direction`. Omitted,
     * the canvas nests nothing: a drop that would make a group lands nowhere,
     * and a request to turn a group is refused.
     */
    group?: ($: BlockBuilder<R>, at: ExprType<SnapGridGroupPlaceType>) => SubtypeExprOrValue<R>;
}

/**
 * The SnapGrid's editing session (#990) — the Sheet's and the Plan's, over the
 * SnapGrid's rows: every move, resize, drop and removal is a draft of the rows
 * it changes, each gesture one undoable transaction, and Apply one checked,
 * idempotent batch against the rows the drafts began from.
 *
 * @remarks
 * The callbacks are East functions over the SnapGrid's row type `R`:
 *
 * - `onApply(Editing.Types.ChangeSet(R)) → Editing.Types.ApplyResult` commits
 *   a batch — sync or async; `Record.onApply(…)` commits it to an e3 record,
 *   and what it answers is taken as it is: a Save that carries its draft form
 *   is taken for its apply, since a page's tiles are handed to nothing as a
 *   draft.
 * - `onUpdate(Array<R>)` is the inline adapter instead: with
 *   `data={liveHandle}` each batch applies with `Editing.apply` over the
 *   handle's latest rows and writes them whole — idempotent across retries.
 *   Exclusive with `onApply`.
 * - `onPatch(SnapGrid.Types.PatchEvent(R))` observes every gesture.
 * - `onDrafted(Array<R>)` hears the rows the canvas draws (#996) — the source
 *   with the session's drafts, exactly as Apply would leave them — once as it
 *   mounts and whenever they change: a gesture, an undo or a redo, a Discard,
 *   a source that moved. A pane beside the canvas reads what it shows from
 *   them — an inspector, a palette's counts.
 * - `ready(R) → Editing.Types.Readiness` is the author's check over one
 *   drafted row; a refusal holds Apply and names the row.
 *
 * @property onApply - Commit one checked batch (sync or async)
 * @property onUpdate - The inline adapter's writer (requires `data={liveHandle}`)
 * @property onPatch - Observe every gesture
 * @property onDrafted - Hear the rows the canvas draws, whenever they change
 * @property ready - The author's readiness check over a drafted row
 */
export interface SnapGridEditingConfig {
    /** Commit one checked batch — `Fn(Editing.Types.ChangeSet(R)) → Editing.Types.ApplyResult`, sync or async, or a Save
     *  that carries its draft form (e3-ui's `Record.onApply(…)`). */
    onApply?: ExprType<EastType> | EditingSaveExpr;
    /** The inline adapter's writer — `Fn(Array<R>) → Null`; requires `data={liveHandle}`, exclusive with `onApply`. */
    onUpdate?: ExprType<EastType>;
    /** Observe every gesture — `Fn(SnapGrid.Types.PatchEvent(R)) → Null`. */
    onPatch?: ExprType<EastType>;
    /** Hear the rows the canvas draws, the drafts in place, as it mounts and whenever they change — `Fn(Array<R>) → Null` (#996). */
    onDrafted?: ExprType<EastType>;
    /** The author's check over one drafted row — `Fn(R) → Editing.Types.Readiness`. */
    ready?: ExprType<EastType>;
}

/**
 * A SnapGrid's configuration.
 *
 * @typeParam R - The row `data` holds
 */
export interface SnapGridConfig<R extends EastType> {
    /** Maps one row to its cell — build it with {@link SnapGrid.cell}. Reified once into an East function. */
    cell: (row: ExprType<R>) => SubtypeExprOrValue<SnapGridCellType>;
    /** `tiles` (the default), or `wireframe`: each cell an outline at its tile's size, its content not drawn. */
    variant?: SnapGridVariantLiteral | SubtypeExprOrValue<SnapGridVariantType>;
    /**
     * The design width, a CSS length (`"1440px"`): a page is laid out in a
     * room that wide. On the editing canvas it is the most the page lays out
     * at — a narrower column lays it out at the column's width, a wider one
     * centres it — and the toolbar reads it out.
     */
    width?: SubtypeExprOrValue<StringType>;
    /** A pinned height, a CSS length; the grid scrolls within. */
    height?: SubtypeExprOrValue<StringType>;
    /** A height cap, a CSS length; the grid scrolls past it. */
    maxHeight?: SubtypeExprOrValue<StringType>;
    /** The scale the canvas draws at — `1.0` is actual size, `0.5` half. */
    zoom?: number | SubtypeExprOrValue<FloatType>;
    /** Draw the px grid behind the tiles: a line each grid cell, every tile's edges on one. */
    guides?: boolean | SubtypeExprOrValue<BooleanType>;
    /** What a gesture writes into the rows (#990) — give it with `editing`. */
    edit?: SnapGridEditConfig<R>;
    /** Where the drafts go (#990) — give it with `edit`. */
    editing?: SnapGridEditingConfig;
    /** The bound selection — `State.bind([SnapGrid.Types.UiState], key, SnapGrid.uiState())`; omitted, the canvas keeps it. */
    ui?: SubtypeExprOrValue<SnapGridUiBindType>;
    /**
     * The bound design width and zoom (#995) — `State.bind([SnapGrid.Types.ViewState],
     * key, SnapGrid.viewState())`: the editing canvas draws at them and writes
     * the width preset and the zoom step the user picks. Omitted, the canvas
     * keeps them, starting from `width` and `zoom`.
     */
    view?: SubtypeExprOrValue<SnapGridViewBindType>;
    /**
     * The bound Apply request (#998) — `State.bind([SnapGrid.Types.ApplyState],
     * key, variant("idle", null))`: a host writes `asked` with an id of its own,
     * and the editing canvas applies its drafts and answers under the id —
     * `applied` once the source confirms them, or at once when it has none;
     * `refused` with why. A publish that must not leave drafts behind asks
     * for one. Omitted, only the history item applies.
     */
    apply?: SubtypeExprOrValue<SnapGridApplyBindType>;
    /** The drag surface's name in a drop's cell refs; omitted, the canvas names one of its own. */
    id?: string;
    /** The library ids whose cards land on the canvas (`edit.create` builds the row). */
    sources?: string[];
    /** The veto over a drop where the drag rests — a card's `add`, a tile's `move` (the ⊘ stage); a throwing predicate fails open. */
    canDrop?: SubtypeExprOrValue<FunctionType<[DragEventType], BooleanType>>;
    /**
     * The design widths the editing canvas's toolbar offers (#995) — a device
     * each, such as Desktop, Tablet and Mobile. The one the canvas draws at is
     * pressed, and pressing another draws it at that width. Under 480px — a
     * phone's — the canvas lays the page out as a phone shows it: every tile
     * the full width, one column in reading order. A tile is selected and
     * edited there, but neither dragged nor resized, and a card lands before
     * the first tile or after one, a sibling in that tile's group: nesting is
     * made on a wider screen.
     */
    widths?: SnapGridWidthInput[];
    /**
     * The host's items in the editing canvas's toolbar (#995): the `start`
     * items lead the row, before the canvas's own; the `end` items close it,
     * after the history item and the widths. They never fold.
     */
    toolbar?: {
        /** Before the canvas's own items, at the row's start. */
        start?: SubtypeExprOrValue<ArrayType<UIComponentType>>;
        /** After the canvas's own items, at the row's end. */
        end?: SubtypeExprOrValue<ArrayType<UIComponentType>>;
    };
    /**
     * The panes beside the editing canvas, under its toolbar (#995) — a
     * palette, an inspector. A `<Dock>` pane collapses to its rail and the
     * canvas takes the room.
     */
    panes?: {
        /** The pane before the canvas. */
        start?: SubtypeExprOrValue<UIComponentType>;
        /** The pane after it. */
        end?: SubtypeExprOrValue<UIComponentType>;
    };
    /** `card` (the default) draws the editing canvas's frame; `shell` draws none, inside a host's frame (#995). */
    surface?: SnapGridSurfaceLiteral | SubtypeExprOrValue<SnapGridSurfaceType>;
}

/**
 * One design width, as `widths` takes it (#995).
 *
 * @property label - Its name in the toolbar
 * @property icon - A Font Awesome solid icon name beside the name
 * @property width - The design width, a CSS length
 */
export interface SnapGridWidthInput {
    /** Its name in the toolbar — `"Desktop"`. */
    label: SubtypeExprOrValue<StringType>;
    /** A Font Awesome solid icon name beside the name — `"desktop"`. */
    icon?: SubtypeExprOrValue<StringType>;
    /** The design width, a CSS length — `"1440px"`. */
    width: SubtypeExprOrValue<StringType>;
}

/**
 * Builds one tile's cell, with the defaults filled in.
 *
 * @param fields - The tile's fields ({@link SnapGridCellFields})
 * @returns The cell, a {@link SnapGridCellType} value: no `direction`, its `content` held
 *
 * @example
 * ```tsx
 * import { ArrayType, East, IntegerType, StringType, StructType, variant } from "@elaraai/east";
 * import { SnapGrid, Stat, UIComponentType } from "@elaraai/east-ui";
 *
 * const Kpi = StructType({ id: StringType, label: StringType, value: IntegerType });
 *
 * // Cells with no parent are a column: each KPI the page's width, as tall as its content.
 * const kpis = East.function([], UIComponentType, ($) => {
 *     const tiles = $.const([
 *         { id: "orders", label: "Orders", value: 128n },
 *         { id: "returns", label: "Returns", value: 4n },
 *     ], ArrayType(Kpi));
 *     return <SnapGrid data={tiles} cell={t => SnapGrid.cell({ key: t.id, height: variant("content", null),
 *         content: <Stat label={t.label} value={t.value} /> })} />;
 * });
 * ```
 */
function createCell(fields: SnapGridCellFields): ExprType<SnapGridCellType> {
    return East.value({
        key: fields.key,
        parent: fields.parent ?? none,
        width: fields.width ?? variant("share", 100.0),
        height: fields.height ?? variant("share", 100.0),
        direction: none,
        minWidth: fields.minWidth ?? none,
        minHeight: fields.minHeight ?? none,
        frame: fields.frame ?? true,
        label: fields.label ?? none,
        icon: fields.icon ?? none,
        meta: fields.meta ?? none,
        content: some(fields.content),
    }, SnapGridCellType);
}

/**
 * Builds one group's cell, with the defaults filled in (#1962): a node that
 * lays the cells whose `parent` names it out across or down, in their order in
 * `data`.
 *
 * @remarks
 * A group has no content and no tile frame. Its children share its room along
 * it — a row's widths, a column's heights — and each is sized across it by its
 * own share, px, content or fill. A row whose height is `content` is as tall as its
 * tallest tile's content, and the tiles in it whose height is `share(100)` are
 * as tall as the row.
 *
 * @param fields - The group's fields ({@link SnapGridGroupFields})
 * @returns The cell, a {@link SnapGridCellType} value: its `direction` held, no `content`
 *
 * @example
 * ```tsx
 * import { ArrayType, East, OptionType, StringType, StructType, VariantType, NullType, none, some, variant } from "@elaraai/east";
 * import { SnapGrid, Text, UIComponentType } from "@elaraai/east-ui";
 *
 * // A list 320 px wide beside a column of a table over a chart, at 40 and 60 of its height.
 * const Node = VariantType({ group: SnapGrid.Types.Direction, tile: NullType });
 * const Placement = StructType({ id: StringType, parent: OptionType(StringType), width: SnapGrid.Types.Size, height: SnapGrid.Types.Size, node: Node });
 *
 * const desk = East.function([], UIComponentType, ($) => {
 *     const placements = $.const([
 *         { id: "desk", parent: none, width: variant("share", 100.0), height: variant("share", 100.0), node: variant("group", variant("across", null)) },
 *         { id: "tickets", parent: some("desk"), width: variant("fixed", 320n), height: variant("share", 100.0), node: variant("tile", null) },
 *         { id: "detail", parent: some("desk"), width: variant("share", 100.0), height: variant("share", 100.0), node: variant("group", variant("down", null)) },
 *         { id: "messages", parent: some("detail"), width: variant("share", 100.0), height: variant("share", 40.0), node: variant("tile", null) },
 *         { id: "response", parent: some("detail"), width: variant("share", 100.0), height: variant("share", 60.0), node: variant("tile", null) },
 *     ], ArrayType(Placement));
 *     return <SnapGrid data={placements} cell={p => p.node.match({
 *         group: (_$, direction) => SnapGrid.group({ key: p.id, parent: p.parent, direction, width: p.width, height: p.height }),
 *         tile: () => SnapGrid.cell({ key: p.id, parent: p.parent, width: p.width, height: p.height, content: <Text>{p.id}</Text> }),
 *     })} />;
 * });
 * ```
 */
function createGroup(fields: SnapGridGroupFields): ExprType<SnapGridCellType> {
    return East.value({
        key: fields.key,
        parent: fields.parent ?? none,
        width: fields.width ?? variant("share", 100.0),
        height: fields.height ?? variant("share", 100.0),
        direction: some(typeof fields.direction === "string" ? variant(fields.direction, null) : fields.direction),
        minWidth: none,
        minHeight: none,
        frame: false,
        label: fields.label ?? none,
        icon: none,
        meta: none,
        content: none,
    }, SnapGridCellType);
}

/**
 * Builds a {@link SnapGridUiStateType} value — the seed of a bound `ui`, or
 * what a host writes to it: a selection, and a change it asks of the editing
 * canvas (#996).
 *
 * @param state - The selected tile's key, and a request; omitted, nothing selected and nothing asked
 * @returns The state
 *
 * @example
 * ```ts
 * import { East, NullType, OptionType, StringType, StructType, none, variant } from "@elaraai/east";
 * import { SnapGrid, State } from "@elaraai/east-ui";
 *
 * const select =East.function([], NullType, ($) => {
 *     const ui = $.const(State.bind([SnapGrid.Types.UiState], "builder.selection", SnapGrid.uiState()));
 *     $(ui.write(SnapGrid.uiState({ selected: "revenue-trend" })));
 * });
 *
 * // An inspector's edit: the canvas sets the tile to 320 px wide, as one undoable gesture.
 * const widen = East.function([], NullType, ($) => {
 *     const ui = $.const(State.bind([SnapGrid.Types.UiState], "builder.selection", SnapGrid.uiState()));
 *     $(ui.write(SnapGrid.uiState({
 *         selected: "revenue-trend",
 *         request: { key: "revenue-trend", change: variant("width", variant("fixed", 320n)) },
 *     })));
 * });
 *
 * // Its Width set to a share: the share it measures now, the other shares of its group scaled to make room.
 * const share = East.function([], NullType, ($) => {
 *     const ui = $.const(State.bind([SnapGrid.Types.UiState], "builder.selection", SnapGrid.uiState()));
 *     $(ui.write(SnapGrid.uiState({
 *         selected: "revenue-trend",
 *         request: { key: "revenue-trend", change: variant("widthAs", variant("share", null)) },
 *     })));
 * });
 *
 * // Its Duplicate: a copy after it, selected in its place (#1672).
 * const copy = East.function([], NullType, ($) => {
 *     const ui = $.const(State.bind([SnapGrid.Types.UiState], "builder.selection", SnapGrid.uiState()));
 *     $(ui.write(SnapGrid.uiState({
 *         selected: "revenue-trend",
 *         request: { key: "revenue-trend", change: variant("duplicate", null) },
 *     })));
 * });
 *
 * // A tile of the host's own, below it (#1673): the entry, encoded at the rows' type. The canvas gives it a fresh
 * // key made from the one it holds, and its group.
 * const Tile = StructType({ id: StringType, parent: OptionType(StringType), width: SnapGrid.Types.Size, height: SnapGrid.Types.Size });
 * const add = East.function([], NullType, ($) => {
 *     const ui = $.const(State.bind([SnapGrid.Types.UiState], "builder.selection", SnapGrid.uiState()));
 *     const entry = $.const({ id: "revenue-by-region", parent: none, width: variant("share", 100.0), height: variant("content", null) }, Tile);
 *     $(ui.write(SnapGrid.uiState({
 *         selected: "revenue-trend",
 *         request: { key: "revenue-trend", change: variant("add", East.Blob.encodeBeast(entry, "v2")) },
 *     })));
 * });
 * ```
 */
function createUiState(state?: {
    selected?: SubtypeExprOrValue<StringType>;
    request?: SubtypeExprOrValue<SnapGridRequestType>;
}): ExprType<SnapGridUiStateType> {
    return East.value({
        selected: state?.selected === undefined ? none : some(state.selected),
        request: state?.request === undefined ? none : some(state.request),
    }, SnapGridUiStateType);
}

/**
 * Builds a {@link SnapGridViewStateType} value — the seed of a bound `view`
 * (#995).
 *
 * @param state - The design width and the zoom; omitted, the SnapGrid's own `width` and `zoom`
 * @returns The state
 *
 * @example
 * ```ts
 * import { East, NullType } from "@elaraai/east";
 * import { SnapGrid, State } from "@elaraai/east-ui";
 *
 * const tablet = East.function([], NullType, ($) => {
 *     const view = $.const(State.bind([SnapGrid.Types.ViewState], "builder.view", SnapGrid.viewState()));
 *     $(view.write(SnapGrid.viewState({ width: "1024px", zoom: 0.8 })));
 * });
 * ```
 */
function createViewState(state?: {
    width?: SubtypeExprOrValue<StringType>;
    zoom?: number | SubtypeExprOrValue<FloatType>;
}): ExprType<SnapGridViewStateType> {
    return East.value({
        width: state?.width === undefined ? none : some(state.width),
        zoom: state?.zoom === undefined ? none : some(state.zoom),
    }, SnapGridViewStateType);
}

/**
 * Creates a SnapGrid — the host's rows as a page of tiles laid out as rows and
 * columns that nest, on a px grid (#1962).
 *
 * @remarks
 * A page is one tree: a node is a tile ({@link SnapGrid.cell}) or a group
 * ({@link SnapGrid.group}), and a group lays the cells whose `parent` names it
 * out across or down, in their order in `data`, a `Dict`'s by key. Cells with
 * no parent are a column. Every tile and group has a width and a height, each
 * a share of its room, fixed px, its content's own size, or a fill — the room
 * left; every edge rests on a grid line, with one grid cell of gap between
 * tiles. Along a group the fixed and content sizes are taken first and the
 * shares divide the room left; the fills take what the shares leave, in equal
 * parts, and with no fill the end is empty where the shares total under 100.
 * Across it each child takes its own share, px or content from the group's
 * start, and a fill all of it. Nothing is laid out under its
 * least size (`minWidth`, `minHeight`). On a screen too narrow a fixed width
 * gives way; on one too short the page's fixed heights give way together, in
 * proportion, so the page is as tall as its room. Where even its tiles' least
 * heights are taller than the room every fixed height holds and the page
 * scrolls down, never sideways; under a narrow container, or one narrower
 * than the page's least width, every tile takes the full width, one column in
 * reading order.
 *
 * A framed tile has no header strip: the SnapGrid draws no chrome of its own and
 * no outer border — the host draws the panel around it.
 *
 * With `edit` and `editing` (#990) it is an editing canvas over an `Array`
 * source — the order of `data` is the order of its tiles, which a `Dict`
 * cannot take: a tile is selected by a click, moved, resized, dropped from a
 * library and removed, each gesture one draft of the shared editing session,
 * and the history item in its toolbar undoes, redoes, discards and applies.
 *
 * The editing canvas is the builder's frame (#995): a toolbar across its
 * width, then its `panes` beside a column holding the selection bar and the
 * grid panel. The toolbar leads with the host's `toolbar.start` items, the
 * grid chip and — once the source confirms an Apply — the time it was saved;
 * it closes with the width readout, the zoom, the history item, the design
 * `widths` and the host's `toolbar.end` items. The selection bar names the
 * selected tile with its `icon`, `label` and `meta`.
 *
 * A tile's three handles resize it on the grid: along its group, with a
 * neighbour after it, room moves between the two; otherwise it alone changes,
 * into the empty room at most. A drag changes an amount, never a kind. A tile
 * dropped beside another lands on its nearest side: a sibling where the group
 * runs that way, else in a new group of that direction in the other's place,
 * which `edit.group` builds. Every edit leaves the tree tidy: a group left
 * with no children goes, and one left with one child gives the child its
 * place.
 *
 * A pane beside the canvas works with it through the host's state (#996): it
 * reads the rows the canvas draws, which `editing.onDrafted` hears, and asks
 * for a change by writing a `request` to the bound `ui` — a width or a height,
 * the kind of either, a group's direction or its shares made equal, a field of
 * the tile's row that sets what it shows, a copy of the tile (#1672), or an
 * entry of its own to add below the tile (#1673) — taken as one gesture of
 * the session. A screen that must not leave drafts behind asks for an Apply
 * through the bound `apply` (#998), and the canvas answers once its drafts
 * land or cannot.
 *
 * @typeParam T - The `data` passed
 * @param data - The rows: an `Array` or a `Dict`, inline or through a bound handle
 * @param config - How a row becomes a cell, and how the SnapGrid is drawn and edited ({@link SnapGridConfig})
 * @returns An East expression of type `UIComponentType`
 * @throws {Error} When `data` is a paged source, or not an `Array` or a `Dict`; when the editing
 *   declaration is inconsistent — see {@link SnapGridEditConfig} and {@link SnapGridEditingConfig};
 *   or when the editing canvas's chrome — `view`, `apply`, `widths`, `toolbar`, `panes`, `surface` — is
 *   given without `editing`
 *
 * @example
 * ```tsx
 * import { ArrayType, East, IntegerType, OptionType, StringType, StructType, VariantType, none, some, variant } from "@elaraai/east";
 * import { SnapGrid, Stat, UIComponentType } from "@elaraai/east-ui";
 *
 * // A row as tall as its tallest KPI, each KPI a third of the page's width.
 * const Node = VariantType({ group: SnapGrid.Types.Direction, kpi: StructType({ label: StringType, value: IntegerType }) });
 * const Placement = StructType({ id: StringType, parent: OptionType(StringType), width: SnapGrid.Types.Size, node: Node });
 *
 * const page = East.function([], UIComponentType, ($) => {
 *     const placements = $.const([
 *         { id: "kpis", parent: none, width: variant("share", 100.0), node: variant("group", variant("across", null)) },
 *         { id: "orders", parent: some("kpis"), width: variant("share", 33.33), node: variant("kpi", { label: "Orders", value: 128n }) },
 *         { id: "returns", parent: some("kpis"), width: variant("share", 33.33), node: variant("kpi", { label: "Returns", value: 4n }) },
 *         { id: "late", parent: some("kpis"), width: variant("share", 33.34), node: variant("kpi", { label: "Late", value: 9n }) },
 *     ], ArrayType(Placement));
 *     return <SnapGrid data={placements} width="1440px" cell={p => p.node.match({
 *         group: (_$, direction) => SnapGrid.group({ key: p.id, parent: p.parent, direction, width: p.width, height: variant("content", null) }),
 *         kpi: (_$, k) => SnapGrid.cell({ key: p.id, parent: p.parent, width: p.width, content: <Stat label={k.label} value={k.value} /> }),
 *     })} />;
 * });
 * ```
 */
function createSnapGrid<T extends SnapGridData>(data: T, config: SnapGridConfig<SnapGridRowOf<T>>): ExprType<UIComponentType> {
    const resolved = resolveRowSource(data, "SnapGrid");
    if (resolved.kind !== "inline") {
        throw new Error("SnapGrid: a page's tiles are held whole — pass an Array or a Dict of rows, or a bound handle of one");
    }
    const collection = resolved.collectionType as { type: string };
    if (collection.type !== "Array" && collection.type !== "Dict") {
        throw new Error(`SnapGrid: rows come from an Array or a Dict — got a ${collection.type}`);
    }
    if ((config.edit === undefined) !== (config.editing === undefined)) {
        throw new Error(
            "SnapGrid: `edit` names what a gesture writes into the rows and `editing` where the drafts go — " +
            `give both, or neither (got only \`${config.edit !== undefined ? "edit" : "editing"}\`)`);
    }
    if (config.editing === undefined) {
        const chrome = (["view", "apply", "widths", "toolbar", "panes", "surface"] as const).filter((name) => config[name] !== undefined);
        if (chrome.length > 0) {
            throw new Error(
                `SnapGrid: ${chrome.map((name) => `\`${name}\``).join(", ")} dress the editing canvas — give ` +
                "them with `edit` and `editing`, or leave them out of a page");
        }
    }
    // Reified once (`shared/reify.ts`'s rule), then called for every row.
    const toCell = East.function([resolved.elementType], SnapGridCellType,
        (_$, row) => (config.cell as (row: ExprType<EastType>) => SubtypeExprOrValue<SnapGridCellType>)(row));
    const cells = collection.type === "Array"
        ? (resolved.rows as ExprType<ArrayType<EastType>>).map((_$, row) => toCell(row))
        : (resolved.rows as ExprType<DictType<EastType, EastType>>).toArray((_$, row) => toCell(row));
    const editing = config.edit !== undefined && config.editing !== undefined
        ? buildSnapGridEditing(resolved, config.edit as unknown as SnapGridEditConfig<EastType>, config.editing, toCell)
        : undefined;
    const gridVariant = config.variant;
    // The cells' content is `UIComponentType` here and the recursion node in
    // the arm — one East type, which TypeScript cannot see through.
    return East.value(variant("SnapGrid", {
        cells,
        variant: gridVariant === undefined ? none
            : some(typeof gridVariant === "string" ? variant(gridVariant, null) : gridVariant),
        width: config.width === undefined ? none : some(config.width),
        height: config.height === undefined ? none : some(config.height),
        maxHeight: config.maxHeight === undefined ? none : some(config.maxHeight),
        zoom: config.zoom === undefined ? none : some(config.zoom),
        guides: config.guides ?? false,
        editing: editing === undefined ? none : some(editing),
        ui: config.ui === undefined ? none : some(East.value(config.ui, SnapGridUiBindType)),
        view: config.view === undefined ? none : some(East.value(config.view, SnapGridViewBindType)),
        apply: config.apply === undefined ? none : some(East.value(config.apply, SnapGridApplyBindType)),
        id: config.id === undefined ? none : some(config.id),
        sources: East.value(config.sources ?? [], ArrayType(StringType)),
        canDrop: config.canDrop === undefined ? none : some(config.canDrop),
        widths: East.value((config.widths ?? []).map((w) => ({
            label: w.label,
            icon: w.icon === undefined ? none : some(w.icon),
            width: w.width,
        })), ArrayType(SnapGridWidthType)),
        toolbar: {
            start: East.value(config.toolbar?.start ?? [], ArrayType(UIComponentType)),
            end: East.value(config.toolbar?.end ?? [], ArrayType(UIComponentType)),
        },
        panes: {
            start: config.panes?.start === undefined ? none : some(config.panes.start),
            end: config.panes?.end === undefined ? none : some(config.panes.end),
        },
        surface: config.surface === undefined ? none
            : some(typeof config.surface === "string" ? variant(config.surface, null) : config.surface),
    }) as never, UIComponentType);
}

// ============================================================================
// Editing (#990) — the canvas's side of the shared session
// ============================================================================

/**
 * The SnapGrid's editing declaration (#990, #1962) — the shared session's
 * fields over the source's rows, and the canvas's own: the fields a gesture
 * writes, the cells of a drafted collection, a dropped card's new row, a
 * group's row and the author's readiness check.
 *
 * @remarks
 * Everything crosses as bytes at the exact row type the wire names, so the arm
 * stays closed. The source is an inline `Array`: its order is the order of the
 * tiles, and a move is a placement in it.
 *
 * @param resolved - The resolved `data` — inline
 * @param edit - The fields a gesture writes, `create` and `group`
 * @param input - The author's editing declaration
 * @param toCell - The reified cell accessor
 * @returns The editing declaration, on the wire
 * @throws {Error} When the source is not an Array of structs, a named field is not one of the rows' at its type,
 *   the declaration is inconsistent, or a callback has another signature
 */
function buildSnapGridEditing(
    resolved: ResolvedRowSource,
    edit: SnapGridEditConfig<EastType>,
    input: SnapGridEditingConfig,
    toCell: ExprType<FunctionType<[EastType], SnapGridCellType>>,
): ExprType<SnapGridEditingType> {
    // A Save that carries its draft form is taken for its apply, bound once where the session is made.
    return withEditingSave(input.onApply, SnapGridEditingType,
        (apply) => snapGridEditing(resolved, edit, apply === undefined ? { ...input, onApply: undefined } : { ...input, onApply: apply }, toCell));
}

/** A SnapGrid's editing declaration, its `onApply` a function of the batch. */
type SnapGridEditingInput = Omit<SnapGridEditingConfig, "onApply"> & { onApply: ExprType<EastType> | undefined };

/** {@link buildSnapGridEditing}, over an `onApply` that is a function of the batch. */
function snapGridEditing(
    resolved: ResolvedRowSource,
    edit: SnapGridEditConfig<EastType>,
    input: SnapGridEditingInput,
    toCell: ExprType<FunctionType<[EastType], SnapGridCellType>>,
): ExprType<SnapGridEditingType> {
    if (resolved.kind !== "inline" || resolved.collectionType.type !== "Array") {
        throw new Error(
            "SnapGrid: editing places tiles by the order of `data`, so it takes an Array of rows — a Dict orders its " +
            "entries by key, and a move could not place a tile");
    }
    const entryType = resolved.elementType;
    if (entryType.type !== "Struct") {
        throw new Error("SnapGrid: `edit` writes fields of the rows, so the rows must be structs");
    }
    // Each named field must be one of the rows', at the type a gesture writes.
    const field = (name: string | undefined, type: EastType, what: string, words: string): void => {
        if (name === undefined) return;
        const at = (entryType as StructType).fields[name];
        if (at === undefined || !isTypeEqual(at, type)) {
            throw new Error(`SnapGrid: edit.${what} names "${name}", which must be ${words} field of the rows`);
        }
    };
    field(edit.key, StringType, "key", "a String");
    field(edit.parent, OptionType(StringType), "parent", "an Option<String>");
    field(edit.width, SnapGridSizeType, "width", "a SnapGrid.Types.Size");
    field(edit.height, SnapGridSizeType, "height", "a SnapGrid.Types.Size");
    if (input.onApply !== undefined && input.onUpdate !== undefined) {
        throw new Error("SnapGrid: editing takes onApply or the inline onUpdate adapter, not both");
    }
    if (input.onUpdate !== undefined && resolved.live === undefined) {
        throw new Error(
            "SnapGrid: editing.onUpdate requires data={liveHandle}, so each batch reads the latest rows — pass the bound " +
            "handle itself, or commit with onApply");
    }

    const rowsType = ArrayType(entryType);
    const draftType = EditingDraftFieldType(entryType);
    const batchType = EditingChangeSetTypeFor(entryType);
    const eventType = EditingPatchEventTypeWith(entryType, draftType);
    const rows = resolved.rows as ExprType<ArrayType<EastType>>;
    const keyField = edit.key;
    const idOf = East.function([entryType], StringType, (_$, entry) =>
        (entry as unknown as Record<string, ExprType<StringType>>)[keyField]!);

    // One row read back by its identity — the source is inline, so the offset
    // the session passes is not needed.
    const readEntry = East.function([StringType, IntegerType], OptionType(BlobType), ($, id, _offset) => {
        const all = $.const(rows);
        const identity = $.const(idOf);
        return all.firstMap(($2, entry) => identity(entry).equal(id).ifElse(
            () => some(East.Blob.encodeBeast(entry, "v2")), () => none));
    });

    // The cells of a whole drafted collection — the one `Editing.apply` leaves.
    const derive = East.function([BlobType], ArrayType(SnapGridCellType), ($, bytes) => {
        const cellOf = $.const(toCell);
        const drafted = $.const(bytes.decodeBeast(rowsType, "v2"));
        return drafted.map((_$2, row) => cellOf(row));
    });

    // A dropped card's new row, at the fresh key, the group it lands in and the sizes the drop gives it.
    const author = edit.create;
    const create = author === undefined ? undefined : East.function([LibraryRefType, SnapGridPlaceType], BlobType, ($, card, at) => {
        const entry = $.const(author($ as unknown as BlockBuilder<EastType>, card, at), entryType);
        return East.Blob.encodeBeast(entry, "v2");
    });
    // A group's row, where it sits and how it is sized (#1962): the canvas makes and turns groups with it.
    const grouper = edit.group;
    const group = grouper === undefined ? undefined : East.function([SnapGridGroupPlaceType], BlobType, ($, at) => {
        const entry = $.const(grouper($ as unknown as BlockBuilder<EastType>, at), entryType);
        return East.Blob.encodeBeast(entry, "v2");
    });

    // The author's readiness check, one result per drafted row, in order. A
    // check that throws refuses its own row alone.
    const authorReady = input.ready === undefined ? undefined : checkedEditingCallback("SnapGrid", input.ready, [entryType],
        EditingReadinessType, "editing.ready", false, "over one of this SnapGrid's rows (R), returning Editing.Types.Readiness");
    const ready = authorReady === undefined ? undefined : East.function([ArrayType(SnapGridReadyEntryType)], ArrayType(EditingReadinessType), ($, batch) => {
        const check = $.const(authorReady as unknown as ExprType<FunctionType<[EastType], typeof EditingReadinessType>>);
        return batch.map(($2, item) => {
            const result = $2.let(variant("ready", null), EditingReadinessType);
            $2.try(($3) => {
                $3.assign(result, check(item.entry.decodeBeast(entryType, "v2")));
            }).catch(($3, message) => {
                $3.assign(result, variant("invalid", [{ field: "", message: East.str`Readiness check failed: ${message}` }]));
            });
            return result;
        });
    });

    // The authoritative apply: the author's, or the inline adapter over the
    // live handle's latest rows (#879's protocol).
    const live = resolved.kind === "inline" ? resolved.live : undefined;
    const reader = live !== undefined
        ? (live as unknown as ExprType<StructType<{ read: FunctionType<[], ArrayType<EastType>> }>>).read
        : undefined;
    const authorApply = input.onApply === undefined ? undefined : checkedEditingCallback("SnapGrid", input.onApply, [batchType],
        EditingApplyResultType, "editing.onApply", true, "over Editing.Types.ChangeSet(R) — this SnapGrid's row type — returning Editing.Types.ApplyResult");
    const sourceId: ExprType<StringType> = reader !== undefined ? East.print(East.Blob.encodeBeast(reader, "v2"))
        : authorApply !== undefined ? East.print(East.Blob.encodeBeast(authorApply, "v2"))
            : East.value("readonly-inline", StringType);
    let onApply: ExprType<typeof EditingWireApplyType> | undefined;
    if (input.onUpdate !== undefined && reader !== undefined) {
        const writer = checkedEditingCallback("SnapGrid", input.onUpdate, [rowsType], NullType, "editing.onUpdate", false,
            "over the whole Array<R> the batch leaves, returning Null");
        onApply = East.value(variant("sync", buildInlineApply(entryType, keyField, sourceId,
            reader as unknown as ExprType<FunctionType>, writer as unknown as ExprType<FunctionType>)), EditingWireApplyType);
    } else if (authorApply !== undefined) {
        onApply = buildWireApply(batchType, authorApply);
    }
    const authorPatch = input.onPatch === undefined ? undefined : checkedEditingCallback("SnapGrid", input.onPatch, [eventType],
        NullType, "editing.onPatch", false, "over SnapGrid.Types.PatchEvent(R), returning Null");
    const onPatch = authorPatch === undefined ? undefined : buildWireObserver(eventType, authorPatch);
    // The rows the canvas draws, heard whole — a pane beside it reads them (#996).
    const authorDrafted = input.onDrafted === undefined ? undefined : checkedEditingCallback("SnapGrid", input.onDrafted, [rowsType],
        NullType, "editing.onDrafted", false, "over the whole Array<R> the canvas draws, returning Null");
    const onDrafted = authorDrafted === undefined ? undefined : buildWireObserver(rowsType, authorDrafted);

    return East.value({
        sourceId,
        entryType: toEastTypeValue(entryType),
        idField: some(keyField),
        draftType: toEastTypeValue(draftType),
        children: none,
        keyType: none,
        snapshot: some(East.Blob.encodeBeast(rows, "v2")),
        readEntry,
        onPatch: onPatch !== undefined ? some(onPatch) : none,
        onApply: onApply !== undefined ? some(onApply) : none,
        // A page's tiles are handed to nothing as a draft: no function is called over them.
        toDraft: none,
        fields: { key: keyField, parent: edit.parent, width: edit.width, height: edit.height },
        derive,
        create: create !== undefined ? some(create) : none,
        group: group !== undefined ? some(group) : none,
        ready: ready !== undefined ? some(ready) : none,
        onDrafted: onDrafted !== undefined ? some(onDrafted) : none,
    } as never, SnapGridEditingType);
}

// ============================================================================
// Namespace
// ============================================================================

/**
 * The type of the {@link SnapGrid} namespace — declared explicitly so the
 * declaration emit stays within TypeScript's serialization limit.
 */
export interface SnapGridNamespace {
    /** Creates a SnapGrid ({@link createSnapGrid}). */
    Root: typeof createSnapGrid;
    /** Builds one tile's cell, with the defaults filled in ({@link createCell}). */
    cell: typeof createCell;
    /** Builds one group's cell, with the defaults filled in ({@link createGroup}). */
    group: typeof createGroup;
    /** Builds the seed of a bound selection ({@link createUiState}). */
    uiState: typeof createUiState;
    /** Builds the seed of a bound design width and zoom ({@link createViewState}). */
    viewState: typeof createViewState;
    /** The SnapGrid's East types. */
    Types: {
        /** A SnapGrid's value ({@link SnapGridRootType}). */
        Root: typeof SnapGridRootType;
        /** One node of the page, a tile or a group ({@link SnapGridCellType}). */
        Cell: typeof SnapGridCellType;
        /** A tile's or a group's size on one axis: a share, fixed px, its content's, or the room left ({@link SnapGridSizeType}). */
        Size: typeof SnapGridSizeType;
        /** How a group lays its children out: across or down ({@link SnapGridDirectionType}). */
        Direction: typeof SnapGridDirectionType;
        /** The kind of a size, without its amount ({@link SnapGridSizeKindType}). */
        SizeKind: typeof SnapGridSizeKindType;
        /** Tiles or a wireframe ({@link SnapGridVariantType}). */
        Variant: typeof SnapGridVariantType;
        /** The bound selection's value ({@link SnapGridUiStateType}). */
        UiState: typeof SnapGridUiStateType;
        /** A change a host asks of the editing canvas ({@link SnapGridRequestType}). */
        Request: typeof SnapGridRequestType;
        /** The bound design width and zoom's value ({@link SnapGridViewStateType}). */
        ViewState: typeof SnapGridViewStateType;
        /** An Apply asked of the editing canvas, and its answer ({@link SnapGridApplyStateType}). */
        ApplyState: typeof SnapGridApplyStateType;
        /** One design width the editing canvas offers ({@link SnapGridWidthType}). */
        Width: typeof SnapGridWidthType;
        /** The editing canvas's frame, or none ({@link SnapGridSurfaceType}). */
        Surface: typeof SnapGridSurfaceType;
        /** Where a dropped card lands — `edit.create`'s second argument ({@link SnapGridPlaceType}). */
        Place: typeof SnapGridPlaceType;
        /** A group the editing canvas makes or turns — `edit.group`'s argument ({@link SnapGridGroupPlaceType}). */
        GroupPlace: typeof SnapGridGroupPlaceType;
        /** `PatchEvent(R)` — what `editing.onPatch` receives ({@link SnapGridPatchEventTypeFor}). */
        PatchEvent: typeof SnapGridPatchEventTypeFor;
        /** The editing declaration on the wire ({@link SnapGridEditingType}). */
        Editing: typeof SnapGridEditingType;
    };
}

/**
 * SnapGrid — the host's rows as a page of tiles laid out as rows and columns
 * that nest, on a px grid: the Studio's canvas, a published page, and the page
 * library's wireframe thumbnails.
 */
export const SnapGrid: SnapGridNamespace = {
    Root: createSnapGrid,
    cell: createCell,
    group: createGroup,
    uiState: createUiState,
    viewState: createViewState,
    Types: {
        Root: SnapGridRootType,
        Cell: SnapGridCellType,
        Size: SnapGridSizeType,
        Direction: SnapGridDirectionType,
        SizeKind: SnapGridSizeKindType,
        Variant: SnapGridVariantType,
        UiState: SnapGridUiStateType,
        Request: SnapGridRequestType,
        ViewState: SnapGridViewStateType,
        ApplyState: SnapGridApplyStateType,
        Width: SnapGridWidthType,
        Surface: SnapGridSurfaceType,
        Place: SnapGridPlaceType,
        GroupPlace: SnapGridGroupPlaceType,
        PatchEvent: SnapGridPatchEventTypeFor,
        Editing: SnapGridEditingType,
    },
};
