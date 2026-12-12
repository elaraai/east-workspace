/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import assert from "node:assert/strict";
import {
    ArrayType, BooleanType, DictType, East, FloatType, FunctionType, IntegerType, NullType, OptionType, StringType, StructType, VariantType,
    isTypeEqual, none, some, variant,
    type ExprType,
} from "@elaraai/east";
import { describeEast, Assert, TestImpl } from "@elaraai/east-node-std";
import { Editing, EditingSaveTypeFor, EditingToDraftResultTypeFor, SnapGrid, Paged, Text, UIComponentType } from "@elaraai/east-ui/internal";
import * as ex from "./snap-grid.examples.js";

const Tile = StructType({ id: StringType, width: SnapGrid.Types.Size, height: SnapGrid.Types.Size });
/** A page's rows as an editing canvas takes them — an Array, each with its identity, the group it sits in and its sizes. */
const Row = StructType({
    id: StringType, parent: OptionType(StringType), width: SnapGrid.Types.Size, height: SnapGrid.Types.Size,
    direction: OptionType(SnapGrid.Types.Direction), name: StringType,
});
const Rows = ArrayType(Row);
const Handle = StructType({ read: FunctionType([], Rows), write: FunctionType([Rows], NullType) });

// A paged source of tiles, built by hand to the row-source contract — paged
// data is bound (`Data.bindPaged`), so no package produces one.
const Tiles = ArrayType(Tile);
const TILES = [{ id: "a", width: variant("share", 100.0), height: variant("content", null) }];
const TILES_PAGE = East.function([IntegerType, IntegerType], OptionType(Tiles), ($, offset, limit) => {
    const all = $.const(TILES, Tiles);
    const n = $.let(all.size());
    const start = $.let(offset.less(n).ifElse(() => offset, () => n));
    const end = $.let(start.add(limit).less(n).ifElse(() => start.add(limit), () => n));
    return some(all.slice(start, end));
});
const TILES_TOTAL = East.function([], OptionType(IntegerType), ($) => {
    const all = $.const(TILES, Tiles);
    return some(all.size());
});
const TILES_SOURCE = { id: "tiles", page: TILES_PAGE, total: TILES_TOTAL, seek: none };

