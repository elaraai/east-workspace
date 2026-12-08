/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Plan's UIComponent-coupled IR — since the data-interface redesign only
 * the ROOT touches `UIComponentType`; the whole row
 * vocabulary (elements, kinds, rows) is pure data in `./types.ts`. The root
 * is the canvas `<Plan>` carries in its payload (`./plan.ts`, #1191).
 *
 * @packageDocumentation
 */

import {
    ArrayType,
    BlobType,
    BooleanType,
    DictType,
    EastTypeType,
    FunctionType,
    IntegerType,
    NullType,
    OptionType,
    StringType,
    StructType,
} from "@elaraai/east";
import { PickBindType, UIComponentType } from "@elaraai/east-ui";
import { RecordSlicesChromeType } from "@elaraai/east-ui/internal";
import {
    PlanAxisType,
    PlanBlocksType,
    PlanGrainType,
    PlanLinkType,
    PlanRowsType,
    PlanElementRefType,
    PlanRowIdType,
    PlanGroupToggleEventType,
    PlanFooterItemType,
    PlanStyleType,
    PlanUiBindType,
    PlanEditingType,
} from "./types.js";
import { PlanNestedType } from "./nested-read.js";
import { PlanTreeSeamType } from "./tree-read.js";
import { PlanCanDropType } from "./candidate.js";

// ============================================================================
// Resolved types — the UIComponent-coupled shapes at `UIComponentType`
// ============================================================================

/**
 * The Plan root IR — the whole canvas.
 *
 * @remarks
 * Window and resolution deliberately have **no callbacks**: they are writes to
 * the ranges and resolutions of the slice's sources (#1344) — hosts observe
 * the slice. Row
 * order is data (no sort callback), and element detail lives in the root
 * RESOLVERS: `popover` / `hover` over {@link PlanElementRefType} (a `none`
 * result opens nothing) and `expandRender` over the row ref (the R2
 * developer render for rows declaring `expand`, over the row's id) — one stored function per
 * surface instead of UI embedded per element. A click on any element reports
 * to ONE callback over the same ref (`onElementClick`, #824), and the
 * interaction state a host wants to hold — selection, collapse, charts, a row
 * to bring into view — rides a bound `ui` state.
 */
export const PlanRootType = StructType({
    rows: PlanRowsType,
    // The rows the slice's `rows` source narrows, every one (#1541): the record's
    // own entries, read through the binding the narrowing narrows and made by the
    // same series — what a pane names a resource the narrowing leaves out by, its
    // row read by its key. None where the rows are no narrowing: their own key
    // search finds every one of them.
    unnarrowed: OptionType(PlanRowsType),
    // The type of the keys `data` holds its entries by (east-workspace#1696): the canvas holds a row's key as its text,
    // and Search Records over the rows reads a key typed into it, and orders the keys it finds, at this type. None
    // where the canvas has no `data`: a Plan of event kinds or `rows` alone.
    rowsKeyType: OptionType(EastTypeType),
    // The type of each entry of `data`, and how one entry becomes its canvas rows (#1815): what the inspector names
    // a group and its nested resources by when that entry is not loaded on the canvas (read by key through
    // `recordSliceRows`). None where the canvas has no `data`.
    rowsEntryType: OptionType(EastTypeType),
    rowsOfEntry: OptionType(FunctionType([StringType, BlobType], PlanBlocksType)),
    // How many of the rows' entries a paged canvas reads, and makes rows for, at a time (#1714): its windows are
    // `w × windowEntries`, and an edit reads its entry back from the very window the canvas read. `PLAN_PAGE_SIZE`
    // unless the Plan's `paging.entries` says otherwise.
    windowEntries: IntegerType,
    // The link graph (R1) — run-edge to run-edge quantity links; the
    // links-focus control gathers a row's transitive family over it.
    links: ArrayType(PlanLinkType),
    axis: PlanAxisType,
    grain: OptionType(PlanGrainType),
    // The generalized element resolvers (Plan Data Interface.md §3.3) —
    // invoked lazily at interaction time; naming per the Schematic /
    // Flowchart `*Hover` resolver convention (never `on*` — that prefix is
    // the action callbacks below).
    popover: OptionType(FunctionType([PlanElementRefType], OptionType(UIComponentType))),
    hover: OptionType(FunctionType([PlanElementRefType], OptionType(UIComponentType))),
    expandRender: OptionType(FunctionType([PlanRowIdType], UIComponentType)),
    // The GUTTER half of R2. An expanded row's gutter cell grows with the row
    // (one tall cell, top-aligned), and the space that opens up is the
    // author's — identity that only earns its place when the row has the
    // canvas. Same shape as `expandRender`, over the same row id.
    expandGutter: OptionType(FunctionType([PlanRowIdType], UIComponentType)),
    // The editing session (#880) — every dropped card and every moved or
    // resized element (#825) is a draft, saved as one checked batch.
    editing: OptionType(PlanEditingType),
    pick: OptionType(PickBindType),
    // Each series' title, by its key: what the canvas names a level of its rows by — the title of the one series the
    // rows at a depth belong to — whether or not its library lists the Series tab. The tab's own lines'
    // (`planSeriesTitles`): every series of the tree where the list is written in place, each of its series whole where
    // it is known only as it runs. Empty where the canvas has no `series`.
    seriesTitles: DictType(StringType, StringType),
    // The narrowing (#1344): the chrome of the Plan's one `Slice.bindRecords`,
    // one rail. Its `rows` source pages the canvas's rows; every source holding
    // a `range` holds the window with the others.
    slice: OptionType(RecordSlicesChromeType),
    // Paged rows beside their nested series index (#1438): what the reader reads
    // of it a cell at a time, and the window its rows are drawn from with what it
    // read; none for rows read whole or listing no nested index.
    nested: OptionType(PlanNestedType),
    // Parent-keyed flat-node deep tree (`Plan.series.tree`): per-parent lazy
    // lanes over a paged record; none for inline or nested-entry Plans.
    tree: OptionType(PlanTreeSeamType),
    footer: ArrayType(PlanFooterItemType),
    // DnD target role — the shared grammar (contracts/drag.ts); no id, no
    // library card lands (#824 — it used to be `""`), though the canvas's own
    // elements still move (#825). A drop or a move is a gesture of the editing
    // session (#880); `canDrop` vets it first — the Plan's one veto (#1541, U7),
    // over what any drop would do, an event kind's or a data series', its
    // message said on the ghost.
    id: OptionType(StringType),
    sources: ArrayType(StringType),
    canDrop: OptionType(PlanCanDropType),
    // Selection + the one element click (#824).
    onSelect: OptionType(FunctionType([PlanRowIdType], NullType)),
    onElementClick: OptionType(FunctionType([PlanElementRefType], NullType)),
    onGroupToggle: OptionType(FunctionType([PlanGroupToggleEventType], NullType)),
    onGrainChange: OptionType(FunctionType([PlanGrainType], NullType)),
    // The interaction state a host holds — a bound `State.bind` handle (#824).
    ui: OptionType(PlanUiBindType),
    style: OptionType(PlanStyleType),
    // The right axis's rail (#1750): a column after every row's plot, where a chart row that declares a right axis reads
    // its numbers — so the plot is one width on every row. Off, a right axis reads them inside its plot's right edge.
    rightAxis: BooleanType,
});
/** Type alias for {@link PlanRootType}. */
export type PlanRootType = typeof PlanRootType;
