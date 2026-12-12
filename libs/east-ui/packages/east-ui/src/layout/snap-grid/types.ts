/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * SnapGrid types — a page of tiles laid out as rows and columns that nest, on
 * a px grid (#989, #990, #1962), the editing canvas's chrome (#995), and the
 * changes (#996) and the Apply (#998) a host asks of it.
 *
 * A cell carries its content — and the editing canvas its toolbar items and
 * panes — and the inline `SnapGrid` arm of `UIComponentType` spells those with
 * the recursion `node` while `SnapGrid.Types.Root` spells them
 * `UIComponentType`. Both are built here, over the content's type
 * ({@link SnapGridRootOf}), so the two are one East type by construction. This
 * file imports no `UIComponentType`, so `component.ts` can import it.
 */

import {
    ArrayType,
    BlobType,
    BooleanType,
    FloatType,
    FunctionType,
    IntegerType,
    NullType,
    OptionType,
    StringType,
    StructType,
    VariantType,
} from "@elaraai/east";

import { DragEventType, LibraryRefType } from "../../contracts/drag.js";
import { EditingReadinessType, EditingSessionFields } from "../../contracts/editing.js";

/**
 * A tile's or a group's size on one axis, its width or its height (#1962).
 *
 * @remarks
 * Every edge a size lays out at rests on the page's px grid. Along a group the
 * `fixed` and `content` sizes are taken first and the shares divide the room
 * left; the fills take what the shares leave, in equal parts. With no fill,
 * shares totalling under 100 leave the rest empty at the group's end, and
 * shares totalling over 100 are scaled to 100. Across a group a share is that
 * percent of the group's room, and a fill all of it. Nothing is laid out under
 * its least size. On a screen too narrow a fixed width gives way, never under
 * its tile's least width. On a screen too short the page's fixed heights give
 * way together, in proportion, none under its tile's least height, so the page
 * is as tall as its room; where even those least heights are taller than the
 * room — a page read down — every fixed height holds and the page scrolls down.
 *
 * @property share - That percent of the room, 5 to 100
 * @property fixed - The visible tile's size in px: a whole number of grid cells, one cell at least, 4000 px at most
 * @property content - Its content's own size, rounded up to a grid cell: a tile's measured, a group's worked out from its children
 * @property fill - The room left: along its group what the other sizes leave, across it the whole of it
 */
export const SnapGridSizeType = VariantType({
    share: FloatType,
    fixed: IntegerType,
    content: NullType,
    fill: NullType,
});

/** Type representing a SnapGrid tile's or group's size on one axis. */
export type SnapGridSizeType = typeof SnapGridSizeType;

/**
 * How a group lays its children out (#1962), in reading order: the order of
 * the cells in the SnapGrid's `data`.
 *
 * @property across - Side by side, left to right
 * @property down - One under another, top to bottom
 */
export const SnapGridDirectionType = VariantType({
    across: NullType,
    down: NullType,
});

/** Type representing a SnapGrid group's direction. */
export type SnapGridDirectionType = typeof SnapGridDirectionType;

/** Literal shorthand for {@link SnapGridDirectionType}. */
export type SnapGridDirectionLiteral = "across" | "down";

/**
 * The kind of a {@link SnapGridSizeType}, without its amount (#1962) — what a
 * request to change a size's kind names. Changing a kind keeps the size: to
 * `fixed`, the px it measures; to `share`, the share it measures; to
 * `content`, its content's. To `fill` it takes the room left.
 *
 * @property share - A share of the room
 * @property fixed - A fixed px size
 * @property content - Its content's own size
 * @property fill - The room left
 */
export const SnapGridSizeKindType = VariantType({
    share: NullType,
    fixed: NullType,
    content: NullType,
    fill: NullType,
});

/** Type representing the kind of a SnapGrid size. */
export type SnapGridSizeKindType = typeof SnapGridSizeKindType;

/**
 * How a SnapGrid draws its cells.
 *
 * @property tiles - Each cell's content, in its tile
 * @property wireframe - Each cell an outline at its tile's size, its content
 *   not drawn, and with no cells the blank page — the page library's
 *   thumbnails, framed by their host
 */
export const SnapGridVariantType = VariantType({
    tiles: NullType,
    wireframe: NullType,
});

/** Type representing a SnapGrid's variant. */
export type SnapGridVariantType = typeof SnapGridVariantType;

/** Literal shorthand for {@link SnapGridVariantType}. */
export type SnapGridVariantLiteral = "tiles" | "wireframe";

/**
 * A change a host asks the editing canvas to make to one tile or group (#996,
 * #1672, #1962) — an inspector's edit — or an entry to add below a tile
 * (#1673). The canvas takes it as ONE gesture of its session, by the rules its
 * own handles and drags keep, and writes the `ui` state's `request` back to
 * `none`.
 *
 * @property key - The tile's or the group's key
 * @property change - What to change: its `width` or its `height`, set to the
 *   size given — a share as setting one does, the other shares of its group
 *   scaled so their total stands, into empty room the total growing to 100 at
 *   most and no share under 5; a fixed size to whole grid cells, 4000 px at
 *   most; a size of another kind than its own takes that kind at the amount
 *   given; its `widthAs` or its `heightAs`, the kind of its size changed and
 *   the size kept — to `fixed` the px it measures, to `share` the share it
 *   measures, to `content` its content's — or, to `fill`, the room left
 *   taken; a group's `direction`, turned across
 *   or down; a group's shares made `equal`; a `field` of its entry, by name,
 *   its value encoded at the field's type — what it shows, edited (#1672):
 *   never a field `edit` names, which is its identity, its place or its size;
 *   a `duplicate`: a copy of a tile's entry under a fresh key, to its right,
 *   and selected (#1672); or an `add`: an entry the host built, encoded at the
 *   entries' type, placed below the tile and selected — its identity a fresh
 *   key made from the one it holds, and its group, both the canvas's to set
 *   (#1673). A change that leaves every entry as it was writes nothing
 */
export const SnapGridRequestType = StructType({
    key: StringType,
    change: VariantType({
        width: SnapGridSizeType,
        height: SnapGridSizeType,
        widthAs: SnapGridSizeKindType,
        heightAs: SnapGridSizeKindType,
        direction: SnapGridDirectionType,
        equal: NullType,
        field: StructType({ name: StringType, value: BlobType }),
        duplicate: NullType,
        add: BlobType,
    }),
});

/** Type representing a change asked of the editing canvas. */
export type SnapGridRequestType = typeof SnapGridRequestType;

/**
 * The SnapGrid's interaction state, as a host holds it — the value behind a
 * bound `ui` ({@link SnapGridUiBindType}, #990). Bound, the SnapGrid draws the
 * selection it holds and writes the user's back, so a host selects a tile
 * from outside (an inspector, a list beside the canvas) and reads the one the
 * user chose. A `request` asks the editing canvas for a change (#996), as the
 * Plan's `focus` asks it for a row.
 *
 * @property selected - The selected tile's key (`none` ⇒ nothing selected)
 * @property request - A change asked of the editing canvas ({@link SnapGridRequestType}), taken as one gesture and written back `none`
 */
export const SnapGridUiStateType = StructType({
    selected: OptionType(StringType),
    request: OptionType(SnapGridRequestType),
});

/** Type representing a SnapGrid's interaction state. */
export type SnapGridUiStateType = typeof SnapGridUiStateType;

/**
 * A bound {@link SnapGridUiStateType} — exactly `State.bind`'s handle at it, so
 * `State.bind([SnapGrid.Types.UiState], key, SnapGrid.uiState())` passes straight
 * through as a SnapGrid's `ui`.
 *
 * @remarks
 * Field order is `read` / `write` / `has`: East struct subtyping is exact, so
 * declaring the shape here means a change to `State.bind`'s fails this file's
 * build rather than a canvas's.
 *
 * @property read - The current state
 * @property write - Replace it
 * @property has - Whether the key is set
 */
export const SnapGridUiBindType = StructType({
    read:  FunctionType([], SnapGridUiStateType),
    write: FunctionType([SnapGridUiStateType], NullType),
    has:   FunctionType([], BooleanType),
});

/** Type representing a bound SnapGrid interaction state. */
export type SnapGridUiBindType = typeof SnapGridUiBindType;

/**
 * The design width and the zoom the editing canvas draws at, as a host holds
 * them — the value behind a bound `view` ({@link SnapGridViewBindType}, #995).
 * Bound, the canvas draws at them and writes the user's choices back — a
 * width preset, a zoom step — so a preview beside it shows the page at the
 * width the builder chose.
 *
 * @property width - The design width, a CSS length; `none` ⇒ the SnapGrid's `width`
 * @property zoom - The scale it draws at; `none` ⇒ the SnapGrid's `zoom`, else actual size
 */
export const SnapGridViewStateType = StructType({
    width: OptionType(StringType),
    zoom: OptionType(FloatType),
});

/** Type representing the editing canvas's design width and zoom. */
export type SnapGridViewStateType = typeof SnapGridViewStateType;

/**
 * A bound {@link SnapGridViewStateType} — exactly `State.bind`'s handle at it,
 * so `State.bind([SnapGrid.Types.ViewState], key, SnapGrid.viewState())`
 * passes straight through as a SnapGrid's `view`.
 *
 * @property read - The current state
 * @property write - Replace it
 * @property has - Whether the key is set
 */
export const SnapGridViewBindType = StructType({
    read:  FunctionType([], SnapGridViewStateType),
    write: FunctionType([SnapGridViewStateType], NullType),
    has:   FunctionType([], BooleanType),
});

/** Type representing a bound view state. */
export type SnapGridViewBindType = typeof SnapGridViewBindType;

/**
 * An Apply a host asks of the editing canvas, and the canvas's answer (#998) —
 * the value behind a bound `apply` ({@link SnapGridApplyBindType}). A host
 * writes `asked` with an id of its own — a publish that must not leave drafts
 * behind; the canvas applies its drafts as its own Apply does, and answers
 * under the same id: `applied` once the source confirms them, or at once when
 * it has none; `refused` when they cannot land, with why.
 *
 * @property idle - Nothing asked
 * @property asked - An Apply asked — its id
 * @property applied - The drafts landed, or there were none — the id asked
 * @property refused - They cannot land — the id asked, and why, in the canvas's words
 */
export const SnapGridApplyStateType = VariantType({
    idle: NullType,
    asked: StringType,
    applied: StringType,
    refused: StructType({ id: StringType, reason: StringType }),
});

/** Type representing an Apply asked of the editing canvas, and its answer. */
export type SnapGridApplyStateType = typeof SnapGridApplyStateType;

/**
 * A bound {@link SnapGridApplyStateType} — exactly `State.bind`'s handle at it,
 * so `State.bind([SnapGrid.Types.ApplyState], key, variant("idle", null))`
 * passes straight through as a SnapGrid's `apply`.
 *
 * @property read - The current state
 * @property write - Replace it
 * @property has - Whether the key is set
 */
export const SnapGridApplyBindType = StructType({
    read:  FunctionType([], SnapGridApplyStateType),
    write: FunctionType([SnapGridApplyStateType], NullType),
    has:   FunctionType([], BooleanType),
});

/** Type representing a bound Apply request. */
export type SnapGridApplyBindType = typeof SnapGridApplyBindType;

/**
 * A design width the editing canvas's toolbar offers (#995) — a device the
 * page is laid out for, such as Desktop or Tablet.
 *
 * @property label - Its name in the toolbar
 * @property icon - A Font Awesome solid icon name, beside the name
 * @property width - The design width, a CSS length (`"1440px"`)
 */
export const SnapGridWidthType = StructType({
    label: StringType,
    icon: OptionType(StringType),
    width: StringType,
});

/** Type representing one of the editing canvas's design widths. */
export type SnapGridWidthType = typeof SnapGridWidthType;

/**
 * The chrome the editing canvas draws around itself (#995).
 *
 * @property card - Its own bordered, rounded frame (the default)
 * @property shell - No frame: the canvas sits inside a host's
 */
export const SnapGridSurfaceType = VariantType({
    card: NullType,
    shell: NullType,
});

/** Type representing the editing canvas's chrome. */
export type SnapGridSurfaceType = typeof SnapGridSurfaceType;

/** Literal shorthand for {@link SnapGridSurfaceType}. */
export type SnapGridSurfaceLiteral = "card" | "shell";

/**
 * Where a dropped card lands (#990, #1962) — what `edit.create` builds the new
 * entry at.
 *
 * @remarks
 * A drop lands beside a tile, a group or the page, on one side. Where the
 * group beside it runs that way, the new tile is a sibling in it; where it
 * does not, the canvas makes a group of that direction in the target's place
 * (`edit.group` builds its entry), and the tile lands in it. The sizes are the
 * ones the drop gives it: beside a share, half of it; at the page's edge, a
 * new group's 25; among shares otherwise, an equal share; across its group,
 * a full share.
 *
 * The canvas writes `key` and `parent` into the fields `edit.key` and
 * `edit.parent` name, and keeps the `width` and `height` the entry `create`
 * returns: return `at.width` and `at.height` for the drop's, or a size of the
 * author's own — a KPI's `content` height in a `down` group, a list's fixed
 * width at the page's left or right edge.
 *
 * One height it does not keep (#1967): a `fill` in a `down` group whose other
 * heights are all in px or by content, where they leave it no more room than
 * its least height — a card dropped under a page that is full, or on a page
 * whose host gives it no height. The canvas writes that height as 240 px, or
 * the tile's least height where that is more, so the card comes in as tall
 * as a tile and gives way with its neighbours. A canvas too narrow for rows
 * and columns, which lays its page out as one column, has no such room to
 * judge by, and keeps the height as returned.
 *
 * @property key - A fresh key for the new entry, unique among the entries' identities
 * @property parent - The key of the group it lands in — an existing group's, or one the drop makes; `none`, the page itself
 * @property direction - The direction of the group it lands in: its `width` is along an `across` group, its `height` along a `down` one
 * @property edge - Whether it lands beside the page: a strip the page's full height or width
 * @property width - The width the drop gives it
 * @property height - The height the drop gives it
 */
export const SnapGridPlaceType = StructType({
    key: StringType,
    parent: OptionType(StringType),
    direction: SnapGridDirectionType,
    edge: BooleanType,
    width: SnapGridSizeType,
    height: SnapGridSizeType,
});

/** Type representing where a dropped card lands. */
export type SnapGridPlaceType = typeof SnapGridPlaceType;

/**
 * A group the editing canvas makes or turns (#1962) — what `edit.group` builds
 * the group's entry from.
 *
 * @remarks
 * The canvas makes a group where a tile lands beside a node whose group does
 * not run that way, and turns one across or down when a host asks
 * (`direction`). The canvas writes `key`, `parent`, `width` and `height` into
 * the fields `edit` names, so the entry `edit.group` returns needs only to say
 * that it is a group, and of which direction.
 *
 * @property key - The group's key: a fresh one for a group made, its own for a group turned
 * @property parent - The key of the group it sits in; `none`, the page itself
 * @property direction - How it lays its children out
 * @property width - Its width
 * @property height - Its height
 */
export const SnapGridGroupPlaceType = StructType({
    key: StringType,
    parent: OptionType(StringType),
    direction: SnapGridDirectionType,
    width: SnapGridSizeType,
    height: SnapGridSizeType,
});

/** Type representing a group the editing canvas makes or turns. */
export type SnapGridGroupPlaceType = typeof SnapGridGroupPlaceType;

/**
 * The entry fields a gesture writes, as `edit` names them (#990, #1962).
 *
 * @internal
 * @property key - The String identity field
 * @property parent - The `Option<String>` field holding the key of the group an entry sits in
 * @property width - The `SnapGrid.Types.Size` field holding its width
 * @property height - The `SnapGrid.Types.Size` field holding its height
 */
export const SnapGridEditFieldsType = StructType({
    key:    StringType,
    parent: StringType,
    width:  StringType,
    height: StringType,
});

/**
 * A drafted entry the author's readiness check reads (#990).
 *
 * @internal
 * @property id - The entry's identity
 * @property entry - The drafted entry, encoded
 */
export const SnapGridReadyEntryType = StructType({ id: StringType, entry: BlobType });

/**
 * One node of the page, over its content's type — a tile or a group: its
 * identity, the group it sits in, its sizes, and what it shows (#1962).
 *
 * @remarks
 * A page is one tree of nodes. A group (`direction` is `some`) lays its
 * children out across or down; a tile shows its `content`. A node's children
 * are the cells whose `parent` names it, in their order in the SnapGrid's
 * `data`. A cell whose `parent` is `none`, names no cell, names itself or
 * names a tile is a root: one root is the page, and several are laid out one
 * under another, in their order, as the children of a column that fills the
 * page's room — so a flat list of cells with no parent is a column.
 *
 * @typeParam C - The content's type
 * @param content - The content's type — the recursion node in the inline arm, `UIComponentType` in `SnapGrid.Types.Cell`
 * @returns The cell struct
 *
 * @property key - The cell's identity
 * @property parent - The key of the group it sits in; `none`, the page itself
 * @property width - Its width ({@link SnapGridSizeType})
 * @property height - Its height ({@link SnapGridSizeType})
 * @property direction - `some` for a group — how it lays its children out; `none` for a tile
 * @property minWidth - The visible tile's least width in px: nothing lays it out narrower, a drag included; `none`, one grid cell
 * @property minHeight - The visible tile's least height in px: nothing lays it out shorter, a drag included; `none`, one grid cell
 * @property frame - Drawn in a tile frame, or bare
 * @property label - Its name — the drag ghost's, the announcements' and the history's; `none` names it by its key
 * @property icon - A Font Awesome solid icon name, which the editing canvas's selection bar shows beside its name
 * @property meta - A line the selection bar shows after its name — what it is, what it reads
 * @property content - What a tile shows; `none` for a group
 */
export function SnapGridCellOf<const C>(content: C) {
    return StructType({
        key:       StringType,
        parent:    OptionType(StringType),
        width:     SnapGridSizeType,
        height:    SnapGridSizeType,
        direction: OptionType(SnapGridDirectionType),
        minWidth:  OptionType(IntegerType),
        minHeight: OptionType(IntegerType),
        frame:     BooleanType,
        label:     OptionType(StringType),
        icon:      OptionType(StringType),
        meta:      OptionType(StringType),
        content:   OptionType(content),
    });
}

/**
 * The host's items in the editing canvas's toolbar (#995), over their content
 * type: the `start` items lead the row, the `end` items close it.
 *
 * @typeParam C - The items' type
 * @param content - The items' type — the recursion node in the inline arm, `UIComponentType` in `SnapGrid.Types.Root`
 * @returns The toolbar struct
 *
 * @property start - Before the canvas's own items, at the row's start
 * @property end - After the canvas's own items, at the row's end
 */
export function SnapGridToolbarOf<const C>(content: C) {
    return StructType({
        start: ArrayType(content),
        end:   ArrayType(content),
    });
}

/**
 * The panes beside the editing canvas, under its toolbar (#995), over their
 * content type — a palette, an inspector.
 *
 * @typeParam C - The panes' type
 * @param content - The panes' type — the recursion node in the inline arm, `UIComponentType` in `SnapGrid.Types.Root`
 * @returns The panes struct
 *
 * @property start - The pane before the canvas
 * @property end - The pane after it
 */
export function SnapGridPanesOf<const C>(content: C) {
    return StructType({
        start: OptionType(content),
        end:   OptionType(content),
    });
}

/**
 * A SnapGrid's editing declaration, on the wire (#990), over its cells' content
 * type — the shared session's fields ({@link EditingSessionFields}) and the
 * canvas's own. Entries cross as bytes at the exact type the wire names, so
 * the arm stays a closed type whatever the SnapGrid's rows are.
 *
 * @internal
 * @typeParam C - The cells' content type
 * @param content - The cells' content type
 * @returns The editing struct
 *
 * @property fields - The entry fields a gesture writes ({@link SnapGridEditFieldsType})
 * @property derive - The cells of a whole drafted collection, encoded — what the canvas draws a draft as, exactly as Apply leaves it
 * @property create - A dropped card's new entry, encoded — the author's `edit.create`; `none` takes no card
 * @property group - A group's entry, encoded, from where it sits and its sizes — the author's `edit.group` (#1962); the canvas calls it to make a group and to turn one; `none` nests nothing
 * @property ready - The author's readiness check over drafted entries, one result each, in order
 * @property onDrafted - The author's `editing.onDrafted`, over the drafted rows' bytes — hears the rows the canvas draws (#996)
 */
export function SnapGridEditingOf<const C>(content: C) {
    return StructType({
        ...EditingSessionFields,
        fields: SnapGridEditFieldsType,
        derive: FunctionType([BlobType], ArrayType(SnapGridCellOf(content))),
        create: OptionType(FunctionType([LibraryRefType, SnapGridPlaceType], BlobType)),
        group:  OptionType(FunctionType([SnapGridGroupPlaceType], BlobType)),
        ready:  OptionType(FunctionType([ArrayType(SnapGridReadyEntryType)], ArrayType(EditingReadinessType))),
        onDrafted: OptionType(FunctionType([BlobType], NullType)),
    });
}

/**
 * A SnapGrid's value, over its cells' content type.
 *
 * @typeParam C - The cells' content type
 * @param content - The cells' content type — the recursion node in the inline arm, `UIComponentType` in `SnapGrid.Types.Root`
 * @returns The root struct
 *
 * @property cells - Every cell, in the order `data` holds them
 * @property variant - Tiles (the default) or a wireframe
 * @property width - The design width, a CSS length
 * @property height - A pinned height, a CSS length; the grid scrolls within
 * @property maxHeight - A height cap, a CSS length; the grid scrolls past it
 * @property zoom - The scale the canvas draws at (`1.0` actual size)
 * @property guides - Draw the px grid behind the tiles
 * @property editing - The editing session (#990); `none` takes no gesture
 * @property ui - The bound selection ({@link SnapGridUiBindType}); `none` keeps it in the canvas
 * @property view - The bound design width and zoom ({@link SnapGridViewBindType}, #995); `none` keeps them in the canvas
 * @property apply - The bound Apply request ({@link SnapGridApplyBindType}, #998); `none` takes none
 * @property id - The drag surface's name in a drop's cell refs; `none` names one of its own
 * @property sources - The library ids whose cards land on the canvas
 * @property canDrop - The veto over a drop where the drag rests (the shared grammar)
 * @property widths - The design widths the editing canvas's toolbar offers (#995)
 * @property toolbar - The host's items in the editing canvas's toolbar (#995)
 * @property panes - The panes beside the editing canvas, under its toolbar (#995)
 * @property surface - The editing canvas's frame, or none (#995); `none` draws the frame
 */
export function SnapGridRootOf<const C>(content: C) {
    return StructType({
        cells:     ArrayType(SnapGridCellOf(content)),
        variant:   OptionType(SnapGridVariantType),
        width:     OptionType(StringType),
        height:    OptionType(StringType),
        maxHeight: OptionType(StringType),
        zoom:      OptionType(FloatType),
        guides:    BooleanType,
        editing:   OptionType(SnapGridEditingOf(content)),
        ui:        OptionType(SnapGridUiBindType),
        view:      OptionType(SnapGridViewBindType),
        apply:     OptionType(SnapGridApplyBindType),
        id:        OptionType(StringType),
        sources:   ArrayType(StringType),
        canDrop:   OptionType(FunctionType([DragEventType], BooleanType)),
        widths:    ArrayType(SnapGridWidthType),
        toolbar:   SnapGridToolbarOf(content),
        panes:     SnapGridPanesOf(content),
        surface:   OptionType(SnapGridSurfaceType),
    });
}