describeEast("SnapGrid", (test) => {
    Assert.examples(test, {
        snapGridPage: ex.snapGridPage,
        snapGridWireframe: ex.snapGridWireframe,
        snapGridEditor: ex.snapGridEditor,
        snapGridNested: ex.snapGridNested,
    });

    test("the arm is SnapGrid.Types.Root, its cells spelled with the recursion node", _ => {
        const arm = (UIComponentType.node.cases as unknown as Record<string, StructType>)["SnapGrid"]!;
        assert.ok(isTypeEqual(arm, SnapGrid.Types.Root), "the inline SnapGrid arm and SnapGrid.Types.Root are one East type");
    });

    test("a size is a share, fixed px, its content's or a fill; a group runs across or down; a size's kind has no amount", _ => {
        assert.ok(isTypeEqual(SnapGrid.Types.Size, VariantType({ share: FloatType, fixed: IntegerType, content: NullType, fill: NullType })));
        assert.ok(isTypeEqual(SnapGrid.Types.Direction, VariantType({ across: NullType, down: NullType })));
        assert.ok(isTypeEqual(SnapGrid.Types.SizeKind, VariantType({ share: NullType, fixed: NullType, content: NullType, fill: NullType })));
    });

    test("a tile and a group take a fill — the room left — as a width or a height", $ => {
        const tile = $.let(SnapGrid.cell({ key: "table", width: variant("fill", null), height: variant("fill", null), content: Text.Root("Table") }));
        $(Assert.equal(tile.width, variant("fill", null)));
        $(Assert.equal(tile.height, variant("fill", null)));
        const column = $.let(SnapGrid.group({ key: "detail", direction: "down", width: variant("fill", null) }));
        $(Assert.equal(column.width, variant("fill", null)));
        $(Assert.equal(column.height, variant("share", 100.0)));
    });

    test("maps every row to its cell, in the order data holds them, with the defaults filled in", $ => {
        const tiles = $.const([
            { id: "a", width: variant("fixed", 320n), height: variant("share", 40.0) },
            { id: "b", width: variant("share", 100.0), height: variant("content", null) },
        ], ArrayType(Tile));
        const grid = $.let(SnapGrid.Root(tiles, {
            cell: t => SnapGrid.cell({ key: t.id, width: t.width, height: t.height, content: Text.Root(t.id) }),
            width: "1440px",
        }));
        const value = $.let(grid.unwrap().unwrap("SnapGrid"));
        $(Assert.equal(value.cells.size(), 2n));
        $(Assert.equal(value.cells.get(0n).key, "a"));
        $(Assert.equal(value.cells.get(0n).width, variant("fixed", 320n)));
        $(Assert.equal(value.cells.get(0n).height, variant("share", 40.0)));
        $(Assert.equal(value.cells.get(1n).height, variant("content", null)));
        // A tile sits on the page itself unless it names a group, is no group, holds its content, is framed unless it
        // says otherwise, is named by its key, and is least a grid cell either way.
        $(Assert.equal(value.cells.get(1n).parent, none));
        $(Assert.equal(value.cells.get(1n).direction, none));
        $(Assert.equal(value.cells.get(1n).content.hasTag("some"), true));
        $(Assert.equal(value.cells.get(1n).frame, true));
        $(Assert.equal(value.cells.get(1n).label, none));
        $(Assert.equal(value.cells.get(1n).minWidth, none));
        $(Assert.equal(value.cells.get(1n).minHeight, none));
        $(Assert.equal(value.cells.get(1n).icon, none));
        $(Assert.equal(value.cells.get(1n).meta, none));
        $(Assert.equal(value.variant, none));
        $(Assert.equal(value.width, some("1440px")));
        // A view: no guides, no zoom, no editing, and no card lands.
        $(Assert.equal(value.guides, false));
        $(Assert.equal(value.zoom, none));
        $(Assert.equal(value.editing.hasTag("none"), true));
        $(Assert.equal(value.sources.size(), 0n));
        // Nor any of the editing canvas's chrome.
        $(Assert.equal(value.view, none));
        $(Assert.equal(value.apply, none));
        $(Assert.equal(value.widths.size(), 0n));
        $(Assert.equal(value.toolbar.start.size(), 0n));
        $(Assert.equal(value.toolbar.end.size(), 0n));
        $(Assert.equal(value.panes.start.hasTag("none"), true));
        $(Assert.equal(value.panes.end.hasTag("none"), true));
        $(Assert.equal(value.surface, none));
    });

    test("SnapGrid.cell takes the group a tile sits in and its least sizes, and fills an omitted size with a full share", $ => {
        const tile = $.let(SnapGrid.cell({ key: "list", parent: some("desk"), minWidth: some(160n), minHeight: some(120n), content: Text.Root("List") }));
        $(Assert.equal(tile.parent, some("desk")));
        $(Assert.equal(tile.width, variant("share", 100.0)));
        $(Assert.equal(tile.height, variant("share", 100.0)));
        $(Assert.equal(tile.minWidth, some(160n)));
        $(Assert.equal(tile.minHeight, some(120n)));
    });

    test("SnapGrid.group builds a group's cell: its direction, no content and no frame, an omitted size a full share", $ => {
        const row = $.let(SnapGrid.group({ key: "kpis", direction: "across", height: variant("content", null), label: some("KPIs") }));
        $(Assert.equal(row.key, "kpis"));
        $(Assert.equal(row.parent, none));
        $(Assert.equal(row.direction, some(variant("across", null))));
        $(Assert.equal(row.width, variant("share", 100.0)));
        $(Assert.equal(row.height, variant("content", null)));
        $(Assert.equal(row.content.hasTag("none"), true));
        $(Assert.equal(row.frame, false));
        $(Assert.equal(row.label, some("KPIs")));
        $(Assert.equal(row.minWidth, none));
        $(Assert.equal(row.minHeight, none));
        $(Assert.equal(row.icon, none));
        $(Assert.equal(row.meta, none));
        // The direction as a variant, and the group a group sits in.
        const column = $.let(SnapGrid.group({ key: "detail", parent: some("desk"), direction: variant("down", null), width: variant("share", 75.0) }));
        $(Assert.equal(column.direction, some(variant("down", null))));
        $(Assert.equal(column.parent, some("desk")));
        $(Assert.equal(column.width, variant("share", 75.0)));
    });

    test("a mapper makes a group or a tile of each row, the children naming their group", $ => {
        const rows = $.const([
            { id: "desk", parent: none, width: variant("share", 100.0), height: variant("share", 100.0), direction: some(variant("across", null)), name: "Desk" },
            { id: "list", parent: some("desk"), width: variant("fixed", 320n), height: variant("share", 100.0), direction: none, name: "List" },
            { id: "table", parent: some("desk"), width: variant("share", 100.0), height: variant("share", 100.0), direction: none, name: "Table" },
        ], Rows);
        const grid = $.let(SnapGrid.Root(rows, {
            cell: r => r.direction.match({
                some: (_$2, direction) => SnapGrid.group({ key: r.id, parent: r.parent, direction, width: r.width, height: r.height }),
                none: () => SnapGrid.cell({ key: r.id, parent: r.parent, width: r.width, height: r.height, content: Text.Root(r.name) }),
            }),
        }));
        const cells = $.let(grid.unwrap().unwrap("SnapGrid").cells);
        $(Assert.equal(cells.map((_$2, c) => c.key), ["desk", "list", "table"]));
        $(Assert.equal(cells.map((_$2, c) => c.parent), [none, some("desk"), some("desk")]));
        $(Assert.equal(cells.map((_$2, c) => c.content.hasTag("some")), [false, true, true]));
        $(Assert.equal(cells.get(1n).width, variant("fixed", 320n)));
    });

    test("a Dict's rows come in key order, and frame and the variant are taken as given", $ => {
        const tiles = $.const(new Map([
            ["b", { id: "b", width: variant("share", 50.0), height: variant("content", null) }],
            ["a", { id: "a", width: variant("share", 50.0), height: variant("content", null) }],
        ]), DictType(StringType, Tile));
        const grid = $.let(SnapGrid.Root(tiles, {
            cell: t => SnapGrid.cell({ key: t.id, width: t.width, frame: false, content: Text.Root(t.id) }),
            variant: "wireframe",
        }));
        const value = $.let(grid.unwrap().unwrap("SnapGrid"));
        $(Assert.equal(value.cells.map((_$, c) => c.key), ["a", "b"]));
        $(Assert.equal(value.cells.get(0n).frame, false));
        $(Assert.equal(value.variant.unwrap("some").getTag(), "wireframe"));
    });

    test("reads a bound handle's rows where it renders", $ => {
        const handle = $.const({
            read: East.function([], ArrayType(Tile), (_$) => [{ id: "a", width: variant("share", 100.0), height: variant("content", null) }]),
        }, StructType({ read: FunctionType([], ArrayType(Tile)) }));
        const grid = $.let(SnapGrid.Root(handle, {
            cell: t => SnapGrid.cell({ key: t.id, content: Text.Root(t.id) }),
        }));
        $(Assert.equal(grid.unwrap().unwrap("SnapGrid").cells.size(), 1n));
    });

    test("refuses a paged source — a page's tiles are held whole", _ => {
        assert.throws(() => East.function([], UIComponentType, $ => {
            const source = $.const(TILES_SOURCE, Paged.Types.Source(Tiles));
            return SnapGrid.Root(source as never, {
                cell: (t: ExprType<typeof Tile>) => SnapGrid.cell({ key: t.id, content: Text.Root(t.id) }),
            } as never);
        }), /SnapGrid: a page's tiles are held whole/);
    });

    test("an editing canvas hands the session its rows' identity field, the fields a gesture writes and its whole rows as the base", $ => {
        const rows = $.const([
            { id: "a", parent: none, width: variant("share", 50.0), height: variant("content", null), direction: none, name: "A" },
            { id: "b", parent: none, width: variant("share", 50.0), height: variant("fixed", 120n), direction: none, name: "B" },
        ], Rows);
        const handle = $.const({
            read: East.function([], Rows, (_$) => rows),
            write: East.function([Rows], NullType, (_$) => null),
        }, Handle);
        const grid = $.let(SnapGrid.Root(handle, {
            cell: r => SnapGrid.cell({ key: r.id, parent: r.parent, width: r.width, height: r.height, label: some(r.name), content: Text.Root(r.name) }),
            edit: { key: "id", parent: "parent", width: "width", height: "height" },
            editing: { onUpdate: handle.write },
            sources: ["palette"], guides: true, zoom: 0.5,
        }));
        const value = $.let(grid.unwrap().unwrap("SnapGrid"));
        const editing = $.let(value.editing.unwrap("some"));
        $(Assert.equal(editing.idField, some("id")));
        $(Assert.equal(editing.fields, { key: "id", parent: "parent", width: "width", height: "height" }));
        // No one hears the drawn rows.
        $(Assert.equal(editing.onDrafted.hasTag("none"), true));
        $(Assert.equal(editing.keyType.hasTag("none"), true));
        $(Assert.equal(editing.snapshot.unwrap("some").decodeBeast(Rows, "v2"), rows));
        // The inline adapter applies each batch; no card is taken without `create`, and nothing nests without `group`.
        $(Assert.equal(editing.onApply.hasTag("some"), true));
        $(Assert.equal(editing.create.hasTag("none"), true));
        $(Assert.equal(editing.group.hasTag("none"), true));
        $(Assert.equal(value.guides, true));
        $(Assert.equal(value.zoom, some(0.5)));
        $(Assert.equal(value.sources, ["palette"]));
    });

    test("an editing canvas draws a drafted collection's cells, builds a dropped card's row and a group's, and reads a row back by its identity", $ => {
        const rows = $.const([
            { id: "a", parent: none, width: variant("share", 50.0), height: variant("content", null), direction: none, name: "A" },
            { id: "b", parent: none, width: variant("share", 50.0), height: variant("fixed", 120n), direction: none, name: "B" },
        ], Rows);
        const handle = $.const({
            read: East.function([], Rows, (_$) => rows),
            write: East.function([Rows], NullType, (_$) => null),
        }, Handle);
        const grid = $.let(SnapGrid.Root(handle, {
            cell: r => SnapGrid.cell({ key: r.id, parent: r.parent, width: r.width, height: r.height, label: some(r.name), content: Text.Root(r.name) }),
            edit: {
                key: "id", parent: "parent", width: "width", height: "height",
                // A card at the drop's sizes, but a list beside the page 320 px wide.
                create: ($2, card, at) => {
                    const name = $2.let(card.key.upperCase());
                    const width = $2.let(at.width, SnapGrid.Types.Size);
                    $2.if(at.edge, ($3) => { $3.assign(width, variant("fixed", 320n)); });
                    return { id: at.key, parent: at.parent, width, height: at.height, direction: none, name };
                },
                group: ($2, at) => {
                    const direction = $2.let(some(at.direction), OptionType(SnapGrid.Types.Direction));
                    return { id: at.key, parent: at.parent, width: at.width, height: at.height, direction, name: "Group" };
                },
            },
            editing: { onUpdate: handle.write },
        }));
        const editing = $.let(grid.unwrap().unwrap("SnapGrid").editing.unwrap("some"));
        // The cells of a drafted collection, in its order — what the canvas draws a draft as.
        const drafted = $.const([
            { id: "b", parent: none, width: variant("share", 50.0), height: variant("fixed", 120n), direction: none, name: "B" },
            { id: "a", parent: some("row-1"), width: variant("share", 50.0), height: variant("content", null), direction: none, name: "A" },
        ], Rows);
        const cells = $.let(editing.derive(East.Blob.encodeBeast(drafted, "v2")));
        $(Assert.equal(cells.map((_$2, c) => c.key), ["b", "a"]));
        $(Assert.equal(cells.get(1n).parent, some("row-1")));
        $(Assert.equal(cells.get(0n).label, some("B")));
        // A dropped card's row, at the fresh key, the group it lands in and the drop's sizes.
        const create = $.let(editing.create.unwrap("some"));
        const among = $.let(create({ library: "palette", key: "trend" }, {
            key: "trend-1", parent: some("row-1"), direction: variant("across", null), edge: false,
            width: variant("share", 25.0), height: variant("share", 100.0),
        }));
        $(Assert.equal(among.decodeBeast(Row, "v2"), {
            id: "trend-1", parent: some("row-1"), width: variant("share", 25.0), height: variant("share", 100.0), direction: none, name: "TREND",
        }));
        const beside = $.let(create({ library: "palette", key: "list" }, {
            key: "list-1", parent: some("page-1"), direction: variant("across", null), edge: true,
            width: variant("share", 25.0), height: variant("share", 100.0),
        }));
        $(Assert.equal(beside.decodeBeast(Row, "v2").width, variant("fixed", 320n)));
        // A group's row, where it sits and how it is sized.
        const group = $.let(editing.group.unwrap("some"));
        const made = $.let(group({ key: "row-2", parent: none, direction: variant("down", null), width: variant("share", 100.0), height: variant("content", null) }));
        $(Assert.equal(made.decodeBeast(Row, "v2"), {
            id: "row-2", parent: none, width: variant("share", 100.0), height: variant("content", null), direction: some(variant("down", null)), name: "Group",
        }));
        // A row read back by its identity; an unknown one reads nothing.
        $(Assert.equal(editing.readEntry("b", 0n).unwrap("some").decodeBeast(Row, "v2").name, "B"));
        $(Assert.equal(editing.readEntry("z", 0n).hasTag("none"), true));
    });

    test("an editing canvas handed a Save that carries its draft form commits through its apply, and hands its tiles to nothing as a draft (#1620)", $ => {
        const rows = $.const([{ id: "a", parent: none, width: variant("share", 100.0), height: variant("content", null), direction: none, name: "A" }], Rows);
        const Batch = Editing.Types.ChangeSet(Row);
        // A source's Save with its draft form, as e3-ui's Record.onApply answers a record's: a copy, bound in a block.
        const save = $.const({
            apply: East.asyncFunction([Batch], Editing.Types.ApplyResult, (_$2, batch) => variant("applied", { revision: some(batch.requestId) })),
            toDraft: East.function([Batch], EditingToDraftResultTypeFor(StringType), (_$2, batch) => variant("draft", batch.label)),
        }, EditingSaveTypeFor(Batch, StringType));
        const grid = $.let(SnapGrid.Root(rows, {
            cell: r => SnapGrid.cell({ key: r.id, width: r.width, height: r.height, content: Text.Root(r.name) }),
            edit: { key: "id", parent: "parent", width: "width", height: "height" },
            editing: { onApply: save },
        }));
        const editing = $.let(grid.unwrap().unwrap("SnapGrid").editing.unwrap("some"));
        // The Save is the struct's apply, awaited; a page's tiles are handed to nothing as a draft.
        $(Assert.equal(editing.onApply.unwrap("some").getTag(), "async"));
        $(Assert.equal(editing.toDraft.hasTag("none"), true));
        $(Assert.equal(editing.snapshot.unwrap("some").decodeBeast(Rows, "v2"), rows));
    });

    test("SnapGrid.uiState seeds a bound selection, and carries a size asked of the editing canvas (#996, #1962)", $ => {
        $(Assert.equal(SnapGrid.uiState(), { selected: none, request: none }));
        $(Assert.equal(SnapGrid.uiState({ selected: "a" }), { selected: some("a"), request: none }));
        $(Assert.equal(
            SnapGrid.uiState({ selected: "a", request: { key: "a", change: variant("width", variant("fixed", 320n)) } }),
            { selected: some("a"), request: some({ key: "a", change: variant("width", variant("fixed", 320n)) }) },
        ));
        $(Assert.equal(
            SnapGrid.uiState({ request: { key: "a", change: variant("height", variant("share", 40.0)) } }).request.unwrap("some").change,
            variant("height", variant("share", 40.0)),
        ));
    });

    test("SnapGrid.uiState carries a size's kind changed, a group turned and a group's shares made equal (#1962)", $ => {
        $(Assert.equal(
            SnapGrid.uiState({ request: { key: "a", change: variant("widthAs", variant("share", null)) } }).request.unwrap("some").change,
            variant("widthAs", variant("share", null)),
        ));
        $(Assert.equal(
            SnapGrid.uiState({ request: { key: "a", change: variant("heightAs", variant("content", null)) } }).request.unwrap("some").change,
            variant("heightAs", variant("content", null)),
        ));
        // A fill, the room left, is a kind as the others are, and a size a pane asks for.
        $(Assert.equal(
            SnapGrid.uiState({ request: { key: "a", change: variant("widthAs", variant("fill", null)) } }).request.unwrap("some").change,
            variant("widthAs", variant("fill", null)),
        ));
        $(Assert.equal(
            SnapGrid.uiState({ request: { key: "a", change: variant("height", variant("fill", null)) } }).request.unwrap("some").change,
            variant("height", variant("fill", null)),
        ));
        $(Assert.equal(
            SnapGrid.uiState({ request: { key: "row", change: variant("direction", variant("down", null)) } }).request.unwrap("some").change,
            variant("direction", variant("down", null)),
        ));
        $(Assert.equal(
            SnapGrid.uiState({ request: { key: "row", change: variant("equal", null) } }).request.unwrap("some"),
            { key: "row", change: variant("equal", null) },
        ));
    });

    test("SnapGrid.uiState carries what a tile shows — a field of its row, at that field's type — and a copy of it (#1672)", $ => {
        const name = $.const("Revenue by week");
        const bytes = $.let(East.Blob.encodeBeast(name, "v2"));
        const asked = $.let(SnapGrid.uiState({ request: { key: "a", change: variant("field", { name: "name", value: bytes }) } }));
        $(Assert.equal(asked.request.unwrap("some").change.unwrap("field").name, "name"));
        $(Assert.equal(asked.request.unwrap("some").change.unwrap("field").value.decodeBeast(StringType, "v2"), "Revenue by week"));
        $(Assert.equal(
            SnapGrid.uiState({ selected: "a", request: { key: "a", change: variant("duplicate", null) } }),
            { selected: some("a"), request: some({ key: "a", change: variant("duplicate", null) }) },
        ));
    });

    test("SnapGrid.uiState carries an entry to add below a tile — the entry a host built, at the rows' type (#1673)", $ => {
        const built = $.const({ id: "linked", parent: none, width: variant("share", 100.0), height: variant("content", null), direction: none, name: "Linked chart" }, Row);
        const bytes = $.let(East.Blob.encodeBeast(built, "v2"));
        const asked = $.let(SnapGrid.uiState({ selected: "a", request: { key: "a", change: variant("add", bytes) } }));
        $(Assert.equal(asked.request.unwrap("some").key, "a"));
        // The canvas reads the entry back at its rows' type: its key and its group are then the canvas's to set.
        $(Assert.equal(asked.request.unwrap("some").change.unwrap("add").decodeBeast(Row, "v2"), built));
    });

    test("an editing canvas hears the rows it draws through onDrafted (#996)", $ => {
        const rows = $.const([
            { id: "a", parent: none, width: variant("share", 50.0), height: variant("content", null), direction: none, name: "A" },
            { id: "b", parent: none, width: variant("share", 50.0), height: variant("share", 100.0), direction: none, name: "B" },
        ], Rows);
        const handle = $.const({
            read: East.function([], Rows, (_$) => rows),
            write: East.function([Rows], NullType, (_$) => null),
        }, Handle);
        // The author hears the rows whole and in the canvas's order.
        const heard = $.const(East.function([Rows], NullType, ($2, drawn) => {
            $2(Assert.equal(drawn.map((_$3, r) => r.id), ["b", "a"]));
            $2(Assert.equal(drawn.get(1n).width, variant("fixed", 320n)));
        }));
        const grid = $.let(SnapGrid.Root(handle, {
            cell: r => SnapGrid.cell({ key: r.id, parent: r.parent, width: r.width, height: r.height, content: Text.Root(r.name) }),
            edit: { key: "id", parent: "parent", width: "width", height: "height" },
            editing: { onUpdate: handle.write, onDrafted: heard },
        }));
        const editing = $.let(grid.unwrap().unwrap("SnapGrid").editing.unwrap("some"));
        const drawn = $.const([
            { id: "b", parent: none, width: variant("share", 50.0), height: variant("share", 100.0), direction: none, name: "B" },
            { id: "a", parent: none, width: variant("fixed", 320n), height: variant("content", null), direction: none, name: "A" },
        ], Rows);
        $(editing.onDrafted.unwrap("some")(East.Blob.encodeBeast(drawn, "v2")));
    });

    test("SnapGrid.viewState seeds a bound design width and zoom (#995)", $ => {
        $(Assert.equal(SnapGrid.viewState(), { width: none, zoom: none }));
        $(Assert.equal(SnapGrid.viewState({ width: "1024px", zoom: 0.8 }), { width: some("1024px"), zoom: some(0.8) }));
    });

    test("the editing canvas's chrome (#995): the design widths, the bound view, the host's toolbar items and panes, the surface, and each cell's icon and meta", $ => {
        const rows = $.const([{ id: "a", parent: none, width: variant("share", 100.0), height: variant("content", null), direction: none, name: "A" }], Rows);
        const handle = $.const({
            read: East.function([], Rows, (_$) => rows),
            write: East.function([Rows], NullType, (_$) => null),
        }, Handle);
        const view = $.const({
            read: East.function([], SnapGrid.Types.ViewState, (_$) => SnapGrid.viewState()),
            write: East.function([SnapGrid.Types.ViewState], NullType, (_$) => null),
            has: East.function([], BooleanType, (_$) => false),
        }, StructType({
            read: FunctionType([], SnapGrid.Types.ViewState),
            write: FunctionType([SnapGrid.Types.ViewState], NullType),
            has: FunctionType([], BooleanType),
        }));
        const grid = $.let(SnapGrid.Root(handle, {
            cell: r => SnapGrid.cell({
                key: r.id, parent: r.parent, width: r.width, height: r.height, label: some(r.name),
                icon: some("chart-area"), meta: some(East.str`${r.id} · sales_daily`), content: Text.Root(r.name),
            }),
            edit: { key: "id", parent: "parent", width: "width", height: "height" },
            editing: { onUpdate: handle.write },
            view,
            widths: [{ label: "Desktop", icon: "desktop", width: "1440px" }, { label: "Tablet", width: "1024px" }],
            toolbar: { start: [Text.Root("Draft")], end: [Text.Root("Preview"), Text.Root("Publish")] },
            panes: { start: Text.Root("Palette") },
            surface: "shell",
        }));
        const value = $.let(grid.unwrap().unwrap("SnapGrid"));
        $(Assert.equal(value.cells.get(0n).icon, some("chart-area")));
        $(Assert.equal(value.cells.get(0n).meta, some("a · sales_daily")));
        $(Assert.equal(value.view.hasTag("some"), true));
        $(Assert.equal(value.widths, [
            { label: "Desktop", icon: some("desktop"), width: "1440px" },
            { label: "Tablet", icon: none, width: "1024px" },
        ]));
        $(Assert.equal(value.toolbar.start.size(), 1n));
        $(Assert.equal(value.toolbar.end.size(), 2n));
        $(Assert.equal(value.panes.start.hasTag("some"), true));
        $(Assert.equal(value.panes.end.hasTag("none"), true));
        $(Assert.equal(value.surface.unwrap("some").getTag(), "shell"));
    });

    test("an editing canvas takes a bound Apply request, which a screen asks it for through (#998)", $ => {
        const rows = $.const([{ id: "a", parent: none, width: variant("share", 100.0), height: variant("content", null), direction: none, name: "A" }], Rows);
        const handle = $.const({
            read: East.function([], Rows, (_$) => rows),
            write: East.function([Rows], NullType, (_$) => null),
        }, Handle);
        const apply = $.const({
            read: East.function([], SnapGrid.Types.ApplyState, (_$) => variant("asked", "publish-1")),
            write: East.function([SnapGrid.Types.ApplyState], NullType, (_$) => null),
            has: East.function([], BooleanType, (_$) => true),
        }, StructType({
            read: FunctionType([], SnapGrid.Types.ApplyState),
            write: FunctionType([SnapGrid.Types.ApplyState], NullType),
            has: FunctionType([], BooleanType),
        }));
        const grid = $.let(SnapGrid.Root(handle, {
            cell: r => SnapGrid.cell({ key: r.id, width: r.width, height: r.height, content: Text.Root(r.name) }),
            edit: { key: "id", parent: "parent", width: "width", height: "height" },
            editing: { onUpdate: handle.write },
            apply,
        }));
        $(Assert.equal(grid.unwrap().unwrap("SnapGrid").apply.unwrap("some").read(), variant("asked", "publish-1")));
    });

    test("refuses the editing canvas's chrome on a page — it dresses the editing canvas", _ => {
        assert.throws(() => East.function([], UIComponentType, $ => {
            const tiles = $.const(TILES, ArrayType(Tile));
            return SnapGrid.Root(tiles, {
                cell: t => SnapGrid.cell({ key: t.id, content: Text.Root(t.id) }),
                widths: [{ label: "Desktop", width: "1440px" }],
                panes: { start: Text.Root("Palette") },
            });
        }), /SnapGrid: `widths`, `panes` dress the editing canvas/);
        assert.throws(() => East.function([], UIComponentType, $ => {
            const tiles = $.const(TILES, ArrayType(Tile));
            const apply = $.const({
                read: East.function([], SnapGrid.Types.ApplyState, (_$) => variant("idle", null)),
                write: East.function([SnapGrid.Types.ApplyState], NullType, (_$) => null),
                has: East.function([], BooleanType, (_$) => false),
            }, StructType({
                read: FunctionType([], SnapGrid.Types.ApplyState),
                write: FunctionType([SnapGrid.Types.ApplyState], NullType),
                has: FunctionType([], BooleanType),
            }));
            return SnapGrid.Root(tiles, {
                cell: t => SnapGrid.cell({ key: t.id, content: Text.Root(t.id) }),
                apply,
            });
        }), /SnapGrid: `apply` dress the editing canvas/);
    });

    test("refuses an editing declaration it cannot honour — a Dict, a field at another type, one half without the other, onUpdate without a handle", _ => {
        const EDIT = { key: "id", parent: "parent", width: "width", height: "height" } as const;
        assert.throws(() => East.function([], UIComponentType, $ => {
            const rows = $.const(new Map(), DictType(StringType, Row));
            const write = $.const(East.function([DictType(StringType, Row)], NullType, (_$) => null));
            return SnapGrid.Root(rows, {
                cell: (r: ExprType<typeof Row>) => SnapGrid.cell({ key: r.id, content: Text.Root(r.name) }),
                edit: EDIT, editing: { onApply: write },
            } as never);
        }), /editing places tiles by the order of `data`, so it takes an Array of rows/);
        assert.throws(() => East.function([], UIComponentType, $ => {
            const handle = $.const({ read: East.function([], Rows, (_$) => []), write: East.function([Rows], NullType, (_$) => null) }, Handle);
            return SnapGrid.Root(handle, {
                cell: r => SnapGrid.cell({ key: r.id, content: Text.Root(r.name) }),
                edit: { ...EDIT, key: "width" } as never, editing: { onUpdate: handle.write },
            });
        }), /edit\.key names "width", which must be a String field of the rows/);
        assert.throws(() => East.function([], UIComponentType, $ => {
            const handle = $.const({ read: East.function([], Rows, (_$) => []), write: East.function([Rows], NullType, (_$) => null) }, Handle);
            return SnapGrid.Root(handle, {
                cell: r => SnapGrid.cell({ key: r.id, content: Text.Root(r.name) }),
                edit: { ...EDIT, parent: "name" } as never, editing: { onUpdate: handle.write },
            });
        }), /edit\.parent names "name", which must be an Option<String> field of the rows/);
        assert.throws(() => East.function([], UIComponentType, $ => {
            const handle = $.const({ read: East.function([], Rows, (_$) => []), write: East.function([Rows], NullType, (_$) => null) }, Handle);
            return SnapGrid.Root(handle, {
                cell: r => SnapGrid.cell({ key: r.id, content: Text.Root(r.name) }),
                edit: { ...EDIT, width: "direction" } as never, editing: { onUpdate: handle.write },
            });
        }), /edit\.width names "direction", which must be a SnapGrid\.Types\.Size field of the rows/);
        assert.throws(() => East.function([], UIComponentType, $ => {
            const handle = $.const({ read: East.function([], Rows, (_$) => []), write: East.function([Rows], NullType, (_$) => null) }, Handle);
            return SnapGrid.Root(handle, {
                cell: r => SnapGrid.cell({ key: r.id, content: Text.Root(r.name) }),
                edit: { ...EDIT, height: "parent" } as never, editing: { onUpdate: handle.write },
            });
        }), /edit\.height names "parent", which must be a SnapGrid\.Types\.Size field of the rows/);
        assert.throws(() => East.function([], UIComponentType, $ => {
            const handle = $.const({ read: East.function([], Rows, (_$) => []), write: East.function([Rows], NullType, (_$) => null) }, Handle);
            const one = $.const(East.function([Row], NullType, (_$) => null));
            return SnapGrid.Root(handle, {
                cell: r => SnapGrid.cell({ key: r.id, content: Text.Root(r.name) }),
                edit: EDIT, editing: { onUpdate: handle.write, onDrafted: one },
            });
        }), /editing\.onDrafted must be an East function over the whole Array<R> the canvas draws, returning Null/);
        assert.throws(() => East.function([], UIComponentType, $ => {
            const handle = $.const({ read: East.function([], Rows, (_$) => []), write: East.function([Rows], NullType, (_$) => null) }, Handle);
            return SnapGrid.Root(handle, {
                cell: r => SnapGrid.cell({ key: r.id, content: Text.Root(r.name) }),
                edit: EDIT,
            });
        }), /give both, or neither/);
        assert.throws(() => East.function([], UIComponentType, $ => {
            const rows = $.const([], Rows);
            const write = $.const(East.function([Rows], NullType, (_$) => null));
            return SnapGrid.Root(rows, {
                cell: r => SnapGrid.cell({ key: r.id, content: Text.Root(r.name) }),
                edit: EDIT, editing: { onUpdate: write },
            });
        }), /editing\.onUpdate requires data=\{liveHandle\}/);
    });
}, { platformFns: TestImpl });
